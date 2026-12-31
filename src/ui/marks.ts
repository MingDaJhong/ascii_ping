/**
 * 船上的警示圖標：故障的時候在船身壞掉的地方標一個閃爍的 /!\（ASCII 的三角形驚嘆號），看船就知道哪裡出事，
 * 不用讀文字：
 *   螺旋槳纏住  螺旋槳的後面
 *   螺旋槳損壞  螺旋槳的下面（跟纏住的分開：兩種可以一起來）
 *   舵卡死      船尾的舵上面
 *   船殼破洞    正在補的那一處下面（龍骨底下：不蓋住洞口、裂縫）；點火的時候在船尾的機艙下面
 *   船殼冰封    船身後段的上面（冰快結滿的時候先暗暗地閃，提醒快要凍住了）
 *   系統當機    船頭（燈、聲納罩）的上面
 * 危急的紅色、閃得快。
 * 位置是船身的局部座標（跟著船轉身、翹起來、搖），每一格換算成畫面的位置。
 *
 * 跟按鍵提示（keys.ts）一樣是疊在畫面上的 DOM（操作提示，不屬於世界，畫質、密度不影響）；
 * 每一格都會呼叫 update()：元素先建好，只在值變了的時候才碰 DOM
 */
import { FAULT, SPOTS } from '../core/fault'
import { BU0, toWorld } from '../core/sub'
import type { World } from '../core/world'
import { h } from './stage'

/** 畫面（canvas）在畫面區裡的位置、大小（CSS 像素） */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** 世界座標 (x, y) → 畫面區裡的位置（CSS 像素，寫到 out）：跟畫面一樣，鏡頭（加上畫面晃動）在中間，看得到 viewW × viewH 公尺 */
export function toScreen(w: World, box: Box, x: number, y: number, out: { x: number; y: number }): void {
  out.x = Math.round(box.x + ((x - w.cam.x - w.shake.x) / w.viewW + 0.5) * box.w)
  out.y = Math.round(box.y + (0.5 - (y - w.cam.y - w.shake.y) / w.viewH) * box.h)
}

/** 點火的時候 /!\ 標在哪裡（局部座標 u：船尾的機艙） */
const IGNITE_U = -11
/** 冰結到多少就先提醒（還沒凍住） */
const ICE_WARN = 0.6

interface Mark {
  el: HTMLElement
  /** 哪一種故障、標在船身的哪裡（局部座標 u 船頭方向、v 往上；破洞的 u 照洞的位置） */
  k: number
  u: number
  v: number
  /** 上一次寫進 DOM 的位置、樣子（沒變就不寫） */
  px: number
  py: number
  cls: string
}

const MARKS: readonly [number, number, number][] = [
  [FAULT.TANGLE, BU0 - 3.6, 0],
  [FAULT.PROP, BU0 + 1, -6],
  [FAULT.JAM, -15.5, 7],
  [FAULT.BREACH, 0, -7.5],
  [FAULT.FREEZE, -8, 6.5],
  [FAULT.POWER, 13, 6],
]

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class FaultMarks {
  readonly el: HTMLElement
  private marks: Mark[] = []

  constructor() {
    this.el = h('div', { class: 'marks', 'aria-hidden': 'true' })
    for (const [k, u, v] of MARKS) {
      const el = h('span', { class: 'empty' }, h('b', {}, '/!\\'))
      this.el.append(el)
      this.marks.push({ el, k, u, v, px: NaN, py: NaN, cls: 'empty' })
    }
  }

  update(w: World, box: Box): void {
    const F = w.faults
    const lv = w.level
    const on = !!lv && !lv.done && box.w > 0
    const pose = on ? w.pose() : null
    for (let i = 0; i < this.marks.length; i++) {
      const m = this.marks[i]
      const sev = F.sev[m.k]
      // 冰封之前：冰快結滿的時候先暗暗地閃
      const pre = m.k === FAULT.FREEZE && sev === 0 && w.hullIce >= ICE_WARN
      // 轉水密門手輪的時候不用標：手輪就圍著整艘船，再閃會跟手輪的說明疊在一起
      const hide = m.k === FAULT.BREACH && F.wheelShown(w.t)
      const cls = !pose || hide || (sev === 0 && !pre) ? 'empty' : sev >= 3 ? 'crit' : pre ? 'pre' : ''
      if (cls !== m.cls) {
        m.el.className = cls
        m.cls = cls
      }
      if (!pose || cls === 'empty') continue
      toWorld(pose, m.k === FAULT.BREACH ? (F.igniting ? IGNITE_U : F.spotU[Math.min(SPOTS - 1, F.spotK)]) : m.u, m.v, tmp)
      toScreen(w, box, tmp.x, tmp.y, scr)
      if (scr.x === m.px && scr.y === m.py) continue
      m.px = scr.x
      m.py = scr.y
      m.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
    }
  }
}
