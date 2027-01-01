/** 關卡的測試（整套在看什麼見 util.ts）：藍圖：產生、危險的組合、危險什麼時候噴（不規則但一定有空檔）、海中斷崖 */
import { describe, expect, it } from 'vitest'
import { MAT } from '../../src/core/grid'
import {
  ACOUSTIC, BURST, CLIFF_ACC, CLIFF_KEEP, DOUBLE, hazardAt, LONG, newHaz, newVentNow, newVolcNow, QUIET_C, QUIET_V, quietOf, TREMOR, ventNow, volcNow,
} from '../../src/core/level/env'
import {
  bandOf, BUSY_FLOW, BUSY_FOG, CHATTER, type Cliff, CLIFF_MAX, CLIFF_W0, CLIFF_W1, ED, EU, GEYSER, iceAreas, LAYERS, type Leg, LEVEL_1, planLevel, PULSE,
  routeLength, STYLE, SUPER, type LevelPlan, type Vent, type Volcano, type Zone,
} from '../../src/core/level/plan'
import { Renderer } from '../../src/core/render'
import { World } from '../../src/core/world'
import { level, run, sea } from './util'

/** (x, y) 在不在冰的路段裡 */
const inIce = (p: LevelPlan, x: number, y: number): boolean => iceAreas(p).some((c) => x > c.x0 && x < c.x1 && y > c.y0 && y < c.y1)

/** 超大洞窟多寬、多高（公尺）；井：上下將近一千公尺的 */
const sizeOf = (l: Leg): { w: number; h: number } => ({ w: l.box!.x1 - l.box!.x0, h: l.box!.y1 - l.box!.y0 })
const isWell = (l: Leg): boolean => l.kind === 'vast' && sizeOf(l).h > 900

/** 往左（d = -1）、往右（d = 1）走的路總共多長 */
function along(p: LevelPlan, d: number): number {
  let m = 0
  for (let k = 1; k < p.route.length; k++) m += Math.max(0, d * (p.route[k].x - p.route[k - 1].x))
  return m
}

/** 一段時間裡「有在噴」的每一段：[開始, 結束]（相隔不到 merge 秒的接在一起：火山連噴兩次算一次） */
function bursts(on: (t: number) => boolean, T: number, merge = 0): [number, number][] {
  const out: [number, number][] = []
  let start = NaN
  for (let t = 0; t <= T; t += 0.02) {
    const o = on(t)
    if (o && Number.isNaN(start)) start = t
    if (!o && !Number.isNaN(start)) {
      const last = out[out.length - 1]
      if (last && start - last[1] < merge) last[1] = t
      else out.push([start, t])
      start = NaN
    }
  }
  return out
}

/** 火山有在噴的每一段（同一輪的接在一起：連噴兩次算一次） */
function cycleBursts(at: (t: number) => { erupt: number; cycle: number }, T: number): [number, number][] {
  const out: [number, number][] = []
  let cyc = NaN
  let on = false
  for (let t = 0; t <= T; t += 0.02) {
    const s = at(t)
    if (s.erupt > 0) {
      if (on) continue
      on = true
      if (s.cycle === cyc) continue
      cyc = s.cycle
      out.push([t, t])
    } else if (on) {
      on = false
      out[out.length - 1][1] = t
    }
  }
  return out
}

const cv = (a: number[]): number => {
  const m = a.reduce((s, x) => s + x, 0) / a.length
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length) / m
}

describe('關卡：產生', () => {
  it('同一個種子產生一模一樣的關卡（藍圖、地形），不同的種子不一樣', () => {
    expect(JSON.stringify(planLevel(7))).toBe(JSON.stringify(planLevel(7)))
    expect(JSON.stringify(planLevel(7))).not.toBe(JSON.stringify(planLevel(8)))
    const a = level(7)
    const b = level(7)
    const p = a.level!.plan
    for (let k = 0; k < p.route.length; k += 3) {
      const { x, y } = p.route[k]
      for (let dy = -20; dy <= 20; dy += 7) expect(a.terrain.sdf(x, y + dy)).toBe(b.terrain.sdf(x, y + dy))
    }
  })

  it('長度差不多（3.7 公里左右，有超大的井再多七百公尺上下）；每一關五種環境都有，火山大多三格以上、冰層至少三格、地熱至少四格，地熱是一整片連著噴的', () => {
    // 千眼的地盤、井主的井裡、終點附近沒有特殊地形（使用者要求的），剛好圍在地熱、濁水、火山上的關就少一點：下面這幾樣不是每一關都有
    let vents = 0
    let chained = 0
    let veiled = 0
    let hot = 0
    let cold = 0
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      const m = `種子 ${seed}`
      const L = routeLength(p)
      const well = p.legs.some(isWell)
      expect(L, m).toBeGreaterThan(well ? 4000 : 3300)
      expect(L, m).toBeLessThan(well ? 5300 : 4400)
      for (const bio of LEVEL_1.biomes) expect(p.legs.some((l) => l.biome === bio), `${m} ${bio}`).toBe(true)
      if (p.legs.filter((l) => l.act === 'volcano').length >= 3) hot++
      expect(p.volcanoes.length, m).toBeGreaterThanOrEqual(3)
      expect(p.legs.filter((l) => l.biome === 'ice').length, m).toBeGreaterThanOrEqual(3)
      expect(p.legs.filter((l) => l.biome === 'vent').length, m).toBeGreaterThanOrEqual(4)
      // 一串連在一起噴的熱泉（同一個 ev）至少四個
      const chains = new Map<number, number>()
      for (const v of p.vents) if (v.ev !== undefined) chains.set(v.ev, (chains.get(v.ev) ?? 0) + 1)
      if (Math.max(0, ...chains.values()) >= 4) chained++
      const up = p.vents.filter((v) => v.dir > 0).length
      expect(up, m).toBeGreaterThan(0)
      if (up >= 7) vents++
      if (p.vents.some((v) => v.dir < 0)) cold++
      expect(p.zones.some((z) => z.fog >= 0.45), m).toBe(true)
      expect(p.zones.some((z) => z.cold > 0), m).toBe(true)
      expect(p.zones.some((z) => z.fx !== 0), m).toBe(true)
      if (p.veils.length > 0) veiled++
      // 岩壁的樣子：火山、冰、泥沙、地熱都有
      for (const st of [STYLE.VOLCANIC, STYLE.ICE, STYLE.SILT, STYLE.CRUST]) expect(p.zones.some((z) => z.style === st), `${m} 岩壁 ${st}`).toBe(true)
      // 中途一定有窄縫（或蛇行）
      expect(p.segs.some((s) => s.kind === 'squeeze') || p.legs.some((l) => l.act === 'slalom'), m).toBe(true)
    }
    expect(vents).toBeGreaterThanOrEqual(28)
    expect(hot).toBeGreaterThanOrEqual(20)
    expect(cold).toBeGreaterThanOrEqual(28)
    expect(chained).toBeGreaterThanOrEqual(27)
    expect(veiled).toBeGreaterThanOrEqual(27)
    // 濁流、泥沙碎屑不是每一關都有，但常常有
    let surge = 0
    let debris = 0
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      if (p.zones.some((z) => z.surge > 0)) surge++
      if (p.floes.length > 0) debris++
    }
    expect(surge).toBeGreaterThan(15)
    expect(debris).toBeGreaterThan(15)
  })

  it('環境一段一段的：同一種環境常常連著三格以上（一整片地熱、一整片冰層），不是每一格都換', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const p = planLevel(seed)
      let longest = 1
      let run = 1
      for (let k = 1; k < p.legs.length; k++) {
        run = p.legs[k].biome === p.legs[k - 1].biome ? run + 1 : 1
        longest = Math.max(longest, run)
      }
      expect(longest, `種子 ${seed}`).toBeGreaterThanOrEqual(3)
      // 換環境的次數比格子少很多
      const changes = p.legs.filter((l, k) => k > 0 && l.biome !== p.legs[k - 1].biome).length
      expect(changes, `種子 ${seed}`).toBeLessThanOrEqual(p.legs.length * 0.5)
    }
  })

  it('不是一直往右開、終點猜不到：每一關往左、往右都開很久，上上下下好幾層；終點有時候在左邊、右邊、上面、下面', () => {
    let left = 0
    let right = 0
    let up = 0
    let down = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      const m = `種子 ${seed}`
      expect(along(p, -1), m).toBeGreaterThan(300)
      expect(along(p, 1), m).toBeGreaterThan(300)
      const ys = p.route.map((r) => r.y)
      expect(Math.max(...ys) - Math.min(...ys), m).toBeGreaterThan(200)
      // 不會一直線：同一個方向直直開最多三格（每一格 150 公尺左右）
      let run = 0
      let dir = 0
      for (const l of p.legs) {
        const d = l.kind === 'h' ? Math.sign(l.bx - l.ax) : 0
        run = d !== 0 && d === dir ? run + 1 : d !== 0 ? 1 : 0
        dir = d
        expect(run, m).toBeLessThanOrEqual(3)
      }
      const dx = p.goal.x - p.start.x
      const dy = p.goal.y - p.start.y
      if (dx < -100) left++
      if (dx > 100) right++
      if (dy > 40) up++
      if (dy < -40) down++
    }
    for (const n of [left, right, up, down]) expect(n).toBeGreaterThanOrEqual(6)
  })

  it('層跟層分開：每一格橫的路（看得到的洞穴）都在自己那一層裡面（盆地很深的火山可以用到下面那一層）', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const p = planLevel(seed)
      for (const l of p.legs) {
        if (l.kind !== 'h') continue
        const r = Array.from({ length: LAYERS }, (_, k) => k).find((k) => l.ay >= bandOf(k).lo && l.ay <= bandOf(k).hi)!
        const lo = l.deep ? bandOf(r - 1).lo : bandOf(r).lo
        const hi = bandOf(r).hi
        for (const s of p.segs.slice(l.seg0, l.seg1)) {
          const m = `種子 ${seed} ${l.act} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`
          expect(Math.min(s.ay, s.by) - ED - s.padY, m).toBeGreaterThanOrEqual(lo - 0.01)
          expect(Math.max(s.ay, s.by) + EU + s.padY, m).toBeLessThanOrEqual(hi + 0.01)
        }
      }
    }
  })

  it('垂直的豎井：都是直的、至少 14 公尺；往下、往上的各至少一個超過 34 公尺深', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const shafts = planLevel(seed).segs.filter((s) => s.kind === 'shaft')
      expect(shafts.every((s) => s.ax === s.bx && Math.abs(s.by - s.ay) >= 14), `種子 ${seed}`).toBe(true)
      expect(shafts.some((s) => s.ay - s.by >= 34), `種子 ${seed} 往下`).toBe(true)
      expect(shafts.some((s) => s.by - s.ay >= 34), `種子 ${seed} 往上`).toBe(true)
    }
  })

  it('支線：每一關至少 3 條死路／假路（盡頭是放寶藏的小房間；有千眼的小孩的那一條，寶藏就是小孩）、一條分岔（兩頭都接回路線）', () => {
    const onRoute = (p: LevelPlan, x: number, y: number): boolean => p.route.some((r) => Math.hypot(r.x - x, r.y - y) < 0.01)
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      const m = `種子 ${seed}`
      const dead = p.spurs.filter((s) => s.kind === 'dead' || s.kind === 'decoy')
      expect(dead.length, m).toBeGreaterThanOrEqual(3)
      const kid = p.lairs.find((l) => l.gem)
      const empty = dead.filter((d) => !p.caches.some((c) => Math.hypot(c.x - d.end.x, c.y - d.end.y) < 0.01))
      expect(empty.length, m).toBe(kid ? 1 : 0)
      for (const d of empty) expect(Math.hypot(kid!.x - d.end.x, kid!.y - d.end.y), m).toBeLessThan(40)
      const loops = p.spurs.filter((s) => s.kind === 'loop')
      expect(loops.length, m).toBeGreaterThanOrEqual(1)
      for (const l of loops) {
        expect(onRoute(p, l.segs[0].ax, l.segs[0].ay), m).toBe(true)
        expect(onRoute(p, l.end.x, l.end.y), m).toBe(true)
      }
    }
  })

  it('隱藏通道：很窄的豎井（左右只多 1.8 公尺以內），井口旁邊有一條寬的假路直直往前、一團泥沙遮著（冰洞裡冰牆已經遮著，千眼的地盤裡不放特殊地形，都不加泥沙）', () => {
    let bare = 0
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      const hidden = p.segs.filter((s) => s.kind === 'shaft' && s.padX <= 1.8).find((sh) =>
        p.spurs.some((sp) => sp.kind === 'decoy' && Math.hypot(sp.segs[0].ax - sh.ax, sp.segs[0].ay - sh.ay) < 0.01))
      expect(hidden, `種子 ${seed}`).toBeDefined()
      const turf = p.lairs.some((l) => l.turf.some((c) => hidden!.ax > c.x0 && hidden!.ax < c.x1 && hidden!.ay > c.y0 && hidden!.ay < c.y1))
      const none = inIce(p, hidden!.ax, hidden!.ay) || turf
      if (none) bare++
      expect(p.veils.some((v) => Math.abs(v.x - hidden!.ax) < 1 && Math.abs(v.y - hidden!.ay) < 30), `種子 ${seed}`).toBe(!none)
    }
    // 大部分的隱藏通道都有泥沙遮著
    expect(bare).toBeLessThan(15)
  })

  it('超大洞窟：一關兩到四個，寬的、高的、大的、小的都有（使用者要的：不是只有左右寬），中間一定隔著普通的路；大約一半的關有一口上千公尺的井', () => {
    const sizes = new Set<string>()
    const biomes = new Map<string, number>()
    let wells = 0
    let wide = 0
    let tall = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      const m = `種子 ${seed}`
      const at = p.legs.map((_, i) => i).filter((i) => p.legs[i].kind === 'vast')
      expect(at.length, m).toBeGreaterThanOrEqual(2)
      expect(at.length, m).toBeLessThanOrEqual(4)
      for (let k = 1; k < at.length; k++) expect(at[k] - at[k - 1], m).toBeGreaterThan(2)
      for (const i of at) {
        const { w, h } = sizeOf(p.legs[i])
        expect(w, m).toBeGreaterThan(190)
        expect(h, m).toBeGreaterThan(125)
        // 井：左右 10～20 艘船身長、上下一千公尺（使用者要的）
        if (h > 900) {
          expect(w, m).toBeGreaterThan(340)
          expect(w, m).toBeLessThan(660)
        }
        sizes.add(`${Math.round(w / 10)}×${Math.round(h / 10)}`)
        biomes.set(p.legs[i].biome, (biomes.get(p.legs[i].biome) ?? 0) + 1)
        if (w > 1.5 * h) wide++
        if (h > w && h < 900) tall++
      }
      const n = p.legs.filter(isWell).length
      expect(n, m).toBeLessThanOrEqual(1)
      wells += n
    }
    expect(sizes.size).toBeGreaterThanOrEqual(10)
    expect(wide).toBeGreaterThan(20)
    expect(tall).toBeGreaterThan(15)
    expect(wells).toBeGreaterThan(12)
    expect(wells).toBeLessThan(30)
    // 五種環境都有，不是都配火山
    expect(biomes.size).toBe(5)
    expect(biomes.get('volcano')! / [...biomes.values()].reduce((a, b) => a + b, 0)).toBeLessThan(0.45)
  })

  it('超大洞窟裡面大部分是水，開很久才碰到下一面牆（井也是）', () => {
    // 1：三個高的；2：井和大廳；3：又寬又扁的
    for (const seed of [1, 2, 3]) {
      const w = level(seed, true)
      for (const l of w.level!.plan.legs) {
        if (l.kind !== 'vast') continue
        const q = l.box!
        const m = `種子 ${seed} ${l.biome} x ${q.x0.toFixed(0)}`
        let water = 0
        let n = 0
        let far = 0
        for (let x = q.x0 + 10; x < q.x1 - 10; x += 14) {
          for (let y = q.y0 + 10; y < q.y1 - 10; y += 14) {
            const d = w.terrain.sdf(x, y)
            n++
            if (d > 0) water++
            if (d >= 16) far++
          }
        }
        expect(water / n, m).toBeGreaterThan(0.65)
        expect(far / n, m).toBeGreaterThan(0.38)
      }
    }
    // 三關的大洞窟都要算地形，最重：全部的測試一起跑的時候電腦很忙，20 秒不一定夠
  }, 60_000)
})

describe('關卡：危險的組合', () => {
  it('火山盆地、橫的地熱段有時候再加上海流（不是每一段都有）', () => {
    // 每一段的中間有沒有海流
    const share = (bio: string, act: string | null): number => {
      let n = 0
      let flow = 0
      for (let seed = 1; seed <= 12; seed++) {
        const p = planLevel(seed)
        for (const l of p.legs) {
          if (l.biome !== bio || l.kind !== 'h' || (act && l.act !== act)) continue
          const mx = (l.ax + l.bx) / 2
          const my = (l.ay + l.by) / 2
          n++
          if (p.zones.some((z) => Math.abs(z.fx) > 2 && mx > z.x0 && mx < z.x1 && my > z.y0 && my < z.y1)) flow++
        }
      }
      expect(n, bio).toBeGreaterThan(12)
      return flow / n
    }
    for (const s of [share('volcano', 'volcano'), share('vent', null)]) {
      expect(s).toBeGreaterThan(0.15)
      expect(s).toBeLessThan(0.7)
    }
  })

  it('冰洞裡只有冷泉：前景的冰牆已經擋掉大半的視線，不再疊上熱泉、火山、泥沙、濃煙、強海流、礦脈、斷崖、帶電的礦石', () => {
    let brine = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      const over = (o: { x0: number; x1: number; y0: number; y1: number }): boolean =>
        iceAreas(p).some((c) => o.x0 < c.x1 && o.x1 > c.x0 && o.y0 < c.y1 && o.y1 > c.y0)
      const m = `種子 ${seed}`
      for (const v of p.vents) if (inIce(p, v.x, v.floor) || inIce(p, v.x, v.y)) expect(v.dir, `${m} 熱泉 ${v.x.toFixed(0)}`).toBe(-1)
      for (const v of p.volcanoes) expect(inIce(p, v.x, v.y), `${m} 火山 ${v.x.toFixed(0)}`).toBe(false)
      for (const v of p.veils) expect(inIce(p, v.x, v.y), `${m} 泥沙 ${v.x.toFixed(0)}`).toBe(false)
      for (const o of [...p.ores, ...p.charges]) expect(over(o), `${m} 礦石 ${o.x0.toFixed(0)}`).toBe(false)
      for (const c of p.cliffs) expect(over({ x0: c.x0, x1: c.x1, y0: c.yb, y1: c.yt }), `${m} 斷崖 ${c.x0.toFixed(0)}`).toBe(false)
      for (const z of p.zones) if (over(z)) expect(z.smoke > 0 || z.fog >= 0.3 || z.surge > 0 || Math.hypot(z.fx, z.fy) > 1, `${m} 水域 ${z.x0.toFixed(0)}`).toBe(false)
      // 照噴口算：冰柱的根插在真的冰層裡（settle.ts），常常比冰洞的範圍高一點
      if (p.vents.some((v) => inIce(p, v.x, v.y))) brine++
    }
    // 冷泉還在：大部分的關都有
    expect(brine).toBeGreaterThan(25)
  })

  it('濁水大約三成有強海流（一整片一起決定），其他的只剩緩流', () => {
    let murk = 0
    let strong = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      /** 這一段路的中點在哪幾個水域裡 */
      const zonesAt = (l: { ax: number; ay: number; bx: number; by: number }): Zone[] => {
        const mx = (l.ax + l.bx) / 2
        const my = (l.ay + l.by) / 2
        return p.zones.filter((z) => mx >= z.x0 && mx <= z.x1 && my >= z.y0 && my <= z.y1)
      }
      // 一整片濁水（連著的幾段）：有一段海流超過 BUSY_FLOW 就算強
      let inMurk = false
      let fast = false
      for (const l of [...p.legs, null]) {
        if (l?.biome === 'murk') {
          inMurk = true
          if (zonesAt(l).some((z) => Math.hypot(z.fx, z.fy) > BUSY_FLOW)) fast = true
        } else if (inMurk) {
          murk++
          if (fast) strong++
          inMurk = fast = false
        }
      }
    }
    // 以前濁水區 96% 有強海流
    expect(strong / murk).toBeGreaterThan(0.15)
    expect(strong / murk).toBeLessThan(0.5)
  }, 60_000)
})

describe('關卡：海中斷崖', () => {
  /** 路線上在斷崖 c 裡面（離左右兩面 5 公尺以上、上下緣 3 公尺以上）的點 */
  const through = (p: LevelPlan, c: Cliff): { x: number; y: number }[] => {
    const out: { x: number; y: number }[] = []
    for (let i = 1; i < p.route.length; i++) {
      const a = p.route[i - 1]
      const b = p.route[i]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      for (let s = 0; s < len; s += 2) {
        const x = a.x + ((b.x - a.x) * s) / len
        const y = a.y + ((b.y - a.y) * s) / len
        if (x > c.x0 + 5 && x < c.x1 - 5 && y > c.yb + 3 && y < c.yt - 3) out.push({ x, y })
      }
    }
    return out
  }
  /** 斷崖範圍裡最濁、海流最強的水域 */
  const busy = (p: LevelPlan, c: Cliff): boolean => {
    let fog = 0
    let flow = 0
    for (const z of p.zones) {
      if (z.x1 < c.x0 || z.x0 > c.x1 || z.y1 < c.yb || z.y0 > c.yt) continue
      fog = Math.max(fog, z.fog)
      flow = Math.max(flow, Math.hypot(z.fx, z.fy))
    }
    return fog > BUSY_FOG && flow > BUSY_FLOW
  }

  it('一關一到兩塊，路線從中間穿過去；大小、高度合理；起點不在裡面；同一個種子每次一樣', () => {
    const H = newHaz()
    let none = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      expect(planLevel(seed).cliffs).toEqual(p.cliffs)
      expect(p.cliffs.length, `種子 ${seed}`).toBeLessThanOrEqual(CLIFF_MAX)
      if (p.cliffs.length === 0) none++
      for (const c of p.cliffs) {
        const msg = `種子 ${seed} 斷崖 ${c.x0.toFixed(0)}`
        expect(Number.isFinite(c.yb) && Number.isFinite(c.yt), msg).toBe(true)
        expect(c.x1 - c.x0, msg).toBeGreaterThanOrEqual(CLIFF_W0 - 1e-6)
        expect(c.x1 - c.x0, msg).toBeLessThanOrEqual(CLIFF_W1 + 1e-6)
        expect(c.yt - c.yb, msg).toBeGreaterThan(ED + EU)
        expect(through(p, c).length, msg).toBeGreaterThan(5)
        expect(c.k, msg).toBeGreaterThan(0.5)
      }
      expect(hazardAt(p, p.start.x, p.start.y, 0, 0, 0, H).cliff, `種子 ${seed}`).toBe(0)
    }
    // 剛好在千眼的地盤、井主的井裡、終點附近的拿掉了
    expect(none).toBeLessThanOrEqual(8)
  })

  it('濁水區少放、又濁海流又強的地方更少（開進去分不出是被海流推還是在掉），但偶爾還是會碰到', () => {
    let n = 0
    let murk = 0
    let crowded = 0
    for (let seed = 1; seed <= 60; seed++) {
      const p = planLevel(seed)
      for (const c of p.cliffs) {
        n++
        if (busy(p, c)) crowded++
        const inMurk = p.legs.some((leg) => leg.kind === 'h' && leg.biome === 'murk' && p.segs.slice(leg.seg0, leg.seg1 + 1).some((g) =>
          Math.max(g.ax, g.bx) > c.x0 && Math.min(g.ax, g.bx) < c.x1 && Math.max(g.ay, g.by) > c.yb && Math.min(g.ay, g.by) < c.yt))
        if (inMurk) murk++
      }
    }
    // 不管的話一半多在濁水區、將近一半又濁海流又強
    expect(murk / n).toBeLessThan(0.4)
    expect(crowded / n).toBeLessThan(0.3)
    expect(crowded).toBeGreaterThan(0)
  })

  it('開進去整艘往下掉：放開沒有反推（一下子掉很快）；按住 ↑ 撐得住；船身一半進去掉得少一點', () => {
    const make = (): World => {
      const w = sea({})
      w.teleport(0, 0, 1)
      w.level!.plan.cliffs = [{ x0: -60, x1: 60, yb: -1000, yt: 40, k: 1, ph: 0 }]
      return w
    }
    // 放開
    const w = make()
    run(w, 2)
    expect(w.haz.cliff).toBe(1)
    expect(w.haz.sink).toBeCloseTo(CLIFF_ACC, 6)
    expect(w.sub.vy).toBeLessThan(-4)
    // 按住 ↑：撐得住，還慢慢往上
    const up = make()
    run(up, 2, () => {
      up.input.y = 1
    })
    expect(up.sub.vy).toBeGreaterThan(2)
    // 沒有斷崖：放開就停住
    const calm = sea({})
    calm.teleport(0, 0, 1)
    run(calm, 2)
    expect(calm.haz.cliff).toBe(0)
    expect(Math.abs(calm.sub.vy)).toBeLessThan(0.3)
    // 斷崖面在船身中間：一部分在裡面；離開斷崖面就沒事
    const H = newHaz()
    const p: LevelPlan = { ...w.level!.plan, cliffs: [{ x0: 0, x1: 100, yb: -1000, yt: 1000, k: 1, ph: 0 }] }
    const half = hazardAt(p, 0, 0, 0, 0, 0, H).cliff
    expect(half).toBeGreaterThan(0.2)
    expect(half).toBeLessThan(1)
    expect(hazardAt(p, -30, 0, 0, 0, 0, H).cliff).toBe(0)
    expect(hazardAt(p, 50, 0, 0, 0, 0, H).cliff).toBe(1)
  })

  it('平常看不到；聲納掃過去邊界亮一條（自己的材質），幾秒就褪掉；濁水擋不住（是聲納看到的）', () => {
    const r = new Renderer()
    const count = (w: World): number => {
      const f = r.render(w, 160, 48)
      let n = 0
      for (let k = 0; k < f.sm.length; k++) if (f.sm[k] === MAT.CLIFF) n++
      return n
    }
    const make = (fog: number): World => {
      const p = planLevel(7)
      const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog, smoke: 0, ice: 0, top: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0, seed: 3 }
      const w = new World(7, 0, { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: fog > 0 ? [zone] : [] })
      w.autoPing = false
      w.sub.light = false
      const s = w.sub
      // 船頭前面 12 公尺是斷崖面（起點的房間裡：都是水）
      w.level!.plan.cliffs = [{ x0: s.x + 12, x1: s.x + 60, yb: s.y - 40, yt: s.y + 40, k: 1, ph: 0 }]
      return w
    }
    const w = make(0)
    run(w, 0.5)
    expect(count(w)).toBe(0)
    w.ping()
    run(w, 1)
    const lit = count(w)
    expect(lit).toBeGreaterThan(20)
    run(w, CLIFF_KEEP + 1)
    expect(count(w)).toBe(0)
    // 很濁的水裡一樣看得到
    expect(ACOUSTIC[MAT.CLIFF]).toBe(1)
    const m = make(1.3)
    run(m, 0.5)
    m.ping()
    run(m, 1)
    expect(count(m)).toBeGreaterThan(lit * 0.5)
  }, 30_000)
})

describe('關卡：危險不規則（但一定有空檔）', () => {
  it('熱泉：每一次噴的間隔、長短都不一樣；每噴完一次至少安靜 QUIET_V 秒', () => {
    const o = newVentNow()
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const v of planLevel(seed).vents) {
        const b = bursts((t) => ventNow(v, t, o).a > 0, 300)
        for (let k = 1; k < b.length; k++) expect(b[k][0] - b[k - 1][1], `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(QUIET_V - 0.05)
        if (b.length < 6) continue
        const gaps = b.slice(1).map((q, k) => q[0] - b[k][0])
        expect(cv(gaps), `種子 ${seed} 熱泉 ${v.x.toFixed(0)} 間隔`).toBeGreaterThan(0.1)
        expect(cv(b.map((q) => q[1] - q[0])), `種子 ${seed} 熱泉 ${v.x.toFixed(0)} 長短`).toBeGreaterThan(0.1)
      }
    }
  })

  it('火山：大小差很多；噴發有很多種（虛驚一場的地震、一下爆開、噴很久、連噴兩次），間隔不規則，每次噴完至少安靜 quietOf 秒（越大越久）', () => {
    const o = newVolcNow()
    const types = new Set<number>()
    const sizes: number[] = []
    for (let seed = 1; seed <= 20; seed++) {
      for (const c of planLevel(seed).volcanoes) {
        sizes.push(c.s)
        for (let t = 0; t < 400; t += 0.1) {
          const s = volcNow(c, t, o)
          if (s.warn > 0 || s.erupt > 0) types.add(s.type)
        }
        if (seed > 5) continue
        // 同一輪的（連噴兩次）算一次；一輪很長的火山（同一群的、超級火山）400 秒只有幾輪，看 800 秒估得比較準
        const T = 800
        const b = cycleBursts((t) => volcNow(c, t, o), T)
        const q = Math.max(quietOf(c), c.quiet)
        expect(q).toBeGreaterThanOrEqual(QUIET_C)
        for (let k = 1; k < b.length; k++) expect(b[k][0] - b[k - 1][1], `種子 ${seed} 火山 ${c.x.toFixed(0)}`).toBeGreaterThan(q - 0.05)
        // 一輪越長噴得越少（同一群的火山一輪比較長）：平均八成的輪會噴，至少三成
        expect(b.length, `種子 ${seed} 火山 ${c.x.toFixed(0)}`).toBeGreaterThan(Math.min(12, (0.3 * T) / c.period))
        const gaps = b.slice(1).map((q, k) => q[0] - b[k][0])
        // 同一群的火山每一輪最後一定一起安靜，節奏比單獨的火山整齊一點（每一輪噴不噴、什麼時候、多久還是照雜湊）
        expect(cv(gaps), `種子 ${seed} 火山 ${c.x.toFixed(0)} 間隔`).toBeGreaterThan(c.quiet > 0 ? 0.1 : 0.15)
        // 長短：火山多了好幾倍，偶爾一座剛好大多抽到同一種（例如連噴兩次），門檻留一點餘裕
        expect(cv(b.map((q) => q[1] - q[0])), `種子 ${seed} 火山 ${c.x.toFixed(0)} 長短`).toBeGreaterThan(0.25)
      }
    }
    for (const t of [TREMOR, BURST, LONG, DOUBLE]) expect(types).toContain(t)
    expect(Math.min(...sizes)).toBeLessThan(0.9)
    expect(Math.max(...sizes)).toBeGreaterThan(2)
  })

  it('火山群：每一格有好幾座火山（各噴各的），但每一輪最後整群一起安靜，久到全速穿得過去；每一關至少一座超級火山', () => {
    // 有幾關火山格都很小、或終點附近的拿掉了，只有一群
    let two = 0
    const o = newVolcNow()
    for (let seed = 1; seed <= 12; seed++) {
      const p = planLevel(seed)
      expect(p.volcanoes.some((c) => c.s >= SUPER), `種子 ${seed} 超級火山`).toBe(true)
      expect(p.volcanoes.length, `種子 ${seed}`).toBeGreaterThanOrEqual(4)
      const clocks = new Map<number, Volcano[]>()
      for (const c of p.volcanoes) clocks.set(c.clock, [...(clocks.get(c.clock) ?? []), c])
      const groups = [...clocks.values()].filter((g) => g.length >= 2)
      expect(groups.length, `種子 ${seed} 火山群`).toBeGreaterThanOrEqual(1)
      if (groups.length >= 2) two++
      if (seed > 4) continue
      for (const g of groups) {
        // 整群一起看：每一輪都有一段整群都沒在噴（也沒在地震）的空檔，至少 quiet 秒
        const span = Math.max(...g.map((c) => c.x)) - Math.min(...g.map((c) => c.x))
        expect(g[0].quiet * 11, `種子 ${seed}`).toBeGreaterThan(span + 36)
        let longest = 0
        let run = 0
        let rounds = 0
        let last = 0
        for (let t = 0; t <= 400; t += 0.05) {
          const busy = g.some((c) => {
            const s = volcNow(c, t, o)
            return s.erupt > 0 || s.warn > 0
          })
          run = busy ? 0 : run + 0.05
          longest = Math.max(longest, run)
          if (run >= g[0].quiet - 0.1 && t - last > g[0].period * 0.5) {
            rounds++
            last = t
          }
        }
        expect(longest, `種子 ${seed} 火山群 ${g[0].x.toFixed(0)}`).toBeGreaterThan(g[0].quiet - 0.1)
        expect(rounds, `種子 ${seed} 火山群 ${g[0].x.toFixed(0)}`).toBeGreaterThanOrEqual(Math.floor(400 / g[0].period) - 2)
      }
    }
    expect(two).toBeGreaterThanOrEqual(10)
  })

  it('連鎖爆發：火山群有時候整群一座接一座炸開（主火山先炸，離越遠越晚），炸完一樣整群一起安靜', () => {
    const o = newVolcNow()
    let chains = 0
    for (let seed = 1; seed <= 4; seed++) {
      const p = planLevel(seed)
      const clocks = new Map<number, Volcano[]>()
      for (const c of p.volcanoes) clocks.set(c.clock, [...(clocks.get(c.clock) ?? []), c])
      for (const g of clocks.values()) {
        if (g.length < 3) continue
        // 每一輪（共用時鐘，輪的編號整群一樣）每個成員第一次「連鎖」開始噴的時間
        const starts = new Map<number, Map<Volcano, number>>()
        for (let t = 0; t < 8 * g[0].period; t += 0.05) {
          for (const c of g) {
            const s = volcNow(c, t, o)
            if (!(s.erupt > 0 && s.chain)) continue
            const m = starts.get(s.cycle) ?? new Map<Volcano, number>()
            starts.set(s.cycle, m)
            if (!m.has(c)) m.set(c, t)
          }
        }
        for (const first of starts.values()) {
          // 一開始就在炸的那一輪（t = 0 已經在連鎖中）不算
          if (first.size < g.length || [...first.values()].some((t) => t < 0.1)) continue
          chains++
          const byLag = [...g].sort((a, b) => a.lag - b.lag)
          for (let k = 1; k < byLag.length; k++) {
            // 離主火山越遠越晚炸（同一輪：差的就是 lag，時間軸拉長壓短最多 35%）
            const dt = first.get(byLag[k])! - first.get(byLag[0])!
            expect(dt, `種子 ${seed}`).toBeGreaterThan((byLag[k].lag - byLag[0].lag) * 0.6 - 0.1)
          }
        }
      }
    }
    expect(chains).toBeGreaterThan(2)
  })

  it('熱泉有三種（一陣一陣、一下一下、很久才噴一次的大間歇泉），大小、高低不一樣；一群熱泉不會排成等距的一排', () => {
    const kinds = new Set<number>()
    for (let seed = 1; seed <= 10; seed++) {
      const vs = planLevel(seed).vents.filter((v) => v.dir > 0)
      for (const v of vs) kinds.add(v.kind)
      const w = vs.map((v) => v.w)
      const h = vs.map((v) => v.h)
      expect(Math.max(...w) / Math.min(...w), `種子 ${seed}`).toBeGreaterThan(1.4)
      expect(Math.max(...h) / Math.min(...h), `種子 ${seed}`).toBeGreaterThan(1.4)
      // 一群（相鄰不到 70 公尺、差不多高）三個以上：間隔、大小不會都一樣。
      // 照高度分開分組（別層的熱泉 x 夾在中間的話，不要把同一串切斷）
      const sorted = [...vs].sort((a, b) => a.x - b.x)
      const groups: Vent[][] = []
      for (const v of sorted) {
        const g = groups.find((q) => Math.abs(v.floor - q[q.length - 1].floor) < 10 && v.x - q[q.length - 1].x < 70)
        if (g) g.push(v)
        else groups.push([v])
      }
      for (const g of groups) {
        if (g.length < 3) continue
        const gaps = g.slice(1).map((v, k) => v.x - g[k].x)
        const ws = g.map((v) => v.w)
        const even = Math.max(...gaps) / Math.min(...gaps) < 1.2 && Math.max(...ws) / Math.min(...ws) < 1.2
        expect(even, `種子 ${seed} 熱泉 ${g.map((v) => v.x.toFixed(0)).join(', ')}`).toBe(false)
      }
    }
    for (const k of [PULSE, CHATTER, GEYSER]) expect(kinds).toContain(k)
  })
})
