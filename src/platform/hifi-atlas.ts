/**
 * 精緻模式（core/hifi.ts）的字元圖集：所有的字畫成白色，一列 COLS 個排成一張圖（WebGL 照字的編號取一格）。
 *
 * - 字型的字照 AsciiScreen 的放法畫（字寬 = 格寬、一行字上下置中），筆畫才跟原本的畫面一樣
 * - 點字、方塊自己畫（多邊形、圓點），對齊格子；字型常常沒有，有的話大小、位置也跟格子對不齊
 * - 形狀（每個字 2 × 4 個區域各被墨水蓋住幾成）在一張比較大的圖上量一次（REF 格寬），跟畫面的格子大小無關：
 *   格子一變就重量的話，同一個形狀挑到的字會跟著跳
 */
import { GLYPHS, SN, SX, SY, type Covers, type HiFrame, type Proc } from '../core/hifi'
import { boxBlur } from './calibrate'
import { FONT_FAMILY, GLOW } from './screen'

/** 圖集一列幾個字 */
export const ATLAS_COLS = 64
/** 量形狀用的格寬（像素） */
const REF = 24

/** 在 (x, y) 開始的 cw × ch 格子裡畫一個自己畫的字（白色） */
function drawProc(a: CanvasRenderingContext2D, proc: Proc, x: number, y: number, cw: number, ch: number): void {
  a.fillStyle = '#fff'
  for (const poly of proc.polys ?? []) {
    a.beginPath()
    for (let k = 0; k < poly.length; k += 2) {
      const px = x + poly[k] * cw
      const py = y + poly[k + 1] * ch
      if (k === 0) a.moveTo(px, py)
      else a.lineTo(px, py)
    }
    a.closePath()
    a.fill()
  }
  for (const [cx, cy, r] of proc.dots ?? []) {
    a.beginPath()
    a.arc(x + cx * cw, y + cy * ch, r * cw, 0, Math.PI * 2)
    a.fill()
  }
}

/** 字型：字寬剛好等於格寬、一行字上下置中的字型大小和基線（跟 AsciiScreen.buildAtlas 一樣） */
export function fontFor(ctx: CanvasRenderingContext2D, cw: number, ch: number): { css: string; baseline: number } {
  ctx.font = `100px ${FONT_FAMILY}`
  const m = ctx.measureText('M')
  const size = (100 * cw) / (m.width || 60)
  const css = `${size}px ${FONT_FAMILY}`
  ctx.font = css
  const mm = ctx.measureText('M')
  const asc = mm.fontBoundingBoxAscent ?? size * 0.8
  const desc = mm.fontBoundingBoxDescent ?? size * 0.2
  return { css, baseline: (ch - (asc + desc)) / 2 + asc }
}

/** 把所有的字畫到 canvas 上（cw × ch 一格，一列 ATLAS_COLS 個） */
function paintAll(canvas: HTMLCanvasElement, cw: number, ch: number): void {
  const rows = Math.ceil(GLYPHS.length / ATLAS_COLS)
  canvas.width = ATLAS_COLS * cw
  canvas.height = rows * ch
  const a = canvas.getContext('2d', { willReadFrequently: true })!
  a.clearRect(0, 0, canvas.width, canvas.height)
  const { css, baseline } = fontFor(a, cw, ch)
  a.font = css
  a.textAlign = 'center'
  a.textBaseline = 'alphabetic'
  a.fillStyle = '#fff'
  GLYPHS.forEach((g, k) => {
    if (k === 0) return // 空白
    const x = (k % ATLAS_COLS) * cw
    const y = Math.floor(k / ATLAS_COLS) * ch
    if (g.proc) drawProc(a, g.proc, x, y, cw, ch)
    else {
      a.save()
      a.beginPath()
      a.rect(x, y, cw, ch) // 字型的字超出格子的部分（字型沒有、換成別的字型畫的）切掉
      a.clip()
      a.fillText(g.ch, x + cw / 2, y + baseline)
      a.restore()
    }
  })
}

/** 量每個字的形狀：2 × 4 個區域各被墨水蓋住幾成 */
function measure(): Covers {
  const cw = REF
  const ch = REF * 2
  const c = document.createElement('canvas')
  paintAll(c, cw, ch)
  const data = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data
  const out = new Float32Array(GLYPHS.length * SN)
  const rw = cw / SX
  const rh = ch / SY
  for (let k = 1; k < GLYPHS.length; k++) {
    const x0 = (k % ATLAS_COLS) * cw
    const y0 = Math.floor(k / ATLAS_COLS) * ch
    for (let s = 0; s < SN; s++) {
      const rx = x0 + (s % SX) * rw
      const ry = y0 + Math.floor(s / SX) * rh
      let sum = 0
      for (let y = ry; y < ry + rh; y++) for (let x = rx; x < rx + rw; x++) sum += data[4 * (y * c.width + x) + 3]
      out[k * SN + s] = sum / 255 / (rw * rh)
    }
  }
  return out
}

let measured: Covers | null = null

/** 每個字的形狀（第一次用到才量，之後共用） */
export function glyphCovers(): Covers {
  measured ??= measure()
  return measured
}

/** 畫面用的圖集：格子大小變了才重畫 */
export class HiAtlas {
  readonly canvas = document.createElement('canvas')
  cw = 0
  ch = 0
  /** 重畫一次加 1（WebGL 看到變了才重新上傳） */
  version = 0

  ensure(cw: number, ch: number): void {
    if (cw === this.cw && ch === this.ch) return
    this.cw = cw
    this.ch = ch
    paintAll(this.canvas, cw, ch)
    this.version++
  }
}

/**
 * 精緻模式的光暈：每格發出的光（HiFrame.light）比門檻亮的部分，顏色跟著那一格的東西（color = false 是白光），
 * 模糊之後寫進 out（每格 RGBA）。跟 AsciiScreen 的光暈一樣的門檻、半徑、強度
 */
export class HiGlow {
  private planes: Float32Array[] = []
  private tmp = new Float32Array(0)

  compute(f: HiFrame, pal: Uint8Array, color: boolean, out: Uint8ClampedArray): void {
    const n = f.W * f.H
    if (this.tmp.length !== n) {
      this.planes = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
      this.tmp = new Float32Array(n)
    }
    const [gr, gg, gb] = this.planes
    for (let q = 0; q < n; q++) {
      const L = (f.light[q] - GLOW.threshold) / (1 - GLOW.threshold)
      if (L <= 0) {
        gr[q] = gg[q] = gb[q] = 0
      } else if (color) {
        const p = f.mat[q] * 3
        gr[q] = (L * pal[p]) / 255
        gg[q] = (L * pal[p + 1]) / 255
        gb[q] = (L * pal[p + 2]) / 255
      } else gr[q] = gg[q] = gb[q] = L
    }
    const k = 255 * GLOW.gain
    this.planes.forEach((plane, c) => {
      boxBlur(plane, this.tmp, f.W, f.H, GLOW.rx, GLOW.ry, GLOW.passes)
      for (let q = 0; q < n; q++) out[4 * q + c] = plane[q] * k
    })
  }
}
