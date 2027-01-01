/**
 * 船被怪物打壞（千眼咬滿三口、井主拍碎），焊完船殼以後的後半段：水密門的手輪圍著整艘船（規則在 core/fault.ts 的 WHEEL_V）。
 *
 *   外圈  鋼的手輪：按對一次轉一格，旁邊的鋼閂推進去一根、上面的燈變綠；按錯退開一根（燈閃紅）。六根都鎖上就好了，不用另外的進度條
 *   裡面  一圈刻度，指針掃進亮的那一段就按（鍵盤空白鍵、觸控點哪裡都可以）。每鎖上一根，指針就反過來轉
 *         （尾巴在後面那一邊，看得出往哪裡轉），最後兩根的時候亮的那一段自己也會滑
 *   船底下  兩行說明、按鈕（跟別的搶修提示同一種，gauges.ts）
 *
 * 跟別的搶修提示一樣用字元畫（ascii-panel.ts）：底是黑的，鋼圈照潛水艇的那盞燈打光。畫面震動的時候它不跟著震：轉盤不能晃（使用者要的）
 */
import { type Faults, WHEEL_N } from '../core/fault'
import { BODY_MID } from '../core/level/plan'
import type { World } from '../core/world'
import { INK, Panel, TAU } from './ascii-panel'
import { cap, gem, socket, SPACE_W } from './gauges'
import type { Box } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

/** 圈的半徑：船的中間往外幾公尺（半艘船 17 公尺）；很矮、很窄的畫面最多佔短邊幾成 */
const RADIUS_M = 21
const FIT = 0.4
/** 圈的半徑（畫布的單位）、CSS 裡是幾 em（說明的位置）；整張圖多大、中心在哪裡 */
const R = 40
const EM = 10
const W = 101
const CX = W / 2
const CY = 50
const H = 2 * CY
/** 手輪的內緣、外緣，一圈幾段握把、一段上面幾條防滑的溝；刻度那一圈的內緣、外緣 */
const RIM = [R + 0.4, R + 4] as const
const GRIPS = 12
const KNURL = 5
const TRACK = [R - 6, R - 1.4] as const
const TICKS = 120
/** 鋼閂：尖端離中心多遠（鎖上的頂著手輪、還沒鎖的、剛退開的多出去多少）；多粗、多長，後面座子的內緣、外緣，燈在哪裡 */
const BOLT = [44, 46.2, 0.7] as const
const BAR = [2.6, 4] as const
const SEAT = [46.8, 50.2] as const
const GEM_R = 48.6
/** 指針後面的餘光幾圈長（掃過去的感覺，跟聲納一樣） */
const TAIL = 0.09
/** 細長的指針；外面一圈黑的（疊在亮的那一段上面也看得到） */
const HAND = [0, -R + 1, 0.35, -R + 2, 0.8, -R + 9, -0.8, -R + 9, -0.35, -R + 2]
const SHADE = [0.4, -R + 0.6, 1.1, -R + 2, 1.7, -R + 9.4, -1.7, -R + 9.4, -1.1, -R + 2, -0.4, -R + 0.6]
/** 回饋閃多久、亮的那一段餘光多久、退開的那一根紅多久（秒）；手輪轉一格多快 */
const FB = 0.3
const POP = 0.4
const OUT = 0.45
const TURN = 11
/** 按鈕的上緣 */
const KEY_Y = 72

const HOW = '別的艙也進水了：把水密門鎖緊\n指針掃進亮的那一段就'
const HOW_KEYS = `${HOW}按空白鍵`
const HOW_TOUCH = `${HOW}點一下`

export class WheelDial {
  readonly el: HTMLElement
  private readonly st: State
  private readonly p = new Panel(W, H, () => this.frame())
  private readonly how = h('div', { class: 'wh' })
  private readonly under = h('div', { class: 'wu' }, this.how)
  /** 現在畫著鎖上幾根（NaN = 沒在顯示）；手輪轉到第幾圈、不動的部分是照幾圈畫的 */
  private n = NaN
  private rim = 0
  private drawn = NaN
  /** 剛按中的那一段：留一下餘光（一按中，亮的那一段馬上換地方，看不出按到了）；剛退開的那一根 */
  private at = 0
  private wide = 0
  private popAt = 0
  private popW = 0
  private popT = -9
  private outT = -9
  private was = 0
  private px = NaN
  private py = NaN
  private r = NaN
  /** 用鍵盤：下面有按鈕 */
  private kb = false

  constructor() {
    this.el = h('div', { class: 'wheel off', 'aria-hidden': 'true' }, this.p.el, this.under)
    this.st = new State(this.el, 'wheel', 'off')
  }

  /** 每一格。kb：用鍵盤（不是的話不畫按鈕：點哪裡都可以）。回傳有沒有顯示 */
  update(w: World, box: Box, kb: boolean): boolean {
    const F = w.faults
    const { t } = w
    if (!w.level || w.level.done || box.w <= 0 || !F.wheelShown(t)) {
      this.st.set('off')
      this.n = NaN
      return false
    }
    const { p } = this
    const { bolts } = F
    this.st.set(F.wheel ? '' : 'full')
    this.place(w, box)
    setText(this.how, kb ? HOW_KEYS : HOW_TOUCH)
    const dt = Math.max(0, Math.min(0.1, t - this.was))
    this.was = t
    if (Number.isNaN(this.n)) this.rim = bolts / WHEEL_N
    else if (bolts > this.n) {
      this.popAt = this.at
      this.popW = this.wide
      this.popT = t
    } else if (bolts < this.n) this.outT = t
    this.n = bolts
    const to = bolts / WHEEL_N
    const rim = this.rim + (to - this.rim) * (1 - Math.exp(-TURN * dt))
    this.rim = Math.abs(to - rim) < 0.001 ? to : rim
    if (kb !== this.kb) {
      this.kb = kb
      this.drawn = NaN
    }
    if (this.rim !== this.drawn) p.redraw(!Number.isNaN(this.drawn))

    const lock = F.wheel && t < F.qteLock
    const hot = F.wheel && F.qteIn(t)
    const fine = !F.wheel || (t - F.fbT < FB && F.fbOk && bolts > 0)
    p.swap(INK.LIT, lock ? INK.BAD : INK.LIT)
    p.swap(INK.HAND, lock ? INK.BAD : INK.HAND)
    p.swap(INK.TAIL, lock ? INK.BAD : INK.TAIL)
    // 按對：刻度外面那一圈亮一下綠的；六根都鎖上了：整圈綠的，留一下再換成點火碼
    p.swap(INK.RIM, lock ? INK.BAD : fine ? INK.OK : INK.RIM)
    p.begin()
    this.bolts(F, t)
    const u = (t - this.popT) / POP
    if (u < 1) {
      p.glow = true
      p.ring(CX, CY, TRACK[0], TRACK[1], this.popAt - this.popW / 2, this.popAt + this.popW / 2, INK.GLEAM, 0.7 * (1 - u))
      p.glow = false
    }
    if (F.wheel) {
      const a = (this.at = F.wheelAt(t))
      const half = (this.wide = F.wheelW) / 2
      const edge = 0.7 / (TAU * R)
      const ink = hot ? INK.NOW : INK.LIT
      const x = F.wheelPos(t)
      p.glow = true
      if (F.wheelV > 0) p.ring(CX, CY, TRACK[0], TRACK[1], x - TAIL, x, INK.TAIL, 0.5, 0)
      else p.ring(CX, CY, TRACK[0], TRACK[1], x, x + TAIL, INK.TAIL, 0, 0.5)
      p.glow = false
      p.ring(CX, CY, TRACK[0], TRACK[1], a - half, a + half, ink, hot ? 0.62 : 0.45)
      p.ring(CX, CY, TRACK[0], TRACK[1], a - half - edge, a - half, ink, 1.2)
      p.ring(CX, CY, TRACK[0], TRACK[1], a + half, a + half + edge, ink, 1.2)
      p.poly(SHADE, CX, CY, x, INK.HAND, 0)
      p.poly(HAND, CX, CY, x, INK.HAND, 1.15)
    }
    if (kb) cap(p, (W - SPACE_W) / 2, KEY_Y, 'space', !F.wheel ? 'done' : lock ? 'lock' : hot ? 'hot' : 'wait', lock)
    p.end()
    return true
  }

  /** 圈上的第 u 圈、離中心 r 的點（c = 0 左右、1 上下） */
  private at2(u: number, r: number, c: number): number {
    return c ? CY - r * Math.cos(u * TAU) : CX + r * Math.sin(u * TAU)
  }

  /** 不動的部分：刻度、手輪（按對一次轉一格，轉的時候每一格重畫）、鋼閂的座子、按鈕的座子 */
  private frame(): void {
    const { p, rim } = this
    this.drawn = rim
    p.shade((x, y) => {
      const r = Math.hypot(x - CX, y - CY)
      return r > TRACK[0] - 0.8 && r < RIM[1]
    })
    p.ring(CX, CY, TRACK[0] - 0.8, TRACK[0] - 0.4, 0, 1, INK.MARK, 0.3)
    p.ring(CX, CY, TRACK[1], TRACK[1] + 0.7, 0, 1, INK.RIM, 1, 1, -1)
    for (let k = 0; k < TICKS; k++) {
      const u = k / TICKS
      const big = k % 30 === 0
      const mid = k % 10 === 0
      const r = TRACK[1] - (big ? 4 : mid ? 2.8 : 1.4)
      p.line(this.at2(u, r, 0), this.at2(u, r, 1), this.at2(u, TRACK[1] - 0.3, 0), this.at2(u, TRACK[1] - 0.3, 1), 0.35, INK.MARK, big ? 0.9 : mid ? 0.7 : 0.35)
    }
    // 手輪：圓的鋼圈；握把那幾段上面有防滑的溝
    p.ring(CX, CY, RIM[0], RIM[1], 0, 1, INK.STEEL, 1.05, 1.05, 1)
    for (let k = 0; k < GRIPS; k++) {
      for (let e = 0; e < KNURL; e++) {
        const u = (k + 0.5 + (0.46 * (e - (KNURL - 1) / 2)) / KNURL) / GRIPS + rim
        p.line(this.at2(u, RIM[0] + 0.5, 0), this.at2(u, RIM[0] + 0.5, 1), this.at2(u, RIM[1] - 0.5, 0), this.at2(u, RIM[1] - 0.5, 1), 0.5, INK.STEEL, 0.08)
      }
    }
    p.solid = true
    for (let k = 0; k < WHEEL_N; k++) {
      const u = (k + 0.5) / WHEEL_N
      const half = 3.2 / (TAU * R)
      p.ring(CX, CY, SEAT[0], SEAT[1], u - half, u + half, INK.IRON, 0.9, 0.9, 1)
    }
    p.solid = false
    if (this.kb) socket(p, (W - SPACE_W) / 2, KEY_Y, true)
  }

  /** 鋼閂在手輪外面，左右各三根，朝著圓心（正上方、正下方留給說明和船）。沒鎖的退在外面、燈是暗的，鎖上的推進去頂著手輪、燈是綠的 */
  private bolts(F: Faults, t: number): void {
    const { p } = this
    const out = (t - this.outT) / OUT
    for (let k = 0; k < WHEEL_N; k++) {
      const on = k < F.bolts
      const bad = k === F.bolts && out < 1
      const r = on ? BOLT[0] : BOLT[1] + (bad ? BOLT[2] * (1 - out) : 0)
      const u = (k + 0.5) / WHEEL_N
      const e = r + BAR[0] / 2
      p.line(this.at2(u, e, 0), this.at2(u, e, 1), this.at2(u, e + BAR[1] - BAR[0], 0), this.at2(u, e + BAR[1] - BAR[0], 1), BAR[0], INK.STEEL, 1.25, true)
      gem(p, this.at2(u, GEM_R, 0), this.at2(u, GEM_R, 1), on || bad ? 1 : 0, bad ? INK.BAD : INK.OK)
    }
  }

  /** 圍著船（不算畫面的震動），整圈都要在畫面裡 */
  private place(w: World, box: Box): void {
    const r = Math.min((RADIUS_M * box.w) / w.viewW, FIT * box.w, FIT * box.h)
    const keep = (v: number, lo: number, hi: number): number => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)))
    const m = 1.12 * r
    const x = keep(box.x + ((w.sub.x - w.cam.x) / w.viewW + 0.5) * box.w, box.x + m, box.x + box.w - m)
    const y = keep(box.y + (0.5 - (w.sub.y + BODY_MID - w.cam.y) / w.viewH) * box.h, box.y + m, box.y + box.h - m)
    if (r !== this.r) {
      this.r = r
      this.p.size(r / R)
      const { unit: cell } = this.p
      this.el.style.fontSize = `${((R * cell) / EM).toFixed(3)}px`
      this.p.el.style.left = `${-CX * cell}px`
      this.p.el.style.top = `${-CY * cell}px`
    }
    if (Math.abs(x - this.px) < 0.2 && Math.abs(y - this.py) < 0.2) return
    this.px = x
    this.py = y
    this.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
  }
}
