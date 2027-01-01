/**
 * 前景的冰牆：冰的水域整片都蓋著冰，潛水艇、岩壁、浮在水裡的東西都在冰後面；沿著路線融出一個一個大洞，從洞裡才看得清楚。
 * 洞有大有小、有歪有正，常常兩、三個融在一起（opening）；隔多遠也不規則，但是連續看不到船的地方不會太長（BLIND）。
 *
 * 樣子照冰洞的照片（使用者給的參考圖）：最前面一整片深藍的冰，一層一層像垂下來的簾子；融出圓拱形的洞，洞緣結了霜、亮亮的，
 * 洞頂垂著冰柱；從洞裡看進去是後面透著光、青藍色的冰。
 *
 * ── 兩層 ──
 * - 前層（F）：離鏡頭最近、最暗，視差最大（PF：鏡頭移動 1 公尺，畫面上移動 1.3 公尺）。除了路線上的大洞，旁邊還開了一些小窗（大部分只看得到後層）
 * - 後層（B）：在前層和潛水艇中間（PB），透著光、比較亮。洞跟前層的一樣、小一圈（厚薄不一，GROW、RING）：所以洞的邊緣看得到一圈亮的冰，
 *   像冰有厚度。兩層移動的快慢不一樣，船往前開的時候洞的內側跟著變，看起來真的是有厚度的冰
 *
 * ── 離洞緣多遠（WallMap）──
 * 一關算一次：每個地方離洞緣幾公尺（正的在冰裡、負的在洞裡），存成一張粗的格子，每一格畫面查一次（四個角內插）。
 * 洞的位置照路線排（不用 plan 的亂數：關卡的地形、危險都不會變），形狀是拱形再加雜訊、洞頂垂下來的冰。
 * 範圍：離冰的路線比離別的路線近的地方（所以不會蓋到隔壁別的環境的通道）；超大的冰洞整個洞窟都是，離路線遠的地方也開洞
 *
 * ── 冰面的花紋（iceTable）──
 * 一層一層垂下來的冰先算成表（跟 relief.ts 一樣，頭尾相接）：每一層一個色調、邊緣一條亮線，前面的蓋住後面的。
 * 用雜訊做的話只有濃淡、沒有邊界，看起來又像霧
 *
 * 冰只擋視線，不會撞到：真正的冰壁還是 cave.ts 的岩壁。擋住多少：WALL.FA、BA；聲納看到的東西、會發光的擋得少（ICE_THRU）。
 * 改這裡的公式要一起改 platform/gpu/glsl.ts 的 WALL_CELL、WALL_AT
 */
import { type Field, OBJ, SX, SY } from '../field'
import { MAT } from '../grid'
import { clamp01, hash1, hash2, mod, smoothstep as sst, VNoise, vnoise1 } from '../noise'
import type { EnvFrame } from './env'
import { meltDist } from './melt'
import { BODY_MID, type Box, type LevelPlan, STYLE } from './plan'

export const WALL = {
  /** 前層、後層的視差（1 = 跟世界一起動） */
  PF: 1.3,
  PB: 1.15,
  /** 花紋一格幾公尺（前層、後層） */
  QF: 0.14,
  QB: 0.17,
  /** 前層：最暗多亮、花紋再加多少、洞緣（FE 公尺以內比較薄、透光）再加多少 */
  F0: 0.05,
  F1: 0.2,
  FE: 4.5,
  FEDGE: 0.07,
  /** 前層擋住後面多少（洞緣最薄的地方、裡面） */
  FA0: 0.56,
  FA1: 0.76,
  /** 後層 */
  B0: 0.13,
  B1: 0.3,
  BE: 3.5,
  BEDGE: 0.14,
  BA: 0.84,
  /** 洞緣的亮線：前層、後層加多少；花紋裡的亮線、霜 */
  RIMF: 0.34,
  RIMB: 0.42,
  FROSTF: 0.3,
  FROSTB: 0.4,
  /** 前層的影子落在後層上：多暗、離洞緣幾公尺 */
  SHADE: 0.5,
  SHADE_R: 2.6,
  /** 洞裡靠近洞緣的海水被冰照亮：多亮、幾公尺 */
  HALO: 0.1,
  HALO_R: 3.2,
  /** 探照燈從後面照過來，冰透出光：多亮 */
  LAMP: 0.42,
  /** 冰後面的潛水艇：擋住的只有這麼多成（永遠看得到自己在哪裡），冰自己的亮度也只留這麼多 */
  SUB: 0.8,
  SUBV: 0.55,
  /** 比這個亮的是白的霜（MAT.ICE） */
  WHITE: 0.44,
}
/** 冰柱：每幾公尺一根的機會多大、最長幾公尺、根部半寬 */
export const ICICLE = { P: 0.75, ON: 0.6, L0: 0.7, L1: 4.2, W: 0.26, SEED: 211 }

// ── 冰面的花紋 ───────────────────────────────────────────────────────
export const SHEET_N = 512
export const SHEET_M = SHEET_N - 1


/** 一整張頭尾相接的雜訊（0～1），橫的 cx 格、直的 cy 格。一列一列算：上下先內插好，同一列只剩左右內插 */
function ring(cx: number, cy: number, seed: number): Float32Array {
  const N = SHEET_N
  const out = new Float32Array(N * N)
  const row = new Float32Array(cx + 1)
  for (let j = 0; j < N; j++) {
    const v = (j / N) * cy
    const j0 = Math.floor(v)
    const f = v - j0
    const w = f * f * (3 - 2 * f)
    for (let i = 0; i <= cx; i++) {
      const a = hash2(i % cx, j0, seed)
      row[i] = a + (hash2(i % cx, (j0 + 1) % cy, seed) - a) * w
    }
    for (let i = 0; i < N; i++) {
      const u = (i / N) * cx
      const i0 = Math.floor(u)
      const g = u - i0
      out[j * N + i] = row[i0] + (row[i0 + 1] - row[i0]) * g * g * (3 - 2 * g)
    }
  }
  return out
}

/**
 * 融出來的拱洞（中心在原點、半寬 a、半高 b）：離洞緣幾公尺（負的在洞裡）。
 * 上面是圓的、下面寬寬平平的，洞頂垂著一條一條的冰（wrap：花紋頭尾相接的時候不用管，洞比表小很多）
 */
function arch(x: number, y: number, a: number, b: number, seed: number): number {
  const v = y / b
  const u = x / (a * (1 - 0.14 * Math.max(-1.2, Math.min(1.2, v))))
  const vv = v < 0 ? v * v * (0.4 + 0.6 * v * v) : v * v
  const r = Math.sqrt(u * u + vv)
  const g = Math.sqrt((u * u) / (a * a) + (v * v) / (b * b))
  let e = g > 1e-6 ? ((r - 1) * r) / g : -Math.min(a, b)
  if (v > 0.05) e += sst(0.05, 0.75, v) * 0.36 * b * Math.max(0, vnoise1((x + 100) * (0.12 + 1.7 / a), seed) - 0.05)
  return e
}

/**
 * 一層冰：整片都是冰，融出好幾個拱洞（gx × gy 塊，一塊最多一個）。每個地方離洞緣幾公尺（正的在冰裡，負的從洞裡看得到後面那一層）。
 * 離洞緣的距離很平滑：先算四分之一大小的，再內插（整張一點一點算要多花三倍的時間）
 */
function sheet(seed: number, gx: number, gy: number, size: number, q: number): Float32Array {
  const N = SHEET_N
  const C = 4
  const M = N / C
  const Q = q * C
  const s = new Float32Array(M * M).fill(6)
  for (let m = 0; m < gy; m++) {
    for (let n = 0; n < gx; n++) {
      const h = (k: number): number => hash2(n * 8 + k, m, seed + 31)
      if (h(0) < 0.16) continue
      const cx = Math.floor(((n + 0.5 * (m & 1) + 0.25 + 0.5 * h(1)) / gx) * M)
      const cy = Math.floor(((m + 0.2 + 0.6 * h(2)) / gy) * M)
      const a = size * (0.5 + 0.75 * h(3))
      const b = a * (0.95 + 0.9 * h(4))
      const rx = Math.ceil((1.2 * a + 5) / Q)
      const ry = Math.ceil((b + 5) / Q)
      for (let j = -ry; j <= ry; j++) {
        const row = mod(cy + j, M) * M
        for (let i = -rx; i <= rx; i++) {
          const at = row + mod(cx + i, M)
          const e = arch(i * Q, j * Q, a, b, seed + 7 * n + 13 * m)
          if (e < s[at]) s[at] = e
        }
      }
    }
  }
  // 融過的邊：不是平滑的弧線
  const big = ring(13, 8, seed + 41)
  const fine = ring(41, 29, seed + 42)
  const out = new Float32Array(N * N)
  const row = new Float32Array(M + 1)
  for (let j = 0; j < N; j++) {
    const j0 = Math.floor(j / C)
    const f = j / C - j0
    const a = j0 * M
    const b = ((j0 + 1) % M) * M
    for (let i = 0; i <= M; i++) row[i] = s[a + (i % M)] + (s[b + (i % M)] - s[a + (i % M)]) * f
    for (let i = 0; i < N; i++) {
      const i0 = i >> 2
      const at = j * N + i
      const d = row[i0] + ((row[i0 + 1] - row[i0]) * (i & 3)) / C
      out[at] = d < 5 ? d + 1.8 * (big[at] - 0.5) + 0.7 * (fine[at] - 0.5) : d
    }
  }
  return out
}

/** 幾層冰疊起來的明暗（0～1）；edge：每一層洞緣的亮線、結的霜（0～1） */
function stack(sheets: Float32Array[], tones: number[], back: number, q: number, seed: number, edge: Float32Array): Float32Array {
  const N = SHEET_N
  const out = new Float32Array(N * N)
  const warp = ring(7, 5, seed + 61)
  const cloud = ring(13, 9, seed + 71)
  const flute = ring(47, 6, seed + 81)
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const at = j * N + i
      let k = 0
      while (k < sheets.length && sheets[k][at] <= 0) k++
      // 一片一片平的切面：冰裡面看得到的裂面，每一片差一點點
      const fx = i + 30 * (warp[at] - 0.5)
      const flat = hash2(Math.floor((mod(fx, N) / N) * 9), Math.floor((mod(j + 0.4 * fx, N) / N) * 5), seed + 62)
      let v = back
      if (k < sheets.length) {
        const s = sheets[k]
        const d = s[at]
        const l = s[j * N + ((i - 1) & SHEET_M)]
        const r = s[j * N + ((i + 1) & SHEET_M)]
        const u = s[((j + 1) & SHEET_M) * N + i]
        const w = s[((j - 1) & SHEET_M) * N + i]
        const gx = r - l
        const gy = u - w
        const g = Math.sqrt(gx * gx + gy * gy) || 1
        // 邊緣薄、透光；最邊上一條亮線（光從左上來，朝左、朝上的邊亮，朝下的邊也反一點水光）
        const thin = Math.max(0, 1 - d / 2.4)
        const lit = 0.42 + 0.58 * Math.max(0, (0.75 * gx - 0.65 * gy) / g, (0.5 * gy) / g)
        v = tones[k] + 0.16 * thin * thin
        // 霜：洞緣內側一片一片的，粗粗的顆粒
        const p = cloud[at] - 0.52 + 0.5 * thin * lit
        const frost = p > 0 && d < 2.4 ? 0.7 * Math.min(1, 3.2 * p) * thin * (hash2(i >> 1, j >> 1, seed + 72) > 0.45 ? 1 : 0.2) : 0
        edge[at] = Math.min(1, Math.max(frost, Math.max(0, 1.15 - d / 0.4) * lit))
      }
      v += 0.07 * (flat - 0.5) + 0.06 * (flute[at] - 0.5)
      // 前面那幾層的影子落在後面（光從左上來，影子往右下）
      const js = (j + Math.round(0.9 / q)) & SHEET_M
      const is = (i - Math.round(0.7 / q)) & SHEET_M
      let sh = 0
      for (let n = 0; n < k; n++) sh = Math.max(sh, clamp01(0.75 + sheets[n][js * N + is] / 1.6))
      out[at] = clamp01(v * (1 - 0.34 * sh))
    }
  }
  return out
}

let table: Uint8Array | null = null

/** 冰面的花紋（第一次用到才算）：每一格 4 個 byte —— 前層的明暗、前層的亮線和霜、後層的明暗、後層的亮線和霜。查法跟 relief 一樣 */
export function iceTable(): Uint8Array {
  if (table) return table
  const N = SHEET_N
  const q = WALL.QF
  const ff = new Float32Array(N * N)
  const fb = new Float32Array(N * N)
  // 前層：三層，越前面越暗；後層：兩層，洞比較大
  const f = stack([sheet(301, 3, 3, 8.5, q), sheet(331, 3, 3, 9.5, q), sheet(361, 3, 2, 10, q)], [0.2, 0.36, 0.52], 0.68, q, 391, ff)
  const b = stack([sheet(401, 2, 2, 12.5, q), sheet(431, 3, 2, 11, q)], [0.34, 0.52], 0.7, q, 461, fb)
  table = new Uint8Array(N * N * 4)
  for (let at = 0; at < N * N; at++) {
    table[4 * at] = Math.round(255 * f[at])
    table[4 * at + 1] = Math.round(255 * ff[at])
    table[4 * at + 2] = Math.round(255 * b[at])
    table[4 * at + 3] = Math.round(255 * fb[at])
  }
  return table
}

// ── 洞在哪裡 ────────────────────────────────────────────────────────
/** 一關的冰牆：世界座標的格子（(x0, y0) 是左下角，一格 h 公尺），每一格兩個數字：前層、後層離洞緣幾公尺（畫面上的公尺） */
export interface WallMap {
  x0: number
  y0: number
  h: number
  nx: number
  ny: number
  d: Float32Array
  /** 路線上的大洞（中心的世界座標、半寬、半高） */
  holes: Hole[]
}
interface Hole {
  x: number
  y: number
  a: number
  b: number
  /** 歪多少（弧度） */
  rot: number
  seed: number
}

/** 格子多大；冰牆最遠蓋到離路線幾公尺（畫面的一半再多一點）；離洞緣再遠都當成這麼遠 */
const GRID = 1.6
const FAR = 52
const CAP = 12
export const WALL_CAP = CAP
/** 超大的冰洞：冰蓋到洞窟的牆外面幾公尺；離路線遠的地方大約每幾公尺開一個洞（左右、上下） */
const ROOM_PAD = 6
const ROOM_GX = 58
const ROOM_GY = 40
/** 兩個洞的邊離這麼近就慢慢融在一起（公尺）：接的地方是圓的，不是兩個圓硬疊 */
const MELT = 5
/** 前層的洞比後層的大一圈（公尺）：看得到的那一圈亮的冰，厚的地方再多 RING 公尺 */
const GROW = 1.4
const RING = 4.5

const maps = new WeakMap<LevelPlan, WallMap | null>()

/** 這一關的冰牆（第一次要的時候算；沒有冰的水域是 null） */
export function wallMap(plan: LevelPlan): WallMap | null {
  let m = maps.get(plan)
  if (m === undefined) {
    m = build(plan)
    maps.set(plan, m)
  }
  return m
}

interface Stop {
  x: number
  y: number
  tx: number
  ty: number
  ice: boolean
}
/** 路線每 STEP 公尺一點 */
const STEP = 3
/** 千眼的育嬰房洞口前後幾公尺的路線不蓋冰牆：不然路過看不到裡面在發光 */
const NURSERY = 30

function stops(plan: LevelPlan): Stop[] {
  const out: Stop[] = []
  if (!plan.zones.some((z) => z.style === STYLE.ICE || z.ice > 0)) return out
  let left = 0
  for (const leg of plan.legs) {
    for (const s of plan.segs.slice(leg.seg0, leg.seg1)) {
      const dx = s.bx - s.ax
      const dy = s.by - s.ay
      const len = Math.sqrt(dx * dx + dy * dy)
      if (len < 1e-6) continue
      for (; left < len; left += STEP) {
        const x = s.ax + (dx * left) / len
        const y = s.ay + (dy * left) / len
        // 火山的熱傳得到的那一段沒有冰牆（melt.ts）
        out.push({ x, y, tx: dx / len, ty: dy / len, ice: leg.biome === 'ice' && meltDist(plan, x, y) > 0 })
      }
      left -= len
    }
  }
  return out
}

function build(plan: LevelPlan): WallMap | null {
  const P = stops(plan)
  for (const { gem } of plan.lairs) {
    if (gem) for (const p of P) if (Math.hypot(p.x - gem.mouth.x, p.y + BODY_MID - gem.mouth.y) < NURSERY) p.ice = false
  }
  const ice = P.filter((p) => p.ice)
  if (ice.length === 0) return null
  const other = P.filter((p) => !p.ice)
  // 千眼的育嬰房（lair.ts）：冰牆不要蓋住那條死路，裡面的光、小孩才看得到
  for (const l of plan.lairs) for (const g of l.gem?.glow ?? []) other.push({ x: g.x, y: g.y - BODY_MID, tx: 0, ty: 0, ice: false })
  // 超大的冰洞：整個洞窟都蓋冰
  const rooms = plan.legs.filter((l) => l.kind === 'vast' && l.biome === 'ice' && l.box).map((l) => l.box!)
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (const p of ice) {
    x0 = Math.min(x0, p.x - FAR)
    x1 = Math.max(x1, p.x + FAR)
    y0 = Math.min(y0, p.y - FAR)
    y1 = Math.max(y1, p.y + FAR)
  }
  for (const r of rooms) {
    x0 = Math.min(x0, r.x0 - ROOM_PAD - 4)
    x1 = Math.max(x1, r.x1 + ROOM_PAD + 4)
    y0 = Math.min(y0, r.y0 - ROOM_PAD - 4)
    y1 = Math.max(y1, r.y1 + ROOM_PAD + 4)
  }
  const nx = Math.ceil((x1 - x0) / GRID) + 1
  const ny = Math.ceil((y1 - y0) / GRID) + 1
  const m: WallMap = { x0, y0, h: GRID, nx, ny, d: new Float32Array(nx * ny * 2), holes: [] }
  const sd = plan.seed + 8123
  const near = cover(m, plan, ice, other, rooms)
  openHoles(m, P, rooms, near, sd)
  openWindows(m, x1 - x0, y1 - y0, near, sd)
  roughen(m, sd)
  return m
}

/** (x, y) 在第幾格 */
const cellAt = (m: WallMap, x: number, y: number): number =>
  Math.max(0, Math.min(m.ny - 1, Math.round((y - m.y0) / m.h))) * m.nx + Math.max(0, Math.min(m.nx - 1, Math.round((x - m.x0) / m.h)))

/**
 * 冰牆蓋到哪裡：離冰的路線比離別的路線近的地方，超大的冰洞整個都蓋（粗的格子算，再內插）。
 * 回傳每一格離冰的路線多遠
 */
function cover(m: WallMap, plan: LevelPlan, ice: Stop[], other: Stop[], rooms: Box[]): Float32Array {
  const { x0, y0, h, nx, ny, d } = m
  const near = new Float32Array(nx * ny)
  const C = 5
  const cx = Math.ceil((nx - 1) / C) + 1
  const cy = Math.ceil((ny - 1) / C) + 1
  const reg = new Float32Array(cx * cy)
  const di = new Float32Array(cx * cy)
  const icy = new Nearest(ice)
  const dry = other.length > 0 ? new Nearest(other) : null
  for (let j = 0; j < cy; j++) {
    for (let i = 0; i < cx; i++) {
      const x = x0 + i * C * h
      const y = y0 + j * C * h
      const a = icy.find(x, y)
      let r = FAR - Math.sqrt(a.d2)
      if (dry) {
        const b = dry.find(x, y)
        const sep = Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) || 1
        r = Math.min(r, (0.75 * (b.d2 - a.d2)) / sep)
      }
      for (const o of rooms) r = Math.max(r, Math.min(meltDist(plan, x, y), ROOM_PAD + Math.min(x - o.x0, o.x1 - x, y - o.y0, o.y1 - y)))
      reg[j * cx + i] = r
      di[j * cx + i] = Math.sqrt(a.d2)
    }
  }
  const lerp = (g: Float32Array, i: number, j: number): number => {
    const u = i / C
    const v = j / C
    const a = Math.min(cx - 2, Math.floor(u))
    const b = Math.min(cy - 2, Math.floor(v))
    const p = g[b * cx + a] + (g[b * cx + a + 1] - g[b * cx + a]) * (u - a)
    const q = g[(b + 1) * cx + a] + (g[(b + 1) * cx + a + 1] - g[(b + 1) * cx + a]) * (u - a)
    return p + (q - p) * (v - b)
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const at = j * nx + i
      const r = Math.max(-CAP, Math.min(CAP, lerp(reg, i, j)))
      // 後層比前層多出去一點：冰牆的盡頭也看得到一圈亮的
      d[2 * at] = r
      d[2 * at + 1] = Math.min(CAP, r + 1.6)
      near[at] = lerp(di, i, j)
    }
  }
  return near
}

/** 路線上的大洞；超大的冰洞離路線遠的地方也開洞（找出口的時候會離開路線，不能一直看不清楚自己） */
function openHoles(m: WallMap, P: Stop[], rooms: Box[], near: Float32Array, sd: number): void {
  // 超大的冰洞整個洞窟都是冰，下一段路從洞窟裡往上、往下走的那一截也要有洞
  const icy = (p: Stop): boolean => p.ice || rooms.some((r) => p.x > r.x0 - ROOM_PAD && p.x < r.x1 + ROOM_PAD && p.y > r.y0 - ROOM_PAD && p.y < r.y1 + ROOM_PAD)
  for (let a = 0; a < P.length; ) {
    let b = a
    while (b < P.length && icy(P[b]) === icy(P[a])) b++
    if (icy(P[a])) line(P, a, b, sd, m.holes)
    a = b
  }
  for (const r of rooms) {
    for (let j = 0; j * ROOM_GY < r.y1 - r.y0; j++) {
      for (let i = 0; i * ROOM_GX < r.x1 - r.x0; i++) {
        const q = (k: number): number => hash2(i * 8 + k, j, sd + 11)
        const x = r.x0 + (i + 0.5 * (j & 1) + 0.2 + 0.6 * q(0)) * ROOM_GX
        const y = r.y0 + (j + 0.2 + 0.6 * q(1)) * ROOM_GY
        if (x < r.x1 && near[cellAt(m, x, y)] > 32) m.holes.push(...opening((u) => ({ x: x + u, y }), false, sd + 53 * i + 7 * j))
      }
    }
  }
  for (const o of m.holes) {
    carve(m, 0, WALL.PF, o, o.a + GROW, o.b + GROW)
    carve(m, 1, WALL.PB, o, o.a, o.b)
  }
}

/** 旁邊的小窗（整片冰牆 w × t 公尺）：大部分只開在前層，看得到後層透亮的冰；有的整個融穿，看得到後面的岩壁。常常兩個連在一起 */
function openWindows(m: WallMap, w: number, t: number, near: Float32Array, sd: number): void {
  const GX = 27
  const GY = 25
  for (let j = 0; j * GY < t; j++) {
    for (let i = 0; i * GX < w; i++) {
      const r = (k: number): number => hash2(i * 16 + k, j, sd + 5)
      if (r(0) > 0.7) continue
      const o: Hole = {
        x: m.x0 + (i + 0.1 + 0.8 * r(1)) * GX, y: m.y0 + (j + 0.1 + 0.8 * r(2)) * GY, a: 4 + 9 * r(3) * r(3), b: 5 + 8 * r(4) * r(3),
        rot: 0.9 * (r(5) - 0.5), seed: sd + 97 * i + j,
      }
      const c = cellAt(m, o.x, o.y)
      // 離路線太近的不開（路線上的洞已經排好了）；太靠近別的洞的，一半的機會就讓它連過去
      if (near[c] < 17 || (m.d[2 * c] < Math.max(o.a, o.b) + 1.2 && r(8) < 0.5)) continue
      const deep = r(9) < 0.25
      const put = (q: Hole): void => {
        carve(m, 0, WALL.PF, q, q.a, q.b)
        if (deep) carve(m, 1, WALL.PB, q, Math.max(2.5, q.a - GROW), Math.max(2.5, q.b - GROW))
      }
      put(o)
      if (r(10) < 0.45) {
        const g = 2 * Math.PI * r(11)
        put({ ...o, x: o.x + Math.cos(g) * o.a * 1.2, y: o.y + Math.sin(g) * o.b * 1.2, a: o.a * (0.5 + 0.5 * r(12)), b: o.b * (0.5 + 0.5 * r(13)), rot: -o.rot, seed: o.seed + 41 })
      }
    }
  }
}

/** 融過的邊緣：大的起伏兩層一樣（洞的形狀才對得起來），前層再多融掉厚薄不一的一圈；小的缺口各自不一樣（上下拉長：冰柱、冰簾都是直的） */
function roughen(m: WallMap, sd: number): void {
  const { x0, y0, h, nx, ny, d } = m
  // 大的、中的起伏，兩層各自的小缺口，前層融掉的那一圈
  const big = new VNoise()
  const mid = new VNoise()
  const bite = [new VNoise(), new VNoise()]
  const ring = new VNoise()
  for (let j = 0; j < ny; j++) {
    const Y = y0 + j * h
    big.row(Y * 0.06, sd)
    mid.row(Y * 0.12, sd + 1)
    bite[0].row(Y * 0.24, sd + 2)
    bite[1].row(Y * 0.24, sd + 3)
    ring.row(Y * 0.08, sd + 4)
    for (let i = 0; i < nx; i++) {
      const at = 2 * (j * nx + i)
      // 離邊緣越遠加得越少（一下子不加的話，冰面上會多一條線）
      const w0 = Math.min(1, (CAP - Math.abs(d[at])) / 5)
      const w1 = Math.min(1, (CAP - Math.abs(d[at + 1])) / 5)
      if (w0 <= 0 && w1 <= 0) continue
      const X = x0 + i * h
      const v = 4.6 * (big.along(X * 0.075) - 0.5) + 2.4 * (mid.along(X * 0.17) - 0.5)
      if (w0 > 0) {
        const g = ring.along(X * 0.09)
        d[at] += w0 * (v + 1.5 * (bite[0].along(X * 0.36) - 0.5) - RING * g * g)
      }
      if (w1 > 0) d[at + 1] += w1 * (v + 1.5 * (bite[1].along(X * 0.36) - 0.5))
    }
  }
}

const RUN = 16
/**
 * 找離 (x, y) 最近的是哪一點。路線上連著的 RUN 點先圍一個範圍，整段都太遠的直接跳過：
 * 一格一格問的時候，上一格最近的那一點通常就差不多近，拿它當「多遠算太遠」，大部分的點都不用看
 */
class Nearest {
  private readonly ps: Stop[]
  /** 每一段的範圍：左、右、下、上 */
  private readonly box: Float64Array
  /** 最近的那一點、多遠（平方）；find 以後才有 */
  p: Stop
  d2 = Infinity

  constructor(ps: Stop[]) {
    this.ps = ps
    this.p = ps[0]
    this.box = new Float64Array(4 * Math.ceil(ps.length / RUN))
    for (let k = 0, o = 0; k < ps.length; k += RUN, o += 4) {
      const run = ps.slice(k, k + RUN)
      this.box[o] = Math.min(...run.map((p) => p.x))
      this.box[o + 1] = Math.max(...run.map((p) => p.x))
      this.box[o + 2] = Math.min(...run.map((p) => p.y))
      this.box[o + 3] = Math.max(...run.map((p) => p.y))
    }
  }

  find(x: number, y: number): this {
    const { ps, box } = this
    const px = this.p.x - x
    const py = this.p.y - y
    const far = px * px + py * py
    this.d2 = Infinity
    for (let k = 0, o = 0; k < ps.length; k += RUN, o += 4) {
      const bx = Math.max(0, box[o] - x, x - box[o + 1])
      const by = Math.max(0, box[o + 2] - y, y - box[o + 3])
      const b2 = bx * bx + by * by
      if (b2 > far || b2 >= this.d2) continue
      for (let n = k; n < k + RUN && n < ps.length; n++) {
        const dx = ps[n].x - x
        const dy = ps[n].y - y
        const d2 = dx * dx + dy * dy
        if (d2 < this.d2) {
          this.d2 = d2
          this.p = ps[n]
        }
      }
    }
    return this
  }
}

/** 兩層的視差平均：路線上的 1 公尺在畫面上大約是這麼多公尺 */
const MID = 0.5 * (WALL.PF + WALL.PB)

/**
 * 一個開口：一個大的拱洞，常常再接一、兩個（融在一起），大小、歪斜、接在哪一邊都隨便。
 * go(u)：從大的那個往前（負的往後）走 u 公尺是哪裡；接出去的洞照它放，路線斜著走、轉彎的時候跟著轉，船開過去還看得到自己。
 * up：路線在這裡是直的（井）
 */
function opening(go: (u: number) => { x: number; y: number }, up: boolean, seed: number): Hole[] {
  const h = (k: number): number => hash2(k, 7, seed)
  // 直的井：船是橫的，洞要寬一點才裝得下
  const a = up ? 15 + 9 * h(0) : 12 + 12 * h(0)
  const b = 11 + 7 * h(1)
  const c = go(0)
  // 往上下（直的井往左右）歪一點：洞比船高多少就能歪多少
  const off = 1.5 * (h(2) - 0.5)
  const main: Hole = { x: c.x + (up ? off * (a - 13) : 0), y: c.y + (up ? 0 : off * (b - 9)), a, b, rot: 0.5 * (h(3) - 0.5), seed }
  const out = [main]
  const n = h(4) < 0.36 ? 0 : h(4) < 0.9 ? 1 : 2
  // 接在哪一邊；第二個接在另外一邊
  const side = h(5) < 0.5 ? 1 : -1
  for (let k = 0; k < n; k++) {
    const g = (i: number): number => hash2(i + 8 * k, 11, seed)
    const f = 0.42 + 0.46 * g(0)
    const a2 = a * f + 2
    const b2 = b * f + 2
    // 兩個洞的中心隔多遠：疊著的地方有時候寬、有時候只剩一個脖子
    const far = (0.72 + 0.33 * g(1)) / MID
    const s = k ? -side : side
    const o: Hole = { x: 0, y: 0, a: a2, b: b2, rot: 0.8 * (g(2) - 0.5), seed: seed + 100 + k }
    if (g(3) < 0.7) {
      const p = go(s * (up ? b + 0.6 * b2 : a + 0.6 * a2) * far)
      const j = 1.6 * (g(4) - 0.5)
      o.x = p.x + (up ? j * Math.max(0, a2 - 10) : 0)
      o.y = p.y + (up ? 0 : j * Math.max(0, b2 - 7))
    } else {
      // 鼓在旁邊：橫的路是上面、下面，直的井是左邊、右邊
      const j = 0.8 * (g(4) - 0.5)
      o.x = main.x + (up ? s * (a + 0.6 * a2) * far : j * a)
      o.y = main.y + (up ? j * b : s * (b + 0.6 * b2) * far)
    }
    out.push(o)
  }
  return out
}

/** 兩個洞的邊離多遠（畫面上的公尺；當成沒有歪的橢圓。負的 = 疊在一起） */
function apart(p: Hole, q: Hole): number {
  const dx = q.x - p.x
  const dy = q.y - p.y
  const d = Math.sqrt(dx * dx + dy * dy)
  if (d < 1e-6) return -Math.min(p.b, q.b)
  const c = dx / d
  const s = dy / d
  const r = (o: Hole): number => 1 / Math.sqrt((c * c) / (o.a * o.a) + (s * s) / (o.b * o.b))
  return d * MID - r(p) - r(q)
}

/** 路線上連續幾點看不到船就一定要開洞（不管離上一個開口多近） */
const BLIND = 5

/**
 * 沿著路線的第 a～b 點排開口：大小、間隔都不規則。中間的冰柱有時候薄薄一片、有時候很厚，偶爾沒有（兩個單獨的洞連在一起）。
 * 間隔量兩個開口之間真的隔多遠（路線斜著走、轉彎也對）；直的井裡冰柱薄一點：船只有十幾公尺高，跟橫的一樣厚的話整艘會被蓋住
 */
function line(P: Stop[], a: number, b: number, seed: number, out: Hole[]): void {
  const inside = (o: Hole, m: number): boolean => ((P[m].x - o.x) / o.a) ** 2 + ((P[m].y + 1.5 - o.y) / o.b) ** 2 < 1 / (MID * MID)
  let last: Hole[] = []
  /** 上一個開口看得到船到第幾點 */
  let seen = a
  for (let n = 0, k = a; n < 200; n++) {
    const h = (m: number): number => hash2(a + 17 * n, m, seed)
    // 開口放在第 m 點。船身看起來的中間比路線高一點（指揮塔）
    const at = (m: number): Hole[] =>
      opening((u) => {
        const v = Math.max(a, Math.min(b - 1, m + u / STEP))
        const p = P[Math.floor(v)]
        const q = P[Math.min(b - 1, Math.floor(v) + 1)]
        const f = v - Math.floor(v)
        return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f + 1.5 }
      }, Math.abs(P[m].ty) > 0.7, seed + 131 * n + a)
    // 放在第 m 點的話，從第幾點開始看得到船
    const from = (os: Hole[], m: number): number => {
      let v = m
      while (v > a && os.some((o) => inside(o, v - 1))) v--
      return v
    }
    let now = at(Math.min(k, b - 1))
    // 冰柱多厚：邊緣還會再融掉幾公尺，太薄的話整根不見，一整排洞連成一片。只有前後都是單獨一個洞的時候才讓它們連在一起
    const gap = h(0) < 0.3 && last.length === 1 && now.length === 1 ? -3 : 7 + 9 * h(1) * h(1)
    if (n === 0) {
      // 第一個：前面留一段冰
      k = Math.min(b - 1, a + Math.ceil((Math.abs(gap) + 0.8 * now[0].a) / (MID * STEP)))
      now = at(k)
    } else {
      const thin = (m: number): number => (gap > 0 ? gap * (1 - 0.4 * Math.abs(P[m].ty)) : gap)
      while (k < b && from(now, k) - seen < BLIND && now.some((o) => last.some((q) => apart(o, q) < thin(k)))) if (++k < b) now = at(k)
      if (k >= b) {
        // 剩下的不夠再開一個：還有一段路的話，洞開在冰的盡頭（出口），不然船在最後一段會整艘被蓋住
        if ((b - seen) * STEP > 10) out.push(...at(b - 1))
        return
      }
    }
    out.push(...now)
    last = now
    seen = k
    while (seen + 1 < b && now.some((o) => inside(o, seen + 1))) seen++
  }
}

/** 在第 k 層（0 前層、1 後層；S 是它的視差）挖一個半寬 a、半高 b 的拱洞 */
function carve(m: WallMap, k: number, S: number, o: Hole, a: number, b: number): void {
  const co = Math.cos(o.rot)
  const si = Math.sin(o.rot)
  const w = a * 1.15 + CAP
  const v = b + CAP
  const rx = (w * co + v * Math.abs(si)) / S
  const ry = (v * co + w * Math.abs(si)) / S
  const i0 = Math.max(0, Math.ceil((o.x - rx - m.x0) / m.h))
  const i1 = Math.min(m.nx - 1, Math.floor((o.x + rx - m.x0) / m.h))
  const j0 = Math.max(0, Math.ceil((o.y - ry - m.y0) / m.h))
  const j1 = Math.min(m.ny - 1, Math.floor((o.y + ry - m.y0) / m.h))
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const X = (m.x0 + i * m.h - o.x) * S
      const Y = (m.y0 + j * m.h - o.y) * S
      const e = arch(X * co + Y * si, Y * co - X * si, a, b, o.seed + k)
      const at = 2 * (j * m.nx + i) + k
      const d = m.d[at]
      // 靠近的兩個洞慢慢接在一起
      const t = Math.max(0, MELT - Math.abs(d - e)) / MELT
      m.d[at] = Math.max(-CAP, Math.min(d, e) - 0.25 * MELT * t * t)
    }
  }
}

// ── 每一格畫面 ──────────────────────────────────────────────────────
/**
 * 每一格開始算一次：畫面附近有沒有冰牆，畫面的座標怎麼換成格子（wallG）、花紋（wallT）的座標。
 * 視差：畫面上 x 的地方看到的是「鏡頭 + (x - 鏡頭) ÷ 視差」那裡的冰（離鏡頭近的東西看起來比較大、動得比較快）
 */
export function wallFrame(E: EnvFrame, plan: LevelPlan, camX: number, camY: number, x0: number, x1: number, yb: number, yt: number): void {
  const m = wallMap(plan)
  E.wall = m
  E.walled = false
  if (!m) return
  const G = E.wallG
  const T = E.wallT
  for (let k = 0; k < 2; k++) {
    const S = k ? WALL.PB : WALL.PF
    const Q = k ? WALL.QB : WALL.QF
    G[3 * k] = (camX * (1 - 1 / S) + x0 / S - m.x0) / m.h
    G[3 * k + 1] = (camY * (1 - 1 / S) - m.y0) / m.h
    G[3 * k + 2] = 1 / (S * m.h)
    T[2 * k] = mod((x0 - camX * (1 - S)) / Q, SHEET_N)
    T[2 * k + 1] = mod((-camY * (1 - S)) / Q, SHEET_N)
  }
  // 水光、冰柱照層的座標算（花紋的座標取過餘數，繞一圈會跳，不能用）；冰柱第幾根先拆成整數、小數（GPU 的 float 才夠準）
  const c = (x0 - camX * (1 - WALL.PB)) / ICICLE.P
  E.wallX[0] = x0 - camX * (1 - WALL.PF)
  E.wallX[1] = Math.floor(c)
  E.wallX[2] = c - Math.floor(c)
  // 畫面裡（四周多看一點）有沒有冰：隔幾格看一個就好
  const i1 = Math.min(m.nx - 1, Math.ceil(G[0] + (x1 - x0) * G[2]) + 4)
  const j1 = Math.min(m.ny - 1, Math.ceil(G[1] + yt * G[2]) + 4)
  for (let j = Math.max(0, Math.floor(G[1] + yb * G[2]) - 4); j <= j1 && !E.walled; j += 3) {
    for (let i = Math.max(0, Math.floor(G[0]) - 4); i <= i1; i += 3) {
      if (m.d[2 * (j * m.nx + i) + 1] > -4) {
        E.walled = true
        break
      }
    }
  }
}

/** 畫面左邊往右 px 公尺、高度 y 的地方，第 k 層離洞緣幾公尺（四個角內插；格子外面沒有冰） */
export function wallAt(E: EnvFrame, k: number, px: number, y: number): number {
  const m = E.wall!
  const G = E.wallG
  const u = G[3 * k] + px * G[3 * k + 2]
  const v = G[3 * k + 1] + y * G[3 * k + 2]
  const i = Math.floor(u)
  const j = Math.floor(v)
  if (i < 0 || j < 0 || i >= m.nx - 1 || j >= m.ny - 1) return -CAP
  const at = 2 * (j * m.nx + i) + k
  const d = m.d
  const p = d[at] + (d[at + 2] - d[at]) * (u - i)
  const n = at + 2 * m.nx
  const q = d[n] + (d[n + 2] - d[n]) * (u - i)
  return p + (q - p) * (v - j)
}

/** wallCells 用：每一欄在格子的第幾格、離那一格多少（前層、後層用同一份，輪流填） */
let cellI = new Int32Array(0)
let cellU = new Float64Array(0)

/**
 * 整個畫面每一格的 wallAt（格子中心；px = (i + 0.5) × cw、y = y0 - (j + 0.5) × ch，cw、ch 是 2、4 個取樣點）：
 * 第幾格、離多少，同一欄、同一列都一樣，先算好。算出來跟 wallAt 一模一樣
 */
export function wallCells(E: EnvFrame, W: number, H: number, mps: number, y0: number, F: Float32Array, B: Float32Array): void {
  const m = E.wall!
  const { nx, ny, d } = m
  const G = E.wallG
  if (cellI.length < W) {
    cellI = new Int32Array(W)
    cellU = new Float64Array(W)
  }
  for (let k = 0; k < 2; k++) {
    const out = k ? B : F
    for (let i = 0; i < W; i++) {
      const u = G[3 * k] + (i + 0.5) * SX * mps * G[3 * k + 2]
      const c = Math.floor(u)
      cellI[i] = c < 0 || c >= nx - 1 ? -1 : c
      cellU[i] = u - c
    }
    for (let j = 0, q = 0; j < H; j++) {
      const v = G[3 * k + 1] + (y0 - (j + 0.5) * SY * mps) * G[3 * k + 2]
      const b = Math.floor(v)
      if (b < 0 || b >= ny - 1) {
        out.fill(-CAP, q, q + W)
        q += W
        continue
      }
      const fv = v - b
      const r0 = 2 * b * nx + k
      for (let i = 0; i < W; i++, q++) {
        const c = cellI[i]
        if (c < 0) {
          out[q] = -CAP
          continue
        }
        const at = r0 + 2 * c
        const n = at + 2 * nx
        const fu = cellU[i]
        const p = d[at] + (d[at + 2] - d[at]) * fu
        const r = d[n] + (d[n + 2] - d[n]) * fu
        out[q] = p + (r - p) * fv
      }
    }
  }
}

/**
 * 冰擋得住後面的東西幾成（乘在 FA、BA 上），查表：聲納看到的（聲波穿得過去）、自己會發光的（危險、目標、船上的燈）擋得少
 */
export const ICE_THRU = new Float32Array(64).fill(1)
for (const m of [MAT.RING, MAT.WAKE, MAT.ECHO, MAT.ECHO_HOT, MAT.BLIP, MAT.CLIFF, MAT.BEACON, MAT.LOOT, MAT.LUME, MAT.ZAP]) ICE_THRU[m] = 0.35
for (const m of [MAT.BRINE, MAT.PORT, MAT.LAMP, MAT.NAV_G, MAT.NAV_R, MAT.STROBE, MAT.GLASS]) ICE_THRU[m] = 0.5

/** 一個取樣點疊上冰：冰多亮 v、擋住後面多少 op、材質 m */
function ice(f: Field, k: number, v: number, op: number, m: number, vig: number): void {
  const { sv, sm } = f
  const thru = ICE_THRU[sm[k]]
  let w = sv[k]
  if (f.so[k] === OBJ.SUB) {
    // 冰後面的船：一個淡藍色的影子，燈還是原來的顏色
    w *= 1 - op * thru * WALL.SUB
    v *= WALL.SUBV * vig
    if (v > w) sm[k] = m
    else if (thru === 1 && op > 0) sm[k] = MAT.ICE
  } else {
    w *= 1 - op * thru
    v *= vig
    if (v > w) sm[k] = m
  }
  sv[k] = w + v
}

/** 這一列的 4 排取樣點：在花紋表的第幾列（前層、後層）、離格子中心多高 */
const rowF = new Int32Array(SY)
const rowB = new Int32Array(SY)
const rowY = new Float64Array(SY)
/** 每一欄取樣點在花紋表的第幾欄（前層、後層；已經乘 4）；整個畫面每一列都一樣，畫面動了（colKey 變了）才重算 */
let colF = new Int32Array(0)
let colB = new Int32Array(0)
const colKey = new Float64Array(3)

function wallCols(E: EnvFrame, SW: number): void {
  const G = E.wallT
  const mps = E.mps
  if (colF.length === SW && colKey[0] === G[0] && colKey[1] === G[2] && colKey[2] === mps) return
  if (colF.length !== SW) {
    colF = new Int32Array(SW)
    colB = new Int32Array(SW)
  }
  colKey[0] = G[0]
  colKey[1] = G[2]
  colKey[2] = mps
  for (let c = 0; c < SW; c++) {
    const sx = c % SX
    const x = (c - sx + SX / 2) * mps + (sx + 0.5 - SX / 2) * mps
    colF[c] = 4 * (Math.floor(G[0] + x / WALL.QF) & SHEET_M)
    colB[c] = 4 * (Math.floor(G[2] + x / WALL.QB) & SHEET_M)
  }
}

/**
 * 把冰牆疊到第 j 列的取樣點上（整列一起算：高度、花紋的第幾列整列都一樣）。
 * F、B：每一格中心離前層、後層的洞緣幾公尺（wallAt；斜率照左右、上下鄰居算）；lamp：每一格的探照燈（從後面照過來）；vig：每一格畫面四周的暗
 */
export function wallOver(E: EnvFrame, f: Field, j: number, F: Float32Array, B: Float32Array, lamp: Float32Array, vig: Float32Array): void {
  const { W, H, SW, so, sv, sm } = f
  const mps = E.mps
  const tab = iceTable()
  wallCols(E, SW)
  // 迴圈裡每個取樣點都要用：先拿出來（每次都從 WALL 讀的話慢不少）
  const {
    B0, B1, BA, BE, BEDGE, F0, F1, FA0, FA1, FE, FEDGE, FROSTB, FROSTF, HALO, HALO_R, LAMP, QB, QF, RIMB, RIMF, SHADE, SHADE_R,
    WHITE,
  } = WALL
  const G = E.wallT
  const yc = E.wallY - (j * SY + SY / 2) * mps
  for (let sy = 0; sy < SY; sy++) {
    const oy = (SY / 2 - 0.5 - sy) * mps
    rowY[sy] = oy
    rowF[sy] = 4 * (Math.floor(G[1] + (yc + oy) / QF) & SHEET_M) * SHEET_N
    rowB[sy] = 4 * (Math.floor(G[3] + (yc + oy) / QB) & SHEET_M) * SHEET_N
  }
  // 水光：冰面、霜慢慢晃的明暗
  const wave = 1.7 * Math.sin(yc * 0.12 + E.t * 0.31) + E.t * 0.45
  // 洞緣的亮線多寬：取樣點粗的話至少看得到
  const lw = Math.max(0.34, 1.3 * mps)
  const up = j > 0 ? W : 0
  const dn = j < H - 1 ? W : 0
  const ky = W / ((up + dn) * SY * mps)
  for (let i = 0, q = j * W; i < W; i++, q++) {
    const df = F[q]
    const db = B[q]
    // 在洞裡，離洞緣很遠：看得清清楚楚
    if (df < -3 && db < -5.5) continue
    const l = i > 0 ? q - 1 : q
    const r = i < W - 1 ? q + 1 : q
    const kx = 1 / ((r - l) * SX * mps)
    const fx = (F[r] - F[l]) * kx
    const fy = (F[q - up] - F[q + dn]) * ky
    const xc = (i * SX + SX / 2) * mps
    const lum = 1 + 0.14 * Math.sin((E.wallX[0] + xc) * 0.19 + wave)
    // 前層後面是後層的洞（通道）的話暗一點：隔著冰隱約看得出通道
    const front = lum * (0.78 + 0.22 * clamp01(0.5 + 0.25 * db))
    const glow = lamp[q] * LAMP
    const vg = vig[q]
    const k0 = j * SY * SW + i * SX
    const slack = (Math.abs(fx) * (SX / 2) + Math.abs(fy) * (SY / 2)) * mps
    if (df - slack > FE) {
      // 整格都在前層裡面（畫面上大部分是這種）：沒有洞緣要畫，公式跟下面一樣，只是少了 e、rim
      const base = F0 * front + glow * 0.35
      const gain = (F1 * front + glow * 0.65) / 255
      const frost = (FROSTF * lum) / 255
      for (let sy = 0; sy < SY; sy++) {
        for (let sx = 0, k = k0 + sy * SW; sx < SX; sx++, k++) {
          const at = rowF[sy] + colF[i * SX + sx]
          const tn = tab[at]
          const fr = tab[at + 1]
          const v = base + gain * tn + frost * fr
          const m = v > WHITE ? MAT.ICE : fr > 63 || tn > 153 ? MAT.ICE_FG : MAT.ICE_DEEP
          if (so[k] === OBJ.SUB) {
            ice(f, k, v, FA1, m, vg)
            continue
          }
          // 跟 ice() 一樣（不是船的那一半），直接寫在這裡比較快
          const w = sv[k] * (1 - FA1 * ICE_THRU[sm[k]])
          const vv = v * vg
          if (vv > w) sm[k] = m
          sv[k] = w + vv
        }
      }
      f.glyph[q] = 0
      continue
    }
    const bx = (B[r] - B[l]) * kx
    const by = (B[q - up] - B[q + dn]) * ky
    if (df + slack <= 0 && db - (Math.abs(bx) * (SX / 2) + Math.abs(by) * (SY / 2)) * mps > Math.max(BE, lw)) {
      // 整格都看到後層的裡面（第二多的一種）：沒有洞緣、亮線，只剩花紋和前層落下來的影子
      const dark = df + slack > -SHADE_R
      for (let sy = 0; sy < SY; sy++) {
        for (let sx = 0, k = k0 + sy * SW; sx < SX; sx++, k++) {
          const at = rowB[sy] + colB[i * SX + sx]
          const tn = tab[at + 2] / 255
          let v = (B0 + B1 * tn) * lum
          if (dark) {
            const a = df + fx * ((sx + 0.5 - SX / 2) * mps) + fy * rowY[sy]
            const s = a > -SHADE_R ? 1 + a / SHADE_R : 0
            v *= 1 - SHADE * s * s
          }
          v = v + glow * (0.4 + 0.6 * tn) + FROSTB * (tab[at + 3] / 255) * lum
          ice(f, k, v, BA, v > WHITE ? MAT.ICE : MAT.ICE_SEA, vg)
        }
      }
      f.glyph[q] = 0
      continue
    }
    const fg = Math.sqrt(fx * fx + fy * fy) + 1e-6
    const bg = Math.sqrt(bx * bx + by * by) + 1e-6
    // 洞緣這一邊多亮：朝上（窗台）、朝左的邊照得到光，洞頂那一邊暗
    const upF = 0.3 + 0.7 * clamp01(0.5 - (0.45 * fy - 0.25 * fx) / fg)
    const upB = 0.3 + 0.7 * clamp01(0.5 - (0.45 * by - 0.25 * bx) / bg)
    const hang = by > 0 ? sst(0.35, 0.8, by / bg) : 0
    let covered = 0
    for (let sy = 0; sy < SY; sy++) {
      const oy = rowY[sy]
      for (let sx = 0; sx < SX; sx++) {
        const k = k0 + sy * SW + sx
        const ox = (sx + 0.5 - SX / 2) * mps
        const a = df + fx * ox + fy * oy
        let v = 0
        let op = 0
        let m: number = MAT.ICE_DEEP
        if (a > 0) {
          const at = rowF[sy] + colF[i * SX + sx]
          const tn = tab[at] / 255
          const fr = tab[at + 1] / 255
          const e = a < FE ? (1 - a / FE) * (1 - a / FE) : 0
          const rim = Math.max(0, 1 - a / lw)
          v = (F0 + F1 * tn) * front + FEDGE * e + RIMF * rim * upF + glow * (0.35 + 0.65 * tn) + FROSTF * fr * lum
          op = FA1 + (FA0 - FA1) * e
          m = v > WHITE ? MAT.ICE : rim > 0 || fr > 0.25 || tn > 0.6 ? MAT.ICE_FG : MAT.ICE_DEEP
        } else {
          const b = db + bx * ox + by * oy
          let tip = -1
          if (b <= 0 && hang > 0 && b > -5) {
            // 冰柱：從洞頂往下垂，越往下越細
            const X = E.wallX[2] + (xc + ox) / ICICLE.P
            const n = Math.floor(X)
            const c = E.wallX[1] + n
            if (hash1(c, ICICLE.SEED) < ICICLE.ON) {
              const h = hash1(c, ICICLE.SEED + 1)
              const z = -b / (bg * (ICICLE.L0 + ICICLE.L1 * h * h) * hang)
              if (z < 1 && Math.abs(X - n - 0.5 - 0.4 * (hash1(c, ICICLE.SEED + 2) - 0.5)) * ICICLE.P < Math.max(0.5 * mps, ICICLE.W * (1 - z))) tip = z
            }
          }
          if (tip >= 0) {
            v = 0.34 + 0.3 * (1 - tip) + glow
            op = BA
            m = MAT.ICE
          } else if (b > 0) {
            const at = rowB[sy] + colB[i * SX + sx]
            const tn = tab[at + 2] / 255
            const fr = tab[at + 3] / 255
            const e = b < BE ? (1 - b / BE) * (1 - b / BE) : 0
            const rim = Math.max(0, 1 - b / lw)
            const s = a > -SHADE_R ? 1 + a / SHADE_R : 0
            v = ((B0 + B1 * tn) * lum + BEDGE * e) * (1 - SHADE * s * s) + RIMB * rim * upB + glow * (0.4 + 0.6 * tn) + FROSTB * fr * lum
            op = BA
            m = v > WHITE ? MAT.ICE : MAT.ICE_SEA
          } else {
            // 洞裡：靠近洞緣的海水被冰照亮一點
            if (so[k] !== OBJ.WATER || b < -HALO_R) continue
            v = HALO * (1 + b / HALO_R) * (1 + b / HALO_R)
            m = MAT.ICE_SEA
          }
        }
        if (op > 0) covered++
        ice(f, k, v, op, m, vg)
      }
    }
    // 冰後面的小東西（魚、氣泡）不要另外畫成一個字
    if (covered > (SX * SY) / 2) f.glyph[q] = 0
  }
}
