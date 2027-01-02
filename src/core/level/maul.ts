/**
 * 千眼的處決（使用者決定的，2027-01-01）：一關被千眼撞滿 BITES 次（eyes.ts；✕ 不會消、不管哪一隻撞的都算），最後這一次撞上來就不走了。
 * 演法照牠圍攻井主的那一套（feud.ts 的時間表，快 RATE 倍）：
 *   GLARE  黏在船上尖叫，船被抓住，動不了
 *   FLY    炸開成一堆眼睛
 *   RING   圍著船轉，越轉越快、越縮越緊，一隻一隻衝進來咬，咬一下船就震一下，越來越重
 *   SNAP   全部一起咬下去：船殼裂開、斷電、灌水，船上的小孩被扯走。鋼板擋不住：滿四次一定要大修
 *   FREE   沿著衝過來的路退開，在船旁邊聚回一整隻。到這裡才輪到玩家修船：還圍著的時候看不清楚要修哪裡
 *   END    看船一眼，轉身游回窩裡。有小孩的那一隻還會再來（✕ 從頭算）；別隻吃飽了，這一關不再理船
 *
 * 跟 feud.ts、flee.ts 一樣，這裡只有時間表（u 是時間表上的第幾秒）；每一步做什麼在 eyes.ts 的 maul
 */
import { smoothstep } from '../noise'
import { FEUD } from './feud'

/** 現在到哪裡了（Eyes.grip）：沒有在處決、抓著船咬（船動不了）、船裂開了牠還圍著（還不能修）、退開了 */
export const GRIP = { NONE: 0, HELD: 1, TORN: 2, FREE: 3 } as const

/** 時間表走得比圍攻井主快幾倍：那一段是看牠們打，這一段是自己動不了，不能拖 */
export const RATE = 1.25
/** 時間表上的第幾秒退開了，可以開始修船 */
export const LET_GO = FEUD.GULP + 0.5
/** 沿著衝過來的路退幾公尺（頭離船殼多遠）：再遠的話聚回一整隻的時候有一半在畫面外面 */
const OFF = 10
/** 圍著咬的時候每秒震幾下；一開始、快要咬穿的時候震多大 */
const GNAW = 2.4
const SHAKE = [0.45, 1.2] as const

/** 從 du 秒前到現在又咬了一下的話，這一下震多大（沒有 = 0） */
export function gnaw(u: number, du: number): number {
  if (u < FEUD.RING || u >= FEUD.SNAP || Math.floor(GNAW * u) === Math.floor(GNAW * (u - du))) return 0
  return SHAKE[0] + ((SHAKE[1] - SHAKE[0]) * (u - FEUD.RING)) / (FEUD.SNAP - FEUD.RING)
}

/** 圍著哪裡：船裂開以後從船移到牠身上幾成；已經退了幾公尺 */
export const leaving = (u: number): number => smoothstep(FEUD.SNAP + 0.15, FEUD.GULP + 0.3, u)
export const backing = (u: number): number => OFF * leaving(u)
