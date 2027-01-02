/**
 * 主動聲納：從船頭的聲納罩發出一個脈衝（ping），波前是一個往外擴大的圓。
 *
 * - 波前的速度不是真的音速（水裡約 1500 m/s，一眨眼就過去了），而是 SPEED：慢到看得出一圈波往外推
 * - 聲波會被岩石擋住：發出的那一刻，從原點往 BINS 個方向各走一次（terrain.march），記下最先碰到岩石有多遠（hit）。
 *   比 hit 還遠的地方在「聲影」裡：波前只剩一點點，岩壁也不會有回波。所以岩石後面是一個缺口
 * - 回波：波前掃過岩壁表面的那一刻，把「什麼時候、多強」寫進地形的回波記憶（terrain.ts 的 echoT、echoA），
 *   畫面每一格再照經過的時間算亮度（echoDecay：先亮一下，再慢慢褪掉）。所以畫面上看到的是聲納「記得」的樣子，
 *   潛水艇開走了，回波還留在原地慢慢變暗，跟真的聲納螢幕一樣
 * - 回波多亮：正對著聲納的岩壁比斜的亮（法向量），越遠越暗；礦石（關卡的礦脈區）吸收聲波：
 *   回波只有一半（ORE_ECHO），而且消散得非常快（ORE_FADE：閃一下就沒了）
 */
import { CHUNK, CHUNK_M, FLAT, SKIN, STRIDE, TEX, CHUNK_H, TMAT, Y0, type Terrain } from './terrain'

/**
 * 波前的速度（公尺／秒，畫面上看得到的速度）。潛水艇全速大約 13 m/s：波前太慢的話，
 * 前面的岩壁要等很久才亮，潛水艇都快開到了；40 大約 1.4 秒傳到 1× 畫面的右邊、3.8 秒傳到 RANGE
 */
export const SPEED = 40
/** 最遠傳多遠（公尺） */
export const RANGE = 150
/** 聲影用幾個方向 */
export const BINS = 2048
/** 一個 ping 的波前活多久（秒）：傳到 RANGE，再多留一下給海雪、魚的回波 */
export const LIFE = RANGE / SPEED + 1.5
/** 聲影裡的波前剩多少 */
export const SHADOW = 0.1
/** 回波記憶最多記幾秒（echoDecay 到這時候已經不到千分之五，畫不出任何字）、最多記幾個 ping（一直狂按的話只留最新的） */
export const ECHO_KEEP = 20
export const ECHO_PINGS = 16
/** 越遠越暗：回波強度乘 exp(-r / ATTEN) */
export const ATTEN = 230
/** 礦石吸收聲波：回波是一般岩石的幾倍。GPU 版（platform/gpu/）用同一個 */
export const ORE_ECHO = 0.5
/**
 * 礦石的回波消散得快幾倍：褪色的時間乘這個（echoDecay(age × ORE_FADE)）。一般的岩壁先閃 0.2 秒、1～2 秒褪掉、
 * 殘影留 5 秒左右；礦石只閃一下，半秒多就幾乎看不到，一秒就沒了：波前掃過的那一瞬間看得到，之後馬上忘掉，
 * 不能靠聲納記住岩壁在哪裡。光是強度減半看不出來（畫面把亮度換成字的時候取 0.55 次方，一半只暗兩成左右）
 */
export const ORE_FADE = 8

export class Ping {
  /** 每個方向最先碰到岩石的距離（Infinity = 沒碰到） */
  readonly hit = new Float32Array(BINS)
  /** 每個方向最先碰到的是不是礦石（1 = 是：小聲納螢幕上的回波很快就消失） */
  readonly ore = new Uint8Array(BINS)
  /** 回波已經寫到多遠（每一格寫這一格波前新掃過的那一圈） */
  lastR = 0
  /** 千眼的小孩在船上：幫忙把這一聲傳得更遠（level/eyes.ts 的 KIN_R；畫面上是跟在後面的一圈淡綠色，render.ts 的 RELAY） */
  kin = false
  /** 發這一聲的船在哪裡（船身的中間；ox、oy 是船頭的聲納罩）：聽到的千眼往這裡撲 */
  sx: number
  sy: number

  readonly id: number
  readonly ox: number
  readonly oy: number
  readonly t0: number

  constructor(id: number, ox: number, oy: number, t0: number) {
    this.id = id
    this.ox = this.sx = ox
    this.oy = this.sy = oy
    this.t0 = t0
  }

  radius(t: number): number {
    return Math.max(0, (t - this.t0) * SPEED)
  }

  /** 聲影：距離 r、方向 (dx, dy) 的地方，波前剩幾成（1 = 沒被擋住） */
  shade(dx: number, dy: number, r: number): number {
    const h = this.hit[binOf(dx, dy)]
    if (r <= h + 0.6) return 1
    if (r >= h + 2.0) return SHADOW
    return 1 + ((SHADOW - 1) * (r - h - 0.6)) / 1.4
  }
}

/** 很快的 atan2（誤差 1e-5 弧度以內，夠分 2048 個方向） */
function atan2Fast(y: number, x: number): number {
  const ax = Math.abs(x)
  const ay = Math.abs(y)
  const mx = Math.max(ax, ay)
  if (mx === 0) return 0
  const a = Math.min(ax, ay) / mx
  const s = a * a
  let r = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a
  if (ay > ax) r = 1.57079637 - r
  if (x < 0) r = 3.14159274 - r
  return y < 0 ? -r : r
}

const BIN_K = BINS / (Math.PI * 2)

/** 方向 (dx, dy) → 第幾個方向（0～BINS-1） */
export function binOf(dx: number, dy: number): number {
  let b = Math.floor(atan2Fast(dy, dx) * BIN_K)
  if (b < 0) b += BINS
  return b >= BINS ? b - BINS : b
}

/** 發出的那一刻：每個方向走到碰到岩石為止，記下距離 */
export function cast(p: Ping, terrain: Terrain): void {
  for (let b = 0; b < BINS; b++) {
    const a = ((b + 0.5) / BINS) * Math.PI * 2
    const c = Math.cos(a)
    const s = Math.sin(a)
    const r = terrain.march(p.ox, p.oy, c, s, RANGE + 5)
    p.hit[b] = r
    // 碰到的那一點再往岩石裡 0.3 公尺（剛好在表面上的那一格可能還算水）
    p.ore[b] = r < RANGE + 5 && terrain.matAt(p.ox + c * (r + 0.3), p.oy + s * (r + 0.3)) === TMAT.ORE ? 1 : 0
  }
}

/** 波前的振幅：剛發出來最亮，越遠越暗，快到 RANGE 時淡掉 */
export function ringAmp(R: number): number {
  if (R >= RANGE) return 0
  const fade = R > RANGE - 35 ? (RANGE - R) / 35 : 1
  return Math.exp(-R / 170) * (1 + 1.2 * Math.exp(-R / 2.5)) * fade * fade
}

/**
 * 波前的亮度剖面：u = r - R（正的是波還沒到的地方），w = 波前多厚。
 * 一道很亮的前緣，後面拖一段淡淡的尾巴，再一圈漣漪（像水波，也像真的聲納脈衝拖的餘波）。
 * 不要太多圈：大的圓上好幾圈擠在一起，看起來是一條很粗、很雜的帶子
 */
export function ringProfile(u: number, w: number): number {
  if (u > 3 * w) return 0
  const z = u / w
  const front = Math.exp(-z * z)
  if (u >= 0) return front
  const tail = 0.09 * Math.exp(u / 2.2)
  const a = (u + 3.2) / (w * 1.3)
  return Math.max(front, tail) + 0.24 * Math.exp(-a * a)
}

/** 波前後面多寬的範圍要一個取樣點一個取樣點算（再往裡面就沒有了） */
export const RING_TAIL = 6

/**
 * 回波被打到以後過了 age 秒有多亮：先閃一下（0.2 秒），再褪（1～2 秒），最後一點很淡的殘影（5 秒左右）。
 * 故意褪得快（以前殘影留十幾秒）：聲納只告訴你「剛剛」岩壁在哪裡，3 秒左右就只剩模糊的輪廓，
 * 到下一次自動 ping（5 秒）只剩一點點，10 秒就看不到了，要知道附近長怎樣就得再發一次 ping。
 * 一直看得清楚的是探照燈（render.ts 的 BEAM_*），但只照得到前面一個錐形
 */
export function echoDecay(age: number): number {
  if (age < 0) return 0
  let s = 0
  // 用索引、不解構 [a, tau]：GPU 版每一格每個魚的回波都要算一次，解構會一直配置記憶體
  for (let k = 0; k < ECHO_TERMS.length; k++) s += ECHO_TERMS[k][0] * Math.exp(-age / ECHO_TERMS[k][1])
  return s
}

/** echoDecay() 的幾項：[多亮, 幾秒褪掉]。GPU 版（platform/gpu/）用同一份，改這裡兩邊一起變 */
export const ECHO_TERMS: readonly (readonly [number, number])[] = [[0.5, 0.2], [0.34, 1.6], [0.16, 5]]

// echoDecay 查表（畫面每個岩石的取樣點都要算一次，exp 太貴）：每 1/120 秒一格，30 秒以後當成 0（那時候不到千分之一）
const DECAY_RES = 120
const DECAY = Float32Array.from({ length: 30 * DECAY_RES + 1 }, (_, k) => echoDecay(k / DECAY_RES))

/** echoDecay() 的查表版（最近的一格） */
export function echoDecayFast(age: number): number {
  if (age < 0) return 0
  const k = (age * DECAY_RES + 0.5) | 0
  return k < DECAY.length ? DECAY[k] : 0
}

/** 魚的回波：一樣先閃一下再褪，但不留殘影（魚會游走，留著的是牠們幾秒前在哪裡） */
export function blipDecay(age: number): number {
  if (age < 0) return 0
  let s = 0
  // 用索引、不解構 [a, tau]：GPU 版每一格每個魚的回波都要算一次，解構會一直配置記憶體
  for (let k = 0; k < BLIP_TERMS.length; k++) s += BLIP_TERMS[k][0] * Math.exp(-age / BLIP_TERMS[k][1])
  return s
}

/** blipDecay() 的幾項（GPU 版用同一份） */
export const BLIP_TERMS: readonly (readonly [number, number])[] = [[0.55, 0.2], [0.45, 2.8]]

/** 聲音用的一個回波：發出後幾秒聽到（t）、多大聲（gain，0～1）、多遠（r，公尺） */
export interface EchoNote {
  t: number
  gain: number
  r: number
}

const NOTE_BIN = 4 // 公尺
const NOTE_N = Math.ceil(RANGE / NOTE_BIN)
const noteCount = new Float32Array(NOTE_N + 2)
const noteNear = new Float32Array(NOTE_N + 2)

/**
 * 聲音用的回波：這個 ping 會在什麼時候、多大聲地「聽到」岩壁（最多 max 個，照時間排）。
 * 每個方向碰到岩石的距離分成 4 公尺一格，數每一格有幾個方向：一大片正對著的岩壁 = 很多方向差不多遠 = 很大聲
 * （礦石的方向只算半個）。
 * 只挑比兩邊都多的那幾格（一面牆響一聲，不要同一面牆響好幾聲）。
 * 時間是波前掃到那面牆最近的地方的時間，跟畫面上岩壁亮起來同時（不是真的聲音來回的時間，那樣會對不上畫面）。
 * 每個 ping 只算一次，可以配置記憶體
 */
export function echoNotes(p: Ping, max = 4): EchoNote[] {
  const c = noteCount
  const near = noteNear
  c.fill(0)
  near.fill(Infinity)
  for (let b = 0; b < BINS; b++) {
    const r = p.hit[b]
    if (!(r < RANGE)) continue
    const k = 1 + Math.floor(r / NOTE_BIN)
    c[k] += p.ore[b] === 1 ? ORE_ECHO : 1 // 礦石的回波只有一半：聽起來也比較小聲
    if (r < near[k]) near[k] = r
  }
  const out: EchoNote[] = []
  for (let k = 1; k <= NOTE_N; k++) {
    if (c[k] <= c[k - 1] || c[k] < c[k + 1]) continue
    const share = (c[k] + 0.5 * (c[k - 1] + c[k + 1])) / BINS // 這面牆佔了幾成的方向
    if (share < 0.02) continue
    // 同一面牆跨到前一格的話（前一格也很多），從前一格最近的地方算；前一格只有幾個方向的話那是別的東西擦過去
    const r = c[k - 1] >= 0.25 * c[k] ? Math.min(near[k], near[k - 1]) : near[k]
    out.push({ t: r / SPEED, gain: Math.min(1, Math.sqrt(share / 0.15)) * ringAmp(r), r })
  }
  out.sort((a, b) => b.gain - a.gain)
  if (out.length > max) out.length = max
  return out.sort((a, b) => a.t - b.t)
}

/**
 * 波前從上一格掃到這一格（p.lastR → 現在的半徑）新經過的那一圈裡，岩壁表面（SKIN 以內）寫進回波記憶。
 * 只寫已經算好的地形塊（沒算的地方不在畫面附近）
 */
export function updateEcho(terrain: Terrain, p: Ping, t: number): void {
  const r1 = Math.min(RANGE, p.radius(t))
  const r0 = p.lastR
  if (r1 <= r0) return
  p.lastR = r1
  sweep(terrain, p, r0, r1, t)
}

/**
 * 回波記憶從頭重算：這幾個 ping（舊的在前面）到現在掃過的整個範圍再寫一次。平常 GPU 版的畫面不記回波（World.setEcho），
 * 換回 CPU 版的那一刻用。跟一格一格累積的幾乎一樣：比舊的回波剩多亮的時候用波打到那裡的時間，不是那一格的時間（GPU 版也是這樣算）
 */
export function replayEcho(terrain: Terrain, pings: readonly Ping[]): void {
  for (const p of pings) if (p.lastR > 0) sweep(terrain, p, 0, p.lastR, NaN)
}

/** 半徑 r0～r1 那一圈的岩壁表面寫進回波記憶；t：現在（跟舊的回波比誰亮用），NaN = 照波打到每一點的時間 */
function sweep(terrain: Terrain, p: Ping, r0: number, r1: number, t: number): void {
  const live = !Number.isNaN(t)
  const { ox, oy } = p
  const r1s = r1 * r1
  const r0s = r0 * r0
  const h0 = Math.floor((oy - r1 - Y0) / TEX)
  const h1 = Math.ceil((oy + r1 - Y0) / TEX)
  for (let h = h0; h <= h1; h++) {
    const y = Y0 + (h + 0.5) * TEX
    const dy = y - oy
    const dy2 = dy * dy
    if (dy2 >= r1s) continue
    const xo = Math.sqrt(r1s - dy2)
    const xi = dy2 < r0s ? Math.sqrt(r0s - dy2) : 0
    // 這一列在第 j 排地形塊的第 b 列
    const j = Math.floor(h / CHUNK_H)
    const b = h - j * CHUNK_H
    // 左右兩段：[ox - xo, ox - xi]、[ox + xi, ox + xo]
    for (let side = -1; side <= 1; side += 2) {
      const xa = side < 0 ? ox - xo : ox + xi
      const xb = side < 0 ? ox - xi : ox + xo
      const g0 = Math.ceil(xa / TEX - 0.5)
      const g1 = Math.floor(xb / TEX - 0.5)
      let k = -Infinity
      let ch = null as ReturnType<Terrain['chunk']> | null
      for (let g = g0; g <= g1; g++) {
        const kk = Math.floor(g / CHUNK)
        if (kk !== k) {
          k = kk
          ch = terrain.has(k, j) ? terrain.chunk(k, j) : null
          if (ch && ch.flat !== FLAT.NO) ch = null // 整塊都是岩石深處、都是海水：沒有岩壁表面
        }
        if (!ch) continue
        const a = g - k * CHUNK
        const o = b * STRIDE + a
        const d = ch.sdf[o]
        if (d > 0.35 || d < -SKIN) continue
        const x = k * CHUNK_M + (a + 0.5) * TEX
        const dx = x - ox
        const r = Math.sqrt(dx * dx + dy2)
        if (r > p.hit[binOf(dx, dy)] + SKIN) continue // 聲影
        // 正對著聲納的岩壁比較亮：法向量（往外）跟「往聲納的方向」的夾角
        const ore = ch.mat[o] === TMAT.ORE
        const face = -(ch.nx[o] * dx + ch.ny[o] * dy) / (r || 1)
        const A = (0.3 + 0.7 * Math.max(0, face)) * Math.exp(-r / ATTEN) * (ore ? ORE_ECHO : 1)
        const e = b * CHUNK + a
        const tHit = p.t0 + r / SPEED
        if (ch.echoA.length === 0) ch.wakeEcho()
        // 舊的回波現在剩多亮（礦石褪得快：畫面也是照 ORE_FADE 倍的時間褪）
        const cur = ch.echoA[e] * echoDecay(((live ? t : tHit) - ch.echoT[e]) * (ore ? ORE_FADE : 1))
        if (A >= cur) {
          ch.echoA[e] = A
          ch.echoT[e] = tHit
        }
      }
    }
  }
}
