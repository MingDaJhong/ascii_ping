/**
 * 潛水艇（側面，船頭朝右）。不是畫好的 ASCII 圖，而是一個用形狀組出來的模型：每個取樣點問「這裡是潛水艇的哪裡、多亮」，
 * 再跟畫面其他東西一起挑字。所以密度、畫質調高，潛水艇也跟著變細（鉚釘、焊縫、窗框在密的時候才看得到）。
 *
 * 局部座標：u 沿著船身往船頭、v 往上，單位公尺，原點在船身軸線的中間。船頭朝右的時候 u 就是世界的右；
 * 會轉身（SubPose.k：1 朝右、-1 朝左，轉身的時候在中間，側面看是船身變短再反過來），世界座標 = 轉俯仰角(k × u, v)。
 *
 * - 船身：旋轉體（截面是圓），船頭是鈍的橢圓、中段是圓柱、船尾收成錐形接到螺旋槳。
 *   打光照旋轉體的法向量算：上面亮、下面暗，邊緣有一圈輪廓光（暗的海裡才看得出外形），頂上一條金屬的高光
 * - 指揮塔（帆罩）在上面：前緣圓、後緣往後斜，上面一排窗（冷色的燈），兩側的水平舵從前緣伸出去
 * - 指揮塔上面：潛望鏡、天線（頂上一盞會閃的紅燈）、呼吸管
 * - 船尾：上下兩片垂直舵（上面那片頂上有白色閃光燈）、側面的水平舵（側面看是一條細線）、五片葉的螺旋槳
 *   （葉片繞著軸轉，側面看是一片片長短、寬窄一直變的葉子；轉快了會糊成一片）
 * - 船身上：一排暖色的舷窗（其中一個接觸不良會閃）、焊縫、下半部的舊漆和鏽痕、甲板上的艙口和平台
 * - 船頭：聲納罩（發出 ping 的時候亮一下）、下面一盞探照燈
 */
import { vnoise2 } from './noise'
import { MAT } from './grid'

export const HULL_R = 3.6
const U_BOW = 16
export const U_STERN = -16
const BOW0 = 8
const STERN0 = -7

/** 潛水艇現在的樣子（世界座標、姿勢、會動的東西） */
export interface SubPose {
  x: number
  y: number
  /** 俯仰角（弧度，逆時針；朝右的時候正的是船頭往上，朝左的時候負的是船頭往上） */
  pitch: number
  /** 船身左右的比例：1 朝右、-1 朝左，轉身的時候從一邊慢慢變到另一邊 */
  k: number
  /** 螺旋槳轉到哪裡（弧度）、轉多快（弧度／秒） */
  prop: number
  propSpeed: number
  /** 世界的時間（燈閃爍用） */
  t: number
  light: boolean
  /** 最近一次 ping 過了多久（秒；聲納罩亮一下） */
  pingAge: number
}

/** 船身的半徑（截面圓的半徑） */
export function hullHalf(u: number): number {
  if (u >= U_BOW || u <= U_STERN) return 0
  if (u > BOW0) {
    const e = (u - BOW0) / (U_BOW - BOW0)
    return HULL_R * Math.sqrt(Math.max(0, 1 - e ** 2.2))
  }
  if (u < STERN0) {
    const t = (u - U_STERN) / (STERN0 - U_STERN)
    return HULL_R * (0.15 + 0.85 * Math.sin((t * Math.PI) / 2) ** 1.2)
  }
  return HULL_R
}

// 指揮塔
export const SAIL_TOP = HULL_R + 4.4
const SAIL_U0 = -3.4 // 後緣（底）
const SAIL_U1 = 4.8 // 前緣（底）
export const SAIL_T0 = -1.4 // 後緣（頂）
export const SAIL_T1 = 4.0 // 前緣（頂）
const SAIL_ROUND = 0.9
const PLANE_V = HULL_R + 2.4 // 指揮塔水平舵的高度

/** 舷窗的位置 */
export const PORTS = [-10.2, -7.0, -3.8, -0.6, 2.6, 5.8]
export const PORT_V = 0.55
export const PORT_R = 0.46
export const RIM_R = 0.7

export const PROP_U = -16.75
export const PROP_R = 2.6
export const BLADES = 5

/** 探照燈在船頭下面的位置（局部座標） */
export const LAMP_U = 12.55
export const LAMP_V = -hullHalf(11.5) - 0.12
/** 聲納從哪裡發出來 */
export const DOME_U = 15.2

// 打光：光從上方偏前、朝著鏡頭來
const LX = 0.35
const LY = 0.75
const LZ = 0.56
const LN = Math.hypot(LX, LY, LZ)
const HX = LX / LN
const HY = LY / LN
const HZ0 = LZ / LN + 1
const HN = Math.hypot(HX, HY, HZ0)

/** shadeSub() 的結果 */
export const HIT = { v: 0, m: 0 }

/** 局部座標 → 世界座標（寫到 out） */
export function toWorld(p: SubPose, u: number, v: number, out: { x: number; y: number }): void {
  const c = Math.cos(p.pitch)
  const s = Math.sin(p.pitch)
  const ku = p.k * u
  out.x = p.x + ku * c - v * s
  out.y = p.y + ku * s + v * c
}

/**
 * 世界座標 → 局部的 u 要除的比例：k 本身，但轉身轉到一半（|k| 很小）的時候不要除到 0
 * （船身最窄也有原本的 6%：正面、背面看的樣子）
 */
export function kDiv(k: number): number {
  return k < 0 ? Math.min(k, -0.06) : Math.max(k, 0.06)
}

/** 潛水艇在世界座標裡的範圍（畫的時候只看這個框裡的取樣點） */
export function subBounds(p: SubPose): [number, number, number, number] {
  const c = Math.abs(Math.cos(p.pitch))
  const s = Math.abs(Math.sin(p.pitch))
  // 局部的框：u -19.6～16.4，v -4.6～12.4（中心 u -1.6、v 3.9，半寬 18、半高 8.5）；左右照 k 縮放、翻過來
  const cu = -1.6 * p.k
  const cv = 3.9
  const hu = 18 * Math.max(Math.abs(p.k), 0.06)
  const hv = 8.5
  const cx = p.x + cu * Math.cos(p.pitch) - cv * Math.sin(p.pitch)
  const cy = p.y + cu * Math.sin(p.pitch) + cv * Math.cos(p.pitch)
  const ex = hu * c + hv * s
  const ey = hu * s + hv * c
  return [cx - ex, cy - ey, cx + ex, cy + ey]
}

/** 建表的時候（SubSprite）：會閃的東西一律標上它的材質，查表時看到這些材質就改成每格現算 */
let building = false

/** 會動、會閃的材質：查表查到這些就現算（舷窗、探照燈、航行燈、閃光燈、窗） */
export const LIVE = new Uint8Array(64)
for (const m of [MAT.PORT, MAT.LAMP, MAT.NAV_R, MAT.NAV_G, MAT.STROBE, MAT.GLASS]) LIVE[m] = 1
export const NOTHING = 255
const STILL: SubPose = { x: 0, y: 0, pitch: 0, k: 1, prop: 0, propSpeed: 0, t: 0, light: true, pingAge: Infinity }
// 表的範圍（局部座標；船尾後面的螺旋槳會轉，不放進表裡）
export const TU0 = U_STERN + 0.05
const TU1 = 16.4
export const TV0 = -4.6
const TV1 = 12.4

/**
 * 潛水艇的表：不會動的部分（船身打光、焊縫、鏽、指揮塔…）照取樣點大小先算好，每 mps / 2 公尺一格。
 * 畫的時候查表就好，只有螺旋槳、燈、舷窗、剛發完 ping 的聲納罩每格現算（shadeSub）。
 * 細節照取樣點大小決定（焊縫多粗、要不要畫鉚釘、污漬），所以密度、視窗大小變了（mps 變了）才重算
 */
export class SubSprite {
  private mps = -1
  private res = 1
  private nu = 0
  private nv = 0
  private val = new Float32Array(0)
  private mat = new Uint8Array(0)

  private build(mps: number): void {
    this.mps = mps
    const res = (this.res = mps / 2)
    const nu = (this.nu = Math.ceil((TU1 - TU0) / res))
    const nv = (this.nv = Math.ceil((TV1 - TV0) / res))
    if (this.val.length < nu * nv) {
      this.val = new Float32Array(nu * nv)
      this.mat = new Uint8Array(nu * nv)
    }
    building = true
    for (let b = 0, k = 0; b < nv; b++) {
      const v = TV0 + (b + 0.5) * res
      for (let a = 0; a < nu; a++, k++) {
        if (shadeSub(TU0 + (a + 0.5) * res, v, STILL, mps)) {
          this.val[k] = HIT.v
          this.mat[k] = HIT.m
        } else this.mat[k] = NOTHING
      }
    }
    building = false
    this.version++
  }

  /**
   * 表本身（GPU 版上傳成貼圖，查一樣的表）：nu × nv 格、每 res 公尺一格，從 (TU0, TV0) 開始；
   * mat 是 NOTHING 的不是潛水艇。version：重算一次加 1（mps 變了才重算）
   */
  table(mps: number): Readonly<SubTable> {
    if (mps !== this.mps) this.build(mps)
    const t = this.tab
    t.nu = this.nu
    t.nv = this.nv
    t.res = this.res
    t.val = this.val
    t.mat = this.mat
    t.version = this.version
    return t
  }

  private version = 0
  private readonly tab: SubTable = { nu: 0, nv: 0, res: 1, val: new Float32Array(0), mat: new Uint8Array(0), version: 0 }

  /** 跟 shadeSub() 一樣：(u, v) 是潛水艇的話回傳 true，亮度、材質在 HIT */
  shade(u: number, v: number, p: SubPose, mps: number): boolean {
    if (mps !== this.mps) this.build(mps)
    if (u < TU0) return shadeSub(u, v, p, mps)
    const a = Math.floor((u - TU0) / this.res)
    const b = Math.floor((v - TV0) / this.res)
    if (a < 0 || b < 0 || a >= this.nu || b >= this.nv) return false
    const k = b * this.nu + a
    const m = this.mat[k]
    if (m === NOTHING) return false
    if (LIVE[m] || (m === MAT.DOME && p.pingAge < 1.6)) return shadeSub(u, v, p, mps)
    HIT.v = this.val[k]
    HIT.m = m
    return true
  }
}

/** SubSprite 的表（GPU 版上傳成貼圖） */
export interface SubTable {
  nu: number
  nv: number
  res: number
  val: Float32Array
  mat: Uint8Array
  version: number
}

/**
 * 碰撞用的圓（局部座標 u、v 和半徑）：照畫出來的樣子擺（船身、指揮塔和上面的水平舵、桅杆、潛望鏡、船尾的舵、螺旋槳、
 * 船頭下面的探照燈）。每個圓都在輪廓裡面（最多凸出去 0.45 公尺），輪廓沒被圓蓋到的地方最多 0.45 公尺（舵的尖角），
 * 所以畫面上的潛水艇不會陷進岩壁，也不會被看不到的東西卡住。tests/level.test.ts 會檢查這兩個數字。
 * 這些圓是程式量輪廓、挑圓蓋滿算出來的（每個圓 = 輪廓裡的一點 + 到輪廓邊的距離），再手動補細的桅杆、水平舵
 */
export const HITBOX: readonly (readonly [number, number, number])[] = [
  // 螺旋槳、船尾的舵
  [-17.3, 2.3, 0.4], [-17.3, 0.8, 0.4], [-17.3, -2.2, 0.4], [-16.95, 1.65, 0.5], [-16.65, -0.15, 0.93],
  [-16.65, 1.65, 0.6], [-16.65, -1.95, 0.6], [-15.4, 3.6, 0.45], [-14.55, 2.55, 1.2], [-14.55, -2.55, 1.1],
  // 船身（後 → 前）
  [-13.05, 0.15, 2.75], [-11.25, 0.15, 2.52], [-7.95, 0.15, 3.77], [-7.05, 0.15, 3.89], [-3.75, 0.15, 3.9],
  [-3.15, -0.75, 3], [0.75, 1.35, 4.89], [4.65, 0.15, 3.9], [8.85, 0.15, 3.82], [11.2, 0.5, 2.95],
  [12.45, -0.15, 2.88], [13.05, -0.15, 2.62], [14.6, 0, 1.2], [11.25, -2.85, 1.19], [12.55, -3.55, 0.45],
  // 指揮塔、水平舵
  [1.05, 4.65, 3.5], [1.95, 5.55, 2.6], [-1.05, 7.35, 0.7], [4.35, 5.85, 0.3], [5.0, 6.0, 0.3], [5.6, 6.0, 0.3], [6.1, 6.0, 0.3],
  // 桅杆、潛望鏡
  [-0.75, 9.15, 0.4], [0.5, 8.9, 0.35], [0.5, 9.9, 0.35], [0.5, 10.9, 0.35], [0.5, 11.3, 0.3], [2.5, 9.0, 0.45], [2.55, 10.35, 0.34],
]

/** 俯仰最多幾度（弧度；world.ts 限制 ±0.14，加上畫面的微微晃動）、上下浮動最多多少（公尺） */
export const PITCH_MAX = 0.155
export const BOB_MAX = 0.23

/**
 * 碰撞圓在所有俯仰角、上下浮動、朝左朝右之下蓋到的範圍（相對潛水艇的原點，世界座標的方向）：[左, 右, 下, 上]。
 * 關卡的通道照這個挖（level/plan.ts）：潛水艇的原點沿著路線走，整個框都在水裡，所以一定過得去；
 * 潛水艇會轉身，所以左右一樣寬（船尾比船頭長的那一邊）。轉身的時候船身變短，只會更小
 */
export function hitEnvelope(): [number, number, number, number] {
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (let k = 0; k <= 16; k++) {
    const a = -PITCH_MAX + (2 * PITCH_MAX * k) / 16
    const c = Math.cos(a)
    const s = Math.sin(a)
    for (const [u0, v, r] of HITBOX) {
      for (const u of [u0, -u0]) {
        const x = u * c - v * s
        const y = u * s + v * c
        x0 = Math.min(x0, x - r)
        x1 = Math.max(x1, x + r)
        y0 = Math.min(y0, y - r - BOB_MAX)
        y1 = Math.max(y1, y + r + BOB_MAX)
      }
    }
  }
  return [x0, x1, y0, y1]
}

/** 閃光燈：period 秒閃一次，每次亮 on 秒（前後淡入淡出一點） */
export function blink(t: number, period: number, on: number, phase = 0): number {
  const x = (((t + phase) % period) + period) % period
  if (x > on + 0.12) return 0
  if (x < on) return 1
  return 1 - (x - on) / 0.12
}

/** 船身表面的亮度（旋轉體的法向量打光） */
function hullLight(u: number, v: number, hh: number): number {
  const slope = (hullHalf(u + 0.05) - hullHalf(u - 0.05)) / 0.1
  const ny = Math.max(-1, Math.min(1, v / hh))
  const nz = Math.sqrt(Math.max(0, 1 - ny * ny))
  const k = 1 / Math.sqrt(1 + slope * slope)
  const nx = -slope * k
  const nyy = ny * k
  const nzz = nz * k
  const diff = Math.max(0, (nx * LX + nyy * LY + nzz * LZ) / LN)
  const r1 = 1 - nzz
  const rim = r1 * r1
  // 高光：c^32（連乘五次平方，比 Math.pow 快很多）
  let c = Math.max(0, (nx * HX + nyy * HY + nzz * HZ0) / HN)
  c *= c
  c *= c
  c *= c
  c *= c
  c *= c
  return 0.13 + 0.48 * diff + 0.3 * rim + 0.42 * c
}

/** 平的板子（指揮塔、垂直舵）：上面亮一點、靠近輪廓的地方有一圈亮邊 */
function plate(edgeDist: number, up: number, mps: number): number {
  const rimW = Math.max(0.22, 1.2 * mps)
  return 0.3 + 0.14 * up + (edgeDist < rimW ? 0.2 * (1 - edgeDist / rimW) : 0)
}

/**
 * 局部座標 (u, v) 是潛水艇的哪裡：打到了回傳 true，亮度、材質在 HIT。
 * mps：一個取樣點多寬（公尺），細節（焊縫、鉚釘）照這個決定畫多細、要不要畫
 */
export function shadeSub(u: number, v: number, p: SubPose, mps: number): boolean {
  // ── 螺旋槳（船尾後面） ──
  if (u < U_STERN + 0.05) return prop(u, v, p, mps)
  const hh = hullHalf(u)
  const av = Math.abs(v)
  const lineW = Math.max(0.07, 0.55 * mps) // 細線（焊縫、窗框）至少一個取樣點寬

  // ── 側面的水平舵（在船身前面，側面看是一條細線） ──
  if (u < -11.3 && av < 0.26) {
    const nose = u > -11.55 ? Math.hypot(u + 11.55, v) < 0.26 : true
    if (nose) {
      HIT.v = v > 0.06 ? 0.58 : v < -0.08 ? 0.24 : 0.42
      HIT.m = MAT.HULL
      return true
    }
  }

  // ── 船身 ──
  if (av < hh) {
    let val = hullLight(u, v, hh)
    let m: number = MAT.HULL
    const dome = u > 13.2
    // 污漬、刮痕：很淡的紋理，只在密的時候畫（格子大的時候一點點明暗差就會換字，整片船身變得花花的）
    const grime = 0.1 * Math.min(1, Math.max(0, (0.2 - mps) / 0.1))
    if (grime > 0) val *= 1 - grime + 2 * grime * vnoise2(u * 1.4, v * 2.1, 7)
    if (dome) {
      m = MAT.DOME
      if (u < 13.2 + lineW) val *= 0.55 // 聲納罩的接縫
      const f = Math.exp(-p.pingAge / 0.3)
      if (f > 0.01) val += 1.1 * f
    } else {
      // 下半部的舊漆
      if (v < -1.7) {
        m = MAT.HULL_RUST
        val *= 0.82
        if (Math.abs(v + 1.7) < lineW) val *= 0.6 // 漆的交界
      }
      // 焊縫：直的每 2.6 公尺一條、橫的一條
      const fu = u - 0.4
      const seam = fu - Math.round(fu / 2.6) * 2.6
      // 焊縫：格子大的時候淡一點（只是規律的一點點變化，不要像一道道裂縫）
      const seamK = mps > 0.18 ? 0.84 : 0.7
      if (Math.abs(seam) < lineW * 0.5 && u > -14.5 && u < 12.8) val *= seamK
      if (Math.abs(v + 1.25) < lineW * 0.5 && u > -13 && u < 12) val *= seamK + 0.02
      // 鉚釘：密度夠（取樣點小於 14 公分）才畫，沿著焊縫每 0.55 公尺一顆
      if (mps < 0.14 && Math.abs(seam) < 0.5 && Math.abs(seam) > 0.18) {
        const rv = v - Math.round(v / 0.55) * 0.55
        const ru = Math.abs(seam) - 0.32
        if (ru * ru + rv * rv < 0.07 * 0.07) val += 0.25
      }
      // 舷窗下面的鏽痕
      for (const pu of PORTS) {
        const du = u - pu
        if (Math.abs(du) < 0.22 && v < PORT_V - RIM_R && v > -2.4) val *= 0.78 + 0.1 * vnoise2(u * 6, v * 2, 3)
        // 舷窗：玻璃（暖色的燈）＋銅框
        const dv = v - PORT_V
        const d2 = du * du + dv * dv
        if (d2 < RIM_R * RIM_R) {
          if (d2 < PORT_R * PORT_R) {
            // 玻璃：艙裡的燈，比船身亮很多（光暈會把它暈開）
            HIT.v = portGlow(pu, p.t) * (1.02 + 0.14 * (1 - Math.sqrt(d2) / PORT_R)) + (dv > 0.15 && du < 0 ? 0.1 : 0)
            HIT.m = MAT.PORT
          } else {
            // 銅框：比船身暗，亮的玻璃才跳得出來
            HIT.v = 0.3 + (dv > 0 ? 0.12 : 0)
            HIT.m = MAT.PROP
          }
          return true
        }
      }
    }
    HIT.v = val
    HIT.m = m
    return true
  }

  // ── 甲板上的平台（船身上面一條平平的凸起） ──
  if (v > 0 && u > -11.5 && u < 10.5 && v < hh + 0.3) {
    HIT.v = v > hh + 0.3 - lineW ? 0.62 : 0.4
    HIT.m = MAT.HULL
    return true
  }
  // 艙口
  if (v > 0 && u > -7.2 && u < -6.0 && v < hh + 0.72) {
    HIT.v = v > hh + 0.72 - lineW ? 0.6 : Math.abs(u + 6.6) > 0.6 - lineW ? 0.5 : 0.34
    HIT.m = MAT.HULL
    return true
  }

  // ── 探照燈（船頭下面） ──
  if (v < 0 && u > 10.5 && u < 12.6) {
    const cy = LAMP_V
    const lu = (u - 11.5) / 1.05
    const lv = (v - cy) / 0.58
    if (lu * lu + lv * lv < 1 || (u > 11.5 && Math.abs(v - cy) < 0.5)) {
      if (u > LAMP_U - 0.3) {
        HIT.v = p.light ? 1.25 : 0.22
        HIT.m = MAT.LAMP
      } else {
        HIT.v = 0.3 + (v > cy ? 0.15 : 0) + (u > LAMP_U - 0.3 - lineW ? 0.15 : 0)
        HIT.m = MAT.HULL
      }
      return true
    }
  }

  // ── 指揮塔、上面的桅杆 ──
  if (v > HULL_R - 0.6 && v < SAIL_TOP + 3.7 && u > -3.6 && u < 6.3) {
    if (sail(u, v, p, mps, lineW)) return true
  }

  // ── 船尾的垂直舵 ──
  if (u < -11.4) {
    if (v > 0) {
      const root = hullHalf(u)
      const tip = 4.0
      if (v > root - 0.2 && v < tip && u > -15.6) {
        const s = (v - root) / (tip - root)
        const le = -11.6 + (-13.8 + 11.6) * Math.min(1, Math.max(0, s))
        if (u < le) {
          // 白色閃光燈在頂上
          const sd = Math.hypot(u + 15.2, v - 3.72)
          if (sd < 0.24) {
            const f = Math.max(blink(p.t, 2.4, 0.07), blink(p.t, 2.4, 0.07, -0.22))
            HIT.v = 0.35 + 1.0 * f
            HIT.m = f > 0.05 || building ? MAT.STROBE : MAT.HULL
            return true
          }
          HIT.v = plate(Math.min(le - u, u + 15.6, tip - v), s, mps)
          HIT.m = MAT.HULL
          return true
        }
      }
    } else {
      const root = -hullHalf(u)
      const tip = -3.5
      if (v < root + 0.2 && v > tip && u > -15.6) {
        const s = (root - v) / (root - tip)
        const le = -11.9 + (-13.9 + 11.9) * Math.min(1, Math.max(0, s))
        if (u < le) {
          HIT.v = plate(Math.min(le - u, u + 15.6, v - tip), 0.2 - 0.6 * s, mps) * 0.85
          HIT.m = MAT.HULL_RUST
          return true
        }
      }
    }
  }
  return false
}

/** 第 pu 個舷窗的燈：大致穩定，慢慢有一點起伏；u = -0.6 那個接觸不良，偶爾會閃 */
export function portGlow(pu: number, t: number): number {
  const k = pu * 1.37
  const base = 0.9 + 0.07 * Math.sin(t * 0.9 + k) + 0.04 * Math.sin(t * 2.3 + k * 2.1)
  if (pu === -0.6) {
    // 接觸不良：一陣一陣地閃
    const burst = vnoise2(t * 0.6, 3.3, 99)
    if (burst > 0.62) return Math.sin(t * 47) > 0 ? base : 0.25
  }
  return base
}

function sail(u: number, v: number, p: SubPose, mps: number, lineW: number): boolean {
  // 水平舵（從指揮塔前緣伸出去的一片，側面看是一條比較粗的線，在指揮塔前面）
  if (Math.abs(v - PLANE_V) < 0.22 && u > 1.0 && u < 6.1) {
    const nose = u > 5.88 ? Math.hypot(u - 5.88, v - PLANE_V) < 0.22 : true
    if (nose) {
      HIT.v = v > PLANE_V + 0.06 ? 0.66 : v < PLANE_V - 0.08 ? 0.26 : 0.46
      HIT.m = MAT.HULL
      return true
    }
  }
  if (v <= SAIL_TOP) {
    const s = Math.max(0, (v - HULL_R) / (SAIL_TOP - HULL_R))
    const back = SAIL_U0 + (SAIL_T0 - SAIL_U0) * s
    const front = SAIL_U1 + (SAIL_T1 - SAIL_U1) * s
    if (u < back || u > front) return false
    // 前緣上面的圓角
    const cu = SAIL_T1 - SAIL_ROUND
    const cv = SAIL_TOP - SAIL_ROUND
    if (u > cu && v > cv && Math.hypot(u - cu, v - cv) > SAIL_ROUND) return false
    // 綠色的航行燈（右舷）
    const nd = Math.hypot(u - 3.75, v - (HULL_R + 1.2))
    if (nd < 0.27) {
      HIT.v = 1.1
      HIT.m = MAT.NAV_G
      return true
    }
    // 窗：上面一排，三片，中間有窗框
    const wv0 = SAIL_TOP - 1.5
    const wv1 = SAIL_TOP - 0.8
    const wu0 = SAIL_T0 + 1.1
    const wu1 = SAIL_T1 - 0.45
    if (v > wv0 && v < wv1 && u > wu0 && u < wu1) {
      const pane = (u - wu0) / ((wu1 - wu0) / 3)
      const mull = Math.abs(pane - Math.round(pane)) * ((wu1 - wu0) / 3)
      if (mull < Math.max(0.09, 0.5 * mps) && pane > 0.5 && pane < 2.5) {
        HIT.v = 0.22
        HIT.m = MAT.HULL
      } else {
        HIT.v = 0.82 + 0.12 * ((v - wv0) / (wv1 - wv0)) + 0.05 * Math.sin(p.t * 0.7 + pane)
        HIT.m = MAT.GLASS
      }
      return true
    }
    const edge = Math.min(u - back, front - u, SAIL_TOP - v)
    let val = plate(edge, s, mps)
    if (v < HULL_R + 0.35) val *= 0.7 // 跟船身接的地方比較暗
    if (Math.abs(v - (SAIL_TOP - 2.2)) < lineW * 0.5) val *= 0.72 // 一條焊縫
    HIT.v = val * (0.92 + 0.16 * vnoise2(u * 1.2, v * 1.2, 11))
    HIT.m = MAT.HULL
    return true
  }
  // 指揮塔上面：潛望鏡、天線、呼吸管
  const h = v - SAIL_TOP
  if (u > 2.3 && u < 2.62 && h < 2.5) return mast(u, 2.3, 2.62, 0.5)
  if (u > 2.3 && u < 3.15 && h > 2.15 && h < 2.7) {
    HIT.v = u > 3.0 ? 0.15 : h > 2.7 - lineW ? 0.65 : 0.45
    HIT.m = MAT.HULL
    return true
  }
  if (u > 0.33 && u < 0.53 && h < 3.3) return mast(u, 0.33, 0.53, 0.42)
  const rd = Math.hypot(u - 0.43, h - 3.45)
  if (rd < 0.22) {
    const f = blink(p.t, 1.6, 0.18)
    HIT.v = 0.3 + 0.95 * f
    HIT.m = MAT.NAV_R
    return true
  }
  if (u > -0.95 && u < -0.5 && h < 1.5) return mast(u, -0.95, -0.5, 0.4)
  if (u > -1.05 && u < -0.4 && h >= 1.5 && h < 1.72) {
    HIT.v = 0.52
    HIT.m = MAT.HULL
    return true
  }
  void mps
  return false
}

/** 細細的桅杆：中間亮、兩邊暗一點（圓柱） */
function mast(u: number, u0: number, u1: number, base: number): boolean {
  const c = (u - u0) / (u1 - u0)
  HIT.v = base * (0.7 + 0.6 * (1 - Math.abs(c - 0.4) * 1.6))
  HIT.m = MAT.HULL
  return true
}

/** 螺旋槳：軸、轂、五片葉。葉片繞著軸轉，側面看是長短、寬窄一直變的葉子；轉快了糊成淡淡的一片 */
function prop(u: number, v: number, p: SubPose, mps: number): boolean {
  // 轂：從船尾收成一個圓錐，尾端圓的
  if (u > -17.5) {
    const t = (U_STERN - u) / 1.5
    const r = 0.56 - 0.32 * t
    if (Math.abs(v) < r) {
      HIT.v = 0.42 + (v > 0 ? 0.18 * (v / r) : -0.12) + (Math.abs(v) > r - Math.max(0.08, mps) ? 0.12 : 0)
      HIT.m = MAT.PROP
      return true
    }
  }
  const du = u - PROP_U
  if (Math.abs(du) > 0.75 || Math.abs(v) > PROP_R) return false
  const blur = Math.min(1, Math.max(0, (Math.abs(p.propSpeed) - 5) / 10))
  let hit = 0
  for (let k = 0; k < BLADES; k++) {
    const ph = p.prop + (k * Math.PI * 2) / BLADES
    const c = Math.cos(ph)
    const s = Math.sin(ph)
    const tipV = PROP_R * c
    // v 在轂到葉尖之間（葉片朝上 c > 0、朝下 c < 0）
    const span = v / tipV
    if (!(span > 0.15 && span < 1)) continue
    // 葉片的寬（側面看）：朝著鏡頭時看到的是葉面（寬），朝上下時看到的是側邊（窄）；葉尖收圓
    const w = (0.18 + 0.55 * Math.abs(s)) * Math.sin(Math.PI * Math.min(1, span ** 0.8)) + 0.06
    if (Math.abs(du + 0.1 * c) > w) continue
    // 前面的葉子（朝著鏡頭）亮、後面的暗
    const val = s > 0 ? 0.62 + 0.15 * (1 - span) : 0.3
    if (val > hit) hit = val
  }
  if (hit > 0) {
    HIT.v = hit * (1 - 0.55 * blur) + 0.08 * blur
    HIT.m = MAT.PROP
    return true
  }
  if (blur > 0.05 && Math.abs(du) < 0.55) {
    // 轉得很快：葉子掃過的範圍糊成淡淡的一片
    HIT.v = 0.12 * blur
    HIT.m = MAT.PROP
    return true
  }
  return false
}
