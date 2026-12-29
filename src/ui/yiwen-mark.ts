/**
 * 幫異文找東西的時候，疊在畫面上的兩樣（規則在 core/level/yiwen.ts）：
 *   RelicRow   左上船況的一行：三件遺物各是哪個字、怎麼找（圖標跟旁邊 P、L 的開關一樣：聲波、關著的燈、亮著的燈），
 *              還沒圈出來的是空的，帶在船上的亮起來，還牠了的變綠
 *   YiwenMark  牠在畫面外面、又該去找牠的時候（帶著牠的東西、等著開砲），畫面邊上一個粉紅色的箭頭指著牠
 *
 * 跟別的儀表一樣是 DOM，值變了才碰
 */
import { RELIC, RELICS } from '../core/level/den'
import { REL, YW, type Yiwen } from '../core/level/yiwen'
import type { World } from '../core/world'
import type { Box } from './marks'
import { RuneEl, State } from './rune'
import { h, setText } from './stage'

/** 怎麼找：圖標（字的樣子跟 switch-mark.ts 一樣）、class、海圖上寫的字 */
const HOW: Record<number, readonly [string, string, string]> = {
  [RELIC.SONAR]: ['●))', 'sonar', '聲納'],
  [RELIC.DARK]: ['▬◗', 'dark', '關燈'],
  [RELIC.LAMP]: ['▬◗≡', 'lamp', '開燈'],
}
export const relicHow = (kind: number): string => HOW[kind][2]

/** 這一件現在怎樣：還不知道、圈出來了、帶在船上、還牠了 */
const stateOf = (Y: Yiwen, i: number): string => {
  const { st, found } = Y.relics[i]
  return st >= REL.FLY ? 'back' : st === REL.CARRY ? 'got' : Y.told(i) || found ? 'told' : 'hid'
}

export class RelicRow {
  readonly el: HTMLElement
  private readonly items: { st: State; rune: RuneEl; how: HTMLElement; hs: State }[] = []

  constructor() {
    const v = h('span', { class: 'v' })
    for (let i = 0; i < RELICS; i++) {
      const rune = new RuneEl()
      const how = h('i')
      const el = h('span', { class: 'ri' }, rune.el, how)
      v.append(el)
      this.items.push({ st: new State(el, 'ri'), rune, how, hs: new State(how, 'rh') })
    }
    this.el = h('div', { class: 'gauge relics hidden' }, h('span', { class: 'k' }, '遺物'), v)
  }

  /** 儀表更新的時候叫 */
  update(w: World): void {
    const Y = w.level?.yiwen
    // 聽懂第一句、撿到第一件以後才出現（一開始就寫的話不知道在講什麼），開完砲就收起來
    const on = !!Y && !w.level!.done && Y.state < YW.FIRE && (Y.lines > 0 || Y.relics.some((r) => r.found))
    this.el.classList.toggle('hidden', !on)
    if (!on || !Y) return
    for (let i = 0; i < RELICS; i++) {
      const o = this.items[i]
      const r = Y.relics[i]
      const s = stateOf(Y, i)
      o.st.set(s)
      o.rune.set(s === 'hid' ? -1 : r.rune)
      // 撿到了就不用再寫怎麼找
      const find = s === 'told'
      o.hs.set(find ? HOW[r.kind][1] : '')
      setText(o.how, find ? HOW[r.kind][0] : s === 'hid' ? '？' : s === 'got' ? '帶著' : '✓')
    }
  }
}

/** 離畫面的邊幾個像素；上面多留一點（船況、據點那一排） */
const PAD = 34
const PAD_TOP = 92
/** 牠的中心離畫面的邊幾公尺以內就不用指了（身體看得到一半） */
const SEEN = 6
const ARROWS = ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘']

export class YiwenMark {
  readonly el: HTMLElement
  private readonly arrow = h('b')
  private readonly rune = new RuneEl()
  private readonly st: State
  private px = NaN
  private py = NaN

  constructor() {
    this.el = h('div', { class: 'ywm off', 'aria-hidden': 'true' }, h('span', {}, this.arrow, this.rune.el))
    this.st = new State(this.el, 'ywm')
    // 一開始就藏著：State 要知道，不然第一次要顯示的時候以為沒變、不會動手
    this.st.set('off')
  }

  update(w: World, box: Box): void {
    const Y = w.level?.yiwen
    if (!Y || w.level!.done || box.w <= 0 || Y.grab || Y.thrown || !(Y.state === YW.CHARGE || (Y.state === YW.SEEK && Y.carrying > 0))) {
      this.st.set('off')
      return
    }
    const { x, y } = Y.home
    const dx = x - w.cam.x - w.shake.x
    const dy = y - w.cam.y - w.shake.y
    if (Math.abs(dx) < w.viewW / 2 - SEEN && Math.abs(dy) < w.viewH / 2 - SEEN) {
      this.st.set('off')
      return
    }
    this.st.set('')
    const a = Math.atan2(dy, dx)
    setText(this.arrow, ARROWS[(((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8)])
    // 指的是帶著的那一件（牠要的）；三件都還了的話是第一件的字（成績卡上的印記也是它）
    this.rune.set((Y.relics.find((r) => r.st === REL.CARRY) ?? Y.relics[0]).rune)
    // 從畫面中間往牠那邊，碰到邊為止
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    const ux = Math.cos(a)
    const uy = -Math.sin(a)
    const kx = Math.abs(ux) > 1e-6 ? (box.w / 2 - PAD) / Math.abs(ux) : Infinity
    const ky = Math.abs(uy) > 1e-6 ? (box.h / 2 - (uy < 0 ? PAD_TOP : PAD)) / Math.abs(uy) : Infinity
    const k = Math.min(kx, ky)
    const px = Math.round(cx + ux * k)
    const py = Math.round(cy + uy * k)
    if (px === this.px && py === this.py) return
    this.px = px
    this.py = py
    this.el.style.transform = `translate(${px}px, ${py}px)`
  }
}
