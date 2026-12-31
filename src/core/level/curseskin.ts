/**
 * 夢沒有醒的時候那片燒著的假地形（什麼時候假、什麼時候真在 curse.ts）。蓋掉真的岩壁、回波，船、怪物、熱泉、信標都還在前面：
 * 假的只有地形，危險要看得到。
 *
 *   岩壁   三種大小的雜訊堆出來的（世界座標，船開過去它跟著往後退）。船的四周、一條假的路是空的，其他大半是岩石；
 *          整片一直往船擠過來
 *   燒     朝上的面竄著一條一條的火舌（跟解夢那顆眼睛同一種火：dreamskin.ts），側面、底面只有邊上在燒；
 *          裡面焦黑，裂縫透著紅光，越靠近表面越亮。火星一直往上飄
 *   聲納   波照樣推出去，掃到假的岩壁，那一面一下子燒成白的（假的回波）
 *   換     像紙一樣燒：從畫面四周往船燒過來變成假的，從船的四周往外燒穿變回真的
 *
 * CPU 版在這裡，GPU 版是 platform/gpu/glsl.ts 的 CURSE_AT：公式要一樣。座標都是離這一段的中間幾公尺，不會大到算不準
 */
import { type Field, OBJ, SY } from '../field'
import { MAT } from '../grid'
import { hash2, smoothstep, VNoise, vnoise2 } from '../noise'
import { SPEED } from '../sonar'
import type { World } from '../world'
import { FIRE_HUE } from './dreamskin'

/** 地形：四種雜訊（一格寬、高幾公尺，多重）；第三種取稜線，岩壁才有稜有角，不會圓圓的像一灘泥 */
export const LUMP = [
  [52, 36, 1],
  [20, 14, 0.45],
  [9, 6.5, 0.22],
  [3.2, 2.4, 0.08],
] as const
export const CK = {
  /** 雜訊多大以上是岩石、差 1 是幾公尺；空的地方邊上多歪（公尺）、雜訊平均多少 */
  CUT: 0.74, M: 15, ROUGH: 9, MEAN: 0.87,
  /** 船的四周左右、上下各空幾公尺，假的路半邊多寬，井主站的地方；從頭到尾往船擠過來幾公尺 */
  ROOM: [29, 17], ROAD: 12, SPOT: [20, 26], CREEP: 3,
  /** 火最高幾公尺（往下找這麼遠有沒有岩壁）；沒有火舌的邊上，火最多多厚 */
  TALL: 15, RIM: [0.25, 0.9],
  /** 換的時候燒開的邊：雜訊一格寬、高幾公尺，雜訊佔幾成（剩下的照離船多遠，這麼遠算 1），燒紅的邊多寬 */
  BURN: [15, 10], TORN: 0.55, FAR: 70, EDGE: 0.055,
  /** 火星：一格寬、高幾公尺，每秒往上幾公尺，幾成的格子有，多大 */
  SPARK: [6, 9], RISE: 7, P: 0.4, DOT: 0.3,
  /** 波掃過去以後亮多久（秒）、多深（公尺） */
  FLARE: 0.45, SKIN: 2.6,
} as const
/** 火舌，後面的先：多寬、最高幾公尺，長短換得多快，邊上多燙、中間再燙多少、多深到中間的溫度 */
export const LICKS = [
  [7, 15, 0.45, 0, 0.24, 0.95],
  [4.6, 9.5, 0.8, 0.18, 0.4, 0.8],
  [2.9, 6, 1.2, 0.3, 0.38, 0.8],
  [1.5, 2.6, 1.8, 0.45, 0.4, 0.9],
] as const

/**
 * 這一格的詛咒（CPU、GPU 用同一份），12 個數字：
 * 畫面左邊離中間幾公尺、中間的 y、蓋住多少（0 = 沒有假的）、種子；假的路往哪邊（cos、sin）、岩壁擠過來幾公尺、火燒了幾秒；
 * 井主站的地方離中間多遠（x、y）、真的岩壁自己亮幾成、是不是剛露出來（1 = 亮綠色）
 */
export function curseOf(w: World, x0: number, out: Float32Array): Float32Array {
  const C = w.level?.lord?.curse
  if (!C || !C.on) {
    out[2] = out[10] = 0
    return out
  }
  out[0] = x0 - C.ax
  out[1] = C.ay
  out[2] = C.cover * (1 + CK.EDGE)
  out[3] = C.seed
  out[4] = C.c
  out[5] = C.s
  out[6] = CK.CREEP * (C.fake ? C.used(w.t) : 1)
  out[7] = C.flow
  out[8] = C.hx
  out[9] = C.hy
  out[10] = C.bare(w.t)
  out[11] = out[10] > 0.55 ? 1 : 0
  return out
}

/** 離中間 (X, Y) 公尺的地方在假的岩石裡多深（負的是水裡）：小聲納照這個畫（ui/scope.ts）。跟 CurseSkin 的 sound 同一個公式 */
export function curseDeep(u: Float32Array, X: number, Y: number): number {
  const S = u[3]
  const n = LUMP[0][2] * vnoise2(X / LUMP[0][0], Y / LUMP[0][1], S) + LUMP[1][2] * vnoise2(X / LUMP[1][0], Y / LUMP[1][1], S + 1) +
    LUMP[2][2] * (1 - Math.abs(2 * vnoise2(X / LUMP[2][0], Y / LUMP[2][1], S + 2) - 1)) + LUMP[3][2] * vnoise2(X / LUMP[3][0], Y / LUMP[3][1], S + 1)
  let o = Math.min((Math.hypot(X / CK.ROOM[0], Y / CK.ROOM[1]) - 1) * CK.ROOM[1], (Math.hypot((X - u[8]) / CK.SPOT[0], (Y - u[9]) / CK.SPOT[1]) - 1) * CK.SPOT[0])
  if (X * u[4] + Y * u[5] > 0) o = Math.min(o, Math.abs(X * u[5] - Y * u[4]) - CK.ROAD)
  return Math.min(CK.M * (n - CK.CUT), o + CK.ROUGH * (n - CK.MEAN)) + u[6]
}

const HUE_TO = Float64Array.from(FIRE_HUE, ([to]) => to)
const HUE_MAT = Uint8Array.from(FIRE_HUE, ([, m]) => m)
const fract = (x: number): number => x - Math.floor(x)

/** CPU 版 */
export class CurseSkin {
  readonly u = new Float32Array(12)
  private ax = 0
  /** 每個取樣點在假的岩石裡幾公尺（負的是水裡）；畫面下面多算一截，火舌往下找岩壁用 */
  private deep = new Float32Array(0)
  private readonly lumps = LUMP.map(() => new VNoise())
  private readonly bend = new VNoise()
  private readonly wisp = new VNoise()
  private readonly hair = new VNoise()
  private readonly burn = new VNoise()
  private readonly tongue = new VNoise()
  private readonly char = new VNoise()

  /** 蓋在真的岩壁、波前上面；別的東西都還沒畫。u 要先用 curseOf 算好 */
  draw(f: Field, w: World, y0: number, mps: number): void {
    const { u } = this
    const K = u[2]
    if (K <= 0) return
    const { H, SW, sv, sm, so, sr } = f
    const SH = H * SY
    const S = u[3]
    const flow = u[7]
    // 往下找岩壁：分兩截，整數個取樣點
    const half = Math.max(1, Math.floor((0.5 * CK.TALL) / mps + 0.5))
    const span = half * mps
    this.sound(SW, SH + 2 * half, u[0], y0 - u[1], mps)
    const { deep } = this
    const { pings, t } = w
    this.ax = w.level!.lord!.curse.ax
    for (let j = 0, k = 0; j < SH; j++) {
      const Y = y0 - u[1] - (j + 0.5) * mps
      this.burn.row(Y / CK.BURN[1], S + 3)
      this.char.row(Y / 0.9, S + 6)
      for (let i = 0; i < SW; i++, k++) {
        const X = u[0] + (i + 0.5) * mps
        // 換的時候：q 小的地方先變成假的、最後才變回真的
        let e = 1
        if (K < 1 + CK.EDGE) {
          const r = Math.min(1, Math.sqrt(X * X + Y * Y) / CK.FAR)
          e = K - (CK.TORN * this.burn.along(X / CK.BURN[0]) + (1 - CK.TORN) * (1 - r))
          if (e <= 0) continue
        }
        const d = deep[k]
        let v = so[k] === OBJ.WATER ? sv[k] : 0
        let heat = 0
        let m = v > 0 ? sm[k] : MAT.WATER
        if (d > 0) {
          // 岩石：整面都是往上竄的火，越靠近表面越旺，往裡面剩零零落落的暗紅色；底下是燒焦的
          heat = Math.max(0.8 - 1.9 * d, this.wall(X, Y, d, (deep[k + half * SW] - d) / span, flow, S))
          v = 0.03 + 0.09 * this.char.along(X / 1.2)
          m = MAT.BASALT
        } else heat = this.lick(X, Y, d, deep[k + half * SW], deep[k + 2 * half * SW], span, flow, S)
        // 聲納的波剛掃過去
        if (d > -0.6 && d < CK.SKIN) {
          for (let n = 0; n < pings.length; n++) {
            const p = pings[n]
            const dx = X + (this.ax - p.ox)
            const dy = Y + u[1] - p.oy
            const age = t - p.t0 - Math.sqrt(dx * dx + dy * dy) / SPEED
            if (age >= 0) heat += 0.8 * Math.exp(-age / CK.FLARE) * (1 - Math.max(0, d) / CK.SKIN)
          }
        }
        if (d <= 0) heat = Math.max(heat, this.spark(X, Y, flow, S, mps))
        // 燒開的邊
        if (e < CK.EDGE) heat = Math.max(heat, 1.3 * (1 - e / CK.EDGE))
        if (heat > 0.04) {
          const g = 0.05 + 1.15 * heat
          if (g > v) {
            v = g
            let q = 0
            while (heat >= HUE_TO[q]) q++
            m = HUE_MAT[q]
          }
        }
        sv[k] = v
        sm[k] = m
        so[k] = OBJ.WATER
        sr[k] = 0
      }
    }
  }

  /** 每個取樣點在假的岩石裡多深 */
  private sound(SW: number, rows: number, X0: number, Y0: number, mps: number): void {
    if (this.deep.length < SW * rows) this.deep = new Float32Array(SW * rows)
    const { deep, u } = this
    const [A, B, C, D] = this.lumps
    const S = u[3]
    const c = u[4]
    const s = u[5]
    for (let j = 0, k = 0; j < rows; j++) {
      const Y = Y0 - (j + 0.5) * mps
      A.row(Y / LUMP[0][1], S)
      B.row(Y / LUMP[1][1], S + 1)
      C.row(Y / LUMP[2][1], S + 2)
      D.row(Y / LUMP[3][1], S + 1)
      const y1 = (Y / CK.ROOM[1]) ** 2
      const y2 = ((Y - u[9]) / CK.SPOT[1]) ** 2
      for (let i = 0; i < SW; i++, k++) {
        const X = X0 + (i + 0.5) * mps
        const n = LUMP[0][2] * A.along(X / LUMP[0][0]) + LUMP[1][2] * B.along(X / LUMP[1][0]) +
          LUMP[2][2] * (1 - Math.abs(2 * C.along(X / LUMP[2][0]) - 1)) + LUMP[3][2] * D.along(X / LUMP[3][0])
        const x1 = X / CK.ROOM[0]
        const x2 = (X - u[8]) / CK.SPOT[0]
        let o = Math.min((Math.sqrt(x1 * x1 + y1) - 1) * CK.ROOM[1], (Math.sqrt(x2 * x2 + y2) - 1) * CK.SPOT[0])
        if (X * c + Y * s > 0) o = Math.min(o, Math.abs(X * s - Y * c) - CK.ROAD)
        deep[k] = Math.min(CK.M * (n - CK.CUT), o + CK.ROUGH * (n - CK.MEAN)) + u[6]
      }
    }
  }

  /** 岩壁上的火：d 公尺深，down 是往下走一公尺再深多少（正的 = 地板：火在上面的水裡，不要倒掛在岩石裡面；負的 = 天花板） */
  private wall(X: number, Y: number, d: number, down: number, flow: number, S: number): number {
    const e = this.bend.at(X / 7, Y / 9 - 1.1 * flow, S + 7) - 0.5
    const x = X + 3 * e + 0.3 * Math.sin(0.8 * Y - 5 * flow + 0.3 * X)
    const c = this.wisp.at(x / 1.9, Y / 4.2 - 1.9 * flow, S + 8)
    const b = this.tongue.at(x / 4.6, Y / 11 - 1.1 * flow, S + 4)
    const near = Math.exp(-d / 4) * (1 - 0.75 * smoothstep(-0.2, 0.4, down))
    const heat = smoothstep(0.57 - 0.34 * near, 1 - 0.36 * near, 0.6 * b + 0.4 * c) * (0.4 + 0.46 * near)
    if (heat <= 0) return 0
    return heat * (0.42 + smoothstep(0.12, 0.85, 0.55 * this.hair.at(x / 0.5 + 1.2 * c, Y / 3.2 - 2.6 * flow, S + 9) + 0.45 * c))
  }

  /** 水裡的火：d 是離岩壁多遠（負的），d1、d2 是往下 span、2 span 公尺的地方 */
  private lick(X: number, Y: number, d: number, d1: number, d2: number, span: number, flow: number, S: number): number {
    // 下面的岩壁離這裡幾公尺（往下找，中間當成直線）
    let h = -1
    if (d1 > 0) h = (span * -d) / (d1 - d)
    else if (d2 > 0) h = span * (1 + -d1 / (d2 - d1))
    if (h < 0 && d < -CK.RIM[0] - CK.RIM[1]) return 0
    const e = this.bend.at(X / 7, Y / 9 - 1.1 * flow, S + 7) - 0.5
    const up = h < 0 ? 0 : Math.min(h, 9)
    const x = X + up * 0.9 * e + 0.3 * Math.sin(0.8 * Y - 5 * flow + 0.3 * X) * Math.min(1, up / 3)
    const c = this.wisp.at(x / 1.9, Y / 4.2 - 1.9 * flow, S + 8)
    // 側面、底面：只有邊上在燒
    let heat = 0.7 * (1 + d / (CK.RIM[0] + CK.RIM[1] * c))
    if (heat < 0) heat = 0
    if (h >= 0) {
      if (0.85 - h > heat) heat = 0.85 - h
      const g = Math.min(1, h / 8)
      const cut = 0.5 * (c - 0.3) * smoothstep(0.1, 0.8, g) + 0.5 * e * g
      for (let l = LICKS.length - 1; l >= 0; l--) {
        const [wide, tall, rate, cool, hot, deep] = LICKS[l]
        if (heat >= cool + hot) break
        const a = x / wide + 0.37 * (l + 1)
        const n = Math.floor(a)
        const s = rate * flow + 9 * hash2(n, 5, S + 10 + l)
        const i = Math.floor(s)
        const q0 = hash2(n, i, S + 20 + l)
        const w = s - i
        const q = q0 + (hash2(n, i + 1, S + 20 + l) - q0) * w * w * (3 - 2 * w)
        const y = h / (tall * (0.25 + 0.2 * q + 0.95 * q * q))
        const z = (y < 1 ? (1 - y) * (1.2 + 0.3 * y - 0.9 * y * y) : 1 - y) - Math.abs(2 * (a - n) - 1) - (l === 0 ? 0.5 : 1) * cut
        const from = l === 0 ? -0.15 : 0
        if (z > from) heat = Math.max(heat, cool + hot * smoothstep(from, deep, z))
      }
    }
    if (heat <= 0) return 0
    // 一絲一絲往上竄
    const n = 0.55 * this.hair.at(x / 0.5 + 1.2 * c, Y / 3.2 - 2.6 * flow, S + 9) + 0.45 * c
    return heat * (0.42 + smoothstep(0.12, 0.85, n))
  }

  /** 火星：往上飄 */
  private spark(X: number, Y: number, flow: number, S: number, mps: number): number {
    const a = (X + 1.2 * Math.sin(0.35 * Y + 0.9 * flow)) / CK.SPARK[0]
    const b = (Y - CK.RISE * flow) / CK.SPARK[1]
    const i = Math.floor(a)
    const j = Math.floor(b)
    const h = hash2(i, j, S + 30)
    if (h >= CK.P) return 0
    const dx = (fract(a) - 0.2 - 0.6 * hash2(i, j, S + 31)) * CK.SPARK[0]
    const dy = (fract(b) - 0.2 - 0.6 * hash2(i, j, S + 32)) * CK.SPARK[1]
    const r = Math.max(1.2 * mps, CK.DOT * (0.6 + h / CK.P))
    const q = 1 - Math.sqrt(dx * dx + 0.4 * dy * dy) / r
    return q > 0 ? 0.35 + 0.8 * q : 0
  }
}
