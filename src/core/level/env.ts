/**
 * 關卡的環境：熱泉、冷泉、火山、冰、混濁的水、海流、濁流、信標。全部是時間的函數（不用存狀態、不用 Math.random），
 * 同一個時間算出來一定一樣：CPU 版（core/render.ts）、GPU 版（platform/gpu/glsl.ts 的 ENV）、測試都照這裡。
 *
 * 危險不照固定的節奏：每個熱泉、火山、濁流把時間切成一格一格（period 秒），每一格「噴不噴、在格子裡的什麼時候、
 * 警告多久、噴多久、多強、哪一種」都照雜湊（ventEvent、volcEvent、surgeNow）。所以兩次之間有時候很短、有時候很久，
 * 偶爾整格都不噴、偶爾只有地震沒有噴；每一格最後一定留一段安靜的時間（QUIET），所以一定等得到空檔。
 *
 * 分兩層：
 * - 每一格開始先算 EnvFrame（frameEnv）：畫面附近每個熱泉、火山「現在」的狀態（噴多強、火山灰飄到哪裡、衝擊波到哪裡）、
 *   霧的區域（濁流的前緣在哪裡）、浮冰飄到哪裡、一團團的泥沙。CPU、GPU 用同一份（GPU 版當成 uniform 傳上去）
 * - 每個取樣點、每一格的公式（下面的 jetAt、lavaAt、envCell、floeAt…），GLSL 照抄
 *
 * 對潛水艇的影響（hazardAt）在 world.ts 每一步算：熱泉、噴發柱往上推（冷泉只往下帶一點點，主要是冷）、亂流左右甩、噴發的衝擊波一圈往外推、
 * 火山灰和濁流裡推不動（阻力）、海流帶著走、冷的地方螺旋槳結冰、熱的地方化冰。
 * 火山另外會讓船殼變熱（burn）：噴發柱、火山彈、熔岩流、火山口、熱的火山灰；熱到 100% 過熱停機（world.ts）。
 * 熱泉也會熱，但加起來最多 VENT_BURN（溫度停在一半以下，永遠不會停機）：火山的危險等級比地熱高很多。
 * 有的火山一直冒氣泡（脫氣）：水變輕，潛水艇往下掉（sink）
 *
 * 改這裡的公式要一起改 platform/gpu/glsl.ts 的 ENV（?debug 按 K 跟 CPU 版比）
 */
import { MAT } from '../grid'
import { AXIAL, M_HEAVE, MASS, NSTRIP, SPIN_K, STRIP_R, STRIP_U, STRIP_W, U_G } from '../hydro'
import { fbm1, hash2, vnoise1, vnoise2, VNoise } from '../noise'
import { blink } from '../sub'
import type { Loot } from './loot'
import { BODY_MID, CHATTER, type Cliff, FLOE_PAR, GEYSER, GOAL_R, type LevelPlan, type Lume, PULSE, type Snag, SUPER, type Vent, type Volcano, type Zone } from './plan'

const mod = (a: number, b: number): number => ((a % b) + b) % b
const ramp = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x)

/** 兩邊順序隨便的 smoothstep（跟 GLSL 的 sst 一樣） */
export function sst(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// ── 熱泉、冷泉 ───────────────────────────────────────────────────────
/** 每一格最後至少安靜多久（秒） */
export const QUIET_V = 2.2
/** 熱泉現在：a 噴多強（0～1.5）、pre 快要噴了（0～1）、smoke 黑煙（冷泉是冷霧）還有多少；h、w、dir 照 Vent */
export interface VentNow {
  x: number
  y: number
  a: number
  pre: number
  smoke: number
  seed: number
  h: number
  w: number
  dir: number
}

export const newVentNow = (): VentNow => ({ x: 0, y: 0, a: 0, pre: 0, smoke: 0, seed: 0, h: 0, w: 0, dir: 1 })

/** 一格裡的事件：在格子的第 start 秒開始警告 warn 秒，再噴 dur 秒，強度 I（沒有事件 on = false） */
interface VEv {
  on: boolean
  start: number
  warn: number
  dur: number
  I: number
}
const vev: VEv = { on: false, start: 0, warn: 0, dur: 0, I: 0 }

/**
 * 熱泉第 n 格的事件（照種類：一陣一陣的、一下一下很短的、很久才噴一次但很大的）。
 * 一串連在一起的熱泉（ev）用同一個雜湊：每一格噴不噴、噴多久都一樣，只差 phase，看起來像一陣浪沿著地板傳過去
 */
function ventEvent(v: Vent, n: number, o: VEv): VEv {
  const sd = v.ev ?? v.seed
  // 直接呼叫 hash2（不建小函式：每一格每個熱泉都要算，建小函式會一直配置記憶體）
  const hs = sd * 13 + 7
  let skip: number
  if (v.kind === CHATTER) {
    skip = 0.3
    o.warn = 0.3 + 0.4 * hash2(n, 1, hs)
    o.dur = 0.4 + 0.9 * hash2(n, 2, hs)
    o.I = 0.35 + 0.45 * hash2(n, 3, hs)
  } else if (v.kind === GEYSER) {
    skip = 0.45
    o.warn = 1.2 + 1.5 * hash2(n, 1, hs)
    o.dur = 2.6 + 3.8 * hash2(n, 2, hs)
    o.I = 1.0 + 0.5 * hash2(n, 3, hs)
  } else {
    skip = 0.12
    o.warn = 0.8 + 1.2 * hash2(n, 1, hs)
    o.dur = 1.6 + 2.4 * hash2(n, 2, hs)
    o.I = 0.6 + 0.5 * hash2(n, 3, hs)
  }
  o.on = hash2(n, 0, hs) >= skip
  // 一輪裡一定放得下：警告 + 噴 + 安靜的空檔（噴太久的話縮短；縮短的長度也要亂，不然週期短的熱泉每次都噴一樣久）
  o.dur = Math.min(o.dur, Math.max(0.3, v.period - o.warn - QUIET_V) * (0.55 + 0.45 * hash2(n, 5, hs)))
  o.start = hash2(n, 4, hs) * Math.max(0, v.period - o.warn - o.dur - QUIET_V)
  return o
}

/** 噴的時候強度怎麼變（e = 噴了幾秒）：一陣一陣的會抖、很大的一開始衝最強 */
function ventShape(v: Vent, e: number, ev: VEv): number {
  const env = ramp(e / 0.3) * ramp((ev.dur - e) / 0.5)
  const k = v.kind === GEYSER ? 1 + 0.4 * Math.exp(-e / 0.6) : v.kind === PULSE ? 0.82 + 0.18 * Math.sin(e * 11 + v.seed) : 1
  return env * ev.I * k
}

export function ventNow(v: Vent, t: number, o: VentNow): VentNow {
  const u = t + v.phase
  const n = Math.floor(u / v.period)
  const tau = u - n * v.period
  o.x = v.x
  o.y = v.y
  o.seed = v.seed
  o.h = v.h
  o.w = v.w
  o.dir = v.dir
  o.a = 0
  o.pre = 0
  o.smoke = 0
  const ev = ventEvent(v, n, vev)
  if (ev.on && tau >= ev.start) {
    const k = tau - ev.start
    if (k < ev.warn) o.pre = k / ev.warn
    else if (k < ev.warn + ev.dur) {
      const e = k - ev.warn
      o.a = ventShape(v, e, ev)
      o.smoke = Math.min(1, e / 0.8)
    } else o.smoke = Math.exp(-(k - ev.warn - ev.dur) / 3)
    return o
  }
  // 上一格的黑煙還沒散
  const p = ventEvent(v, n - 1, vev)
  if (p.on) o.smoke = Math.exp(-(tau + v.period - p.start - p.warn - p.dur) / 3)
  return o
}

/** 熱水柱（冷鹵水）第 hp 公尺（沿著流的方向）的半寬、左右擺多少 */
export function ventHalfW(v: VentNow, hp: number): number {
  return (0.9 + 0.3 * hp) * (v.w / 1.6)
}

export function ventSway(v: VentNow, hp: number, t: number): number {
  return Math.sin(hp * 0.17 - t * 1.1 + v.seed) * 0.1 * hp
}

// ── 火山 ─────────────────────────────────────────────────────────
/** 噴發柱多高（大小 1 的火山；最高到洞頂）、往上長到多高就不再變寬、推潛水艇多強、衝擊波多強；熔岩碎塊、火山彈幾顆 */
export const PLUME_H = 55
export const PLUME_W = 45
export const VOLC_ACC = 28
export const SHOCK_ACC = 150
export const EMBERS = 96
export const BOMBS = 24
/** 火山彈掉下來多快（公尺／秒²） */
export const BOMB_G = 6.8
/**
 * 每一格最後至少安靜多久（秒）：大小 1 的火山 QUIET_C，越大越久（每大 1 多 QUIET_S 秒）。
 * 超級火山的噴發柱加上船身大約 100～140 公尺寬（越高越寬），全速（21 m/s）要 5～7 秒才穿得過去，所以留 10 秒左右
 */
export const QUIET_C = 3.5
export const QUIET_S = 1.8
export const quietOf = (c: { s: number }): number => QUIET_C + QUIET_S * Math.max(0, c.s - 1)
/**
 * 船殼每秒熱多少（burn，乘在「被噴到多少」上）：噴發柱、火山彈打到、衝擊波經過、火山口附近、熔岩流上面、熱的火山灰。
 * 散熱是 world.ts 的 COOL × 溫度：噴發柱的正中間一秒多就過熱，邊上熱不到停機
 */
export const BURN_PLUME = 1.3
export const BURN_BOMB = 4
export const BURN_SHOCK = 2.5
export const BURN_CRATER = 0.5
export const BURN_FLOW = 0.22
export const BURN_ASH = 0.2
/**
 * 熱泉（一串加起來）、噴發柱最多推多大力（公尺／秒²）：再大的話潛水艇被壓在天花板上，碰撞每一步推出來的追不上，
 * 會陷進岩石裡（每秒 30 格的時候大約陷 2 × 加速度 / 900 公尺）
 */
export const PUSH_MAX = 32
/**
 * 噴發柱、熱泉裡的亂流有多亂：橫著的流速大約是往上的幾成（噴流的紊流強度 20%～30%）。
 * 旁邊來的水推船身的力 ∝ 流速²：平平的船身只有船頭擋到（AXIAL，幾乎推不動），斜起來才被橫著沖（見 hydro.ts）
 */
const TURB_I = 0.25
/**
 * 火山彈的密度（kg/m³）：玄武岩 2900，火山彈裡面有氣泡，大約 2500。最大的一顆（半徑 1.4 公尺）大約 30 噸，
 * 打在 1000 噸的潛水艇上只推得動零點幾 m/s，打在船頭、船尾讓船身轉個幾度（真的動量；船殼很燙、會受損才是火山彈可怕的地方）
 */
const RHO_ROCK = 2500
export const PLUME_MAX = 60
/**
 * 冷泉的鹵水推潛水艇的力是熱泉的幾成，而且不推斜（沒有力矩）。真的鹵水不是噴出來的：海水結冰擠出來的濃鹽水又冷又重，
 * 靠比較重慢慢往下沉（像糖漿往下滴），沒有熱泉那種壓力、熱浮力往上衝的力道；比海水重的話泡在裡面的那一頭反而被抬一點，
 * 一條細細的鹵水流兩個加起來幾乎沒有，只留一點點往下帶的感覺。鹵水真正的危險是冷：螺旋槳結冰、船殼冰封（o.cold）
 */
export const BRINE_PUSH = 0.1
/** 熱泉最多把潛水艇往上推到多快（公尺／秒，噴得越高越快；再快就不推了） */
export const ventVmax = (h: number): number => 6 + 0.15 * h
/** 熱泉加起來最多熱多少（每秒）：散熱 0.35 × 溫度，所以溫度最多 0.4，不會停機 */
export const VENT_BURN = 0.14
/**
 * 海中斷崖（plan.ts 的 Cliff）：船身整個在輕的水裡的時候往下掉多快（公尺／秒²，乘在 Cliff.k 上）。
 * 升降 LIFT 14：一直按著 ↑ 撐得住（還能慢慢往上，4 m/s 左右）；放開的話沒有反推（world.ts 的 brakeY），
 * 一下子掉到 7 m/s 左右，一兩秒就撞到下面的岩壁（超過 DENT_V，船殼受損）。
 * 船身有幾成進去就掉幾成（CLIFF_FILL：一半多一點進去就整個掉）：開過斷崖面的那一兩秒突然往下沉
 */
export const CLIFF_ACC = 9
const CLIFF_FILL = 1.5
/** 邊界多寬（公尺）：浮力在這一段裡變（很窄：斷崖） */
export const CLIFF_EDGE = 1
/** 斷崖面左右彎多少、下緣（內波）上下起伏多少（公尺） */
export const CLIFF_FRONT = 1.5
export const CLIFF_WAVE = 2.2
/**
 * 聲納掃過邊界的回波（只有聲納看得到，探照燈照不出來：水就是水）：多亮、多粗（公尺；最少照取樣點大小）、
 * 幾秒以後不畫（blipDecay：先亮一下，兩三秒褪掉）
 */
export const CLIFF_ECHO = 0.6
export const CLIFF_BAND = 0.55
export const CLIFF_KEEP = 6

/**
 * 點 (x, y) 在斷崖（x0～x1、下緣 yb、上緣 yt、相位 ph）裡面多深（公尺；正的在輕的水裡，0 在邊界上，負的在外面）：
 * 左右兩個斷崖面照高度彎一點、慢慢晃；下緣、上緣是往前跑的內波。GPU 版（platform/gpu/glsl.ts 的 cliffS）同一個公式
 */
export function cliffS(x0: number, x1: number, yb: number, yt: number, ph: number, x: number, y: number, t: number): number {
  const v = y - yb
  const u = x - x0
  return Math.min(x - cliffXL(x0, ph, v, t), cliffXR(x1, ph, v, t) - x, y - cliffYB(yb, ph, u, t), cliffYT(yt, ph, u, t) - y)
}
/** 斷崖的左、右面在高度 v（離下緣幾公尺）的地方在哪裡；下緣、上緣在 u（離左邊幾公尺）的地方多高（cliffS 拆開：畫面一列、一欄算一次） */
export const cliffXL = (x0: number, ph: number, v: number, t: number): number => x0 + CLIFF_FRONT * Math.sin(v * 0.19 + ph + 0.35 * t)
export const cliffXR = (x1: number, ph: number, v: number, t: number): number => x1 + CLIFF_FRONT * Math.sin(v * 0.23 + 1.7 * ph - 0.3 * t)
export const cliffYB = (yb: number, ph: number, u: number, t: number): number =>
  yb + CLIFF_WAVE * (0.65 * Math.sin(u * 0.13 - 0.9 * t + ph) + 0.35 * Math.sin(u * 0.31 + 1.4 * t + 2.3 * ph))
export const cliffYT = (yt: number, ph: number, u: number, t: number): number => yt + CLIFF_WAVE * Math.sin(u * 0.11 + 0.6 * t + 0.7 * ph)
/** 邊界的回波一段一段的（斜的條紋：橫的、直的邊都斷成虛線）：u 離左邊幾公尺 */
export const cliffDash = (ph: number, u: number, y: number): number => 0.4 + 0.3 * (1 + Math.sin((u + y) * 1.3 + ph))

/** 脫氣的氣泡柱：水變輕，往下掉多快（公尺／秒²，乘在 degas 上；升降 LIFT 8.6，按著 ↑ 還是上得去） */
export const DEGAS_ACC = 5
/** 火山的時間軸（volcU）最多快慢多少 */
const WARP = 0.35
/** 噴發的種類：沒有、只有地震（虛驚一場）、突然的爆發、很久的噴發、連著兩次 */
export const NONE = 0
export const TREMOR = 1
export const BURST = 2
export const LONG = 3
export const DOUBLE = 4
/** 衝擊波從火山口往外跑多久（秒）、多快（大小 1 的火山，公尺／秒） */
export const SHOCK_T = 1.8
export const SHOCK_V = 40
/** 火山群一輪是連鎖爆發的機率（整群一座接一座炸開）；超級火山一輪是特大爆發的機率 */
export const CASCADE_P = 0.3
export const MEGA_P = 0.2

export interface VolcNow {
  x: number
  y: number
  /** 噴多強（0～1.5）、快要噴了（地震，0～1） */
  erupt: number
  warn: number
  /** 火山口的熔岩多亮 */
  glow: number
  /** 這一次（或上一次）噴發開始以後幾秒、哪一格（熔岩碎塊的亂數用）、噴多久、多強、哪一種；連噴兩次的第二次在第幾秒（沒有是 -1） */
  te: number
  cycle: number
  D: number
  I: number
  type: number
  t2: number
  /** 這一輪是整群的連鎖爆發（警告用） */
  chain: boolean
  /** 山坡上的熔岩流多亮（0 = 沒有；快要噴、噴的時候、剛噴完最亮）、往左右流多遠 */
  flowA: number
  flowL: number
  flowR: number
  /** 山的形狀（熔岩流貼著山坡流、在熔岩流上面會熱）：山腳、山高、左右的山腳多遠 */
  floor: number
  h: number
  halfL: number
  halfR: number
  /** 沒在噴的時候一直冒的濃煙、氣泡柱（脫氣）現在多強 */
  fume: number
  degas: number
  /** 火山口到洞頂多高（噴發柱、煙、氣泡最高到這裡） */
  room: number
  /** 火山灰：多濃、多大、飄多高；噴發柱現在多高 */
  ashD: number
  ashR: number
  rise: number
  H: number
  /** 衝擊波：跑到多遠（半徑）、多強（0 = 沒有） */
  shR: number
  sh: number
  /** 大小；s^0.6、s^0.7 每個取樣點都要用，先算好 */
  s: number
  s6: number
  s7: number
  seed: number
}

export const newVolcNow = (): VolcNow => ({
  x: 0, y: 0, erupt: 0, warn: 0, glow: 0, te: 0, cycle: 0, D: 0, I: 0, type: 0, t2: -1, chain: false, flowA: 0, flowL: 0, flowR: 0, floor: 0, h: 1, halfL: 1, halfR: 1,
  fume: 0, degas: 0, room: 1e3, ashD: 0, ashR: 0, rise: 0, H: 0, shR: 0, sh: 0, s: 1, s6: 1, s7: 1, seed: 0,
})

interface CEv {
  type: number
  start: number
  warn: number
  dur: number
  I: number
  b1: number
  gap: number
  /** 這一輪是不是整群的連鎖爆發 */
  chain: boolean
}
const cev: CEv = { type: 0, start: 0, warn: 0, dur: 0, I: 0, b1: 0, gap: 0, chain: false }

/**
 * 火山第 n 格的事件。越大的火山越常真的噴（很少整格沒事、只有地震）、噴得越久、越強
 */
function volcEvent(c: Volcano, n: number, o: CEv): CEv {
  // 直接呼叫 hash2（不建小函式：見 ventEvent）
  const hs = c.seed * 17 + 3
  const big = Math.max(0, c.s - 1.5)
  const lift = Math.min(0.1, 0.03 * big)
  // 小的（寄生火山）比較常只冒煙、地震：沒噴的機率 29%（普通的 20%）
  const r = c.s < 1 ? 1.12 * hash2(n, 0, hs) - 0.12 : lift + (1 - lift) * hash2(n, 0, hs)
  const L = 1 + 0.15 * big
  const up = 0.08 * Math.min(3, big)
  o.b1 = 0
  o.gap = 0
  o.chain = false
  // 連鎖爆發（同一群共用的雜湊，整群一起決定）：主火山先炸，其他的照離主火山多遠晚一點炸，
  // 地震也一座接一座傳過去。最晚那一座炸完以後一樣留整群的安靜空檔
  if (c.lagMax > 0) {
    const hcs = c.clock * 13 + 7
    if (hash2(n, 50, hcs) < CASCADE_P) {
      o.type = BURST
      o.chain = true
      o.warn = 1.2 + 1.5 * hash2(n, 51, hcs)
      o.dur = 1.5 + 3.5 * hash2(n, 52, hcs)
      o.I = 1.3 + 0.3 * hash2(n, 53, hcs) + up
      const quiet = Math.max(quietOf(c), c.quiet) * (1 + WARP)
      o.start = hash2(n, 54, hcs) * Math.max(0, c.period - o.warn - 5 - c.lagMax - quiet) + c.lag
      return o
    }
  }
  if (r < 0.08) {
    o.type = NONE
    o.warn = 0
    o.dur = 0
    o.I = 0
  } else if (r < 0.2) {
    o.type = TREMOR
    o.warn = 2 + 2 * hash2(n, 1, hs)
    o.dur = 0
    o.I = 0
  } else if (r < 0.48) {
    o.type = BURST
    o.warn = 0.6 + 1.0 * hash2(n, 1, hs)
    o.dur = (1.6 + 1.6 * hash2(n, 2, hs)) * L
    o.I = 1.15 + 0.35 * hash2(n, 3, hs) + up
  } else if (r < 0.74) {
    o.type = LONG
    o.warn = 2 + 2 * hash2(n, 1, hs)
    o.dur = (8 + 6 * hash2(n, 2, hs)) * L
    o.I = 0.75 + 0.3 * hash2(n, 3, hs) + up
  } else {
    o.type = DOUBLE
    o.warn = 1 + 1.5 * hash2(n, 1, hs)
    o.b1 = (1.5 + 1.0 * hash2(n, 2, hs)) * L
    o.gap = 1.2 + 1.3 * hash2(n, 5, hs)
    o.dur = o.b1 + o.gap + (1.5 + 1.5 * hash2(n, 6, hs)) * L
    o.I = 1.0 + 0.3 * hash2(n, 3, hs) + up
  }
  // 超級火山偶爾特大爆發：地震比較久，一下炸開，最強的衝擊波、最多的火山彈
  if (c.s >= SUPER && hash2(n, 7, hs) < MEGA_P) {
    o.type = BURST
    o.warn = 2.5 + 1.5 * hash2(n, 1, hs)
    o.dur = (2.5 + 2 * hash2(n, 2, hs)) * L
    o.I = 1.9 + 0.2 * hash2(n, 3, hs)
  }
  // 安靜的空檔照「拉長、壓短過的時間」算：真的時間最快快 WARP 倍，所以多留一點，真的時間還是至少 quietOf(c) 秒。
  // 一輪裡一定放得下：警告 + 噴 + 安靜的空檔（噴很久的那種太長的話縮短）
  const quiet = Math.max(quietOf(c), c.quiet) * (1 + WARP)
  o.dur = Math.min(o.dur, Math.max(1, c.period - o.warn - quiet))
  o.start = hash2(n, 4, hs) * Math.max(0, c.period - o.warn - o.dur - quiet)
  return o
}

/** 噴發開始以後第 e 秒噴多強 */
function eruptShape(c: Volcano, e: number, ev: CEv): number {
  if (e < 0 || e >= ev.dur) return 0
  if (ev.type === BURST) return ramp(e / 0.2) * ramp((ev.dur - e) / 0.8) * ev.I
  if (ev.type === LONG) {
    return ramp(e / 1) * ramp((ev.dur - e) / 2) * ev.I * (0.75 + 0.25 * Math.sin(e * 1.3 + c.seed) * Math.sin(e * 0.47 + 2 * c.seed))
  }
  if (e < ev.b1) return ramp(e / 0.2) * ramp((ev.b1 - e) / 0.5) * ev.I
  const e2 = e - ev.b1 - ev.gap
  return e2 < 0 ? 0 : ramp(e2 / 0.2) * ramp((ev.dur - ev.b1 - ev.gap - e2) / 0.6) * ev.I * 1.1
}

/** 最近一次爆發（衝擊波）以後幾秒、多強（很久的噴發只有一開始一下，比較弱） */
function shockOf(ev: CEv, e: number, o: VolcNow): void {
  o.shR = 0
  o.sh = 0
  if (e < 0) return
  let ts = e
  let k = ev.type === LONG ? 0.5 : 1
  if (ev.type === DOUBLE && e >= ev.b1 + ev.gap) {
    ts = e - ev.b1 - ev.gap
    k = 1.1
  }
  if (ts >= SHOCK_T) return
  const q = 1 - ts / SHOCK_T
  o.sh = ev.I * k * q * q
  o.shR = 3 + ts * SHOCK_V * Math.sqrt(o.s)
}

/**
 * 火山的時間軸慢慢拉長、壓短（雜訊，幾輪才變一次）：每一輪的長度都不一樣，
 * 就算剛好每一輪都噴，下一次什麼時候噴也猜不準
 */
function volcU(c: Volcano, t: number): number {
  // 斜率最多 0.17 × 3.75 / 2 ≈ 0.32 < WARP（vnoise1 的斜率最多 3.75）：兩輪就變一次，每一輪的長短都不太一樣
  return t + c.phase + 0.17 * c.period * vnoise1(t / (2 * c.period), c.clock + 17)
}

export function volcNow(c: Volcano, t: number, o: VolcNow): VolcNow {
  const u = volcU(c, t)
  const n = Math.floor(u / c.period)
  const tau = u - n * c.period
  o.x = c.x
  o.y = c.y
  if (o.s !== c.s) {
    o.s = c.s
    o.s6 = Math.pow(c.s, 0.6)
    o.s7 = Math.pow(c.s, 0.7)
  }
  o.seed = c.seed
  o.warn = 0
  let ev = volcEvent(c, n, cev)
  let te = tau - ev.start - ev.warn
  // 地震（警告）：噴發之前，或只有地震、沒有噴發（虛驚一場）
  if (tau >= ev.start && te < 0 && ev.type !== NONE) o.warn = (tau - ev.start) / ev.warn
  let cycle = n
  if (te < 0 || ev.type < BURST) {
    // 還沒噴：火山灰、熔岩碎塊照上一格的噴發算（上一格沒噴就當成很久以前）
    ev = volcEvent(c, n - 1, cev)
    te = ev.type >= BURST ? tau + c.period - ev.start - ev.warn : 1e4
    cycle = n - 1
  }
  o.te = te
  o.cycle = cycle
  o.D = ev.dur
  o.I = ev.I
  o.type = ev.type
  o.t2 = ev.type === DOUBLE ? ev.b1 + ev.gap : -1
  o.chain = ev.chain
  o.erupt = eruptShape(c, te, ev)
  shockOf(ev, te, o)
  const D = ev.dur
  const after = te >= D && te < 1e3 ? Math.exp(-(te - D) / 4) : 0
  o.glow = 0.25 + 0.55 * o.warn + 1.0 * o.erupt + 0.45 * after
  o.floor = c.floor
  o.h = c.h
  o.halfL = c.halfL
  o.halfR = c.halfR
  o.flowL = c.flowL
  o.flowR = c.flowR
  // 熔岩流：一直在流（暗紅），快要噴、噴的時候、剛噴完（慢慢變暗）很亮
  const ef = Math.min(1, o.erupt)
  o.flowA = c.flowL + c.flowR > 0 ? 0.45 + 0.4 * o.warn + 0.7 * ef + 0.6 * (te >= D && te < 1e3 ? Math.exp(-(te - D) / 12) : 0) : 0
  // 沒在噴的時候一直冒濃煙、冒氣泡；快要噴的時候冒得更兇，噴的時候被噴發柱蓋過去
  o.fume = c.fume * (0.7 + 0.5 * o.warn) * (1 - ef)
  o.degas = c.degas * (0.7 + 0.6 * o.warn) * Math.max(0, 1 - 2 * o.erupt)
  const big = o.s7
  o.ashD = te >= 1e3 ? 0 : te < D ? Math.min(1, te / 2) * (ev.type === LONG ? 1.15 : 1) : Math.exp(-(te - D) / 7)
  o.ashR = (7 + 2.2 * Math.min(te, 16)) * o.s6
  o.room = c.top - c.y
  o.rise = Math.min(Math.min(te * 3.2, 26) * big, 0.6 * o.room)
  o.H = Math.min(PLUME_H * c.s * (0.7 + 0.3 * Math.min(ev.I, 1.4)), 0.92 * o.room)
  return o
}

/** 噴發柱第 hp 公尺的半寬（PLUME_W 公尺以上不再變寬）、左右擺多少（超級火山也不要寬到穿不過去：照 s^0.6） */
export function plumeHalfW(c: VolcNow, hp: number): number {
  return (1.6 + 0.42 * Math.min(hp, PLUME_W)) * c.s6
}

export function plumeSway(c: VolcNow, hp: number, t: number): number {
  return Math.sin(hp * 0.11 - t * 0.7 + c.seed) * 0.12 * hp
}

/** 脫氣的氣泡柱多高（最高到洞頂）、第 hp 公尺多寬（一半）；一直冒的煙多高 */
export const degasH = (c: VolcNow): number => Math.min(25 * c.s6 + 10, 0.9 * c.room)
export const fumeH = (c: VolcNow): number => Math.min(26 * c.s6 + 8, 0.9 * c.room)
export const degasHalfW = (c: VolcNow, hp: number): number => (2.2 + 0.25 * hp) * c.s6

/**
 * (px, py) 在熔岩流上面多高（公尺；在岩石裡是 0，不在熔岩流上面是 -1）：熔岩流貼著山坡從火山口流到 flowL、flowR 那麼遠
 * （山坡照 cave.ts 的直線斜坡算，不管小的起伏）
 */
export function flowAbove(c: VolcNow, px: number, py: number): number {
  const dx = px - c.x
  const L = dx < 0 ? c.flowL : c.flowR
  const ad = Math.abs(dx)
  if (L <= 0 || ad > L) return -1
  const top = c.floor + c.h - (dx < 0 ? c.h / c.halfL : c.h / c.halfR) * ad
  return Math.max(0, py - top)
}

/** 一顆火山彈在哪裡、多大、多亮、往哪裡飛 */
export interface Bomb {
  x: number
  y: number
  r: number
  v: number
  vx: number
  vy: number
}

/**
 * 火山 c 的第 k 顆火山彈（0 ≤ k < BOMBS）：一下爆開的時候（連噴兩次的話兩次都有）一次噴出來，又大又重，
 * 飛得比熔岩碎塊快、高，燒得紅紅的慢慢變暗。大的火山顆比較大、飛比較遠。現在看不到回傳 false
 */
export function bombAt(c: VolcNow, k: number, o: Bomb): boolean {
  if (c.type !== BURST && c.type !== DOUBLE) return false
  const second = c.t2 > 0 && k % 2 === 1
  const tau = c.te - (second ? c.t2 : 0) - (k / BOMBS) * 0.5
  // 重重的石頭在水裡掉得快（重力 BOMB_G）：超級火山的火山彈飛五、六十公尺高、左右四、五十公尺遠
  const sq = Math.sqrt(c.s6)
  const life = 5 * sq
  if (tau < 0 || tau > life) return false
  const hx = hash2(k + 100, c.cycle, c.seed)
  const hy = hash2(k + 100, c.cycle, c.seed + 1)
  const hr = hash2(k + 100, c.cycle, c.seed + 2)
  const vx0 = (hx - 0.5) * 12 * sq * (0.6 + 0.4 * c.I)
  const vy0 = (9 + 8 * hy) * sq * (0.8 + 0.2 * c.I)
  o.x = c.x + vx0 * tau
  o.y = c.y + 0.5 + vy0 * tau - 0.5 * BOMB_G * tau * tau
  o.vx = vx0
  o.vy = vy0 - BOMB_G * tau
  o.r = (0.35 + 0.45 * hr) * sq
  o.v = 1.3 - (0.25 * tau) / sq
  return true
}

// ── 海流、濁流 ─────────────────────────────────────────────────────
/** 濁流：一大團泥沙從水域的一頭沖到另一頭（前緣在 x、寬 w、多強 a、往哪邊 dir）；沒有的話 a = 0 */
export interface SurgeNow {
  x: number
  w: number
  a: number
  dir: number
}

/** 濁流把水往前推多快（公尺／秒，乘在 a 上） */
export const SURGE_V = 10

export function surgeNow(z: Zone, t: number, o: SurgeNow): SurgeNow {
  o.a = 0
  o.x = 0
  o.w = 20
  o.dir = z.fx !== 0 ? Math.sign(z.fx) : hash2(z.seed, 1, 977) < 0.5 ? -1 : 1
  if (z.surge <= 0) return o
  const hs = z.seed * 31 + 5
  const span = z.x1 - z.x0 + 80
  const v = 7 + 4 * hash2(0, 9, hs)
  const travel = span / v
  const P = Math.max(z.surge, travel + 8)
  const u = t + P * hash2(0, 8, hs)
  const n = Math.floor(u / P)
  const tau = u - n * P
  if (hash2(n, 0, hs) < 0.35) return o
  const start = hash2(n, 1, hs) * (P - travel - 4)
  const k = tau - start
  if (k < 0 || k > travel) return o
  o.x = o.dir > 0 ? z.x0 - 40 + v * k : z.x1 + 40 - v * k
  o.w = 18 + 14 * hash2(n, 4, hs)
  o.a = (0.8 + 0.6 * hash2(n, 3, hs)) * ramp(k / 2) * ramp((travel - k) / 2)
  return o
}

/** 水域 z 在 (x, y) 的權重（邊上慢慢變：左右 15 公尺、上下 10 公尺） */
export function zoneW(z: { x0: number; x1: number; y0: number; y1: number }, x: number, y: number): number {
  if (x < z.x0 - 15 || x > z.x1 + 15 || y < z.y0 - 10 || y > z.y1 + 10) return 0
  return sst(z.x0 - 15, z.x0 + 15, x) * sst(z.x1 + 15, z.x1 - 15, x) * sst(z.y0 - 10, z.y0 + 10, y) * sst(z.y1 + 10, z.y1 - 10, y)
}

// ── 對潛水艇的影響 ───────────────────────────────────────────────────
/**
 * 一步裡環境對潛水艇做了什麼：
 * ax、ay 外力（公尺／秒²）；ux、uy 水流（潛水艇的阻力照「相對水」的速度算，放開就被帶著走）；
 * drag 多出來的阻力（每秒）；cold、heat 螺旋槳每秒結冰、化冰多少；shock 被衝擊波打到多強（引擎熄火、燈閃）；
 * turb 亂流多強（0～1，儀表、晃動用）；burn 船殼每秒熱多少（world.ts 的過熱停機）；
 * sink 脫氣的氣泡柱讓潛水艇往下掉多快（公尺／秒²，正的往下；跟 ay 分開：RouteBot 不把它當成要等的危險）；
 * bomb 這一步有沒有被火山彈打到（0、1）
 */
export interface Haz {
  /** 火山打到多猛（噴發柱正面、衝擊波、火山彈；0 = 沒有）：World 照這個決定會不會故障（當機、舵卡死） */
  hit: number
  /**
   * 火山彈、衝擊波打在船身的哪裡讓船身轉（角加速度 rad/s²，逆時針 = 右邊那一頭往上）：推的力 × 離重心多遠 ÷ 轉動慣量（hydro.ts）。
   * 打在船頭（船尾）那一頭翹起來，打在重心正下面不會轉
   */
  tq: number
  /**
   * 船身每一段（hydro.ts 的 STRIP_U，照畫面上斜的角度擺）那裡的水往上流多快（m/s）：熱泉、噴發柱。
   * World 照這個算每一段的阻力讓船身轉（hullSpin）：只噴到一頭的話那一頭翹起來；整艘泡在一樣快的水裡不轉。
   * 冷泉的鹵水是慢慢往下滴的（1 m/s 以下），阻力是平方的，不到熱泉的百分之一：不算
   */
  wy: Float64Array
  ax: number
  ay: number
  ux: number
  uy: number
  /** 這裡的海流（往右是正的；含忽大忽小，不含濁流的沖力）：World.drift 照這個累計，泥沙的紋路跟著飄 */
  flow: number
  drag: number
  cold: number
  heat: number
  shock: number
  turb: number
  burn: number
  sink: number
  bomb: number
  /** 船身有幾成在海中斷崖（輕的水）裡（0～1）：畫面上船下面的 ▼▼（ui/sink-mark.ts） */
  cliff: number
}

export const newHaz = (): Haz => ({ hit: 0, tq: 0, wy: new Float64Array(NSTRIP), ax: 0, ay: 0, ux: 0, uy: 0, flow: 0, drag: 0, cold: 0, heat: 0, shock: 0, turb: 0, burn: 0, sink: 0, bomb: 0, cliff: 0 })

const vTmp = newVentNow()
const cTmp = newVolcNow()
const bTmp: Bomb = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }
const NO_VENTS: Vent[] = []
const sTmp: SurgeNow = { x: 0, w: 20, a: 0, dir: 1 }
/**
 * 潛水艇身上檢查的幾個點（局部座標：船身每 4 公尺一個、指揮塔）；每一點被噴到最多算 PT_W
 * （點要夠密：細的熱水柱才不會剛好從兩點中間穿過去、推不到）
 */
const PU = [-14, -10, -6, -2, 2, 6, 10, 14, 1.5]
const PW = [0, 0, 0, 0, 0, 0, 0, 0, 6.5]
/** 拆成兩個數字陣列（不寫成 [u, w] 一對一對）：每一步都要走好幾次，解構一對一對的會一直配置記憶體，手機上垃圾回收的時候卡一下 */
const NPT = PU.length
const PT_W = 0.55

/** 船身每一段的中間在世界的哪裡、離重心多遠（世界的左右，右邊是正的）：hazardAt 每次照船的位置、斜的角度算 */
const SX = new Float64Array(NSTRIP)
const SY = new Float64Array(NSTRIP)
const SR = new Float64Array(NSTRIP)

/** 亂流：-1～1，一秒變好幾次（雜訊，不是亂數） */
const turbN = (t: number, seed: number): number => vnoise1(t * 3.1, seed)

/**
 * 潛水艇（原點 x, y、速度 vx, vy）在時間 t 受到的環境影響，寫進 o（volcOnly：只算火山，RouteBot 往前看用）。
 * 熱泉、噴發柱推的力照「被噴到幾個點」算，越接近上限速度推得越小：在噴的正中間按著反方向還是會被慢慢推走，
 * 但不會快到穿牆。衝擊波很短（零點幾秒），一下把潛水艇推開幾公尺
 */
export function hazardAt(
  plan: LevelPlan, x: number, y: number, vx: number, vy: number, t: number, o: Haz, volcOnly = false, ang = 0, kk = 1,
): Haz {
  o.ax = o.ay = o.ux = o.uy = o.flow = o.drag = o.cold = o.heat = o.shock = o.turb = o.burn = o.sink = o.bomb = o.hit = o.tq = o.cliff = 0
  o.wy.fill(0)
  // 船身每一段在哪裡：跟畫面一樣繞 BODY_MID 轉（world.ts 的 poseInto），朝左的話船頭在左邊
  const ca = Math.cos(ang)
  const sa = Math.sin(ang)
  for (let i = 0; i < NSTRIP; i++) {
    const u = kk * STRIP_U[i]
    SX[i] = x + u * ca + BODY_MID * sa
    SY[i] = y + BODY_MID + u * sa - BODY_MID * ca
    SR[i] = kk * STRIP_R[i]
  }
  // 旁邊來的亂流推船身多少（推往上的力的幾成）：平平的時候幾乎推不動，斜起來才被橫著沖
  const side = TURB_I * TURB_I * (sa * sa + AXIAL * ca * ca)
  // 重心在世界的哪裡（火山彈的力矩照離它多遠算）
  const gx = x + kk * U_G * ca + BODY_MID * sa
  const gy = y + BODY_MID + kk * U_G * sa - BODY_MID * ca
  // 海中斷崖：船身有幾成在輕的水裡就往下掉幾成（每個點照 cliffS，邊界 CLIFF_EDGE 公尺）
  if (!volcOnly) {
    for (let ic = 0; ic < plan.cliffs.length; ic++) {
      const c = plan.cliffs[ic]
      if (x < c.x0 - 25 || x > c.x1 + 25 || y < c.yb - 20 || y > c.yt + 20) continue
      let k = 0
      for (let ip = 0; ip < NPT; ip++) k += sst(-CLIFF_EDGE, CLIFF_EDGE, cliffS(c.x0, c.x1, c.yb, c.yt, c.ph, x + PU[ip], y + PW[ip], t))
      k = Math.min(1, (CLIFF_FILL * k) / NPT)
      o.sink += CLIFF_ACC * c.k * k
      o.cliff = Math.max(o.cliff, k)
    }
  }
  let vb = 0
  let vay = 0
  let vax = 0
  const vents = volcOnly ? NO_VENTS : plan.vents
  for (let iv = 0; iv < vents.length; iv++) {
    const v = vents[iv]
    if (Math.abs(v.x - x) > 25 + v.h * 0.4) continue
    const lo = v.dir > 0 ? v.y - 15 : v.y - v.h - 15
    const hi = v.dir > 0 ? v.y + v.h + 10 : v.y + 10
    if (y < lo || y > hi) continue
    const s = ventNow(v, t, vTmp)
    if (v.dir > 0 && s.smoke > 0 && Math.abs(v.x - x) < 14) {
      o.heat += 0.1 * s.smoke
      vb += 0.02 * s.smoke
    }
    if (s.a <= 0) continue
    const hot = v.dir > 0
    const vmax = ventVmax(v.h)
    // 船身每一段那裡的水往上流多快：噴口最快（vmax），往旁邊、往上慢下來（跟推力一樣的形狀）
    if (hot) {
      for (let i = 0; i < NSTRIP; i++) {
        const h = SY[i] - v.y
        if (h < 0 || h > v.h) continue
        const wd = (2.5 + 0.3 * h) * (v.w / 1.6)
        const dx = Math.abs(SX[i] - v.x)
        if (dx < wd) o.wy[i] += vmax * s.a * (1 - dx / wd) * Math.sqrt(1 - h / v.h)
      }
    }
    let k = 0
    for (let ip = 0; ip < NPT; ip++) {
      const u = PU[ip]
      const w = PW[ip]
      const h = (y + w - v.y) * v.dir
      if (h < 0 || h > v.h) continue
      const wd = (2.5 + 0.3 * h) * (v.w / 1.6)
      const dx = Math.abs(x + u - v.x)
      if (dx < wd) k += PT_W * (1 - dx / wd) * Math.sqrt(1 - h / v.h)
    }
    if (k <= 0) continue
    k = Math.min(1, k)
    // 冷泉：只往下帶一點點（BRINE_PUSH）
    const push = v.power * s.a * k * (hot ? 1 : BRINE_PUSH)
    vay += v.dir * push * Math.max(0, 1 - (vy * v.dir) / vmax)
    vax += push * side * turbN(t, v.seed)
    o.turb = Math.max(o.turb, Math.min(1, s.a * k))
    if (v.dir > 0) {
      o.heat += 0.6 * s.a * k
      vb += 0.12 * s.a * k
    } else o.cold += 0.45 * s.a * k
  }
  // 熱泉：再怎麼噴也只熱到一半以下（火山才會過熱停機）；一串一起噴的時候推力加起來有上限
  // （再大的話被壓在天花板上，碰撞每一步推出來的追不上，會陷進岩石裡）
  o.burn += Math.min(VENT_BURN, vb)
  o.ay += Math.max(-PUSH_MAX, Math.min(PUSH_MAX, vay))
  o.ax += Math.max(-0.4 * PUSH_MAX, Math.min(0.4 * PUSH_MAX, vax))
  for (let ic = 0; ic < plan.volcanoes.length; ic++) {
    const c = plan.volcanoes[ic]
    // 洞頂上面（隔著岩石的上一層）碰不到
    if (Math.abs(c.x - x) > 40 + 60 * c.s || y > c.top + 10) continue
    const s = volcNow(c, t, cTmp)
    if (s.erupt > 0) {
      const vmax = 8 + 3 * c.s
      // 船身每一段那裡的水往上流多快：柱子中間最快（vmax），往旁邊、往上慢下來（跟推力一樣的形狀）
      for (let i = 0; i < NSTRIP; i++) {
        const h = SY[i] - c.y
        if (h < 0 || h > s.H) continue
        const wd = (3.5 + 0.45 * Math.min(h, PLUME_W)) * s.s6
        const dx = Math.abs(SX[i] - c.x)
        if (dx < wd) o.wy[i] += vmax * s.erupt * (1 - dx / wd) * (1 - h / s.H)
      }
      let k = 0
      for (let ip = 0; ip < NPT; ip++) {
        const u = PU[ip]
        const w = PW[ip]
        const h = y + w - c.y
        if (h < 0 || h > s.H) continue
        const wd = (3.5 + 0.45 * Math.min(h, PLUME_W)) * s.s6
        const dx = Math.abs(x + u - c.x)
        if (dx < wd) k += PT_W * (1 - dx / wd) * (1 - h / s.H)
      }
      k = Math.min(1, k)
      if (k > 0) {
        const push = Math.min(PLUME_MAX, VOLC_ACC * Math.sqrt(c.s) * s.erupt * k)
        o.ay += push * Math.max(0, 1 - vy / vmax)
        o.ax += push * side * turbN(t * 1.3, c.seed)
        o.ay += push * 0.3 * turbN(t * 1.7, c.seed + 5)
        o.drag += 0.8 * s.erupt * k
        o.heat += s.erupt * k
        o.burn += BURN_PLUME * s.erupt * k
        o.turb = Math.max(o.turb, Math.min(1, s.erupt * k))
        // 正面被噴到（大的火山更猛）
        o.hit = Math.max(o.hit, s.erupt * k * (0.6 + 0.4 * Math.sqrt(c.s)))
      }
    }
    // 火山口附近：熔岩很亮（快要噴、噴的時候）的時候很燙
    {
      const dx = x - c.x
      const dy = y + BODY_MID - c.y
      const R = 4 * s.s6
      const d = Math.sqrt(dx * dx + dy * dy)
      if (d < 8 * R) o.burn += BURN_CRATER * s.glow * Math.exp(-d / R)
    }
    // 在熔岩流上面（離熔岩幾公尺以內）
    if (s.flowA > 0) {
      let f = 0
      for (let ip = 0; ip < NPT; ip++) {
        const u = PU[ip]
        const w = PW[ip]
        const a = flowAbove(s, x + u, y + w)
        if (a >= 0 && a < 7) f += PT_W * Math.exp(-a / 2)
      }
      if (f > 0) o.burn += BURN_FLOW * s.flowA * Math.min(1, f)
    }
    // 火山灰很濃的地方推不動，又很燙
    if (s.ashD > 0.05) {
      const dx = x - c.x
      const dy = y + BODY_MID - (c.y + s.rise)
      const g = s.ashD * Math.exp(-(dx * dx + dy * dy * 1.8) / (s.ashR * s.ashR))
      o.drag += 0.9 * g
      o.burn += BURN_ASH * g
    }
    // 脫氣：火山口上面一柱氣泡，水變輕，潛水艇往下掉
    if (s.degas > 0) {
      const Hd = degasH(s)
      let k = 0
      for (let ip = 0; ip < NPT; ip++) {
        const u = PU[ip]
        const w = PW[ip]
        const h = y + w - c.y
        if (h < 0 || h > Hd) continue
        const wd = degasHalfW(s, h)
        const dx = Math.abs(x + u - c.x)
        if (dx < wd) k += PT_W * (1 - dx / wd) * (1 - h / Hd)
      }
      if (k > 0) o.sink += DEGAS_ACC * s.degas * Math.min(1, k)
    }
    // 火山彈：打到的話一下很燙，被撞一下
    if (s.type === BURST || s.type === DOUBLE) {
      for (let b = 0; b < BOMBS; b++) {
        if (!bombAt(s, b, bTmp)) continue
        const r = bTmp.r + 1.1
        for (let ip = 0; ip < NPT; ip++) {
          const u = PU[ip]
          const w = PW[ip]
          const ex = x + u - bTmp.x
          const ey = y + w - bTmp.y
          if (ex * ex + ey * ey > r * r) continue
          o.burn += BURN_BOMB
          o.turb = Math.max(o.turb, 0.8)
          o.bomb = 1
          // 撞一下：火山彈的動量（質量 × 相對速度）在穿過船殼的那一段時間（2 × 半徑 ÷ 速度）裡交給潛水艇。
          // 垂直船身的那一份要連帶著旁邊的水一起推（M_HEAVE），順著船身的幾乎不用（MASS）
          const rx = bTmp.vx - vx
          const ry = bTmp.vy - vy
          const rv = Math.sqrt(rx * rx + ry * ry)
          const f = (RHO_ROCK * (4 / 3) * Math.PI * bTmp.r ** 3 * rv) / (2 * r)
          const fn = f * (ry * ca - rx * sa)
          const fa = f * (rx * ca + ry * sa)
          o.ax += (fa * ca) / MASS - (fn * sa) / M_HEAVE
          o.ay += (fa * sa) / MASS + (fn * ca) / M_HEAVE
          // 打在船身的哪裡：離重心多遠（順著船身量，最遠到船頭、船尾）× 垂直船身的那一份力
          const rb = Math.max(-16, Math.min(16, (bTmp.x - gx) * ca + (bTmp.y - gy) * sa))
          o.tq += (SPIN_K * rb * fn) / M_HEAVE
          o.hit = Math.max(o.hit, 0.9)
          break
        }
      }
    }
    // 衝擊波：一圈往外推
    if (s.sh > 0) {
      const cx = x - c.x
      const cy = y + BODY_MID - c.y
      const d = Math.max(1, Math.sqrt(cx * cx + cy * cy))
      const q = (d - s.shR) / 4
      const f = Math.exp(-q * q)
      if (f > 0.01) {
        const a = (SHOCK_ACC * s.sh * f) / (1 + d / (30 * c.s))
        o.ax += (a * cx) / d
        o.ay += (a * cy) / d
        o.shock = Math.max(o.shock, s.sh * f)
        // 讓船身轉：一圈壓力波掃過船身，每一段照它那裡的壓力往外推（靠火山那一頭先被打到），垂直船身的那一份 × 離重心多遠。
        // 斜斜地從下面來的話靠火山那一頭被推上去、翹起來；正下方來的整艘一起往上推（兩頭一樣，不轉）
        for (let i = 0; i < NSTRIP; i++) {
          const ex = SX[i] - c.x
          const ey = SY[i] - c.y
          const di = Math.max(1, Math.sqrt(ex * ex + ey * ey))
          const qi = (di - s.shR) / 4
          const ai = (SHOCK_ACC * s.sh * Math.exp(-qi * qi)) / (1 + di / (30 * c.s))
          o.tq += SPIN_K * STRIP_W[i] * SR[i] * ((ai * (ey * ca - ex * sa)) / di)
        }
        o.hit = Math.max(o.hit, s.sh * f)
        o.burn += BURN_SHOCK * s.sh * f
        o.turb = Math.max(o.turb, Math.min(1, s.sh * f))
      }
    }
  }
  if (volcOnly) return o
  const yc = y + BODY_MID
  for (let iz = 0; iz < plan.zones.length; iz++) {
    const z = plan.zones[iz]
    const w = zoneW(z, x, yc)
    if (w <= 0) continue
    o.cold += w * z.cold
    if (z.fx !== 0 || z.fy !== 0) {
      // 海流忽大忽小（偶爾一陣很強的）
      const g = Math.max(0.2, 1 + z.gust * fbm1(t / 6 + z.seed, 2, z.seed + 41))
      o.ux += w * z.fx * g
      o.uy += w * z.fy * g
      o.flow += w * z.fx * g
    }
    if (z.surge > 0) {
      const s = surgeNow(z, t, sTmp)
      if (s.a > 0) {
        const p = w * s.a * sst(s.w, 0, Math.abs(x - s.x))
        o.ux += p * s.dir * SURGE_V
        o.drag += p * 0.6
        o.turb = Math.max(o.turb, Math.min(1, p * 0.6))
        o.ax += p * 6 * turbN(t * 1.5, z.seed)
      }
    }
  }
  return o
}

// ── 漂流網、纏絲水母 ───────────────────────────────────────────────
/** 漂流網、纏絲水母現在在哪裡（在原本的位置附近慢慢漂，跟著時間：決定性的） */
export function snagPos(n: Snag, t: number, o: { x: number; y: number }): void {
  o.x = n.x + n.amp * Math.sin(t * 0.11 + n.seed * 0.37)
  o.y = n.y + 0.45 * n.amp * Math.sin(t * 0.17 + n.seed * 1.91)
}

const snTmp = { x: 0, y: 0 }

/**
 * 潛水艇（原點 x, y，船頭朝 k）有沒有碰到這一團漂流網、纏絲水母（pad：範圍再放大幾公尺）。
 * 船身當成從船尾（螺旋槳）到船頭的一條線、粗 SNAG_HULL 公尺（大部分是被螺旋槳吸進去纏住）
 */
export function snagOn(n: Snag, x: number, y: number, k: number, t: number, pad = 0): boolean {
  if (Math.abs(n.x - x) > 40 + pad) return false
  const sx = x - 17 * (k < 0 ? -1 : 1)
  const ex = x + 16 * (k < 0 ? -1 : 1)
  snagPos(n, t, snTmp)
  const cx = Math.max(Math.min(sx, ex), Math.min(Math.max(sx, ex), snTmp.x))
  return Math.hypot(snTmp.x - cx, snTmp.y - y) < n.r + SNAG_HULL + pad
}

/**
 * 剛甩掉的那一團漂流網要離開多遠（比碰到的範圍再多幾公尺）才會再被它纏上：
 * 濁水的海流很強，修的時候船被沖得在網子邊上前前後後，只差一點點就算離開的話，一被沖回來又纏上
 */
export const SNAG_LEAVE = 8

/**
 * 潛水艇碰到哪一團漂流網、纏絲水母（plan.snags 的第幾個；碰到好幾團的話取最嚴重的，沒碰到是 -1）。
 * skip 那一團不算（剛甩掉的那一團：還沒離開它以前不會再纏上）
 */
export function snagTouch(plan: LevelPlan, x: number, y: number, k: number, t: number, skip = -1): number {
  let hit = -1
  for (let i = 0; i < plan.snags.length; i++) {
    const n = plan.snags[i]
    if (i === skip || (hit >= 0 && n.sev <= plan.snags[hit].sev)) continue
    if (snagOn(n, x, y, k, t)) hit = i
  }
  return hit
}

/** 碰到漂流網的船身粗細（半徑，公尺）：比船身細一些（擦過邊邊不算；太粗的話濁水裡纏住的機會太高） */
export const SNAG_HULL = 2.3

/** 畫面晃多少（公尺）：附近的火山快要噴、正在噴、衝擊波經過。小小的就好（提示用；晃太大會頭暈），最多 0.35 */
export function shakeAt(plan: LevelPlan, x: number, t: number): number {
  let a = 0
  for (let ic = 0; ic < plan.volcanoes.length; ic++) {
    const c = plan.volcanoes[ic]
    const R = 90 + 50 * c.s
    const d = Math.abs(c.x - x)
    if (d > R) continue
    const s = volcNow(c, t, cTmp)
    a += (s.erupt * 0.14 * Math.sqrt(c.s) + s.warn * 0.06 + s.sh * 0.15) * (1 - d / R)
  }
  return Math.min(0.35, a)
}

// ── 每一格的環境 ───────────────────────────────────────────────────
/**
 * 畫面上最多幾個熱泉、火山、水域、浮冰、一團團的泥沙（GPU 版的 uniform 陣列一樣大）。
 * 熱泉、火山比這個多的時候挑離潛水艇最近的（一整片地熱的地方畫面上常常有十幾個）
 */
export const NVENT = 16
export const NVOLC = 8
export const NZONE = 6
export const NFLOE = 6
export const NVEIL = 4
/** 畫面附近最多畫幾個海中斷崖（一關最多 2 個） */
export const NCLIFF = 2
/** 畫面附近最多畫幾團漂流網、纏絲水母（GPU 版的 uniform 陣列大小） */
export const NSNAG = 12
/** 畫面附近最多畫幾圈發光的路標（plan.lumes；一個轉角 4 圈、一個出口 6 圈。GPU 版的 uniform 陣列大小） */
export const NLUME = 8
/** 霧、光束、泥沙紋路的雜訊多密（每公尺） */
export const FOG_F = 0.07
export const SHAFT_F = 0.09
export const STREAK_F = 0.2
/**
 * 濁水（泥沙、濁流）多濁：乘在泥沙的濃度上。小一點 = 看得遠一點（濁水只是難開，不該整片黑掉）。
 * 火山的濃煙不乘：那是危險，要擋得住
 */
export const MURK = 0.35
/**
 * 濁水開燈的反光（真的潛水員在濁水裡開燈，泥沙把光反射回來，眼前白茫茫一片，反而看不遠）。探照燈開著的時候（EnvFrame.glare = 1）：
 * - 泥沙在船的四周亮成一團：GLARE_V × 泥沙多濃，離船 GLARE_R 公尺照 e 指數變淡；船身旁邊 1.5～6 公尺才慢慢亮起來（不要把潛水艇蓋掉）
 * - 聲納看到的東西也被這團光蓋掉：平常霧只擋聲納的東西 35%（聲波穿得過去），開燈的時候泥沙那一份多擋 GLARE_HIDE
 * 所以很濁的地方開燈只看得到眼前幾公尺彩色的岩壁，遠一點的聲納輪廓都糊掉；關燈眼前一片黑，但聲納的輪廓清楚得多。
 * 只有泥沙會（火山的濃煙、冰層的冷霧不會）：淡淡的濁水開燈還是比較好，越濁越該關燈
 */
export const GLARE_V = 0.42
export const GLARE_R = 24
export const GLARE_HIDE = 0.85
/** 冰層底下的冷霧、冷水裡的霧多濃 */
export const ICE_FOG = 0.18
export const COLD_FOG = 0.1
/** 前面飄過的浮冰擋住多少：BASE + THICK × 厚薄，亮邊 RIM；碎屑 DEBRIS + DEBRIS_THICK × 厚薄（看得穿，後面的東西還看得到） */
export const FLOE_A = { BASE: 0.42, THICK: 0.25, RIM: 0.7, DEBRIS: 0.3, DEBRIS_THICK: 0.25 }

export interface ZoneNow {
  x0: number
  x1: number
  y0: number
  y1: number
  fog: number
  smoke: number
  ice: number
  top: number
  cold: number
  /** 濁流的前緣、寬、多強（0 = 沒有） */
  sx: number
  sw: number
  sa: number
}

export interface FloeNow {
  x: number
  y: number
  hx: number
  hy: number
  seed: number
  kind: number
  /** 淡入淡出（飄到範圍的兩頭） */
  fa: number
}

export interface VeilNow {
  x: number
  y: number
  rx: number
  ry: number
  d: number
}

/** 這一格畫面要用的環境（frameEnv 填；先配好，每一格重複用） */
export class EnvFrame {
  /** 是不是關卡（自由探索的時候全部沒有） */
  on = false
  t = 0
  mps = 1
  /** 潛水艇（船身中間）在哪裡：混濁的水裡離它越遠越看不到 */
  ex = 0
  ey = 0
  /** 潛水艇那裡的海流累計把水帶走了多遠（公尺，World.drift）：泥沙一團一團、一條一條的紋路都往這邊飄 */
  drift = 0
  nVent = 0
  readonly vents: VentNow[] = Array.from({ length: NVENT }, newVentNow)
  nVolc = 0
  readonly volcs: VolcNow[] = Array.from({ length: NVOLC }, newVolcNow)
  nZone = 0
  readonly zones: ZoneNow[] = Array.from({ length: NZONE }, () => ({ x0: 0, x1: 0, y0: 0, y1: 0, fog: 0, smoke: 0, ice: 0, top: 0, cold: 0, sx: 0, sw: 20, sa: 0 }))
  nFloe = 0
  readonly floes: FloeNow[] = Array.from({ length: NFLOE }, () => ({ x: 0, y: 0, hx: 0, hy: 0, seed: 0, kind: 0, fa: 1 }))
  nVeil = 0
  readonly veils: VeilNow[] = Array.from({ length: NVEIL }, () => ({ x: 0, y: 0, rx: 1, ry: 1, d: 0 }))
  /** 畫面附近的海中斷崖（形狀跟 plan 一樣，照 cliffS 畫邊界的回波） */
  nCliff = 0
  readonly cliffs: Cliff[] = Array.from({ length: NCLIFF }, () => ({ x0: 0, x1: 0, yb: 0, yt: 0, k: 0, ph: 0 }))
  /** 畫面附近的漂流網、纏絲水母（現在漂到哪裡） */
  nSnag = 0
  readonly snags: SnagNow[] = Array.from({ length: NSNAG }, () => ({ x: 0, y: 0, r: 1, kind: 0, seed: 0 }))
  /** 畫面附近發光的路標（離潛水艇最近的 NLUME 圈） */
  nLume = 0
  readonly lumes: Lume[] = Array.from({ length: NLUME }, () => ({ x: 0, y: 0, r: 1 }))
  /** 探照燈開著（1）：濁水的反光（GLARE_V）。frameEnv 不管，render.ts 的 envOf 照 World.lampOn 填 */
  glare = 0
  /** 眼睛適應黑暗了多少（World.dark，0～1）：發光的路標多看得到（render.ts 的 LUME_*）。envOf 填 */
  dark = 0
  /** 信標的燈、桿子插在哪裡；目的地那一圈的中心 */
  bx = 0
  by = 0
  bFloor = 0
  gx = 0
  gy = 0
  beacon = false
  // 雜訊的快取（每一種雜訊一個；一列一列算的時候大部分不用重算雜湊）
  readonly zFog = new VNoise()
  readonly zShaft = new VNoise()
  readonly zStreak = new VNoise()
  readonly zVent: VNoise[] = Array.from({ length: NVENT }, () => new VNoise())
  readonly zVolc: VNoise[] = Array.from({ length: NVOLC }, () => new VNoise())
  readonly zPuff: VNoise[] = Array.from({ length: NVOLC }, () => new VNoise())
  readonly zLava = new VNoise()
  readonly zFlow = new VNoise()
  readonly zFlowS = new VNoise()
  readonly zFloe: VNoise[] = Array.from({ length: NFLOE * 3 }, () => new VNoise())
  // 熱水柱、噴發柱這一列（y）左右擺多少（一列算一次 sin）
  readonly swY = new Float64Array(NVENT + NVOLC).fill(NaN)
  readonly sw = new Float64Array(NVENT + NVOLC)
  // 水域權重左右那一半（zoneW 的前兩個 sst）：一欄一欄算的時候同一欄都一樣，x 變了才重算
  wxAt = NaN
  readonly wx = new Float64Array(NZONE)
}

/**
 * 一列格子裡每一格、每塊浮冰的狀況（floeCell 填、floeAt 用）：第 i 格的第 k 塊在 i × NFLOE + k。
 * mode：0 碰不到、1 每個取樣點都要算、2 整格一樣（在冰裡面，離邊緣夠遠）
 */
export class FloeCells {
  readonly mode: Uint8Array
  readonly thick: Float64Array
  readonly crack: Float64Array
  readonly a: Float64Array
  readonly v: Float64Array
  readonly cells: number

  constructor(cells: number) {
    this.cells = cells
    const n = cells * NFLOE
    this.mode = new Uint8Array(n)
    this.thick = new Float64Array(n)
    this.crack = new Float64Array(n)
    this.a = new Float64Array(n)
    this.v = new Float64Array(n)
  }
}

const zTmp: SurgeNow = { x: 0, w: 20, a: 0, dir: 1 }
// 挑最近的熱泉、火山用（先配好）：plan 裡第幾個、離潛水艇多遠（平方），照距離排好
const nearV = new Int32Array(NVENT)
const nearVD = new Float64Array(NVENT)
const nearC = new Int32Array(NVOLC)
const nearCD = new Float64Array(NVOLC)
const nearL = new Int32Array(NLUME)
const nearLD = new Float64Array(NLUME)

/** 把 (i, d) 插進照距離排好的 idx、dist（n 個，最多 N 個；比最遠的還遠就不要）：回傳新的個數 */
function nearest(idx: Int32Array, dist: Float64Array, n: number, i: number, d: number): number {
  const N = idx.length
  if (n === N && d >= dist[N - 1]) return n
  let k = n < N ? n++ : N - 1
  while (k > 0 && dist[k - 1] > d) {
    idx[k] = idx[k - 1]
    dist[k] = dist[k - 1]
    k--
  }
  idx[k] = i
  dist[k] = d
  return n
}

/**
 * 這一格的環境：畫面（x0～x1、yb～yt，鏡頭在 camX、camY）附近的東西現在的狀態；潛水艇（船身中間）在 (ex, ey)。
 * drift：海流把水帶走了多遠（World.drift）；loot：打撈箱（撿走的不畫）。plan 是 null（自由探索）就全部清掉
 */
export function frameEnv(
  plan: LevelPlan | null, t: number, camX: number, camY: number, x0: number, x1: number, yb: number, yt: number, mps: number,
  ex: number, ey: number, E: EnvFrame, drift = 0, loot: readonly Loot[] | null = null,
): EnvFrame {
  E.t = t
  E.mps = mps
  E.ex = ex
  E.ey = ey
  E.drift = drift
  E.nVent = E.nVolc = E.nZone = E.nFloe = E.nVeil = E.nSnag = E.nCliff = E.nLume = 0
  E.on = plan !== null
  E.beacon = false
  E.swY.fill(NaN)
  E.wxAt = NaN
  if (!plan) return E
  let nv = 0
  for (let i = 0; i < plan.vents.length; i++) {
    const v = plan.vents[i]
    if (v.x < x0 - 30 || v.x > x1 + 30) continue
    const lo = v.dir > 0 ? v.y - 4 : v.y - v.h - 4
    const hi = v.dir > 0 ? v.y + v.h + 30 : v.y + 4
    if (hi < yb - 10 || lo > yt + 10) continue
    const dy = Math.max(0, lo - ey, ey - hi)
    nv = nearest(nearV, nearVD, nv, i, (v.x - ex) * (v.x - ex) + dy * dy)
  }
  for (let k = 0; k < nv; k++) ventNow(plan.vents[nearV[k]], t, E.vents[E.nVent++])
  let nc = 0
  for (let i = 0; i < plan.volcanoes.length; i++) {
    const c = plan.volcanoes[i]
    const R = 50 + 50 * c.s
    if (c.x < x0 - R || c.x > x1 + R) continue
    if (c.floor - R > yt || c.top + 40 < yb) continue
    nc = nearest(nearC, nearCD, nc, i, (c.x - ex) * (c.x - ex) + (c.y - ey) * (c.y - ey))
  }
  for (let k = 0; k < nc; k++) volcNow(plan.volcanoes[nearC[k]], t, E.volcs[E.nVolc++])
  for (let iz = 0; iz < plan.zones.length; iz++) {
    const z = plan.zones[iz]
    if (E.nZone >= NZONE || z.x1 < x0 - 20 || z.x0 > x1 + 20 || z.y1 < yb - 20 || z.y0 > yt + 20) continue
    if (z.fog <= 0 && z.smoke <= 0 && z.ice <= 0 && z.cold <= 0 && z.surge <= 0) continue
    const o = E.zones[E.nZone++]
    o.x0 = z.x0
    o.x1 = z.x1
    o.y0 = z.y0
    o.y1 = z.y1
    o.fog = z.fog
    o.smoke = z.smoke
    o.ice = z.ice
    o.top = z.top
    o.cold = z.cold
    const s = surgeNow(z, t, zTmp)
    o.sx = s.x
    o.sw = s.w
    o.sa = s.a
  }
  for (let jf = 0; jf < plan.floes.length; jf++) {
    const f = plan.floes[jf]
    if (E.nFloe >= NFLOE) break
    // 跟著海流飄（在 x0～x0 + span 裡，出去就從另一頭進來；兩頭 30 公尺淡出、淡入）
    const lx = f.x0 + mod(f.x - f.x0 + f.vx * t, f.span)
    const fa = sst(0, 30, lx - f.x0) * sst(0, 30, f.x0 + f.span - lx)
    // 視差：畫面上的位置 = 層的座標 + 鏡頭 × (1 - 視差)
    const fx = lx + camX * (1 - FLOE_PAR)
    const fy = f.y + camY * (1 - FLOE_PAR) + 1.2 * Math.sin(t * 0.23 + f.seed)
    if (fa <= 0.01 || fx + f.hx + 4 < x0 || fx - f.hx - 4 > x1 || fy - f.hy - 4 > yt || fy + f.hy + 4 < yb) continue
    const o = E.floes[E.nFloe++]
    o.x = fx
    o.y = fy
    o.hx = f.hx
    o.hy = f.hy
    o.seed = f.seed
    o.kind = f.kind
    o.fa = fa
  }
  for (let iv = 0; iv < plan.veils.length; iv++) {
    const v = plan.veils[iv]
    if (E.nVeil >= NVEIL || v.x + 2 * v.rx < x0 || v.x - 2 * v.rx > x1 || v.y - 2 * v.ry > yt || v.y + 2 * v.ry < yb) continue
    const o = E.veils[E.nVeil++]
    o.x = v.x
    o.y = v.y
    o.rx = v.rx
    o.ry = v.ry
    o.d = v.d
  }
  const cm = CLIFF_FRONT + CLIFF_WAVE + 2
  for (let ic = 0; ic < plan.cliffs.length; ic++) {
    const c = plan.cliffs[ic]
    if (E.nCliff >= NCLIFF || c.x1 + cm < x0 || c.x0 - cm > x1 || c.yb - cm > yt || c.yt + cm < yb) continue
    const o = E.cliffs[E.nCliff++]
    o.x0 = c.x0
    o.x1 = c.x1
    o.yb = c.yb
    o.yt = c.yt
    o.k = c.k
    o.ph = c.ph
  }
  for (let jn = 0; jn < plan.snags.length; jn++) {
    const n = plan.snags[jn]
    if (E.nSnag >= NSNAG) break
    if (n.x + n.r + n.amp + 3 < x0 || n.x - n.r - n.amp - 3 > x1 || n.y - 3 * n.r - n.amp > yt || n.y + n.r + n.amp < yb) continue
    const o = E.snags[E.nSnag++]
    snagPos(n, t, o)
    o.r = n.r
    o.kind = n.kind
    o.seed = n.seed
  }
  // 打撈箱：跟漂流網用同一套（SnagNow 的 kind 2），畫法在 snagAt
  if (loot) {
    for (let i = 0; i < loot.length; i++) {
      const l = loot[i]
      if (l.taken || Number.isNaN(l.by) || E.nSnag >= NSNAG) continue
      if (l.x + CRATE_R < x0 || l.x - CRATE_R > x1 || l.by - 1 > yt || l.by + CRATE_R < yb) continue
      const o = E.snags[E.nSnag++]
      o.x = l.x
      o.y = l.by
      o.r = CRATE_R
      o.kind = 2
      o.seed = l.seed
    }
  }
  // 發光的路標：畫面裡的圈挑離潛水艇最近的（一個轉角、一個出口各好幾圈，很少同時在畫面上）
  let nl = 0
  const lumes = plan.lumes
  for (let i = 0; i < lumes.length; i++) {
    const L = lumes[i]
    if (L.x + L.r < x0 || L.x - L.r > x1 || L.y - L.r > yt || L.y + L.r < yb) continue
    nl = nearest(nearL, nearLD, nl, i, (L.x - ex) * (L.x - ex) + (L.y - ey) * (L.y - ey))
  }
  for (let k = 0; k < nl; k++) {
    const L = lumes[nearL[k]]
    const o = E.lumes[E.nLume++]
    o.x = L.x
    o.y = L.y
    o.r = L.r
  }
  const b = plan.beacon
  if (b.x > x0 - 40 && b.x < x1 + 40) {
    E.beacon = true
    E.bx = b.x
    E.by = b.y
    E.bFloor = b.floor
    E.gx = plan.goal.x
    E.gy = plan.goal.y + BODY_MID
  }
  return E
}

/**
 * 每一格的環境：霧多濃（m，0～0.985）、霧自己多亮（v）、什麼顏色（mat）、冰縫透下來的光（shaft，只加在海水上）、
 * 聲納看到的東西被擋多少（a：平常是 0.35 × m，濁水開燈的時候多擋，見 GLARE_HIDE）
 */
export interface EnvCell {
  m: number
  v: number
  mat: number
  shaft: number
  a: number
}

/**
 * 一格（中心在 x, y）的環境。haze：這一格的探照燈（水裡看得到的光柱）—— 霧被燈照到會亮（光散射），
 * 所以在很濁的水裡開燈看到的是一團亮亮的泥沙，不是遠方的岩石；火山的熔岩也把火山灰照成紅的。
 *
 * 混濁的水照「離潛水艇多遠」算看不看得到：泥沙越濃、離得越遠，擋得越多（很濁的地方十幾公尺外就幾乎全黑，
 * 只剩聲納看得到的東西）。泥沙一團一團、跟著海流飄成一條一條的紋路；濁流的前緣是一道很濃的牆
 */
export function envCell(E: EnvFrame, x: number, y: number, haze: number, o: EnvCell): EnvCell {
  o.m = 0
  o.v = 0
  o.mat = MAT.SILT
  o.shaft = 0
  o.a = 0
  if (!E.on) return o
  // 水域（混濁、冰層、冷、濁流）
  let fog = 0
  let smoke = 0
  let ice = 0
  let cold = 0
  let top = 0
  let wTop = 0
  let surge = 0
  if (x !== E.wxAt) {
    E.wxAt = x
    for (let k = 0; k < E.nZone; k++) {
      const z = E.zones[k]
      E.wx[k] = x < z.x0 - 15 || x > z.x1 + 15 ? 0 : sst(z.x0 - 15, z.x0 + 15, x) * sst(z.x1 + 15, z.x1 - 15, x)
    }
  }
  for (let k = 0; k < E.nZone; k++) {
    const z = E.zones[k]
    // 跟 zoneW(z, x, y) 一模一樣（乘的順序也一樣）
    const wx = E.wx[k]
    if (wx <= 0 || y < z.y0 - 10 || y > z.y1 + 10) continue
    const w = wx * sst(z.y0 - 10, z.y0 + 10, y) * sst(z.y1 + 10, z.y1 - 10, y)
    if (w <= 0) continue
    fog += w * z.fog
    // 火山的濃煙：越低越濃（盆地底下積著一層）
    if (z.smoke > 0) smoke += w * z.smoke * (0.5 + 0.5 * sst(z.y0 + 50, z.y0 + 5, y))
    ice += w * z.ice
    cold += w * z.cold
    if (w * z.ice > wTop) {
      wTop = w * z.ice
      top = z.top
    }
    if (z.sa > 0) surge += w * z.sa * sst(z.sw, 0, Math.abs(x - z.sx))
  }
  // 熱泉的黑煙、冷泉的冷霧（不用雜訊）先算：什麼都沒有的話這一格是空的（雜訊也不用算）
  let ma = 0
  let mc = 0
  for (let k = 0; k < E.nVent; k++) {
    const v = E.vents[k]
    const h = (y - v.y) * v.dir
    const hm = v.h * 0.9
    if (v.smoke <= 0.01 || h < -2 || h > hm) continue
    const hp = Math.max(h, 0)
    const dx = (x - v.x) / ((1.4 + 0.45 * hp) * (v.w / 1.6))
    const s = v.smoke * 0.5 * Math.exp(-dx * dx) * (1 - hp / hm)
    if (v.dir > 0) ma = Math.max(ma, s)
    else mc = Math.max(mc, s)
  }
  let veil = 0
  for (let k = 0; k < E.nVeil; k++) {
    const vl = E.veils[k]
    const dx = (x - vl.x) / vl.rx
    const dy = (y - vl.y) / vl.ry
    const q = dx * dx + dy * dy
    if (q < 6) veil += vl.d * Math.exp(-q)
  }
  // 火山灰、衝擊波揚起的泥沙：先不乘雜訊（雜訊的係數是正的，各座火山取最大再乘一樣），
  // 離火山很遠（exp 小於 10⁻⁵）的格子不算：整個畫面只有一座火山的時候，大部分的格子就可以提早結束
  let ash = 0
  let ring = 0
  for (let k = 0; k < E.nVolc; k++) {
    const c = E.volcs[k]
    const dx = x - c.x
    if (c.ashD > 0) {
      const dy = y - (c.y + c.rise)
      const q = (dx * dx + dy * dy * 1.8) / (c.ashR * c.ashR)
      if (q < 12) {
        let a = c.ashD * 0.8 * Math.exp(-q)
        // 噴發柱裡面不要被火山灰蓋住（噴發柱本身就是翻滾的煙，火山灰在旁邊往外散）
        if (c.erupt > 0) {
          const hp = y - c.y
          if (hp > -1 && hp < c.H) {
            const hq = Math.max(0, hp)
            const r = Math.abs(dx - plumeSway(c, hq, E.t)) / plumeHalfW(c, hq)
            if (r < 1) a *= r * r
          }
        }
        ash = Math.max(ash, a)
      }
    }
    if (c.sh > 0) {
      // 衝擊波：一圈揚起來的泥沙往外跑
      const ey = y - c.y
      const q = (Math.sqrt(dx * dx + ey * ey) - c.shR) / 2.2
      if (q * q < 9) ring = Math.max(ring, c.sh * 0.7 * Math.exp(-q * q))
    }
    if (c.fume > 0.01) {
      // 沒在噴的時候一直冒的煙：一柱往上越來越寬、越淡
      const hp = y - c.y
      const Hf = fumeH(c)
      if (hp > -2 && hp < Hf) {
        const hq = Math.max(0, hp)
        const fx = dx / ((1.8 + 0.35 * hq) * c.s6)
        if (fx * fx < 9) ash = Math.max(ash, c.fume * 0.55 * Math.exp(-fx * fx) * (1 - hq / Hf))
      }
    }
  }
  if (fog <= 0 && smoke <= 0 && ice <= 0 && cold <= 0 && ma <= 0 && mc <= 0 && veil <= 0 && surge <= 0 && ash <= 0 && ring <= 0) return o
  // 泥沙一團一團的濃淡：跟著潛水艇那裡的海流飄（以前寫死往左飄，海流往右的地方看起來是反的）
  const n1 = E.zFog.at((x - E.drift) * FOG_F, y * FOG_F, 61)
  // 泥沙、火山的濃煙：越濃、離潛水艇越遠擋得越多
  const dens = MURK * ((fog + veil) * (0.6 + 0.8 * n1) + surge * 1.4)
  const smk = smoke * (0.35 + 0.8 * n1)
  const dt = dens + smk
  let mz = 0
  let gl = 0
  if (dt > 0) {
    const ddx = x - E.ex
    const ddy = y - E.ey
    const d = Math.sqrt(ddx * ddx + ddy * ddy)
    mz = Math.min(0.985, 1 - Math.exp(-dt * (0.35 + d / 12) * (1 + 0.4 * dt)))
    // 濁水開燈的反光：泥沙被燈照亮，船的四周一團白茫茫（GLARE_V；跟著泥沙一團一團的濃淡）
    if (E.glare > 0 && dens > 0) gl = E.glare * GLARE_V * Math.min(1, dens) * Math.exp(-d / GLARE_R) * sst(1.5, 6, d) * (0.55 + 0.9 * n1)
  }
  let mi = 0
  if (ice > 0 || cold > 0 || mc > 0) {
    mi = (ice * ICE_FOG * sst(top - 26, top - 6, y) + cold * COLD_FOG) * (0.5 + n1) + mc
    if (ice > 0) {
      const ray = E.zShaft.at((x + 0.45 * (top - y)) * SHAFT_F, E.t * 0.05, 63)
      o.shaft = ice * sst(top - 46, top - 3, y) * ray * ray * ray * 0.55
    }
  }
  let lava = 0
  ma = Math.max(ma, ash * (0.5 + n1), ring * (0.6 + 0.6 * n1))
  // 熔岩把火山灰、濃煙照紅（都沒有的話照不到：glow = 煙 × lava，不用算）
  const mr = Math.max(ma, 0.2 * Math.min(1, smk))
  if (mr > 0) {
    for (let k = 0; k < E.nVolc; k++) {
      const c = E.volcs[k]
      const dx = x - c.x
      const dy = y - c.y
      lava += c.glow * 0.45 * Math.exp(-Math.sqrt(dx * dx + dy * dy) / (9 * Math.sqrt(c.s6)))
    }
  }
  const m = Math.min(0.985, 1 - (1 - mz) * (1 - Math.min(0.9, mi)) * (1 - Math.min(0.95, ma)))
  o.m = m
  o.mat = mz >= mi && mz >= ma ? (smk > dens ? MAT.ASH : MAT.SILT) : mi >= ma ? (mc > mi * 0.5 ? MAT.BRINE : MAT.ICE_FG) : MAT.ASH
  // 泥沙的紋路：一樣跟著海流飄（以前用「海流 × 時間」，開進有海流的地方的時候整片紋路一下子捲很快）
  let streak = 0
  if (dens > 0.05) {
    const n2 = E.zStreak.at((x - E.drift) * STREAK_F, y * 0.45, 65)
    streak = Math.min(1, dens) * sst(0.58, 0.9, n2) * (0.09 + 0.1 * surge)
  }
  const grain = m * (0.035 + 0.07 * n1) + streak
  const lit = m * haze * (0.9 + 0.8 * Math.min(1, dt))
  const glow = mr * lava * 0.9
  o.v = grain + lit + glow + gl
  if (glow > 0.03 && glow > 1.5 * (grain + lit + gl)) o.mat = MAT.EMBER
  // 聲納看到的東西：平常霧只擋 35%；開燈的時候泥沙那一份（濃煙不算）多擋 GLARE_HIDE（被反光蓋掉）
  o.a = Math.min(0.95, 0.35 * m + (E.glare > 0 && dt > 0 ? GLARE_HIDE * E.glare * mz * (dens / dt) : 0))
  return o
}

/**
 * 是不是聲納看到的東西（霧、浮冰擋不太住：聲波穿得過去，畫面上是聲納的顯示）。
 * 海中斷崖的邊界（CLIFF）也是：只有聲納看得到，濁水裡照樣看得到那條線（濁水跟斷崖常常在一起）
 */
export function acoustic(m: number): boolean {
  return m === MAT.RING || m === MAT.WAKE || m === MAT.ECHO || m === MAT.ECHO_HOT || m === MAT.BLIP || m === MAT.BEACON || m === MAT.CLIFF
}

/** acoustic 查表（每個取樣點都要問，查表比較快）：1 = 聲納看到的 */
export const ACOUSTIC = new Uint8Array(64)
for (let m = 0; m < 64; m++) ACOUSTIC[m] = acoustic(m) ? 1 : 0

/** 浮冰、碎屑：擋住多少（a，0～0.95）、自己多亮（v）、什麼顏色（m） */
export interface FloeHit {
  a: number
  v: number
  m: number
}

/** 浮冰的形狀：到邊緣多遠（裡面是負的；圓角的長方形 + 雜訊把邊弄得不規則） */
function floeDist(E: EnvFrame, k: number, lx: number, ly: number): number {
  const f = E.floes[k]
  const r = Math.min(f.hx, f.hy) * 0.55
  const qx = Math.abs(lx) - (f.hx - r)
  const qy = Math.abs(ly) - (f.hy - r)
  const ox = Math.max(qx, 0)
  const oy = Math.max(qy, 0)
  const d = Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r
  return d + 2.6 * (E.zFloe[3 * k].at(lx * 0.16, ly * 0.16, 67 + f.seed) - 0.5)
}

/** 浮冰（kind 0）、碎屑（kind 1）裡面（離邊緣 depth 公尺）擋多少、多亮 */
function floeA(kind: number, thick: number, rim: number, fa: number): number {
  return kind === 0
    ? Math.max(FLOE_A.BASE + FLOE_A.THICK * thick, rim * FLOE_A.RIM) * fa
    : (FLOE_A.DEBRIS + FLOE_A.DEBRIS_THICK * thick) * fa
}

function floeV(kind: number, thick: number, crack: number, rim: number, fa: number): number {
  return kind === 0 ? (0.07 + 0.06 * thick + 0.22 * crack + 0.5 * rim) * fa : (0.02 + 0.03 * thick + 0.06 * rim) * fa
}

/**
 * 每一格（中心 xc, yc、中心到角落 half 公尺）先看每塊浮冰：冰的厚薄、裂縫一格算一次（GPU 版也是），
 * 整格都在冰外面、或整格都在冰裡面（離邊緣超過亮邊的寬度）的，取樣點就不用一個一個算（floeAt 直接用）。
 * 判斷用斜率的上限：形狀（距離 + 雜訊）每公尺最多變 2，所以中心離邊緣夠遠的話整格都一樣，
 * 算出來跟一個一個算完全相同。記在 C 的第 cell 格；回傳這一格碰不碰得到浮冰
 */
export function floeCell(E: EnvFrame, xc: number, yc: number, half: number, C: FloeCells, cell: number): boolean {
  let any = false
  for (let k = 0; k < E.nFloe; k++) {
    const f = E.floes[k]
    const lx = xc - f.x
    const ly = yc - f.y
    const at = cell * NFLOE + k
    C.mode[at] = 0
    if (Math.abs(lx) > f.hx + 3 + half || Math.abs(ly) > f.hy + 3 + half) continue
    const d = floeDist(E, k, lx, ly)
    if (d > 2 * half) continue
    const thick = sst(0.2, 0.8, E.zFloe[3 * k + 2].at(lx * 0.07, ly * 0.07, 71 + f.seed))
    const crack = 1 - sst(0, 0.05, Math.abs(E.zFloe[3 * k + 1].at(lx * 0.3, ly * 0.3, 69 + f.seed) - 0.5))
    C.thick[at] = thick
    C.crack[at] = crack
    any = true
    C.mode[at] = 1
    if (d < -0.7 - 2 * half) {
      C.mode[at] = 2
      C.a[at] = floeA(f.kind, thick, 0, f.fa)
      C.v[at] = floeV(f.kind, thick, crack, 0, f.fa)
    }
  }
  return any
}

/**
 * 取樣點 (x, y) 前面的浮冰、碎屑（畫在所有東西前面）：浮冰裡面半透明、厚的地方幾乎全擋住，邊緣亮、有裂縫；
 * 碎屑是暗暗的一團。它所在的格子要先用 floeCell 記在 C 的第 cell 格
 */
export function floeAt(E: EnvFrame, x: number, y: number, C: FloeCells, cell: number, o: FloeHit): FloeHit {
  o.a = 0
  o.v = 0
  o.m = MAT.ICE_FG
  for (let k = 0; k < E.nFloe; k++) {
    const at = cell * NFLOE + k
    const mode = C.mode[at]
    if (mode === 0) continue
    const f = E.floes[k]
    if (mode === 2) {
      if (C.a[at] > o.a) {
        o.a = C.a[at]
        o.v = C.v[at]
        o.m = f.kind === 0 ? MAT.ICE_FG : MAT.DEBRIS
      }
      continue
    }
    const lx = x - f.x
    const ly = y - f.y
    if (Math.abs(lx) > f.hx + 3 || Math.abs(ly) > f.hy + 3) continue
    const d = floeDist(E, k, lx, ly)
    if (d > 0) continue
    const depth = -d
    const rim = depth < 0.7 ? 1 - depth / 0.7 : 0
    const a = floeA(f.kind, C.thick[at], rim, f.fa)
    if (a > o.a) {
      o.a = a
      o.v = floeV(f.kind, C.thick[at], C.crack[at], rim, f.fa)
      o.m = f.kind === 0 ? MAT.ICE_FG : MAT.DEBRIS
    }
  }
  return o
}

/** 疊在海水上的東西：v 多亮、mat 什麼（0 = 沒有） */
export interface Spot {
  v: number
  mat: number
}

/**
 * 取樣點 (x, y)（海水）上的熱水柱（冷泉是往下流的冷鹵水）、火山的噴發柱：往上（往下）沖的亂流（雜訊沿著流的方向捲），
 * 越遠越寬、左右擺，最後一半慢慢淡掉（不要有一條平平的頂）。快要噴的在噴口附近微微晃（警告）。
 * 大小（噴多高、多寬）每個都不一樣。座標都相對噴口算（float 才夠準）
 */
export function jetAt(E: EnvFrame, x: number, y: number, o: Spot): Spot {
  o.v = 0
  o.mat = 0
  let best = 0
  const t = E.t
  for (let k = 0; k < E.nVent; k++) {
    const v = E.vents[k]
    if (v.a <= 0 && v.pre <= 0) continue
    const h = (y - v.y) * v.dir
    if (h < -0.3 || h > v.h) continue
    const hp = Math.max(h, 0)
    if (E.swY[k] !== y) {
      E.swY[k] = y
      E.sw[k] = ventSway(v, hp, t)
    }
    const dx = x - v.x - E.sw[k]
    const w = ventHalfW(v, hp)
    if (Math.abs(dx) > w) continue
    const core = 1 - Math.abs(dx) / w
    const n = E.zVent[k].at(dx * 0.8, (h - t * 8) * 0.3, 77 + v.seed)
    const val = v.a * core * Math.sqrt(core) * sst(0, 0.5, 1 - hp / v.h) * (0.3 + 0.9 * n) * 0.9 +
      v.pre * core * (hp < 8 ? 1 - hp / 8 : 0) * (0.25 + 0.6 * n) * 0.35
    o.v += val
    if (val > best) {
      best = val
      o.mat = v.dir > 0 ? MAT.STEAM : MAT.BRINE
    }
  }
  for (let k = 0; k < E.nVolc; k++) {
    const c = E.volcs[k]
    if (c.erupt <= 0) continue
    const h = y - c.y
    if (h < -1 || h > c.H) continue
    const hp = Math.max(h, 0)
    const ks = NVENT + k
    if (E.swY[ks] !== y) {
      E.swY[ks] = y
      E.sw[ks] = plumeSway(c, hp, t)
    }
    const dx = x - c.x - E.sw[ks]
    const w = plumeHalfW(c, hp)
    if (Math.abs(dx) > w) continue
    const core = 1 - Math.abs(dx) / w
    // 一團一團往上翻滾的煙（很大的雜訊，比細的紋路慢）：邊緣凹凸不平，亮的一團一團是白色的蒸氣
    const p = E.zPuff[k].at((dx * 0.13) / c.s6, (h - t * 4.5) * 0.1, 83 + c.seed)
    const cq = core - 0.5 * (1 - p)
    if (cq <= 0) continue
    const n = E.zVolc[k].at(dx * 0.45 / Math.sqrt(c.s), (h - t * 6) * 0.22, 79 + c.seed)
    const val = c.erupt * cq * Math.sqrt(cq) * sst(0, 0.6, 1 - hp / c.H) * (0.25 + 0.85 * n) * (0.75 + 0.5 * p) * 1.5
    o.v += val
    if (val > best) {
      best = val
      // 底下是熔岩（紅）、往上是白色翻滾的蒸氣、邊上是灰的火山灰
      o.mat = hp < 6 * c.s6 ? MAT.EMBER : p > 0.45 && cq > 0.15 ? MAT.STEAM : MAT.ASH
    }
  }
  return o
}

/** 岩石上的熔岩：g 火山口的熔岩（自己發光）、l 被熔岩照紅的岩石 */
export interface Lava {
  g: number
  l: number
}

/**
 * 岩石取樣點 (x, y)（離岩壁 ds，往外的法向量 nx, ny）上的熔岩：火山口附近是熔岩（會流動、一閃一閃），
 * 附近的岩壁被照成紅的（朝著火山口的那一面亮、只照表面）。大的火山熔岩、照的範圍都大
 */
export function lavaAt(E: EnvFrame, x: number, y: number, ds: number, nx: number, ny: number, o: Lava): Lava {
  o.g = 0
  o.l = 0
  const t = E.t
  for (let k = 0; k < E.nVolc; k++) {
    const c = E.volcs[k]
    const sc = c.s6
    const dx = x - c.x
    const dy = y - c.y
    const d = Math.sqrt(dx * dx + dy * dy)
    const rp = 6.5 * sc
    if (d < rp && ds > -3) {
      const q = 1 - d / rp
      o.g += c.glow * q * q * (0.5 + 0.8 * E.zLava.at(dx * 0.7 + t * 0.35, dy * 0.7 - t * 0.15, 91)) * 1.7
    }
    if (d < 34 * sc) {
      const face = d > 0 ? Math.max(0, -(nx * dx + ny * dy) / d) : 1
      o.l += c.glow * 0.6 * Math.exp(-d / (9 * sc)) * (0.35 + 0.65 * face) * Math.exp(ds / 2.2)
    }
    // 熔岩流：貼著山坡從火山口流下來，一條一條（雜訊決定哪幾段有），紋路往下坡流，前端圓圓地淡掉
    if (c.flowA > 0 && ds > -1.2) {
      const L = dx < 0 ? c.flowL : c.flowR
      const ad = Math.abs(dx)
      if (L > 0 && ad < L + 2) {
        const off = y - (c.floor + c.h - (dx < 0 ? c.h / c.halfL : c.h / c.halfR) * ad)
        const tol = 2.5 + 0.4 * c.s
        if (off > -tol - 0.5 && off < tol) {
          const front = sst(L + 1.5, L - 3, ad)
          const strm = sst(0.32, 0.58, E.zFlowS.at(ad * 0.08, dx < 0 ? 7.3 : 0, 93 + c.seed))
          const fl = E.zFlow.at(ad * 0.55 - t * 0.9, y * 0.55, 95)
          o.g += c.flowA * front * (0.3 + 0.7 * strm) * (0.4 + 0.85 * fl) * Math.exp(ds / 0.7) * 1.25
          o.l += c.flowA * 0.45 * front * (0.4 + 0.6 * strm) * Math.exp(ds / 1.8)
        }
      }
    }
  }
  return o
}

/**
 * 信標（目的地）：從地板立起來的桿子、頂上一閃一閃的燈、一圈一圈往外的訊號，加上目的地那一圈（虛線的圓，
 * 潛水艇的中間開進這一圈就到了）。信標是聲納也看得到的東西（霧擋不住）
 */
export function beaconAt(E: EnvFrame, x: number, y: number, o: Spot): Spot {
  o.v = 0
  o.mat = 0
  if (!E.beacon) return o
  const t = E.t
  const mps = E.mps
  const dx = x - E.bx
  const dy = y - E.by
  if (Math.abs(dx) < Math.max(0.2, 0.55 * mps) && y > E.bFloor - 1 && y < E.by - 0.6) {
    o.v = dx < 0 ? 0.42 : 0.3
    o.mat = MAT.HULL
  }
  const d = Math.sqrt(dx * dx + dy * dy)
  const bl = blink(t, 1.4, 0.3)
  if (d < 0.75) {
    o.v = 0.5 + 0.9 * bl
    o.mat = MAT.BEACON
  } else if (d < 3.2) {
    const q = 1 - d / 3.2
    const hv = bl * 0.55 * q * q
    if (hv > o.v) {
      o.v = hv
      o.mat = MAT.BEACON
    }
  }
  const ph = mod(t / 2.8, 1)
  const R = 2 + 26 * ph
  if (Math.abs(d - R) < 0.45 + 0.6 * mps) {
    const pv = 0.45 * (1 - ph)
    if (pv > o.v) {
      o.v = pv
      o.mat = MAT.BEACON
    }
  }
  const gx = x - E.gx
  const gy = y - E.gy
  const dg = Math.sqrt(gx * gx + gy * gy)
  if (Math.abs(dg - GOAL_R) < Math.max(0.12, 0.6 * mps)) {
    const ang = Math.atan2(gy, gx)
    if (mod(ang * (12 / (2 * Math.PI)) + t * 0.05, 1) < 0.55 && o.v < 0.26) {
      o.v = 0.26
      o.mat = MAT.BEACON
    }
  }
  return o
}

/** 一團漂流網、纏絲水母現在在哪裡（frameEnv 填） */
export interface SnagNow {
  x: number
  y: number
  r: number
  kind: number
  seed: number
}

/** 漂流網、纏絲水母畫的範圍（相對中心）：左右 ±(r + SNAG_PAD)、上 r + SNAG_PAD、下 SNAG_DOWN × r（垂下來的絲） */
export const SNAG_PAD = 0.6
export const SNAG_DOWN = 2.2
/** 打撈箱：燈的光暈多大（也是 snagAt 的框，公尺）、箱子一半多寬、多高、燈在箱子中心上面多高 */
export const CRATE_R = 5
export const CRATE_W = 1.5
export const CRATE_H = 0.9
export const CRATE_LAMP = 2.1

/**
 * 第 k 團漂流網、纏絲水母在 (x, y) 的樣子（GLSL 照抄）：
 * - 漂流網（kind 0）：扁扁的一團亂線（雜訊的等高線，中間密、外面疏），下面垂幾條纜線，跟著水慢慢擺。暗暗的土色（MAT.DEBRIS）
 * - 纏絲水母（kind 1）：上面一個半圓的傘（一縮一放地發光，邊緣亮一圈），下面垂六條很長的絲，越往下擺得越大（MAT.SNAG）
 * - 打撈箱（kind 2，loot.ts）：一個箱子（邊框、斜的加強條）、頂上一根桿子、一閃一閃的燈和光暈（MAT.LOOT）
 * 細線至少半個取樣點寬（照 mps），密度低的時候也看得到
 */
export function snagAt(E: EnvFrame, k: number, x: number, y: number, o: Spot): Spot {
  o.v = 0
  o.mat = 0
  const n = E.snags[k]
  const r = n.r
  const dx = x - n.x
  const dy = y - n.y
  if (Math.abs(dx) > r + SNAG_PAD || dy > r + SNAG_PAD || dy < -SNAG_DOWN * r) return o
  const t = E.t
  const lw = Math.max(0.06, 0.5 * E.mps)
  if (n.kind === 0) {
    const d = Math.sqrt(dx * dx + dy * dy * 1.7) / r
    if (d < 1.1) {
      const n1 = vnoise2(dx * 1.3 + n.seed * 3.1, dy * 1.5, 51)
      const n2 = vnoise2(dx * 0.7, dy * 2.1 + n.seed * 1.7, 53)
      const w = 0.06 * (1.2 - d) + 0.22 * E.mps
      if (Math.abs(n1 - 0.5) < w || Math.abs(n2 - 0.5) < 0.8 * w) {
        o.v = 0.46 - 0.12 * d
        o.mat = MAT.DEBRIS
        return o
      }
    }
    if (dy < -0.4 * r) {
      for (let i = 0; i < 3; i++) {
        const xi = r * 0.45 * (i - 1) + 0.5 * Math.sin(dy * 1.2 + t * 0.7 + i * 2.1 + n.seed)
        if (Math.abs(dx - xi) < lw) {
          o.v = 0.3 * (1 + dy / (SNAG_DOWN * r)) + 0.1
          o.mat = MAT.DEBRIS
          return o
        }
      }
    }
    return o
  }
  if (n.kind === 2) {
    const ax = Math.abs(dx)
    const ay = Math.abs(dy)
    if (ax < CRATE_W && ay < CRATE_H) {
      const e = Math.max(0.16, 0.7 * E.mps)
      if (ax > CRATE_W - e || ay > CRATE_H - e || Math.abs(ay * (CRATE_W / CRATE_H) - ax) < 0.8 * e) {
        o.v = 0.55
        o.mat = MAT.LOOT
      } else {
        o.v = 0.2
        o.mat = MAT.HULL_RUST
      }
      return o
    }
    const bl = blink(t, 1.8, 0.25, n.seed)
    const ly = dy - CRATE_LAMP
    const d = Math.sqrt(dx * dx + ly * ly)
    if (d < 0.3 + 0.4 * E.mps) {
      o.v = 0.3 + 0.9 * bl
      o.mat = MAT.LOOT
      return o
    }
    if (ax < lw && dy > 0 && dy < CRATE_LAMP) {
      o.v = 0.35
      o.mat = MAT.HULL
      return o
    }
    const hr = CRATE_R - CRATE_LAMP
    if (d < hr) {
      const q = 1 - d / hr
      o.v = 0.5 * bl * q * q
      o.mat = MAT.LOOT
    }
    return o
  }
  // 纏絲水母：傘一縮一放（亮暗跟著變）
  const pulse = 0.5 + 0.5 * Math.sin(t * 1.7 + n.seed * 2.3)
  const ex = dx / (0.75 * r * (0.92 + 0.08 * pulse))
  const ey = (dy - 0.1 * r) / (0.55 * r)
  const e2 = ex * ex + ey * ey
  if (ey > 0 && e2 < 1) {
    o.v = 0.3 + 0.25 * pulse * (1 - e2) + (e2 > 0.75 ? 0.2 : 0)
    o.mat = MAT.SNAG
    return o
  }
  if (dy < 0.1 * r) {
    const down = (0.1 * r - dy) / r
    for (let i = 0; i < 6; i++) {
      const xi = (i / 5 - 0.5) * 1.2 * r + 0.3 * down * Math.sin(dy * 0.9 + t * 1.1 + i * 1.7 + n.seed)
      if (Math.abs(dx - xi) < lw) {
        o.v = 0.32 * (1 - down / SNAG_DOWN) + 0.06
        o.mat = MAT.SNAG
        return o
      }
    }
  }
  return o
}

/** 一顆熔岩碎塊在哪裡、多亮 */
export interface Ember {
  x: number
  y: number
  v: number
}

/**
 * 火山 c 噴出來的第 k 顆熔岩碎塊（0 ≤ k < EMBERS）：拋物線，噴發的時候一顆一顆陸續噴出來。
 * 大的火山、強的噴發飛得又高又遠。現在看不到（還沒噴、已經掉下去了）回傳 false
 */
export function emberAt(c: VolcNow, k: number, o: Ember): boolean {
  const life = 3.4 * Math.sqrt(c.s)
  const tau = c.te - (k / EMBERS) * c.D * 0.85
  if (tau < 0 || tau > life || c.D <= 0) return false
  const hx = hash2(k, c.cycle, c.seed)
  const hy = hash2(k, c.cycle, c.seed + 1)
  const vx = (hx - 0.5) * 10 * c.s6 * (0.6 + 0.4 * c.I)
  const vy = (8 + 10 * hy) * Math.sqrt(c.s6) * (0.8 + 0.2 * c.I)
  o.x = c.x + vx * tau
  o.y = c.y + 0.5 + vy * tau - 3.4 * tau * tau
  o.v = 1.25 - (0.3 * tau) / Math.sqrt(c.s)
  return true
}
