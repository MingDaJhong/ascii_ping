/**
 * 電壓的圖標：碰到帶電的礦石以後，潛水艇的旁邊（畫面上船的左邊、船身中間的高度）出現一個閃電和一條細的量表：
 *
 *   ϟ━━━━────      （充了一半：亮的是充上去的，暗的是還差多少）
 *
 * 不寫字：閃電加上跟帶電礦石一樣的藍紫色，一看就知道是礦石充的電，字反而擋住畫面。
 * 為什麼放在船旁邊：碰到的那一下跳一半（world.ts 的 VOLT_HIT），那時候眼睛在船上，左上的船況太遠；
 * 滿了過載斷電，要一眼看得出還差多少、有沒有在慢慢放掉。
 *   三成以下      藍紫色
 *   三成以上      聲納被干擾、發不出 ping（world.ts 的 VOLT_NOPING）：亮一點、慢慢閃
 *   八成以上      快閃（再碰一下就斷電）
 *   過載斷電      紅色，量表滿的一直閃
 *   剛碰到的那一下  整個閃白
 * 電壓放光了就藏起來。跟海流、掉深的圖標一樣是疊在畫面上的 DOM（儀表，不屬於世界，畫質、密度不影響）；值變了才碰 DOM
 */
import { FAULT } from '../core/fault'
import { VOLT_NOPING, type World } from '../core/world'
import { type Box, Pin, runs, SIDE } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

/** 量表幾格 */
const BAR_N = 10
/** 剛碰到的那一下閃白多久（秒） */
const HIT_T = 0.35
/** 電壓低到多少藏起來 */
const HIDE = 0.01

/** 量表：充上去的（粗線）、還差的（細線，暗的）兩段 */
const FILL = runs('━', BAR_N)
const REST = runs('─', BAR_N)

export class VoltMark {
  private readonly fill = h('i')
  private readonly rest = h('i')
  readonly el = h('div', { class: 'volt off', 'aria-hidden': 'true' }, h('b', {}, h('i', {}, 'ϟ'), this.fill, this.rest))
  private readonly st = new State(this.el, 'volt', 'off')
  private readonly pin = new Pin(this.el)
  /** 現在有沒有顯示（船殼的圖標排在它的下面） */
  shown = false

  update(w: World, box: Box): void {
    const lv = w.level
    const over = w.faults.has(FAULT.SHOCK)
    const v = w.volt
    this.shown = !!lv && !lv.done && box.w > 0 && (v >= HIDE || over)
    if (!this.shown) {
      this.st.set('off')
      return
    }
    const hit = w.t - w.zapT < HIT_T
    this.st.set(`${over ? 'over' : v >= 0.8 ? 'l3' : v >= VOLT_NOPING ? 'l2' : 'l1'}${hit ? ' hit' : ''}`)
    const q = over ? BAR_N : Math.round(Math.min(1, v) * BAR_N)
    setText(this.fill, FILL[q])
    setText(this.rest, REST[BAR_N - q])
    this.pin.beside(w, box, -SIDE, 0)
  }
}
