/**
 * 船溫的圖標：船殼熱起來（熱泉、火山）的時候，潛水艇的旁邊（畫面上船的右邊、船身中間的高度）出現熱氣和一條細的量表：
 *
 *   ≋━━━━━─────      （熱到一半：亮的是現在的溫度，暗的是離過熱停機還差多少；≋ 轉直的，像往上冒的熱氣）
 *
 * 跟電壓的圖標（volt-mark.ts）同一個樣子，放在另一邊（電壓在左、船溫在右：兩個同時出現也不會疊在一起）。
 * 為什麼放在船旁邊：被火山噴到的那一下溫度跳很多，那時候眼睛在船上，左上的船況太遠；
 * 滿了過熱停機，要一眼看得出還差多少、有沒有在冷下來。顏色是熱的橘色：
 *   五成以下      暗橘色（熱泉最多熱到四成，level/env.ts 的 VENT_BURN：看得到熱，但不會停機）
 *   五成以上      亮一點、慢慢閃（只有火山熱得到這裡）
 *   八成以上      快閃（再被噴一下就停機）
 *   過熱停機      紅色、一直閃，量表照溫度慢慢退（冷到 world.ts 的 RESTART 以下、停夠久才重新啟動）
 *   引擎餘熱      重新啟動以後 AFTER_T 秒（world.ts：推進會讓船溫往上爬）：量表一直留著，底下多一條細線從滿慢慢縮短，
 *                縮完就沒事了；熱氣 ≋ 一直慢慢閃（提醒油門別催到底）
 * 冷下來（而且餘熱過了）就藏起來。跟電壓、海流的圖標一樣是疊在畫面上的 DOM（儀表，不屬於世界，畫質、密度不影響）；值變了才碰 DOM
 */
import { toWorld } from '../core/sub'
import { AFTER_T, type World } from '../core/world'
import { type Box, toScreen } from './marks'
import { h, setText } from './stage'

/** 量表幾格 */
const BAR_N = 10
/** 標在船的原點往右幾公尺（跟電壓的圖標左右對稱） */
const SIDE = 19
/** 熱到多少出現、冷到多少藏起來（中間不變：在熱泉邊上溫度上上下下，不會一直閃） */
const SHOW = 0.15
const HIDE = 0.1
/** 引擎餘熱的倒數線分幾段（值變了才碰 DOM：15 秒內換 CD_N 次） */
const CD_N = 30
const CD: string[] = []
for (let k = 0; k <= CD_N; k++) CD.push(`scaleX(${(k / CD_N).toFixed(3)})`)
/** class：溫度到哪一段 × 是不是在引擎餘熱裡（先排好，每一格不組字串） */
const LV = ['l1', 'l2', 'l3', 'over']
const CLS: string[] = []
for (const a of ['', ' after']) for (const l of LV) CLS.push(`heat ${l}${a}`)

/** 量表：現在的溫度（粗線）、離停機還差的（細線，暗的）兩段 */
const FILL: string[] = []
const REST: string[] = []
for (let k = 0; k <= BAR_N; k++) {
  FILL.push('━'.repeat(k))
  REST.push('─'.repeat(BAR_N - k))
}

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class HeatMark {
  readonly el: HTMLElement
  private fill: HTMLElement
  private rest: HTMLElement
  /** 引擎餘熱的倒數線 */
  private cd: HTMLElement
  // 上一次寫進 DOM 的
  private cls = 'heat off'
  private cdQ = -1
  /** 現在有沒有顯示（千眼的圖標排在它的下面） */
  shown = false
  private px = NaN
  private py = NaN

  constructor() {
    this.fill = h('i', {})
    this.rest = h('i', {})
    this.cd = h('u', {})
    this.el = h('div', { class: this.cls, 'aria-hidden': 'true' }, h('b', {}, h('i', {}, '≋'), this.fill, this.rest, this.cd))
  }

  update(w: World, box: Box): void {
    const lv = w.level
    const v = w.heat
    const after = w.afterHeat > 0 && !w.off
    this.shown = w.off || after || v >= SHOW || (this.shown && v >= HIDE)
    if (!lv || lv.done || box.w <= 0 || !this.shown) {
      this.shown = false
      this.setCls('heat off')
      return
    }
    this.setCls(CLS[(after ? LV.length : 0) + (w.off ? 3 : v >= 0.8 ? 2 : v >= 0.5 ? 1 : 0)])
    if (after) {
      const c = Math.ceil((w.afterHeat / AFTER_T) * CD_N)
      if (c !== this.cdQ) {
        this.cdQ = c
        this.cd.style.transform = CD[Math.min(CD_N, c)]
      }
    }
    const q = Math.round(Math.min(1, v) * BAR_N)
    setText(this.fill, FILL[q])
    setText(this.rest, REST[q])
    toWorld(w.pose(), 0, 0, tmp)
    toScreen(w, box, tmp.x + SIDE, tmp.y, scr)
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
