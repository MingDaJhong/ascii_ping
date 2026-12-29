/**
 * 對頻的畫面（跟異文對話的試玩 talk-scene.ts；規則在 core/talk.ts）。都是一格一格的點，像老的示波器：
 *   波    粉紅色是牠的、綠色是你的，疊在一起的地方變成白的。兩條在正中間永遠對齊，寬窄差越多、越往兩邊錯開越多：
 *         綠的波峰在粉紅的外面 = 太寬，在裡面 = 太窄，一眼就知道要往哪邊調
 *   亂碼  牠的字拆成一點一點，沒調準的時候散在框裡飄，越準越聚攏，最後拼成那個字
 */
import { letterOf, LH, LW } from '../core/level/yiwenskin'
import { IDLE_G, LOCK_T, type Talk, TALK } from '../core/talk'
import { h } from './stage'

const ITS = '#ff60d6'
const MINE = '#7dffc0'
/** 一個字拆成幾格寬、幾格高；在自己的畫布裡佔幾成寬（跟 style.css 的 .tnoise 一起改：拼好的大小要跟 SVG 的字一樣） */
const GX = 10
const GY = 20
const LETTER_K = 0.85 / 2.4
/** 疊準的那一下整條變白，閃多久（秒） */
export const FLASH = 0.35

/** 每個字有墨水的格子：離字的中間幾格 [x0, y0, x1, y1, …] */
const inks = new Map<number, Float32Array>()
function inkOf(n: number): Float32Array {
  const had = inks.get(n)
  if (had) return had
  const m = letterOf(n)
  const out: number[] = []
  for (let gy = 0; gy < GY; gy++) {
    for (let gx = 0; gx < GX; gx++) {
      const x0 = Math.round((gx * LW) / GX)
      const x1 = Math.round(((gx + 1) * LW) / GX)
      const y0 = Math.round((gy * LH) / GY)
      const y1 = Math.round(((gy + 1) * LH) / GY)
      let on = 0
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (m[y * LW + x] === 2) on++
      if (on > 0.36 * (x1 - x0) * (y1 - y0)) out.push(gx - (GX - 1) / 2, gy - (GY - 1) / 2)
    }
  }
  const a = new Float32Array(out)
  inks.set(n, a)
  return a
}

/** 波的形狀：正弦加一點兩倍頻，比較像牠的嗡嗡聲，不會太像課本 */
const shape = (a: number): number => (Math.sin(a) + 0.3 * Math.sin(2 * a)) / 1.15

/** 一塊畫點的小畫布：大小照 CSS，藏起來再出現、視窗變了要叫 fit() */
class Dots {
  readonly el: HTMLCanvasElement
  readonly c: CanvasRenderingContext2D
  W = 0
  H = 0

  constructor(cls: string) {
    this.el = h('canvas', { class: cls })
    this.c = this.el.getContext('2d')!
  }

  fit(): void {
    const dpr = window.devicePixelRatio || 1
    const W = Math.round(this.el.clientWidth * dpr)
    const H = Math.round(this.el.clientHeight * dpr)
    // 設大小會清空畫布：沒變就不要動
    if (W === this.W && H === this.H) return
    this.W = this.el.width = W
    this.H = this.el.height = H
  }

  clear(): void {
    this.c.globalAlpha = 1
    this.c.globalCompositeOperation = 'source-over'
    this.c.clearRect(0, 0, this.W, this.H)
  }
}

export class WaveView extends Dots {
  constructor() {
    super('twave')
  }

  draw(T: Talk, t: number): void {
    const { c, W, H } = this
    if (W === 0) return
    this.clear()
    const p = Math.max(2, Math.round(1.9 * (window.devicePixelRatio || 1)))
    const d = Math.max(1, p - Math.max(1, Math.round(p * 0.3)))
    const cols = Math.floor(W / p)
    const rows = Math.floor(H / p)
    const mid = (cols - 1) / 2
    const roll = 2.2 * t
    // 只畫離中間 from～to（0～1）的那一段
    const wave = (f: number, a: number, from: number, to: number): void => {
      const row = (x: number): number => Math.round((rows - 1) / 2 - ((rows - 1) / 2) * 0.94 * a * shape(2 * Math.PI * f * ((x - mid) / cols) + roll))
      for (let x = 0; x < cols; x++) {
        const e = Math.abs(x - mid) / mid
        if (e < from || e > to) continue
        const y0 = row(x)
        const y1 = row(x + 1)
        // 陡的地方中間補滿，不然會斷成一點一點
        const lo = Math.min(y0, y1 > y0 ? y1 - 1 : y1 < y0 ? y1 + 1 : y1)
        const hi = Math.max(y0, y1 > y0 ? y1 - 1 : y1 < y0 ? y1 + 1 : y1)
        c.fillRect(x * p, lo * p, d, (hi - lo) * p + d)
      }
    }
    c.fillStyle = MINE
    c.globalAlpha = 0.22
    for (let x = 1; x < cols; x += 4) c.fillRect(x * p, Math.round((rows - 1) / 2) * p, d, d)
    c.globalAlpha = 1

    const u = t - T.lockT
    const tuning = T.phase === TALK.DECODE
    if (T.phase !== TALK.SAY && !tuning) {
      // 剛疊準：整條白的，慢慢暗掉
      c.fillStyle = '#fff'
      c.globalAlpha = Math.max(0, 1 - u / FLASH)
      wave(T.its.f, T.its.a, 0, 1)
      return
    }
    // 牠在說話的時候波跟著牠的身體一長一短地鼓起來：看得出來粉紅色的是牠的聲音
    const loud = T.phase === TALK.SAY ? Math.max(0, (T.glow(t) - IDLE_G) / (1 - IDLE_G)) : 1
    c.globalCompositeOperation = 'lighter'
    // 疊準以後從中間往兩邊變白，白到兩頭就解開
    const k = tuning ? Math.min(1, T.fit / LOCK_T) : 0
    c.fillStyle = ITS
    wave(T.its.f, T.its.a * loud, k, 1)
    if (!tuning) return
    c.fillStyle = MINE
    wave(T.mine.f, T.mine.a * Math.min(1, (t - T.since) / 0.25), k, 1)
    if (k > 0) {
      c.fillStyle = '#fff'
      wave(T.its.f, T.its.a, 0, k)
    }
  }
}

export class NoiseView extends Dots {
  constructor() {
    super('tnoise')
  }

  /** clear：多清楚（0 = 全部散開、1 = 拼好了） */
  draw(rune: number, clear: number, t: number): void {
    const { c, W, H } = this
    if (W === 0) return
    this.clear()
    const g = (W * LETTER_K) / GX
    const d = Math.max(1, g * 0.86)
    const out = (1 - clear) ** 1.2
    const ink = inkOf(rune)
    const rx = W / 2 / g - 1
    const ry = H / 2 / g - 1
    c.fillStyle = ITS
    for (let k = 0; k < ink.length; k += 2) {
      // 每一點有自己亂飄的位置（黃金比例排開，平均灑在框裡），跟在字裡的位置照清楚的程度混在一起
      const a = (k * 0.309017 + rune * 0.137) % 1
      const b = (k * 0.377541 + rune * 0.731) % 1
      const wx = (2 * a - 1) * rx + 1.8 * Math.sin(t * (1.1 + a) + k)
      const wy = (2 * b - 1) * ry + 1.8 * Math.sin(t * (1.3 + b) + 2.1 * k)
      const x = ink[k] + (wx - ink[k]) * out
      const y = ink[k + 1] + (wy - ink[k + 1]) * out
      if (Math.abs(x) > rx + 0.5 || Math.abs(y) > ry + 0.5) continue
      c.globalAlpha = 1 - 0.45 * out * (0.5 + 0.5 * Math.sin(t * 3 + 1.7 * k))
      c.fillRect(W / 2 + x * g - d / 2, H / 2 + y * g - d / 2, d, d)
    }
  }
}
