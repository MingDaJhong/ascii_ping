/**
 * 新手關的教學（LevelDef.id = 'train' 才有）：遇到的時候才講，一次一句，做到了就收起來。
 * 這裡只決定「現在該講哪一句」（TIP），字在 ui/coach-text.ts（鍵盤、觸控講法不一樣）。
 *
 * 新手關的危險很少，一路開到底可能一次都沒壞過，等到正式關卡第一次故障就手忙腳亂。所以路上安排三次**演習**：
 * 附近沒有危險的時候讓船輕微故障一次，三種按法各練一次（照順序、抓時機、按住放開；從好上手的開始）。破洞最難，不演習，寫在說明頁。
 * 演習的故障不算進過關的故障次數（score.ts）。
 */
import { FAULT } from '../fault'
import type { World } from '../world'
import { BODY_MID } from './plan'

export const TIP = { NONE: 0, MOVE: 1, PING: 2, BEACON: 3, VENT: 4, LIGHT: 5, LOOT: 6, DRILL: 7, DRILLED: 8, GOAL: 9 } as const
export const NTIP = 10

/** 演習：走到路線的幾成、哪一種故障 */
const DRILLS: readonly [number, number][] = [[0.28, FAULT.JAM], [0.5, FAULT.FREEZE], [0.7, FAULT.PROP]]
/** 演習的時候附近幾公尺內不能有熱泉（專心修船） */
const CALM_R = 38
/** 每一句最少、最多顯示幾秒（照 TIP）；做到了、過了最少的秒數就收 */
const MIN_T = [0, 2, 1.5, 6, 5, 2, 3, 1, 5, 4]
const MAX_T = [0, 25, 20, 8, 9, 16, 11, 40, 6, 60]
/** 兩句之間隔幾秒 */
const GAP = 1.2
/** 離多近講（公尺）：熱泉、路標、箱子、終點（照路線） */
const VENT_R = 55
const LUME_R = 45
const LOOT_R = 80
const GOAL_S = 110

export class Coach {
  tip: number = TIP.NONE
  /** 演習過幾次 */
  drills = 0
  private readonly seen = new Uint8Array(NTIP)
  private since = 0
  private restAt = 0.8
  private s = 0
  private pinged = false
  private x0 = NaN
  private y0 = NaN

  /** 玩家自己發了聲納（自動的不算） */
  didPing(): void {
    this.pinged = true
  }

  step(w: World): void {
    const lv = w.level!
    const t = w.t
    const { x } = w.sub
    const y = w.sub.y + BODY_MID
    if (Number.isNaN(this.x0)) {
      this.x0 = x
      this.y0 = y
    }
    this.s = lv.progress(x, w.sub.y, this.s)
    // 教聲納的時候自動聲納先停一下：不然剛自動發完還在充電，玩家照著按了卻沒反應
    if (this.tip === TIP.PING) w.nextPing = Math.max(w.nextPing, t + 1)
    if (this.tip !== TIP.NONE) {
      const e = t - this.since
      if (e >= MAX_T[this.tip] || (e >= MIN_T[this.tip] && this.did(w, x, y))) {
        // 修好了：補一句（只有第一次）
        const drilled = this.tip === TIP.DRILL
        this.tip = TIP.NONE
        this.restAt = t + (drilled ? 0.3 : GAP)
        if (drilled && !this.seen[TIP.DRILLED]) this.say(TIP.DRILLED, t)
      } else if (this.tip !== TIP.GOAL && this.tip !== TIP.BEACON) return
    }
    if (this.drill(w, x, y)) return
    if (t < this.restAt || this.tip !== TIP.NONE) return
    const next = this.pick(w, x, y)
    if (next !== TIP.NONE) this.say(next, t)
  }

  private say(tip: number, t: number): void {
    this.tip = tip
    this.seen[tip] = 1
    this.since = t
  }

  /** 這一句講的事做到了沒 */
  private did(w: World, x: number, y: number): boolean {
    switch (this.tip) {
      case TIP.MOVE: return Math.hypot(x - this.x0, y - this.y0) > 12
      case TIP.PING: return this.pinged
      case TIP.LIGHT: return w.dark > 0.9
      case TIP.LOOT: return w.level!.salvage.taken > 0
      case TIP.DRILL: return w.faults.active === 0
      case TIP.GOAL: return false
    }
    return true
  }

  /** 接下來講哪一句：先教開船、聲納，之後看附近有什麼 */
  private pick(w: World, x: number, y: number): number {
    const lv = w.level!
    const S = this.seen
    if (!S[TIP.MOVE]) return TIP.MOVE
    if (!S[TIP.PING]) return this.pinged ? TIP.BEACON : TIP.PING
    if (!S[TIP.BEACON]) return TIP.BEACON
    if (!S[TIP.GOAL] && lv.length - this.s < GOAL_S) return TIP.GOAL
    if (!S[TIP.VENT] && this.ventIn(w, x, y, VENT_R)) return TIP.VENT
    if (!S[TIP.LOOT]) {
      for (const l of lv.salvage.items) if (l.found && !l.taken && Math.hypot(l.x - x, l.y - y) < LOOT_R) return TIP.LOOT
    }
    if (!S[TIP.LIGHT] && w.lampOn) {
      for (const L of lv.plan.lumes) if (!L.kin && Math.hypot(L.x - x, L.y - y) < LUME_R) return TIP.LIGHT
    }
    return TIP.NONE
  }

  private ventIn(w: World, x: number, y: number, r: number): boolean {
    const vents = w.level!.plan.vents
    for (let i = 0; i < vents.length; i++) if (Math.hypot(vents[i].x - x, vents[i].y - y) < r) return true
    return false
  }

  /** 走到了、附近沒有危險、船好好的：演習一次（回傳有沒有開始） */
  private drill(w: World, x: number, y: number): boolean {
    if (this.drills >= DRILLS.length) return false
    const [at, k] = DRILLS[this.drills]
    if (this.s < at * w.level!.length || w.faults.active > 0 || w.powerless || w.haz.turb > 0.05 || this.ventIn(w, x, y, CALM_R)) return false
    if (!w.drill(k)) return false
    this.drills++
    this.say(TIP.DRILL, w.t)
    return true
  }
}
