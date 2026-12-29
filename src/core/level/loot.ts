/**
 * 打撈箱：死路盡頭的小房間裡（plan.caches）沉在地板上的箱子，頂上一盞一閃一閃的黃燈。
 *
 * 為什麼要有：死路以前是空的，開進去只是浪費時間。現在繞進去有東西拿，要不要花時間、冒險繞路就變成一個選擇
 * （過關的評分有一顆星看打撈幾箱，有一顆看時間，兩個互相拉扯，見 score.ts）。
 *
 * 怎麼撿：開到箱子上面、慢下來（LOOT_V 以下）停 LOOT_T 秒，不用另外按鍵。沒電的時候打撈臂不能動。
 * 兩種：
 * - 鋼板（PLATE）：帶在船上。船殼、船底的損傷滿了、要破洞的那一下自動補上（World.damage）：不破洞，量表退到 PLATE_LEFT。
 *   破洞是全遊戲最難修的故障，所以每一片都值得繞路去拿
 * - 資料核心（CORE）：只算進打撈的箱數
 *
 * 聲納掃到箱子會有回波（跟魚一樣記進 Blips），而且從此標在海圖、小地圖上（found）；沒掃到、沒靠近的不標。
 * 位置、種類照雜湊（同一個種子每次一樣）；每一步不配置記憶體
 */
import { hash1 } from '../noise'
import type { Blips } from '../ocean'
import { type Ping, ringAmp, SPEED } from '../sonar'
import type { World } from '../world'
import { BODY_MID, type LevelPlan } from './plan'

export const LOOT = { PLATE: 0, CORE: 1 } as const
export const LOOT_NAME = ['備用鋼板', '資料核心']

/** 船身中間離箱子的房間中心多近（公尺）、多慢（m/s）、停多久（秒）撿得起來；離開或太快的話每秒退多少 */
export const LOOT_R = 11
export const LOOT_V = 3
export const LOOT_T = 2
const LOOT_LEAK = 0.8
/** 靠近到這麼近（公尺）就算看到了（沒發聲納也標在海圖上） */
const LOOT_SEE = 26
/** 鋼板補上以後船殼的損傷剩多少 */
export const PLATE_LEFT = 0.5
/** 幾成是鋼板（一關至少一片） */
const PLATE_P = 0.55
/** 箱子的中心離地板多高（公尺；箱子高 1.8，埋進泥裡一點） */
const LOOT_UP = 0.75
/** 潛水艇多近才找地板（公尺）：附近的地形這時候一定算好了 */
const SETTLE_X = 110

export interface Loot {
  /** 房間的中心（船停在這裡撿） */
  x: number
  y: number
  /** 箱子畫在多高（找到地板以前是 NaN，不畫） */
  by: number
  kind: number
  /** 燈閃的先後（一間一間不要同時閃） */
  seed: number
  found: boolean
  taken: boolean
  /** 異文的密室裡那一箱：不算進打撈的箱數（不是每一關都有）；洞還沒打開（locked）以前不算在那裡 */
  bonus: boolean
  locked: boolean
}

export class Salvage {
  readonly items: Loot[]
  /** 打撈幾箱、一共幾箱（都不算密室的那一箱） */
  taken = 0
  readonly all: number
  /** 船上還有幾片鋼板 */
  plates = 0
  /** 正在撿的是哪一箱（-1 = 附近沒有）、撿了幾成、是不是開太快 */
  near = -1
  prog = 0
  fast = false
  /** 上一次撿到的時間、種類；上一次用掉鋼板的時間（畫面寫一下） */
  gotT = -Infinity
  gotKind = 0
  usedT = -Infinity

  constructor(plan: LevelPlan) {
    this.items = plan.caches.map((c, i) => ({
      x: c.x, y: c.y + BODY_MID, by: NaN, kind: hash1(i * 7 + 3, plan.seed + 6151) < PLATE_P ? LOOT.PLATE : LOOT.CORE,
      seed: i * 0.63, found: false, taken: false, bonus: false, locked: false,
    }))
    if (this.items.length > 0 && !this.items.some((l) => l.kind === LOOT.PLATE)) this.items[0].kind = LOOT.PLATE
    this.all = this.items.length
    // 異文的激光打開的密室：裡面一箱鋼板（一定在最後面，存檔照號碼記）
    const room = plan.den?.bore.room
    if (room) this.items.push({ x: room.x, y: room.y, by: NaN, kind: LOOT.PLATE, seed: 0.4, found: false, taken: false, bonus: true, locked: true })
  }

  /** 發現了幾箱（撿走的也算） */
  get found(): number {
    let n = 0
    for (let i = 0; i < this.items.length; i++) if (this.items[i].found) n++
    return n
  }

  /** 密室打開了 */
  unlock(): void {
    if (this.items.length > this.all) this.items[this.all].locked = false
  }

  /** 每一步：找地板、看到了沒、撿 */
  step(w: World, dt: number): void {
    const s = w.sub
    const my = s.y + BODY_MID
    let near = -1
    for (let i = 0; i < this.items.length; i++) {
      const l = this.items[i]
      if (l.taken || l.locked) continue
      const dx = l.x - s.x
      if (Math.abs(dx) > SETTLE_X) continue
      if (Number.isNaN(l.by)) this.settle(w, l)
      const d = Math.hypot(dx, l.y - my)
      if (d < LOOT_SEE) l.found = true
      if (d < LOOT_R) near = i
    }
    if (near !== this.near) {
      this.near = near
      this.prog = 0
    }
    if (near < 0) return
    this.fast = Math.hypot(s.vx, s.vy) > LOOT_V
    if (this.fast || w.powerless) {
      this.prog = Math.max(0, this.prog - LOOT_LEAK * dt)
      return
    }
    this.prog += dt / LOOT_T
    if (this.prog < 1) return
    const l = this.items[near]
    l.taken = true
    if (!l.bonus) this.taken++
    if (l.kind === LOOT.PLATE) this.plates++
    this.gotT = w.t
    this.gotKind = l.kind
    this.near = -1
    this.prog = 0
    for (let k = 0; k < 10; k++) {
      w.bubbles.spawn(l.x + (hash1(k, 6163) - 0.5) * 2.6, l.by + hash1(k, 6173) * 1.6, 0, 0.5, 0.08 + 0.14 * hash1(k, 6197), 2 + 2 * hash1(k, 6199))
    }
  }

  /** 往下找地板（地形塊算好了才找；藍圖只知道房間大概多高，岩壁的起伏、塌下來的石頭要看真的地形） */
  private settle(w: World, l: Loot): void {
    const T = w.terrain
    let y = l.y - 2
    if (!T.loadedAt(l.x, y) || !T.loadedAt(l.x, y - 30)) return
    for (let k = 0; k < 120 && T.sdf(l.x, y) > 0.15; k++) y -= 0.25
    l.by = y + LOOT_UP
  }

  /** 這個 ping 的波前從 r0 掃到 r1：掃到的箱子留下回波，從此標在海圖上 */
  pinged(p: Ping, r0: number, r1: number, blips: Blips): void {
    for (let i = 0; i < this.items.length; i++) {
      const l = this.items[i]
      if (l.taken || l.locked) continue
      const y = Number.isNaN(l.by) ? l.y : l.by + 1
      const dx = l.x - p.ox
      const dy = y - p.oy
      const r = Math.hypot(dx, dy)
      if (r < r0 || r >= r1 || p.shade(dx, dy, r) <= 0.5) continue
      l.found = true
      blips.add(l.x, y, p.t0 + r / SPEED, ringAmp(r) + 0.4)
    }
  }

  /** 船殼撐不住了：有鋼板就用掉一片（回傳有沒有） */
  usePlate(t: number): boolean {
    if (this.plates <= 0) return false
    this.plates--
    this.usedT = t
    return true
  }
}
