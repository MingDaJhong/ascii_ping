/**
 * 井主怎麼畫（行為在 lord.ts，身體和斗篷的形狀在 lordcloth.ts，觸手怎麼動在 lordarm.ts）。造型照使用者給的參考圖：一個披著破斗篷、戴著大兜帽的東西，
 * 牠的頭是一顆燒著的眼球（魔戒那種：直直一條瞳孔，火一絲一絲往外燒），長長的觸手從斗篷底下伸出來，
 * 脖子上掛一條用千眼做的項鍊（一顆一顆的眼睛串起來，墜子是一團；顏色跟千眼一樣：綠 睡著、黃 在找；越瘋睜開越多顆）。
 *   平常：兜帽裡全黑，什麼都看不到
 *   出手抓、瘋了、被撞了：黑暗裡先裂開一條直直的紅縫，再睜成一整顆眼睛（Lord 的 wake），火光照亮兜帽裡面；
 *     越瘋瞳孔越大、火越紅，身邊冒出一堆紅眼睛的幻象（Lord 的 lx、ly）
 *   出手抓：眼睛盯著船要去的地方，那裡開一圈紅眼睛（圈，借幻象的前幾隻）；四條觸手從斗篷底下射過去（strike），抓到就纏在船身上
 *   撲空：眼睛、項鍊全部閉上。每被撞中一次破綻，項鍊的眼睛有三分之一再也睜不開：看得出還要撞幾次
 *   千眼的小孩（項鍊缺的那顆眼睛，gem.ts）：在窩裡、浮在船頭上、飛回墜子都畫在這裡：一隻迷你的千眼，一顆大的旁邊擠著四顆小的，
 *     全部是綠色的泡泡（媽媽醒著是黃的、紅的，分得出來）。飛回去的時候小的縮進大的裡面，裝進墜子才鑲一圈金邊。
 *     還沒還回去的時候墜子正中間是空的；還了、牠要送船，整條項鍊從墜子往上一顆一顆睜開、變綠
 * 試過、使用者不要的：圓腦袋加細觸鬚（像章魚）、只有一顆長滿牙的大頭、有手爪和翅膀的克蘇魯、平面的斗篷（轉身是壓扁再翻面）、
 * 圓圓的一頂帽子、眼球一直亮著、觸手捲成一圈一圈的。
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
import { type Field, OBJ, SX, SY } from '../field'
import { MAT } from '../grid'
import { clamp, hash1, mix, smoothstep, TAU, VNoise } from '../noise'
import type { World } from '../world'
import { BeastSkin, type Bounds } from './eyeskin'
import { FEUD, fallX, fallY, gulped } from './feud'
import { GEM, type Gem, SOB_T } from './gem'
import { ACT, BEATEN, LIES, LORD, type Lord, RING_N } from './lord'
import { ARMS, girth, KNOTS, knotAt } from './lordarm'
import { FC, FOLD, FR, HC, HEM_S, HOOD0, HR, LIP, type LordCloth, NVERT, REST, UNDER, WARP } from './lordcloth'
import { BODY_MID } from './plan'


/** 一條幾個點：斗篷裡面的、露在外面的 */
const NIN = 10
const NP = NIN + 18
/** 露在外面的每個點在幾成長的地方（末端排得密一點），是 lordarm.ts 的哪幾個點各幾成（B 樣條：不照著每個點走，彎的地方才沒有角） */
const OUT_U = Float64Array.from({ length: NP - NIN }, (_, q) => 1 - (1 - (q + 1) / (NP - NIN)) ** 1.45)
const OUT_K = Int32Array.from(OUT_U, (u) => Math.min(KNOTS - 2, Math.floor(knotAt(u))))
const OUT_W = Float64Array.from({ length: 4 * OUT_U.length }, (_, k) => {
  const b = knotAt(OUT_U[k >> 2]) - OUT_K[k >> 2]
  return [(1 - b) ** 3, 4 - 6 * b * b + 3 * b ** 3, 1 + 3 * b + 3 * b * b - 3 * b ** 3, b ** 3][k & 3] / 6
})
/** 從布的幾成高（0 領口、1 下襬）開始：在胸口裡面，布掀得再高也看不到頭 */
const ARM_TOP = 0.24
/** 斗篷裡面併成一束身體：每一條離中間多遠（公尺） */
const TRUNK = 2.2
const STALK = [4, 22] as const
/** 兩顆吸盤隔多遠（除以那裡的粗細） */
export const GAP = 1.3
/** 吸盤那一面往鏡頭這邊偏一點：不然平平伸著的時候剛好在邊上，看不到 */
const FACE = 0.8
/** 斗篷下面的有幾截、一共幾截（再加解夢的四條） */
export const NBACK = ARMS.length * (NP - 1)
export const NSEG = NBACK + STALK[0] * (STALK[1] - 1)

/** 項鍊：兩邊各幾顆、墜子（中間一顆大的、外面一圈） */
const CHAIN = 7
const CHARM = 7
/** 眼球（牠的頭）：離頭的中間多前面、多上面、多大一顆（公尺）。改大小要跟帽口一起改（lordcloth.ts 的 HOOD 第 4、6 排）：帽緣蓋住頭頂、下緣托住它 */
export const BALL = { F: 0.4, V: 1.4, R: 6.4 } as const
/** 不看船、跟著兜帽看的時候，眼珠最多往左右、上下偏多少：仰頭的時候下半顆被帽緣擋住，要偏得夠高才看得到牠往上看 */
const ALOOF = [0.5, 1] as const
/**
 * 眼球的火（除以半徑）：瞳孔一半多高；火苗填滿眼球和帽緣中間的縫（最多多遠；在眼球中間的前面多少：蓋過帽子裡面的布，帽緣還是擋得住它，不會透到帽子外面。
 * 試過讓火舌竄出帽緣，蓋在布上像一塊一塊的紅斑）；雜訊的種子
 */
export const FIRE = { PH: 0.72, OUT: 0.22, FRONT: 0.25, SEED: 97 } as const
/** 火的顏色，由暗到亮：紅、橘、橘黃、金黃，亮到多少換下一個。使用者要的是「紅色眼睛」：幾乎都是紅的，橘的只留給瞳孔的邊和最燙的幾絲（橘的一多，光暈疊上去整顆就變黃了） */
export const FIRE_MAT = [MAT.BEAST_IRIS, MAT.LAVA, MAT.EMBER, MAT.MAGMA] as const
export const FIRE_T = [0.7, 1.12, 1.32] as const
/** 千眼的小孩（項鍊缺的眼睛，gem.ts）：中間一顆大的，旁邊擠著幾顆小的 */
const KIDS = 4
/** 眼睛：幻象、千眼的小孩，然後（從第 NFRONT 隻開始）項鍊，最後一隻是眼球 */
export const NFRONT = LIES + 1 + KIDS
export const NFACE = 2 * CHAIN + CHARM + 1
export const NLOOK = NFRONT + NFACE
/** 眼睛的種類（lid）：只有一條縫、千眼的泡泡、燒著的眼球、鑲金邊的泡泡；顏色（hot） */
export const LID = { SLIT: 0, BUBBLE: 1, FIRE: 2, GEM: 3 } as const
export const HOT = { YELLOW: 0, RED: 1, GREEN: 2 } as const

/** GPU 版：在 u_data 裡佔幾個像素：身體 4 個、一截 4 個、一隻眼睛 3 個、網子的一個點 2 個 */
export const LORD_AT = { BODY: 0, SEG: 4, LOOK: 4 + 4 * NSEG, MESH: 4 + 4 * NSEG + 3 * NLOOK } as const
export const LORD_TEX = LORD_AT.MESH + 2 * NVERT
/** z → 深度：DEPTH[0] - DEPTH[1] × z（夾在 ±DEPTH[2] 公尺；比所有小東西都近） */
export const DEPTH = [0.465, 0.0005, 88] as const
/** 船在多前面：身體在船後面，抓船的觸手繞到船前面的那一段蓋得住船 */
export const Z_SHIP = 40
/** 掉下來的項鍊有多前面：在井主前面，圍著它的眼睛有的在它前面 */
const Z_DROP = 34
/** 解夢的觸手、幻象一律在前面 */
const Z_STALK = 60
const Z_LIE = 70
/** 千眼的小孩：在窩裡（船從前面經過）、浮在船頭上（蓋得住船）有多前面；中間那顆多大（公尺；墜子正中間那顆是 CENTER）、旁邊的小顆多大（最小、最大） */
const Z_GEM = [20, 56] as const
const CENTER = 2.4
const GEM_R = 2.7
const KID_R = [1.05, 1.6] as const
/** 離船幾公尺以外的不用畫（左右、上下）：比最大的畫面再大一點 */
const GEM_FAR = [150, 120] as const
/** 岩石算多前面（取 2 的次方：zb 是 Float32Array，才比得到一模一樣）；負的是海水 */
const ROCK_Z = 2 ** 30
/**
 * 射出去的四條：末端落在圈的中間旁邊哪裡（公尺）、中段往上（正的）還是往下拱多少（除以全長）：上下包過去，像一隻手合起來。
 * 抓到以後各纏在船身的哪裡（離船的中間往前幾公尺）
 */
const CLAW = [
  [-7, 4, 0.24, -11],
  [6, -4.5, -0.26, -3.5],
  [7, 5, 0.12, 4],
  [-5, -5, -0.13, 11],
] as const
/** 纏在船上的那一段從第幾成開始、繞幾圈、離船的中間多遠（上下、前後） */
const COIL = { AT: 0.5, TURN: 1.15, RY: 6, RZ: 13 } as const

/** 布的髒污、破洞用的雜訊種子 */
export const CLOTH_SEED = [95, 96] as const

/** 現在的姿勢。一截觸手：頭尾在哪裡、多粗、從根算起第幾顆吸盤、這一截有幾顆、多亮、花紋的先後、吸盤朝哪裡、出現幾成 */
export class LordPose implements Bounds {
  x0 = 0
  x1 = 0
  y0 = 0
  y1 = 0
  /** 出現幾成；整隻自己發的光多亮；觸手的光跑到哪裡（一圈）；船在哪裡（探照燈從那裡照過來） */
  show = 0
  lum = 1
  pulse = 0
  /** 眼球睜開幾成；燒得多旺、在哪裡：照亮兜帽裡面、帽緣 */
  wake = 0
  fire = 0
  fx = 0
  fy = 0
  fz = 0
  tx = 0
  ty = 0
  /** 前面那四條現在是夢裡的（stalk）：在最前面，岩石也擋不住（不然醒來的時候，眼睛外面的岩石一亮回來觸手就被切掉一截） */
  front = false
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
  private readonly v = new Float64Array(6)
  /** 墜子正中間在哪裡 */
  private cx = 0
  private cy = 0
  private cz = 0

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
    // 關著燈、眼睛適應黑暗以後看得最清楚（跟千眼一樣）；越瘋斗篷越沉進黑暗裡，只剩眼球在燒
    this.lum = (0.6 + 0.4 * smoothstep(0, 1, w.lampOn ? 0 : Math.max(w.dark, 0.35))) * (1 - 0.35 * smoothstep(0.4, 0.95, L.eyes))
    this.pulse = (t * 2.1) % TAU
    this.show = show
    this.tx = tx
    this.ty = ty
    if (show > 0.02) {
      if (!C.ready) C.step(t, 0, L.x, L.y, tx, ty, L.eyes, L.reach)
      // 先有布的樣子，觸手跟著布排好，布再披到觸手上
      const fresh = C.weave(t)
      for (let n = 0; n < ARMS.length; n++) this.tentacle(L, C, n, show, fresh)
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
    const strike = L.arm > 0.02 && show > 0.02
    this.front = !strike && L.grip > 0.02
    for (let n = 0; n < STALK[0]; n++) {
      if (strike) this.strike(L, C, t, n)
      else this.stalk(L, t, n)
    }

    // ── 眼睛 ──
    this.ball(L, C, t, L.lookX, L.lookY, show)
    const br = this.er[NLOOK - 1]
    // 幻象：看著船。蓋到眼球的淡掉：那是牠的頭，不能被擋住
    for (let k = 0; k < LIES; k++) {
      const dx = tx - L.lx[k]
      const dy = ty - L.ly[k]
      const q = Math.hypot(dx, dy) || 1
      this.ea[k] = 0.5 * hash1(k, 553) - 0.25
      const off = show > 0.02 ? smoothstep(br + L.lr[k], 1.5 * br + 1.3 * L.lr[k], Math.hypot(L.lx[k] - this.fx, L.ly[k] - this.fy)) : 1
      // 圍成圈的：半睜著也要亮，一眼就要看到
      const on = k < RING_N && L.ring > 0 ? Math.min(1, 4 * L.lo[k]) : L.lo[k] * off
      this.look(k, L.lx[k], L.ly[k], Z_LIE + 0.1 * k, L.lr[k], L.lo[k], (0.36 * dx) / q, (0.18 * dy) / q, k < RING_N && L.ring > 0 ? 1.1 : 0.85, LID.SLIT, HOT.RED, on)
    }
    this.jewel(L, C, t, tx, ty, show)
    this.lost(L, w, t, show)
  }

  /** 千眼的小孩：像一隻迷你的千眼，幾顆泡泡擠在一起、每一顆都有眼睛。飛回墜子的時候小的縮進大的裡面，裝回去才鑲金邊（jewel） */
  private lost(L: Lord, w: World, t: number, show: number): void {
    const G = L.gem
    this.ef.fill(0, LIES, NFRONT)
    if (!G || G.state === GEM.BACK) return
    // 夢裡只剩船和轉盤
    const fade = G.fade * (1 - smoothstep(0, 0.5, L.veil))
    const home = G.state === GEM.HOME
    // 吸過來的時候從船後面繞到前面；飛回墜子（牠出現了才飛得過去）
    const pull = home ? 0 : smoothstep(0.1, 0.5, t - G.takeT)
    const k = show > 0.02 ? G.fly : 0
    // 船撞到岩壁：嚇得發抖、亮起來，小的往外彈開
    const sob = 1 - smoothstep(0.1, SOB_T, t - G.cryT)
    const lum = (1.05 + 0.15 * Math.sin(t * 2.3) + 0.7 * sob) / this.lum
    const x = mix(G.x, this.cx, k) + 0.3 * sob * Math.sin(37 * t)
    const y = mix(G.y, this.cy, k) + 0.2 * sob * Math.sin(29 * t + 1)
    if (!this.close(w, x, y)) return
    const z = mix(mix(Z_GEM[0], Z_GEM[1], pull), this.cz, k)
    const r = mix(GEM_R, CENTER, k)
    this.look(LIES, x, y, z, r, G.open * this.blink(t, 3.7), G.gx, G.gy, lum, LID.BUBBLE, HOT.GREEN, fade)
    // 小顆的擠在大顆後面，慢慢地動；在船上的時候往後拖（像小尾巴）
    const drag = home ? 0 : clamp(0.05 * w.sub.vx, -0.8, 0.8)
    for (let i = 0; i < KIDS; i++) {
      const h = hash1(i, 561)
      const q = mix(KID_R[0], KID_R[1], h) * (1 + 0.07 * Math.sin(1.7 * t + 2.3 * i)) * (1 - k)
      const a = (i * TAU) / KIDS + 0.7 + 0.35 * Math.sin(0.55 * t + 1.9 * i)
      const d = (0.8 * r + 0.55 * q + 0.9 * sob) * (1 - k)
      this.look(LIES + 1 + i, x + d * Math.cos(a) - drag * (1.5 + h), y + d * Math.sin(a), z - 0.2 - 0.1 * i, q, 0.95 * G.open * this.blink(t, i), G.gx, G.gy, 0.95 * lum, LID.BUBBLE, HOT.GREEN, q > 0.3 ? fade : 0)
    }
  }

  private close(w: World, x: number, y: number): boolean {
    return Math.abs(x - w.sub.x) < GEM_FAR[0] && Math.abs(y - w.sub.y - BODY_MID) < GEM_FAR[1]
  }

  /** 偶爾眨一下眼（1 = 睜著） */
  private blink(t: number, k: number): number {
    const h = hash1(Math.floor(k * 10), 554)
    const u = t / (3.4 + 3 * h) + 7 * h
    const c = u - Math.floor(u)
    return 1 - 0.95 * smoothstep(0, 0.018, c) * (1 - smoothstep(0.028, 0.055, c))
  }

  /**
   * 項鍊：掛在兜帽外面，貼著布、跟著布動。媽媽把井主趕走的時候（feud.ts）斷掉，整條浮在水裡慢慢散開，再一顆一顆被牠吸進去
   */
  private jewel(L: Lord, C: LordCloth, t: number, tx: number, ty: number, show: number): void {
    const { v } = this
    const d = Math.hypot(tx - C.bx, ty - C.by) || 1
    // 要走了的時候跟兜帽裡那顆一起不看船
    const gx = mix((tx - C.bx) / d, C.faceX, L.aloof)
    const gy = mix((ty - C.by) / d, C.faceY, L.aloof)
    const on = show > 0.02
    // 墜子：一團千眼，輕輕晃
    if (on) C.onHood(0.5 * Math.sin(t * 0.8), 35, 0.9, v)
    const cx = v[0]
    const cy = v[1]
    const cz = v[2]
    // 還了眼睛以後（不是無限大）過了多久
    const G = L.gem
    const back = G?.glad ? t - G.backT : -Infinity
    // 媽媽圍過來了幾秒：認出牠，從墜子開始一顆一顆睜開；斷掉幾秒了、整條鬆開幾成
    const know = L.foe ? t - L.feudT - FEUD.RING - 0.2 : -Infinity
    const fell = Number.isNaN(L.dropX) ? 0 : t - L.dropT
    const off = smoothstep(0, 0.35, fell)
    for (let k = 0; k < 2 * CHAIN; k++) {
      // 掛在兜帽外面，從脖子兩邊垂下來
      const n = CHAIN - 1 - (k % CHAIN) // 離墜子第幾顆
      const s = k < CHAIN ? 1 : -1
      const h = ((k % CHAIN) + 0.4) / (CHAIN + 0.35)
      if (on) C.onHood(s * (17 - 14.5 * h), 23 + 9 * h ** 1.3, 0.55, v)
      if (off > 0) {
        this.adrift(L, t, k, 2 * (k % CHAIN) + (s < 0 ? 1 : 0), fell, off, s * (3.4 + 1.5 * n + 0.6 * Math.sin(1.3 * t + 0.55 * n + s)), 2 + 0.17 * n * n + 0.7 * Math.sin(1.6 * t + 0.8 * n + 2 * s), 0.95, know, show)
        continue
      }
      this.bead(L, t, k, v[0], v[1], v[2] + 0.4, 0.82, gx, gy, show, Math.max(back - 0.3 - 0.09 * n, know - 0.4 - 0.24 * n))
    }
    const c = Math.cos(C.yaw)
    const s = Math.sin(C.yaw)
    for (let k = 0; k < CHARM; k++) {
      const last = k === CHARM - 1
      const a = (k / (CHARM - 1)) * TAU + 0.3 + 0.12 * Math.sin(t * 0.7)
      const r = last ? 0 : 3 + 0.15 * Math.sin(t * 1.3 + 2 * k)
      const l = r * Math.cos(a)
      const x = cx - s * l + (last ? 0.9 * c : 0)
      const y = cy + r * Math.sin(a)
      const z = cz + c * l + (last ? 0.9 * s : 0) + 0.5
      const size = last ? CENTER : 1.3 + 0.25 * hash1(k, 551)
      if (off > 0 && !last) {
        v[0] = x
        v[1] = y
        v[2] = z
        this.adrift(L, t, 2 * CHAIN + k, 2 * CHAIN + k, fell, off, 3.2 * Math.cos(a + 0.4 * fell), 3.2 * Math.sin(a + 0.4 * fell), size * 1.1, know, show)
        continue
      }
      // 正中間那顆：這一關它掉在千眼的窩裡的話，還回去以前是空的；還回去的那顆鑲著金邊
      this.bead(L, t, 2 * CHAIN + k, x, y, z, size, gx, gy, last && G && G.state !== GEM.BACK ? 0 : show, Math.max(back - (last ? 0 : 0.12 + 0.03 * k), last ? -Infinity : know - 0.06 * k))
      if (!last) continue
      if (G) this.lid[NFRONT + 2 * CHAIN + k] = LID.GEM
      this.cx = x
      this.cy = y
      this.cz = z
    }
  }

  /**
   * 掉下來的項鍊的第 k 顆：從還掛在牠身上的地方（v）鬆開 off 成，浮在離項鍊正中間 (dx, dy) 的地方；
   * 輪到了（第 order 顆）就越來越快地被吸進正中間（媽媽在那裡聚起來）。眼睛往外看，看著圍著它們的那一圈
   */
  private adrift(L: Lord, t: number, k: number, order: number, fell: number, off: number, dx: number, dy: number, r: number, know: number, show: number): void {
    const { v } = this
    const g = gulped(order, 2 * CHAIN + CHARM, fell)
    const m = Math.hypot(dx, dy) || 1
    const x = mix(v[0], L.dropX + fallX(fell, L.goX) + dx * (1 - g), off)
    const y = mix(v[1], L.dropY + fallY(fell, L.goY) + dy * (1 - g), off)
    this.bead(L, t, k, x, y, mix(v[2] + 0.4, Z_DROP, off), r * (1 - 0.6 * g), dx / m, dy / m, g < 1 ? mix(show, 1, off) : 0, Math.max(know, 0.5))
  }

  /**
   * 眼球：真的一顆球，跟著頭轉（帽緣擋得住它）。眼珠盯著 (tx, ty)，可是一直往鏡頭這邊偏：照真的方向看的話，側面只剩一條邊。閉著的時候不畫，兜帽裡就是黑的。
   * 仰頭大叫、轉身離開的時候不看船了，跟著兜帽：兜帽朝哪裡就看哪裡（L.aloof；使用者要的：要走了還一直盯著船很怪）
   */
  private ball(L: Lord, C: LordCloth, t: number, tx: number, ty: number, show: number): void {
    const { v } = this
    const mad = Math.max(L.eyes, t - L.ramT < 2 ? 1 : 0)
    let r: number = BALL.R
    if (show > 0.02) {
      const e = C.headTo(BALL.F, BALL.V, 0)
      r *= C.see(e[0], e[1], e[2], v)
    }
    const d = Math.hypot(tx - v[0], ty - v[1]) || 1
    const o = (this.wake = L.wake)
    const gx = mix((0.45 * (tx - v[0])) / d, ALOOF[0] * C.faceX, L.aloof) + 0.02 * Math.sin(t * 7.3)
    const gy = mix((0.4 * (ty - v[1])) / d, ALOOF[1] * C.faceY, L.aloof) + 0.015 * Math.sin(t * 9.1)
    // 火一直在跳。它是自己燒的，開著燈也一樣亮（put 會乘 lum，先除掉）
    // 盯上船的那一下、大叫的時候燒得特別旺
    const flare = Math.max(Math.exp(-4 * Math.max(0, t - L.aimT)), C.howl)
    const lum = ((0.93 + 0.07 * Math.sin(t * 11.3) * Math.sin(t * 7.1 + 1)) * (1 + 0.25 * flare)) / this.lum
    this.fire = (0.95 + 0.35 * smoothstep(0.4, 0.9, mad) + 0.5 * flare) * lum * o * o
    this.fx = v[0]
    this.fy = v[1]
    this.fz = v[2]
    const i = NLOOK - 1
    // 現在幾秒：火的雜訊用（繞一圈才不會越來越大、算不準）；es 是火多黃：越瘋越紅
    this.ea[i] = t % 4096
    this.es[i] = 0.52 - 0.08 * smoothstep(0.5, 0.95, mad)
    // 越瘋瞳孔張越大：發瘋的時候畫面有疊影（platform/webgl.ts 的 u_haze），細細一條會被旁邊的火蓋掉
    this.look(i, v[0], v[1], v[2], r, mix(0.13, 0.24, smoothstep(0.35, 0.95, mad)) * smoothstep(0.15, 1, o), gx, gy, lum, LID.FIRE, HOT.RED, o > 0 ? show : 0)
  }

  /** 項鍊的一顆（千眼的泡泡）：睡著的時候半閉、發綠；越瘋睜開越多顆、變黃（紅的留給眼球和幻象）。glad：眼睛還回去、輪到這一顆亮起來以後過了幾秒 */
  private bead(L: Lord, t: number, k: number, x: number, y: number, z: number, r: number, gx: number, gy: number, fade: number, glad: number): void {
    const h = hash1(k, 552)
    // 每被撞中一次破綻，就有一份（BEATEN 分之一）的眼睛再也睜不開；撲空沒力的時候全部閉上
    const dead = k % BEATEN < L.hits
    const hot = !dead && L.eyes > 0.03 + 0.4 * h ? HOT.YELLOW : HOT.GREEN
    const u = t / (4 + 4 * h) + 7 * h
    const blink = 1 - smoothstep(0, 0.02, u - Math.floor(u)) * (1 - smoothstep(0.03, 0.06, u - Math.floor(u)))
    if (glad > 0) {
      // 一下子睜大、閃一下，再慢慢放鬆
      const q = smoothstep(0, 0.18, glad)
      this.look(NFRONT + k, x, y, z, r, mix(0.42, blink, q), 0.34 * gx, 0.34 * gy, (1 + 0.9 * q * Math.exp(-2.2 * glad)) / this.lum, LID.BUBBLE, HOT.GREEN, fade)
      return
    }
    this.look(NFRONT + k, x, y, z, r, mix(hot === HOT.GREEN ? 0.42 : blink, 0.05, dead ? 1 : L.lull), 0.34 * gx, 0.34 * gy, 1, LID.BUBBLE, hot, fade)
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
   * 鑽出下襬以後照 lordarm.ts 算好的樣子（在水裡拖的繩子）。吸盤在裡面、底下那一面，伸向船的那兩條朝著船
   */
  private tentacle(L: Lord, C: LordCloth, n: number, fade: number, fresh: boolean): void {
    const { px, py, pz, pr, v } = this
    this.tuck(C, n)
    this.trail(L, C, n)
    if (fresh) for (let q = 0; q < NP - 1; q++) C.drape(px[q], py[q], pz[q], pr[q], px[q + 1], py[q + 1], pz[q + 1], pr[q + 1], q < NIN)
    for (let q = 0; q < NP; q++) {
      pr[q] *= C.see(px[q], py[q], pz[q], v)
      px[q] = v[0]
      py[q] = v[1]
    }
    this.put(NP, hash1(n, 531) * TAU, fade)
  }

  /** 第 n 條在斗篷裡面的那一段（前 NIN 個點） */
  private tuck(C: LordCloth, n: number): void {
    const { px, py, pz, pk, pr, wx, wy, wz } = this
    const { guide: G, guideN: N, core } = C
    const w0 = ARMS[n][1]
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
      px[q] = mx + gx * h - nx * (r + UNDER) * k
      py[q] = my + gy * h - ny * (r + UNDER) * k
      pz[q] = mz + gz * h - nz * (r + UNDER) * k
      pr[q] = r
      pk[q] = 0.12 + 0.88 * smoothstep(0.62, 1, s)
      wx[q] = -nx
      wy[q] = -ny
      wz[q] = -nz
    }
  }

  /** 第 n 條露在外面的那一段（後面的點），從裡面那一段的最後一點接下去 */
  private trail(L: Lord, C: LordCloth, n: number): void {
    const { px, py, pz, pk, pr, wx, wy, wz } = this
    const { arms: S } = C
    const [, w0, , far] = ARMS[n]
    const at = n * KNOTS
    let x = px[NIN - 1]
    let y = py[NIN - 1]
    let z = pz[NIN - 1]
    // 根部跟裡面那一段差一點點（那邊照細的網子算）：往末端慢慢消掉，接起來才沒有折角
    const ex = x - S.x[at]
    const ey = y - S.y[at]
    const ez = z - S.z[at]
    let sx = wx[NIN - 1]
    let sy = wy[NIN - 1]
    let sz = wz[NIN - 1]
    for (let q = NIN; q < NP; q++) {
      const o = q - NIN
      const u = OUT_U[o]
      const k = 1 - smoothstep(0, 0.35, u)
      const x0 = x
      const y0 = y
      const z0 = z
      x = ex * k
      y = ey * k
      z = ez * k
      for (let e = 0; e < 4; e++) {
        const i = OUT_K[o] + e - 1
        const w = OUT_W[4 * o + e]
        // 頭尾各多一個點，照最後兩個往外延長
        const a = at + clamp(i, 0, KNOTS - 1)
        x += w * S.x[a]
        y += w * S.y[a]
        z += w * S.z[a]
        if (i < 0 || i >= KNOTS) {
          const b = i < 0 ? a + 1 : a - 1
          x += w * (S.x[a] - S.x[b])
          y += w * (S.y[a] - S.y[b])
          z += w * (S.z[a] - S.z[b])
        }
      }
      // 吸盤朝哪裡：一截一截順著轉過去，才不會忽然翻面
      const l = 1 / (Math.hypot(x - x0, y - y0, z - z0) || 1)
      const dx = (x - x0) * l
      const dy = (y - y0) * l
      const dz = (z - z0) * l
      if (far > 0) {
        const d = (0.5 * L.reach) / (Math.hypot(L.tx - x, L.ty - y, z) || 1)
        sx += (L.tx - x) * d
        sy += (L.ty - y) * d
        sz -= z * d
      }
      const c = sx * dx + sy * dy + sz * dz
      sx -= dx * c
      sy -= dy * c
      sz -= dz * c
      const h = 1 / (Math.hypot(sx, sy, sz) || 1)
      sx *= h
      sy *= h
      sz *= h
      px[q] = x
      py[q] = y
      pz[q] = z
      pr[q] = girth(w0, u)
      pk[q] = 1
      wx[q] = sx
      wy[q] = sy
      wz[q] = sz
    }
  }

  /**
   * 出手抓的四條：從斗篷底下鑽出來，上下包過去，末端落在圈的中間（L.arm 是伸出去幾成）。
   * 瞄準的時候只伸出一截、繃得發抖；撲空了軟軟地垂下去；抓到了纏在船身上（繞到船前面的那一段蓋住船）
   */
  private strike(L: Lord, C: LordCloth, t: number, n: number): void {
    const { px, py, pz, pk, pr, wx, wy, wz, v } = this
    const N = STALK[1]
    const [ex, ey, bend, at] = CLAW[n]
    // 根部：跟著斗篷底下那條觸手的根
    const A = C.arms
    const zr = A.z[n * KNOTS]
    C.see(A.x[n * KNOTS], A.y[n * KNOTS], zr, v)
    const rx = v[0]
    const ry = v[1]
    const held = L.state === LORD.GRAB
    const wrap = held ? smoothstep(0, 0.22, t - L.grabT) : 0
    const aiming = L.act === ACT.AIM
    const limp = L.act === ACT.OPEN ? 1 - Math.exp(-2.2 * (t - L.missT)) : 0
    const tx = held ? L.tx : L.aimX
    const ty = held ? L.ty : L.aimY
    const dir = tx < rx ? -1 : 1
    const dx = tx + dir * ex - rx
    const dy = ty + ey - ry
    const d = Math.hypot(dx, dy) || 1
    // 中段拱起來的地方（二次曲線的控制點）；射到底的時候拉直一點
    const bow = bend * d * (1.25 - 0.45 * L.arm)
    const mx = 0.5 * dx - (dir * dy * bow) / d
    const my = 0.5 * dy + (dir * dx * bow) / d
    // 纏在船上：從船的哪裡開始繞、上面那幾條往下繞、下面的往上
    const hx = L.tx + at
    const up = bend > 0 ? 1 : -1
    for (let q = 0; q < N; q++) {
      const s = q / (N - 1)
      const a = s * Math.min(1, L.arm)
      const b = 2 * a * (1 - a)
      const shake = aiming ? 0.5 * s * Math.sin(t * 34 + 2 * n + 5 * s) : 0
      let x = rx + b * mx + a * a * dx + shake
      let y = ry + b * my + a * a * dy + 0.7 * shake - limp * 15 * s * s + 1.6 * s * Math.sin(5 * s - 3 * t + n) * (0.3 + limp)
      let z = zr + (Z_STALK - zr) * Math.min(1, 1.6 * a)
      if (wrap > 0) {
        const c = (s - COIL.AT) / (1 - COIL.AT)
        let wx1 = 0
        let wy1 = 0
        let wz1 = 0
        if (c >= 0) {
          // 繞著船身：先從前面（蓋住船）過去，再繞到後面
          const g = c * COIL.TURN * TAU
          wx1 = hx + dir * 3.2 * c * COIL.TURN
          wy1 = L.ty + up * COIL.RY * Math.cos(g)
          wz1 = Z_SHIP + COIL.RZ * Math.sin(g)
        } else {
          // 從斗篷底下拉到船邊
          const e = s / COIL.AT
          const f = 2 * e * (1 - e)
          const gx = hx - rx
          const gy = L.ty + up * COIL.RY - ry
          wx1 = rx + f * (0.5 * gx - 0.1 * dir * gy) + e * e * gx
          wy1 = ry + f * (0.5 * gy + up * 7) + e * e * gy
          wz1 = zr + (Z_SHIP - zr) * e
        }
        x += (wx1 - x) * wrap
        y += (wy1 - y) * wrap
        z += (wz1 - z) * wrap
      }
      px[q] = x
      py[q] = y
      pz[q] = z
      pk[q] = 0.35 + 0.6 * smoothstep(0, 0.12, s)
      pr[q] = (3 - 1.9 * s) * (0.55 + 0.45 * smoothstep(0, 0.3, L.arm))
      wx[q] = (-dir * up * dy) / d
      wy[q] = (dir * up * -dx) / d
      wz[q] = 0.4
    }
    this.put(N, 1.6 * n, smoothstep(0.02, 0.1, L.arm))
  }

  /**
   * 解夢：從畫面外面伸進來的觸手，尾端指著船，越激烈（blaze）甩得越兇、越伸越近（press），有時候往船殼戳一下。
   * 沒解開：往後仰、舉起來（COCK），再整條掄下去，前面那一段平平地砸在船上（SLAM）。根部先動、末端最後到，像鞭子一樣越甩越快；
   * 打中的時候壓扁一點、一陣波往末端跑
   */
  private stalk(L: Lord, t: number, n: number): void {
    const { px, py, pz, pk, pr, wx, wy, wz } = this
    const N = STALK[1]
    // 從哪裡伸進來：每一條都斜斜的，四條看起來像繞著船轉
    const [rx, ry] = ROOTS[n]
    const g = smoothstep(0, 1, L.grip)
    const { blaze, writhe: T, rear } = L
    // 輪流往船殼戳過去：大部分的時間是 0，一下子伸過去又縮回來
    const near = Math.min(1, L.press + JAB * blaze * Math.max(0, Math.sin(1.15 * T + 1.7 * n)) ** 8)
    const dx = mix(HOVER[n][0], HULL[n][0], near) - rx
    const dy = mix(HOVER[n][1], HULL[n][1], near) - ry
    const d = Math.hypot(dx, dy)
    const side = hash1(n, 535) < 0.5 ? -1 : 1
    const cock = COCK[n]
    const slam = SLAM[n]
    const h = L.slam
    // 還沒砸過的話 crushT 是負無限大：sin 會算出 NaN，整條不見
    const b = Math.min(9, t - L.crushT)
    const hit = h === 1 ? Math.exp(-9 * b) : 0
    const face = Math.min(1, rear)
    for (let q = 0; q < N; q++) {
      const s = q / (N - 1)
      const bow = Math.sin(Math.PI * s) * (6 + (3 + 2.5 * blaze) * Math.sin(T * 0.8 + 1.7 * n)) + (5 + 9 * blaze) * s * (1 - s) * Math.sin(s * 9 - T * 1.6 + n) +
        LASH * blaze * s * s * Math.sin(2.7 * T - 4.5 * s + 2.1 * n)
      let x = rx + dx * s - (dy / d) * bow
      let y = ry + dy * s + (dx / d) * bow
      if (rear > 0) {
        // 舉著的時候繃得微微發抖
        x = mix(x, bezier(cock, 0, s), rear) + 0.35 * rear * (1 - h) * s * Math.sin(41 * t + 3 * n)
        y = mix(y, bezier(cock, 1, s), rear)
        const k = clamp((1 + WHIP) * h - WHIP * s, 0, 1) ** 2.4
        x = mix(x, bezier(slam, 0, s), k)
        y = mix(y, bezier(slam, 1, s) + L.dip, k) + 3 * hit * s * Math.sin(34 * b - 7 * s)
      }
      px[q] = L.tx + rx + (x - rx) * g
      py[q] = L.ty + ry + (y - ry) * g
      pz[q] = Z_STALK
      pk[q] = 0.9
      pr[q] = girth(STALK_R, s) * (1 + 0.5 * hit * smoothstep(0.4, 0.6, s))
      // 吸盤：平常朝著自己的那一邊，要砸下去的時候朝著船
      const l = 1 / (Math.hypot(x, y) || 1)
      wx[q] = mix((-side * dy) / d, -x * l, face)
      wy[q] = mix((side * dx) / d, -y * l, face)
      wz[q] = 0.4
    }
    this.put(N, 1.6 * n, L.grip > 0.02 ? 1 : 0)
  }
}

/** 解夢的觸手從離船哪裡伸進來（公尺；在畫面外面）；尾端一開始停在哪裡（眼睛的邊上）、碰到船殼是哪裡 */
const ROOTS = [[74, -28], [-36, 46], [-74, 28], [36, -46]] as const
const HOVER = [[38, -5], [-6, 27], [-38, 5], [6, -27]] as const
const HULL = [[20.5, 0], [0, 10.5], [-20.5, 0], [0, -10.5]] as const
/** 根部多粗（公尺）：使用者要粗一點，可是尾段要跟井主自己的觸手一樣收成細細的尖端（同一條公式：lordarm.ts 的 girth） */
const STALK_R = 6
/** 最激烈的時候往船戳多深（跟 press 加在一起）、尾端左右甩幾公尺 */
const JAB = 0.3
const LASH = 5.5
/** 砸下去的時候末端比根部晚多少（跟整個動作比） */
const WHIP = 0.4
/**
 * 舉起來、砸在船上的樣子：三次貝茲曲線的四個點（離船的中間幾公尺；第一個是根部，跟 ROOTS 一樣）。
 * 舉起來是往後仰、尾端翹高；砸下去以後粗的那一段平平地壓在船上，細的尾端甩過船的另一頭，不是拿尖端去戳
 */
const COCK = [
  [74, -28, 50, 22, 40, 10, 17, 27],
  [-36, 46, -44, 24, -34, 8, -15, 27],
  [-74, 28, -52, 30, -50, 2, -33, 15],
  [36, -46, 44, -20, 30, -8, 22, -25],
] as const
const SLAM = [
  [74, -28, 46, 24, 10, 8, -24, 0],
  [-36, 46, -40, 13, -10, 3, 25, 2],
  [-74, 28, -46, 14, -18, -3, 20, -5],
  [36, -46, 34, -13, 8, -5, -24, -6],
] as const
/** 三次貝茲曲線的第 s 成在哪裡（c = 0 左右、1 上下） */
const bezier = (p: readonly number[], c: number, s: number): number => {
  const o = 1 - s
  return o * o * o * p[c] + 3 * o * o * s * p[c + 2] + 3 * o * s * s * p[c + 4] + s * s * s * p[c + 6]
}

/** 畫面裡看得到的井主、千眼的小孩（姿勢算到現在）。y1 是上面 */
export function lordIn(w: World, pose: LordPose, x0: number, x1: number, y0: number, y1: number): boolean {
  const L = w.level?.lord
  if (!L || (L.show <= 0.02 && L.grip <= 0.02 && L.san <= 0.2 && !L.foe && !gemIn(L.gem, w))) return false
  pose.update(L, w)
  return pose.x1 > x0 && pose.x0 < x1 && pose.y1 > y0 && pose.y0 < y1
}

/** 千眼的小孩可能在畫面裡 */
function gemIn(G: Gem | null, w: World): boolean {
  if (!G || G.state === GEM.BACK || G.fade <= 0.02) return false
  if (G.state !== GEM.HOME) return true
  const p = G.lair!.gem!
  return Math.abs(p.x - w.sub.x) < 2 * GEM_FAR[0] && Math.abs(p.y - w.sub.y) < 2 * GEM_FAR[1]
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
  d[o++] = P.fire
  d[o++] = P.pulse
  d[o++] = P.fx - x0
  d[o++] = P.fy
  d[o++] = P.fz
  d[o++] = P.wake
  d[o++] = P.front ? 1 : 0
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

/** 眼球的火照多遠（公尺，從眼球的中間算起）：到第一個數字都是最亮的（貼著眼球），第二個以外照不到 */
export const GLOW = [6.8, 17] as const
/**
 * 滾金邊：兜帽從帽緣往後幾排；披肩最下面幾排、上面再一條細的（從最後一排往上數）；斗篷從幾成高開始是寬的、細的那條從幾成到幾成。
 * SHADE：亮到多少以下、PIT：摺痕凹到多少以下算陰影，換成陰影的顏色；KEY：布的亮面多亮（白布比以前的黃布亮很多，太亮會搶走眼球的注意）；
 * FILL：陰影裡還有多亮（全黑的話白布會像一條條的繃帶）；RIM：輪廓邊緣透出來的金光多亮
 */
export const TRIM = { LIP: 1.5, CAPE: 3, CAPE_LINE: [4, 5], HEM: 0.937, HEM_LINE: [0.868, 0.89], SHADE: 0.34, PIT: 0.5, KEY: 1.12, FILL: 0.1, RIM: 0.3 } as const
const EYE_MAT = [MAT.BEAST_EYE, MAT.BEAST_IRIS, MAT.BEAST_GLOW]

/** CPU 版 */
export class LordSkin extends BeastSkin {
  protected override readonly kind: number = OBJ.LORD
  private readonly pose = new LordPose()
  private readonly n1 = new VNoise()
  private readonly n2 = new VNoise()
  private readonly n3 = new VNoise()
  private readonly n4 = new VNoise()
  /** 每個取樣點現在最靠鏡頭的是多近（岩石是無限大：一定在牠前面） */
  private zb = new Float32Array(0)
  /** 網子的點在第幾個取樣點（小數） */
  private readonly qx = new Float64Array(NVERT)
  private readonly qy = new Float64Array(NVERT)

  /** bare：解夢，外面全黑了，除了船都是海水 */
  draw(f: Field, w: World, x0: number, y0: number, mps: number, beam: Float32Array, bare = false): void {
    const P = this.pose
    if (!lordIn(w, P, x0, x0 + f.SW * mps, y0 - f.H * SY * mps, y0)) return
    this.begin(f, w, x0, y0, mps, beam)
    this.lum = P.lum
    this.near(w, P)
    this.depths(P, bare)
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

  /** 牠可能碰到的地方：海水、千眼（從牠的斗篷後面竄出來）是無限遠，船在 Z_SHIP，別的東西（岩石）擋在前面 */
  private depths(P: LordPose, bare: boolean): void {
    const { f } = this
    const n = f.SW * f.H * SY
    if (this.zb.length !== n) this.zb = new Float32Array(n)
    if (!this.box(P.x0 - 1, P.x1 + 1, P.y0 - 1, P.y1 + 1)) return
    const { zb } = this
    const { so, SW, W, H, solid } = f
    if (bare) {
      // 觸手從四個角落伸進來，框框就是整個畫面：先整片填，只看有船的那幾格
      zb.fill(-ROCK_Z)
      for (let q = 0; q < W * H; q++) {
        if (solid[q] === 0) continue
        const at = SY * SW * Math.floor(q / W) + SX * (q % W)
        for (let s = 0; s < SX * SY; s++) {
          const k = at + (s >> 1) * SW + (s & 1)
          if (so[k] === OBJ.SUB) zb[k] = Z_SHIP
        }
      }
      return
    }
    for (let j = this.j0; j <= this.j1; j++) {
      for (let q = j * SW + this.i0, e = j * SW + this.i1; q <= e; q++) zb[q] = so[q] === OBJ.WATER || so[q] === OBJ.BEAST ? -ROCK_Z : so[q] === OBJ.SUB ? Z_SHIP : ROCK_Z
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

  /** 一截觸手：又濕又暗的紫色，裡面那一排吸盤是金色（跟斗篷的滾邊一樣） */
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
    const front = P.front && n >= NBACK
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
        if (z <= zb[q] && !(front && zb[q] === ROCK_Z)) continue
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
            m = MAT.GILT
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
        if (hood ? this.hoodAt(P, q, i, j, z, X * l, Y * l, Z * l, c, m, W) : this.clothAt(P, q, i, j, X * l, Y * l, Z * l, c, m / (R - 1), W, side < 0)) zb[q] = z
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
    // 皺摺凹下去的地方暗；肩膀在兜帽的影子裡
    const fold = 0.5 * Math.abs(Math.cos(0.5 * (FOLD[0] * c + WARP[0] * w))) + 0.38 * Math.abs(Math.cos(0.5 * (FOLD[1] * c + WARP[1] * w))) +
      0.12 * Math.abs(Math.cos(0.5 * (FOLD[2] * c + WARP[2] * w)))
    const deep = 0.55 + 0.45 * smoothstep(0.05, 0.4, s)
    const ao = (1 - deep * (1 - smoothstep(0.22, 0.95, fold))) * (0.12 + 0.88 * smoothstep(HEM_S - 0.03, HEM_S + 0.13, s)) * (inner ? 0.35 : 1)
    const dirt = 0.72 + 0.4 * n2.at(c * 6, s * 24, CLOTH_SEED[1])
    const key = Math.max(0, nx * P.kx + ny * P.ky + nz * P.kz)
    const rim = inner ? 0 : (1 - Math.abs(nz)) ** 3
    const hem = smoothstep(0.955, 1, s)
    const face = this.face(P, x, y, nx, ny, nz)
    if (s > TRIM.HEM || (s > TRIM.HEM_LINE[0] && s < TRIM.HEM_LINE[1])) {
      this.put(q, x, y, this.gilt(face, ao, dirt) * this.lit(i, j), MAT.GILT, this.gilt(key, ao, dirt) + 0.14 * hem, MAT.GILT, 0.2 + 0.5 * rim + 0.3 * hem)
    } else {
      const tone = (TRIM.KEY * key * key * ao + TRIM.FILL * (0.4 + 0.6 * ao)) * dirt
      this.put(q, x, y, (0.03 + 0.72 * face) * ao * dirt * this.lit(i, j), ao < TRIM.PIT ? MAT.CLOAK_FOLD : MAT.CLOAK,
        tone + TRIM.RIM * rim * ao, this.hue(tone, TRIM.RIM * rim * ao, c * 22, s * 60), 0.2 + 0.5 * rim)
    }
    f.sv[q] *= P.show
    return true
  }

  /**
   * 布自己發的光是什麼顏色：亮的是布、暗的是陰影，輪廓邊緣透出來的是金色（像背後有光）。
   * 亮暗交界照布的紋路（u、v）散開：兜帽頂上又大又平，一刀切的話會看到一條換色的線
   */
  private hue(tone: number, rim: number, u: number, v: number): number {
    if (rim > tone) return MAT.GILT
    const k = tone / TRIM.SHADE
    return k > 1.5 || (k > 0.5 && k > 0.5 + this.n1.at(u, v, CLOTH_SEED[0])) ? MAT.CLOAK : MAT.CLOAK_FOLD
  }

  /** 金邊多亮：k 是面向光多少、ao 是摺痕多深。金屬的：正對著光的地方一小塊特別亮，摺痕裡也不會全黑 */
  private gilt(k: number, ao: number, dirt: number): number {
    return (0.34 + 0.7 * k * k + 0.5 * k ** 10) * (0.5 + 0.5 * ao) * dirt
  }

  /** 眼球的火照到這一面多少：朝著它、離它越近越亮；soft：背對著的也照得到幾成（帽緣的邊很薄，透得過去） */
  private glow(P: LordPose, x: number, y: number, z: number, nx: number, ny: number, nz: number, soft: number): number {
    const dx = P.fx - x
    const dy = P.fy - y
    const dz = P.fz - z
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-6
    const k = clamp((GLOW[1] - d) / (GLOW[1] - GLOW[0]), 0, 1)
    return P.fire * k * k * Math.max(0, soft + ((1 - soft) * (nx * dx + ny * dy + nz * dz)) / d)
  }

  /** 兜帽的一個取樣點：m 是第幾排（LIP 以前是裡面，只有眼球的火照得到）、w 是摺痕多深（0 凹、1 凸） */
  private hoodAt(P: LordPose, q: number, i: number, j: number, z: number, nx: number, ny: number, nz: number, c: number, m: number, w: number): boolean {
    const { n1, n2, f, x0, y0, mps } = this
    // 花紋左右對稱：一圈的接縫在胸口正中間，才看不出來
    const cc = Math.abs(c - Math.PI)
    // 攤在肩膀上的那一圈邊破破爛爛的
    const hem = smoothstep(HR - 4.5, HR - 1, m)
    if (hem > 0 && n1.at(cc * 11, 3.5, CLOTH_SEED[0]) > 1.55 - 0.85 * hem) return false
    const x = x0 + (i + 0.5) * mps
    const y = y0 - (j + 0.5) * mps
    const lip = smoothstep(LIP - 0.5, LIP + 0.2, m) * (1 - smoothstep(LIP + 0.6, LIP + 1.8, m))
    const heat = this.glow(P, x, y, z, nx, ny, nz, m < LIP - 0.5 ? 0.15 : 0.75 * lip)
    const dirt = 0.72 + 0.4 * n2.at(cc * 5, m * 0.55, CLOTH_SEED[1])
    if (m < LIP - 0.5) {
      // 帽子裡面是暗的，看得出臉在一頂帽子裡；下巴那邊亮一點：那裡是托著眼球的布，太暗會像一個洞
      const g = (0.4 + 0.8 * smoothstep(-0.1, -0.8, Math.cos(cc))) * heat * dirt
      this.put(q, x, y, 0.02 * this.lit(i, j), g > 0.4 ? MAT.BEAST_IRIS : MAT.LAVA_LIT, g, g > 0.4 ? MAT.BEAST_IRIS : MAT.LAVA_LIT, 0.05)
    } else {
      const key = Math.max(0, nx * P.kx + ny * P.ky + nz * P.kz)
      const rim = (1 - Math.abs(nz)) ** 3
      const face = this.face(P, x, y, nx, ny, nz)
      const low = HR - 1 - m
      const trim = m < LIP + TRIM.LIP || low < TRIM.CAPE || (low > TRIM.CAPE_LINE[0] && low < TRIM.CAPE_LINE[1])
      const tone = (TRIM.KEY * key * key * w + TRIM.FILL * (0.4 + 0.6 * w)) * dirt
      const a = trim ? this.gilt(face, w, dirt) : (0.03 + 0.72 * face) * w * dirt
      const g = trim ? this.gilt(key, w, dirt) + 0.16 * lip + 0.1 * hem : tone + TRIM.RIM * rim * w
      const r = 1.3 * heat
      this.put(q, x, y, a * this.lit(i, j), trim ? MAT.GILT : w < TRIM.PIT ? MAT.CLOAK_FOLD : MAT.CLOAK, g + r,
        r > 1.2 * g ? MAT.BEAST_IRIS : r > 0.5 * g ? MAT.LAVA : trim ? MAT.GILT : this.hue(tone, TRIM.RIM * rim * w, c * 22, m * 1.9), 0.2 + 0.5 * rim + 0.3 * lip)
    }
    f.sv[q] *= P.show
    return true
  }

  /** 眼球：一顆球加上外面的火苗。公式跟 glsl.ts 的 lordFire 一樣 */
  private fireball(P: LordPose, n: number): void {
    const { f, x0, y0, mps, zb, n1, n2, n3, n4 } = this
    const { SW, sv } = f
    const fade = P.ef[n]
    const cx = P.ex[n]
    const cy = P.ey[n]
    const cz = P.ez[n]
    const r = P.er[n]
    const lum = P.el[n]
    const T = P.ea[n]
    const R = (1 + FIRE.OUT) * r
    // 睜開多少：中間那條縫左右、上下各多寬（除以半徑；全開的時候比眼球還大）
    const o = P.wake
    const ow = 4 * o * o
    const oh = FIRE.PH + 2 * o
    if (!this.box(cx - R, cx + R, cy - R, cy + R)) return
    // 瞳孔至少一個取樣點寬，遠遠的也看得到一條縫
    const pw = Math.max(P.eo[n], (0.9 * mps) / r)
    // 眼珠朝哪裡（G）、它的右邊（S）、它的上面（U）
    const gl = 1 / Math.sqrt(P.gx[n] * P.gx[n] + P.gy[n] * P.gy[n] + 1)
    const Gx = P.gx[n] * gl
    const Gy = P.gy[n] * gl
    const Gz = gl
    const h = 1 / Math.sqrt(Gx * Gx + Gz * Gz)
    const Sx = Gz * h
    const Sz = -Gx * h
    const Ux = Gy * Sz
    const Uy = Gz * Sx - Gx * Sz
    const Uz = -Gy * Sx
    for (let j = this.j0; j <= this.j1; j++) {
      const y = y0 - (j + 0.5) * mps
      const v = (y - cy) / r
      for (let i = this.i0, q = j * SW + i; i <= this.i1; i++, q++) {
        const x = x0 + (i + 0.5) * mps
        const u = (x - cx) / r
        const D2 = u * u + v * v
        if (D2 >= (1 + FIRE.OUT) * (1 + FIRE.OUT)) continue
        let I = 0
        let z = cz
        if (D2 < 1) {
          const nz = Math.sqrt(1 - D2)
          z = cz + r * nz
          if (z <= zb[q]) continue
          const p = u * Sx + nz * Sz
          const s = u * Ux + v * Uy + nz * Uz
          const w = u * Gx + v * Gy + nz * Gz
          const ap = Math.abs(p)
          const lens = ap / pw + (s * s) / (FIRE.PH * FIRE.PH)
          if (w > 0 && lens < 1) {
            zb[q] = z
            this.put(q, x, y, 0, MAT.BEAST_IRIS, 0.01, MAT.BEAST_IRIS, 0)
            sv[q] *= fade
            continue
          }
          // 離中間多遠（1 = 眼球的側面，再過去是背面）、哪個方向；左右兩半各自往外燒，中間剛好隔著瞳孔
          const l = Math.sqrt(p * p + s * s)
          const rho = w > 0 ? l : 2 - l
          const phi = Math.atan2(s, ap)
          const half = p < 0 ? 37 : 0
          const a = n1.at(phi * 4.6 + half, rho * 1.7 - T * 0.8, FIRE.SEED)
          const b = n2.at(phi * 10.5 + half, rho * 2.9 - T * 1.5, FIRE.SEED + 1)
          // 離瞳孔的邊多遠
          const as = Math.abs(s)
          const eh = Math.max(0, ap - pw * Math.max(0, 1 - (as * as) / (FIRE.PH * FIRE.PH)))
          const ev = Math.max(0, as - FIRE.PH)
          const e = Math.sqrt(eh * eh + 4 * ev * ev)
          const k = 0.55 * a + 0.45 * b
          I = 0.26 + 0.8 * smoothstep(0.22, 0.78, k) + 0.75 * Math.exp(-e * 11) + 0.36 * smoothstep(0.62, 1, rho) * b - 0.42 * smoothstep(0.55, 0.2, a) * smoothstep(0.06, 0.22, e)
          I = Math.max(0.1, I) * (1 - smoothstep(0.7, 1, ap / ow + (s * s) / (oh * oh)))
        } else {
          z = cz + FIRE.FRONT * r
          if (z <= zb[q]) continue
          const k = 0.6 * n3.at(u * 3.1, v * 1.7 - T * 1.7, FIRE.SEED + 2) + 0.4 * n4.at(u * 7.3, v * 3.7 - T * 3.1, FIRE.SEED + 3)
          // 往上的短一點：帽子上面比較窄，會從兩邊透出來
          I = (1 - (Math.sqrt(D2) - 1) / (FIRE.OUT * (1 - 0.6 * smoothstep(0, 0.6, v)))) * (0.35 + 1.9 * k) - 0.2 - 2 * (1 - o)
          if (I < 0.05) continue
        }
        zb[q] = z
        const hue = I * P.es[n]
        const m = FIRE_MAT[hue < FIRE_T[0] ? 0 : hue < FIRE_T[1] ? 1 : hue < FIRE_T[2] ? 2 : 3]
        this.put(q, x, y, 0, m, Math.min(1.25, I) * lum, m, 0.5)
        sv[q] *= fade
      }
    }
  }

  /** 一隻眼睛（LID）：一條縫的（幻象，上眼皮壓低）、千眼的泡泡（項鍊）、眼球 */
  private eye(P: LordPose, n: number): void {
    const fade = P.ef[n]
    if (fade <= 0.02) return
    if (P.lid[n] === LID.FIRE) {
      this.fireball(P, n)
      return
    }
    const { f, x0, y0, mps, zb } = this
    const { SW, sv } = f
    const z = P.ez[n]
    const wide = P.es[n]
    // 至少一個取樣點大：小的眼睛不會不見
    const r = Math.max(P.er[n], 0.6 * mps)
    const lid = P.lid[n]
    const cx = P.ex[n]
    const cy = P.ey[n]
    const ry = Math.max(0.02, 0.66 * P.eo[n])
    if (!this.box(cx - r, cx + r, cy - r, cy + r)) return
    const iris = EYE_MAT[P.hot[n]]
    const lum = P.el[n]
    for (let j = this.j0; j <= this.j1; j++) {
      const y = y0 - (j + 0.5) * mps
      const v = (y - cy) / r
      for (let i = this.i0, q = j * SW + i; i <= this.i1; i++, q++) {
        if (z <= zb[q]) continue
        const x = x0 + (i + 0.5) * mps
        const u = (x - cx) / r / wide
        if (lid === LID.BUBBLE || lid === LID.GEM) {
          // 千眼的一顆泡泡：裡面一隻眼睛、一條直的瞳孔（eyeskin.ts）。外面那圈膜（鑲金邊的是金色）只用一種顏色、暗一點：珠子很小，兩種顏色會糊在一起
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
            const m = lid === LID.GEM ? MAT.GILT : MAT.PLASMA
            this.put(q, x, y, (0.12 + 0.45 * ring) * this.lit(i, j), m, 0.06 + 0.5 * ring, m, 0.6)
          }
          sv[q] *= fade
          continue
        }
        // 斜斜的杏仁形，直的瞳孔
        const vt = v - P.ea[n] * u
        const h = ry * (1 - u * u)
        if (Math.abs(vt) >= h) continue
        zb[q] = z
        const hole = Math.abs(u - P.gx[n]) / 0.16 + Math.abs(vt - P.gy[n]) / (0.95 * ry) < 1
        this.put(q, x, y, (hole ? 0.02 : 1) * this.lit(i, j), iris, hole ? 0 : (1.1 - 0.5 * Math.abs(vt) / h - 0.3 * u * u) * lum, iris, 0.8)
        sv[q] *= fade
      }
    }
  }
}
