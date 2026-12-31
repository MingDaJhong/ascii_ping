/**
 * 船被怪物打壞（千眼咬滿三口、井主拍碎），焊完船殼以後的後半段：水密門的手輪圍著整艘船（規則在 core/fault.ts 的 WHEEL_V）。
 *
 *   外圈  鐵的手輪：按對一次轉一格，旁邊的門栓滑進去一根、變綠；按錯彈開一根（閃紅）。六根都鎖上就好了，不用另外的進度條
 *   裡面  一圈刻度，指針掃進亮的那一段就按（鍵盤空白鍵、觸控點哪裡都可以）。每鎖上一根，指針就反過來轉
 *         （尾巴在後面那一邊，看得出往哪裡轉），最後兩根的時候亮的那一段自己也會滑
 *   船底下  兩行說明、鍵帽（跟別的搶修提示同一種，gauges.ts：現在按就對了的時候反白）
 *
 * 跟別的搶修提示一樣用字元畫（ascii-panel.ts）、同一套顏色。畫面震動的時候它不跟著震：轉盤不能晃（使用者要的）
 */
import { type Faults, WHEEL_N } from '../core/fault'
import { BODY_MID } from '../core/level/plan'
import type { World } from '../core/world'
import { INK, Panel } from './ascii-panel'
import { cap, SPACE_W } from './gauges'
import type { Box } from './marks'
import { State } from './rune'
import { h, setText } from './stage'
import { TAU } from './svg'

/** 圈的半徑：船的中間往外幾公尺（半艘船 17 公尺）；很矮、很窄的畫面最多佔短邊幾成 */
const RADIUS_M = 21
const FIT = 0.4
/** 圈的半徑是幾格、CSS 裡是幾 em（說明的位置）；整張圖幾格、中心在哪裡（x 是欄、y 是列 × 2） */
const R = 40
const EM = 10
const W = 101
const H = 50
const CX = W / 2
const CY = H
/** 手輪的內緣、外緣，一圈幾個握把；刻度那一圈的內緣、外緣 */
const RIM = [R + 0.6, R + 4] as const
const GRIPS = 24
const TRACK = [R - 6, R - 2.2] as const
const TICKS = 60
const TICK = [124, 47, 47, 45, 92, 92]
/** 門栓：幾格寬、離中心多遠（鎖上的、還沒鎖的、剛彈開的多出去多少） */
const BOLT_W = 6
const BOLT = [43.6, 46.6, 2.4] as const
/** 指針後面的尾巴幾圈長（掃過去的感覺，跟聲納一樣） */
const TAIL = 0.13
const HAND = [0, -R + 0.2, 3.4, -R + 9.8, 0, -R + 7.4, -3.4, -R + 9.8]
/** 回饋閃多久、亮的那一段散開多久、彈開的那一根紅多久（秒）；手輪轉一格多快 */
const FB = 0.3
const POP = 0.4
const OUT = 0.45
const TURN = 11
/** 鍵帽在第幾列 */
const KEY_J = 36

const HOW = '別的艙也進水了：把水密門鎖緊\n指針掃進亮的那一段就'
const HOW_KEYS = `${HOW}按空白鍵`
const HOW_TOUCH = `${HOW}點一下`

export class WheelDial {
  readonly el: HTMLElement
  private readonly st: State
  private readonly p = new Panel(W, H)
  private readonly how = h('div', { class: 'wh' })
  private readonly under = h('div', { class: 'wu' }, this.how)
  /** 現在畫著鎖上幾根（NaN = 沒在顯示）；手輪轉到第幾圈、不動的部分是照幾圈畫的 */
  private n = NaN
  private rim = 0
  private drawn = NaN
  /** 剛按中的那一段：往外散開（一按中，亮的那一段馬上換地方，看不出按到了）；剛彈開的那一根 */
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

  constructor() {
    const { p } = this
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const r = Math.hypot(i + 0.5 - CX, 2 * j + 1 - CY)
        if (r > TRACK[0] - 2.5 && r < RIM[1] + 1) p.shade(i, j)
      }
    }
    this.el = h('div', { class: 'wheel off', 'aria-hidden': 'true' }, p.el, this.under)
    this.st = new State(this.el, 'wheel')
    this.st.set('off')
  }

  /** 每一格。kb：用鍵盤（不是的話不畫鍵帽：點哪裡都可以）。回傳有沒有顯示 */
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
    if (this.rim !== this.drawn) this.frame()

    const lock = F.wheel && t < F.qteLock
    const hot = F.wheel && F.qteIn(t)
    const fine = !F.wheel || (t - F.fbT < FB && F.fbOk && bolts > 0)
    p.swap(INK.LIT, lock ? INK.BAD : INK.LIT)
    p.swap(INK.HAND, lock ? INK.OUCH : INK.HAND)
    p.swap(INK.TAIL, lock ? INK.BAD : INK.TAIL)
    p.swap(INK.EDGE, fine ? INK.GREEN : INK.EDGE)
    // 六根都鎖上了：整圈變綠，留一下再換成點火碼
    p.swap(INK.IRON, F.wheel ? INK.IRON : INK.BEAD)
    p.begin()
    this.bolts(F, t)
    const u = (t - this.popT) / POP
    if (u < 1) {
      const o = 0.012 + 0.03 * u
      p.glow = true
      p.ring(CX, CY, TRACK[0] - 1 - 2.5 * u, TRACK[1] + 1 + 2.5 * u, this.popAt - this.popW / 2 - o, this.popAt + this.popW / 2 + o, INK.GLEAM, 0.95 * (1 - u))
      p.glow = false
    }
    if (F.wheel) {
      const a = (this.at = F.wheelAt(t))
      const half = (this.wide = F.wheelW) / 2
      p.ring(CX, CY, TRACK[0] - 1, TRACK[1] + 1, a - half, a + half, hot ? INK.NOW : INK.LIT)
      const x = F.wheelPos(t)
      p.glow = true
      if (F.wheelV > 0) p.ring(CX, CY, TRACK[0], TRACK[1], x - TAIL, x, INK.TAIL, 0.84, 0)
      else p.ring(CX, CY, TRACK[0], TRACK[1], x, x + TAIL, INK.TAIL, 0, 0.84)
      p.glow = false
      p.poly(HAND, CX, CY, x, hot ? INK.CUT : INK.HAND)
      if (kb) cap(p, (W - SPACE_W) >> 1, KEY_J, 'space', lock ? 'lock' : hot ? 'hot' : 'wait', t, lock)
    }
    p.end()
    return true
  }

  /** 不動的部分：刻度、手輪（按對一次轉一格，轉的時候每一格重畫） */
  private frame(): void {
    const { p, rim } = this
    this.drawn = rim
    p.wipe(false)
    for (let k = 0; k < TICKS; k++) {
      const u = (k / TICKS) * TAU
      // 整 30 度的是一條短線，照角度挑 | / - \ ；其他的一點
      const big = k % 5 === 0
      for (let r = big ? TRACK[0] + 0.5 : TRACK[0] + 1.9; r < TRACK[1]; r += big ? 1.5 : 9) {
        p.put(Math.floor(CX + r * Math.sin(u)), Math.floor((CY - r * Math.cos(u)) / 2), big ? TICK[(k / 5) % 6] : 46, INK.DIM, big ? 0.9 : 0.75)
      }
    }
    p.loop(CX, CY, RIM[0] - 0.3, 0, 1, INK.EDGE, 0.8)
    p.loop(CX, CY, RIM[1] + 0.3, 0, 1, INK.EDGE, 0.8)
    for (let k = 0; k < GRIPS; k++) {
      const a = (k + 0.5) / GRIPS + rim
      // 光從左上角來：亮的那一邊字比較濃
      p.ring(CX, CY, RIM[0] + 0.4, RIM[1] - 0.4, a - 0.3 / GRIPS, a + 0.3 / GRIPS, INK.IRON, 0.82 + 0.18 * Math.cos((a + 0.125) * TAU))
    }
    p.keep()
  }

  /** 門栓在手輪外面，左右各三根（正上方、正下方留給說明和船）。沒鎖的是空的，鎖上的滑進去、變綠 */
  private bolts(F: Faults, t: number): void {
    const { p } = this
    const out = (t - this.outT) / OUT
    for (let k = 0; k < WHEEL_N; k++) {
      const on = k < F.bolts
      const bad = k === F.bolts && out < 1
      const r = on ? BOLT[0] : BOLT[1] + (bad ? BOLT[2] * (1 - out) : 0)
      const u = ((k + 0.5) / WHEEL_N) * TAU
      const i = Math.round(CX + r * Math.sin(u) - BOLT_W / 2)
      const j = Math.round((CY - r * Math.cos(u)) / 2 - 1.5)
      const ink = bad ? INK.RED : on ? INK.GREEN : INK.DIM
      p.rect(i, 2 * j, i + BOLT_W, 2 * j + 6, bad ? INK.BAD : on ? INK.BEAD : INK.FACE)
      p.text(i, j, '.----.', ink)
      p.text(i, j + 1, bad || on ? '|####|' : '|    |', ink)
      p.text(i, j + 2, "'----'", ink)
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
      const { cell } = this.p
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
