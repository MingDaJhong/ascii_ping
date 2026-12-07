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
 * 對潛水艇的影響（hazardAt）在 world.ts 每一步算：熱泉、噴發柱往上推（冷泉往下）、亂流左右甩、噴發的衝擊波一圈往外推、
 * 火山灰和濁流裡推不動（阻力）、海流帶著走、冷的地方螺旋槳結冰、熱的地方化冰
 *
 * 改這裡的公式要一起改 platform/gpu/glsl.ts 的 ENV（?debug 按 K 跟 CPU 版比）
 */
import { MAT } from '../grid'
import { fbm1, hash2, vnoise1, VNoise } from '../noise'
import { blink } from '../sub'
import { BODY_MID, CHATTER, FLOE_PAR, GEYSER, GOAL_R, type LevelPlan, PULSE, type Vent, type Volcano, type Zone } from './plan'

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
  const h = (k: number): number => hash2(n, k, sd * 13 + 7)
  let skip: number
  if (v.kind === CHATTER) {
    skip = 0.3
    o.warn = 0.3 + 0.4 * h(1)
    o.dur = 0.4 + 0.9 * h(2)
    o.I = 0.35 + 0.45 * h(3)
  } else if (v.kind === GEYSER) {
    skip = 0.45
    o.warn = 1.2 + 1.5 * h(1)
    o.dur = 3 + 3 * h(2)
    o.I = 1.0 + 0.5 * h(3)
  } else {
    skip = 0.12
    o.warn = 0.8 + 1.2 * h(1)
    o.dur = 1.6 + 2.4 * h(2)
    o.I = 0.6 + 0.5 * h(3)
  }
  o.on = h(0) >= skip
  // 一輪裡一定放得下：警告 + 噴 + 安靜的空檔（噴太久的話縮短）
  o.dur = Math.min(o.dur, Math.max(0.3, v.period - o.warn - QUIET_V))
  o.start = h(4) * Math.max(0, v.period - o.warn - o.dur - QUIET_V)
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
/** 噴發柱多高（大小 1 的火山）、推潛水艇多強、衝擊波多強；熔岩碎塊幾顆 */
export const PLUME_H = 42
export const VOLC_ACC = 18
export const SHOCK_ACC = 70
export const EMBERS = 56
/** 每一格最後至少安靜多久（秒） */
export const QUIET_C = 3.5
/** 火山的時間軸（volcU）最多快慢多少 */
const WARP = 0.35
/** 噴發的種類：沒有、只有地震（虛驚一場）、突然的爆發、很久的噴發、連著兩次 */
export const NONE = 0
export const TREMOR = 1
export const BURST = 2
export const LONG = 3
export const DOUBLE = 4
/** 衝擊波從火山口往外跑多久（秒）、多快（大小 1 的火山，公尺／秒） */
export const SHOCK_T = 1.6
export const SHOCK_V = 28

export interface VolcNow {
  x: number
  y: number
  /** 噴多強（0～1.5）、快要噴了（地震，0～1） */
  erupt: number
  warn: number
  /** 火山口的熔岩多亮 */
  glow: number
  /** 這一次（或上一次）噴發開始以後幾秒、哪一格（熔岩碎塊的亂數用）、噴多久、多強、哪一種 */
  te: number
  cycle: number
  D: number
  I: number
  type: number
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
  x: 0, y: 0, erupt: 0, warn: 0, glow: 0, te: 0, cycle: 0, D: 0, I: 0, type: 0, ashD: 0, ashR: 0, rise: 0, H: 0, shR: 0, sh: 0, s: 1, s6: 1, s7: 1,
  seed: 0,
})

interface CEv {
  type: number
  start: number
  warn: number
  dur: number
  I: number
  b1: number
  gap: number
}
const cev: CEv = { type: 0, start: 0, warn: 0, dur: 0, I: 0, b1: 0, gap: 0 }

/** 火山第 n 格的事件 */
function volcEvent(c: Volcano, n: number, o: CEv): CEv {
  const h = (k: number): number => hash2(n, k, c.seed * 17 + 3)
  const r = h(0)
  o.b1 = 0
  o.gap = 0
  if (r < 0.08) {
    o.type = NONE
    o.warn = 0
    o.dur = 0
    o.I = 0
  } else if (r < 0.2) {
    o.type = TREMOR
    o.warn = 2 + 2 * h(1)
    o.dur = 0
    o.I = 0
  } else if (r < 0.48) {
    o.type = BURST
    o.warn = 0.6 + 1.0 * h(1)
    o.dur = 1.6 + 1.6 * h(2)
    o.I = 1.15 + 0.35 * h(3)
  } else if (r < 0.74) {
    o.type = LONG
    o.warn = 2 + 2 * h(1)
    o.dur = 8 + 6 * h(2)
    o.I = 0.75 + 0.3 * h(3)
  } else {
    o.type = DOUBLE
    o.warn = 1 + 1.5 * h(1)
    o.b1 = 1.5 + 1.0 * h(2)
    o.gap = 1.2 + 1.3 * h(5)
    o.dur = o.b1 + o.gap + 1.5 + 1.5 * h(6)
    o.I = 1.0 + 0.3 * h(3)
  }
  // 安靜的空檔照「拉長、壓短過的時間」算：真的時間最快快 WARP 倍，所以多留一點，真的時間還是至少 QUIET_C 秒。
  // 一輪裡一定放得下：警告 + 噴 + 安靜的空檔（噴很久的那種太長的話縮短）
  const quiet = QUIET_C * (1 + WARP)
  o.dur = Math.min(o.dur, Math.max(1, c.period - o.warn - quiet))
  o.start = h(4) * Math.max(0, c.period - o.warn - o.dur - quiet)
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
  // 斜率最多 0.3 × 3.75 / 3.4 ≈ 0.33 < WARP（vnoise1 的斜率最多 3.75）
  return t + c.phase + 0.3 * c.period * vnoise1(t / (3.4 * c.period), c.seed + 17)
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
  o.erupt = eruptShape(c, te, ev)
  shockOf(ev, te, o)
  const D = ev.dur
  o.glow = 0.25 + 0.55 * o.warn + 1.0 * o.erupt + (te >= D && te < 1e3 ? 0.45 * Math.exp(-(te - D) / 4) : 0)
  const big = o.s7
  o.ashD = te >= 1e3 ? 0 : te < D ? Math.min(1, te / 2) * (ev.type === LONG ? 1.15 : 1) : Math.exp(-(te - D) / 7)
  o.ashR = (7 + 2.2 * Math.min(te, 16)) * big
  o.rise = Math.min(te * 3.2, 26) * big
  o.H = PLUME_H * c.s * (0.7 + 0.3 * Math.min(ev.I, 1.4))
  return o
}

/** 噴發柱第 hp 公尺的半寬、左右擺多少 */
export function plumeHalfW(c: VolcNow, hp: number): number {
  return (1.6 + 0.42 * hp) * c.s7
}

export function plumeSway(c: VolcNow, hp: number, t: number): number {
  return Math.sin(hp * 0.11 - t * 0.7 + c.seed) * 0.12 * hp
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
export const SURGE_V = 6

export function surgeNow(z: Zone, t: number, o: SurgeNow): SurgeNow {
  o.a = 0
  o.x = 0
  o.w = 20
  o.dir = z.fx !== 0 ? Math.sign(z.fx) : hash2(z.seed, 1, 977) < 0.5 ? -1 : 1
  if (z.surge <= 0) return o
  const h = (n: number, k: number): number => hash2(n, k, z.seed * 31 + 5)
  const span = z.x1 - z.x0 + 80
  const v = 7 + 4 * h(0, 9)
  const travel = span / v
  const P = Math.max(z.surge, travel + 8)
  const u = t + P * h(0, 8)
  const n = Math.floor(u / P)
  const tau = u - n * P
  if (h(n, 0) < 0.35) return o
  const start = h(n, 1) * (P - travel - 4)
  const k = tau - start
  if (k < 0 || k > travel) return o
  o.x = o.dir > 0 ? z.x0 - 40 + v * k : z.x1 + 40 - v * k
  o.w = 18 + 14 * h(n, 4)
  o.a = (0.8 + 0.6 * h(n, 3)) * ramp(k / 2) * ramp((travel - k) / 2)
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
 * turb 亂流多強（0～1，儀表、晃動用）
 */
export interface Haz {
  ax: number
  ay: number
  ux: number
  uy: number
  drag: number
  cold: number
  heat: number
  shock: number
  turb: number
}

export const newHaz = (): Haz => ({ ax: 0, ay: 0, ux: 0, uy: 0, drag: 0, cold: 0, heat: 0, shock: 0, turb: 0 })

const vTmp = newVentNow()
const cTmp = newVolcNow()
const sTmp: SurgeNow = { x: 0, w: 20, a: 0, dir: 1 }
/**
 * 潛水艇身上檢查的幾個點（局部座標：船身每 4 公尺一個、指揮塔）；每一點被噴到最多算 PT_W
 * （點要夠密：細的熱水柱才不會剛好從兩點中間穿過去、推不到）
 */
const PTS: [number, number][] = [[-14, 0], [-10, 0], [-6, 0], [-2, 0], [2, 0], [6, 0], [10, 0], [14, 0], [1.5, 6.5]]
const PT_W = 0.55

/** 亂流：-1～1，一秒變好幾次（雜訊，不是亂數） */
const turbN = (t: number, seed: number): number => vnoise1(t * 3.1, seed)

/**
 * 潛水艇（原點 x, y、速度 vx, vy）在時間 t 受到的環境影響，寫進 o。
 * 熱泉、噴發柱推的力照「被噴到幾個點」算，越接近上限速度推得越小：在噴的正中間按著反方向還是會被慢慢推走，
 * 但不會快到穿牆。衝擊波很短（零點幾秒），一下把潛水艇推開幾公尺
 */
export function hazardAt(plan: LevelPlan, x: number, y: number, _vx: number, vy: number, t: number, o: Haz): Haz {
  o.ax = o.ay = o.ux = o.uy = o.drag = o.cold = o.heat = o.shock = o.turb = 0
  for (const v of plan.vents) {
    if (Math.abs(v.x - x) > 25 + v.h * 0.4) continue
    const lo = v.dir > 0 ? v.y - 15 : v.y - v.h - 15
    const hi = v.dir > 0 ? v.y + v.h + 10 : v.y + 10
    if (y < lo || y > hi) continue
    const s = ventNow(v, t, vTmp)
    if (v.dir > 0 && s.smoke > 0 && Math.abs(v.x - x) < 14) o.heat += 0.1 * s.smoke
    if (s.a <= 0) continue
    let k = 0
    for (const [u, w] of PTS) {
      const h = (y + w - v.y) * v.dir
      if (h < 0 || h > v.h) continue
      const wd = (2.5 + 0.3 * h) * (v.w / 1.6)
      const dx = Math.abs(x + u - v.x)
      if (dx < wd) k += PT_W * (1 - dx / wd) * Math.sqrt(1 - h / v.h)
    }
    k = Math.min(1, k)
    if (k <= 0) continue
    const push = v.power * s.a * k
    const vmax = 3.5 + v.h * 0.1
    o.ay += v.dir * push * Math.max(0, 1 - (vy * v.dir) / vmax)
    o.ax += push * 0.6 * turbN(t, v.seed)
    o.turb = Math.max(o.turb, Math.min(1, s.a * k))
    if (v.dir > 0) o.heat += 0.6 * s.a * k
    else o.cold += 0.45 * s.a * k
  }
  for (const c of plan.volcanoes) {
    if (Math.abs(c.x - x) > 40 + 60 * c.s) continue
    const s = volcNow(c, t, cTmp)
    if (s.erupt > 0) {
      let k = 0
      for (const [u, w] of PTS) {
        const h = y + w - c.y
        if (h < 0 || h > s.H) continue
        const wd = (3.5 + 0.45 * h) * s.s7
        const dx = Math.abs(x + u - c.x)
        if (dx < wd) k += PT_W * (1 - dx / wd) * (1 - h / s.H)
      }
      k = Math.min(1, k)
      if (k > 0) {
        const push = VOLC_ACC * Math.sqrt(c.s) * s.erupt * k
        o.ay += push * Math.max(0, 1 - vy / (5 + 2 * c.s))
        o.ax += push * 0.7 * turbN(t * 1.3, c.seed)
        o.ay += push * 0.3 * turbN(t * 1.7, c.seed + 5)
        o.drag += 0.8 * s.erupt * k
        o.heat += s.erupt * k
        o.turb = Math.max(o.turb, Math.min(1, s.erupt * k))
      }
    }
    // 火山灰很濃的地方推不動
    if (s.ashD > 0.05) {
      const dx = x - c.x
      const dy = y + BODY_MID - (c.y + s.rise)
      o.drag += 0.9 * s.ashD * Math.exp(-(dx * dx + dy * dy * 1.8) / (s.ashR * s.ashR))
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
        o.turb = Math.max(o.turb, Math.min(1, s.sh * f))
      }
    }
  }
  const yc = y + BODY_MID
  for (const z of plan.zones) {
    const w = zoneW(z, x, yc)
    if (w <= 0) continue
    o.cold += w * z.cold
    if (z.fx !== 0 || z.fy !== 0) {
      // 海流忽大忽小（偶爾一陣很強的）
      const g = Math.max(0.2, 1 + z.gust * fbm1(t / 6 + z.seed, 2, z.seed + 41))
      o.ux += w * z.fx * g
      o.uy += w * z.fy * g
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

/** 畫面晃多少（公尺）：附近的火山快要噴、正在噴、衝擊波經過。小小的就好（提示用；晃太大會頭暈），最多 0.35 */
export function shakeAt(plan: LevelPlan, x: number, t: number): number {
  let a = 0
  for (const c of plan.volcanoes) {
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
export const NVOLC = 3
export const NZONE = 6
export const NFLOE = 6
export const NVEIL = 4
/** 霧、光束、泥沙紋路的雜訊多密（每公尺） */
export const FOG_F = 0.07
export const SHAFT_F = 0.09
export const STREAK_F = 0.2

export interface ZoneNow {
  x0: number
  x1: number
  y0: number
  y1: number
  fog: number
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
  /** 潛水艇（船身中間）在哪裡：混濁的水裡離它越遠越看不到；那裡的水往哪邊流（泥沙的紋路跟著飄） */
  ex = 0
  ey = 0
  flow = 0
  nVent = 0
  readonly vents: VentNow[] = Array.from({ length: NVENT }, newVentNow)
  nVolc = 0
  readonly volcs: VolcNow[] = Array.from({ length: NVOLC }, newVolcNow)
  nZone = 0
  readonly zones: ZoneNow[] = Array.from({ length: NZONE }, () => ({ x0: 0, x1: 0, y0: 0, y1: 0, fog: 0, ice: 0, top: 0, cold: 0, sx: 0, sw: 20, sa: 0 }))
  nFloe = 0
  readonly floes: FloeNow[] = Array.from({ length: NFLOE }, () => ({ x: 0, y: 0, hx: 0, hy: 0, seed: 0, kind: 0, fa: 1 }))
  nVeil = 0
  readonly veils: VeilNow[] = Array.from({ length: NVEIL }, () => ({ x: 0, y: 0, rx: 1, ry: 1, d: 0 }))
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
  readonly zLava = new VNoise()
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
  constructor(readonly cells: number) {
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
 * plan 是 null（自由探索）就全部清掉
 */
export function frameEnv(
  plan: LevelPlan | null, t: number, camX: number, camY: number, x0: number, x1: number, yb: number, yt: number, mps: number,
  ex: number, ey: number, E: EnvFrame,
): EnvFrame {
  E.t = t
  E.mps = mps
  E.ex = ex
  E.ey = ey
  E.flow = 0
  E.nVent = E.nVolc = E.nZone = E.nFloe = E.nVeil = 0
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
    if (c.floor - R > yt || c.y + PLUME_H * c.s * 1.2 + 40 < yb) continue
    nc = nearest(nearC, nearCD, nc, i, (c.x - ex) * (c.x - ex) + (c.y - ey) * (c.y - ey))
  }
  for (let k = 0; k < nc; k++) volcNow(plan.volcanoes[nearC[k]], t, E.volcs[E.nVolc++])
  let fw = 0
  for (const z of plan.zones) {
    // 潛水艇那裡的水往哪邊流（泥沙的紋路照這個飄；沒有在任何水域就是 0）
    const w = zoneW(z, ex, ey)
    if (w > 0) {
      E.flow += w * z.fx
      fw += w
    }
    if (E.nZone >= NZONE || z.x1 < x0 - 20 || z.x0 > x1 + 20 || z.y1 < yb - 20 || z.y0 > yt + 20) continue
    if (z.fog <= 0 && z.ice <= 0 && z.cold <= 0 && z.surge <= 0) continue
    const o = E.zones[E.nZone++]
    o.x0 = z.x0
    o.x1 = z.x1
    o.y0 = z.y0
    o.y1 = z.y1
    o.fog = z.fog
    o.ice = z.ice
    o.top = z.top
    o.cold = z.cold
    const s = surgeNow(z, t, zTmp)
    o.sx = s.x
    o.sw = s.w
    o.sa = s.a
  }
  if (fw > 1) E.flow /= fw
  for (const f of plan.floes) {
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
  for (const v of plan.veils) {
    if (E.nVeil >= NVEIL || v.x + 2 * v.rx < x0 || v.x - 2 * v.rx > x1 || v.y - 2 * v.ry > yt || v.y + 2 * v.ry < yb) continue
    const o = E.veils[E.nVeil++]
    o.x = v.x
    o.y = v.y
    o.rx = v.rx
    o.ry = v.ry
    o.d = v.d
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

/** 每一格的環境：霧多濃（m，0～0.985）、霧自己多亮（v）、什麼顏色（mat）、冰縫透下來的光（shaft，只加在海水上） */
export interface EnvCell {
  m: number
  v: number
  mat: number
  shaft: number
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
  if (!E.on) return o
  // 水域（混濁、冰層、冷、濁流）
  let fog = 0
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
      if (q < 12) ash = Math.max(ash, c.ashD * 0.8 * Math.exp(-q))
    }
    if (c.sh > 0) {
      // 衝擊波：一圈揚起來的泥沙往外跑
      const ey = y - c.y
      const q = (Math.sqrt(dx * dx + ey * ey) - c.shR) / 2.2
      if (q * q < 9) ring = Math.max(ring, c.sh * 0.7 * Math.exp(-q * q))
    }
  }
  if (fog <= 0 && ice <= 0 && cold <= 0 && ma <= 0 && mc <= 0 && veil <= 0 && surge <= 0 && ash <= 0 && ring <= 0) return o
  const n1 = E.zFog.at(x * FOG_F + E.t * 0.05, y * FOG_F, 61)
  // 泥沙：越濃、離潛水艇越遠擋得越多
  const dens = (fog + veil) * (0.6 + 0.8 * n1) + surge * 1.4
  let mz = 0
  if (dens > 0) {
    const ddx = x - E.ex
    const ddy = y - E.ey
    const d = Math.sqrt(ddx * ddx + ddy * ddy)
    mz = Math.min(0.985, 1 - Math.exp(-dens * (0.35 + d / 12) * (1 + 0.4 * dens)))
  }
  let mi = 0
  if (ice > 0 || cold > 0 || mc > 0) {
    mi = (ice * 0.3 * sst(top - 26, top - 6, y) + cold * 0.18) * (0.5 + n1) + mc
    if (ice > 0) {
      const ray = E.zShaft.at((x + 0.45 * (top - y)) * SHAFT_F, E.t * 0.05, 63)
      o.shaft = ice * sst(top - 46, top - 3, y) * ray * ray * ray * 0.55
    }
  }
  let lava = 0
  ma = Math.max(ma, ash * (0.5 + n1), ring * (0.6 + 0.6 * n1))
  // 熔岩把火山灰照紅（沒有火山灰的話照不到：glow = ma × lava，不用算）
  if (ma > 0) {
    for (let k = 0; k < E.nVolc; k++) {
      const c = E.volcs[k]
      const dx = x - c.x
      const dy = y - c.y
      lava += c.glow * 0.45 * Math.exp(-Math.sqrt(dx * dx + dy * dy) / (14 * c.s6))
    }
  }
  const m = Math.min(0.985, 1 - (1 - mz) * (1 - Math.min(0.9, mi)) * (1 - Math.min(0.95, ma)))
  o.m = m
  o.mat = mz >= mi && mz >= ma ? MAT.SILT : mi >= ma ? (mc > mi * 0.5 ? MAT.BRINE : MAT.ICE_FG) : MAT.ASH
  // 泥沙的紋路：跟著潛水艇那裡的海流飄
  let streak = 0
  if (dens > 0.05) {
    const n2 = E.zStreak.at((x - E.flow * E.t) * STREAK_F, y * 0.45, 65)
    streak = Math.min(1, dens) * sst(0.58, 0.9, n2) * (0.09 + 0.1 * surge)
  }
  const grain = m * (0.035 + 0.07 * n1) + streak
  const lit = m * haze * (0.9 + 0.8 * Math.min(1, dens))
  const glow = ma * lava * 0.9
  o.v = grain + lit + glow
  if (glow > 0.03 && glow > grain + lit) o.mat = MAT.EMBER
  return o
}

/** 是不是聲納看到的東西（霧、浮冰擋不太住：聲波穿得過去，畫面上是聲納的顯示） */
export function acoustic(m: number): boolean {
  return m === MAT.RING || m === MAT.WAKE || m === MAT.ECHO || m === MAT.ECHO_HOT || m === MAT.BLIP || m === MAT.BEACON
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
  return kind === 0 ? Math.max(0.62 + 0.33 * thick, rim * 0.9) * fa : (0.45 + 0.4 * thick) * fa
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
    const n = E.zVolc[k].at(dx * 0.45 / Math.sqrt(c.s), (h - t * 6) * 0.22, 79 + c.seed)
    const val = c.erupt * core * Math.sqrt(core) * sst(0, 0.6, 1 - hp / c.H) * (0.25 + 0.85 * n) * 0.8
    o.v += val
    if (val > best) {
      best = val
      o.mat = hp < 10 * c.s ? MAT.EMBER : MAT.ASH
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
  const vy = (8 + 10 * hy) * Math.sqrt(c.s) * (0.8 + 0.2 * c.I)
  o.x = c.x + vx * tau
  o.y = c.y + 0.5 + vy * tau - 3.4 * tau * tau
  o.v = 1.25 - (0.3 * tau) / Math.sqrt(c.s)
  return true
}
