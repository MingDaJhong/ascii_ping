/**
 * 解夢的時候船後面的東西：一顆燒著的大眼睛（跟井主頭上那顆火眼睛是同一種）。
 * 船在正中間，從頭到尾都在眼睛前面（結束的時候才接得到被拍碎、被放走）；井主的觸手也在前面。
 * 圍著船的轉盤是網頁的元件（ui/dream-dial.ts），也是火。
 *
 *   眼皮   外面的世界像紙一樣從中間一條縫燒開，越燒越快，在船後面蓋住整個畫面；沒解開的話，船被拍碎以後闔上（Lord.veil）
 *   瞳孔   正中間全黑的一塊，一開始整艘船和轉盤都在裡面；邊上一圈燒紅的
 *   火     一圈火舌從轉盤外面往外竄，越外面越往上彎（火往上燒），前後四層，長短、疏密都不一樣；火星越飛越快。
 *          瞳孔縮到轉盤裡面以後，轉盤底下只有暗暗的火（轉盤要看得清楚），外面照樣燒得最旺
 *   時間   越少瞳孔縮得越小、火越紅：不用另外畫倒數。時間越少、越接近解開，火都燒得越大、越快（Lord.blaze）
 *   解開   整顆眼睛越來越快放大，船衝過瞳孔，四周全黑，然後世界慢慢亮回來（Lord.zoom）
 *
 * 以前是左右對稱的毛，外面一塊一塊彩色的方塊拼成隧道：使用者說像萬花筒。所以不要左右對稱、不要一塊一塊的花色：
 * 顏色只照溫度排（燙的白、黃，再來橘、紅）。
 *
 * 外面的世界全黑了以後（DreamFrame.dark）就不畫了，只剩船、氣泡、觸手和這顆眼睛。
 *
 * 火很重：每個取樣點都要算好幾層。CPU 版整張算完 1× 要十幾毫秒、2.5× 要七十幾毫秒，一秒只剩 10 格，轉盤的指針就抓不準了。
 * 轉盤優先（使用者決定的），所以玩的時候省著算（draw 的 lean）：一格只換一截火，其他的用前幾格算好的，火一秒大約換 15～30 次；
 * 船、觸手、眼皮、轉盤還是每一格都動
 * 只照取樣點在畫面的哪裡算，跟世界的座標沒有關係。CPU 版在這裡，GPU 版是 platform/gpu/glsl.ts 的 DREAM_AT：公式要一樣
 */
import { type Field, OBJ, SX, SY } from '../field'
import { MAT } from '../grid'
import { hash2, smoothstep, TAU, vnoise2 } from '../noise'
import type { World } from '../world'
import { DARK, ZOOM } from './lord'

/** 在眼皮裡面多深以內是邊：越靠近邊越暗、最邊上燒得紅紅的（glsl.ts 一樣；要比 DR.CHAR 大，更裡面的才不用算參差的邊） */
const LID_EDGE = 0.3
/** 按錯的時候畫面震幾個取樣點（整數：離中間多遠的表才不用重算） */
const SHAKE = 5
/**
 * 省著算：取樣點超過 LEAN_FINE 個的話，左右、上下都隔一個算一個，中間的取平均（格子夠細，看不出來）；一格最多算 LEAN_N 個。
 * 停了 LEAN_GAP 秒以上（下一次做夢、換到這種畫質）、整顆放大超過 LEAN_ZOOM 倍（衝過瞳孔）：前幾格的不能用，一格算完
 */
const LEAN_FINE = 200000
const LEAN_N = 48000
const LEAN_GAP = 0.5
const LEAN_ZOOM = 1.2

/** 長度的單位：幾公尺算 1（平常的畫面短邊的一半）。照公尺算，手機直拿的時候眼睛跟船也是一樣的比例 */
export const EYE_M = 29.25

/**
 * 火舌的根在離中間多遠（瞳孔縮得更小也不跟進去）、一般的火燒到多遠；越外面往上彎多少；流多快（乘 Lord.flow）；生氣的時候長幾成；
 * 整片火多大（夢剛開始、最激烈的時候，Lord.blaze）；
 * 眼睛裡面（轉盤底下）的火剩幾成亮、從多遠到多遠亮回來；從多遠到多遠越來越容易斷；一絲一絲從多暗到多亮；
 * 瞳孔的邊參差多少；眼皮燒開的邊參差多少；雜訊的種子
 */
export const DR = {
  ROOT: 0.8, OUT: 1.62, RISE: 0.6, FLOW: 2, WILD: 0.4, SIZE: [0.6, 1.7],
  DIM: 0.42, SHADE: [0.76, 0.92], TORN: [0.15, 0.9], LIT: [0.12, 0.85], RIM: 0.05, CHAR: 0.2, SEED: 640,
} as const
/** 三種雜訊，轉一圈各有幾格（要整數，正下方才接得起來）、往外的方向一格多長、流多快：大的把火舌推歪推斷、中的是一束一束、細的是一絲一絲 */
export const CURL = [11, 4, 2.2] as const
export const WISP = [76, 7, 4.4] as const
export const HAIR = [300, 9, 6] as const
/**
 * 四層火舌，後面的先：轉一圈幾條、最長多長（1 = 燒到 OUT）、長短換得多快、
 * 邊上多燙、中間再燙多少、從邊往裡面多深到中間的溫度（1 = 正中間）
 */
export const TONGUES = [
  [15, 2.4, 0.6, 0, 0.24, 0.95],
  [13, 1.2, 1, 0.18, 0.42, 0.8],
  [21, 0.85, 1.4, 0.32, 0.42, 0.8],
  [34, 0.42, 2, 0.52, 0.42, 0.9],
] as const
/** 後面那一層的邊是糊的：從火舌外面這麼多就開始有一點光 */
export const SMOULDER = 0.15
/** 溫度到多少以下是哪一種顏色（紅、橘紅、橘、金黃，剩下的是白的） */
export const FIRE_HUE = [
  [0.34, MAT.BEAST_IRIS],
  [0.74, MAT.LAVA],
  [1.02, MAT.EMBER],
  [1.22, MAT.MAGMA],
  [9, MAT.SNOW_LIT],
] as const
/** 火星：轉一圈幾格、往外的方向一格多長、流多快（照離中間多遠的對數算：越外面飛得越快）、幾成的格子有、多細長、多大（最小、再加多少） */
export const SPARK = { N: 46, LEN: 5, V: 4, P: 0.3, THIN: 0.33, R: [0.008, 0.008] } as const

/** 這一格的夢（CPU、GPU 用同一份） */
export class DreamFrame {
  /** 看得到夢、外面的世界全黑了（只剩船、氣泡、觸手和眼睛）、眼睛蓋住整個畫面了 */
  on = false
  dark = false
  full = false
  /** 畫面的中間在第幾個取樣點（左右、上下；震的時候移開整數個）、1 有幾個取樣點 */
  cx = 0
  cy = 0
  u = 1
  /** 眼皮中間張開多高、往兩邊收多快（高 = lid × (1 - kx × X²)）、燒開的邊參差多少；外面的世界剩多亮 */
  lid = 0
  kx = 0
  char = 0
  dim = 1
  pupil = 0
  flow = 0
  rage = 0
  /** 火燒多大（DR.SIZE） */
  size = 1
  /** 整顆放大幾倍 */
  zoom = 1
  /** 世界的時間 */
  t = 0
}

/** 畫面寬 SW、高 SH 個取樣點 */
export function dreamOf(w: World, SW: number, SH: number, D: DreamFrame): DreamFrame {
  const L = w.level?.lord
  D.on = L !== undefined && L !== null && L.veil > 0
  D.dark = D.full = false
  D.t = w.t
  if (!L || !D.on) return D
  // 按錯震一下（跟世界的震動同一個 jolt）
  const j = SHAKE * Math.min(1, w.jolt)
  D.cx = SW / 2 + Math.round(j * Math.sin(w.t * 37))
  D.cy = SH / 2 + Math.round(j * Math.sin(w.t * 29 + 1))
  D.u = (EYE_M * SW) / w.viewW
  const wide = SW / 2 / D.u
  const high = SH / 2 / D.u
  // 一條縫 → 蓋住整個畫面，越張越快
  const e = (Math.exp(6 * L.veil) - 1) / (Math.exp(6) - 1)
  D.kx = 1 / (1.3 * wide) ** 2
  // 衝過瞳孔以後沒有眼睛了，只剩四周從全黑亮回來
  D.lid = L.zoom >= ZOOM ? 0 : (3.2 * high + 0.4) * e
  D.char = DR.CHAR * Math.min(1, 4 * D.lid)
  D.dim = Math.max(0, 1 - L.veil / DARK)
  D.dark = D.dim === 0
  D.full = D.lid * (1 - D.kx * (wide + 0.05) ** 2) - D.char - high > 0.35
  D.zoom = L.zoom
  D.pupil = L.pupil
  D.flow = L.flow
  D.rage = L.rage
  D.size = DR.SIZE[0] + (DR.SIZE[1] - DR.SIZE[0]) * L.blaze
  return D
}

/** sin 的表（每個取樣點都要算，Math.sin 太慢）。兩格之間要內插：直接取最近的一格，跟 GPU 版挑的字會差到 1% 以上 */
const SINE = Float32Array.from({ length: 4097 }, (_, k) => Math.sin((k * TAU) / 4096))
const sine = (x: number): number => {
  const t = x * (4096 / TAU)
  const i = Math.floor(t)
  const a = SINE[i & 4095]
  return a + (SINE[(i & 4095) + 1] - a) * (t - i)
}

/**
 * 一圈的值雜訊（跟 noise.ts 的 vnoise2 一樣，左右 px 格接成一圈）。往外的方向每 ROWS 格重複：
 * 亂數先算好放在表裡，一次畫面最多用到二十幾格，看不出來
 */
export const ROWS = 64
class RingNoise {
  private readonly px: number
  private readonly tab: Float32Array

  constructor(px: number, seed: number) {
    this.px = px
    this.tab = Float32Array.from({ length: px * ROWS }, (_, k) => hash2(k % px, Math.floor(k / px), seed))
  }

  /** x 在 ±px 以內（方向最多轉一圈）：最多補一圈就好，不用真的取餘數 */
  at(x: number, y: number): number {
    const { px, tab } = this
    const xf = Math.floor(x)
    const yf = Math.floor(y)
    const x0 = xf < 0 ? (xf | 0) + px : xf | 0
    const x1 = x0 + 1 === px ? 0 : x0 + 1
    const r0 = (yf & (ROWS - 1)) * px
    const r1 = ((yf + 1) & (ROWS - 1)) * px
    const fx = x - xf
    const fy = y - yf
    const u = fx * fx * (3 - 2 * fx)
    const a = tab[r0 + x0]
    const c = tab[r1 + x0]
    const top = a + (tab[r0 + x1] - a) * u
    return top + (c + (tab[r1 + x1] - c) * u - top) * fy * fy * (3 - 2 * fy)
  }
}

/** smoothstep，(b - a) 的倒數先算好（除法很慢，每個取樣點要用五、六次） */
const ramp = (x: number, a: number, k: number): number => {
  const t = (x - a) * k
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)
}
const TORN_K = 1 / (DR.TORN[1] - DR.TORN[0])
const SHADE_K = 1 / (DR.SHADE[1] - DR.SHADE[0])
const LIT_K = 1 / (DR.LIT[1] - DR.LIT[0])
/** 一層火舌的數字攤平（每個取樣點都要用，不要每次拆陣列）；顏色也是。後面那一層的邊是糊的，也比較不會斷 */
const LAYERS = TONGUES.map(([n, , , cool, hot, deep], l) => {
  const from = l === 0 ? -SMOULDER : 0
  return { n, turn: n / TAU, off: 0.37 * (l + 1), cool, hot, from, k: 1 / (deep - from), torn: l === 0 ? 0.5 : 1, top: cool + hot }
})
const HUE_TO = Float64Array.from(FIRE_HUE, ([to]) => to)
const HUE_MAT = Uint8Array.from(FIRE_HUE, ([, m]) => m)
/** 火舌疏密的表：轉一圈幾格 */
const NB = 1024

/** CPU 版 */
export class DreamSkin {
  readonly frame = new DreamFrame()
  /** 每個取樣點離中間多遠（和它的對數）、在哪個方向（正上方是 0，順時針）：畫面大小變了才重算，四周多 SHAKE 個 */
  private rad = new Float32Array(0)
  private log = new Float32Array(0)
  private ang = new Float32Array(0)
  private PW = 0
  private pu = 0
  /** 省著算的火：多亮、什麼顏色（跟 rad 一樣大）；上一次換的是第幾截、什麼時候 */
  private keepV = new Float32Array(0)
  private keepM = new Uint8Array(0)
  private band = 0
  private bandT = NaN
  private readonly curl = new RingNoise(CURL[0], DR.SEED)
  private readonly wisp = new RingNoise(WISP[0], DR.SEED + 2)
  private readonly hair = new RingNoise(HAIR[0], DR.SEED + 1)
  /** 這一格每一條火舌多長（的倒數）；每個方向的火舌擠到旁邊多少（疏密不一樣） */
  private readonly tall = TONGUES.map(([n]) => new Float32Array(n))
  private readonly bunch = new Float32Array(NB + 1)
  /** 這一格火舌的根在離中間多遠、到 OUT 多長（的倒數）；整顆放大幾倍（的倒數、對數）；瞳孔裡面多亮 */
  private root = 1
  private reach = 1
  private iz = 1
  private lz = 0
  private glow = 0
  /** 上一格火星的亂數 */
  private kx = NaN
  private ky = NaN
  private h1 = 0
  private h2 = 0
  private h3 = 0

  private polar(SW: number, SH: number, u: number): void {
    const PW = SW + 2 * SHAKE
    const PH = SH + 2 * SHAKE
    if (this.PW === PW && this.pu === u && this.rad.length === PW * PH) return
    this.PW = PW
    this.pu = u
    this.rad = new Float32Array(PW * PH)
    this.log = new Float32Array(PW * PH)
    this.ang = new Float32Array(PW * PH)
    for (let j = 0, k = 0; j < PH; j++) {
      const Y = (PH / 2 - j - 0.5) / u
      for (let i = 0; i < PW; i++, k++) {
        const X = (i + 0.5 - PW / 2) / u
        const r = Math.sqrt(X * X + Y * Y)
        this.rad[k] = r
        this.log[k] = Math.log(r)
        this.ang[k] = Math.atan2(X, Y)
      }
    }
    this.bandT = NaN
  }

  /** 畫在船、觸手的後面，別的東西的前面（外面的世界順便變暗）。每一格要先用 dreamOf 算好 frame。lean：火省著算（見檔頭） */
  draw(f: Field, lean = false): void {
    const D = this.frame
    const { W, H, SW, sv, sm, so, sr, glyph, alt } = f
    const SH = H * SY
    this.polar(SW, SH, D.u)
    const { PW } = this
    const { full, dark } = D
    const flow = DR.FLOW * D.flow
    const wild = (1 + DR.WILD * D.rage) * D.size
    for (let l = 0; l < TONGUES.length; l++) {
      const [n, len, rate] = TONGUES[l]
      const seed = DR.SEED + 10 + 2 * l
      const T = this.tall[l]
      for (let k = 0; k < n; k++) {
        const s = flow * rate + 9 * hash2(k, 5, seed)
        const i = Math.floor(s)
        const u = s - i
        const h0 = hash2(k, i, seed + 1)
        const q = h0 + (hash2(k, i + 1, seed + 1) - h0) * u * u * (3 - 2 * u)
        T[k] = 1 / (len * wild * (0.25 + 0.2 * q + 0.95 * q * q))
      }
    }
    this.root = Math.max(D.pupil, DR.ROOT)
    this.reach = 1 / (DR.OUT - this.root)
    this.iz = 1 / D.zoom
    this.lz = Math.log(D.zoom)
    this.glow = 0.16 + 0.5 * D.rage
    const { bunch } = this
    for (let k = 0; k <= NB; k++) {
      const a = (k / NB - 0.5) * TAU
      bunch[k] = 0.09 * Math.sin(2 * a + 1.1 + 0.3 * flow) + 0.05 * Math.sin(5 * a - 0.4 * flow)
    }
    // 震的時候整張圖移開整數個取樣點
    const di = D.cx - SW / 2
    const dj = D.cy - SH / 2
    if (lean) this.some(SW * SH, flow)
    const { keepV, keepM } = this
    for (let j = 0; j < SH; j++) {
      const Y = (D.cy - j - 0.5) / D.u
      // 這一列中間離眼皮的邊夠遠（LID_EDGE）的那一段：不用一個一個問，省著算的時候照抄就好
      const far = full ? Infinity : D.u * Math.sqrt(Math.max(0, (1 - (Math.abs(Y) + LID_EDGE) / D.lid) / D.kx))
      const i0 = Math.max(0, Math.ceil(D.cx - 0.5 - far))
      const i1 = Math.min(SW, Math.floor(D.cx - 0.5 + far) + 1)
      const row = (j + SHAKE - dj) * PW + SHAKE - di
      for (let i = 0; i < SW; i++) {
        if (lean && i === i0 && i0 < i1) {
          for (let k = j * SW + i0, p = row + i0, end = j * SW + i1; k < end; k++, p++) {
            if (so[k] === OBJ.SUB || so[k] === OBJ.LORD) continue
            sv[k] = keepV[p]
            sm[k] = keepM[p]
            // 外面全黑了以後本來就都是海水
            if (dark) continue
            so[k] = OBJ.WATER
            sr[k] = 0
          }
          i = i1 - 1
          continue
        }
        const k = j * SW + i
        if (so[k] === OBJ.SUB || so[k] === OBJ.LORD) continue
        const X = (i + 0.5 - D.cx) / D.u
        const h = i >= i0 && i < i1 ? 1 : this.open(X, Y)
        if (h <= 0) {
          sv[k] *= D.dim
          continue
        }
        so[k] = OBJ.WATER
        sr[k] = 0
        if (lean) {
          sv[k] = keepV[row + i]
          sm[k] = keepM[row + i]
        } else this.spot(k, sv, sm, row + i, X, Y, flow)
        // 眼皮的邊：燒得紅紅的
        if (h < LID_EDGE) {
          sv[k] *= smoothstep(0, LID_EDGE, h)
          if (h < 0.05) {
            sm[k] = h < 0.02 ? MAT.LAVA : MAT.BEAST_IRIS
            sv[k] = 0.95 * (1 - h / 0.05)
          }
        }
      }
    }
    // 蓋住的格子：不要再畫魚、氣泡、千眼的圓點（世界全黑以後本來就沒有）
    if (dark) return
    for (let j = 0, q = 0; j < H; j++) {
      const Y = (D.cy - j * SY - SY / 2) / D.u
      for (let i = 0; i < W; i++, q++) {
        if (this.open((i * SX + SX / 2 - D.cx) / D.u, Y) <= 0) continue
        glyph[q] = 0
        if (alt !== null) alt[q] = 0
      }
    }
  }

  /** 第 p 個方向、遠近（rad 那幾張表的）的眼睛，寫到第 k 個。離中間左右 X、上下 Y */
  private spot(k: number, sv: Float32Array, sm: Uint8Array, p: number, X: number, Y: number, flow: number): void {
    const { rad, log, ang, glow } = this
    const { pupil } = this.frame
    const r = rad[p] * this.iz
    if (r < pupil - 0.5 * DR.RIM) {
      // 瞳孔裡面：只有靠近邊的地方透一點紅光
      sv[k] = glow * Math.exp(9 * (r - pupil))
      sm[k] = MAT.BEAST_IRIS
      return
    }
    const q = 1 / rad[p]
    this.fire(k, sv, sm, r, log[p] - this.lz, ang[p], X * q, Y * q, flow, glow)
  }

  /** 省著算：從上到下輪流，這一格換一截（畫面有 n 個取樣點），放在 keepV、keepM */
  private some(n: number, flow: number): void {
    const { PW, rad } = this
    const { u, t, zoom } = this.frame
    const PH = rad.length / PW
    if (this.keepV.length !== rad.length) {
      this.keepV = new Float32Array(rad.length)
      this.keepM = new Uint8Array(rad.length)
    }
    const { keepV, keepM } = this
    const step = n > LEAN_FINE ? 2 : 1
    const fresh = !(Math.abs(t - this.bandT) < LEAN_GAP)
    const parts = fresh || zoom > LEAN_ZOOM ? 1 : Math.ceil(n / (step * step * LEAN_N))
    this.bandT = t
    this.band = (this.band + 1) % parts
    const from = 2 * Math.round((PH * this.band) / parts / 2)
    const to = 2 * Math.round((PH * (this.band + 1)) / parts / 2)
    for (let j = from; j < to; j += step) {
      const Y = (PH / 2 - j - 0.5) / u
      for (let i = 0, p = j * PW; i < PW; i += step, p += step) this.spot(p, keepV, keepM, p, (i + 0.5 - PW / 2) / u, Y, flow)
    }
    if (step === 1) return
    // 隔一個算一個：先補左右中間的，再補上下中間的。最右邊、最下面沒有下一個，跟前一個一樣
    for (let j = from; j < to; j += 2) {
      for (let p = j * PW + 1, end = (j + 1) * PW; p < end; p += 2) {
        keepV[p] = p + 1 < end ? 0.5 * (keepV[p - 1] + keepV[p + 1]) : keepV[p - 1]
        keepM[p] = keepM[p - 1]
      }
    }
    for (let j = from; j < to; j += 2) {
      const next = j + 2 < PH ? 2 * PW : 0
      for (let p = j * PW, end = p + PW; p < end; p++) {
        keepV[p + PW] = 0.5 * (keepV[p] + keepV[p + next])
        keepM[p + PW] = keepM[p]
      }
    }
  }

  /** 在眼皮裡面多深（負的 = 外面）：像紙燒開的邊，參差不齊 */
  private open(X: number, Y: number): number {
    const D = this.frame
    const h = D.lid * (1 - D.kx * X * X) - Math.abs(Y)
    if (h > D.char || h < -D.char) return h
    return h + D.char * (vnoise2(8 * X + 5 * Y, 8 * Y - 5 * X - 3 * D.flow, DR.SEED + 6) + vnoise2(18 * X - 15 * Y, 18 * Y + 15 * X, DR.SEED + 7) - 1)
  }

  /** 第 k 個取樣點的火：離中間 r（對數 lr）、方向 a（和它的 sin、cos） */
  private fire(k: number, sv: Float32Array, sm: Uint8Array, r: number, lr: number, a: number, sa: number, ca: number, flow: number, glow: number): void {
    const { frame: D, root, reach } = this
    const g = (r - root) * reach
    const gg = g > 0 ? g : 0
    // 火往上燒：越外面越往上彎。疏密不一樣，再左右擺；火尖擺得最大、根不動
    const ab = (a / TAU + 0.5) * NB
    const ai = Math.min(NB - 1, Math.floor(ab))
    let th = a + DR.RISE * gg * sa + this.bunch[ai] + (this.bunch[ai + 1] - this.bunch[ai]) * (ab - ai)
    const e = this.curl.at(th * (CURL[0] / TAU), CURL[1] * lr - CURL[2] * flow)
    if (gg > 0) th += gg * (0.1 * sine(3 * th + 7 * lr - 4 * flow) + 0.05 * sine(8 * th - 13 * lr + 7 * flow + 1.7) + 0.35 * (e - 0.5))
    const c = this.wisp.at(th * (WISP[0] / TAU), WISP[1] * lr - WISP[2] * flow)
    // 一絲一絲的：只有瞳孔的邊、有火的地方才要算（這裡 -1 是還沒算）
    const far = r - D.pupil
    let n = far < 0.07 ? this.strand(th, c, lr, flow) : -1
    const edge = far + DR.RIM * (0.5 - n)
    let v: number
    let m: number = MAT.BEAST_IRIS
    if (edge < 0) v = glow * Math.exp(9 * Math.min(0, far))
    else {
      // 根是連成一片的；越外面越容易斷開、飛走。往上的比較長
      let heat = Math.max(0, 1 - 7 * gg)
      const cut = 0.55 * (c - 0.3) * ramp(g, DR.TORN[0], TORN_K) + 0.35 * (e - 0.5) * gg
      const up = gg * (1 - 0.23 * ca)
      // 從最燙的那一層往後算：後面的不可能更燙就不用算了
      for (let l = LAYERS.length - 1; l >= 0; l--) {
        const T = LAYERS[l]
        if (heat >= T.top) break
        const x = th * T.turn + T.off
        const kx = Math.floor(x)
        const y = up * this.tall[l][kx < 0 ? kx + T.n : kx]
        const d = (y < 1 ? (1 - y) * (1.2 + 0.3 * y - 0.9 * y * y) : 1 - y) - Math.abs(2 * (x - kx) - 1) - T.torn * cut
        if (d <= T.from) continue
        const q = T.cool + T.hot * ramp(d, T.from, T.k)
        if (q > heat) heat = q
      }
      if (heat > 0) {
        if (n < 0) n = this.strand(th, c, lr, flow)
        // 轉盤底下的火暗一點，瞳孔的邊一直是燒紅的一圈
        if (r < DR.SHADE[1]) heat *= Math.max(DR.DIM + (1 - DR.DIM) * ramp(r, DR.SHADE[0], SHADE_K), 1 - 14 * edge)
        heat *= 0.42 + ramp(n, DR.LIT[0], LIT_K)
      }
      v = 0.05 + 1.15 * heat
      heat -= 0.5 * D.rage
      let q = 0
      while (heat >= HUE_TO[q]) q++
      m = HUE_MAT[q]
    }
    if (g > 0.05) {
      const x = th * (SPARK.N / TAU)
      const y = SPARK.LEN * lr - SPARK.V * flow
      const kx = Math.floor(x)
      const ky = Math.floor(y)
      if (kx !== this.kx || ky !== this.ky) {
        this.kx = kx
        this.ky = ky
        const ix = kx - SPARK.N * Math.floor(kx / SPARK.N)
        this.h1 = hash2(ix, ky, DR.SEED + 30)
        this.h2 = 0.25 + 0.5 * hash2(ix, ky, DR.SEED + 31)
        this.h3 = 0.25 + 0.5 * hash2(ix, ky, DR.SEED + 32)
      }
      if (this.h1 < SPARK.P) {
        const dx = (x - kx - this.h2) * (TAU / SPARK.N) * r
        const dy = (y - ky - this.h3) * (SPARK.THIN / SPARK.LEN) * r
        const s = 1 - Math.sqrt(dx * dx + dy * dy) / Math.max(1.2 / D.u, SPARK.R[0] + SPARK.R[1] * r * (this.h1 / SPARK.P))
        if (s > 0 && 0.4 + s > v) {
          v = 0.4 + s
          m = s > 0.45 ? MAT.MAGMA : MAT.LAVA
        }
      }
    }
    sv[k] = v
    sm[k] = m
  }

  /** 火裡面一絲一絲的亮紋（0～1） */
  private strand(th: number, c: number, lr: number, flow: number): number {
    return 0.55 * this.hair.at(th * (HAIR[0] / TAU) + 1.2 * c, HAIR[1] * lr - HAIR[2] * flow) + 0.45 * c
  }
}
