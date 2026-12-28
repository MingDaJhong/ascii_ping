/**
 * 地形塊交給背景執行緒算（Web Worker，terrain-worker.ts）。
 *
 * 為什麼：關卡的地形一塊（32 × 64 公尺）要算幾十毫秒，手機更久。以前在主執行緒每一格只分 1.5 毫秒慢慢算，
 * 潛水艇開快一點就追不上；要畫、要撞的那一塊還沒好的時候只能當場整塊算完，整個畫面卡住幾百毫秒。
 * 交給背景執行緒以後主執行緒只要說「要哪一塊」，算好的陣列直接轉移過來（不複製）。
 *
 * 開不了 Worker、或 Worker 出錯的話，地形照舊在主執行緒自己慢慢算（Terrain.dropFarm()），遊戲照樣能玩。
 */
import type { LevelPlan } from '../core/level/plan'
import type { ChunkData, ChunkFarm, Terrain } from '../core/terrain'

/** 每個 Worker 最多同時交幾塊（多交的話，潛水艇轉頭以後要的近的塊要排在一堆遠的後面） */
const PER = 2

/** d 是 null：整塊都一樣（flat，見 terrain.ts 的 FLAT），陣列不用傳 */
type Reply = { d: ChunkData | null; flat: number; gen: number; k: number; j: number; ms: number }

/** 背景執行緒的狀況（除錯的時候顯示在畫面上：手機上背景執行緒開不開得了、追不追得上） */
export interface FarmInfo {
  /** 開了幾個（0 = 開不了，地形在主執行緒算） */
  workers: number
  /** 出錯了（地形換回主執行緒算） */
  dead: boolean
  /** 這個世界算好、收到幾塊 */
  built: number
  /** 一塊平均、最慢花多久（毫秒，背景執行緒裡量的） */
  avgMs: number
  maxMs: number
  /** 交出去還沒收到幾塊 */
  busy: number
}
const info: FarmInfo = { workers: 0, dead: false, built: 0, avgMs: 0, maxMs: 0, busy: 0 }

class Farm implements ChunkFarm {
  private readonly workers: Worker[] = []
  /** 每個 Worker 手上有幾塊還沒算完 */
  private readonly busy: number[] = []
  /** 第幾個世界（換世界以後，之前交出去的算好了也不要） */
  private gen = 0
  private terrain: Terrain | null = null
  dead = false
  /** 這個世界收到幾塊、加起來花多久、最慢的一塊 */
  built = 0
  msSum = 0
  msMax = 0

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
    this.built = this.msSum = this.msMax = 0
    try {
      for (let i = 0; i < this.workers.length; i++) {
        this.workers[i].postMessage({ gen: this.gen, seed, plan, coarse: t.coarse })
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

  get size(): number {
    return this.workers.length
  }

  room(): number {
    let n = 0
    for (const b of this.busy) n += PER - b
    return n
  }

  /** 交給手上最少的那個 */
  send(k: number, j: number): void {
    let best = 0
    for (let i = 1; i < this.busy.length; i++) if (this.busy[i] < this.busy[best]) best = i
    this.busy[best]++
    this.workers[best].postMessage({ gen: this.gen, k, j })
  }

  private got(i: number, d: Reply): void {
    if (d.gen !== this.gen) return // 換世界之前交的（busy 換世界的時候已經歸零了）
    this.busy[i] = Math.max(0, this.busy[i] - 1)
    this.built++
    this.msSum += d.ms
    this.msMax = Math.max(this.msMax, d.ms)
    this.terrain?.adopt(d.k, d.j, d.d, d.flat)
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

/** 背景執行緒現在的狀況（同一個物件重複用） */
export function farmInfo(): FarmInfo {
  info.workers = farm ? farm.size : 0
  info.dead = farm ? farm.dead : false
  info.built = farm ? farm.built : 0
  info.avgMs = farm && farm.built > 0 ? farm.msSum / farm.built : 0
  info.maxMs = farm ? farm.msMax : 0
  info.busy = farm ? PER * farm.size - farm.room() : 0
  return info
}

/**
 * 這個地形交給背景執行緒算（第一次呼叫才開 Worker）。開不了的話回傳 false：照舊在主執行緒慢慢算。
 * seed、plan 要跟建這個地形的時候一樣（World：關卡是 planLevel(種子)，自由探索是種子）
 */
export function farmTerrain(t: Terrain, seed: number, plan: LevelPlan | null): boolean {
  if (farm === undefined) {
    try {
      // 兩、三個 Worker：載入的時候一次要算十幾塊，幾個一起算比較快；玩的時候大多閒著（一秒多才要一塊），不太搶畫面的時間。
      // 背景執行緒常常被排到省電的小核心上（量過：電腦上一塊要比主執行緒慢四倍），手機上一塊可能要一秒，
      // 船開得快（一秒 20 公尺以上）的時候兩個會追不上：核心夠多的話開三個
      const cores = navigator.hardwareConcurrency || 2
      farm = typeof Worker === 'undefined' ? null : new Farm(cores >= 6 ? 3 : cores >= 2 ? 2 : 1)
    } catch {
      farm = null
    }
  }
  return farm ? farm.attach(t, seed, plan) : false
}
