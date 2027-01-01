/**
 * 終點的海底基地：嵌在岩壁裡的船塢閘門（使用者要求的：機械重型門，人類的臨時據點）。厚重的裝甲門框、上面兩支油壓桿、
 * 左右兩片鋸齒咬合的門板（接縫貼著黃黑警示條、三根門栓）。就是一扇門：以前門框上有一間亮著燈的管制室、有人走動，使用者決定拿掉。
 * 很舊了（使用者要的：本來太新）：先照剛做好的樣子算（bare），再蓋上泡在海裡很多年的樣子（age）：一片一片的鏽、剝落的警示漆、
 * 後來焊上去補的鋼板；燈壞了一些、門框的邊爛得缺角、鏽從門楣和管子上垂下來、門檻和門框頂上積著泥。
 * 船靠近的時候門栓退開、警示燈轉、門往兩邊拉開，看得到裡面的船塢；船開進去以後門在它後面關上、鎖起來（level.ts 的 gate）。
 *
 * 畫在潛水艇後面、不會撞到；只有船進去以後，關上的門板會蓋住船（gateLeaf）。形狀全部在這裡算：
 * GPU 版（platform/gpu/glsl.ts 的 HOME_AT）公式一樣，數字從這裡填進去，改了這裡的公式要一起改那裡。
 * 座標：u 往裡面是正的（潛水艇從 -u 那一邊開過來）、v 從門檻往上；放在哪裡見 marks.ts。畫出來再放大 plan.home.s 倍（平常兩倍：
 *   門洞 36 公尺寬、35 公尺高，整扇門比船長得多）。
 * g：門開了多少（0～1），船進去了再加 GATE_IN（燈號、會不會蓋住船看這個）
 */
import { MAT } from '../grid'
import { clamp01, fract, hash2, VNoise } from '../noise'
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
/** 後來焊上去補的鋼板（中心橫、直，一半寬、一半高）：左右門板各一塊（跟著門板走）、門楣上一塊 */
export const PATCHES = [[-5.4, 11, 1.6, 1.15], [5.8, 5.6, 1.35, 1.5], [3.4, 21, 2.1, 0.95]] as const
/** 門的中間離門檻多高（海圖、小聲納螢幕標在這裡） */
export const HOME_MID = 9

const put = (o: Spot, v: number, mat: number): Spot => {
  o.v = v
  o.mat = mat
  return o
}

/** 接縫在這個高度往左右彎多少（梯形的鋸齒：兩片門板互相咬住） */
const seam = (v: number): number => H.TOOTH * Math.max(-1, Math.min(1, 2.6 * (4 * Math.abs(fract(v / H.PITCH) - 0.5) - 1)))
/** 門洞在這個高度的一半寬 */
const holeW = (v: number): number => H.OW1 + (H.OW - H.OW1) * clamp01((v - H.KINK) / 2) - Math.max(0, v - H.OH + H.OCUT)

/** 這裡是不是關過來的門板（船進去以後蓋住船） */
export function gateLeaf(u: number, v: number, g: number): boolean {
  return v >= 0 && v < H.OH && Math.abs(u) < holeW(v) && Math.abs(u - seam(v)) > H.SLIDE * (g % GATE_IN)
}

/** 圓柱（管子、油缸）的明暗：q 離中線多遠（-1～1），上面亮 */
const tube = (q: number): number => 0.2 + 0.42 * Math.max(0, 1 - (q - 0.35) * (q - 0.35) * 1.6)

// 雜訊：畫面是一列一列算的，跟高度有關的一列算一次就好（VNoise.row）
const nBig = new VNoise()
const nRun = new VNoise()
const nPit = new VNoise()
const nBite = new VNoise()
const nDrip = new VNoise()
const nMud = new VNoise()
/** 垂下來的鏽在這裡有多長、泥積了多高（最多 DRIP、MUD：離得遠的地方不用算） */
const DRIP = 1.7
const MUD = 0.85
const drip = (u: number): number => 3.4 * Math.max(0, nDrip.at(u * 1.7, 7.5, 177) - 0.5)
const mud = (u: number): number => 1.1 * nMud.at(u * 0.45, 0.5, 176) - 0.25
/** 第 k 顆燈（side：哪一排）還亮不亮：四成壞了，有幾顆接觸不良 */
const bulb = (k: number, side: number, t: number): number => {
  const h = hash2(k, side, 174)
  return h < 0.4 ? 0 : h > 0.88 && hash2(k + 31 * side, Math.floor(2.5 * t), 175) < 0.4 ? 0.25 : 1
}

/** 基地在 (u, v) 的樣子；mps：取樣點多大（細線至少一個取樣點寬） */
export function homeAt(u: number, v: number, t: number, mps: number, gate: number, o: Spot): Spot {
  bare(u, v, t, mps, gate, o)
  if (o.mat !== MAT.HULL && o.mat !== MAT.HULL_RUST && o.mat !== MAT.LOOT) return o
  if (v < 0 || v >= H.OH || Math.abs(u) >= holeW(v)) return age(u, v, o)
  // 門板上的鏽、補的鋼板跟著門板走；門縫裡面看到的船塢不蓋（門栓只在剛要開的時候看得到）
  const g = gate % GATE_IN
  const s = u - seam(v)
  if (Math.abs(s) > H.SLIDE * g) return age(u - (s > 0 ? H.SLIDE : -H.SLIDE) * g, v, o)
  return g < 0.15 ? age(u, v, o) : o
}

let rowV = NaN
/** 把剛做好的樣子變舊：大片的鏽、往下流的鏽痕、一點一點的坑疊在一起，越下面越嚴重 */
function age(u: number, v: number, o: Spot): Spot {
  if (v !== rowV) {
    rowV = v
    nPit.row(v * 1.1, 173)
    nBig.row(v * 0.15, 171)
    nRun.row(v * 0.14, 172)
  }
  const pit = nPit.along(u * 1.1)
  const w = 0.5 * nBig.along(u * 0.2) + 0.3 * nRun.along(u * 1.9) + 0.2 * pit + 0.1 * clamp01(1 - v / 7)
  for (let k = 0; k < PATCHES.length; k++) {
    const p = PATCHES[k]
    const d = Math.max(Math.abs(u - p[0]) - p[2], Math.abs(v - p[1]) - p[3])
    if (d > 0.2) continue
    // 一坨一坨的焊道；裡面那塊比較晚補，鏽得少一點
    if (d > -0.12) return put(o, fract((u + v) / 0.55) < 0.6 ? 0.5 : 0.16, MAT.HULL)
    return w > 0.58 ? put(o, 0.2, MAT.HULL_RUST) : put(o, 0.33, MAT.HULL)
  }
  if (o.mat === MAT.LOOT) return w > 0.56 || pit > 0.74 ? put(o, 0.12 + 0.14 * pit, MAT.HULL_RUST) : put(o, 0.72 * o.v, MAT.LOOT)
  const r = clamp01((w - 0.515) / 0.16)
  // 爛得最深的地方是黑的
  return put(o, (o.v * (0.82 - 0.3 * r) + 0.05 * r) * (w > 0.7 ? 0.55 : 1), r > 0.3 ? MAT.HULL_RUST : o.mat)
}

/** 門開了多少；燈號：關著是紅的、正在動是一閃一閃的琥珀色、開好了（或船進來、鎖好了）是綠的 */
const signal = { g: 0, moving: false, mat: 0, v: 0 }

/** 剛做好的樣子（從前面的東西往後面找，找到就停） */
function bare(u: number, v: number, t: number, mps: number, gate: number, o: Spot): Spot {
  put(o, 0, 0)
  const a = Math.abs(u)
  if (a > H.RX || v < H.Y0 || v > H.Y1) return o
  const e = 0.55 * mps
  const g = gate % GATE_IN
  const moving = g > 0 && g < 1
  signal.g = g
  signal.moving = moving
  signal.mat = moving ? MAT.EMBER : g > 0 || gate >= GATE_IN ? MAT.NAV_G : MAT.NAV_R
  signal.v = moving ? 0.25 + 0.75 * blink(t, 0.7, 0.35, 0) : 0.8
  const hw = holeW(v)
  if (v >= 0 && v < H.OH && a < hw) return doorway(u, v, t, e, hw, o)
  if (v >= 0) {
    // 門框：邊邊爛掉，缺一角一角的
    const out = v < 2.2 ? H.FOOT : Math.max(H.W, H.FOOT - 1.2 * (v - 2.2))
    let D = Math.min(out - Math.max(0, v - H.TOP + H.CUT) * 0.9 - a, H.TOP - v)
    if (D > 0 && D < 2) D -= 2.4 * Math.max(0, nBite.at(u * 0.8, v * 0.8, 178) - 0.62)
    if (D > 0) return frame(u, v, t, e, hw, D, o)
  }
  return around(u, v, t, e, o)
}

/** 門洞裡面：門栓、兩片門板，門開著的話看得到船塢。hw：門洞在這個高度的一半寬 */
function doorway(u: number, v: number, t: number, e: number, hw: number, o: Spot): Spot {
  const a = Math.abs(u)
  const { g } = signal
  if (Math.min(hw - a, H.OH - v) < 0.35) return put(o, 0.07, MAT.HULL)
  // 門檻上積的泥
  if (v < MUD && v < mud(u)) return put(o, 0.24, MAT.DEBRIS)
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
  return ds > 0 ? leaf(u, v, e, ds, s > 0 ? 9 : 0, o) : dock(a, v, t, o)
}

/** 門板。ds：離接縫多遠；side：哪一片（鉚釘掉的地方不一樣） */
function leaf(u: number, v: number, e: number, ds: number, side: number, o: Spot): Spot {
  // 門楣上垂下來的鏽：只掛在門板前面，門開著的時候不要擋在裡面的船塢前面
  if (H.OH - v < DRIP && H.OH - v < drip(u)) return put(o, 0.3, MAT.HULL_RUST)
  // 門板：亮的邊、黃黑警示條、一格一格的裝甲板（橫肋、直的溝、鉚釘）
  if (ds < Math.max(0.2, 1.5 * e)) return put(o, signal.g > 0 ? 0.85 : 0.05, MAT.HULL)
  if (ds < H.HAZ) return fract((v + ds) / 1.6) < 0.5 ? put(o, 0.52, MAT.LOOT) : put(o, 0.06, MAT.HULL)
  if (ds < H.HAZ + 0.28) return put(o, 0.62, MAT.HULL)
  const q = fract(v / H.RIB) * H.RIB
  if (q < 0.4) return put(o, 0.6, MAT.HULL)
  if (q < 0.75) return put(o, 0.07, MAT.HULL)
  const c = ds - H.HAZ
  const p = Math.abs(fract(c / 2.6) - 0.5) * 2.6
  if (p < Math.max(0.09, 0.8 * e)) return put(o, 0.1, MAT.HULL)
  // 鉚釘：掉了一些
  if (q > 3.5 && q < 3.9 && Math.abs(fract(c / 0.65) - 0.5) < 0.22 && hash2(Math.floor(c / 0.65), Math.floor(v / H.RIB) + side, 179) > 0.35) return put(o, 0.55, MAT.HULL)
  return put(o, 0.26 + 0.05 * q, MAT.HULL)
}

/**
 * 船塢裡面：一點透視的通道，往裡面越來越亮；一圈一圈的骨架、天花板的燈管（壞了幾支）、地上兩條軌道。
 * 昏昏暗暗的，可是不生鏽（使用者要的：鏽只在外面的門上）。a：離正中間多遠
 */
function dock(a: number, v: number, t: number, o: Spot): Spot {
  const L = Math.min(1, 3 * signal.g)
  const pv = (v - H.VP) / (v > H.VP ? H.OH - H.VP : H.VP)
  const pu = a / H.OW
  const r = Math.max(pu, Math.abs(pv))
  if (r < 0.2) return put(o, L * (Math.abs(fract(v / 0.8) - 0.5) < 0.12 ? 0.28 : 0.56), MAT.PORT)
  const z = 1 / r
  if (pv > pu && pu < 0.16 * r) {
    const b = fract(1.5 * z) < 0.7 ? bulb(Math.floor(1.5 * z), 5, t) : 0
    return b > 0 ? put(o, L * 0.7 * b, MAT.LAMP) : put(o, L * 0.12, MAT.HULL)
  }
  if (fract(1.5 * z + 0.2) < 0.26) return put(o, L * (0.24 + 0.2 * (1 - r)), MAT.HULL)
  if (-pv > pu && Math.abs(pu / r - 0.5) < 0.07) return put(o, L * 0.32, MAT.HULL)
  return put(o, L * (0.09 + 0.21 * (1 - r)), Math.abs(pv) > pu ? MAT.HULL : MAT.PORT)
}

/** 門框。D：離外面的邊多遠 */
function frame(u: number, v: number, t: number, e: number, hw: number, D: number, o: Spot): Spot {
  const a = Math.abs(u)
  // 往門洞一層一層退進去：亮的邊、溝、再一條邊、一圈燈號
  const di = Math.max(a - hw, v - H.OH)
  if (di < 0.32) return put(o, 0.72, MAT.HULL)
  if (di < 0.95) return put(o, 0.09, MAT.HULL)
  if (di < 1.2) return put(o, 0.5, MAT.HULL)
  if (di < 1.75 && v > 1.2) {
    const p = (v > H.OH ? u : v) / 1.5
    const k = di > 1.32 && di < 1.68 && fract(p) < 0.62 ? bulb(Math.floor(p), v > H.OH ? 2 : u > 0 ? 1 : 0, t) : 0
    return k > 0 ? put(o, signal.v * k, signal.mat) : put(o, 0.12, MAT.HULL)
  }
  if (D < Math.max(0.26, 2 * e)) return put(o, 0.7, MAT.HULL)
  // 兩根柱子上的東西：左邊百葉、右邊兩顆圓燈（上面那顆壞了），下面都有一片檢修的蓋子
  const c = a - 12.7
  if (u < 0 && Math.abs(c) < 1.2 && v > 9.4 && v < 13.4) return put(o, fract(v / 0.66) < 0.5 ? 0.55 : 0.05, MAT.HULL)
  if (u > 0 && v > 9 && v < 13.6) {
    const dv = v < 11.3 ? v - 10.1 : v - 12.5
    const q = Math.sqrt(c * c + dv * dv)
    if (q < 0.9) return q >= 0.6 ? put(o, 0.6, MAT.HULL) : v < 11.3 ? put(o, signal.v, signal.mat) : put(o, 0.08, MAT.HULL)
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
  if (rust > 1.2 && fract((v + 1.1) / 5.2) > 0.75 - 0.25 * (rust - 1.2)) return put(o, 0.26, MAT.HULL_RUST)
  return put(o, 0.3 + 0.006 * v + (D < 1 ? 0.12 : 0), MAT.HULL)
}

/** 門框外面：門檻、地基、油壓桿、接進岩石的管子、警示燈，還有燈映在水裡的光 */
function around(u: number, v: number, t: number, e: number, o: Spot): Spot {
  const a = Math.abs(u)
  const { g, moving } = signal
  // 門檻：一條踏板、一排往門口亮過去的引導燈
  if (v < 0 && v > -1.3 && a < H.FOOT + 0.6) {
    if (v > -0.3) return put(o, 0.66, MAT.HULL)
    const k = Math.floor(a / 2.2)
    if (v < -0.5 && v > -1 && Math.abs(a - 2.2 * k - 1.1) < 0.4) {
      const b = bulb(k, u > 0 ? 4 : 3, t)
      return b > 0 ? put(o, (0.25 + 0.75 * blink(t, 1.8, 0.2, 0.2 * k)) * b, MAT.LAMP) : put(o, 0.06, MAT.HULL)
    }
    return put(o, 0.22, MAT.HULL)
  }
  // 地基的柱子、斜撐（底下的岩石高高低低，露出來才看得到）
  if (v <= -1.3) {
    if (-1.3 - v < DRIP && a < H.FOOT && -1.3 - v < drip(u)) return put(o, 0.26, MAT.HULL_RUST)
    const p = Math.abs(a - 9)
    if (p > 3.4 && p < 5.2) return put(o, p < 3.65 || p > 4.95 ? 0.42 : 0.24, MAT.HULL)
    if (p <= 3.4 && Math.abs(fract((v + p) / 6) - 0.5) * 6 < 0.3) return put(o, 0.24, MAT.HULL_RUST)
    return o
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
      if (fract(a / 2.8) < 0.16) return put(o, 0.6, MAT.HULL)
      if (Math.abs(p) < 1) return put(o, tube(p), v > 10 ? MAT.HULL_RUST : MAT.HULL)
    }
    if (v > 2 && v < 18.6 && a < H.W + 1.1) {
      if (Math.abs(fract(v / 5) - 0.5) < 0.12) return put(o, 0.5, MAT.HULL)
      if (Math.abs(a - H.W - 0.55) < Math.max(0.2, e)) return put(o, 0.32, MAT.HULL)
    }
  }
  // 管子底下垂下來的鏽
  if (a > H.W && ((v < 3.75 && 3.75 - v < DRIP && 3.75 - v < drip(u)) || (v > 10 && v < 14.8 && 14.8 - v < DRIP && 14.8 - v < drip(u)))) return put(o, 0.26, MAT.HULL_RUST)
  // 門框頂上積的泥
  if (v >= H.TOP && a < 10.3 && v - H.TOP < MUD && v - H.TOP < mud(u)) return put(o, 0.26, MAT.DEBRIS)
  // 警示燈：門在動的時候光柱繞著轉；一邊一盞，左邊那盞早就壞了
  const du = a - H.WARN_U
  const dv = v - H.WARN_V
  const q = Math.sqrt(du * du + dv * dv)
  if (q < 0.65) return u < 0 ? put(o, 0.16, MAT.HULL) : put(o, moving ? 1 : 0.3, MAT.EMBER)
  let glow = 0
  if (moving && u > 0 && q < 8) {
    const x = Math.cos(5 * t)
    const y = Math.sin(5 * t)
    if (Math.abs(du * y - dv * x) < 0.3 + 0.16 * q) glow = 0.42 * (1 - q / 8)
  }
  if (glow > 0.02) return put(o, glow, MAT.EMBER)
  // 燈號、門裡面的光映在四周的水裡
  const gx = Math.max(0, a - 13)
  const gy = Math.max(0, v - 22, -v)
  const k = 1 - Math.sqrt(gx * gx + gy * gy) / 7
  return k > 0 ? put(o, (0.02 + 0.06 * g) * k * k, MAT.BEAM) : o
}
