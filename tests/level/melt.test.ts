/** 關卡的測試（整套在看什麼見 util.ts）：冰和火山的熱分得開：熱不穿過岩石，熱得到的那一段冰洞把冰退掉（level/melt.ts） */
import { describe, expect, it } from 'vitest'
import { CaveShape } from '../../src/core/level/cave'
import { bombAt, BOMBS, BURST, flowAbove, hazardAt, newHaz, newVolcNow, volcNow } from '../../src/core/level/env'
import { heatOpen, meltDist } from '../../src/core/level/melt'
import { type LevelPlan, planLevel } from '../../src/core/level/plan'
import { FAULT } from '../../src/core/fault'
import { TMAT } from '../../src/core/terrain'
import { AFTER_T, COOL, GRACE, ICE_HOT, RESTART, SHUT_T, type World } from '../../src/core/world'
import { run, sea } from './util'

/** 有冰退掉的關、大洞窟接冰洞的關（1、11 以前隔著岩石、在大洞窟邊上會熱） */
const SEEDS = [1, 4, 7, 11, 16, 19, 30, 38]

/** 冰的路段上每 step 公尺一點 */
function icePoints(p: LevelPlan, step: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  for (const l of p.legs) {
    if (l.biome !== 'ice') continue
    for (const s of p.segs.slice(l.seg0, l.seg1)) {
      const n = Math.max(1, Math.round(Math.hypot(s.bx - s.ax, s.by - s.ay) / step))
      for (let i = 0; i < n; i++) out.push({ x: s.ax + ((s.bx - s.ax) * i) / n, y: s.ay + ((s.by - s.ay) * i) / n })
    }
  }
  return out
}

describe('關卡：冰和火山的熱分得開', () => {
  it('還有冰的地方火山燙不到（最多一點點餘溫），冰退掉的地方水也不冷', () => {
    const H = newHaz()
    let bare = 0
    for (const seed of SEEDS) {
      const p = planLevel(seed)
      // 只看火山：冰洞裡的冷泉不會熱
      const plan: LevelPlan = { ...p, vents: [] }
      for (const { x, y } of icePoints(p, 12)) {
        const near = p.volcanoes.some((c) => Math.hypot(c.x - x, c.y - y) < 260 * Math.sqrt(c.s))
        const melted = meltDist(p, x, y) === 0
        if (melted) bare++
        if (!near) continue
        let heat = 0
        let hot = 0
        let cold = 0
        for (let t = 0; t < 60; t += 0.1) {
          hazardAt(plan, x, y, 0, 0, t, H)
          heat = Math.min(1, heat + (H.burn - COOL * heat) * 0.1)
          hot = Math.max(hot, heat)
          cold = Math.max(cold, H.cold)
        }
        const m = `種子 ${seed} (${x.toFixed(0)}, ${y.toFixed(0)})`
        if (melted) expect(cold, `${m} 冷`).toBeLessThan(0.05)
        else expect(hot, `${m} 熱`).toBeLessThan(0.15)
      }
    }
    expect(bare).toBeGreaterThan(20)
  })

  it('冰退掉只換岩石的種類（冰、結冰的岩石 → 岩石），岩壁的形狀一點都不變', () => {
    let changed = 0
    for (const seed of [4, 19, 30]) {
      const p = planLevel(seed)
      expect(p.melts.length, `種子 ${seed}`).toBeGreaterThan(0)
      const a = new CaveShape({ ...p, melts: [] })
      const b = new CaveShape(p)
      for (const m of p.melts) {
        for (let x = m.x0 - 20; x < m.x1 + 20; x += 3) {
          const solid = a.column(x)
          expect(b.column(x)).toBe(solid)
          if (solid) continue
          for (let y = m.y0 - 15; y < m.y1 + 15; y += 3) {
            const d = a.density(x, y)
            const ma = a.mat
            expect(b.density(x, y)).toBe(d)
            if (b.mat === ma) continue
            changed++
            expect(ma === TMAT.ICE || ma === TMAT.ICED).toBe(true)
            expect(b.mat).toBe(TMAT.ROCK)
          }
        }
      }
    }
    expect(changed).toBeGreaterThan(200)
  })

  it('火山的熱傳得到自己的火山口上面；火山彈不會穿過地板、熔岩流正下方隔著岩石的那一層不燙', () => {
    const o = newVolcNow()
    const B = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }
    let bombs = 0
    for (const seed of SEEDS) {
      for (const c of planLevel(seed).volcanoes) {
        expect(heatOpen(c, c.x, c.y + 6), `種子 ${seed} 火山 ${c.x.toFixed(0)}`).toBe(1)
        for (let t = 0; t < 60; t += 0.25) {
          const s = volcNow(c, t, o)
          expect(flowAbove(s, c.x, c.floor - 40)).toBe(-1)
          if (s.type !== BURST) continue
          for (let k = 0; k < BOMBS; k++) {
            if (!bombAt(s, k, B)) continue
            bombs++
            expect(B.y).toBeGreaterThanOrEqual(c.floor)
          }
        }
      }
    }
    expect(bombs).toBeGreaterThan(100)
  })
})

describe('關卡：過熱停機不會一直重來', () => {
  /** 剛冷到可以重新啟動 */
  const restart = (w: World): void => {
    w.off = true
    w.offT = 1e-3
    w.heat = RESTART - 0.01
    run(w, 1 / 30, () => (w.input.x = 1))
    expect(w.off).toBe(false)
  }
  const full = (w: World, s: number): void => run(w, s, () => (w.input.x = 1))

  it('重新啟動以後一直全速：引擎餘熱最多再停機一次，之後不再有餘熱', () => {
    const w = sea({})
    restart(w)
    const n0 = w.shutdowns
    full(w, 90)
    expect(w.shutdowns).toBe(n0 + 1)
    expect(w.off).toBe(false)
    expect(w.afterHeat).toBe(0)
    // 換個地方重新開始：下一次停機照樣有餘熱
    w.teleport(0, 0)
    restart(w)
    expect(w.afterHeat).toBeGreaterThan(AFTER_T - 0.1)
  })

  it('冷的水裡散熱快：餘熱裡一直全速也不會停機', () => {
    const w = sea({ cold: 0.3 })
    restart(w)
    const n0 = w.shutdowns
    full(w, GRACE + AFTER_T + SHUT_T)
    expect(w.shutdowns).toBe(n0)
  })

  it('船殼很熱的時候不會結冰，已經冰封的話冰殼融開：不會一邊冰封、一邊過熱', () => {
    const w = sea({ cold: 1 })
    run(w, 3, () => (w.heat = ICE_HOT + 0.1))
    expect(w.hullIce).toBe(0)
    w.heat = 0
    w.hullIce = 1
    run(w, 1)
    expect(w.faults.has(FAULT.FREEZE)).toBe(true)
    run(w, 0.2, () => (w.heat = ICE_HOT + 0.1))
    expect(w.faults.has(FAULT.FREEZE)).toBe(false)
  })
})
