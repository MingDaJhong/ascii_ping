/**
 * 火山彈的樣子：不是一顆發亮的球，是一塊燒紅的石頭。
 *
 * 照真的火山彈做（在哪裡、多大、打到船推多大力在 env.ts 的 bombAt，這裡只管長什麼樣子）：
 * - 麵包皮火山彈（breadcrust bomb）：外面一層碰到冷水很快結成黑殼，裡面還是熔融的、氣泡一直膨脹，把殼撐裂成一片一片，
 *   裂縫裡看得到發光的岩漿（像烤裂的麵包皮）。不規則的石塊，邊飛邊翻滾
 * - 紡錘形火山彈（spindle bomb）：還軟的時候邊飛邊轉，拉成中間胖、兩頭尖尖扭扭的樣子，尖的那頭順著飛的方向
 *
 * 剛噴出來整顆是熔融的（金黃色），一片一片先後結殼（SITES 的 w：第幾秒），最後只剩裂縫在發光，慢慢變橘、變暗紅。
 * 殼本來是黑的，靠火山口的紅光（從火山口那一側照過來）、探照燈才看得清楚。後面拖一串燙石頭把水煮開的氣泡（puffAt）。
 *
 * ── 裂縫 ──
 * 石頭當成一顆球（紡錘形是拉長的球），球面上撒 SITES 幾個點，離哪個點最近就是哪一片殼，兩片一樣近的地方是裂縫。
 * 在立體的球面上算，石頭轉的時候裂縫跟著轉過去、轉到邊上會變窄，看起來才是立體的石頭，不是一張圖在轉。
 * 每一片殼高低不一樣（輪廓凹凸不平）、亮一點暗一點；裂縫有的撐得很開、有的只剩一條細線
 *
 * 改這裡的公式要一起改 platform/gpu/glsl.ts 的 ROCK_AT、sprite() 的火山彈、氣泡
 */
import { MAT } from '../grid'
import { hash2 } from '../noise'
import { BOMB_G, bombAge, bombAt, type Bomb, type VolcNow } from './env'

export const ROCK = {
  /** 畫的石頭比打到船的半徑（Bomb.r）大多少倍：凹凸的角會超出去 */
  SIZE: 1.6,
  /** 幾成是紡錘形；拉長幾倍（最少、再多多少） */
  SPINDLE: 0.28,
  LONG0: 1.4,
  LONG1: 0.5,
  /** 石塊：長短差多少（最多再長幾倍） */
  OVAL: 0.35,
  /** 輪廓：大的凹凸（兩瓣、三瓣）、每一片殼高低差多少（半徑的幾成） */
  LUMP2: 0.13,
  LUMP3: 0.1,
  STEP: 0.16,
  /** 裂縫彎彎曲曲的程度；裂縫一半多寬（半徑的幾成）、最細幾個取樣點 */
  WARP: 0.13,
  CRACK: 0.1,
  THIN: 0.8,
  /** 一片殼從熔融到變黑要幾秒 */
  CRUST: 0.45,
  /** 殼的亮度：本來、被火山口的紅光照到、探照燈照到 */
  DARK: 0.2,
  RED: 0.3,
  LAMP: 0.75,
  /** 裂縫旁邊被烤紅的殼：多亮、多寬（半徑的幾成） */
  BAKE: 0.24,
  BAKE_R: 0.26,
  /** 熔岩多亮：剛噴出來、最後 */
  HOT: 1.3,
  COOL: 0.62,
  /** 比這個燙（1 = 剛噴出來、0 = 最後）是金黃色、橘色；再冷是暗紅 */
  WHITE: 0.5,
  ORANGE: 0.25,
  /** 外面一圈黑邊幾個取樣點寬：跟後面的煙切開（煙裡也有紅光，不切開的話小石頭會混進去） */
  RIM: 1.6,
}
/**
 * 一顆石頭後面最多幾個氣泡（格子最密的時候；疏的時候少一點）、最久幾秒（每個不一樣，大部分很快就不見：越靠近石頭越密）、
 * 剛離開石頭幾秒還是燒紅的碎屑
 */
export const PUFFS = 64
export const PUFF_T = 1.4
export const PUFF_HOT = 0.4
export const puffsFor = (mps: number): number => Math.max(16, Math.min(PUFFS, Math.round(6 / mps)))
/** 格子這麼密（一個取樣點幾公尺）以下，大的氣泡畫 2 × 2 個取樣點（一個點太小，看不到） */
export const PUFF_BIG = 0.16
/** 雜湊從第幾個開始用（bombAt 用了 0～2） */
export const ROCK_SEED = 3
/** 最遠畫到長的那一半的幾倍；紡錘形：大的凹凸剩幾成、紋路沿著長軸扭多少 */
export const ROCK_REACH = 1.36
export const SPINDLE_LUMP = 0.8
export const TWIST = 0.35

/** 球面上幾個點（每一片殼的中心）：方向 x、y、z，w = 第幾秒結殼。先挑離大家最遠的，所以只用前面幾個也很平均 */
export const NSITE = 12
export const SITES = makeSites()

function makeSites(): Float32Array {
  const out = new Float32Array(4 * NSITE)
  for (let n = 0; n < NSITE; n++) {
    let best = -9
    // 不要太平均（會像足球）：每次只從幾個隨便的點裡面挑最遠的
    for (let c = 0; c < 7; c++) {
      const z = 2 * hash2(n, c, 901) - 1
      const a = 2 * Math.PI * hash2(n, c, 902)
      const r = Math.sqrt(1 - z * z)
      const x = r * Math.cos(a)
      const y = r * Math.sin(a)
      let far = 2
      for (let k = 0; k < n; k++) far = Math.min(far, 1 - (x * out[4 * k] + y * out[4 * k + 1] + z * out[4 * k + 2]))
      if (far > best) {
        best = far
        out[4 * n] = x
        out[4 * n + 1] = y
        out[4 * n + 2] = z
      }
    }
    out[4 * n + 3] = 0.15 + 0.95 * hash2(n, 0, 903)
  }
  return out
}

/** 一顆石頭現在的樣子（一格算一次，rockAt 每個取樣點用） */
export interface Rock {
  x: number
  y: number
  /** 長的那個方向一半多長、短的一半多長（公尺）；最遠畫到離中心幾公尺 */
  a: number
  b: number
  reach: number
  /** 長軸往哪個方向（cos、sin）、繞長軸轉到哪裡（cos、sin） */
  ca: number
  sa: number
  cp: number
  sp: number
  /** 噴出來幾秒、還燙幾成（1 → 0） */
  t: number
  heat: number
  /** 1 → 0：最後冷到裂開，一片一片碎掉（不然會變成一塊黑影） */
  fade: number
  /** 火山口在哪個方向、紅光多強 */
  lx: number
  ly: number
  glow: number
  /** 紡錘形 = 1 */
  spin: number
  /** 大的凹凸（兩瓣、三瓣的 cos、sin 係數） */
  c2: number
  s2: number
  c3: number
  s3: number
  /** 用幾片殼（石頭在畫面上越小用越少） */
  n: number
  /** 從哪裡、用多快的速度噴出來，打到船的半徑；雜湊用的號碼（後面拖的氣泡用） */
  x0: number
  y0: number
  vx0: number
  vy0: number
  r: number
  k: number
  seed: number
}
export const newRock = (): Rock => ({
  x: 0, y: 0, a: 1, b: 1, reach: 1, ca: 1, sa: 0, cp: 1, sp: 0, t: 0, heat: 1, fade: 1, lx: 0, ly: -1, glow: 0, spin: 0, c2: 0, s2: 0, c3: 0, s3: 0, n: NSITE,
  x0: 0, y0: 0, vx0: 0, vy0: 0, r: 1, k: 0, seed: 0,
})

/**
 * 石頭在畫面上半徑幾個取樣點 → 用幾片殼。一格字是 2 × 4 個取樣點：一片殼至少要佔兩、三格字，裂縫才看得出是線；
 * 太多的話每一格都有裂縫，整顆糊成一團亮的
 */
export const sitesFor = (px: number): number => (px < 5 ? 4 : px < 8 ? 5 : px < 12 ? 7 : px < 17 ? 9 : NSITE)

const tmp: Bomb = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }

/** 火山 c 的第 k 顆火山彈現在的樣子（mps：一個取樣點幾公尺）；現在沒有這一顆回傳 false */
export function rockOf(c: VolcNow, k: number, mps: number, o: Rock): boolean {
  if (!bombAt(c, k, tmp)) return false
  const K = k + 100
  const cyc = c.cycle
  const sd = c.seed + ROCK_SEED
  const sq = Math.sqrt(c.s6)
  const t = bombAge(c, k)
  const life = 5 * sq
  const R = ROCK.SIZE * tmp.r
  const spin = hash2(K, cyc, sd) < ROCK.SPINDLE ? 1 : 0
  const h1 = hash2(K, cyc, sd + 1)
  const e = spin ? ROCK.LONG0 + ROCK.LONG1 * h1 : 1 + ROCK.OVAL * h1
  // 拉長不變大：長的變長、短的變細，體積差不多
  const w = Math.pow(e, -1 / 3)
  o.x = tmp.x
  o.y = tmp.y
  o.a = R * w * e
  o.b = R * w
  o.reach = ROCK_REACH * o.a
  // 紡錘形順著飛的方向（往上、往下轉過去要一點時間：橫的速度當成至少 3 m/s），微微晃；石塊一直翻滾
  const roll = (hash2(K, cyc, sd + 2) < 0.5 ? -1 : 1) * (1.2 + 2.2 * hash2(K, cyc, sd + 3))
  const h4 = 6.28 * hash2(K, cyc, sd + 4)
  const an = spin ? Math.atan2(tmp.vy, (tmp.vx < 0 ? -1 : 1) * Math.max(3, Math.abs(tmp.vx))) + 0.16 * Math.sin(2.6 * t + h4) : h4 + roll * t
  const ph = 6.28 * hash2(K, cyc, sd + 5) + (spin ? 1.7 : 0.8) * roll * t
  o.ca = Math.cos(an)
  o.sa = Math.sin(an)
  o.cp = Math.cos(ph)
  o.sp = Math.sin(ph)
  o.t = t
  o.heat = Math.max(0, 1 - t / life)
  o.fade = Math.min(1, (life - t) / 0.7)
  const dx = c.x - o.x
  const dy = c.y - o.y
  const d = Math.sqrt(dx * dx + dy * dy) + 0.5
  o.lx = dx / d
  o.ly = dy / d
  o.glow = (c.glow * 1.5) / (1 + (d * d) / (900 * c.s6))
  o.spin = spin
  const p2 = 6.28 * hash2(K, cyc, sd + 6)
  const p3 = 6.28 * hash2(K, cyc, sd + 7)
  const lump = spin ? SPINDLE_LUMP : 1
  o.c2 = lump * ROCK.LUMP2 * Math.cos(p2)
  o.s2 = lump * ROCK.LUMP2 * Math.sin(p2)
  o.c3 = lump * ROCK.LUMP3 * Math.cos(p3)
  o.s3 = lump * ROCK.LUMP3 * Math.sin(p3)
  o.n = sitesFor(Math.sqrt(o.a * o.b) / mps)
  o.x0 = c.x
  o.y0 = c.y + 0.5
  o.vx0 = tmp.vx
  o.vy0 = tmp.vy + BOMB_G * t
  o.r = tmp.r
  o.k = k
  o.seed = c.seed + 7 * cyc
  return true
}

/** 離中心 (dx, dy) 公尺的地方：v = 亮度（負的 = 不在石頭上）、m = 材質 */
export interface RockHit {
  v: number
  m: number
}

/** 像 sin 的波（週期 1、-1～1）：用拋物線接的，比 Math.sin 快很多（每個取樣點要算三、四次） */
function wave(x: number): number {
  const f = x - Math.floor(x)
  return f < 0.5 ? 16 * f * (0.5 - f) : -16 * (f - 0.5) * (1 - f)
}

/** 最近的一片殼是第幾片、第二近的、離裂縫多遠（球的半徑 = 1） */
let s1 = 0
let s2 = 0
let gap = 0
function plate(o: Rock, nx: number, ny: number, nz: number): void {
  // 轉回石頭自己的方向；紡錘形的紋路沿著長軸扭轉
  const tw = o.spin * TWIST * nx
  const y0 = ny + tw * nz
  const z0 = nz - tw * ny
  const y1 = y0 * o.cp + z0 * o.sp
  const z1 = z0 * o.cp - y0 * o.sp
  const x = nx + ROCK.WARP * wave(0.84 * y1 + 0.11)
  const y = y1 + ROCK.WARP * wave(0.75 * z1 + 0.33)
  const z = z1 + ROCK.WARP * wave(0.94 * nx + 0.67)
  let d1 = -9
  let d2 = -9
  s1 = s2 = 0
  for (let k = 0; k < o.n; k++) {
    const d = x * SITES[4 * k] + y * SITES[4 * k + 1] + z * SITES[4 * k + 2]
    if (d > d1) {
      d2 = d1
      s2 = s1
      d1 = d
      s1 = k
    } else if (d > d2) {
      d2 = d
      s2 = k
    }
  }
  const ax = SITES[4 * s1] - SITES[4 * s2]
  const ay = SITES[4 * s1 + 1] - SITES[4 * s2 + 1]
  const az = SITES[4 * s1 + 2] - SITES[4 * s2 + 2]
  gap = (d1 - d2) / Math.sqrt(ax * ax + ay * ay + az * az + 1e-6)
}
const fract = (x: number): number => x - Math.floor(x)
/** 第 k 片殼的高低、明暗（0～1）；兩片中間的裂縫撐多開（0～1，兩邊順序不影響） */
const toneOf = (k: number): number => fract(SITES[4 * k + 3] * 37.7)
const openOf = (a: number, b: number): number => fract((SITES[4 * a + 3] + SITES[4 * b + 3]) * 23.3)

/**
 * 石頭上的一點。(dx, dy) 離中心幾公尺、mps 一個取樣點幾公尺、beam 這裡的探照燈
 */
export function rockAt(o: Rock, dx: number, dy: number, mps: number, beam: number, hit: RockHit): void {
  hit.v = -1
  const u = (dx * o.ca + dy * o.sa) / o.a
  let v = (dy * o.ca - dx * o.sa) / o.b
  // 紡錘形：兩頭收尖，尾巴彎彎的（S 形）
  let tail = -1
  if (o.spin) {
    const au = Math.abs(u)
    if (au > 1.25) return
    v -= 0.2 * u * u * u
    tail = 0.5 * (1.25 - au) - Math.abs(v)
    v /= Math.max(0.2, 1 - 0.24 * u * u)
  }
  const r = Math.sqrt(u * u + v * v) + 1e-6
  const cx = u / r
  const cy = v / r
  // 輪廓：這個方向最遠到哪裡 = 大的凹凸（big）+ 每一片殼的高低 - 裂縫的缺口。後面兩個要找最近的殼（慢），
  // 加起來只差 -0.19～+0.07，所以只有剛好在邊上的一圈要找
  const c2 = cx * cx - cy * cy
  const q2 = 2 * cx * cy
  const big = 1 + o.c2 * c2 + o.s2 * q2 + o.c3 * (cx * c2 - cy * q2) + o.s3 * (cy * c2 + cx * q2)
  const rim = (ROCK.RIM * mps) / o.b
  let q = 0
  if (r > big - 0.19) {
    if (r > (big + 0.07) * (1 + rim)) q = 9
    else {
      plate(o, cx, cy, 0)
      q = r / (big + ROCK.STEP * (toneOf(s1) - 0.6) - 0.09 * Math.max(0, 1 - gap / 0.1) * openOf(s1, s2))
    }
  }
  if (q > 1 + (0.5 * mps) / o.b) {
    if (o.fade < 1) return
    if (tail >= 0) {
      // 紡錘形的尾巴：細細的一條，還是紅的
      hit.v = 0.3 + 0.55 * o.heat
      hit.m = o.heat > 0.6 ? MAT.LAVA : MAT.LAVA_LIT
    } else if (q < 1 + rim) {
      hit.v = 0.01
      hit.m = MAT.BASALT
    }
    return
  }
  const e = Math.min(1, r / big)
  const nx = cx * e
  const ny = cy * e
  const nz = Math.sqrt(Math.max(0, 1 - e * e))
  plate(o, nx, ny, nz)
  const tone = toneOf(s1)
  if (tone > o.fade) return
  // 這一片結殼了沒（1 = 還是熔融的）
  const melt = Math.max(0, Math.min(1, 1 - (o.t - SITES[4 * s1 + 3]) / ROCK.CRUST))
  // 裂縫：越燙撐得越開；邊上斜著看比較窄
  const wide = ROCK.CRACK * (0.3 + 1.2 * openOf(s1, s2)) * (0.55 + 0.75 * o.heat) * (0.45 + 0.55 * nz)
  const px = mps / Math.sqrt(o.a * o.b)
  const w = Math.max(wide, ROCK.THIN * px)
  // 太細的裂縫照比例變暗；小石頭（一片殼沒幾個取樣點）的不要暗，不然整顆黑黑的看不到
  const crack = Math.max(0, Math.min(1, (w + 0.5 * px - gap) / px)) * Math.min(1, Math.max(wide / (0.4 * px), 3 * px))
  // 殼：每一片有自己的朝向（不是光滑的球），被火山口的紅光、探照燈照亮；邊上比較暗，輪廓才跟後面的煙分得開
  const fx = 0.55 * nx
  const fy = 0.55 * ny + 0.45 * (tone - 0.5) * 1.6
  const ux = fx * o.ca - (fy * o.sa)
  const uy = fx * o.sa + (fy * o.ca)
  const lam = Math.max(0, 0.25 + 1.3 * (ux * o.lx + uy * o.ly))
  const dark = ROCK.DARK * (0.65 + 0.7 * tone) * (0.25 + 0.75 * nz) + beam * ROCK.LAMP * (0.35 + 0.65 * nz) * (0.6 + 0.6 * tone)
  const red = ROCK.RED * o.glow * lam * (0.6 + 0.6 * tone)
  const near = Math.max(0, 1 - gap / ROCK.BAKE_R)
  const bake = ROCK.BAKE * o.heat * near * near
  let val = dark + red + bake
  let mat: number = red + bake > dark ? MAT.LAVA_LIT : beam > 0.2 ? MAT.ROCK : MAT.BASALT
  const k = Math.max(crack, melt)
  if (k > 0) {
    // 還是熔融的那幾片：外圍、每一片的中間先開始冷（橘的），邊上的縫最燙（金黃的），才看得出是一團在翻的岩漿
    const skin = melt > crack ? 0.45 * (1 - nz) + 1.4 * Math.min(0.45, gap) : 0
    const lava = (ROCK.COOL + (ROCK.HOT - ROCK.COOL) * o.heat) * (0.85 + 0.15 * nz) * (1 - 0.35 * skin)
    val += (lava - val) * k
    if (k > 0.4) {
      const hot = o.heat - 0.35 * (1 - k) - skin
      mat = hot > ROCK.WHITE ? MAT.MAGMA : hot > ROCK.ORANGE ? MAT.EMBER : MAT.LAVA
    }
  }
  // 邊上半個取樣點淡掉：小石頭才不會一格一格跳
  hit.v = val * (q > 1 ? 0.6 : 1)
  hit.m = mat
}

/** 石頭後面的一個氣泡（或燒紅的碎屑）：big = 畫 2 × 2 個取樣點 */
export interface Puff {
  x: number
  y: number
  v: number
  m: number
  big: boolean
}

/**
 * 火山彈 r 後面第 j 個氣泡（0 ≤ j < n）：石頭飛過的地方每隔一小段時間留下一個，留在原地慢慢往上飄、散開、不見。
 * 靠近石頭的是燒紅的碎屑，再來是一粒一粒的氣泡
 */
export function puffAt(r: Rock, j: number, n: number, o: Puff): boolean {
  const dt = PUFF_T / n
  const i = Math.floor(r.t / dt) - j
  const born = i * dt
  if (born < 0.1) return false
  const age = r.t - born
  const q = 8 * r.k
  const l = hash2(i, q + 3, r.seed)
  const f = 1 - age / (PUFF_T * (0.25 + 0.75 * l * l))
  if (f <= 0) return false
  const an = 6.28 * hash2(i, q, r.seed)
  const d = Math.sqrt(hash2(i, q + 1, r.seed)) * (0.8 * r.r + 0.7 * age)
  // 剛離開石頭的時候還跟著它跑一小段
  const go = born + 0.1 * age
  o.x = r.x0 + r.vx0 * go + Math.cos(an) * d
  o.y = r.y0 + r.vy0 * go - BOMB_G * born * (0.5 * born + 0.1 * age) + Math.sin(an) * d + 0.9 * age
  const hot = age < PUFF_HOT * hash2(i, q + 2, r.seed) * 1.5
  o.v = hot ? 0.55 + 0.6 * f : 0.25 + 0.5 * f
  o.m = hot ? (f > 0.75 ? MAT.EMBER : MAT.LAVA) : MAT.BUBBLE
  o.big = hash2(i, q + 4, r.seed) < 0.45
  return true
}
