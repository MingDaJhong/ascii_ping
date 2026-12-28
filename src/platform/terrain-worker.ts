/**
 * 在背景執行緒算地形塊（terrain-farm.ts 開的 Web Worker）。
 *
 * 跟主執行緒用同一份程式（core/terrain.ts、level/cave.ts）、同一個種子、同一張藍圖，算出來的地形一模一樣；
 * 算好的陣列整塊「轉移」回去（不複製，主執行緒直接拿來用）。
 *
 * 收到的訊息：
 *   { gen, seed, plan, coarse }：換一個世界（plan 是關卡的藍圖；null 是自由探索的峽谷；coarse 簡化的地形，跟主執行緒一樣）
 *   { gen, k, j }：算第 k 欄第 j 排的塊（gen 不是現在這個世界的就不算：換世界前排著的）
 */
import { CaveShape } from '../core/level/cave'
import type { LevelPlan } from '../core/level/plan'
import { CHUNK_M, FLAT, Terrain } from '../core/terrain'

type Msg = { gen: number; seed: number; plan: LevelPlan | null; coarse: boolean } | { gen: number; k: number; j: number }

let terrain: Terrain | null = null
let gen = -1

self.onmessage = (e: MessageEvent<Msg>): void => {
  const m = e.data
  if ('seed' in m) {
    gen = m.gen
    terrain = new Terrain(m.seed, m.plan ? new CaveShape(m.plan) : undefined, m.coarse)
    return
  }
  if (m.gen !== gen || !terrain) return
  const t0 = performance.now()
  const ch = terrain.build(m.k, m.j)
  // 算一塊花了多久（除錯的時候顯示：手機上背景執行緒追不追得上）
  const ms = performance.now() - t0
  // 形狀的快取（峽谷的地形特徵）只留這一塊附近的：潛水艇一直往前開，快取不會一直變大
  const x = m.k * CHUNK_M
  terrain.shape.prune(x - 600, x + 600)
  const { sdf, mat, nx, ny, flat } = ch
  // 要轉移的陣列用舊的寫法（第二個參數直接給陣列）：每個瀏覽器都支援（{ transfer } 的寫法舊的 Safari 不認得，
  // 會整個丟錯誤，背景執行緒就廢了，地形全部回到主執行緒算）
  const post = self.postMessage as unknown as (msg: unknown, transfer: Transferable[]) => void
  // 整塊都一樣的塊用的是共用的陣列：不能轉移走，只說是哪一種
  const d = flat === FLAT.NO ? { sdf, mat, nx, ny } : null
  post.call(self, { gen, k: m.k, j: m.j, ms, flat, d }, d ? [sdf.buffer, mat.buffer, nx.buffer, ny.buffer] : [])
}
