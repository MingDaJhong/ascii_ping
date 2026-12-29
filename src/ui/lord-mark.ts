/**
 * 井主（core/level/lord.ts）的儀表：
 *
 *   LordMark   船的右邊（跟千眼的圖標同一個地方，兩個不會同時出現）：
 *
 *     ◉ 43% +18▲▲ ▬◗     瘋了幾成（滿了就被拖進夢裡）、這一次漲了多少、漲得多快，顏色跟著變：綠、黃、紅
 *     ██████▍             後面是為什麼在漲：▬◗ 燈照到牠、●)) 聲納掃到牠、▸◂ 離牠太近；
 *                         酒▼ 正在喝；✕· 撞過牠幾次（三次就被抓走）；倒酒的時候寫倒了幾成
 *
 *   MadView    瘋狂的時候畫面四周的暗角
 *
 *   DreamBar   解夢的時候，畫面最下面一行：要做什麼、答對幾題、還有多久
 *
 * 左上船況的「瘋狂」「酒」兩行在 sonar-scene.ts。跟別的儀表一樣是 DOM，值變了才碰
 */
import { BEAT, CAUSE, DREAM_T, LORD, RAMS } from '../core/level/lord'
import { toWorld } from '../core/sub'
import type { World } from '../core/world'
import { type Box, toScreen } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

const SIDE = 19
/** 量表幾格；一格再分八份，漲一點點也看得到在動 */
const BAR_N = 14
const EIGHTH = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']
/** 一下子漲多少以上，數字彈一下 */
const POP = 0.06
const WHY: string[] = []
WHY[CAUSE.NONE] = ''
WHY[CAUSE.LAMP] = '▬◗'
WHY[CAUSE.PING] = '●))'
WHY[CAUSE.NEAR] = '▸◂'
const RAMMED = Array.from({ length: RAMS + 1 }, (_, k) => (k > 0 ? `${'✕'.repeat(k)}${'·'.repeat(RAMS - k)}` : ''))
const POUR = Array.from({ length: 6 }, (_, k) => `倒酒${'▮'.repeat(k)}${'▯'.repeat(5 - k)}`)
const PCT = Array.from({ length: 101 }, (_, k) => `${k}%`)
const GAIN = Array.from({ length: 201 }, (_, k) => (k > 0 ? `+${k}` : ''))
const BAR = Array.from({ length: BAR_N * 8 + 1 }, (_, k) => '█'.repeat(k >> 3) + EIGHTH[k & 7])
/** 漲得多快 */
const RISE = ['', '▲', '▲▲', '▲▲▲']

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class LordMark {
  readonly el: HTMLElement
  private readonly body: HTMLElement
  private readonly st: State
  private readonly pct = h('i', { class: 'pct' })
  private readonly up = h('i', { class: 'up' })
  private readonly why = h('i', { class: 'lit' })
  private readonly rams = h('i', { class: 'bites' })
  private readonly bar = h('i', {})
  private readonly rest = h('i', { class: 'r' }, '█'.repeat(BAR_N))
  private low = false
  private px = NaN
  private py = NaN
  /** 0.25 秒前是多少：一下子漲很多的話數字彈一下 */
  private was = 0
  private wasT = 0
  private popT = -Infinity
  private popped = false

  constructor() {
    this.body = h('b', {},
      h('span', {}, h('i', { class: 'eye' }, '◉'), this.pct, this.up, this.why, this.rams),
      h('span', { class: 'bar' }, this.rest, this.bar))
    this.el = h('div', { class: 'ear lord off', 'aria-hidden': 'true' }, this.body)
    this.st = new State(this.el, 'ear lord')
    this.st.set('off')
  }

  /** below：船溫的圖標現在有顯示（排到它下面） */
  update(w: World, box: Box, below: boolean): void {
    const L = w.level?.lord
    if (!L || w.level!.done || box.w <= 0 || !(L.state === LORD.STALK || L.state === LORD.BACK)) {
      this.st.set('off')
      this.was = 0
      return
    }
    const { t } = w
    const rising = !L.drinking && L.cause !== CAUSE.NONE
    this.st.set((L.san < 0.35 ? 'calm' : L.san < 0.7 ? 'wary' : 'hot') + (rising ? ' rising' : ''))
    setText(this.pct, PCT[Math.min(100, Math.round(L.san * 100))])
    setText(this.up, rising ? `${GAIN[Math.min(200, Math.round(L.gain * 100))]}${RISE[L.rate > 0.14 ? 3 : L.rate > 0.07 ? 2 : 1]}` : '')
    setText(this.bar, BAR[Math.min(BAR_N * 8, Math.round(L.san * BAR_N * 8))])
    setText(this.why, L.pouring > 0 ? POUR[Math.min(5, Math.floor(L.pouring * 6))] : L.drinking ? '酒▼' : rising ? WHY[L.cause] : '')
    setText(this.rams, RAMMED[Math.min(RAMS, L.grudge)])
    if (t - this.wasT > 0.25 || t < this.wasT) {
      if (L.san - this.was > POP) this.popT = t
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
    const san = L ? L.eyes : 0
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

const TIME_N = 12

export class DreamBar {
  readonly el: HTMLElement
  private readonly say = h('span')
  private readonly dots = h('b')
  private readonly left = h('i')
  private readonly rest = h('i', { class: 'r' })
  private readonly st: State

  constructor() {
    this.el = h('div', { class: 'dreamb off' }, this.say, this.dots, h('span', {}, this.left, this.rest))
    this.st = new State(this.el, 'dreamb')
    this.st.set('off')
  }

  update(w: World, kb: boolean): void {
    const L = w.level?.lord
    if (!L?.dreaming) {
      this.st.set('off')
      return
    }
    this.st.set(w.t - L.wrongT < 0.45 ? 'bad' : w.t - L.okT < 0.45 ? 'good' : '')
    setText(this.say, kb ? '哪隻眼睛在看你？按牠的方向' : '點正在看你的那隻眼睛')
    setText(this.dots, '●'.repeat(L.got) + '○'.repeat(Math.max(0, L.need - L.got)))
    const n = Math.max(0, Math.min(TIME_N, Math.ceil(((L.end - w.t) / DREAM_T) * TIME_N)))
    setText(this.left, '━'.repeat(n))
    setText(this.rest, '─'.repeat(TIME_N - n))
  }
}
