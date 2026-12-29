/** 跟 clear.test.ts 一樣，查種子 4～6（拆成兩個檔案才會同時跑） */
import { describe, it } from 'vitest'
import { routeClear } from './util'

describe('關卡：開得過去', () => {
  for (const seed of [4, 5, 6]) {
    it(`種子 ${seed}：整條路線、每一條支線上碰撞框（朝左朝右、俯仰、上下晃到最大）離岩石都還有 0.8 公尺以上`, () => routeClear(seed), 30_000)
  }
})
