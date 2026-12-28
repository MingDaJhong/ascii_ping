/**
 * 終點的海底基地：嵌在岩壁裡的船塢閘門（使用者要求的：機械重型門，人類的臨時據點）。厚重的裝甲門框、上面兩支油壓桿、
 * 左右兩片鋸齒咬合的門板（接縫貼著黃黑警示條、三根門栓），門框上一間亮著燈的管制室，有人在裡面走動。
 * 船靠近的時候門栓退開、警示燈轉、門往兩邊拉開，看得到裡面的船塢；船開進去以後門在它後面關上、鎖起來（level.ts 的 gate）。
 *
 * 畫在潛水艇後面、不會撞到；只有船進去以後，關上的門板會蓋住船（gateLeaf）。形狀全部在這裡算：
 * GPU 版（platform/gpu/glsl.ts 的 HOME_AT）公式一樣，數字從這裡填進去，改了這裡的公式要一起改那裡。
 * 座標：u 往裡面是正的（潛水艇從 -u 那一邊開過來）、v 從門檻往上；放在哪裡見 marks.ts。畫出來再放大 plan.home.s 倍（平常兩倍：
 *   門洞 36 公尺寬、35 公尺高，整扇門比船長得多）；人、欄杆的大小照放大兩倍以後看起來像真的來訂。
 * g：門開了多少（0～1），船進去了再加 GATE_IN（燈號、會不會蓋住船看這個）
 */
import { MAT } from '../grid'
import { blink } from '../sub'
import type { Spot } from './env'

export const GATE_IN = 2

export const HOME = {
  /** 整個佔的範圍（含兩邊接進岩石的管子、警示燈的光）：左右各多寬、最低、最高 */
  RX: 22, Y0: -14, Y1: 28,
  /** 門框：一半寬、底座一半寬、多高、上面兩個角切掉多少 */
  W: 15, FOOT: 16.4, TOP: 24, CUT: 5,
  /** 門洞：一半寬（上面、下面窄一點）、從哪裡開始變窄、多高、上面兩個角切掉多少 */
  OW: 9, OW1: 8, KINK: 7.5, OH: 17.5, OCUT: 2.2,
  /** 接縫的鋸齒：左右多少、上下一個週期；警示條多寬；門板全開的時候退多遠 */
  TOOTH: 1.3, PITCH: 8.75, HAZ: 1.7, SLIDE: 10.6,
  /** 門栓：最下面一根多高、隔多遠、多長（一半）、多粗（一半） */
  BOLT_V: 2.6, BOLT_D: 5.6, BOLT_L: 3.1, BOLT_R: 0.5,
  /** 門板的橫肋隔多遠；船塢裡面消失點多高 */
  RIB: 4.375, VP: 7.5,
  /** 管制室的窗戶：上下、一半寬 */
  WIN0: 19.5, WIN1: 21.6, WIN_W: 4.4,
  /** 油壓桿：多高、多粗（一半）、油缸從哪裡到哪裡、關門的時候桿子伸出來多長 */
  CYL_V: 25, CYL_R: 0.85, CYL0: 5.6, CYL1: 12, ROD: 4.4,
  /** 警示燈在哪裡 */
  WARN_U: 13.6, WARN_V: 22,
  /** 信標燈的桿子在哪裡、燈多高 */
  MAST_U: 0, MAST_V: 27.2,
  /** 船停進來的時候原點多高 */
  BERTH: 7,
} as const
const H = HOME
/** 門的中間離門檻多高（海圖、小聲納螢幕標在這裡） */
export const HOME_MID = 9

const put = (o: Spot, v: number, mat: number): Spot => {
  o.v = v
  o.mat = mat
  return o
}
const fr = (x: number): number => x - Math.floor(x)
const sat = (x: number): number => Math.max(0, Math.min(1, x))

/** 接縫在這個高度往左右彎多少（梯形的鋸齒：兩片門板互相咬住） */
const seam = (v: number): number => H.TOOTH * Math.max(-1, Math.min(1, 2.6 * (4 * Math.abs(fr(v / H.PITCH) - 0.5) - 1)))
/** 門洞在這個高度的一半寬 */
const holeW = (v: number): number => H.OW1 + (H.OW - H.OW1) * sat((v - H.KINK) / 2) - Math.max(0, v - H.OH + H.OCUT)

/** 這裡是不是關過來的門板（船進去以後蓋住船） */
export function gateLeaf(u: number, v: number, g: number): boolean {
  return v >= 0 && v < H.OH && Math.abs(u) < holeW(v) && Math.abs(u - seam(v)) > H.SLIDE * (g % GATE_IN)
}

/** 圓柱（管子、油缸）的明暗：q 離中線多遠（-1～1），上面亮 */
const tube = (q: number): number => 0.2 + 0.42 * Math.max(0, 1 - (q - 0.35) * (q - 0.35) * 1.6)

/** 基地在 (u, v) 的樣子（從前面的東西往後面找，找到就停）；mps：取樣點多大（細線至少一個取樣點寬） */
export function homeAt(u: number, v: number, t: number, mps: number, gate: number, o: Spot): Spot {
  put(o, 0, 0)
  if (Math.abs(u) > H.RX || v < H.Y0 || v > H.Y1) return o
  const e = 0.55 * mps
  const a = Math.abs(u)
  const g = gate % GATE_IN
  const moving = g > 0 && g < 1
  // 燈號：關著是紅的、正在動是一閃一閃的琥珀色、開好了（或船進來、鎖好了）是綠的
  const sig = moving ? MAT.EMBER : g > 0 || gate >= GATE_IN ? MAT.NAV_G : MAT.NAV_R
  const sigV = moving ? 0.25 + 0.75 * blink(t, 0.7, 0.35, 0) : 0.8

  const hw = holeW(v)
  if (v >= 0 && v < H.OH && a < hw) {
    // ── 門洞裡面 ──
    const d = Math.min(hw - a, H.OH - v)
    if (d < 0.35) return put(o, 0.07, MAT.HULL)
    // 門栓：開門的時候最先退開
    const bl = H.BOLT_L * (1 - Math.min(1, 7 * g))
    if (bl > 0.05 && a < bl) {
      const k = Math.floor((v - H.BOLT_V) / H.BOLT_D + 0.5)
      const dv = Math.abs(v - H.BOLT_V - H.BOLT_D * k)
      if (k >= 0 && k < 3 && dv < H.BOLT_R + 0.2) {
        if (dv > H.BOLT_R || a > bl - 0.2) return put(o, 0.06, MAT.HULL)
        return put(o, a > bl - 0.75 ? 0.85 : 0.35 + 0.4 * (1 - dv / H.BOLT_R), MAT.HULL)
      }
    }
    const s = u - seam(v)
    const ds = Math.abs(s) - H.SLIDE * g
    if (ds > 0) {
      // 門板：亮的邊、黃黑警示條、一格一格的裝甲板（橫肋、直的溝、鉚釘）
      if (ds < Math.max(0.2, 1.5 * e)) return put(o, g > 0 ? 0.85 : 0.05, MAT.HULL)
      if (ds < H.HAZ) return fr((v + ds) / 1.6) < 0.5 ? put(o, 0.52, MAT.LOOT) : put(o, 0.06, MAT.HULL)
      if (ds < H.HAZ + 0.28) return put(o, 0.62, MAT.HULL)
      const q = fr(v / H.RIB) * H.RIB
      if (q < 0.4) return put(o, 0.6, MAT.HULL)
      if (q < 0.75) return put(o, 0.07, MAT.HULL)
      const c = ds - H.HAZ
      const p = Math.abs(fr(c / 2.6) - 0.5) * 2.6
      if (p < Math.max(0.09, 0.8 * e)) return put(o, 0.1, MAT.HULL)
      if (q > 3.5 && q < 3.9 && Math.abs(fr(c / 0.65) - 0.5) < 0.22) return put(o, 0.55, MAT.HULL)
      return put(o, 0.26 + 0.05 * q, MAT.HULL)
    }
    // 船塢裡面：一點透視的通道，往裡面越來越亮；一圈一圈的骨架、天花板的燈管、地上兩條軌道
    const L = Math.min(1, 3 * g)
    const pv = (v - H.VP) / (v > H.VP ? H.OH - H.VP : H.VP)
    const pu = a / H.OW
    const r = Math.max(pu, Math.abs(pv))
    if (r < 0.2) return put(o, L * (Math.abs(fr(v / 0.8) - 0.5) < 0.12 ? 0.45 : 0.9), MAT.PORT)
    const z = 1 / r
    if (pv > pu && pu < 0.16 * r) return put(o, L * (fr(1.5 * z) < 0.7 ? 1 : 0.3), MAT.LAMP)
    if (fr(1.5 * z + 0.2) < 0.26) return put(o, L * (0.34 + 0.3 * (1 - r)), MAT.HULL)
    if (-pv > pu && Math.abs(pu / r - 0.5) < 0.07) return put(o, L * 0.6, MAT.HULL)
    return put(o, L * (0.12 + 0.3 * (1 - r)), pv > pu || -pv > pu ? MAT.HULL : MAT.PORT)
  }

  // ── 門框 ──
  const out = v < 2.2 ? H.FOOT : Math.max(H.W, H.FOOT - 1.2 * (v - 2.2))
  const D = Math.min(out - Math.max(0, v - H.TOP + H.CUT) * 0.9 - a, H.TOP - v)
  if (v >= 0 && D > 0) {
    // 往門洞一層一層退進去：亮的邊、溝、再一條邊、一圈燈號
    const di = Math.max(a - hw, v - H.OH)
    if (di < 0.32) return put(o, 0.72, MAT.HULL)
    if (di < 0.95) return put(o, 0.09, MAT.HULL)
    if (di < 1.2) return put(o, 0.5, MAT.HULL)
    if (di < 1.75 && v > 1.2) {
      const p = v > H.OH ? u : v
      return di > 1.32 && di < 1.68 && fr(p / 1.5) < 0.62 ? put(o, sigV, sig) : put(o, 0.12, MAT.HULL)
    }
    if (D < Math.max(0.26, 2 * e)) return put(o, 0.7, MAT.HULL)
    // 管制室：上下兩層窗戶，每一層有一個人在裡面走動（放大兩倍以後大約 1.7 公尺高）
    if (v > H.WIN0 - 0.3 && v < H.WIN1 + 0.3 && a < H.WIN_W + 0.3) {
      if (v < H.WIN0 || v > H.WIN1 || a > H.WIN_W) return put(o, 0.62, MAT.HULL)
      const up = v > H.WIN1 - 1 ? 1 : 0
      const dv = v - (up > 0 ? H.WIN1 - 1 : H.WIN0)
      if (Math.abs(fr(u / 1.1) - 0.5) * 1.1 > 0.55 - Math.max(0.07, e) || (up === 0 && dv > 0.98)) return put(o, 0.14, MAT.HULL)
      const p = u - 3.1 * Math.sin((0.19 - 0.05 * up) * t + 2 * up)
      if (Math.abs(p) < 0.16 && dv < 0.56) return put(o, 0.12, MAT.HULL_RUST)
      if (p * p + (dv - 0.7) * (dv - 0.7) < 0.024) return put(o, 0.12, MAT.HULL_RUST)
      return put(o, up > 0 ? 0.92 : 0.8, MAT.PORT)
    }
    // 兩根柱子上的東西：左邊百葉、右邊兩顆圓燈，下面都有一片檢修的蓋子
    const c = a - 12.7
    if (u < 0 && Math.abs(c) < 1.2 && v > 9.4 && v < 13.4) return put(o, fr(v / 0.66) < 0.5 ? 0.55 : 0.05, MAT.HULL)
    if (u > 0 && v > 9 && v < 13.6) {
      const dv = v < 11.3 ? v - 10.1 : v - 12.5
      const q = Math.sqrt(c * c + dv * dv)
      if (q < 0.9) return q < 0.6 ? put(o, sigV, sig) : put(o, 0.6, MAT.HULL)
    }
    if (Math.abs(c) < 1.3 && v > 3.2 && v < 7) {
      if (Math.abs(c) > 1.3 - Math.max(0.12, e) || v < 3.35 || v > 6.85) return put(o, 0.52, MAT.HULL)
      if (Math.abs(c + 0.7) < 0.14 && v > 4.4 && v < 5.8) return put(o, 0.75, MAT.HULL)
      return put(o, 0.2, MAT.HULL)
    }
    // 裝甲板的接縫：下面一條亮邊；板子下面流下來的鏽
    if (v < H.OH && Math.abs(a - 11) < Math.max(0.1, 0.8 * e)) return put(o, 0.08, MAT.HULL)
    const j = v - (v > 14.6 ? (v > 18.6 ? 18.6 : 14.6) : v > 8.2 ? 8.2 : 2.6)
    if (j >= 0 && j < 0.24) return put(o, 0.08, MAT.HULL)
    if (j < 0 && j > -0.24) return put(o, 0.5, MAT.HULL)
    const rust = Math.sin(5.3 * u) + Math.sin(2.1 * u + 1)
    if (rust > 1.2 && fr((v + 1.1) / 5.2) > 0.75 - 0.25 * (rust - 1.2)) return put(o, 0.26, MAT.HULL_RUST)
    return put(o, 0.3 + 0.006 * v + (D < 1 ? 0.12 : 0), MAT.HULL)
  }

  // 門檻：一條踏板、一排往門口亮過去的引導燈
  if (v < 0 && v > -1.3 && a < H.FOOT + 0.6) {
    if (v > -0.3) return put(o, 0.66, MAT.HULL)
    const k = Math.floor(a / 2.2)
    if (v < -0.5 && v > -1 && Math.abs(a - 2.2 * k - 1.1) < 0.4) return put(o, 0.25 + 0.75 * blink(t, 1.8, 0.2, 0.2 * k), MAT.LAMP)
    return put(o, 0.22, MAT.HULL)
  }
  // 地基的柱子、斜撐（底下的岩石高高低低，露出來才看得到）
  if (v <= -1.3) {
    const p = Math.abs(a - 9)
    if (p > 3.4 && p < 5.2) return put(o, p < 3.65 || p > 4.95 ? 0.42 : 0.24, MAT.HULL)
    if (p <= 3.4 && Math.abs(fr((v + p) / 6) - 0.5) * 6 < 0.3) return put(o, 0.24, MAT.HULL_RUST)
    return o
  }

  // 門框頂上的欄杆（跟人一樣高：看得出門有多大）
  if (v >= H.TOP && v < H.TOP + 0.6 && a < H.CYL0 - 0.2) {
    if (v > H.TOP + 0.52 - e || Math.abs(fr(u / 0.6) - 0.5) * 0.6 < Math.max(0.04, 0.6 * e)) return put(o, 0.4, MAT.HULL)
  }
  // 油壓桿：門關著的時候桿子伸出來，開門就縮回去
  const cv = (v - H.CYL_V) / H.CYL_R
  if (v > H.TOP && Math.abs(cv) < 1) {
    if (a > H.CYL0 && a < H.CYL1) {
      const p = Math.min(a - H.CYL0, H.CYL1 - a)
      return put(o, p < 0.5 || Math.abs(a - 8.8) < 0.3 ? 0.7 : tube(cv), MAT.HULL)
    }
    const q = a - H.CYL0 + H.ROD * (1 - 0.8 * g)
    if (q > 0 && a < H.CYL0 && Math.abs(cv) < (q < 0.6 ? 0.8 : 0.4)) return put(o, q < 0.6 ? 0.5 : 0.8, MAT.HULL)
  }
  // 兩邊：接進岩石的粗管子（一節一節的法蘭）、貼著門框的電纜和夾子
  if (a > H.W - 0.2) {
    const p = v > 10 ? (v - 15.6) / 0.6 : (v - 5) / 0.95
    if (Math.abs(p) < 1.35) {
      if (fr(a / 2.8) < 0.16) return put(o, 0.6, MAT.HULL)
      if (Math.abs(p) < 1) return put(o, tube(p), v > 10 ? MAT.HULL_RUST : MAT.HULL)
    }
    if (v > 2 && v < 18.6 && a < H.W + 1.1) {
      if (Math.abs(fr(v / 5) - 0.5) < 0.12) return put(o, 0.5, MAT.HULL)
      if (Math.abs(a - H.W - 0.55) < Math.max(0.2, e)) return put(o, 0.32, MAT.HULL)
    }
  }
  // 警示燈：門在動的時候一邊一盞，光柱繞著轉
  const du = a - H.WARN_U
  const dv = v - H.WARN_V
  const q = Math.sqrt(du * du + dv * dv)
  if (q < 0.65) return put(o, moving ? 1 : 0.3, MAT.EMBER)
  let glow = 0
  if (moving && q < 8) {
    const x = Math.cos(5 * t)
    const y = Math.sin(5 * t)
    if (Math.abs(du * y - dv * x) < 0.3 + 0.16 * q) glow = 0.42 * (1 - q / 8)
  }
  if (glow > 0.02) return put(o, glow, MAT.EMBER)
  // 門裡面、管制室的光映在四周的水裡
  const gx = Math.max(0, a - 13)
  const gy = Math.max(0, v - 22, -v)
  const k = 1 - Math.sqrt(gx * gx + gy * gy) / 7
  return k > 0 ? put(o, (0.05 + 0.08 * g) * k * k, MAT.BEAM) : o
}
