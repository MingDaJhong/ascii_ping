/**
 * 觸控的搶修提示：浮在潛水艇正上方（跟鍵盤的按鍵提示 keys.ts 同一個位置、同一組顏色），用字畫的小卡片「演」要做的手勢，
 * 眼睛不用離開船，也不用讀字：
 *
 *   ╭───────╮  翻覆：搖桿頭在 ◀ ▶ 中間來回（左手的搖桿左右快甩；搖桿旁邊的 ◀ ▶ 亮的是下一下要甩的那邊）
 *   │◀──●──▶│
 *   ╰───────╯
 *   纏住：●≈≈ 在一條上面快速來回（來回刷）   冰封：( ● ) 一圈一圈地點（連點）
 *   當機：● 按著，裡面的格子充滿（按住）      破洞：一個點繞著洞 o 轉（畫圈），洞的四周一圈 · 照畫了多少變成 *（焊道）
 *   螺旋槳：轉速表 ·····▒·，按著的時候 █ 從左邊長出來，長到綠色那一段（▒）整張卡片反白（現在放開！）
 *   舵卡死：照順序排的箭頭 ━━▶ ▲ …（滑的方向）：按過的變綠，現在要滑的那一個往那個方向一直滑出去
 *   過載斷電：3 × 3 的點（像手機的解鎖圖形），這一組的開機圖形：起點閃、畫過的實線 ━ ┃ 和 ●、
 *             下一筆是往那邊的箭頭 ─▶─ ▲、還沒畫的虛線 ╌ ╎ 和 ○
 *
 *     ●━━━●   ·          （畫過兩筆，下一筆往下 ▼，之後往左 ╌╌╌）
 *             ▼
 *     ·   ○╌╌╌○
 *
 * 每一列最上面一行短短的說明（HOW：壞了什麼、在哪裡做什麼手勢），只有真的要修的時候才出現：卡片演得出動作，
 * 但看不出「在潛水艇上」「來回」這種規則，第一次遇到的人不知道要在哪裡做。手勢在潛水艇上做（搖桿的範圍裡也可以：
 * 手指從潛水艇上開始的話算手勢，不會變成搖桿，touch-ui.ts），畫面空的地方也算。
 * 每一列下面一條進度條（冰封、破洞連正在裂、正在焊的那一塊也算進去，停下來會看到退回去）。
 * 觸控板一次修一種（touch-repair.ts 的 PAD_ORDER），排在後面的那一種暗著等；修對一下整組變綠、滑錯變紅晃一下（跟鍵帽一樣）。
 * 卡片的每一格動畫都是先排好的字串，每一格只在換格的時候碰 DOM
 */
import { BOOT_GRID, BOOT_N, BOOT_ROUNDS, FAULT, type Faults, MAX_ACTIVE, NEED_ICE, NEED_PATCH, SEQ_KEYS } from '../core/fault'
import { toWorld } from '../core/sub'
import type { World } from '../core/world'
import { anchorAbove, bootBarText } from './keys'
import { toScreen, type Box } from './marks'
import { h, setText } from './stage'
import { type TouchRepair, weldTurns } from './touch-repair'

/** 一列最多幾格（舵卡死的順序最長 Faults.seq 的長度） */
const CELLS = 8
/** 一列一種故障，照這個順序（跟鍵盤的提示一樣：最要緊的在上面） */
const ORDER = [FAULT.BREACH, FAULT.SHOCK, FAULT.FREEZE, FAULT.PROP, FAULT.FLIP, FAULT.JAM, FAULT.TANGLE, FAULT.POWER]
const FB = 0.18
const BAR_N = 9
/** 焊道：洞的四周幾個點、離洞多遠（em：跟著字的大小） */
const RING_N = 16
const RING_R = 2.1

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
/**
 * 螺旋槳：轉速表（卡片裡 7 格）。轉速長到第幾格（0～7）× 綠色那一段蓋到哪幾格（7 個 bit）：
 * 第一次用到才排好字串存起來（之後每一格都是查表，不配置）
 */
const GAUGE: string[] = []
function gauge(fill: number, band: number): string {
  const i = fill * 128 + band
  let s = GAUGE[i]
  if (s === undefined) {
    s = ''
    for (let c = 0; c < IN_W; c++) s += c < fill ? '█' : band & (1 << c) ? '▒' : '·'
    s = card(s)
    GAUGE[i] = s
  }
  return s
}

/**
 * 過載斷電的開機圖形（3 × 3 的點；一個點橫的隔 4 格、直的隔一行：5 行 × 9 格）。
 * 每一組、畫到第幾步、起點閃到哪一下變了才重排（一次故障只排幾次，不是每一格）
 */
const GW = 4 * (BOOT_GRID - 1) + 1
const GH = 2 * (BOOT_GRID - 1) + 1
let patKey = -1
let patText = ''
/** 往那個方向的下一筆：橫的三格、直的一格（SEQ_KEYS：0 ← 1 → 2 ↑ 3 ↓） */
const NEXT_H = ['─◀─', '─▶─']
const NEXT_V = ['▲', '▼']
function bootPattern(F: Faults, r: number, k: number, blink: boolean): string {
  // 快取鍵：第幾次斷電、第幾組、畫到第幾步、起點閃不閃，加上這一組的起點和五個方向（換關卡次數歸零也不會拿到舊的圖）
  let key = ((F.seen[FAULT.SHOCK] * BOOT_ROUNDS + r) * (BOOT_N + 1) + k) * 2 + (blink ? 1 : 0)
  key = key * BOOT_GRID * BOOT_GRID + F.bootAt[r]
  for (let i = 0; i < BOOT_N; i++) key = key * 4 + F.boot[r * BOOT_N + i]
  if (key === patKey) return patText
  const g: string[][] = []
  for (let y = 0; y < GH; y++) g.push([...' '.repeat(GW)])
  for (let y = 0; y < BOOT_GRID; y++) for (let x = 0; x < BOOT_GRID; x++) g[2 * y][4 * x] = '·'
  const dx = [-1, 1, 0, 0]
  const dy = [0, 0, -1, 1]
  let x = F.bootAt[r] % BOOT_GRID
  let y = Math.floor(F.bootAt[r] / BOOT_GRID)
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

/** 舵卡死：要滑的方向（圓角框，裡面 3 格） */
const FLICK: Record<string, string> = {}
for (const [k, s] of [['left', '◀━━'], ['right', '━━▶'], ['up', ' ▲ '], ['down', ' ▼ ']]) FLICK[k] = `╭───╮\n│${s}│\n╰───╯`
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
  [FAULT.BREACH]: '破洞：在潛水艇上一直畫圈焊補丁，停下來會冷掉，來回刷會燒穿',
  [FAULT.PROP]: '螺旋槳損壞：按住潛水艇試轉，轉速到綠色時放開',
  [FAULT.FREEZE]: '冰封：連點潛水艇，把冰殼敲裂',
  [FAULT.POWER]: '當機：按住潛水艇，重新開機',
  [FAULT.FLIP]: '翻覆：左手的搖桿左右快甩，把船搖平',
  [FAULT.TANGLE]: '纏住：在潛水艇上快速來回滑動，扯掉網子',
  [FAULT.JAM]: '舵卡死：照箭頭的方向一個一個快速滑',
}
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
  private rows: Row[] = []
  private dots: HTMLElement[] = []
  private lit = -1
  private litDir = 0
  private px = NaN
  private py = NaN
  private rx = NaN
  private ry = NaN
  /** 整組多高（像素；列數變了才重量）：放不下的時候往下移，不要超出畫面的上緣 */
  private hPx = 0
  private nShown = -1

  constructor() {
    const inner = h('div', { class: 'in' })
    for (let r = 0; r < MAX_ACTIVE; r++) {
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
      const el = h('div', { class: 'krow empty' }, how, line, bar)
      inner.append(el)
      this.rows.push({ el, how, cells, bar, fill, rest, prog: -1 })
    }
    this.el = h('div', { class: 'keys gest empty', 'aria-hidden': 'true' }, inner)
    this.ring = h('div', { class: 'weld empty', 'aria-hidden': 'true' })
    for (let j = 0; j < RING_N; j++) {
      // 從正上面開始順時針（畫面的 y 往下）
      const a = -Math.PI / 2 + (2 * Math.PI * j) / RING_N
      const d = h('b', {}, '·')
      d.style.transform = `translate(${(RING_R * Math.cos(a)).toFixed(3)}em, ${(RING_R * Math.sin(a)).toFixed(3)}em)`
      this.ring.append(d)
      this.dots.push(d)
    }
  }

  /**
   * 每一格：哪幾種故障要修、現在演哪一格動畫、進度；整組放在潛水艇的正上方，破洞的話洞的四周畫焊道。
   * 回傳有沒有顯示
   */
  update(w: World, box: Box, R: TouchRepair): boolean {
    const F = w.faults
    const lv = w.level
    let n = 0
    const on = !!lv && !lv.done && box.w > 0
    if (on) {
      const t = w.t
      for (const k of ORDER) {
        if (F.sev[k] === 0 || n >= this.rows.length) continue
        const row = this.rows[n]
        // 翻覆用搖桿（翹到底了才甩得動）；其他的要輪到觸控板修這一種才動，不然暗著等
        const live = k === FAULT.FLIP ? F.flipE > 0.8 : k === R.pad
        let used = 0
        if (k === FAULT.JAM) {
          for (let i = 0; i < F.seqN && used < CELLS; i++) {
            const key = SEQ_KEYS[F.seq[i]]
            this.cell(row.cells[used++], FLICK[key], i < F.seqK ? 'done' : i === F.seqK && live ? `next f-${key}` : 'idle')
          }
        } else if (k === FAULT.SHOCK) {
          // 剛畫完一組：整組畫好的圖留一下再換下一組
          const prev = F.bootR > 0 && F.bootK === 0 && t - F.bootT < BOOT_SHOW
          const pat = bootPattern(F, prev ? F.bootR - 1 : F.bootR, prev ? BOOT_N : F.bootK, Math.floor(t / 0.3) % 2 === 1)
          this.cell(row.cells[used++], pat, !live ? 'wait' : t < F.bootLock ? 'lock' : 'live')
        } else this.cell(row.cells[used++], this.icon(w, k, R), !live ? 'wait' : k === FAULT.PROP && F.spinIn(t) ? 'hot' : 'live')
        for (let i = used; i < CELLS; i++) this.cell(row.cells[i], '', '')
        setText(row.how, k === FAULT.SHOCK ? BOOT_HOW[Math.min(BOOT_ROUNDS - 1, F.bootR)] : HOW_TOUCH[k])
        // 排在後面等的那一種：說明也暗著
        row.el.classList.toggle('wait', !live && k !== FAULT.FLIP)
        if (k === FAULT.SHOCK) this.bootBar(row, F.bootR * BOOT_N + F.bootK)
        else this.progress(row, k === FAULT.JAM ? -1 : this.progOf(w, k, R))
        row.el.classList.remove('empty')
        n++
      }
    }
    for (let r = n; r < this.rows.length; r++) this.rows[r].el.classList.add('empty')
    this.el.classList.toggle('empty', n === 0)
    if (n === 0) this.nShown = 0
    this.weldRing(w, box, R, on && R.pad === FAULT.BREACH)
    if (n === 0) return false
    const fb = w.t - F.fbT < FB
    this.el.classList.toggle('good', fb && F.fbOk)
    this.el.classList.toggle('bad', fb && !F.fbOk)
    if (n !== this.nShown) {
      this.nShown = n
      this.hPx = (this.el.firstElementChild as HTMLElement).offsetHeight
    }
    anchorAbove(w, box, scr)
    // 矮的畫面、船翹起來的時候船上面放不下：貼著畫面的上緣（不要跑出去）
    scr.y = Math.max(scr.y, box.y + this.hPx + 4)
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
      case FAULT.PROP: return this.spinCard(w)
      case FAULT.FLIP: return f(SHAKE, 0.06)
      case FAULT.TANGLE: return f(SCRUB, 0.05)
      case FAULT.FREEZE: return f(TAP, 0.1)
      case FAULT.BREACH: return f(WELD, 0.1)
      case FAULT.POWER: return HOLD[R.pad === FAULT.POWER && R.fingers > 0 ? 1 + Math.min(4, Math.floor(R.charge * 5)) : 0]
    }
    return ''
  }

  /** 螺旋槳的轉速表：轉速長到第幾格、綠色那一段蓋到哪幾格（格子的中心在裡面；太窄沒有蓋到的話就是中心那一格） */
  private spinCard(w: World): string {
    const F = w.faults
    const g = F.spinOf(w.t)
    const fill = Math.max(0, Math.min(IN_W, Math.floor(g * IN_W + 0.5)))
    let band = 0
    for (let c = 0; c < IN_W; c++) if (Math.abs((c + 0.5) / IN_W - F.spinAt) <= F.spinW / 2) band |= 1 << c
    if (band === 0) band = 1 << Math.min(IN_W - 1, Math.floor(F.spinAt * IN_W))
    return gauge(fill, band)
  }

  /** 進度：冰封、破洞連正在裂、正在焊的那一塊也算進去（停下來會看到它退回去） */
  private progOf(w: World, k: number, R: TouchRepair): number {
    const F = w.faults
    let p = F.prog[k]
    if (k === FAULT.FREEZE && R.pad === k) p += R.crack / NEED_ICE[F.sev[k]]
    if (k === FAULT.BREACH && R.pad === k) p += Math.abs(R.turn) / (2 * Math.PI * weldTurns(w)) / NEED_PATCH[F.sev[k]]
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

  /** 過載斷電的進度條（兩組中間一條 │；跟鍵盤的一樣） */
  private bootBar(row: Row, q: number): void {
    row.bar.classList.remove('empty')
    if (row.prog === 1000 + q) return
    row.prog = 1000 + q
    const [a, b] = bootBarText(q)
    setText(row.fill, a)
    setText(row.rest, b)
  }

  /** 破洞的四周一圈焊道：畫了多少圈就亮多少（從正上面開始，往畫的方向亮過去） */
  private weldRing(w: World, box: Box, R: TouchRepair, on: boolean): void {
    this.ring.classList.toggle('empty', !on)
    if (!on) return
    const F = w.faults
    toWorld(w.pose(), F.holeU, F.holeV, tmp)
    toScreen(w, box, tmp.x, tmp.y, scr)
    if (scr.x !== this.rx || scr.y !== this.ry) {
      this.rx = scr.x
      this.ry = scr.y
      this.ring.style.transform = `translate(${scr.x}px, ${scr.y}px)`
    }
    const lit = Math.min(RING_N, Math.floor((Math.abs(R.turn) / (2 * Math.PI * weldTurns(w))) * RING_N))
    const dir = R.turn < 0 ? -1 : 1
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
