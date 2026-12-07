/**
 * 畫面區：一個會自己配合大小的 <canvas>，加上幾個 DOM 小工具。
 * 能用 WebGL2 的話，畫面其實是疊在上面的 WebGL canvas 畫的（platform/webgl.ts），原本的 canvas 藏起來、不畫；
 * 不能用才用 Canvas 2D 畫在原本的 canvas 上。
 * 三種畫法：draw()（原本的畫質）、drawHi()（精緻模式，CPU 挑好字再上傳）、drawGpu()（精緻模式，整個在 GPU 上算好的）
 */
import type { Grid } from '../core/grid'
import type { HiFrame } from '../core/hifi'
import type { GpuFrame } from '../platform/gpu/renderer'
import { HiAtlas, HiGlow } from '../platform/hifi-atlas'
import { AsciiScreen, type FitOptions, type Look, type ScreenOptions } from '../platform/screen'
import { crtTooSlow, display } from '../platform/settings'
import { getWebGL } from '../platform/webgl'

/** 建立元素：h('div', { class: 'x' }, '文字', 子元素…) */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  el.append(...children)
  return el
}

/** 內容有變才改（每一格都會呼叫，避免一直重排版面） */
export function setText(el: HTMLElement, text: string | null): void {
  const t = text ?? ''
  if (el.textContent !== t) el.textContent = t
  el.classList.toggle('empty', !t)
}

export function setVisible(el: HTMLElement, on: boolean): void {
  el.classList.toggle('off', !on)
}

export class Stage {
  readonly el: HTMLDivElement
  readonly screen: AsciiScreen
  private dirty = true
  /** 畫面（canvas）在畫面區裡的位置、大小（CSS 像素）：畫面上看得到的世界剛好鋪滿這一塊（疊在畫面上的 DOM 照這個對位置） */
  readonly box = { x: 0, y: 0, w: 0, h: 0 }
  private ro: ResizeObserver
  private glOn = false
  private look: Look = { color: true, glow: true }
  private drawn2d: { grid: Grid; color: boolean; glow: boolean; atlas: number; pal: number } | null = null
  // 精緻模式（drawHi()）
  private hiAtlas: HiAtlas | null = null
  private hiGlow = new HiGlow()
  private hiGlowBufs = [new Uint8ClampedArray(0), new Uint8ClampedArray(0)] // 兩個輪流用（WebGL 看「是不是同一個陣列」決定要不要重傳）
  private hiGlowTurn = 0
  private hiLast: { frame: HiFrame; glow: Uint8ClampedArray | null } | null = null

  constructor(glyphs: string, private fitOptions: () => FitOptions, opt: ScreenOptions = {}) {
    const canvas = h('canvas', { class: 'screen', 'aria-hidden': 'true' })
    this.el = h('div', { class: 'stage' }, canvas)
    this.screen = new AsciiScreen(canvas, glyphs, opt)
    this.ro = new ResizeObserver(() => (this.dirty = true))
    this.ro.observe(this.el)
    addEventListener('resize', this.markDirty)
  }

  markDirty = (): void => {
    this.dirty = true
  }

  /** 需要的話重新決定格數、格子大小；格數變了回傳 true（要重建 Frame）。 */
  update(): boolean {
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1))
    if (!this.dirty && dpr === this.screen.dpr) return false
    this.dirty = false
    const rect = this.el.getBoundingClientRect()
    if (rect.width < 10 || rect.height < 10) return false
    const changed = this.screen.fit(rect.width, rect.height, this.fitOptions())
    // 置中，並對齊實體像素（不然字會糊）
    const cssW = this.screen.canvas.width / dpr
    const cssH = this.screen.canvas.height / dpr
    const left = Math.round((rect.left + (rect.width - cssW) / 2) * dpr) / dpr - rect.left
    const top = Math.round((rect.top + (rect.height - cssH) / 2) * dpr) / dpr - rect.top
    this.screen.canvas.style.left = `${left}px`
    this.screen.canvas.style.top = `${top}px`
    this.box.x = left
    this.box.y = top
    this.box.w = cssW
    this.box.h = cssH
    return changed
  }

  /**
   * 畫一格：照設定上色、加光暈、CRT 濾鏡。用 WebGL 畫，不能用的話改用 Canvas 2D（沒有 CRT 濾鏡）。
   * 畫面沒變的時候（例如瞄準時）傳上一格同一個 Grid 進來：不重算、不重傳，沒開 CRT 的話連畫都不用畫。
   * 所以畫好的 Grid 不要再改它（要改就重新 render 一個）
   */
  draw(grid: Grid): void {
    const { screen, look } = this
    look.color = display.look === 'color'
    look.glow = display.glow
    const gl = getWebGL()
    let on = false
    if (gl) {
      if (gl.canvas.parentElement !== this.el) {
        this.el.append(gl.canvas) // 整個網頁共用一個，搬到這個畫面來
        gl.resetWatch()
      }
      on = gl.draw(screen, grid, look, display.crt)
      if (on && display.crt && gl.slow) crtTooSlow()
    }
    if (!on) {
      // Canvas 2D：同一格、同樣的設定（畫面靜止時）就不用再畫，canvas 上還是上一次畫的
      const d = this.drawn2d
      if (!(d && d.grid === grid && d.color === look.color && d.glow === look.glow
        && d.atlas === screen.atlasVersion && d.pal === screen.paletteVersion)) {
        screen.draw(grid, look)
        this.drawn2d = { grid, color: look.color, glow: look.glow, atlas: screen.atlasVersion, pal: screen.paletteVersion }
      }
    } else this.drawn2d = null // 換回 Canvas 2D 時（WebGL 掉了）一定要重畫
    if (on !== this.glOn) {
      this.glOn = on
      this.el.classList.toggle('gl-on', on)
    }
  }

  /**
   * 精緻模式（core/hifi.ts）的一格：只能用 WebGL 畫（不能用的話回傳 false，畫面上還是上一格）。
   * 光暈照設定，CRT 也照設定；畫面靜止時傳同一個 HiFrame 進來就不重算、不重傳
   */
  drawHi(frame: HiFrame): boolean {
    const gl = getWebGL()
    if (!gl) return false
    if (gl.canvas.parentElement !== this.el) {
      this.el.append(gl.canvas)
      gl.resetWatch()
    }
    this.hiAtlas ??= new HiAtlas()
    let glow: Uint8ClampedArray | null = null
    if (display.glow) {
      const last = this.hiLast
      if (last && last.frame === frame && last.glow) glow = last.glow
      else {
        const n = frame.W * frame.H * 4
        this.hiGlowTurn ^= 1
        if (this.hiGlowBufs[this.hiGlowTurn].length !== n) this.hiGlowBufs[this.hiGlowTurn] = new Uint8ClampedArray(n)
        glow = this.hiGlowBufs[this.hiGlowTurn]
        this.hiGlow.compute(frame, this.screen.palette, display.look === 'color', glow)
      }
    }
    this.hiLast = { frame, glow }
    const on = gl.drawHi(this.screen, this.hiAtlas, frame, glow, display.crt)
    if (on && display.crt && gl.slow) crtTooSlow()
    this.drawn2d = null
    if (on !== this.glOn) {
      this.glOn = on
      this.el.classList.toggle('gl-on', on)
    }
    return on
  }

  /**
   * 精緻模式，每格的字、顏色、光暈已經在 GPU 的貼圖上了（platform/gpu/renderer.ts）：不用再算光暈、不用上傳，直接畫。
   * 畫不了（context 掉了）回傳 false
   */
  drawGpu(f: GpuFrame): boolean {
    const gl = getWebGL()
    if (!gl) return false
    if (gl.canvas.parentElement !== this.el) {
      this.el.append(gl.canvas)
      gl.resetWatch()
    }
    this.hiAtlas ??= new HiAtlas()
    const on = gl.drawHiTex(this.screen, this.hiAtlas, f.W, f.H, f.cells, f.rgb, f.glow, display.crt)
    if (on && display.crt && gl.slow) crtTooSlow()
    this.drawn2d = null
    this.hiLast = null
    if (on !== this.glOn) {
      this.glOn = on
      this.el.classList.toggle('gl-on', on)
    }
    return on
  }

  /** 畫面（canvas）在畫面區裡的上緣，CSS 像素 */
  get canvasTop(): number {
    return parseFloat(this.screen.canvas.style.top) || 0
  }

  destroy(): void {
    this.ro.disconnect()
    removeEventListener('resize', this.markDirty)
  }
}
