/**
 * 精緻模式：不限制只用 16 個亮度字，看字元畫面能細到什麼程度。照搬 ../ascii_baseball 的 core/hifi.ts，
 * 只把吃的東西從打光的結果（Shaded）換成 core/field.ts 的 Field：
 *
 * - 亮度字從 16 階變成 70 階：Paul Bourke 的 70 階 ASCII 亮度表（照字型量到的墨水量重排）。
 *   幾個墨水量差不多的字各分一小段亮度，同樣亮的地方會換著用，看起來是一片細細的紋理
 * - 要細分的格子（Field.edge：取樣點差很多，例如聲納的波前、岩壁的回波、船身的輪廓）不再只從 ' - . _ | / \ 挑：
 *   2 × 4 個取樣點排成一個「形狀」，跟每個字的形狀（2 × 4 個區域各有多少墨水）比，挑最像的。做法照 Alex Harri 的
 *   〈ASCII characters are not pixels〉（2026）：字的形狀向量 + 對比加強
 * - 每一格的顏色照東西和亮度算（真彩色）；細分格子的顏色照字的墨水落在哪幾個取樣點上
 * - 點字、方塊：每格 2 × 4 個點（或小方塊），用有序抖色（Bayer）決定亮哪幾個，等於每格多 8 倍的點。
 *   這裡每一格都有真的 2 × 4 個取樣點（2D 的畫面很便宜），不用像棒球那樣拿隔壁的格子內插
 * - 雙色字：每格除了字的顏色，還有一個背景色（終端機的前景、背景色，Brogue 那種畫法）。2.5× 的時候一格只有幾個像素，
 *   黑底上的字最濃也只蓋住格子的一部分，整個畫面偏暗、漸層一顆一顆的；背景鋪上暗的那群取樣點的顏色（壓暗，字還看得出來），
 *   光錐、波前、熔岩的光就是連續的，字只負責輪廓和紋理（見 DUO_BG）
 * - 棒球的接觸陰影（兩根一樣亮的手指中間變暗）要用到深度，這裡是 2D 的，拿掉了
 *
 * 字有兩種：字型裡的字（照字面用字型畫），和自己畫的（點字、方塊：字型常常沒有，有的也對不齊格子）。
 * 每個字的形狀要在瀏覽器裡量（platform/hifi-atlas.ts 畫在字元圖集上量墨水），這裡只管挑字。
 */
import { type Field, SKIN, SN, SX, SY } from './field'
import { hash2 } from './noise'

export { SN, SX, SY }

// ── 字 ─────────────────────────────────────────────────────────────
/** 自己畫的字：實心的多邊形、圓點。座標是格子裡的比例（0～1，往右、往下）；圓點的半徑以格寬為單位 */
export interface Proc {
  polys?: number[][]
  dots?: [number, number, number][]
}

export interface GlyphSpec {
  /** 印成文字時用哪個字（除錯、匯出用） */
  ch: string
  /** 自己畫（不給就用字型畫 ch） */
  proc?: Proc
}

/** 可以印的 ASCII（空白到 ~，95 個） */
export const PRINTABLE = Array.from({ length: 95 }, (_, k) => String.fromCharCode(32 + k)).join('')

/**
 * Paul Bourke 的 70 階 ASCII 亮度表（由暗到亮；原本是白底黑字由濃到淡，這裡倒過來）。
 * 參考作品（用影像轉 ASCII 的工具）臉上那片 Zqmw、JUYX、/|() 就是這張表
 */
export const RAMP70 = " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$"

/** 框線字：細的直線、橫線、斜線、圓角（字型都有，筆畫跟一般的字差不多粗） */
export const BOX_LINES = '─│╱╲╳╭╮╯╰┌┐└┘├┤┬┴┼'

/** 點字的點在格子裡的位置（2 欄 × 4 列）；r 是點的半徑（格寬） */
const BRAILLE_X = [0.3, 0.7]
const BRAILLE_Y = [0.125, 0.375, 0.625, 0.875]
const BRAILLE_R = 0.19
/** 第 sy * 2 + sx 個取樣點 → 點字的第幾個點（U+2800 起的位元：1 4 / 2 5 / 3 6 / 7 8） */
const BRAILLE_BIT = [0, 3, 1, 4, 2, 5, 6, 7]

/** 2 × 4 的圖樣（第 s 位 = 第 s 個取樣點亮）→ 點字 */
export function brailleChar(p: number): string {
  let bits = 0
  for (let s = 0; s < SN; s++) if (p & (1 << s)) bits |= 1 << BRAILLE_BIT[s]
  return String.fromCharCode(0x2800 + bits)
}

function brailleProc(p: number): Proc {
  const dots: [number, number, number][] = []
  for (let s = 0; s < SN; s++) if (p & (1 << s)) dots.push([BRAILLE_X[s % SX], BRAILLE_Y[(s / SX) | 0], BRAILLE_R])
  return { dots }
}

/** 2 × 4 的小方塊（Unicode 16 的 octant；字型大多還沒有，自己畫） */
function octantProc(p: number): Proc {
  const polys: number[][] = []
  for (let s = 0; s < SN; s++) {
    if (!(p & (1 << s))) continue
    const x0 = (s % SX) / SX
    const y0 = ((s / SX) | 0) / SY
    const x1 = x0 + 1 / SX
    const y1 = y0 + 1 / SY
    polys.push([x0, y0, x1, y0, x1, y1, x0, y1])
  }
  return { polys }
}

const rect = (x0: number, y0: number, x1: number, y1: number): Proc => ({ polys: [[x0, y0, x1, y0, x1, y1, x0, y1]] })

/** 貼著格子邊緣的細線（▔ ▁ ▏ ▕）：輪廓剛好在格子邊上的時候，比 _ - | 準 */
const EDGE_BARS: [string, Proc][] = [
  ['▔', rect(0, 0, 1, 0.125)],
  ['▁', rect(0, 0.875, 1, 1)],
  ['▏', rect(0, 0, 0.18, 1)],
  ['▕', rect(0.82, 0, 1, 1)],
]

/** 所有的字（第 0 個是空白）。名字（key）：字型的字、點字就是那個字本身，方塊是 'oct' + 圖樣 */
export const GLYPHS: GlyphSpec[] = []
export const GLYPH_INDEX = new Map<string, number>()
const addGlyph = (key: string, g: GlyphSpec): void => {
  if (GLYPH_INDEX.has(key)) return
  GLYPH_INDEX.set(key, GLYPHS.length)
  GLYPHS.push(g)
}
for (const c of PRINTABLE) addGlyph(c, { ch: c })
for (const c of BOX_LINES) addGlyph(c, { ch: c })
addGlyph('·', { ch: '·' })
for (const [c, proc] of EDGE_BARS) addGlyph(c, { ch: c, proc })
for (let p = 1; p < 256; p++) addGlyph(brailleChar(p), { ch: brailleChar(p), proc: brailleProc(p) })
for (let p = 1; p < 256; p++) addGlyph(`oct${p}`, { ch: p === 255 ? '█' : brailleChar(p), proc: octantProc(p) })

// ── 海怪用的字 ─────────────────────────────────────────────────────
/** 圓點（千眼）：一格上下兩個圓點，各 7 種大小（第 0 種是沒有；像網點印刷、LED 看板） */
const HALF_R = [0, 0.13, 0.2, 0.27, 0.34, 0.41, 0.48]
/** 圓點有幾種大小；上面第 a 種、下面第 b 種是第 DOTS0 + a * DOTS + b 個字（兩個都沒有的是空白，不在表上；GPU 版也用） */
export const DOTS = HALF_R.length
export const DOTS0 = GLYPHS.length - 1
/** 圓點的面積跟亮度成正比；亮度乘 DOT_GAIN 再換成大小 */
export const DOT_GAIN = 1.15
export const DOT_ROUND = 0.35
const dotSize = (v: number): number => Math.min(DOTS - 1, Math.trunc(Math.sqrt(Math.min(1, v * DOT_GAIN)) * (DOTS - 1) + DOT_ROUND))
const halfKey = (a: number, b: number): string => `half${a}-${b}`
for (let a = 0; a < HALF_R.length; a++) for (let b = 0; b < HALF_R.length; b++) {
  if (a + b === 0) continue
  const dots: [number, number, number][] = []
  if (a > 0) dots.push([0.5, 0.25, HALF_R[a]])
  if (b > 0) dots.push([0.5, 0.75, HALF_R[b]])
  addGlyph(halfKey(a, b), { ch: a + b > 7 ? '8' : a + b > 3 ? ':' : '.', proc: { dots } })
}

/**
 * 異文（造型預覽用，beast.ts）：自己畫的外星文字。一個字 = 一根主幹（直的、彎的、圓圈、鉤子…）+ 一兩個小東西（點、小圈、橫槓、叉子、尾巴），
 * 筆畫跟 ASCII 差不多粗，擺在一起才像真的文字。座標是正方形的（寬 1、高 2），存的時候高除以 2
 */
function runeProc(n: number): Proc {
  const polys: number[][] = []
  const dots: [number, number, number][] = []
  const line = (x0: number, y0: number, x1: number, y1: number, w = 0.14): void => {
    const L = Math.hypot(x1 - x0, y1 - y0) || 1
    const nx = (-(y1 - y0) / L) * (w / 2)
    const ny = ((x1 - x0) / L) * (w / 2)
    polys.push([x0 + nx, (y0 + ny) / 2, x1 + nx, (y1 + ny) / 2, x1 - nx, (y1 - ny) / 2, x0 - nx, (y0 - ny) / 2])
  }
  const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, w = 0.14): void => {
    const m = Math.max(3, Math.ceil(Math.abs(a1 - a0) / 0.5))
    for (let k = 0; k < m; k++) {
      const a = a0 + ((a1 - a0) * k) / m
      const c = a0 + ((a1 - a0) * (k + 1)) / m
      line(cx + rx * Math.cos(a), cy + ry * Math.sin(a), cx + rx * Math.cos(c), cy + ry * Math.sin(c), w)
    }
  }
  const dot = (x: number, y: number, r = 0.11): void => void dots.push([x, y / 2, r])
  const P = Math.PI
  if (n < 10) {
    // 小的：暗的地方、邊緣
    ;[() => dot(0.5, 1, 0.09), () => dot(0.3, 0.5, 0.1), () => dot(0.7, 1.5, 0.1), () => (dot(0.35, 0.8, 0.09), dot(0.65, 1.2, 0.09)),
      () => arc(0.5, 1, 0.16, 0.16, 0, 2 * P, 0.1), () => arc(0.4, 0.6, 0.2, 0.25, -P / 2, P / 2, 0.11), () => line(0.35, 1.2, 0.65, 1.5, 0.12),
      () => arc(0.5, 1.55, 0.24, 0.2, P, 2 * P, 0.11), () => line(0.5, 0.2, 0.5, 0.6, 0.12), () => (dot(0.5, 0.4, 0.09), dot(0.5, 1.6, 0.09))][n]()
    return { polys, dots }
  }
  if (n >= 50) {
    // 濃的：亮的地方
    const k = n - 50
    ;[() => (arc(0.5, 1, 0.3, 0.62, 0, 2 * P, 0.24), dot(0.5, 1, 0.13)), () => (line(0.28, 0.25, 0.28, 1.75, 0.24), arc(0.42, 0.75, 0.36, 0.42, -P / 2, P / 2, 0.22), dot(0.68, 1.6, 0.17)),
      () => (arc(0.5, 0.62, 0.3, 0.36, 0, 2 * P, 0.22), line(0.5, 0.95, 0.5, 1.85, 0.24), line(0.18, 1.42, 0.82, 1.42, 0.2)),
      () => (line(0.2, 0.3, 0.8, 1.7, 0.24), line(0.8, 0.3, 0.2, 1.7, 0.24), dot(0.5, 0.28, 0.13), dot(0.5, 1.72, 0.13)),
      () => (arc(0.5, 1, 0.34, 0.74, P * 0.15, P * 1.85, 0.22), line(0.4, 1, 0.9, 1, 0.24), dot(0.5, 0.62, 0.12)),
      () => (line(0.24, 0.2, 0.24, 1.8, 0.2), line(0.76, 0.2, 0.76, 1.8, 0.2), arc(0.5, 1, 0.2, 0.3, 0, 2 * P, 0.2))][k % 6]()
    return { polys, dots }
  }
  const s = (n - 10) % 8
  const o = Math.floor((n - 10) / 8)
  // 主幹：每一種都帶著圈、叉、鉤，不要單獨一條弧（那樣看起來就是一般的括號）
  ;[
    () => (line(0.5, 0.62, 0.5, 1.8), arc(0.5, 0.42, 0.2, 0.22, 0, 2 * P, 0.12)),
    () => (arc(0.62, 0.72, 0.34, 0.5, P * 0.45, P * 1.5), line(0.5, 1.2, 0.86, 1.8), dot(0.62, 0.72, 0.1)),
    () => (line(0.5, 1, 0.14, 0.3), line(0.5, 1, 0.86, 0.3), line(0.5, 1, 0.5, 1.8)),
    () => (arc(0.5, 0.56, 0.3, 0.3, 0, P), arc(0.5, 1.5, 0.3, 0.3, P, 2 * P), line(0.5, 0.86, 0.5, 1.2)),
    () => (arc(0.5, 1, 0.33, 0.42, 0, 2 * P), dot(0.5, 1, 0.1)),
    () => (line(0.22, 0.3, 0.22, 1.35), arc(0.5, 1.35, 0.28, 0.34, 0, P), line(0.78, 1.35, 0.78, 0.95)),
    () => (line(0.16, 0.55, 0.84, 0.85), line(0.84, 0.85, 0.16, 1.2), line(0.16, 1.2, 0.84, 1.5)),
    () => (line(0.5, 0.2, 0.5, 1.8), arc(0.5, 1, 0.34, 0.24, 0, 2 * P, 0.11)),
  ][s]()
  // 小東西
  ;[
    () => dot(0.8, 0.2, 0.1),
    () => (dot(0.14, 1.72, 0.09), dot(0.86, 1.72, 0.09)),
    () => line(0.12, 1.84, 0.88, 1.84, 0.12),
    () => (line(0.14, 0.14, 0.44, 0.14, 0.11), line(0.56, 0.14, 0.86, 0.14, 0.11)),
    () => (dot(0.12, 1, 0.08), dot(0.88, 1, 0.08), dot(0.5, 0.1, 0.08)),
  ][o]()
  return { polys, dots }
}
export const RUNES = 56
for (let n = 0; n < RUNES; n++) addGlyph(`rune${n}`, { ch: String.fromCharCode(0x16a0 + n), proc: runeProc(n) })

const idx = (key: string): number => {
  const k = GLYPH_INDEX.get(key)
  if (k === undefined) throw new Error(`沒有這個字：${key}`)
  return k
}

/** 字碼 → 第幾個字（紋理的針腳、小點、疊上去的字這種指定的字） */
export function glyphOfCode(code: number): number {
  return GLYPH_INDEX.get(String.fromCharCode(code)) ?? -1
}

// ── 畫質的選項 ──────────────────────────────────────────────────────
export type HiKey = 'ascii' | 'duo' | 'ext' | 'braille' | 'octant'

export interface Preset {
  key: HiKey
  name: string
  /**
   * shape：整格一樣的地方照亮度挑（fill），描邊的格子用形狀比（shape）；
   * pattern：每一格都是 2 × 4 個點（點字、方塊），亮哪幾個照抖色；
   * duo：雙色字，整格一樣的地方跟 shape 一樣，描邊的格子分成亮、暗兩群（亮的是字、暗的是背景），字照亮的是哪幾個查表
   */
  kind: 'shape' | 'pattern' | 'duo'
  /** 亮度字（由暗到亮，第一個是空白） */
  fill: string[]
  /** 描邊的格子可以用哪些字（亮度字會自動加進來） */
  shape: string[]
  /** pattern：第 p 個圖樣 → 字 */
  pattern?: (p: number) => string
}

const BRAILLE_SMALL: string[] = [] // 一兩個點的點字：暗的地方、細的東西
for (let p = 1; p < 256; p++) {
  let n = 0
  for (let s = 0; s < SN; s++) if (p & (1 << s)) n++
  if (n <= 2) BRAILLE_SMALL.push(brailleChar(p))
}

export const PRESETS: Preset[] = [
  { key: 'ascii', name: 'ASCII 70 階', kind: 'shape', fill: Array.from(RAMP70), shape: Array.from(PRINTABLE) },
  { key: 'duo', name: '雙色字', kind: 'duo', fill: Array.from(RAMP70), shape: Array.from(PRINTABLE) },
  {
    key: 'ext',
    name: '擴充字元',
    kind: 'shape',
    fill: Array.from(RAMP70),
    shape: [...PRINTABLE, ...BOX_LINES, '·', ...EDGE_BARS.map(([c]) => c), ...BRAILLE_SMALL],
  },
  { key: 'braille', name: '點字', kind: 'pattern', fill: [' '], shape: [], pattern: brailleChar },
  { key: 'octant', name: '方塊', kind: 'pattern', fill: [' '], shape: [], pattern: (p) => `oct${p}` },
]

export function presetByKey(key: string): Preset | undefined {
  return PRESETS.find((p) => p.key === key)
}

// ── 量出來的形狀 ─────────────────────────────────────────────────────
/**
 * 每個字（照 GLYPHS 的順序）在 2 × 4 個區域各被墨水蓋住幾成（0～1）。在瀏覽器裡畫在圖集上量（platform/hifi-atlas.ts），
 * 自己畫的字也可以用 procCover() 直接算（測試用）
 */
export type Covers = Float32Array

/** 自己畫的字直接算形狀（每個區域取 n × n 個點，看有幾個落在多邊形、圓點裡） */
export function procCover(proc: Proc, out: Float32Array = new Float32Array(SN), n = 12): Float32Array {
  out.fill(0)
  const aspect = 2 // 格子 1 : 2（圓點的半徑以格寬為單位）
  for (let s = 0; s < SN; s++) {
    const ax = (s % SX) / SX
    const ay = ((s / SX) | 0) / SY
    let hit = 0
    for (let b = 0; b < n; b++) {
      for (let a = 0; a < n; a++) {
        const x = ax + (a + 0.5) / (n * SX)
        const y = ay + (b + 0.5) / (n * SY)
        let on = false
        for (const [cx, cy, r] of proc.dots ?? []) {
          const dx = x - cx
          const dy = (y - cy) * aspect
          if (dx * dx + dy * dy <= r * r) on = true
        }
        for (const poly of proc.polys ?? []) if (!on && inside(poly, x, y)) on = true
        if (on) hit++
      }
    }
    out[s] = hit / (n * n)
  }
  return out
}

function inside(poly: number[], x: number, y: number): boolean {
  let c = false
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i]
    const yi = poly[i + 1]
    const xj = poly[j]
    const yj = poly[j + 1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}

// ── 一格畫面 ────────────────────────────────────────────────────────
/** 精緻模式的一格畫面：每格畫哪個字（GLYPHS 的第幾個）、什麼顏色（已經乘上亮度）、發多少光（光暈） */
export class HiFrame {
  glyph: Uint16Array
  rgb: Uint8Array
  mat: Uint8Array
  /** 每格發出多少光（字的墨水量 × 亮度；最濃的亮度字全亮 = 1） */
  light: Float32Array
  /** 雙色字：每格的背景色（RGB）；bgOn = false 的畫質不用（背景是黑的） */
  bg: Uint8Array
  bgOn = false

  readonly W: number
  readonly H: number

  constructor(W: number, H: number) {
    this.W = W
    this.H = H
    this.glyph = new Uint16Array(W * H)
    this.rgb = new Uint8Array(W * H * 3)
    this.mat = new Uint8Array(W * H)
    this.light = new Float32Array(W * H)
    this.bg = new Uint8Array(W * H * 3)
  }

  /** 每一列的文字（除錯用） */
  lines(): string[] {
    const out: string[] = []
    for (let j = 0; j < this.H; j++) {
      let s = ''
      for (let i = 0; i < this.W; i++) s += GLYPHS[this.glyph[j * this.W + i]].ch
      out.push(s)
    }
    return out
  }
}

/** 把文字疊在第 j 列、第 i 格開始的地方（STRIKE! 大字）。空白蓋成黑底 */
export function putHi(f: HiFrame, j: number, i: number, text: string, rgb: readonly [number, number, number], mat: number): void {
  if (j < 0 || j >= f.H) return
  for (let k = 0; k < text.length; k++, i++) {
    if (i < 0 || i >= f.W) continue
    const q = j * f.W + i
    const g = glyphOfCode(text.charCodeAt(k))
    f.glyph[q] = g > 0 ? g : 0
    f.rgb[3 * q] = rgb[0]
    f.rgb[3 * q + 1] = rgb[1]
    f.rgb[3 * q + 2] = rgb[2]
    f.mat[q] = mat
    f.light[q] = g > 0 ? 1 : 0
  }
}

/** 彩色（照東西上色）、灰階、單色（跟原本的三種一樣） */
export type HiLook = 'color' | 'gray' | 'mono'

// 亮度 → 第幾階：跟 grid.ts 的灰階一樣，查表
export const RES = 1024
export const VMAX = 1.25
/** 墨水量差不到這麼多（最濃 = 1）就維持原本的順序（跟 platform/calibrate.ts 的 INK_TOL 一樣） */
const INK_TOL = 0.03
/** 形狀比對的對比加強（Alex Harri 的 global contrast）：取樣點除以最亮的那個、取這個次方、再乘回去 */
export const CONTRAST = 1.8
/**
 * 描邊的字的亮度（跟原本描邊的字一樣：照這格的亮度，暗的也不會太暗）。
 * 只是很淡的東西（快褪掉的回波）要跟著一起淡掉：亮度 0.2 以下照比例變暗，不然回波褪到最後會停在半亮、然後突然消失
 */
export const edgeTone = (v: number): number => {
  const e = 0.35 + 0.65 * Math.min(1, v) ** 0.55
  return v < 0.2 ? (e * Math.max(0, v)) / 0.2 : e
}
// 4 × 4 的 Bayer 抖色（點字、方塊）
export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
/** 點字、方塊：亮度乘這個再跟抖色的門檻比（點字的點很小，亮一點才看得出形狀） */
export const PATTERN_GAIN = 1.15
/**
 * 雙色字的背景：暗的那群取樣點的平均亮度乘 DUO_BG，最亮 DUO_BG_MAX（字的亮度最多 1）。
 * 背景太亮的話字就看不出來了，變成一格一格的色塊；壓暗一點保留「字在發光」的感覺
 */
export const DUO_BG = 0.4
export const DUO_BG_MAX = 0.4
/** 雙色字查表的時候，亮的那幾個區域要多少墨水（最濃的亮度字整格平均 = 1）：太小會挑到細細的字，太大全部變成 @ */
export const DUO_INK = 1

/**
 * 一種畫質（選好的字、量好的形狀）。比對的結果會記下來（同樣的形狀不用再比一次），換畫質、換字型才重建。
 * 下面幾張表 GPU 版（platform/gpu/）也上傳成貼圖，在 shader 裡照一樣的方法挑字
 */
export class HiStyle {
  readonly preset: Preset
  // 亮度字：第 m 級亮度畫哪個字、乘多少亮度
  readonly rampG: Uint16Array
  readonly rampB: Float32Array
  readonly firstInk: number = 0 // 最淡的那個字（實心的東西再暗也畫這個）
  readonly inkOf: Float32Array // 每個字的墨水量（最濃的亮度字 = 1）
  // 形狀比對
  readonly shapeG: Uint16Array
  readonly shapeD: Float32Array // 每個字 SN 個區域的墨水量（最濃的亮度字整格平均 = 1）
  private cache = new Map<number, number>()
  readonly inkCurve: Float32Array // 亮度 → 整格一樣的話該有多少墨水（照亮度字的表）
  readonly pat: Uint16Array | null = null
  // 每格的暫存
  private t = new Float32Array(SN)
  private v = new Float32Array(SN)
  private m = new Uint8Array(SN)

  /** covers：每個字的形狀（GLYPHS.length × SN）；量不到（瀏覽器的字型沒這個字）就是全 0 */
  constructor(preset: Preset, covers: Covers) {
    this.preset = preset
    const N = GLYPHS.length
    const inkRaw = new Float32Array(N)
    for (let g = 0; g < N; g++) {
      let s = 0
      for (let k = 0; k < SN; k++) s += covers[g * SN + k]
      inkRaw[g] = s / SN
    }
    // 亮度字：照量到的墨水量排（只換差很多的），最濃的 = 1
    const fill = preset.fill.map(idx)
    const top = Math.max(...fill.map((g) => inkRaw[g])) || 1
    const order = fill.map((_, k) => k)
    for (let swapped = true; swapped;) {
      swapped = false
      for (let k = 1; k + 1 < order.length; k++) {
        if (inkRaw[fill[order[k]]] > inkRaw[fill[order[k + 1]]] + INK_TOL * top) {
          ;[order[k], order[k + 1]] = [order[k + 1], order[k]]
          swapped = true
        }
      }
    }
    const ramp = order.map((k) => fill[k])
    const ink = ramp.map((g) => inkRaw[g] / top)
    this.inkOf = new Float32Array(N)
    for (let g = 0; g < N; g++) this.inkOf[g] = inkRaw[g] / top
    this.rampG = new Uint16Array(RES + 1)
    this.rampB = new Float32Array(RES + 1)
    this.inkCurve = new Float32Array(RES + 1)
    const last = ramp.length - 1
    this.firstInk = ramp[Math.min(1, last)]
    for (let m = 0; m <= RES; m++) {
      const v = (m / RES) * VMAX
      const k = Math.min(last, Math.trunc(v * last + 0.5))
      const f = Math.min(last, Math.max(0, v * last))
      const i = Math.trunc(f)
      const inkI = i >= last ? ink[last] : ink[i] + (ink[i + 1] - ink[i]) * (f - i)
      let want = inkI * (0.42 + 0.58 * Math.min(1, v) ** 0.55)
      if (v > 1) want *= 1 + 0.6 * (v - 1)
      this.rampG[m] = ramp[k]
      this.rampB[m] = ink[k] > 0 ? Math.max(0.18, Math.min(1, want / ink[k])) : 0
      this.inkCurve[m] = inkI
    }
    // 形狀比對的字：亮度字 + 這種畫質另外給的字（量不到形狀的不要）
    const shape = [...new Set([...ramp, ...preset.shape.map(idx)])].filter((g) => g === 0 || inkRaw[g] > 0)
    this.shapeG = Uint16Array.from(shape)
    this.shapeD = new Float32Array(shape.length * SN)
    shape.forEach((g, k) => {
      for (let s = 0; s < SN; s++) this.shapeD[k * SN + s] = covers[g * SN + s] / top
    })
    this.altTables(covers)
    if (preset.pattern) {
      this.pat = new Uint16Array(256)
      for (let p = 1; p < 256; p++) this.pat[p] = idx(preset.pattern(p))
    }
    if (preset.kind === 'duo') {
      // 雙色字：8 個取樣點哪幾個亮（第 s 位）→ 墨水落在那幾個區域、其他區域沒有墨水的字（空白不算）。
      // 先算好 256 種，每一格只要查表（比 ASCII 70 階每個描邊格子跟 95 個字比還省）
      this.pat = new Uint16Array(256)
      for (let p = 1; p < 256; p++) {
        let best = -1
        let bd = Infinity
        for (let k = 0; k < this.shapeG.length; k++) {
          if (this.shapeG[k] === 0) continue
          let d = 0
          for (let s = 0; s < SN; s++) {
            const e = ((p >> s) & 1 ? DUO_INK : 0) - this.shapeD[k * SN + s]
            d += e * e
          }
          if (d < bd) {
            bd = d
            best = k
          }
        }
        this.pat[p] = best < 0 ? 0 : this.shapeG[best]
      }
    }
  }

  // ── 海怪那幾格的另一種畫風（Field.alt；圓點以外的只有造型預覽在用） ──
  /** 點字、方塊：圖樣 → 字 */
  private readonly altPat: Uint16Array[] = []
  /** 異文：照量到的墨水量由淡到濃排好的字 */
  private readonly altRune = new Uint16Array(RUNES)

  private altTables(covers: Covers): void {
    for (const key of [brailleChar, (p: number) => `oct${p}`]) {
      const t = new Uint16Array(256)
      for (let p = 1; p < 256; p++) t[p] = idx(key(p))
      this.altPat.push(t)
    }
    const ink = (g: number): number => {
      let s = 0
      for (let k = 0; k < SN; k++) s += covers[g * SN + k]
      return s
    }
    const g = Array.from({ length: RUNES }, (_, k) => idx(`rune${k}`)).sort((a, b) => ink(a) - ink(b))
    this.altRune.set(g)
  }

  /** 第 (i, j) 格用畫風 skin 畫：顏色照亮度的平方平均（亮的那幾個取樣點決定）。圓點的公式 glsl.ts 的 CELL_FRAG 也有一份 */
  private paintAlt(f: Field, pal: Uint8Array, skin: number, i: number, j: number, q: number, set: (q: number, g: number, mt: number, r: number, gg: number, b: number, k: number) => void): void {
    const { SW, sv, sm } = f
    const base = j * SY * SW + i * SX
    const mt = f.mat[q] & 0x7f
    let r = 0
    let g = 0
    let b = 0
    let ws = 0
    let vm = 0
    let top = 0
    let bot = 0
    for (let s = 0; s < SN; s++) {
      const k = base + (s >> 1) * SW + (s & 1)
      const v = Math.max(0, sv[k])
      const w = v * v + 1e-6
      const ms = sm[k] & 0x7f
      r += w * pal[3 * ms]
      g += w * pal[3 * ms + 1]
      b += w * pal[3 * ms + 2]
      ws += w
      vm = Math.max(vm, v)
      if (s < 4) top += v / 4
      else bot += v / 4
    }
    r /= ws
    g /= ws
    b /= ws
    if (skin === SKIN.HALFTONE) {
      const c = dotSize(top) * DOTS + dotSize(bot)
      set(q, c === 0 ? 0 : DOTS0 + c, mt, r, g, b, c === 0 ? 0 : 0.42 + 0.58 * Math.min(1, vm) ** 0.6)
      return
    }
    if (skin === SKIN.RUNES) {
      // 異文：照亮度挑差不多濃的字，每一格各自慢慢換字（像在唸什麼）
      const v = 0.5 * (vm + (top + bot) / 2)
      if (v < 0.035) return set(q, 0, mt, 0, 0, 0, 0)
      const h = hash2(i, j, 911)
      const slot = Math.floor(f.altT * (0.35 + 0.9 * h) + 17 * h)
      const c = Math.min(1, v) ** 0.8 * (RUNES - 1) + (hash2(i + 977 * slot, j, 912) - 0.5) * 11
      set(q, this.altRune[Math.max(0, Math.min(RUNES - 1, Math.round(c)))], mt, r, g, b, edgeTone(Math.min(1.1, v * 1.25)))
      return
    }
    // 點字、方塊：每個取樣點一個點，亮哪幾個照抖色
    let p = 0
    let vs = 0
    let on = 0
    for (let s = 0; s < SN; s++) {
      const v = sv[base + (s >> 1) * SW + (s & 1)]
      const thr = (BAYER[((4 * j + (s >> 1)) & 3) * 4 + ((2 * i + (s & 1)) & 3)] + 0.5) / 16
      if (Math.min(1, v * PATTERN_GAIN) <= thr) continue
      p |= 1 << s
      vs += v
      on++
    }
    set(q, p === 0 ? 0 : this.altPat[skin === SKIN.BLOCKS ? 1 : 0][p], mt, r, g, b, p === 0 ? 0 : 0.45 + 0.55 * Math.min(1, vs / on) ** 0.6)
  }

  /** 亮度 v 的格子要畫的亮度字（GLYPHS 的第幾個） */
  rampGlyph(v: number): number {
    return this.rampG[Math.min(RES, Math.max(0, Math.trunc((v * RES) / VMAX)))]
  }

  /** 形狀 t（SN 個區域該有多少墨水）最像哪個字（GLYPHS 的第幾個） */
  match(t: Float32Array): number {
    return this.shapeG[this.nearest(t)]
  }

  /** 形狀 t 最像形狀比對的第幾個字（shapeG 的第幾個）。t 量化成每個區域 32 階記下來，同樣的形狀不用再比 */
  private nearest(t: Float32Array): number {
    let key = 0
    for (let s = 0; s < SN; s++) key = key * 32 + Math.min(31, Math.max(0, Math.trunc(t[s] * 32)))
    const hit = this.cache.get(key)
    if (hit !== undefined) return hit
    const { shapeG, shapeD } = this
    let best = 0
    let bd = Infinity
    for (let k = 0, n = shapeG.length; k < n; k++) {
      let d = 0
      const o = k * SN
      for (let s = 0; s < SN; s++) {
        const e = t[s] - shapeD[o + s]
        d += e * e
      }
      if (d < bd) {
        bd = d
        best = k
      }
    }
    if (this.cache.size > 200000) this.cache.clear()
    this.cache.set(key, best)
    return best
  }

  /** 亮度 v 的地方，整格一樣的話該有多少墨水（照亮度字的表；最濃的亮度字 = 1） */
  private inkAt(v: number): number {
    return this.inkCurve[Math.min(RES, Math.max(0, Math.trunc((v * RES) / VMAX)))]
  }


  /**
   * 把 Field 換成字、上色。pal：每種東西的顏色（MAT 順序，RGB）
   */
  paint(f: Field, pal: Uint8Array, look: HiLook, out: HiFrame): void {
    const { W, H, SW, sv, sm, val, mat, glyph, solid, edge, alt } = f
    const { rampG, rampB, inkOf, t, v, m } = this
    const pattern = this.preset.kind === 'pattern'
    const duo = this.preset.kind === 'duo'
    out.bgOn = duo
    const gray = look === 'gray'
    const mono = look === 'mono'
    const obg = out.bg
    const og = out.glyph
    const orgb = out.rgb
    const om = out.mat
    const ol = out.light
    const sc = RES / VMAX
    const set = (q: number, g: number, mt: number, r: number, gg: number, b: number, k: number): void => {
      og[q] = g
      om[q] = mt
      if (mono) {
        orgb[3 * q] = orgb[3 * q + 1] = orgb[3 * q + 2] = 229
        k = 0.9
      } else if (gray) {
        orgb[3 * q] = orgb[3 * q + 1] = orgb[3 * q + 2] = Math.min(255, 255 * k)
      } else {
        orgb[3 * q] = Math.min(255, r * k)
        orgb[3 * q + 1] = Math.min(255, gg * k)
        orgb[3 * q + 2] = Math.min(255, b * k)
      }
      ol[q] = Math.min(1.5, inkOf[g] * k)
    }
    for (let j = 0, q = 0; j < H; j++) {
      for (let i = 0; i < W; i++, q++) {
        if (alt !== null && alt[q] !== 0) {
          if (duo) obg[3 * q] = obg[3 * q + 1] = obg[3 * q + 2] = 0
          this.paintAlt(f, pal, alt[q], i, j, q, set)
          continue
        }
        const base = j * SY * SW + i * SX
        const mt = mat[q] & 0x7f
        const pr = pal[3 * mt]
        const pg = pal[3 * mt + 1]
        const pb = pal[3 * mt + 2]
        const vq = val[q]
        if (duo) {
          // 雙色字（GPU 版是 glsl.ts 的 cell，公式要一樣）：背景是暗的那群取樣點，字是亮的那群
          let p = 0 // 亮的是哪幾個取樣點
          let hi = 0
          let n = 0
          let vs = 0
          let r = 0
          let gg = 0
          let b = 0
          let bk = 0 // 背景的亮度（壓到 DUO_BG 倍、最多 DUO_BG_MAX）
          let br = pr // 背景的顏色（跟字一樣是 0～255 的調色盤）
          let bgc = pg
          let bb = pb
          if (!edge[q]) {
            // 整格差不多一樣：整格都是背景，顏色跟字一樣（最亮的取樣點的），亮度照平均（不用一個一個取樣點看，大部分的格子是這種）
            bk = Math.min(DUO_BG_MAX, DUO_BG * Math.max(0, vq))
          } else {
            // 細分的格子：照最亮、最暗的中間切成亮、暗兩群
            let lo = Infinity
            hi = -Infinity
            for (let s = 0; s < SN; s++) {
              const x = sv[base + (s >> 1) * SW + (s & 1)]
              if (x < lo) lo = x
              if (x > hi) hi = x
            }
            const th = 0.5 * (lo + hi)
            let dv = 0
            let dn = 0
            let dr = 0
            let dg = 0
            let db = 0
            for (let s = 0; s < SN; s++) {
              const k = base + (s >> 1) * SW + (s & 1)
              const x = sv[k]
              const ms = sm[k] & 0x7f
              if (x > th) {
                p |= 1 << s
                n++
                vs += x
                r += pal[3 * ms]
                gg += pal[3 * ms + 1]
                b += pal[3 * ms + 2]
              } else {
                // 背景的顏色是暗的那群照亮度加權的平均（亮的取樣點顏色比較準）
                const xv = Math.max(0, x)
                dv += xv
                dn++
                dr += pal[3 * ms] * xv
                dg += pal[3 * ms + 1] * xv
                db += pal[3 * ms + 2] * xv
              }
            }
            bk = Math.min(DUO_BG_MAX, (DUO_BG * dv) / dn)
            if (dv > 0) {
              br = dr / dv
              bgc = dg / dv
              bb = db / dv
            } else br = bgc = bb = 0
          }
          if (mono || gray) obg[3 * q] = obg[3 * q + 1] = obg[3 * q + 2] = (mono ? 229 : 255) * bk
          else {
            obg[3 * q] = Math.min(255, br * bk)
            obg[3 * q + 1] = Math.min(255, bgc * bk)
            obg[3 * q + 2] = Math.min(255, bb * bk)
          }
          // 指定的字（泡泡、魚）跟 ASCII 70 階一樣
          const fixed = glyph[q]
          if (fixed) {
            const g = glyphOfCode(fixed)
            if (g > 0) {
              if (!edge[q]) {
                for (let s = 0; s < SN; s++) hi = Math.max(hi, sv[base + (s >> 1) * SW + (s & 1)])
              }
              set(q, g, mt, pr, pg, pb, edgeTone(Math.max(vq, Math.max(0, hi) * 0.8)))
              continue
            }
          }
          // 亮的那群：哪幾個取樣點亮 → 查表挑字（墨水落在那幾個區域），顏色、亮度是那幾個的平均
          if (p !== 0) {
            set(q, this.pat![p], mt, r / n, gg / n, b / n, edgeTone(vs / n))
            continue
          }
          // 整格差不多一樣（或亮、暗分不出來）：照亮度挑，跟 ASCII 70 階一樣，下面鋪著背景
          const mm = Math.min(RES, Math.max(0, Math.trunc(vq * sc)))
          let g = rampG[mm]
          let k = rampB[mm]
          if (g === 0 && solid[q] && vq > 0) {
            g = this.firstInk
            k = 0.3
          }
          set(q, g, mt, pr, pg, pb, k)
          continue
        }
        // 指定的字（泡泡、魚）照原本的畫，亮度照格子裡最亮的取樣點
        const fixed = glyph[q]
        if (fixed && !pattern) {
          const g = glyphOfCode(fixed)
          if (g > 0) {
            let hi = 0
            for (let s = 0; s < SN; s++) {
              const x = sv[base + (s >> 1) * SW + (s & 1)]
              if (x > hi) hi = x
            }
            set(q, g, mt, pr, pg, pb, edgeTone(Math.max(vq, hi * 0.8)))
            continue
          }
        }
        if (pattern) {
          // 每一格 2 × 4 個點，亮哪幾個照抖色
          let p = 0
          let on = 0
          let vs = 0
          let r = 0
          let gg = 0
          let b = 0
          for (let s = 0; s < SN; s++) {
            const k = base + (s >> 1) * SW + (s & 1)
            const vv = sv[k]
            const x = 2 * i + (s % SX)
            const y = 4 * j + ((s / SX) | 0)
            const thr = (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16
            if (Math.min(1, vv * PATTERN_GAIN) <= thr) continue
            p |= 1 << s
            on++
            vs += vv
            const ms = sm[k] & 0x7f
            r += pal[3 * ms]
            gg += pal[3 * ms + 1]
            b += pal[3 * ms + 2]
          }
          if (p === 0) {
            if (solid[q] && vq > 0) {
              // 實心的東西再暗也畫一個點（最亮的那個取樣點）
              let bs = 0
              let bv = -1
              for (let s = 0; s < SN; s++) {
                const vv = sv[base + (s >> 1) * SW + (s & 1)]
                if (vv > bv) {
                  bv = vv
                  bs = s
                }
              }
              set(q, this.pat![1 << bs], mt, pr, pg, pb, 0.3)
            } else set(q, 0, mt, 0, 0, 0, 0)
            continue
          }
          const vm = vs / on
          set(q, this.pat![p], mt, r / on, gg / on, b / on, 0.45 + 0.55 * Math.min(1, vm) ** 0.6)
          continue
        }
        if (!edge[q]) {
          // 整格差不多一樣：照亮度挑
          const mm = Math.min(RES, Math.max(0, Math.trunc(vq * sc)))
          let g = rampG[mm]
          let k = rampB[mm]
          if (g === 0 && solid[q] && vq > 0) {
            g = this.firstInk
            k = 0.3
          }
          set(q, g, mt, pr, pg, pb, k)
          continue
        }
        // 細分的格子：2 × 4 個取樣點排成的形狀 → 最像的字
        let M = 0
        for (let s = 0; s < SN; s++) {
          const k = base + (s >> 1) * SW + (s & 1)
          v[s] = sv[k]
          m[s] = sm[k] & 0x7f
          t[s] = this.inkAt(v[s])
          if (t[s] > M) M = t[s]
        }
        if (M <= 0) {
          set(q, 0, mt, 0, 0, 0, 0)
          continue
        }
        for (let s = 0; s < SN; s++) t[s] = M * (t[s] / M) ** CONTRAST
        const k = this.nearest(t)
        const g = this.shapeG[k]
        if (g === 0) {
          if (solid[q] && vq > 0) set(q, this.firstInk, mt, pr, pg, pb, 0.3)
          else set(q, 0, mt, 0, 0, 0, 0)
          continue
        }
        // 顏色、亮度：字的墨水落在哪幾個取樣點，就用那幾個的；材質（光暈的顏色）是墨水最多、最亮的那個取樣點的
        const d0 = k * SN
        let ws = 0
        let vs = 0
        let r = 0
        let gg = 0
        let b = 0
        let best = 0
        let bw = -1
        for (let s = 0; s < SN; s++) {
          const w = this.shapeD[d0 + s] + 1e-3
          ws += w
          vs += w * v[s]
          const ms = m[s]
          r += w * pal[3 * ms]
          gg += w * pal[3 * ms + 1]
          b += w * pal[3 * ms + 2]
          if (w * v[s] > bw) {
            bw = w * v[s]
            best = s
          }
        }
        set(q, g, m[best], r / ws, gg / ws, b / ws, edgeTone(vs / ws))
      }
    }
  }
}
