/**
 * 千眼怎麼畫（牠在哪裡、每顆泡泡和每隻眼睛的位置在 eyes.ts 算好，兩個版本用同一份）。
 * GPU 版在 platform/gpu/glsl.ts（SPRITE_COMMON 的 u_kind 8、9，SPRITE_FRAG 的 eyesBody、eyesEye），公式照抄這裡，改了要一起改。
 *
 * 畫成圓點（網點印刷那種，hifi.ts 的 paintAlt）而不是 ASCII 字：跟這個世界的東西都不一樣，一眼就看得出牠不屬於這裡。
 * 有船的那幾格照樣用字畫（船在牠前面）；原本的畫質沒有圓點，一樣用 ASCII 的字。
 *
 * 看得到牠的三種光：
 *   探照燈照到的皮（灰紫色，濕濕亮亮的）
 *   牠自己發的光：泡泡的膜、整團的邊、眼睛。睡著的時候很暗，醒了才亮；開著燈的時候眼睛適應了亮光，看起來也比較暗
 *   聲納掃過去的那一下（回波的琥珀色）
 */
import { type Field, OBJ, SKIN, SX, SY } from '../field'
import { MAT } from '../grid'
import { clamp, smoothstep, VNoise } from '../noise'
import { type Ping, ringAmp, SPEED } from '../sonar'
import type { World } from '../world'
import { type Eyes, GONE, MOOD, NBUB, NEYE, SKIN_R } from './eyes'
import { GRIP } from './maul'

/** 一次最多畫幾隻 */
export const EYES_MAX = 2
/** GPU 版：一隻在 u_data 裡佔幾個像素（packEyes：標頭 2 個、泡泡一顆 1 個、眼睛一隻 2 個） */
export const EYES_TEX = 2 + NBUB + 2 * NEYE

/** 泡泡黏在一起的皮多厚（公尺）、一顆影響到多遠 */
export const EYES_SOFT = 1.5
export const EYES_REACH = 7
/** 聲納的回波：多亮、幾秒暗掉、幾秒以後就不算 */
export const EYES_ECHO = 1.25
export const EYES_ECHO_T = 0.75
export const EYES_ECHO_MAX = 3
/** GPU 版的深度：圍著井主、在牠前面的那一層算第幾隻（牠的深度見 lordskin.ts 的 DEPTH：這樣比牠最前面的東西還近） */
export const EYES_FRONT = 14
/** 整團的邊上那圈亮光多寬（公尺） */
export const RIM_W = 1.2
/** 泡泡加起來超過這麼多的地方離邊夠遠，邊上那圈亮光是 0：後面的不用再加 */
const DEEP = Math.exp(RIM_W / EYES_SOFT)
/** 皮的紋路多細（公尺⁻¹）、哪一種雜訊 */
export const EYES_GRAIN = 0.9
export const EYES_SEED = 77

/** 畫面裡看得到的千眼（最多 EYES_MAX 隻）寫到 out，回傳幾隻。y1 是上面。炸開圍著井主、圍著船的那一隻（Eyes.split）連著寫兩次：後面、前面各畫一層 */
export function eyesIn(w: World, x0: number, x1: number, y0: number, y1: number, out: Eyes[]): number {
  let n = 0
  const L = w.level
  if (L) {
    for (let k = 0; k < L.eyes.length && n < EYES_MAX; k++) {
      const e = L.eyes[k]
      if (!(e.here && e.x1 > x0 && e.x0 < x1 && e.y1 > y0 && e.y0 < y1)) continue
      out[n++] = e
      if (e.split && n < EYES_MAX) out[n++] = e
    }
  }
  return n
}

/** eyesIn 寫的第 k 個要畫哪一層：0 整隻、-1 後面的那一半、1 前面的、2 圍著船的時候前面的（連船也蓋得住） */
export function layerOf(list: readonly Eyes[], k: number): number {
  const e = list[k]
  return !e.split ? 0 : k > 0 && list[k - 1] === e ? (e.grip > GRIP.NONE ? 2 : 1) : -1
}

/** 牠自己發的光有多亮：醒著比較亮；探照燈開著的時候比較暗 */
export function eyesLum(w: World, e: Eyes): number {
  const eye = 0.42 + 0.58 * smoothstep(0, 1, w.lampOn ? 0 : Math.max(w.dark, 0.35))
  return eye * (0.4 + 0.6 * Math.min(1, 1.6 * e.awake))
}

/** 眼睛的顏色照心情：綠 沒發現、黃 在找、紅 聽到了正在過來 */
export const EYES_MAT = [MAT.BEAST_GLOW, MAT.BEAST_EYE, MAT.BEAST_IRIS]

/**
 * GPU 版：這一隻寫進 d（從第 at 個像素開始，一個像素四個數字）。x 一律是離畫面左邊（x0）幾公尺。
 * layer（layerOf）：不是這一層的泡泡放到很遠的地方、眼睛閉起來；第一顆泡泡的第四個數是 1 的話，整層畫在井主前面，2 是連船也蓋住
 */
export function packEyes(e: Eyes, lum: number, x0: number, d: Float32Array, at: number, layer = 0): void {
  let o = 4 * at
  d[o++] = 0.5 * (e.x0 + e.x1) - x0
  d[o++] = 0.5 * (e.y0 + e.y1)
  d[o++] = 0.5 * Math.max(e.x1 - e.x0, e.y1 - e.y0)
  d[o++] = e.mood
  d[o++] = e.ox - x0
  d[o++] = e.oy
  d[o++] = e.ph
  d[o++] = lum
  for (let k = 0; k < NBUB; k++) {
    const on = layer === 0 || e.bz[k] > 0 === layer > 0
    d[o++] = on ? e.bx[k] - x0 : GONE
    d[o++] = on ? e.by[k] : GONE
    d[o++] = on ? e.br[k] : 0
    d[o++] = Math.max(0, layer)
  }
  for (let n = 0; n < NEYE; n++) {
    d[o++] = e.ex[n] - x0
    d[o++] = e.ey[n]
    d[o++] = e.er[n]
    d[o++] = layer === 0 || e.ez[n] > 0 === layer > 0 ? e.eo[n] : 0
    d[o++] = e.px[n]
    d[o++] = e.py[n]
    d[o++] = e.slit[n]
    d[o++] = 0
  }
}

/** 一隻怪物佔的範圍（公尺） */
export interface Bounds {
  x0: number
  x1: number
  y0: number
  y1: number
}

/** CPU 版，千眼、井主（lordskin.ts）共用的：三種光怎麼疊、哪幾格換一種畫風 */
export class BeastSkin {
  protected f!: Field
  protected beam!: Float32Array
  protected x0 = 0
  protected y0 = 0
  protected mps = 1
  protected t = 0
  protected lum = 1
  /** 畫上去的取樣點記成什麼東西（OBJ） */
  protected readonly kind: number = OBJ.BEAST
  /** 正在掃過牠、剛掃過去的那幾次聲納 */
  protected readonly pings: Ping[] = []

  protected begin(f: Field, w: World, x0: number, y0: number, mps: number, beam: Float32Array): void {
    this.f = f
    this.beam = beam
    this.x0 = x0
    this.y0 = y0
    this.mps = mps
    this.t = w.t
  }
  protected near(w: World, e: Bounds): void {
    this.pings.length = 0
    const cx = 0.5 * (e.x0 + e.x1)
    const cy = 0.5 * (e.y0 + e.y1)
    const R = Math.hypot(e.x1 - cx, e.y1 - cy)
    for (let k = 0; k < w.pings.length; k++) {
      const p = w.pings[k]
      const d = Math.hypot(cx - p.ox, cy - p.oy)
      const age = w.t - p.t0
      if (age > (d - R) / SPEED && age < (d + R) / SPEED + EYES_ECHO_MAX) this.pings.push(p)
    }
  }

  /** 聲納的回波：波前掃過去亮一下，慢慢暗掉 */
  protected echo(x: number, y: number): number {
    let v = 0
    for (let k = 0; k < this.pings.length; k++) {
      const p = this.pings[k]
      const dx = x - p.ox
      const dy = y - p.oy
      const r = Math.sqrt(dx * dx + dy * dy)
      const age = this.t - p.t0 - r / SPEED
      if (age < 0 || age > EYES_ECHO_MAX) continue
      v = Math.max(v, EYES_ECHO * ringAmp(r) * Math.exp(-age / EYES_ECHO_T) * p.shade(dx, dy, r))
    }
    return v
  }

  /** 探照燈照在第 (i, j) 個取樣點有多亮 */
  protected lit(i: number, j: number): number {
    return Math.min(1.1, this.beam[((j / SY) | 0) * this.f.W + ((i / SX) | 0)] * 3.2)
  }

  /** 一個取樣點：探照燈照到的 v（材質 m）、自己發的光 g（材質 gm）、回波 e，哪個亮就用哪個的顏色 */
  protected put(k: number, x: number, y: number, v: number, m: number, g: number, gm: number, e: number): void {
    const f = this.f
    let mat = m
    g *= this.lum
    if (g > v) mat = gm
    v += g
    const ec = this.pings.length > 0 ? e * this.echo(x, y) : 0
    if (ec > v) {
      v = ec
      mat = MAT.BLIP
    }
    f.sv[k] = v
    f.sm[k] = mat
    f.so[k] = this.kind
  }

  /** 哪幾格換成牠的畫風（skin）：有牠、沒有船，岩石沒有比牠多（glsl.ts 的 CELL_FRAG 一樣） */
  protected mark(e: Bounds, skin: number): void {
    const { f, x0, y0, mps } = this
    const { W, H, SW, so } = f
    const alt = f.alt!
    const c0 = Math.max(0, Math.floor((e.x0 - x0) / mps / SX) - 1)
    const c1 = Math.min(W - 1, Math.floor((e.x1 - x0) / mps / SX) + 1)
    const r0 = Math.max(0, Math.floor((y0 - e.y1) / mps / SY) - 1)
    const r1 = Math.min(H - 1, Math.floor((y0 - e.y0) / mps / SY) + 1)
    for (let j = r0; j <= r1; j++) {
      for (let i = c0; i <= c1; i++) {
        const base = j * SY * SW + i * SX
        let nb = 0
        let nr = 0
        for (let s = 0; s < SX * SY; s++) {
          const o = so[base + (s >> 1) * SW + (s & 1)]
          if (o === OBJ.BEAST) nb++
          else if (o === OBJ.ROCK) nr++
          else if (o === OBJ.SUB) {
            nb = 0
            break
          }
        }
        if (nb > 0 && nb >= nr) alt[j * W + i] = skin
      }
    }
  }
}

/** 千眼 */
export class EyeSkin extends BeastSkin {
  /** 這一列碰得到哪幾顆泡泡 */
  private readonly row = new Int32Array(NBUB)
  private readonly list: Eyes[] = []
  private readonly grain = new VNoise()
  /** 這一格畫了幾隻 */
  private shown = 0
  /** 現在畫哪一層（layerOf） */
  private layer = 0
  /** 上一格有畫（Field.alt 要清掉） */
  private used = false

  /** 回傳 Field.alt 這一格清過了沒（異文也用它，yiwenskin.ts） */
  draw(f: Field, w: World, x0: number, y0: number, mps: number, beam: Float32Array): boolean {
    const SH = f.H * SY
    const n = (this.shown = eyesIn(w, x0, x0 + f.SW * mps, y0 - SH * mps, y0, this.list))
    const wipe = this.used || n > 0
    if (wipe) {
      if (!f.alt || f.alt.length !== f.W * f.H) f.alt = new Uint8Array(f.W * f.H)
      else f.alt.fill(0)
      this.used = n > 0
    }
    if (n === 0) return wipe
    this.begin(f, w, x0, y0, mps, beam)
    for (let k = 0; k < n; k++) if (layerOf(this.list, k) <= 0) this.paint(w, k)
    return true
  }

  /** 圍著井主、圍著船轉，現在在前面的那些：船、井主畫完才畫 */
  front(w: World): void {
    for (let k = 0; k < this.shown; k++) if (layerOf(this.list, k) > 0) this.paint(w, k)
  }

  private paint(w: World, k: number): void {
    const e = this.list[k]
    const layer = (this.layer = layerOf(this.list, k))
    this.lum = eyesLum(w, e)
    this.near(w, e)
    this.body(e)
    for (let q = 0; q < NEYE; q++) if (e.eo[q] > 0 && (layer === 0 || e.ez[q] > 0 === layer > 0)) this.eye(e, q)
  }

  /** 這個取樣點現在是什麼東西的話可以畫上去：海水、牠自己；前面那一層連井主也蓋得住，圍著船的時候連船也蓋得住 */
  private over(o: number): boolean {
    return o === OBJ.WATER || o === OBJ.BEAST || (this.layer > 0 && o === OBJ.LORD) || (this.layer > 1 && o === OBJ.SUB)
  }

  /** 哪幾格用圓點畫。井主畫完才算：牠蓋住千眼的地方照牠自己的畫法 */
  dots(): void {
    for (let k = 0; k < this.shown; k++) this.mark(this.list[k], SKIN.HALFTONE)
  }

  /**
   * 身體。一格畫面幾萬個取樣點，省時間的地方（算出來都跟 GPU 版的公式一樣）：
   *   很裡面的地方（s 超過 DEEP）邊的亮光一定是 0，剩下的泡泡不用再算 exp
   *   皮的紋路只有探照燈照得到的地方才看得到，沒照到就不算
   *   油膜的顏色是兩個 sin，一列一列用轉角度的算（sin、cos 各乘一次）
   */
  private body(e: Eyes): void {
    const { f, x0, y0, mps, row, grain, layer } = this
    const { SW, so } = f
    const { bx, by, br, bz, ph, ox, oy } = e
    const violet = e.mood === MOOD.HOT ? MAT.BEAST_IRIS : MAT.PLASMA
    const wm = Math.max(0.3, 0.9 * mps) // 膜多粗：至少快一個取樣點，遠的時候才不會斷斷續續
    const j0 = Math.max(0, Math.floor((y0 - e.y1) / mps))
    const j1 = Math.min(f.H * SY - 1, Math.ceil((y0 - e.y0) / mps))
    const c1 = Math.cos(0.17 * mps)
    const s1 = Math.sin(0.17 * mps)
    const c2 = Math.cos(-0.07 * mps)
    const s2 = Math.sin(-0.07 * mps)
    for (let j = j0; j <= j1; j++) {
      const y = y0 - (j + 0.5) * mps
      let n = 0
      let xa = Infinity
      let xb = -Infinity
      for (let k = 0; k < NBUB; k++) {
        if (layer !== 0 && bz[k] > 0 !== layer > 0) continue
        const far = br[k] + EYES_REACH
        const dy = y - by[k]
        if (dy * dy >= far * far) continue
        row[n++] = k
        // 皮最多比泡泡多出去 SKIN_R：再外面不用看
        const out = br[k] + SKIN_R
        if (dy * dy >= out * out) continue
        const s = Math.sqrt(out * out - dy * dy)
        xa = Math.min(xa, bx[k] - s)
        xb = Math.max(xb, bx[k] + s)
      }
      if (!(xa < xb)) continue
      const i0 = Math.max(0, Math.floor((xa - x0) / mps))
      const i1 = Math.min(SW - 1, Math.ceil((xb - x0) / mps))
      const v = y - oy
      const u0 = x0 + (i0 - 0.5) * mps - ox // 第一個取樣點的前一個（迴圈一開始就轉一次）
      let p1 = u0 * 0.17 + v * 0.11 + ph * 0.3
      let p2 = v * 0.23 - u0 * 0.07 - ph * 0.21
      let sa = Math.sin(p1)
      let ca = Math.cos(p1)
      let sb = Math.sin(p2)
      let cb = Math.cos(p2)
      for (let i = i0, q = j * SW + i0; i <= i1; i++, q++) {
        p1 = sa * c1 + ca * s1
        ca = ca * c1 - sa * s1
        sa = p1
        p2 = sb * c2 + cb * s2
        cb = cb * c2 - sb * s2
        sb = p2
        if (!this.over(so[q])) continue
        const x = x0 + (i + 0.5) * mps
        let s = 0
        let on = -1 // 看得到的是哪一顆（編號大的在前面，擋住別顆：像一堆疊在一起的球）
        let od = 0
        let nk = 0 // 最近的一顆（皮的紋路跟著它走）
        let nd = Infinity
        for (let a = 0; a < n; a++) {
          const k = row[a]
          const dx = x - bx[k]
          const dy = y - by[k]
          const r = br[k]
          const D2 = dx * dx + dy * dy
          if (D2 < r * r) {
            on = k
            od = D2
            if (s <= DEEP) {
              const d = Math.sqrt(D2) - r
              s = d < -RIM_W ? DEEP + 1 : s + Math.exp(-d / EYES_SOFT)
            }
          } else if (s <= DEEP && D2 < (r + EYES_REACH) * (r + EYES_REACH)) {
            const d = Math.sqrt(D2) - r
            s += Math.exp(-d / EYES_SOFT)
            if (d < nd) {
              nd = d
              nk = k
            }
          }
        }
        if (s < 1) continue
        // 邊上那圈亮光：離整團的邊多遠是 -EYES_SOFT * ln(s)
        const rim = s > DEEP ? 0 : clamp(1 - (EYES_SOFT / RIM_W) * Math.log(s), 0, 1)
        let nz = 0.25
        let mem = 0
        let shine = 0
        if (on >= 0) {
          nk = on
          od = Math.sqrt(od) - br[on]
          const r = 1 + od / br[on]
          nz = Math.sqrt(Math.max(0, 1 - r * r))
          mem = clamp(1 + od / wm, 0, 1)
          // 左上角的反光：濕濕亮亮的
          const hx = (x - bx[on]) / br[on] + 0.42
          const hy = (y - by[on]) / br[on] - 0.45
          const h2 = hx * hx * 1.6 + hy * hy * 1.6
          if (h2 < 0.34 * 0.34) shine = smoothstep(0.34, 0.12, Math.sqrt(h2))
        }
        let a = this.lit(i, j)
        if (a > 0) {
          const gr = grain.at((x - bx[nk]) * EYES_GRAIN + ph * 0.2 + 13.7 * nk, (y - by[nk]) * EYES_GRAIN + 5.3 * nk, EYES_SEED)
          a *= 0.05 + 0.5 * nz * nz * (0.55 + 0.45 * gr) + 0.3 * mem + 0.55 * rim + 0.8 * shine
        }
        // 油膜一樣的顏色：照身體上的位置，在綠、青、紫之間慢慢變（追過來的時候紫的變成紅的）
        const h = sa + 0.6 * sb
        this.put(q, x, y, a, shine > 0.3 ? MAT.LUME : MAT.BEAST,
          0.015 + 0.07 * nz + 0.26 * mem + 0.62 * rim * rim + 0.2 * shine,
          h > 0.55 ? violet : h > -0.35 ? MAT.BEAST_GLOW : MAT.LUME,
          0.15 + 0.8 * rim + 0.35 * mem)
      }
    }
  }

  private eye(e: Eyes, n: number): void {
    const { f, x0, y0, mps } = this
    const { SW, so } = f
    const cx = e.ex[n]
    const cy = e.ey[n]
    // 至少一個取樣點大：小的眼睛不會不見
    const ax = Math.max(e.er[n], 0.6 * mps)
    const ay = Math.max(e.er[n] * e.eo[n], 0.6 * mps)
    const px = e.px[n]
    const py = e.py[n]
    const slit = e.slit[n] === 1
    const mat = EYES_MAT[e.mood]
    const i0 = Math.max(0, Math.floor((cx - ax - x0) / mps))
    const i1 = Math.min(SW - 1, Math.ceil((cx + ax - x0) / mps))
    const j0 = Math.max(0, Math.floor((y0 - cy - ay) / mps))
    const j1 = Math.min(f.H * SY - 1, Math.ceil((y0 - cy + ay) / mps))
    for (let j = j0; j <= j1; j++) {
      const y = y0 - (j + 0.5) * mps
      const v = (y - cy) / ay
      for (let i = i0, q = j * SW + i0; i <= i1; i++, q++) {
        if (!this.over(so[q])) continue
        const x = x0 + (i + 0.5) * mps
        const u = (x - cx) / ax
        const r = Math.sqrt(u * u + v * v)
        if (r >= 1) continue
        const eu = u - px
        const ev = v - py
        const pupil = slit ? Math.abs(eu) / 0.2 + Math.abs(ev) / 0.8 < 1 : eu * eu + ev * ev < 0.11
        const a = this.lit(i, j)
        if (pupil) this.put(q, x, y, 0.03 * a, mat, 0, mat, 0.5)
        else this.put(q, x, y, a, mat, 1 - 0.45 * r, mat, 0.5)
      }
    }
  }
}
