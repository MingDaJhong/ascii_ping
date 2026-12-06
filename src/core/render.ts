/**
 * 把世界畫成一格畫面的中間結果（Field：每個取樣點多亮、是什麼東西），還沒挑字。
 *
 * 順序（後面的蓋前面的）：
 *   1. 每個字一格算的、變化很慢的光：探照燈的光柱（會被岩石擋住）、波前後面淡淡的餘光
 *   2. 海水、岩石：岩石的亮度 = 回波記憶（聲納掃過的地方）+ 探照燈照到的。離岩壁很遠的格子整格一樣，
 *      只有靠近岩壁的格子才一個取樣點一個取樣點算
 *   3. 聲納的波前、漣漪：只算波前附近那一圈（每一列算出圓跟這一列交在哪兩段），被岩石擋住的地方很暗
 *   4. 後面兩層海雪、魚的回波、魚（探照燈照到才看得見）
 *   5. 潛水艇（波前剛發出來掃過船身時，船身亮一圈）
 *   6. 氣泡、最前面一層海雪
 *   7. 每一格：平均亮度、材質、要不要細分挑字（field.ts 的 resolve）
 *
 * 畫面看到多大：寬 × 高大約 VIEW_AREA 平方公尺（照畫面比例分），所以直的手機、寬的螢幕看到的潛水艇差不多大。
 * 密度調高時看到的範圍不變，取樣點變小：同一個世界畫得更細
 */
import { ASPECT, MAT } from './grid'
import { type Field, makeField, OBJ, resolve, SX, SY } from './field'
import { clamp, hashInt, smoothstep, vnoise2 } from './noise'
import { eachSnow, SNOW_LAYERS } from './ocean'
import { blipDecay, echoDecayFast, RANGE, RING_TAIL, ringAmp, ringProfile, SPEED, type Ping } from './sonar'
import { HIT, LAMP_U, LAMP_V, SubSprite, subBounds, toWorld } from './sub'
import { CHUNK, CHUNK_M, ROWS, TEX, Y0 } from './terrain'
import type { World } from './world'

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export const VIEW_AREA = 6400
export const VIEW_MIN = 44
export const VIEW_MAX = 132

/** 畫面 W × H 格看得到多寬（公尺） */
export function viewWidth(W: number, H: number): number {
  const aspect = W / (H * ASPECT)
  return clamp(Math.sqrt(VIEW_AREA * aspect), VIEW_MIN, VIEW_MAX)
}

// 探照燈
const BEAM_RAYS = 96
const BEAM_HALF = 0.3 // 光錐的半角（弧度）
const BEAM_RANGE = 54
const BEAM_PEN = 2.2 // 照進岩石表面多深
const BEAM_I = 0.6
const BEAM_TILT = -0.2 // 往下斜

/** 波前剖面表最多幾格 */
const PROF_MAX = 4096

/** 回波從岩壁表面往裡面亮多深（公尺）：亮度照 (1 + 深度 / SKIN_FADE)² 遞減 */
const SKIN_FADE = 2.2

const CH_LT = 60 // '<'
const CH_GT = 62 // '>'
const CH_DOT = 46 // '.'
const CH_O = 111 // 'o'

export class Renderer {
  field: Field = makeField(1, 1)
  private beam = new Float32Array(1)
  private haze = new Float32Array(1)
  private beamHit = new Float32Array(BEAM_RAYS)
  /** 畫面左上角的世界座標、一個取樣點幾公尺 */
  x0 = 0
  y0 = 0
  mps = 1
  private readonly tmp = { x: 0, y: 0 }
  private readonly sprite = new SubSprite()
  private readonly prof = new Float32Array(PROF_MAX)

  /** densK：密度設定（1～2.5），海雪的數量跟著多一點 */
  render(w: World, W: number, H: number, densK = 1): Field {
    if (W !== this.field.W || H !== this.field.H) {
      this.field = makeField(W, H)
      this.beam = new Float32Array(W * H)
      this.haze = new Float32Array(W * H)
    }
    const f = this.field
    const SW = W * SX
    const SH = H * SY
    const viewW = viewWidth(W, H)
    w.viewW = viewW
    const mps = viewW / SW
    f.mps = mps
    this.mps = mps
    this.x0 = w.cam.x - (SW / 2) * mps
    this.y0 = w.cam.y + (SH / 2) * mps
    const T = this.times
    let t0 = now()
    const lap = (k: number): void => {
      const t1 = now()
      T[k] = T[k] * 0.9 + (t1 - t0) * 0.1
      t0 = t1
    }
    f.glyph.fill(0)
    f.solid.fill(0)
    f.sr.fill(0)
    // 先整片當成全黑的海水（整片填很快），之後只寫有東西的取樣點
    f.sv.fill(0)
    f.sm.fill(MAT.WATER)
    f.so.fill(OBJ.WATER)
    this.lightBeam(w)
    lap(0)
    this.base(w)
    lap(1)
    for (const p of w.pings) this.ring(w, p)
    lap(2)
    const snowK = 0.8 + 0.3 * densK
    this.snow(w, 0, snowK)
    this.snow(w, 1, snowK)
    this.blips(w)
    this.fish(w)
    lap(3)
    this.sub(w)
    lap(4)
    this.bubbles(w)
    this.snow(w, 2, snowK)
    resolve(f)
    lap(5)
    return f
  }

  /** 每個步驟花多久（毫秒，平滑過；除錯用）：光、底（海水岩石）、波前、海雪和魚、潛水艇、最後 */
  readonly times = new Float32Array(6)
  static readonly TIME_NAMES = ['光', '底', '波前', '雪魚', '船', '收尾']

  /** 世界座標 → 取樣點（超出畫面回傳 -1） */
  private sampleOf(x: number, y: number): number {
    const i = Math.floor((x - this.x0) / this.mps)
    const j = Math.floor((this.y0 - y) / this.mps)
    const f = this.field
    if (i < 0 || j < 0 || i >= f.SW || j >= f.H * SY) return -1
    return j * f.SW + i
  }

  /** 取樣點 → 第幾格 */
  private cellOf(idx: number): number {
    const f = this.field
    const i = idx % f.SW
    const j = (idx - i) / f.SW
    return (j >> 2) * f.W + (i >> 1)
  }

  // ── 1. 探照燈 ───────────────────────────────────────────────────
  private lightBeam(w: World): void {
    const { field: f, beam, haze } = this
    beam.fill(0)
    haze.fill(0)
    if (!w.sub.light) return
    const pose = w.pose()
    toWorld(pose, LAMP_U + 0.15, LAMP_V, this.tmp)
    const lx = this.tmp.x
    const ly = this.tmp.y
    const a = pose.pitch + BEAM_TILT + 0.035 * Math.sin(w.t * 0.4)
    const dx = Math.cos(a)
    const dy = Math.sin(a)
    // 光被岩石擋住：光錐裡每個方向走到岩石為止
    const span = BEAM_HALF + 0.08
    for (let k = 0; k < BEAM_RAYS; k++) {
      const off = -span + (2 * span * k) / (BEAM_RAYS - 1)
      const ca = Math.cos(a + off)
      const sa = Math.sin(a + off)
      this.beamHit[k] = w.terrain.march(lx, ly, ca, sa, BEAM_RANGE + 3)
    }
    const { W, H } = f
    const mps = this.mps
    const t = w.t
    // 只看光錐的範圍（燈的位置 + 最遠的那一圈弧）
    let bx0 = lx
    let bx1 = lx
    let by0 = ly
    let by1 = ly
    for (let k = 0; k <= 8; k++) {
      const ang = a - span + (span * k) / 4
      const ex = lx + BEAM_RANGE * Math.cos(ang)
      const ey = ly + BEAM_RANGE * Math.sin(ang)
      bx0 = Math.min(bx0, ex)
      bx1 = Math.max(bx1, ex)
      by0 = Math.min(by0, ey)
      by1 = Math.max(by1, ey)
    }
    const i0 = Math.max(0, Math.floor((bx0 - this.x0) / (SX * mps)))
    const i1 = Math.min(W - 1, Math.ceil((bx1 - this.x0) / (SX * mps)))
    const j0 = Math.max(0, Math.floor((this.y0 - by1) / (SY * mps)))
    const j1 = Math.min(H - 1, Math.ceil((this.y0 - by0) / (SY * mps)))
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 - (j * SY + SY / 2) * mps
      for (let i = i0; i <= i1; i++) {
        const q = j * W + i
        const x = this.x0 + (i * SX + SX / 2) * mps
        const ex = x - lx
        const ey = y - ly
        const along = ex * dx + ey * dy
        if (along <= 0) continue
        const r = Math.hypot(ex, ey)
        if (r > BEAM_RANGE) continue
        const off = Math.atan2(ex * dy - ey * dx, along)
        const ao = Math.abs(off)
        if (ao > span) continue
        const hit = this.beamHit[Math.round(((off + span) / (2 * span)) * (BEAM_RAYS - 1))]
        let occl = 1
        if (r > hit) {
          if (r > hit + BEAM_PEN) continue
          occl = Math.exp(-(r - hit) / 0.9)
        }
        const ang = smoothstep(BEAM_HALF + 0.06, BEAM_HALF - 0.1, ao) * (1 - 0.35 * (ao / BEAM_HALF) ** 2)
        const fr = 1 - r / BEAM_RANGE
        const fall = (fr * Math.sqrt(fr)) / (1 + 0.03 * r)
        // 一道一道的光束（水裡的顆粒反光），順著光的方向拉長、慢慢飄：照到的東西亮度跟著一點點起伏，
        // 水裡看得到的光（haze）起伏大很多
        const streak = vnoise2(off * 15 + t * 0.08, r * 0.06 - t * 0.03, 23)
        const base = BEAM_I * ang * fall * occl
        beam[q] = base * (0.8 + 0.25 * streak)
        haze[q] = base * (0.15 + 0.85 * streak * streak)
      }
    }
  }

  // ── 2. 海水、岩石 ────────────────────────────────────────────────
  private base(w: World): void {
    const { field: f, beam, haze } = this
    const { W, H, SW, sv, sm, so } = f
    const { terrain } = w
    const mps = this.mps
    const t = w.t
    const hd = Math.sqrt(5) * mps // 格子中心到角落
    const cw = SX * mps // 一格多寬
    let ck = NaN
    let ch: ReturnType<typeof terrain.chunk> | null = null
    for (let j = 0; j < H; j++) {
      const yc = this.y0 - (j * SY + SY / 2) * mps
      // 整格都是海水的格子：離岩壁 d 公尺的話，往右 0.8 d 公尺以內一定也是海水，直接跳過（不用每格查距離）
      let clearTo = -1
      for (let i = 0; i < W; i++) {
        const q = j * W + i
        const s0 = j * SY * SW + i * SX
        let d = Infinity
        if (i > clearTo) {
          const xc = this.x0 + (i * SX + SX / 2) * mps
          d = terrain.sdf(xc, yc)
          if (d > hd + 0.05) clearTo = i + Math.floor((0.8 * d - hd - 0.05) / cw)
        }
        const wv = haze[q] * 0.24
        const wm = wv > 0 ? MAT.BEAM : MAT.WATER
        if (i <= clearTo) {
          // 整格都是海水（預設就是全黑的海水，探照燈照到才要寫）
          if (wv > 0) {
            for (let sy = 0; sy < SY; sy++) {
              const k = s0 + sy * SW
              sv[k] = sv[k + 1] = wv
              sm[k] = sm[k + 1] = wm
            }
          }
          continue
        }
        const bq = beam[q]
        if (d < -(SKIN_FADE + hd) && bq < 0.004) {
          // 整格都在岩石深處，沒有回波、沒有光
          for (let sy = 0; sy < SY; sy++) {
            const k = s0 + sy * SW
            sm[k] = sm[k + 1] = MAT.ROCK
            so[k] = so[k + 1] = OBJ.ROCK
          }
          continue
        }
        for (let sy = 0; sy < SY; sy++) {
          const y = this.y0 - (j * SY + sy + 0.5) * mps
          for (let sx = 0; sx < SX; sx++) {
            const k = s0 + sy * SW + sx
            const x = this.x0 + (i * SX + sx + 0.5) * mps
            const ds = terrain.sdf(x, y)
            if (ds >= 0) {
              sv[k] = wv
              sm[k] = wm
              continue
            }
            // 岩石：回波記憶（最近的一格）
            const kk = Math.floor(x / CHUNK_M)
            if (kk !== ck) {
              ck = kk
              ch = terrain.has(kk) ? terrain.chunk(kk) : null
            }
            let ev = 0
            let age = 1e9
            if (ch) {
              const a = Math.min(CHUNK - 1, Math.floor((x - kk * CHUNK_M) / TEX))
              const b = Math.max(0, Math.min(ROWS - 1, Math.floor((y - Y0) / TEX)))
              const e = b * CHUNK + a
              const A = ch.echoA[e]
              if (A > 0) {
                age = t - ch.echoT[e]
                // 顆粒：每個地形格（25 公分）一個亂數，像聲納影像的斑點
                // 越往岩石裡越暗（表面最亮，SKIN_FADE 公尺深就沒了）
                if (age >= 0) {
                  const z = 1 + ds / SKIN_FADE
                  if (z > 0) ev = A * echoDecayFast(age) * z * z * (0.4 + 0.9 * (hashInt(a + kk * CHUNK, b, 29) >>> 22) / 1023)
                }
              }
            }
            // 探照燈照到的岩石（照進表面一點點，越深越暗）
            const lit = bq > 0.004 ? bq * 1.9 * (0.5 + 0.65 * vnoise2(x * 1.1, y * 1.1, 41)) * Math.exp(ds / 1.6) : 0
            sv[k] = ev + lit
            sm[k] = ev >= lit ? (age < 0.35 ? MAT.ECHO_HOT : MAT.ECHO) : MAT.ROCK
            so[k] = OBJ.ROCK
          }
        }
      }
    }
  }

  // ── 3. 聲納的波前 ───────────────────────────────────────────────
  private ring(w: World, p: Ping): void {
    const f = this.field
    const { SW, sv, sm, so, sr } = f
    const SH = f.H * SY
    const mps = this.mps
    const R = p.radius(w.t)
    const A = ringAmp(R)
    if (A < 0.005 || R <= 0) return
    const wf = Math.max(0.2, 1.1 * mps) // 波前的厚度：大約一個取樣點（密度高的時候波前跟著變細）
    const rin = Math.max(0, R - RING_TAIL)
    const rout = R + 3 * wf
    // 剖面先算成一張表（每個取樣點查表，不用每個都算 exp）：u 從 -RING_TAIL 到 3 wf，每 mps / 4 一格
    const du = mps / 4
    const nP = Math.min(PROF_MAX, Math.ceil((RING_TAIL + 3 * wf) / du) + 2)
    const prof = this.prof
    for (let k = 0; k < nP; k++) prof[k] = A * ringProfile(-RING_TAIL + k * du, wf)
    const inv = 1 / du
    const rin2 = rin * rin
    const rout2 = rout * rout
    const bit = 1 << (p.id & 7)
    const { ox, oy } = p
    const j0 = Math.max(0, Math.floor((this.y0 - (oy + rout)) / mps))
    const j1 = Math.min(SH - 1, Math.ceil((this.y0 - (oy - rout)) / mps))
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 - (j + 0.5) * mps
      const dy = y - oy
      const dy2 = dy * dy
      if (dy2 >= rout2) continue
      const xo = Math.sqrt(rout2 - dy2)
      const xi = dy2 < rin2 ? Math.sqrt(rin2 - dy2) : 0
      const cx = (ox - this.x0) / mps - 0.5 // 圓心在第幾個取樣點（小數）
      const aL = Math.max(0, Math.ceil(cx - xo / mps))
      const bL = Math.min(SW - 1, Math.floor(cx - xi / mps))
      let aR = Math.max(0, Math.ceil(cx + xi / mps))
      const bR = Math.min(SW - 1, Math.floor(cx + xo / mps))
      if (aR <= bL) aR = bL + 1
      for (let side = 0; side < 2; side++) {
        const ia = side === 0 ? aL : aR
        const ib = side === 0 ? bL : bR
        for (let i = ia; i <= ib; i++) {
          const k = j * SW + i
          const dx = this.x0 + (i + 0.5) * mps - ox
          const r = Math.sqrt(dx * dx + dy2)
          if (r < R) sr[k] |= bit
          if (so[k] !== OBJ.WATER) continue
          const u = r - R
          const pk = ((u + RING_TAIL) * inv + 0.5) | 0
          if (pk < 0 || pk >= nP) continue
          let fv = prof[pk]
          if (fv < 0.004) continue
          fv *= p.shade(dx, dy, r)
          const before = sv[k]
          sv[k] = before + fv
          if (fv > 0.05 && fv > before * 0.6) sm[k] = u > -0.8 - wf ? MAT.RING : MAT.WAKE
        }
      }
    }
  }

  // ── 4. 海雪 ─────────────────────────────────────────────────────
  private snow(w: World, layer: number, densK: number): void {
    const f = this.field
    const { sv, sm, so } = f
    const L = SNOW_LAYERS[layer]
    const x1 = this.x0 + f.SW * this.mps
    const yb = this.y0 - f.H * SY * this.mps
    const t = w.t
    const pings = w.pings
    eachSnow(L, w.cam.x, w.cam.y, this.x0, yb, x1, this.y0, t, densK, (x, y, b, bio) => {
      const k = this.sampleOf(x, y)
      if (k < 0) return
      if (!L.front && so[k] !== OBJ.WATER) return
      const lit = this.beam[this.cellOf(k)] * 2.6
      // 聲納的波前掃過：亮一下（水裡的小顆粒也會反射聲波）
      let flash = 0
      for (const p of pings) {
        const dx = x - p.ox
        const dy = y - p.oy
        const r = Math.sqrt(dx * dx + dy * dy)
        const age = t - p.t0 - r / SPEED
        if (age < 0 || age > 1.4 || r > RANGE) continue
        const fl = ringAmp(r) * 0.95 * Math.exp(-age / 0.28) * (p.shade(dx, dy, r) > 0.5 ? 1 : 0.15)
        if (fl > flash) flash = fl
      }
      const v = b + lit + flash + bio * 0.9
      if (v <= sv[k]) return
      sv[k] = v
      sm[k] = flash > lit && flash > b ? MAT.RING : lit > b ? MAT.SNOW_LIT : bio > 0.2 ? MAT.BIO : MAT.SNOW
    })
  }

  // ── 4. 魚的回波、魚 ─────────────────────────────────────────────
  private blips(w: World): void {
    const f = this.field
    const { sv, sm, so } = f
    const { blips } = w
    const mps = this.mps
    const rad = Math.max(0.6, 1.2 * mps) // 回波的點至少半個字寬（太小的話看不出是魚群）
    const n = Math.ceil(rad / mps)
    for (let b = 0; b < blips.n; b++) {
      const v0 = blips.a[b] * blipDecay(w.t - blips.t[b]) * 1.6
      if (v0 < 0.02) continue
      const bx = blips.x[b]
      const by = blips.y[b]
      const ci = Math.floor((bx - this.x0) / mps)
      const cj = Math.floor((this.y0 - by) / mps)
      for (let dj = -n; dj <= n; dj++) {
        for (let di = -n; di <= n; di++) {
          const i = ci + di
          const j = cj + dj
          if (i < 0 || j < 0 || i >= f.SW || j >= f.H * SY) continue
          const x = this.x0 + (i + 0.5) * mps
          const y = this.y0 - (j + 0.5) * mps
          const d = Math.hypot(x - bx, y - by)
          if (d > rad + 0.5 * mps) continue
          const k = j * f.SW + i
          if (so[k] !== OBJ.WATER) continue
          const v = v0 * (d < rad ? 1 : 0.5)
          if (v > sv[k]) {
            sv[k] = v
            sm[k] = MAT.BLIP
          }
        }
      }
    }
  }

  private fish(w: World): void {
    const f = this.field
    const { sv, sm, so, glyph } = f
    for (let n = 0; n < w.fishN; n++) {
      const fi = w.fish[n]
      const k = this.sampleOf(fi.x, fi.y)
      if (k < 0 || so[k] !== OBJ.WATER) continue
      const q = this.cellOf(k)
      const lit = this.beam[q]
      if (lit < 0.03) continue // 只有探照燈照到才看得見
      const v = Math.min(1.1, 0.2 + lit * 3.2)
      if (v > sv[k]) {
        sv[k] = v
        sm[k] = MAT.FISH
      }
      glyph[q] = fi.dir > 0 ? CH_GT : CH_LT
    }
  }

  // ── 5. 潛水艇 ───────────────────────────────────────────────────
  private sub(w: World): void {
    const f = this.field
    const { SW, sv, sm, so, solid } = f
    const SH = f.H * SY
    const pose = w.pose()
    const mps = this.mps
    const [bx0, by0, bx1, by1] = subBounds(pose)
    const i0 = Math.max(0, Math.floor((bx0 - this.x0) / mps))
    const i1 = Math.min(SW - 1, Math.ceil((bx1 - this.x0) / mps))
    const j0 = Math.max(0, Math.floor((this.y0 - by1) / mps))
    const j1 = Math.min(SH - 1, Math.ceil((this.y0 - by0) / mps))
    const c = Math.cos(pose.pitch)
    const s = Math.sin(pose.pitch)
    // 剛發出去的波前掃過船身：船身亮一圈
    const sweep: Ping[] = []
    for (const p of w.pings) if (p.radius(w.t) < 45) sweep.push(p)
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 - (j + 0.5) * mps
      const dy = y - pose.y
      for (let i = i0; i <= i1; i++) {
        const x = this.x0 + (i + 0.5) * mps
        const dx = x - pose.x
        const u = dx * c + dy * s
        const v = -dx * s + dy * c
        if (!this.sprite.shade(u, v, pose, mps)) continue
        let val = HIT.v
        let m = HIT.m
        for (const p of sweep) {
          const R = p.radius(w.t)
          const z = (Math.hypot(x - p.ox, y - p.oy) - R) / 1.3
          const g = 0.55 * ringAmp(R) * Math.exp(-z * z)
          if (g > 0.01) {
            val += g
            if (g > 0.18) m = MAT.RING
          }
        }
        const k = j * SW + i
        sv[k] = val
        sm[k] = m
        so[k] = OBJ.SUB
        solid[(j >> 2) * f.W + (i >> 1)] = 1
      }
    }
  }

  // ── 6. 氣泡 ─────────────────────────────────────────────────────
  private bubbles(w: World): void {
    const f = this.field
    const { sv, sm, so, glyph } = f
    const b = w.bubbles
    const mps = this.mps
    const t = w.t
    for (let n = 0; n < b.n; n++) {
      const x = b.x[n]
      const y = b.y[n]
      const k = this.sampleOf(x, y)
      if (k < 0 || so[k] !== OBJ.WATER) continue // 剛冒出來、還在螺旋槳後面的不畫（不要蓋到潛水艇上）
      const q = this.cellOf(k)
      if (f.solid[q]) continue
      const fade = Math.min(1, (b.life[n] - b.age[n]) / 0.6)
      let flash = 0
      for (const p of w.pings) {
        const r = Math.hypot(x - p.ox, y - p.oy)
        const age = t - p.t0 - r / SPEED
        if (age >= 0 && age < 1) flash = Math.max(flash, ringAmp(r) * 0.8 * Math.exp(-age / 0.3))
      }
      const v = (0.42 + this.beam[q] * 2.2 + flash) * fade
      const rs = b.r[n] / mps // 半徑是幾個取樣點
      if (rs < 1.1) {
        if (v > sv[k]) {
          sv[k] = v
          sm[k] = MAT.BUBBLE
        }
        // 小氣泡畫成一個字（格子比氣泡大的時候，挑字挑不出圓的）
        if (!glyph[q] || glyph[q] === CH_DOT) glyph[q] = b.r[n] > 0.13 ? CH_O : CH_DOT
      } else {
        // 大氣泡（格子很密的時候）：畫一圈亮邊
        const n2 = Math.ceil(rs + 1)
        const ci = k % f.SW
        const cj = (k - ci) / f.SW
        for (let dj = -n2; dj <= n2; dj++) {
          for (let di = -n2; di <= n2; di++) {
            const i = ci + di
            const j = cj + dj
            if (i < 0 || j < 0 || i >= f.SW || j >= f.H * SY) continue
            const d = Math.hypot(this.x0 + (i + 0.5) * mps - x, this.y0 - (j + 0.5) * mps - y) / mps
            const rim = Math.exp(-((d - rs) ** 2) / 0.5)
            const vv = v * (rim + (d < rs ? 0.15 : 0))
            const kk = j * f.SW + i
            if (vv > 0.05 && vv > sv[kk]) {
              sv[kk] = vv
              sm[kk] = MAT.BUBBLE
            }
          }
        }
      }
    }
  }
}
