/**
 * 搶修提示的儀表（只有電腦；哪一種故障用哪一個在 keys.ts），全部用字元畫（ascii-panel.ts）。
 * 要像背景那艘潛水艇的控制室裡拆下來的（使用者要的：擬真、硬派、冰冷）：黑底、照船殼的那盞燈打光的鑄鐵外殼、螺栓、黑玻璃、洗白的刻度、
 * 細的指針、一顆一顆的寶石燈。亮的只有燈、指針、要按的那一段，其他都在暗處，只有稜線受光。
 * 被退回過的：一格一格鋪滿實色（像卡通、像素風）、圓角的鍵帽一下一下往下壓、火花、冰柱、閃電圖案、按對的光往外散開（太可愛、很雜亂）。
 * 按鈕不會動，只有燈會亮
 *
 *   Rail    抓時機的橫向刻度：破洞是兩塊鋼板中間的焊縫（只留焊縫、要焊的那幾段、一根焊條）、
 *           冰封是結了冰的刻度（震一次掉一塊冰）、當機是示波器（好得越多波形越高）
 *   Tach    按住試轉的轉速表：中間的螺旋槳跟著轉（點火是引擎的飛輪）
 *   KeyRow  照順序按的方向鍵：舵卡死旁邊是像指北針的舵角表，指針慢慢擺正；纏住旁邊是一點一點轉開的螺旋槳；開機碼是一塊控制板
 *   cap     按鈕：現在要按的那一顆亮著，按過的變綠，抓時機的時候一圈燈全亮 = 現在按。方向是實心三角形
 *
 * 手機還是用字畫的卡片（gesture-prompt.ts；使用者決定的：顧慮效能）。都不會晃（按錯只變紅）
 */
import { BOOT_N, BOOT_ROUNDS, CRACK_PASS, FAULT, type FaultKey, type Faults, NEED_ICE, NEED_PROP, NEED_TANGLE, SEQ_KEYS, SEQ_N, SPIN_OVER, SPOTS, WELD_MAX, WHEEL_N } from '../core/fault'
import { hash1 } from '../core/noise'
import { FLAT } from '../core/sub'
import { INK, Panel, shine, TAU } from './ascii-panel'
import { h } from './stage'

/** 一種儀表：每一格照故障的狀態更新。size：一個單位多寬（CSS 像素；ascii-panel.ts 的 Panel） */
export interface Gauge {
  readonly el: HTMLElement
  size(unit: number): void
  update(F: Faults, t: number): void
}

/** 修對、按錯的回饋閃多久（秒） */
const FB = 0.22
/** 剛按對 1、剛按錯 -1、沒有 0 */
const flash = (F: Faults, t: number): number => (t - F.fbT >= FB ? 0 : F.fbOk ? 1 : -1)
/** 按錯：亮的那一段、指針、錶窗的框變紅；按對：框亮一下綠的 */
function mood(p: Panel, fb: number): void {
  p.swap(INK.LIT, fb < 0 ? INK.BAD : INK.LIT)
  p.swap(INK.HAND, fb < 0 ? INK.BAD : INK.HAND)
  p.swap(INK.ARC, fb < 0 ? INK.BAD : INK.ARC)
  p.swap(INK.TEXT, fb < 0 ? INK.BAD : INK.TEXT)
  p.swap(INK.TAIL, fb < 0 ? INK.BAD : INK.TAIL)
  p.swap(INK.RIM, fb < 0 ? INK.BAD : fb > 0 ? INK.OK : INK.RIM)
}

/** idle 還沒輪到、next 現在按這顆、done 按過了、wait 等時機、hot 就是現在、held 按著、lock 按錯了一下子不能按 */
type KeyState = 'idle' | 'next' | 'done' | 'wait' | 'hot' | 'held' | 'lock'

/** 按鈕多寬、多高（空白鍵比較扁） */
const CAP_W = 9
const CAP_H = 10
export const SPACE_W = 21
export const SPACE_H = 6.6
const SPACE = 'SPACE'
/** 上面的字多寬、兩個字隔多遠 */
const LETTER = 1.8
const STEP = 2.9
/** 外框的斜面多寬、切角；鈕面那一圈燈在框裡面多深、多粗 */
const FRAME = 0.8
const CUT = 1.3
const INSET = 1.5
const LAMP = 0.4
/** 實心的三角形（朝上） */
const ARROW = [0, -2.7, 3, 2.3, -3, 2.3]
const FACING: Partial<Record<FaultKey, number>> = { up: 0, right: 0.25, down: 0.5, left: 0.75 }

/** 按鈕的座子（不動的部分）：一圈斜面的鋼框，中間凹下去，裡面是黑的 */
export function socket(p: Panel, x: number, y: number, space: boolean): void {
  const x1 = x + (space ? SPACE_W : CAP_W)
  const y1 = y + (space ? SPACE_H : CAP_H)
  p.solid = true
  p.slab(x, y, x1, y1, CUT, FRAME, INK.STEEL, 0.9, 0.5)
  p.slab(x + FRAME, y + FRAME, x1 - FRAME, y1 - FRAME, 0.8 * CUT, -0.4, INK.STEEL, 0.6, 0)
  p.solid = false
}

/** 按鈕上會變的：一圈燈、記號。不會動，狀態只看燈（以前會一下一下往下壓：太可愛） */
export function cap(p: Panel, x: number, y: number, key: FaultKey, st: KeyState, bad: boolean): void {
  const space = key === 'space'
  const x1 = x + (space ? SPACE_W : CAP_W)
  const y1 = y + (space ? SPACE_H : CAP_H)
  const hot = st === 'hot'
  const on = st === 'next' || st === 'held'
  const done = st === 'done'
  const ring = bad ? INK.BAD : hot ? INK.NOW : done ? INK.OK : INK.LIT
  const lit = bad || hot ? 1.1 : on ? 0.75 : done ? 0.4 : 0
  if (lit > 0) p.frame(x + INSET, y + INSET, x1 - INSET, y1 - INSET, 0.5 * CUT, hot ? 1.6 * LAMP : LAMP, ring, lit)
  const my = (y + y1) / 2
  const ink = bad ? INK.BAD : done ? INK.OK : on || hot ? INK.TEXT : INK.MARK
  if (space) p.text((x + x1 - 4 * STEP - LETTER) / 2, my - LETTER, SPACE, LETTER, STEP, ink, st === 'lock' ? 0.35 : hot || on || done ? 1 : 0.6)
  else p.poly(ARROW, (x + x1) / 2, my, FACING[key]!, ink, on ? 1 : done ? 0.75 : 0.42)
}

/** 螺栓的頭：圓頂、中間一條起子的溝；a：轉了幾圈（鎖到哪裡停在哪裡，每顆不一樣）。旁邊一圈是它的影子 */
function bolt(p: Panel, x: number, y: number, a: number, r = 1.5): void {
  const [s, c] = [Math.sin(a * TAU), Math.cos(a * TAU)]
  p.disc(x - 0.15, y + 0.25, r + 0.4, INK.IRON, 0)
  p.disc(x, y, r, INK.STEEL, 1.7, true)
  p.line(x - 0.6 * r * s, y + 0.6 * r * c, x + 0.6 * r * s, y - 0.6 * r * c, 0.3, INK.IRON, 0.05)
}

/** 鑄鐵的外殼：切角、邊上一圈斜面，面上微微鼓起來、有一點砂紋，下面長了一點鏽 */
function shell(p: Panel, x0: number, y0: number, x1: number, y1: number, c: number): void {
  p.solid = true
  p.slab(x0, y0, x1, y1, c, 0.8, INK.IRON, 1.35, 0.52, 0.12, 0.6)
  p.rust(x0, y0, x1, y1)
  p.solid = false
}

/** 外殼上挖的窗：往裡面斜的框，裡面是黑玻璃 */
function pane(p: Panel, x0: number, y0: number, x1: number, y1: number): void {
  p.slab(x0 - 0.8, y0 - 0.8, x1 + 0.8, y1 + 0.8, 0.8, -0.8, INK.RIM, 1.05, 0)
}

/** 圓的小錶：鼓鼓的鋼圈、黑玻璃、一圈刻度，n 格、每 big 格一根長的 */
function dial(p: Panel, cx: number, cy: number, r: number, n: number, big: number): void {
  p.disc(cx - 0.3, cy + 0.5, r + 0.3, INK.IRON, 0.02)
  p.disc(cx, cy, r, INK.IRON, 0)
  p.ring(cx, cy, r - 1.2, r, 0, 1, INK.STEEL, 1.15, 1.15, 1)
  for (let k = 0; k < n; k++) {
    const u = (k / n) * TAU
    const [a, b] = [r - 1.6, r - (k % big === 0 ? 2.8 : 2.1)]
    p.line(cx + a * Math.sin(u), cy - a * Math.cos(u), cx + b * Math.sin(u), cy - b * Math.cos(u), 0.35, INK.MARK, k % big === 0 ? 0.8 : 0.45)
  }
}

/** 螺旋槳的一片葉子（朝上的，往順時針那邊彎，像潛艇的彎刀槳）：前半片、後半片，斜的方向不一樣。大小是照半徑 7.7 畫的 */
const BLADE = [
  [-0.7, -1.2, -1.5, -4.4, -0.6, -6.9, 1.2, -7.7, 1.1, -5.4, 0.3, -2.6, 0.2, -1.2],
  [0.2, -1.2, 0.3, -2.6, 1.1, -5.4, 1.2, -7.7, 2.9, -6.9, 3, -4.6, 1.4, -2.6, 0.9, -1.2],
]
const BLADES = 5
/** 兩個半片各往前面、後面斜多少 */
const TWIST = [-0.75, 0.5]
/** 小的那一個（纏住）：縮小好的，不用每一格乘 */
const SMALL = 0.68
const SMALL_BLADE = BLADE.map((s) => s.map((v) => SMALL * v))
/** 螺旋槳：轉到第 rev 圈。每半片照它朝哪邊打光，跟船尾那一片一樣是銅的 */
function prop(p: Panel, cx: number, cy: number, rev: number, small: boolean, v: number): void {
  const s = small ? SMALL : 1
  for (let k = 0; k < BLADES; k++) {
    const a = rev + k / BLADES
    for (let e = 0; e < 2; e++) {
      const n = TWIST[e]
      const z = Math.sqrt(1 - n * n)
      p.poly((small ? SMALL_BLADE : BLADE)[e], cx, cy, a, INK.BRASS, 1.3 * v * shine(n * Math.cos(a * TAU), n * Math.sin(a * TAU), z))
    }
  }
  p.disc(cx, cy, 2.1 * s, INK.IRON, 0.02)
  p.disc(cx, cy, 1.8 * s, INK.BRASS, 1.2, true)
}

/** 進度的寶石燈：一顆多大、兩顆隔多遠、一組跟下一組多隔多少 */
const GEM = 1.35
const GEM_STEP = 3.4
const GEM_GAP = 1.8
/** 一顆燈：鋼圈、裡面的玻璃，嵌在一個黑的凹洞裡；f：亮幾成（沒亮的剩玻璃上一點反光） */
export function gem(p: Panel, x: number, y: number, f: number, ink: number = INK.OK): void {
  p.disc(x, y, GEM + 0.4, INK.STEEL, 0)
  p.ring(x, y, 0.72 * GEM, GEM, 0, 1, INK.STEEL, f > 0 ? 0.8 : 1.3, undefined, 1)
  if (f > 0) p.disc(x, y, 0.72 * GEM, ink, 0.3 + 0.85 * f)
  else p.disc(x + 0.2, y - 0.3, 0.3, INK.MARK, 0.35)
}
/** 進度：一排燈，中間在 (cx, y)。幾組、一組幾顆（組跟組中間空寬一點），亮了幾顆（有小數：退半顆、當機自己慢慢恢復） */
function gems(p: Panel, cx: number, y: number, done: number, a: number, b = 0, c = 0, d = 0): void {
  const n = a + b + c + d
  const groups = (b > 0 ? 1 : 0) + (c > 0 ? 1 : 0) + (d > 0 ? 1 : 0)
  let x = cx - ((n - 1) * GEM_STEP + groups * GEM_GAP) / 2
  for (let k = 0; k < n; k++) {
    if (k > 0) x += GEM_STEP + (k === a || (b > 0 && k === a + b) || (c > 0 && k === a + b + c) ? GEM_GAP : 0)
    gem(p, x, y, Math.max(0, Math.min(1, done - k)))
  }
}

/** 要按很多下的（纏住最多 16 下）：窄的凹槽裡一格一格的燈，從 x0 到 x1 */
function ladder(p: Panel, x0: number, x1: number, y: number, done: number, n: number): void {
  const step = (x1 - x0) / n
  p.rect(x0 - 0.5, y - 1.3, x1 + 0.5, y + 1.3, INK.MARK, 0)
  for (let k = 0; k < n; k++) {
    const q = Math.max(0, Math.min(1, done - k))
    p.rect(x0 + (k + 0.16) * step, y - 0.8, x0 + (k + 0.84) * step, y + 0.8, q > 0 ? INK.OK : INK.MARK, q > 0 ? 0.3 + 0.8 * q : 0.14)
  }
}

/** 破洞的進度：洞幾道、兩條裂縫各一道，被怪物打壞的後面還有手輪的六根（看得出來還沒完） */
function breachGems(p: Panel, cx: number, y: number, F: Faults): void {
  const more = (F.rounds - 1) * WHEEL_N
  gems(p, cx, y, F.passDone, Math.max(1, F.passAll - more - (SPOTS - 1) * CRACK_PASS), CRACK_PASS, CRACK_PASS, more)
}

/** 橫向的刻度：外殼左右各留 X0、中間 LEN 長；燈在多高；刻度的上緣、下緣、中間；外殼、整張多高 */
const RAIL_W = 66
const X0 = 3.4
const LEN = RAIL_W - 2 * X0
const GEM_Y = 2.6
const TOP = 6
const BOT = 12.4
const MID = 9.2
const CASE_H = 14.8
const KEY_Y = 16
const RAIL_H = KEY_Y + SPACE_H
/** 按對的那一段餘光、冰掉下去多久（秒） */
const POP = 0.3
const FALL = 0.45
/** 剛焊上的那一段：白熱幾秒、慢慢冷卻多久 */
const WELD = 0.12
const COOL = 1.1
/**
 * 指針是另外一小張，整張用 transform 搬：跟著格子走的話每移一點字就換一次，邊緣一直跳，看不準。
 * 多寬、多高（刻度的高度），針在正中間；針多粗、旁邊墊黑多寬；焊接的後面剛燒過、還熱的焊縫多長
 */
const PIN_W = 17
const PIN_H = BOT - TOP
const PIN = PIN_W / 2
const BEAM = 0.2
const CLEAR = 0.8
const DRAG = 7
const HEAD = [-0.9, 0, 0.9, 0, 0, 1.7]
/** 焊縫：斷口往上下歪多少、每 CRACK 換一個方向；要焊的那一段多高（從中間算） */
const CRACK = 3
const SEAM_H = 0.45
const BEAD = 0.95

/** 抓時機的軌道（破洞、冰封、當機） */
export class Rail implements Gauge {
  readonly el: HTMLElement
  private readonly p = new Panel(RAIL_W, RAIL_H, () => this.frame())
  private readonly pin = new Panel(PIN_W, PIN_H, () => this.pin.dark(PIN - CLEAR, 0, 2 * CLEAR, PIN_H))
  private px = NaN
  private readonly k: number
  /** 現在亮著的幾段（排好的，變了就是換地方了）、每一個焊點什麼時候焊上的 */
  private n = 0
  private readonly at = new Float32Array(WELD_MAX)
  private wide = 0
  private readonly onT = new Float64Array(WELD_MAX).fill(-9)
  private hits = 0
  /** 剛抓準的那幾段：留一下餘光 */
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
  }

  size(unit: number): void {
    this.p.size(unit)
    this.pin.size(unit)
    this.pin.el.style.top = `${TOP * this.p.unit}px`
    this.px = NaN
  }

  /** 不動的部分：外殼、螺栓、刻度的窗、按鈕的座子 */
  private frame(): void {
    const { p, k } = this
    shell(p, 0, 0, RAIL_W, CASE_H, 1.8)
    for (const [x, y, a] of [[2.6, 2.6, 0.06], [RAIL_W - 2.6, 2.6, 0.19]]) bolt(p, x, y, a)
    pane(p, X0, TOP, X0 + LEN, BOT)
    if (k === FAULT.BREACH) this.steel()
    else if (k === FAULT.POWER) {
      // 示波器的格線：一點一點的
      for (let i = 3; i < LEN; i += 3) for (let j = 0.8; j < PIN_H; j += 1.6) p.rect(X0 + i - 0.1, TOP + j - 0.1, X0 + i + 0.1, TOP + j + 0.1, INK.WAVE, i % 15 === 0 ? 1 : 0.6)
    } else {
      for (let i = 1; i < LEN / 1.2; i++) {
        const x = X0 + 1.2 * i
        p.rect(x - 0.15, TOP + 0.2, x + 0.15, TOP + (i % 10 === 0 ? 3.2 : i % 5 === 0 ? 2.4 : 1.4), INK.MARK, i % 5 === 0 ? 0.8 : 0.4)
      }
    }
    socket(p, (RAIL_W - SPACE_W) / 2, KEY_Y, true)
  }

  /** 斷口在離左邊 i 的地方歪到哪裡 */
  private crack(i: number): number {
    const k = Math.floor(i / CRACK)
    const f = i / CRACK - k
    return MID + 1.1 * ((1 - f) * (hash1(k, 11) - 0.5) + f * (hash1(k + 1, 11) - 0.5))
  }

  /** 沿著斷口畫一條線，從離左邊 a 到 b */
  private seam(a: number, b: number, dy: number, w: number, ink: number, v: number, rod = false): void {
    for (let i = a; i < b - 0.01;) {
      const to = Math.min(b, (Math.floor(i / CRACK + 1e-6) + 1) * CRACK)
      this.p.line(X0 + i, this.crack(i) + dy, X0 + to, this.crack(to) + dy, w, ink, v, rod)
      i = to
    }
  }

  /** 上下兩塊鋼板，中間一條裂開的焊縫：只有這一條，別的都不要（以前有鉚釘、鋸齒的斷口、火花：很雜亂） */
  private steel(): void {
    const { p } = this
    p.slab(X0, TOP, X0 + LEN, BOT, 0, 0, INK.STEEL, 0.62, 1, 0.3)
    // 下面那塊的斷口朝上，受光；上面那塊的在暗處
    this.seam(0, LEN, SEAM_H + 0.15, 0.7, INK.STEEL, 1.1)
    this.seam(0, LEN, 0, 2 * SEAM_H, INK.STEEL, 0)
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
    if (weld) breachGems(p, RAIL_W / 2, GEM_Y, F)
    else if (k === FAULT.FREEZE) this.frost(F, t)
    else this.scope(F, t)
    if (!done) this.place(F, t)
    this.zones(F, t, done, now)
    this.pin.el.style.visibility = done ? 'hidden' : ''
    if (!done) this.needle(F, t, weld, now, fb)
    cap(p, (RAIL_W - SPACE_W) / 2, KEY_Y, 'space', done ? 'done' : t < F.qteLock ? 'lock' : now ? 'hot' : 'wait', fb < 0)
    p.end()
  }

  /** 亮的那幾段換地方了：舊的（抓準的話）留一下餘光 */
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
        const w = (this.popW * LEN) / 2
        p.rect(x - w, weld ? MID - 1.2 : TOP, x + w, weld ? MID + 1.2 : BOT, INK.GLEAM, 0.7 * (1 - u))
      }
      p.glow = false
    }
    const on = weld && now ? F.weldOn(t) : now ? 0 : -1
    for (let i = 0; i < this.n; i++) {
      const at = this.at[i] * LEN
      const x = X0 + at
      const w = (this.wide * LEN) / 2
      const ok = done || (weld && (F.weldHit & (1 << i)) !== 0)
      if (!ok) {
        const ink = i === on ? INK.NOW : INK.LIT
        // 焊接的亮焊縫，別的整段塗上夜光漆；左右的界線畫到底：看得出針到哪裡開始算。
        // 中間只有半亮（最亮的是界線）：全亮的話是一塊實心的白，像色塊不像字
        if (weld) this.seam(at - w, at + w, 0, 2 * SEAM_H + 0.5, ink, i === on ? 1.1 : 0.8)
        else p.rect(x - w, TOP, x + w, BOT, ink, i === on ? 0.62 : 0.42)
        p.rect(x - w - 0.5, TOP, x - w, BOT, ink, i === on ? 1.2 : 1)
        p.rect(x + w, TOP, x + w + 0.5, BOT, ink, i === on ? 1.2 : 1)
        continue
      }
      if (!(this.hits & (1 << i))) {
        this.hits |= 1 << i
        this.onT[i] = t
      }
      // 焊珠：剛焊上的白熱，慢慢從橘紅冷卻成鋼
      const age = t - this.onT[i]
      const hot = age < WELD ? 1 : Math.max(0, 1 - (age - WELD) / COOL)
      this.seam(at - w, at + w, 0, 2 * BEAD, INK.STEEL, 1.35, true)
      for (let q = -w + 0.6; q < w; q += 1.2) p.line(x + q, this.crack(at + q) - 0.7, x + q - 0.25, this.crack(at + q) + 0.7, 0.3, INK.STEEL, 0.1)
      if (hot > 0) this.seam(at - w, at + w, 0, 2 * BEAD, age < WELD ? INK.NOW : INK.HEAT, 0.25 + 0.85 * hot)
    }
  }

  /** 指針：兩旁墊黑，疊在亮的那一段上面也看得出在哪裡 */
  private needle(F: Faults, t: number, weld: boolean, now: boolean, fb: number): void {
    const { pin, p } = this
    mood(pin, fb)
    pin.begin()
    if (weld) {
      // 焊條、電弧：焊縫上一個白藍色的亮點，後面剛燒過的焊縫還是紅的
      const right = (t / F.qteT) % 2 < 1
      const y = MID - TOP
      pin.glow = true
      pin.rect(right ? PIN - DRAG : PIN, y - SEAM_H, right ? PIN : PIN + DRAG, y + SEAM_H, INK.HEAT, right ? 0.95 : 0, right ? 0 : 0.95)
      pin.glow = false
      pin.rect(PIN - BEAM, 0, PIN + BEAM, PIN_H, INK.HAND, now ? 1 : 0.7)
      pin.disc(PIN, y, 1.1, INK.ARC, 1.25)
    } else {
      pin.rect(PIN - BEAM, 0, PIN + BEAM, PIN_H, INK.HAND, 1.1)
      pin.poly(HEAD, PIN, 0, 0, INK.HAND, 1.1)
    }
    pin.end()
    // 對齊實體像素，字才不會糊
    const dpr = window.devicePixelRatio || 1
    const x = Math.round((X0 + F.qtePos(t) * LEN - PIN) * p.unit * dpr) / dpr
    if (x === this.px) return
    this.px = x
    pin.el.style.transform = `translateX(${x}px)`
  }

  /** 冰封：震一次掉一塊冰（按錯結回去半塊） */
  private frost(F: Faults, t: number): void {
    const { p, drop } = this
    const n = NEED_ICE[F.sev[FAULT.FREEZE]]
    const good = F.prog[FAULT.FREEZE] * n
    gems(p, RAIL_W / 2, GEM_Y, good, n)
    for (let c = 0; c < n; c++) {
      const f = good - c
      if (f > 0.99) {
        if (drop[c] === Infinity) drop[c] = t
      } else drop[c] = Infinity
      const u = (t - drop[c]) / FALL
      if (u < 1) ice(p, c, n, u > 0 ? 8 * u * u : 0, (f > 0.01 ? 0.55 : 1) * (u > 0 ? 1 - u : 1))
    }
  }

  /** 波形在離左邊 i 的地方多高 */
  private wave(i: number, t: number): number {
    return MID - 2.5 * this.amp * Math.sin((i / LEN) * TAU * 6 - 3 * t) * (0.72 + 0.28 * Math.sin(i / 5))
  }

  /** 當機：示波器，好得越多波形越高 */
  private scope(F: Faults, t: number): void {
    const { p } = this
    const good = F.prog[FAULT.POWER]
    gems(p, RAIL_W / 2, GEM_Y, good * 10, 10)
    const dt = Math.max(0, Math.min(0.1, t - this.was))
    this.was = t
    this.amp += (0.06 + 0.94 * good - this.amp) * (1 - Math.exp(-8 * dt))
    let y = this.wave(0, t)
    for (let i = 0; i < LEN; i++) {
      const to = this.wave(i + 1, t)
      p.line(X0 + i, y, X0 + Math.min(LEN, i + 1), to, 0.4, INK.WAVE, 0.95)
      y = to
    }
  }
}

/** 冰裂開的那幾條斜線，一塊裡面分幾片；一片的四個角（重複用） */
const SHARDS = 4
const shard = [0, 0, 0, 0, 0, 0, 0, 0]
/** 第 c 塊冰（一共 n 塊）的第 k 條裂縫，在上緣（e = 0）、下緣（e = 1）的位置 */
const split = (c: number, n: number, k: number, e: number): number =>
  X0 + (LEN / n) * (c + (k === 0 || k === SHARDS ? k : k + 0.9 * (hash1(8 * c + k, 41 + e) - 0.5)) / SHARDS)
/**
 * 一塊冰：第 c 塊（一共 n 塊）。結在刻度上的一整片，裂成幾片有稜有角的，每一片斜的方向不一樣：朝光的是帶藍的白、背光的是深藍
 * （跟世界的冰一樣）；面暗暗的，亮的只有稜線（面太亮的話整條糊成一片白）。往下掉了 dy、還剩幾成亮
 */
function ice(p: Panel, c: number, n: number, dy: number, v: number): void {
  for (let k = 0; k < SHARDS; k++) {
    shard[0] = split(c, n, k, 0)
    shard[2] = split(c, n, k + 1, 0)
    shard[4] = split(c, n, k + 1, 1)
    shard[6] = split(c, n, k, 1)
    shard[1] = shard[3] = TOP
    shard[5] = shard[7] = BOT
    const a = hash1(8 * c + k, 43) * TAU
    const lit = shine(0.6 * Math.sin(a), -0.6 * Math.cos(a), 0.8)
    p.poly(shard, 0, dy, 0, lit > FLAT ? INK.ICE : INK.DEEP, 0.55 * v * lit)
    // 裂縫是黑的，朝光的那一邊亮一條
    p.line(shard[0], TOP + dy, shard[6], BOT + dy, 0.5, INK.DEEP, 0)
    p.line(shard[0] + 0.45, TOP + dy, shard[6] + 0.45, BOT + dy, 0.35, INK.ICE, 0.85 * v)
  }
}

/** 轉速表：中心、外圈的燈、刻度、中間的圓；轉速 0～1（再多 SPIN_OVER 就超轉，紅的）從最左邊轉到最右邊 */
const TACH_W = 55
const TACH_H = 30 + SPACE_H
const CX = TACH_W / 2
const CY = 25
const RIM = 21.6
const FACE = [14.8, 19] as const
const HUB = 8.8
/** 外殼的外緣、底座的上緣和下緣 */
const OUTER = 24.4
const BASE = [CY - 0.2, 29] as const
/** 整個比別的儀表小一點：不然太高 */
const SCALE = 0.84
const FULL = 1 + SPIN_OVER
const turn = (g: number): number => -0.25 + (0.5 * g) / FULL
/** 細長的指針；外面一圈黑的（疊在亮的那一段上面也看得到） */
const POINTER = [0, -19.2, 0.35, -18, 0.8, -9.4, -0.8, -9.4, -0.35, -18]
const SHADE = [0.3, -20.2, 1.1, -18, 1.7, -9.2, -1.7, -9.2, -1.1, -18, -0.3, -20.2]
/** 飛輪：幾根輻條、幾個齒 */
const SPOKES = 6
const TEETH = 18

export class Tach implements Gauge {
  readonly el: HTMLElement
  private readonly p = new Panel(TACH_W, TACH_H, () => this.frame())
  private readonly fire: boolean
  /** 中間的東西轉了幾圈、現在一秒幾圈；指針指著多少 */
  private rev = 0
  private spin = 0
  private g = 0
  private was = 0

  /** fire：破洞修好以後的點火（不然是螺旋槳試轉） */
  constructor(fire: boolean) {
    this.fire = fire
    this.el = this.p.el
  }

  size(unit: number): void {
    this.p.size(SCALE * unit)
  }

  /** 不動的部分：外殼、黑玻璃、刻度、超轉的那一段、底座 */
  private frame(): void {
    const { p } = this
    p.solid = true
    p.ring(CX, CY, 0, OUTER - 1, -0.25, 0.25, INK.IRON, 0)
    p.ring(CX, CY, FACE[1] + 0.6, OUTER - 1, -0.25, 0.25, INK.IRON, 0.16)
    p.ring(CX, CY, OUTER - 1.3, OUTER, -0.25, 0.25, INK.STEEL, 1.1, 1.1, 1)
    p.ring(CX, CY, FACE[1] + 0.2, FACE[1] + 1, -0.25, 0.25, INK.RIM, 1, 1, -1)
    p.solid = false
    // 超轉：刻度外緣一條紅的
    p.ring(CX, CY, FACE[1] - 1, FACE[1] - 0.2, turn(1), 0.25, INK.OVER, 0.85)
    for (let i = 0; i <= 50; i++) {
      const u = turn(i / 50) * TAU
      const r = FACE[1] - (i % 10 === 0 ? 4 : i % 5 === 0 ? 2.8 : 1.6)
      const r1 = FACE[1] - 0.3
      p.line(CX + r * Math.sin(u), CY - r * Math.cos(u), CX + r1 * Math.sin(u), CY - r1 * Math.cos(u), 0.35, INK.MARK, i % 10 === 0 ? 1.1 : i % 5 === 0 ? 0.85 : 0.5)
    }
    shell(p, 0, BASE[0], TACH_W, BASE[1], 1.2)
    const y = (BASE[0] + BASE[1]) / 2
    for (const [x, a] of [[2.8, 0.03], [TACH_W - 2.8, 0.13]]) bolt(p, x, y, a)
    // 中間的圓窗
    p.solid = true
    p.disc(CX, CY, HUB + 1, INK.IRON, 0)
    p.solid = false
    p.ring(CX, CY, HUB, HUB + 1, 0, 1, INK.STEEL, 1.1, 1.1, 1)
    socket(p, (TACH_W - SPACE_W) / 2, TACH_H - SPACE_H, true)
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
    // 進度：外殼上一圈燈
    const n = fire ? 2 * BOOT_N + 1 : NEED_PROP[F.sev[FAULT.PROP]]
    const good = fire ? BOOT_ROUNDS * BOOT_N : F.prog[FAULT.PROP] * n
    for (let k = 0; k < n; k++) {
      const u = (-0.25 + (0.5 * (k + 0.5)) / n) * TAU
      gem(p, CX + RIM * Math.sin(u), CY - RIM * Math.cos(u), Math.max(0, Math.min(1, good - k)))
    }
    const [a0, a1] = [turn(F.spinAt - F.spinW / 2), turn(F.spinAt + F.spinW / 2)]
    const edge = 0.7 / (TAU * FACE[1])
    p.ring(CX, CY, FACE[0], FACE[1] - 0.3, a0, a1, hot ? INK.NOW : INK.LIT, hot ? 0.62 : 0.45)
    p.ring(CX, CY, FACE[0], FACE[1] - 0.3, a0 - edge, a0, hot ? INK.NOW : INK.LIT, 1.2)
    p.ring(CX, CY, FACE[0], FACE[1] - 0.3, a1, a1 + edge, hot ? INK.NOW : INK.LIT, 1.2)
    if (fire) {
      // 引擎的飛輪：齒、輻條；軸心的燈是點火的狀態
      const u = this.rev / 2
      p.ring(CX, CY, 5.7, 7.2, 0, 1, INK.STEEL, 1.1, 1.1, 1)
      for (let k = 0; k < TEETH; k++) p.ring(CX, CY, 7.1, 8, u + (k - 0.25) / TEETH, u + (k + 0.25) / TEETH, INK.STEEL, 0.55 + 0.25 * Math.cos((u + k / TEETH - 0.07) * TAU))
      for (let k = 0; k < SPOKES; k++) {
        const [s, c] = [Math.sin((u + k / SPOKES) * TAU), Math.cos((u + k / SPOKES) * TAU)]
        p.line(CX + 2 * s, CY - 2 * c, CX + 5.8 * s, CY - 5.8 * c, 1, INK.STEEL, 1.05, true)
      }
      p.disc(CX, CY, 2.4, INK.STEEL, 1.1, true)
      p.disc(CX, CY, 1.4, hot ? INK.NOW : INK.LIT, hot ? 1.1 : F.spinning ? 0.8 : 0.04)
    } else prop(p, CX, CY, this.rev, false, 1)
    const a = turn(this.g)
    p.poly(SHADE, CX, CY, a, INK.HAND, 0)
    p.poly(POINTER, CX, CY, a, INK.HAND, 1.15)
    cap(p, (TACH_W - SPACE_W) / 2, TACH_H - SPACE_H, 'space', t < F.qteLock ? 'lock' : hot ? 'hot' : F.spinning ? 'held' : 'next', fb < 0)
    p.end()
  }
}

/** 照順序按的一排方向鍵：舵卡死、開機碼、點火碼；纏住是上下兩顆 */
const GAP = 1.6
const SEQ_MAX = Math.max(...SEQ_N)
/** 剛按完一組，整組綠的留多久才換下一組（秒） */
const BOOT_SHOW = 0.3
/** 舵卡住的時候歪幾度；旁邊那個圓錶佔多寬、多大 */
const STUCK = 38 / 360
const DIAL_W = 16.6
const DIAL_R = 7.4
/** 指北針的針：指著的那一半是亮的，另一半是暗的，各分兩面打光；正上方的三角形是要對準的地方 */
const NORTH = [[0, -5.2, 0, 0.6, -1.5, 0], [0, -5.2, 1.5, 0, 0, 0.6]]
const SOUTH = [[0, 4.8, 0, -0.6, -1.5, 0], [0, 4.8, 1.5, 0, 0, -0.6]]
const MARK = [0, 1.7, 1.1, 0, -1.1, 0]
/** 板子左右的框 */
const EDGE_X = 3
const CODE_W = 2 * EDGE_X + BOOT_N * CAP_W + (BOOT_N - 1) * GAP
const TANGLE_W = 2 * EDGE_X + DIAL_W + 2 * CAP_W + GAP
const JAM_W = 2 * EDGE_X + DIAL_W + SEQ_MAX * CAP_W + (SEQ_MAX - 1) * GAP

export class KeyRow implements Gauge {
  readonly el: HTMLElement
  private readonly k: number
  private readonly p: Panel
  /** 幾顆鍵（變了要重畫板子）、板子的左邊、第一顆鍵的左邊；鍵的上緣、整張多高 */
  private n = -1
  private x = 0
  private at = 0
  private readonly top: number
  private readonly tall: number
  /** 舵還歪多少（慢慢擺正）；纏住的螺旋槳轉開了多少 */
  private bent = STUCK
  private rev = 0
  private was = 0

  /** 哪一種故障；破洞是點火碼 */
  constructor(k: number) {
    this.k = k
    const jam = k === FAULT.JAM
    this.top = jam ? 3.4 : 5
    this.tall = this.top + CAP_H + (jam ? 3.4 : 1.9)
    this.p = new Panel(jam ? JAM_W : k === FAULT.TANGLE ? TANGLE_W : CODE_W, this.tall, () => this.board())
    this.el = this.p.el
  }

  size(unit: number): void {
    this.p.size(unit)
  }

  /** 板子：外殼、螺栓、圓錶、按鈕的座子 */
  private board(): void {
    const { p, k, n, tall } = this
    if (n < 0) return
    const W = k === FAULT.JAM ? JAM_W : k === FAULT.TANGLE ? TANGLE_W : CODE_W
    const side = k === FAULT.JAM || k === FAULT.TANGLE ? DIAL_W : 0
    const w = 2 * EDGE_X + side + n * CAP_W + (n - 1) * GAP
    const x = (this.x = (W - w) / 2)
    this.at = x + EDGE_X + side
    shell(p, x, 0, x + w, tall, 1.8)
    for (const a of side > 0 ? [w - 2.1] : [2.6, w - 2.6]) {
      bolt(p, x + a, side > 0 ? 2.1 : 2.6, 0.013 * a, side > 0 ? 1.1 : 1.5)
      if (side > 0) bolt(p, x + a, tall - 2.1, 0.031 * a, 1.1)
    }
    for (let i = 0; i < n; i++) socket(p, this.at + i * (CAP_W + GAP), this.top, false)
    if (side === 0) return
    const cx = this.dialX
    dial(p, cx, tall / 2, DIAL_R, k === FAULT.JAM ? 36 : 24, 3)
    if (k === FAULT.JAM) p.poly(MARK, cx, tall / 2 - DIAL_R + 1.4, 0, INK.OK, 0.9)
  }

  /** 圓錶的中心 */
  private get dialX(): number {
    return this.x + EDGE_X - 0.6 + DIAL_R
  }

  update(F: Faults, t: number): void {
    const { p, k } = this
    const fb = flash(F, t)
    const n = k === FAULT.JAM ? F.seqN : k === FAULT.TANGLE ? 2 : BOOT_N
    if (n !== this.n) {
      this.n = n
      p.redraw()
    }
    mood(p, fb)
    p.begin()
    if (k === FAULT.JAM) this.jam(F, t, fb < 0)
    else if (k === FAULT.TANGLE) this.tangle(F, t, fb < 0)
    else this.code(F, t, fb < 0)
    p.end()
  }

  private jam(F: Faults, t: number, bad: boolean): void {
    const { p, at } = this
    for (let i = 0; i < F.seqN; i++) cap(p, at + i * (CAP_W + GAP), this.top, SEQ_KEYS[F.seq[i]], i < F.seqK ? 'done' : i === F.seqK ? 'next' : 'idle', bad)
    const dt = Math.max(0, Math.min(0.1, t - this.was))
    this.was = t
    this.bent += (STUCK * (1 - F.seqK / Math.max(1, F.seqN)) - this.bent) * (1 - Math.exp(-10 * dt))
    const [cx, cy] = [this.dialX, this.tall / 2]
    const a = this.bent
    for (let e = 0; e < 2; e++) {
      const n = e ? 0.6 : -0.6
      const lit = shine(n * Math.cos(a * TAU), n * Math.sin(a * TAU), 0.8)
      p.poly(SOUTH[e], cx, cy, a, INK.STEEL, 0.9 * lit)
      p.poly(NORTH[e], cx, cy, a, INK.HAND, 2.4 * lit)
    }
    p.disc(cx, cy, 0.9, INK.BRASS, 1.2, true)
  }

  private tangle(F: Faults, t: number, bad: boolean): void {
    const { p, at } = this
    const n = NEED_TANGLE[F.sev[FAULT.TANGLE]]
    const want = F.wantUD
    // 纏住的螺旋槳：甩一次鬆開一點，跟著轉過去
    const dt = Math.max(0, Math.min(0.1, t - this.was))
    this.was = t
    this.rev += (0.6 * F.prog[FAULT.TANGLE] - this.rev) * (1 - Math.exp(-12 * dt))
    prop(p, this.dialX, this.tall / 2, this.rev, true, 1)
    ladder(p, at, at + 2 * CAP_W + GAP, 2.6, F.prog[FAULT.TANGLE] * n, n)
    cap(p, at, this.top, 'up', want >= 0 ? 'next' : 'idle', bad)
    cap(p, at + CAP_W + GAP, this.top, 'down', want <= 0 ? 'next' : 'idle', bad)
  }

  private code(F: Faults, t: number, bad: boolean): void {
    const { p, at } = this
    // 剛按完一組：整組綠的留一下再換下一組（還沒開始按下一組的時候）
    const prev = F.bootR > 0 && F.bootK === 0 && t - F.bootT < BOOT_SHOW
    const r = prev ? F.bootR - 1 : F.bootR
    const lock = t < F.bootLock
    for (let i = 0; i < BOOT_N; i++) {
      cap(p, at + i * (CAP_W + GAP), this.top, SEQ_KEYS[F.boot[r * BOOT_N + i]], prev || i < F.bootK ? 'done' : lock ? 'lock' : i === F.bootK ? 'next' : 'idle', bad)
    }
    // 破洞的點火碼：後面還有一下發動
    gems(p, CODE_W / 2, 2.5, F.bootR * BOOT_N + F.bootK, BOOT_N, BOOT_N, this.k === FAULT.BREACH ? 1 : 0)
  }
}
