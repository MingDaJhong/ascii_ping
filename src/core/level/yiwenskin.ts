/**
 * 異文長什麼樣子、怎麼畫。牠在做什麼在 yiwen.ts、talk.ts：每一步把樣子寫進 Look，這裡只看 Look。
 * GPU 版在 platform/gpu/glsl.ts（ALIEN_QUAD、ALIEN_AT、CELL_FRAG 的 runes），公式照抄這裡，改了要一起改。
 *
 * 身體是 24 胞體：四維才有的正多胞體（24 個頂點、96 條邊），一直往四個方向翻轉，投影到畫面上就是看不懂的幾何。
 * 頂點有兩個座標不是 0，照是哪兩個分成三組（0 1｜2 3、0 2｜1 3、0 3｜1 2），邊只連不同組的：所以邊剛好分成三份，一份 32 條。
 * 一件遺物就是牠身上缺的一份：還沒拿回來的那一份細細的、斷斷續續，交給牠就亮起來（part）。
 *
 * 牠附近的畫面是壞的：一條一條往旁邊錯開、閃火花，字全部換成外星字（SKIN.RUNES，hifi.ts 的 paintAlt）；
 * 聲納掃過去沒有回波（牠把聲音吃掉）。原本的畫質沒有外星字，一樣用 ASCII 的字。
 * 牠的激光也是外星字組成的。遺物是人看得懂的東西（要認得出是哪個字）：照一般的字畫
 */
import { type Field, OBJ, SKIN, SX, SY } from '../field'
import { MAT } from '../grid'
import { GLYPH_INDEX, GLYPHS } from '../hifi'
import { hash2, smoothstep, VNoise, vnoise2 } from '../noise'
import type { World } from '../world'

// ── 字 ─────────────────────────────────────────────────────────────
/** 會用到的外星字：hifi.ts 的第 RUNE0 個開始，RUNE_N 個（主幹 8 種 × 小東西 5 種） */
export const RUNE0 = 10
export const RUNE_N = 40
/** 一個字的小圖多大（照取樣點查） */
export const LW = 48
export const LH = 96
const letters = new Map<number, Uint8Array>()
/** 異文的第 n 個字的小圖：2 = 筆畫、1 = 筆畫旁邊一圈（塗黑，疊在亮的邊上字才看得清楚）、0 = 外面 */
export function letterOf(n: number): Uint8Array {
  const had = letters.get(n)
  if (had) return had
  const { polys = [], dots = [] } = GLYPHS[GLYPH_INDEX.get(`rune${n}`)!].proc!
  const m = new Uint8Array(LW * LH)
  const inside = (p: number[], x: number, y: number): boolean => {
    let s = 0
    for (let k = 0; k < p.length; k += 2) {
      const a = (k + 2) % p.length
      const c = (p[a] - p[k]) * (y - p[k + 1]) - (p[a + 1] - p[k + 1]) * (x - p[k])
      if (c !== 0 && s !== 0 && c > 0 !== s > 0) return false
      if (c !== 0) s = c
    }
    return true
  }
  const RIM = 4
  for (let j = 0; j < LH; j++) {
    for (let i = 0; i < LW; i++) {
      const x = (i + 0.5) / LW
      const y = (j + 0.5) / LH
      // 圓點的半徑以格寬為單位，格子高是寬的兩倍
      if (!polys.some((p) => inside(p, x, y)) && !dots.some(([cx, cy, r]) => Math.hypot(x - cx, 2 * (y - cy)) < r * 1.25)) continue
      for (let b = -RIM; b <= RIM; b++) {
        for (let a = -RIM; a <= RIM; a++) {
          const u = i + a
          const v = j + b
          if (u >= 0 && u < LW && v >= 0 && v < LH && a * a + b * b <= RIM * RIM) m[v * LW + u] = Math.max(m[v * LW + u], a === 0 && b === 0 ? 2 : 1)
        }
      }
    }
  }
  letters.set(n, m)
  return m
}

/** GPU 版：一個字在貼圖裡佔幾個像素。一格 2 位元，一個 float 放 12 格（float 剛好放得下 24 位元），一個像素 4 個 float */
export const RUNE_TEX = (LW * LH) / 12 / 4
/** 貼圖一列放幾個字 */
export const RUNE_ROW = 10
export function packRune(n: number, out: Float32Array): void {
  const m = letterOf(n)
  for (let k = 0; k < RUNE_TEX * 4; k++) {
    let v = 0
    for (let b = 11; b >= 0; b--) v = v * 4 + m[k * 12 + b]
    out[k] = v
  }
}

// ── 身體 ───────────────────────────────────────────────────────────
export const NV = 24
export const NE = 96
/** 邊分成幾份（= 幾件遺物） */
export const PARTS = 3
/** 24 個頂點（四維座標，每個四個數字）、每一條邊連哪兩個頂點、是哪一份 */
const V4 = new Float64Array(NV * 4)
const EA = new Uint8Array(NE)
const EB = new Uint8Array(NE)
const EP = new Uint8Array(NE)
{
  const group: number[] = []
  for (let a = 0; a < 4; a++) for (let c = a + 1; c < 4; c++) for (const p of [-1, 1]) for (const q of [-1, 1]) {
    const n = group.length
    V4[4 * n + a] = p
    V4[4 * n + c] = q
    group.push(a === 0 ? c - 1 : 5 - a - c)
  }
  let e = 0
  for (let i = 0; i < NV; i++) {
    for (let j = i + 1; j < NV; j++) {
      let d = 0
      for (let q = 0; q < 4; q++) d += (V4[4 * i + q] - V4[4 * j + q]) ** 2
      if (Math.abs(d - 2) > 1e-6) continue
      EA[e] = i
      EB[e] = j
      EP[e++] = PARTS - group[i] - group[j]
    }
  }
}

/** 身體中間的大字、插在地上的遺物多寬（公尺，高是兩倍） */
export const LETTER_W = 11
export const RELIC_W = 3
/** 壞掉的畫面：半徑多大（公尺，一起一伏）、一秒換幾次：不到三次（大片地閃更快的話對光敏感的人會不舒服） */
const TEAR = 21
const TEAR_WAVE = 1.5
export const CHURN = 2.5
/** 身體最遠到哪裡（公尺；看畫面裡有沒有牠用） */
const BODY_R = 25
/** 念力那一圈：船的左右、上下幾公尺 */
export const RING_X = 25
export const RING_Y = 12
/** 缺的那一份：一條邊斷成幾截 */
export const DASH = 5

/** 一個字：在哪裡（中心）、哪一個字（-1 = 沒有）、被探照燈照到多亮（倍）、自己多亮 */
export interface RuneLook {
  x: number
  y: number
  rune: number
  a: number
  g: number
}

/** 牠現在的樣子（yiwen.ts、talk.ts 每一步寫；CPU、GPU 兩個版本都照這個畫） */
export class Look {
  /** 身體中間在哪裡、出現了幾成（0 = 不在；換地方的時候淡出、淡入） */
  x = 0
  y = 0
  on = 1
  /** 身體多亮（0～1）、三份邊各補好幾成 */
  lit = 0.2
  readonly part = new Float64Array(PARTS).fill(1)
  /** 身體中間浮出哪個字（-1 = 沒有）、多亮 */
  rune = -1
  runeK = 0
  /** 念力抓船抓多緊（0～1）、船（身體中間）在哪裡 */
  grip = 0
  gx = 0
  gy = 0
  /** 遺物 */
  readonly relics: RuneLook[] = Array.from({ length: PARTS }, () => ({ x: 0, y: 0, rune: -1, a: 0, g: 0 }))
  /** 激光：多亮、一半多寬（公尺）、從哪裡到哪裡 */
  readonly beam = { k: 0, w: 1, x0: 0, y0: 0, x1: 0, y1: 0 }

  // 這一刻的形狀（pose 算）：頂點離身體中間幾公尺、多近（大的近）；邊從遠到近
  readonly vx = new Float64Array(NV)
  readonly vy = new Float64Array(NV)
  readonly vz = new Float64Array(NV)
  readonly order = Uint8Array.from({ length: NE }, (_, k) => k)
  private readonly far = new Float64Array(NE)
  private at = NaN

  /** 算 t 秒的時候身體轉到哪裡。同一刻只算一次：CPU、GPU 兩版畫同一格的時候，一樣遠的邊誰先誰後才會一樣 */
  pose(t: number): void {
    if (t === this.at) return
    this.at = t
    const { vx, vy, vz, order, far } = this
    const c03 = Math.cos(t * 0.27)
    const s03 = Math.sin(t * 0.27)
    const c12 = Math.cos(t * 0.19)
    const s12 = Math.sin(t * 0.19)
    const c01 = Math.cos(t * 0.11)
    const s01 = Math.sin(t * 0.11)
    const c23 = Math.cos(t * 0.23)
    const s23 = Math.sin(t * 0.23)
    for (let k = 0; k < NV; k++) {
      let a = V4[4 * k]
      let b = V4[4 * k + 1]
      let c = V4[4 * k + 2]
      let d = V4[4 * k + 3]
      let p = a * c03 - d * s03
      d = a * s03 + d * c03
      a = p
      p = b * c12 - c * s12
      c = b * s12 + c * c12
      b = p
      p = a * c01 - b * s01
      b = a * s01 + b * c01
      a = p
      p = c * c23 - d * s23
      d = c * s23 + d * c23
      c = p
      // 四維 → 三維 → 畫面，兩次透視：近的大
      const w4 = 2.1 / (2.6 - d)
      const w3 = 3.4 / (4 - c * w4)
      vx[k] = 13 * a * w4 * w3
      vy[k] = 13 * b * w4 * w3
      vz[k] = w4 * w3
    }
    for (let k = 0; k < NE; k++) far[k] = vz[EA[k]] + vz[EB[k]]
    // 上一格的順序差不多就是對的：插入排序幾乎不用搬
    for (let n = 1; n < NE; n++) {
      const e = order[n]
      const z = far[e]
      let m = n - 1
      while (m >= 0 && far[order[m]] > z) {
        order[m + 1] = order[m]
        m--
      }
      order[m + 1] = e
    }
  }
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

/** 畫面裡看得到的異文（身體、念力、遺物、激光有一個在畫面裡就算）；沒有是 null。y1 是上面 */
export function yiwenIn(w: World, x0: number, x1: number, y0: number, y1: number): Look | null {
  const L = w.alien?.look
  if (!L) return null
  const hit = (xa: number, xb: number, ya: number, yb: number): boolean => xb > x0 && xa < x1 && yb > y0 && ya < y1
  if (L.on > 0.02 && hit(L.x - BODY_R, L.x + BODY_R, L.y - BODY_R, L.y + BODY_R)) return L
  if (L.grip > 0.02 && hit(L.gx - RING_X, L.gx + RING_X, L.gy - RING_Y, L.gy + RING_Y)) return L
  const b = L.beam
  if (b.k > 0.02 && hit(Math.min(b.x0, b.x1) - 9, Math.max(b.x0, b.x1) + 9, Math.min(b.y0, b.y1) - 9, Math.max(b.y0, b.y1) + 9)) return L
  for (let k = 0; k < PARTS; k++) {
    const r = L.relics[k]
    if (r.rune >= 0 && hit(r.x - RELIC_W, r.x + RELIC_W, r.y - RELIC_W, r.y + RELIC_W)) return L
  }
  return null
}

/** 牠自己發的光有多亮：探照燈開著的時候眼睛適應了亮光，看起來比較暗 */
export function yiwenLum(w: World): number {
  return 0.42 + 0.58 * smoothstep(0, 1, w.lampOn ? 0 : Math.max(w.dark, 0.35))
}

/** 一條邊的樣子（CPU、GPU 都照這個）：多粗、被燈照到多亮、自己多亮、什麼顏色、補好幾成 */
const ed = { r: 0, a: 0, g: 0, m: 0, p: 0 }
function edgeLook(L: Look, k: number, lum: number, t: number, mps: number): void {
  const z = clamp01(((L.vz[EA[k]] + L.vz[EB[k]]) / 2 - 0.5) / 1.2)
  const p = (ed.p = clamp01(L.part[EP[k]]))
  ed.r = Math.max((0.2 + 0.55 * z) * (0.55 + 0.45 * p), 0.55 * mps)
  ed.a = (0.2 + 0.6 * z) * (0.3 + 0.7 * p) * L.on
  ed.g = (0.5 + 0.8 * z) * (0.7 + 0.3 * Math.sin(t * 3 + k * 0.7)) * L.lit * (0.25 + 0.75 * p) * L.on * lum
  ed.m = z > 0.42 ? MAT.ZAP : MAT.PLASMA
}
/** 頂點多大、多亮 */
const vertR = (z: number, mps: number): number => Math.max(0.35 + 0.8 * z, 0.6 * mps)
const vertG = (L: Look, z: number, lum: number): number => (0.35 + 0.85 * z) * (0.3 + 0.7 * L.lit) * L.on * lum
const near = (z: number): number => clamp01((z - 0.5) / 1.2)
/** 還沒完全出現的時候縮在一起 */
const spread = (L: Look): number => 0.35 + 0.65 * L.on
/** 這麼粗的取樣點畫不出遺物的筆畫（比筆畫還寬）：旁邊那一圈也一起亮 */
const COARSE = 0.12 * RELIC_W

// ── GPU 版的資料 ───────────────────────────────────────────────────
/** 邊補好幾成放在小數的部分：1 存成多少（不能是 1，會進位） */
export const PART_Q = 0.499
/** u_data 裡從哪裡開始（像素）：標頭、念力、激光、字、頂點、邊；一共幾個 */
export const YW_AT = { HEAD: 0, RING: 2, BEAM: 3, RUNE: 5, VERT: 13, EDGE: 13 + NV }
export const YW_TEX = YW_AT.EDGE + 2 * NE

/** 寫進 d（從第 at 個像素開始，一個像素四個數字）。x 一律是離畫面左邊（x0）幾公尺；不畫的亮度寫 0 */
export function packYiwen(L: Look, lum: number, t: number, mps: number, x0: number, d: Float32Array, at: number): void {
  L.pose(t)
  const s = spread(L)
  const put = (o: number, a: number, b: number, c: number, e: number): void => {
    const q = 4 * (at + o)
    d[q] = a
    d[q + 1] = b
    d[q + 2] = c
    d[q + 3] = e
  }
  put(0, L.x - x0, L.y, (TEAR + TEAR_WAVE * Math.sin(t * 0.9)) * L.on, Math.floor(t * CHURN))
  put(1, lum, t * 1.4, t * 0.35, L.on)
  put(YW_AT.RING, L.gx - x0, L.gy, L.grip, t * 0.9)
  const b = L.beam
  put(YW_AT.BEAM, b.x0 - x0, b.y0, b.x1 - x0, b.y1)
  put(YW_AT.BEAM + 1, b.k, b.w, flow(t), beamR(b))
  put(YW_AT.RUNE, L.x - x0, L.y, LETTER_W, L.rune < 0 ? -1 : L.rune - RUNE0)
  put(YW_AT.RUNE + 1, 0, 1.5 * L.runeK * L.on * lum, OBJ.ALIEN, 0)
  for (let k = 0; k < PARTS; k++) {
    const r = L.relics[k]
    put(YW_AT.RUNE + 2 + 2 * k, r.x - x0, r.y, RELIC_W, r.rune < 0 ? -1 : r.rune - RUNE0)
    put(YW_AT.RUNE + 3 + 2 * k, r.a, r.g, OBJ.BOMB, mps > COARSE ? 1 : 0)
  }
  for (let k = 0; k < NV; k++) {
    const z = near(L.vz[k])
    put(YW_AT.VERT + k, L.x - x0 + s * L.vx[k], L.y + s * L.vy[k], vertR(z, mps), vertG(L, z, lum))
  }
  for (let n = 0; n < NE; n++) {
    const k = L.order[n]
    edgeLook(L, k, lum, t, mps)
    put(YW_AT.EDGE + 2 * k, L.x - x0 + s * L.vx[EA[k]], L.y + s * L.vy[EA[k]], L.x - x0 + s * L.vx[EB[k]], L.y + s * L.vy[EB[k]])
    // 顏色、第幾遠、補好幾成擠在一個數字裡：整數是 顏色 + 64 × 第幾遠，小數是補好幾成的一半
    put(YW_AT.EDGE + 2 * k + 1, ed.r, ed.a, ed.g, ed.m + 64 * n + PART_Q * ed.p)
  }
}
/** 激光往前流動到哪裡（先在這裡收成小的數字：GPU 的 float 大了會不準） */
const flow = (t: number): number => (t * 11) % 4096

// ── CPU 版 ─────────────────────────────────────────────────────────
export class YiwenSkin {
  private f!: Field
  private beam!: Float32Array
  private x0 = 0
  private y0 = 0
  private mps = 1
  private readonly noise = new VNoise()
  /** 上一格有畫（Field.alt 要清掉） */
  private used = false

  /** fresh：Field.alt 這一格已經清過了（千眼先畫的話，eyeskin.ts） */
  draw(f: Field, w: World, x0: number, y0: number, mps: number, beam: Float32Array, fresh: boolean): void {
    const SH = f.H * SY
    const L = yiwenIn(w, x0, x0 + f.SW * mps, y0 - SH * mps, y0)
    if (this.used || L) {
      if (!f.alt || f.alt.length !== f.W * f.H) f.alt = new Uint8Array(f.W * f.H)
      else if (!fresh) f.alt.fill(0)
      this.used = L !== null
    }
    if (!L) return
    f.altT = w.t
    this.f = f
    this.beam = beam
    this.x0 = x0
    this.y0 = y0
    this.mps = mps
    const t = w.t
    const lum = yiwenLum(w)
    L.pose(t)
    if (L.grip > 0.02) this.ring(L, t, lum)
    if (L.on > 0.02) {
      this.tear(L, t, lum)
      this.edges(L, t, lum)
      this.verts(L, lum)
      if (L.rune >= 0) this.letter(L.x, L.y, LETTER_W, L.rune, 0, 1.5 * L.runeK * L.on * lum, OBJ.ALIEN, false)
    }
    for (let k = 0; k < PARTS; k++) {
      const r = L.relics[k]
      if (r.rune >= 0) this.letter(r.x, r.y, RELIC_W, r.rune, r.a, r.g, OBJ.BOMB, mps > COARSE)
    }
    const b = L.beam
    if (b.k > 0.02) this.shine(b, t)
    if (L.grip > 0.02) this.mark(L.gx - RING_X, L.gx + RING_X, L.gy - RING_Y, L.gy + RING_Y)
    if (L.on > 0.02) this.mark(L.x - BODY_R, L.x + BODY_R, L.y - BODY_R, L.y + BODY_R)
    if (b.k > 0.02) this.mark(Math.min(b.x0, b.x1) - 9, Math.max(b.x0, b.x1) + 9, Math.min(b.y0, b.y1) - 9, Math.max(b.y0, b.y1) + 9)
  }

  // 畫面上的哪幾欄、哪幾列（取樣點）
  private col(x: number): number {
    return Math.floor((x - this.x0) / this.mps)
  }
  private row(y: number): number {
    return Math.floor((this.y0 - y) / this.mps)
  }

  /** 一個取樣點：探照燈照到的 a（材質 m）、自己發的光 g（材質 gm），哪個亮就用哪個的顏色。船、岩石在牠前面 */
  private put(i: number, j: number, a: number, m: number, g: number, gm: number, o: number): void {
    const f = this.f
    const k = j * f.SW + i
    const s = f.so[k]
    if (s === OBJ.ROCK || s === OBJ.SUB) return
    const v = a > 0 ? a * Math.min(1.1, this.beam[((j / SY) | 0) * f.W + ((i / SX) | 0)] * 3.2) : 0
    f.sv[k] = v + g
    f.sm[k] = g > v ? gm : m
    f.so[k] = o
  }

  /** 念力：船的四周一圈淡淡的外星字在流動，抓得越緊越亮 */
  private ring(L: Look, t: number, lum: number): void {
    const { f, x0, y0, mps, noise } = this
    const i0 = Math.max(0, this.col(L.gx - RING_X))
    const i1 = Math.min(f.SW - 1, this.col(L.gx + RING_X))
    const j0 = Math.max(0, this.row(L.gy + RING_Y))
    const j1 = Math.min(f.H * SY - 1, this.row(L.gy - RING_Y))
    for (let j = j0; j <= j1; j++) {
      const dy = y0 - (j + 0.5) * mps - L.gy
      const v = dy / RING_Y
      for (let i = i0; i <= i1; i++) {
        const dx = x0 + (i + 0.5) * mps - L.gx
        const u = dx / RING_X
        const e = 1 - Math.abs(Math.sqrt(u * u + v * v) - 0.82) / 0.18
        if (e <= 0) continue
        const g = L.grip * e * (0.05 + 0.9 * Math.max(0, noise.at(dx * 0.3 - t * 0.9, dy * 0.45, 311) - 0.55))
        if (g < 0.03) continue
        this.put(i, j, 0, MAT.PLASMA, g * lum, MAT.PLASMA, OBJ.ALIEN)
      }
    }
  }

  /** 牠附近的畫面：一條一條往旁邊錯開，字換成看不懂的字，閃來閃去 */
  private tear(L: Look, t: number, lum: number): void {
    const { f, x0, y0, mps, noise } = this
    const R = (TEAR + TEAR_WAVE * Math.sin(t * 0.9)) * L.on
    const step = Math.floor(t * CHURN)
    const j0 = Math.max(0, this.row(L.y + R))
    const j1 = Math.min(f.H * SY - 1, this.row(L.y - R))
    const safe = 0.72 * R - 5
    for (let j = j0; j <= j1; j++) {
      const dy = y0 - (j + 0.5) * mps - L.y
      const w = R * R - dy * dy
      if (w <= 0) continue
      const half = Math.sqrt(w)
      // 這一列往旁邊錯開幾個取樣點（一次六列一起，大部分沒有）
      const h = hash2(Math.floor(dy / (6 * mps)), step, 104)
      const off = h > 0.8 ? (h - 0.9) * 60 * mps : 0
      const sy = Math.floor(dy / (4 * mps)) * 31 + step
      const ny = dy * 0.55 - t * 1.4
      let cell = NaN
      let spark = false
      const i0 = Math.max(0, this.col(L.x - half))
      const i1 = Math.min(f.SW - 1, this.col(L.x + half))
      for (let i = i0; i <= i1; i++) {
        const dx = x0 + (i + 0.5) * mps - L.x
        const d = Math.sqrt(dx * dx + dy * dy)
        let k = 1
        if (d > safe) {
          // 邊邊不是正圓：一坨一坨的
          const edge = R * (0.72 + 0.28 * vnoise2(Math.atan2(dy, dx) * 2.4 + 9, t * 0.35, 103))
          if (d > edge) continue
          k = Math.min(1, (edge - d) / 5)
        }
        const n = noise.at((dx + off) * 0.55, ny, 105)
        const c = Math.floor((dx + off) / (2 * mps))
        if (c !== cell) {
          cell = c
          spark = hash2(c, sy, 106) > 0.99
        }
        this.put(i, j, k * 0.05 * n, MAT.PLASMA, k * (0.09 * n * n * n + (spark ? 0.4 : 0) + (off !== 0 ? 0.05 : 0)) * lum,
          spark ? MAT.BEACON : off !== 0 ? MAT.LUME : MAT.PLASMA, OBJ.ALIEN)
      }
    }
  }

  /** 邊：遠的先畫，近的粗一點、亮一點。缺的那一份斷成一截一截 */
  private edges(L: Look, t: number, lum: number): void {
    const { f, x0, y0, mps } = this
    const SH = f.H * SY
    const s = spread(L)
    for (let n = 0; n < NE; n++) {
      const e = L.order[n]
      edgeLook(L, e, lum, t, mps)
      const { r, a, g, m, p } = ed
      const ax = L.x + s * L.vx[EA[e]]
      const ay = L.y + s * L.vy[EA[e]]
      const dx = L.x + s * L.vx[EB[e]] - ax
      const dy = L.y + s * L.vy[EB[e]] - ay
      const L2 = dx * dx + dy * dy || 1e-6
      const ph = e * 0.381
      // 斜的一長條：每一列只看線附近的那幾個取樣點
      const slope = Math.abs(dy) > 1e-3 ? dx / dy : 0
      const wide = Math.abs(dy) > 1e-3 ? (r * Math.sqrt(L2)) / Math.abs(dy) : Infinity
      const xa = Math.min(ax, ax + dx) - r
      const xb = Math.max(ax, ax + dx) + r
      const j0 = Math.max(0, this.row(Math.max(ay, ay + dy) + r))
      const j1 = Math.min(SH - 1, this.row(Math.min(ay, ay + dy) - r))
      for (let j = j0; j <= j1; j++) {
        const py = y0 - (j + 0.5) * mps - ay
        const mid = ax + py * slope
        const i0 = Math.max(0, this.col(Math.max(xa, mid - wide)))
        const i1 = Math.min(f.SW - 1, this.col(Math.min(xb, mid + wide)) + 1)
        for (let i = i0; i <= i1; i++) {
          const px = x0 + (i + 0.5) * mps - ax
          const h = clamp01((px * dx + py * dy) / L2)
          const ex = px - dx * h
          const ey = py - dy * h
          if (ex * ex + ey * ey >= r * r) continue
          if (p < 0.99) {
            const q = h * DASH + ph
            if (q - Math.floor(q) > 0.4 + 0.6 * p) continue
          }
          this.put(i, j, a, MAT.ZAP, g, m, OBJ.ALIEN)
        }
      }
    }
  }

  /** 頂點：一顆一顆的光 */
  private verts(L: Look, lum: number): void {
    const { f, x0, y0, mps } = this
    const s = spread(L)
    for (let k = 0; k < NV; k++) {
      const z = near(L.vz[k])
      const r = vertR(z, mps)
      const g = vertG(L, z, lum)
      const cx = L.x + s * L.vx[k]
      const cy = L.y + s * L.vy[k]
      const i0 = Math.max(0, this.col(cx - r))
      const i1 = Math.min(f.SW - 1, this.col(cx + r))
      const j0 = Math.max(0, this.row(cy + r))
      const j1 = Math.min(f.H * SY - 1, this.row(cy - r))
      for (let j = j0; j <= j1; j++) {
        const v = (y0 - (j + 0.5) * mps - cy) / r
        for (let i = i0; i <= i1; i++) {
          const u = (x0 + (i + 0.5) * mps - cx) / r
          const q = Math.sqrt(u * u + v * v)
          if (q < 1) this.put(i, j, 0.8 * L.on, MAT.BEACON, g * (1 - 0.4 * q), MAT.BEACON, OBJ.ALIEN)
        }
      }
    }
  }

  /** 一個外星字（W 公尺寬、兩倍高）。o：牠身上的那幾格換成外星字畫，遺物照一般的字畫；thick：取樣點比筆畫粗，旁邊一圈也亮 */
  private letter(cx: number, cy: number, W: number, rune: number, a: number, g: number, o: number, thick: boolean): void {
    if (a <= 0.01 && g <= 0.01) return
    const { f, x0, y0, mps } = this
    const m = letterOf(rune)
    const i0 = Math.max(0, this.col(cx - W / 2))
    const i1 = Math.min(f.SW - 1, this.col(cx + W / 2))
    const j0 = Math.max(0, this.row(cy + W))
    const j1 = Math.min(f.H * SY - 1, this.row(cy - W))
    for (let j = j0; j <= j1; j++) {
      const b = Math.floor((0.5 - (y0 - (j + 0.5) * mps - cy) / (2 * W)) * LH)
      if (b < 0 || b >= LH) continue
      for (let i = i0; i <= i1; i++) {
        const c = Math.floor(((x0 + (i + 0.5) * mps - cx) / W + 0.5) * LW)
        const v = c >= 0 && c < LW ? m[b * LW + c] : 0
        if (v === 0) continue
        const k = v === 2 ? 1 : thick ? 0.7 : 0
        this.put(i, j, a * k, MAT.BEACON, g * k, MAT.BEACON, o)
      }
    }
  }

  /** 激光：中間很亮的一條，往外慢慢暗掉，光順著它往前流 */
  private shine(b: Look['beam'], t: number): void {
    const { f, x0, y0, mps, noise } = this
    const dx = b.x1 - b.x0
    const dy = b.y1 - b.y0
    const L = Math.hypot(dx, dy)
    if (L < 0.5) return
    const ux = dx / L
    const uy = dy / L
    const r = beamR(b)
    const ph = flow(t)
    const wide = Math.abs(uy) > 1e-3 ? r / Math.abs(uy) : Infinity
    const slope = Math.abs(uy) > 1e-3 ? ux / uy : 0
    const j0 = Math.max(0, this.row(Math.max(b.y0, b.y1) + r))
    const j1 = Math.min(f.H * SY - 1, this.row(Math.min(b.y0, b.y1) - r))
    for (let j = j0; j <= j1; j++) {
      const py = y0 - (j + 0.5) * mps - b.y0
      const mid = b.x0 + py * slope
      const i0 = Math.max(0, this.col(Math.max(Math.min(b.x0, b.x1) - r, mid - wide)))
      const i1 = Math.min(f.SW - 1, this.col(Math.min(Math.max(b.x0, b.x1) + r, mid + wide)) + 1)
      for (let i = i0; i <= i1; i++) {
        const px = x0 + (i + 0.5) * mps - b.x0
        const u = px * ux + py * uy
        if (u < 0 || u > L) continue
        const s = py * ux - px * uy
        const e = Math.abs(s) / b.w
        const n = noise.at(u * 0.13 - ph, s * 0.5 + 40, 131)
        const g = b.k * (e < 1 ? 1.35 + 0.9 * n : (0.5 + 0.9 * n) * Math.exp(-1.5 * (e - 1)))
        if (g < 0.05) continue
        const m = e < 0.75 ? MAT.BEACON : n > 0.55 ? MAT.ZAP : MAT.PLASMA
        this.put(i, j, 0, m, g, m, OBJ.ALIEN)
      }
    }
  }

  /** 哪幾格換成外星字：有牠、沒有船，岩石沒有比牠多（glsl.ts 的 CELL_FRAG 一樣） */
  private mark(xa: number, xb: number, ya: number, yb: number): void {
    const { f } = this
    const { W, H, SW, so } = f
    const alt = f.alt!
    const c0 = Math.max(0, Math.floor(this.col(xa) / SX) - 1)
    const c1 = Math.min(W - 1, Math.floor(this.col(xb) / SX) + 1)
    const r0 = Math.max(0, Math.floor(this.row(yb) / SY) - 1)
    const r1 = Math.min(H - 1, Math.floor(this.row(ya) / SY) + 1)
    for (let j = r0; j <= r1; j++) {
      for (let i = c0; i <= c1; i++) {
        const base = j * SY * SW + i * SX
        let na = 0
        let nr = 0
        for (let s = 0; s < SX * SY; s++) {
          const o = so[base + (s >> 1) * SW + (s & 1)]
          if (o === OBJ.ALIEN) na++
          else if (o === OBJ.ROCK) nr++
          else if (o === OBJ.SUB) {
            na = 0
            break
          }
        }
        if (na > 0 && na >= nr) alt[j * W + i] = SKIN.RUNES
      }
    }
  }
}

/** 激光最外面離中間幾公尺：再外面暗到看不到 */
export const beamR = (b: Look['beam']): number => b.w * (1 + Math.max(0, Math.log((1.4 * b.k) / 0.05)) / 1.5)
