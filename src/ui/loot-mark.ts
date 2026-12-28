/**
 * 撿到、記下東西的提示（船的正下方一小行）：開進信標寫一下進度記住了；打撈——靠近打撈箱的時候寫撿了幾成（開太快寫「慢一點」：不然停在旁邊滑過去，
 * 不知道為什麼撿不起來），撿到了寫撿到什麼，鋼板用掉的時候也寫一下（不然船殼的損傷突然變少，看不懂）。
 *
 * 跟海流、掉深的圖標（flow-mark.ts、sink-mark.ts）一樣是疊在畫面上的 DOM，CSS 排在它們下面一行；值變了才碰 DOM
 */
import { LOOT, LOOT_NAME } from '../core/level/loot'
import { toWorld } from '../core/sub'
import type { World } from '../core/world'
import { type Box, toScreen } from './marks'
import { h, setText } from './stage'

const BAR_N = 8
const BAR: string[] = []
for (let k = 0; k <= BAR_N; k++) BAR.push(`打撈 ${'█'.repeat(k)}${'·'.repeat(BAR_N - k)}`)
const GOT = LOOT_NAME.map((n) => `＋${n}`)
/** 撿到、用掉以後字留幾秒 */
const SHOW_T = 2.5
/** 標在船中間往下幾公尺（跟海流的圖標同一個位置，CSS 再往下挪） */
const BELOW = 10

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class LootMark {
  readonly el: HTMLElement
  private readonly text = h('b')
  private cls = 'lootm off'
  private px = NaN
  private py = NaN

  constructor() {
    this.el = h('div', { class: this.cls, 'aria-hidden': 'true' }, this.text)
  }

  update(w: World, box: Box): void {
    const lv = w.level
    let s: string | null = null
    let cls = 'lootm'
    if (lv && !lv.done && box.w > 0) {
      const S = lv.salvage
      if (w.t - lv.markT < SHOW_T) {
        s = '進度記住了'
        cls = 'lootm got mark'
      } else if (w.t - S.usedT < SHOW_T) {
        s = '鋼板補上船殼'
        cls = 'lootm got'
      } else if (S.near >= 0) {
        s = S.fast ? '打撈箱：慢一點' : BAR[Math.min(BAR_N, Math.round(S.prog * BAR_N))]
      } else if (w.t - S.gotT < SHOW_T) {
        s = GOT[S.gotKind] ?? GOT[LOOT.CORE]
        cls = 'lootm got'
      }
    }
    if (s === null) cls = 'lootm off'
    if (cls !== this.cls) {
      this.cls = cls
      this.el.className = cls
    }
    if (s === null) return
    setText(this.text, s)
    toWorld(w.pose(), 0, 0, tmp)
    toScreen(w, box, tmp.x, tmp.y - BELOW, scr)
    if (scr.x === this.px && scr.y === this.py) return
    this.px = scr.x
    this.py = scr.y
    this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
  }
}
