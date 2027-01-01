/**
 * 水裡的小東西：海雪、氣泡、魚群、聲納目標的回波（blip）。
 *
 * - 海雪：三層，遠的動得慢（視差）、暗、小；近的動得快、在潛水艇前面。位置用雜湊算出來（每 10 公尺一格，
 *   每格幾顆），不用存，一直往下沉、跟著水流飄。少數幾顆是會發光的浮游生物，一閃一閃
 * - 氣泡：螺旋槳轉的時候冒出來，往上浮、左右晃，慢慢變大
 * - 魚群：每 70 公尺可能有一群，在附近來回游。只有探照燈照到才看得見（< >），聲納的波掃過去時留下回波
 * - 回波（blip）：波前掃過魚的那一刻記下位置，之後在原地慢慢變暗（魚已經游走了，聲納上還留著牠剛剛在的地方）
 */
import { hash1, hash2, mod } from './noise'
import type { Terrain } from './terrain'

// ── 海雪 ─────────────────────────────────────────────────────────
export interface SnowLayer {
  /** 視差：鏡頭移動 1 公尺，這一層在畫面上移動幾公尺（1 = 跟世界一起） */
  par: number
  /** 每平方公尺幾顆 */
  dens: number
  bright: number
  seed: number
  /** 畫在潛水艇前面 */
  front: boolean
}

export const SNOW_LAYERS: SnowLayer[] = [
  { par: 0.5, dens: 0.02, bright: 0.17, seed: 11, front: false },
  { par: 1.0, dens: 0.013, bright: 0.32, seed: 23, front: false },
  { par: 1.45, dens: 0.0035, bright: 0.3, seed: 37, front: true },
]
export const TILE = 10

/**
 * 衝得很快的時候（井主送船，World.rushX）一顆海雪拉成一條線：頭在現在的地方，尾巴在剛剛的地方，越後面越暗。
 * GLOW：線拉到 LONG 公尺以上的時候亮幾倍（再多；平常的亮度拉長了看不到）；FADE：尾巴暗掉幾成；MAX：一條最多幾個取樣點
 */
export const STREAK = { GLOW: 1.3, LONG: 3, FADE: 0.85, MAX: 256 } as const
/** 這一層的線要畫幾個取樣點（(rx, ry) 是多長，mps 是一個取樣點多大）；1 = 不用拉長 */
export const streakN = (rx: number, ry: number, mps: number): number => Math.max(1, Math.min(STREAK.MAX, Math.ceil(Math.max(Math.abs(rx), Math.abs(ry)) / mps)))
/** 線的頭比平常亮幾倍 */
export const streakK = (rx: number, ry: number): number => 1 + STREAK.GLOW * Math.min(1, Math.hypot(rx, ry) / STREAK.LONG)

/**
 * 這一層在畫面範圍（世界座標 x0～x1、y0～y1）裡的每一顆海雪：cb(x, y, 亮度, 發光的強度)。
 * densK：密度乘幾倍（畫質越細，顆粒越多、越小）。每一格都會叫好幾次：cb 要先做好重複用，不要每次寫一個新的函式
 */
export function eachSnow(
  L: SnowLayer, camX: number, camY: number,
  x0: number, y0: number, x1: number, y1: number,
  t: number, densK: number,
  cb: (x: number, y: number, b: number, bio: number) => void,
): void {
  // 這一層自己的座標：畫面上的位置 = 層座標 + 鏡頭 × (1 - par)
  const sx = camX * (1 - L.par)
  const sy = camY * (1 - L.par)
  const tx0 = Math.floor((x0 - sx) / TILE)
  const tx1 = Math.floor((x1 - sx) / TILE)
  const ty0 = Math.floor((y0 - sy) / TILE)
  const ty1 = Math.floor((y1 - sy) / TILE)
  const per = L.dens * TILE * TILE * densK
  const sd = L.seed
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const n = Math.floor(per + hash2(tx, ty, sd))
      for (let k = 0; k < n; k++) {
        const a = tx * 64 + k
        const b = ty * 64
        const drift = -0.12 * t + 0.5 * Math.sin(t * (0.2 + 0.2 * hash2(a, b + 3, sd)) + hash2(a, b + 4, sd) * 6.28)
        const sink = (0.05 + 0.12 * hash2(a, b + 5, sd)) * t
        const x = tx * TILE + mod(hash2(a, b + 1, sd) * TILE + drift, TILE) + sx
        const y = ty * TILE + mod(hash2(a, b + 2, sd) * TILE - sink, TILE) + sy
        if (x < x0 || x > x1 || y < y0 || y > y1) continue
        const bio = hash2(a, b + 6, sd) < 0.045
          ? Math.max(0, Math.sin(t * (0.5 + hash2(a, b + 7, sd)) + hash2(a, b + 8, sd) * 6.28)) ** 10
          : 0
        cb(x, y, L.bright * (0.55 + 0.45 * hash2(a, b + 9, sd)), bio)
      }
    }
  }
}

// ── 氣泡 ─────────────────────────────────────────────────────────
export class Bubbles {
  /** 熱泉、火山噴發的時候一下子冒很多（GPU 版的資料貼圖照這個大小） */
  static readonly MAX = 700
  readonly x = new Float32Array(Bubbles.MAX)
  readonly y = new Float32Array(Bubbles.MAX)
  readonly vx = new Float32Array(Bubbles.MAX)
  readonly vy = new Float32Array(Bubbles.MAX)
  readonly r = new Float32Array(Bubbles.MAX)
  readonly age = new Float32Array(Bubbles.MAX)
  readonly life = new Float32Array(Bubbles.MAX)
  readonly ph = new Float32Array(Bubbles.MAX)
  n = 0
  private seq = 0

  spawn(x: number, y: number, vx: number, vy: number, r: number, life: number): void {
    if (this.n >= Bubbles.MAX) return
    const k = this.n++
    this.x[k] = x
    this.y[k] = y
    this.vx[k] = vx
    this.vy[k] = vy
    this.r[k] = r
    this.age[k] = 0
    this.life[k] = life
    this.ph[k] = hash1(this.seq++, 5) * 6.28
  }

  /** 往上浮（浮力、水的阻力）、左右晃，碰到岩石或活完就消失（還沒算好的地形塊當成海水：不為了氣泡當場算） */
  step(dt: number, terrain: Terrain): void {
    for (let k = 0; k < this.n; k++) {
      this.age[k] += dt
      const a = this.age[k]
      if (a > this.life[k] || terrain.sdfLoaded(this.x[k], this.y[k]) < 0) {
        this.n--
        this.x[k] = this.x[this.n]
        this.y[k] = this.y[this.n]
        this.vx[k] = this.vx[this.n]
        this.vy[k] = this.vy[this.n]
        this.r[k] = this.r[this.n]
        this.age[k] = this.age[this.n]
        this.life[k] = this.life[this.n]
        this.ph[k] = this.ph[this.n]
        k--
        continue
      }
      const rise = 0.7 + 2.2 * this.r[k] // 大的浮得快
      this.vy[k] += (rise - this.vy[k]) * Math.min(1, dt * 1.6)
      this.vx[k] *= Math.exp(-dt * 1.4)
      this.x[k] += (this.vx[k] + 0.35 * Math.sin(a * 5 + this.ph[k])) * dt
      this.y[k] += this.vy[k] * dt
      this.r[k] *= 1 + 0.06 * dt
    }
  }
}

// ── 魚群 ─────────────────────────────────────────────────────────
/** 一格多寬、多高（公尺），一格最多一群：上下也分格，上下很多層的洞穴、一千公尺的井每一層都有魚 */
const SCHOOL_SEG = 70
const SCHOOL_H = 80
/** 最多幾隻（GPU 版的貼圖留這麼多） */
export const FISH_MAX = 256

export interface Fish {
  x: number
  y: number
  /** 往右游 1、往左 -1 */
  dir: number
}

/** (x0～x1, y0～y1) 附近每一群魚現在的位置（寫進 out，回傳幾隻） */
export function fishNear(terrain: Terrain, x0: number, x1: number, y0: number, y1: number, t: number, out: Fish[]): number {
  let n = 0
  const s1 = Math.floor(x1 / SCHOOL_SEG) + 1
  const j0 = Math.floor(y0 / SCHOOL_H)
  const rows = Math.floor(y1 / SCHOOL_H) - j0 + 1
  for (let s = Math.floor(x0 / SCHOOL_SEG) - 1, j = j0; s <= s1; j + 1 < j0 + rows ? j++ : ((j = j0), s++)) {
    // 直接呼叫 hash1（不在迴圈裡建小函式：每一步都建會一直配置記憶體）
    const sd = terrain.seed + 313 + (terrain.layered ? 101 * j : 0)
    if (hash1(s * 8, sd) > 0.55) continue
    const bx = (s + 0.5) * SCHOOL_SEG
    if (!terrain.lane(bx, j * SCHOOL_H, (j + 1) * SCHOOL_H)) continue
    const by = terrain.laneY + (hash1(s * 8 + 1, sd) - 0.5) * terrain.laneH * 0.8
    const ph = hash1(s * 8 + 2, sd) * 6.28
    const sw = Math.sin(t * 0.05 + ph)
    const cx = bx + 16 * sw
    const cy = by + 2.5 * Math.sin(t * 0.13 + ph * 2)
    const dir = Math.cos(t * 0.05 + ph) >= 0 ? 1 : -1
    const count = 7 + Math.floor(hash1(s * 8 + 3, sd) * 10)
    for (let k = 0; k < count && n < FISH_MAX; k++) {
      const a = hash1(s * 64 + k, 71) * 6.28
      const rr = Math.sqrt(hash1(s * 64 + k, 72))
      const f = out[n] ?? (out[n] = { x: 0, y: 0, dir: 1 })
      f.x = cx + Math.cos(a) * rr * 5 + 0.5 * Math.sin(t * 1.3 + k)
      f.y = cy + Math.sin(a) * rr * 2.2 + 0.3 * Math.sin(t * 1.7 + k * 2)
      f.dir = dir
      n++
    }
  }
  return n
}

// ── 聲納目標的回波 ────────────────────────────────────────────────
export class Blips {
  static readonly MAX = 600
  readonly x = new Float32Array(Blips.MAX)
  readonly y = new Float32Array(Blips.MAX)
  readonly t = new Float32Array(Blips.MAX)
  readonly a = new Float32Array(Blips.MAX)
  n = 0

  add(x: number, y: number, t: number, a: number): void {
    if (this.n >= Blips.MAX) return
    const k = this.n++
    this.x[k] = x
    this.y[k] = y
    this.t[k] = t
    this.a[k] = a
  }

  /** 太舊（暗到看不見）的拿掉 */
  prune(now: number): void {
    for (let k = 0; k < this.n; k++) {
      if (now - this.t[k] > 12) {
        this.n--
        this.x[k] = this.x[this.n]
        this.y[k] = this.y[this.n]
        this.t[k] = this.t[this.n]
        this.a[k] = this.a[this.n]
        k--
      }
    }
  }
}
