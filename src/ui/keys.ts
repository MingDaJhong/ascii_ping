/**
 * 搶修的按鍵提示：出故障的時候，要按的鍵用框線字元畫成一顆一顆的鍵帽（跟整個畫面一樣是字），浮在潛水艇的正上方。
 * 以前要按什麼、什麼時候按都在畫面下方紅色的搶修面板裡，眼睛要一直在船和面板之間來回（尤其抓時機的游標），
 * 現在看著船就知道要按什麼。每一列最上面一行短短的說明（HOW：壞了什麼、規則是什麼），只有真的要修的時候才出現：
 * 鍵帽看得出按哪一顆，看不出「交替」「抓時機」這種規則，第一次遇到的人不知道怎麼玩。
 *
 *   ┌───┐ ┏━━━┓      ┌───────┐
 *   │ ◀ │ ┃ ▶ ┃      │ SPACE │ [·····▒▒◆▒·······]
 *   └───┘ ┗━━━┛      └───────┘
 *
 * 每一種要按鍵修的故障一列（同時最多 MAX_ACTIVE 種）：
 *   纏住  ▲ ▼，下一下要按的那一顆換成粗框、亮起來、一跳一跳（交替最快）
 *   舵卡死  照順序的方向鍵：按過的變綠、現在要按的那一顆粗框
 *   冰封、當機  SPACE（觸控是 PING）加一條抓時機的軌道：游標掃進亮的那一段時鍵帽變成雙線框、反白（現在按！）
 *   破洞  一樣，但軌道上有好幾個焊點（▒），每個都要按到：焊上的變成實心的綠色 █（一直記著，不用同一趟）
 *   螺旋槳  SPACE 加一條轉速表：按著的時候 █ 從左邊長出來，長到亮的那一段（▒）時鍵帽反白（現在放開！）
 *   過載斷電  開機碼：這一組的五個方向鍵照順序排（按過的變綠、現在要按的粗框），說明寫第幾組；
 *            進度條中間一條 │ 隔開兩組 [█████│██···]，像開機的進度。按錯整組變紅晃一下、鍵帽暗一下（看清楚再按）
 * 每一列下面一條進度條。修對一下整組變綠、按錯變紅晃一下。顏色跟儀表一樣（灰綠、青綠），不用很跳的顏色。
 * 壞了哪裡：船上壞掉的地方有閃爍的 /!\（marks.ts）。
 * 鍵上的字都是一格寬的（SPACE 不寫「空白鍵」：中文字在等寬字型裡不是剛好兩格寬，框線會對不齊）；
 * 方向用實心三角形（跟下面控制列的方向鈕一樣，比 ↑ 這種細的箭頭看得清楚）。
 *
 * 這是疊在畫面上的 DOM（跟儀表一樣），不是畫進 Field 的東西：它是操作提示，不屬於世界，畫質、密度不用影響它。
 * 每一格都會呼叫 update()：元素、字串先建好重複用（鍵帽的字照框線、鍵先排好），只在值變了的時候才碰 DOM
 */
import { BOOT_N, BOOT_ROUNDS, FAULT, type Faults, HOLE_PASS, KEY_ORDER, MAUL_ROUNDS, MAX_ACTIVE, SEQ_KEYS, SPOTS } from '../core/fault'
import { BODY_MID } from '../core/level/plan'
import { BU0, BU1, BV1, toWorld } from '../core/sub'
import type { World } from '../core/world'
import { toScreen, type Box } from './marks'
import { h, setText } from './stage'

/** 一列最多幾顆鍵（舵卡死的順序最長 Faults.seq 的長度） */
const CAPS = 8
/** 一列一種故障，照這個順序（跟搶修面板一樣：最要緊的在上面） */
const ORDER = KEY_ORDER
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
const FRAME_OF: Record<string, Frame> = { idle: 'thin', wait: 'thin', lock: 'thin', done: 'thin', next: 'bold', held: 'bold', hot: 'dbl' }
/** 進度條的兩段（填滿的、還沒的），照格數先排好 */
const BAR_FILL: string[] = []
const BAR_REST: string[] = []
for (let k = 0; k <= BAR_N; k++) {
  BAR_FILL.push('█'.repeat(k))
  BAR_REST.push('·'.repeat(BAR_N - k))
}
/** 過載斷電的進度條：一格一個方向鍵，兩組中間一條 │（像開機的進度，看得出第一組按完了） */
const BOOT_ALL = BOOT_ROUNDS * BOOT_N
const BOOT_FILL: string[] = []
const BOOT_REST: string[] = []
for (let q = 0; q <= BOOT_ALL; q++) {
  let a = ''
  let b = ''
  for (let i = 0; i < BOOT_ALL; i++) {
    if (i > 0 && i % BOOT_N === 0) {
      if (i <= q) a += '│'
      else b += '│'
    }
    if (i < q) a += '█'
    else b += '·'
  }
  BOOT_FILL.push(a)
  BOOT_REST.push(b)
}
/** 過載斷電：剛按完一組，鍵帽留著整組變綠多久（秒）才換下一組（看得出這一組對了） */
const BOOT_SHOW = 0.3

interface Cap {
  el: HTMLElement
  /** 現在寫的鍵帽（'' = 沒用到，藏起來）、什麼狀態（照 class 寫的，比較過才改） */
  text: string
  state: string
}

/** 每一種故障的修法（鍵盤）：一行，規則講清楚（交替、照順序、抓時機） */
export const HOW_KEYS: Record<number, string> = {
  [FAULT.BREACH]: '破洞：游標經過焊點 ▒ 時按空白鍵，全部焊上就補好這一處；按在別的地方會燒穿進水',
  [FAULT.PROP]: '螺旋槳損壞：按住空白鍵試轉，轉速到亮的那一段時放開',
  [FAULT.FREEZE]: '冰封：游標掃進亮的那一段時按空白鍵，震裂冰殼',
  [FAULT.POWER]: '當機：游標掃進亮的那一段時按空白鍵重新開機',
  [FAULT.TANGLE]: '纏住：↑ ↓ 交替連按，甩掉纏住的東西',
  [FAULT.JAM]: '舵卡死：照順序按方向鍵（按錯從頭來）',
}
/**
 * 破洞的說明：補第幾處（洞要焊好幾道：寫第幾道；裂縫一道）、斷電了才補好的話最後點火。
 * 被千眼咬壞的補完一輪又裂開（Faults.rounds）：處數接著算到 6，一開始就看得出來要修比較久
 */
const HOLE_N = HOLE_PASS[HOLE_PASS.length - 1]
/** 裂縫：[總共幾輪 - 1][全部的第幾處] */
const SPOT_HOW: string[][] = []
/** 洞：[總共幾輪 - 1][全部的第幾處][要焊幾道][焊到第幾道] */
const HOLE_HOW: string[][][][] = []
for (let r = 1; r <= MAUL_ROUNDS; r++) {
  const all = r * SPOTS
  const cracks: string[] = []
  const holes: string[][][] = []
  for (let i = 0; i < all; i++) {
    cracks.push(`裂縫 ${i + 1}／${all}：游標經過焊點 ▒ 時按空白鍵，全部焊上就補好這一處；按在別的地方會燒穿進水`)
    const byN: string[][] = []
    for (let n = 0; n <= HOLE_N; n++) {
      const a: string[] = []
      for (let k = 0; k < Math.max(1, n); k++) {
        a.push(`破洞 ${i + 1}／${all}・第 ${k + 1}／${n} 道：游標經過焊點 ▒ 時按空白鍵，全部焊上算一道；按在別的地方會燒穿進水`)
      }
      byN.push(a)
    }
    holes.push(byN)
  }
  SPOT_HOW.push(cracks)
  HOLE_HOW.push(holes)
}
function ignHow(F: Faults, r: number): string {
  const z = F.sev[FAULT.SHOCK] > 0
  return F.ignBoot ? (z ? IGN_BOOT_HOW_Z : IGN_BOOT_HOW)[r] : z ? IGNITE_HOW_Z : IGNITE_HOW
}
/** 船底裂開（Faults.low）：三處都是裂縫 */
const LOW_HOW: string[] = []
for (let i = 1; i <= SPOTS; i++) LOW_HOW.push(`船底裂縫 ${i}／${SPOTS}：游標經過焊點 ▒ 時按空白鍵，全部焊上就補好這一條；按在別的地方會燒穿進水`)
function spotHow(F: Faults): string {
  if (F.low) return LOW_HOW[F.spotNo]
  if (F.spotK > 0) return SPOT_HOW[F.rounds - 1][F.spotNo]
  const a = HOLE_HOW[F.rounds - 1][F.spotNo][Math.min(HOLE_N, F.passN)]
  return a[Math.min(a.length - 1, F.passK)]
}
/** 點火：先兩組點火碼（跟開機碼一樣照順序按方向鍵），最後按住發動 */
const IGN_BOOT_HOW: string[] = []
for (let r = 0; r < BOOT_ROUNDS; r++) IGN_BOOT_HOW.push(`點火 ${r + 1}／${BOOT_ROUNDS + 1}：照順序按方向鍵輸入點火碼（按錯這一組重來）`)
const IGNITE_HOW = `點火 ${BOOT_ROUNDS + 1}／${BOOT_ROUNDS + 1}：按住空白鍵發動，轉速到亮的那一段時放開`
/** 過載斷電也在的時候：點火一起重新開機（不用另外輸入開機碼） */
const IGN_BOOT_HOW_Z = IGN_BOOT_HOW.map((s) => s.replace('點火', '點火＋開機'))
const IGNITE_HOW_Z = IGNITE_HOW.replace('點火', '點火＋開機')
/** 過載斷電的說明：寫現在輸入第幾組（重新開機的感覺：一組一組輸入開機碼） */
const BOOT_HOW: string[] = []
for (let r = 0; r < BOOT_ROUNDS; r++) BOOT_HOW.push(`過載斷電：照順序按方向鍵輸入開機碼 ${r + 1}／${BOOT_ROUNDS}（按錯這一組重來）`)

interface Row {
  el: HTMLElement
  /** 最上面一行：修法 */
  how: HTMLElement
  caps: Cap[]
  /** 抓時機的軌道、轉速表：一格一個字（· 亮的那一段 ▒，游標 ◆，游標在亮的那一段裡變成 █）；每一格現在寫的字、class */
  track: HTMLElement
  cells: HTMLElement[]
  ch: string[]
  cl: string[]
  /** 進度條：填滿的、還沒的兩段 */
  bar: HTMLElement
  fill: HTMLElement
  rest: HTMLElement
  /** 上一次寫進 DOM 的進度（沒變就不寫） */
  prog: number
}

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

/**
 * 潛水艇正上方的那一點（畫面區裡的 CSS 像素，寫到 out）：對著指揮塔，在天線頂再高一點。高度照船身的中間算（不照天線頂轉）：
 * 平常的俯仰、搖晃不會讓提示上上下下；翹起來（被噴斜）的時候照翹了多少往上移（翹到垂直的時候在翹起來的那一頭上面）。
 * 鍵盤的按鍵提示、觸控的手勢提示（gesture-prompt.ts）都放在這裡
 */
export function anchorAbove(w: World, box: Box, out: { x: number; y: number }): void {
  toWorld(w.pose(), SAIL_C, BODY_MID, tmp)
  const a = w.tilt
  const ay = tmp.y + HALF_L * Math.abs(Math.sin(a)) + HALF_H * Math.abs(Math.cos(a)) + LIFT
  toScreen(w, box, tmp.x, ay, out)
}

/**
 * 提示不能蓋到的東西（上面中間的信標那一行）的下緣，換成提示的座標（提示的 offsetParent 左上角是 0，跟 box 一樣）。
 * 沒有、藏起來的話是 -Infinity。會強制排版：只在提示的大小、畫面的大小變了的時候量
 */
export function belowOf(el: HTMLElement | null, prompt: HTMLElement): number {
  if (!el || el.offsetParent === null) return -Infinity
  const host = prompt.offsetParent
  return el.getBoundingClientRect().bottom - (host ? host.getBoundingClientRect().top : 0)
}

export class KeyPrompt {
  readonly el: HTMLElement
  private rows: Row[] = []
  private px = NaN
  private py = NaN
  /** 整組多高（像素；列數變了才重量）：放不下的時候往下移，不要超出畫面的上緣 */
  private hPx = 0
  private nShown = -1
  /** 不能蓋到的東西（信標那一行，sonar-scene.ts 設定）、它的下緣（跟 hPx 一起量） */
  avoid: HTMLElement | null = null
  private topPx = -Infinity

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
      const how = h('div', { class: 'khow' })
      const el = h('div', { class: 'krow empty' }, how, line, bar)
      inner.append(el)
      const ch: string[] = []
      const cl: string[] = []
      for (let i = 0; i < TRACK_N; i++) {
        ch.push('·')
        cl.push('')
      }
      this.rows.push({ el, how, caps, track, cells, ch, cl, bar, fill, rest, prog: -1 })
    }
    this.el = h('div', { class: 'keys empty', 'aria-hidden': 'true' }, inner)
  }

  /**
   * 每一格：哪幾種故障要按鍵、下一下按哪一顆、抓時機的游標在哪裡；整組放在潛水艇的正上方。
   * box：畫面（canvas）在畫面區裡的位置、大小（CSS 像素）；touch：觸控（空白鍵寫成 PING）。
   * 回傳有沒有顯示
   */
  update(w: World, box: Box, touch: boolean): boolean {
    const F = w.faults
    const lv = w.level
    let n = 0
    if (lv && !lv.done && box.w > 0) {
      const t = w.t
      for (const k of ORDER) {
        // 一次只演一種（Faults.focus：按鍵也只算這一種），修好了才換下一種
        if (F.sev[k] === 0 || k !== F.focus || n >= this.rows.length) continue
        const row = this.rows[n]
        let used = 0
        // 破洞剛全部焊好：焊好的樣子（滿的進度條、全部焊上的軌道）先留一下才換成點火碼
        const done = k === FAULT.BREACH && F.justWelded(t)
        if ((k === FAULT.BREACH || k === FAULT.FREEZE || k === FAULT.POWER || k === FAULT.PROP) && (k !== F.bootFor || done)) {
          // 空白鍵一次只修一種（破洞最先），其他的等著（當機會自己恢復）
          if (F.spaceFor !== k) continue
          const label = touch ? 'PING' : 'SPACE'
          row.track.classList.remove('empty')
          if (k === F.spinFor) {
            const hot = F.spinIn(t)
            this.cap(row.caps[used++], label, t < F.qteLock ? 'lock' : hot ? 'hot' : F.spinning ? 'held' : 'next')
            this.spinTrack(row, F.spinOf(t), F.spinAt, F.spinW, hot)
          } else {
            const now = F.qteIn(t)
            this.cap(row.caps[used++], label, done ? 'done' : t < F.qteLock ? 'lock' : now ? 'hot' : 'wait')
            this.track(row, w, now, done)
          }
        } else {
          row.track.classList.add('empty')
          // 過載斷電、點火的時候方向鍵只拿來輸入開機碼、點火碼：纏住、舵卡死的鍵帽暗著等
          const mute = F.bootFor >= 0
          if (k === FAULT.TANGLE) {
            const want = F.wantUD
            this.cap(row.caps[used++], LABEL.up, !mute && want >= 0 ? 'next' : 'idle')
            this.cap(row.caps[used++], LABEL.down, !mute && want <= 0 ? 'next' : 'idle')
          } else if (k === FAULT.JAM) {
            for (let i = 0; i < F.seqN && used < CAPS; i++) {
              this.cap(row.caps[used++], LABEL[SEQ_KEYS[F.seq[i]]], i < F.seqK ? 'done' : i === F.seqK && !mute ? 'next' : 'idle')
            }
          } else if (k === F.bootFor) {
            // 剛按完一組：整組綠的留一下再換下一組（還沒開始按下一組的時候）
            const prev = F.bootR > 0 && F.bootK === 0 && t - F.bootT < BOOT_SHOW
            const r = prev ? F.bootR - 1 : F.bootR
            const lock = t < F.bootLock
            for (let i = 0; i < BOOT_N; i++) {
              const st = prev || i < F.bootK ? 'done' : lock ? 'lock' : i === F.bootK ? 'next' : 'idle'
              this.cap(row.caps[used++], LABEL[SEQ_KEYS[F.boot[r * BOOT_N + i]]], st)
            }
          }
        }
        for (let i = used; i < CAPS; i++) this.cap(row.caps[i], '', '')
        const br = Math.min(BOOT_ROUNDS - 1, F.bootR)
        setText(row.how, k === FAULT.SHOCK ? BOOT_HOW[br]
          : k === FAULT.BREACH ? (!F.igniting || done ? spotHow(F) : ignHow(F, br)) : HOW_KEYS[k])
        // 舵卡死按過的鍵帽變綠，就是進度：不用另外一條；開機碼、點火碼是兩組中間隔開的進度條
        if (k === F.bootFor && !done) this.bootBar(row, F.bootR * BOOT_N + F.bootK)
        else this.progress(row, k === FAULT.JAM ? -1 : F.prog[k])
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
      this.topPx = belowOf(this.avoid, this.el)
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
   * 抓時機的軌道（冰封、當機一段亮的；破洞好幾個焊點，焊上的變成實心的綠色）、游標、現在按得到嗎（now：Faults.qteIn）。
   * 游標的字照 now（不照格子算：格子很粗，邊上那一格會跟鍵帽說的不一樣）
   */
  private track(row: Row, w: World, now: boolean, done = false): void {
    const F = w.faults
    const t = w.t
    // done：破洞剛全部焊好（點火前留一下）：軌道上全部焊上、沒有游標
    const cur = done ? -1 : Math.round(F.qtePos(t) * (TRACK_N - 1))
    const hw = F.qteW / 2
    const weld = F.qteFor === FAULT.BREACH || done
    for (let i = 0; i < TRACK_N; i++) {
      const x = i / (TRACK_N - 1)
      // 格子的中心在亮的那一段（焊點）裡；破洞的焊點焊上了沒有
      let inWin = false
      let done = false
      if (weld) {
        for (let j = 0; j < F.weldN; j++) {
          if (Math.abs(x - F.weldAt[j]) > hw) continue
          inWin = true
          done = (F.weldHit & (1 << j)) !== 0
        }
      } else inWin = Math.abs(x - F.qteAt) <= hw
      if (i === cur) this.paint(row, i, now ? '█' : '◆', 'c')
      else if (done) this.paint(row, i, '█', 'd')
      else this.paint(row, i, inWin ? '▒' : '·', inWin ? 'w' : '')
    }
  }

  /** 螺旋槳的轉速表：按著的時候 █ 從左邊長到現在的轉速 g（0～1），亮的那一段（中心 a、寬 wd）；hot：現在放開就對了 */
  private spinTrack(row: Row, g: number, a: number, wd: number, hot: boolean): void {
    // 長到哪一格照四捨五入（跟抓時機的游標一樣）：轉速一進到亮的那一段，那一格就跟著鍵帽一起亮
    const cur = g > 0 ? Math.round(g * (TRACK_N - 1)) : -1
    for (let i = 0; i < TRACK_N; i++) {
      const x = i / (TRACK_N - 1)
      const inWin = Math.abs(x - a) <= wd / 2
      if (i <= cur) this.paint(row, i, '█', hot || inWin ? 'c' : 'f')
      else this.paint(row, i, inWin ? '▒' : '·', inWin ? 'w' : '')
    }
  }

  /** 軌道的一格：字、class 跟上次不一樣才寫 */
  private paint(row: Row, i: number, ch: string, cl: string): void {
    if (row.ch[i] !== ch) {
      row.ch[i] = ch
      setText(row.cells[i], ch)
    }
    if (row.cl[i] !== cl) {
      row.cl[i] = cl
      row.cells[i].className = cl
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

  /** 過載斷電的進度條：按對了幾個方向鍵（0～BOOT_ALL），兩組中間一條 │。row.prog 加 1000 跟一般的進度條分開記 */
  private bootBar(row: Row, q: number): void {
    row.bar.classList.remove('empty')
    if (row.prog === 1000 + q) return
    row.prog = 1000 + q
    setText(row.fill, BOOT_FILL[q])
    setText(row.rest, BOOT_REST[q])
  }

  /**
   * 放在潛水艇的正上方：對著指揮塔，底在天線頂再高一點。高度照船身的中間算（不照天線頂轉）：
   * 平常的俯仰、搖晃不會讓提示上上下下；翹起來（被噴斜）的時候照翹了多少往上移（翹到垂直的時候在翹起來的那一頭上面）
   */
  private place(w: World, box: Box): void {
    anchorAbove(w, box, scr)
    // 矮的畫面、船翹起來的時候船上面放不下：往下移，貼著畫面的上緣、信標那一行的下面（不要跑出去、不要疊在一起）
    scr.y = Math.max(scr.y, Math.max(box.y, this.topPx) + this.hPx + 4)
    if (scr.x === this.px && scr.y === this.py) return
    this.px = scr.x
    this.py = scr.y
    this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
  }
}
