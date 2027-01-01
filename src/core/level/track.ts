/**
 * 挑怪物住哪裡（lair.ts、den.ts、well.ts）共用的：量好的路線、一格路線佔的範圍、火山噴得到的地方。
 * 玩的時候問「路線上幾公尺在哪裡」用 Level.pointAt（不配置記憶體）
 */
import { type Box, boxOf, type Leg, type LevelPlan } from './plan'

/** 路線：每個點以前走了多遠、全長 */
export class Track {
  readonly cum: number[] = [0]
  readonly total: number
  private readonly plan: LevelPlan

  constructor(plan: LevelPlan) {
    this.plan = plan
    const R = plan.route
    for (let k = 1; k < R.length; k++) this.cum.push(this.cum[k - 1] + Math.hypot(R[k].x - R[k - 1].x, R[k].y - R[k - 1].y))
    this.total = this.cum[this.cum.length - 1]
  }

  /** 走了 s 公尺的時候在哪裡 */
  at(s: number): { x: number; y: number } {
    const { cum } = this
    const R = this.plan.route
    let k = 1
    while (k < R.length - 1 && cum[k] < s) k++
    const t = cum[k] > cum[k - 1] ? Math.max(0, Math.min(1, (s - cum[k - 1]) / (cum[k] - cum[k - 1]))) : 0
    return { x: R[k - 1].x + (R[k].x - R[k - 1].x) * t, y: R[k - 1].y + (R[k].y - R[k - 1].y) * t }
  }

  /** 走了 s 公尺的時候在哪一格 */
  legAt(s: number): Leg {
    const { legs } = this.plan
    return legs.find((l) => s < this.cum[l.seg1]) ?? legs[legs.length - 1]
  }
}

/** 一格路線佔的範圍 */
export const legBox = (plan: LevelPlan, l: Leg): Box => l.box ?? boxOf(plan.segs.slice(l.seg0, l.seg1))

/** 火山噴得到、熱得到的地方：怪物不住（火山是地形的一部分，清不掉） */
export const hotBoxes = (plan: LevelPlan): Box[] => plan.volcanoes.map((v) => {
  const r = 14 + 34 * v.s ** 0.6
  return { x0: v.x - r, x1: v.x + r, y0: v.floor - 6, y1: v.top + 6 }
})

/** 兩塊範圍碰得到（左右隔不到 gx、上下隔不到 gy 公尺也算） */
export const hits = (a: Box, b: Box, gx = 0, gy = gx): boolean => a.x0 < b.x1 + gx && a.x1 > b.x0 - gx && a.y0 < b.y1 + gy && a.y1 > b.y0 - gy
