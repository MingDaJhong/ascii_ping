/**
 * 關卡的環境：熱泉、冷泉、火山、冰、混濁的水、海流、濁流、信標、終點的據點。全部是時間的函數（不用存狀態、不用 Math.random），
 * 同一個時間算出來一定一樣：CPU 版（core/render.ts）、GPU 版（platform/gpu/glsl.ts 的 ENV）、測試都照這裡。
 *
 * 危險不照固定的節奏：每個熱泉、火山、濁流把時間切成一格一格（period 秒），每一格「噴不噴、在格子裡的什麼時候、
 * 警告多久、噴多久、多強、哪一種」都照雜湊（ventEvent、volcEvent、surgeNow）。所以兩次之間有時候很短、有時候很久，
 * 偶爾整格都不噴、偶爾只有地震沒有噴；每一格最後一定留一段安靜的時間（QUIET），所以一定等得到空檔。
 *
 * 分兩層：
 * - 每一格開始先算 EnvFrame（frameEnv）：畫面附近每個熱泉、火山「現在」的狀態（噴多強、火山灰飄到哪裡、衝擊波到哪裡）、
 *   霧的區域（濁流的前緣在哪裡）、碎屑飄到哪裡、一團團的泥沙。CPU、GPU 用同一份（GPU 版當成 uniform 傳上去）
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
import { clamp01, fbm1, hash2, hashInt, mod, smoothstep as sst, VNoise, vnoise1 } from '../noise'
import { blink } from '../sub'
import { wallFrame, type WallMap } from './icewall'
import type { Loot } from './loot'
import { heatOpen } from './melt'
import { smokeHeat } from './smoke'
import { GATE_IN, HOME } from './home'
import { BODY_MID, CHATTER, type Cliff, FLOE_PAR, GEYSER, GOAL_R, iceAreas, type LevelPlan, type Lume, PULSE, STYLE, SUPER, type Vent, type Volcano, type Zone } from './plan'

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
  const env = clamp01(e / 0.3) * clamp01((ev.dur - e) / 0.5)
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
 * 船殼每秒熱多少（burn，乘在「被噴到多少」上）：噴發柱、火山彈打到、衝擊波經過、火山口附近、熔岩流上面、熱的火山灰、一直冒的煙。
 * 散熱是 world.ts 的 COOL × 溫度：噴發柱的正中間一秒多就過熱，邊上熱不到停機
 */
export const BURN_PLUME = 1.3
export const BURN_BOMB = 4
export const BURN_SHOCK = 2.5
export const BURN_CRATER = 0.5
export const BURN_FLOW = 0.22
export const BURN_ASH = 0.2
/**
 * 沒在噴的時候一直冒的煙：火山口剛冒出來的有多燙（乘 smoke.ts 的 smokeHeat，離火山口越遠越涼），最多熱多少。
 * 上限 SMOKE_MAX 讓船溫最多到六成：沒噴的時候是留給玩家通過的空檔，光是煙不能讓船停機；
 * 也要比重新啟動的溫度（world.ts 的 RESTART）低，不然停機以後泡在煙裡永遠開不起來
 */
export const BURN_SMOKE = 0.56
export const SMOKE_MAX = 0.21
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
/**
 * 熱泉的水沖在船身上最快多快（公尺／秒；讓船身轉的那一份，Haz.wy），好幾道疊在一起也一樣。真的黑煙囪大約 1～5 m/s，遊戲誇張一點。
 * 船停著、只有一頭被最久的那一種一直噴，最多斜六十度左右，不會整艘掀過去。以前沒有上限、疊在一起的直接把流速相加，
 * 有的地方算出 44 m/s：每三十關大約有一關被掀到倒過來十幾秒，不扣船殼也沒有東西要修，只能等（使用者決定拿掉）。
 * 火山沒有這個上限：被火山噴到倒過來就是噴穿（world.ts 的 WRECK_JET）
 */
export const VENT_FLOW = 8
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
function cliffS(x0: number, x1: number, yb: number, yt: number, ph: number, x: number, y: number, t: number): number {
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
  /** 煙升上去的那一段，海流平均往右多快（公尺／秒） */
  cur: number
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
  fume: 0, degas: 0, room: 1e3, cur: 0, ashD: 0, ashR: 0, rise: 0, H: 0, shR: 0, sh: 0, s: 1, s6: 1, s7: 1, seed: 0,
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
  if (ev.type === BURST) return clamp01(e / 0.2) * clamp01((ev.dur - e) / 0.8) * ev.I
  if (ev.type === LONG) {
    return clamp01(e / 1) * clamp01((ev.dur - e) / 2) * ev.I * (0.75 + 0.25 * Math.sin(e * 1.3 + c.seed) * Math.sin(e * 0.47 + 2 * c.seed))
  }
  if (e < ev.b1) return clamp01(e / 0.2) * clamp01((ev.b1 - e) / 0.5) * ev.I
  const e2 = e - ev.b1 - ev.gap
  return e2 < 0 ? 0 : clamp01(e2 / 0.2) * clamp01((ev.dur - ev.b1 - ev.gap - e2) / 0.6) * ev.I * 1.1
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

/** 一直冒的煙多高（最高到洞頂） */
export const fumeH = (c: VolcNow): number => Math.min(26 * c.s6 + 8, 0.9 * c.room)

/** 山坡有小的起伏：比算出來的坡面低這麼多（公尺）以內還是當成貼著熔岩 */
const FLOW_IN = 3
/**
 * (px, py) 在熔岩流上面多高（公尺；貼著坡面是 0，不在熔岩流上面是 -1）。在坡面下面的不算：以前不管多深都當成貼著熔岩，
 * 火山正下方隔著一整層岩石的通道（冰洞）裡，船一直被燙到停機，怎麼等都不會冷。熔岩流貼著山坡從火山口流到 flowL、flowR 那麼遠
 * （山坡照 cave.ts 的直線斜坡算，不管小的起伏）
 */
export function flowAbove(c: VolcNow, px: number, py: number): number {
  const dx = px - c.x
  const L = dx < 0 ? c.flowL : c.flowR
  const ad = Math.abs(dx)
  if (L <= 0 || ad > L) return -1
  const top = c.floor + c.h - (dx < 0 ? c.h / c.halfL : c.h / c.halfR) * ad
  return py < top - FLOW_IN ? -1 : Math.max(0, py - top)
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

/** 火山 c 的第 k 顆火山彈噴出來幾秒了（現在沒有的話 -1）：在水裡 5 秒左右，大的火山久一點 */
export function bombAge(c: VolcNow, k: number): number {
  if (c.type !== BURST && c.type !== DOUBLE) return -1
  const second = c.t2 > 0 && k % 2 === 1
  const tau = c.te - (second ? c.t2 : 0) - (k / BOMBS) * 0.5
  return tau < 0 || tau > 5 * Math.sqrt(c.s6) ? -1 : tau
}

/**
 * 火山 c 的第 k 顆火山彈（0 ≤ k < BOMBS）：一下爆開的時候（連噴兩次的話兩次都有）一次噴出來，又大又重，
 * 飛得比熔岩碎塊快、高，燒得紅紅的慢慢變暗。大的火山顆比較大、飛比較遠。現在看不到回傳 false
 */
export function bombAt(c: VolcNow, k: number, o: Bomb, at = -1): boolean {
  const now = bombAge(c, k)
  if (now < 0) return false
  // at：它噴出來 at 秒的時候在哪裡（後面拖的氣泡用）
  const tau = at < 0 ? now : at
  // 重重的石頭在水裡掉得快（重力 BOMB_G）：超級火山的火山彈飛五、六十公尺高、左右四、五十公尺遠
  const sq = Math.sqrt(c.s6)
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
  // 掉到山腳就沒了：不然會穿過地板，從下面那一層的洞頂掉出來打到船
  return o.y >= c.floor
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
  o.a = (0.8 + 0.6 * hash2(n, 3, hs)) * clamp01(k / 2) * clamp01((travel - k) / 2)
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
   * 被超級火山（SUPER 以上）的噴發柱罩住多強：噴多猛 × 罩住幾成（0 = 沒有）。擦到邊是 0.2～0.8，整艘在柱子裡、
   * 正在猛噴的時候超過 1：World 照這個決定是不是正面噴到，直接噴穿（WRECK_JET）
   */
  jet: number
  /** 火山這一步有沒有推到船（噴發柱碰到船身任何一段、火山彈、衝擊波；0、1）：World 靠這個分得出船倒過來是不是火山噴的 */
  volc: number
  /**
   * 火山彈、衝擊波打在船身的哪裡讓船身轉（角加速度 rad/s²，逆時針 = 右邊那一頭往上）：推的力 × 離重心多遠 ÷ 轉動慣量（hydro.ts）。
   * 打在船頭（船尾）那一頭翹起來，打在重心正下面不會轉
   */
  tq: number
  /**
   * 船身每一段（hydro.ts 的 STRIP_U，照畫面上斜的角度擺）那裡的水往上流多快（m/s）：熱泉、噴發柱。
   * World 照這個算每一段的阻力讓船身轉（hullSpin）：只噴到一頭的話那一頭翹起來；整艘泡在一樣快的水裡不轉。
   * 好幾道水柱疊在一起的時候照動量合（流速的平方相加再開根號），不是流速直接相加：兩道一樣快的合起來推的力是兩倍，不是四倍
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
  /** 熱泉的熱水噴在船底噴得多滿（0～1：噴多強 × 噴到幾成，好幾個一起噴加起來最多 1）：World 照這個慢慢扣船底（SCALD） */
  scald: number
  sink: number
  bomb: number
  /** 船身有幾成在海中斷崖（輕的水）裡（0～1）：畫面上船下面的 ▼▼（ui/sink-mark.ts） */
  cliff: number
}

export const newHaz = (): Haz => ({ hit: 0, jet: 0, volc: 0, tq: 0, wy: new Float64Array(NSTRIP), ax: 0, ay: 0, ux: 0, uy: 0, flow: 0, drag: 0, cold: 0, heat: 0, shock: 0, turb: 0, burn: 0, scald: 0, sink: 0, bomb: 0, cliff: 0 })

const vTmp = newVentNow()
const cTmp = newVolcNow()
const bTmp: Bomb = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }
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

/** 海中斷崖：船身有幾成在輕的水裡就往下掉幾成（每個點照 cliffS，邊界 CLIFF_EDGE 公尺） */
function cliffHaz(plan: LevelPlan, x: number, y: number, t: number, o: Haz): void {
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

/** 熱泉、冷泉。side：旁邊來的亂流推船身多少（推往上的力的幾成） */
function ventHaz(plan: LevelPlan, x: number, y: number, vy: number, t: number, side: number, o: Haz): void {
  let vb = 0
  let vay = 0
  let vax = 0
  for (let iv = 0; iv < plan.vents.length; iv++) {
    const v = plan.vents[iv]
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
    // 船身每一段那裡的水往上流多快：噴口最快（vmax），往旁邊、往上慢下來（跟推力一樣的形狀）。先加平方，全部加完再開根號
    if (hot) {
      for (let i = 0; i < NSTRIP; i++) {
        const h = SY[i] - v.y
        if (h < 0 || h > v.h) continue
        const wd = (2.5 + 0.3 * h) * (v.w / 1.6)
        const dx = Math.abs(SX[i] - v.x)
        if (dx >= wd) continue
        const q = vmax * s.a * (1 - dx / wd)
        o.wy[i] += q * q * (1 - h / v.h)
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
      o.scald += s.a * k
    } else o.cold += 0.45 * s.a * k
  }
  o.scald = Math.min(1, o.scald)
  for (let i = 0; i < NSTRIP; i++) o.wy[i] = Math.min(VENT_FLOW, Math.sqrt(o.wy[i]))
  // 熱泉：再怎麼噴也只熱到一半以下（火山才會過熱停機）；一串一起噴的時候推力加起來有上限
  // （再大的話被壓在天花板上，碰撞每一步推出來的追不上，會陷進岩石裡）
  o.burn += Math.min(VENT_BURN, vb)
  o.ay += Math.max(-PUSH_MAX, Math.min(PUSH_MAX, vay))
  o.ax += Math.max(-0.4 * PUSH_MAX, Math.min(0.4 * PUSH_MAX, vax))
}

/** 火山 c（現在的樣子 s）的噴發柱 */
function plumeHaz(c: Volcano, s: VolcNow, x: number, y: number, vy: number, t: number, side: number, o: Haz): void {
  const vmax = 8 + 3 * c.s
  // 船身每一段那裡的水往上流多快：柱子中間最快（vmax），往旁邊、往上慢下來（跟推力一樣的形狀）
  for (let i = 0; i < NSTRIP; i++) {
    const h = SY[i] - c.y
    if (h < 0 || h > s.H) continue
    const wd = (3.5 + 0.45 * Math.min(h, PLUME_W)) * s.s6
    const dx = Math.abs(SX[i] - c.x)
    if (dx >= wd) continue
    const q = vmax * s.erupt * (1 - dx / wd) * (1 - h / s.H)
    o.wy[i] = Math.sqrt(o.wy[i] * o.wy[i] + q * q)
    o.volc = 1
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
    if (c.s >= SUPER) o.jet = Math.max(o.jet, s.erupt * k)
  }
}

/** 在熔岩流上面（離熔岩幾公尺以內） */
function lavaHaz(s: VolcNow, x: number, y: number, o: Haz): void {
  let f = 0
  for (let ip = 0; ip < NPT; ip++) {
    const u = PU[ip]
    const w = PW[ip]
    const a = flowAbove(s, x + u, y + w)
    if (a >= 0 && a < 7) f += PT_W * Math.exp(-a / 2)
  }
  if (f > 0) o.burn += BURN_FLOW * s.flowA * Math.min(1, f)
}

/** 脫氣：火山口上面一柱氣泡，水變輕，潛水艇往下掉 */
function degasHaz(c: Volcano, s: VolcNow, x: number, y: number, o: Haz): void {
  // 氣泡柱多高（最高到洞頂）；越上面越寬
  const Hd = Math.min(25 * s.s6 + 10, 0.9 * s.room)
  let k = 0
  for (let ip = 0; ip < NPT; ip++) {
    const u = PU[ip]
    const w = PW[ip]
    const h = y + w - c.y
    if (h < 0 || h > Hd) continue
    const wd = (2.2 + 0.25 * h) * s.s6
    const dx = Math.abs(x + u - c.x)
    if (dx < wd) k += PT_W * (1 - dx / wd) * (1 - h / Hd)
  }
  if (k > 0) o.sink += DEGAS_ACC * s.degas * Math.min(1, k)
}

/** 火山彈：打到的話一下很燙，被撞一下。ca、sa：船身斜的角度 */
function bombHaz(s: VolcNow, x: number, y: number, vx: number, vy: number, ca: number, sa: number, kk: number, o: Haz): void {
  // 重心在世界的哪裡（火山彈的力矩照離它多遠算）
  const gx = x + kk * U_G * ca + BODY_MID * sa
  const gy = y + BODY_MID + kk * U_G * sa - BODY_MID * ca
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
      o.volc = 1
      break
    }
  }
}

/** 衝擊波：一圈往外推 */
function shockHaz(c: Volcano, s: VolcNow, x: number, y: number, ca: number, sa: number, o: Haz): void {
  const cx = x - c.x
  const cy = y + BODY_MID - c.y
  const d = Math.max(1, Math.sqrt(cx * cx + cy * cy))
  const q = (d - s.shR) / 4
  const f = Math.exp(-q * q)
  if (f <= 0.01) return
  const a = (SHOCK_ACC * s.sh * f) / (1 + d / (30 * c.s))
  o.ax += (a * cx) / d
  o.ay += (a * cy) / d
  o.shock = Math.max(o.shock, s.sh * f)
  if (f > 0.1) o.volc = 1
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
  o.burn += BURN_SHOCK * s.sh * f * heatOpen(c, x, y)
  o.turb = Math.max(o.turb, Math.min(1, s.sh * f))
}

/** 火山。ca、sa：船身斜的角度 */
function volcHaz(plan: LevelPlan, x: number, y: number, vx: number, vy: number, t: number, ca: number, sa: number, kk: number, side: number, o: Haz): void {
  // 火山口、火山灰加起來多熱；一直冒的煙多熱（好幾座取最熱的）
  let near = 0
  let smk = 0
  // 這裡的濃煙水域多濃（碰得到煙才算）
  let thick = -1
  for (let ic = 0; ic < plan.volcanoes.length; ic++) {
    const c = plan.volcanoes[ic]
    // 洞頂上面（隔著岩石的上一層）碰不到
    if (Math.abs(c.x - x) > 40 + 60 * c.s || y > c.top + 10) continue
    const s = volcNow(c, t, cTmp)
    if (s.erupt > 0) plumeHaz(c, s, x, y, vy, t, side, o)
    // 火山口附近：熔岩很亮（快要噴、噴的時候）的時候很燙
    {
      const dx = x - c.x
      const dy = y + BODY_MID - c.y
      const R = 4 * s.s6
      const d = Math.sqrt(dx * dx + dy * dy)
      if (d < 8 * R) near += BURN_CRATER * s.glow * Math.exp(-d / R) * heatOpen(c, x, y)
    }
    // 一直冒的煙：主要看船殼最燙的那一段（會不會停機看最燙的地方），再加整艘的平均（只有船頭伸進去的話熱得少一點）
    if (s.fume > 0.02 && y < c.y + 1.5 * fumeH(s) + 5) {
      if (thick < 0) thick = smokeZone(plan, x, y)
      const cur = plumeCur(plan, s)
      let q = 0
      let top = 0
      for (let ip = 0; ip < NPT; ip++) {
        const a = smokeHeat(s, thick, cur, x + PU[ip], y + PW[ip])
        q += a / NPT
        top = Math.max(top, a)
      }
      if (q > 0) smk = Math.max(smk, BURN_SMOKE * (0.6 * top + 0.4 * q) * heatOpen(c, x, y))
    }
    if (s.flowA > 0) lavaHaz(s, x, y, o)
    // 火山灰很濃的地方推不動，又很燙
    if (s.ashD > 0.05) {
      const dx = x - c.x
      const dy = y + BODY_MID - (c.y + s.rise)
      // 只看直線多遠的話會穿過岩石，把隔壁洞裡的船燙到停機
      const g = s.ashD * Math.exp(-(dx * dx + dy * dy * 1.8) / (s.ashR * s.ashR)) * heatOpen(c, x, y)
      o.drag += 0.9 * g
      near += BURN_ASH * g
    }
    if (s.degas > 0) degasHaz(c, s, x, y, o)
    if (s.type === BURST || s.type === DOUBLE) bombHaz(s, x, y, vx, vy, ca, sa, kk, o)
    if (s.sh > 0) shockHaz(c, s, x, y, ca, sa, o)
  }
  // 煙、火山口、火山灰是同一團熱水：取最熱的，不疊上去（煙不會讓本來就燙的地方更燙）
  o.burn += Math.max(near, Math.min(SMOKE_MAX, smk))
}

/** 水域：冷、海流、濁流 */
function zoneHaz(plan: LevelPlan, x: number, y: number, t: number, o: Haz): void {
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
}

/**
 * 潛水艇（原點 x, y、速度 vx, vy）在時間 t 受到的環境影響，寫進 o（volcOnly：只算火山，RouteBot 往前看用）。
 * 熱泉、噴發柱推的力照「被噴到幾個點」算，越接近上限速度推得越小：在噴的正中間按著反方向還是會被慢慢推走，
 * 但不會快到穿牆。衝擊波很短（零點幾秒），一下把潛水艇推開幾公尺
 */
export function hazardAt(
  plan: LevelPlan, x: number, y: number, vx: number, vy: number, t: number, o: Haz, volcOnly = false, ang = 0, kk = 1,
): Haz {
  o.ax = o.ay = o.ux = o.uy = o.flow = o.drag = o.cold = o.heat = o.shock = o.turb = o.burn = o.scald = o.sink = o.bomb = o.hit = o.jet = o.volc = o.tq = o.cliff = 0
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
  if (!volcOnly) {
    cliffHaz(plan, x, y, t, o)
    ventHaz(plan, x, y, vy, t, side, o)
  }
  volcHaz(plan, x, y, vx, vy, t, ca, sa, kk, side, o)
  if (!volcOnly) zoneHaz(plan, x, y, t, o)
  return o
}

/** 畫面晃多少（公尺）：附近（上下也算：井底的火山離井口一千公尺）的火山快要噴、正在噴、衝擊波經過。小小的就好（提示用；晃太大會頭暈），最多 0.35 */
export function shakeAt(plan: LevelPlan, x: number, y: number, t: number): number {
  let a = 0
  for (let ic = 0; ic < plan.volcanoes.length; ic++) {
    const c = plan.volcanoes[ic]
    const R = 90 + 50 * c.s
    const d = Math.hypot(c.x - x, c.y - y)
    if (d > R) continue
    const s = volcNow(c, t, cTmp)
    a += (s.erupt * 0.14 * Math.sqrt(c.s) + s.warn * 0.06 + s.sh * 0.15) * (1 - d / R)
  }
  return Math.min(0.35, a)
}

// ── 每一格的環境 ───────────────────────────────────────────────────
/**
 * 畫面上最多幾個熱泉、火山、水域、碎屑、一團團的泥沙（GPU 版的 uniform 陣列一樣大）。
 * 熱泉、火山比這個多的時候挑離潛水艇最近的（一整片地熱的地方畫面上常常有十幾個）
 */
export const NVENT = 16
export const NVOLC = 8
export const NZONE = 6
export const NFLOE = 6
export const NVEIL = 4
/** 畫面附近最多畫幾個海中斷崖（一關最多 2 個） */
export const NCLIFF = 2
/** 畫面附近最多畫幾個打撈箱（200 關裡最擠的地方畫面上 3 個。GPU 版的 uniform 陣列大小） */
export const NCRATE = 4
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
/**
 * 火山盆地的濃煙（Zone.smoke）讓遠的地方變暗多少：乘在濃煙的濃度上。煙本身是一球一球的黑煙（smoke.ts），
 * 這裡只管「遠的岩壁看不清楚」：只變暗、不發亮（以前這一層自己會亮，整片灰灰的，跟濁水一樣）
 */
export const SOOT = 0.6
/** ZoneNow.chim：不是盆地上面的豎井（多高都沒有煙鑽進來） */
export const NO_CHIM = 1e6
/** 冰晶暴遠的地方白茫茫一片多亮（很淡、整片一樣：看得到的是近的一顆一顆的冰晶） */
export const WHITEOUT = 0.022
/** 冰縫透下來的光：光束的雜訊大過多少才有光（邊緣很利，一道一道的）、多亮 */
export const SHAFT_ON = 0.56
export const SHAFT_V = 0.13
/** 混濁的水裡飄過的碎屑擋住多少：DEBRIS + DEBRIS_THICK × 厚薄（看得穿，後面的東西還看得到） */
export const FLOE_A = { DEBRIS: 0.3, DEBRIS_THICK: 0.25 }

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
  /** 冰晶暴多濃（冰層的霧：過冷的海水裡整片都是冰晶，不是泥沙） */
  frz: number
  /** 火山附近的淡霧（飄散的煙塵）：擋視線跟泥沙一樣，但是黑的，只變暗、不發亮 */
  dim: number
  /** 盆地上面的豎井：從多高開始有煙鑽進來（盆地的頂）；不是的話是 NO_CHIM */
  chim: number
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
  readonly zones: ZoneNow[] = Array.from({ length: NZONE }, () => ({ x0: 0, x1: 0, y0: 0, y1: 0, fog: 0, smoke: 0, ice: 0, top: 0, cold: 0, frz: 0, dim: 0, chim: NO_CHIM, sx: 0, sw: 20, sa: 0 }))
  nFloe = 0
  readonly floes: FloeNow[] = Array.from({ length: NFLOE }, () => ({ x: 0, y: 0, hx: 0, hy: 0, seed: 0, fa: 1 }))
  nVeil = 0
  readonly veils: VeilNow[] = Array.from({ length: NVEIL }, () => ({ x: 0, y: 0, rx: 1, ry: 1, d: 0 }))
  /** 畫面附近的海中斷崖（形狀跟 plan 一樣，照 cliffS 畫邊界的回波） */
  nCliff = 0
  readonly cliffs: Cliff[] = Array.from({ length: NCLIFF }, () => ({ x0: 0, x1: 0, yb: 0, yt: 0, k: 0, ph: 0 }))
  /** 畫面附近還沒撿走的打撈箱 */
  nCrate = 0
  readonly crates: CrateNow[] = Array.from({ length: NCRATE }, () => ({ x: 0, y: 0, seed: 0 }))
  /** 畫面附近發光的路標（離潛水艇最近的 NLUME 圈） */
  nLume = 0
  readonly lumes: Lume[] = Array.from({ length: NLUME }, () => ({ x: 0, y: 0, r: 1, kin: 0 }))
  /** 其中有千眼的育嬰房（Lume.kin）：海水裡還有光暈、觸鬚要畫 */
  nest = false
  /** 探照燈開著（1）：濁水的反光（GLARE_V）。frameEnv 不管，render.ts 的 envOf 照 World.lampOn 填 */
  glare = 0
  /** 眼睛適應黑暗了多少（World.dark，0～1）：發光的路標多看得到（render.ts 的 LUME_*）。envOf 填 */
  dark = 0
  /**
   * 黑煙（smoke.ts 的 smokeFrame 填）：畫面附近有沒有、每座火山的煙畫在哪個框裡（x0、x1、y0、y1；B 是煙柱、噴發柱、火山灰，S 是散開的煙）、
   * 每座火山的煙（升到多高、流多快、噴多強、火山口到洞頂多高）、煙團現在是第幾代（見 smokeFrame）和對應的 x
   */
  smoky = false
  readonly smkB = new Float64Array(NVOLC * 4)
  readonly smkS = new Float64Array(NVOLC * 4)
  readonly smkP = new Float64Array(NVOLC * 4)
  /** 每座火山的煙被海流吹歪：每高 1 公尺往右幾公尺、海流（公尺／秒）、喇叭的左半邊、右半邊各變成幾倍寬 */
  readonly smkL = new Float64Array(NVOLC * 4)
  /** 同一列都一樣的先算好（smokeRow）：每座火山 16 個數字，現在是哪一列 */
  readonly smkR = new Float64Array(NVOLC * 16)
  smkY = NaN
  /** 這一列煙柱、噴發柱、火山灰的框左右到哪裡（全部火山合起來；沒有的話左邊比右邊大） */
  smkX0 = 0
  smkX1 = -1
  readonly flow = new Float64Array(8)
  /** 散開的煙（spreadAt）：現在是哪一列、這一列碰得到的火山、每座的數字（smoke.ts 的 spreadRow 填） */
  sprY = NaN
  nSpr = 0
  readonly sprR = new Float64Array(NVOLC * 10)
  flowX = 0
  /** envCell 順便算的（smoke.ts 的 spreadAt 用，水域的權重不用再算一次）：剛剛那一格的濃煙水域多濃、在盆地上面的豎井裡多濃 */
  cellSmoke = 0
  cellChim = 0
  /** 畫面附近有沒有冰（岩壁要畫切面、藍光）、有沒有冰晶（冰層、很冷的水） */
  icy = false
  frosty = false
  /**
   * 前景的冰牆（icewall.ts 的 wallFrame 填）：畫面附近有沒有、這一關的格子、畫面的座標怎麼換成格子（前層、後層各 3 個：
   * 畫面左邊、y = 0 是第幾格，1 公尺幾格）、花紋的座標（前層、後層各 2 個：畫面左邊、y = 0）、畫面上緣的 y
   */
  walled = false
  wall: WallMap | null = null
  readonly wallG = new Float64Array(6)
  readonly wallT = new Float64Array(4)
  /** 水光的左右座標（畫面左邊）；冰柱：畫面左邊是第幾根（整數、小數） */
  readonly wallX = new Float64Array(3)
  wallY = 0
  /**
   * 離船最近的信標（沿路的紀錄點，或終點據點桅杆上的那一盞）：燈、桿子插在哪裡、那一圈的中心；
   * 記過了的話是幾秒以前記的（還沒記、終點是 -1）
   */
  bx = 0
  by = 0
  bFloor = 0
  gx = 0
  gy = 0
  bAge = -1
  beacon = false
  /** 終點的閘門（home.ts）：門檻的中間、船從哪邊來（乘上放大幾倍：u = (x - hx) / hd）、門開多少（home 是 true 才算數） */
  hx = 0
  hy = 0
  hd = 1
  hg = 0
  home = false
  // 雜訊的快取（每一種雜訊一個；一列一列算的時候大部分不用重算雜湊）
  readonly zFog = new VNoise()
  readonly zSmoke = new VNoise()
  readonly zShaft = new VNoise()
  readonly zStreak = new VNoise()
  readonly zVent: VNoise[] = Array.from({ length: NVENT }, () => new VNoise())
  readonly zVolc: VNoise[] = Array.from({ length: NVOLC }, () => new VNoise())
  readonly zLava = new VNoise()
  readonly zFlow = new VNoise()
  readonly zFlowS = new VNoise()
  readonly zFloe: VNoise[] = Array.from({ length: NFLOE * 2 }, () => new VNoise())
  /** 熱水柱、噴發柱：現在是哪一列（y）、噴到這一列的有幾個、每個的數字（jetRow 填） */
  jetY = NaN
  nJet = 0
  readonly jetR = new Float64Array((NVENT + NVOLC) * JET_ROW)
  // 水域權重左右那一半（zoneW 的前兩個 sst）：一欄一欄算的時候同一欄都一樣，x 變了才重算
  wxAt = NaN
  readonly wx = new Float64Array(NZONE)
  /** 同一件事，一列一列算的時候每一欄先算好（envCols；第 i 欄的第 k 個水域在 i × NZONE + k） */
  wxCol = new Float64Array(0)
  /** envCell 現在是哪一列、這一列有哪幾個水域、熱泉留下的煙（envRow 填） */
  envY = NaN
  nZoneY = 0
  nVentY = 0
  readonly envR = new Float64Array(NZONE * ENV_ROW)
  readonly envV = new Float64Array(NVENT * ENV_VENT)
}

/**
 * 一列格子裡每一格、每塊碎屑的狀況（floeCell 填、floeAt 用）：第 i 格的第 k 塊在 i × NFLOE + k。
 * mode：0 碰不到、1 每個取樣點都要算、2 整格一樣（在碎屑裡面，離邊緣夠遠）
 */
export class FloeCells {
  readonly mode: Uint8Array
  readonly thick: Float64Array
  readonly a: Float64Array
  readonly v: Float64Array
  readonly cells: number

  constructor(cells: number) {
    this.cells = cells
    const n = cells * NFLOE
    this.mode = new Uint8Array(n)
    this.thick = new Float64Array(n)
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

/** 火山 c 冒的煙升上去的那一段，海流平均往右多快（公尺／秒；陣風不算）：煙柱照這個被吹歪（smoke.ts） */
function plumeCur(plan: LevelPlan, c: VolcNow): number {
  const H = fumeH(c)
  let s = 0
  for (let i = 0; i < plan.zones.length; i++) {
    const z = plan.zones[i]
    if (z.fx === 0 || c.x < z.x0 - 15 || c.x > z.x1 + 15) continue
    for (let k = 1; k < 4; k++) s += (z.fx * zoneW(z, c.x, c.y + 0.25 * k * H)) / 3
  }
  return s
}

/** (x, y) 的濃煙水域多濃：跟畫煙的時候（envRow）一樣，越低越濃 */
function smokeZone(plan: LevelPlan, x: number, y: number): number {
  let s = 0
  for (let i = 0; i < plan.zones.length; i++) {
    const z = plan.zones[i]
    if (z.smoke > 0) s += zoneW(z, x, y) * z.smoke * (0.5 + 0.5 * sst(z.y0 + 50, z.y0 + 5, y))
  }
  return s
}

/**
 * 濃煙的水域 z 是不是火山盆地上面的豎井（熱的煙會鑽進去往上）：是的話回傳從多高開始有煙（盆地的頂）。
 * 盆地自己（裡面有火山）、盆地下面的豎井（煙不會往下）都不是
 */
function chimneyFrom(plan: LevelPlan, z: Zone): number {
  let yb = NO_CHIM
  for (let i = 0; i < plan.volcanoes.length; i++) {
    const c = plan.volcanoes[i]
    if (c.x > z.x0 && c.x < z.x1 && c.y > z.y0 - 5 && c.y < z.y1) return NO_CHIM
    if (Math.max(z.x0 - c.x, c.x - z.x1) < 110 && c.top > z.y0 - 15 && c.top < z.y1 - 15) yb = Math.min(yb, c.top)
  }
  return yb
}

// ── 畫面附近的每一種東西 ──（x0～x1、yb～yt：畫面的範圍）
/** 熱泉、冷泉：離潛水艇最近的幾個 */
function frameVents(E: EnvFrame, plan: LevelPlan, x0: number, x1: number, yb: number, yt: number): void {
  const { t, ex, ey } = E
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
}

/** 火山：離潛水艇最近的幾座 */
function frameVolcs(E: EnvFrame, plan: LevelPlan, x0: number, x1: number, yb: number, yt: number): void {
  const { t, ex, ey } = E
  let nc = 0
  for (let i = 0; i < plan.volcanoes.length; i++) {
    const c = plan.volcanoes[i]
    // 要比煙散得到的地方遠（smoke.ts 的 flareW）：不然火山一離開這個範圍，畫面上它的煙會突然不見
    const R = 65 + 50 * c.s
    if (c.x < x0 - R || c.x > x1 + R) continue
    if (c.floor - R > yt || c.top + 40 < yb) continue
    nc = nearest(nearC, nearCD, nc, i, (c.x - ex) * (c.x - ex) + (c.y - ey) * (c.y - ey))
  }
  for (let k = 0; k < nc; k++) {
    const c = E.volcs[E.nVolc++]
    volcNow(plan.volcanoes[nearC[k]], t, c)
    c.cur = plumeCur(plan, c)
  }
}

/** 水域 */
function frameZones(E: EnvFrame, plan: LevelPlan, x0: number, x1: number, yb: number, yt: number): void {
  for (let iz = 0; iz < plan.zones.length; iz++) {
    const z = plan.zones[iz]
    if (E.nZone >= NZONE || z.x1 < x0 - 20 || z.x0 > x1 + 20 || z.y1 < yb - 20 || z.y0 > yt + 20) continue
    if (z.fog <= 0 && z.smoke <= 0 && z.ice <= 0 && z.cold <= 0 && z.surge <= 0) continue
    const o = E.zones[E.nZone++]
    o.x0 = z.x0
    o.x1 = z.x1
    o.y0 = z.y0
    o.y1 = z.y1
    // 冰層的霧是冰晶，不是泥沙（畫法不一樣；擋視線的程度一樣）
    const icy = z.style === STYLE.ICE || z.ice > 0
    // 火山附近淡淡的霧是煙塵（濁水裡冒出來的大火山不算，那裡真的是泥沙）
    const sooty = !icy && z.smoke > 0 && z.fog < 0.25
    o.fog = icy || sooty ? 0 : z.fog
    o.frz = icy ? z.fog : 0
    o.dim = sooty ? z.fog : 0
    o.chim = z.smoke > 0 ? chimneyFrom(plan, z) : NO_CHIM
    o.smoke = z.smoke
    o.ice = z.ice
    o.top = z.top
    o.cold = z.cold
    if (icy) E.icy = true
    if (z.ice > 0 || z.cold > 0 || o.frz > 0) E.frosty = true
    const s = surgeNow(z, E.t, zTmp)
    o.sx = s.x
    o.sw = s.w
    o.sa = s.a
  }
}

/** 漂在前面的泥沙。camX、camY：鏡頭（視差） */
function frameFloes(E: EnvFrame, plan: LevelPlan, x0: number, x1: number, yb: number, yt: number, camX: number, camY: number): void {
  const { t } = E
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
    o.fa = fa
  }
}

/** 泥沙團、海中斷崖 */
function frameVeils(E: EnvFrame, plan: LevelPlan, x0: number, x1: number, yb: number, yt: number): void {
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
}

/** 打撈箱 */
function frameCrates(E: EnvFrame, loot: readonly Loot[], x0: number, x1: number, yb: number, yt: number): void {
  for (let i = 0; i < loot.length && E.nCrate < NCRATE; i++) {
    const l = loot[i]
    if (l.out || Number.isNaN(l.by)) continue
    // 燈照得到的岩石比箱子大一圈：箱子還沒進畫面，照亮的地板就先看得到
    if (l.bx + CRATE_LIT < x0 || l.bx - CRATE_LIT > x1 || l.by + CRATE_LAMP - CRATE_LIT > yt || l.by + CRATE_LAMP + CRATE_LIT < yb) continue
    const o = E.crates[E.nCrate++]
    o.x = l.bx
    o.y = l.by
    o.seed = l.seed
  }
}

/** 發光的路標：畫面裡的圈挑離潛水艇最近的（一個轉角、一個出口各好幾圈，很少同時在畫面上） */
function frameLumes(E: EnvFrame, plan: LevelPlan, x0: number, x1: number, yb: number, yt: number): void {
  const { ex, ey } = E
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
    o.kin = L.kin ?? 0
    if (L.kin) E.nest = true
  }
}

/**
 * 信標：沿路的、終點據點的，離船最近的那一座（彼此隔得夠遠，同時只看得到一座：marks.ts 的 MARK_APART）。
 * mark、markT：記到第幾座、什麼時候記的；gate：據點的閘門開了多少
 */
function frameBeacon(E: EnvFrame, plan: LevelPlan, x0: number, x1: number, yb: number, yt: number, mark: number, markT: number, gate: number): void {
  const { ex, ey } = E
  const h = plan.home
  let near = Infinity
  for (let k = -1; k < plan.marks.length; k++) {
    const goal = k < 0
    const g = goal ? plan.goal : plan.marks[k]
    const bx = goal ? h.x + h.dir * h.s * HOME.MAST_U : g.x
    const by = goal ? h.y + h.s * HOME.MAST_V : g.y + BODY_MID
    if (bx < x0 - 40 || bx > x1 + 40 || by < yb - 40 || by > yt + 40) continue
    const d = (bx - ex) * (bx - ex) + (by - ey) * (by - ey)
    if (d >= near) continue
    near = d
    E.beacon = true
    E.bx = bx
    E.by = by
    E.bFloor = goal ? h.y + h.s * HOME.TOP + 1 : plan.marks[k].floor
    E.gx = g.x
    E.gy = g.y + BODY_MID
    // 船進了船塢：信標不用再發訊號（剩一盞燈）
    E.bAge = goal ? (gate >= GATE_IN ? AGE_OLD : -1) : k > mark ? -1 : k < mark ? AGE_OLD : Math.min(AGE_OLD, E.t - markT)
  }
}

/** 終點的據點 */
function frameHome(E: EnvFrame, plan: LevelPlan, x0: number, x1: number, yb: number, yt: number, gate: number): void {
  const h = plan.home
  const hr = h.s * HOME.RX
  if (h.x + hr > x0 && h.x - hr < x1 && h.y + h.s * HOME.Y1 > yb && h.y + h.s * HOME.Y0 < yt) {
    E.home = true
    E.hx = h.x
    E.hy = h.y
    E.hd = h.dir * h.s
    E.hg = gate
  }
}

/**
 * 這一格的環境：畫面（x0～x1、yb～yt，鏡頭在 camX、camY）附近的東西現在的狀態；潛水艇（船身中間）在 (ex, ey)。
 * drift：海流把水帶走了多遠（World.drift）；loot：打撈箱（撿走的不畫）；mark、markT：記到第幾座信標、什麼時候記的。
 * plan 是 null（自由探索）就全部清掉
 */
export function frameEnv(
  plan: LevelPlan | null, t: number, camX: number, camY: number, x0: number, x1: number, yb: number, yt: number, mps: number,
  ex: number, ey: number, E: EnvFrame, drift = 0, loot: readonly Loot[] | null = null, mark = -1, markT = -Infinity, gate = 0,
): EnvFrame {
  E.t = t
  E.mps = mps
  E.ex = ex
  E.ey = ey
  E.drift = drift
  E.nVent = E.nVolc = E.nZone = E.nFloe = E.nVeil = E.nCrate = E.nCliff = E.nLume = 0
  E.nest = false
  E.on = plan !== null
  E.beacon = E.home = E.smoky = E.icy = E.frosty = E.walled = false
  E.jetY = NaN
  E.wxAt = E.envY = E.sprY = NaN
  if (!plan) return E
  E.wallY = yt
  wallFrame(E, plan, camX, camY, x0, x1, yb, yt)
  // 冰區（結冰的岩石要用冰的切面圖樣）：接在旁邊的支線會伸到路段外面，多看 60 公尺
  const ice = iceAreas(plan)
  for (let i = 0; i < ice.length && !E.icy; i++) {
    const b = ice[i]
    E.icy = b.x0 < x1 + 60 && b.x1 > x0 - 60 && b.y0 < yt + 60 && b.y1 > yb - 60
  }
  frameVents(E, plan, x0, x1, yb, yt)
  frameVolcs(E, plan, x0, x1, yb, yt)
  frameZones(E, plan, x0, x1, yb, yt)
  frameFloes(E, plan, x0, x1, yb, yt, camX, camY)
  frameVeils(E, plan, x0, x1, yb, yt)
  if (loot) frameCrates(E, loot, x0, x1, yb, yt)
  frameLumes(E, plan, x0, x1, yb, yt)
  frameBeacon(E, plan, x0, x1, yb, yt, mark, markT, gate)
  frameHome(E, plan, x0, x1, yb, yt, gate)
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
 * 一格（中心在 x, y）的環境。haze：這一格的探照燈（水裡看得到的光柱）—— 泥沙被燈照到會亮（光散射），
 * 所以在很濁的水裡開燈看到的是一團亮亮的泥沙，不是遠方的岩石。
 *
 * 混濁的水照「離潛水艇多遠」算看不看得到：泥沙越濃、離得越遠，擋得越多（很濁的地方十幾公尺外就幾乎全黑，
 * 只剩聲納看得到的東西）。泥沙一團一團、跟著海流飄成一條一條的紋路；濁流的前緣是一道很濃的牆。
 *
 * 三種水一眼就要分得出來：軟軟的、沒有邊界的霧只有濁水有。火山的濃煙在這裡只讓遠的岩壁變暗，看得到的是 smoke.ts 一球一球的黑煙；
 * 冰層的水很清，看得到的是一道一道的光、一顆一顆的冰晶（ice.ts），只有冰晶暴（Zone.frz）會讓遠的地方白茫茫看不清楚
 */
export function envCell(E: EnvFrame, x: number, y: number, haze: number, o: EnvCell, col = -1): EnvCell {
  o.m = 0
  o.v = 0
  o.mat = MAT.SILT
  o.shaft = 0
  o.a = 0
  E.cellSmoke = E.cellChim = 0
  if (!E.on) return o
  if (y !== E.envY) envRow(E, y)
  // 水域（混濁、濃煙、冰層、冰晶暴、濁流）
  let fog = 0
  let smoke = 0
  let ice = 0
  let frz = 0
  let dim = 0
  let top = 0
  let wTop = 0
  let surge = 0
  const R = E.envR
  const wx = col < 0 ? E.wx : E.wxCol
  const w0 = col < 0 ? 0 : col * NZONE
  if (col < 0 && x !== E.wxAt) {
    E.wxAt = x
    for (let k = 0; k < E.nZone; k++) E.wx[k] = zoneWx(E.zones[k], x)
  }
  // 跟 zoneW(z, x, y) 一模一樣（乘的順序也一樣）
  for (let r = 0; r < ENV_ROW * E.nZoneY; r += ENV_ROW) {
    const k = R[r]
    const wk = wx[w0 + k]
    if (wk <= 0) continue
    const w = wk * R[r + 1] * R[r + 2]
    if (w <= 0) continue
    const z = E.zones[k]
    fog += w * z.fog
    frz += w * z.frz
    dim += w * z.dim
    // 火山的濃煙：越低越濃（盆地底下積著一層）
    if (z.smoke > 0) {
      smoke += w * z.smoke * R[r + 3]
      E.cellSmoke += w * z.smoke
      E.cellChim += w * R[r + 4] * R[r + 5] * R[r + 6]
    }
    ice += w * z.ice
    if (w * z.ice > wTop) {
      wTop = w * z.ice
      top = z.top
    }
    if (z.sa > 0) surge += w * z.sa * sst(z.sw, 0, Math.abs(x - z.sx))
  }
  // 熱泉噴完留下的煙、冷泉的冷霧（不用雜訊）先算：什麼都沒有的話這一格是空的（雜訊也不用算）
  let ma = 0
  let mc = 0
  const V = E.envV
  for (let r = 0; r < ENV_VENT * E.nVentY; r += ENV_VENT) {
    const dx = (x - V[r]) / V[r + 1]
    const d2 = dx * dx
    // 離太遠的 exp 剛好是 0，不用算
    if (d2 > 750) continue
    const s = V[r + 2] * Math.exp(-d2) * V[r + 3]
    if (V[r + 4] > 0) ma = Math.max(ma, s)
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
  if (fog <= 0 && smoke <= 0 && ice <= 0 && frz <= 0 && ma <= 0 && mc <= 0 && veil <= 0 && surge <= 0) return o
  // 泥沙一團一團的濃淡：跟著潛水艇那裡的海流飄（以前寫死往左飄，海流往右的地方看起來是反的）
  const n1 = E.zFog.along((x - E.drift) * FOG_F)
  // 泥沙、火山的濃煙、冰晶暴：越濃、離潛水艇越遠擋得越多
  const dens = MURK * ((fog + veil) * (0.6 + 0.8 * n1) + surge * 1.4)
  const soot = SOOT * smoke + MURK * dim
  const snow = MURK * frz
  const dt = dens + soot + snow
  let mz = 0
  let gl = 0
  if (dt > 0) {
    const ddx = x - E.ex
    const ddy = y - E.ey
    const d = Math.sqrt(ddx * ddx + ddy * ddy)
    mz = Math.min(0.985, 1 - Math.exp(-dt * (0.35 + d / 12) * (1 + 0.4 * dt)))
    // 開燈的反光：泥沙（冰晶暴的冰晶也會，跟下大雪開車開遠光燈一樣）被燈照亮，船的四周一團白茫茫（GLARE_V；跟著一團一團的濃淡）。
    // 冰晶的反光主要是一顆一顆亮起來（ice.ts 的 FROST_GLARE），這裡只有淡淡的底
    if (E.glare > 0 && dens + snow > 0) {
      gl = E.glare * GLARE_V * Math.min(1, dens + 0.3 * snow) * Math.exp(-d / GLARE_R) * sst(1.5, 6, d) * (0.55 + 0.9 * n1)
    }
  }
  if (ice > 0) {
    // 冰縫透下來的光：斜斜的、一道一道，邊緣很利（水很清，光不會散開），越深越暗
    const ray = E.zShaft.along((x + 0.45 * (top - y)) * SHAFT_F)
    if (ray > SHAFT_ON) o.shaft = ice * sst(top - 44, top - 6, y) * (SHAFT_V + 0.4 * (ray - SHAFT_ON)) * Math.min(1, (ray - SHAFT_ON) / 0.03)
  }
  const m = Math.min(0.985, 1 - (1 - mz) * (1 - Math.min(0.9, mc)) * (1 - ma))
  o.m = m
  // 自己會亮的只有泥沙、冷泉和熱泉的煙（火山的濃煙是黑的，只變暗）；冰晶暴遠的地方是平平的一片淡白（沒有一團一團的雲，跟濁水不一樣）
  const own = dt > 0 ? (mz * dens) / dt : 0
  const gs = dt > 0 ? (mz * snow) / dt : 0
  const g = Math.min(0.985, 1 - (1 - own) * (1 - Math.min(0.9, mc)) * (1 - ma))
  o.mat = mz >= mc && mz >= ma ? (snow > dens ? MAT.SHAFT : MAT.SILT) : mc >= ma ? MAT.BRINE : MAT.ASH
  // 泥沙的紋路：一樣跟著海流飄（以前用「海流 × 時間」，開進有海流的地方的時候整片紋路一下子捲很快）
  let streak = 0
  if (dens > 0.05) {
    const n2 = E.zStreak.along((x - E.drift) * STREAK_F)
    streak = Math.min(1, dens) * sst(0.58, 0.9, n2) * (0.09 + 0.1 * surge)
  }
  o.v = g * (0.035 + 0.07 * n1) + streak + (g + 0.5 * gs) * haze * (0.9 + 0.8 * Math.min(1, dt)) + WHITEOUT * gs + gl
  // 聲納看到的東西：平常霧只擋 35%；開燈的時候泥沙、冰晶那一份（濃煙不反光，不算）多擋 GLARE_HIDE（被反光蓋掉）
  o.a = Math.min(0.95, 0.35 * m + (E.glare > 0 && dt > 0 ? GLARE_HIDE * E.glare * mz * ((dens + snow) / dt) : 0))
  return o
}

/** 水域 z 左右那一半的權重（zoneW 的前兩個 sst） */
const zoneWx = (z: ZoneNow, x: number): number =>
  x < z.x0 - 15 || x > z.x1 + 15 ? 0 : sst(z.x0 - 15, z.x0 + 15, x) * sst(z.x1 + 15, z.x1 - 15, x)

/** envRow 一個水域、一個熱泉幾個數字 */
const ENV_ROW = 7
const ENV_VENT = 5

/** 一列一列算每一格的霧之前叫一次：每一欄（第 i 欄中心的 x = x0 + (i + 0.5) × 2 個取樣點）在每個水域左右那一半的權重 */
export function envCols(E: EnvFrame, W: number, x0: number, sx: number): void {
  if (E.wxCol.length < W * NZONE) E.wxCol = new Float64Array(W * NZONE)
  for (let i = 0; i < W; i++) {
    const x = x0 + (i * sx + sx / 2) * E.mps
    for (let k = 0; k < E.nZone; k++) E.wxCol[i * NZONE + k] = zoneWx(E.zones[k], x)
  }
}

/**
 * envCell 的一列（高度 y）：只跟高度有關的先算好（一格一格重算的話關卡一格畫面多花好幾毫秒）。
 * 水域 ENV_ROW 個：0 第幾個、1／2 上下那一半的權重、3 濃煙越低越濃、4～6 豎井裡的煙（多濃、從哪裡開始、到哪裡淡掉）；
 * 熱泉留下的煙 ENV_VENT 個：0 噴口的 x、1 多寬、2 多濃、3 越高越淡、4 往上還是往下
 */
function envRow(E: EnvFrame, y: number): void {
  E.envY = y
  E.nZoneY = E.nVentY = 0
  E.zFog.row(y * FOG_F, 61)
  E.zShaft.row(E.t * 0.05, 63)
  E.zStreak.row(y * 0.45, 65)
  const R = E.envR
  for (let k = 0; k < E.nZone; k++) {
    const z = E.zones[k]
    if (y < z.y0 - 10 || y > z.y1 + 10) continue
    const r = ENV_ROW * E.nZoneY++
    R[r] = k
    R[r + 1] = sst(z.y0 - 10, z.y0 + 10, y)
    R[r + 2] = sst(z.y1 + 10, z.y1 - 10, y)
    if (!(z.smoke > 0)) continue
    R[r + 3] = 0.5 + 0.5 * sst(z.y0 + 50, z.y0 + 5, y)
    R[r + 4] = Math.min(0.8, 0.3 + 2 * z.smoke)
    R[r + 5] = sst(z.chim - 14, z.chim + 4, y)
    R[r + 6] = sst(z.chim + 130, z.chim + 40, y)
  }
  const V = E.envV
  for (let k = 0; k < E.nVent; k++) {
    const v = E.vents[k]
    const h = (y - v.y) * v.dir
    const hm = v.h * 0.9
    if (v.smoke <= 0.01 || h < -2 || h > hm) continue
    const hp = Math.max(h, 0)
    const r = ENV_VENT * E.nVentY++
    V[r] = v.x
    V[r + 1] = (1.4 + 0.45 * hp) * (v.w / 1.6)
    V[r + 2] = v.smoke * 0.5
    V[r + 3] = 1 - hp / hm
    V[r + 4] = v.dir
  }
}

/**
 * 是不是聲納看到的東西（霧、碎屑擋不太住：聲波穿得過去，畫面上是聲納的顯示）。
 * 海中斷崖的邊界（CLIFF）也是：只有聲納看得到，濁水裡照樣看得到那條線（濁水跟斷崖常常在一起）
 */
function acoustic(m: number): boolean {
  return m === MAT.RING || m === MAT.WAKE || m === MAT.ECHO || m === MAT.ECHO_HOT || m === MAT.BLIP || m === MAT.BEACON || m === MAT.CLIFF
}

/** acoustic 查表（每個取樣點都要問，查表比較快）：1 = 聲納看到的 */
export const ACOUSTIC = new Uint8Array(64)
for (let m = 0; m < 64; m++) ACOUSTIC[m] = acoustic(m) ? 1 : 0

/** 碎屑：擋住多少（a，0～0.55）、自己多亮（v） */
export interface FloeHit {
  a: number
  v: number
}

/** 碎屑的形狀：到邊緣多遠（裡面是負的；圓角的長方形 + 雜訊把邊弄得不規則） */
function debrisDist(E: EnvFrame, k: number, lx: number, ly: number): number {
  const f = E.floes[k]
  const r = Math.min(f.hx, f.hy) * 0.55
  const qx = Math.abs(lx) - (f.hx - r)
  const qy = Math.abs(ly) - (f.hy - r)
  const ox = Math.max(qx, 0)
  const oy = Math.max(qy, 0)
  const d = Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r
  return d + 2.6 * (E.zFloe[2 * k].at(lx * 0.16, ly * 0.16, 67 + f.seed) - 0.5)
}

/** 碎屑裡面（離邊緣 depth 公尺）擋多少、多亮 */
const debrisA = (thick: number, fa: number): number => (FLOE_A.DEBRIS + FLOE_A.DEBRIS_THICK * thick) * fa
const debrisV = (thick: number, rim: number, fa: number): number => (0.02 + 0.03 * thick + 0.06 * rim) * fa

/**
 * 每一格（中心 xc, yc、中心到角落 half 公尺）先看每塊碎屑：厚薄一格算一次（GPU 版也是）。
 * 整格都在外面、或整格都在裡面（離邊緣超過亮邊的寬度）的，取樣點就不用一個一個算（floeAt 直接用）。
 * 判斷用斜率的上限：形狀（距離 + 雜訊）每公尺最多變 2，所以中心離邊緣夠遠的話整格都一樣，算出來跟一個一個算完全相同
 * 記在 C 的第 cell 格；回傳這一格碰不碰得到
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
    const d = debrisDist(E, k, lx, ly)
    if (d > 2 * half) continue
    const thick = sst(0.2, 0.8, E.zFloe[2 * k + 1].at(lx * 0.07, ly * 0.07, 71 + f.seed))
    C.thick[at] = thick
    any = true
    C.mode[at] = 1
    if (d < -0.7 - 2 * half) {
      C.mode[at] = 2
      C.a[at] = debrisA(thick, f.fa)
      C.v[at] = debrisV(thick, 0, f.fa)
    }
  }
  return any
}

/**
 * 取樣點 (x, y) 前面的碎屑（暗暗的一團），畫在所有東西前面。重疊的時候留擋得比較多的那一塊。
 * 它所在的格子要先用 floeCell 記在 C 的第 cell 格
 */
export function floeAt(E: EnvFrame, x: number, y: number, C: FloeCells, cell: number, o: FloeHit): FloeHit {
  o.a = 0
  o.v = 0
  for (let k = 0; k < E.nFloe; k++) {
    const at = cell * NFLOE + k
    const mode = C.mode[at]
    if (mode === 0) continue
    const f = E.floes[k]
    if (mode === 2) {
      if (C.a[at] > o.a) {
        o.a = C.a[at]
        o.v = C.v[at]
      }
      continue
    }
    const lx = x - f.x
    const ly = y - f.y
    if (Math.abs(lx) > f.hx + 3 || Math.abs(ly) > f.hy + 3) continue
    const d = debrisDist(E, k, lx, ly)
    if (d > 0) continue
    const a = debrisA(C.thick[at], f.fa)
    if (a > o.a) {
      o.a = a
      o.v = debrisV(C.thick[at], -d < 0.7 ? 1 + d / 0.7 : 0, f.fa)
    }
  }
  return o
}

/** 疊在海水上的東西：v 多亮、mat 什麼（0 = 沒有） */
export interface Spot {
  v: number
  mat: number
}

/** 噴發柱底下燒紅的那一段多高（公尺，乘火山的 s^0.6） */
export const JET_CORE = 15

/**
 * 取樣點 (x, y)（海水）上的熱水柱（冷泉是往下流的冷鹵水）、火山噴發柱底下燒紅的那一段：往上（往下）沖的亂流（雜訊沿著流的方向捲），
 * 越遠越寬、左右擺，最後一半慢慢淡掉（不要有一條平平的頂）。快要噴的在噴口附近微微晃（警告）。
 * 大小（噴多高、多寬）每個都不一樣。座標都相對噴口算（float 才夠準）
 */
export function jetAt(E: EnvFrame, x: number, y: number, o: Spot): Spot {
  if (y !== E.jetY) jetRow(E, y)
  o.v = 0
  o.mat = 0
  let best = 0
  const J = E.jetR
  for (let r = 0; r < JET_ROW * E.nJet; r += JET_ROW) {
    const dx = x - J[r] - J[r + 1]
    const w = J[r + 2]
    const ad = Math.abs(dx)
    if (ad > w) continue
    const core = 1 - ad / w
    const k = J[r + 3]
    let val = 0
    if (k < NVENT) {
      const n = E.zVent[k].along(dx * 0.8)
      if (J[r + 4] > 0) val = J[r + 4] * core * Math.sqrt(core) * J[r + 5] * (0.3 + 0.9 * n) * 0.9
      if (J[r + 6] > 0) val += J[r + 6] * core * J[r + 7] * (0.25 + 0.6 * n) * 0.35
    } else {
      const n = E.zVolc[k - NVENT].along(dx * 0.45 / J[r + 5])
      val = J[r + 4] * core * Math.sqrt(core) * J[r + 6] * J[r + 6] * (0.35 + 1.1 * n) * 1.5
    }
    o.v += val
    if (val > best) {
      best = val
      o.mat = J[r + 8]
    }
  }
  return o
}

/** jetRow 一個噴口幾個數字 */
const JET_ROW = 9

/**
 * jetAt 的一列（高度 y）：噴到這一列的熱泉、火山，只跟高度有關的先算好（一列有幾百個取樣點，每一個都重算的話一格多花十幾毫秒）。
 * 每個噴口 JET_ROW 個：0 噴口的 x、1 左右擺多少、2 半寬、3 第幾個（NVENT 以上是火山）、4 噴多強、
 * 5 熱泉：快到頂淡掉多少；火山：√大小、6 熱泉：快要噴的晃動多強；火山：離燒紅的那一段的頂還有幾成、7 晃動越高越小、8 材質
 */
function jetRow(E: EnvFrame, y: number): void {
  E.jetY = y
  E.nJet = 0
  const J = E.jetR
  const t = E.t
  for (let k = 0; k < E.nVent; k++) {
    const v = E.vents[k]
    if (v.a <= 0 && v.pre <= 0) continue
    const h = (y - v.y) * v.dir
    if (h < -0.3 || h > v.h) continue
    const hp = Math.max(h, 0)
    const r = JET_ROW * E.nJet++
    J[r] = v.x
    J[r + 1] = ventSway(v, hp, t)
    J[r + 2] = ventHalfW(v, hp)
    J[r + 3] = k
    J[r + 4] = v.a
    J[r + 5] = sst(0, 0.5, 1 - hp / v.h)
    J[r + 6] = v.pre
    J[r + 7] = hp < 8 ? 1 - hp / 8 : 0
    J[r + 8] = v.dir > 0 ? MAT.STEAM : MAT.BRINE
    E.zVent[k].row((h - t * 8) * 0.3, 77 + v.seed)
  }
  for (let k = 0; k < E.nVolc; k++) {
    const c = E.volcs[k]
    if (c.erupt <= 0) continue
    const h = y - c.y
    if (h < -1 || h > c.H || h > JET_CORE * c.s6) continue
    const hp = Math.max(h, 0)
    // 只有底下燒紅的那一段（熔岩碎屑、火紅的氣體往上噴，越高越冷越暗）；上面一球一球翻滾的黑煙是 smoke.ts，疊在這上面
    const up = 1 - hp / (JET_CORE * c.s6)
    if (up <= 0) continue
    const r = JET_ROW * E.nJet++
    J[r] = c.x
    J[r + 1] = plumeSway(c, hp, t)
    J[r + 2] = plumeHalfW(c, hp)
    J[r + 3] = NVENT + k
    J[r + 4] = c.erupt
    J[r + 5] = Math.sqrt(c.s)
    J[r + 6] = up
    J[r + 8] = MAT.EMBER
    E.zVolc[k].row((h - t * 9) * 0.22, 79 + c.seed)
  }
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

/** 信標記下來的那一下：一圈亮的往外衝幾秒、衝多遠；記過很久了（秒） */
export const MARK_T = 1.4
export const MARK_R = 34
const AGE_OLD = 99
/**
 * 信標：從地板立起來的桿子、頂上一閃一閃的燈、一圈一圈往外的訊號，加上虛線的圓（潛水艇的中間開進這一圈就算到了）。
 * 沿路的紀錄點記過以後：一圈亮的往外衝，然後訊號、圓圈都沒了，剩一盞不閃的燈（看得出來這一座記過了）。
 * 終點據點的那一盞在桅杆頂上，一直閃。信標是聲納也看得到的東西（霧擋不住）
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
  const age = E.bAge
  const bl = age < 0 ? blink(t, 1.4, 0.3) : 0.3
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
  if (age >= MARK_T) return o
  const ph = age < 0 ? mod(t / 2.8, 1) : age / MARK_T
  const R = 2 + (age < 0 ? 26 : MARK_R) * ph
  if (Math.abs(d - R) < (age < 0 ? 0.45 : 1) + 0.6 * mps) {
    const pv = (age < 0 ? 0.45 : 1.1) * (1 - ph)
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
    const gv = age < 0 ? 0.26 : 1 - ph
    if ((age >= 0 || mod(ang * (12 / (2 * Math.PI)) + t * 0.05, 1) < 0.55) && o.v < gv) {
      o.v = gv
      o.mat = MAT.BEACON
    }
  }
  return o
}

/** 畫面上的一個打撈箱：箱子中心、燈閃的先後（frameEnv 填） */
export interface CrateNow {
  x: number
  y: number
  seed: number
}

/** 打撈箱：燈的光暈到箱子中心上面多高（公尺）、箱子一半多寬、多高、燈在箱子中心上面多高（光暈的半徑 = R − LAMP） */
export const CRATE_R = 5
export const CRATE_W = 1.5
export const CRATE_H = 0.9
export const CRATE_LAMP = 2.1

/**
 * 第 k 個打撈箱（loot.ts）在 (x, y) 的樣子（GLSL 照抄）：一個箱子（邊框、斜的加強條）、頂上一根桿子、
 * 一閃一閃的燈和光暈（MAT.LOOT）。細線至少半個取樣點寬（照 mps），密度低的時候也看得到
 */
export function crateAt(E: EnvFrame, k: number, x: number, y: number, o: Spot): Spot {
  o.v = 0
  o.mat = 0
  const n = E.crates[k]
  const dx = x - n.x
  const dy = y - n.y
  const hr = CRATE_R - CRATE_LAMP
  if (Math.abs(dx) > hr || dy > CRATE_R || dy < -CRATE_H) return o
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
  const bl = blink(E.t, 1.8, 0.25, n.seed)
  const ly = dy - CRATE_LAMP
  const d = Math.sqrt(dx * dx + ly * ly)
  if (d < 0.3 + 0.4 * E.mps) {
    o.v = 0.3 + 0.9 * bl
    o.mat = MAT.LOOT
    return o
  }
  if (ax < Math.max(0.06, 0.5 * E.mps) && dy > 0 && dy < CRATE_LAMP) {
    o.v = 0.35
    o.mat = MAT.HULL
    return o
  }
  if (d < hr) {
    const q = 1 - d / hr
    o.v = 0.5 * bl * q * q
    o.mat = MAT.LOOT
  }
  return o
}

/** 打撈箱的燈照亮旁邊的岩石：照多遠、照進表面多深（公尺）、平常多亮、閃的那一下再加多少、側面照到多少 */
export const CRATE_LIT = 11
export const CRATE_SKIN = 1.2
export const CRATE_DIM = 0.45
export const CRATE_FLASH = 0.35
export const CRATE_SIDE = 0.35

/**
 * 打撈箱的燈照到的岩石多亮（GLSL 照抄）：(x, y) 在岩石裡，ds 是離表面多遠（負的），(nx, ny) 是往外的法向量，
 * ca、cb 是地形格（顆粒用）。自動聲納五秒才掃一次，船又開得快：沒有它的話，箱子底下的地板大半的時間是黑的，
 * 看起來還是浮在水裡。背對著燈的那一面照不到：隔壁洞的岩壁才不會跟著亮，凸出來的石頭也不會整顆亮成一團
 */
export function crateLit(E: EnvFrame, x: number, y: number, ds: number, nx: number, ny: number, ca: number, cb: number): number {
  let best = 0
  for (let k = 0; k < E.nCrate; k++) {
    const n = E.crates[k]
    const dx = n.x - x
    const dy = n.y + CRATE_LAMP - y
    const d2 = dx * dx + dy * dy
    if (d2 >= CRATE_LIT * CRATE_LIT) continue
    const q = 1 - d2 / (CRATE_LIT * CRATE_LIT)
    const face = CRATE_SIDE + ((1 - CRATE_SIDE) * (nx * dx + ny * dy)) / Math.max(0.1, Math.sqrt(d2))
    best = Math.max(best, (CRATE_DIM + CRATE_FLASH * blink(E.t, 1.8, 0.25, n.seed)) * q * q * face)
  }
  if (best <= 0) return 0
  return best * (1 + ds / CRATE_SKIN) * (0.5 + (hashInt(ca, cb, 29) >>> 22) / 1023)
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
