/**
 * 解夢的時候船後面的東西：一顆毛茸茸的大眼睛（使用者要的：像燒機軟體那種毛茸茸的甜甜圈，跟井主很搭）。
 * 船在正中間，從頭到尾都在眼睛前面（結束的時候才接得到被拍碎、被放走）；井主的觸手也在前面。
 * 圍著船的轉盤是網頁的元件（ui/lord-mark.ts 的 DreamDial）。
 *
 *   眼皮   從一條縫越張越快，在船後面蓋住整個畫面；沒解開的話，船被拍碎以後闔上（Lord.veil）
 *   瞳孔   正中間全黑的一塊，一開始整艘船和轉盤都在裡面
 *   毛     一圈甜甜圈，比畫面還高（使用者要大一點）；一絲一絲往外長、往瞳孔流；奶白、金、橘、鏽紅、深紅一塊一塊，
 *          左右對稱（看久了像一張臉），正上、正下各一道深紅
 *   後面   一塊一塊凸出來的方塊拼成的隧道，往自己這邊飛
 *   時間   越少瞳孔縮得越小、流得越快、越紅：不用另外畫倒數
 *   解開   整顆眼睛越來越快放大，船衝過瞳孔，四周全黑，然後世界慢慢亮回來（Lord.zoom）
 *
 * 外面的世界全黑了以後（DreamFrame.dark）就不畫了，只剩船、氣泡、觸手和這顆眼睛。
 * 只照取樣點在畫面的哪裡算，跟世界的座標沒有關係。CPU 版在這裡，GPU 版是 platform/gpu/glsl.ts 的 DREAM_AT：公式要一樣
 */
import { type Field, OBJ, SX, SY } from '../field'
import { MAT } from '../grid'
import { hash2, smoothstep, VNoise } from '../noise'
import type { World } from '../world'
import { DARK, ZOOM } from './lord'

const TAU = Math.PI * 2
/** 按錯的時候畫面震幾個取樣點（整數：離中間多遠的表才不用重算） */
const SHAKE = 5

/** 長度的單位：幾公尺算 1（平常的畫面短邊的一半）。照公尺算，手機直拿的時候眼睛跟船也是一樣的比例 */
export const EYE_M = 29.25

/**
 * 毛：外圈（不算翹出去的毛尖）、半圈幾絲（1 有幾個取樣點 × 這個：一絲四、五個取樣點寬，哪一種密度都看得出是毛）、
 *   從裡到外幾截、捲多少、毛尖參差多少、花色一塊多大（轉一圈的方向、往外的方向）、毛把花色的邊界弄亂多少；
 *   正上、正下那兩道多寬、多重
 * 隧道：幾排、一圈幾塊、彎多少、離中間多遠開始亮、多遠最亮；兩旁最亮（上下多高以內）
 */
export const DR = {
  OUT: 1.32, HAIR: 0.86, LEN: 7, CURL: 1.7, FRAY: 0.62, PATCH: [2.1, 1.5], MIX: 0.42, BLOT: [0.13, 0.3],
  ROWS: 12, NB: 44, BEND: 0.16, FAR: [1.12, 1.7], SIDE: 0.55, SEED: 640,
} as const
/** 毛的花色：到多少以下是哪一種、有多亮（奶白、金、橘、鏽紅，剩下的是深紅） */
export const FUR = [
  [0.42, MAT.CLOAK, 1.12],
  [0.53, MAT.GILT, 1.05],
  [0.65, MAT.EMBER, 0.95],
  [0.79, MAT.LAVA, 0.74],
  [9, MAT.BEAST_IRIS, 0.46],
] as const
/** 隧道的方塊：亂數到多少以下是哪一種（橘、深橘、金褐、黃綠，剩下的是暗褐色）；凸出來的側面 */
export const BRICK = [
  [0.4, MAT.EMBER],
  [0.64, MAT.LAVA],
  [0.84, MAT.PROP],
  [0.92, MAT.BEAST_EYE],
  [9, MAT.DEBRIS],
] as const
export const BRICK_SIDE = MAT.HULL_RUST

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
  /** 眼皮中間張開多高、往兩邊收多快（高 = lid × (1 - kx × X²)）；外面的世界剩多亮 */
  lid = 0
  kx = 0
  dim = 1
  pupil = 0
  flow = 0
  rage = 0
  /** 毛晃到哪裡（一圈） */
  sway = 0
  /** 整顆放大幾倍 */
  zoom = 1
}

/** 畫面寬 SW、高 SH 個取樣點 */
export function dreamOf(w: World, SW: number, SH: number, D: DreamFrame): DreamFrame {
  const L = w.level?.lord
  D.on = L !== undefined && L !== null && L.veil > 0
  D.dark = D.full = false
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
  D.dim = Math.max(0, 1 - L.veil / DARK)
  D.dark = D.dim === 0
  D.full = D.lid * (1 - D.kx * (wide + 0.05) ** 2) - high > 0.35
  D.zoom = L.zoom
  D.pupil = L.pupil
  D.flow = L.flow
  D.rage = L.rage
  D.sway = (w.t * 1.3) % TAU
  return D
}

/** 毛最遠翹到哪裡（再遠只有隧道） */
const TIP = 1.18 * DR.OUT
/** sin 的表（每個取樣點都要算，Math.sin 太慢）。兩格之間要內插：直接取最近的一格，跟 GPU 版挑的字會差到 1% 以上 */
const SINE = Float32Array.from({ length: 4097 }, (_, k) => Math.sin((k * TAU) / 4096))
const sine = (x: number): number => {
  const t = x * (4096 / TAU)
  const i = Math.floor(t)
  const a = SINE[i & 4095]
  return a + (SINE[(i & 4095) + 1] - a) * (t - i)
}

/** CPU 版。毛左右對稱，只算左半邊 */
export class DreamSkin {
  readonly frame = new DreamFrame()
  /** 每個取樣點離中間多遠、在哪個方向（正上方是 0，順時針；左半邊是負的）、隧道的第幾排（直的、歪掉的）、多亮：畫面大小變了才重算，四周多 SHAKE 個 */
  private rad = new Float32Array(0)
  private ang = new Float32Array(0)
  private row = new Float32Array(0)
  private bent = new Float32Array(0)
  private far = new Float32Array(0)
  private PW = 0
  private pu = 0
  /** 這一格的甜甜圈：中間在離瞳孔中心多遠的地方、一半有多厚 */
  private mid = 0
  private half = 1
  /** 左半邊這一列的毛：蓋住幾成、多亮、材質 */
  private rc = new Float32Array(0)
  private rv = new Float32Array(0)
  private rm = new Uint8Array(0)
  private readonly n1 = new VNoise()
  private readonly n2 = new VNoise()
  private readonly n3 = new VNoise()
  private readonly n4 = new VNoise()
  /** 上一塊方塊的亂數 */
  private hx = NaN
  private hy = NaN
  private h1 = 0
  private h2 = 0

  private polar(SW: number, SH: number, u: number): void {
    const PW = SW + 2 * SHAKE
    const PH = SH + 2 * SHAKE
    if (this.PW === PW && this.pu === u && this.rad.length === PW * PH) return
    this.PW = PW
    this.pu = u
    this.rad = new Float32Array(PW * PH)
    this.ang = new Float32Array(PW * PH)
    this.row = new Float32Array(PW * PH)
    this.bent = new Float32Array(PW * PH)
    this.far = new Float32Array(PW * PH)
    this.rc = new Float32Array(SW)
    this.rv = new Float32Array(SW)
    this.rm = new Uint8Array(SW)
    for (let j = 0, k = 0; j < PH; j++) {
      const Y = (PH / 2 - j - 0.5) / u
      for (let i = 0; i < PW; i++, k++) {
        const X = (i + 0.5 - PW / 2) / u
        const r = Math.sqrt(X * X + Y * Y)
        const a = Math.atan2(X, Y)
        this.rad[k] = r
        this.ang[k] = a
        this.row[k] = DR.ROWS / r
        this.bent[k] = 0.5 * Math.sin(3 * a + 1)
        this.far[k] = smoothstep(DR.FAR[0], DR.FAR[1], r)
      }
    }
  }

  /** 畫在船、觸手的後面，別的東西的前面（外面的世界順便變暗）。每一格要先用 dreamOf 算好 frame */
  draw(f: Field): void {
    const D = this.frame
    const { W, H, SW, sv, sm, so, sr, glyph, alt } = f
    const SH = H * SY
    this.polar(SW, SH, D.u)
    this.mid = 0.5 * (DR.OUT + D.pupil)
    this.half = 0.5 * (DR.OUT - D.pupil)
    const { rad, ang, row, bent, far, rc, rv, rm, PW, mid } = this
    const { zoom } = D
    const iz = 1 / zoom
    // 震的時候整張圖移開整數個取樣點：中間還是在兩個取樣點之間，左右一樣對稱
    const di = D.cx - SW / 2
    const dj = D.cy - SH / 2
    const mirror = SW + 2 * di - 1
    const { full } = D
    for (let j = 0, k = 0; j < SH; j++) {
      const Y = (D.cy - j - 0.5) / D.u
      const ye = (Y * iz) / DR.SIDE
      const side = 0.24 + 0.76 * Math.exp(-ye * ye)
      let p = (j + SHAKE - dj) * PW + SHAKE - di
      for (let i = 0; i < SW; i++, k++, p++) {
        const X = (i + 0.5 - D.cx) / D.u
        const h = full ? 1 : D.lid * (1 - D.kx * X * X) - Math.abs(Y)
        const r = rad[p] * iz
        // 毛：右半邊照抄左半邊的（被船擋住的也要算：右邊那一格可能沒被擋住）
        const m = mirror - i
        if (r > TIP) rc[i] = rv[i] = 0
        else if (X > 0 && m >= 0) {
          rc[i] = rc[m]
          rv[i] = rv[m]
          rm[i] = rm[m]
        } else this.fur(i, r, Math.abs(ang[p]), Y * iz)
        if (so[k] === OBJ.SUB || so[k] === OBJ.LORD) continue
        if (h <= 0) {
          sv[k] *= D.dim
          continue
        }
        so[k] = OBJ.WATER
        sr[k] = 0
        const c = rc[i]
        const fv = rv[i] * c
        let v = fv
        let mt = rm[i]
        if (c < 1) {
          let bv: number
          let bm: number = MAT.BEAST_IRIS
          if (r < mid) bv = (0.05 + 0.4 * D.rage) * smoothstep(0.45, 1, r / D.pupil)
          else {
            // 隧道：越靠中間越遠，排得越密
            const glow = (zoom === 1 ? far[p] : smoothstep(DR.FAR[0], DR.FAR[1], r)) * side
            const d = row[p] * zoom + bent[p] + 1.5 * D.flow
            const id = Math.floor(d)
            const u = ((ang[p] + DR.BEND * sine(0.9 * d)) * DR.NB) / TAU + 0.5 * (id & 1)
            const iu = Math.floor(u)
            const fu = u - iu
            const fd = d - id
            if (fu < 0.07 || fd < 0.08) bv = 0.03 * glow
            else if (fd > 0.7 || fu > 0.84) {
              bm = BRICK_SIDE
              bv = 0.17 * glow
            } else {
              if (iu !== this.hx || id !== this.hy) {
                this.hx = iu
                this.hy = id
                const ix = iu - DR.NB * Math.floor(iu / DR.NB)
                this.h1 = hash2(ix, id, DR.SEED + 4)
                this.h2 = hash2(ix, id, DR.SEED + 5)
              }
              let q = 0
              while (this.h2 >= BRICK[q][0]) q++
              bm = BRICK[q][1]
              bv = (0.26 + 0.74 * this.h1 * this.h1 + 0.12 * (1 - fd)) * glow
            }
          }
          bv *= 1 - c
          v += bv
          if (bv > fv) mt = bm
        }
        // 眼皮的邊：一條紅紅的光
        if (h < 0.3) {
          v *= smoothstep(0, 0.3, h)
          if (h < 0.035) {
            mt = MAT.BEAST_IRIS
            v = 0.75 * (1 - h / 0.035)
          }
        }
        sv[k] = v
        sm[k] = mt
      }
    }
    // 蓋住的格子：不要再畫魚、氣泡、千眼的圓點（世界全黑以後本來就沒有）
    if (D.dark) return
    for (let j = 0, q = 0; j < H; j++) {
      const Y = (D.cy - j * SY - SY / 2) / D.u
      for (let i = 0; i < W; i++, q++) {
        const X = (i * SX + SX / 2 - D.cx) / D.u
        if (D.lid * (1 - D.kx * X * X) - Math.abs(Y) <= 0) continue
        glyph[q] = 0
        if (alt !== null) alt[q] = 0
      }
    }
  }

  /** 這一列第 i 個取樣點的毛：r 是離中間多遠、a 是離正上方多少（0～π）、Y 是離中間多高 */
  private fur(i: number, r: number, a: number, Y: number): void {
    const D = this.frame
    const S = DR.SEED
    const w = (r - this.mid) / this.half
    const aw = Math.abs(w)
    this.rc[i] = 0
    this.rv[i] = 0
    if (aw >= 1.35) return
    // 毛輕輕地飄
    const th = a + 0.05 * sine(D.sway + 4 * w) * sine(a)
    // 中間的毛朝著自己（短短一點一點），越往兩邊越躺平（長長一絲一絲）
    const q = w / (0.4 + aw)
    const p = 0.62 * this.n3.at(th * DR.PATCH[0] + 2, (w + D.flow) * DR.PATCH[1], S + 2) + 0.38 * this.n4.at(th * 4.3, (w + D.flow) * 3.1 + 9, S + 3)
    const x = th * D.u * DR.HAIR + DR.CURL * sine(9 * p + 3 * q)
    const y = q * DR.LEN + 1.6 * D.flow
    const h = 0.6 * this.n1.at(x, y, S) + 0.4 * this.n2.at(0.31 * x + 5, 0.55 * y, S + 1)
    const c = 1 - smoothstep(0.84, 1.02, aw + DR.FRAY * (0.5 - h))
    if (c <= 0) return
    this.rc[i] = c
    // 正上、正下的深紅
    const g = DR.BLOT[0]
    const o = Math.min(th, Math.PI - th) / g
    const hue = p + DR.MIX * (h - 0.5) + (o < 3 ? DR.BLOT[1] * Math.exp(-o * o) : 0) + 0.3 * D.rage
    let m = 0
    while (hue >= FUR[m][0]) m++
    this.rm[i] = FUR[m][1]
    const lit = 0.3 + 0.6 * Math.sqrt(Math.max(0, 1 - 0.9 * w * w)) + (0.16 * w * Y) / r
    this.rv[i] = FUR[m][2] * lit * (0.16 + 1.05 * smoothstep(0.24, 0.8, h))
  }
}
