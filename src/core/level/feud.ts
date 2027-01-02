/**
 * 千眼的媽媽趕走井主（使用者決定的，2026-12-31：這樣去偷千眼的小孩才合理）。
 * 船帶著牠的小孩（gem.ts）遇到井主（lord.ts），媽媽剛好也追來了：
 *   GLARE  看到井主脖子上掛著一整串自己的小孩：停下來尖叫，縮成一團；井主睜開紅眼睛轉過去瞪牠
 *   FLY    炸開成一堆眼睛（每顆泡泡帶一隻大的，剩下的自己飄），撲過去
 *   RING   圍著井主轉，越轉越快、越縮越緊，一隻一隻衝進去咬；項鍊的眼珠認出媽媽，一顆一顆睜開、變綠
 *   SNAP   項鍊斷掉，掉在水裡；井主轉身逃走，這一關不再來
 *   GULP   眼睛全部鬆開井主、繞回項鍊那裡聚起來，眼珠一顆一顆吸進去，船上的小孩也飛過去
 *   WHOLE  又是一整隻，比原來大一圈（BIG）。看船一眼，回窩裡睡，這一關不再理你
 *
 * 這裡只有時間表和「哪一隻眼睛在哪裡」：全部是時間的公式（指數的，越轉越快），兩種畫法用同一份。處決船（maul.ts）也用這一份，圈不一樣。
 * 誰在井主前面、誰在後面看 z（往鏡頭是正的）：後面的被牠擋住，前面的蓋住牠（eyeskin.ts 分兩層畫）
 */
import { clamp, hash1, smoothstep, TAU } from '../noise'

/** 每一段從第幾秒開始；最後看船一眼，看到 END */
export const FEUD = { FLY: 0.8, RING: 1.75, SNAP: 4.7, GULP: 5.7, WHOLE: 7.7, END: 9.8 } as const
/**
 * 媽媽離井主幾公尺以內就看到牠了。帶著小孩遇到井主的時候，媽媽醒著、離船 FEUD_NEAR 公尺以內的話，井主先不送船：小孩會叫媽媽。
 * 媽媽優先（使用者決定的，2026-12-31）：牠趕得到就一定是牠趕走井主，離很遠才送船。
 * 先等 FIRST 秒看牠有沒有往這裡衝；有的話，再 ETA 秒以內到得了、總共不超過 MAX 秒就一直等。
 * 看的是「還要幾秒會到」，不是等滿就放棄：以前等滿 18 秒，船一直往前開的話媽媽只差 29 公尺，船就被帶走了
 */
export const FEUD_R = 95
export const FEUD_NEAR = 450
export const FEUD_WAIT = { FIRST: 5, ETA: 12, MAX: 26 } as const
/** 吸收項鍊以後變大幾倍 */
export const BIG = 1.3

/** 越來越快：u 從 0 走到 1 */
export const expo = (k: number, u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : (Math.exp(k * u) - 1) / (Math.exp(k) - 1))
/** 每一隻晚一點點出發，最晚的晚幾秒；飛過去、繞回來各幾秒 */
const LATE = 0.4
const FLY_T = FEUD.RING - FEUD.FLY - LATE + 0.25
const BACK_T = 1.05
/** 一開始每秒轉幾弧度、每秒快成 e^W_K 倍 */
const W0 = 1.7
const W_K = 0.5
/** 圈有多大（公尺）：離中間最近多遠、再加多少；從中間往上、往下排開多高；從幾倍縮到幾倍（越圍越緊）；咬斷的那一下全部一起往中間撲幾成 */
export interface Ring {
  readonly r: readonly [number, number]
  readonly tall: number
  readonly tight: readonly [number, number]
  readonly pounce: number
}
/** 圍著井主：牠很高。一隻一隻咬，把項鍊扯斷 */
export const LORD_RING: Ring = { r: [24, 10], tall: 27, tight: [1.18, 0.84], pounce: 0 }
/** 圍著船（maul.ts）：船是橫的，圈壓扁一點；最後一下一起咬下去 */
export const SHIP_RING: Ring = { r: [20, 9], tall: 13, tight: [1.3, 0.85], pounce: 1 }
/** 一起撲進去：咬斷以前幾秒開始、整下幾秒、往中間縮幾成（左右、上下） */
const POUNCE = [0.42, 0.75, 0.62, 0.5] as const
/** 近的大、遠的小：離鏡頭幾公尺差一倍 */
const DEEP = 105
/** 衝進去咬：每隔幾秒輪到一次、一次幾秒、衝進去幾成 */
const NIP = [1.1, 0.42, 0.72] as const

/** 第 n 隻眼睛（前 NBUB 隻騎在泡泡上）繞著 (x, y) 轉的時候在哪裡；u 是從 FLY 算起幾秒。寫進 out：x、y、z、大小幾倍 */
export function orbitAt(n: number, u: number, x: number, y: number, ring: Ring, out: Float64Array): void {
  const h = hash1(n, 5201)
  const g = n * 0.618034
  const end = FEUD.SNAP - FEUD.FLY
  const all = ring.pounce * Math.sin(Math.PI * clamp((u - end + POUNCE[0]) / POUNCE[1], 0, 1)) ** 2
  const k = clamp(u / end, 0, 1.4)
  const tight = (ring.tight[0] + (ring.tight[1] - ring.tight[0]) * k) * (1 - POUNCE[2] * all)
  // 轉了多少：從那時候的速度積起來（越轉越快）；項鍊一斷就慢下來
  const s = Math.min(u, end)
  const spin = (W0 / W_K) * (Math.exp(W_K * s) - 1) + 3.5 * (1 - Math.exp(-2.2 * Math.max(0, u - s)))
  const a = TAU * hash1(n, 5203) + spin * (0.8 + 0.4 * h)
  const p = hash1(n, 5205)
  const c = Math.floor(u / NIP[0] + p)
  const from = (c - p) * NIP[0] // 這一輪從第幾秒開始：整口咬完還在圍攻的時候才算（不然會跳一下）
  // 每三隻輪一隻：全部一起衝的話看不出是「一隻一隻」
  const bite = from > 1 && from + NIP[1] < end && hash1(n * 31 + c, 5207) < 0.34 ? NIP[2] * Math.sin(Math.PI * clamp((u - from) / NIP[1], 0, 1)) ** 2 : 0
  const r = (ring.r[0] + ring.r[1] * hash1(n, 5209)) * tight * (1 - bite)
  const z = r * Math.sin(a)
  const v = ring.tall * (1 - 2 * (g - Math.floor(g))) * (1 - POUNCE[3] * all)
  out[0] = x + r * Math.cos(a) * (1 + z / 400)
  out[1] = y + v * (1 - 0.45 * bite) + 5 * Math.sin(a + 1.3) + 1.2 * Math.sin(2.1 * u + 9 * h)
  out[2] = z
  out[3] = 1 + z / DEEP
}

/** 第 n 隻離開身體、跟著軌道走幾成（0 在身體上、1 在軌道上）；u 是整段開始以後幾秒 */
export function looseness(n: number, u: number): number {
  const late = LATE * hash1(n, 5211)
  if (u < FEUD.SNAP + 0.5) return expo(2.6, (u - FEUD.FLY - late) / FLY_T)
  return 1 - expo(3, (u - FEUD.GULP - late) / BACK_T)
}

/**
 * 項鍊斷掉以後 u 秒：離斷掉的地方多遠（公尺）：先往下沉，眼睛聚過來以後跟著牠們移到 go（媽媽在那裡聚成一整隻）。
 * 不移的話牠一整隻壓在船上、有一半在畫面下面
 */
const SINK = 5
export const fallX = (u: number, go: number): number => go * smoothstep(0.1, 2.7, u)
export const fallY = (u: number, go: number): number =>
  u <= 0 ? 0 : (go + SINK) * smoothstep(0.9, 2.7, u) - SINK * (1 - Math.exp(-1.9 * u)) - 0.5 * Math.sin(1.7 * u) * Math.min(1, u)
/** 第 k 顆眼珠被吸進去幾成（一共 n 顆，從最上面往下一顆接一顆）；u 是斷掉以後幾秒 */
export const gulped = (k: number, n: number, u: number): number => expo(3, (u - (FEUD.GULP - FEUD.SNAP) - 0.45 - (0.95 * k) / n) / 0.42)

/** 吸收了多少，身體變大幾倍：每吸一口大一點，最後多脹一下再縮回來 */
export function growth(u: number): number {
  const k = smoothstep(FEUD.GULP + 0.6, FEUD.WHOLE, u)
  const v = u - FEUD.WHOLE
  return 1 + (BIG - 1) * k + 0.09 * k * Math.exp(-3.2 * Math.max(0, v)) * Math.sin(9 * Math.max(0, v) + 0.6)
}
