/**
 * 異文的海圖（core/level/guide.ts；密室那一箱撿到才有，見 yiwen.test.ts）。只畫大廳後面的路：
 * 正路從大廳的出口一路到據點，岔路、箱子、別的怪物也只畫後面的（前面的都開過了，標出來只是亂）
 */
import { describe, expect, it } from 'vitest'
import { DOT_M, Guide } from '../../src/core/level/guide'
import { Level } from '../../src/core/level/level'
import { BODY_MID, type LevelPlan, planLevel } from '../../src/core/level/plan'

/** 幫完是密室的關卡（拿得到海圖的）；54 其實是捷徑，只是多看一種地形。7、54 大廳後面還有井主，10、38 千眼在大廳前面 */
const SEEDS = [7, 10, 24, 38, 46, 54]
const draw = (seed: number): { plan: LevelPlan; L: Level; G: Guide; s1: number; m: string } => {
  const plan = planLevel(seed)
  const L = new Level(plan)
  const { s1 } = plan.den!
  return { plan, L, G: new Guide(L, s1), s1, m: `種子 ${seed}` }
}
const all = SEEDS.map(draw)
const at = { x: 0, y: 0 }

describe('異文的海圖', () => {
  it('正路只有一條：從大廳的出口開始、跟真的路線一樣、畫到據點；點跟點之間最多 DOT_M 公尺（放大了也連得起來）', () => {
    for (const { plan, L, G, s1, m } of all) {
      const [way, ...rest] = G.traces
      expect([way.way, way.from, rest.some((t) => t.way)], m).toEqual([true, 0, false])
      const n = way.pts.length / 2
      for (let k = 0; k < n; k++) {
        L.pointAt(s1 + k * DOT_M, at)
        expect(Math.hypot(way.pts[2 * k] - at.x, way.pts[2 * k + 1] - at.y - BODY_MID), m).toBeLessThan(0.01)
      }
      expect(Math.hypot(way.pts[2 * n - 2] - plan.goal.x, way.pts[2 * n - 1] - plan.goal.y - BODY_MID), m).toBeLessThan(DOT_M + 0.01)
      for (const { pts } of G.traces) {
        for (let k = 2; k < pts.length; k += 2) expect(Math.hypot(pts[k] - pts[k - 2], pts[k + 1] - pts[k - 1]), m).toBeLessThan(DOT_M + 0.01)
      }
    }
  })

  it('岔路只畫大廳後面的，一條一條從正路上岔出去、畫到盡頭；打開海圖的時候照「離大廳幾公尺」一路畫出去，不會有一截先跑出來', () => {
    let spurs = 0
    for (const { plan, L, G, s1, m } of all) {
      const back = plan.spurs.filter((p) => L.progress(p.segs[0].ax, p.segs[0].ay) >= s1)
      const side = G.traces.slice(1)
      expect(side.length, m).toBe(back.length)
      spurs += side.length
      side.forEach(({ pts, from }, k) => {
        L.pointAt(s1 + from, at)
        expect(Math.hypot(pts[0] - at.x, pts[1] - at.y - BODY_MID), m).toBeLessThan(1)
        const { end } = back[k]
        expect(Math.hypot(pts[pts.length - 2] - end.x, pts[pts.length - 1] - end.y - BODY_MID), m).toBeLessThan(DOT_M + 0.01)
        // 點照整條岔路一路量過去：轉彎的地方沒有多一點、少一點
        const len = back[k].segs.reduce((n, g) => n + Math.hypot(g.bx - g.ax, g.by - g.ay), 0)
        expect(Math.abs((pts.length / 2) * DOT_M - len), m).toBeLessThan(DOT_M)
        expect(from + (pts.length / 2) * DOT_M, m).toBeLessThanOrEqual(G.length)
      })
    }
    expect(spurs).toBeGreaterThan(SEEDS.length)
  })

  it('後面死路裡的箱子都標出來，前面的不標（沒掃到的還是不知道）', () => {
    let [lit, old] = [0, 0]
    for (const { plan, L, s1, m } of all) {
      const { items } = L.salvage
      plan.spurs.forEach(({ segs, end }) => {
        const k = plan.caches.findIndex((c) => Math.hypot(c.x - end.x, c.y - end.y) < 40)
        if (k < 0) return
        const back = L.progress(segs[0].ax, segs[0].ay) >= s1
        expect(items[k].found, `${m} 第 ${k} 箱`).toBe(back)
        if (back) lit++
        else old++
      })
    }
    expect(Math.min(lit, old)).toBeGreaterThan(3)
  })

  it('別的怪物住哪裡也標出來：後面的千眼（第幾隻，被消滅了就不畫）、井主的井', () => {
    let [eyes, lords] = [0, 0]
    for (const { plan, G, s1, m } of all) {
      const want = plan.lairs.map((l, k) => (l.s0 > s1 ? k : -2)).filter((k) => k >= 0)
      expect(G.beasts.filter((b) => b.k >= 0).map((b) => b.k), m).toEqual(want)
      for (const b of G.beasts) if (b.k >= 0) expect([b.x, b.y], m).toEqual([plan.lairs[b.k].x, plan.lairs[b.k].y])
      const well = G.beasts.filter((b) => b.k < 0)
      expect(well.length, m).toBe(plan.well && plan.well.s0 > s1 ? 1 : 0)
      for (const b of well) expect(b.y > plan.well!.box.y0 && b.y < plan.well!.box.y1, m).toBe(true)
      eyes += want.length
      lords += well.length
    }
    expect(eyes).toBeGreaterThan(0)
    expect(lords).toBeGreaterThan(0)
  })
})
