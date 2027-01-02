/**
 * 撈到、記下東西的提示（船的正下方一小行）：開進信標寫一下進度記住了；打撈——撈到了寫撈到什麼，
 * 鋼板用掉的時候也寫一下（不然船殼的損傷突然變少，看不懂）。
 * 異文的遺物（core/level/yiwen.ts）：到了旁邊、可是看法不對看不到的時候寫要關燈還是開燈（不然不知道為什麼什麼都沒有）；
 * 還給牠的時候寫第幾件；被甩回來一次以後牠就不攔了，也寫一下（不然會以為永遠出不去）。密室那一箱多拿到牠的海圖
 *
 * 跟海流、掉深的圖標（flow-mark.ts、sink-mark.ts）一樣是疊在畫面上的 DOM，CSS 排在它們下面一行；值變了才碰 DOM
 */
import { RELIC, RELICS } from '../core/level/den'
import { LOOT, LOOT_NAME } from '../core/level/loot'
import { TOSS_MAX, type Yiwen } from '../core/level/yiwen'
import type { World } from '../core/world'
import { BELOW, type Box, Pin } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

/** 就在遺物旁邊，可是現在看不到 */
const HIDDEN: Record<number, string> = { [RELIC.SONAR]: '遺物：發聲納', [RELIC.DARK]: '遺物：關燈', [RELIC.LAMP]: '遺物：開燈' }
const GOT = LOOT_NAME.map((n) => `＋${n}`)
const GOT_MAP = `${GOT[LOOT.PLATE]}　＋牠的海圖`
const GIVEN = Array.from({ length: RELICS + 1 }, (_, k) => `還給牠了 ${k}／${RELICS}`)
/** 撿到、用掉以後字留幾秒 */
const SHOW_T = 2.5

/** 異文的那一行（沒有要寫的是 null） */
function relicLine(Y: Yiwen, t: number): string | null {
  if (Y.near >= 0) return HIDDEN[Y.relics[Y.near].kind]
  if (t - Y.giveT < SHOW_T) return GIVEN[Y.given]
  if (t - Y.tossT < SHOW_T + 1 && Y.tossed >= TOSS_MAX) return '牠不攔你了'
  return null
}

export class LootMark {
  private readonly text = h('b')
  readonly el = h('div', { class: 'lootm off', 'aria-hidden': 'true' }, this.text)
  private readonly st = new State(this.el, 'lootm', 'off')
  private readonly pin = new Pin(this.el)

  update(w: World, box: Box): void {
    const lv = w.level
    let s: string | null = null
    let mark = false
    if (lv && !lv.done && box.w > 0) {
      const S = lv.salvage
      if (w.t - lv.markT < SHOW_T) {
        s = '進度記住了'
        mark = true
      } else if (w.t - S.usedT < SHOW_T) s = '鋼板補上船殼'
      else if (w.t - S.gotT < SHOW_T) s = S.gotT === lv.yiwen?.chartT ? GOT_MAP : GOT[S.gotKind] ?? GOT[LOOT.CORE]
      else if (lv.yiwen) {
        s = relicLine(lv.yiwen, w.t)
        mark = true
      }
    }
    this.st.set(s === null ? 'off' : mark ? 'got mark' : 'got')
    if (s === null) return
    setText(this.text, s)
    this.pin.beside(w, box, 0, -BELOW)
  }
}
