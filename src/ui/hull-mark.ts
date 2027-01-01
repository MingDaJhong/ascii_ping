/**
 * 船殼、船底、船裡的水的圖標：潛水艇的旁邊（畫面上船的左邊），三行，各自有事才出現，可以同時出現：
 *
 *   ≈━━━│━━━─────     水位（破洞進水、抽水的時候；│ 是斷電的那條線 FLOOD_OFF）：一直顯示，水抽完才藏起來
 *   ▤━━━━━━━━──      船殼（撞到的時候還剩多少，像血條：直接扣，圖標閃白一下）；沒再撞 SHOW_T 秒就藏起來
 *   ⬓━━━━━━━━──      船底（被熱泉、火山從下面噴的時候，一樣像血條）：跟船殼分開算、分開修，所以自己一條。
 *                     圖標跟船殼是同一種方框，塗滿下半部；不要用圓的（◡ ◎ ◉ ◑ 都是千眼的眼睛，會搞混）
 *
 * 由上往下：電壓（volt-mark.ts，在船的正左邊）、水位、船殼、船底。會留很久的排上面，一下子就藏的船殼、船底排最下面：
 * 出現、藏起來的時候上面幾行不會跳。破洞還沒補好的時候不演這兩條（漏水的時候兩邊都不再扣），只演水位；
 * 抽水的時候撞到，兩行一起演（補丁沒有原本的船殼硬：看得到又扣了多少）。
 *
 * 為什麼放在船旁邊：撞到的那一下眼睛在船上，左上的船況太遠，看不出這一下扣了多少；
 * 進水的時候要一眼看得出離斷電還差多少、抽水抽到哪裡了。
 *   船殼、船底  灰綠色，剩三成以下紅色；剛被扣的那一下圖標閃白
 *   進水        藍色，到斷電那條線的四成以上慢慢閃、七成五以上快閃；斷電了（等著補好、點火）紅色一直閃
 *   抽水        淡藍色，不閃（照常開，水抽掉多少船就恢復多少）
 * 跟電壓、船溫的圖標一樣是疊在畫面上的 DOM（儀表，不屬於世界，畫質、密度不影響）；值變了才碰 DOM
 */
import { FAULT } from '../core/fault'
import { FLOOD_OFF, type World } from '../core/world'
import { type Box, Pin, runs, SIDE } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

/** 量表幾格（12：斷電的那條線 FLOOD_OFF 兩成半剛好在第 3 格後面） */
const BAR_N = 12
/** 撞到以後顯示幾秒、圖標閃白多久（秒）；扣多少以下不算（貼著岩壁磨的一點點） */
const SHOW_T = 2.5
const HIT_T = 0.6
const HIT_MIN = 0.01
/** 船裡的水多少以下算抽完了 */
const DRY = 0.005
/** 斷電的那條線在第幾格後面 */
const MARK_AT = Math.round(FLOOD_OFF * BAR_N)
/** 最多往下排幾行（電壓、水位、船殼都在的時候船底排第四行） */
const SLOTS = 4

/** 量表：亮的、空的（暗的細線）兩段 */
const FILL = runs('━', BAR_N)
const REST = runs('─', BAR_N)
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

/**
 * class（先排好，每一格不組字串）：排在第幾行（s0 船的正左邊、s1～s3 往下一行、兩行、三行）×
 * 水位的五種樣子；船殼、船底：剛扣 × 剩三成以下
 */
const WATER = ['l1', 'l2', 'l3', 'dark', 'drain']
const W_CLS: string[] = []
for (let s = 0; s < SLOTS; s++) for (const k of WATER) W_CLS.push(`water ${k} s${s}`)
const D_CLS: string[] = []
for (let s = 0; s < SLOTS; s++) for (const hit of ['', ' hit']) for (const hp of ['', ' low-hp']) D_CLS.push(`dent${hp}${hit} s${s}`)

/** 一行：圖標、亮的、空的 */
class Line {
  private readonly fill = h('i')
  private readonly rest = h('i')
  readonly el: HTMLElement
  readonly st: State

  constructor(icon: string) {
    this.el = h('div', { class: 'hull off' }, h('b', {}, h('i', {}, icon), this.fill, this.rest))
    this.st = new State(this.el, 'hull', 'off')
  }

  /** 兩段的字（沒變不動 DOM） */
  bar(fill: string, rest: string): void {
    setText(this.fill, fill)
    setText(this.rest, rest)
  }
}

export class HullMark {
  private readonly water = new Line('≈')
  private readonly dent = new Line('▤')
  private readonly belly = new Line('⬓')
  /** 三行一起放在這一點（程式寫 transform）：每一行照排第幾行往下移 */
  readonly el = h('div', { class: 'hulls', 'aria-hidden': 'true' }, this.water.el, this.dent.el, this.belly.el)
  private readonly pin = new Pin(this.el)

  /** low：電壓的圖標也在（它在船的正左邊，這幾行從它的下面一行開始排） */
  update(w: World, box: Box, low: boolean): void {
    const lv = w.level
    const F = w.faults
    const on = !!lv && !lv.done && box.w > 0
    const breach = F.has(FAULT.BREACH)
    const wet = on && (breach || w.flood > DRY)
    let slot = low ? 1 : 0
    if (!wet) this.water.st.set('off')
    else {
      const fl = w.flood
      this.water.st.set(W_CLS[slot * WATER.length + (w.blackout ? 3 : !breach ? 4 : fl >= FLOOD_OFF * 0.75 ? 2 : fl >= FLOOD_OFF * 0.4 ? 1 : 0)])
      const q = Math.round(Math.min(1, fl) * BAR_N)
      this.water.bar(WFILL[q], WREST[q])
      slot++
    }
    // 破洞還沒補好的時候兩邊都不再扣，不演
    const hit = this.hp(this.dent, slot, on && !breach, w.dent, w.dentHit, w.t - w.dentT)
    if (hit) slot++
    const hot = this.hp(this.belly, slot, on && !breach, w.belly, w.bellyHit, w.t - w.bellyT)
    if (wet || hit || hot) this.pin.beside(w, box, -SIDE, 0)
  }

  /** 一條血條（船殼、船底）：d 壞了多少、剛才那一下扣多少（took）、幾秒前（ago）。剛被扣的 SHOW_T 秒才演，回傳有沒有演 */
  private hp(line: Line, slot: number, on: boolean, d: number, took: number, ago: number): boolean {
    if (!on || took <= HIT_MIN || ago >= SHOW_T) {
      line.st.set('off')
      return false
    }
    // 剩多少（亮的）、空的：直接扣
    const left = Math.max(0, 1 - d)
    const keep = Math.round(left * BAR_N)
    line.st.set(D_CLS[Math.min(SLOTS - 1, slot) * 4 + (ago < HIT_T ? 2 : 0) + (left <= 0.3 ? 1 : 0)])
    line.bar(FILL[keep], REST[BAR_N - keep])
    return true
  }
}
