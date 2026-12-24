/**
 * 先算好的圖樣：黑煙的煙團、冰的切面。一張 RELIEF_N × RELIEF_N 的表，上下左右頭尾相接（鋪多大都沒有接縫）。
 * CPU 版直接查，GPU 版當成貼圖傳上去（platform/gpu/renderer.ts）：兩邊看到的一球一球、一片一片完全一樣。
 *
 * 為什麼不用雜訊現算：平滑的雜訊只做得出「霧」（濃淡慢慢變、沒有邊界），濁水就是這樣畫的，煙和冰也這樣畫的話三種看起來都一樣。
 * - 真的海底黑煙是一球一球往上翻滾的實心煙團，像花椰菜（大球上面長小球）：邊緣銳利、每一球一面亮一面暗、球和球之間是黑的縫
 * - 冰是一片一片平的切面：每一片朝的方向不一樣，所以明暗不一樣，交界是直線
 * 這兩種每個取樣點都要找附近好幾個球（切面）才算得出來，每一格現算太慢；算成表以後每個取樣點查一次就好
 *
 * 每一格 4 個 byte（查法：4 × ((列 & RELIEF_M) × RELIEF_N + (欄 & RELIEF_M))，列往上、欄往右）：
 *   0 煙團多高（0～255，照面積平均分布：比 h 高的剛好佔 1 - h / 255，所以「蓋住幾成」可以直接當門檻）
 *   1 煙團這一點照到多少光（光從左上前方來）
 *   2 這一面朝下多少（0 朝正上方、128 朝旁邊、255 朝正下方：底下的熔岩照得到的是朝下的那一面）
 *   3 冰的切面多亮（同一片切面都一樣）
 */
import { hash2 } from '../noise'

export const RELIEF_N = 512
export const RELIEF_M = RELIEF_N - 1

/** 光從哪裡來（左上前方；往右、往上、往鏡頭） */
const LX = -0.48
const LY = 0.64
const LZ = 0.6

let table: Uint8Array | null = null

/** 那張表（第一次用到才算，大約二、三十毫秒） */
export function relief(): Uint8Array {
  return (table ??= build())
}

/**
 * 一層球疊到 z 上：表分成 cells × cells 塊，每塊一顆（位置在塊裡亂偏），半徑是一塊的 r0～r0 + r1 倍，高度乘 k。
 * 重疊的地方留比較高的那顆，兩顆的交界就是一條縫
 */
function balls(z: Float32Array, cells: number, r0: number, r1: number, k: number, seed: number): void {
  const N = RELIEF_N
  const c = N / cells
  const top = new Float32Array(N * N)
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const cx = (i + 0.5 + 0.8 * (hash2(i, j, seed) - 0.5)) * c
      const cy = (j + 0.5 + 0.8 * (hash2(i, j, seed + 1) - 0.5)) * c
      const R = (r0 + r1 * hash2(i, j, seed + 2)) * c
      // 有的球在前面、有的在後面一點：前面的蓋過後面的
      const back = 0.35 * R * hash2(i, j, seed + 3)
      const n = Math.ceil(R)
      const x0 = Math.floor(cx)
      const y0 = Math.floor(cy)
      for (let dy = -n; dy <= n; dy++) {
        const ey = y0 + dy + 0.5 - cy
        const row = ((y0 + dy) & RELIEF_M) * N
        for (let dx = -n; dx <= n; dx++) {
          const ex = x0 + dx + 0.5 - cx
          const q = R * R - ex * ex - ey * ey
          if (q <= 0) continue
          const h = Math.sqrt(q) - back
          const at = row + ((x0 + dx) & RELIEF_M)
          if (h > top[at]) top[at] = h
        }
      }
    }
  }
  for (let at = 0; at < z.length; at++) z[at] += k * top[at]
}

function build(): Uint8Array {
  const N = RELIEF_N
  const out = new Uint8Array(N * N * 4)
  // 煙團：大球（一團一團的輪廓）上面長中球、小球
  const z = new Float32Array(N * N)
  balls(z, 9, 0.62, 0.3, 0.9, 101)
  balls(z, 21, 0.58, 0.3, 0.8, 111)
  balls(z, 46, 0.58, 0.3, 0.5, 121)
  // 多高：換成「比它低的佔幾成」（先數每一種高度有幾格，再累加）
  const BIN = 4096
  let hi = 0
  for (let at = 0; at < z.length; at++) if (z[at] > hi) hi = z[at]
  const cnt = new Uint32Array(BIN)
  const kb = (BIN - 1) / hi
  for (let at = 0; at < z.length; at++) cnt[(z[at] * kb) | 0]++
  let sum = 0
  const rank = new Uint8Array(BIN)
  for (let b = 0; b < BIN; b++) {
    sum += cnt[b]
    rank[b] = Math.round((255 * (sum - 0.5 * cnt[b])) / z.length)
  }
  for (let j = 0; j < N; j++) {
    const up = ((j + 1) & RELIEF_M) * N
    const dn = ((j - 1) & RELIEF_M) * N
    for (let i = 0; i < N; i++) {
      const at = j * N + i
      const nx = 0.5 * (z[j * N + ((i - 1) & RELIEF_M)] - z[j * N + ((i + 1) & RELIEF_M)])
      const ny = 0.5 * (z[dn + i] - z[up + i])
      const len = Math.sqrt(nx * nx + ny * ny + 1)
      const o = 4 * at
      out[o] = rank[(z[at] * kb) | 0]
      out[o + 1] = Math.round(255 * Math.max(0, Math.min(1, (nx * LX + ny * LY + LZ) / len)))
      out[o + 2] = Math.round(127.5 * (1 - ny / len))
    }
  }
  // 冰的切面：每一格屬於最近的那個中心（交界是直線），同一片一樣亮。查的時候再把上下拉長，變成一片一片直立的碎冰
  const C = 10
  const c = N / C
  const px = new Float32Array(C * C)
  const py = new Float32Array(C * C)
  const pv = new Uint8Array(C * C)
  for (let j = 0; j < C; j++) {
    for (let i = 0; i < C; i++) {
      px[j * C + i] = (i + hash2(i, j, 131)) * c
      py[j * C + i] = (j + hash2(i, j, 132)) * c
      pv[j * C + i] = Math.round(255 * hash2(i, j, 133))
    }
  }
  for (let j = 0; j < N; j++) {
    const cj = Math.floor(j / c)
    for (let i = 0; i < N; i++) {
      const ci = Math.floor(i / c)
      let best = 1e9
      let v = 0
      for (let dj = -2; dj <= 2; dj++) {
        const gj = cj + dj
        const wj = gj < 0 ? gj + C : gj >= C ? gj - C : gj
        const oy = (gj - wj) * c
        for (let di = -2; di <= 2; di++) {
          const gi = ci + di
          const wi = gi < 0 ? gi + C : gi >= C ? gi - C : gi
          const k = wj * C + wi
          const ex = px[k] + (gi - wi) * c - i - 0.5
          const ey = py[k] + oy - j - 0.5
          const d = ex * ex + ey * ey
          if (d < best) {
            best = d
            v = pv[k]
          }
        }
      }
      out[4 * (j * N + i) + 3] = v
    }
  }
  return out
}
