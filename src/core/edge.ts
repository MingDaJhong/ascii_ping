/**
 * 輪廓的字：描邊的格子裡，東西蓋住哪裡 → 輪廓線在這一格的哪裡、往哪裡走 → 挑一個筆畫剛好在那裡的字。
 *
 * 舊的做法（'old'）只看格子裡 2 × 4 個取樣點，蓋住的那幾個的重心往哪個方向，從 ( ) / \ _ - 挑一個，
 * 字永遠畫在格子正中間：輪廓只精確到一格，斜一點的線會變成一格有、一格沒有。
 *
 * 這裡不多打光線：用這一格的 2 × 4 個取樣點（raycast.ts 描邊時本來就打了，拿來算亮度），加上隔壁格子靠過來的一圈
 * （左右各一行、上下各一列、四個角），排成 4 × 6 的窗格，取樣點之間隔半個字寬（橫的、直的一樣）。
 * 隔壁不是描邊的格子整格都一樣，直接用它中心那條視線。用 marching squares 接出輪廓線、裁到這一格裡，再：
 *
 * - 照輪廓線的走向分成橫的、斜的、直的（字元是 1 : 2 的長方形，/ 在 Menlo 裡大約 62 度，兩邊各取中間）
 * - 橫的照高度挑字：' 在上面、- 中間、. 偏下、_ 最下面（Menlo 的筆畫中心，下面的 GLYPH_Y）。
 *   一條慢慢往上的線會變成 _.-' 一階一階的，跟手畫的 ASCII 圖一樣
 * - 直的：| 　斜的：/ \
 * - 一條線只畫一次：橫的線一欄只畫一個字（這一欄的中線跟輪廓線交在這一格才畫），斜的、直的線一列只畫一個字
 *   （這一列的中線）。不這樣的話，斜線穿過的兩格都會畫，變成 // 兩條。
 *   剛好在兩格交界上的線歸上面、左邊的格子（東西的上緣畫成上一格的 _）
 * - 只擦過格子一角的（輪廓線在這格裡太短）不畫，交給隔壁的格子
 *
 * 擴充字元（'ext'）多一個 ASCII 沒有的 ¯（Latin-1，格子上緣的橫線；ASCII 只能用 ' 代替，看起來是一排點）。
 * 試過的其他字：貼著格子左右兩邊的 ▏ ▕ 位置比較準，但跟旁邊的身體之間會空出一條黑縫，看起來像輪廓跟身體分開了；
 * 方框線 │ ─ ╱ ╲ 上下左右會接成連續的線，但斜的線會在腿、手臂交叉的地方接成一個大叉，反而看不懂。
 */

/** 窗格：橫的 4 個、直的 6 個取樣點，在格子裡的位置（字寬 = 1、格高 = 2）。第 b 列第 a 個是第 b * 4 + a 位 */
export const EDGE_WX = [-0.25, 0.25, 0.75, 1.25]
export const EDGE_WY = [-0.25, 0.25, 0.75, 1.25, 1.75, 2.25]
const NX = EDGE_WX.length
const NY = EDGE_WY.length
export const EDGE_ALL = (1 << (NX * NY)) - 1

export type EdgeStyle = 'old' | 'ascii' | 'ext'
export const EDGE_STYLES: readonly EdgeStyle[] = ['old', 'ascii', 'ext']
export const EDGE_NAME: Record<EdgeStyle, string> = { old: '舊', ascii: 'ASCII', ext: '擴充' }
export const DEFAULT_EDGE: EdgeStyle = 'ascii'

interface Style {
  H: string // 橫的線（由上到下）
  V: string // 直的線
  D: string // 斜的線：往右上、往右下
}
const STYLES: Record<Exclude<EdgeStyle, 'old'>, Style> = {
  ascii: { H: "'-._", V: '|', D: '/\\' },
  ext: { H: '¯-._', V: '|', D: '/\\' },
}

/** 每種風格會用到的字（要放進字元圖集） */
export const EDGE_GLYPHS = [...new Set(Object.values(STYLES).flatMap((s) => [...s.H, ...s.V, ...s.D]))].join('')

/**
 * 每個字的筆畫中心在格子裡的高度（字寬 = 1、格高 = 2，往下是正的）。照 Menlo 量的：
 * 格子 1 : 2、字寬 = 格寬、一行字上下置中（跟 platform/screen.ts 的字元圖集一樣放），算墨水的重心
 */
const GLYPH_Y: Record<string, number> = { "'": 0.56, '¯': 0.4, '-': 1.06, '.': 1.41, _: 1.8 }

/** 走向：比這個平（度）是橫的、比 V_MIN 陡是直的，中間是斜的（/ 在 Menlo 裡大約 62 度） */
const H_MAX = 33
const V_MIN = 76
/** 輪廓線在這格裡、沿著它的走向至少要有多長（字寬）才畫：只擦過一角的不畫 */
const MIN_SPAN = 0.45
/** 裁線段的範圍往右下偏一點：剛好在交界上的線只算在左邊、上面那一格 */
const TIE = 1e-3

const cache = new Map<string, Map<number, number>>()

/** 窗格裡蓋住的取樣點（mask 的第 b * 4 + a 位）→ 這一格的輪廓要畫哪個字（字碼）；不畫回傳 0 */
export function edgeChar(mask: number, style: Exclude<EdgeStyle, 'old'>): number {
  let memo = cache.get(style)
  if (!memo) cache.set(style, (memo = new Map()))
  const hit = memo.get(mask)
  if (hit !== undefined) return hit
  const g = pick(mask, STYLES[style])
  if (memo.size > 50000) memo.clear()
  memo.set(mask, g)
  return g
}

// pick() 的暫存
const EX: number[] = []
const EY: number[] = []
const P: number[] = []
const CLIP = [0, 0, 0, 0]

/** 線段裁到格子裡（[TIE, 1 + TIE] × [TIE, 2 + TIE]），結果在 CLIP；整段在外面回傳 false（Liang–Barsky） */
function clip(x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0
  const dy = y1 - y0
  let t0 = 0
  let t1 = 1
  const edges: [number, number][] = [[-dx, x0 - TIE], [dx, 1 + TIE - x0], [-dy, y0 - TIE], [dy, 2 + TIE - y0]]
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false
      continue
    }
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
  }
  CLIP[0] = x0 + dx * t0
  CLIP[1] = y0 + dy * t0
  CLIP[2] = x0 + dx * t1
  CLIP[3] = y0 + dy * t1
  return true
}

function pick(mask: number, st: Style): number {
  const on = (a: number, b: number): number => (mask >>> (b * NX + a)) & 1
  let len = 0
  let c2 = 0 // 走向：每一段的方向角 × 2 加起來（線沒有正反，0 度跟 180 度是同一個走向）
  let s2 = 0
  let my = 0 // 輪廓線的中心高度
  let crossRow = false // 輪廓線有沒有穿過這一列的中線（y = 1）
  let crossCol = false // 有沒有穿過這一欄的中線（x = 0.5）
  EX.length = 0
  EY.length = 0
  const seg = (ax: number, ay: number, bx: number, by: number): void => {
    if (!clip(ax, ay, bx, by)) return
    const [x0, y0, x1, y1] = CLIP
    const l = Math.hypot(x1 - x0, y1 - y0)
    if (l < 1e-9) return
    const ph = 2 * Math.atan2(y1 - y0, x1 - x0)
    len += l
    c2 += l * Math.cos(ph)
    s2 += l * Math.sin(ph)
    my += (l * (y0 + y1)) / 2
    if (y0 < 1 !== y1 < 1) crossRow = true
    if (x0 < 0.501 !== x1 < 0.501) crossCol = true // 0.5 剛好在兩個取樣點中間：偏一點，交在線上的才不會兩格都算
    EX.push(x0, x1)
    EY.push(y0, y1)
  }
  // marching squares：相鄰兩個取樣點一個蓋住、一個沒有，輪廓線就經過它們中間
  for (let b = 0; b < NY - 1; b++) {
    for (let a = 0; a < NX - 1; a++) {
      const c00 = on(a, b)
      const c10 = on(a + 1, b)
      const c01 = on(a, b + 1)
      const c11 = on(a + 1, b + 1)
      if (c00 === c10 && c10 === c01 && c01 === c11) continue
      const xm = (EDGE_WX[a] + EDGE_WX[a + 1]) / 2
      const ym = (EDGE_WY[b] + EDGE_WY[b + 1]) / 2
      P.length = 0
      if (c00 !== c10) P.push(xm, EDGE_WY[b])
      if (c10 !== c11) P.push(EDGE_WX[a + 1], ym)
      if (c11 !== c01) P.push(xm, EDGE_WY[b + 1])
      if (c01 !== c00) P.push(EDGE_WX[a], ym)
      seg(P[0], P[1], P[2], P[3])
      if (P.length === 8) seg(P[4], P[5], P[6], P[7]) // 對角兩個蓋住：兩段
    }
  }
  if (len === 0) return 0
  my /= len
  const th = 0.5 * Math.atan2(s2, c2) // 0 = 橫，正的 = 往右下（\），負的 = 往右上（/）
  const ux = Math.cos(th)
  const uy = Math.sin(th)
  // 沿著走向量長度（取樣點接出來的線是鋸齒狀的，直接加長度會偏長）
  let lo = Infinity
  let hi = -Infinity
  for (let k = 0; k < EX.length; k++) {
    const t = EX[k] * ux + EY[k] * uy
    if (t < lo) lo = t
    if (t > hi) hi = t
  }
  if (hi - lo < MIN_SPAN) return 0
  const deg = Math.abs((th * 180) / Math.PI)
  if (deg < H_MAX) return crossCol ? nearestY(st.H, my) : 0
  if (!crossRow) return 0
  if (deg > V_MIN) return st.V.charCodeAt(0)
  return st.D.charCodeAt(th < 0 ? 0 : 1)
}

function nearestY(set: string, y: number): number {
  let best = set.charCodeAt(0)
  let bd = Infinity
  for (const c of set) {
    const d = Math.abs(GLYPH_Y[c] - y)
    if (d < bd) {
      bd = d
      best = c.charCodeAt(0)
    }
  }
  return best
}
