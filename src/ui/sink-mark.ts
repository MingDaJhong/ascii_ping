/**
 * 掉深的圖標：潛水艇開進海中斷崖（一團比較輕的水，plan.ts 的 Cliff）的時候，船的正下方出現一串往下跑的 ▼▼。
 * 為什麼要圖標：斷崖平常看不到（聲納掃到才有一條淡淡的邊界），開進去突然往下掉，沒有提示會以為是自己沒開好、
 * 或是船壞了；看到 ▼▼ 就知道是水的關係，按住 ↑ 撐著（env.ts 的 CLIFF_ACC，升降撐得住）。
 *   幾個箭頭    船身有幾成在輕的水裡：2 = 一半左右、3 = 整艘都在裡面（掉最快）
 *
 * 跟海流的圖標（flow-mark.ts）一樣是疊在畫面上的 DOM（儀表，不屬於世界，畫質、密度不影響），
 * 標在海流的圖標底下（CSS 往下挪一行：兩個同時出現的時候不會疊在一起）。值變了才碰 DOM
 */
import { toWorld } from '../core/sub'
import type { World } from '../core/world'
import { type Box, toScreen } from './marks'
import { h } from './stage'

/** 船身幾成在輕的水裡才出現、少到多少才消失（中間不變：邊界一直在晃，不會一直閃） */
const SHOW = 0.3
const HIDE = 0.12
/** 超過幾成換三個箭頭（差 LV_PAD 才換回來） */
const LV3 = 0.8
const LV_PAD = 0.1
/** 標在船中間往下幾公尺（跟海流的圖標同一個位置，CSS 再往下挪一行） */
const BELOW = 10

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class SinkMark {
  readonly el: HTMLElement
  // 上一次寫進 DOM 的
  private lv = 0
  private cls = 'sink off'
  private px = NaN
  private py = NaN

  constructor() {
    this.el = h('div', { class: this.cls, 'aria-hidden': 'true' }, h('b', {}, h('i', {}, '▼'), h('i', {}, '▼'), h('i', {}, '▼')))
  }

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
    this.setCls(lv === 0 ? 'sink off' : `sink l${lv}`)
    if (lv === 0) return
    toWorld(w.pose(), 0, 0, tmp)
    toScreen(w, box, tmp.x, tmp.y - BELOW, scr)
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
