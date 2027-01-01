/**
 * 掉深的圖標：潛水艇開進海中斷崖（一團比較輕的水，plan.ts 的 Cliff）的時候，船的正下方出現一串往下跑的 ▼▼。
 * 為什麼要圖標：斷崖平常看不到（聲納掃到才有一條淡淡的邊界），開進去突然往下掉，沒有提示會以為是自己沒開好、
 * 或是船壞了；看到 ▼▼ 就知道是水的關係，按住 ↑ 撐著（env.ts 的 CLIFF_ACC，升降撐得住）。
 *   幾個箭頭    船身有幾成在輕的水裡：2 = 一半左右、3 = 整艘都在裡面（掉最快）
 *
 * 跟海流的圖標（flow-mark.ts）一樣是疊在畫面上的 DOM（儀表，不屬於世界，畫質、密度不影響），
 * 標在海流的圖標底下（CSS 往下挪一行：兩個同時出現的時候不會疊在一起）。值變了才碰 DOM
 */
import type { World } from '../core/world'
import { BELOW, type Box, Pin } from './marks'
import { State } from './rune'
import { h } from './stage'

/** 船身幾成在輕的水裡才出現、少到多少才消失（中間不變：邊界一直在晃，不會一直閃） */
const SHOW = 0.3
const HIDE = 0.12
/** 超過幾成換三個箭頭（差 LV_PAD 才換回來） */
const LV3 = 0.8
const LV_PAD = 0.1

/** class：幾個箭頭（0 = 藏起來） */
const CLS = ['off', 'l1', 'l2', 'l3']

export class SinkMark {
  readonly el = h('div', { class: 'sink off', 'aria-hidden': 'true' }, h('b', {}, h('i', {}, '▼'), h('i', {}, '▼'), h('i', {}, '▼')))
  private readonly st = new State(this.el, 'sink', 'off')
  private readonly pin = new Pin(this.el)
  private lv = 0

  update(w: World, box: Box): void {
    const lv0 = w.level
    const k = w.haz.cliff
    let lv = this.lv
    // 在轉水密門的手輪：船沒有電、開不了，圖標又剛好疊在手輪的鍵帽上，先收起來
    if (!lv0 || lv0.done || box.w <= 0 || w.faults.wheelShown(w.t)) lv = 0
    else if (lv === 0) {
      if (k >= SHOW) lv = k >= LV3 ? 3 : 2
    } else if (k < HIDE) lv = 0
    else if (lv === 2 && k >= LV3) lv = 3
    else if (lv === 3 && k < LV3 - LV_PAD) lv = 2
    this.lv = lv
    this.st.set(CLS[lv])
    if (lv === 0) return
    this.pin.beside(w, box, 0, -BELOW)
  }
}
