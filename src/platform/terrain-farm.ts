/**
 * 地形塊交給背景執行緒算（Web Worker，terrain-worker.ts）。
 *
 * 為什麼：關卡的地形一塊（32 公尺）要算一兩百毫秒，手機更久。以前在主執行緒每一格只分 1.5 毫秒慢慢算，
 * 潛水艇開快一點就追不上；要畫、要撞的那一塊還沒好的時候只能當場整塊算完，整個畫面卡住幾百毫秒。
 * 交給背景執行緒以後主執行緒只要說「要哪一塊」，算好的陣列直接轉移過來（不複製）。
 *
 * 開不了 Worker、或 Worker 出錯的話，地形照舊在主執行緒自己慢慢算（Terrain.dropFarm()），遊戲照樣能玩。
 */
import type { LevelPlan } from '../core/level/plan'
import type { ChunkData, ChunkFarm, Terrain } from '../core/terrain'

/** 每個 Worker 最多同時交幾塊（多交的話，潛水艇轉頭以後要的近的塊要排在一堆遠的後面） */
const PER = 2

type Reply = ChunkData & { gen: number; k: number }

class Farm implements ChunkFarm {
  private readonly workers: Worker[] = []
  /** 每個 Worker 手上有幾塊還沒算完 */
  private readonly busy: number[] = []
  /** 第幾個世界（換世界以後，之前交出去的算好了也不要） */
  private gen = 0
  private terrain: Terrain | null = null
  private dead = false

  constructor(n: number) {
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./terrain-worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<Reply>) => this.got(i, e.data)
      w.onerror = () => this.fail()
      w.onmessageerror = () => this.fail()
      this.workers.push(w)
      this.busy.push(0)
    }
  }

  /** 這個地形之後交給背景執行緒算（之前的世界不要了：它的地形換回自己算） */
  attach(t: Terrain, seed: number, plan: LevelPlan | null): boolean {
    if (this.dead) return false
    this.terrain?.dropFarm()
    this.terrain = t
    this.gen++
    try {
      for (let i = 0; i < this.workers.length; i++) {
        this.workers[i].postMessage({ gen: this.gen, seed, plan })
        this.busy[i] = 0
      }
    } catch {
      // 藍圖傳不過去（不應該發生：藍圖都是單純的資料）：自己算
      this.fail()
      return false
    }
    t.farm = this
    return true
  }

  room(): number {
    let n = 0
    for (const b of this.busy) n += PER - b
    return n
  }

  /** 交給手上最少的那個 */
  send(k: number): void {
    let best = 0
    for (let i = 1; i < this.busy.length; i++) if (this.busy[i] < this.busy[best]) best = i
    this.busy[best]++
    this.workers[best].postMessage({ gen: this.gen, k })
  }

  private got(i: number, d: Reply): void {
    if (d.gen !== this.gen) return // 換世界之前交的（busy 換世界的時候已經歸零了）
    this.busy[i] = Math.max(0, this.busy[i] - 1)
    this.terrain?.adopt(d.k, d)
  }

  /** Worker 壞了：全部關掉，地形換回自己算 */
  private fail(): void {
    if (this.dead) return
    this.dead = true
    for (const w of this.workers) w.terminate()
    this.terrain?.dropFarm()
    this.terrain = null
  }
}

let farm: Farm | null | undefined

/**
 * 這個地形交給背景執行緒算（第一次呼叫才開 Worker）。開不了的話回傳 false：照舊在主執行緒慢慢算。
 * seed、plan 要跟建這個地形的時候一樣（World：關卡是 planLevel(種子)，自由探索是種子）
 */
export function farmTerrain(t: Terrain, seed: number, plan: LevelPlan | null): boolean {
  if (farm === undefined) {
    try {
      // 兩個 Worker：載入的時候一次要算十幾塊，兩個一起算快一倍；玩的時候大多閒著（一秒多才要一塊），不太搶畫面的時間
      const cores = navigator.hardwareConcurrency || 2
      farm = typeof Worker === 'undefined' ? null : new Farm(cores >= 2 ? 2 : 1)
    } catch {
      farm = null
    }
  }
  return farm ? farm.attach(t, seed, plan) : false
}
