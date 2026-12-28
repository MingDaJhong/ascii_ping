/**
 * 海怪的造型預覽（試作：沒有行為、只有 CPU 版，只給 ?beast=1～4 看樣子、挑畫風用；平常不會載入）。
 * 挑定的千眼已經放進遊戲了，正式的在 level/eyes.ts、level/eyeskin.ts（GPU、CPU 兩版，會追人），跟這裡的樣子不完全一樣；
 * 錯字拿去做「異文」（talk.ts，用燈對話的試玩）；其他兩隻留著給之後的怪物參考。
 *
 * 原形參考洛夫克拉夫特的小說（都是公版），換成外星球深海的樣子，名字用自己的：
 *   1 千眼：〈瘋狂山脈〉的修格斯。一大團擠在一起的泡泡、自己微微發光，表面一直冒出綠色的眼睛又消失；像一列塞滿整條隧道衝過來的地鐵
 *   2 井主：〈克蘇魯的呼喚〉的章魚頭、滿臉的觸鬚、背後細長的翅膀，加上〈大袞〉的獨眼巨人。大到畫面裝不下，住在井裡
 *   3 五稜：〈瘋狂山脈〉的古老者。桶子一樣的身體、五條稜、海星形的頭、眼睛長在頭的尖角上，左右都一樣、沒有前後，成群出現
 *   4 錯字：〈克蘇魯的呼喚〉的「不屬於這個世界的幾何」。看不懂的四維形狀一直翻轉，靠近牠的字全部壞掉、畫面撕開
 *
 * 畫風（SKINS）：場景照樣用 ASCII 70 階，怪物那幾格換成別的字（Field.alt，hifi.ts 的 paintAlt）：點字、圓點（網點印刷那種）、
 * 方塊、異文（自己畫的外星文字：場景是人的字，怪物是牠們的字拼成的）。
 *
 * 看得到多少跟場景一樣：探照燈照到是本來的顏色；自己發的光很淡，關燈、眼睛適應黑暗以後才清楚（World.dark）；
 * 聲納掃過去留下琥珀色的回波（活的東西）。
 */
import { type Field, OBJ, SKIN, SY } from './field'
import { MAT } from './grid'
import { GLYPH_INDEX, GLYPHS } from './hifi'
import { hash1, hash2, smoothstep, vnoise2 } from './noise'
import { type Ping, ringAmp, SPEED } from './sonar'
import type { World } from './world'

export const SKINS: { skin: number; name: string }[] = [
  { skin: SKIN.DOTS, name: '點字' },
  { skin: SKIN.HALFTONE, name: '圓點' },
  { skin: SKIN.BLOCKS, name: '方塊' },
  { skin: SKIN.RUNES, name: '異文' },
  { skin: SKIN.NONE, name: '跟場景一樣' },
]

const TAU = Math.PI * 2
const mix = (a: number, b: number, k: number): number => a + (b - a) * k
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

/** 把一筆一筆（橢圓、一截一截的觸手、一塊範圍）畫進 Field；後畫的蓋住先畫的，岩石、船不會被蓋住 */
export class Brush {
  private f!: Field
  private beam!: Float32Array
  private x0 = 0
  private y0 = 0
  private SH = 0
  private readonly pings: Ping[] = []
  private time = 0
  /** 每個取樣點最後是哪一條畫的（見 once） */
  private stamp = new Uint32Array(0)
  private stampK = 0
  private only = 0
  mps = 1
  skin = 0
  /** 自己發的光看得到幾成（燈開著的時候眼睛適應了亮光，看不太到） */
  lk = 1
  // 這一點的樣子（畫的函式填，put() 合起來）：被燈照到多亮、什麼顏色；自己發多少光、什麼顏色；聲納的回波多強
  a = 0
  m = 0
  g = 0
  gm = 0
  e = 0

  /** (cx, cy)：怪物在哪裡（只留波前正在掃過牠、剛掃過去的那幾次聲納） */
  begin(f: Field, x0: number, y0: number, mps: number, beam: Float32Array, w: World, skin: number, cx: number, cy: number): void {
    this.f = f
    this.x0 = x0
    this.y0 = y0
    this.mps = mps
    this.beam = beam
    this.SH = f.H * SY
    this.time = w.t
    this.pings.length = 0
    for (const p of w.pings) {
      const d = Math.hypot(cx - p.ox, cy - p.oy)
      const age = w.t - p.t0
      if (age - (d - 50) / SPEED > 0 && age - (d + 50) / SPEED < 3) this.pings.push(p)
    }
    if (this.stamp.length < f.sv.length) {
      this.stamp = new Uint32Array(f.sv.length)
      this.stampK = 0
    }
    this.only = 0
    this.skin = skin
    this.lk = 0.42 + 0.58 * smoothstep(0, 1, w.sub.light ? 0 : Math.max(w.dark, 0.35))
  }

  /** 聲納的回波：波前掃過去亮一下，慢慢暗掉 */
  private echo(x: number, y: number): number {
    let v = 0
    for (const p of this.pings) {
      const dx = x - p.ox
      const dy = y - p.oy
      const r = Math.sqrt(dx * dx + dy * dy)
      const age = this.time - p.t0 - r / SPEED
      if (age < 0 || age > 3) continue
      v = Math.max(v, 1.25 * ringAmp(r) * Math.exp(-age / 0.75) * p.shade(dx, dy, r))
    }
    return v
  }

  /** 接下來畫的是同一條（一截一截的觸手）：先畫的在前面，疊到的地方只畫一次。off() 結束 */
  once(): void {
    this.only = ++this.stampK
  }
  off(): void {
    this.only = 0
  }

  private put(i: number, j: number, k: number, x: number, y: number): void {
    const f = this.f
    const q = (j >> 2) * f.W + (i >> 1)
    let v = this.a * Math.min(1.1, this.beam[q] * 3.2)
    let mat = this.m
    const g = this.g * this.lk
    if (g > v) mat = this.gm
    v += g
    if (this.e > 0) {
      const ec = this.e * this.echo(x, y)
      if (ec > v) {
        v = ec
        mat = MAT.BLIP
      }
    }
    f.sv[k] = v
    f.sm[k] = mat
    f.so[k] = OBJ.BOMB
    if (this.skin > 0) f.alt![q] = this.skin
  }

  /** 範圍裡的每一點都問 fn（回傳 false 就不畫） */
  region(xa: number, xb: number, ya: number, yb: number, fn: (x: number, y: number) => boolean): void {
    const { mps, x0, y0, only, stamp } = this
    const { SW, so } = this.f
    const i0 = Math.max(0, Math.floor((xa - x0) / mps))
    const i1 = Math.min(SW - 1, Math.ceil((xb - x0) / mps))
    const j0 = Math.max(0, Math.floor((y0 - yb) / mps))
    const j1 = Math.min(this.SH - 1, Math.ceil((y0 - ya) / mps))
    for (let j = j0; j <= j1; j++) {
      const y = y0 - (j + 0.5) * mps
      for (let i = i0, k = j * SW + i0; i <= i1; i++, k++) {
        const o = so[k]
        if ((o !== OBJ.WATER && o !== OBJ.BOMB) || (only > 0 && stamp[k] === only)) continue
        const x = x0 + (i + 0.5) * mps
        if (!fn(x, y)) continue
        if (only > 0) stamp[k] = only
        this.put(i, j, k, x, y)
      }
    }
  }

  /** 橢圓：fn 拿到 (u, v)（-1～1）、離中心多遠 q（0～1） */
  ellipse(cx: number, cy: number, rx: number, ry: number, fn: (u: number, v: number, q: number) => boolean): void {
    // 至少一個取樣點大：遠的、小的眼睛不會不見
    const ax = Math.max(rx, 0.6 * this.mps)
    const ay = Math.max(ry, 0.6 * this.mps)
    this.region(cx - ax, cx + ax, cy - ay, cy + ay, (x, y) => {
      const u = (x - cx) / ax
      const v = (y - cy) / ay
      const q = Math.sqrt(u * u + v * v)
      return q < 1 && fn(u, v, q)
    })
  }

  /** 一截（兩頭粗細不一樣、圓頭）：fn 拿到沿著走了幾成 h（0～1）、往左右偏多少 s（-1～1） */
  capsule(ax: number, ay: number, ra: number, bx: number, by: number, rb: number, fn: (h: number, s: number) => boolean): void {
    const min = 0.55 * this.mps
    const r0 = Math.max(ra, min)
    const r1 = Math.max(rb, min)
    const r = Math.max(r0, r1)
    const dx = bx - ax
    const dy = by - ay
    const L2 = dx * dx + dy * dy || 1e-6
    const L = Math.sqrt(L2)
    this.region(Math.min(ax, bx) - r, Math.max(ax, bx) + r, Math.min(ay, by) - r, Math.max(ay, by) + r, (x, y) => {
      const px = x - ax
      const py = y - ay
      const h = clamp01((px * dx + py * dy) / L2)
      const ex = px - dx * h
      const ey = py - dy * h
      const d = Math.sqrt(ex * ex + ey * ey)
      const w = r0 + (r1 - r0) * h
      return d < w && fn(h, ((px * -dy + py * dx) / L / w))
    })
  }
}

/** 一隻：t 時間、(cx, cy) 在世界的哪裡、(tx, ty) 看著哪裡（潛水艇） */
interface Beast {
  key: string
  name: string
  /** 一開始用哪一種畫風 */
  skin: number
  /** 放在船前面多遠、多高（公尺） */
  dx: number
  dy: number
  draw(b: Brush, t: number, cx: number, cy: number, tx: number, ty: number): void
}

/** 油膜一樣的顏色（自己發的光）：照位置、時間在綠、青、紫之間慢慢變 */
function sheen(u: number, v: number, t: number): number {
  const h = Math.sin(u * 0.17 + v * 0.11 + t * 0.3) + 0.6 * Math.sin(v * 0.23 - u * 0.07 - t * 0.21)
  return h > 0.55 ? MAT.PLASMA : h > -0.35 ? MAT.BEAST_GLOW : MAT.LUME
}

// ── 1. 千眼 ────────────────────────────────────────────────────────
class ThousandEyes implements Beast {
  readonly key = 'eyes'
  readonly name = '千眼'
  readonly skin = SKIN.DOTS
  readonly dx = 36
  readonly dy = 4
  private readonly N = 17
  private readonly bx = new Float64Array(17)
  private readonly by = new Float64Array(17)
  private readonly br = new Float64Array(17)

  draw(b: Brush, t: number, cx: number, cy: number, tx: number, ty: number): void {
    const { N, bx, by, br } = this
    // 整團往前湧：前面（朝著船的那一邊）鼓起來
    const dir = Math.sign(tx - cx) || 1
    for (let k = 0; k < N; k++) {
      const a = hash1(k, 501) * TAU + t * (0.1 + 0.12 * hash1(k, 502)) * (k & 1 ? 1 : -1)
      const rho = Math.sqrt(hash1(k, 503)) * 0.85
      bx[k] = cx + Math.cos(a) * rho * 17 + 1.6 * Math.sin(t * 0.55 + k) + dir * 2.5 * Math.sin(t * 0.8 + a)
      by[k] = cy + Math.sin(a) * rho * 10 + 1.1 * Math.cos(t * 0.47 + 2 * k)
      br[k] = (3.4 + 4.8 * hash1(k, 504)) * (1 + 0.08 * Math.sin(t * 1.15 + k * 1.7))
    }
    const wm = Math.max(0.3, 0.9 * b.mps) // 膜多粗
    b.region(cx - 30, cx + 30, cy - 22, cy + 22, (x, y) => {
      let s = 0
      let on = -1 // 看得到的是哪一顆（後面的編號在前面，擋住別顆：像一堆疊在一起的球）
      let od = 0
      for (let k = 0; k < N; k++) {
        const dx = x - bx[k]
        const dy = y - by[k]
        const D2 = dx * dx + dy * dy
        const far = br[k] + 7
        if (D2 > far * far) continue
        const d = Math.sqrt(D2) - br[k]
        s += Math.exp(-d / 1.5)
        if (d < 0) {
          on = k
          od = d
        }
      }
      if (s < 1) return false
      const D = -1.5 * Math.log(s) // 離整團的邊多遠（裡面是負的）
      const rim = clamp01(1 + D / 1.2)
      let nz = 0.25
      let mem = 0
      let shine = 0
      if (on >= 0) {
        const q = 1 + od / br[on]
        nz = Math.sqrt(1 - q * q)
        mem = clamp01(1 + od / wm)
        // 左上角的反光：濕濕亮亮的
        const hx = (x - bx[on]) / br[on] + 0.42
        const hy = (y - by[on]) / br[on] - 0.45
        shine = smoothstep(0.34, 0.12, Math.sqrt(hx * hx * 1.6 + hy * hy * 1.6))
      }
      const grain = vnoise2(x * 0.9 + t * 0.2, y * 0.9, 77)
      b.a = 0.05 + 0.5 * nz * nz * (0.55 + 0.45 * grain) + 0.3 * mem + 0.55 * rim + 0.8 * shine
      b.m = shine > 0.3 ? MAT.LUME : MAT.BEAST
      b.g = 0.015 + 0.07 * nz + 0.26 * mem + 0.62 * rim * rim + 0.2 * shine
      b.gm = sheen(x, y, t)
      b.e = 0.15 + 0.8 * rim + 0.35 * mem
      return true
    })
    // 眼睛：一直冒出來、看著船、又消失
    for (let n = 0; n < 46; n++) {
      const P = 4.5 + 6 * hash1(n, 511)
      const u0 = t / P + hash1(n, 512)
      const c = Math.floor(u0)
      const u = u0 - c
      const open = smoothstep(0, 0.07, u) * (1 - smoothstep(0.7, 0.78, u))
      if (open < 0.05) continue
      const k = Math.floor(hash2(n, c, 513) * N)
      const a = hash2(n, c, 514) * TAU
      const ro = br[k] * 0.78 * Math.sqrt(hash2(n, c, 515))
      const h = hash2(n, c, 516)
      const r = n === 0 ? 2.7 : 0.55 + 1.35 * h * h
      this.eye(b, bx[k] + Math.cos(a) * ro, by[k] + Math.sin(a) * ro, r, open, tx, ty, h, n === 0)
    }
  }

  private eye(b: Brush, x: number, y: number, r: number, open: number, tx: number, ty: number, h: number, big: boolean): void {
    const d = Math.hypot(tx - x, ty - y) || 1
    const px = (0.32 * (tx - x)) / d
    const py = (0.32 * (ty - y)) / d
    const slit = h > 0.45
    b.ellipse(x, y, r, r * open, (u, v, q) => {
      const eu = u - px
      const ev = v - py
      const pupil = slit ? Math.abs(eu) / 0.2 + Math.abs(ev) / 0.8 < 1 : eu * eu + ev * ev < 0.11
      if (pupil) {
        b.a = 0.03
        b.g = 0
      } else {
        b.a = 1
        b.g = (big ? 1.05 : 0.95) - 0.45 * q
      }
      b.m = b.gm = big ? MAT.BEAST_EYE : MAT.BEAST_GLOW
      b.e = 0.5
      return true
    })
  }
}

// ── 2. 井主 ────────────────────────────────────────────────────────
/** 一條觸手有幾個點 */
const TP = 30
class WellLord implements Beast {
  readonly key = 'lord'
  readonly name = '井主'
  readonly skin = SKIN.DOTS
  readonly dx = 40
  readonly dy = 10
  private readonly px = new Float64Array(TP)
  private readonly py = new Float64Array(TP)

  draw(b: Brush, t: number, cx: number, cy: number, tx: number, ty: number): void {
    const sway = 1.6 * Math.sin(t * 0.31)
    const x0 = cx + sway
    const y0 = cy + 1.2 * Math.sin(t * 0.43)
    this.wings(b, t, x0, y0)
    // 後面的觸手（暗一點）
    for (let n = 0; n < 5; n++) this.arm(b, t, n, x0 + (n - 2) * 3.4, y0 - 5, -Math.PI / 2 + (n - 2) * 0.52, 34 + 10 * hash1(n, 521), 2.1, 0.5, tx, ty, 0)
    this.head(b, t, x0, y0)
    this.eye(b, t, x0, y0 + 2.5, tx, ty)
    // 臉上的觸鬚
    for (let n = 0; n < 11; n++) {
      const u = (n - 5) / 5
      this.arm(b, t * 1.5, 20 + n, x0 + u * 7.2, y0 - 3.4 - 1.6 * (1 - u * u), -Math.PI / 2 + u * 0.55, 9 + 6 * hash1(n, 522), 0.95, 0.9, tx, ty, 0)
    }
    // 前面兩條伸向潛水艇
    for (const n of [0, 1]) {
      const side = n === 0 ? -1 : 1
      this.arm(b, t, 40 + n, x0 + side * 8.5, y0 - 2, side < 0 ? Math.PI * 1.08 : -0.25, 44, 2.5, 1, tx, ty + side * 7, 0.85)
    }
  }

  /** 一條觸手：從 (x, y) 往 ang 長 len 公尺；reach 越大越往 (tx, ty) 伸 */
  private arm(b: Brush, t: number, n: number, x: number, y: number, ang: number, len: number, w0: number, k: number, tx: number, ty: number, reach: number): void {
    const { px, py } = this
    const step = len / (TP - 1)
    const f1 = hash1(n, 531) * TAU
    const f2 = hash1(n, 532) * TAU
    const curl = (hash1(n, 533) - 0.5) * 2.4
    px[0] = x
    py[0] = y
    for (let q = 1; q < TP; q++) {
      const s = q / (TP - 1)
      let a = ang + curl * s * s + 0.55 * s * Math.sin(t * 0.7 + f1 - s * 4.4) + 0.3 * s * Math.sin(t * 1.25 + f2 - s * 9)
      if (reach > 0) {
        // 往船那邊彎，最後捲一下
        let d = Math.atan2(ty - py[q - 1], tx - px[q - 1]) - a
        d -= TAU * Math.round(d / TAU)
        a += d * reach * smoothstep(0.05, 0.6, s) + 1.6 * smoothstep(0.78, 1, s) * Math.sin(t * 0.9 + f1)
      }
      px[q] = px[q - 1] + Math.cos(a) * step
      py[q] = py[q - 1] + Math.sin(a) * step
    }
    const side = hash1(n, 534) < 0.5 ? -1 : 1
    // 根比較靠前面：從根往尾巴畫，疊到的地方留先畫的
    b.once()
    for (let q = 0; q < TP - 1; q++) {
      const s = q / (TP - 1)
      const ra = w0 * (1 - s) ** 0.8 + 0.12
      const rb = w0 * (1 - s - 1 / (TP - 1)) ** 0.8 + 0.12
      const arc0 = q * step
      b.capsule(px[q], py[q], ra, px[q + 1], py[q + 1], rb, (h, u) => {
        const arc = arc0 + h * step
        const r = ra + (rb - ra) * h
        const nz = Math.sqrt(Math.max(0, 1 - u * u))
        const rim = smoothstep(0.62, 0.95, Math.abs(u))
        let a = k * (0.2 + 0.5 * nz + 0.12 * Math.sin(arc * 2.6))
        let g = k * (0.03 + 0.2 * rim)
        let m: number = MAT.BEAST
        // 吸盤：一邊一排，中間凹下去
        if (r > 1.6 * b.mps) {
          const gap = 1.25 * r
          const da = (arc / gap - Math.floor(arc / gap) - 0.5) * gap
          const du = (u * side - 0.5) * r
          const ds = Math.sqrt(da * da + du * du) / (0.4 * r)
          if (ds < 1) {
            a = k * (ds < 0.45 ? 0.1 : 0.95)
            g = k * (ds < 0.45 ? 0 : 0.16)
            m = MAT.BEAST_EYE
          }
        }
        // 一節一節的光從根部往尾巴跑（關了燈看得到）
        const spot = Math.exp(-(((u * side + 0.35) / 0.3) ** 2)) * smoothstep(0.55, 0.95, Math.sin(arc * 1.5))
        const pulse = 0.25 + 0.75 * smoothstep(0.3, 1, Math.sin(arc * 0.17 - t * 2.1 + f1))
        b.a = a
        b.m = m
        b.g = g + k * 0.85 * spot * pulse
        b.gm = spot > 0.25 ? MAT.LUME : MAT.BEAST_GLOW
        b.e = 0.35 + 0.65 * rim
        return true
      })
    }
    b.off()
  }

  /** 背後兩片細長、破爛的翅膀：幾根骨頭撐著一層很薄的膜 */
  private wings(b: Brush, t: number, x: number, y: number): void {
    const flap = 0.16 * Math.sin(t * 0.8)
    for (const side of [-1, 1]) {
      const rx = x + side * 6
      const ry = y + 7
      const A = (n: number): number => (0.25 + n * 0.3 + flap * (1 + n * 0.3))
      const L = [31, 27, 21, 14]
      for (let n = 0; n < 4; n++) {
        const a = A(n)
        const ex = rx + side * Math.cos(a) * L[n]
        const ey = ry + Math.sin(a) * L[n]
        if (n < 3) {
          // 膜：兩根骨頭中間，邊緣凹進去、有破洞
          const a2 = A(n + 1)
          b.region(Math.min(rx, rx + side * 32), Math.max(rx, rx + side * 32), ry - 2, ry + 30, (px, py) => {
            const dx = (px - rx) * side
            const dy = py - ry
            const r = Math.sqrt(dx * dx + dy * dy)
            const g = Math.atan2(dy, dx)
            if (g < a || g > a2) return false
            const v = (g - a) / (a2 - a)
            if (r > mix(L[n], L[n + 1], v) * (1 - 0.3 * Math.sin(v * Math.PI))) return false
            const hole = vnoise2(px * 0.32 - x * 0.32, py * 0.32 - y * 0.32, 91)
            if (hole > 0.74) return false
            b.a = 0.2 + 0.25 * hole
            b.m = MAT.BEAST
            b.g = 0.07 + (hole > 0.69 ? 0.16 : 0)
            b.gm = MAT.PLASMA
            b.e = 0.25
            return true
          })
        }
        b.capsule(rx, ry, 0.9, ex, ey, 0.15, (h, u) => {
          b.a = 0.3 + 0.4 * (1 - u * u)
          b.m = MAT.BEAST
          b.g = 0.08 + 0.1 * h
          b.gm = MAT.PLASMA
          b.e = 0.6
          return true
        })
      }
    }
  }

  private head(b: Brush, t: number, x: number, y: number): void {
    const breathe = 1 + 0.025 * Math.sin(t * 0.9)
    // 上面鼓起來的大腦袋、下面的臉
    b.region(x - 15, x + 15, y - 6, y + 27, (px, py) => {
      const u = px - x
      const v = py - y
      const lobe = Math.hypot(u / (11.8 * breathe), (v - 13.5) / (12 * breathe))
      const face = Math.hypot(u / 9.4, (v - 1.5) / 7)
      const q = -0.16 * Math.log(Math.exp(-lobe / 0.16) + Math.exp(-face / 0.16))
      if (q > 1) return false
      const nz = Math.sqrt(Math.max(0, 1 - q * q))
      const mott = vnoise2(u * 0.42, v * 0.42, 95) * 0.6 + vnoise2(u * 1.1, v * 1.1, 96) * 0.4
      // 皺紋：從眼睛往上散開
      const fold = 0.5 + 0.5 * Math.sin(Math.atan2(v - 2.5, u) * 9 + 2.2 * vnoise2(u * 0.25, v * 0.25, 97) + Math.hypot(u, v - 2.5) * 0.35)
      const vein = smoothstep(0.045, 0, Math.abs(vnoise2(u * 0.3 + 7, v * 0.3, 98) - 0.5))
      const rim = smoothstep(0.78, 1, q)
      b.a = (0.04 + 1.15 * nz ** 1.5) * (0.3 + 0.7 * mott) * (0.4 + 0.6 * fold) * (0.55 + 0.45 * clamp01(v / 18))
      b.m = mott > 0.62 ? MAT.BEAST_GLOW : MAT.BEAST
      b.g = 0.01 + 0.09 * fold * nz + 0.3 * rim + 0.6 * vein * (0.5 + 0.5 * Math.sin(t * 1.4 - v * 0.35))
      b.gm = vein > 0.2 ? MAT.LUME : MAT.BEAST_GLOW
      b.e = 0.3 + 0.7 * rim
      return true
    })
  }

  private eye(b: Brush, t: number, x: number, y: number, tx: number, ty: number): void {
    // 七秒左右眨一次
    const u = t / 7.3 - Math.floor(t / 7.3)
    const open = 1 - 0.94 * smoothstep(0, 0.02, u) * (1 - smoothstep(0.035, 0.075, u))
    const d = Math.hypot(tx - x, ty - y) || 1
    const gx = (1.9 * (tx - x)) / d
    const gy = (0.9 * (ty - y)) / d
    // 眼眶：眉骨壓下來，看起來很兇
    b.ellipse(x, y, 7.1, 5, (p, q, r) => {
      b.a = 0.12 + 0.5 * smoothstep(0.7, 1, r) * (q > 0 ? 1 : 0.6)
      b.m = MAT.BEAST
      b.g = 0.05
      b.gm = MAT.BEAST_GLOW
      b.e = 0.5
      return Math.abs(p) < 1
    })
    const rx = 5.9
    const ry = 3.9 * open
    b.ellipse(x, y, rx, ry, (p, q, r) => {
      // 上眼皮往中間壓低
      if (q > 0.86 - 0.42 * (1 - Math.abs(p))) return false
      const dx = p * rx - gx
      const dy = q * 3.9 * open - gy
      const ri = Math.sqrt(dx * dx + dy * dy)
      if (Math.hypot(dx / 2.15, dy / 0.62) < 1) {
        // 橫的瞳孔
        b.a = 0.02
        b.g = 0
      } else if (ri < 3) {
        const ray = 0.5 + 0.5 * Math.sin(Math.atan2(dy, dx) * 26 + 3 * vnoise2(ri * 1.3, 4, 99))
        b.a = 1
        b.g = 0.72 + 0.35 * ray - 0.12 * ri
      } else {
        b.a = 0.75 - 0.4 * r
        b.g = 0.2 * (1 - r)
      }
      b.m = b.gm = ri < 3 ? MAT.BEAST_EYE : MAT.BEAST_GLOW
      b.e = 0.8
      return true
    })
  }
}

// ── 3. 五稜 ────────────────────────────────────────────────────────
class FiveRidges implements Beast {
  readonly key = 'ridge'
  readonly name = '五稜'
  readonly skin = SKIN.BLOCKS
  readonly dx = 34
  readonly dy = 3

  draw(b: Brush, t: number, cx: number, cy: number, tx: number, ty: number): void {
    // 一群三隻，遠的先畫
    this.one(b, t + 40, cx + 17 + 2 * Math.sin(t * 0.3), cy + 11 + 1.5 * Math.sin(t * 0.41), 0.95, tx, ty, 0.6)
    this.one(b, t + 17, cx + 15 + 2 * Math.sin(t * 0.27 + 1), cy - 13 + 1.5 * Math.sin(t * 0.37 + 2), 1.1, tx, ty, 0.75)
    this.one(b, t, cx - 6 + 2.5 * Math.sin(t * 0.23), cy + 1.8 * Math.sin(t * 0.47), 1.75, tx, ty, 1)
  }

  /** 一隻：S 幾倍大（1 倍大約 13 公尺高）、K 多亮。身體繞著自己的軸慢慢轉：左右都一樣，看不出哪邊是前面 */
  private one(b: Brush, t: number, cx: number, cy: number, S: number, tx: number, ty: number, K: number): void {
    const spin = t * 0.35
    const tilt = 0.16 * Math.sin(t * 0.33)
    const ca = Math.cos(tilt)
    const sa = Math.sin(tilt)
    const X = (u: number, v: number): number => cx + S * (u * ca + v * sa)
    const Y = (u: number, v: number): number => cy + S * (v * ca - u * sa)
    const th = (n: number): number => spin + (n * TAU) / 5
    // 游的時候翅膀一張一收
    const stroke = 0.5 - 0.5 * Math.cos(t * 1.3)
    const unf = 0.45 + 0.55 * stroke
    for (const front of [false, true]) {
      for (let n = 0; n < 5; n++) if (Math.cos(th(n) + 0.628) > 0 === front) this.wing(b, cx, cy, S, ca, sa, Math.sin(th(n) + 0.628), unf, K * (front ? 1 : 0.55))
      for (let n = 0; n < 5; n++) if (Math.cos(th(n)) > 0 === front) this.limbs(b, t, n, X, Y, S, th(n), K * (front ? 1 : 0.55))
      if (!front) this.barrel(b, t, cx, cy, S, ca, sa, spin, K)
    }
    this.star(b, t, X, Y, S, th, tx, ty, K)
  }

  private barrel(b: Brush, t: number, cx: number, cy: number, S: number, ca: number, sa: number, spin: number, K: number): void {
    const R = 5.2 * S
    b.region(cx - R, cx + R, cy - R, cy + R, (x, y) => {
      const du = (x - cx) / S
      const dv = (y - cy) / S
      const u = du * ca - dv * sa
      const v = du * sa + dv * ca
      if (Math.abs(v) > 4.2) return false
      const r = 0.8 + 1.75 * Math.cos((v / 4.2) * 1.45) ** 0.8
      const p = u / r
      if (Math.abs(p) >= 1) return false
      const nz = Math.sqrt(1 - p * p)
      const al = Math.asin(p)
      const ridge = 0.5 + 0.5 * Math.cos(5 * (al - spin))
      const ring = 0.5 + 0.5 * Math.sin(v * 5.5)
      // 溝裡一點一點的光往上跑
      const furrow = smoothstep(0.12, 0, ridge) * smoothstep(0.4, 1, Math.sin(v * 3.2 - t * 2.4))
      b.a = K * (0.12 + 1.1 * ridge ** 1.4 * (0.35 + 0.65 * nz) + 0.1 * ring)
      b.m = MAT.BEAST
      b.g = K * (0.03 + 0.2 * ridge * nz + 0.85 * furrow * nz)
      b.gm = furrow > 0.1 ? MAT.LUME : MAT.BEAST_GLOW
      b.e = 0.45 + 0.55 * ridge
      return true
    })
  }

  private wing(b: Brush, cx: number, cy: number, S: number, ca: number, sa: number, side: number, unf: number, K: number): void {
    if (Math.abs(side) < 0.16) return
    const R = 9.5 * S
    b.region(cx - R, cx + R, cy - R, cy + R, (x, y) => {
      const du = (x - cx) / S
      const dv = (y - cy) / S
      const r = (du * ca - dv * sa) / side
      const v = du * sa + dv * ca
      if (r < 1.7) return false
      const dr = r - 1.7
      const dy = v - 0.6
      const d = Math.sqrt(dr * dr + dy * dy)
      const g = Math.atan2(dy, dr) / (1.15 * unf + 0.12)
      if (Math.abs(g) > 1) return false
      // 扇子：八根骨頭，邊緣一格一格凹進去
      const rib = Math.abs(((g + 1) * 4) % 1 - 0.5) * 2
      if (d > 7 * (0.72 + 0.28 * unf) * (0.88 + 0.12 * rib)) return false
      const bone = smoothstep(0.72, 0.95, rib)
      b.a = K * (0.07 + 0.45 * bone)
      b.m = bone > 0.3 ? MAT.BEAST : MAT.BEAST_GLOW
      b.g = K * (0.02 + 0.22 * bone * smoothstep(1.5, 6.5, d))
      b.gm = d > 5.4 ? MAT.BEACON : d > 4.2 ? MAT.PLASMA : d > 2.8 ? MAT.LUME : MAT.BEAST_GLOW
      b.e = 0.2 + 0.5 * bone
      return true
    })
  }

  /** 第 n 條稜：腰上一根分成五根的觸手、底下一隻腳 */
  private limbs(b: Brush, t: number, n: number, X: (u: number, v: number) => number, Y: (u: number, v: number) => number, S: number, th: number, K: number): void {
    const s = Math.sin(th)
    const c = Math.cos(th)
    const solid = (a: number, g: number, gm: number, m: number = MAT.BEAST) => (_h: number, u: number): boolean => {
      b.a = K * a * (0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - u * u)))
      b.m = m
      b.g = K * g
      b.gm = gm
      b.e = 0.6
      return true
    }
    // 腳：往下張開，尾端一片三角形的槳
    const sway = 0.5 * Math.sin(t * 1.3 + n * 1.3)
    // 看得到五隻：近的（c > 0）往下伸，遠的往上翹，像一朵倒過來開的花
    const fx = 4.6 * s + sway
    const fy = -5.3 - 1.7 * c + 0.4 * Math.sin(t * 1.3 + n)
    b.capsule(X(0.5 * s, -3.7), Y(0.5 * s, -3.7), 0.62 * S, X(fx, fy), Y(fx, fy), 0.2 * S, solid(0.7, 0.07, MAT.BEAST_GLOW))
    for (const k of [-1, 0, 1]) {
      const a = Math.atan2(fy + 3.7, fx - 0.5 * s) + 0.42 * k
      const qx = fx + 1.7 * Math.cos(a)
      const qy = fy + 1.7 * Math.sin(a)
      b.capsule(X(fx, fy), Y(fx, fy), 0.16 * S, X(qx, qy), Y(qx, qy), 0.3 * S, solid(0.55, 0.2, MAT.PLASMA))
    }
    if (Math.abs(s) < 0.22) return
    // 腰上的觸手：一根分五根
    const ex = 5 * s
    const ey = -0.5 + 0.7 * Math.sin(t * 0.9 + n * 2)
    b.capsule(X(2.3 * s, 0.1), Y(2.3 * s, 0.1), 0.34 * S, X(ex, ey), Y(ex, ey), 0.2 * S, solid(0.65, 0.06, MAT.BEAST_GLOW))
    const out = Math.atan2(ey - 0.1, 2.7 * s)
    for (let k = 0; k < 5; k++) {
      const a = out + (k - 2) * 0.33 + 0.25 * Math.sin(t * 1.7 + k * 1.1 + n)
      const l = 2.5 + 0.5 * Math.sin(k * 2.1)
      const qx = ex + Math.cos(a) * l
      const qy = ey + Math.sin(a) * l
      b.capsule(X(ex, ey), Y(ex, ey), 0.17 * S, X(qx, qy), Y(qx, qy), 0.05 * S, solid(0.6, 0.1, MAT.BEAST_GLOW))
      b.ellipse(X(qx, qy), Y(qx, qy), 0.17 * S, 0.17 * S, () => {
        b.a = K
        b.m = b.gm = MAT.LUME
        b.g = K * (0.25 + 0.5 * smoothstep(0.2, 1, Math.sin(t * 2.2 - k - n * 1.3)))
        b.e = 0.6
        return true
      })
    }
  }

  /** 海星形的頭：五個尖角各一顆紅眼睛，邊上一圈彩色的纖毛 */
  private star(b: Brush, t: number, X: (u: number, v: number) => number, Y: (u: number, v: number) => number, S: number, th: (n: number) => number, tx: number, ty: number, K: number): void {
    const cv = 5.35
    b.capsule(X(0, 3.7), Y(0, 3.7), 0.7 * S, X(0, 5), Y(0, 5), 0.85 * S, (_h, u) => {
      b.a = K * (0.25 + 0.4 * (1 - u * u))
      b.m = MAT.BEAST
      b.g = K * 0.05
      b.gm = MAT.BEAST_GLOW
      b.e = 0.5
      return true
    })
    // 後面的角先畫
    for (const front of [false, true]) {
      for (let n = 0; n < 5; n++) {
        const s = Math.sin(th(n))
        const c = Math.cos(th(n))
        if (c > 0 !== front) continue
        const k = K * (front ? 1 : 0.65)
        const ax = 3 * s
        const ay = cv - 0.85 * c
        b.capsule(X(0, cv), Y(0, cv), 1.05 * S, X(ax, ay), Y(ax, ay), 0.28 * S, (h, u) => {
          b.a = k * (0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - u * u)))
          b.m = MAT.BEAST_EYE
          // 邊上的纖毛：一點一點，顏色照位置換
          const cil = smoothstep(0.6, 0.95, Math.abs(u)) * (0.5 + 0.5 * Math.sin(h * 22 + t * 5 + n))
          b.g = k * (0.06 + 0.7 * cil)
          const hue = Math.floor(h * 4 + n + t * 0.6) % 4
          b.gm = cil < 0.15 ? MAT.BEAST_EYE : hue === 0 ? MAT.LUME : hue === 1 ? MAT.PLASMA : hue === 2 ? MAT.BEACON : MAT.BEAST_GLOW
          b.e = 0.8
          return true
        })
        // 眼睛長在一根會動的管子上
        const ex = ax * 1.28 + 0.25 * Math.sin(t * 1.9 + n)
        const ey = ay + 1.35 + 0.25 * Math.sin(t * 2.3 + n * 2)
        b.capsule(X(ax, ay), Y(ax, ay), 0.2 * S, X(ex, ey), Y(ex, ey), 0.15 * S, (_h, u) => {
          b.a = k * (0.8 - 0.4 * u * u)
          b.m = MAT.BEAST_EYE
          b.g = k * 0.06
          b.gm = MAT.BEAST_EYE
          b.e = 0.6
          return true
        })
        const wx = X(ex, ey)
        const wy = Y(ex, ey)
        const d = Math.hypot(tx - wx, ty - wy) || 1
        const gx = (0.35 * (tx - wx)) / d
        const gy = (0.35 * (ty - wy)) / d
        b.ellipse(wx, wy, 0.72 * S, 0.72 * S, (u, v, q) => {
          const r = Math.hypot(u - gx, v - gy)
          b.a = r < 0.22 ? 0.02 : r < 0.6 ? 1 : 0.8 - 0.3 * q
          b.g = r < 0.22 ? 0 : k * (r < 0.6 ? 0.95 : 0.14)
          b.m = b.gm = r < 0.6 ? MAT.BEAST_IRIS : MAT.BEAST_EYE
          b.e = 0.8
          return true
        })
      }
    }
  }
}

// ── 4. 錯字 ────────────────────────────────────────────────────────
/** 24 胞體（四維才有的正多胞體）：24 個頂點、96 條邊 */
const CELL24: number[][] = []
for (let a = 0; a < 4; a++) for (let c = a + 1; c < 4; c++) for (const p of [-1, 1]) for (const q of [-1, 1]) {
  const v = [0, 0, 0, 0]
  v[a] = p
  v[c] = q
  CELL24.push(v)
}
const EDGES24: [number, number][] = []
CELL24.forEach((p, i) => CELL24.forEach((q, j) => {
  if (j > i && Math.abs(p.reduce((s, v, k) => s + (v - q[k]) ** 2, 0) - 2) < 1e-6) EDGES24.push([i, j])
}))

/** 身體中間的大字：多寬（公尺，高是兩倍）；先畫成一張小圖（LW × LH），照取樣點查 */
const LETTER_W = 11
export const LW = 48
export const LH = 96
const letters = new Map<number, Uint8Array>()
/** 異文的第 n 個字的小圖：2 = 筆畫、1 = 筆畫旁邊一圈（塗黑，疊在亮的邊上字才看得清楚）、0 = 外面 */
export function letterOf(n: number): Uint8Array {
  const had = letters.get(n)
  if (had) return had
  const { polys = [], dots = [] } = GLYPHS[GLYPH_INDEX.get(`rune${n}`)!].proc!
  const m = new Uint8Array(LW * LH)
  const inside = (p: number[], x: number, y: number): boolean => {
    let s = 0
    for (let k = 0; k < p.length; k += 2) {
      const a = (k + 2) % p.length
      const c = (p[a] - p[k]) * (y - p[k + 1]) - (p[a + 1] - p[k + 1]) * (x - p[k])
      if (c !== 0 && s !== 0 && c > 0 !== s > 0) return false
      if (c !== 0) s = c
    }
    return true
  }
  const RIM = 4
  for (let j = 0; j < LH; j++) {
    for (let i = 0; i < LW; i++) {
      const x = (i + 0.5) / LW
      const y = (j + 0.5) / LH
      // 圓點的半徑以格寬為單位，格子高是寬的兩倍
      if (!polys.some((p) => inside(p, x, y)) && !dots.some(([cx, cy, r]) => Math.hypot(x - cx, 2 * (y - cy)) < r * 1.25)) continue
      for (let b = -RIM; b <= RIM; b++) {
        for (let a = -RIM; a <= RIM; a++) {
          const u = i + a
          const v = j + b
          if (u >= 0 && u < LW && v >= 0 && v < LH && a * a + b * b <= RIM * RIM) m[v * LW + u] = Math.max(m[v * LW + u], a === 0 && b === 0 ? 2 : 1)
        }
      }
    }
  }
  letters.set(n, m)
  return m
}

export class WrongLetters implements Beast {
  readonly key = 'wrong'
  readonly name = '錯字'
  readonly skin = SKIN.RUNES
  readonly dx = 34
  readonly dy = 2
  // 對話的試玩（talk.ts）用的；預覽照預設的
  /** 身體多亮（0～1）；四周的畫面一秒換幾次（對話的時候牠自己會閃，換太快看不出長短） */
  lit = 1
  churn = 9
  /** 身體中間浮出異文的第幾個字（-1 = 沒有）、多亮 */
  rune = -1
  runeK = 0
  private readonly vx = new Float64Array(24)
  private readonly vy = new Float64Array(24)
  private readonly vz = new Float64Array(24)
  private readonly order = EDGES24.map((_, k) => k)

  draw(b: Brush, t: number, cx: number, cy: number): void {
    const { vx, vy, vz, order } = this
    const rot = (v: number[], i: number, j: number, a: number): void => {
      const c = Math.cos(a)
      const s = Math.sin(a)
      const p = v[i] * c - v[j] * s
      v[j] = v[i] * s + v[j] * c
      v[i] = p
    }
    CELL24.forEach((p, k) => {
      const v = [...p]
      rot(v, 0, 3, t * 0.27)
      rot(v, 1, 2, t * 0.19)
      rot(v, 0, 1, t * 0.11)
      rot(v, 2, 3, t * 0.23)
      const w4 = 2.1 / (2.6 - v[3])
      const w3 = 3.4 / (4 - v[2] * w4)
      vx[k] = cx + 13 * v[0] * w4 * w3
      vy[k] = cy + 13 * v[1] * w4 * w3
      vz[k] = w4 * w3
    })
    this.tear(b, t, cx, cy)
    // 靠近的邊後畫、亮一點
    order.sort((p, q) => vz[EDGES24[p][0]] + vz[EDGES24[p][1]] - vz[EDGES24[q][0]] - vz[EDGES24[q][1]])
    for (const k of order) {
      const [i, j] = EDGES24[k]
      const z = clamp01(((vz[i] + vz[j]) / 2 - 0.5) / 1.2)
      const beat = (0.7 + 0.3 * Math.sin(t * 3 + k * 0.7)) * this.lit
      b.capsule(vx[i], vy[i], 0.2 + 0.55 * z, vx[j], vy[j], 0.2 + 0.55 * z, () => {
        b.a = 0.2 + 0.6 * z
        b.m = MAT.ZAP
        b.g = (0.5 + 0.8 * z) * beat
        b.gm = z > 0.42 ? MAT.ZAP : MAT.PLASMA
        b.e = 0
        return true
      })
    }
    // 頂點：一顆一顆的光
    for (let k = 0; k < 24; k++) {
      const z = clamp01((vz[k] - 0.5) / 1.2)
      b.ellipse(vx[k], vy[k], 0.35 + 0.8 * z, 0.35 + 0.8 * z, (_u, _v, q) => {
        b.a = 0.8
        b.m = b.gm = MAT.BEACON
        b.g = (0.35 + 0.85 * z) * (1 - 0.4 * q) * (0.3 + 0.7 * this.lit)
        b.e = 0
        return true
      })
    }
    if (this.rune >= 0) this.letter(b, cx, cy)
  }

  /** 身體中間浮出一個大字（對話的時候說到哪個字就是哪個）：整個身體只有它是粉紅色，跟船上方要解的那個字同一個顏色 */
  private letter(b: Brush, cx: number, cy: number): void {
    const m = letterOf(this.rune)
    b.region(cx - LETTER_W / 2, cx + LETTER_W / 2, cy - LETTER_W, cy + LETTER_W, (x, y) => {
      const i = Math.floor(((x - cx) / LETTER_W + 0.5) * LW)
      const j = Math.floor((0.5 - (y - cy) / (2 * LETTER_W)) * LH)
      const v = i >= 0 && i < LW && j >= 0 && j < LH ? m[j * LW + i] : 0
      if (v === 0) return false
      b.a = 0
      b.m = b.gm = MAT.BEACON
      b.g = v === 2 ? 1.5 * this.runeK : 0
      b.e = 0
      return true
    })
  }

  /** 牠附近的畫面：一條一條往旁邊錯開，字換成看不懂的字，閃來閃去；聲納掃過去沒有回波（把聲音吃掉） */
  private tear(b: Brush, t: number, cx: number, cy: number): void {
    const step = Math.floor(t * this.churn)
    const R = 21 + 1.5 * Math.sin(t * 0.9)
    let last = NaN
    let off = 0
    b.region(cx - R, cx + R, cy - R, cy + R, (x, y) => {
      const dx = x - cx
      const dy = y - cy
      const d = Math.sqrt(dx * dx + dy * dy)
      const edge = R * (0.72 + 0.28 * vnoise2(Math.atan2(dy, dx) * 2.4 + 9, t * 0.35, 103))
      if (d > edge) return false
      if (y !== last) {
        // 這一列往旁邊錯開幾個取樣點（一次六列一起，大部分沒有）
        last = y
        const strip = Math.floor(y / (6 * b.mps))
        const h = hash2(strip, step, 104)
        off = h > 0.8 ? (h - 0.9) * 60 * b.mps : 0
      }
      const k = clamp01((edge - d) / 5)
      const n = vnoise2((x + off) * 0.55, y * 0.55 - t * 1.4, 105)
      const spark = hash2(Math.floor((x + off) / (2 * b.mps)), Math.floor(y / (4 * b.mps)) * 31 + step, 106)
      b.a = k * 0.05 * n
      b.m = MAT.PLASMA
      b.g = k * (0.09 * n * n * n + (spark > 0.99 ? 0.4 : 0) + (off !== 0 ? 0.05 : 0))
      b.gm = spark > 0.99 ? MAT.BEACON : off !== 0 ? MAT.LUME : MAT.PLASMA
      b.e = 0
      return true
    })
  }
}

export const BEASTS: Beast[] = [new ThousandEyes(), new WellLord(), new FiveRidges(), new WrongLetters()]

/** 預覽：一隻怪物跟在船的前面（慢慢跟上，不會黏在畫面上） */
export class BeastShow {
  which = 0
  skin: number = BEASTS[0].skin
  private x = NaN
  private y = NaN
  private at = 0
  private readonly brush = new Brush()

  pick(k: number): void {
    this.which = ((k % BEASTS.length) + BEASTS.length) % BEASTS.length
    this.skin = BEASTS[this.which].skin
    this.x = NaN
  }

  draw(f: Field, x0: number, y0: number, mps: number, beam: Float32Array, w: World): void {
    const n = f.W * f.H
    if (!f.alt || f.alt.length !== n) f.alt = new Uint8Array(n)
    f.alt.fill(0)
    f.altT = w.t
    const B = BEASTS[this.which]
    const s = w.sub
    const gx = s.x + (s.face || 1) * B.dx
    const gy = s.y + B.dy
    if (Number.isNaN(this.x) || Math.hypot(gx - this.x, gy - this.y) > 160) {
      this.x = gx
      this.y = gy
    }
    const k = 1 - Math.exp(-Math.max(0, w.t - this.at) / 2.2)
    this.at = w.t
    this.x += (gx - this.x) * k
    this.y += (gy - this.y) * k
    this.brush.begin(f, x0, y0, mps, beam, w, this.skin, this.x, this.y)
    B.draw(this.brush, w.t, this.x, this.y, s.x, s.y + 2)
  }
}

