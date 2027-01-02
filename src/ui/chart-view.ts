/**
 * 全螢幕的海圖：點右上的小地圖（鍵盤 Tab）打開，打開的時候遊戲暫停。資料在 core/chart.ts。
 *
 * 畫的東西：聲納掃過的岩壁（綠點）、走過的路（藍點）、發現的打撈箱（黃，撿走就不見）、潛水艇（白，閃）、終點的據點（粉紅的閘門，一圈一圈往外）、記過進度的信標（粉紅的小圈）、起點；
 * 有異文的關卡（紫）：牠在哪裡、牠說過的遺物（標在真正的地方，標籤寫怎麼才看得到：開燈、關燈、聲納）、牠打穿的洞；
 * 拿到牠的海圖以後（core/level/guide.ts）還有後面的路：正路實線、岔路虛線，別的怪物住在哪裡。剛到手、第一次打開的時候一路畫出去。
 * 字只留最少：標題、據點還有多遠、怎麼縮放和關掉（圖例拿掉了：綠的是岩壁、白的是船，看就知道）。
 * 最要緊的是「據點在哪裡」：一打開就把看過的地方、潛水艇、據點整個放進畫面；移開了的話據點的標籤貼在邊上、箭頭指著它。
 *
 * 跟小聲納螢幕一樣用點字畫（每個字 2 × 4 個點，整個遊戲都是字），好幾層一樣大的 <pre> 疊在一起、每層一種顏色。
 * 大小照畫面：量一個點字多寬多高，鋪滿就好。
 * 一根手指（滑鼠）拖曳移動、兩根手指（滾輪、+ -）縮放、方向鍵移動；點一下（沒拖）、✕、Tab、Esc 關掉。
 * 靜的層（岩壁、走過的路、起點）只有移動、縮放、大小變了才重畫（開著的時候世界停著，不會有新的資料）；
 * 會閃的層（潛水艇、據點）每一格看要不要換，跟上次一樣就不動 DOM
 */
import { Chart, chunkX, chunkY, N, SPAN, CELL, TRAIL, WALL } from '../core/chart'
import { RELICS } from '../core/level/den'
import { DOT_M } from '../core/level/guide'
import { HOME_MID } from '../core/level/home'
import { BODY_MID } from '../core/level/plan'
import { REL } from '../core/level/yiwen'
import type { World } from '../core/world'
import { bindTap } from '../platform/input'
import { RuneEl } from './rune'
import { GATE } from './scope'
import { h, setText } from './stage'
import { relicHow } from './yiwen-mark'

// 點字的點：第 py 列（0～3）、第 px 欄（0～1）是第幾個位元（跟 scope.ts 一樣）
const BIT = [
  [0, 3],
  [1, 4],
  [2, 5],
  [6, 7],
]
/** 一打開的時候四周多留幾公尺、最少看多大（一開始只探過一點點的時候不要放太大） */
const PAD = 30
const MIN_W = 260
const MIN_H = 120
/** 最多放大到一公尺幾個像素 */
const K_MAX = 7
/** 點一下（關掉）：手指移動不到這麼多像素、不到這麼久 */
const TAP_PX = 8
const TAP_MS = 450
/** 標籤離邊多近就貼著邊 */
const EDGE = 28
/** 那一點離上面不到幾個像素（標籤放上面會被切掉）：往下移幾個像素，換到那一點的下面 */
const FLIP = [40, 48]
/** 異文的海圖：剛到手的時候幾秒畫完；岔路的虛線幾個點一段、畫其中幾個點 */
const DRAW_T = 1.8
const DASH = [7, 3]
/** 怪物住的地方（點字的點 x、y，y 往下是正的）：千眼是一隻眼睛，井主跟儀表上的 Ψ 一樣；最多幾個 */
const EYE = [-2, -2, -1, -2, 0, -2, 1, -2, 2, -2, -4, -1, -3, -1, 3, -1, 4, -1, -5, 0, 5, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 1, -4, 1, -3, 1, 3, 1, 4, 1, -2, 2, -1, 2, 0, 2, 1, 2, 2, 2]
const PSI = [-3, -3, -3, -2, -3, -1, -2, 0, -1, 0, 1, 0, 2, 0, 3, -1, 3, -2, 3, -3, 0, -3, 0, -2, 0, -1, 0, 0, 0, 1, 0, 2, 0, 3]
const BEASTS = 4
/** 據點的方向（右邊開始逆時針，每 45° 一個） */
const ARROWS = ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘']

const dec = new TextDecoder('utf-16le')

/** 一層：一個 <pre>、一份點 */
class Layer {
  readonly el: HTMLPreElement
  dots = new Uint8Array(0)
  private prev = new Uint8Array(0)
  private codes = new Uint16Array(0)
  private cols = 0
  private rows = 0

  constructor(cls: string) {
    this.el = h('pre', { class: cls, 'aria-hidden': 'true' })
  }

  resize(cols: number, rows: number): void {
    if (cols === this.cols && rows === this.rows) return
    this.cols = cols
    this.rows = rows
    this.dots = new Uint8Array(cols * rows)
    this.prev = new Uint8Array(cols * rows).fill(255)
    this.codes = new Uint16Array(cols * rows + rows - 1)
  }

  /** 點的座標（x 往右、y 往下，一個字 2 × 4 個點） */
  plot(x: number, y: number): void {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    if (xi < 0 || yi < 0 || xi >= this.cols * 2 || yi >= this.rows * 4) return
    this.dots[(yi >> 2) * this.cols + (xi >> 1)] |= 1 << BIT[yi & 3][xi & 1]
  }

  /** 點 → 點字，跟上次一樣就不動 DOM */
  flush(): void {
    const d = this.dots
    const prev = this.prev
    let same = true
    for (let q = 0; q < d.length; q++) {
      if (d[q] !== prev[q]) {
        same = false
        break
      }
    }
    if (same) return
    prev.set(d)
    const C = this.cols
    const codes = this.codes
    for (let j = 0; j < this.rows; j++) {
      const o = j * (C + 1)
      for (let i = 0; i < C; i++) codes[o + i] = 0x2800 + d[j * C + i]
      if (j < this.rows - 1) codes[o + C] = 10
    }
    this.el.textContent = dec.decode(codes)
  }
}

/** 海圖底下那一行：據點還有多遠、進度、時間（畫面那邊算好的） */
export interface ChartInfo {
  title: string
  foot: string
}

export class ChartView {
  readonly el: HTMLElement
  isOpen = false
  private readonly map = h('div', { class: 'cmap' })
  private readonly probe = h('pre', { class: 'probe', 'aria-hidden': 'true' }, '⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿')
  // class 都加 c-：小聲納螢幕也有 .goal、.sub，不要互相套到
  private readonly walls = new Layer('c-walls')
  private readonly trail = new Layer('c-trail')
  private readonly startL = new Layer('c-start')
  private readonly lootL = new Layer('c-loot')
  private readonly guideL = new Layer('c-guide')
  private readonly alienL = new Layer('c-alien')
  private readonly goalL = new Layer('c-goal')
  private readonly subL = new Layer('c-sub')
  private readonly goalTag = h('span', { class: 'tag c-goal' })
  private readonly subTag = h('span', { class: 'tag c-sub' }, '潛水艇')
  private readonly startTag = h('span', { class: 'tag c-start' }, '起點')
  private readonly alienTag = h('span', { class: 'tag c-alien empty' }, '異文')
  /** 遺物的標籤：那個字、怎麼找 */
  private readonly relicTags = Array.from({ length: RELICS }, () => {
    const rune = new RuneEl()
    const how = h('i')
    return { el: h('span', { class: 'tag c-rune empty' }, rune.el, how), rune, how }
  })
  private readonly beastTags = Array.from({ length: BEASTS }, () => h('span', { class: 'tag c-alien empty' }))
  private readonly title = h('span', { class: 'ctitle' })
  private readonly foot = h('span', { class: 'cinfo' })
  private readonly help = h('span', { class: 'chelp' })
  private readonly closeBtn = h('button', { class: 'cclose', 'aria-label': '關閉海圖' }, '✕')
  /** 地圖區多大（CSS 像素）、一個點字多寬多高、幾欄幾列 */
  private W = 0
  private H = 0
  private cw = 0
  private ch = 0
  private cols = 0
  private rows = 0
  /** 畫面中間是世界的哪裡、一公尺幾個像素、最小（整個看得到再小一點） */
  private cx = 0
  private cy = 0
  private k = 1
  private kMin = 0.05
  /** 異文的海圖從什麼時候開始畫（真的時間，秒）；畫完了是 NaN */
  private drawT = NaN
  /** 靜的層要重畫（移動、縮放、大小變了、有新的資料） */
  private dirty = true
  private drawn = -1
  /** 地圖區在視窗裡的位置（手指按下去的時候量） */
  private ox = 0
  private oy = 0
  /** 按著的手指（最多算兩根）、拖了多遠、什麼時候按下去、還算不算點一下 */
  private readonly ptrs = new Map<number, { x: number; y: number }>()
  private moved = 0
  private downT = 0
  private tap = false
  private ro: ResizeObserver | null = null

  private chart: Chart
  private onClose: () => void

  constructor(chart: Chart, onClose: () => void) {
    this.chart = chart
    this.onClose = onClose
    this.map.append(this.probe, this.walls.el, this.trail.el, this.guideL.el, this.startL.el, this.lootL.el, this.alienL.el, this.goalL.el, this.subL.el,
      this.startTag, this.alienTag, ...this.relicTags.map((o) => o.el), ...this.beastTags, this.goalTag, this.subTag)
    this.el = h('div', { class: 'chart empty', role: 'dialog', 'aria-label': '海圖' },
      h('div', { class: 'chead' }, this.title, this.closeBtn),
      this.map,
      h('div', { class: 'cfoot' }, this.foot, this.help))
    bindTap(this.closeBtn, () => this.onClose())
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => {
        if (this.isOpen) this.measure()
      })
      this.ro.observe(this.map)
    }
    this.bindPointers()
  }

  /**
   * 打開：量大小，把看過的地方、潛水艇、據點、起點整個放進畫面；標題、底下那一行開著的時候不會變（世界停著）。
   * fresh：異文的海圖剛到手，後面的路一路畫出去
   */
  open(w: World, touch: boolean, info: ChartInfo, fresh = false): void {
    this.isOpen = true
    this.drawT = fresh ? performance.now() / 1000 : NaN
    this.el.classList.remove('empty')
    setText(this.title, info.title)
    setText(this.foot, info.foot)
    setText(this.help, touch ? '兩指縮放　點一下關閉' : '滾輪縮放　Esc 關閉')
    // 上次開過以後可能撿走了打撈箱（岩壁沒變的話不會重畫）
    this.dirty = true
    this.measure()
    this.fit(w)
    this.update(w, performance.now() / 1000)
  }

  close(): void {
    this.isOpen = false
    this.ptrs.clear()
    this.el.classList.add('empty')
  }

  /** 每一格（開著的時候）：靜的層要重畫就重畫，會閃的層照時間換；now 是秒（世界停著，用真的時間） */
  update(w: World, now: number): void {
    if (!this.isOpen || this.cols === 0) return
    if (this.dirty || this.drawn !== this.chart.version || !Number.isNaN(this.drawT)) this.render(w, now)
    this.blink(w, now)
  }

  /** 鍵盤：方向鍵移動、+ − 縮放（開著的時候） */
  key(name: string): boolean {
    const step = Math.min(this.W, this.H) * 0.2
    if (name === 'left') this.pan(step, 0)
    else if (name === 'right') this.pan(-step, 0)
    else if (name === 'up') this.pan(0, step)
    else if (name === 'down') this.pan(0, -step)
    else if (name === '+' || name === '=') this.zoomAt(this.W / 2, this.H / 2, 1.4)
    else if (name === '-' || name === '_') this.zoomAt(this.W / 2, this.H / 2, 1 / 1.4)
    else return false
    return true
  }

  destroy(): void {
    this.ro?.disconnect()
  }

  /** 量地圖區多大、一個點字多大 → 幾欄幾列 */
  private measure(): void {
    const r = this.map.getBoundingClientRect()
    const p = this.probe.getBoundingClientRect()
    const W = Math.floor(r.width)
    const H = Math.floor(r.height)
    if (W < 10 || H < 10 || p.width < 1) return
    const sameSize = W === this.W && H === this.H
    // 尺寸變了（轉方向、視窗大小）：中間的位置不變，比例照寬度改，看到的範圍差不多
    if (!sameSize && this.W > 0) this.k = Math.max(this.kMin, Math.min(K_MAX, this.k * (W / this.W)))
    this.W = W
    this.H = H
    this.cw = p.width / 10
    this.ch = p.height
    this.cols = Math.max(1, Math.floor(W / this.cw))
    this.rows = Math.max(1, Math.floor(H / this.ch))
    for (const l of [this.walls, this.trail, this.guideL, this.startL, this.lootL, this.alienL, this.goalL, this.subL]) l.resize(this.cols, this.rows)
    this.dirty = true
  }

  /** 看過的地方 + 潛水艇 + 據點 + 起點，整個放進畫面 */
  private fit(w: World): void {
    const c = this.chart
    let x0 = c.x0
    let x1 = c.x1
    let y0 = c.y0
    let y1 = c.y1
    const add = (x: number, y: number): void => {
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
    add(w.sub.x, w.sub.y + BODY_MID)
    const plan = w.level?.plan
    if (plan) {
      add(plan.home.x, plan.home.y + HOME_MID * plan.home.s)
      add(plan.start.x, plan.start.y + BODY_MID)
    }
    const Y = w.level?.yiwen
    if (Y) {
      for (let i = 0; i < RELICS; i++) {
        if (Y.told(i)) add(Y.relics[i].x, Y.relics[i].y)
      }
      if (Y.open) add(Y.den.bore.bx, Y.den.bore.by)
      if (Y.guide) for (const { pts } of Y.guide.traces) for (let n = 0; n < pts.length; n += 2) add(pts[n], pts[n + 1])
    }
    const bw = Math.max(MIN_W, x1 - x0 + 2 * PAD)
    const bh = Math.max(MIN_H, y1 - y0 + 2 * PAD)
    this.cx = (x0 + x1) / 2
    this.cy = (y0 + y1) / 2
    const W = Math.max(1, this.W)
    const H = Math.max(1, this.H)
    this.k = Math.min(K_MAX, W / bw, H / bh)
    this.kMin = this.k * 0.6
    this.dirty = true
  }

  /** 世界座標 → 地圖區的像素 */
  private px(x: number): number {
    return this.W / 2 + (x - this.cx) * this.k
  }

  private py(y: number): number {
    return this.H / 2 - (y - this.cy) * this.k
  }

  /** 靜的層：岩壁、走過的路、起點（只畫看得到的塊）、異文的海圖 */
  private render(w: World, now: number): void {
    this.sketch(w, now)
    if (!this.dirty && this.drawn === this.chart.version) return
    this.dirty = false
    this.drawn = this.chart.version
    const dw = this.cw / 2
    const dh = this.ch / 4
    const wl = this.walls
    const tr = this.trail
    wl.dots.fill(0)
    tr.dots.fill(0)
    const k = this.k
    // 看得到的世界範圍（多留一格）
    const vx0 = this.cx - this.W / 2 / k - CELL
    const vx1 = this.cx + this.W / 2 / k + CELL
    const vy0 = this.cy - this.H / 2 / k - CELL
    const vy1 = this.cy + this.H / 2 / k + CELL
    for (const [key, c] of this.chart.chunks) {
      const wx0 = chunkX(key) * SPAN
      const wy0 = chunkY(key) * SPAN
      if (wx0 > vx1 || wx0 + SPAN < vx0 || wy0 > vy1 || wy0 + SPAN < vy0) continue
      for (let j = 0; j < N; j++) {
        const Y = this.py(wy0 + (j + 0.5) * CELL) / dh
        for (let i = 0; i < N; i++) {
          const v = c[j * N + i]
          if (v === 0) continue
          const X = this.px(wx0 + (i + 0.5) * CELL) / dw
          // 岩壁蓋過走過的路（同一格兩個都有的話，看得到岩壁比較要緊）
          if (v & WALL) wl.plot(X, Y)
          else if (v & TRAIL) tr.plot(X, Y)
        }
      }
    }
    wl.flush()
    tr.flush()
    const st = this.startL
    st.dots.fill(0)
    const plan = w.level?.plan
    if (plan) {
      // 起點：一個小圈
      const X = this.px(plan.start.x)
      const Y = this.py(plan.start.y + BODY_MID)
      this.ring(st, X, Y, 4)
      this.place(this.startTag, X, Y, false)
    }
    st.flush()
    // 發現的打撈箱：一個實心的小方塊（跟岩壁的細點、起點的圈分得出來）
    const lo = this.lootL
    lo.dots.fill(0)
    const items = w.level?.salvage.items
    if (items) {
      for (const l of items) {
        if (!l.found || l.taken) continue
        const X = this.px(l.x) / dw
        const Y = this.py(l.y) / dh
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) lo.plot(X + a, Y + b)
      }
    }
    lo.flush()
    this.startTag.classList.toggle('empty', !plan)
  }

  /** 異文的海圖：後面的路（正路實線、岔路虛線）、別的怪物住在哪裡。點照畫面上的距離走：放多大都是連著的、虛線一樣疏 */
  private sketch(w: World, now: number): void {
    const l = this.guideL
    l.dots.fill(0)
    const lv = w.level
    const G = lv?.yiwen?.guide
    const u = (now - this.drawT) / DRAW_T
    if (!(u < 1)) this.drawT = NaN
    /** 畫到離大廳出口幾公尺 */
    const far = u < 1 ? G ? G.length * Math.max(0, u) : 0 : Infinity
    const dw = this.cw / 2
    const dh = this.ch / 4
    const W = this.cols * 2
    const H = this.rows * 4
    for (const { pts, from, way } of G?.traces ?? []) {
      const n = Math.min(pts.length, 2 * Math.floor((far - from) / DOT_M))
      let gone = 0
      for (let i = 2; i < n; i += 2) {
        const x0 = this.px(pts[i - 2]) / dw
        const y0 = this.py(pts[i - 1]) / dh
        const x1 = this.px(pts[i]) / dw
        const y1 = this.py(pts[i + 1]) / dh
        const m = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
        if (Math.max(x0, x1) >= 0 && Math.min(x0, x1) < W && Math.max(y0, y1) >= 0 && Math.min(y0, y1) < H) {
          const c = Math.ceil(m)
          for (let k = 0; k < c; k++) if (way || (gone + (m * k) / c) % DASH[0] < DASH[1]) l.plot(x0 + ((x1 - x0) * k) / c, y0 + ((y1 - y0) * k) / c)
        }
        gone += m
      }
    }
    for (let k = 0; k < BEASTS; k++) {
      const b = G?.beasts[k]
      // 畫完了才標；消滅了的千眼、打跑了的井主不標
      const on = !!b && far === Infinity && !(b.k >= 0 ? lv!.eyes[b.k].dead : lv!.lord?.over)
      const el = this.beastTags[k]
      el.classList.toggle('empty', !on)
      if (!b || !on) continue
      const X = this.px(b.x)
      const Y = this.py(b.y)
      const icon = b.k >= 0 ? EYE : PSI
      for (let i = 0; i < icon.length; i += 2) l.plot(X / dw + icon[i], Y / dh + icon[i + 1])
      setText(el, b.k >= 0 ? '千眼' : '井主')
      this.place(el, X, Y, false)
    }
    l.flush()
  }

  /** 會閃的層：潛水艇（閃）、據點（閘門一閃一閃、一圈一圈往外）、記過進度的信標（小圈，不閃）；標籤跟著 */
  private blink(w: World, now: number): void {
    const s = w.sub
    const sl = this.subL
    sl.dots.fill(0)
    const sx = this.px(s.x)
    const sy = this.py(s.y + BODY_MID)
    const dw = this.cw / 2
    const dh = this.ch / 4
    if (now % 1 < 0.7) {
      // 船身一條橫線（往船頭多一點）+ 指揮塔
      const f = s.face >= 0 ? 1 : -1
      for (let u = -6; u <= 8; u += 1) sl.plot((sx + u * f) / dw, sy / dh)
      sl.plot(sx / dw, (sy - 3) / dh)
      sl.plot((sx + f * 2) / dw, (sy - 3) / dh)
    }
    this.place(this.subTag, sx, sy, false)
    sl.flush()

    const gl = this.goalL
    gl.dots.fill(0)
    const plan = w.level?.plan
    this.goalTag.classList.toggle('empty', !plan)
    if (plan) {
      const gx = this.px(plan.home.x)
      const gy = this.py(plan.home.y + HOME_MID * plan.home.s)
      if (now % 1.4 < 0.95) {
        for (let u = 0; u < GATE.length; u += 2) gl.plot(gx / dw + GATE[u], gy / dh + GATE[u + 1])
      }
      const mark = w.level!.mark
      for (let k = 0; k <= mark; k++) this.ring(gl, this.px(plan.marks[k].x), this.py(plan.marks[k].y + BODY_MID), 4)
      // 一圈一圈往外（跟遊戲裡的訊號一樣）
      const ph = (now % 1.6) / 1.6
      this.ring(gl, gx, gy, 6 + ph * 26)
      const out = this.place(this.goalTag, gx, gy, true)
      let arrow = ''
      if (out) {
        const a = Math.atan2(-(gy - this.H / 2), gx - this.W / 2)
        arrow = ARROWS[(((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8)] + ' '
      }
      setText(this.goalTag, `${arrow}據點`)
    }
    gl.flush()
    this.alien(w, now)
  }

  /** 異文：牠自己（一閃一閃的菱形）、說過的遺物、打穿的洞 */
  private alien(w: World, now: number): void {
    const l = this.alienL
    l.dots.fill(0)
    const Y = w.level?.yiwen
    for (let i = 0; i < RELICS; i++) {
      const o = this.relicTags[i]
      const r = Y?.relics[i]
      const on = !!Y && !!r && r.st === REL.HOME && (Y.told(i) || r.found)
      o.el.classList.toggle('empty', !on)
      if (!on) continue
      const px = this.px(r.x)
      const py = this.py(r.y)
      this.ring(l, px, py, 5)
      o.rune.set(r.rune)
      setText(o.how, relicHow(r.kind))
      this.place(o.el, px, py, false)
    }
    // 幫完了牠就不在了
    const seen = !!Y && Y.seen && !Y.gone
    this.alienTag.classList.toggle('empty', !seen)
    if (seen) {
      const px = this.px(Y.home.x)
      const py = this.py(Y.home.y)
      if (now % 1.2 < 0.85) {
        const X = Math.floor(px / (this.cw / 2))
        const Yd = Math.floor(py / (this.ch / 4))
        for (let a = -3; a <= 3; a++) for (const s of [-1, 1]) l.plot(X + a, Yd + s * (3 - Math.abs(a)))
        l.plot(X, Yd)
      }
      this.place(this.alienTag, px, py, false)
    }
    if (Y?.open) {
      const { ax, ay, bx, by, room } = Y.den.bore
      const x0 = this.px(ax)
      const y0 = this.py(ay + BODY_MID)
      const dx = this.px(bx) - x0
      const dy = this.py(by + BODY_MID) - y0
      const n = Math.max(2, Math.round(Math.hypot(dx, dy) / 4))
      for (let k = 0; k <= n; k++) l.plot((x0 + (dx * k) / n) / (this.cw / 2), (y0 + (dy * k) / n) / (this.ch / 4))
      if (room) this.ring(l, this.px(room.x), this.py(room.y), room.rx * this.k)
    }
    l.flush()
  }

  /** 一個圈（像素的半徑；點不是正方形，橫的、直的分開換算） */
  private ring(l: Layer, X: number, Y: number, R: number): void {
    const dw = this.cw / 2
    const dh = this.ch / 4
    const n = Math.max(12, Math.round(R * 1.6))
    for (let a = 0; a < n; a++) {
      const th = (a / n) * Math.PI * 2
      l.plot((X + Math.cos(th) * R) / dw, (Y + Math.sin(th) * R) / dh)
    }
  }

  /** 標籤放在那一點的上面（太靠近上緣的放下面）；clamp 的話跑出畫面就貼著邊（回傳有沒有貼邊） */
  private place(el: HTMLElement, X: number, Y: number, clamp: boolean): boolean {
    let x = X
    let y = Y
    let out = false
    if (clamp) {
      x = Math.max(EDGE, Math.min(this.W - EDGE, X))
      y = Math.max(EDGE, Math.min(this.H - EDGE / 2, Y))
      out = x !== X || y !== Y
    } else if (Y > 0 && Y < FLIP[0]) y += FLIP[1]
    el.classList.toggle('edge', out)
    const t = `${x.toFixed(0)}px ${y.toFixed(0)}px`
    if (el.style.translate !== t) el.style.translate = t
    return out
  }

  private pan(dx: number, dy: number): void {
    this.cx -= dx / this.k
    this.cy += dy / this.k
    this.dirty = true
  }

  /** 以地圖區的 (X, Y) 為中心縮放（那一點的世界座標不動） */
  private zoomAt(X: number, Y: number, f: number): void {
    const k = Math.max(this.kMin, Math.min(K_MAX, this.k * f))
    const wx = this.cx + (X - this.W / 2) / this.k
    const wy = this.cy - (Y - this.H / 2) / this.k
    this.k = k
    this.cx = wx - (X - this.W / 2) / k
    this.cy = wy + (Y - this.H / 2) / k
    this.dirty = true
  }

  private bindPointers(): void {
    const m = this.map
    m.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      try {
        m.setPointerCapture(e.pointerId)
      } catch {
        // 不認得這個 pointer
      }
      const r = m.getBoundingClientRect()
      this.ox = r.left
      this.oy = r.top
      if (this.ptrs.size >= 2) return
      this.ptrs.set(e.pointerId, { x: e.clientX - this.ox, y: e.clientY - this.oy })
      if (this.ptrs.size === 1) {
        this.moved = 0
        this.downT = e.timeStamp
        this.tap = true
      } else this.tap = false
    })
    m.addEventListener('pointermove', (e) => {
      const p = this.ptrs.get(e.pointerId)
      if (!p) return
      const x = e.clientX - this.ox
      const y = e.clientY - this.oy
      if (this.ptrs.size === 1) {
        this.moved += Math.abs(x - p.x) + Math.abs(y - p.y)
        this.pan(x - p.x, y - p.y)
      } else {
        // 兩根手指：照兩指的距離縮放、照中點移動
        let o: { x: number; y: number } | null = null
        for (const [id, q] of this.ptrs) if (id !== e.pointerId) o = q
        if (o) {
          const d0 = Math.hypot(p.x - o.x, p.y - o.y)
          const d1 = Math.hypot(x - o.x, y - o.y)
          const mx0 = (p.x + o.x) / 2
          const my0 = (p.y + o.y) / 2
          const mx1 = (x + o.x) / 2
          const my1 = (y + o.y) / 2
          if (d0 > 4 && d1 > 4) this.zoomAt(mx0, my0, d1 / d0)
          this.pan(mx1 - mx0, my1 - my0)
        }
      }
      p.x = x
      p.y = y
    })
    const up = (e: PointerEvent): void => {
      if (!this.ptrs.delete(e.pointerId)) return
      if (e.type === 'pointerup' && this.tap && this.ptrs.size === 0 && this.moved < TAP_PX && e.timeStamp - this.downT < TAP_MS) {
        this.onClose()
      }
      if (this.ptrs.size > 0) this.tap = false
    }
    m.addEventListener('pointerup', up)
    m.addEventListener('pointercancel', up)
    m.addEventListener('wheel', (e) => {
      e.preventDefault()
      const r = m.getBoundingClientRect()
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015))
    }, { passive: false })
  }
}
