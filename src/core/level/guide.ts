/**
 * 異文的海圖：幫完牠、撿到密室那一箱以後拿到（yiwen.ts）。從牠的大廳一路到據點：正路怎麼走、有哪些岔路、箱子在哪裡、別的怪物住哪裡。
 * 畫在全螢幕的海圖、小地圖上（ui/chart-view.ts、scope.ts），紫色的（牠的東西）。
 *
 * 為什麼是這個當獎勵：鋼板一關本來就撿得到四塊、用不完；知道路怎麼走每一關都用得到，又不會讓船變強。
 * 為什麼畫線、不把岩壁攤開：岩壁是玩家自己的聲納掃出來的（綠色），兩種要分得開；而且一條線一眼就看得懂往哪裡走。
 * 只畫大廳後面的，前面的都開過了。不用另外存檔：密室那一箱撿了沒有存，接著開再算一次就好
 */
import type { Level } from './level'
import { BODY_MID } from './plan'

/** 線上每幾公尺一個點 */
export const DOT_M = 4
/** 箱子離死路的盡頭最遠幾公尺（挑這條死路的是哪一箱） */
const END_R = 40

/** 一條線 */
export interface Trace {
  /** 每一點在哪裡（x、y 一組，船身中間） */
  pts: Float32Array
  /** 從離大廳出口幾公尺的地方開始（岔路從岔出去的地方算）：打開海圖的時候照這個一路畫出去 */
  from: number
  /** 正路（實線）；不是的話是岔路（虛線） */
  way: boolean
}

export class Guide {
  readonly traces: Trace[] = []
  /** 畫到最後一條線的盡頭要走幾公尺（從大廳出口算，岔路從岔出去的地方接著算） */
  length = 0
  /** 別的怪物住哪裡：千眼的窩（k 是第幾隻）、井主的井（k 是 -1） */
  readonly beasts: { x: number; y: number; k: number }[] = []

  /** s1：大廳的出口在路線上幾公尺 */
  constructor(level: Level, s1: number) {
    const { plan } = level
    const at = { x: 0, y: 0 }
    const way: number[] = []
    for (let s = s1; s < level.length; s += DOT_M) {
      level.pointAt(s, at)
      way.push(at.x, at.y + BODY_MID)
    }
    this.traces.push({ pts: Float32Array.from(way), from: 0, way: true })
    for (const { segs, end } of plan.spurs) {
      const s = level.progress(segs[0].ax, segs[0].ay)
      if (s < s1) continue
      const pts: number[] = []
      // 上一截剩下幾公尺：點照整條岔路一路量過去，轉彎的地方才不會多一點、少一點
      let left = 0
      for (const g of segs) {
        const L = Math.hypot(g.bx - g.ax, g.by - g.ay)
        let u = left
        for (; u < L; u += DOT_M) pts.push(g.ax + ((g.bx - g.ax) * u) / L, g.ay + ((g.by - g.ay) * u) / L + BODY_MID)
        left = u - L
      }
      this.traces.push({ pts: Float32Array.from(pts), from: s - s1, way: false })
      // 盡頭的箱子：跟聲納掃到一樣，標在海圖上
      plan.caches.forEach((c, i) => {
        if (Math.hypot(c.x - end.x, c.y - end.y) < END_R) level.salvage.items[i].found = true
      })
    }
    for (const { pts, from } of this.traces) this.length = Math.max(this.length, from + (pts.length / 2) * DOT_M)
    plan.lairs.forEach((l, k) => {
      if (l.s0 > s1) this.beasts.push({ x: l.x, y: l.y, k })
    })
    const { well } = plan
    if (well && well.s0 > s1) this.beasts.push({ x: (well.box.x0 + well.box.x1) / 2, y: (well.box.y0 + well.box.y1) / 2, k: -1 })
  }
}
