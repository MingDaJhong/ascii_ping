/**
 * 船殼的圖標：潛水艇的旁邊（畫面上船的左邊，電壓的圖標也在的話排在它的下面一行），兩種樣子：
 *
 *   ▤━━━━━━━━──      撞到的時候（船殼還剩多少，像血條：剛扣掉的那一段先亮白，一下子才變暗）；沒再撞 SHOW_T 秒就藏起來
 *   ≈━━━━━━│────     破洞進水、抽水的時候（船裡有多少水；│ 是斷電的那條線 FLOOD_OFF）：一直顯示，水抽完才藏起來
 *
 * 為什麼放在船旁邊：撞到的那一下眼睛在船上，左上的船況太遠，看不出這一下扣了多少；
 * 進水的時候要一眼看得出離斷電還差多少、抽水抽到哪裡了。
 *   船殼        灰綠色，剩三成以下紅色；剛扣掉的那一段白的
 *   進水        藍色，一半以上慢慢閃、快到斷電的那條線快閃；斷電了（等著補好、點火）紅色一直閃
 *   抽水        淡藍色，不閃（照常開，水抽掉多少船就恢復多少）
 * 跟電壓、船溫的圖標一樣是疊在畫面上的 DOM（儀表，不屬於世界，畫質、密度不影響）；值變了才碰 DOM
 */
import { FAULT } from '../core/fault'
import { toWorld } from '../core/sub'
import { FLOOD_OFF, type World } from '../core/world'
import { type Box, toScreen } from './marks'
import { h, setText } from './stage'

/** 量表幾格 */
const BAR_N = 10
/** 標在船的原點往左幾公尺（跟電壓的圖標同一個地方） */
const SIDE = 19
/** 撞到以後顯示幾秒、剛扣掉的那一段亮白多久（秒）；扣多少以下不算（貼著岩壁磨的一點點） */
const SHOW_T = 2.5
const LOST_T = 0.6
const HIT_MIN = 0.01
/** 船裡的水多少以下算抽完了 */
const DRY = 0.005
/** 斷電的那條線在第幾格後面 */
const MARK_AT = Math.round(FLOOD_OFF * BAR_N)

/** 量表：亮的、剛扣掉的（白的）、空的（暗的細線）三段 */
const FILL: string[] = []
const REST: string[] = []
for (let k = 0; k <= BAR_N; k++) {
  FILL.push('━'.repeat(k))
  REST.push('─'.repeat(k))
}
/** 水位表：水（粗線）、空的（細線），斷電的那條線 │ 夾在中間（在哪一段照水位） */
const WFILL: string[] = []
const WREST: string[] = []
for (let q = 0; q <= BAR_N; q++) {
  let a = ''
  let b = ''
  for (let i = 0; i < BAR_N; i++) {
    if (i === MARK_AT) {
      if (q > MARK_AT) a += '┃'
      else b += '│'
    }
    if (i < q) a += '━'
    else b += '─'
  }
  WFILL.push(a)
  WREST.push(b)
}

/** class（先排好，每一格不組字串）：進水的五種樣子 × 有沒有排在電壓下面；船殼：剩三成以下 × 剛扣 × 排在下面 */
const WATER = ['l1', 'l2', 'l3', 'dark', 'drain']
const W_CLS: string[] = []
for (const low of ['', ' low']) for (const k of WATER) W_CLS.push(`hull water ${k}${low}`)
const D_CLS: string[] = []
for (const low of ['', ' low']) for (const hit of ['', ' hit']) for (const hp of ['', ' low-hp']) D_CLS.push(`hull dent${hp}${hit}${low}`)

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class HullMark {
  readonly el: HTMLElement
  private icon: HTMLElement
  private fill: HTMLElement
  private lost: HTMLElement
  private rest: HTMLElement
  // 上一次寫進 DOM 的
  private cls = 'hull off'
  private px = NaN
  private py = NaN

  constructor() {
    this.icon = h('i', {})
    this.fill = h('i', {})
    this.lost = h('i', {})
    this.rest = h('i', {})
    this.el = h('div', { class: this.cls, 'aria-hidden': 'true' }, h('b', {}, this.icon, this.fill, this.lost, this.rest))
  }

  /** low：電壓的圖標也在（排在它的下面一行） */
  update(w: World, box: Box, low: boolean): void {
    const lv = w.level
    const F = w.faults
    const breach = F.has(FAULT.BREACH)
    const wet = breach || w.flood > DRY
    const hit = w.dentHit > HIT_MIN && w.t - w.dentT < SHOW_T
    if (!lv || lv.done || box.w <= 0 || (!wet && !hit)) {
      this.setCls('hull off')
      return
    }
    if (wet) {
      const fl = w.flood
      this.setCls(W_CLS[(low ? WATER.length : 0) + (w.blackout ? 3 : !breach ? 4 : fl >= FLOOD_OFF - 0.1 ? 2 : fl >= 0.4 ? 1 : 0)])
      const q = Math.round(Math.min(1, fl) * BAR_N)
      setText(this.icon, '≈')
      setText(this.fill, WFILL[q])
      setText(this.lost, '')
      setText(this.rest, WREST[q])
    } else {
      // 剩多少（亮的）、剛扣掉的那一段（白的，至少一格：小擦撞也看得到扣了）、空的
      const left = Math.max(0, 1 - w.dent)
      const fresh = w.t - w.dentT < LOST_T
      const lost = fresh ? Math.max(1, Math.round(w.dentHit * BAR_N)) : 0
      const keep = Math.min(Math.round(left * BAR_N), BAR_N - lost)
      this.setCls(D_CLS[(low ? 4 : 0) + (fresh ? 2 : 0) + (left <= 0.3 ? 1 : 0)])
      setText(this.icon, '▤')
      setText(this.fill, FILL[keep])
      setText(this.lost, FILL[lost])
      setText(this.rest, REST[BAR_N - keep - lost])
    }
    toWorld(w.pose(), 0, 0, tmp)
    toScreen(w, box, tmp.x - SIDE, tmp.y, scr)
    if (scr.x === this.px && scr.y === this.py) return
    this.px = scr.x
    this.py = scr.y
    this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
  }

  private setCls(c: string): void {
    if (c === this.cls) return
    this.cls = c
    this.el.className = c
  }
}
