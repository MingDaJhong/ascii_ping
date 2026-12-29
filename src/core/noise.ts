/**
 * 雜訊：岩壁的形狀、回波的顆粒、海雪的位置都用它。全部是決定性的（同一個種子、同一個位置，每次都一樣），
 * 所以地形不用存起來，換到別的地方再回來也長得一樣；測試、終端機印出來的畫面也能重現。
 */

const KX = 0x27d4eb2d
const KY = 0x165667b1
const KS = 0x9e3779b1
const mix = (h: number): number => {
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return h ^ (h >>> 16)
}

/** 整數座標 → 32 位元的雜湊（每一位元都攪得夠亂） */
export function hashInt(x: number, y: number, seed: number): number {
  return mix(Math.imul(x | 0, KX) ^ Math.imul(y | 0, KY) ^ Math.imul(seed | 0, KS)) >>> 0
}

/** 整數座標 → [0, 1) */
export function hash2(x: number, y: number, seed: number): number {
  return hashInt(x, y, seed) / 4294967296
}

export function hash1(x: number, seed: number): number {
  return hashInt(x, 0x5bd1e995, seed) / 4294967296
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10)

/** 一維的值雜訊，-1～1，平順（quintic） */
export function vnoise1(x: number, seed: number): number {
  const i = Math.floor(x)
  const u = fade(x - i)
  const a = hash1(i, seed)
  const b = hash1(i + 1, seed)
  return (a + (b - a) * u) * 2 - 1
}

/** 二維的值雜訊，0～1（便宜：回波的顆粒、岩石的紋理） */
export function vnoise2(x: number, y: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)
  const a = hash2(xi, yi, seed)
  const b = hash2(xi + 1, yi, seed)
  const c = hash2(xi, yi + 1, seed)
  const d = hash2(xi + 1, yi + 1, seed)
  const top = a + (b - a) * u
  const bot = c + (d - c) * u
  return top + (bot - top) * v
}

/**
 * vnoise2 加快取：一列一列算的時候，相鄰的點幾乎都落在同一個雜訊格子裡，四個角的雜湊不用重算
 * （算出來跟 vnoise2 一模一樣）。關卡的霧、碎屑每個取樣點都要查，靠這個才夠快
 */
export class VNoise {
  private xi = NaN
  private yi = NaN
  private seed = NaN
  private a = 0
  private b = 0
  private c = 0
  private d = 0
  private v = 0

  at(x: number, y: number, seed: number): number {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    if (xi !== this.xi || yi !== this.yi || seed !== this.seed) {
      this.xi = xi
      this.yi = yi
      this.seed = seed
      this.a = hash2(xi, yi, seed)
      this.b = hash2(xi + 1, yi, seed)
      this.c = hash2(xi, yi + 1, seed)
      this.d = hash2(xi + 1, yi + 1, seed)
    }
    const fx = x - xi
    const fy = y - yi
    const u = fx * fx * (3 - 2 * fx)
    const v = fy * fy * (3 - 2 * fy)
    const top = this.a + (this.b - this.a) * u
    const bot = this.c + (this.d - this.c) * u
    return top + (bot - top) * v
  }

  /** 接下來都查同一列（y、seed 不變）：上下的內插先算好，之後用 along(x) 查。算出來跟 at(x, y, seed) 一模一樣 */
  row(y: number, seed: number): void {
    const yi = Math.floor(y)
    if (yi !== this.yi || seed !== this.seed) {
      this.xi = NaN
      this.yi = yi
      this.seed = seed
    }
    const fy = y - yi
    this.v = fy * fy * (3 - 2 * fy)
  }

  along(x: number): number {
    const xi = Math.floor(x)
    if (xi !== this.xi) {
      const { yi, seed } = this
      // 往右走一格：左邊兩個角就是上一格右邊的
      if (xi === this.xi + 1) {
        this.a = this.b
        this.c = this.d
      } else {
        this.a = hash2(xi, yi, seed)
        this.c = hash2(xi, yi + 1, seed)
      }
      this.b = hash2(xi + 1, yi, seed)
      this.d = hash2(xi + 1, yi + 1, seed)
      this.xi = xi
    }
    const fx = x - xi
    const u = fx * fx * (3 - 2 * fx)
    const top = this.a + (this.b - this.a) * u
    const bot = this.c + (this.d - this.c) * u
    return top + (bot - top) * this.v
  }
}

// 梯度雜訊的 16 個方向
const GX = new Float64Array(16)
const GY = new Float64Array(16)
for (let k = 0; k < 16; k++) {
  GX[k] = Math.cos((k / 16) * Math.PI * 2)
  GY[k] = Math.sin((k / 16) * Math.PI * 2)
}

/** 二維的梯度雜訊（Perlin），大約 -1～1：地形用（值雜訊看得出格子的方向，梯度雜訊比較像自然的形狀） */
export function gnoise2(x: number, y: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  // 四個角的雜湊（跟 hashInt 一樣）：往右、往上一格只是多加一次乘數，種子那一份共用
  const x0 = Math.imul(xi, KX)
  const x1 = x0 + KX
  const y0 = Math.imul(yi, KY)
  const s = Math.imul(seed, KS)
  const a = y0 ^ s
  const b = (y0 + KY) ^ s
  const g00 = mix(x0 ^ a) & 15
  const g10 = mix(x1 ^ a) & 15
  const g01 = mix(x0 ^ b) & 15
  const g11 = mix(x1 ^ b) & 15
  const n00 = GX[g00] * fx + GY[g00] * fy
  const n10 = GX[g10] * (fx - 1) + GY[g10] * fy
  const n01 = GX[g01] * fx + GY[g01] * (fy - 1)
  const n11 = GX[g11] * (fx - 1) + GY[g11] * (fy - 1)
  const u = fade(fx)
  const v = fade(fy)
  const top = n00 + (n10 - n00) * u
  const bot = n01 + (n11 - n01) * u
  return (top + (bot - top) * v) * 1.414
}

/** 一維的碎形雜訊（幾層頻率加起來），大約 -1～1 */
export function fbm1(x: number, octaves: number, seed: number): number {
  let sum = 0
  let amp = 1
  let norm = 0
  for (let k = 0; k < octaves; k++) {
    sum += amp * vnoise1(x, seed + k * 101)
    norm += amp
    amp *= 0.5
    x *= 2.03
  }
  return sum / norm
}

/** 二維的碎形梯度雜訊，大約 -1～1 */
export function fbm2(x: number, y: number, octaves: number, seed: number): number {
  let sum = 0
  let amp = 1
  let norm = 0
  for (let k = 0; k < octaves; k++) {
    sum += amp * gnoise2(x, y, seed + k * 131)
    norm += amp
    amp *= 0.5
    x = x * 2.01 + 17.3
    y = y * 2.01 - 5.1
  }
  return sum / norm
}

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x)
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
