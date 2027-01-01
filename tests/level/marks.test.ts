/** 關卡的測試（整套在看什麼見 util.ts）：沿路的信標（記進度、從那裡接著開）、終點的船塢閘門（放哪裡、多大、過關以後自動進港、不再 ping） */
import { describe, expect, it } from 'vitest'
import { CaveShape } from '../../src/core/level/cave'
import { MAT } from '../../src/core/grid'
import { hazardAt, newHaz } from '../../src/core/level/env'
import { HOME, homeAt } from '../../src/core/level/home'
import { BODY_MID, type Box, GOAL_R, planLevel, TRAIN_SEED, TRAINING } from '../../src/core/level/plan'
import { resume, snapshot } from '../../src/core/level/progress'
import { clearance, level, run } from './util'

const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1)

describe('信標', () => {
  it('每一關兩座以上，照路線的順序，跟起點、終點、別的信標隔得開；底下插得到地板；不在千眼的地盤裡；新手關沒有', () => {
    for (const seed of SEEDS) {
      const p = planLevel(seed)
      const cave = new CaveShape(p)
      expect(p.marks.length, `種子 ${seed}`).toBeGreaterThanOrEqual(2)
      p.marks.forEach((m, k) => {
        const at = `種子 ${seed} 第 ${k} 座`
        if (k) expect(m.s, at).toBeGreaterThan(p.marks[k - 1].s)
        for (const q of [p.start, p.goal, ...p.marks.slice(0, k)]) expect(Math.hypot(q.x - m.x, q.y - m.y), at).toBeGreaterThan(200)
        cave.column(m.x)
        expect(cave.density(m.x, m.floor - 0.3), at).toBeGreaterThan(0)
        for (let y = m.floor + 0.5; y < m.y + BODY_MID; y += 0.5) expect(cave.density(m.x, y), at).toBeLessThan(0)
        for (const l of p.lairs) for (const b of l.turf) expect(m.x > b.x0 && m.x < b.x1 && m.y > b.y0 && m.y < b.y1, at).toBe(false)
      })
    }
    expect(planLevel(TRAIN_SEED, TRAINING).marks).toHaveLength(0)
  }, 60_000)

  it('開進圈裡就記下來；從那裡接著開：損傷、撿到的、壞過幾次、燈和自動聲納都還在，船沒有卡在岩石裡', () => {
    const w = level(1)
    const L = w.level!
    expect(snapshot(w)).toBeNull()
    const m = L.plan.marks[1]
    w.teleport(m.x, m.y)
    run(w, 0.1)
    expect(L.mark).toBe(1)
    // 回頭開進已經過了的：不會退回去
    w.teleport(L.plan.marks[0].x, L.plan.marks[0].y)
    run(w, 0.1)
    expect(L.mark).toBe(1)
    w.dent = 0.4
    w.belly = 0.3
    w.propWear = 0.2
    w.sub.light = false
    w.autoPing = false
    w.blackouts = 2
    w.mauls = 1
    w.faults.total = 5
    w.faults.repaired = 4
    w.faults.seen[2] = 3
    L.salvage.plates = 1
    L.salvage.items[0].found = L.salvage.items[0].taken = true
    if (L.eyes[0]) L.eyes[0].bites = 2
    // 存進瀏覽器是 JSON
    const p = JSON.parse(JSON.stringify(snapshot(w)!))
    const v = level(1)
    expect(resume(v, p)).toBe(true)
    expect(snapshot(v)).toEqual(p)
    expect(Math.hypot(v.sub.x - m.x, v.sub.y - m.y)).toBeLessThan(0.01)
    expect(clearance(v, m.x, m.y, 0, v.sub.k)).toBeGreaterThan(0)
    expect(v.level!.salvage.taken).toBe(1)
    run(v, 1)
    expect(v.faults.active).toBe(0)
  }, 30_000)

  it('損傷滿了才接著開：退一點，不會一打開就破洞；地形對不起來（別的版本）就不能用，不動它', () => {
    const w = level(2)
    const m = w.level!.plan.marks[0]
    w.teleport(m.x, m.y)
    run(w, 0.1)
    const p = { ...snapshot(w)!, dent: 1, belly: 1 }
    const v = level(2)
    expect(resume(v, p)).toBe(true)
    run(v, 1)
    expect(v.dent).toBeLessThan(1)
    expect(v.belly).toBeLessThan(1)
    expect(v.faults.active).toBe(0)
    const o = level(2)
    const x = o.sub.x
    expect(resume(o, { ...p, x: p.x + GOAL_R + 1 })).toBe(false)
    expect(resume(o, { ...p, k: 99 })).toBe(false)
    expect(o.sub.x).toBe(x)
    expect(o.level!.mark).toBe(-1)
  }, 30_000)

  it('井主放進關卡以前存的：有千眼的小孩的關卡，千眼換了地方、少一個箱子，對不起來就從頭開；別的關卡照樣接得上', () => {
    for (const [seed, ok] of [[22, false], [2, true]] as const) {
      const w = level(seed)
      const m = w.level!.plan.marks[0]
      w.teleport(m.x, m.y)
      run(w, 0.1)
      const { lord, ...old } = snapshot(w)!
      expect(lord, `種子 ${seed}`).toBeDefined()
      const v = level(seed)
      expect(resume(v, old), `種子 ${seed}`).toBe(ok)
      expect(v.level!.mark, `種子 ${seed}`).toBe(ok ? 0 : -1)
    }
  }, 30_000)
})

describe('終點附近', () => {
  it('沒有特殊地形（使用者要求的：基地不會蓋在大火山旁邊）：最後一段路、門的前後沒有冰、濁水、海流、熱泉、礦石、斷崖；火山離得很遠，在門口看不到；一直待在那裡也不會燙、不會被推', () => {
    const H = newHaz()
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      const { goal, home } = p
      const last = p.legs[p.legs.length - 1]
      const m = `種子 ${seed}`
      expect([last.biome, last.act === 'volcano' || last.act === 'ice'], m).toEqual(['cave', false])
      // 終點、門、最後一格路線的後半段（前半段接著上一格，那裡可以有別的）
      const pts = [goal, { x: goal.x + 60 * home.dir, y: goal.y }]
      const segs = p.segs.slice(last.seg0, last.seg1)
      for (const s of segs.slice(segs.length >> 1)) pts.push({ x: s.bx, y: s.by })
      const over = (b: Box, x: number, y: number): boolean => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1
      for (const { x, y } of pts) {
        for (const z of p.zones) if (over(z, x, y + BODY_MID)) expect([z.ice, z.cold, z.surge, z.fx, z.fy, z.fog >= 0.4], m).toEqual([0, 0, 0, 0, 0, false])
        for (const b of [...p.charges, ...p.ores, ...p.cliffs.map((c) => ({ x0: c.x0, x1: c.x1, y0: c.yb, y1: c.yt }))]) expect(over(b, x, y + BODY_MID), m).toBe(false)
        for (const v of p.vents) expect(Math.abs(v.x - x) > 6 || Math.abs(v.y - y) > 40, `${m} 熱泉`).toBe(true)
        for (let t = 0; t < 60; t += 0.5) {
          hazardAt(p, x, y + BODY_MID, 0, 0, t, H)
          expect(H.burn, `${m} 燙`).toBeLessThan(0.01)
        }
      }
      for (const v of p.volcanoes) expect(Math.hypot(v.x - goal.x, v.y - goal.y), `${m} 火山`).toBeGreaterThan(80)
    }
  }, 60_000)
})

describe('船塢閘門', () => {
  const o = { v: 0, mat: 0 }
  /** 門的一塊範圍裡每一點的樣子：g 門開多少、t 幾秒 */
  const scan = (x: number, y0: number, y1: number, g: number, t: number, each: (v: number, mat: number) => void): void => {
    for (let v = y0; v < y1; v += 0.1) {
      for (let u = -x; u < x; u += 0.1) {
        homeAt(u, v, t, 0.1, g, o)
        each(o.v, o.mat)
      }
    }
  }

  it('就是一扇門：關著的時候沒有亮著的窗戶、門框上面沒有東西在動（使用者決定拿掉管制室和人影）', () => {
    scan(HOME.W, 0, HOME.TOP, 0, 3, (_, mat) => expect(mat).not.toBe(MAT.PORT))
    const look = (t: number): number[] => {
      const out: number[] = []
      scan(HOME.W, HOME.OH + 1.8, HOME.TOP, 0, t, (v, mat) => out.push(v, mat))
      return out
    }
    expect(look(11)).toEqual(look(3))
  })

  it('外面很舊、三成左右生鏽，鏽跟著門板走；裡面昏暗、不生鏽', () => {
    let n = 0
    let rust = 0
    scan(HOME.W, 0, HOME.TOP, 0, 3, (_, mat) => {
      if (mat === 0 || mat === MAT.BEAM) return
      n++
      if (mat === MAT.HULL_RUST) rust++
    })
    expect(rust / n).toBeGreaterThan(0.22)
    expect(rust / n).toBeLessThan(0.38)
    // 開一半：門板上的每一點都是關著的時候那一點搬過去的（避開門栓、上面垂下來的鏽、下面的泥）
    let same = 0
    let all = 0
    for (const v of [4.6, 5.4, 10.2, 11.1, 14.6]) {
      for (let u = 7.5; u > 5.5; u -= 0.1) {
        homeAt(u, v, 3, 0.1, 0.4, o)
        const a = [o.v, o.mat]
        homeAt(u - 0.4 * HOME.SLIDE, v, 3, 0.1, 0, o)
        all++
        if (Math.abs(a[0] - o.v) < 1e-6 && a[1] === o.mat) same++
      }
    }
    expect(same / all).toBeGreaterThan(0.95)
    // 全開：看進去
    let sum = 0
    let k = 0
    scan(7, 1, 16, 1, 3, (v, mat) => {
      expect(mat).not.toBe(MAT.HULL_RUST)
      sum += v
      k++
    })
    expect(sum / k).toBeGreaterThan(0.15)
    expect(sum / k).toBeLessThan(0.3)
  })

  it('大部分的關放得下最大的（兩倍）；門洞是空的（沒有岩石、石柱、大石頭擋住），在終點的房間裡面', () => {
    let big = 0
    for (const seed of SEEDS) {
      const p = planLevel(seed)
      const cave = new CaveShape(p)
      const h = p.home
      if (h.s === 2) big++
      expect(h.s, `種子 ${seed}`).toBeGreaterThanOrEqual(1)
      expect(Math.sign(h.x - p.goal.x), `種子 ${seed}`).toBe(h.dir)
      for (let u = -8; u <= 8; u++) {
        const x = h.x + u * h.s
        expect(cave.column(x), `種子 ${seed}`).toBeFalsy()
        for (let v = 2; v <= 15; v++) expect(cave.density(x, h.y + v * h.s), `種子 ${seed} 門洞 (${u}, ${v})`).toBeLessThan(0)
      }
    }
    expect(big).toBeGreaterThan(0.75 * SEEDS.length)
  }, 60_000)

  it('船靠近門就開、開走就關；過關以後自動進港、門在後面關上才結算；進港以後不發聲納（自動的、按空白鍵的都不發）', () => {
    // 5：門比較小的；1：兩倍大的
    for (const seed of [1, 5]) {
      const w = level(seed)
      const L = w.level!
      const { goal, home } = L.plan
      const at = `種子 ${seed}`
      run(w, 0.5)
      expect(L.gate, at).toBe(0)
      w.teleport(goal.x - home.dir * (GOAL_R + 1), goal.y, home.dir)
      run(w, 0.5)
      expect(L.done, at).toBe(false)
      expect(L.gate, at).toBeGreaterThan(0)
      w.autoPing = true
      w.teleport(goal.x, goal.y, home.dir)
      run(w, 0.1)
      expect(L.done, at).toBe(true)
      const n = w.pingCount
      let shut = 0
      run(w, 40, () => {
        if (!Number.isNaN(L.lockT)) return
        w.action()
        if (L.berthed) shut++
      })
      expect(w.pingCount, at).toBe(n)
      expect(L.berthed, at).toBe(true)
      expect(shut, at).toBeGreaterThan(30)
      expect(L.gate, at).toBe(0)
      expect(L.lockT - L.doneAt, at).toBeLessThan(25)
      expect(Math.abs(w.sub.x - home.x), at).toBeLessThan(1)
      expect(Math.abs(w.sub.y - home.y - HOME.BERTH * home.s), at).toBeLessThan(1)
      // 船尾對著鏡頭（船頭朝門裡面）
      expect(w.sub.kz, at).toBeLessThan(-0.99)
    }
  }, 60_000)
})
