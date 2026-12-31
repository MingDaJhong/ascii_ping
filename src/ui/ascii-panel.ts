/**
 * 用字元畫的儀表板：搶修的提示（gauges.ts）、水密門的手輪（wheel-dial.ts）。
 *
 * 使用者喜歡這些儀表用線條畫的樣子，只是要「多一點 ASCII 的風格，用現在的畫面改」。所以構圖、顏色、時機都不動，換的是最後一步：
 * 跟畫面上的世界一樣，先把形狀畫在取樣點上（一格 2 × 4 個），再挑字（core/hifi.ts）。只用符號、不用英文字母和數字：
 * 這裡的格子比世界的大，看得出一個一個是什麼字，圓圈的邊挑到 jgL、TQ 看起來像雜訊。
 *
 *   整格一樣亮      照亮度挑字：尾巴越來越淡，就從 # * 一路變成 - .；填滿的地方用那種顏色自己的花紋（焊珠是一排括號）
 *   一格裡有亮有暗  挑形狀最像的字：圓圈的邊是 / \ ( )，波形是 _ . - '
 *   細的線          一欄（很陡的地方一列）只放一個字，照高低、多斜挑 " ' - . _ / \ |：手輪的框、波形、裂縫。
 *                   照形狀挑的話線太細，變成一點一點的
 *   指定的字        鐵框、螺絲、鍵帽
 *   底色            亮的那一段、鍵帽，字後面鋪一層顏色（照取樣點，邊比一格細）：光靠字不夠亮，抓時機的時候眼角看不到
 *
 * 格子是自己的（大小跟著儀表走），跟世界的畫質、密度沒有關係：這是操作的提示，一定要看得清楚。
 * 每一格從頭畫在陣列上，跟上一格比，變了的格子才碰 canvas；陣列都先配好，不配置記憶體
 */
import { CONTRAST, edgeTone, HiStyle, type Preset, RES, VMAX } from '../core/hifi'
import { EDGE_REL, EDGE_T, SN } from '../core/field'
import { fontFor, glyphCovers } from '../platform/hifi-atlas'
import { h } from './stage'
import { TAU } from './svg'

/** 顏色的編號 */
export const INK = {
  NONE: 0, IRON: 1, EDGE: 2, DIM: 3, PLATE: 4, SEAM: 5, LIT: 6, NOW: 7, OK: 8, BEAD: 9, BAD: 10, OVER: 11, ICE: 12, WAVE: 13, TAIL: 14,
  HAND: 15, PROP: 16, FACE: 17, FACE_ON: 18, FACE_OK: 19, FACE_HOT: 20, TEXT: 21, GREEN: 22, RED: 23, REST: 24, GLEAM: 25,
  CUT: 26, OUCH: 27,
} as const
/** 每種顏色：字、字後面鋪的底、底蓋幾成、填滿的時候用哪個字（空字串：照亮度挑；空白：只鋪底，不畫字） */
const LOOK: Record<keyof typeof INK, readonly [string, string, number, string]> = {
  NONE: ['#000', '#000', 0, ''],
  IRON: ['#8fb0a7', '#48655f', 0.5, '#'], // 鐵
  EDGE: ['#c4dfd7', '#000', 0, ''], // 鐵上面的螺絲、亮的邊
  DIM: ['#6f8a86', '#000', 0, ''], // 刻度、還沒輪到的字
  PLATE: ['#58766e', '#22352f', 0.8, ':'], // 船殼的鋼板
  SEAM: ['#b5d3ca', '#000', 0, ''], // 裂縫的邊
  LIT: ['#c9fff3', '#4cc4ab', 0.72, '#'], // 要按的那一段
  NOW: ['#0f4a3e', '#eafff9', 0.96, '#'], // 現在按！（反白）
  OK: ['#d5ffe8', '#6fdca8', 0.62, '='], // 好了的進度
  BEAD: ['#e2fff0', '#3fae7c', 0.75, '('], // 焊珠：一片疊一片
  BAD: ['#ffd3cb', '#ff6a5a', 0.6, '#'], // 按錯
  OVER: ['#e08a7e', '#8a3a32', 0.6, 'x'], // 超轉
  ICE: ['#e6fbff', '#86bccb', 0.56, ' '], // 冰
  WAVE: ['#7ff5da', '#000', 0, ''], // 示波器的波形
  TAIL: ['#aef2e2', '#9fe9d8', 0.3, ''], // 指針後面的尾巴
  HAND: ['#4d8478', '#ffffff', 1, '#'], // 指針（反白）
  PROP: ['#c3e2d9', '#6d8f87', 0.4, ''], // 螺旋槳、飛輪、舵
  FACE: ['#6f8a86', '#1a322c', 0.9, ' '], // 鍵帽：還沒輪到
  FACE_ON: ['#eafff9', '#1f6355', 0.92, ' '], // 鍵帽：現在要按的
  FACE_OK: ['#6fdca8', '#10291f', 0.92, ' '], // 鍵帽：按過的
  FACE_HOT: ['#0f4a3e', '#eafff9', 0.96, ' '], // 鍵帽：現在按！
  TEXT: ['#f2fffb', '#000', 0, ''],
  GREEN: ['#7fe8b5', '#000', 0, ''],
  RED: ['#ff7d6e', '#000', 0, ''],
  REST: ['#7d9d95', '#48655f', 0.3, '-'], // 還沒好的進度
  GLEAM: ['#7dffc0', '#7dffc0', 0.4, ''], // 按對散開的那一下
  CUT: ['#eafff9', '#14574a', 1, '#'], // 指針在「現在按」的那一段裡面：反過來才看得到
  OUCH: ['#5e1a12', '#ff7d6e', 1, '#'], // 按錯的指針
}
/** 反白的只有填滿的格子有字：暗色的字畫在黑底上看不到 */
const SOLID = [INK.NOW, INK.HAND, INK.OUCH].reduce((s, k) => s | (1 << k), 0)
const NAMES = Object.keys(INK) as (keyof typeof INK)[]
const INKS = NAMES.length
const BG = NAMES.map((k) => LOOK[k][1])
const BG_A = Float32Array.from(NAMES, (k) => LOOK[k][2])
/** 填滿的時候用第幾個字；-1 照亮度挑，0（空白）一律不畫字 */
const FILL = Int8Array.from(NAMES, (k) => (LOOK[k][3] ? LOOK[k][3].charCodeAt(0) - 32 : -1))
/** 底下墊的那一層：後面的地形、火山的光很亮的時候也看得清楚 */
const BACK = 'rgba(0, 8, 10, 0.8)'
/** 多亮以上算填滿 */
const FULL = 0.86
/** 亮度分幾階 */
const TONES = 15
/** 字型裡有的字（空白到 ~）：圖集一種顏色一列 */
const CHARS = 95

/** 挑字用的字：由暗到亮、描邊用的。描邊的越少種越乾淨（多了 ; ! ~ < > 這些，圓圈看起來毛毛的） */
const SYMBOLS: Preset = { key: 'ascii', name: '符號', kind: 'shape', fill: Array.from(' .:-=+*#'), shape: Array.from('\'-._|/\\,`"()=#') }
let style: HiStyle | null = null
const atlases = new Map<number, HTMLCanvasElement>()

/** 每種顏色的字各畫一次（cw × ch 一格）；同樣大小的共用 */
function atlasOf(cw: number, ch: number): HTMLCanvasElement {
  const had = atlases.get(cw)
  if (had) return had
  const c = document.createElement('canvas')
  c.width = CHARS * cw
  c.height = INKS * ch
  const g = c.getContext('2d')!
  const { css, baseline } = fontFor(g, cw, ch)
  g.font = `bold ${css}`
  g.textAlign = 'center'
  NAMES.forEach((name, k) => {
    g.fillStyle = LOOK[name][0]
    for (let n = 1; n < CHARS; n++) {
      g.save()
      g.beginPath()
      g.rect(n * cw, k * ch, cw, ch)
      g.clip()
      g.fillText(String.fromCharCode(32 + n), (n + 0.5) * cw, k * ch + baseline)
      g.restore()
    }
  })
  // 視窗一直改大小的時候不要越積越多
  if (atlases.size > 6) atlases.clear()
  atlases.set(cw, c)
  return c
}

/** 座標：x 是第幾欄，y 是第幾列 × 2（一格是 1 : 2，這樣兩個方向的 1 一樣長）；角度是第幾圈（正上方是 0，順時針） */
export class Panel {
  readonly el = h('canvas', { class: 'apn' })
  readonly W: number
  readonly H: number
  /** 疊上去的時候只加亮、不蓋掉底下的（尾巴、光） */
  glow = false
  private readonly SW: number
  private readonly SH: number
  /** 取樣點：多亮、什麼顏色；每一格指定的字（0 = 沒有）、它的顏色、多亮 */
  private readonly sv: Float32Array
  private readonly sm: Uint8Array
  private readonly lit: Uint8Array
  private readonly litK: Uint8Array
  private readonly litV: Uint8Array
  /** 底下墊一層暗的格子 */
  private readonly back: Uint8Array
  /** keep() 記著的、上一格的 */
  private readonly base: [Float32Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array]
  private readonly last: [Float32Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array]
  /** canvas 上現在每一格畫著什麼（字、顏色、亮度；底色的形狀、顏色、亮度） */
  private readonly drawnG: Uint32Array
  private readonly drawnB: Uint32Array
  private readonly map = Uint8Array.from({ length: INKS }, (_, k) => k)
  private all = true
  private cw = 0
  private ch = 0
  private g: CanvasRenderingContext2D | null = null
  private atlas: HTMLCanvasElement | null = null
  private readonly v = new Float32Array(SN)
  private readonly m = new Uint8Array(SN)
  private readonly t = new Float32Array(SN)
  private readonly pts = new Float32Array(64)

  constructor(W: number, H: number) {
    this.W = W
    this.H = H
    this.SW = 2 * W
    this.SH = 4 * H
    const n = W * H
    const five = (): [Float32Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array] =>
      [new Float32Array(n * SN), new Uint8Array(n * SN), new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)]
    ;[this.sv, this.sm, this.lit, this.litK, this.litV] = five()
    this.base = five()
    this.last = five()
    this.back = new Uint8Array(n)
    this.drawnG = new Uint32Array(n)
    this.drawnB = new Uint32Array(n)
  }

  /** 一格多寬（CSS 像素）；沒變就不動。對齊實體像素，字才不會糊 */
  size(cell: number): void {
    const dpr = window.devicePixelRatio || 1
    const cw = Math.max(4, 2 * Math.round((cell * dpr) / 2))
    if (cw === this.cw) return
    this.cw = cw
    this.ch = 2 * cw
    this.el.width = this.W * cw
    this.el.height = this.H * this.ch
    this.el.style.width = `${(this.W * cw) / dpr}px`
    this.el.style.height = `${(this.H * this.ch) / dpr}px`
    this.g = this.el.getContext('2d')
    this.atlas = atlasOf(cw, this.ch)
    this.drawnG.fill(0)
    this.drawnB.fill(0)
    this.all = true
  }

  /** 一格實際多寬（CSS 像素；對齊實體像素以後的） */
  get cell(): number {
    return this.cw / (window.devicePixelRatio || 1)
  }

  /** 這一格把顏色 a 換成 b（按錯整個變紅）；b = a 換回來 */
  swap(a: number, b: number): void {
    this.map[a] = b
  }

  // ── 畫 ──────────────────────────────────────────────────────────
  /** 從頭畫：回到 keep() 記著的樣子 */
  begin(): void {
    const { base } = this
    this.sv.set(base[0])
    this.sm.set(base[1])
    this.lit.set(base[2])
    this.litK.set(base[3])
    this.litV.set(base[4])
  }

  /** 全部擦掉（要重畫不動的部分的時候）；back：底下墊的那一層也擦掉 */
  wipe(back: boolean): void {
    this.sv.fill(0)
    this.lit.fill(0)
    if (!back) return
    this.back.fill(0)
    this.all = true
  }

  /** 現在畫的就是不動的部分 */
  keep(): void {
    const { base } = this
    base[0].set(this.sv)
    base[1].set(this.sm)
    base[2].set(this.lit)
    base[3].set(this.litK)
    base[4].set(this.litV)
  }

  /** 第 i 欄、第 j 列起的 w × n 格底下墊一層暗的 */
  dark(i: number, j: number, w: number, n: number): void {
    for (let b = j; b < j + n; b++) for (let a = i; a < i + w; a++) this.shade(a, b)
  }

  shade(i: number, j: number): void {
    if (i >= 0 && i < this.W && j >= 0 && j < this.H) this.back[j * this.W + i] = 1
  }

  /** 指定一個字（底色照原本的） */
  put(i: number, j: number, code: number, ink: number, v = 1): void {
    if (i < 0 || i >= this.W || j < 0 || j >= this.H) return
    const q = j * this.W + i
    this.lit[q] = code
    this.litK[q] = ink
    this.litV[q] = Math.round(TONES * v)
  }

  text(i: number, j: number, s: string, ink: number, v = 1): void {
    for (let k = 0; k < s.length; k++) if (s.charCodeAt(k) !== 32) this.put(i + k, j, s.charCodeAt(k), ink, v)
  }

  /** 一排一樣的字 */
  row(i: number, j: number, n: number, code: number, ink: number, v = 1): void {
    for (let k = 0; k < n; k++) this.put(i + k, j, code, ink, v)
  }

  /** 細的線在第 i 欄的那一小段：高度 y、多斜（往右一格往下幾格）。一欄一個字，照它在格子裡的高低挑 */
  dash(i: number, y: number, slope: number, ink: number, v = 1): void {
    const j = Math.floor(y / 2)
    const f = y / 2 - j
    const s = Math.abs(slope)
    this.put(i, j, s > 1.1 ? (slope > 0 ? 92 : 47) : f < 0.35 ? (s < 0.18 ? 34 : 39) : f < 0.66 ? 45 : f < 0.88 ? 46 : 95, ink, v)
  }

  /** 細的圓框：左右兩邊很陡的地方一列一個字，上下一欄一個字；a0～a1 圈 */
  loop(cx: number, cy: number, r: number, a0: number, a1: number, ink: number, v = 1): void {
    const on = (x: number, y: number): boolean => {
      const u = Math.atan2(x, -y) / TAU
      return u - a0 - Math.floor(u - a0) <= a1 - a0
    }
    // 很陡：斜率 2 以上（一格是 1 : 2，剛好一列往旁邊一格以內）
    const steep = r * Math.sqrt(0.8)
    for (let i = Math.ceil(cx - steep - 0.5); i + 0.5 < cx + steep; i++) {
      const x = i + 0.5 - cx
      const y = Math.sqrt(r * r - x * x)
      if (on(x, -y)) this.dash(i, cy - y, x / y, ink, v)
      if (on(x, y)) this.dash(i, cy + y, -x / y, ink, v)
    }
    const flat = r * Math.sqrt(0.2)
    for (let j = Math.ceil((cy - flat - 1) / 2); 2 * j + 1 < cy + flat; j++) {
      const y = 2 * j + 1 - cy
      const x = Math.sqrt(r * r - y * y)
      const lean = Math.abs(y / x) > 0.22
      if (on(-x, y)) this.put(Math.floor(cx - x), j, lean ? (y < 0 ? 47 : 92) : 124, ink, v)
      if (on(x, y)) this.put(Math.floor(cx + x), j, lean ? (y < 0 ? 92 : 47) : 124, ink, v)
    }
  }

  /** 一個取樣點蓋住 c 成 */
  private dab(a: number, b: number, c: number, ink: number, v: number): void {
    const k = b * this.SW + a
    const { sv } = this
    if (this.glow) {
      if (v * c <= sv[k]) return
      sv[k] = v * c
      this.sm[k] = ink
      if (v * c > 0.12) this.lit[(b >> 2) * this.W + (a >> 1)] = 0
      return
    }
    const was = sv[k]
    sv[k] = was + (v - was) * c
    if (c > 0.5 || v * c > was * (1 - c)) this.sm[k] = ink
    if (c > 0.5) this.lit[(b >> 2) * this.W + (a >> 1)] = 0
  }

  /** 長方形；v0：左邊多亮（漸層，右邊是 v） */
  rect(x0: number, y0: number, x1: number, y1: number, ink: number, v = 1, v0 = v): void {
    const a0 = Math.max(0, Math.floor(2 * x0))
    const a1 = Math.min(this.SW, Math.ceil(2 * x1))
    const b0 = Math.max(0, Math.floor(2 * y0))
    const b1 = Math.min(this.SH, Math.ceil(2 * y1))
    for (let b = b0; b < b1; b++) {
      const cy = Math.min(b + 1, 2 * y1) - Math.max(b, 2 * y0)
      for (let a = a0; a < a1; a++) {
        const c = cy * (Math.min(a + 1, 2 * x1) - Math.max(a, 2 * x0))
        if (c > 0) this.dab(a, b, c, ink, v0 === v ? v : v0 + (v - v0) * Math.max(0, Math.min(1, ((a + 0.5) / 2 - x0) / (x1 - x0))))
      }
    }
  }

  disc(cx: number, cy: number, r: number, ink: number, v = 1): void {
    const b1 = Math.min(this.SH, Math.ceil(2 * (cy + r)) + 1)
    const a1 = Math.min(this.SW, Math.ceil(2 * (cx + r)) + 1)
    for (let b = Math.max(0, Math.floor(2 * (cy - r)) - 1); b < b1; b++) {
      for (let a = Math.max(0, Math.floor(2 * (cx - r)) - 1); a < a1; a++) {
        const c = 0.5 - 2 * (Math.hypot((a + 0.5) / 2 - cx, (b + 0.5) / 2 - cy) - r)
        if (c > 0) this.dab(a, b, Math.min(1, c), ink, v)
      }
    }
  }

  /** 半徑 r0～r1、從第 a0 圈到第 a1 圈的一段圓環（一整圈：a1 - a0 = 1）；v0：a0 那一頭多亮（漸層，a1 那一頭是 v） */
  ring(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number, ink: number, v = 1, v0 = v): void {
    const all = a1 - a0 >= 0.999
    let x0 = cx - r1
    let x1 = cx + r1
    let y0 = cy - r1
    let y1 = cy + r1
    if (!all) {
      x0 = y0 = Infinity
      x1 = y1 = -Infinity
      // 兩頭的四個角，加上中間經過的正上、正右、正下、正左
      for (let k = Math.ceil(4 * a0) - 1; k <= Math.floor(4 * a1) + 1; k++) {
        const u = TAU * Math.max(a0, Math.min(a1, k / 4))
        for (let e = 0; e < 2; e++) {
          const r = e ? r1 : r0
          const x = cx + r * Math.sin(u)
          const y = cy - r * Math.cos(u)
          x0 = Math.min(x0, x)
          x1 = Math.max(x1, x)
          y0 = Math.min(y0, y)
          y1 = Math.max(y1, y)
        }
      }
    }
    const mid = (a0 + a1) / 2
    const half = (a1 - a0) / 2
    const A0 = Math.max(0, Math.floor(2 * x0) - 1)
    const A1 = Math.min(this.SW, Math.ceil(2 * x1) + 1)
    const B1 = Math.min(this.SH, Math.ceil(2 * y1) + 1)
    for (let b = Math.max(0, Math.floor(2 * y0) - 1); b < B1; b++) {
      const y = (b + 0.5) / 2 - cy
      const o = r1 + 0.3
      if (Math.abs(y) > o) continue
      const wide = Math.sqrt(o * o - y * y)
      const n = r0 - 0.3
      const hole = Math.abs(y) < n ? Math.sqrt(n * n - y * y) : 0
      const to = Math.min(A1, Math.ceil(2 * (cx + wide)))
      const skip = Math.ceil(2 * (cx + hole) - 0.5)
      for (let a = Math.max(A0, Math.floor(2 * (cx - wide))); a < to; a++) {
        const x = (a + 0.5) / 2 - cx
        if (Math.abs(x) < hole) {
          if (a >= skip - 1) continue
          a = skip - 1
          continue
        }
        const r = Math.sqrt(x * x + y * y)
        let d = Math.max(r0 - r, r - r1)
        let w = v
        if (!all) {
          let u = Math.atan2(x, -y) / TAU - mid
          u -= Math.round(u)
          d = Math.max(d, (Math.abs(u) - half) * TAU * r)
          if (v0 !== v) w = v0 + (v - v0) * Math.max(0, Math.min(1, (u + half) / (2 * half)))
        }
        const c = 0.5 - 2 * d
        if (c > 0) this.dab(a, b, Math.min(1, c), ink, w)
      }
    }
  }

  /** 一條線，w 寬 */
  line(x0: number, y0: number, x1: number, y1: number, w: number, ink: number, v = 1): void {
    const r = w / 2
    const dx = x1 - x0
    const dy = y1 - y0
    const L = dx * dx + dy * dy || 1
    const A1 = Math.min(this.SW, Math.ceil(2 * (Math.max(x0, x1) + r)) + 1)
    const B1 = Math.min(this.SH, Math.ceil(2 * (Math.max(y0, y1) + r)) + 1)
    for (let b = Math.max(0, Math.floor(2 * (Math.min(y0, y1) - r)) - 1); b < B1; b++) {
      for (let a = Math.max(0, Math.floor(2 * (Math.min(x0, x1) - r)) - 1); a < A1; a++) {
        const x = (a + 0.5) / 2 - x0
        const y = (b + 0.5) / 2 - y0
        const q = Math.max(0, Math.min(1, (x * dx + y * dy) / L))
        const c = 0.5 - 2 * (Math.hypot(x - q * dx, y - q * dy) - r)
        if (c > 0) this.dab(a, b, Math.min(1, c), ink, v)
      }
    }
  }

  /** 多邊形（x, y, x, y…，繞著 0, 0 畫的）：轉 a 圈、搬到 (cx, cy) */
  poly(p: ArrayLike<number>, cx: number, cy: number, a: number, ink: number, v = 1): void {
    const { pts } = this
    const n = p.length
    const c = Math.cos(a * TAU)
    const s = Math.sin(a * TAU)
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (let i = 0; i < n; i += 2) {
      const x = (pts[i] = cx + p[i] * c - p[i + 1] * s)
      const y = (pts[i + 1] = cy + p[i] * s + p[i + 1] * c)
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
    const A1 = Math.min(this.SW, Math.ceil(2 * x1) + 1)
    const B1 = Math.min(this.SH, Math.ceil(2 * y1) + 1)
    for (let b = Math.max(0, Math.floor(2 * y0) - 1); b < B1; b++) {
      const y = (b + 0.5) / 2
      for (let q = Math.max(0, Math.floor(2 * x0) - 1); q < A1; q++) {
        const x = (q + 0.5) / 2
        let inside = false
        let d = Infinity
        for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
          const xi = pts[i]
          const yi = pts[i + 1]
          const ex = pts[j] - xi
          const ey = pts[j + 1] - yi
          if (yi > y !== pts[j + 1] > y && x < (ex * (y - yi)) / ey + xi) inside = !inside
          const u = Math.max(0, Math.min(1, ((x - xi) * ex + (y - yi) * ey) / (ex * ex + ey * ey || 1)))
          d = Math.min(d, Math.hypot(x - xi - u * ex, y - yi - u * ey))
        }
        const o = 0.5 + 2 * (inside ? d : -d)
        if (o > 0) this.dab(q, b, Math.min(1, o), ink, v)
      }
    }
  }

  // ── 換成字 ───────────────────────────────────────────────────────
  /** 畫完了：跟上一格不一樣的格子換成字，畫到 canvas 上 */
  end(): void {
    if (!this.g) return
    const { W, H, SW, sv, sm, lit, litK, litV, last, all, map } = this
    const [pv, pm, pl, pk, pt] = last
    for (let j = 0, q = 0; j < H; j++) {
      for (let i = 0; i < W; i++, q++) {
        const b = 4 * j * SW + 2 * i
        if (!all && lit[q] === pl[q] && (lit[q] === 0 || (map[litK[q]] === pk[q] && litV[q] === pt[q])) && this.same(b, pv, pm)) continue
        // 記著的是換過顏色以後的（按錯變紅的時候，只有用到那幾種顏色的格子重畫）
        pl[q] = lit[q]
        pk[q] = map[litK[q]]
        pt[q] = litV[q]
        for (let s = 0, k = b; s < 4; s++, k += SW) {
          pv[k] = sv[k]
          pv[k + 1] = sv[k + 1]
          pm[k] = map[sm[k]]
          pm[k + 1] = map[sm[k + 1]]
        }
        this.pick(i, j, q, b)
      }
    }
    this.all = false
  }

  /** 這一格的 8 個取樣點跟上一格一不一樣（沒有亮的不用管是什麼顏色） */
  private same(b: number, pv: Float32Array, pm: Uint8Array): boolean {
    const { SW, sv, sm, map } = this
    for (let s = 0, k = b; s < 4; s++, k += SW) {
      if (sv[k] !== pv[k] || sv[k + 1] !== pv[k + 1]) return false
      if ((sv[k] > 0 && map[sm[k]] !== pm[k]) || (sv[k + 1] > 0 && map[sm[k + 1]] !== pm[k + 1])) return false
    }
    return true
  }

  /** 第 q 格挑字、挑底色，跟 canvas 上的不一樣才畫 */
  private pick(i: number, j: number, q: number, base: number): void {
    const { SW, sv, sm, map, v, m } = this
    let sum = 0
    let lo = Infinity
    let hi = -Infinity
    let best = 0
    // 底色：最亮的那一種、多亮、有底色的取樣點是哪幾個（一位一個；蓋住一半以上的才算，邊才俐落）
    let mask = 0
    let bk = 0
    let ba = 0
    for (let s = 0; s < SN; s++) {
      const k = base + (s >> 1) * SW + (s & 1)
      const x = (v[s] = sv[k])
      const e = (m[s] = map[sm[k]])
      sum += x
      if (x < lo) lo = x
      if (x > hi) {
        hi = x
        best = s
      }
      const a = BG_A[e] * Math.min(1, x)
      if (a > ba) {
        ba = a
        bk = e
      }
    }
    if (ba > 0.06) for (let s = 0; s < SN; s++) if (BG_A[m[s]] * v[s] >= 0.5 * ba) mask |= 1 << s
    const bl = mask > 0 ? Math.max(1, Math.round(TONES * ba)) : 0
    let g = 0
    let ink = 0
    let tone = 0
    const c = this.lit[q]
    if (c > 0) {
      g = c - 32
      ink = map[this.litK[q]]
      tone = this.litV[q]
    } else if (hi > 0.04) {
      style ??= new HiStyle(SYMBOLS, glyphCovers())
      const val = sum / SN
      if (FILL[m[best]] === 0) g = 0
      else if (hi - lo <= Math.max(EDGE_T, EDGE_REL * hi)) {
        ink = m[best]
        if (FILL[ink] >= 0 && val > FULL) {
          g = FILL[ink]
          tone = TONES
        } else {
          const n = Math.min(RES, Math.trunc((val * RES) / VMAX))
          g = style.rampG[n]
          tone = Math.round(TONES * style.rampB[n])
        }
      } else {
        // 一格裡有亮有暗：挑形狀最像的字（跟 hifi.ts 描邊的格子一樣，先把對比拉開）
        const { t } = this
        const { inkCurve } = style
        let M = 0
        for (let s = 0; s < SN; s++) {
          t[s] = inkCurve[Math.min(RES, Math.max(0, Math.trunc((v[s] * RES) / VMAX)))]
          M = Math.max(M, t[s])
        }
        for (let s = 0; s < SN; s++) t[s] = M * (t[s] / M) ** CONTRAST
        g = style.match(t)
        ink = m[best]
        tone = Math.round(TONES * edgeTone(hi))
      }
      if (SOLID & (1 << ink) && mask !== 255) g = 0
      // 鐵的邊也只鋪底：手輪的握把夾在兩條框線中間，邊上再有字就擠成一團。蓋住八分之六以上的照填滿的畫
      if (ink === INK.IRON && mask !== 255) {
        let n = 0
        for (let s = mask; s > 0; s &= s - 1) n++
        g = n < 6 ? 0 : FILL[INK.IRON]
      }
    }
    if (g === 0) ink = tone = 0
    const kg = g | (ink << 7) | (tone << 12)
    const kb = (mask | (bk << 8) | (bl << 13) | (this.back[q] << 17)) + 1
    if (kg === this.drawnG[q] && kb === this.drawnB[q]) return
    this.drawnG[q] = kg
    this.drawnB[q] = kb
    const G = this.g!
    const { cw, ch } = this
    const x = i * cw
    const y = j * ch
    G.clearRect(x, y, cw, ch)
    G.globalAlpha = 1
    if (this.back[q]) {
      G.fillStyle = BACK
      G.fillRect(x, y, cw, ch)
    }
    if (mask > 0) {
      G.globalAlpha = bl / TONES
      G.fillStyle = BG[bk]
      if (mask === 255) G.fillRect(x, y, cw, ch)
      else {
        const w = cw / 2
        const n = ch / 4
        for (let s = 0; s < SN; s++) if (mask & (1 << s)) G.fillRect(x + (s & 1) * w, y + (s >> 1) * n, w, n)
      }
    }
    if (g === 0) return
    G.globalAlpha = tone / TONES
    G.drawImage(this.atlas!, g * cw, ink * ch, cw, ch, x, y, cw, ch)
  }
}
