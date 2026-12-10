/**
 * 觸控的搶修提示：浮在潛水艇正上方（跟鍵盤的按鍵提示 keys.ts 同一個位置、同一組顏色），用字畫的小卡片「演」要做的手勢，
 * 眼睛不用離開船，也不用讀字：
 *
 *   ╭───────╮  翻覆：搖桿頭在 ◀ ▶ 中間來回（左手的搖桿左右快甩；搖桿旁邊的 ◀ ▶ 亮的是下一下要甩的那邊）
 *   │◀──●──▶│
 *   ╰───────╯
 *   纏住：●≈≈ 在一條上面快速來回（來回刷）   冰封：( ● ) 一圈一圈地點（連點）
 *   當機：● 按著，裡面的格子充滿（按住）      破洞：一個點繞著洞 o 轉（畫圈），洞的四周一圈 · 照畫了多少變成 *（焊道）
 *   螺旋槳：細長的轉速表 ··········▒▒▒····，按著的時候 █ 從左邊長出來，長到綠色那一段（▒）整張卡片反白（現在放開！）
 *   舵卡死：照順序排的箭頭 ▶ ▲ …（滑的方向）：按過的變綠，現在要滑的那一個往那個方向一直滑出去
 *   過載斷電：橫 3 直 2 的點（像手機的解鎖圖形），這一組的開機圖形：起點閃、畫過的實線 ━ ┃ 和 ●、
 *             下一筆是往那邊的箭頭 ─▶─ ▲、還沒畫的虛線 ╌ ╎ 和 ○
 *
 *     ●━━━●   ·          （畫過兩筆，下一筆往下 ▼，之後往左 ╌╌╌）
 *             ▼
 *     ·   ○╌╌╌○
 *
 * 最上面一行短短的說明（HOW：壞了什麼、在哪裡做什麼手勢），只有真的要修的時候才出現：卡片演得出動作，
 * 但看不出「在潛水艇上」「來回」這種規則，第一次遇到的人不知道要在哪裡做。手勢在潛水艇上做（搖桿的範圍裡也可以：
 * 手指從潛水艇上開始的話算手勢，不會變成搖桿，touch-ui.ts），畫面空的地方也算。
 * 下面一條進度條（冰封、破洞連正在裂、正在焊的那一塊也算進去，停下來會看到退回去；過載斷電、舵卡死看卡片就好）。
 * 一次只演一種：觸控板一次修一種（touch-repair.ts 的 PAD_ORDER），就只演觸控板正在修的那一種，修好了才換下一種；
 * 排在後面的也畫出來的話，手機橫拿很矮，整組會蓋到船身上，又亂又讀不出來（還有哪裡壞了看船上的 /!\，marks.ts）。
 * 翻覆用搖桿修，可以跟觸控板同時修，但搖桿旁邊的 ◀ ▶ 會亮（touch-ui.ts）：觸控板沒有要修的才演翻覆。
 * 修對一下整組變綠、滑錯變紅晃一下（跟鍵帽一樣）。
 * 卡片的每一格動畫都是先排好的字串，每一格只在換格的時候碰 DOM
 */
import { BOOT_H, BOOT_N, BOOT_ROUNDS, BOOT_W, CRACK_HL, FAULT, type Faults, NEED_ICE, SEQ_KEYS, SPOTS } from '../core/fault'
import { toWorld } from '../core/sub'
import type { World } from '../core/world'
import { anchorAbove, belowOf } from './keys'
import { toScreen, type Box } from './marks'
import { h, setText } from './stage'
import { crackRubs, holeTurns, type TouchRepair } from './touch-repair'

/** 最多幾格（舵卡死的順序最長 Faults.seq 的長度） */
const CELLS = 8
const FB = 0.18
const BAR_N = 9
/** 焊道：洞的四周幾個點、離洞多遠（em：跟著字的大小）；裂縫的時候同樣這幾個點排成一條橫線，跟裂縫一樣長 */
const RING_N = 16
const RING_R = 2.1
/**
 * 焊道最少多大（畫面短邊的幾成）：洞的那一圈的半徑、裂縫那一條的一半。照船上實際的大小畫的話，手機橫拿一圈只有 57 像素、
 * 裂縫一條 32 像素，比手指還小：看起來像要照著畫的地方，手指卻點不到、畫不準（手勢其實在畫面上哪裡畫都算）
 */
const RING_K = 0.16
const CRACK_K = 0.15

/** 卡片：圓角框，裡面一行 7 格 */
const IN_W = 7
const card = (inner: string): string => `╭${'─'.repeat(IN_W)}╮\n│${inner}│\n╰${'─'.repeat(IN_W)}╯`

/** 翻覆：搖桿頭在 ◀ ▶ 中間來回 */
const SHAKE: string[] = []
for (const p of [0, 1, 2, 3, 4, 3, 2, 1]) {
  let s = ''
  for (let i = 0; i < 5; i++) s += i === p ? '●' : '─'
  SHAKE.push(card(`◀${s}▶`))
}
/** 纏住：手指快速來回，後面拖著兩格 ≈ */
const SCRUB: string[] = []
for (const [p, d] of [[0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, -1], [5, -1], [4, -1], [3, -1], [2, -1], [1, -1]]) {
  let s = ''
  for (let i = 0; i < IN_W; i++) s += i === p ? '●' : i === p - d || i === p - 2 * d ? '≈' : '·'
  SCRUB.push(card(s))
}
/** 冰封：點下去、一圈一圈擴散 */
const TAP = ['   ·   ', '   ●   ', '  (●)  ', ' ( ● ) ', '(  ●  )', '       '].map(card)
/** 當機：按著（0）、充電到幾格（1～5） */
const HOLD: string[] = [card('   ●   ')]
for (let n = 1; n <= 5; n++) HOLD.push(card(` ${'█'.repeat(n)}${'·'.repeat(5 - n)} `))
/** 破洞：5 × 3 的一圈，點繞著洞 o 轉，後面留一顆火花 *（寬度補到跟卡片一樣 9 格） */
const RING_AT = [[1, 0], [2, 0], [3, 0], [4, 1], [3, 2], [2, 2], [1, 2], [0, 1]]
const WELD: string[] = []
for (let i = 0; i < RING_AT.length; i++) {
  const g = [[...'     '], [...'     '], [...'     ']]
  for (const [x, y] of RING_AT) g[y][x] = '·'
  g[1][2] = 'o'
  const [px, py] = RING_AT[(i + RING_AT.length - 1) % RING_AT.length]
  g[py][px] = '*'
  const [cx, cy] = RING_AT[i]
  g[cy][cx] = '●'
  WELD.push(g.map((r) => `  ${r.join('')}  `).join('\n'))
}
/** 破洞的裂縫：手指在一條焊道 ═ 上小範圍左右來回 */
const RUB: string[] = []
for (const p of [2, 3, 4, 5, 4, 3]) {
  let s = ''
  for (let i = 0; i < IN_W; i++) s += i === p ? '●' : i >= 1 && i <= 5 ? '═' : ' '
  RUB.push(card(s))
}

/**
 * 螺旋槳：轉速表，細細長長的一條（卡片裡 SPIN_N 格，字比別的卡片小：style.css 的 .cap.spin）。
 * 格子多，轉速一格一格長上去看得出快慢，綠色那一段的邊也比較準。
 * 轉速長到第幾格（0～SPIN_N）× 綠色那一段從第幾格到第幾格：第一次用到才排好字串存起來（之後每一格都是查表，不配置）
 */
const SPIN_N = 18
const GAUGE: string[] = []
function gauge(fill: number, b0: number, b1: number): string {
  const i = (fill * SPIN_N + b0) * SPIN_N + b1
  let s = GAUGE[i]
  if (s === undefined) {
    s = ''
    for (let c = 0; c < SPIN_N; c++) s += c < fill ? '█' : c >= b0 && c <= b1 ? '▒' : '·'
    s = `╭${'─'.repeat(SPIN_N)}╮\n│${s}│\n╰${'─'.repeat(SPIN_N)}╯`
    GAUGE[i] = s
  }
  return s
}

/**
 * 過載斷電的開機圖形（橫 3 直 2 的點；一個點橫的隔 4 格、直的隔一行：3 行 × 9 格）。
 * 每一組、畫到第幾步、起點閃到哪一下變了才重排（一次故障只排幾次，不是每一格）
 */
const GW = 4 * (BOOT_W - 1) + 1
const GH = 2 * (BOOT_H - 1) + 1
let patKey = -1
let patText = ''
/** 往那個方向的下一筆：橫的三格、直的一格（SEQ_KEYS：0 ← 1 → 2 ↑ 3 ↓） */
const NEXT_H = ['─◀─', '─▶─']
const NEXT_V = ['▲', '▼']
function bootPattern(F: Faults, r: number, k: number, blink: boolean): string {
  // 快取鍵：第幾次排碼（開機碼、點火碼）、第幾組、畫到第幾步、起點閃不閃，加上這一組的起點和五個方向（換關卡次數歸零也不會拿到舊的圖）
  let key = ((F.bootGen * BOOT_ROUNDS + r) * (BOOT_N + 1) + k) * 2 + (blink ? 1 : 0)
  key = key * BOOT_W * BOOT_H + F.bootAt[r]
  for (let i = 0; i < BOOT_N; i++) key = key * 4 + F.boot[r * BOOT_N + i]
  if (key === patKey) return patText
  const g: string[][] = []
  for (let y = 0; y < GH; y++) g.push([...' '.repeat(GW)])
  for (let y = 0; y < BOOT_H; y++) for (let x = 0; x < BOOT_W; x++) g[2 * y][4 * x] = '·'
  const dx = [-1, 1, 0, 0]
  const dy = [0, 0, -1, 1]
  let x = F.bootAt[r] % BOOT_W
  let y = Math.floor(F.bootAt[r] / BOOT_W)
  // 先畫還沒畫的（虛線、空心的點），畫過的、下一筆再蓋上去（同一條邊走兩次的話畫過的優先）
  const path: number[] = [x, y]
  for (let i = 0; i < BOOT_N; i++) {
    const d = F.boot[r * BOOT_N + i]
    x += dx[d]
    y += dy[d]
    path.push(x, y)
  }
  const edge = (i: number, done: boolean, next: boolean): void => {
    const x0 = path[2 * i]
    const y0 = path[2 * i + 1]
    const x1 = path[2 * i + 2]
    const y1 = path[2 * i + 3]
    const d = F.boot[r * BOOT_N + i]
    if (y0 === y1) {
      const c = 4 * Math.min(x0, x1) + 1
      const s = done ? '━━━' : next ? NEXT_H[d] : '╌╌╌'
      for (let j = 0; j < 3; j++) g[2 * y0][c + j] = s[j]
    } else g[Math.min(y0, y1) * 2 + 1][4 * x0] = done ? '┃' : next ? NEXT_V[d - 2] : '╎'
  }
  for (let i = k; i < BOOT_N; i++) edge(i, false, false)
  for (let i = 0; i <= BOOT_N; i++) if (i > k) g[2 * path[2 * i + 1]][4 * path[2 * i]] = '○'
  if (k < BOOT_N) edge(k, false, true)
  for (let i = 0; i < k; i++) edge(i, true, false)
  for (let i = 0; i <= k; i++) g[2 * path[2 * i + 1]][4 * path[2 * i]] = '●'
  // 還沒開始畫：起點閃（從這裡開始）
  if (k === 0 && blink) g[2 * path[1]][4 * path[0]] = '○'
  patKey = key
  patText = g.map((row) => row.join('')).join('\n')
  return patText
}

/**
 * 舵卡死：要滑的方向（圓角框，裡面 3 格，三角形放中間）、現在要滑的那一個的 class（先排好，每一格不組字串）。
 * 四個方向都只畫三角形：直的沒辦法在一行裡畫箭身，橫的加了 ━━ 的話跟上下長得不一樣（▲▼◀▶ 在 Menlo 裡一樣大）
 */
const FLICK: Record<string, string> = {}
const FLICK_NEXT: Record<string, string> = {}
for (const [k, s] of [['left', ' ◀ '], ['right', ' ▶ '], ['up', ' ▲ '], ['down', ' ▼ ']]) {
  FLICK[k] = `╭───╮\n│${s}│\n╰───╯`
  FLICK_NEXT[k] = `flk next f-${k}`
}
/** 過載斷電的卡片：行高放寬（style.css 的 .cap.boot），上下兩點的間距跟左右一樣，照著描一格的長度才一樣 */
const BOOT_LOCK = 'boot lock'
const BOOT_LIVE = 'boot live'
/** 螺旋槳的轉速表：細長的一條（style.css 的 .cap.spin），轉速在綠色那一段裡的時候反白（現在放開！） */
const SPIN_LIVE = 'spin live'
const SPIN_HOT = 'spin hot'
const BAR_FILL: string[] = []
const BAR_REST: string[] = []
for (let k = 0; k <= BAR_N; k++) {
  BAR_FILL.push('█'.repeat(k))
  BAR_REST.push('·'.repeat(BAR_N - k))
}

interface Cell {
  el: HTMLElement
  text: string
  cls: string
}

/** 每一種故障的修法（觸控）：一行，講在哪裡、做什麼手勢 */
export const HOW_TOUCH: Record<number, string> = {
  [FAULT.BREACH]: '破洞：在畫面上一直畫圈焊補丁，停下來會冷掉，來回刷會燒穿',
  [FAULT.PROP]: '螺旋槳損壞：按住潛水艇試轉，轉速到綠色時放開',
  [FAULT.FREEZE]: '冰封：連點潛水艇，把冰殼敲裂',
  [FAULT.POWER]: '當機：按住潛水艇，重新開機',
  [FAULT.FLIP]: '翻覆：左手的搖桿左右快甩，把船搖平',
  [FAULT.TANGLE]: '纏住：在潛水艇上快速來回滑動，扯掉網子',
  [FAULT.JAM]: '舵卡死：照箭頭的方向一個一個快速滑',
}
/** 破洞的說明：補第幾處（洞畫圈、裂縫左右來回）、斷電了才補好的話最後點火 */
const SPOT_HOW: string[] = []
for (let i = 0; i < SPOTS; i++) {
  SPOT_HOW.push(i === 0
    ? `破洞 ${i + 1}／${SPOTS}：在畫面上一直畫圈焊補丁，停下來會冷掉，來回刷會燒穿`
    : `裂縫 ${i + 1}／${SPOTS}：在畫面上小範圍左右來回，沿著裂縫焊，停下來會冷掉`)
}
/** 點火：先兩組點火碼（跟開機圖形一樣一筆畫），最後按住發動 */
const IGN_BOOT_HOW: string[] = []
for (let r = 0; r < BOOT_ROUNDS; r++) IGN_BOOT_HOW.push(`點火 ${r + 1}／${BOOT_ROUNDS + 1}：手指不放、照圖一筆畫出點火圖形（畫錯、放開這一組重來）`)
const IGNITE_HOW = `點火 ${BOOT_ROUNDS + 1}／${BOOT_ROUNDS + 1}：按住畫面發動，轉速到綠色時放開`
/** 過載斷電也在的時候：點火一起重新開機（不用另外畫開機圖形） */
const IGN_BOOT_HOW_Z = IGN_BOOT_HOW.map((s) => s.replace('點火', '點火＋開機'))
const IGNITE_HOW_Z = IGNITE_HOW.replace('點火', '點火＋開機')
/** 過載斷電的說明：寫現在畫第幾組 */
const BOOT_HOW: string[] = []
for (let r = 0; r < BOOT_ROUNDS; r++) BOOT_HOW.push(`過載斷電：手指不放、照圖一筆畫出開機圖形 ${r + 1}／${BOOT_ROUNDS}（畫錯、放開這一組重來）`)
/** 剛畫完一組：整組畫好的圖留多久（秒）才換下一組 */
const BOOT_SHOW = 0.3

interface Row {
  el: HTMLElement
  /** 最上面一行：修法 */
  how: HTMLElement
  cells: Cell[]
  bar: HTMLElement
  fill: HTMLElement
  rest: HTMLElement
  prog: number
}

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class GesturePrompt {
  readonly el: HTMLElement
  /** 洞的四周一圈（焊道）：疊在畫面上，位置跟著洞 */
  readonly ring: HTMLElement
  private row: Row
  private dots: HTMLElement[] = []
  private lit = -1
  private litDir = 0
  /** 焊道的點現在排成什麼樣子：NaN 還沒排、負的是洞的一圈（-半徑，像素）、正的是裂縫的一條（一半多長，像素） */
  private ringMode = NaN
  private px = NaN
  private py = NaN
  private rx = NaN
  private ry = NaN
  /**
   * 整組多高（像素）：放不下的時候往下移，不要超出畫面的上緣。
   * 演哪一種、能不能做了（update 的 shape：翻覆還沒翹到底的卡片小）或畫面的大小（卡片照 vmin 縮放）變了才重量
   */
  private hPx = 0
  private shown = -1
  private shownSize = -1
  /** 不能蓋到的東西（信標那一行，sonar-scene.ts 設定）、它的下緣（跟 hPx 一起量） */
  avoid: HTMLElement | null = null
  private topPx = -Infinity

  constructor() {
    const line = h('div', { class: 'line' })
    const cells: Cell[] = []
    for (let i = 0; i < CELLS; i++) {
      const el = h('span', { class: 'cap empty' })
      line.append(el)
      cells.push({ el, text: '', cls: '' })
    }
    const fill = h('span', { class: 'f' })
    const rest = h('span', { class: 'r' })
    const bar = h('span', { class: 'kbar' }, '[', fill, rest, ']')
    const how = h('div', { class: 'khow' })
    const el = h('div', { class: 'krow' }, how, line, bar)
    this.row = { el, how, cells, bar, fill, rest, prog: -1 }
    this.el = h('div', { class: 'keys gest empty', 'aria-hidden': 'true' }, h('div', { class: 'in' }, el))
    this.ring = h('div', { class: 'weld empty', 'aria-hidden': 'true' })
    for (let j = 0; j < RING_N; j++) {
      const d = h('b', {}, '·')
      this.ring.append(d)
      this.dots.push(d)
    }
  }

  /**
   * 每一格：演哪一種故障（一次一種：觸控板正在修的那一種，沒有的話翻覆）、現在演哪一格動畫、進度；
   * 整組放在潛水艇的正上方，破洞的話洞的四周畫焊道。回傳有沒有顯示
   */
  update(w: World, box: Box, R: TouchRepair): boolean {
    const F = w.faults
    const lv = w.level
    const on = !!lv && !lv.done && box.w > 0
    const k = !on ? -1 : R.pad >= 0 ? R.pad : F.sev[FAULT.FLIP] > 0 ? FAULT.FLIP : -1
    this.el.classList.toggle('empty', k < 0)
    this.weldRing(w, box, R, on && R.pad === FAULT.BREACH)
    if (k < 0) {
      this.shown = 0
      return false
    }
    const t = w.t
    const row = this.row
    // 翻覆用搖桿，翹到底了才甩得動（還沒的話卡片暗著、小小的）；觸控板正在修的那一種一定能做
    const live = k !== FAULT.FLIP || F.flipE > 0.8
    // 破洞剛全部焊好：焊好的樣子（滿的進度條）先留一下才換成點火圖形
    const done = k === FAULT.BREACH && F.justWelded(t)
    let used = 0
    if (k === FAULT.JAM) {
      for (let i = 0; i < F.seqN && used < CELLS; i++) {
        const key = SEQ_KEYS[F.seq[i]]
        this.cell(row.cells[used++], FLICK[key], i < F.seqK ? 'flk done' : i === F.seqK ? FLICK_NEXT[key] : 'flk idle')
      }
    } else if (k === F.bootFor && !done) {
      // 剛畫完一組：整組畫好的圖留一下再換下一組
      const prev = F.bootR > 0 && F.bootK === 0 && t - F.bootT < BOOT_SHOW
      const pat = bootPattern(F, prev ? F.bootR - 1 : F.bootR, prev ? BOOT_N : F.bootK, Math.floor(t / 0.3) % 2 === 1)
      this.cell(row.cells[used++], pat, t < F.bootLock ? BOOT_LOCK : BOOT_LIVE)
    } else if (k === F.spinFor && !done) this.cell(row.cells[used++], this.spinCard(w), F.spinIn(t) ? SPIN_HOT : SPIN_LIVE)
    else this.cell(row.cells[used++], this.icon(w, k, R), live ? 'live' : 'wait')
    for (let i = used; i < CELLS; i++) this.cell(row.cells[i], '', '')
    const br = Math.min(BOOT_ROUNDS - 1, F.bootR)
    setText(row.how, k === FAULT.SHOCK ? BOOT_HOW[br]
      : k === FAULT.BREACH ? (!F.igniting || done ? SPOT_HOW[Math.min(SPOTS - 1, F.spotK)]
        : F.sev[FAULT.SHOCK] > 0 ? (F.ignBoot ? IGN_BOOT_HOW_Z[br] : IGNITE_HOW_Z) : F.ignBoot ? IGN_BOOT_HOW[br] : IGNITE_HOW) : HOW_TOUCH[k])
    // 開機圖形、點火圖形、舵卡死不畫進度條：卡片上看得到畫到哪裡、按到哪一個（說明寫第幾組），矮的手機上省一行
    this.progress(row, k === FAULT.JAM || (k === F.bootFor && !done) ? -1 : this.progOf(w, k, R))
    // 破洞換到點火（圖形、轉速表）：卡片的大小變了，要重量
    const shape = k * 2 + (live ? 1 : 0) + 1 + (k === FAULT.BREACH && F.igniting && !done ? (F.ignBoot ? 100 : 200) : 0)
    const fb = w.t - F.fbT < FB
    this.el.classList.toggle('good', fb && F.fbOk)
    this.el.classList.toggle('bad', fb && !F.fbOk)
    const size = box.w * 100000 + box.h
    if (shape !== this.shown || size !== this.shownSize) {
      this.shown = shape
      this.shownSize = size
      this.hPx = (this.el.firstElementChild as HTMLElement).offsetHeight
      this.topPx = belowOf(this.avoid, this.el)
    }
    anchorAbove(w, box, scr)
    // 矮的畫面、船翹起來的時候船上面放不下：往下移，貼著畫面的上緣、信標那一行的下面（不要跑出去、不要疊在一起）
    scr.y = Math.max(scr.y, Math.max(box.y, this.topPx) + this.hPx + 4)
    if (scr.x !== this.px || scr.y !== this.py) {
      this.px = scr.x
      this.py = scr.y
      this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
    }
    return true
  }

  /** 卡片現在演到哪一格 */
  private icon(w: World, k: number, R: TouchRepair): string {
    const t = w.t
    const f = (frames: string[], dt: number): string => frames[Math.floor(t / dt) % frames.length]
    switch (k) {
      case FAULT.FLIP: return f(SHAKE, 0.06)
      case FAULT.TANGLE: return f(SCRUB, 0.05)
      case FAULT.FREEZE: return f(TAP, 0.1)
      case FAULT.BREACH: return w.faults.spotK === 0 ? f(WELD, 0.1) : f(RUB, 0.07)
      case FAULT.POWER: return HOLD[R.pad === FAULT.POWER && R.fingers > 0 ? 1 + Math.min(4, Math.floor(R.charge * 5)) : 0]
    }
    return ''
  }

  /** 螺旋槳的轉速表：轉速長到第幾格、綠色那一段蓋到哪幾格（格子的中心在裡面；太窄沒有蓋到的話就是中心那一格） */
  private spinCard(w: World): string {
    const F = w.faults
    const g = F.spinOf(w.t)
    const fill = Math.max(0, Math.min(SPIN_N, Math.floor(g * SPIN_N + 0.5)))
    let b0 = SPIN_N
    let b1 = -1
    for (let c = 0; c < SPIN_N; c++) {
      if (Math.abs((c + 0.5) / SPIN_N - F.spinAt) > F.spinW / 2) continue
      if (c < b0) b0 = c
      b1 = c
    }
    if (b1 < 0) b0 = b1 = Math.max(0, Math.min(SPIN_N - 1, Math.floor(F.spinAt * SPIN_N)))
    return gauge(fill, b0, b1)
  }

  /** 進度：冰封、破洞連正在裂、正在焊的那一塊也算進去（停下來會看到它退回去） */
  private progOf(w: World, k: number, R: TouchRepair): number {
    const F = w.faults
    let p = F.prog[k]
    if (k === FAULT.FREEZE && R.pad === k) p += R.crack / NEED_ICE[F.sev[k]]
    if (k === FAULT.BREACH && R.pad === k && !F.igniting) p += weldFrac(w, R) * F.spotLeft
    return p
  }

  private cell(c: Cell, text: string, cls: string): void {
    if (c.text !== text) {
      c.text = text
      setText(c.el, text)
    }
    if (c.cls !== cls) {
      c.cls = cls
      c.el.className = text ? `cap ${cls}` : 'cap empty'
    }
  }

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
   * 正在補的那一處的焊道：洞的話四周一圈，畫了多少圈就亮多少（從正上面開始，往畫的方向亮過去）；
   * 裂縫的話沿著裂縫一條，來回了幾趟就從左邊亮到哪裡。點火的時候沒有
   */
  private weldRing(w: World, box: Box, R: TouchRepair, on: boolean): void {
    const F = w.faults
    on = on && !F.igniting
    this.ring.classList.toggle('empty', !on)
    if (!on) return
    const i = Math.min(SPOTS - 1, F.spotK)
    // 排成一圈還是一條：裂縫多長照畫面的比例（一公尺幾個像素），兩種都至少是手指畫得到的大小（RING_K、CRACK_K）
    const crack = i > 0
    const unit = Math.min(box.w, box.h)
    const mode = crack
      ? Math.max(1, Math.round((CRACK_HL[F.sev[FAULT.BREACH]] * box.w) / w.viewW), Math.round(CRACK_K * unit))
      : -Math.max(1, Math.round(RING_K * unit))
    if (mode !== this.ringMode) {
      this.ringMode = mode
      this.lit = -1
      // 一圈的半徑：字的大小（RING_R em）跟手指畫得到的大小取大的
      const r = `max(${RING_R}em, ${-mode}px)`
      for (let j = 0; j < RING_N; j++) {
        // 一圈：從正上面開始順時針（畫面的 y 往下）；一條：從左到右
        const a = -Math.PI / 2 + (2 * Math.PI * j) / RING_N
        this.dots[j].style.transform = crack
          ? `translate(${Math.round(mode * ((2 * j) / (RING_N - 1) - 1))}px, 0)`
          : `translate(calc(${r} * ${Math.cos(a).toFixed(3)}), calc(${r} * ${Math.sin(a).toFixed(3)}))`
      }
    }
    toWorld(w.pose(), F.spotU[i], F.spotV[i], tmp)
    toScreen(w, box, tmp.x, tmp.y, scr)
    if (scr.x !== this.rx || scr.y !== this.ry) {
      this.rx = scr.x
      this.ry = scr.y
      this.ring.style.transform = `translate(${scr.x}px, ${scr.y}px)`
    }
    const lit = Math.min(RING_N, Math.floor(weldFrac(w, R) * RING_N))
    const dir = crack || R.turn >= 0 ? 1 : -1
    if (lit === this.lit && dir === this.litDir) return
    this.lit = lit
    this.litDir = dir
    for (let j = 0; j < RING_N; j++) {
      // 順時針畫的話從正上面往右亮，逆時針往左亮
      const i = dir > 0 ? j : (RING_N - j) % RING_N
      const d = this.dots[i]
      const hot = j < lit
      setText(d, hot ? '*' : '·')
      d.className = hot ? 'on' : ''
    }
  }
}

/** 破洞：正在補的那一處焊了幾成（洞：畫了幾圈；裂縫：來回了幾趟） */
function weldFrac(w: World, R: TouchRepair): number {
  if (R.pad !== FAULT.BREACH) return 0
  return w.faults.spotK === 0 ? Math.abs(R.turn) / (2 * Math.PI * holeTurns(w)) : R.rub / crackRubs(w)
}
