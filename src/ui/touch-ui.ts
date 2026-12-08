/**
 * 手機、平板的操作（觸控的時候才出現；鍵盤的時候整層藏起來，鍵盤的操作完全不變）：雙手拿著橫的手機，
 *   左手  搖桿：左半邊哪裡按下去，搖桿就出現在拇指下面（浮動搖桿：手大手小、螢幕大小都不用找它在哪裡），
 *         拖多遠推多大（類比的油門、升降，不是只有開／關），推到底以後手指再往外，搖桿跟著手指走（往回甩不用先把手指移回來）。
 *         斜推到底兩軸都是 1（跟按著兩個方向鍵一樣），每一軸靠近中間的一段是 0（只想上下的時候不會左右飄，放開會煞車）
 *   右手  半透明的圓鈕：PING（大的，拇指放著的地方）、探照燈、自動聲納
 *   下面正中間（兩個拇指之間，不會誤按）：選單（畫面設定、模式、重來；打開的時候暫停）、全螢幕（瀏覽器可以的話）
 *   其他  沒有搖桿、按鈕的地方是「觸控板」：出故障的時候在這裡做手勢修（touch-repair.ts；要做什麼畫在船上：gesture-prompt.ts）。
 *         手指放下、滑動的地方噴一點字（* ≈ ·），手勢有沒有被收到一眼就看得到；修對、修錯 Android 另外會震一下
 * 按鈕都是字（跟儀表一樣的灰綠、青綠），半透明，不蓋住船：船在畫面中間，按鈕縮在兩個下角（避開瀏海、圓角、Home 條：safe-area）。
 */
import { FAULT } from '../core/fault'
import type { World } from '../core/world'
import { canFullscreen, isFullscreen, onFullscreen, toggleFullscreen } from '../platform/immersive'
import { bindButton, bindTap, eventTime } from '../platform/input'
import { h } from './stage'
import { TouchRepair } from './touch-repair'

export interface TouchHost {
  world(): World
  /** 遊戲在跑（沒暫停、選單沒開、不是直的）：觸控板的手勢才算 */
  live(): boolean
  /** 搖桿（-1～1；y 往上是正的） */
  stick(x: number, y: number): void
  ping(): void
  light(): void
  auto(): void
  menu(): void
  /** 遊戲沒在跑的時候點了觸控板（選單開著：點旁邊關掉選單） */
  idle(): void
}

/** 搖桿每一軸靠近中間的這一段是 0（只想上下的時候不會左右飄；剛好是 0 才會煞車） */
const DZ = 0.2
/** 手指噴出來的字最多同時幾個、隔多遠（像素）噴一個 */
const FX_N = 28
const FX_GAP = 14

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
/** 手指移出去也繼續收到（瀏覽器不認得這個手指的話會丟錯：例如測試送的假事件，照樣算） */
const capture = (el: HTMLElement, id: number): void => {
  try {
    el.setPointerCapture(id)
  } catch {
    // 不認得這個 pointer
  }
}
/** 每一軸的死區：中間那一段是 0，外面的從 0 重新拉到 1 */
const dead = (v: number): number => (Math.abs(v) < DZ ? 0 : (Math.sign(v) * (Math.abs(v) - DZ)) / (1 - DZ))

export class TouchControls {
  readonly el: HTMLElement
  readonly repair = new TouchRepair()
  readonly lightBtn = h('button', { class: 'tbtn light', 'aria-label': '探照燈' }, '燈')
  readonly autoBtn = h('button', { class: 'tbtn auto', 'aria-label': '自動聲納' }, '自動')
  private pingBtn = h('button', { class: 'tbtn ping', 'aria-label': '發聲納' }, 'PING')
  private menuBtn = h('button', { class: 'tbtn sys', 'aria-label': '選單' }, '≡')
  private fullBtn = h('button', { class: 'tbtn sys', 'aria-label': '全螢幕' }, '⤢')
  private pad = h('div', { class: 'tpad' })
  private zone = h('div', { class: 'tzone' })
  private ring = h('div', { class: 'ring' })
  private knob = h('div', { class: 'knob' })
  private arrL = h('b', { class: 'arr l' }, '◀')
  private arrR = h('b', { class: 'arr r' }, '▶')
  private joy: HTMLElement
  private fxLayer = h('div', { class: 'tfx' })
  private fx: HTMLElement[] = []
  private fxI = 0
  private fxAlt = false
  /** 上一個噴字的地方（手指滑過去隔 FX_GAP 才噴下一個） */
  private fxX = NaN
  private fxY = NaN
  /** 搖桿：哪一根手指（-1 沒有）、中心（畫面區裡的 CSS 像素）、半徑、現在推多少 */
  private joyId = -1
  private cx = 0
  private cy = 0
  private R = 50
  private sx = 0
  private sy = 0
  /** 畫面區的位置、大小（手指按下去的時候量一次） */
  private ox = 0
  private oy = 0
  private vw = 1
  private vh = 1
  /** 上一次的回饋（修對、修錯；震動只震一次） */
  private fbSeen = -Infinity
  /** 寫進 DOM 的狀態（沒變就不寫） */
  private shown = ''
  private offFs: () => void

  constructor(private host: TouchHost) {
    this.joy = h('div', { class: 'joy' }, this.ring, this.knob, this.arrL, this.arrR)
    for (let i = 0; i < FX_N; i++) {
      const el = h('i', {})
      this.fx.push(el)
      this.fxLayer.append(el)
    }
    const acts = h('div', { class: 'tacts' }, this.autoBtn, this.lightBtn, this.pingBtn)
    const sys = h('div', { class: 'tsys' }, this.menuBtn, this.fullBtn)
    this.el = h('div', { class: 'touch' }, this.pad, this.zone, this.joy, this.fxLayer, acts, sys)

    bindButton(this.pingBtn, () => host.ping())
    bindButton(this.lightBtn, () => host.light())
    bindButton(this.autoBtn, () => host.auto())
    bindButton(this.menuBtn, () => host.menu())
    // 全螢幕要在瀏覽器認的「使用者操作」裡叫：觸控的 pointerdown 不算，要等放開（click）
    bindTap(this.fullBtn, () => toggleFullscreen())
    if (!canFullscreen()) this.fullBtn.classList.add('empty')
    this.offFs = onFullscreen(() => this.fullBtn.classList.toggle('on', isFullscreen()))

    this.bindJoystick()
    this.bindPad()
  }

  /** 每一格：翻覆的時候搖桿旁邊的 ◀ ▶ 亮下一下要甩的那一邊；修對、修錯閃一下、震一下 */
  update(w: World): void {
    const F = w.faults
    const flip = !!w.level && !w.level.done && F.has(FAULT.FLIP) && F.flipE > 0.8
    const want = F.wantLR
    const fb = w.t - F.fbT < 0.18
    const st = !flip ? '' : `shake${want <= 0 ? ' wl' : ''}${want >= 0 ? ' wr' : ''}${fb && F.fbOk ? ' good' : ''}`
    if (st !== this.shown) {
      this.shown = st
      this.joy.className = `joy${this.joyId >= 0 ? ' held' : ''}${st ? ' ' + st : ''}`
    }
    if (F.fbT !== this.fbSeen) {
      this.fbSeen = F.fbT
      if (w.t - F.fbT < 0.1) navigator.vibrate?.(F.fbOk ? 8 : [25, 40, 25])
    }
  }

  /** 全部放開（選單打開、換成鍵盤、轉成直的、視窗失去焦點） */
  releaseAll(): void {
    this.repair.releaseAll()
    if (this.joyId >= 0) this.dropJoy()
  }

  destroy(): void {
    this.offFs()
  }

  private bindJoystick(): void {
    const z = this.zone
    z.addEventListener('pointerdown', (e) => {
      if (this.joyId >= 0 || e.button !== 0) return
      e.preventDefault()
      capture(z, e.pointerId)
      this.measure()
      this.joyId = e.pointerId
      this.R = this.ring.offsetWidth / 2 || 50
      // 搖桿放在拇指下面（整個搖桿留在畫面裡）
      this.cx = clamp(e.clientX - this.ox, this.R + 4, this.vw / 2)
      this.cy = clamp(e.clientY - this.oy, this.R + 4, this.vh - this.R - 4)
      this.joy.classList.add('held')
      this.placeJoy()
      this.moveStick(e.clientX - this.ox, e.clientY - this.oy)
    })
    z.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.joyId) this.moveStick(e.clientX - this.ox, e.clientY - this.oy)
    })
    const up = (e: PointerEvent): void => {
      if (e.pointerId === this.joyId) this.dropJoy()
    }
    z.addEventListener('pointerup', up)
    z.addEventListener('pointercancel', up)
    z.addEventListener('lostpointercapture', up)
  }

  private dropJoy(): void {
    this.joyId = -1
    this.joy.classList.remove('held')
    // 回到左下角的家（CSS 決定在哪裡，避開瀏海、Home 條）
    this.joy.style.left = ''
    this.joy.style.top = ''
    this.knob.style.transform = ''
    this.setStick(0, 0)
  }

  private placeJoy(): void {
    this.joy.style.left = `${this.cx}px`
    this.joy.style.top = `${this.cy}px`
  }

  /** 手指在 (x, y)（畫面區裡的 CSS 像素）→ 搖桿推多少 */
  private moveStick(x: number, y: number): void {
    const R = this.R
    let dx = x - this.cx
    let dy = y - this.cy
    const d = Math.hypot(dx, dy)
    if (d > R) {
      // 手指超出搖桿：搖桿跟著手指走（夾在左半邊、畫面裡面）
      const k = (d - R) / d
      this.cx = clamp(this.cx + dx * k, R + 4, this.vw / 2)
      this.cy = clamp(this.cy + dy * k, R + 4, this.vh - R - 4)
      this.placeJoy()
      dx = x - this.cx
      dy = y - this.cy
    }
    const len = Math.hypot(dx, dy)
    const m = Math.min(1, len / R)
    const kx = len > R ? (dx * R) / len : dx
    const ky = len > R ? (dy * R) / len : dy
    this.knob.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`
    if (len < 1e-6) {
      this.setStick(0, 0)
      return
    }
    // 圓 → 方：斜推到底的時候兩軸都是 1（跟按著兩個方向鍵一樣快）
    const ux = dx / len
    const uy = dy / len
    const s = m / Math.max(Math.abs(ux), Math.abs(uy))
    this.setStick(dead(clamp(ux * s, -1, 1)), -dead(clamp(uy * s, -1, 1)))
  }

  private setStick(x: number, y: number): void {
    if (x === this.sx && y === this.sy) return
    this.sx = x
    this.sy = y
    this.host.stick(x, y)
    if (this.host.live()) this.repair.stick(this.host.world(), x)
  }

  private bindPad(): void {
    const p = this.pad
    p.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      capture(p, e.pointerId)
      this.measure()
      if (!this.host.live()) {
        this.host.idle()
        return
      }
      const x = e.clientX - this.ox
      const y = e.clientY - this.oy
      const w = this.host.world()
      this.repair.start(w, e.pointerId, x, y, eventTime(e), Math.min(this.vw, this.vh))
      const k = this.repair.pad
      this.fxX = x
      this.fxY = y
      if (k === FAULT.FREEZE) this.spawn(x, y, '*', 'tap')
      else if (k === FAULT.POWER) this.spawn(x, y, '( )', 'hold')
      else if (k >= 0) this.spawn(x, y, '·', 'dot')
    })
    p.addEventListener('pointermove', (e) => {
      if (!this.host.live()) return
      const x = e.clientX - this.ox
      const y = e.clientY - this.oy
      this.repair.move(this.host.world(), e.pointerId, x, y, eventTime(e))
      const k = this.repair.pad
      if (k < 0 || k === FAULT.FREEZE || k === FAULT.POWER) return
      if (Math.hypot(x - this.fxX, y - this.fxY) < FX_GAP) return
      this.fxX = x
      this.fxY = y
      if (k === FAULT.BREACH) this.spawn(x, y, '*', 'spark')
      else if (k === FAULT.TANGLE) this.spawn(x, y, '≈', 'rub')
      else this.spawn(x, y, '·', 'dot')
    })
    const up = (e: PointerEvent): void => this.repair.end(e.pointerId)
    p.addEventListener('pointerup', up)
    p.addEventListener('pointercancel', up)
  }

  /** 噴一個字（輪流用先建好的元素；兩個一樣的動畫輪流換名字，動畫才會從頭播，不用強迫重排版面） */
  private spawn(x: number, y: number, ch: string, cls: string): void {
    const el = this.fx[this.fxI]
    this.fxI = (this.fxI + 1) % FX_N
    this.fxAlt = !this.fxAlt
    if (el.textContent !== ch) el.textContent = ch
    el.className = `${cls} ${this.fxAlt ? 'a' : 'b'}`
    el.style.translate = `${x.toFixed(0)}px ${y.toFixed(0)}px`
  }

  /** 畫面區的位置、大小（手指按下去的時候量；轉方向、全螢幕會變） */
  private measure(): void {
    const r = this.el.getBoundingClientRect()
    this.ox = r.left
    this.oy = r.top
    this.vw = Math.max(1, r.width)
    this.vh = Math.max(1, r.height)
  }
}
