/**
 * 異文的激光在岩石裡打出來的洞（什麼時候打見 yiwen.ts，打在哪裡見 den.ts）。
 *
 * 為什麼不寫進藍圖：地形是照藍圖算的（cave.ts），背景執行緒各有一份，已經算好的塊也不會重算，玩到一半不能改。
 * 所以洞是疊上去的：地形塊算好以後，碰得到洞的再照這裡的形狀挖一次（terrain.ts 的 dig）。背景執行緒不用知道。
 *
 * 形狀：中間是船的碰撞框沿著直線掃過去（跟路線的核心一樣的算法），所以打出來的洞船一定過得去；
 * 外面再多熔掉一圈，邊緣坑坑疤疤的。盡頭可能有一間密室（沒有捷徑可以打的關卡）
 */
import { vnoise2 } from '../noise'
import { DMAX, type Hole } from '../terrain'
import { Sweep } from './cave'
import { ED, EL, ER, EU } from './plan'

export interface Bore {
  /** 船（原點）從大廳裡的 a 開到 b：後面的路上，或密室的中間 */
  ax: number
  ay: number
  bx: number
  by: number
  /** 密室（中心、半徑）；捷徑沒有 */
  room: { x: number; y: number; rx: number; ry: number } | null
  /** 捷徑通到路線上的幾公尺；密室是 -1 */
  to: number
  seed: number
}

/** 外面多熔掉幾公尺、坑坑疤疤的有幾公尺、一個坑多大（公尺⁻¹）；密室的牆比較亂 */
const MELT = 2.2
const ROUGH = 2.4
const PIT = 0.24

export class BoreShape implements Hole {
  readonly x0: number
  readonly x1: number
  readonly y0: number
  readonly y1: number
  readonly ox: number
  readonly oy: number
  private readonly bore: Bore
  private readonly core: Sweep
  private readonly vis: Sweep

  constructor(bore: Bore) {
    this.bore = bore
    const { ax, ay, bx, by, room } = bore
    this.ox = ax
    this.oy = ay
    this.core = new Sweep(ax, ay, bx, by, EL, ER, ED, EU, 0)
    this.vis = new Sweep(ax, ay, bx, by, EL + MELT, ER + MELT, ED + MELT, EU + MELT, 7)
    const m = MELT + ROUGH + DMAX
    const c = this.core
    const r = room ?? { x: ax, y: ay, rx: 0, ry: 0 }
    this.x0 = Math.min(c.x0, r.x - r.rx) - m
    this.x1 = Math.max(c.x1, r.x + r.rx) + m
    this.y0 = Math.min(c.y0, r.y - r.ry) - m
    this.y1 = Math.max(c.y1, r.y + r.ry) + m
  }

  depth(x: number, y: number): number {
    let d = -this.vis.sd(x, y)
    const { room, seed } = this.bore
    if (room) {
      const u = (x - room.x) / room.rx
      const v = (y - room.y) / room.ry
      // 橢圓：離邊大約幾公尺（上下比較扁，照短的那一邊算才不會高估）
      d = Math.max(d, (1 - Math.sqrt(u * u + v * v)) * room.ry)
    }
    // 岩石很裡面：坑洞算不到，省下雜訊
    if (d < -DMAX - ROUGH) return d
    d += (vnoise2(x * PIT, y * PIT, seed) - 0.5) * 2 * ROUGH
    // 坑洞不能凸進船要過的地方
    return Math.max(d, -this.core.sd(x, y))
  }
}
