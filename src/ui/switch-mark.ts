/**
 * 開關的圖標（左上角，船況的右邊，鍵盤的時候才出現；觸控右下角本來就有「自動」「燈」兩顆鈕）：自動聲納、探照燈現在開著還是關著，
 * 前面一顆鍵帽寫按哪個鍵切換。以前要按 Esc 才看得到按鍵，開著還是關著只能看畫面猜。
 *
 *   ┌─┐          ┌─┐
 *   │P│ ●)))     │L│ ▬◗≡≡
 *   └─┘          └─┘
 *
 * 開著：聲波、光束亮著；關著：聲波、光束不見，整個暗下來；開著但是沒電、當機、電壓干擾（按了也沒用）：虛線框。
 * 真的發出一個 ping，聲波跟著掃一次。滑鼠點也可以切換。值變了才碰 DOM（每一格都會呼叫 update()）
 */
import { FAULT } from '../core/fault'
import type { World } from '../core/world'
import { bindTap } from '../platform/input'
import { h } from './stage'

/** 不能用（沒電……）0、關著 1、開著 2 → class */
const STATE = ['sw dead', 'sw', 'sw on']

export class SwitchMark {
  readonly el: HTMLElement
  private readonly auto: HTMLElement
  private readonly lamp: HTMLElement
  private autoWas = -1
  private lampWas = -1
  private pinged = -1
  /** 兩個一樣的動畫輪流用：同一個 class 拿掉再加回去，瀏覽器不會重播 */
  private flip = false

  constructor(onAuto: () => void, onLamp: () => void) {
    const icon = (cls: string, body: string, rays: readonly string[]): HTMLElement =>
      h('span', { class: `sw-i ${cls}`, 'aria-hidden': 'true' }, h('b', {}, body), ...rays.map((r) => h('i', {}, r)))
    this.auto = h('button', { type: 'button', class: 'sw', title: '自動聲納（P）', 'aria-label': '自動聲納（P）' },
      h('kbd', {}, 'P'), icon('sonar', '●', [')', ')', ')']))
    this.lamp = h('button', { type: 'button', class: 'sw', title: '探照燈（L）', 'aria-label': '探照燈（L）' },
      h('kbd', {}, 'L'), icon('lamp', '▬◗', ['≡', '≡']))
    bindTap(this.auto, onAuto)
    bindTap(this.lamp, onLamp)
    this.el = h('div', { class: 'switches' }, this.auto, this.lamp)
  }

  update(w: World): void {
    const out = w.powerless || w.faults.has(FAULT.POWER)
    const a = !w.autoPing ? 1 : out || w.jammed ? 0 : 2
    const l = !w.sub.light ? 1 : out ? 0 : 2
    const ping = w.pingCount !== this.pinged
    if (a !== this.autoWas || ping) {
      if (a !== this.autoWas) this.auto.setAttribute('aria-pressed', String(w.autoPing))
      if (ping) this.flip = !this.flip
      this.autoWas = a
      this.pinged = w.pingCount
      this.auto.className = `${STATE[a]} ${this.flip ? 'pa' : 'pb'}`
    }
    if (l !== this.lampWas) {
      this.lampWas = l
      this.lamp.setAttribute('aria-pressed', String(w.sub.light))
      this.lamp.className = STATE[l]
    }
  }
}
