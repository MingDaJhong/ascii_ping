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
import { BODY_MID } from '../core/level/plan'
import { BU0, BU1, BV1, toWorld } from '../core/sub'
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

/** 船旁邊的圖標標在哪裡（離船的原點幾公尺）：左右兩邊（船尾、船頭最遠大約 17 公尺，再空一點）、正下方 */
export const SIDE = 19
export const BELOW = 10
/** 0～n 個 ch 排成一條（圖標的量表用；先排好，每一格不組字串） */
export const runs = (ch: string, n: number): string[] => Array.from({ length: n + 1 }, (_, k) => ch.repeat(k))

/** 提示的中心對著指揮塔（局部座標 u，大約在指揮塔頂的中間） */
const SAIL_C = 1.3
/** 提示的底離天線頂多高（公尺）：剛好在船的上面，不會蓋住指揮塔 */
const LIFT = 1.2
/** 船身從中間到最遠的那一頭、到天線頂（公尺）：翹起來的時候提示照這個往上移，不會蓋住翹起來的船頭（船尾） */
const HALF_L = Math.max(-BU0, BU1)
const HALF_H = BV1 - BODY_MID

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

/**
 * 疊在畫面上的圖標、提示放在哪裡：記著上一次寫的，沒動就不碰 DOM。
 * beside() 放在船旁邊（圖標）；above() 放在船的正上方（按鍵、手勢、跟異文說話的提示），上面放不下就往下移
 */
export class Pin {
  /** above()：不能蓋到的東西（上面中間的信標那一行，sonar-scene.ts 設定） */
  avoid: HTMLElement | null = null
  /** above()：整組多高、avoid 的下緣（CSS 像素，measure() 量） */
  private tall = 0
  private roof = -Infinity
  private x = NaN
  private y = NaN
  private readonly el: HTMLElement

  constructor(el: HTMLElement) {
    this.el = el
  }

  /** 放在畫面區的 (x, y)（CSS 像素） */
  to(x: number, y: number): void {
    if (x === this.x && y === this.y) return
    this.x = x
    this.y = y
    this.el.style.transform = `translate(${x}px, ${y}px)`
  }

  /** 離船的原點往右 dx、往上 dy 公尺 */
  beside(w: World, box: Box, dx: number, dy: number): void {
    toWorld(w.pose(), 0, 0, tmp)
    toScreen(w, box, tmp.x + dx, tmp.y + dy, scr)
    this.to(scr.x, scr.y)
  }

  /** 內容、畫面的大小變了才叫（會強制排版）：重量整組多高（inner）、avoid 的下緣在哪裡（沒有、藏起來的話不用躲） */
  measure(inner: HTMLElement): void {
    const { avoid } = this
    this.tall = inner.offsetHeight
    this.roof = -Infinity
    if (!avoid || avoid.offsetParent === null) return
    // 換成提示的座標：提示的 offsetParent 左上角是 0，跟 box 一樣
    const host = this.el.offsetParent
    this.roof = avoid.getBoundingClientRect().bottom - (host ? host.getBoundingClientRect().top : 0)
  }

  /**
   * 船的正上方：對著指揮塔，底在天線頂再高一點。高度照船身的中間算（不照天線頂轉）：
   * 平常的俯仰、搖晃不會讓提示上上下下；翹起來（被噴斜）的時候照翹了多少往上移（翹到垂直的時候在翹起來的那一頭上面）
   */
  above(w: World, box: Box): void {
    toWorld(w.pose(), SAIL_C, BODY_MID, tmp)
    const a = w.tilt
    toScreen(w, box, tmp.x, tmp.y + HALF_L * Math.abs(Math.sin(a)) + HALF_H * Math.abs(Math.cos(a)) + LIFT, scr)
    // 矮的畫面、船翹起來的時候船上面放不下：往下移，貼著畫面的上緣、信標那一行的下面（不要跑出去、不要疊在一起）
    this.to(scr.x, Math.max(scr.y, Math.max(box.y, this.roof) + this.tall + 4))
  }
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
  pin: Pin
  /** 上一次寫進 DOM 的樣子（沒變就不寫） */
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

export class FaultMarks {
  readonly el: HTMLElement
  private marks: Mark[] = []

  constructor() {
    this.el = h('div', { class: 'marks', 'aria-hidden': 'true' })
    for (const [k, u, v] of MARKS) {
      const el = h('span', { class: 'empty' }, h('b', {}, '/!\\'))
      this.el.append(el)
      this.marks.push({ el, k, u, v, pin: new Pin(el), cls: 'empty' })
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
      m.pin.to(scr.x, scr.y)
    }
  }
}
