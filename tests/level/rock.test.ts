/** 關卡的測試（整套在看什麼見 util.ts）：岩石的種類：礦脈區、帶電的礦石、結冰的岩石 */
import { describe, expect, it } from 'vitest'
import { OBJ } from '../../src/core/field'
import { MAT } from '../../src/core/grid'
import { type Charge, CHG_EDGE, CHG_MAX_EACH, type Ore, ORE_EDGE, planLevel, TRAIN_SEED, TRAINING, type LevelPlan } from '../../src/core/level/plan'
import { CaveShape } from '../../src/core/level/cave'
import { chgNear, CHG_HULL, CHG_HULL_R, CHG_NEAR, PL_R, Renderer } from '../../src/core/render'
import { ORE_ECHO, RANGE, SPEED } from '../../src/core/sonar'
import { CHUNK, CHUNK_H, CHUNK_HM, CHUNK_M, STRIDE, TMAT, Y0 } from '../../src/core/terrain'
import { World } from '../../src/core/world'
import { run } from './util'

describe('關卡：礦脈區', () => {
  /** 路線上在礦脈區 o 裡面（離邊 ORE_EDGE + 5 公尺以上）的點 */
  const inside = (p: LevelPlan, o: Ore): { x: number; y: number }[] => {
    const m = ORE_EDGE + 5
    const out: { x: number; y: number }[] = []
    for (let i = 1; i < p.route.length; i++) {
      const a = p.route[i - 1]
      const b = p.route[i]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      for (let s = 0; s < len; s += 4) {
        const x = a.x + ((b.x - a.x) * s) / len
        const y = a.y + ((b.y - a.y) * s) / len
        if (x > o.x0 + m && x < o.x1 - m && y > o.y0 + m && y < o.y1 - m) out.push({ x, y })
      }
    }
    return out
  }

  it('橫的通道、豎井、超大洞窟都可能有；一關一到三塊，路線大約一成在礦脈裡', () => {
    const kinds = new Set<string>()
    let L = 0
    let M = 0
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      expect(p.ores.length, `種子 ${seed}`).toBeGreaterThanOrEqual(1)
      expect(p.ores.length, `種子 ${seed}`).toBeLessThanOrEqual(3)
      for (const o of p.ores) kinds.add(o.kind)
      for (let i = 1; i < p.route.length; i++) {
        const a = p.route[i - 1]
        const b = p.route[i]
        const len = Math.hypot(b.x - a.x, b.y - a.y)
        for (let s = 0; s < len; s += 2) {
          const x = a.x + ((b.x - a.x) * s) / len
          const y = a.y + ((b.y - a.y) * s) / len
          L++
          if (p.ores.some((o) => x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1)) M++
        }
      }
    }
    expect([...kinds].sort()).toEqual(['h', 'v', 'vast'])
    expect(M / L).toBeGreaterThan(0.05)
    expect(M / L).toBeLessThan(0.15)
  })

  it('礦脈區裡的岩壁大部分是礦石、外面沒有；只換岩石的種類，地形的形狀（密度）一模一樣', () => {
    for (const seed of [1, 4]) {
      const p = planLevel(seed)
      const a = new CaveShape(p)
      const b = new CaveShape({ ...p, ores: [] })
      for (const o of p.ores) {
        let surf = 0
        let ore = 0
        const m = ORE_EDGE
        for (let x = o.x0 + m; x < o.x1 - m; x += 1.5) {
          if (a.column(x) !== b.column(x)) throw new Error('column 不一樣')
          for (let y = o.y0 + m; y < o.y1 - m; y += 1.5) {
            const da = a.density(x, y)
            expect(b.density(x, y)).toBe(da)
            expect(b.mat).not.toBe(TMAT.ORE)
            if (Math.abs(da) > 1.5 || a.mat === TMAT.ICE) continue
            surf++
            if (a.mat === TMAT.ORE) ore++
          }
        }
        expect(surf, `種子 ${seed} ${o.kind}`).toBeGreaterThan(30)
        expect(ore / surf, `種子 ${seed} ${o.kind}`).toBeGreaterThan(0.6)
      }
      // 外面（離每一塊都 ORE_EDGE 以上）：路線旁邊的岩壁沒有礦石
      const far = (x: number, y: number): boolean => p.ores.every((o) => x < o.x0 - ORE_EDGE || x > o.x1 + ORE_EDGE || y < o.y0 - ORE_EDGE || y > o.y1 + ORE_EDGE)
      let n = 0
      for (const r of p.route) {
        for (let dx = -30; dx <= 30; dx += 3) {
          const x = r.x + dx
          if (a.column(x)) continue
          for (let dy = -30; dy <= 30; dy += 3) {
            if (!far(x, r.y + dy)) continue
            a.density(x, r.y + dy)
            expect(a.mat).not.toBe(TMAT.ORE)
            n++
          }
        }
      }
      expect(n).toBeGreaterThan(1000)
    }
  })

  it('礦石的回波只有一半（主畫面的回波記憶、小聲納螢幕都是）；一般的岩石不變', () => {
    const p = planLevel(1)
    const o = p.ores[0]
    const at = inside(p, o)
    expect(at.length).toBeGreaterThan(0)
    const q = at[Math.floor(at.length / 2)]
    const make = (plan: LevelPlan): World => {
      const w = new World(1, 0, plan)
      w.autoPing = false
      w.teleport(q.x, q.y, 1)
      w.ping()
      run(w, (RANGE + 10) / SPEED)
      return w
    }
    const w1 = make(p)
    const w2 = make({ ...p, ores: [] })
    let ore = 0
    let rock = 0
    const k0 = Math.floor((q.x - RANGE) / CHUNK_M)
    const k1 = Math.floor((q.x + RANGE) / CHUNK_M)
    const j0 = Math.floor((q.y - RANGE - Y0) / CHUNK_HM)
    const j1 = Math.floor((q.y + RANGE - Y0) / CHUNK_HM)
    for (let n = 0; n < (k1 - k0 + 1) * (j1 - j0 + 1); n++) {
      const k = k0 + (n % (k1 - k0 + 1))
      const j = j0 + Math.floor(n / (k1 - k0 + 1))
      if (!w1.terrain.has(k, j) || !w2.terrain.has(k, j)) continue
      const c1 = w1.terrain.chunk(k, j)
      const c2 = w2.terrain.chunk(k, j)
      for (let b = 0; b < CHUNK_H; b++) {
        for (let a = 0; a < CHUNK; a++) {
          const A2 = c2.echoA[b * CHUNK + a]
          if (!(A2 >= 0.01)) continue // 也跳過沒被波打到的塊（回波記憶是空的）
          const A1 = c1.echoA[b * CHUNK + a]
          if (c1.mat[b * STRIDE + a] === TMAT.ORE) {
            expect(A1 / A2).toBeCloseTo(ORE_ECHO, 5)
            ore++
          } else {
            expect(A1).toBe(A2)
            rock++
          }
        }
      }
    }
    expect(ore).toBeGreaterThan(100)
    expect(rock).toBeGreaterThan(100)
    // 小聲納螢幕：記下了哪些方向碰到的是礦石
    expect(w1.pings[w1.pings.length - 1].ore.some((v) => v === 1)).toBe(true)
    expect(w2.pings[w2.pings.length - 1].ore.every((v) => v === 0)).toBe(true)
  }, 30_000)

  it('礦石的回波消散得非常快：波前掃過那一下看得到，一秒多以後幾乎全沒了（一般的岩壁還在）', () => {
    // 第 9 關橫的通道那一塊（岩壁近：波前很快就掃到）
    const p = planLevel(9)
    const at = inside(p, p.ores.find((o) => o.kind === 'h')!)
    const q = at[Math.floor(at.length / 2)]
    const r = new Renderer()
    /** 探照燈關掉，只看聲納：畫面上亮著的回波有幾個取樣點 */
    const echoes = (w: World): number => {
      const f = r.render(w, 160, 48)
      let n = 0
      for (let k = 0; k < f.sv.length; k++) if (f.so[k] === OBJ.ROCK && (f.sm[k] === MAT.ECHO || f.sm[k] === MAT.ECHO_HOT) && f.sv[k] > 0.05) n++
      return n
    }
    const make = (plan: LevelPlan): World => {
      const w = new World(1, 0, plan)
      w.autoPing = false
      w.sub.light = false
      w.teleport(q.x, q.y, 1)
      r.render(w, 160, 48)
      w.ping()
      return w
    }
    const w1 = make(p)
    const w2 = make({ ...p, ores: [] })
    // 波前剛掃過附近的岩壁（0.6 秒：24 公尺）
    run(w1, 0.6)
    run(w2, 0.6)
    const early = [echoes(w1), echoes(w2)]
    // 再過 1.2 秒：一般的岩壁還留著回波（1～2 秒才褪），礦石的早就沒了
    run(w1, 1.2)
    run(w2, 1.2)
    const late = [echoes(w1), echoes(w2)]
    expect(early[1]).toBeGreaterThan(200)
    expect(early[0]).toBeGreaterThan(early[1] * 0.2)
    expect(late[1]).toBeGreaterThan(200)
    expect(late[0]).toBeLessThan(late[1] * 0.25)
    expect(late[0] / early[0]).toBeLessThan((late[1] / early[1]) * 0.5)
  }, 30_000)

  it('探照燈照到的礦石有自己的顏色（暗暗的金屬色、金色的反光顆粒），畫進 Field', () => {
    const r = new Renderer()
    let seen = 0
    for (let seed = 1; seed <= 12 && seen === 0; seed++) {
      const p = planLevel(seed)
      const o = p.ores.find((o) => o.kind !== 'vast')
      if (!o) continue
      const w = new World(seed, 0, p)
      w.autoPing = false
      for (const q of inside(p, o).filter((_, i) => i % 4 === 0)) {
        for (const face of [1, -1]) {
          w.teleport(q.x, q.y, face)
          run(w, 0.3)
          const f = r.render(w, 160, 48)
          if (f.sm.some((m) => m === MAT.ORE) && f.sm.some((m) => m === MAT.ORE_GLINT)) seen++
        }
      }
    }
    expect(seen).toBeGreaterThan(0)
  }, 60_000)
})

describe('關卡：帶電的礦石區', () => {
  /** 路線上在帶電礦石區 c 裡面（離邊 CHG_EDGE + 2 公尺以上）的點 */
  const inside = (p: LevelPlan, c: Charge): { x: number; y: number }[] => {
    const m = CHG_EDGE + 2
    const out: { x: number; y: number }[] = []
    for (let i = 1; i < p.route.length; i++) {
      const a = p.route[i - 1]
      const b = p.route[i]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      for (let s = 0; s < len; s += 4) {
        const x = a.x + ((b.x - a.x) * s) / len
        const y = a.y + ((b.y - a.y) * s) / len
        if (x > c.x0 + m && x < c.x1 - m && y > c.y0 + m && y < c.y1 - m) out.push({ x, y })
      }
    }
    return out
  }
  const inBox = (r: { x: number; y: number }, c: Charge): boolean => r.x > c.x0 && r.x < c.x1 && r.y > c.y0 && r.y < c.y1
  /** 一格路線上每 4 公尺左右一個點 */
  const legPoints = (p: LevelPlan, leg: LevelPlan['legs'][number]): { x: number; y: number }[] =>
    p.segs.slice(leg.seg0, leg.seg1).flatMap((s) => {
      const n = Math.max(1, Math.round(Math.hypot(s.bx - s.ax, s.by - s.ay) / 4))
      return Array.from({ length: n }, (_, k) => ({ x: s.ax + ((s.bx - s.ax) * (k + 0.5)) / n, y: s.ay + ((s.by - s.ay) * (k + 0.5)) / n }))
    })

  it('每一關至少一塊，橫的大部分的關有、豎井一半以上的關有（有些關的都在熱泉、火山、冰洞、強海流、千眼的地盤、異文的大廳裡、終點附近），各最多 CHG_MAX_EACH 塊；常常整條通道都是；路線從裡面穿過去；不在起點、不跟礦脈區疊在一起；同一個種子每次一樣', () => {
    let whole = 0
    let noFlat = 0
    let noShaft = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      expect(planLevel(seed).charges).toEqual(p.charges)
      const count = (kind: Charge['kind']): number => p.charges.filter((c) => c.kind === kind).length
      expect(p.charges.length, `種子 ${seed}`).toBeGreaterThanOrEqual(1)
      expect(Math.max(count('h'), count('v')), `種子 ${seed}`).toBeLessThanOrEqual(CHG_MAX_EACH)
      if (count('h') === 0) noFlat++
      if (count('v') === 0) noShaft++
      // 整條通道都是：一格路線九成以上在帶電礦石區裡
      if (p.legs.some((leg) => {
        const pts = legPoints(p, leg)
        return pts.filter((r) => p.charges.some((c) => inBox(r, c))).length > pts.length * 0.9
      })) whole++
      for (const c of p.charges) {
        const msg = `種子 ${seed} ${c.kind} x ${c.x0.toFixed(0)}`
        expect(inside(p, c).length, msg).toBeGreaterThan(3)
        expect(p.start.x > c.x0 && p.start.x < c.x1 && p.start.y > c.y0 && p.start.y < c.y1, msg).toBe(false)
        for (const o of p.ores) expect(c.x0 < o.x1 && c.x1 > o.x0 && c.y0 < o.y1 && c.y1 > o.y0, msg).toBe(false)
      }
    }
    expect(noFlat).toBeLessThanOrEqual(12)
    expect(noShaft).toBeLessThanOrEqual(18)
    expect(whole).toBeGreaterThanOrEqual(8)
  })

  it('不放在火山推得到的地方：一噴就被推去撞岩壁，小心開也躲不掉（使用者要求）', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      for (const c of p.charges) {
        for (const r of inside(p, c)) {
          for (const v of p.volcanoes) {
            // 上下：山腳到噴發柱大概的高度（或洞頂）
            if (r.y < v.floor || r.y > Math.min(v.top, v.y + 60 * v.s)) continue
            expect(Math.abs(r.x - v.x), `種子 ${seed} 火山 ${v.x.toFixed(0)}`).toBeGreaterThan(10 + 30 * v.s ** 0.6)
          }
        }
      }
    }
  })

  it('地熱的路段一點都不放，零星的熱泉推得到的地方也不放（使用者要求）；新手關也一樣', () => {
    let pairs = 0
    for (let seed = 0; seed <= 40; seed++) {
      const p = seed === 0 ? planLevel(TRAIN_SEED, TRAINING) : planLevel(seed)
      const m = seed === 0 ? '新手關' : `種子 ${seed}`
      for (const leg of p.legs) {
        if (leg.biome !== 'vent') continue
        for (const r of legPoints(p, leg)) expect(p.charges.some((c) => inBox(r, c)), `${m} 地熱 ${r.x.toFixed(0)}`).toBe(false)
      }
      for (const c of p.charges) {
        for (const r of inside(p, c)) {
          for (const v of p.vents) {
            if (v.dir < 0 || r.y < v.floor || r.y > v.y + v.h) continue
            pairs++
            // 停著不動被噴，橫著差 24 公尺以外就完全推不動（用真的船量的）
            expect(Math.abs(r.x - v.x), `${m} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(24)
          }
        }
      }
    }
    // 真的有比到（不是剛好都在不同的高度）
    expect(pairs).toBeGreaterThan(100)
  })

  it('區域裡的岩壁大部分是帶電的礦石、外面沒有；只換岩石的種類，地形的形狀（密度）一模一樣', () => {
    for (const seed of [1, 2]) {
      const p = planLevel(seed)
      const a = new CaveShape(p)
      const b = new CaveShape({ ...p, charges: [] })
      for (const c of p.charges) {
        let surf = 0
        let chg = 0
        const m = CHG_EDGE
        for (let x = c.x0 + m; x < c.x1 - m; x += 1.5) {
          if (a.column(x) !== b.column(x)) throw new Error('column 不一樣')
          for (let y = c.y0 + m; y < c.y1 - m; y += 1.5) {
            const da = a.density(x, y)
            expect(b.density(x, y)).toBe(da)
            expect(b.mat).not.toBe(TMAT.CHARGE)
            if (Math.abs(da) > 1.5 || a.mat === TMAT.ICE) continue
            surf++
            if (a.mat === TMAT.CHARGE) chg++
          }
        }
        expect(surf, `種子 ${seed} ${c.kind}`).toBeGreaterThan(30)
        expect(chg / surf, `種子 ${seed} ${c.kind}`).toBeGreaterThan(0.5)
      }
      // 外面（離每一塊都 CHG_EDGE 以上）：路線旁邊的岩壁沒有帶電的礦石
      const far = (x: number, y: number): boolean =>
        p.charges.every((c) => x < c.x0 - CHG_EDGE || x > c.x1 + CHG_EDGE || y < c.y0 - CHG_EDGE || y > c.y1 + CHG_EDGE)
      let n = 0
      for (const r of p.route) {
        for (let dx = -30; dx <= 30; dx += 3) {
          const x = r.x + dx
          if (a.column(x)) continue
          for (let dy = -30; dy <= 30; dy += 3) {
            if (!far(x, r.y + dy)) continue
            a.density(x, r.y + dy)
            expect(a.mat).not.toBe(TMAT.CHARGE)
            n++
          }
        }
      }
      expect(n).toBeGreaterThan(1000)
    }
  })

  it('帶電的礦石自己發光（燈關著也看得到），岩壁上冒火花；船越近越亮', () => {
    // 離船身多近：碰到是 1，CHG_NEAR 公尺外是 0，越近越大；船身是橫的（照俯仰轉）
    expect(chgNear(0, 0, 1, 0)).toBe(1)
    expect(chgNear(CHG_HULL + CHG_HULL_R + CHG_NEAR + 0.1, 0, 1, 0)).toBe(0)
    expect(chgNear(0, CHG_HULL_R + 2, 1, 0)).toBeGreaterThan(chgNear(0, CHG_HULL_R + 4, 1, 0))
    expect(chgNear(0, CHG_HULL, 0, 1)).toBe(1)
    const r = new Renderer()
    const p = planLevel(1)
    const w = new World(1, 0, p)
    w.autoPing = false
    w.sub.light = false
    let glow = 0
    let spark = 0
    for (const c of p.charges) {
      for (const q of inside(p, c).filter((_, i) => i % 6 === 0)) {
        w.teleport(q.x, q.y, 1)
        run(w, 0.3)
        const f = r.render(w, 160, 48)
        let g = false
        let z = false
        for (let k = 0; k < f.sm.length; k++) {
          if (f.so[k] !== OBJ.ROCK) continue
          if (f.sm[k] === MAT.CHARGE) g = true
          else if (f.sm[k] === MAT.ZAP) z = true
        }
        if (g) glow++
        if (z) spark++
      }
    }
    expect(glow).toBeGreaterThan(3)
    expect(spark).toBeGreaterThan(0)
  }, 60_000)

  it('帶電的礦石外面 PL_R 公尺以內的海水裡有電漿（只在帶電的那幾叢外面），光絲會動；拿掉帶電的礦石區就沒有', () => {
    const r = new Renderer()
    const p = planLevel(1)
    const plain = { ...p, charges: [] }
    const w = new World(1, 0, p)
    const v = new World(1, 0, plain)
    for (const o of [w, v]) {
      o.autoPing = false
      o.sub.light = false
    }
    let seen = 0
    let moved = 0
    let bad = 0
    let none = 0
    for (const c of p.charges) {
      for (const q of inside(p, c).filter((_, i) => i % 6 === 0)) {
        w.teleport(q.x, q.y, 1)
        run(w, 0.3)
        const f = r.render(w, 160, 48)
        const a = Uint8Array.from(f.sm)
        let n = 0
        for (let k = 0; k < f.sm.length; k++) {
          if (f.sm[k] !== MAT.PLASMA) continue
          n++
          // 每一點：海水、離岩壁 PL_R 以內、這一格的岩石種類是帶電的
          const x = r.x0 + ((k % f.SW) + 0.5) * r.mps
          const y = r.y0 - (Math.floor(k / f.SW) + 0.5) * r.mps
          const ds = w.terrain.sdf(x, y)
          if (f.so[k] !== OBJ.WATER || ds < 0 || ds >= PL_R || w.terrain.matAt(x, y) !== TMAT.CHARGE) bad++
        }
        if (n > 0) seen++
        // 同一個鏡頭過一下子再畫：光絲扭動、閃爍
        w.t += 0.4
        const g = r.render(w, 160, 48)
        let d = 0
        for (let k = 0; k < g.sm.length; k++) if ((a[k] === MAT.PLASMA) !== (g.sm[k] === MAT.PLASMA)) d++
        if (d > 0) moved++
        // 同一個地方、沒有帶電的礦石區：沒有電漿
        v.teleport(q.x, q.y, 1)
        run(v, 0.3)
        const h = r.render(v, 160, 48)
        for (let k = 0; k < h.sm.length; k++) if (h.sm[k] === MAT.PLASMA) none++
      }
    }
    expect(bad).toBe(0)
    expect(seen).toBeGreaterThan(3)
    expect(moved).toBeGreaterThan(3)
    expect(none).toBe(0)
  }, 60_000)
})

describe('關卡：結冰的岩石', () => {
  it('冰的路段四周的岩壁幾乎都是冰、結冰的岩石，別的環境幾乎沒有；只換岩石的種類，地形的形狀（密度）一模一樣', () => {
    for (const seed of [1, 2, 3, 4]) {
      const p = planLevel(seed)
      const a = new CaveShape(p)
      // 同一關，但是把冰的路段當成一般的洞穴
      const b = new CaveShape({ ...p, legs: p.legs.map((l) => (l.biome === 'ice' ? { ...l, biome: 'cave' as const } : l)) })
      const n = { ice: 0, other: 0 }
      const iced = { ice: 0, other: 0 }
      const frost = { ice: 0, other: 0 }
      for (const l of p.legs) {
        const k = l.biome === 'ice' ? 'ice' : 'other'
        for (const s of p.segs.slice(l.seg0, l.seg1)) {
          for (let u = 0; u < 1; u += 0.25) {
            const x = s.ax + (s.bx - s.ax) * u
            const y = s.ay + (s.by - s.ay) * u
            expect(a.column(x)).toBe(b.column(x))
            for (let dy = -30; dy <= 30; dy += 0.75) {
              const d = a.density(x, y + dy)
              if (b.density(x, y + dy) !== d) throw new Error(`種子 ${seed}：形狀不一樣 (${x}, ${y + dy})`)
              expect(b.mat).not.toBe(TMAT.ICED)
              // 只看岩壁的表面
              if (Math.abs(d) > 1.5) continue
              n[k]++
              if (a.mat === TMAT.ICED) iced[k]++
              if (a.mat === TMAT.ICE) frost[k]++
            }
          }
        }
      }
      const m = `種子 ${seed}`
      expect(n.ice, m).toBeGreaterThan(100)
      expect((iced.ice + frost.ice) / n.ice, m).toBeGreaterThan(0.85)
      expect(iced.ice / n.ice, m).toBeGreaterThan(0.3)
      // 只有緊鄰冰洞的那一兩段沾到一點（種子 1 有三段貼著一個很高的冰洞）
      expect(iced.other / n.other, m).toBeLessThan(0.07)
    }
  })
})
