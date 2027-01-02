/**
 * 過關的評分：三顆星，各看一件事，互相拉扯（繞路打撈就慢、趕時間就容易撞破），不用一次全拿。
 * - 準時：照路線的長度，平均每秒走 LevelDef.pace 公尺以上（危險的空檔要停下來等，5 m/s 大約是照路線小心開、不繞路）。
 *   幫異文的時間不算（被念力抓著、在牠的大廳和密室裡，yiwen.ts 的 heldT）：不然幫牠反而會少一顆星。被井主抓著的也不算
 * - 船殼完好：船殼、船底一次都沒破（鋼板補上的不算）
 * - 打撈：撿到一半以上的箱子
 * 幫了異文的話多一個牠的字（stamp）：不算星星，沒遇到的關卡才不會少一顆
 */
import { FAULT } from '../fault'
import type { World } from '../world'

export const STAR_NAME = ['準時', '船殼', '打撈']

export interface Result {
  /** 哪一種關卡（LevelDef.id）、地形 */
  id: string
  seed: number
  /** 幾秒到、幾秒以內準時 */
  time: number
  par: number
  /** 故障幾次（新手關的演習不算）、其中破洞幾次 */
  faults: number
  breaches: number
  loot: number
  lootAll: number
  /** 撿幾箱才有星 */
  lootNeed: number
  /** 三顆星（STAR_NAME 的順序） */
  stars: [boolean, boolean, boolean]
  /** 幫異文把東西都找回來了：牠的字（異文的第幾個字；沒有是 -1） */
  stamp: number
}

export function resultOf(w: World): Result {
  const lv = w.level!
  const time = w.t - (lv.yiwen?.heldT ?? 0) - (lv.lord?.heldT ?? 0)
  const par = lv.length / lv.def.pace
  const breaches = w.faults.seen[FAULT.BREACH]
  const loot = lv.salvage.taken
  const lootAll = lv.salvage.all
  const lootNeed = Math.max(1, Math.ceil(lootAll / 2))
  return {
    id: lv.def.id, seed: lv.plan.seed, time, par, faults: w.faults.total - (lv.coach?.drills ?? 0), breaches, loot, lootAll, lootNeed,
    stars: [time <= par, breaches === 0, loot >= lootNeed], stamp: lv.yiwen?.stamp ?? -1,
  }
}

export const starCount = (r: Result): number => r.stars.filter(Boolean).length
