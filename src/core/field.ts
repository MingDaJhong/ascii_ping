/**
 * 一格畫面的「中間結果」：還沒挑字，只有亮度和是什麼東西。畫質（原本、ASCII 70 階、點字…）只是挑字、上色的方法不同，
 * 吃的都是這一份（跟 ../ascii_baseball 的 Shaded 一樣的角色）。
 *
 * - 每一格細分成 2 欄 × 4 列個取樣點（SX × SY），取樣點是正方形（格子本身是 1 : 2）。取樣點存成一張圖：
 *   寬 SW = 2W、高 SH = 4H，第 (i, j) 格的第 s 個取樣點在 ((4j + s / 2) * SW + 2i + s % 2)
 * - 每一格另外有：平均亮度、材質（最亮的取樣點的）、指定的字（泡泡、魚）、實心（潛水艇：再暗也要畫一個字）、
 *   要不要細分挑字（edge：取樣點差很多，或格子裡有兩種東西）
 * - so：每個取樣點是哪一種東西（海水、岩石、潛水艇），原本的畫質用它描邊（core/edge.ts）
 * - sr：每個取樣點在哪幾個 ping 的波前裡面（第 id % 8 位），原本的畫質用它把波前畫成 _.-'/\| 的圓
 */

export const SX = 2
export const SY = 4
export const SN = SX * SY

/** 取樣點是什麼東西（BOMB：火山彈，實心的，會蓋住後面的東西；BEAST：海怪） */
export const OBJ = { WATER: 0, ROCK: 1, SUB: 2, BOMB: 3, BEAST: 4 } as const

/** 一格用哪一種畫風畫（Field.alt；0 = 跟場景一樣）：點字、圓點（網點印刷那種）、方塊、異文。千眼用圓點，其他的只有造型預覽（beast.ts）在用 */
export const SKIN = { NONE: 0, DOTS: 1, HALFTONE: 2, BLOCKS: 3, RUNES: 4 } as const

export interface Field {
  W: number
  H: number
  /** 取樣點那張圖的寬（2W）；高是 4H */
  SW: number
  sv: Float32Array
  sm: Uint8Array
  so: Uint8Array
  sr: Uint8Array
  val: Float32Array
  mat: Uint8Array
  glyph: Uint16Array
  solid: Uint8Array
  edge: Uint8Array
  /** 這一格用哪一種畫風（SKIN；海怪跟場景不一樣）；還沒有海怪出現過的時候是 null。altT：現在幾秒（異文慢慢換字用） */
  alt: Uint8Array | null
  altT: number
  /** 一個取樣點多寬（公尺） */
  mps: number
}

/** 第 q 格的第 s 個取樣點在取樣圖裡的位置 */
export function sampleAt(f: Field, q: number, s: number): number {
  const i = q % f.W
  const j = (q - i) / f.W
  return (j * SY + ((s / SX) | 0)) * f.SW + i * SX + (s % SX)
}

/** 空的 Field（W × H 格） */
export function makeField(W: number, H: number): Field {
  const n = W * H
  const ns = n * SN
  return {
    W, H, SW: W * SX, mps: 1,
    sv: new Float32Array(ns),
    sm: new Uint8Array(ns),
    so: new Uint8Array(ns),
    sr: new Uint8Array(ns),
    val: new Float32Array(n),
    mat: new Uint8Array(n),
    glyph: new Uint16Array(n),
    solid: new Uint8Array(n),
    edge: new Uint8Array(n),
    alt: null,
    altT: 0,
  }
}

/**
 * 取樣點差多少（最亮 - 最暗）以上，這一格就細分挑字：至少 EDGE_T，而且要超過最亮的 EDGE_REL 倍。
 * 只看絕對的差的話，船身、回波這種本來就有明暗漸層的地方每一格都會細分，變成滿滿的 ' _ 而不是平順的亮度字
 */
export const EDGE_T = 0.11
export const EDGE_REL = 0.45

/** 一格的 2 × 4 個取樣點是不是都等於 v */
const flat = (a: Float32Array | Uint8Array, k: number, SW: number, v: number): boolean =>
  a[k + 1] === v && a[k + SW] === v && a[k + SW + 1] === v && a[k + 2 * SW] === v && a[k + 2 * SW + 1] === v &&
  a[k + 3 * SW] === v && a[k + 3 * SW + 1] === v

/**
 * 取樣點 → 每一格的平均亮度、材質、要不要細分。材質用最亮的那個取樣點的（字畫的是亮的東西）
 */
export function resolve(f: Field): void {
  const { W, H, SW, sv, sm, so, val, mat, edge } = f
  for (let j = 0, q = 0; j < H; j++) {
    for (let i = 0; i < W; i++, q++) {
      const base = j * SY * SW + i * SX
      let sum = 0
      let lo = Infinity
      let hi = -Infinity
      let best = base
      const o0 = so[base]
      // 整格一模一樣（黑黑的海水、岩石深處，畫面上很大一部分）：平均就是它自己，不用細分
      const v0 = sv[base]
      if (flat(sv, base, SW, v0) && flat(so, base, SW, o0)) {
        val[q] = v0
        mat[q] = sm[base]
        edge[q] = 0
        continue
      }
      let mixed = false
      for (let sy = 0; sy < SY; sy++) {
        const row = base + sy * SW
        for (let sx = 0; sx < SX; sx++) {
          const k = row + sx
          const v = sv[k]
          sum += v
          if (v < lo) lo = v
          if (v > hi) {
            hi = v
            best = k
          }
          if (so[k] !== o0) mixed = true
        }
      }
      val[q] = sum / SN
      mat[q] = sm[best]
      edge[q] = hi > 0.05 && (mixed || hi - lo > Math.max(EDGE_T, EDGE_REL * hi)) ? 1 : 0
    }
  }
}
