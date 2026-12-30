/**
 * 井主（core/level/lord.ts）的儀表：
 *
 *   LordMark   船的右邊（跟千眼的圖標同一個地方，兩個不會同時出現）：
 *
 *     ◉ 43% +18▲▲        瘋了幾成（滿了就被拖進夢裡）、這一次漲了多少、漲得多快，顏色跟著變：綠、黃、紅
 *     ██████▍             牠在畫面裡就在漲，看牠就知道為什麼，不用另外寫；-40▼▼ 撞了牠、一下子降了多少；▼ 正在慢慢退。
 *                         有酒的話（lord.ts 的 WINE_ON，現在拔掉了）酒▼ 正在喝，倒酒的時候寫倒了幾成
 *
 *   MadView    瘋狂的時候畫面四周的暗角
 *
 *   DreamDial  解夢的轉盤：一圈刻度圍著船，聖劍的指針、白格子、進度
 *
 * 左上船況的「瘋狂」「酒」兩行在 sonar-scene.ts。跟別的儀表一樣是 DOM，值變了才碰
 */
import { BEAT, GREAT, LORD, NOTCH } from '../core/level/lord'
import { toWorld } from '../core/sub'
import type { World } from '../core/world'
import { type Box, toScreen } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

const SIDE = 19
/** 量表幾格；一格再分八份，漲一點點也看得到在動 */
const BAR_N = 14
const EIGHTH = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']
/** 0.25 秒裡降多少以上，數字彈一下：撞牠那一下才彈，漲的時候再快也不彈（不然一直在抖） */
const POP = 0.05
/** 撞了牠以後，降了多少寫幾秒 */
const DROP_T = 2
const DROP = Array.from({ length: 101 }, (_, k) => `-${k}▼▼`)
const POUR = Array.from({ length: 6 }, (_, k) => `倒酒${'▮'.repeat(k)}${'▯'.repeat(5 - k)}`)
const PCT = Array.from({ length: 101 }, (_, k) => `${k}%`)
const GAIN = Array.from({ length: 201 }, (_, k) => (k > 0 ? `+${k}` : ''))
const BAR = Array.from({ length: BAR_N * 8 + 1 }, (_, k) => '█'.repeat(k >> 3) + EIGHTH[k & 7])
/** 漲得多快：每秒多少以上是兩個、三個箭頭（剛看到牠一個，盯著牠兩秒兩個、快四秒三個） */
const RISE = ['', '▲', '▲▲', '▲▲▲']
const FAST = [0.08, 0.15]

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class LordMark {
  readonly el: HTMLElement
  private readonly body: HTMLElement
  private readonly st: State
  private readonly pct = h('i', { class: 'pct' })
  private readonly up = h('i', { class: 'up' })
  private readonly down = h('i', { class: 'lit' })
  private readonly bar = h('i', {})
  private readonly rest = h('i', { class: 'r' }, '█'.repeat(BAR_N))
  private low = false
  private px = NaN
  private py = NaN
  /** 0.25 秒前是多少：一下子變很多的話數字彈一下 */
  private was = 0
  private wasT = 0
  private popT = -Infinity
  private popped = false

  constructor() {
    this.body = h('b', {},
      h('span', {}, h('i', { class: 'eye' }, '◉'), this.pct, this.up, this.down),
      h('span', { class: 'bar' }, this.rest, this.bar))
    this.el = h('div', { class: 'ear lord off', 'aria-hidden': 'true' }, this.body)
    this.st = new State(this.el, 'ear lord')
    this.st.set('off')
  }

  /** below：船溫的圖標現在有顯示（排到它下面） */
  update(w: World, box: Box, below: boolean): void {
    const L = w.level?.lord
    if (!L || w.level!.done || box.w <= 0 || !(L.state === LORD.STALK || L.state === LORD.BACK || L.state === LORD.GRAB)) {
      this.st.set('off')
      this.was = 0
      return
    }
    const { t } = w
    const { rising } = L
    const hit = t - L.ramT < DROP_T && L.drop > 0
    this.st.set((L.san < 0.35 ? 'calm' : L.san < 0.7 ? 'wary' : 'hot') + (rising ? ' rising' : ''))
    setText(this.pct, PCT[Math.min(100, Math.round(L.san * 100))])
    setText(this.up, rising ? `${GAIN[Math.min(200, Math.round(L.gain * 100))]}${RISE[L.rate > FAST[1] ? 3 : L.rate > FAST[0] ? 2 : 1]}` : '')
    setText(this.bar, BAR[Math.min(BAR_N * 8, Math.round(L.san * BAR_N * 8))])
    setText(this.down, L.pouring > 0 ? POUR[Math.min(5, Math.floor(L.pouring * 6))] : L.drinking ? '酒▼' : hit ? DROP[Math.round(L.drop * 100)] : L.easing ? '▼' : '')
    if (t - this.wasT > 0.25 || t < this.wasT) {
      if (this.was - L.san > POP) this.popT = t
      this.was = L.san
      this.wasT = t
    }
    const pop = t - this.popT < 0.35
    if (pop !== this.popped) {
      this.popped = pop
      this.body.classList.toggle('pop', pop)
    }
    if (below !== this.low) {
      this.low = below
      this.body.classList.toggle('low', below)
    }
    toWorld(w.pose(), 0, 0, tmp)
    toScreen(w, box, tmp.x + SIDE, tmp.y, scr)
    if (scr.x === this.px && scr.y === this.py) return
    this.px = scr.x
    this.py = scr.y
    this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
  }
}

/**
 * 瘋狂的時候畫面四周暗下來、往中間收，跟心跳同一下縮一下（一秒最多 1.3 下）。用 CSS 蓋一層：
 * 手機沒有 CRT 濾鏡（platform/webgl.ts 的 u_haze 在那裡沒有作用），這一層每一種畫質都有
 */
export class MadView {
  readonly el = h('div', { class: 'madv off', 'aria-hidden': 'true' })
  private a = 0
  private z = 0

  update(w: World): void {
    const L = w.level?.lord
    // 夢蓋上來就收掉：大眼睛自己有亮有暗
    const san = L ? L.eyes * (1 - L.veil) : 0
    // 心跳那一下縮進來，再慢慢放開
    const beat = L && san > BEAT ? Math.exp(-4 * L.beat) * Math.min(1, 25 * L.beat) : 0
    const a = san < 0.01 ? 0 : Math.round(100 * Math.min(1, 1.15 * san ** 0.7) * (0.8 + 0.2 * beat)) / 100
    const z = Math.round(500 * (1.75 - 0.72 * san - 0.07 * san * beat)) / 500
    if (a !== this.a) {
      // 沒在發瘋的時候整層拿掉：蓋滿畫面的透明層也要佔顯示卡的記憶體（手機）
      if (a > 0 !== this.a > 0) this.el.classList.toggle('off', a === 0)
      this.a = a
      this.el.style.opacity = String(a)
    }
    if (z !== this.z && a > 0) {
      this.z = z
      this.el.style.transform = `scale(${z})`
    }
  }
}

const NS = 'http://www.w3.org/2000/svg'
const svg = (tag: string, attrs: Record<string, string>): SVGElement => {
  const el = document.createElementNS(NS, tag)
  for (const k in attrs) el.setAttribute(k, attrs[k])
  return el
}
const TAU = Math.PI * 2

/** 夢裡的畫面先放大幾成（platform/webgl.ts 的 over）：左右斜的時候四個角才不會露出來 */
export const DREAM_OVER = 0.055
/** 轉盤的圈離船的中間幾公尺：剛好圍著整艘船（半艘 17 公尺，在夢裡再放大一點）；CSS 裡圈的半徑是 10em */
const DIAL_M = 21
const DIAL_R = 10
/** 刻度從哪裡到哪裡（em）：平常的、整 30 度的、白格子的、剛剛好的那幾條 */
const TICK = { DIM: [9.75, 10.25], MAIN: [9.5, 10.5], ZONE: [9.25, 10.75], GREAT: [8.9, 11.1] } as const
/** 指針掃過去，後面幾條刻度還點著燭火 */
const TRAIL_N = 20
/** 沒解開的話轉盤幾秒收掉（ui 的動畫一樣長：style.css 的 dial-lost） */
const LOST_T = 0.25

/** 第 u 圈（正上方是 0，順時針）、離中間 r 的點 */
const at = (u: number, r: number): string => `${(r * Math.sin(u * TAU)).toFixed(3)} ${(-r * Math.cos(u * TAU)).toFixed(3)}`
/** 一條刻度 */
const tick = (u: number, [r0, r1]: readonly [number, number]): string => `M${at(u, r0)}L${at(u, r1)}`
/** u0～u1 的刻度：半格一條（白格子的頭尾都落在刻度上，lord.ts 的 place） */
const ticks = (u0: number, u1: number, r: readonly [number, number]): string => {
  let d = ''
  for (let k = 0; k <= Math.floor((u1 - u0) * 2 * NOTCH + 0.01); k++) d += tick(u0 + k / (2 * NOTCH), r)
  return d
}
/** u0～u1 的一塊 */
const sector = (u0: number, u1: number, [r0, r1]: readonly [number, number]): string =>
  `M${at(u0, r1)}A${r1} ${r1} 0 0 1 ${at(u1, r1)}L${at(u1, r0)}A${r0} ${r0} 0 0 0 ${at(u0, r0)}Z`
/** 一圈圓點（都順時針畫，跟別的形狀疊在同一條路徑裡才不會挖出洞） */
const dot = (x: number, y: number, r: number): string => `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`
/** 劍刃：一半多寬、劍尖和根在哪裡（正上方是負的） */
const blade = (w: number, tip: number, root: number): string => `M0 ${tip}C${0.2 * w} ${tip + 0.75} ${w} ${tip + 1.25} ${w} ${tip + 1.95}` +
  `C${w} ${tip + 2.6} ${0.42 * w} ${root - 0.55} ${0.34 * w} ${root}H${-0.34 * w}C${-0.42 * w} ${root - 0.55} ${-w} ${tip + 2.6} ${-w} ${tip + 1.95}C${-w} ${tip + 1.25} ${-0.2 * w} ${tip + 0.75} 0 ${tip}Z`
/** 四葉飾：四片各離中間多遠、多大 */
const foil = (y: number, o: number, r: number): string => dot(0, y - o, r) + dot(0, y + o, r) + dot(-o, y, r) + dot(o, y, r)
/**
 * 指針：一把聖劍（使用者要的：神聖、歌德風；以前一條紅線加三角形太機械）。一塊一塊平塗，像外圈的彩繪玻璃：
 * 金色的框、紅寶石的刃、三葉十字的劍格、四葉飾的劍柄；刃的中間一條亮線：拿它對準白格子
 */
const HILT = -8.97
const POMMEL = -8.32
const SWORD = [
  ['hg', blade(0.46, -12.45, -9) + `M-0.88 ${HILT - 0.1}H0.88V${HILT + 0.1}H-0.88Z` +
    [-1, 1].map((q) => dot(1.04 * q, HILT, 0.14) + dot(0.9 * q, HILT - 0.17, 0.14) + dot(0.9 * q, HILT + 0.17, 0.14)).join('') + foil(POMMEL, 0.23, 0.29)],
  ['hd', blade(0.37, -12.15, -9.06) + foil(POMMEL, 0.23, 0.19)],
  ['hr', blade(0.23, -11.85, -9.1) + dot(0, POMMEL, 0.19)],
  ['hl', `M-0.04 -12H0.04V-9.12H-0.04Z` + dot(0, POMMEL, 0.08)],
] as const
/** 一朵燭火（在正上方那條刻度上，尖的朝外）：多高、一半多寬 */
const flame = (h: number, w: number): string => {
  const y = (k: number): string => (-DIAL_R - k * h).toFixed(3)
  return `M0 ${y(-0.42)}C${0.62 * w} ${y(-0.34)} ${0.6 * w} ${y(0.06)} 0 ${y(0.62)}C${-0.6 * w} ${y(0.06)} ${-0.62 * w} ${y(-0.34)} 0 ${y(-0.42)}Z`
}
const face = (...kids: SVGElement[]): SVGElement => {
  const el = svg('svg', { viewBox: '-12 -12 24 24' })
  el.append(...kids)
  return el
}

/**
 * 解夢的轉盤：一圈刻度圍著船，一把聖劍順時針一直掃、掃過的刻度點起一圈燭火再慢慢熄掉；一段又長又亮的白刻度就是白格子
 * （開頭最長的那幾條是剛剛好，加比較多）。要按哪個鍵、進度寫在船底下。
 * 玩法是 DBD 那種，樣子不要像（使用者說太像了）：不要細白圈、空心的白框、中間一個鍵帽。
 * 畫面在搖，轉盤不搖（使用者要的）：它是網頁的元件，永遠在畫面正中間；船的鏡頭會對準那裡（lord.ts 的 center）
 */
export class DreamDial {
  readonly el: HTMLElement
  private readonly st: State
  private readonly band = svg('path', { class: 'dw' })
  private readonly zone = svg('path', { class: 'dz' })
  private readonly great = svg('path', { class: 'dg' })
  /** 剛按中的那一格：往外散開（一按中，白格子馬上換到別的地方，看不出按到了） */
  private readonly echo = svg('path', { class: 'dz' })
  private readonly pop: HTMLElement
  private readonly trail: HTMLElement
  private readonly hand: HTMLElement
  private readonly key = h('kbd')
  private readonly bar: HTMLElement
  private readonly fill = h('i')
  /** 按錯倒扣掉的那一截：紅紅的多留一下再縮掉，看得出扣了多少 */
  private readonly was = h('i', { class: 'dwas' })
  private readonly tip = h('span', { class: 'dt' })
  private z0 = NaN
  private wide = NaN
  private prog = NaN
  private need = NaN
  private okT = NaN
  private step = NaN
  private px = NaN
  private py = NaN
  private r = NaN

  constructor() {
    let dim = ''
    let main = ''
    for (let k = 0; k < NOTCH; k++) {
      if (k % 6 === 0) main += tick(k / NOTCH, TICK.MAIN)
      else dim += tick(k / NOTCH, TICK.DIM)
    }
    const lit = Array.from({ length: TRAIL_N }, (_, k) => {
      // 剛掃到的那一朵才點起來（不要跟劍刃疊在一起），後面越來越小、越來越暗
      const q = 1 - k / TRAIL_N
      const big = (0.55 + 0.75 * q) * (k === 0 ? 0.55 : 1)
      const wide = 0.34 + 0.16 * q
      const el = svg('g', { transform: `rotate(${(-k * 360) / NOTCH})`, opacity: (q ** 1.4 * (k === 0 ? 0.6 : 1)).toFixed(3) })
      el.append(svg('path', { class: 'hf', d: flame(big, wide) }), svg('path', { class: 'hc', d: flame(0.55 * big, 0.5 * wide) }))
      return el
    })
    const layer = (cls: string, ...kids: SVGElement[]): HTMLElement => h('div', { class: `dl ${cls}` }, face(...kids) as unknown as HTMLElement)
    this.trail = layer('dtr', ...lit)
    this.pop = layer('dpop', this.echo)
    this.hand = layer('dh', ...SWORD.map(([cls, d]) => svg('path', { class: cls, d })))
    this.bar = h('div', { class: 'dbar' }, this.was, this.fill)
    this.el = h('div', { class: 'dial off', 'aria-hidden': 'true' },
      layer('dface', svg('circle', { class: 'dp', r: String(DIAL_R) }), svg('path', { class: 'dd', d: dim }), svg('path', { class: 'dd dm', d: main })),
      this.trail,
      layer('dzone', this.band, this.zone, this.great),
      this.pop, this.hand,
      h('div', { class: 'du' }, this.key, this.bar), h('div', { class: 'du dn' }, this.tip))
    this.st = new State(this.el, 'dial')
    this.st.set('off')
  }

  /** tip：第一次才寫的說明（沒有是空的） */
  update(w: World, box: Box, kb: boolean, tip: string): void {
    const L = w.level?.lord
    const { t } = w
    const lost = (L?.state === LORD.CRUSH || L?.state === LORD.SHED) && t - L.since < LOST_T
    // 眼皮差不多張開了才出現
    if (!L || !(L.dreaming || lost) || L.veil < 0.8 || box.w <= 0) {
      this.st.set('off')
      return
    }
    this.st.set(lost ? 'lost' : L.prog >= 1 ? 'full' : t - L.wrongT < 0.3 ? 'bad' : t - L.greatT < 0.3 ? 'good great' : t - L.okT < 0.3 ? 'good' : '')
    const px = box.x + box.w / 2
    const py = box.y + box.h / 2
    // 很窄的畫面（手機直拿）放得下多大就多大
    const r = Math.min((DIAL_M * box.w) / w.viewW, 0.4 * box.w, 0.4 * box.h)
    if (px !== this.px || py !== this.py || r !== this.r) {
      this.px = px
      this.py = py
      this.r = r
      this.el.style.left = `${px}px`
      this.el.style.top = `${py}px`
      this.el.style.fontSize = `${(r / DIAL_R).toFixed(3)}px`
    }
    if (L.okT !== this.okT) {
      // 按中了：舊的那一格留在原地散開
      if (t - L.okT < 0.2 && !Number.isNaN(this.z0)) {
        this.echo.setAttribute('d', this.zone.getAttribute('d') ?? '')
        this.pop.classList.remove('on')
        void this.pop.offsetWidth
        this.pop.classList.add('on')
      }
      this.okT = L.okT
    }
    if (L.zone !== this.z0 || L.wide !== this.wide) {
      this.z0 = L.zone
      this.wide = L.wide
      this.band.setAttribute('d', sector(L.zone, L.zone + L.wide, TICK.ZONE))
      this.zone.setAttribute('d', ticks(L.zone, L.zone + L.wide, TICK.ZONE))
      this.great.setAttribute('d', ticks(L.zone, L.zone + GREAT, TICK.GREAT))
    }
    this.hand.style.transform = `rotate(${(L.needle * 360).toFixed(2)}deg)`
    // 燭火一格一格跟著走：跟底下的刻度對齊，看起來是刻度一條一條點起來
    const step = Math.floor(L.needle * NOTCH)
    if (step !== this.step) {
      this.step = step
      this.trail.style.transform = `rotate(${(step * 360) / NOTCH}deg)`
    }
    if (L.need !== this.need) {
      this.need = L.need
      this.bar.style.setProperty('--n', String(L.need))
    }
    if (L.prog !== this.prog) {
      this.prog = L.prog
      this.was.style.transform = this.fill.style.transform = `scaleX(${L.prog.toFixed(4)})`
    }
    setText(this.key, kb ? '空白鍵' : '點一下')
    setText(this.tip, tip)
  }
}
