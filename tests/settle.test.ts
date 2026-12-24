/**
 * 東西都接在真的岩石上（core/level/settle.ts）：藍圖照「預計的岩壁」放石頭和熱泉，洞挖好以後才一個一個接上去。
 * 沒接好的話看得出來很假：熱水從水中間憑空噴出來、石筍的底是平的懸在半空、大石頭浮在水裡（使用者回報過）。
 * 1. 真的關卡：整關的地形掃一遍，找沒有跟岩壁連在一起的石頭
 * 2. 一條簡單的通道：每一種情況怎麼處理（延長、掉下來、挪過去、拿掉、不動）
 */
import { describe, expect, it } from 'vitest'
import { CaveShape } from '../src/core/level/cave'
import { allSegs, type Blob, ED, EU, type LevelPlan, planLevel, type Seg, type Spike, TRAIN_SEED, TRAINING, type Vent } from '../src/core/level/plan'
import { settle } from '../src/core/level/settle'

/** 這麼大一塊岩石（平方公尺）就算是岩壁：兩條通道中間夾著的岩石本來就是一座島 */
const ISLAND = 300
/** 尖端比一格還細，掃的時候會斷成一兩格：這麼小的不算 */
const SPECK = 4

/** 問某一格的岩石連著幾平方公尺：水是 0，跟外面一整片岩壁連在一起是 Infinity */
function rockMass(p: LevelPlan): (x: number, y: number) => number {
  const cave = new CaveShape(p)
  const xs: number[] = []
  const ys: number[] = []
  for (const s of allSegs(p)) {
    xs.push(s.ax, s.bx)
    ys.push(s.ay, s.by)
  }
  for (const r of p.rooms) {
    xs.push(r.x0, r.x1)
    ys.push(r.y0, r.y1)
  }
  const x0 = Math.floor(Math.min(...xs)) - 40
  const y0 = Math.floor(Math.min(...ys)) - 40
  const w = Math.ceil(Math.max(...xs)) + 40 - x0
  const h = Math.ceil(Math.max(...ys)) + 40 - y0
  /** 每一格是第幾塊（0 是水），每一塊多大 */
  const id = new Int32Array(w * h)
  const size = [0]
  for (let i = 0; i < w; i++) {
    const solid = cave.column(x0 + i + 0.5)
    for (let j = 0; j < h; j++) if (solid || cave.density(x0 + i + 0.5, y0 + j + 0.5) > 0) id[j * w + i] = -1
  }
  const todo: number[] = []
  for (let k0 = 0; k0 < id.length; k0++) {
    if (id[k0] !== -1) continue
    const me = size.length
    let n = 0
    id[k0] = me
    todo.push(k0)
    while (todo.length > 0) {
      const k = todo.pop()!
      const i = k % w
      const j = (k - i) / w
      n++
      if (i === 0 || j === 0 || i === w - 1 || j === h - 1) n = Infinity
      for (const q of [i > 0 ? k - 1 : -1, i < w - 1 ? k + 1 : -1, k - w, k + w]) {
        if (q < 0 || q >= id.length || id[q] !== -1) continue
        id[q] = me
        todo.push(q)
      }
    }
    size.push(n)
  }
  return (x, y) => {
    const i = Math.floor(x - x0)
    const j = Math.floor(y - y0)
    return i < 0 || j < 0 || i >= w || j >= h ? Infinity : size[id[j * w + i]]
  }
}

/** 尖石的軸上、大石頭裡面的幾個點 */
const alongSpike = (s: Spike): [number, number][] =>
  Array.from({ length: 13 }, (_, k) => [s.x + s.bend * (1 - k / 12) ** 2, s.tip + ((s.base - s.tip) * k) / 12])
const insideBlob = (b: Blob): [number, number][] =>
  [[0, 0], [-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]].map(([u, v]) => [b.x + u * b.rx, b.y + v * b.ry])

describe('真的關卡：石頭、熱泉都接在岩石上', () => {
  const PLANS: [string, LevelPlan][] = [
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((s): [string, LevelPlan] => [`種子 ${s}`, planLevel(s)]),
    ['新手關', planLevel(TRAIN_SEED, TRAINING)],
  ]

  it('沒有浮在水裡的尖石、大石頭（超大洞窟裡故意浮著的岩塊除外：使用者決定保留）；熱泉、冷泉的根都在岩石裡', () => {
    let free = 0
    let n = 0
    for (const [name, p] of PLANS) {
      const mass = rockMass(p)
      const held = (what: string, [x, y]: [number, number]): void => {
        const m = mass(x, y)
        if (m > SPECK && m < ISLAND) throw new Error(`${name} ${what} (${x.toFixed(0)}, ${y.toFixed(0)}) 浮在水裡，只有 ${m} 平方公尺`)
        n++
      }
      for (const s of p.spikes) for (const q of alongSpike(s)) held('尖石', q)
      for (const b of p.blobs) {
        if (!b.free) for (const q of insideBlob(b)) held('大石頭', q)
        else if (mass(b.x, b.y) < 5000) free++
      }
      // 熱泉的煙囪往地板下面插 6 公尺，冷泉的冰柱從 floor 垂下來
      for (const v of p.vents) {
        const y = v.dir > 0 ? v.floor - 5.5 : v.floor
        expect(mass(v.x, y), `${name} ${v.dir > 0 ? '熱泉' : '冷泉'} (${v.x.toFixed(0)}, ${v.y.toFixed(0)}) 的根`).toBeGreaterThanOrEqual(ISLAND)
      }
    }
    expect(n).toBeGreaterThan(5000)
    expect(free).toBeGreaterThan(5)
  }, 60_000)

  it('噴口貼著岩石（差不到半公尺），噴口前面是水：不會從水中間憑空噴出來，也不會埋在石頭裡', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      const cave = new CaveShape(p)
      for (const v of p.vents) {
        const solid = cave.column(v.x)
        const rock = (off: number): boolean => solid || cave.density(v.x, v.y + v.dir * off) > 0
        const m = `種子 ${seed} ${v.dir > 0 ? '熱泉' : '冷泉'} (${v.x.toFixed(0)}, ${v.y.toFixed(0)})`
        expect(rock(-0.5), `${m} 後面是岩石`).toBe(true)
        expect(rock(0.5), `${m} 前面是水`).toBe(false)
      }
    }
  }, 60_000)

  it('整理過的再整理一次，一個都不會再拿掉：第一次就全部接好了；同一個種子每次一樣', () => {
    for (const [name, p] of PLANS) {
      const q = structuredClone(p)
      settle(q)
      for (const k of ['spikes', 'blobs', 'vents'] as const) expect(q[k].length, `${name} ${k}`).toBe(p[k].length)
    }
    expect(JSON.stringify(planLevel(3))).toBe(JSON.stringify(planLevel(3)))
  }, 60_000)
})

describe('一條簡單的通道：每一種情況怎麼處理', () => {
  // 橫的通道 (0, 0)→(300, 0)，右邊的盡頭接一口往下 90 公尺的豎井：井口那裡沒有地板
  const PAD = 6
  const SHAFT = 300
  const base = planLevel(1)
  const seg = (ax: number, ay: number, bx: number, by: number): Seg => ({ ax, ay, bx, by, padX: 4, padY: PAD, kind: 'run' })
  const tunnel = (o: Partial<LevelPlan>): LevelPlan => ({
    ...base, segs: [seg(0, 0, SHAFT, 0), seg(SHAFT, 0, SHAFT, -90)], spurs: [], rooms: [], legs: [], zones: [], volcanoes: [],
    ores: [], charges: [], cliffs: [], spikes: [], blobs: [], vents: [], ...o,
  })
  const cave = new CaveShape(tunnel({}))
  /** 真的地板、天花板在哪裡（從路線往下、往上找） */
  const wall = (x: number, d: number): number => {
    cave.column(x)
    let y = 0
    while (cave.density(x, y) <= 0) y += d * 0.1
    return y
  }
  const X = 120
  const floor = wall(X, -1)
  const ceil = wall(X, 1)
  const spike = (o: Partial<Spike>): Spike => ({ x: X, base: floor - 5, tip: floor + 5, w: 3, bend: 0, ice: false, ...o })
  const blob = (o: Partial<Blob>): Blob => ({ x: X, y: floor, rx: 4, ry: 3, ice: false, ...o })
  const vent = (o: Partial<Vent>): Vent => ({
    x: X, y: floor + 3, floor, w: 1.5, h: 20, power: 20, dir: 1, kind: 0, period: 10, phase: 0, seed: 1, ...o,
  })
  const settled = (o: Partial<LevelPlan>): LevelPlan => {
    const p = tunnel(structuredClone(o))
    settle(p)
    return p
  }

  it('通道、豎井是照想的挖出來的', () => {
    expect(floor).toBeLessThan(-ED)
    expect(ceil).toBeGreaterThan(EU)
    cave.column(SHAFT)
    expect(cave.density(SHAFT, -60)).toBeLessThan(0)
  })

  it('本來就接好的一點都不動', () => {
    const o = { spikes: [spike({}), spike({ x: X + 40, base: wall(X + 40, 1) + 5, tip: wall(X + 40, 1) - 5 })], blobs: [blob({ x: X + 80, y: wall(X + 80, -1) })] }
    const p = settled(o)
    expect(p.spikes).toEqual(o.spikes)
    expect(p.blobs).toEqual(o.blobs)
  })

  it('尖石的底懸在半空：根往下延長到地板裡，尖端不動，原本那一截一樣粗（底部跟著變寬）', () => {
    const s = spike({ base: floor + 1, tip: floor + 12 })
    const [q] = settled({ spikes: [s] }).spikes
    expect(q.tip).toBe(s.tip)
    expect(q.base).toBeLessThan(floor - 2)
    // 寬度是「離尖端多遠」的 0.75 次方：原本的底那裡
    const t = (s.tip - s.base) / (q.tip - q.base)
    expect(q.w * t ** 0.75).toBeCloseTo(s.w, 1)
    // 從天花板垂下來的一樣
    const [r] = settled({ spikes: [spike({ base: ceil - 4, tip: ceil - 11 })] }).spikes
    expect(r.tip).toBe(ceil - 11)
    expect(r.base).toBeGreaterThan(ceil + 2)
  })

  it('尖石中間被通道切斷：尖端那一截會浮著，縮到切斷的地方', () => {
    const [q] = settled({ spikes: [spike({ tip: EU + 3 })] }).spikes
    expect(q.tip).toBeGreaterThan(floor)
    expect(q.tip).toBeLessThan(-ED + 1.5)
    expect(q.base).toBe(floor - 5)
  })

  it('大石頭浮在水裡：掉到（貼到）最近的岩壁上，大小不變', () => {
    const [low, high] = settled({ blobs: [blob({ y: floor + 5.5 }), blob({ x: X + 60, y: wall(X + 60, 1) - 5.5 })] }).blobs
    expect(low.y).toBeLessThan(floor + 2)
    expect(low.y).toBeGreaterThan(floor - 2)
    expect([low.x, low.rx, low.ry]).toEqual([X, 4, 3])
    expect(high.y).toBeGreaterThan(wall(X + 60, 1) - 2)
  })

  it('井口（底下沒有地板）：尖石、熱泉拿掉；故意浮著的岩塊留著', () => {
    const rock = blob({ x: SHAFT, y: -50, free: true })
    const p = settled({ spikes: [spike({ x: SHAFT, base: -ED - PAD - 5, tip: -ED - 3 })], vents: [vent({ x: SHAFT, y: -ED - 3, floor: -ED - PAD })], blobs: [rock] })
    expect(p.spikes).toEqual([])
    expect(p.vents).toEqual([])
    expect(p.blobs).toEqual([rock])
  })

  it('井口邊上的熱泉往旁邊挪幾公尺，站到地板上', () => {
    // 從井口往回走，第一個沒有地板的地方
    let x = SHAFT - 40
    for (cave.column(x); cave.density(x, -ED - PAD - 8) > 0; cave.column(x)) x += 0.5
    const [v] = settled({ vents: [vent({ x: x + 1.5, y: -ED - PAD + 2, floor: -ED - PAD })] }).vents
    expect(v.x).toBeLessThan(x)
    expect(v.x).toBeGreaterThan(x - 7)
  })

  it('地板比藍圖低：熱泉整根移到真的地板上；噴口被削掉一截的話退到剩下的煙囪上，噴到的高度不變', () => {
    const [a] = settled({ vents: [vent({ floor: floor + 8, y: floor + 11 })] }).vents
    expect(Math.abs(a.y - wall(X, -1))).toBeLessThan(3.5)
    // 煙囪伸進核心裡（一定過得去的地方）：頂端會被挖掉
    const v = vent({ y: -ED + 4 })
    const [b] = settled({ vents: [v] }).vents
    expect(b.y).toBeLessThan(-ED + 1)
    expect(b.y + b.h).toBeCloseTo(v.y + v.h, 5)
  })

  it('冷泉連冰柱一起：天花板比較高就整根往上移，掛在真的冰上；上面沒有冰就一起拿掉', () => {
    const brine = (x: number, root: number): Partial<LevelPlan> => ({
      spikes: [{ x, base: root, tip: root - 5, w: 1.8, bend: 0, ice: true }],
      vents: [vent({ x, y: root - 5, floor: root, dir: -1, w: 1.2, h: 25 })],
    })
    const p = settled(brine(X, ceil - 3))
    expect(p.vents).toHaveLength(1)
    expect(p.spikes[0].base).toBeGreaterThan(ceil + 1)
    expect(p.vents[0].y).toBeGreaterThan(ceil - 5)
    // 豎井中間：上面是通道的水，十幾公尺內沒有天花板
    const q = settled(brine(SHAFT, -45))
    expect([q.vents, q.spikes]).toEqual([[], []])
  })
})
