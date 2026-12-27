/**
 * 火山的樣子：黑煙（core/level/smoke.ts）、煙團的圖樣（relief.ts）、燒紅的火山彈（rock.ts）。
 * 只管看起來對不對：煙從火山口往外、往上流，邊緣銳利（跟濁水軟軟的霧分得開），不會把船蓋掉；
 * 火山彈是一塊會冷下來的石頭，打得到船的範圍都看得到石頭。危險的部分（推力、溫度）在 tests/level/hazard.test.ts
 */
import { describe, expect, it } from 'vitest'
import { makeField, OBJ, SX, SY, type Field } from '../src/core/field'
import { MAT } from '../src/core/grid'
import { type Bomb, BOMBS, bombAt, EnvFrame, frameEnv, newVolcNow, volcNow } from '../src/core/level/env'
import { type LevelPlan, planLevel, type Volcano, type Zone } from '../src/core/level/plan'
import { relief, RELIEF_N } from '../src/core/level/relief'
import { newRock, type Puff, puffAt, puffsFor, rockAt, rockOf } from '../src/core/level/rock'
import { newSmokeCell, SMOKE, smokeCell, smokeFrame, smokeOver, spreadAt } from '../src/core/level/smoke'

/** 火山口在 (0, 0) 的火山，四周是濃煙的盆地；海流 fx 公尺／秒 */
function basin(fx = 0): EnvFrame {
  const c: Volcano = {
    x: 0, y: 0, floor: -12, h: 12, halfL: 20, halfR: 20, crater: 2, s: 1.5, period: 22, phase: 0, seed: 77,
    flowL: 0, flowR: 0, fume: 0.8, degas: 0, clock: 77, quiet: 0, lag: 0, lagMax: 0, top: 80,
  }
  const z: Zone = { x0: -80, x1: 80, y0: -15, y1: 80, fog: 0.1, smoke: 0.6, ice: 0, top: 0, cold: 0, fx, fy: 0, gust: 0, surge: 0, seed: 1 }
  const plan: LevelPlan = { ...planLevel(1), vents: [], volcanoes: [c], floes: [], veils: [], zones: [z], charges: [] }
  const E = new EnvFrame()
  // 第 3 秒還沒噴（只有慢慢冒的煙）
  frameEnv(plan, 3, 0, 20, -53, 53, -10, 50, 0.24, 0, 20, E)
  smokeFrame(E, -53)
  return E
}
const cell = newSmokeCell()
const at = (E: EnvFrame, x: number, y: number): boolean => smokeCell(E, x, y, spreadAt(E, x, y, 0.6, 0), 0, false, cell)

describe('黑煙', () => {
  it('從火山口往外、往上流：正上方直直往上，左邊的往左上、右邊的往右上；火山口下面沒有煙', () => {
    const E = basin()
    const n = [0, 0]
    for (let y = 4; y < 60; y += 2) {
      if (at(E, 0, y)) {
        expect(Math.abs(cell.vx), `正上方 ${y}`).toBeLessThan(0.3)
        expect(cell.vy, `正上方 ${y}`).toBeGreaterThan(0.5)
      }
      for (let x = 10; x <= 50; x += 4) {
        for (const d of [-1, 1]) {
          if (!at(E, d * x, y)) continue
          n[d < 0 ? 0 : 1]++
          expect(d * cell.vx, `(${d * x}, ${y})`).toBeGreaterThan(0)
          expect(cell.vy, `(${d * x}, ${y})`).toBeGreaterThan(0)
        }
      }
    }
    expect(Math.min(...n)).toBeGreaterThan(10)
    for (let x = -50; x <= 50; x += 5) expect(at(E, x, -6), `火山口下面 ${x}`).toBe(false)
  })

  it('有海流的話整柱往下游歪', () => {
    for (const d of [-1, 1]) {
      const E = basin(3 * d)
      let down = 0
      let up = 0
      for (let y = 10; y < 40; y += 2) {
        for (let x = 6; x <= 46; x += 4) {
          if (at(E, d * x, y)) down++
          if (at(E, -d * x, y)) up++
        }
      }
      expect(down).toBeGreaterThan(20)
      expect(up).toBeLessThan(0.2 * down)
    }
  })

  /** 整個畫面都是 ob（亮度 0.5），煙蓋滿 s 成：變成煙的、完全沒碰到的各佔幾成，平均多亮 */
  const paint = (ob: number, s: number): { smoke: number; clear: number; mean: number } => {
    const E = basin()
    const W = 60
    const H = 30
    const mps = 0.24
    const f: Field = makeField(W, H)
    f.sv.fill(0.5)
    f.sm.fill(MAT.HULL)
    f.so.fill(ob)
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const x = -8 + i * SX * mps
        const y = 45 - j * SY * mps
        smokeCell(E, x + 0.5 * SX * mps, y - 0.5 * SY * mps, s, 0, false, cell)
        cell.s = s
        cell.f = cell.glow = 0
        smokeOver(E, f, j * SY * f.SW + i * SX, x, y, mps, cell, 0)
      }
    }
    const n = f.sv.length
    let smoke = 0
    let clear = 0
    let sum = 0
    for (let k = 0; k < n; k++) {
      sum += f.sv[k]
      if (f.sm[k] === MAT.SMOKE) smoke++
      else if (f.sv[k] === 0.5) clear++
    }
    return { smoke: smoke / n, clear: clear / n, mean: sum / n }
  }

  it('邊緣銳利：蓋滿幾成就是幾成的取樣點有煙，其他的完全沒碰到，中間半透明的很少（濁水的霧才是整片慢慢變淡）', () => {
    let last = 0
    for (const s of [0.2, 0.35, 0.5, 0.65, 0.8, 0.95]) {
      const o = paint(OBJ.WATER, s)
      expect(1 - o.smoke - o.clear, `蓋滿 ${s}`).toBeLessThan(0.12)
      expect(o.smoke, `蓋滿 ${s}`).toBeGreaterThan(last)
      last = o.smoke
    }
    expect(last).toBeGreaterThan(0.95)
  })

  it('不會畫到岩石上（只變暗）；船在煙的前面，只蒙上一點點', () => {
    const rock = paint(OBJ.ROCK, 0.95)
    expect(rock.smoke).toBe(0)
    expect(rock.mean).toBeLessThan(0.25)
    const sub = paint(OBJ.SUB, 0.95)
    expect(sub.smoke).toBe(0)
    expect(sub.mean).toBeGreaterThan(0.5 * (1 - SMOKE.SUB))
  })

  it('煙團的圖樣：高度平均分布（蓋住幾成可以直接當門檻）、上下左右頭尾相接看不出接縫', () => {
    const T = relief()
    const N = RELIEF_N
    const h = new Array<number>(8).fill(0)
    for (let k = 0; k < N * N; k++) h[T[4 * k] >> 5]++
    for (const n of h) expect((8 * n) / (N * N)).toBeCloseTo(1, 1)
    const z = (i: number, j: number): number => T[4 * (j * N + i)]
    let seam = 0
    let inside = 0
    for (let k = 0; k < N; k++) {
      seam += Math.abs(z(0, k) - z(N - 1, k)) + Math.abs(z(k, 0) - z(k, N - 1))
      inside += Math.abs(z(200, k) - z(201, k)) + Math.abs(z(k, 200) - z(k, 201))
    }
    expect(seam).toBeLessThan(2 * inside)
  })
})

describe('火山彈的樣子', () => {
  const MPS = 0.1
  const c: Volcano = {
    x: 0, y: 0, floor: -40, h: 40, halfL: 80, halfR: 80, crater: 5, s: 5, period: 50, phase: 0, seed: 3,
    flowL: 0, flowR: 0, fume: 0, degas: 0, clock: 3, quiet: 0, lag: 0, lagMax: 0, top: 1e3,
  }
  /** 這座火山前 200 秒每一顆飛在水裡的石頭，每 0.2 秒看一次 */
  const each = (cb: (r: ReturnType<typeof newRock>, b: Bomb) => void): void => {
    const o = newVolcNow()
    const r = newRock()
    const b: Bomb = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }
    for (let t = 0; t < 200; t += 0.2) {
      volcNow(c, t, o)
      for (let k = 0; k < BOMBS; k++) {
        if (!rockOf(o, k, MPS, r)) continue
        expect(bombAt(o, k, b)).toBe(true)
        cb(r, b)
      }
    }
  }
  const hit = { v: 0, m: 0 }

  it('看得到的石頭包住打得到船的範圍（不會看起來沒碰到卻被打到）；石塊、紡錘形兩種都有', () => {
    let n = 0
    let spin = 0
    each((r, b) => {
      n++
      if (r.spin) spin++
      expect(r.x).toBe(b.x)
      expect(r.y).toBe(b.y)
      // 最後冷到裂開、一片一片碎掉的時候不算
      if (r.fade < 1) return
      for (let a = 0; a < 6.28; a += 0.5) {
        rockAt(r, Math.cos(a) * b.r, Math.sin(a) * b.r, MPS, 0, hit)
        expect(hit.v).toBeGreaterThan(0)
      }
    })
    expect(n).toBeGreaterThan(300)
    expect(spin / n).toBeGreaterThan(0.1)
    expect(spin / n).toBeLessThan(0.5)
  })

  it('剛噴出來是熔融的（亮、金黃），一片一片結成黑殼、只剩裂縫發光，越來越暗', () => {
    // 照冷熱分三段：剛噴出來、中間、最後
    const all = [0, 0, 0]
    const lava = [0, 0, 0]
    const gold = [0, 0, 0]
    const sum = [0, 0, 0]
    each((r) => {
      if (r.fade < 1) return
      const s = Math.min(2, Math.floor(3 * (1 - r.heat)))
      for (let dx = -r.a; dx <= r.a; dx += 0.5) {
        for (let dy = -r.a; dy <= r.a; dy += 0.5) {
          rockAt(r, dx, dy, MPS, 0, hit)
          if (hit.v < 0.02) continue
          all[s]++
          sum[s] += hit.v
          if (hit.m === MAT.MAGMA) gold[s]++
          if (hit.m === MAT.MAGMA || hit.m === MAT.EMBER || hit.m === MAT.LAVA) lava[s]++
        }
      }
    })
    const part = (a: number[], s: number): number => a[s] / all[s]
    expect(part(lava, 0)).toBeGreaterThan(1.4 * part(lava, 1))
    expect(part(gold, 0)).toBeGreaterThan(0.2)
    expect(part(gold, 2)).toBe(0)
    // 到最後裂縫還在發光（看得到危險）
    expect(part(lava, 2)).toBeGreaterThan(0.1)
    expect(part(sum, 0)).toBeGreaterThan(part(sum, 1))
    expect(part(sum, 1)).toBeGreaterThan(part(sum, 2))
  })

  it('氣泡拖在石頭後面，不會跑到前面', () => {
    const p: Puff = { x: 0, y: 0, v: 0, m: 0, big: false }
    const N = puffsFor(MPS)
    let n = 0
    each((r, b) => {
      const v = Math.hypot(b.vx, b.vy)
      if (v < 6) return
      for (let j = 0; j < N; j += 3) {
        if (!puffAt(r, j, N, p)) continue
        n++
        expect(((p.x - r.x) * b.vx + (p.y - r.y) * b.vy) / v).toBeLessThan(b.r + 0.5)
      }
    })
    expect(n).toBeGreaterThan(1000)
  })
})
