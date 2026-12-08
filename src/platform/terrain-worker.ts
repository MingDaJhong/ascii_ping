/**
 * 在背景執行緒算地形塊（terrain-farm.ts 開的 Web Worker）。
 *
 * 跟主執行緒用同一份程式（core/terrain.ts、level/cave.ts）、同一個種子、同一張藍圖，算出來的地形一模一樣；
 * 算好的陣列整塊「轉移」回去（不複製，主執行緒直接拿來用）。
 *
 * 收到的訊息：
 *   { gen, seed, plan }：換一個世界（plan 是關卡的藍圖；null 是自由探索的峽谷）
 *   { gen, k }：算第 k 塊（gen 不是現在這個世界的就不算：換世界前排著的）
 */
import { CaveShape } from '../core/level/cave'
import type { LevelPlan } from '../core/level/plan'
import { CHUNK_M, Terrain } from '../core/terrain'

type Msg = { gen: number; seed: number; plan: LevelPlan | null } | { gen: number; k: number }

let terrain: Terrain | null = null
let gen = -1

self.onmessage = (e: MessageEvent<Msg>): void => {
  const m = e.data
  if ('seed' in m) {
    gen = m.gen
    terrain = new Terrain(m.seed, m.plan ? new CaveShape(m.plan) : undefined)
    return
  }
  if (m.gen !== gen || !terrain) return
  const ch = terrain.build(m.k)
  // 形狀的快取（峽谷的地形特徵）只留這一塊附近的：潛水艇一直往前開，快取不會一直變大
  const x = m.k * CHUNK_M
  terrain.shape.prune(x - 600, x + 600)
  const { sdf, mat, nx, ny, echoT, echoA } = ch
  self.postMessage(
    { gen, k: m.k, sdf, mat, nx, ny, echoT, echoA },
    { transfer: [sdf.buffer, mat.buffer, nx.buffer, ny.buffer, echoT.buffer, echoA.buffer] },
  )
}
