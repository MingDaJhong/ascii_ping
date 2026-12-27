/**
 * 黑煙：火山的噴發柱、沒噴的時候一直冒的煙、從火山口散開來的煙、噴完往外散的火山灰、衝擊波揚起來的灰。
 *
 * 真的海底黑煙（海底黑煙囪、NW Rota-1 海底火山的影片）不是霧：很燙的水一碰到冰冷的海水，溶在裡面的金屬硫化物馬上變成很細的黑色顆粒，
 * 又濃又不透光，往上沖的時候一球一球往外翻（像花椰菜），邊緣很銳利。濁水（泥沙，env.ts 的 envCell）才是軟軟的、沒有邊界的霧。
 * 以前兩種都用同一個公式、同一個雜訊，只差顏色，看起來一樣。
 *
 * ── 怎麼畫 ──
 * 1. 每一格先算「蓋滿多少」（smokeCell）：0 沒有、1 整個蓋滿。從邊界往裡面大約一球的寬度就蓋滿（SMOKE.EDGE_T），所以輪廓是一球一球的
 * 2. 每個取樣點查煙團的圖樣（relief.ts）：比門檻高的才有煙（smokeOver）。沒有「慢慢變淡」，只有「有煙」和「沒有煙」
 * 3. 每一球朝上的那一面照到一點光、朝下的那一面暗、縫是黑的；熔岩把朝下的那一面照紅；探照燈照到的地方看得到一球一球的表面。
 *    噴發柱的縫裡透出紅光（裡面是燙的）：跟只是冒煙的一看就分得出來，紅的那一柱不能碰
 *
 * ── 煙往哪裡流（smokeFlow）──
 * 熱的煙從火山口往上衝，一路把旁邊的冷水捲進來、越來越寬；升到浮力用完（cap）就往左右攤開，整個像一個喇叭（flareW）。
 * 所以只有火山口正上方是直直往上，旁邊的都是斜斜地往外、往上，越高越平；離火山越遠越稀，火山口下面沒有煙。
 * 好幾座火山的話看離哪一座近（大的影響比較遠），兩座中間互相頂住，只剩往上。盆地上面有豎井的話，煙會鑽進去往上（ZoneNow.chim）。
 * （以前整個盆地平均鋪一層、圖樣一律往正上方捲，火山在旁邊也一樣，看不出煙是從哪裡來的）
 *
 * 圖樣怎麼跟著流：每個地方的方向、快慢都不一樣，整張圖樣一起捲的話會越扯越歪。所以一團煙只活 T 秒：
 * 三代輪流，每一代跟著那裡的水流走一小段，從別的煙後面鼓出來、長大、再縮回去，這時候下一代已經長出來了 ——
 * 看起來就是一球一球不停地往外翻。
 *
 * 有海流的話整柱往下游歪（VolcNow.cur，火山自己那裡的海流，不是船那裡的）：上游那半邊變窄、下游那半邊變寬
 *
 * 煙畫在海水上（岩石擋住煙，不會畫到岩石上；後面的岩石只變暗），船在煙的前面（只蒙上一點點，永遠看得到自己）。
 * 改這裡的公式要一起改 platform/gpu/glsl.ts 的 SMOKE_CELL、SMOKE_AT
 */
import { type Field, OBJ, SX, SY } from '../field'
import { MAT } from '../grid'
import { type EnvFrame, fumeH, PLUME_W, plumeSway, sst, type VolcNow } from './env'
import { relief, RELIEF_M, RELIEF_N } from './relief'

export const SMOKE = {
  /** 圖樣一格幾公尺：慢慢冒的煙（一球大約 6 公尺寬）、噴發柱（乘 s^0.6：大的火山一球比較大） */
  Q: 0.06,
  JQ: 0.05,
  /** 一團煙活幾秒：慢慢冒的煙、噴發柱 */
  T: 5.4,
  JT: 1.6,
  /** 在火山口上面流多快（公尺／秒，乘 s^0.3）：慢慢冒的煙、噴發柱 */
  RISE: 2.4,
  JET: 9,
  /** 往旁邊散開以後最慢剩幾成、離火山口幾公尺慢一半左右 */
  SLOW: 0.42,
  SLOW_R: 26,
  /** 從邊界往裡面幾公尺（乘 s^0.6）就蓋滿：跟一球差不多大，輪廓才會是一球一球的 */
  EDGE_T: 3.2,
  /** 蓋滿 e 的地方，圖樣比 1 - e / K 高的才有煙；高過門檻 EDGE 就整個不透光（很小：邊緣才銳利） */
  K: 0.92,
  EDGE: 0.07,
  /** 有煙的地方擋住後面多少 */
  A: 0.96,
  /** 每一球的亮度：暗的那一面、照到光的那一面再加多少、探照燈照到再加多少 */
  V0: 0.1,
  V1: 0.5,
  LAMP: 0.6,
  /** 潛水艇在煙的前面：只蒙上這麼多；火山彈大部分在前面（危險要看得到） */
  SUB: 0.16,
  BOMB: 0.25,
}

/** 慢慢冒的煙左右擺噴發柱的幾成；火山灰散到 ashR 的幾倍、上下扁多少、多淡就不畫；衝擊波揚起來的那一圈半寬（公尺） */
const SWAY = 0.4
const ASH_R = 1.15
const ASH_FLAT = 0.75
const ASH_MIN = 0.06
const RING_W = 2.6
export const SMOKE_SHAPE = { SWAY, ASH_R, ASH_FLAT, ASH_MIN, RING_W }

/**
 * 散開的煙的喇叭：在火山口半寬 W0（乘 s^0.6），每高 1 公尺寬 W1，越高張得越快（W2 × h² / cap）。
 * AMP0 + AMP1 × Zone.smoke：中間多濃；一陣一陣往外冒（WAVE 公尺一陣、每秒跑 WAVE_V 公尺）
 */
export const FLARE = { W0: 2, W1: 0.75, W2: 0.9, AMP0: 0.6, AMP1: 1.6, WAVE: 22, WAVE_V: 1.3 }
/** 噴發柱是一個圓錐，尖端在火山口下面幾公尺（乘 s^0.6）：裡面的煙從那一點往外散 */
export const JET_CONE = 2.4 / 0.44
/** 散開的煙最斜的時候，每往上 1 公尺往外幾公尺（1.7 = 離正上方 60 度左右） */
export const FLOW_LEAN = 1.7
/** 海流把煙柱吹歪：最多每高 1 公尺往旁邊幾公尺；歪到煙的頂再上面一點（cap 的幾倍）就不再歪 */
export const LEAN_MAX = 0.9
export const LEAN_TOP = 1.2
/** 一團一團的濃淡（雜訊）：每公尺幾格 */
export const CLUMP_F = 0.06
/** 熔岩照得到多遠的煙（公尺的平方，乘 s^0.6）：再遠亮不到 3% */
export const GLOW_R2 = 1200
/** 豎井裡的煙往上流多快（公尺／秒） */
export const CHIM_V = 1.5
/** 流速（公尺／秒）存成 1 / FLOW_Q 的倍數、最多 ±FLOW_MAX：GPU 把兩個方向包在一個 float 裡，CPU 也照一樣的格子，畫出來才會一樣 */
export const FLOW_Q = 256
export const FLOW_MAX = 7.9

/** 一格的煙：蓋滿多少（0 = 沒有）、往哪裡流、三代煙團各從圖樣的哪裡查 */
export interface SmokeCell {
  /** 慢慢冒的煙（一直冒的那一柱、散開的、火山灰、衝擊波揚起來的）：蓋滿多少、流速（公尺／秒） */
  s: number
  vx: number
  vy: number
  /** 三代煙團：圖樣的座標要加多少（左右、上下）、還沒長大（或是在縮回去）扣掉多少高度 */
  readonly sl: Float64Array
  /** 噴發柱：蓋滿多少、哪一座火山、中心往旁邊擺多少（公尺）、三代各縮放幾倍、加多少、扣多少 */
  f: number
  kf: number
  swf: number
  readonly jl: Float64Array
  /** 熔岩從底下照上來多亮 */
  glow: number
  /** 噴發柱裡面多燙（縫裡透出來的紅光）、一整柱的明暗（左邊照到光、右邊暗） */
  hot: number
  vol: number
}

export const newSmokeCell = (): SmokeCell => ({
  s: 0, vx: 0, vy: 0, sl: new Float64Array(9), f: 0, kf: 0, swf: 0, jl: new Float64Array(12), glow: 0, hot: 0, vol: 1,
})

const mod = (a: number, b: number): number => ((a % b) + b) % b
const TAU = 2 * Math.PI

/** 每一代煙團出生的時間差一點點（照位置慢慢變）：不然整個畫面的煙一起鼓出來、一起縮回去 */
export const PHASE = { X1: 0.027, Y1: 0.019, X2: -0.017, Y2: 0.033, A2: 2.1, W1: 0.55, W2: 0.45 }

/**
 * 每一格開始算一次：每座火山的煙升到多高、流多快，煙畫在哪個框裡（框外面不用算），煙團現在是第幾代。
 * 會一直變大的（時間、世界座標）先在這裡拆成整數、小數，或是取餘數：開很久以後 GPU 的 float 不夠準。x0：畫面左邊
 */
export function smokeFrame(E: EnvFrame, x0: number): void {
  E.smoky = false
  E.smkY = NaN
  if (!E.on) return
  const t = E.t
  for (let k = 0; k < E.nVolc; k++) {
    const c = E.volcs[k]
    const cap = fumeH(c)
    E.smkP[4 * k] = cap
    E.smkP[4 * k + 1] = SMOKE.RISE * Math.sqrt(c.s6)
    E.smkP[4 * k + 2] = c.erupt
    E.smkP[4 * k + 3] = c.room
    // 海流比煙往上衝的速度快多少，就歪多少；上游那半邊逆著流，擠得比較窄
    const lean = c.cur / E.smkP[4 * k + 1]
    const al = Math.abs(lean)
    const up = Math.max(0.25, 1 - 1.2 * al)
    const down = 1 + 0.3 * Math.min(1, al)
    E.smkL[4 * k] = Math.max(-LEAN_MAX, Math.min(LEAN_MAX, lean))
    E.smkL[4 * k + 1] = c.cur
    E.smkL[4 * k + 2] = lean > 0 ? up : down
    E.smkL[4 * k + 3] = lean < 0 ? up : down
    // 框：一直冒的煙、噴發柱（往上越寬、左右擺）、火山灰、衝擊波，取最大的（散開的煙在 spreadAt）
    let w = 0
    let lo = Infinity
    let hi = -Infinity
    if (c.fume > 0.02) {
      w = Math.max(w, fumeHalfW(c, cap, 1) + (0.12 * SWAY + Math.abs(E.smkL[4 * k])) * cap)
      lo = -1.5
      hi = cap
    }
    if (c.erupt > 0) {
      w = Math.max(w, jetHalfW(c.s6, c.H) + 0.12 * c.H)
      lo = -1.5
      hi = Math.max(hi, c.H)
    }
    if (c.ashD > ASH_MIN) {
      const R = ASH_R * c.ashR
      w = Math.max(w, R)
      lo = Math.min(lo, c.rise - R * ASH_FLAT)
      hi = Math.max(hi, c.rise + R * ASH_FLAT)
    }
    if (c.sh > 0) {
      const R = c.shR + RING_W
      w = Math.max(w, R)
      lo = Math.min(lo, -R)
      hi = Math.max(hi, R)
    }
    const B = E.smkB
    B[4 * k] = c.x - w
    B[4 * k + 1] = c.x + w
    B[4 * k + 2] = c.y + lo
    B[4 * k + 3] = c.y + hi
    if (lo < hi) E.smoky = true
    // 散開的煙（spreadAt）的框：最寬的地方（頂上），加上被海流吹歪的
    const far = E.smkL[4 * k] * LEAN_TOP * cap
    const W = flareW(cap, cap, c.s6)
    const S = E.smkS
    S[4 * k] = c.x + Math.min(0, far) - W * E.smkL[4 * k + 2]
    S[4 * k + 1] = c.x + Math.max(0, far) + W * E.smkL[4 * k + 3]
    S[4 * k + 2] = c.y - 2
    S[4 * k + 3] = c.y + 1.5 * cap
  }
  for (let k = 0; k < E.nZone; k++) if (E.zones[k].smoke > 0) E.smoky = true
  const F = E.flow
  const a = t / SMOKE.T
  const b = t / SMOKE.JT
  F[0] = a - Math.floor(a)
  F[1] = mod(Math.floor(a), RELIEF_N)
  F[2] = b - Math.floor(b)
  F[3] = mod(Math.floor(b), RELIEF_N)
  F[4] = mod(x0 / SMOKE.Q, RELIEF_N)
  F[5] = mod(x0 * PHASE.X1, TAU)
  F[6] = mod(x0 * PHASE.X2 + PHASE.A2, TAU)
  F[7] = mod((t * FLARE.WAVE_V * TAU) / FLARE.WAVE, TAU)
  E.flowX = x0
}

/** 一直冒的煙第 h 公尺（g = 到頂的幾成）的半寬：越高越寬，快到頂的時候往旁邊攤開（浮力用完，像蘑菇的傘） */
function fumeHalfW(c: { s6: number; fume: number }, h: number, g: number): number {
  const u = Math.max(0, (g - 0.62) / 0.38)
  return (1.4 + 0.26 * h) * c.s6 * (0.75 + 0.5 * c.fume) * (1 + 1.1 * u * u)
}

/** 噴發柱第 h 公尺的半寬：跟真的會推船的範圍差不多寬（env.ts 的 hazardAt：3.5 + 0.45 h），看得到的地方就是危險的地方 */
function jetHalfW(s6: number, h: number): number {
  return (2.4 + 0.44 * Math.min(h, PLUME_W)) * s6
}

/** 散開的煙在火山口上面 h 公尺（0～cap）的地方往旁邊散多遠（喇叭的半寬） */
const flareW = (h: number, cap: number, s6: number): number => FLARE.W0 * s6 + FLARE.W1 * h + (FLARE.W2 * h * h) / cap

/** 第 k 座火山的煙在火山口上面 h 公尺的地方，被海流吹歪多少（公尺） */
const leanAt = (E: EnvFrame, k: number, h: number, cap: number): number => E.smkL[4 * k] * Math.min(Math.max(h, 0), LEAN_TOP * cap)

/**
 * 從火山口散開來的煙：(x, y) 蓋滿多少（0 以下 = 沒有）。smoke：那裡的濃煙水域多濃（Zone.smoke × 在水域裡的程度）、
 * chim：在盆地上面的豎井裡（煙鑽進來）多濃（兩個都是 envCell 順便算的）。
 * 中間濃的連成一片，越往外越稀，只剩一朵一朵飛出去；一陣一陣地往外冒
 */
export function spreadAt(E: EnvFrame, x: number, y: number, smoke: number, chim: number): number {
  let B = 0
  let rw = 0
  if (smoke > 0) {
    if (y !== E.sprY) spreadRow(E, y)
    const R = E.sprR
    for (let r = 0; r < SPR_ROW * E.nSpr; r += SPR_ROW) {
      if (x < R[r] || x > R[r + 1]) continue
      const dx = x - R[r + 2] - R[r + 3]
      const l = dx / (dx < 0 ? R[r + 4] : R[r + 5])
      if (l > 1 || l < -1) continue
      const a = (1 - l * l) * R[r + 6] * R[r + 7] * R[r + 8]
      const h = R[r + 9]
      B += a
      rw += a * Math.sqrt(dx * dx + h * h)
    }
  }
  if (B <= 0 && chim <= 0) return 0
  const n1 = E.zSmoke.at(x * CLUMP_F, y * CLUMP_F, 61)
  const k = TAU / FLARE.WAVE
  let e = -1
  if (B > 0) {
    const puff = 0.6 * n1 + 0.2 + 0.2 * Math.sin((k * rw) / B - E.flow[7] + 3 * n1)
    e = puff - 1 + Math.min(1.2, B) * (FLARE.AMP0 + FLARE.AMP1 * smoke) * Math.min(1, smoke / 0.1)
  }
  if (chim > 0) e = Math.max(e, 0.6 * n1 + 0.2 + 0.2 * Math.sin(k * y - E.flow[7] + 3 * n1) - 1 + chim)
  return Math.min(3 * e, 0.95)
}

/** 煙離火山口 HOT_R 公尺（乘 s^0.6）的地方，剩下剛冒出來的三成熱：火山越大，一次冒的熱水越多，熱得越遠 */
const HOT_R = 8

/**
 * 一直冒的煙在 (x, y) 多熱（0～1；1 = 火山口剛冒出來的）。只有畫面上看得到煙的地方會熱：煙柱、散開的煙的形狀跟畫的一樣
 * （smoke、cur：那裡的濃煙水域多濃、把煙吹歪的海流）。
 * 往上衝的熱水一路捲進冷的海水：真的熱水柱溫度照高度的 −5/3 次方往下掉，貼著火山口很燙，上面幾十公尺就差不多涼了
 */
export function smokeHeat(c: VolcNow, smoke: number, cur: number, x: number, y: number): number {
  const cap = fumeH(c)
  const h = y - c.y
  if (c.fume <= 0.02 || h < -2 || h > 1.5 * cap) return 0
  const up = Math.max(h, 0)
  // 吹歪多少、上下游各多寬：跟 smokeFrame 一樣
  const raw = cur / (SMOKE.RISE * Math.sqrt(c.s6))
  const lean = Math.max(-LEAN_MAX, Math.min(LEAN_MAX, raw))
  const dx = x - c.x - lean * Math.min(up, LEAN_TOP * cap)
  const al = Math.abs(raw)
  let k = 0
  if (h < cap) {
    const w = fumeHalfW(c, up, up / cap)
    k = sst(1.3 * w, 0.6 * w, Math.abs(dx))
  }
  if (smoke > 0) {
    const w = flareW(Math.min(up, cap), cap, c.s6) * (dx * raw < 0 ? Math.max(0.25, 1 - 1.2 * al) : 1 + 0.3 * Math.min(1, al))
    const l = dx / w
    if (l > -1 && l < 1) k = Math.max(k, (1 - l * l) * Math.min(1, smoke / 0.1) * sst(1.5 * cap, 1.1 * cap, h))
  }
  if (k <= 0) return 0
  const r = Math.sqrt(dx * dx + up * up)
  return k * sst(-2, 3, h) * (0.6 + 0.4 * Math.min(1, 1.5 * c.fume)) * Math.pow(1 + r / (HOT_R * c.s6), -5 / 3)
}

/** spreadRow 一座火山幾個數字 */
const SPR_ROW = 10

/**
 * spreadAt 的一列（高度 y）：散開的煙畫得到這一列的火山，只跟高度有關的先算好。每座 SPR_ROW 個：
 * 0／1 框的左右、2 火山的 x、3 被海流吹歪多少、4／5 左半邊、右半邊多寬、6～8 快到頂、火山口下面淡掉多少、冒得多濃、9 離火山口多高
 */
function spreadRow(E: EnvFrame, y: number): void {
  E.sprY = y
  E.nSpr = 0
  const S = E.smkS
  const R = E.sprR
  for (let k = 0; k < E.nVolc; k++) {
    if (y < S[4 * k + 2] || y > S[4 * k + 3]) continue
    const c = E.volcs[k]
    const cap = E.smkP[4 * k]
    const h = y - c.y
    const w = flareW(Math.min(Math.max(h, 0), cap), cap, c.s6)
    const r = SPR_ROW * E.nSpr++
    R[r] = S[4 * k]
    R[r + 1] = S[4 * k + 1]
    R[r + 2] = c.x
    R[r + 3] = leanAt(E, k, h, cap)
    R[r + 4] = w * E.smkL[4 * k + 2]
    R[r + 5] = w * E.smkL[4 * k + 3]
    R[r + 6] = sst(1.5 * cap, 1.1 * cap, h)
    R[r + 7] = sst(-2, 3, h)
    R[r + 8] = 0.7 + 0.5 * Math.min(1, 1.5 * Math.max(c.fume, c.erupt))
    R[r + 9] = h
  }
}

/** 同一列（y 一樣）的格子都一樣的數字，每座火山 ROW 個（smokeRow 填） */
const ROW = 16

/**
 * 一列一列畫的時候，只跟高度有關的先算好（每座火山各一份，放在 EnvFrame.smkR）：
 * 0 流向的權重（跟高度有關的那一半，0 = 這一列不受它影響）、1 被海流吹歪多少、2／3 往外斜多少（左半邊、右半邊，乘離中心幾公尺）、4 往上的力氣；
 * 5 一直冒的煙柱半寬（0 = 沒有）、6 中心、7 邊緣的斜率、8 最多蓋滿多少；9 噴發柱半寬（0 = 沒有）、10 中心、11 邊緣的斜率、12 最多蓋滿多少、13 乘多少、14 多燙；15 這一列碰不碰得到它的煙（smkB 的上下）
 */
function smokeRow(E: EnvFrame, y: number): void {
  E.smkY = y
  E.smkX0 = Infinity
  E.smkX1 = -Infinity
  const t = E.t
  for (let k = 0; k < E.nVolc; k++) {
    const c = E.volcs[k]
    const o = ROW * k
    const Q = E.smkR
    const cap = E.smkP[4 * k]
    const h = y - c.y
    const hp = Math.max(0, h)
    Q[o + 15] = y < E.smkB[4 * k + 2] || y > E.smkB[4 * k + 3] ? 0 : 1
    if (Q[o + 15] === 1) {
      E.smkX0 = Math.min(E.smkX0, E.smkB[4 * k])
      E.smkX1 = Math.max(E.smkX1, E.smkB[4 * k + 1])
    }
    // 在別層的火山（隔著岩石）不算；比煙升得到的地方高很多的話，影響變小
    Q[o] = h < -14 || h > c.room + 25 ? 0
      : c.s6 * c.s6 * sst(-14, -4, h) * sst(c.room + 25, c.room + 5, h) * (0.04 + 0.96 * sst(2 * cap, 1.2 * cap, h))
    Q[o + 1] = leanAt(E, k, h, cap)
    const g = Math.min(hp, cap)
    const slope = (FLARE.W1 + (2 * FLARE.W2 * g) / cap) / flareW(g, cap, c.s6)
    Q[o + 2] = slope / E.smkL[4 * k + 2]
    Q[o + 3] = slope / E.smkL[4 * k + 3]
    // 快到頂的時候往上的力氣用完，攤平
    Q[o + 4] = Math.max(0.25, Math.min(1, (1.35 * cap - h) / (0.4 * cap)))
    const T = SMOKE.EDGE_T * c.s6
    const sw = plumeSway(c, hp, t)
    Q[o + 5] = 0
    if (c.fume > 0.02 && h > -1.5 && h < cap) {
      const w = fumeHalfW(c, hp, hp / cap)
      Q[o + 5] = w
      Q[o + 6] = SWAY * sw + Q[o + 1]
      Q[o + 7] = 1 / Math.min(T, 0.9 * w + 0.3)
      Q[o + 8] = Math.min((cap - h) / (1.6 * T), 0.78 + 0.3 * c.fume)
    }
    Q[o + 9] = 0
    if (c.erupt > 0 && h > -1.5 && h < c.H) {
      const w = jetHalfW(c.s6, hp)
      Q[o + 9] = w
      Q[o + 10] = sw
      Q[o + 11] = 1 / Math.min(T, 0.7 * w)
      Q[o + 12] = Math.min((c.H - h) / T, 1.1)
      Q[o + 13] = Math.min(1, c.erupt * 1.6)
      Q[o + 14] = Math.min(1.3, c.erupt) * (0.26 + 0.95 * Math.exp(-hp / (9 * c.s6)))
    }
  }
}

/**
 * x 那裡（smokeRow 那一列）的煙往哪裡流、多快（公尺／秒），寫進 o.vx、o.vy：
 * 每座火山自己的喇叭（正上方往上、旁邊斜斜地往外、到頂往左右攤平），照遠近加權平均。chim：在豎井裡（直直往上）
 */
function smokeFlow(E: EnvFrame, x: number, chim: number, o: SmokeCell): void {
  const Q = E.smkR
  let sx = 0
  let sy = 0
  let sw = 1e-9
  for (let k = 0, r = 0; k < E.nVolc; k++, r += ROW) {
    if (Q[r] <= 0) continue
    const c = E.volcs[k]
    const dx = x - c.x - Q[r + 1]
    const q = dx / (10 * c.s6)
    const q2 = 1 + q * q
    const w = Q[r] / (q2 * Math.sqrt(q2))
    // 往外斜多少：跟著喇叭的形狀，最斜 FLOW_LEAN
    const l = dx * Q[r + (dx < 0 ? 2 : 3)]
    const ux = l / Math.sqrt(1 + (l * l) / (FLOW_LEAN * FLOW_LEAN))
    const uy = Q[r + 4]
    const d = dx / SMOKE.SLOW_R
    const u = (w * E.smkP[4 * k + 1] * (SMOKE.SLOW + (1 - SMOKE.SLOW) / (1 + d * d))) / Math.sqrt(ux * ux + uy * uy)
    sx += u * ux + w * E.smkL[4 * k + 1]
    sy += u * uy
    sw += w
  }
  let vx = sx / sw
  let vy = sy / sw
  if (chim > 0) {
    const z = Math.min(1, 1.6 * chim)
    vx *= 1 - z
    vy += (CHIM_V - vy) * z
  }
  o.vx = quant(vx)
  o.vy = quant(vy)
}

const quant = (v: number): number => Math.floor(Math.max(-FLOW_MAX, Math.min(FLOW_MAX, v)) * FLOW_Q + 0.5) / FLOW_Q

/** 第 n 代（三代輪流的第 i 個）煙團從圖樣的哪裡開始查：每一代都不一樣，不會一直看到同一團 */
const genX = (n: number, i: number): number => (n * 193 + i * 67) & RELIEF_M
const genY = (n: number, i: number): number => (n * 317 + i * 139) & RELIEF_M

/**
 * 一格（中心 x, y）的煙。spread：從火山口散開來的煙蓋滿多少（spreadAt）、chim：在豎井裡多濃（兩個都在算霧的時候一起算好）。
 * dry：整格都是岩石，只要知道蓋滿多少（smokeDim 用），往哪裡流不用算。回傳這一格有沒有煙
 */
export function smokeCell(E: EnvFrame, x: number, y: number, spread: number, chim: number, dry: boolean, o: SmokeCell): boolean {
  if (!smokeCover(E, x, y, spread, o)) return false
  if (!dry) smokeFill(E, x, y, chim, o)
  return true
}

/** smokeCell 的前半：這一格蓋滿多少（o.s、o.f），回傳有沒有煙。大部分的格子沒有，在這裡就結束 */
export function smokeCover(E: EnvFrame, x: number, y: number, spread: number, o: SmokeCell): boolean {
  o.s = Math.max(0, spread)
  o.f = 0
  if (y !== E.smkY) smokeRow(E, y)
  if (x < E.smkX0 || x > E.smkX1) return o.s > 0
  const B = E.smkB
  const Q = E.smkR
  // 一團一團的濃淡（火山灰用）：要用到才查
  let n1 = -1
  for (let k = 0; k < E.nVolc; k++) {
    const r = ROW * k
    if (Q[r + 15] === 0 || x < B[4 * k] || x > B[4 * k + 1]) continue
    const c = E.volcs[k]
    const dx = x - c.x
    const h = y - c.y
    if (Q[r + 5] > 0) {
      const e = Math.min((Q[r + 5] - Math.abs(dx - Q[r + 6])) * Q[r + 7], Q[r + 8])
      if (e > o.s) o.s = e
    }
    if (Q[r + 9] > 0) {
      const w = Q[r + 9]
      const sw = Q[r + 10]
      const e = Math.min((w - Math.abs(dx - sw)) * Q[r + 11], Q[r + 12]) * Q[r + 13]
      if (e > o.f) {
        o.f = e
        o.kf = k
        o.swf = sw
        o.hot = Q[r + 14]
        o.vol = 1 - (0.32 * (dx - sw)) / w
      }
    }
    if (c.ashD > ASH_MIN) {
      const dy = (y - c.y - c.rise) / ASH_FLAT
      const R = ASH_R * c.ashR
      const d = Math.sqrt(dx * dx + dy * dy)
      if (d < R) {
        if (n1 < 0) n1 = E.zSmoke.at(x * CLUMP_F, y * CLUMP_F, 61)
        // 越來越淡的時候從中間破開，變成一朵一朵的，不是整片一起變淡
        const e = Math.min((R - d) / (1.5 * SMOKE.EDGE_T * c.s6), (n1 - 1 + 1.35 * c.ashD) * 3, 0.84)
        if (e > o.s) o.s = e
      }
    }
    if (c.sh > 0) {
      const q = (Math.sqrt(dx * dx + h * h) - c.shR) / RING_W
      const e = Math.min(1, 1.4 * c.sh) * (1 - q * q)
      if (e > o.s) o.s = e
    }
  }
  return o.s > 0 || o.f > 0
}

/** smokeCell 的後半（有煙、不是整格岩石的格子）：被熔岩照多紅、往哪裡流、三代煙團各走到哪裡 */
export function smokeFill(E: EnvFrame, x: number, y: number, chim: number, o: SmokeCell): void {
  // 熔岩從底下照上來（離火山口很遠的照不到，不用算）
  let g = 0
  for (let k = 0; k < E.nVolc; k++) {
    const c = E.volcs[k]
    const dx = x - c.x
    const dy = y - c.y
    const d2 = dx * dx + dy * dy
    if (d2 < GLOW_R2 * c.s6) g += c.glow * 0.85 * Math.exp(-Math.sqrt(d2 / c.s6) / 10)
  }
  o.glow = g
  const F = E.flow
  if (o.s > 0) {
    smokeFlow(E, x, chim, o)
    const xs = x - E.flowX
    const ph = F[0] + PHASE.W1 * Math.sin(F[5] + xs * PHASE.X1 + y * PHASE.Y1) + PHASE.W2 * Math.sin(F[6] + xs * PHASE.X2 + y * PHASE.Y2)
    for (let i = 0; i < 3; i++) {
      const q = ph + i / 3
      const n = Math.floor(q)
      const age = (q - n - 0.5) * SMOKE.T
      const r = Math.abs(2 * (q - n) - 1)
      o.sl[3 * i] = F[4] - (o.vx * age) / SMOKE.Q + genX(n + F[1], i)
      o.sl[3 * i + 1] = genY(n + F[1], i) - (o.vy * age) / SMOKE.Q
      o.sl[3 * i + 2] = 255 * r * r * r
    }
  }
  if (o.f > 0) {
    const c = E.volcs[o.kf]
    const iq = 1 / (SMOKE.JQ * c.s6)
    const R = Math.max(0, y - c.y) + JET_CONE * c.s6
    const u = SMOKE.JET * Math.sqrt(c.s6)
    const ph = F[2] + 0.37 * o.kf + 0.4 * Math.sin((y - c.y) * 0.09 + c.seed)
    for (let i = 0; i < 3; i++) {
      const q = ph + i / 3
      const n = Math.floor(q)
      const age = (q - n - 0.5) * SMOKE.JT
      const r = Math.abs(2 * (q - n) - 1)
      // 從圓錐的尖端往外散：左右照比例縮放，上下照走了多遠
      o.jl[4 * i] = Math.max(0.12, 1 - (u * age) / R) * iq
      o.jl[4 * i + 1] = genX(n + F[3], i) + 57 * o.kf
      o.jl[4 * i + 2] = genY(n + F[3], i) - u * age * iq
      o.jl[4 * i + 3] = 255 * r * r * r
    }
  }
}

/** 煙自己的明暗（灰）跟熔岩的紅光疊在一起：強的那個當主角，弱的只加四成。直接相加的話，岩漿旁邊的黑煙會亮成灰白色的蒸氣 */
const mix = (lit: number, red: number): number => (lit > red ? lit + 0.4 * red : red + 0.4 * lit)

/** 三代煙團、一格 2 欄 4 列各查圖樣的哪一欄、哪一列（smokeOver 用；先配好，不要每一格配）：噴發柱、慢慢冒的煙 */
const jx = new Int32Array(3 * SX)
const jy = new Int32Array(3 * SY)
const gx = new Int32Array(3 * SX)
const gy = new Int32Array(3 * SY)
/** 圖樣的一個位元組（0～255）換成：照到光的亮度、照到探照燈的亮度、朝下多少的平方（每個取樣點都要算，先算成表） */
const LIT = Float64Array.from({ length: 256 }, (_, b) => SMOKE.V0 + (SMOKE.V1 * b) / 255)
const LAMP = Float64Array.from({ length: 256 }, (_, b) => 0.2 + (0.8 * b) / 255)
const DOWN = Float64Array.from({ length: 256 }, (_, b) => (b * b) / (255 * 255))
/** 縫有多暗：高度 0 剩三成，高度一半以上全亮 */
const crevice = (top: number): number => (top < 127.5 ? 0.3 + top * (1.4 / 255) : 1)

/** 整格都是岩石：煙擋在前面，只讓岩壁暗一點（煙不畫在岩石上） */
export function smokeDim(f: Field, k0: number, c: SmokeCell): void {
  const { sv, sm, SW } = f
  const rock = 0.7 * Math.min(1, Math.max(c.s, c.f))
  for (let j = 0; j < SY; j++) for (let i = 0, k = k0 + j * SW; i < SX; i++, k++) sv[k] *= 1 - rock * SMOKE_THRU[sm[k]]
}

/**
 * 把一格的煙疊到畫面上（8 個取樣點，k0 是左上角那個）。(xl, yt) 是這一格的左上角、mps 是一個取樣點幾公尺；c 是這一格的 smokeCell、
 * beam 是這一格的探照燈（照在海水裡的東西上）。
 * 每一點挑三代裡最高的那一團；噴發柱在前面，那裡有噴發柱的話後面的煙不用算。岩石上不畫煙，只變暗
 */
export function smokeOver(E: EnvFrame, f: Field, k0: number, xl: number, yt: number, mps: number, c: SmokeCell, beam: number): void {
  const { sv, sm, so, SW } = f
  const R = relief()
  const lamp = beam * SMOKE.LAMP
  const rock = 0.7 * Math.min(1, Math.max(c.s, c.f))
  const J = c.jl
  const L = c.sl
  if (c.f > 0) {
    const n = E.volcs[c.kf]
    const iq = SMOKE.JQ * n.s6
    for (let g = 0; g < 3; g++) {
      for (let i = 0; i < SX; i++) jx[g * SX + i] = 4 * (Math.floor((xl + (i + 0.5) * mps - n.x - c.swf) * J[4 * g] + J[4 * g + 1]) & RELIEF_M)
      for (let j = 0; j < SY; j++) jy[g * SY + j] = 4 * RELIEF_N * (Math.floor((yt - (j + 0.5) * mps - n.y) / iq + J[4 * g + 2]) & RELIEF_M)
    }
  }
  if (c.s > 0) {
    const u = (xl + 0.5 * mps - E.flowX) / SMOKE.Q
    const v = (yt - 0.5 * mps) / SMOKE.Q
    const d = mps / SMOKE.Q
    for (let g = 0; g < 3; g++) {
      for (let i = 0; i < SX; i++) gx[g * SX + i] = 4 * (Math.floor(u + i * d + L[3 * g]) & RELIEF_M)
      for (let j = 0; j < SY; j++) gy[g * SY + j] = 4 * RELIEF_N * (Math.floor(v - j * d + L[3 * g + 1]) & RELIEF_M)
    }
  }
  // 蓋滿 e 的地方，圖樣要比 (1 - e / K) 高才有煙（換成 0～255）；高過門檻多少才整個不透光
  const needJ = 255 * (1 - c.f / SMOKE.K)
  const needS = 255 * (1 - c.s / SMOKE.K)
  const edge = SMOKE.K / (255 * SMOKE.EDGE)
  // 每個取樣點都要用的先拿出來
  const jet = c.f > 0
  const fume = c.s > 0
  const { vol, hot, glow } = c
  const j0 = J[3]
  const j1 = J[7]
  const j2 = J[11]
  const l0 = L[2]
  const l1 = L[5]
  const l2 = L[8]
  const full = SMOKE.A
  for (let j = 0; j < SY; j++) {
    for (let i = 0, k = k0 + j * SW; i < SX; i++, k++) {
      const thru = SMOKE_THRU[sm[k]]
      if (so[k] === OBJ.ROCK) {
        sv[k] *= 1 - rock * thru
        continue
      }
      let over = 0
      let lit = 0
      let red = 0
      if (jet) {
        let at = jy[j] + jx[i]
        let top = R[at] - j0
        const b = jy[SY + j] + jx[SX + i]
        const tb = R[b] - j1
        if (tb > top) {
          top = tb
          at = b
        }
        const d = jy[2 * SY + j] + jx[2 * SX + i]
        const td = R[d] - j2
        if (td > top) {
          top = td
          at = d
        }
        if (top < 0) top = 0
        over = top - needJ
        if (over > 0) {
          const z = 1 - top / 255
          lit = LIT[R[at + 1]] * crevice(top) * vol + lamp * LAMP[R[at + 1]]
          // 噴發柱裡面是燙的：越深的縫越亮
          red = hot * (0.12 + 1.25 * z * z) + 0.6 * glow * DOWN[R[at + 2]]
        }
      }
      if (over <= 0) {
        if (!fume) continue
        let at = gy[j] + gx[i]
        let top = R[at] - l0
        const b = gy[SY + j] + gx[SX + i]
        const tb = R[b] - l1
        if (tb > top) {
          top = tb
          at = b
        }
        const d = gy[2 * SY + j] + gx[2 * SX + i]
        const td = R[d] - l2
        if (td > top) {
          top = td
          at = d
        }
        if (top < 0) top = 0
        over = top - needS
        if (over <= 0) continue
        lit = LIT[R[at + 1]] * crevice(top) + lamp * LAMP[R[at + 1]]
        // 朝下的那一面被熔岩照紅
        red = glow * (0.08 + 0.92 * DOWN[R[at + 2]])
      }
      let a = full * Math.min(1, over * edge)
      if (so[k] === OBJ.SUB) a *= SMOKE.SUB
      else if (so[k] === OBJ.BOMB) a *= SMOKE.BOMB
      const v = sv[k] * (1 - a * thru)
      const vs = mix(lit, red) * a
      if (vs > v) sm[k] = red > lit ? (red > 0.42 ? MAT.EMBER : MAT.LAVA_LIT) : lamp > 0.25 ? MAT.ASH : MAT.SMOKE
      sv[k] = v + vs
    }
  }
}

/**
 * 煙擋得住這個取樣點上原本的東西幾成，查表：聲納看到的東西（波前、回波：聲波穿得過去）、
 * 自己會發光的（熔岩碎塊、火山彈、氣泡、信標、打撈箱的燈：危險和目標要看得到）擋得少，其他的全擋
 */
export const SMOKE_THRU = new Float32Array(64).fill(1)
for (const m of [MAT.RING, MAT.WAKE, MAT.ECHO, MAT.ECHO_HOT, MAT.BLIP, MAT.CLIFF, MAT.BEACON, MAT.LOOT]) SMOKE_THRU[m] = 0.35
for (const m of [MAT.EMBER, MAT.LAVA, MAT.MAGMA, MAT.ZAP, MAT.LUME]) SMOKE_THRU[m] = 0.25
SMOKE_THRU[MAT.BUBBLE] = 0.5
