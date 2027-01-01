/**
 * 井主被打跑（使用者決定的，2027-01-01：以前一秒多就竄出畫面，看起來像突然不見）。抓準破綻撞中 BEATEN 次（lord.ts）以後：
 *   HOWL  紅眼睛瞪大，仰頭大叫，整個畫面跟著震。牠沒有嘴巴：帽口朝上、裡面燒著火，就是在吼
 *   TURN  轉過去背對著船。從仰頭開始就不看船了，眼睛跟著兜帽：兜帽朝哪裡就看哪裡（Lord.aloof）
 *   COIL  像章魚一樣把觸手捲起來蓄力（只有這一下和送船 ride.ts 的時候捲；平常游的時候一定是直的，lordarm.ts）
 *   DASH  一划，觸手全部甩直，牠衝進黑暗裡；水壓把船往反方向轟開（WASH），整個畫面重重一震，海裡的顆粒拉成線。
 *         使用者要的：比第一版強三倍（那時候推開八公尺、畫面沒有震，看不出這一划多有力）
 *   END   這一關不再來
 * 船旁邊的 Ψ（ui/lord-mark.ts）從仰頭開始一路退到空：安全了。船一直可以開，不用停下來等牠演完
 *
 * 跟 feud.ts 一樣，這裡只有時間表：全部是時間的公式，u 是撞中最後一下以後幾秒
 */
import { smoothstep } from '../noise'

/** 每一段從第幾秒開始 */
export const FLEE = { HOWL: 0.15, TURN: 1.45, COIL: 1.6, DASH: 2.8, END: 4.3 } as const

/** 仰頭幾成 */
export const howling = (u: number): number => smoothstep(FLEE.HOWL, FLEE.HOWL + 0.35, u) * (1 - smoothstep(FLEE.TURN - 0.12, FLEE.TURN + 0.18, u))
/** 轉過去幾成 */
export const turning = (u: number): number => smoothstep(FLEE.TURN, FLEE.TURN + 0.85, u)
/** 觸手捲起來幾成；往後甩直幾成 */
export const coiling = (u: number): number => smoothstep(FLEE.COIL, FLEE.COIL + 0.7, u) * (1 - smoothstep(FLEE.DASH - 0.04, FLEE.DASH + 0.02, u))
export const lashing = (u: number): number => smoothstep(FLEE.DASH - 0.04, FLEE.DASH + 0.02, u) * (1 - smoothstep(FLEE.DASH + 0.5, FLEE.DASH + 1, u))
/** 瘋狂值剩幾成（跟最後一下撞中的時候比） */
export const draining = (u: number): number => 1 - smoothstep(FLEE.HOWL, FLEE.DASH + 0.4, u)

/**
 * 一划的水壓：船旁邊的水多快（公尺／秒）、沖幾秒，照船本來的阻力推（量過：停著的船推開二十五公尺，全速往牠開也會被推回來）；
 * 划的時候離牠多遠開始變弱、到多遠就沒有了。
 * SAFE：這幾秒撞到岩壁不受傷（打贏了還被推去撞牆扣血，很冤枉；一直按著往牠那邊開的話，推開以後又會撞回去，也算在裡面）
 */
export const WASH = { V: 48, T: 0.45, NEAR: 60, FAR: 100, SAFE: 2.5 } as const
