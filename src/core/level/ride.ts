/**
 * 井主送船的時候怎麼游（使用者要的，2027-01-01：以前是等速拖著走、觸手垂著不動，井裡又黑，看不出有沒有在動。
 * 先做過兩秒划一下，使用者改成五秒一下的大划：震動、力量感多一點，也更快一點）。
 * 跟牠被打跑的那一下（flee.ts）一樣：
 *   捲  像章魚一樣把觸手捲起來蓄力，船慢下來；捲到底繃著，畫面微微發抖
 *   划  一下子往後甩直，船往前竄出去，整個畫面重重一震，觸手掃過的地方噴出一大串氣泡
 *   滑  觸手拖在後面，水的阻力讓船慢慢慢下來，再捲
 * 前面兩條從底下托著船，划的是另外八條。衝得越快，海裡的顆粒拉成越長的線往後飛（World.rushX，ocean.ts 的 STREAK）。
 *
 * 這裡只有時間表：p 是這一下划出去以後幾秒，P 是幾秒划一下
 */
import { smoothstep } from '../noise'

/** 平均大約每秒幾公尺、幾秒划一下（照路有多長調一點，剛好划得完）；最後一下划完幾秒滑到停；第一下之前先捲幾秒 */
export const RIDE = { V: 72, BEAT: 5, DOWN: 3.5, WIND: 1.5 } as const

/** 觸手捲起來幾成；往後甩直幾成；捲到底、繃著快要划出去幾成 */
export const curling = (p: number, P: number): number => Math.max(1 - smoothstep(0, 0.08, p), smoothstep(0.52 * P, 0.86 * P, p))
export const whipping = (p: number): number => smoothstep(0, 0.08, p) * (1 - smoothstep(1.5, 2.7, p))
export const bracing = (p: number, P: number): number => smoothstep(P - 1, P - 0.1, p)

/**
 * 划一下以後船多快：推力很快傳到船上（KICK，每秒），再被水慢慢拖慢（SLOW，每秒）。一直划下去，平均剛好是 1：
 * 最快一倍半，快要划下一下的時候剩一半
 */
const SLOW = 0.25
const KICK = 7
/** 從停著開始划，u 秒以後走了多遠（平均每秒 1）：每 P 秒划一下，第 n 下是最後一下，划完 RIDE.DOWN 秒滑到停 */
export function gone(u: number, P: number, n: number): number {
  const c = P / (1 / SLOW - 1 / KICK)
  const a = c / (1 - Math.exp(-SLOW * P))
  const b = c / (1 - Math.exp(-KICK * P))
  const k = Math.min(n, Math.floor(u / P))
  const p = Math.min(u - k * P, k < n ? P : RIDE.DOWN)
  // 第一下是從停著開始的：本來會有的那一點速度扣掉
  const still = ((a - b) * (1 - Math.exp(-KICK * u))) / KICK
  if (k < n) return k * P + (a * (1 - Math.exp(-SLOW * p))) / SLOW - (b * (1 - Math.exp(-KICK * p))) / KICK - still
  return n * P + a * glide(p, SLOW) - b * glide(p, KICK) - still
}
/** 最後一下：照每秒慢下來 r 成的走法，再乘一個 RIDE.DOWN 秒滑到 0 的煞車，p 秒以後走了多遠（e^(−rp)·(1−p/DOWN)² 的積分） */
function glide(p: number, r: number): number {
  const D = RIDE.DOWN
  const at = (q: number): number => (q * q) / r - (2 * q) / (r * r * D) + 2 / (r * r * r * D * D)
  return at(1) - Math.exp(-r * p) * at(1 - p / D)
}
/**
 * 路有 L 公尺：幾秒划一下、第幾下是最後一下（第一下是第 0 下）。路不會剛好是整數下，差的那一點一半改多久划一下、一半改多快
 */
export function strokes(L: number): { P: number; n: number } {
  const x = Math.max(0.35, (L / RIDE.V - gone(RIDE.DOWN, RIDE.BEAT, 0)) / RIDE.BEAT)
  const n = Math.max(1, Math.round(x))
  return { P: RIDE.BEAT * Math.sqrt(x / n), n }
}

/** 每划一下，鏡頭跟不上、船往前頂出去幾成（很快頂出去，慢慢回來）；那一下震得多厲害 */
export const shove = (p: number): number => 1.52 * (Math.exp(-1.5 * p) - Math.exp(-14 * p))
export const rattle = (p: number): number => smoothstep(0, 0.05, p) * Math.exp(-2.4 * p)
