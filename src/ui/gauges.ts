/**
 * 搶修提示的儀表（只有電腦；哪一種故障用哪一個在 keys.ts），全部用字元畫（ascii-panel.ts）。
 * 跟水密門的手輪（wheel-dial.ts）同一套樣子：鐵框、暗底的刻度、青綠色亮著的那一段（現在按就反白）、白色的指針拖著尾巴，
 * 好了的是綠的、按錯是紅的。一開始用線條畫，使用者很喜歡，要「多一點 ASCII 的風格，用現在的畫面改」：構圖、顏色都沒有動。
 *
 *   Rail    抓時機的軌道：破洞是兩塊鋼板中間的裂縫（焊上的變成一排括號，像一片疊一片的焊珠）、
 *           冰封是結了冰的軌道（震一次掉一塊冰）、當機是示波器（好得越多波形越高）
 *   Tach    按住試轉的轉速表，切一半的手輪：中間的螺旋槳跟著轉（點火是引擎的飛輪、一道閃電）
 *   KeyRow  照順序按的方向鍵：舵卡死是一根連桿串起來、旁邊的舵慢慢擺正，開機碼是一塊控制板
 *   cap     鍵帽：現在要按的那一顆一下一下往下壓，按過的變綠、留在下面，抓時機的時候整顆反白 = 現在按
 *
 * 手機還是用字畫的卡片（gesture-prompt.ts；使用者決定的：顧慮效能）。都不會晃（按錯只變紅）
 */
import { BOOT_N, BOOT_ROUNDS, CRACK_PASS, FAULT, type FaultKey, type Faults, NEED_ICE, NEED_PROP, NEED_TANGLE, SEQ_KEYS, SEQ_N, SPIN_OVER, SPOTS, WELD_MAX, WHEEL_N } from '../core/fault'
import { hash1 } from '../core/noise'
import { INK, Panel } from './ascii-panel'
import { h } from './stage'
import { TAU } from './svg'

/** 字碼：每一格的流程不要組字串 */
const C = { BLANK: 32, STAR: 42, DASH: 45, DOT: 46, EQ: 61, BAR: 124, LOW: 95, TICK: 39, PLUS: 43, UP: 94 } as const

/** 一種儀表：每一格照故障的狀態更新。size：一格多寬（CSS 像素） */
export interface Gauge {
  readonly el: HTMLElement
  size(cell: number): void
  update(F: Faults, t: number): void
}

/** 修對、按錯的回饋閃多久（秒） */
const FB = 0.22
/** 剛按對 1、剛按錯 -1、沒有 0 */
const flash = (F: Faults, t: number): number => (t - F.fbT >= FB ? 0 : F.fbOk ? 1 : -1)
/** 按錯：亮的那一段、指針變紅；按對：鐵框亮一下 */
function mood(p: Panel, fb: number): void {
  p.swap(INK.LIT, fb < 0 ? INK.BAD : INK.LIT)
  p.swap(INK.HAND, fb < 0 ? INK.OUCH : INK.HAND)
  p.swap(INK.TEXT, fb < 0 ? INK.RED : INK.TEXT)
  p.swap(INK.TAIL, fb < 0 ? INK.BAD : INK.TAIL)
  p.swap(INK.EDGE, fb < 0 ? INK.RED : fb > 0 ? INK.GREEN : INK.EDGE)
}

/** idle 還沒輪到、next 現在按這顆、done 按過了、wait 等時機、hot 就是現在、held 按著、lock 按錯了一下子不能按 */
type KeyState = 'idle' | 'next' | 'done' | 'wait' | 'hot' | 'held' | 'lock'

/** 鍵帽多寬（格）、多高（列：上緣、面、下緣、底座） */
const CAP_W = 9
export const SPACE_W = 21
const CAP_H = 6
const SPACE = 'S P A C E'
/** 方向鍵上的箭頭：三列，跟鍵面一樣寬 */
const ARROW: Partial<Record<FaultKey, readonly string[]>> = {
  up: ['   ^   ', '  /#\\  ', ' /###\\ '],
  down: [' \\###/ ', '  \\#/  ', '   v   '],
  left: ['   /#  ', ' <###  ', '   \\#  '],
  right: ['  #\\   ', '  ###> ', '  #/   '],
}

/** 一顆鍵：左上角在第 i 欄、第 j 列 */
export function cap(p: Panel, i: number, j: number, key: FaultKey, st: KeyState, t: number, bad: boolean): void {
  const space = key === 'space'
  const w = space ? SPACE_W : CAP_W
  const n = space ? 1 : 3
  const down = st === 'done' || st === 'held' || (st === 'next' && t % 0.9 > 0.5)
  const hot = st === 'hot'
  const on = st === 'next' || st === 'held'
  const y = j + (down ? 1 : 0)
  const edge = bad ? INK.RED : on ? INK.WAVE : st === 'done' ? INK.GREEN : hot ? INK.TEXT : INK.DIM
  const face = hot ? INK.FACE_HOT : on ? INK.FACE_ON : st === 'done' ? INK.FACE_OK : INK.FACE
  p.rect(i + 1, 2 * (y + 1), i + w - 1, 2 * (y + 1 + n), face)
  p.put(i, y, C.DOT, edge)
  p.put(i + w - 1, y, C.DOT, edge)
  p.row(i + 1, y, w - 2, C.DASH, edge)
  for (let r = 1; r <= n + (down ? 0 : 1); r++) {
    p.put(i, y + r, C.BAR, edge)
    p.put(i + w - 1, y + r, C.BAR, edge)
  }
  if (!down) p.row(i + 1, y + n + 1, w - 2, C.LOW, edge)
  // 底座：壓下去就看不到了
  const b = y + n + (down ? 1 : 2)
  p.put(i, b, C.TICK, edge, down ? 1 : 0.6)
  p.put(i + w - 1, b, C.TICK, edge, down ? 1 : 0.6)
  p.row(i + 1, b, w - 2, down ? C.DASH : C.EQ, edge, down ? 1 : 0.6)
  if (space) p.text(i + ((w - SPACE.length) >> 1), y + 1, SPACE, bad ? INK.RED : hot ? INK.NOW : on ? INK.TEXT : INK.EDGE, st === 'lock' ? 0.5 : 1)
  else for (let r = 0; r < 3; r++) p.text(i + 1, y + 1 + r, ARROW[key]![r], bad ? INK.RED : on ? INK.TEXT : st === 'done' ? INK.GREEN : INK.EDGE, on || st === 'done' ? 1 : 0.6)
}

/** 進度：第 j 列，從第 x 欄開始 w 格寬。幾組、一組幾格（組跟組中間空寬一點），好了幾格（有小數：退半格、當機自己慢慢恢復） */
function band(p: Panel, j: number, x: number, w: number, done: number, a: number, b = 0, c = 0, d = 0): void {
  const n = a + b + c + d
  const groups = 1 + (b > 0 ? 1 : 0) + (c > 0 ? 1 : 0) + (d > 0 ? 1 : 0)
  const one = (w - (n - groups) - 3 * (groups - 1)) / n
  for (let k = 0, at = x; k < n; k++) {
    if (k > 0) at += k === a || (b > 0 && k === a + b) || (c > 0 && k === a + b + c) ? 3 : 1
    const l = Math.round(at)
    const r = Math.max(l + 1, Math.round((at += one)))
    const f = Math.max(0, Math.min(1, done - k))
    if (f < 1) p.rect(l, 2 * j, r, 2 * j + 2, INK.REST)
    if (f > 0) p.rect(l, 2 * j, l + (r - l) * f, 2 * j + 2, INK.OK)
  }
}

/** 破洞的進度：洞幾道、兩條裂縫各一道，被怪物打壞的後面還有手輪的六根（看得出來還沒完） */
function breachBand(p: Panel, j: number, x: number, w: number, F: Faults): void {
  const more = (F.rounds - 1) * WHEEL_N
  band(p, j, x, w, F.passDone, Math.max(1, F.passAll - more - (SPOTS - 1) * CRACK_PASS), CRACK_PASS, CRACK_PASS, more)
}

/** 軌道：左右各一塊鐵、中間 LEN 格。第幾列：進度、軌道（三列）；軌道的上緣、下緣、中間（一列是 2） */
const RAIL_W = 66
const X0 = 3
const LEN = RAIL_W - 2 * X0
const TOP = 6
const BOT = 12
const MID = 9
const RAIL_H = 12
/** 抓準散開、冰掉下去、焊上那一下亮多久（秒） */
const POP = 0.35
const FALL = 0.5
const WELD = 0.18
/**
 * 指針是另外一小張，整張用 transform 搬：跟著格子走的話每移一點字就換一次，邊緣一直跳，看不準。
 * 幾格寬、幾列高（軌道三列、下面的箭頭兩列），針在正中間那一欄；尾巴拖幾格
 */
const PIN_W = 23
const PIN_H = 5
const PIN = (PIN_W - 1) / 2
const DRAG = 9
/** 電弧的火花：兩張輪流，一秒換幾次 */
const SPARK = [[' \\|/ ', '--@--', ' /|\\ '], [' .|. ', '=-#-=', " '|' "]] as const
const SPARK_HZ = 7

/** 抓時機的軌道（破洞、冰封、當機） */
export class Rail implements Gauge {
  readonly el: HTMLElement
  private readonly p = new Panel(RAIL_W, RAIL_H)
  private readonly pin = new Panel(PIN_W, PIN_H)
  private px = NaN
  private readonly k: number
  /** 現在亮著的幾段（排好的，變了就是換地方了）、每一個焊點什麼時候焊上的 */
  private n = 0
  private readonly at = new Float32Array(WELD_MAX)
  private wide = 0
  private readonly onT = new Float64Array(WELD_MAX).fill(-9)
  private hits = 0
  /** 剛抓準的那幾段：散開 */
  private popN = 0
  private popT = -9
  private popW = 0
  private readonly popAt = new Float32Array(WELD_MAX)
  /** 冰：每一塊什麼時候掉的（還在的是 Infinity）；波形現在多高 */
  private readonly drop = new Float64Array(8).fill(Infinity)
  private amp = 0
  private was = 0

  constructor(k: number) {
    this.k = k
    const { p, pin } = this
    pin.el.classList.add('pin')
    this.el = h('div', { class: 'rail' }, p.el, pin.el)
    p.dark(0, 0, RAIL_W, 7)
    // 兩頭的鐵塊、螺絲、三條鐵線
    for (const x of [0, RAIL_W - X0]) {
      p.rect(x, 0, x + X0, 14, INK.IRON, 0.9)
      p.text(x, 1, '(+)', INK.EDGE)
      p.text(x, 5, '(x)', INK.EDGE)
    }
    for (const j of [0, 2, 6]) p.row(X0, j, LEN, j === 2 ? C.DASH : C.EQ, INK.EDGE, 0.75)
    if (k === FAULT.BREACH) this.steel()
    else {
      for (let i = 3; i < LEN; i += 3) {
        const big = i % 15 === 0
        p.put(X0 + i, 3, big ? C.BAR : C.TICK, INK.DIM, big ? 0.8 : 0.7)
        p.put(X0 + i, 5, big ? C.BAR : C.DOT, INK.DIM, big ? 0.8 : 0.7)
      }
      if (k === FAULT.POWER) for (let i = 1; i < LEN; i += 2) p.put(X0 + i, 4, C.DASH, INK.DIM, 0.4)
    }
    p.keep()
  }

  size(cell: number): void {
    this.p.size(cell)
    this.pin.size(cell)
    this.pin.el.style.top = `${(TOP / 2) * 2 * this.p.cell}px`
    this.px = NaN
  }

  /** 兩塊鋼板，中間一條不規則的裂縫 */
  private steel(): void {
    const { p } = this
    p.rect(X0, TOP, X0 + LEN, TOP + 2, INK.PLATE)
    p.rect(X0, BOT - 2, X0 + LEN, BOT, INK.PLATE)
    for (let i = 3; i < LEN; i += 6) {
      p.put(X0 + i, 3, 111, INK.EDGE, 0.55)
      p.put(X0 + i, 5, 111, INK.EDGE, 0.55)
    }
    // 裂縫：一欄一個字，一段一段歪來歪去的
    let y = MID
    for (let i = 0; i < LEN; i += 2) {
      const to = MID + 1.9 * (hash1(i, 11) - 0.5)
      const s = (to - y) / 2
      for (let k = 0; k < 2; k++) p.dash(X0 + i + k, y + s * (k + 0.5), 2.6 * s, INK.SEAM)
      y = to
    }
  }

  update(F: Faults, t: number): void {
    const { k, p } = this
    const weld = k === FAULT.BREACH
    // 破洞剛全部焊好：焊好的樣子先留一下才換成點火碼（沒有指針）
    const done = weld && F.justWelded(t)
    const now = !done && F.qteIn(t)
    const fb = flash(F, t)
    mood(p, fb)
    p.begin()
    if (weld) breachBand(p, 1, X0, LEN, F)
    else if (k === FAULT.FREEZE) this.frost(F, t)
    else this.scope(F, t)
    if (!done) this.place(F, t)
    this.zones(F, t, done, now)
    this.pin.el.style.visibility = done ? 'hidden' : ''
    if (!done) this.needle(F, t, weld, now, fb)
    cap(p, (RAIL_W - SPACE_W) >> 1, 8, 'space', done ? 'done' : t < F.qteLock ? 'lock' : now ? 'hot' : 'wait', t, fb < 0)
    p.end()
  }

  /** 亮的那幾段換地方了：舊的（抓準的話）散開 */
  private place(F: Faults, t: number): void {
    const weld = this.k === FAULT.BREACH
    const n = weld ? F.weldN : 1
    const a = weld ? F.weldAt[0] : F.qteAt
    if (n === this.n && Math.fround(a) === this.at[0] && F.qteW === this.wide) return
    if (this.n > 0 && F.fbOk && t - F.fbT < 0.1) {
      this.popN = this.n
      this.popT = t
      this.popW = this.wide
      this.popAt.set(this.at)
    }
    this.n = n
    this.wide = F.qteW
    this.hits = 0
    for (let i = 0; i < n; i++) this.at[i] = weld ? F.weldAt[i] : a
    this.onT.fill(-9)
  }

  private zones(F: Faults, t: number, done: boolean, now: boolean): void {
    const { p, k } = this
    const weld = k === FAULT.BREACH
    const u = (t - this.popT) / POP
    if (u < 1) {
      p.glow = true
      for (let i = 0; i < this.popN; i++) {
        const x = X0 + this.popAt[i] * LEN
        const w = (this.popW * LEN) / 2 + 5 * u
        p.rect(x - w, TOP - 2 * u, x + w, BOT + 2 * u, INK.GLEAM, 0.9 * (1 - u))
      }
      p.glow = false
    }
    const on = weld && now ? F.weldOn(t) : now ? 0 : -1
    for (let i = 0; i < this.n; i++) {
      const x = X0 + this.at[i] * LEN
      const w = (this.wide * LEN) / 2
      const ok = done || (weld && (F.weldHit & (1 << i)) !== 0)
      if (!ok) {
        p.rect(x - w, TOP, x + w, BOT, i === on ? INK.NOW : INK.LIT)
        continue
      }
      if (!(this.hits & (1 << i))) {
        this.hits |= 1 << i
        this.onT[i] = t
      }
      // 焊珠：剛焊上的那一下整塊亮
      const q = (t - this.onT[i]) / WELD
      if (q < 1) p.rect(x - w - 1 + q, TOP + 1.5 * q, x + w + 1 - q, BOT - 1.5 * q, INK.NOW)
      else p.rect(x - w, MID - 1, x + w, MID + 1, INK.BEAD)
    }
  }

  /** 指針。now：在反白的那一段裡面，要反過來（暗的）才看得到 */
  private needle(F: Faults, t: number, weld: boolean, now: boolean, fb: number): void {
    const { pin, p } = this
    const right = (t / F.qteT) % 2 < 1
    mood(pin, fb)
    pin.begin()
    pin.rect(right ? PIN - DRAG : PIN + 1, 0, right ? PIN : PIN + 1 + DRAG, 6, INK.TAIL, right ? 0.8 : 0, right ? 0 : 0.8)
    if (weld) {
      const s = SPARK[Math.floor(t * SPARK_HZ) % 2]
      for (let j = 0; j < 3; j++) pin.text(PIN - 2, j, s[j], now ? INK.NOW : INK.TEXT)
    } else {
      pin.rect(PIN, 0, PIN + 1, 6, now ? INK.CUT : INK.HAND)
      for (let j = 0; j < 3; j++) pin.put(PIN, j, C.BLANK, INK.HAND)
    }
    pin.put(PIN, 3, C.UP, INK.TEXT)
    pin.text(PIN - 1, 4, '/#\\', INK.TEXT)
    pin.end()
    // 對齊實體像素，字才不會糊
    const dpr = window.devicePixelRatio || 1
    const x = Math.round((X0 + F.qtePos(t) * LEN - PIN - 0.5) * p.cell * dpr) / dpr
    if (x === this.px) return
    this.px = x
    pin.el.style.transform = `translateX(${x}px)`
  }

  /** 冰封：震一次掉一塊冰（按錯結回去半塊） */
  private frost(F: Faults, t: number): void {
    const { p, drop } = this
    const n = NEED_ICE[F.sev[FAULT.FREEZE]]
    const good = F.prog[FAULT.FREEZE] * n
    band(p, 1, X0, LEN, good, n)
    for (let c = 0; c < n; c++) {
      const f = good - c
      if (f > 0.99) {
        if (drop[c] === Infinity) drop[c] = t
      } else drop[c] = Infinity
      const u = (t - drop[c]) / FALL
      if (u < 1) ice(p, c, n, u > 0 ? Math.floor(4 * u * u) : 0, (f > 0.01 ? 0.55 : 1) * (u > 0 ? 1 - u : 1))
    }
  }

  /** 波形在第 i 格的高度 */
  private wave(i: number, t: number): number {
    return MID - 2.5 * this.amp * Math.sin((i / LEN) * TAU * 6 - 3 * t) * (0.72 + 0.28 * Math.sin(i / 5))
  }

  /** 當機：示波器，好得越多波形越高 */
  private scope(F: Faults, t: number): void {
    const { p } = this
    const good = F.prog[FAULT.POWER]
    band(p, 1, X0, LEN, good * 10, 10)
    const dt = Math.max(0, Math.min(0.1, t - this.was))
    this.was = t
    this.amp += (0.06 + 0.94 * good - this.amp) * (1 - Math.exp(-8 * dt))
    let y = this.wave(0, t)
    for (let i = 0; i < LEN; i++) {
      const to = this.wave(i + 1, t)
      p.dash(X0 + i, (y + to) / 2, to - y, INK.WAVE)
      y = to
    }
  }
}

/**
 * 一塊冰：第 c 塊（一共 n 塊）。一根一根高高低低的冰錐（朝光的左半邊亮、右半邊暗），下面掛著冰柱；往下掉了幾列、還剩幾成亮
 */
function ice(p: Panel, c: number, n: number, dy: number, v: number): void {
  const x0 = X0 + (LEN * c) / n
  const x1 = X0 + (LEN * (c + 1)) / n
  const j = TOP / 2 + dy
  p.rect(x0, 2 * j, x1, 2 * j + 6, INK.ICE, 0.3 * v)
  for (let x = x0, k = 0; x < x1; k++) {
    // 一根冰錐：三列高的 6 格寬、兩列高的 4 格寬
    const h2 = hash1(c * 50 + k, 41)
    const tall = Math.min(h2 < 0.62 ? 3 : 2, Math.floor((x1 - x) / 2))
    if (tall < 1) break
    for (let r = 0; r < tall; r++) {
      const y = j + 3 - tall + r
      const l = x + tall - 1 - r
      const e = x + tall + r
      p.rect(l, 2 * y, x + tall, 2 * y + 2, INK.ICE, 0.95 * v)
      p.rect(x + tall, 2 * y, e + 1, 2 * y + 2, INK.ICE, 0.55 * v)
      p.put(l, y, 47, INK.ICE, v)
      p.put(e, y, 92, INK.ICE, v)
    }
    if (h2 < 0.2) p.put(x + tall - 1, j + 2, C.STAR, INK.ICE, v)
    if (hash1(c * 50 + k, 43) < 0.8) {
      const long = hash1(c * 50 + k, 47) < 0.5
      p.put(x + tall - 1, j + 3, long ? 86 : 118, INK.ICE, v)
      if (long) p.put(x + tall - 1, j + 4, C.TICK, INK.ICE, 0.8 * v)
    }
    x += 2 * tall
  }
}

/** 轉速表：中心、外圈的鐵框、刻度、中間的圓；轉速 0～1（再多 SPIN_OVER 就超轉，紅的）從最左邊轉到最右邊 */
const TACH_W = 55
const TACH_H = 21
const CX = TACH_W / 2
const CY = 25
const RIM = [20.6, 23.4] as const
const FACE = [15.4, 19] as const
const HUB = 8.6
/** 字比別的小一點：圓的東西要多幾格才看得出來 */
const FINE = 0.84
const FULL = 1 + SPIN_OVER
const turn = (g: number): number => -0.25 + (0.5 * g) / FULL
/** 尾巴幾圈長 */
const TAIL = 0.1
const POINTER = [0, -19.6, 2.8, -11.4, 0, -13.2, -2.8, -11.4]
/** 中間那個圓的外框（九列，正中間在第 12 列） */
const HOUSING = ['_.-----._', ".'         '.", '/             \\', '|               |', '|               |', '|               |', '\\             /', "'.         .'", "'-.....-'"]
/** 閃電 */
const BOLT = [0.42, -1.35, -0.72, 0.2, -0.06, 0.2, -0.42, 1.35, 0.72, -0.24, 0.04, -0.24].map((v) => 3 * v)

export class Tach implements Gauge {
  readonly el: HTMLElement
  private readonly p = new Panel(TACH_W, TACH_H)
  private readonly fire: boolean
  /** 中間的東西轉了幾圈、現在一秒幾圈；指針指著多少 */
  private rev = 0
  private spin = 0
  private g = 0
  private was = 0

  /** fire：破洞修好以後的點火（不然是螺旋槳試轉） */
  constructor(fire: boolean) {
    this.fire = fire
    const { p } = this
    this.el = p.el
    for (let j = 0; j < TACH_H - 4; j++) {
      for (let i = 0; i < TACH_W; i++) {
        const r = Math.hypot(i + 0.5 - CX, 2 * j + 1 - CY)
        if (r < HUB + 1 || (2 * j + 1 < CY && r < RIM[1] + 0.8 && r > FACE[0] - 1.5)) p.shade(i, j)
      }
    }
    p.loop(CX, CY, RIM[0] - 0.3, -0.25, 0.25, INK.EDGE, 0.8)
    p.loop(CX, CY, RIM[1] + 0.3, -0.25, 0.25, INK.EDGE, 0.8)
    for (let i = 0; i <= 20; i++) {
      const u = turn(i / 20) * TAU
      const r = FACE[0] + (i % 5 === 0 ? 0 : 1.5)
      p.line(CX + r * Math.sin(u), CY - r * Math.cos(u), CX + FACE[1] * Math.sin(u), CY - FACE[1] * Math.cos(u), 0.5, INK.DIM, i % 5 === 0 ? 0.8 : 0.5)
    }
    p.ring(CX, CY, FACE[0], FACE[1], turn(1), 0.25, INK.OVER)
    // 底下的鐵座、螺絲、接到中間的軸
    for (const x of [0, TACH_W - 9]) {
      p.dark(x, 12, 9, 3)
      p.rect(x, 24, x + 9, 30, INK.IRON, 0.9)
      p.text(x, 12, '.-------.', INK.EDGE)
      p.text(x, 13, '|  (+)  |', INK.EDGE)
      p.text(x, 14, "'-------'", INK.EDGE)
    }
    p.dark(9, 13, TACH_W - 18, 1)
    p.row(9, 13, TACH_W - 18, C.EQ, INK.EDGE, 0.6)
    HOUSING.forEach((s, r) => {
      p.dark(CX - s.length / 2, 8 + r, s.length, 1)
      p.row(CX - s.length / 2, 8 + r, s.length, C.BLANK, INK.EDGE)
      p.text(CX - s.length / 2, 8 + r, s, INK.EDGE, 0.85)
    })
    p.keep()
  }

  size(cell: number): void {
    this.p.size(FINE * cell)
  }

  update(F: Faults, t: number): void {
    const { p, fire } = this
    const hot = F.spinIn(t)
    const fb = flash(F, t)
    const dt = Math.max(0, Math.min(0.1, t - this.was))
    this.was = t
    if (F.spinning) this.g = Math.min(FULL, F.spinOf(t))
    else this.g *= Math.exp(-9 * dt)
    // 越按越快；放開以後慢慢停
    this.spin = F.spinning ? 4.2 * this.g : this.spin * Math.exp(-2.6 * dt)
    this.rev = (this.rev + this.spin * dt) % 1
    mood(p, fb)
    p.begin()
    // 進度：外圈一格一格的鐵
    const n = fire ? 2 * BOOT_N + 1 : NEED_PROP[F.sev[FAULT.PROP]]
    const good = fire ? BOOT_ROUNDS * BOOT_N : F.prog[FAULT.PROP] * n
    for (let k = 0; k < n; k++) {
      const a = -0.25 + (0.5 * (k + 0.06)) / n
      const b = -0.25 + (0.5 * (k + 0.94)) / n
      p.ring(CX, CY, RIM[0] + 0.3, RIM[1] - 0.3, a, b, good - k > 0.99 ? INK.OK : INK.REST)
      if (good - k > 0.01 && good - k < 0.99) p.ring(CX, CY, RIM[0] + 0.3, RIM[1] - 0.3, a, a + (b - a) * (good - k), INK.OK)
    }
    p.ring(CX, CY, FACE[0] - 0.7, FACE[1] + 0.7, turn(F.spinAt - F.spinW / 2), turn(F.spinAt + F.spinW / 2), hot ? INK.NOW : INK.LIT)
    if (fire) {
      p.ring(CX, CY, 5.4, 6.4, 0, 1, INK.PROP, 0.8)
      for (let k = 0; k < 8; k++) {
        const u = this.rev / 2 + k / 8
        p.ring(CX, CY, 6, 8.2, u - 0.03, u + 0.03, INK.PROP)
      }
      p.poly(BOLT, CX, CY, 0, hot ? INK.HAND : F.spinning ? INK.LIT : INK.IRON)
    } else {
      // 三片寬寬的葉子：格子就這麼大，五片會糊在一起
      for (let k = 0; k < 3; k++) p.ring(CX, CY, 2.4, HUB - 1, this.rev + k / 3 - 0.085, this.rev + k / 3 + 0.085, INK.PROP, hot ? 1 : 0.8)
      p.disc(CX, CY, 1.7, INK.HAND, 0.9)
    }
    const a = turn(this.g)
    if (F.spinning) {
      p.glow = true
      p.ring(CX, CY, FACE[0], FACE[1], Math.max(-0.25, a - TAIL), a, INK.TAIL, 0.62, 0)
      p.glow = false
    }
    p.poly(POINTER, CX, CY, a, hot ? INK.CUT : INK.HAND)
    cap(p, (TACH_W - SPACE_W) >> 1, TACH_H - 4, 'space', t < F.qteLock ? 'lock' : hot ? 'hot' : F.spinning ? 'held' : 'next', t, fb < 0)
    p.end()
  }
}

/** 照順序按的一排方向鍵：舵卡死、開機碼、點火碼；纏住是上下兩顆 */
const GAP = 2
const SEQ_MAX = Math.max(...SEQ_N)
/** 剛按完一組，整組綠的留多久才換下一組（秒） */
const BOOT_SHOW = 0.3
/** 舵卡住的時候歪幾度；舵的那個圓佔幾格寬 */
const STUCK = 38 / 360
const RUD_W = 14
/** 舵：上下兩頭尖的；外面的圈（六列） */
const RUDDER = [0, -4.9, 1.7, -2.2, 1.5, 1.7, 0, 4.9, -1.5, 1.7, -1.7, -2.2]
const DIAL = ['  .-"""-.', ' /       \\', '|         |', '|         |', ' \\       /', "  '-...-'"]
/** 板子左右、上下的框 */
const EDGE_X = 3
const CODE_W = 2 * EDGE_X + BOOT_N * CAP_W + (BOOT_N - 1) * GAP
const TANGLE_W = 41
const JAM_W = 2 * EDGE_X + RUD_W + 1 + SEQ_MAX * CAP_W + (SEQ_MAX - 1) * GAP

export class KeyRow implements Gauge {
  readonly el: HTMLElement
  private readonly k: number
  private readonly p: Panel
  /** 幾顆鍵（變了要重畫板子）、板子的左邊、第一顆鍵在哪一欄、哪一列 */
  private n = -1
  private x = 0
  private at = 0
  private readonly row: number
  /** 舵還歪多少（慢慢擺正） */
  private bent = STUCK
  private was = 0

  /** 哪一種故障；破洞是點火碼 */
  constructor(k: number) {
    this.k = k
    const jam = k === FAULT.JAM
    this.row = jam ? 1 : 2
    this.p = new Panel(jam ? JAM_W : k === FAULT.TANGLE ? TANGLE_W : CODE_W, this.row + CAP_H + 1)
    this.el = this.p.el
  }

  size(cell: number): void {
    this.p.size(cell)
  }

  /** 板子：鐵框、四個角的螺絲。n 顆鍵 */
  private board(n: number): void {
    if (n === this.n) return
    this.n = n
    const { p, k } = this
    const keys = n * CAP_W + (n - 1) * (k === FAULT.TANGLE ? 3 : GAP)
    const w = k === FAULT.JAM ? 2 * EDGE_X + RUD_W + 1 + keys : p.W
    this.x = (p.W - w) >> 1
    this.at = k === FAULT.JAM ? this.x + EDGE_X + RUD_W + 1 : (p.W - keys) >> 1
    const x1 = this.x + w - 1
    p.wipe(true)
    p.dark(this.x, 0, w, p.H)
    p.row(this.x + 1, 0, w - 2, C.EQ, INK.EDGE, 0.75)
    p.row(this.x + 1, p.H - 1, w - 2, C.EQ, INK.EDGE, 0.75)
    for (let j = 1; j < p.H - 1; j++) {
      p.put(this.x, j, C.BAR, INK.EDGE, 0.75)
      p.put(x1, j, C.BAR, INK.EDGE, 0.75)
    }
    for (const j of [0, p.H - 1]) {
      p.put(this.x, j, C.PLUS, INK.EDGE)
      p.put(x1, j, C.PLUS, INK.EDGE)
    }
    if (k === FAULT.JAM) DIAL.forEach((s, r) => p.text(this.x + EDGE_X, 1 + r, s, INK.EDGE, 0.8))
    p.keep()
  }

  update(F: Faults, t: number): void {
    const { p, k } = this
    const fb = flash(F, t)
    this.board(k === FAULT.JAM ? F.seqN : k === FAULT.TANGLE ? 2 : BOOT_N)
    mood(p, fb)
    p.begin()
    if (k === FAULT.JAM) this.jam(F, t, fb < 0)
    else if (k === FAULT.TANGLE) this.tangle(F, t, fb < 0)
    else this.code(F, t, fb < 0)
    p.end()
  }

  private jam(F: Faults, t: number, bad: boolean): void {
    const { p, at } = this
    // 連桿：好了幾成就綠到哪裡
    const step = CAP_W + GAP
    for (let i = 0; i + 1 < F.seqN; i++) {
      const x = at + CAP_W + i * step
      p.row(x, 4, GAP, C.EQ, i < F.seqK ? INK.GREEN : INK.DIM)
    }
    for (let i = 0; i < F.seqN; i++) cap(p, at + i * step, 1, SEQ_KEYS[F.seq[i]], i < F.seqK ? 'done' : i === F.seqK ? 'next' : 'idle', t, bad)
    const dt = Math.max(0, Math.min(0.1, t - this.was))
    this.was = t
    this.bent += (STUCK * (1 - F.seqK / Math.max(1, F.seqN)) - this.bent) * (1 - Math.exp(-10 * dt))
    p.poly(RUDDER, this.x + EDGE_X + 5.5, 8, this.bent, INK.PROP)
  }

  private tangle(F: Faults, t: number, bad: boolean): void {
    const { p, at } = this
    const n = NEED_TANGLE[F.sev[FAULT.TANGLE]]
    const want = F.wantUD
    band(p, 1, EDGE_X, p.W - 2 * EDGE_X, F.prog[FAULT.TANGLE] * n, n)
    cap(p, at, 2, 'up', want >= 0 ? 'next' : 'idle', t, bad)
    cap(p, at + CAP_W + 3, 2, 'down', want <= 0 ? 'next' : 'idle', t, bad)
  }

  private code(F: Faults, t: number, bad: boolean): void {
    const { p, at } = this
    // 剛按完一組：整組綠的留一下再換下一組（還沒開始按下一組的時候）
    const prev = F.bootR > 0 && F.bootK === 0 && t - F.bootT < BOOT_SHOW
    const r = prev ? F.bootR - 1 : F.bootR
    const lock = t < F.bootLock
    for (let i = 0; i < BOOT_N; i++) {
      cap(p, at + i * (CAP_W + GAP), 2, SEQ_KEYS[F.boot[r * BOOT_N + i]], prev || i < F.bootK ? 'done' : lock ? 'lock' : i === F.bootK ? 'next' : 'idle', t, bad)
    }
    // 破洞的點火碼：後面還有一下發動
    band(p, 1, EDGE_X, p.W - 2 * EDGE_X, F.bootR * BOOT_N + F.bootK, BOOT_N, BOOT_N, this.k === FAULT.BREACH ? 1 : 0)
  }
}
