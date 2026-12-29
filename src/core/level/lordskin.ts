/**
 * 井主怎麼畫（行為在 lord.ts，身體和斗篷的形狀在 lordcloth.ts）。造型照使用者給的參考圖：一個披著黃色破斗篷的東西，兜帽裡一片黑，
 * 捲捲的觸手從斗篷底下伸出來，脖子上掛一條用千眼做的項鍊（一顆一顆的眼睛串起來，墜子是一團）。
 *   平常：兜帽裡什麼都看不到，只有項鍊的眼睛在看你（顏色跟千眼一樣：綠 睡著、黃 在找；越瘋睜開越多顆）
 *   快瘋的時候：兜帽裡的紅眼睛露出來、牠身邊冒出一堆紅眼睛的幻象（Lord 的 lx、ly）
 * 試過、使用者不要的：圓腦袋加細觸鬚（像章魚）、只有一顆長滿牙的大頭、有手爪和翅膀的克蘇魯、平面的斗篷（轉身是壓扁再翻面）。
 *
 * 牠是立體的：斗篷和兜帽是一片一片的三角形，觸手、眼睛都有自己的前後（z，往鏡頭是正的），誰擋住誰看 z。
 * 光也照面向哪裡算：朝著光的那一面亮、皺摺裡面暗，轉身的時候明暗跟著走。
 *
 * 姿勢（LordPose）CPU 算一次，兩個版本用同一份；GPU 版在 platform/gpu/glsl.ts（ALIEN_QUAD 的 u_kind 17～20、LORD_AT），
 * 公式照抄這裡，改了要一起改。
 *
 * 挑字跟潛水艇、岩石一樣，照畫質走（千眼的圓點、異文的外星字是牠們自己的）。以前牠用點字，一格塞 8 個點，看起來密度高了好幾倍，
 * 使用者說畫風差太多。明暗要拉得開（皺摺凹處接近全黑）：字母比點字粗，中間的灰會糊成一片。
 * 一樣是三種光：探照燈照到的布和皮、自己發的光（很暗的一層，關了燈看得到輪廓；眼睛）、聲納掃過去的回波（eyeskin.ts 的 BeastSkin）
 */
import { type Field, OBJ, SY } from '../field'
import { MAT } from '../grid'
import { clamp, hash1, smoothstep, VNoise } from '../noise'
import type { World } from '../world'
import { BeastSkin, type Bounds } from './eyeskin'
import { eyeAt, LIES, LORD, type Lord } from './lord'
import { FC, FOLD, FR, HC, HOOD0, HR, LIP, type LordCloth, NVERT, REST, WARP } from './lordcloth'

const TAU = Math.PI * 2
const mix = (a: number, b: number, k: number): number => a + (b - a) * k

/**
 * 斗篷底下的觸手（一條跟著布的一欄，lordcloth.ts 的 LIMB；一左一右一對一對的，轉到哪邊都好看）：
 * 鑽出下襬以後往上斜多少（弧度）、露在外面多長、多粗、末端捲幾弧度（正的往上捲）、捲的那一面斜多少、會不會伸向船
 */
const ARMS = [
  [0.1, 42, 2.7, 5, 0.35, 1],
  [0.1, 42, 2.7, 5, -0.35, 1],
  [-0.05, 32, 2.8, 5, -0.3, 0],
  [-0.05, 32, 2.8, 5, 0.3, 0],
  [0.55, 34, 2.6, 4.8, 0.25, 0],
  [0.55, 34, 2.6, 4.8, -0.25, 0],
  [0, 32, 2.8, 4.8, 0.35, 0],
  [0, 32, 2.8, 4.8, -0.35, 0],
  [0.4, 28, 2.4, 4.6, 0.3, 0],
  [0.4, 28, 2.4, 4.6, -0.3, 0],
] as const
/** 一條幾個點：斗篷裡面的、露在外面的 */
const NIN = 10
const NP = NIN + 18
/** 從布的幾成高（0 領口、1 下襬）開始：在胸口裡面，布掀得再高也看不到頭 */
const ARM_TOP = 0.24
/** 斗篷裡面併成一束身體：每一條離中間多遠；靠近下襬以後離布的裡面多遠（公尺，再加上自己的粗細） */
const TRUNK = 2.2
const UNDER = 0.7
const STALK = [4, 22] as const
/** 兩顆吸盤隔多遠（除以那裡的粗細） */
export const GAP = 1.3
/** 吸盤那一面往鏡頭這邊偏一點：不然平平捲著的時候剛好在邊上，看不到 */
const FACE = 0.8
/** 斗篷下面的有幾截、一共幾截（再加解夢的四條） */
export const NBACK = ARMS.length * (NP - 1)
export const NSEG = NBACK + STALK[0] * (STALK[1] - 1)

/** 項鍊：兩邊各幾顆、墜子（中間一顆大的、外面一圈） */
const CHAIN = 7
const CHARM = 7
/** 兜帽裡的眼睛：在臉的哪裡（往牠的左手邊、往上）、一半多寬、往哪邊斜（兩隻大的往中間壓低，很兇）、多瘋才睜開 */
const HOOD_EYES = [[2.35, 0.7, 2.1, -0.36, 0.55], [-2.35, 0.7, 2.1, 0.36, 0.58], [0, 3.7, 0.9, 0, 0.74], [2, -2.6, 0.8, -0.2, 0.8], [-2.1, -2.9, 0.9, 0.2, 0.84], [0.1, -4.4, 0.65, 0, 0.92]] as const
/** 兜帽裡的眼睛離頭的中間多前面（剛好在帽緣裡面） */
const FACE_F = 3.1
/** 眼睛：解夢的四隻、幻象，然後（從第 NFRONT 隻開始）項鍊、兜帽裡的 */
export const NFRONT = 4 + LIES
export const NFACE = 2 * CHAIN + CHARM + HOOD_EYES.length
export const NLOOK = NFRONT + NFACE
/** 眼睛的種類（lid）：只有一條縫、千眼的泡泡、解夢的（有眼眶）；顏色（hot） */
export const LID = { SLIT: 0, BUBBLE: 1, DREAM: 2 } as const
export const HOT = { YELLOW: 0, RED: 1, GREEN: 2 } as const

/** GPU 版：在 u_data 裡佔幾個像素：身體 3 個、一截 4 個、一隻眼睛 3 個、網子的一個點 2 個 */
export const LORD_AT = { BODY: 0, SEG: 3, LOOK: 3 + 4 * NSEG, MESH: 3 + 4 * NSEG + 3 * NLOOK } as const
export const LORD_TEX = LORD_AT.MESH + 2 * NVERT
/** z → 深度：DEPTH[0] - DEPTH[1] × z（夾在 ±DEPTH[2] 公尺；比所有小東西都近） */
export const DEPTH = [0.465, 0.0005, 88] as const
/** 解夢的觸手、幻象、解夢的眼睛一律在前面 */
const Z_STALK = 60
const Z_LIE = 70
const Z_DREAM = 80

/** 布的髒污、破洞用的雜訊種子 */
export const CLOTH_SEED = [95, 96] as const
/** 眼睛的各部分，除以眼睛一半寬：虹膜、瞳孔（左右、上下）、眼眶（左右、上下） */
export const EYE = { IRIS: 0.5, PX: 0.35, PY: 0.115, SX: 1.2, SY: 0.86 } as const
/** 解夢的眼睛：要一眼看得出牠在看哪裡，所以眼珠縮成這個倍率、動得比較遠 */
export const WIDE = 0.68
/** 解夢的眼睛一半多寬（公尺） */
const DREAM_R = 6.4

/** 現在的姿勢。一截觸手：頭尾在哪裡、多粗、從根算起第幾顆吸盤、這一截有幾顆、多亮、花紋的先後、吸盤朝哪裡、出現幾成 */
export class LordPose implements Bounds {
  x0 = 0
  x1 = 0
  y0 = 0
  y1 = 0
  /** 出現幾成；整隻自己發的光多亮；觸手的光跑到哪裡（一圈）；多瘋才有的紅光；船在哪裡（探照燈從那裡照過來） */
  show = 0
  lum = 1
  pulse = 0
  ember = 0
  tx = 0
  ty = 0
  /** 自己發的光像是從哪裡照的：前面、上面、靠船的那一邊 */
  kx = 0
  ky = 0
  kz = 0
  cloth: LordCloth | null = null
  readonly ax = new Float64Array(NSEG)
  readonly ay = new Float64Array(NSEG)
  readonly az = new Float32Array(NSEG)
  readonly ar = new Float32Array(NSEG)
  readonly bx = new Float64Array(NSEG)
  readonly by = new Float64Array(NSEG)
  readonly bz = new Float32Array(NSEG)
  readonly br = new Float32Array(NSEG)
  readonly arc = new Float32Array(NSEG)
  readonly len = new Float32Array(NSEG)
  /** 圓頭蓋出去的那一點，花紋最多再往前、往後算幾截長 */
  readonly cap = new Float32Array(NSEG)
  readonly k = new Float32Array(NSEG)
  readonly ph = new Float32Array(NSEG)
  readonly su = new Float32Array(NSEG)
  readonly sz = new Float32Array(NSEG)
  readonly fade = new Float32Array(NSEG)
  /** 眼睛：在哪裡、一半多寬、睜開幾成、看哪裡（除以一半寬）、多亮、種類（LID）、顏色（HOT）、出現幾成 */
  readonly ex = new Float64Array(NLOOK)
  readonly ey = new Float64Array(NLOOK)
  readonly ez = new Float32Array(NLOOK)
  readonly er = new Float32Array(NLOOK)
  readonly eo = new Float32Array(NLOOK)
  readonly gx = new Float32Array(NLOOK)
  readonly gy = new Float32Array(NLOOK)
  readonly el = new Float32Array(NLOOK)
  readonly lid = new Uint8Array(NLOOK)
  readonly hot = new Uint8Array(NLOOK)
  readonly ef = new Float32Array(NLOOK)
  /** 一條縫的眼睛往哪邊斜；斜斜地看過去窄成幾成 */
  readonly ea = new Float32Array(NLOOK)
  readonly es = new Float32Array(NLOOK).fill(1)

  /** 現在排到第幾截；一條觸手的點、吸盤朝哪裡先算在這裡 */
  private n = 0
  private readonly px = new Float64Array(NP)
  private readonly py = new Float64Array(NP)
  private readonly pz = new Float64Array(NP)
  /** 多亮：斗篷裡面越往上越暗 */
  private readonly pk = new Float64Array(NP)
  private readonly pr = new Float64Array(NP)
  private readonly wx = new Float64Array(NP)
  private readonly wy = new Float64Array(NP)
  private readonly wz = new Float64Array(NP)
  private readonly at = { x: 0, y: 0 }
  private readonly v = new Float64Array(6)

  private grow(x: number, y: number, r: number): void {
    this.x0 = Math.min(this.x0, x - r)
    this.x1 = Math.max(this.x1, x + r)
    this.y0 = Math.min(this.y0, y - r)
    this.y1 = Math.max(this.y1, y + r)
  }

  update(L: Lord, w: World): void {
    const { t } = w
    const { show, tx, ty } = L
    const C = (this.cloth = L.cloth)
    this.x0 = this.y0 = Infinity
    this.x1 = this.y1 = -Infinity
    this.n = 0
    // 關著燈、眼睛適應黑暗以後看得最清楚（跟千眼一樣）；越瘋牠越亮
    this.lum = Math.max(0.6 + 0.4 * smoothstep(0, 1, w.lampOn ? 0 : Math.max(w.dark, 0.35)), 0.6 + 0.55 * smoothstep(0.3, 0.9, L.eyes))
    this.pulse = (t * 2.1) % TAU
    this.show = show
    this.tx = tx
    this.ty = ty
    // 被撞的那一下也會露出紅眼睛
    const mad = Math.max(L.eyes, t - L.ramT < 2 ? 1 : 0)
    this.ember = smoothstep(0.5, 1, mad)
    if (show > 0.02) {
      if (!C.ready) C.step(t, 0, L.x, L.y, tx, ty, L.eyes)
      // 先有布的樣子，觸手跟著布排好，布再披到觸手上
      const fresh = C.weave(t)
      for (let n = 0; n < ARMS.length; n++) this.tentacle(L, C, t, n, show, fresh)
      if (fresh) C.finish(t)
      const { px, py } = C
      let x0 = Infinity
      let x1 = -Infinity
      let y0 = Infinity
      let y1 = -Infinity
      for (let k = 0; k < NVERT; k++) {
        const x = px[k]
        const y = py[k]
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
      this.grow(x0, y0, 0)
      this.grow(x1, y1, 0)
    } else this.fade.fill(0, 0, NBACK)
    this.n = NBACK
    const kx = 0.62 * (Math.cos(C.yaw) / Math.cos(REST))
    const q = 1 / Math.hypot(kx, 0.5, 0.66)
    this.kx = kx * q
    this.ky = 0.5 * q
    this.kz = 0.66 * q
    for (let n = 0; n < STALK[0]; n++) this.stalk(L, t, n)

    // ── 眼睛 ──
    const wrong = t - L.wrongT < 0.45 ? HOT.RED : HOT.YELLOW
    for (let k = 0; k < 4; k++) {
      eyeAt(k, L.grip, this.at)
      const a = L.gaze[k]
      // 眼珠稍微晃一下，看起來是活的
      const j = 0.03 * Math.sin(t * 2.3 + 2 * k)
      this.look(k, tx + this.at.x, ty + this.at.y, Z_DREAM, DREAM_R, L.lids, 0.58 * Math.cos(a) + j, 0.3 * Math.sin(a), 1.15, LID.DREAM, wrong, smoothstep(0.7, 1, L.grip))
    }
    // 幻象：看著船
    for (let k = 0; k < LIES; k++) {
      const dx = tx - L.lx[k]
      const dy = ty - L.ly[k]
      const q = Math.hypot(dx, dy) || 1
      this.ea[4 + k] = 0.5 * hash1(k, 553) - 0.25
      this.look(4 + k, L.lx[k], L.ly[k], Z_LIE + 0.1 * k, L.lr[k], L.lo[k], (0.36 * dx) / q, (0.18 * dy) / q, 0.85, LID.SLIT, HOT.RED, L.lo[k])
    }
    this.jewel(L, C, t, tx, ty, show, mad)
  }

  /** 掛在身上的：項鍊（貼著布、跟著布動）、兜帽裡的紅眼睛（跟著頭轉） */
  private jewel(L: Lord, C: LordCloth, t: number, tx: number, ty: number, show: number, mad: number): void {
    const { v } = this
    const d = Math.hypot(tx - C.bx, ty - C.by) || 1
    const gx = (tx - C.bx) / d
    const gy = (ty - C.by) / d
    const on = show > 0.02
    for (let k = 0; k < 2 * CHAIN; k++) {
      // 從脖子兩邊垂下來
      const h = ((k % CHAIN) + 0.4) / (CHAIN + 0.35)
      if (on) C.onCloth((k < CHAIN ? 1 : -1) * (1.2 - 1.02 * h), 0.09 + 0.17 * h ** 0.85, 0.35, v)
      this.bead(L, t, k, v[0], v[1], v[2] + 0.4, 0.82, gx, gy, show)
    }
    // 墜子：一團千眼，輕輕晃
    if (on) C.onCloth(0.07 * Math.sin(t * 0.8), 0.31, 1.3, v)
    const cx = v[0]
    const cy = v[1]
    const cz = v[2]
    const c = Math.cos(C.yaw)
    const s = Math.sin(C.yaw)
    for (let k = 0; k < CHARM; k++) {
      const last = k === CHARM - 1
      const a = (k / (CHARM - 1)) * TAU + 0.3 + 0.12 * Math.sin(t * 0.7)
      const r = last ? 0 : 3 + 0.15 * Math.sin(t * 1.3 + 2 * k)
      const l = r * Math.cos(a)
      this.bead(L, t, 2 * CHAIN + k, cx - s * l + (last ? 0.9 * c : 0), cy + r * Math.sin(a), cz + c * l + (last ? 0.9 * s : 0) + 0.5, last ? 2.4 : 1.3 + 0.25 * hash1(k, 551), gx, gy, show)
    }
    // 兜帽裡的紅眼睛
    const wide = Math.max(0.25, Math.sin(C.head))
    for (let k = 0; k < HOOD_EYES.length; k++) {
      const [l, u, r, tilt, at] = HOOD_EYES[k]
      const o = smoothstep(at, at + 0.12, mad)
      const i = NFRONT + 2 * CHAIN + CHARM + k
      if (on) {
        const e = C.headTo(FACE_F, u, l)
        C.see(e[0], e[1], e[2], v)
      }
      this.ea[i] = tilt
      this.es[i] = wide
      this.look(i, v[0], v[1], v[2], r, o * (0.9 + 0.1 * Math.sin(t * 0.9 + k)), 0.3 * gx, 0.14 * gy, 1.6, LID.SLIT, HOT.RED, show * o)
    }
  }

  /** 項鍊的一顆（千眼的泡泡）：睡著的時候半閉、發綠；越瘋睜開越多顆、變黃（紅的留給兜帽裡的和幻象） */
  private bead(L: Lord, t: number, k: number, x: number, y: number, z: number, r: number, gx: number, gy: number, fade: number): void {
    const h = hash1(k, 552)
    const hot = L.eyes > 0.03 + 0.4 * h ? HOT.YELLOW : HOT.GREEN
    const u = t / (4 + 4 * h) + 7 * h
    const blink = 1 - smoothstep(0, 0.02, u - Math.floor(u)) * (1 - smoothstep(0.03, 0.06, u - Math.floor(u)))
    this.look(NFRONT + k, x, y, z, r, hot === HOT.GREEN ? 0.42 : blink, 0.34 * gx, 0.34 * gy, 1, LID.BUBBLE, hot, fade)
  }

  private look(i: number, x: number, y: number, z: number, r: number, open: number, gx: number, gy: number, lum: number, lid: number, hot: number, fade: number): void {
    this.ex[i] = x
    this.ey[i] = y
    this.ez[i] = z
    this.er[i] = r
    this.eo[i] = open
    this.gx[i] = gx
    this.gy[i] = gy
    this.el[i] = lum
    this.lid[i] = lid
    this.hot[i] = hot
    this.ef[i] = fade
    if (fade > 0.02) this.grow(x, y, 1.3 * r)
  }

  /** 一條的點（px、py、pz、pr）和吸盤朝哪裡（wx、wy、wz）都算好了，一截一截排進去 */
  private put(N: number, ph: number, fade: number): void {
    const { px, py, pz, pk, pr, wx, wy, wz } = this
    let arc = 0
    for (let q = 0; q < N - 1; q++) {
      const i = this.n++
      const L3 = Math.hypot(px[q + 1] - px[q], py[q + 1] - py[q], pz[q + 1] - pz[q])
      const len = L3 / (GAP * 0.5 * (pr[q] + pr[q + 1]))
      this.ax[i] = px[q]
      this.ay[i] = py[q]
      this.az[i] = pz[q]
      this.ar[i] = pr[q]
      this.bx[i] = px[q + 1]
      this.by[i] = py[q + 1]
      this.bz[i] = pz[q + 1]
      this.br[i] = pr[q + 1]
      this.arc[i] = arc
      this.len[i] = len
      this.cap[i] = pr[q] / Math.max(L3, 1e-3)
      this.k[i] = 0.5 * (pk[q] + pk[q + 1])
      this.ph[i] = ph
      // 吸盤朝哪裡，換成「管子上偏哪一邊、朝鏡頭多少」
      const dx = px[q + 1] - px[q]
      const dy = py[q + 1] - py[q]
      const l2 = Math.hypot(dx, dy) || 1
      const u = (-wx[q] * dy + wy[q] * dx) / l2
      const z = wz[q] + FACE
      const m = Math.hypot(u, z) || 1
      this.su[i] = u / m
      this.sz[i] = z / m
      this.fade[i] = fade
      if (fade > 0.02) this.grow(px[q], py[q], pr[q])
      arc += len
    }
    if (fade > 0.02) this.grow(px[N - 1], py[N - 1], pr[N - 1])
  }

  /**
   * 斗篷底下的一條觸手。裡面那一段：從胸口開始，十條併成一束往下，越靠近下襬越貼著布的裡面（跟著同一欄布動，所以不會穿過去）；
   * 鑽出下襬以後：先順著原本的方向，再往外伸、捲起來，越靠近末端彎得越急（點也排得越密，捲起來才是圓的）。
   * reach 越大越往船伸、末端捲得越少。吸盤在捲起來的那一面（裡面）
   */
  private tentacle(L: Lord, C: LordCloth, t: number, n: number, fade: number, fresh: boolean): void {
    const { px, py, pz, pk, pr, wx, wy, wz, v } = this
    const [el, length, w0, coil, tilt, far] = ARMS[n]
    const f1 = hash1(n, 531) * TAU
    const f2 = hash1(n, 532) * TAU
    const m = coil > 0 ? 1 : -1
    // ── 斗篷裡面 ──
    const { guide: G, guideN: N, core } = C
    let x = 0
    let y = 0
    let z = 0
    // 上一個點到這個點的方向
    let tx = 0
    let ty = 0
    let tz = 0
    for (let q = 0; q < NIN; q++) {
      const s = ARM_TOP + ((1 - ARM_TOP) * q) / (NIN - 1)
      const a = s * (FR - 1)
      const i = Math.min(FR - 2, Math.floor(a))
      const b = a - i
      const o = 3 * (n * FR + i)
      const e = 3 * i
      const nx = N[o] + (N[o + 3] - N[o]) * b
      const ny = N[o + 1] + (N[o + 4] - N[o + 1]) * b
      const nz = N[o + 2] + (N[o + 5] - N[o + 2]) * b
      // 這一圈布的中間、從中間到布
      const mx = core[e] + (core[e + 3] - core[e]) * b
      const my = core[e + 1] + (core[e + 4] - core[e + 1]) * b
      const mz = core[e + 2] + (core[e + 5] - core[e + 2]) * b
      const gx = G[o] + (G[o + 3] - G[o]) * b - mx
      const gy = G[o + 1] + (G[o + 4] - G[o + 1]) * b - my
      const gz = G[o + 2] + (G[o + 5] - G[o + 2]) * b - mz
      const r = w0 * (1.08 - 0.08 * s)
      const k = smoothstep(0.3, 1, s)
      const h = (1 - k) * Math.min(1, TRUNK / (Math.hypot(gx, gy, gz) || 1)) + k
      const x0 = x
      const y0 = y
      const z0 = z
      x = mx + gx * h - nx * (r + UNDER) * k
      y = my + gy * h - ny * (r + UNDER) * k
      z = mz + gz * h - nz * (r + UNDER) * k
      tx = x - x0
      ty = y - y0
      tz = z - z0
      px[q] = x
      py[q] = y
      pz[q] = z
      pr[q] = r
      pk[q] = 0.12 + 0.88 * smoothstep(0.62, 1, s)
      wx[q] = m * nx
      wy[q] = m * ny
      wz[q] = m * nz
    }
    const tl = Math.hypot(tx, ty, tz) || 1
    tx /= tl
    ty /= tl
    tz /= tl
    // ── 露在外面 ──
    // 下襬的邊在哪裡、往哪邊是外面：先從底下過了邊才往外彎，之後一直待在外面，捲回來也不會戳到布
    const hy = G[3 * (n * FR + FR - 1) + 1]
    const ox = C.hemN[2 * n]
    const oz = C.hemN[2 * n + 1]
    const wait = clamp((w0 + UNDER - (hy - y)) / Math.max(0.3, -ty), 0, 5) / length
    // 往外的方向；正對、背對鏡頭的往左右偏：捲起來才看得到側面，不是一根直直的
    const ax = ox + 0.3 * tx
    const az = oz + 0.3 * tz
    const al = Math.hypot(ax, az) || 1
    const A = Math.atan2((0.5 * az) / al, (ax + 0.8 * C.swing[n] * Math.abs(az)) / al) + 0.14 * Math.sin(t * 0.41 + f2)
    // 正在從一邊甩到另一邊：垂下去從底下過，不要舉在鏡頭前面
    const pass = (1 - C.swing[n] * C.swing[n]) * Math.abs(az / al)
    // 游動的時候被水往後帶；在身體前面的不要舉太高，會擋住項鍊
    const E = mix(clamp(el + clamp(-0.035 * C.rise, -0.7, 0.7), -1.2, 1.2 - 1.6 * smoothstep(0.1, 0.5, Math.sin(A))), -1.1, pass)
    const bx = Math.cos(E) * Math.cos(A) - 0.03 * C.run
    const by = Math.sin(E)
    const bz = Math.cos(E) * Math.sin(A)
    // 船在外面那一邊才伸過去：在頭頂上的話會穿過自己的斗篷
    const sx = L.tx - x
    const reach = far * L.reach * smoothstep(0.1, 0.5, (sx * ox - z * oz) / (Math.hypot(sx, L.ty - y, z) || 1))
    const c = coil * (1 - 0.6 * reach) * (1 - 0.45 * pass) * (1 + 0.14 * Math.sin(t * 0.55 + f1))
    // 送船的時候兩條都從底下托著
    const gy = L.ty + (n === 0 && L.state !== LORD.CARRY ? 8 : -8)
    let u0 = 0
    for (let q = NIN; q < NP; q++) {
      const u = 1 - (1 - (q - NIN + 1) / (NP - NIN)) ** 1.45
      const bend = smoothstep(wait, wait + 0.36, u)
      let dx = tx + (bx - tx) * bend
      let dy = ty + (by - ty) * bend
      let dz = tz + (bz - tz) * bend
      const k = reach * smoothstep(wait, wait + 0.36, u) * (1 - smoothstep(0.68, 0.92, u))
      if (k > 0) {
        const ax = L.tx - x
        const ay = gy - y
        const d = Math.hypot(ax, ay, z) || 1
        dx += (ax / d - dx) * k
        dy += (ay / d - dy) * k
        dz += (-z / d - dz) * k
      }
      const p = Math.hypot(dx, dy, dz) || 1
      dx /= p
      dy /= p
      dz /= p
      // 往哪邊彎：往上，再繞著自己斜一點；g 是彎的軸
      const cb = Math.cos(tilt)
      const sb = Math.sin(tilt)
      const h = 1 / Math.sqrt(Math.max(0.02, 1 - dy * dy))
      const ex = (-dx * dy * cb - dz * sb) * h
      const ey = (1 - dy * dy) * h * cb
      const ez = (-dz * dy * cb + dx * sb) * h
      const gx = (-dz * cb + dx * dy * sb) * h
      const gyy = -(1 - dy * dy) * h * sb
      const gz = (dx * cb + dz * dy * sb) * h
      const a1 = 0.5 * u * Math.sin(t * 0.7 + f1 - u * 4.2) + 0.2 * u * Math.sin(t * 1.25 + f2 - u * 7) + c * (0.25 * u * u + 0.75 * u ** 4)
      const a2 = 0.5 * u * Math.sin(t * 0.52 + f2 - u * 3)
      const c1 = Math.cos(a1)
      const s1 = Math.sin(a1)
      const c2 = Math.cos(a2)
      const s2 = Math.sin(a2)
      const step = length * (u - u0)
      x += ((dx * c1 + ex * s1) * c2 + gx * s2) * step
      y += ((dy * c1 + ey * s1) * c2 + gyy * s2) * step
      z += ((dz * c1 + ez * s1) * c2 + gz * s2) * step
      u0 = u
      const r = w0 * (1 - u) ** 0.75 + 0.14
      if (u > wait && C.shove(x, y, z, r + 1.8, v)) {
        x = v[0]
        z = v[1]
      }
      px[q] = x
      py[q] = y
      pz[q] = z
      pr[q] = r
      pk[q] = 1
      wx[q] = m * (ex * c1 - dx * s1)
      wy[q] = m * (ey * c1 - dy * s1)
      wz[q] = m * (ez * c1 - dz * s1)
    }
    if (fresh) for (let q = 0; q < NP - 1; q++) C.drape(px[q], py[q], pz[q], pr[q], px[q + 1], py[q + 1], pz[q + 1], pr[q + 1], q < NIN)
    for (let q = 0; q < NP; q++) {
      pr[q] *= C.see(px[q], py[q], pz[q], v)
      px[q] = v[0]
      py[q] = v[1]
    }
    this.put(NP, f1, fade)
  }

  /** 解夢：從畫面外面伸進來的觸手，尾端各一隻眼睛 */
  private stalk(L: Lord, t: number, n: number): void {
    const { px, py, pz, pk, pr, wx, wy, wz, at } = this
    const N = STALK[1]
    eyeAt(n, L.grip, at)
    // 從哪裡伸進來：每一隻都斜斜的，四條看起來像繞著船轉
    const [rx, ry] = ROOTS[n]
    const g = smoothstep(0, 1, Math.min(1, L.grip))
    const dx = at.x - rx
    const dy = at.y - ry
    const d = Math.hypot(dx, dy)
    const side = hash1(n, 535) < 0.5 ? -1 : 1
    for (let q = 0; q < N; q++) {
      const s = q / (N - 1)
      const bow = Math.sin(Math.PI * s) * (6 + 3 * Math.sin(t * 0.8 + 1.7 * n)) + 5 * s * (1 - s) * Math.sin(s * 9 - t * 1.6 + n)
      px[q] = L.tx + rx + dx * s * g - (dy / d) * bow * g
      py[q] = L.ty + ry + dy * s * g + (dx / d) * bow * g
      pz[q] = Z_STALK
      pk[q] = 0.9
      pr[q] = 3.1 - 1.7 * s
      wx[q] = (-side * dy) / d
      wy[q] = (side * dx) / d
      wz[q] = 0.4
    }
    this.put(N, 1.6 * n, L.grip > 0.02 ? 1 : 0)
  }
}

/** 解夢的觸手從離船哪裡伸進來（公尺；在畫面外面），照 DIRS 的順序 */
const ROOTS = [[74, -28], [-36, 46], [-74, 28], [36, -46]] as const

/** 畫面裡看得到的井主（姿勢算到現在）；沒有是 null。y1 是上面 */
export function lordIn(w: World, pose: LordPose, x0: number, x1: number, y0: number, y1: number): boolean {
  const L = w.level?.lord
  if (!L || (L.show <= 0.02 && L.grip <= 0.02 && L.san <= 0.2)) return false
  pose.update(L, w)
  return pose.x1 > x0 && pose.x0 < x1 && pose.y1 > y0 && pose.y0 < y1
}

/** GPU 版：寫進 d（從第 at 個像素開始）。x 一律是離畫面左邊（x0）幾公尺；出現幾成是負的 = 不畫 */
export function packLord(P: LordPose, x0: number, d: Float32Array, at: number): void {
  let o = 4 * at
  d[o++] = P.tx - x0
  d[o++] = P.ty
  d[o++] = P.lum
  d[o++] = P.show > 0.02 ? P.show : -1
  d[o++] = P.kx
  d[o++] = P.ky
  d[o++] = P.kz
  d[o++] = P.ember
  d[o++] = P.pulse
  d[o++] = 0
  d[o++] = 0
  d[o++] = 0
  for (let i = 0; i < NSEG; i++) {
    d[o++] = P.ax[i] - x0
    d[o++] = P.ay[i]
    d[o++] = P.az[i]
    d[o++] = P.ar[i]
    d[o++] = P.bx[i] - x0
    d[o++] = P.by[i]
    d[o++] = P.bz[i]
    d[o++] = P.br[i]
    d[o++] = P.arc[i]
    d[o++] = P.len[i]
    d[o++] = P.cap[i]
    d[o++] = P.ph[i]
    d[o++] = P.k[i]
    d[o++] = P.fade[i] > 0.02 ? P.fade[i] : -1
    d[o++] = P.su[i]
    d[o++] = P.sz[i]
  }
  for (let i = 0; i < NLOOK; i++) {
    d[o++] = P.ex[i] - x0
    d[o++] = P.ey[i]
    d[o++] = P.ez[i]
    d[o++] = P.er[i]
    d[o++] = P.eo[i]
    d[o++] = P.gx[i]
    d[o++] = P.gy[i]
    d[o++] = P.el[i]
    d[o++] = P.lid[i] + 4 * P.hot[i]
    d[o++] = P.ef[i] > 0.02 ? P.ef[i] : -1
    d[o++] = P.ea[i]
    d[o++] = P.es[i]
  }
  const C = P.cloth!
  for (let k = 0; k < NVERT; k++) {
    d[o++] = C.px[k] - x0
    d[o++] = C.py[k]
    d[o++] = C.pz[k]
    d[o++] = C.pw[k]
    d[o++] = C.nx[k]
    d[o++] = C.ny[k]
    d[o++] = C.nz[k]
    d[o++] = 0
  }
}

const EYE_MAT = [MAT.BEAST_EYE, MAT.BEAST_IRIS, MAT.BEAST_GLOW]

/** CPU 版 */
export class LordSkin extends BeastSkin {
  private readonly pose = new LordPose()
  private readonly n1 = new VNoise()
  private readonly n2 = new VNoise()
  /** 每個取樣點現在最靠鏡頭的是多近（岩石、船是無限大：都在牠前面） */
  private zb = new Float32Array(0)
  /** 網子的點在第幾個取樣點（小數） */
  private readonly qx = new Float64Array(NVERT)
  private readonly qy = new Float64Array(NVERT)

  draw(f: Field, w: World, x0: number, y0: number, mps: number, beam: Float32Array): void {
    const P = this.pose
    if (!lordIn(w, P, x0, x0 + f.SW * mps, y0 - f.H * SY * mps, y0)) return
    this.begin(f, w, x0, y0, mps, beam)
    this.lum = P.lum
    this.near(w, P)
    this.depths(P)
    // 大概由前往後畫：畫過的地方後面的就不用再算顏色
    for (let i = NFRONT - 1; i >= 0; i--) this.eye(P, i)
    for (let i = NSEG - 1; i >= NBACK; i--) this.seg(P, i)
    for (let i = NLOOK - 1; i >= NFRONT; i--) this.eye(P, i)
    if (P.show > 0.02) {
      for (let i = 0; i < NBACK; i++) if (P.az[i] > 8) this.seg(P, i)
      this.mesh(P, HOOD0, HC, HR, true, 1)
      this.mesh(P, 0, FC, FR, false, 1)
      for (let i = 0; i < NBACK; i++) if (P.az[i] <= 8) this.seg(P, i)
      this.mesh(P, 0, FC, FR, false, -1)
    }
  }

  /** 牠可能碰到的地方：海水是無限遠，別的東西（岩石、船、千眼）擋在前面 */
  private depths(P: LordPose): void {
    const { f } = this
    const n = f.SW * f.H * SY
    if (this.zb.length !== n) this.zb = new Float32Array(n)
    if (!this.box(P.x0 - 1, P.x1 + 1, P.y0 - 1, P.y1 + 1)) return
    const { zb } = this
    const { so, SW } = f
    for (let j = this.j0; j <= this.j1; j++) {
      for (let q = j * SW + this.i0, e = j * SW + this.i1; q <= e; q++) zb[q] = so[q] === OBJ.WATER ? -1e9 : 1e9
    }
  }

  /** 範圍夾在畫面裡（取樣點）：左、右、上、下 */
  private box(xa: number, xb: number, ya: number, yb: number): boolean {
    const { x0, y0, mps, f } = this
    this.i0 = Math.max(0, Math.floor((xa - x0) / mps))
    this.i1 = Math.min(f.SW - 1, Math.ceil((xb - x0) / mps))
    this.j0 = Math.max(0, Math.floor((y0 - yb) / mps))
    this.j1 = Math.min(f.H * SY - 1, Math.ceil((y0 - ya) / mps))
    return this.i0 <= this.i1 && this.j0 <= this.j1
  }
  private i0 = 0
  private i1 = 0
  private j0 = 0
  private j1 = 0

  /** 一截觸手：又濕又暗的灰綠色，裡面那一排吸盤是舊舊的黃色（跟斗篷一樣） */
  private seg(P: LordPose, n: number): void {
    const fade = P.fade[n]
    if (fade <= 0.02) return
    const { f, x0, y0, mps, zb } = this
    const { SW, sv } = f
    const ax = P.ax[n]
    const ay = P.ay[n]
    const dx = P.bx[n] - ax
    const dy = P.by[n] - ay
    const za = P.az[n]
    const dz = P.bz[n] - za
    // 至少一個取樣點粗：遠的、細的尾巴不會斷斷續續
    const min = 0.55 * mps
    const r0 = Math.max(P.ar[n], min)
    const r1 = Math.max(P.br[n], min)
    const R = Math.max(r0, r1)
    if (!this.box(Math.min(ax, ax + dx) - R, Math.max(ax, ax + dx) + R, Math.min(ay, ay + dy) - R, Math.max(ay, ay + dy) + R)) return
    const L2 = dx * dx + dy * dy || 1e-6
    const L = Math.sqrt(L2)
    const K = P.k[n]
    const su = P.su[n]
    const sz = P.sz[n]
    const cap = P.cap[n]
    for (let j = this.j0; j <= this.j1; j++) {
      const y = y0 - (j + 0.5) * mps
      const py = y - ay
      for (let i = this.i0, q = j * SW + i; i <= this.i1; i++, q++) {
        const x = x0 + (i + 0.5) * mps
        const px = x - ax
        const h0 = (px * dx + py * dy) / L2
        const h = clamp(h0, 0, 1)
        const ex = px - dx * h
        const ey = py - dy * h
        const r = r0 + (r1 - r0) * h
        if (ex * ex + ey * ey >= r * r) continue
        const u = clamp((py * dx - px * dy) / L / r, -1, 1)
        const nz = Math.sqrt(1 - u * u)
        const z = za + dz * h + r * nz
        if (z <= zb[q]) continue
        zb[q] = z
        // 圓頭會蓋到下一截：花紋照樣往前算（最多再一個圓頭），吸盤才不會被拉長
        const arc = P.arc[n] + clamp(h0, -cap, 1 + cap) * P.len[n]
        const nx = (-dy / L) * u
        const ny = (dx / L) * u
        const rim = smoothstep(0.6, 1, Math.abs(u))
        const key = Math.max(0, nx * P.kx + ny * P.ky + nz * P.kz)
        const face = this.face(P, x, y, nx, ny, nz)
        // 濕濕亮亮的一條反光
        const wet = key ** 14
        let a = 0.04 + 0.45 * face + 0.35 * wet
        let g = 0.015 + 0.34 * key * key + 0.35 * wet + 0.14 * rim
        let m: number = MAT.MIRE
        if (r > 1.6 * mps) {
          const da = (arc - Math.floor(arc) - 0.5) * GAP * r
          const ds = Math.sqrt(da * da + 2 * Math.max(0, 1 - u * su - nz * sz) * r * r) / (0.42 * r)
          if (ds < 1) {
            // 吸盤：一圈邊、中間凹下去；一陣光從根部往末端慢慢跑（關了燈看得到）
            const ring = ds > 0.45
            a = ring ? 0.2 + 0.6 * face : 0.06
            g = ring ? 0.1 + 0.16 * key + 0.34 * smoothstep(0.2, 1, Math.sin(arc * 0.55 - P.pulse + P.ph[n])) : 0.015
            m = MAT.CLOAK
          }
        }
        this.put(q, x, y, K * a * this.lit(i, j), m, K * g, m, 0.35 + 0.65 * rim)
        sv[q] *= fade
      }
    }
  }

  /** 這一面對著船（探照燈）多少 */
  private face(P: LordPose, x: number, y: number, nx: number, ny: number, nz: number): number {
    const lx = P.tx - x
    const ly = P.ty - y
    const d = Math.sqrt(lx * lx + ly * ly)
    const lz = 6 + 0.5 * d
    return Math.max(0, (nx * lx + ny * ly + nz * lz) / Math.sqrt(d * d + lz * lz))
  }

  /** 一塊網子（斗篷、兜帽）：side = 1 畫朝著鏡頭的，-1 畫背對鏡頭的（斗篷的裡面） */
  private mesh(P: LordPose, at: number, C: number, R: number, hood: boolean, side: number): void {
    const { x0, y0, mps, qx, qy, f } = this
    const { px, py } = P.cloth!
    const SW = f.SW
    const SH = f.H * SY
    if (side > 0) {
      for (let k = at; k < at + C * R; k++) {
        qx[k] = (px[k] - x0) / mps - 0.5
        qy[k] = (y0 - py[k]) / mps - 0.5
      }
    }
    for (let m = 0; m < R - 1; m++) {
      for (let c = 0; c < C; c++) {
        const a = at + m * C + c
        const b = c === C - 1 ? a - C + 1 : a + 1
        const d = a + C
        const e = b + C
        // 整塊在畫面外面
        const xa = Math.min(qx[a], qx[b], qx[d], qx[e])
        const xb = Math.max(qx[a], qx[b], qx[d], qx[e])
        if (xb < 0 || xa > SW - 1) continue
        const ya = Math.min(qy[a], qy[b], qy[d], qy[e])
        const yb = Math.max(qy[a], qy[b], qy[d], qy[e])
        if (yb < 0 || ya > SH - 1) continue
        this.tri(P, a, b, d, c, m, 1, C, R, hood, side)
        this.tri(P, e, d, b, c + 1, m + 1, -1, C, R, hood, side)
      }
    }
  }

  /** 一個三角形：第一個點在網子的第 c0 欄、第 m0 排，另外兩個點各往 sg 那邊一欄、一排 */
  private tri(P: LordPose, a: number, b: number, d: number, c0: number, m0: number, sg: number, C: number, R: number, hood: boolean, side: number): void {
    const { qx, qy, f, zb } = this
    const ax = qx[a]
    const ay = qy[a]
    const bx = qx[b] - ax
    const by = qy[b] - ay
    const cx = qx[d] - ax
    const cy = qy[d] - ay
    const D = bx * cy - by * cx
    // 畫面的 y 往下：朝著鏡頭的是負的
    if (D * side >= 0) return
    const SW = f.SW
    const i0 = Math.max(0, Math.ceil(ax + Math.min(0, bx, cx)))
    const i1 = Math.min(SW - 1, Math.floor(ax + Math.max(0, bx, cx)))
    if (i0 > i1) return
    const j0 = Math.max(0, Math.ceil(ay + Math.min(0, by, cy)))
    const j1 = Math.min(f.H * SY - 1, Math.floor(ay + Math.max(0, by, cy)))
    if (j0 > j1) return
    const { pz, nx, ny, nz, pw } = P.cloth!
    const z0 = pz[a]
    const zb1 = pz[b] - z0
    const zb2 = pz[d] - z0
    const ux = cy / D
    const uy = -cx / D
    const vx = -by / D
    const vy = bx / D
    for (let j = j0; j <= j1; j++) {
      let u = (i0 - ax) * ux + (j - ay) * uy
      let v = (i0 - ax) * vx + (j - ay) * vy
      for (let i = i0, q = j * SW + i0; i <= i1; i++, q++, u += ux, v += vx) {
        if (u < 0 || v < 0 || u + v > 1) continue
        const z = z0 + zb1 * u + zb2 * v
        if (z <= zb[q]) continue
        const w = 1 - u - v
        const X = w * nx[a] + u * nx[b] + v * nx[d]
        const Y = w * ny[a] + u * ny[b] + v * ny[d]
        const Z = w * nz[a] + u * nz[b] + v * nz[d]
        const l = side / (Math.sqrt(X * X + Y * Y + Z * Z) || 1)
        const c = ((c0 + sg * u) / C) * TAU
        const m = m0 + sg * v
        const W = w * pw[a] + u * pw[b] + v * pw[d]
        if (hood ? this.hoodAt(P, q, i, j, X * l, Y * l, Z * l, c, m, W) : this.clothAt(P, q, i, j, X * l, Y * l, Z * l, c, m / (R - 1), W, side < 0)) zb[q] = z
      }
    }
  }

  /** 斗篷的一個取樣點：方向 (nx, ny, nz)、第幾弧度那一欄、從領口到下襬幾成、皺摺扭多少、是不是裡面那一面。破洞回傳 false */
  private clothAt(P: LordPose, q: number, i: number, j: number, nx: number, ny: number, nz: number, c: number, s: number, w: number, inner: boolean): boolean {
    const { n1, n2, f, x0, y0, mps } = this
    // 只有下襬的邊破破爛爛的：洞開在中間的話，看得到底下的觸手，像從布裡面穿出來（使用者回報過）
    if (s > 0.9 && n1.at(c * 9, s * 7, CLOTH_SEED[0]) > 1.5 - 0.7 * s) return false
    const x = x0 + (i + 0.5) * mps
    const y = y0 - (j + 0.5) * mps
    // 皺摺凹下去的地方暗；領口在兜帽的影子裡
    const fold = 0.5 * Math.abs(Math.cos(0.5 * (FOLD[0] * c + WARP[0] * w))) + 0.38 * Math.abs(Math.cos(0.5 * (FOLD[1] * c + WARP[1] * w))) +
      0.12 * Math.abs(Math.cos(0.5 * (FOLD[2] * c + WARP[2] * w)))
    const deep = 0.55 + 0.45 * smoothstep(0.05, 0.4, s)
    const ao = (1 - deep * (1 - smoothstep(0.22, 0.95, fold))) * (0.2 + 0.8 * smoothstep(0.05, 0.2, s)) * (inner ? 0.35 : 1)
    const dirt = 0.72 + 0.4 * n2.at(c * 6, s * 24, CLOTH_SEED[1])
    const key = Math.max(0, nx * P.kx + ny * P.ky + nz * P.kz)
    const rim = inner ? 0 : (1 - Math.abs(nz)) ** 3
    const hem = smoothstep(0.955, 1, s)
    const a = (0.03 + 0.72 * this.face(P, x, y, nx, ny, nz)) * ao * dirt + 0.15 * hem
    const g = (0.05 + 1.35 * key * key) * ao * dirt + 0.2 * rim * ao + 0.14 * hem
    this.put(q, x, y, a * this.lit(i, j), MAT.CLOAK, g, MAT.CLOAK, 0.2 + 0.5 * rim + 0.3 * hem)
    f.sv[q] *= P.show
    return true
  }

  /** 兜帽的一個取樣點：m 是第幾排（LIP 以前是裡面的黑洞） */
  private hoodAt(P: LordPose, q: number, i: number, j: number, nx: number, ny: number, nz: number, c: number, m: number, w: number): boolean {
    const { n2, f, x0, y0, mps } = this
    const x = x0 + (i + 0.5) * mps
    const y = y0 - (j + 0.5) * mps
    if (m < LIP - 1.5) {
      // 裡面：全黑；快瘋的時候深處有一點紅
      const deep = 1 - m / LIP
      this.put(q, x, y, 0.01 * this.lit(i, j), MAT.BEAST_IRIS, 0.2 * P.ember * deep, MAT.BEAST_IRIS, 0.05)
    } else if (m < LIP - 0.3) {
      // 帽緣裡面那一圈還照得到一點，看得出是一個洞
      const k = smoothstep(LIP - 1.5, LIP - 0.3, m)
      const key = Math.max(0, nx * P.kx + ny * P.ky + nz * P.kz)
      this.put(q, x, y, 0.5 * k * k * this.face(P, x, y, nx, ny, nz) * this.lit(i, j), MAT.CLOAK, k * k * (0.03 + 0.3 * key), MAT.CLOAK, 0.2 * k)
    } else {
      const lip = smoothstep(LIP - 0.6, LIP + 0.2, m) * (1 - smoothstep(LIP + 0.5, LIP + 1.9, m))
      const fold = Math.abs(Math.cos(0.5 * (11 * (c - Math.PI / 2) + w + 0.55 * m)))
      const ao = 1 - 0.85 * smoothstep(LIP + 1, LIP + 4, m) * (1 - smoothstep(0.1, 0.95, fold))
      const dirt = 0.72 + 0.4 * n2.at(c * 3, m * 0.9, CLOTH_SEED[1])
      const key = Math.max(0, nx * P.kx + ny * P.ky + nz * P.kz)
      const rim = (1 - Math.abs(nz)) ** 3
      const a = (0.03 + 0.72 * this.face(P, x, y, nx, ny, nz)) * ao * dirt + 0.12 * lip
      const g = (0.05 + 1.35 * key * key) * ao * dirt + 0.2 * rim * ao + 0.16 * lip
      this.put(q, x, y, a * this.lit(i, j), MAT.CLOAK, g, MAT.CLOAK, 0.2 + 0.5 * rim + 0.3 * lip)
    }
    f.sv[q] *= P.show
    return true
  }

  /** 一隻眼睛（LID）：一條縫的（兜帽裡、幻象，上眼皮壓低）、千眼的泡泡（項鍊）、解夢的（有眼眶） */
  private eye(P: LordPose, n: number): void {
    const fade = P.ef[n]
    if (fade <= 0.02) return
    const { f, x0, y0, mps, zb } = this
    const { SW, sv } = f
    const z = P.ez[n]
    const wide = P.es[n]
    // 至少一個取樣點大：小的眼睛不會不見
    const r = Math.max(P.er[n], 0.6 * mps)
    const lid = P.lid[n]
    const dream = lid === LID.DREAM
    const cx = P.ex[n]
    const cy = P.ey[n]
    const ry = Math.max(0.02, 0.66 * P.eo[n])
    const R = (dream ? EYE.SX : 1) * r
    if (!this.box(cx - R, cx + R, cy - R, cy + R)) return
    const iris = EYE_MAT[P.hot[n]]
    const lum = P.el[n]
    for (let j = this.j0; j <= this.j1; j++) {
      const y = y0 - (j + 0.5) * mps
      const v = (y - cy) / r
      for (let i = this.i0, q = j * SW + i; i <= this.i1; i++, q++) {
        if (z <= zb[q]) continue
        const x = x0 + (i + 0.5) * mps
        const u = (x - cx) / r / wide
        if (lid === LID.BUBBLE) {
          // 千眼的一顆泡泡：裡面一隻眼睛、一條直的瞳孔（eyeskin.ts）。外面那圈膜只用一種顏色、暗一點：珠子很小，兩種顏色會糊在一起
          const D = Math.sqrt(u * u + v * v)
          if (D >= 1) continue
          zb[q] = z
          const eu = u / 0.7
          const ev = v / (1.06 * ry)
          const er = Math.sqrt(eu * eu + ev * ev)
          if (er < 1) {
            const hole = Math.abs(eu - P.gx[n]) / 0.24 + Math.abs(ev - P.gy[n]) / 0.8 < 1
            this.put(q, x, y, (hole ? 0.03 : 1) * this.lit(i, j), iris, hole ? 0 : (1 - 0.45 * er) * lum, iris, 0.5)
          } else {
            const ring = smoothstep(0.7, 1, D)
            this.put(q, x, y, (0.12 + 0.45 * ring) * this.lit(i, j), MAT.PLASMA, 0.06 + 0.5 * ring, MAT.PLASMA, 0.6)
          }
          sv[q] *= fade
          continue
        }
        if (lid === LID.SLIT) {
          // 斜斜的杏仁形，直的瞳孔
          const vt = v - P.ea[n] * u
          const h = ry * (1 - u * u)
          if (Math.abs(vt) >= h) continue
          zb[q] = z
          const hole = Math.abs(u - P.gx[n]) / 0.16 + Math.abs(vt - P.gy[n]) / (0.95 * ry) < 1
          this.put(q, x, y, (hole ? 0.02 : 1) * this.lit(i, j), iris, hole ? 0 : (1.1 - 0.5 * Math.abs(vt) / h - 0.3 * u * u) * lum, iris, 0.8)
          sv[q] *= fade
          continue
        }
        const e = v / ry
        const D = Math.sqrt(u * u + e * e)
        if (D >= 1) {
          const su = u / EYE.SX
          const w = v / EYE.SY
          const s = Math.sqrt(su * su + w * w)
          if (s >= 1) continue
          zb[q] = z
          this.put(q, x, y, (0.12 + 0.5 * smoothstep(0.7, 1, s) * (v > 0 ? 1 : 0.6)) * this.lit(i, j), MAT.MIRE, 0.05 + 0.2 * smoothstep(0.72, 1, s), MAT.MIRE, 0.5)
          sv[q] *= fade
          continue
        }
        zb[q] = z
        const gx = (u - P.gx[n]) / WIDE
        const gy = (v - P.gy[n]) / WIDE
        const ri = Math.sqrt(gx * gx + gy * gy)
        const px = gx / EYE.PX
        const py = gy / EYE.PY
        const on = ri < EYE.IRIS
        let a = on ? 1 : 0.75 - 0.4 * D
        let g = on ? 1.05 - 0.6 * ri : 0.2 * (1 - D)
        if (px * px + py * py < 1) {
          a = 0.02
          g = 0
        }
        const m = on ? iris : MAT.BEAST_GLOW
        this.put(q, x, y, a * this.lit(i, j), m, g * lum, m, 0.8)
        sv[q] *= fade
      }
    }
  }
}
