/**
 * 跟「異文」用燈對話的試玩（?talk；規則、牠的樣子在 core/talk.ts）：按鍵、船正上方的提示、聲音，還有畫面下面的試玩面板。
 *
 * 船的正上方（跟搶修的鍵帽同一個位置、同一套樣子）：
 *
 *   │ ◀ │ │ ▶ │ /\/\/\/\/\ │ ▲ │ │ ▼ │    牠的波、你的波（tune-view.ts）：方向鍵調到疊準，整句一次解開
 *          ┌───┐ ┌───┐ ┌───┐
 *          │∴·:│ │·:∵│ │:·∴│             一個字一格：沒調準的時候是散開的亂碼，越準越清楚
 *          └───┘ └───┘ └───┘
 *            ▪    ▬▬ ▪   ▬▬              解開以後才出現：怎麼閃
 *
 * 解開的字變綠，底下出現怎麼閃：▪ 短、▬▬ 長。照著用探照燈打回去，按著的時候格子從左邊填滿，填滿了 = 夠長了
 *
 * 提示是疊在畫面上的 DOM，不是畫進 Field 的東西（跟 keys.ts 一樣：它是操作提示，不屬於世界）。
 * 每一格都會呼叫 update()：元素先建好重複用，值變了才碰 DOM
 */
import { GLYPH_INDEX, GLYPHS } from '../core/hifi'
import { LINES, Talk, TALK, TalkShow } from '../core/talk'
import type { World } from '../core/world'
import type { Sound } from '../platform/audio'
import { bindTap, inputMode } from '../platform/input'
import { anchorAbove } from './keys'
import type { Box } from './marks'
import { h, setText } from './stage'
import { FLASH, NoiseView, WaveView } from './tune-view'

/** 一句最多幾個字、一個字最多閃幾下 */
const COLS = Math.max(...LINES.map(([n]) => n))
const PIPS = 3
/** 打對、按錯的回饋閃多久（秒）：跟搶修的提示一樣 */
const FB = 0.18
/** 對頻的說明：[鍵盤, 觸控][第幾句]。第二句牠的波會飄、第三句還要調高低 */
const TUNE_HOW = [
  ['解碼：按住 ← → 拉寬、壓窄綠色的波，疊到粉紅色的上面', '解碼：牠的波會慢慢飄，用 ← → 跟上去疊準', '解碼：← → 調寬窄、↑ ↓ 調高低，疊到粉紅色的上面'],
  ['解碼：搖桿往左右推，拉寬、壓窄綠色的波，疊到粉紅色的上面', '解碼：牠的波會慢慢飄，搖桿往左右推，跟上去疊準', '解碼：搖桿左右調寬窄、上下調高低，疊到粉紅色的上面'],
]
/** 波的寬窄 → 音高（赫茲） */
const pitch = (f: number): number => 62 + 13 * f

const cap = (label: string, f: string): string => {
  const [tl, hz, tr, vt, bl, br] = f
  const line = hz.repeat(label.length + 2)
  return `${tl}${line}${tr}\n${vt} ${label} ${vt}\n${bl}${line}${br}`
}
const THIN = '┌─┐│└┘'
const BOLD = '┏━┓┃┗┛'
/** 字的框（中間空一格放字）；鍵帽平常細框、按著的時候粗框：先排好 */
const BOX = cap(' ', THIN)
const KEY: Record<string, { thin: string; bold: string }> = {}
for (const k of ['L', '◀', '▶', '▲', '▼']) KEY[k] = { thin: cap(k, THIN), bold: cap(k, BOLD) }

/** 異文的字 → SVG 的線條（寬 1、高 2） */
const paths = new Map<number, string>()
function pathOf(n: number): string {
  let d = paths.get(n)
  if (d !== undefined) return d
  d = ''
  const { polys = [], dots = [] } = GLYPHS[GLYPH_INDEX.get(`rune${n}`)!].proc!
  const f = (v: number): string => v.toFixed(3)
  for (const p of polys) {
    for (let k = 0; k < p.length; k += 2) d += `${k ? 'L' : 'M'}${f(p[k])} ${f(2 * p[k + 1])}`
    d += 'Z'
  }
  for (const [x, y, r] of dots) d += `M${f(x - r)} ${f(2 * y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
  paths.set(n, d)
  return d
}

const NS = 'http://www.w3.org/2000/svg'
/** 一個外星字（字型沒有，用 SVG 畫）；換字才碰 DOM */
class RuneEl {
  readonly el = document.createElementNS(NS, 'svg')
  private readonly path = document.createElementNS(NS, 'path')
  private n = -1

  constructor() {
    this.el.setAttribute('viewBox', '0 0 1 2')
    this.el.append(this.path)
  }

  /** n < 0：不畫 */
  set(n: number): void {
    if (n === this.n) return
    this.n = n
    this.path.setAttribute('d', n < 0 ? '' : pathOf(n))
  }
}

/** 記著上一次寫的 class：沒變就不碰 DOM */
class State {
  private was = ''
  private readonly el: Element
  private readonly base: string

  constructor(el: Element, base: string) {
    this.el = el
    this.base = base
  }

  set(s: string): void {
    if (s === this.was) return
    this.was = s
    this.el.setAttribute('class', s ? `${this.base} ${s}` : this.base)
  }
}

interface Pip {
  st: State
  fill: HTMLElement
  /** 上一次填到幾成 */
  k: number
}
interface Col {
  st: State
  rune: RuneEl
  pips: Pip[]
  noise: NoiseView
  noisy: boolean
}

const scr = { x: 0, y: 0 }

export class TalkScene {
  readonly el: HTMLElement
  /** 畫面下面的試玩面板 */
  readonly panel: HTMLElement
  readonly show = new TalkShow()
  private talk: Talk | null = null
  private world!: World
  /** 停著（選單、暫停）：對頻的音不要一直響 */
  private halted = false
  private readonly wave = new WaveView()
  private readonly waveRow: HTMLElement
  private readonly arrows: { el: HTMLElement; st: State; label: string }[] = []
  private readonly how = h('div', { class: 'khow' })
  private readonly cols: Col[] = []
  private readonly key = h('span', { class: 'cap' })
  private readonly keySt = new State(this.key, 'cap')
  private readonly inner: HTMLElement
  private readonly stats = h('span', { class: 'tstat' })
  private readonly soundBtn = h('button', { type: 'button' })
  private readonly sound: Sound
  // 上一格的樣子：換句、換階段才重排
  private serial = -1
  private form = -1
  private hPx = 0
  private boxH = 0
  private px = NaN
  private py = NaN
  // 上一格響過的
  private hums = 0
  private grabs = 0
  private nods = 0
  private okT = -Infinity
  private badT = -Infinity

  constructor(sound: Sound, toggleSound: () => void) {
    this.sound = sound
    const row = h('div', { class: 'tline' })
    for (let i = 0; i < COLS; i++) {
      const rune = new RuneEl()
      const pips: Pip[] = []
      const code = h('div', { class: 'tcode' })
      for (let k = 0; k < PIPS; k++) {
        const fill = h('b')
        const el = h('i', { class: 'pip' }, fill)
        code.append(el)
        pips.push({ st: new State(el, 'pip'), fill, k: -1 })
      }
      const noise = new NoiseView()
      noise.el.classList.add('empty')
      const el = h('div', { class: 'tcol' }, h('div', { class: 'tbox' }, h('span', { class: 'tframe' }, BOX), rune.el, noise.el), code)
      row.append(el)
      this.cols.push({ st: new State(el, 'tcol'), rune, pips, noise, noisy: false })
    }
    row.append(this.key)
    for (const label of ['◀', '▶', '▲', '▼']) {
      const el = h('span', { class: 'cap' }, KEY[label].thin)
      this.arrows.push({ el, st: new State(el, 'cap'), label })
    }
    const [l, r, up, down] = this.arrows.map((a) => a.el)
    this.waveRow = h('div', { class: 'twrow empty' }, l, r, this.wave.el, up, down)
    this.inner = h('div', { class: 'in' }, this.how, this.waveRow, row)
    this.el = h('div', { class: 'keys talk empty', 'aria-hidden': 'true' }, this.inner)

    const next = h('button', { type: 'button' }, '下一句 ▸')
    this.panel = h('div', { class: 'tpanel' }, next, this.soundBtn, this.stats)
    const on = (el: HTMLElement, f: () => void): void => {
      bindTap(el, () => {
        f()
        // 焦點還給畫面：不然按空白鍵會變成再點一次按鈕
        el.blur()
      })
    }
    on(next, () => this.talk?.skip(this.world.t))
    on(this.soundBtn, toggleSound)
  }

  /** 換了世界（打開、重來）：從頭開始。切到關卡的話沒有對話（只在自由探索的峽谷裡試） */
  begin(w: World): void {
    this.world = w
    const T = (this.talk = w.level ? null : new Talk(w))
    this.show.talk = T
    this.sound.duet(0)
    this.hums = this.grabs = this.nods = 0
    this.okT = this.badT = -Infinity
    this.serial = this.form = -1
    this.el.classList.add('empty')
    this.panel.classList.toggle('empty', !T)
  }

  /** 正在對話嗎：空白鍵不發聲納、L 按住燈才亮 */
  get on(): boolean {
    return this.talk !== null
  }

  /** 空白鍵、觸控的 PING */
  press(): void {
    this.talk?.press(this.world.t)
  }

  /** L、觸控的燈按鈕：按下去、放開 */
  lamp(on: boolean): void {
    this.talk?.lamp(on, this.world.t)
  }

  /** 暫停、切到別的視窗：放開燈，不是玩家自己放的不算 */
  drop(): void {
    this.talk?.drop()
    this.halted = true
    this.sound.duet(0)
  }

  /** 世界走一步之前、之後 */
  drive(w: World): void {
    this.talk?.drive(w)
  }
  step(w: World, dt: number): void {
    this.halted = false
    this.talk?.step(w, dt)
  }

  /** 跟上一格比，多了的就響 */
  private listen(T: Talk): void {
    const S = this.sound
    if (T.hums !== this.hums) S.hum(T.humLen)
    if (T.grabs !== this.grabs) S.seize()
    if (T.nods !== this.nods) S.heed()
    // 最後一下打對的時候響的是「聽懂了」，不要疊在一起
    else if (T.okT > this.okT) S.good()
    if (T.badT > this.badT) S.bad()
    if (T.phase === TALK.DECODE && !this.halted) S.duet(pitch(T.its.f), pitch(T.mine.f), T.its.a, T.mine.a, T.lineT)
    else S.duet(0)
    this.hums = T.hums
    this.grabs = T.grabs
    this.nods = T.nods
    this.okT = T.okT
    this.badT = T.badT
  }

  /** 每一格：聲音、提示、面板 */
  update(w: World, box: Box): void {
    const T = this.talk
    if (!T || box.w <= 0) return
    const t = w.t
    this.listen(T)
    setText(this.soundBtn, `聲音：${this.sound.on ? '開' : '關'} ▸`)
    setText(this.stats, T.phase === TALK.PULL ? '' :
      `第 ${T.line + 1}／${LINES.length} 句　${T.took(t).toFixed(0)} 秒　解碼 ${T.decodeT.toFixed(1)} 秒　燈打錯 ${T.wrongs}`)

    this.el.classList.toggle('empty', T.phase === TALK.PULL)
    if (T.phase === TALK.PULL) return
    if (T.key !== this.serial) {
      // 換了一句：用不到的格子收起來
      this.serial = T.key
      this.form = -1
      for (let i = T.runes.length; i < COLS; i++) this.cols[i].st.set('empty')
    }
    const kb = inputMode() === 'keyboard'
    // 牠說話的時候波就在了（跟著牠一鼓一鼓），疊準以後閃一下才收起來
    const garbled = T.phase === TALK.SAY || T.phase === TALK.DECODE
    const waving = garbled || (T.phase === TALK.REPLY && t - T.lockT < FLASH)
    this.guide(T, t, kb, waving)
    if (waving) {
      this.wave.draw(T, t)
      this.press4(T, w, kb)
    }
    const heard = T.heard(t)
    const live = T.holding(t)
    let b = 0
    const done = T.solved
    for (let i = 0; i < T.runes.length; i++) {
      const c = this.cols[i]
      const noisy = garbled && !done && i <= heard
      if (noisy !== c.noisy) {
        c.noisy = noisy
        c.noise.el.classList.toggle('empty', !noisy)
        if (noisy) c.noise.fit()
      }
      if (noisy) c.noise.draw(T.runes[i], T.clear, t)
      c.st.set(done ? 'done' : i <= heard ? 'heard' : 'wait')
      c.rune.set(i <= heard && !noisy ? T.runes[i] : -1)
      // 怎麼閃：解開的字才看得到；沒解開就直接打燈的話，打對的、正在打的也看得到
      for (const p of c.pips) {
        const B = T.blinks[b]
        if (!B || B.word !== i) {
          p.st.set('empty')
          continue
        }
        const cur = b === T.sent && (T.phase === TALK.REPLY || T.phase === TALK.DECODE)
        const holding = cur && live >= 0
        const ok = b < T.sent || T.phase >= TALK.NOD
        // 沒解開的時候不能從格子的長短看出答案
        const long = B.long || (!done && !ok)
        const size = long ? 'long' : ''
        p.st.set(!done && !ok && !holding ? 'empty' : ok ? `${size} ok` : holding ? `${size} live` : cur && T.phase === TALK.REPLY ? `${size} next` : size)
        const k = ok ? 1 : holding ? (long ? Math.min(1, 0.3 + 0.7 * live) : 1) : 0
        if (k !== p.k) {
          p.k = k
          p.fill.style.transform = `scaleX(${k.toFixed(2)})`
        }
        b++
      }
    }
    this.el.classList.toggle('good', t - T.okT < FB)
    this.el.classList.toggle('bad', t - T.badT < FB)
    this.place(w, box)
  }

  /** 方向鍵：按著的那一顆粗框；第一、二句不用調高低（▲ ▼ 留著位置，波才會一直在正中間）。觸控用搖桿，不畫 */
  private press4(T: Talk, w: World, kb: boolean): void {
    const { x, y } = w.input
    const tuning = T.phase === TALK.DECODE
    const on = [x < 0, x > 0, y > 0, y < 0]
    for (let k = 0; k < 4; k++) {
      const a = this.arrows[k]
      const held = tuning && on[k]
      a.st.set(!kb ? 'empty' : !tuning || (k > 1 && T.line !== 2) ? 'gone' : held ? 'held' : 'wait')
      setText(a.el, held ? KEY[a.label].bold : KEY[a.label].thin)
    }
    this.wave.el.classList.toggle('hot', tuning && T.near)
  }

  /** 最上面一行說明、右邊的鍵帽：要按的時候才出現 */
  private guide(T: Talk, t: number, kb: boolean, waving: boolean): void {
    const P = T.phase
    if (P === TALK.DECODE) {
      setText(this.how, TUNE_HOW[kb ? 0 : 1][T.line])
      setText(this.key, null)
    } else if (P === TALK.REPLY && waving) {
      // 剛疊準、波還在閃：等它收起來再換說明，字才不會跳兩次
      setText(this.how, null)
      setText(this.key, null)
    } else if (P === TALK.REPLY) {
      setText(this.how, kb ? '回話：照著開關探照燈。L 點一下是短，按住到填滿是長' : '回話：照著開關探照燈。「燈」點一下是短，按住到填滿是長')
      setText(this.key, kb ? (T.held ? KEY.L.bold : KEY.L.thin) : null)
      this.keySt.set(!kb ? 'empty' : T.held ? 'held' : 'next')
    } else if (P === TALK.END) {
      setText(this.how, `說完了：${T.took(t).toFixed(0)} 秒，解碼佔 ${T.decodeT.toFixed(1)} 秒。${kb ? '空白鍵' : 'PING'}再來一輪`)
      setText(this.key, null)
    } else {
      setText(this.how, null)
      setText(this.key, null)
    }
    const form = P * 2 + (waving ? 1 : 0)
    if (form !== this.form) {
      this.form = form
      this.waveRow.classList.toggle('empty', !waving)
      this.boxH = 0
    }
  }

  /** 放在船的正上方；上面放不下就往下移（跟 keys.ts 一樣）。高度換階段、畫面大小變了才重量 */
  private place(w: World, box: Box): void {
    if (this.boxH !== box.h) {
      this.boxH = box.h
      this.hPx = this.inner.offsetHeight
      this.wave.fit()
      for (const c of this.cols) if (c.noisy) c.noise.fit()
    }
    anchorAbove(w, box, scr)
    scr.y = Math.max(scr.y, box.y + this.hPx + 4)
    if (scr.x === this.px && scr.y === this.py) return
    this.px = scr.x
    this.py = scr.y
    this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
  }

  /** 觸控的燈按鈕：手指按著才亮（平常的燈按鈕是點一下開、再點一下關） */
  bindLamp(btn: HTMLElement): void {
    const off = (): void => {
      if (!this.talk) return
      this.lamp(false)
      btn.classList.remove('on')
    }
    btn.addEventListener('pointerdown', (e) => {
      if (!this.talk || e.button !== 0) return
      // 手指滑出按鈕也收得到放開
      btn.setPointerCapture(e.pointerId)
      this.lamp(true)
      btn.classList.add('on')
    })
    btn.addEventListener('pointerup', off)
    btn.addEventListener('pointercancel', () => {
      this.drop()
      btn.classList.remove('on')
    })
  }
}

