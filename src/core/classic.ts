/**
 * 原本的畫質：跟終端機一樣的 16 個亮度字（CHARS），加上描邊的字 ' - . _ | / \，每種東西一種顏色、灰階調亮暗
 * （../ascii_baseball 的「原本」）。Field → Grid，之後由 platform/screen.ts、webgl.ts 畫。
 *
 * 細分的格子（Field.edge）挑字的順序：
 *   1. 潛水艇的輪廓：窗格（這一格的 2 × 4 個取樣點，加上隔壁靠過來的一圈，共 4 × 6）裡哪些是潛水艇 →
 *      core/edge.ts 用 marching squares 接出輪廓線，照走向、高度挑 ' - . _ | / \
 *   2. 岩壁的輪廓：一樣，但只有岩壁亮（有回波、被探照燈照到）才描，不然暗掉的岩壁會留下一圈線
 *   3. 聲納的波前：窗格裡一部分在波前裡面、一部分在外面（Field.sr）→ 一樣用 edge.ts，
 *      所以波前是一個用 _.-'/\| 畫的圓，跟手畫的 ASCII 圓一樣
 *   4. 其他細的東西（漣漪、海雪的小點）：取樣點的明暗跟每個描邊字的形狀比（去掉平均、正規化之後的內積），
 *      夠像才用那個字；都不像就照亮度挑，但用比平均亮一點的亮度（一顆亮的小點平均下去會不見）
 *
 * 字的形狀在瀏覽器裡量（platform/hifi-atlas.ts 的 glyphCovers()）；Node（終端機印畫面、測試）沒辦法量，
 * 用 approxCovers() 照 Menlo 的樣子畫的近似形狀。
 */
import { EDGE_ALL, edgeChar } from './edge'
import { type Field, OBJ, SN, SX, SY } from './field'
import { CHAR_CODES, GRAY_OF, type Grid, LITERAL, TONE_B, TONE_K, TONE_MAX, TONE_RES } from './grid'
import { type Covers, edgeTone, GLYPH_INDEX, GLYPHS } from './hifi'

/** 細的東西可以用的字 */
export const LINE_GLYPHS = "'-._|/\\,`"

/** 近似的字形：線段 [x0, y0, x1, y1]、圓點 [x, y, r]，格子寬 1、高 2（往下是正的），w 是筆畫粗細 */
interface Stroke {
  segs?: number[][]
  dots?: number[][]
  w: number
}

const STROKES: Record<string, Stroke> = {
  "'": { segs: [[0.5, 0.36, 0.5, 0.74]], w: 0.14 },
  '`': { segs: [[0.36, 0.4, 0.6, 0.66]], w: 0.13 },
  '-': { segs: [[0.17, 1.06, 0.83, 1.06]], w: 0.13 },
  '.': { dots: [[0.5, 1.49, 0.1]], w: 0 },
  ',': { dots: [[0.5, 1.47, 0.1]], segs: [[0.53, 1.5, 0.38, 1.8]], w: 0.1 },
  _: { segs: [[0, 1.83, 1, 1.83]], w: 0.12 },
  '|': { segs: [[0.5, 0.26, 0.5, 1.94]], w: 0.13 },
  '/': { segs: [[0.17, 1.86, 0.83, 0.32]], w: 0.14 },
  '\\': { segs: [[0.17, 0.32, 0.83, 1.86]], w: 0.14 },
}

function segDist(px: number, py: number, s: number[]): number {
  const [x0, y0, x1, y1] = s
  const dx = x1 - x0
  const dy = y1 - y0
  const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - x0 - t * dx, py - y0 - t * dy)
}

function strokeCover(st: Stroke, n = 10): Float32Array {
  const out = new Float32Array(SN)
  for (let s = 0; s < SN; s++) {
    const ax = (s % SX) * 0.5
    const ay = ((s / SX) | 0) * 0.5
    let hit = 0
    for (let b = 0; b < n; b++) {
      for (let a = 0; a < n; a++) {
        const x = ax + ((a + 0.5) / n) * 0.5
        const y = ay + ((b + 0.5) / n) * 0.5
        let on = false
        for (const sg of st.segs ?? []) if (segDist(x, y, sg) < st.w / 2) on = true
        for (const [cx, cy, r] of st.dots ?? []) if (Math.hypot(x - cx, y - cy) < r) on = true
        if (on) hit++
      }
    }
    out[s] = hit / (n * n)
  }
  return out
}

/** Node 用的近似字形（只有描邊的字；其他字量不到，當成 0） */
export function approxCovers(): Covers {
  const out = new Float32Array(GLYPHS.length * SN)
  for (const [c, st] of Object.entries(STROKES)) out.set(strokeCover(st), GLYPH_INDEX.get(c)! * SN)
  return out
}

/** 描邊的字多亮：跟精緻模式一樣（hifi.ts 的 edgeTone） */
const toneCode = (v: number): number => GRAY_OF[Math.max(0, Math.min(255, Math.trunc(edgeTone(v) * 255)))]

/** 第 q 格照字面畫一個字（描邊的字、氣泡、魚） */
function put(out: Grid, tones: Int16Array | null, q: number, ch: number, m: number, ve: number): void {
  out.chars[q] = ch
  out.mat[q] = m | LITERAL
  if (tones) tones[q] = toneCode(ve)
}

/** 第 q 格照亮度 x 挑字（sol：潛水艇的格子，再暗也至少畫一點） */
function ramp(out: Grid, tones: Int16Array | null, q: number, x: number, m: number, sol: number): void {
  out.mat[q] = m
  if (tones) {
    let k = 0
    let tb = 0
    if (x > 0) {
      const mm = Math.min(TONE_RES, Math.trunc((x * TONE_RES) / TONE_MAX))
      k = TONE_K[mm]
      tb = TONE_B[mm]
    }
    if (sol && k < 1) {
      k = 1
      tb = 0.3
    }
    out.chars[q] = CHAR_CODES[k]
    tones[q] = GRAY_OF[Math.max(0, Math.min(255, Math.trunc(tb * 255)))]
  } else {
    let k = Math.min(15, Math.trunc(x * 15 + 0.5))
    if (sol && k < 1) k = 1
    out.chars[q] = CHAR_CODES[k]
  }
}

export class Classic {
  private codes: number[] = []
  private E: Float32Array
  private cache = new Map<number, number>()
  private v = new Float32Array(SN)
  private win = new Int32Array(24)
  /** 窗格裡哪些取樣點是哪一種東西（window() 一次全部算好；第 k 個是 OBJ k） */
  private readonly masks = new Int32Array(8)
  /** brightest() 的結果：平均亮度、最亮的那個的材質（不要每次配一個陣列） */
  private bv = 0
  private bm = -1

  constructor(covers: Covers | null) {
    const cov = covers ?? approxCovers()
    const rows: number[][] = []
    for (const c of LINE_GLYPHS) {
      const g = GLYPH_INDEX.get(c)!
      const vec = Array.from(cov.subarray(g * SN, g * SN + SN))
      const mean = vec.reduce((a, b) => a + b, 0) / SN
      const d = vec.map((x) => x - mean)
      const n = Math.hypot(...d)
      if (n < 1e-6) continue // 量不到（瀏覽器的字型沒有這個字）
      rows.push(d.map((x) => x / n))
      this.codes.push(c.charCodeAt(0))
    }
    this.E = Float32Array.from(rows.flat())
  }

  /** f → out（tone = 灰階、彩色模式；單色模式是 false） */
  toGrid(f: Field, tone: boolean, out: Grid): void {
    const { W, H, SW, sv, sm, sr, val, mat, glyph, solid, edge } = f
    const tones = tone ? out.tone : null
    const v = this.v
    const { win, masks } = this
    const minLine = tones ? 0.06 : 0.14 // 單色模式沒有灰階：太暗的描邊字乾脆不畫
    for (let j = 0, q = 0; j < H; j++) {
      for (let i = 0; i < W; i++, q++) {
        const avg = val[q]
        const fixed = glyph[q]
        if (!edge[q] && !fixed) {
          // 大部分的格子：整格差不多一樣，照亮度挑（不用看取樣點）
          ramp(out, tones, q, avg, mat[q] & 0x7f, solid[q])
          continue
        }
        const base = j * SY * SW + i * SX
        let hi = 0
        let hk = base
        for (let s = 0; s < SN; s++) {
          const k = base + (s >> 1) * SW + (s & 1)
          v[s] = sv[k]
          if (v[s] > hi) {
            hi = v[s]
            hk = k
          }
        }
        if (fixed) {
          put(out, tones, q, fixed, mat[q] & 0x7f, Math.max(avg, hi * 0.8))
          continue
        }
        this.window(f, i, j)
        let ch = 0
        let ve = 0
        let m = sm[hk] & 0x7f
        // 1. 潛水艇的輪廓
        let mask = masks[OBJ.SUB]
        if (mask !== 0 && mask !== EDGE_ALL) {
          ch = edgeChar(mask, 'ascii')
          if (ch) {
            this.brightest(f, base, OBJ.SUB, avg)
            ve = this.bv
            if (this.bm >= 0) m = this.bm
          }
        }
        // 2. 亮著的岩壁
        if (!ch) {
          mask = masks[OBJ.ROCK]
          if (mask !== 0 && mask !== EDGE_ALL) {
            this.brightest(f, base, OBJ.ROCK, 0)
            if (this.bv > minLine && this.bm >= 0) {
              ch = edgeChar(mask, 'ascii')
              ve = this.bv
              m = this.bm
            }
          }
        }
        // 3. 聲納的波前
        if (!ch && hi > 0.12) {
          let or = 0
          let and = 0xff
          for (let s = 0; s < 24; s++) {
            or |= sr[win[s]]
            and &= sr[win[s]]
          }
          const part = or & ~and
          if (part) {
            const bit = part & -part
            let mk = 0
            for (let s = 0; s < 24; s++) if (sr[win[s]] & bit) mk |= 1 << s
            ch = edgeChar(mk, 'ascii')
            ve = 0.5 * (avg + hi)
          }
        }
        // 4. 細的東西（只在海水裡：潛水艇、岩石的裡面是明暗漸層，照亮度挑就好）、火山彈的裂縫、海怪的膜和眼睛
        if (!ch && hi > minLine && (masks[OBJ.WATER] !== 0 || masks[OBJ.BOMB] !== 0 || masks[OBJ.BEAST] !== 0 || masks[OBJ.ALIEN] !== 0 || masks[OBJ.LORD] !== 0)) {
          ch = this.dot(v, hi) || this.line(v)
          ve = 0.5 * (avg + hi)
        }
        if (ch && ve > minLine * 0.5) put(out, tones, q, ch, m, ve)
        else ramp(out, tones, q, Math.max(avg, 0.55 * hi), m, solid[q])
      }
    }
  }

  /**
   * 第 (i, j) 格的 4 × 6 窗格：每個位置是哪個取樣點（畫面外的用最近的），順便記下哪些是潛水艇、岩石、海水…
   * （masks；edge.ts 的位元順序：第 b 列第 a 個是第 b * 4 + a 位）
   */
  private window(f: Field, i: number, j: number): void {
    const { win, masks } = this
    const { SW, so } = f
    const SH = f.H * SY
    masks.fill(0)
    for (let b = 0, s = 0; b < 6; b++) {
      const row = Math.max(0, Math.min(SH - 1, j * SY - 1 + b)) * SW
      for (let a = 0; a < 4; a++, s++) {
        const k = row + Math.max(0, Math.min(SW - 1, i * SX - 1 + a))
        win[s] = k
        masks[so[k]] |= 1 << s
      }
    }
  }

  /** 這一格裡 obj 的取樣點：平均亮度、最亮的那個的材質，寫到 bv、bm（這一格沒有的話：fallback 的一半、材質 -1） */
  private brightest(f: Field, base: number, obj: number, fallback: number): void {
    let sum = 0
    let n = 0
    let hv = -1
    let hm = 0
    for (let s = 0; s < SN; s++) {
      const k = base + (s >> 1) * f.SW + (s & 1)
      if (f.so[k] !== obj) continue
      sum += f.sv[k]
      n++
      if (f.sv[k] > hv) {
        hv = f.sv[k]
        hm = f.sm[k] & 0x7f
      }
    }
    this.bv = n === 0 ? fallback * 0.5 : sum / n
    this.bm = n === 0 ? -1 : hm
  }

  /**
   * 只有一兩個相鄰的取樣點亮（海雪的小顆粒）：照高度畫成 ' 或 .（跟描邊字比的話常常挑到 - _，像一條線）
   */
  private dot(v: Float32Array, hi: number): number {
    let lo = Infinity
    for (let s = 0; s < SN; s++) if (v[s] < lo) lo = v[s]
    const cut = lo + 0.5 * (hi - lo)
    let n = 0
    let sy = 0
    let first = -1
    for (let s = 0; s < SN; s++) {
      if (v[s] <= cut) continue
      if (first >= 0 && Math.abs((s >> 1) - (first >> 1)) + Math.abs((s & 1) - (first & 1)) > 1) return 0
      if (first < 0) first = s
      n++
      sy += s >> 1
    }
    if (n === 0 || n > 2) return 0
    return sy / n < 1.25 ? 39 : 46 // ' 或 .
  }

  /** 取樣點的明暗最像哪個描邊字（夠像才算，不然回傳 0） */
  private line(v: Float32Array): number {
    let mean = 0
    for (let s = 0; s < SN; s++) mean += v[s]
    mean /= SN
    let nrm = 0
    for (let s = 0; s < SN; s++) nrm += (v[s] - mean) ** 2
    nrm = Math.sqrt(nrm)
    if (nrm < 0.05) return 0
    let key = 0
    for (let s = 0; s < SN; s++) key = key * 16 + Math.max(0, Math.min(15, Math.trunc(((v[s] - mean) / nrm + 1) * 8)))
    const hit = this.cache.get(key)
    if (hit !== undefined) return hit
    const { E, codes } = this
    let best = 0
    let bs = 0.6
    for (let g = 0; g < codes.length; g++) {
      let sim = 0
      for (let s = 0; s < SN; s++) sim += (v[s] - mean) * E[g * SN + s]
      sim /= nrm
      if (sim > bs) {
        bs = sim
        best = codes[g]
      }
    }
    if (this.cache.size > 100000) this.cache.clear()
    this.cache.set(key, best)
    return best
  }
}
