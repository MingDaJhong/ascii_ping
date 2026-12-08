/**
 * 搶修的按鍵提示：出故障的時候，要按的鍵用框線字元畫成一顆一顆的鍵帽（跟整個畫面一樣是字），浮在潛水艇的正上方。
 * 以前要按什麼、什麼時候按都在畫面下方紅色的搶修面板裡，眼睛要一直在船和面板之間來回（尤其抓時機的游標），
 * 現在看著船就知道要按什麼；面板只留「壞了什麼、為什麼」的說明。
 *
 *   ┌───┐ ┏━━━┓      ┌───────┐
 *   │ ◀ │ ┃ ▶ ┃      │ SPACE │ [·····▒▒◆▒·······]
 *   └───┘ ┗━━━┛      └───────┘
 *
 * 每一種要按鍵修的故障一列（同時最多 MAX_ACTIVE 種）：
 *   翻覆  ◀ ▶，下一下要按的那一顆換成粗框、亮起來、一跳一跳（交替：同一邊連按不算）
 *   纏住  ▲ ▼，一樣亮下一顆（交替最快）
 *   舵卡死  照順序的方向鍵：按過的變綠、現在要按的那一顆粗框
 *   破洞、冰封、當機  SPACE（觸控是 PING）加一條抓時機的軌道：游標掃進亮的那一段時鍵帽變成雙線框、反白（現在按！）
 * 每一列下面一條進度條。修對一下整組變綠、按錯變紅晃一下。顏色跟儀表一樣（灰綠、青綠），不用很跳的顏色。
 * 壞了哪裡不寫字：船上壞掉的地方有閃爍的 /!\（marks.ts）；有提示的時候畫面上方的警告藏起來（不然會跟鍵帽疊在一起）。
 * 鍵上的字都是一格寬的（SPACE 不寫「空白鍵」：中文字在等寬字型裡不是剛好兩格寬，框線會對不齊）；
 * 方向用實心三角形（跟下面控制列的方向鈕一樣，比 ↑ 這種細的箭頭看得清楚）。
 *
 * 這是疊在畫面上的 DOM（跟儀表一樣），不是畫進 Field 的東西：它是操作提示，不屬於世界，畫質、密度不用影響它。
 * 每一格都會呼叫 update()：元素、字串先建好重複用（鍵帽的字照框線、鍵先排好），只在值變了的時候才碰 DOM
 */
import { FAULT, MAX_ACTIVE, SEQ_KEYS } from '../core/fault'
import { BODY_MID } from '../core/level/plan'
import { BU0, BU1, BV1, toWorld } from '../core/sub'
import type { World } from '../core/world'
import { toScreen, type Box } from './marks'
import { h, setText } from './stage'

/** 一列最多幾顆鍵（舵卡死的順序最長 Faults.seq 的長度） */
const CAPS = 8
/** 一列一種故障，照這個順序（跟搶修面板一樣：最要緊的在上面） */
const ORDER = [FAULT.BREACH, FAULT.FREEZE, FAULT.FLIP, FAULT.JAM, FAULT.TANGLE, FAULT.POWER]
/** 提示的中心對著指揮塔（局部座標 u，大約在指揮塔頂的中間） */
const SAIL_C = 1.3
/** 鍵帽的底離天線頂多高（公尺）：剛好在船的上面，不會蓋住指揮塔 */
const LIFT = 1.2
/** 船身從中間到最遠的那一頭、到天線頂（公尺）：翹起來的時候提示照這個往上移，不會蓋住翹起來的船頭（船尾） */
const HALF_L = Math.max(-BU0, BU1)
const HALF_H = BV1 - BODY_MID
/** 修對、按錯的回饋閃多久（秒） */
const FB = 0.18
/** 抓時機的軌道幾格、進度條幾格 */
const TRACK_N = 25
const BAR_N = 9

/** 鍵帽的框：細的（平常）、粗的（現在要按這顆）、雙線（抓時機：現在按！）。左上、橫、右上、直、左下、右下 */
type Frame = 'thin' | 'bold' | 'dbl'
const FRAMES: Record<Frame, string> = { thin: '┌─┐│└┘', bold: '┏━┓┃┗┛', dbl: '╔═╗║╚╝' }
const LABEL: Record<string, string> = { up: '▲', down: '▼', left: '◀', right: '▶' }
/** 每一種框、每一個鍵的鍵帽（三行字），先排好：每一格換鍵、換狀態不用組字串 */
const CAP_TEXT: Record<Frame, Record<string, string>> = { thin: {}, bold: {}, dbl: {} }
for (const f of Object.keys(FRAMES) as Frame[]) {
  const [tl, hz, tr, vt, bl, br] = FRAMES[f]
  for (const l of ['▲', '▼', '◀', '▶', 'SPACE', 'PING']) {
    const line = hz.repeat(l.length + 2)
    CAP_TEXT[f][l] = `${tl}${line}${tr}\n${vt} ${l} ${vt}\n${bl}${line}${br}`
  }
}
/** 狀態 → 框：要按的粗框、抓時機現在按的雙線，其他細框（顏色另外照 class） */
const FRAME_OF: Record<string, Frame> = { idle: 'thin', wait: 'thin', lock: 'thin', done: 'thin', next: 'bold', hot: 'dbl' }
/** 進度條的兩段（填滿的、還沒的），照格數先排好 */
const BAR_FILL: string[] = []
const BAR_REST: string[] = []
for (let k = 0; k <= BAR_N; k++) {
  BAR_FILL.push('█'.repeat(k))
  BAR_REST.push('·'.repeat(BAR_N - k))
}

interface Cap {
  el: HTMLElement
  /** 現在寫的鍵帽（'' = 沒用到，藏起來）、什麼狀態（照 class 寫的，比較過才改） */
  text: string
  state: string
}

interface Row {
  el: HTMLElement
  caps: Cap[]
  /** 抓時機的軌道：一格一個字（· 亮的那一段 ▒，游標 ◆，游標在亮的那一段裡變成 █） */
  track: HTMLElement
  cells: HTMLElement[]
  /** 進度條：填滿的、還沒的兩段 */
  bar: HTMLElement
  fill: HTMLElement
  rest: HTMLElement
  /** 上一次寫進 DOM 的值（沒變就不寫） */
  winA: number
  winW: number
  cur: number
  now: boolean
  prog: number
}

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

/**
 * 潛水艇正上方的那一點（畫面區裡的 CSS 像素，寫到 out）：對著指揮塔，在天線頂再高一點。高度照船身的中間算（不照天線頂轉）：
 * 平常的俯仰、搖晃不會讓提示上上下下；翹起來（翻覆、被噴斜）的時候照翹了多少往上移（翹到垂直的時候在翹起來的那一頭上面）。
 * 鍵盤的按鍵提示、觸控的手勢提示（gesture-prompt.ts）都放在這裡
 */
export function anchorAbove(w: World, box: Box, out: { x: number; y: number }): void {
  toWorld(w.pose(), SAIL_C, BODY_MID, tmp)
  const a = w.tilt
  const ay = tmp.y + HALF_L * Math.abs(Math.sin(a)) + HALF_H * Math.abs(Math.cos(a)) + LIFT
  toScreen(w, box, tmp.x, ay, out)
}

export class KeyPrompt {
  readonly el: HTMLElement
  private rows: Row[] = []
  private px = NaN
  private py = NaN
  /** 整組多高（像素；列數變了才重量）：放不下的時候往下移，不要超出畫面的上緣 */
  private hPx = 0
  private nShown = -1

  constructor() {
    const inner = h('div', { class: 'in' })
    for (let r = 0; r < MAX_ACTIVE; r++) {
      const caps: Cap[] = []
      const line = h('div', { class: 'line' })
      for (let i = 0; i < CAPS; i++) {
        const el = h('span', { class: 'cap empty' })
        line.append(el)
        caps.push({ el, text: '', state: '' })
      }
      const cells: HTMLElement[] = []
      for (let i = 0; i < TRACK_N; i++) cells.push(h('span', {}, '·'))
      const track = h('span', { class: 'track empty' }, '[', ...cells, ']')
      line.append(track)
      const fill = h('span', { class: 'f' })
      const rest = h('span', { class: 'r' })
      const bar = h('span', { class: 'kbar' }, '[', fill, rest, ']')
      const el = h('div', { class: 'krow empty' }, line, bar)
      inner.append(el)
      this.rows.push({ el, caps, track, cells, bar, fill, rest, winA: NaN, winW: NaN, cur: -1, now: false, prog: -1 })
    }
    this.el = h('div', { class: 'keys empty', 'aria-hidden': 'true' }, inner)
  }

  /**
   * 每一格：哪幾種故障要按鍵、下一下按哪一顆、抓時機的游標在哪裡；整組放在潛水艇的正上方。
   * box：畫面（canvas）在畫面區裡的位置、大小（CSS 像素）；touch：觸控（空白鍵寫成 PING）。
   * 回傳有沒有顯示（有的話畫面上方的警告藏起來）
   */
  update(w: World, box: Box, touch: boolean): boolean {
    const F = w.faults
    const lv = w.level
    let n = 0
    if (lv && !lv.done && box.w > 0) {
      const t = w.t
      for (const k of ORDER) {
        if (F.sev[k] === 0 || n >= this.rows.length) continue
        const row = this.rows[n]
        let used = 0
        if (k === FAULT.BREACH || k === FAULT.FREEZE || k === FAULT.POWER) {
          // 抓時機：一次只修一種（破洞最先），其他的等著（當機會自己恢復）
          if (F.qteFor !== k) continue
          const now = F.qteIn(t)
          this.cap(row.caps[used++], touch ? 'PING' : 'SPACE', t < F.qteLock ? 'lock' : now ? 'hot' : 'wait')
          this.track(row, F.qtePos(t), F.qteAt, F.qteW, now, true)
        } else {
          this.track(row, 0, 0, 0, false, false)
          if (k === FAULT.FLIP) {
            // 還在翹起來（flipE ≤ 0.8）的時候按了不算：鍵帽先暗著
            const ready = F.flipE > 0.8
            const want = F.wantLR
            this.cap(row.caps[used++], LABEL.left, !ready ? 'idle' : want <= 0 ? 'next' : 'idle')
            this.cap(row.caps[used++], LABEL.right, !ready ? 'idle' : want >= 0 ? 'next' : 'idle')
          } else if (k === FAULT.TANGLE) {
            const want = F.wantUD
            this.cap(row.caps[used++], LABEL.up, want >= 0 ? 'next' : 'idle')
            this.cap(row.caps[used++], LABEL.down, want <= 0 ? 'next' : 'idle')
          } else if (k === FAULT.JAM) {
            for (let i = 0; i < F.seqN && used < CAPS; i++) {
              this.cap(row.caps[used++], LABEL[SEQ_KEYS[F.seq[i]]], i < F.seqK ? 'done' : i === F.seqK ? 'next' : 'idle')
            }
          }
        }
        for (let i = used; i < CAPS; i++) this.cap(row.caps[i], '', '')
        // 舵卡死按過的鍵帽變綠，就是進度：不用另外一條
        this.progress(row, k === FAULT.JAM ? -1 : F.prog[k])
        row.el.classList.remove('empty')
        n++
      }
    }
    for (let r = n; r < this.rows.length; r++) this.rows[r].el.classList.add('empty')
    this.el.classList.toggle('empty', n === 0)
    if (n === 0) {
      this.nShown = 0
      return false
    }
    const fb = w.t - F.fbT < FB
    this.el.classList.toggle('good', fb && F.fbOk)
    this.el.classList.toggle('bad', fb && !F.fbOk)
    if (n !== this.nShown) {
      this.nShown = n
      this.hPx = (this.el.firstElementChild as HTMLElement).offsetHeight
    }
    this.place(w, box)
    return true
  }

  /**
   * 一顆鍵帽：上面的字（▲ ▼ ◀ ▶ SPACE PING；'' 藏起來）、狀態（next 要按這顆、idle、done 按過了、wait／hot／lock 抓時機）。
   * 框照狀態換（粗框、雙線），字串都是先排好的
   */
  private cap(c: Cap, label: string, state: string): void {
    const text = label ? CAP_TEXT[FRAME_OF[state]][label] : ''
    if (c.text !== text) {
      c.text = text
      setText(c.el, text)
    }
    if (c.state !== state) {
      if (c.state) c.el.classList.remove(c.state)
      if (state) c.el.classList.add(state)
      c.state = state
    }
  }

  /**
   * 抓時機的軌道：游標 pos、亮的那一段（中心 a、寬 wd；都是 0～1）、現在按得到嗎（now：Faults.qteIn）。
   * 游標的字照 now（不照格子算：格子很粗，邊上那一格會跟鍵帽說的不一樣）。游標換格、亮的那一段換位置才重寫
   */
  private track(row: Row, pos: number, a: number, wd: number, now: boolean, on: boolean): void {
    row.track.classList.toggle('empty', !on)
    if (!on) return
    const cur = Math.round(pos * (TRACK_N - 1))
    if (cur === row.cur && now === row.now && a === row.winA && wd === row.winW) return
    row.cur = cur
    row.now = now
    row.winA = a
    row.winW = wd
    for (let i = 0; i < TRACK_N; i++) {
      // 格子的中心在亮的那一段裡
      const inWin = Math.abs(i / (TRACK_N - 1) - a) <= wd / 2
      const el = row.cells[i]
      setText(el, i === cur ? (now ? '█' : '◆') : inWin ? '▒' : '·')
      el.className = i === cur ? 'c' : inWin ? 'w' : ''
    }
  }

  /** 進度條（p < 0：不要進度條） */
  private progress(row: Row, p: number): void {
    row.bar.classList.toggle('empty', p < 0)
    if (p < 0) return
    const q = Math.round(Math.max(0, Math.min(1, p)) * BAR_N)
    if (q === row.prog) return
    row.prog = q
    setText(row.fill, BAR_FILL[q])
    setText(row.rest, BAR_REST[q])
  }

  /**
   * 放在潛水艇的正上方：對著指揮塔，底在天線頂再高一點。高度照船身的中間算（不照天線頂轉）：
   * 平常的俯仰、搖晃不會讓提示上上下下；翹起來（翻覆、被噴斜）的時候照翹了多少往上移（翹到垂直的時候在翹起來的那一頭上面）
   */
  private place(w: World, box: Box): void {
    anchorAbove(w, box, scr)
    // 矮的畫面、船翹起來的時候船上面放不下：貼著畫面的上緣（不要跑出去）
    scr.y = Math.max(scr.y, box.y + this.hPx + 4)
    if (scr.x === this.px && scr.y === this.py) return
    this.px = scr.x
    this.py = scr.y
    this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
  }
}
