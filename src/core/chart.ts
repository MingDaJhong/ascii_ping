/**
 * 海圖的資料：整關記著「聲納掃過的岩壁」和「潛水艇走過的路」，全螢幕的海圖（ui/chart-view.ts）畫這些。
 *
 * 為什麼另外記：主畫面、小聲納螢幕的回波幾秒就褪掉（要一直發 ping 才知道附近長怎樣），GPU 版的回波記憶也只算最近幾個 ping；
 * 海圖是整關的草圖，讓玩家知道自己在哪裡、信標在哪裡、哪些地方探過了。
 * 只記聲納真的掃到的（波前經過的那一刻才記），沒探過的地方是空白的：關卡的路線、整個洞穴不會因為有海圖就全部攤開。
 * 礦石的回波不記：礦脈區的設計就是「波前掃過那一下才看得到，之後馬上忘掉」。
 *
 * 一格 CELL 公尺，N × N 格一塊：自由探索的峽谷往左右無限延伸，用塊才不用先知道範圍。
 * 塊第一次用到才配置（跟地形的塊一樣，開一百多公尺才一次），每一格只是查表、設位元
 */
import { BODY_MID } from './level/plan'
import { BINS, RANGE, type Ping } from './sonar'
import type { World } from './world'

/** 一格幾公尺：1 公尺的話岩壁的點連得起來（150 公尺外相鄰兩個方向差 0.46 公尺），一關一百多塊、幾百 KB */
export const CELL = 1
/** 一塊幾格（邊長） */
export const N = 64
/** 一塊幾公尺（邊長） */
export const SPAN = CELL * N
/** 格子裡的位元：聲納掃過的岩壁、潛水艇走過的路 */
export const WALL = 1
export const TRAIL = 2
/** 同時在掃的 ping 最多幾個（手動最快 0.45 秒一個，一個 3.75 秒掃完：最多九個左右） */
const SLOTS = 16
/** 走過的路每多遠記一點 */
const STEP = 0.8
/** 一下子跳太遠（搬家、重來）就不連起來 */
const JUMP = 40

// 跟 sonar.ts 的 cast() 一樣的方向：第 b 個是 (b + 0.5) / BINS 圈
const COS = new Float32Array(BINS)
const SIN = new Float32Array(BINS)
for (let b = 0; b < BINS; b++) {
  const a = ((b + 0.5) / BINS) * Math.PI * 2
  COS[b] = Math.cos(a)
  SIN[b] = Math.sin(a)
}

/** 塊的編號 ↔ 第幾塊（左右、上下各 ±32768 塊，夠了） */
export const chunkKey = (kx: number, ky: number): number => (kx + 32768) * 65536 + (ky + 32768)
export const chunkX = (key: number): number => Math.floor(key / 65536) - 32768
export const chunkY = (key: number): number => (key % 65536) - 32768

export class Chart {
  readonly chunks = new Map<number, Uint8Array>()
  /** 記過東西的範圍（世界座標，公尺）；還沒記過是 Infinity / -Infinity */
  x0 = Infinity
  x1 = -Infinity
  y0 = Infinity
  y1 = -Infinity
  /** 記了新東西就加一（海圖開著的時候看要不要重畫） */
  version = 0
  /** 正在掃的 ping、已經記到多遠 */
  private readonly live: (Ping | null)[] = new Array<Ping | null>(SLOTS).fill(null)
  private readonly done = new Float32Array(SLOTS)
  private lastId = 0
  private tx = NaN
  private ty = NaN
  /** 上一次用的塊（連著幾個點通常在同一塊，不用每次查 Map） */
  private ck = -1
  private cc: Uint8Array | null = null

  /** 換了一個世界（重來、換地形、換模式） */
  reset(): void {
    this.chunks.clear()
    this.x0 = this.y0 = Infinity
    this.x1 = this.y1 = -Infinity
    this.version++
    this.live.fill(null)
    this.lastId = 0
    this.tx = this.ty = NaN
    this.ck = -1
    this.cc = null
  }

  /** 每一格：新的 ping 開始記、波前這一格掃過的岩壁記下來、潛水艇走過的路 */
  update(w: World): void {
    const ps = w.pings
    for (let k = 0; k < ps.length; k++) {
      const p = ps[k]
      if (p.id > this.lastId) {
        this.lastId = p.id
        this.track(p, w.t)
      }
    }
    for (let k = 0; k < SLOTS; k++) {
      const p = this.live[k]
      if (!p) continue
      const R = Math.min(RANGE, p.radius(w.t))
      if (R > this.done[k]) {
        this.sweep(p, this.done[k], R)
        this.done[k] = R
      }
      if (R >= RANGE) this.live[k] = null
    }
    this.walk(w.sub.x, w.sub.y + BODY_MID)
  }

  /** (x, y) 那一格的位元（沒記過是 0） */
  at(x: number, y: number): number {
    const cx = Math.floor(x / CELL)
    const cy = Math.floor(y / CELL)
    const kx = Math.floor(cx / N)
    const ky = Math.floor(cy / N)
    const c = this.chunks.get(chunkKey(kx, ky))
    return c ? c[(cy - ky * N) * N + (cx - kx * N)] : 0
  }

  private track(p: Ping, t: number): void {
    let slot = -1
    let oldest = -1
    for (let k = 0; k < SLOTS; k++) {
      const q = this.live[k]
      if (!q) {
        slot = k
        break
      }
      if (oldest < 0 || q.t0 < this.live[oldest]!.t0) oldest = k
    }
    if (slot < 0) {
      // 滿了（不太會發生）：最舊的那個一次記完，讓出位子
      this.sweep(this.live[oldest]!, this.done[oldest], RANGE)
      slot = oldest
    }
    this.live[slot] = p
    this.done[slot] = 0
    // 一開始就已經掃了一段（例如 ?t= 先跑的時候發的）：照現在的半徑補記
    const R = Math.min(RANGE, p.radius(t))
    if (R > 0) {
      this.sweep(p, 0, R)
      this.done[slot] = R
    }
  }

  /** 波前從 r0 擴大到 r1 這一段掃過的岩壁（打到的距離在這一段裡的方向） */
  private sweep(p: Ping, r0: number, r1: number): void {
    const hit = p.hit
    const ore = p.ore
    for (let b = 0; b < BINS; b++) {
      const r = hit[b]
      if (!(r > r0 && r <= r1 && r < RANGE) || ore[b] === 1) continue
      this.mark(p.ox + COS[b] * r, p.oy + SIN[b] * r, WALL)
    }
  }

  /** 潛水艇走過的路：從上一個點連過來（每 STEP 公尺一點）；跳太遠的話不連 */
  private walk(x: number, y: number): void {
    const dx = x - this.tx
    const dy = y - this.ty
    const d = Math.hypot(dx, dy)
    if (!(d < JUMP)) {
      this.tx = x
      this.ty = y
      this.mark(x, y, TRAIL)
      return
    }
    if (d < STEP) return
    const n = Math.ceil(d / STEP)
    for (let k = 1; k <= n; k++) this.mark(this.tx + (dx * k) / n, this.ty + (dy * k) / n, TRAIL)
    this.tx = x
    this.ty = y
  }

  private mark(x: number, y: number, bit: number): void {
    const cx = Math.floor(x / CELL)
    const cy = Math.floor(y / CELL)
    const kx = Math.floor(cx / N)
    const ky = Math.floor(cy / N)
    const key = chunkKey(kx, ky)
    let c = key === this.ck ? this.cc : this.chunks.get(key)
    if (!c) {
      c = new Uint8Array(N * N)
      this.chunks.set(key, c)
    }
    this.ck = key
    this.cc = c
    const i = (cy - ky * N) * N + (cx - kx * N)
    if (c[i] & bit) return
    c[i] |= bit
    this.version++
    if (x < this.x0) this.x0 = x
    if (x > this.x1) this.x1 = x
    if (y < this.y0) this.y0 = y
    if (y > this.y1) this.y1 = y
  }
}
