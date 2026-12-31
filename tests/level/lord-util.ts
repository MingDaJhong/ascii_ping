/** 井主的測試共用的工具（lord、gem、curse 三個檔）：叫牠出來、從千眼的窩裡偷小孩。牠還沒放進關卡（well.ts 的 LORD_ON），要叫才有 */
import { expect } from 'vitest'
import type { Eyes } from '../../src/core/level/eyes'
import { GEM, type Gem } from '../../src/core/level/gem'
import type { Lord } from '../../src/core/level/lord'
import { BODY_MID, LEVEL_1, type LevelPlan, planLevel } from '../../src/core/level/plan'
import type { World } from '../../src/core/world'
import { reuse, run, until } from './util'

/** 有合適的井的關卡 */
export const WELLS = [2, 6, 8, 22, 27, 32]
/** 井前面有一條夠深的死路，千眼睡在裡面守著牠的小孩的關卡（22 直的、77 橫的） */
export const GEMS = [7, 13, 22, 53, 77, 86]

const plans = new Map<number, LevelPlan>()
export const withLord = (seed: number): LevelPlan => {
  if (!plans.has(seed)) plans.set(seed, planLevel(seed, LEVEL_1, true))
  return plans.get(seed)!
}

/** 畫面跟電腦上差不多大（牠在不在畫面裡、鏡頭看得到多少都照這個算） */
export function seat(w: World): World {
  w.viewW = 104
  w.viewH = 58
  w.sub.light = false
  return w
}

/** 有井主的一關，船放在井裡；k 同 ?lord= */
export function meet(seed: number, k: number): { w: World; L: Lord } {
  const w = seat(reuse(seed, withLord(seed)))
  const lv = w.level!
  const p = { x: 0, y: 0 }
  lv.pointAt(lv.lordAt(k), p)
  w.teleport(p.x, p.y, lv.faceAt(lv.lordAt(k)), true)
  lv.lord!.debug(w, k)
  return { w, L: lv.lord! }
}

/** 小孩的媽媽 */
export const mother = (w: World): Eyes => w.level!.lord!.gem!.mother(w)!

/** 船在窩的前面、離小孩 26 公尺，往小孩慢慢開（快一點會擦到岩壁，那個聲音就會吵醒媽媽）；拿到以後往回退 sec 秒 */
export function steal(seed: number, light: boolean, sec: number): { w: World; L: Lord; G: Gem; e: Eyes } {
  const w = seat(reuse(seed, withLord(seed)))
  const L = w.level!.lord!
  const G = L.gem!
  const { lair } = G
  const [ux, uy] = [(G.x - lair!.x) / 32, (G.y - lair!.y) / 32]
  w.teleport(G.x + 26 * ux, G.y - BODY_MID + 26 * uy, ux > 0.5 ? -1 : 1, true)
  w.sub.light = light
  const go = (v: number) => (): void => {
    w.input.x = v * ux
    w.input.y = v * uy
  }
  expect(until(w, 20, () => G.state === GEM.CARRY, go(-0.22)), `第 ${seed} 關`).toBe(true)
  run(w, sec, go(0.22))
  w.input.x = w.input.y = 0
  return { w, L, G, e: mother(w) }
}
