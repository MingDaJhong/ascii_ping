/** 關卡的測試（整套在看什麼見 util.ts）：照著路線、支線一點一點查：碰撞框離岩石都還有空間（幾何，不用開）。種子 1～3 和窄縫（4～6 在 clear-more.test.ts，兩個檔案同時跑） */
import { describe, expect, it } from 'vitest'
import { level, routeClear, segClearance } from './util'

describe('關卡：開得過去', () => {
  for (const seed of [1, 2, 3]) {
    it(`種子 ${seed}：整條路線、每一條支線上碰撞框（朝左朝右、俯仰、上下晃到最大）離岩石都還有 0.8 公尺以上`, () => routeClear(seed), 30_000)
  }

  it('窄縫真的窄：最斜、晃到最大的時候，每一段窄縫碰撞框外面都不到 4 公尺，每一關最窄的地方不到 2.5 公尺（但都還過得去）', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const w = level(seed)
      let narrowest = Infinity
      for (const sg of w.level!.plan.segs.filter((s) => s.kind === 'squeeze')) {
        const m = segClearance(w, sg)
        expect(m, `種子 ${seed}`).toBeLessThan(4)
        expect(m, `種子 ${seed}`).toBeGreaterThan(0.8)
        narrowest = Math.min(narrowest, m)
      }
      expect(narrowest, `種子 ${seed}`).toBeLessThan(2.5)
    }
  })
})
