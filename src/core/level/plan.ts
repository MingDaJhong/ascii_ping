/**
 * 關卡的藍圖：從一個種子產生一整個關卡（決定性的：同一個種子每次都一樣）。
 *
 * 做法：排好一串「段落」（act），每一段從路線現在的終點接下去：普通的通道、斜坡、很窄的地方、之字形、豎井、
 * 熱泉、火山、冰層、混濁的水，再加上
 *   - 回頭路（switchback）：往右開到底、往下（或往上）、整段往左開回去、再往下、往右開出去（S 形）；
 *     有時候兩層中間有一條很窄的煙囪接回剛剛走過的那一層，第一個轉角直直往前還有一條假路（死路）
 *   - 超大的洞窟（vast）：四、五百公尺寬、一百六十公尺高，牆在聲納範圍外面；出口在對面牆上的某個高度，
 *     要發聲納找。有時候地板上有一座很大的火山
 *   - 隱藏的通道（hidden）：寬的通道看起來一直往前（其實是死路），真正的路是天花板（或地板）上一條很窄的豎井，
 *     入口旁邊有尖石夾著、一團泥沙遮著，探照燈照不到，發聲納才看得出來
 *   - 分岔（fork）：上面一條、下面一條（各有不同的麻煩），走一段以後再接回來
 * 段落照難度排（前面簡單、後面難，同一級的打亂），每一段的危險照在關卡裡的位置（Builder.diff）變強、變頻繁。
 * 路線排完再加：豎井的井口直直往前的假路、旁邊的死路、零星的熱泉（hazards 不會都在固定的段落）
 *
 * 一定過得去：路線、每一條支線的每一段，把潛水艇的碰撞框（sub.ts 的 hitEnvelope，所有俯仰角都算進去）沿著那一段
 * 掃過去，再往外多留 CORE_PAD，這一塊叫「核心」，地形最後一步一定把核心挖空（cave.ts）。所以潛水艇的原點沿著路線走，
 * 碰撞框永遠碰不到岩石。地形特徵、煙囪、火山都放在核心外面（放進去也會被削平）。
 * 不同層的通道之間一定留夠厚的岩石（rowGap）；死路、假路先檢查不會碰到別的通道（Builder.free）才加，
 * 所以不會有意外打通的洞，死路一定是死路
 *
 * 新的段落：在 ACTS 加一個函式（往 b 加路線、裝飾、危險的東西），再加到 LevelDef 的 acts、TIER
 */
import { hash1 } from '../noise'
import { hitEnvelope } from '../sub'
import { Y0, Y1 } from '../terrain'

/** 碰撞框沿著路線掃過去以後，核心再往外多留多少（距離場是估的、會有一點誤差） */
export const CORE_PAD = 0.9
const ENV = hitEnvelope()
/** 核心：潛水艇原點往左、右、下、上要多少空間 */
export const EL = -ENV[0] + CORE_PAD
export const ER = ENV[1] + CORE_PAD
export const ED = -ENV[2] + CORE_PAD
export const EU = ENV[3] + CORE_PAD
/** 潛水艇（含指揮塔）的上下中間：原點往上多少（目標圈的中心） */
export const BODY_MID = 3.9
/** 開到目的地多近算到了（潛水艇的中間到信標前面那一圈的中心） */
export const GOAL_R = 11
/** 路線的高度範圍：看得到的洞穴（加上岩壁的起伏）要在地形的範圍（Y0～Y1）裡面 */
const MARGIN = 9
export const Y_LO = Y0 + MARGIN + ED
export const Y_HI = Y1 - MARGIN - EU
/**
 * 上下疊兩層通道（回頭路、分岔、隱藏的通道）：兩層的路線至少差多少（pa、pb 是兩層的 padY）。
 * 中間的岩石要夠厚：兩邊岩壁的起伏（各最多 ±6 公尺）、兩個洞穴平滑接起來（smin）都會吃掉一點，留 20 公尺才不會有意外的洞
 */
export function rowGap(pa: number, pb: number): number {
  return ED + EU + pa + pb + 20
}

export type SegKind = 'run' | 'squeeze' | 'shaft' | 'cavern' | 'ice' | 'room' | 'vast'

/** 路線的一段：潛水艇的原點從 (ax, ay) 走到 (bx, by)（往哪個方向都可以）；看得到的洞穴是核心再往外 padX（左右）、padY（上下） */
export interface Seg {
  ax: number
  ay: number
  bx: number
  by: number
  padX: number
  padY: number
  kind: SegKind
}

/** 額外的水（圓角矩形）：洞窟、死路的盡頭、起點、終點的房間。rough：大範圍的凹凸多大（公尺；大洞窟的牆） */
export interface Room {
  x0: number
  y0: number
  x1: number
  y1: number
  r: number
  rough: number
}

/**
 * 支線（不在路線上，但一樣挖了核心、開得進去）：
 * dead 旁邊的死路、decoy 看起來像正路的假路（也是死路）、loop 分岔的另一條路（兩頭都接回路線）、
 * chimney 回頭路兩層中間的煙囪（接回剛剛走過的那一層）
 */
export type SpurKind = 'dead' | 'decoy' | 'loop' | 'chimney'

export interface Spur {
  kind: SpurKind
  segs: Seg[]
  /** 最後一段的終點（死路、假路的盡頭） */
  end: { x: number; y: number }
}

/** 從天花板垂下來（tip < base）或從地板長上去的尖石；ice = 冰柱 */
export interface Spike {
  x: number
  base: number
  tip: number
  w: number
  bend: number
  ice: boolean
}

/** 橢圓的石頭、冰塊（冰層下面垂下來的冰脊） */
export interface Blob {
  x: number
  y: number
  rx: number
  ry: number
  ice: boolean
}

/** 熱泉噴的方式：一陣一陣（pulse）、一下一下很短的（chatter）、很久才噴一次但很大的（geyser） */
export const PULSE = 0
export const CHATTER = 1
export const GEYSER = 2

/**
 * 熱泉（dir 1：噴口在煙囪頂端 (x, y)，往上噴熱水）或冷泉（dir -1：冰柱的尖端 (x, y)，往下流很冷的鹵水，會讓螺旋槳結冰）。
 * floor：煙囪插在哪裡（冷泉是冰層）。w 噴口多寬、h 噴多高（公尺）、power 推潛水艇多用力（公尺／秒²）。
 * 什麼時候噴照 kind、period（env.ts 的 ventNow：每 period 秒一格，每一格噴不噴、什麼時候噴、噴多久、多強都照雜湊）
 */
export interface Vent {
  x: number
  y: number
  floor: number
  w: number
  h: number
  power: number
  dir: number
  kind: number
  period: number
  phase: number
  seed: number
}

/**
 * 火山：火山口在 (x, y)，山腳在 floor，山高 h，左右兩邊的山腳各多遠（halfL、halfR，兩邊的坡度不一樣），
 * 火山口多寬（crater）、多大（s：噴發柱多高多寬、熔岩碎塊飛多遠、衝擊波多強都照這個）。
 * 每 period 秒一格，每一格噴不噴、噴哪一種（突然的爆發、很久的噴發、連兩次、只有地震）照雜湊（env.ts 的 volcNow）
 */
export interface Volcano {
  x: number
  y: number
  floor: number
  h: number
  halfL: number
  halfR: number
  crater: number
  s: number
  period: number
  phase: number
  seed: number
}

/**
 * 一塊範圍（x0～x1、y0～y1，邊上 15 公尺慢慢變）的水：
 * fog 混濁多少（0.45 中等、0.8 很濁、1.1 以上幾乎什麼都看不到）、ice 上面是不是冰層（冰層的底在 top）、
 * cold 多冷（螺旋槳每秒結多少冰）、fx fy 海流（公尺／秒）、gust 海流忽大忽小多少、
 * surge 濁流（每 surge 秒一格，有時候一大團泥沙從一頭沖到另一頭；0 = 沒有）
 */
export interface Zone {
  x0: number
  x1: number
  y0: number
  y1: number
  fog: number
  ice: number
  top: number
  cold: number
  fx: number
  fy: number
  gust: number
  surge: number
  seed: number
}

/**
 * 前面的浮冰（kind 0）、泥沙、碎屑（kind 1）：畫在潛水艇前面、會擋住視線，不會撞到。
 * 在視差層的座標（ocean.ts 的海雪一樣），半寬、半高；跟著海流慢慢飄（vx 公尺／秒），飄出 x0～x0 + span
 * 就從另一頭進來（兩頭慢慢淡出、淡入，不會突然出現）
 */
export interface Floe {
  x: number
  y: number
  hx: number
  hy: number
  seed: number
  kind: number
  vx: number
  x0: number
  span: number
}

/** 一團很濃的泥沙（橢圓）：遮住隱藏通道的入口、混濁的水裡一團一團的 */
export interface Veil {
  x: number
  y: number
  rx: number
  ry: number
  d: number
}

export interface LevelPlan {
  seed: number
  name: string
  /** 路線的點（潛水艇的原點），第一個是起點、最後一個是終點 */
  route: { x: number; y: number }[]
  segs: Seg[]
  spurs: Spur[]
  rooms: Room[]
  spikes: Spike[]
  blobs: Blob[]
  vents: Vent[]
  volcanoes: Volcano[]
  zones: Zone[]
  floes: Floe[]
  veils: Veil[]
  /** 信標：燈在 (x, y)，桿子插在 floor */
  beacon: { x: number; y: number; floor: number }
  start: { x: number; y: number }
  goal: { x: number; y: number }
  /** 依序是哪些段落（除錯、儀表用） */
  acts: string[]
}

/** 一種關卡的配方：要有哪些段落，再隨機加幾段普通的（fillers） */
export interface LevelDef {
  name: string
  acts: ActName[]
  fillers: ActName[]
  fillerCount: number
}

export type ActName =
  | 'run' | 'slope' | 'squeeze' | 'slalom' | 'drop' | 'climb' | 'vents' | 'volcano' | 'ice' | 'murk' | 'grotto'
  | 'switchback' | 'vast' | 'hidden' | 'fork'

export const LEVEL_1: LevelDef = {
  name: '熱泉與冰層',
  acts: ['squeeze', 'slalom', 'drop', 'climb', 'vents', 'volcano', 'ice', 'murk', 'switchback', 'vast', 'hidden', 'fork'],
  fillers: ['run', 'slope', 'grotto', 'murk', 'vents'],
  fillerCount: 3,
}

/** 段落的難度等級：照這個排（同一級的打亂，相鄰的等級會混一點），前面簡單、後面難 */
const TIER: Record<ActName, number> = {
  run: 0, slope: 0, grotto: 0, squeeze: 0.4, drop: 0.3, climb: 0.3, slalom: 0.8,
  vents: 1, murk: 1, ice: 1.2, fork: 1.2, hidden: 1.4, volcano: 1.8, vast: 1.6, switchback: 2,
}

/** 浮冰的視差：比世界移動得快一點（在鏡頭和潛水艇中間） */
export const FLOE_PAR = 1.3

interface Pt {
  x: number
  y: number
}

/** 外框（看得到的洞穴、房間；產生的時候檢查支線會不會碰到別的通道） */
interface Box {
  x0: number
  x1: number
  y0: number
  y1: number
}

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v)

/** 產生關卡時的狀態：現在路線走到哪裡、加東西的工具 */
class Builder {
  x = 0
  y = 0
  n = 0
  /** 難度（0～1）：這一段在關卡裡的位置 */
  diff = 0
  readonly plan: LevelPlan
  readonly boxes: Box[] = []
  /** 路線每一段的外框（跟 plan.segs 一樣的順序） */
  readonly segBox: Box[] = []

  constructor(readonly seed: number, name: string) {
    this.plan = {
      seed, name, route: [], segs: [], spurs: [], rooms: [], spikes: [], blobs: [], vents: [], volcanoes: [], zones: [], floes: [],
      veils: [], beacon: { x: 0, y: 0, floor: 0 }, start: { x: 0, y: 0 }, goal: { x: 0, y: 0 }, acts: [],
    }
  }

  /** 0～1 的亂數（雜湊，不是 Math.random：同一個種子每次都一樣） */
  rnd(): number {
    return hash1(this.n++, this.seed * 7919 + 101)
  }

  range(a: number, b: number): number {
    return a + (b - a) * this.rnd()
  }

  chance(p: number): boolean {
    return this.rnd() < p
  }

  /** 這一段的 padY 最多多少（看得到的洞穴加上起伏不能超出地形的範圍） */
  padYMax(ya: number, yb: number): number {
    return Math.max(0.6, Math.min(Y_HI - Math.max(ya, yb), Math.min(ya, yb) - Y_LO))
  }

  /** 一段看得到的洞穴的外框 */
  static boxOf(s: Seg): Box {
    return {
      x0: Math.min(s.ax, s.bx) - EL - s.padX,
      x1: Math.max(s.ax, s.bx) + ER + s.padX,
      y0: Math.min(s.ay, s.by) - ED - s.padY,
      y1: Math.max(s.ay, s.by) + EU + s.padY,
    }
  }

  seg(ax: number, ay: number, bx: number, by: number, kind: SegKind, padY: number, padX: number): Seg {
    return { ax, ay, bx, by, padX, padY: Math.min(padY, this.padYMax(ay, by)), kind }
  }

  /** 路線往 (bx, by) 接一段 */
  go(bx: number, by: number, kind: SegKind, padY: number, padX = 4): Seg {
    const s = this.seg(this.x, this.y, bx, by, kind, padY, padX)
    this.plan.segs.push(s)
    this.plan.route.push({ x: bx, y: by })
    const box = Builder.boxOf(s)
    this.boxes.push(box)
    this.segBox.push(box)
    this.x = bx
    this.y = by
    return s
  }

  /** 支線：從 (ax, ay) 照 pts（[x, y, padY, padX]）一段一段接 */
  spur(kind: SpurKind, ax: number, ay: number, pts: [number, number, number, number][], segKind: SegKind = 'run'): Spur {
    const segs: Seg[] = []
    let x = ax
    let y = ay
    for (const [bx, by, padY, padX] of pts) {
      const s = this.seg(x, y, bx, by, segKind, padY, padX)
      segs.push(s)
      this.boxes.push(Builder.boxOf(s))
      x = bx
      y = by
    }
    const sp: Spur = { kind, segs, end: { x, y } }
    this.plan.spurs.push(sp)
    return sp
  }

  room(r: Room): void {
    this.plan.rooms.push(r)
    this.boxes.push({ x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1 })
  }

  /** 外框 b 再往外 margin 公尺，有沒有碰到 skip 以外的通道、房間（死路、假路加之前檢查） */
  free(b: Box, margin: number, skip: Set<Box>): boolean {
    if (b.y0 < Y0 + MARGIN || b.y1 > Y1 - MARGIN) return false
    for (const o of this.boxes) {
      if (skip.has(o)) continue
      if (b.x0 - margin < o.x1 && b.x1 + margin > o.x0 && b.y0 - margin < o.y1 && b.y1 + margin > o.y0) return false
    }
    return true
  }

  /**
   * 從 (ax, ay) 岔出去、經過 pts 的死路（看得到的洞穴 pad、padX）跟別的東西中間有沒有夠厚的岩石（14 公尺：
   * 起伏最多 ±6.4，兩邊加起來還剩一點）。pts[full] 以後（離開主通道那一層以後）跟所有東西比；
   * 之前的（剛岔出去、還在主通道旁邊）不跟主通道那一層（ax, ay 附近、差不多高的地方、岔出去那一點所在的房間）比。
   * 每一點都當成一個碰撞框大小的盒子，跟另一條通道上每 2 公尺的盒子比（斜的通道不會被整個外框擋掉）。
   * 火山、熱泉附近不挖（不然會挖穿火山錐、把噴口底下挖空）
   */
  sideFree(pts: Pt[], full: number, pad: number, padX: number, ax: number, ay: number): boolean {
    const M = 14
    const L = EL + padX
    const R = ER + padX
    const D = ED + pad
    const U = EU + pad
    for (const v of this.plan.volcanoes) {
      for (const p of pts) if (p.x > v.x - v.halfL - 40 && p.x < v.x + v.halfR + 40 && p.y < v.y + v.h + 50) return false
    }
    for (const v of this.plan.vents) {
      for (const p of pts) if (Math.abs(p.x - v.x) < 30 && Math.abs(p.y - v.y) < 40) return false
    }
    const last = pts.length - 1
    // 第 k 點的盒子 [x - L, x + R] × [y - D, y + U]（盡頭再加小房間）跟 [x0, x1] × [y0, y1] 有沒有隔 M 公尺以上
    const hit = (k: number, x0: number, x1: number, y0: number, y1: number): boolean => {
      const p = pts[k]
      const e = k === last ? 15 : 0
      return p.x - L - e - M < x1 && p.x + R + e + M > x0 && p.y - D - e * 0.4 - M < y1 && p.y + U + e * 0.4 + M > y0
    }
    const segs = [...this.plan.segs]
    for (const sp of this.plan.spurs) segs.push(...sp.segs)
    for (const s of segs) {
      const n = Math.max(1, Math.ceil(Math.hypot(s.bx - s.ax, s.by - s.ay) / 2))
      for (let j = 0; j <= n; j++) {
        const qx = s.ax + ((s.bx - s.ax) * j) / n
        const qy = s.ay + ((s.by - s.ay) * j) / n
        const own = Math.abs(qy - ay) < 16 && Math.abs(qx - ax) < 70
        const x0 = qx - EL - s.padX
        const x1 = qx + ER + s.padX
        const y0 = qy - ED - s.padY
        const y1 = qy + EU + s.padY
        for (let k = own ? full : 0; k <= last; k++) if (hit(k, x0, x1, y0, y1)) return false
      }
    }
    for (const r of this.plan.rooms) {
      const g = r.rough
      const own = ax > r.x0 - 3 && ax < r.x1 + 3 && ay > r.y0 - 3 && ay < r.y1 + 3
      for (let k = own ? full : 0; k <= last; k++) if (hit(k, r.x0 - g, r.x1 + g, r.y0 - g, r.y1 + g)) return false
    }
    return true
  }

  /** 這一段的天花板、地板（看得到的洞穴，還沒加起伏）在 x 的高度 */
  ceil(seg: Seg, x: number): number {
    return yOn(seg, x) + EU + seg.padY
  }

  floor(seg: Seg, x: number): number {
    return yOn(seg, x) - ED - seg.padY
  }

  /** 一塊水（範圍蓋住 segs 看得到的洞穴，再往外 pad 公尺）；o 是要改的欄位 */
  zone(segs: Seg[], o: Partial<Zone>, pad = 10): Zone {
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (const s of segs) {
      const b = Builder.boxOf(s)
      x0 = Math.min(x0, b.x0)
      x1 = Math.max(x1, b.x1)
      y0 = Math.min(y0, b.y0)
      y1 = Math.max(y1, b.y1)
    }
    const z: Zone = {
      x0: x0 - pad, x1: x1 + pad, y0: y0 - pad, y1: y1 + pad,
      fog: 0, ice: 0, top: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0, seed: Math.floor(this.rnd() * 1000), ...o,
    }
    this.plan.zones.push(z)
    return z
  }

  /** 沿著 seg 擺鐘乳石、石筍、大石頭（兩端各留 margin 公尺；尖石最多伸進通道 padY + 1 公尺，碰到核心會被削平） */
  decorate(seg: Seg, margin = 14, ice = false): void {
    if (seg.ax === seg.bx) return
    const x0 = Math.min(seg.ax, seg.bx) + margin
    const x1 = Math.max(seg.ax, seg.bx) - margin
    for (let x = x0 + this.range(0, 10); x < x1; x += this.range(14, 32)) {
      const r = this.rnd()
      const reach = Math.min(seg.padY + 1, this.range(3, 9))
      if (r < 0.45) {
        const c = this.ceil(seg, x)
        this.plan.spikes.push({ x, base: c + 5, tip: c - reach, w: this.range(2, 4.5), bend: this.range(-2, 2), ice })
      } else if (r < 0.8) {
        const f = this.floor(seg, x)
        this.plan.spikes.push({ x, base: f - 5, tip: f + reach, w: this.range(2.5, 5), bend: this.range(-2, 2), ice: false })
      } else {
        const rr = Math.min(seg.padY + 1, this.range(2, 5))
        this.plan.blobs.push({ x, y: this.floor(seg, x) + rr * 0.2, rx: rr * 1.4, ry: rr, ice: false })
      }
    }
  }

  /**
   * 一個熱泉：插在 floor、煙囪最高 maxH。size（0～1）決定噴口多寬、噴多高、推多用力；種類照亂數
   * （一陣一陣的最多、一下一下很短的、很久才噴一次但很大的），難度越高推得越用力
   */
  vent(x: number, floor: number, maxH: number, size: number): Vent {
    const r = this.rnd()
    const kind = r < 0.48 ? PULSE : r < 0.74 ? CHATTER : GEYSER
    const fissure = this.chance(0.22) // 地上的裂縫（幾乎沒有煙囪）
    const h = Math.max(0.3, Math.min(maxH, fissure ? 0.4 : this.range(1.5, 5.5) * (0.6 + 0.7 * size)))
    const k = kind === GEYSER ? 1.35 : kind === CHATTER ? 0.7 : 1
    const v: Vent = {
      x, y: floor + h, floor, w: 1.0 + 1.7 * size,
      h: (13 + 27 * size) * this.range(0.85, 1.15) * (kind === GEYSER ? 1.3 : 1),
      power: (9 + 12 * size) * k * (0.85 + 0.35 * this.diff),
      dir: 1, kind,
      period: kind === PULSE ? this.range(9, 13) : kind === CHATTER ? this.range(4.6, 6.5) : this.range(16, 24),
      phase: 0, seed: Math.floor(this.rnd() * 1000),
    }
    v.phase = this.range(0, v.period)
    this.plan.vents.push(v)
    return v
  }

  /** 冷泉：冰層垂下來一根冰柱（從 base 到 tip），尖端往下流很冷的鹵水 */
  brine(x: number, base: number, tip: number): Vent {
    this.plan.spikes.push({ x, base, tip, w: this.range(1.4, 2.2), bend: 0, ice: true })
    const v: Vent = {
      x, y: tip, floor: base, w: this.range(0.9, 1.4), h: this.range(18, 30), power: this.range(6, 10) * (0.85 + 0.35 * this.diff),
      dir: -1, kind: this.chance(0.6) ? PULSE : CHATTER, period: 0, phase: 0, seed: Math.floor(this.rnd() * 1000),
    }
    v.period = v.kind === PULSE ? this.range(9, 13) : this.range(4.6, 6.5)
    v.phase = this.range(0, v.period)
    this.plan.vents.push(v)
    return v
  }

  /**
   * 一片熱泉：沿著 seg 的地板擺 n 個，間隔不規則（有時候兩三個擠在一起、有時候隔很遠），大小各不一樣
   * （不會排成一直線、等距的一排）
   */
  ventField(seg: Seg, n: number, margin = 10): void {
    const x0 = Math.min(seg.ax, seg.bx) + margin
    const x1 = Math.max(seg.ax, seg.bx) - margin
    let x = x0 + this.range(0, 20)
    for (let k = 0; k < n && x < x1; k++) {
      this.vent(x, this.floor(seg, x) + this.range(-0.5, 0.5), seg.padY - 1.5, this.rnd())
      x += this.chance(0.4) ? this.range(5, 11) : this.range(18, 42)
    }
  }

  /**
   * 死路的盡頭：一個小房間；rubble 的話最裡面（d 是死路往哪邊走）堆著崩下來的石頭，看得出來是塌掉的，不是還沒畫到
   */
  pocket(x: number, y: number, rubble: boolean, ice = false, d = 1): void {
    const r = this.range(7, 11)
    this.room({ x0: d > 0 ? x - r : x - r - 4, x1: d > 0 ? x + r + 4 : x + r, y0: y - ED - r * 0.4, y1: y + EU + r * 0.4, r: r * 0.8, rough: 0 })
    if (rubble) {
      for (let k = 0; k < 3; k++) {
        const rr = this.range(2.5, 4.5)
        this.plan.blobs.push({ x: x + d * (r + this.range(-3, 3)), y: y - ED + rr * 0.3 + k * this.range(1.5, 3.5), rx: rr * 1.3, ry: rr, ice })
      }
    }
  }
}

/** 路線的一段在 x 的高度（直的那段回傳中間） */
export function yOn(seg: Seg, x: number): number {
  const dx = seg.bx - seg.ax
  if (Math.abs(dx) < 1e-6) return (seg.ay + seg.by) / 2
  const t = Math.max(0, Math.min(1, (x - seg.ax) / dx))
  return seg.ay + (seg.by - seg.ay) * t
}

type Act = (b: Builder) => void

/** 一段普通的通道（有時候往上、往下斜一點） */
function run(b: Builder, len: number, slope: number, padY: number): Seg {
  const dy = clamp(b.y + slope * len, Y_LO + 4, Y_HI - 4) - b.y
  const seg = b.go(b.x + len, b.y + dy, 'run', padY)
  b.decorate(seg)
  return seg
}

/** 豎井：先水平開到井口，垂直往下（dir -1）或往上，再水平出去 */
function shaft(b: Builder, dir: number, depth: number): void {
  const lead = b.go(b.x + b.range(26, 40), b.y, 'run', b.range(3, 5))
  b.decorate(lead, 12)
  // 井比潛水艇的長度寬一點點：要先對準、停好再升降
  const sh = b.go(b.x, b.y + dir * depth, 'shaft', b.range(2, 4), b.range(1.6, 3.4))
  const out = b.go(b.x + b.range(32, 46), b.y, 'run', b.range(3.5, 6))
  b.decorate(out, 18)
  // 很深的地方泥沙比較多
  if (Math.min(lead.ay, out.by) < -40) b.zone([lead, sh, out], { fog: 0.15 + 0.15 * b.diff })
}

/**
 * 往下。下面不夠深的話先沿著斜坡往上爬一段，騰出空間：每一關一定有一個真的很深（42 公尺以上）的豎井往下、
 * 一個往上（只是換方向的話，有的關卡會兩個都往下）
 */
function drop(b: Builder): void {
  if (b.y - (Y_LO + 2) < 44) slopeTo(b, Y_LO + 2 + b.range(50, 80))
  b.plan.acts.push('drop')
  shaft(b, -1, Math.min(b.y - (Y_LO + 2), b.range(42, 80)))
}

/** 往上（上面不夠高的話先沿著斜坡往下一段） */
function climb(b: Builder): void {
  if (Y_HI - 2 - b.y < 44) slopeTo(b, Y_HI - 2 - b.range(50, 80))
  b.plan.acts.push('climb')
  shaft(b, 1, Math.min(Y_HI - 2 - b.y, b.range(42, 80)))
}

/** 斜坡（斜率 0.4）開到高度 yt */
function slopeTo(b: Builder, yt: number): void {
  const dy = yt - b.y
  if (Math.abs(dy) < 1) return
  run(b, Math.abs(dy) / 0.4, Math.sign(dy) * 0.4, b.range(3.5, 5))
}

/** 換到高度 yt：差很多用豎井（記成 drop／climb），差一點用斜坡（太矮的豎井比潛水艇還短，看起來像一個台階） */
function moveTo(b: Builder, yt: number): void {
  const d = yt - b.y
  if (Math.abs(d) >= 20) {
    b.plan.acts.push(d < 0 ? 'drop' : 'climb')
    shaft(b, Math.sign(d), Math.abs(d))
  } else slopeTo(b, yt)
}

/** 洞窟：很高的一段（padY 大），中間鼓起來；回傳洞窟那一段 */
function cavern(b: Builder, len: number, padY: number): Seg {
  b.go(b.x + b.range(12, 20), b.y, 'run', b.range(4, 6))
  const seg = b.go(b.x + len, b.y + b.range(-3, 3), 'cavern', padY, 6)
  // 不規則一點：上面鼓出一塊
  const xm = (seg.ax + seg.bx) / 2
  const top = Math.min(Y1 - MARGIN, b.ceil(seg, xm) + b.range(4, 9))
  b.room({ x0: xm - len * b.range(0.15, 0.35), x1: xm + len * b.range(0.1, 0.3), y0: yOn(seg, xm), y1: top, r: 8, rough: 0 })
  b.go(b.x + b.range(12, 20), b.y, 'run', b.range(4, 6))
  return seg
}

/** 一座火山（山腳 floor、大小 s）：兩邊坡度不一樣，火山口寬窄不一樣 */
function volcano(b: Builder, x: number, floor: number, s: number, h: number): Volcano {
  const v: Volcano = {
    x, y: floor + h - 1.2 * Math.sqrt(s), floor, h,
    halfL: h / b.range(0.42, 0.85), halfR: h / b.range(0.42, 0.85), crater: b.range(1.6, 2.8) * Math.sqrt(s), s,
    period: b.range(24, 34), phase: 0, seed: Math.floor(b.rnd() * 1000),
  }
  v.phase = b.range(0, v.period)
  b.plan.volcanoes.push(v)
  return v
}

/** 浮冰（kind 0）、碎屑（kind 1）：鏡頭在 wx 的時候在畫面上 (wx, wy) 附近，跟著海流飄 */
function floe(b: Builder, wx: number, wy: number, camY: number, kind: number, flow: number, x0: number, x1: number): void {
  const hx = kind === 0 ? b.range(8, 22) : b.range(6, 14)
  const hy = kind === 0 ? b.range(5, 12) : b.range(4, 9)
  b.plan.floes.push({
    x: wx * FLOE_PAR, y: wy - camY * (1 - FLOE_PAR), hx, hy, seed: Math.floor(b.rnd() * 1000), kind,
    vx: flow * b.range(0.6, 1.3) + b.range(-0.4, 0.4), x0: x0 * FLOE_PAR - hx - 30, span: (x1 - x0) * FLOE_PAR + 2 * hx + 60,
  })
}

const ACTS: Record<ActName, Act> = {
  run: (b) => run(b, b.range(70, 130), b.range(-0.08, 0.08), b.range(4, 8)),
  // 斜坡：比較陡的上坡、下坡（往上或往下看地形決定）
  slope: (b) => {
    const mid = (Y_LO + Y_HI) / 2
    const dir = b.y > mid + 20 ? -1 : b.y < mid - 20 ? 1 : b.chance(0.5) ? -1 : 1
    run(b, b.range(60, 90), dir * b.range(0.28, 0.42), b.range(3, 6))
  },
  // 很窄的通道：上下只比潛水艇（加上俯仰）多一兩公尺
  squeeze: (b) => {
    const a = b.go(b.x + 12, b.y, 'run', 3)
    const s = b.go(b.x + b.range(50, 80), b.y, 'squeeze', b.range(0.7, 1.3), 2)
    const c = b.go(b.x + 12, b.y, 'run', 3)
    b.zone([a, s, c], { fog: 0.05 })
  },
  // 之字形：窄的通道一上一下
  slalom: (b) => {
    const segs = [b.go(b.x + 12, b.y, 'run', 3)]
    const n = 3 + Math.floor(b.rnd() * 2)
    const mid = clamp(b.y, Y_LO + 8, Y_HI - 8)
    for (let k = 0; k < n; k++) {
      const dy = (k % 2 === 0 ? 1 : -1) * b.range(4, 6)
      segs.push(b.go(b.x + b.range(22, 28), mid + dy, 'squeeze', b.range(1.1, 1.6), 2))
    }
    segs.push(b.go(b.x + 18, b.y, 'run', 3))
    b.zone(segs, { fog: 0.05 })
  },
  drop,
  climb,
  // 熱泉：洞窟的地板上 2～6 個噴口（大小、噴法、間隔都不一樣），前面的通道有時候也有一個
  vents: (b) => {
    const x0 = b.x
    const seg = cavern(b, b.range(120, 170), b.range(10, 14))
    b.ventField(seg, 2 + Math.floor(b.rnd() * (3 + 2 * b.diff)))
    b.decorate(seg, 20)
    b.zone([seg], { fog: 0.1, x0: x0 - 10 })
  },
  // 火山：深的洞窟（不夠深先往下），一座大小不一樣的火山，有時候旁邊還有一座小的
  volcano: (b) => {
    const r = b.rnd()
    const s = r < 0.35 ? b.range(0.7, 0.9) : r < 0.75 ? b.range(1.0, 1.3) : b.range(1.45, 1.8)
    const h = 6.5 * s + b.range(0, 2)
    const padY = h + b.range(3.5, 6)
    // 洞窟要夠深（地板到地形的底留得下山腳）
    if (b.y - ED - padY < Y0 + MARGIN + 6 || b.y > 0) moveTo(b, clamp(b.range(-50, -25), Y_LO + padY + 8, Y_HI - 10))
    const x0 = b.x
    const seg = cavern(b, b.range(130, 170) * (0.85 + 0.25 * s), padY)
    const xm = (seg.ax + seg.bx) / 2 + b.range(-12, 12)
    volcano(b, xm, b.floor(seg, xm), s, h)
    if (b.chance(0.35)) {
      // 旁邊一座小的（寄生火山），自己噴自己的
      const xs = xm + (b.chance(0.5) ? -1 : 1) * b.range(30, 45)
      const ss = s * b.range(0.45, 0.65)
      volcano(b, xs, b.floor(seg, xs), ss, 6.5 * ss + b.range(0, 1))
    }
    b.zone([seg], { fog: 0.1, x0: x0 - 10 })
  },
  // 冰層下面的通道（不夠高先往上）：天花板是冰、往下垂的冰脊（有時候垂到只剩潛水艇過得去）、冰柱尖端往下流冷鹵水、
  // 前面一塊一塊飄過的浮冰擋住視線；越冷螺旋槳越快結冰
  ice: (b) => {
    if (b.y < 20) moveTo(b, Math.min(Y_HI - 3, b.range(30, 52)))
    const len = b.range(140, 190)
    const seg = b.go(b.x + len, b.y + b.range(-6, 4), 'ice', b.range(3.5, 5))
    const top = Math.min(b.ceil(seg, seg.ax), b.ceil(seg, seg.bx))
    // 冰脊：從冰層往下垂；有的垂到核心（只剩剛好過得去的縫）
    for (let x = seg.ax + b.range(10, 20); x < seg.bx - 12; x += b.range(20, 36)) {
      const curtain = b.chance(0.25 + 0.2 * b.diff)
      const ry = (curtain ? seg.padY + 0.8 : Math.min(seg.padY + 1, b.range(3, 6))) + 3
      b.plan.blobs.push({ x, y: b.ceil(seg, x) + 3, rx: curtain ? b.range(5, 9) : b.range(6, 12), ry, ice: true })
      if (b.chance(0.6)) {
        const xi = x + b.range(8, 12)
        const c = b.ceil(seg, xi)
        b.plan.spikes.push({ x: xi, base: c + 4, tip: c - Math.min(seg.padY + 1, b.range(2, 5)), w: b.range(1.2, 2.2), bend: 0, ice: true })
      }
    }
    // 冷泉：1～2 根冰柱，尖端停在通道上面一點，冷鹵水往下流過路線
    const nb = 1 + (b.chance(0.3 + 0.4 * b.diff) ? 1 : 0)
    for (let k = 0; k < nb; k++) {
      const x = seg.ax + len * b.range(0.2 + 0.4 * k, 0.45 + 0.4 * k)
      const c = b.ceil(seg, x)
      b.brine(x, c + 4, c - b.range(1, Math.max(1.2, seg.padY - 0.5)))
    }
    // 浮冰：大小、間隔不一樣，跟著海流飄
    const flow = b.range(-0.8, 0.8)
    for (let wx = seg.ax + b.range(10, 30); wx < seg.bx + 10; wx += b.range(30, 70)) {
      floe(b, wx, yOn(seg, wx) + b.range(-2, 9), yOn(seg, wx) + 3, 0, flow, seg.ax, seg.bx)
    }
    b.zone([seg], { fog: 0.04, ice: 1, top, cold: (0.3 + 0.5 * b.diff) * b.range(0.8, 1.3), fx: flow, gust: 0.3 }, 12)
    b.plan.zones[b.plan.zones.length - 1].y1 = top + 30
  },
  // 混濁的水：泥沙揚起來，看不遠（要靠聲納）。濁的程度、海流不一樣，有時候一大團濁流沖過來；彎彎曲曲的
  murk: (b) => {
    const x0 = b.x
    const r = b.rnd() + 0.3 * b.diff
    const fog = r < 0.4 ? b.range(0.45, 0.65) : r < 0.85 ? b.range(0.7, 0.95) : b.range(1.05, 1.3)
    const segs: Seg[] = []
    const n = 2 + Math.floor(b.rnd() * 3)
    for (let k = 0; k < n; k++) segs.push(run(b, b.range(45, 75), (k % 2 ? 1 : -1) * b.range(0.05, 0.3), b.range(3.5, 6)))
    const fx = (b.chance(0.5) ? -1 : 1) * b.range(1.2, 3.2) * (0.8 + 0.4 * b.diff)
    const z = b.zone(segs, {
      fog, fx, fy: b.range(-0.5, 0.5), gust: b.range(0.3, 0.8), surge: b.chance(0.4 + 0.4 * b.diff) ? b.range(26, 42) : 0,
    })
    z.x0 = Math.min(z.x0, x0 - 10)
    // 漂來漂去的泥沙、碎屑（擋住視線）
    for (let wx = x0 + b.range(10, 40); wx < b.x; wx += b.range(35, 70)) {
      const s = segs.find((g) => wx <= Math.max(g.ax, g.bx)) ?? segs[segs.length - 1]
      floe(b, wx, yOn(s, wx) + b.range(-4, 10), yOn(s, wx) + 3, 1, fx, x0, b.x)
    }
    // 一團一團很濃的泥沙（靠著岩壁）
    for (let k = 0; k < 1 + Math.floor(b.rnd() * 2); k++) {
      const s = segs[Math.floor(b.rnd() * segs.length)]
      const x = b.range(Math.min(s.ax, s.bx), Math.max(s.ax, s.bx))
      b.plan.veils.push({ x, y: b.chance(0.5) ? b.ceil(s, x) - 2 : b.floor(s, x) + 2, rx: b.range(8, 16), ry: b.range(5, 9), d: b.range(0.6, 1.1) })
    }
  },
  // 有魚群的大洞窟
  grotto: (b) => {
    const seg = cavern(b, b.range(90, 130), b.range(8, 12))
    b.decorate(seg, 16)
    b.zone([seg], { fog: 0.03 })
  },
  /**
   * 回頭路：A 層往右開到底 → 往下（或往上）→ B 層整段往左開回去 → 再往下 → C 層往右開出去（S 形）。
   * 第一個轉角直直往前有時候是一條假路（死路）；有時候 A、B 兩層中間有一條很窄的煙囪（接回剛剛走過的那一層）。
   * 往回開的那一層常常有逆向的海流、比較混濁
   */
  switchback: (b) => {
    const pa = b.range(3, 4.5)
    const pb = b.range(2.5, 4)
    const pc = b.range(3, 4.5)
    const g1 = rowGap(pa, pb) + b.range(0, 8)
    const g2 = rowGap(pb, pc) + b.range(0, 8)
    const dir = b.y > (Y_LO + Y_HI) / 2 ? -1 : 1
    const need = g1 + g2
    if (dir < 0 && b.y - need < Y_LO + 2) moveTo(b, Y_LO + 2 + need + b.range(0, 6))
    if (dir > 0 && b.y + need > Y_HI - 2) moveTo(b, Y_HI - 2 - need - b.range(0, 6))
    b.go(b.x + b.range(30, 40), b.y, 'run', pa) // 入口（離前一段遠一點）
    const xs = b.x
    const ya = b.y
    const L = b.range(170, 230)
    const A = b.go(xs + L, ya, 'run', pa)
    b.decorate(A)
    b.go(b.x, ya + dir * g1, 'shaft', b.range(2, 3.5), b.range(1.8, 3.2))
    const back = L - b.range(15, 45)
    const B = b.go(b.x - back, b.y, 'run', pb)
    b.decorate(B)
    b.go(b.x, b.y + dir * g2, 'shaft', b.range(2, 3.5), b.range(1.8, 3.2))
    const decoy = b.chance(0.65) ? b.range(35, 70) : 0
    const C = b.go(xs + L + decoy + b.range(50, 75), b.y, 'run', pc)
    b.decorate(C)
    if (decoy > 0) {
      // 第一個轉角直直往前：看起來路還沒完，其實是死路
      b.spur('decoy', xs + L, ya, [[xs + L + decoy, ya + b.range(-4, 4), pa, 4]])
      const e = b.plan.spurs[b.plan.spurs.length - 1].end
      b.pocket(e.x, e.y, b.chance(0.5))
    }
    if (b.chance(0.55)) {
      // A、B 兩層中間的煙囪：很窄，接回剛剛走過的那一層
      const lo = xs + L - back + 30
      const hi = xs + L - 40
      if (hi > lo) {
        const xc = b.range(lo, hi)
        b.spur('chimney', xc, ya, [[xc, ya + dir * g1, b.range(1.5, 2.5), b.range(1.4, 2.2)]], 'shaft')
      }
    }
    // 往回開的那一層：逆向的海流（推著往右），有時候很混濁、有時候很冷
    const r = b.rnd()
    b.zone([B], {
      fx: b.range(0.8, 2.2) * (0.7 + 0.6 * b.diff), gust: 0.5,
      fog: r < 0.45 ? b.range(0.45, 0.8) : 0.08, cold: r > 0.75 ? b.range(0.3, 0.6) : 0,
    }, 6)
  },
  /**
   * 超大的洞窟：四、五百公尺寬、一百六十公尺高（牆在聲納範圍外面），入口在左邊的牆、出口在右邊的牆上
   * 不一樣的高度（要發聲納找）。天花板垂下很大的鐘乳石、地板長出石筍、中間浮著岩塊（都離路線遠一點）；
   * 有時候地板上有一座很大的火山（不然就是一片熱泉）。大範圍的海流忽大忽小
   */
  vast: (b) => {
    const len = b.range(380, 540)
    const yb = Y0 + 16 + b.range(0, 6)
    const yt = Y1 - 16 - b.range(0, 6)
    // 入口：開進左邊的牆
    const lo = yb + ED + 14
    const hi = yt - EU - 14
    if (b.y < lo || b.y > hi) moveTo(b, clamp(b.y, lo + 5, hi - 5))
    b.go(b.x + b.range(24, 34), b.y, 'run', b.range(3.5, 5))
    const xL = b.x + 6
    const yIn = b.y
    b.room({ x0: xL, x1: xL + len, y0: yb, y1: yt, r: 34, rough: 9 })
    // 出口：跟入口差 40 公尺以上
    let yOut = b.range(lo + 6, hi - 6)
    if (Math.abs(yOut - yIn) < 40) yOut = yIn + 40 * (yIn < (lo + hi) / 2 ? 1 : -1) * b.range(1, 1.4)
    yOut = clamp(yOut, lo + 6, hi - 6)
    const big = b.chance(0.55)
    const xv = xL + len * b.range(0.35, 0.65)
    let s = 0
    let h = 0
    if (big) {
      s = b.range(2.1, 2.7)
      h = 9.5 * s
    }
    // 中間經過的點：有大火山的話從火山上面飛過（噴發的時候會被沖到）
    const ym = big ? clamp(yb + h + ED + b.range(14, 30), lo, hi) : b.range(lo, hi)
    const mid = b.go(xv + b.range(-20, 20), ym, 'vast', 3, 4)
    const ex = b.go(xL + len - 2, yOut, 'vast', 3, 4)
    if (big) volcano(b, xv, yb + 2, s, h)
    else {
      // 地板上一片熱泉：噴得很高，但路線（一定過得去的那條）在噴發柱上面 3 公尺以上；
      // 想抄近路貼著地板開的話會被沖到
      for (let k = 0, x = xL + b.range(40, 90); k < 5 && x < xL + len - 40; k++, x += b.chance(0.35) ? b.range(8, 16) : b.range(30, 100)) {
        const v = b.vent(x, yb + 3, 3, b.range(0.3, 1.1))
        const ry = yOn(x < mid.bx ? mid : ex, x)
        v.h = Math.min(v.h, ry - ED - 3 - v.y)
        if (v.h < 12) b.plan.vents.pop()
      }
    }
    // 鐘乳石、石筍：離路線 16 公尺以上
    for (let x = xL + b.range(30, 60); x < xL + len - 30; x += b.range(45, 90)) {
      const seg = x < mid.bx ? mid : ex
      const ry = yOn(seg, x)
      if (big && Math.abs(x - xv) < h / 0.42 + 10) continue
      if (yt - (ry + EU + 16) > 12 && b.chance(0.6)) {
        b.plan.spikes.push({ x, base: yt + 8, tip: Math.max(ry + EU + 16, yt - b.range(25, 60)), w: b.range(6, 13), bend: b.range(-6, 6), ice: false })
      }
      if (ry - ED - 16 - yb > 12 && b.chance(0.6)) {
        b.plan.spikes.push({ x: x + b.range(-15, 15), base: yb - 8, tip: Math.min(ry - ED - 16, yb + b.range(20, 50)), w: b.range(7, 14), bend: b.range(-6, 6), ice: false })
      }
    }
    // 浮著的岩塊
    for (let k = 0; k < 3; k++) {
      const x = xL + len * b.range(0.15, 0.85)
      const seg = x < mid.bx ? mid : ex
      const ry = yOn(seg, x)
      const rx = b.range(8, 18)
      const rr = b.range(5, 10)
      const y = b.chance(0.5) ? ry + EU + 16 + rr + b.range(0, 20) : ry - ED - 16 - rr - b.range(0, 20)
      if (y - rr > yb + 10 && y + rr < yt - 10) b.plan.blobs.push({ x, y, rx, ry: rr, ice: false })
    }
    // 出口的隧道
    const out = b.go(b.x + b.range(45, 65), yOut, 'run', b.range(3, 4.5))
    b.decorate(out, 12)
    const z = b.zone([mid, ex], { fog: 0.03, fx: b.range(-1.6, 1.6), fy: b.range(-0.4, 0.4), gust: b.range(0.6, 1.0) }, 0)
    z.x0 = xL
    z.x1 = xL + len
    z.y0 = yb
    z.y1 = yt
  },
  /**
   * 隱藏的通道：寬的通道看起來一直往前（是死路），真正的路是天花板（有時候是地板）上一條很窄的豎井，
   * 入口兩邊有尖石夾著、一團泥沙遮著；探照燈往前下方照，照不到頭頂，發聲納才看得出來
   */
  hidden: (b) => {
    const pa = b.range(4.5, 6.5)
    const pn = b.range(3, 4.5)
    const g = rowGap(pa, pn) + b.range(2, 8)
    let dir = b.chance(0.75) ? 1 : -1
    if (dir > 0 && b.y + g > Y_HI - 2 && b.y - g >= Y_LO + 2) dir = -1
    if (dir < 0 && b.y - g < Y_LO + 2 && b.y + g <= Y_HI - 2) dir = 1
    if (dir > 0 && b.y + g > Y_HI - 2) moveTo(b, Y_HI - 2 - g - b.range(0, 6))
    if (dir < 0 && b.y - g < Y_LO + 2) moveTo(b, Y_LO + 2 + g + b.range(0, 6))
    const A = b.go(b.x + b.range(45, 75), b.y, 'run', pa)
    b.decorate(A, 14)
    const xh = b.x
    const yh = b.y
    // 假路：寬的通道繼續往前，盡頭是死路
    const dl = b.range(90, 150)
    const decoy = b.spur('decoy', xh, yh, [[xh + dl, yh + b.range(-6, 6), pa, 4]])
    b.decorate(decoy.segs[0], 20)
    b.pocket(decoy.end.x, decoy.end.y, b.chance(0.6))
    // 很窄的豎井（真正的路）
    b.go(xh, yh + dir * g, 'shaft', b.range(1.5, 2.5), b.range(1.2, 1.8))
    const N = b.go(xh + dl + b.range(55, 75), b.y, 'run', pn)
    b.decorate(N)
    // 遮住入口：兩根尖石夾著井口、一團泥沙
    const sh = b.plan.segs[b.plan.segs.length - 2]
    const wall = dir > 0 ? yh + EU + pa : yh - ED - pa
    for (const side of [-1, 1]) {
      const x = xh + (side < 0 ? -EL : ER) + side * (sh.padX + b.range(0.5, 2.5))
      const reach = Math.min(pa + 0.8, b.range(3, 6))
      b.plan.spikes.push({ x, base: wall + dir * 5, tip: wall - dir * reach, w: b.range(2, 3.5), bend: 0, ice: false })
    }
    b.plan.veils.push({ x: xh, y: wall - dir * 2, rx: b.range(10, 15), ry: b.range(6, 9), d: b.range(1.0, 1.4) })
    b.zone([A, decoy.segs[0]], { fog: b.range(0.2, 0.35) }, 6)
  },
  /**
   * 分岔：上面一條、下面一條，走一段以後再接回來。一條有熱泉或海流，另一條很窄、很濁；
   * 路線（測試的自動駕駛）走其中一條，另一條是支線（loop）
   */
  fork: (b) => {
    const pu = b.range(3, 4.5)
    const pl = b.range(1.4, 2.4)
    const sep = rowGap(pu, pl) + b.range(0, 6)
    const du = sep * b.range(0.4, 0.6)
    const dl = sep - du
    if (b.y + du > Y_HI - 2) moveTo(b, Y_HI - 2 - du - b.range(0, 5))
    if (b.y - dl < Y_LO + 2) moveTo(b, Y_LO + 2 + dl + b.range(0, 5))
    b.go(b.x + b.range(20, 30), b.y, 'run', 4)
    const xa = b.x
    const ya = b.y
    const L = b.range(180, 240)
    const xb = xa + L
    const yb = ya + b.range(-4, 4)
    const k = b.range(0.45, 0.7) // 斜的那段的斜率
    const up: [number, number, number, number][] = [
      [xa + du / k, ya + du, pu, 4], [xb - (ya + du - yb) / k, ya + du, pu, 4], [xb, yb, pu, 4]]
    const dn: [number, number, number, number][] = [
      [xa + dl / k, ya - dl, pl, 2], [xb - (yb - (ya - dl)) / k, ya - dl, pl, 2], [xb, yb, pl, 2]]
    const mainUp = b.chance(0.5)
    const main = mainUp ? up : dn
    const segs: Seg[] = []
    for (const [x, y, p, px] of main) segs.push(b.go(x, y, 'run', p, px))
    const other = b.spur('loop', xa, ya, mainUp ? dn : up)
    const upper = mainUp ? segs : other.segs
    const lower = mainUp ? other.segs : segs
    // 上面那條：熱泉（有時候是一陣一陣的海流）
    if (b.chance(0.65)) b.ventField(upper[1], 2 + Math.floor(b.rnd() * 2), 8)
    else b.zone([upper[1]], { fx: -b.range(1.5, 3), gust: 0.7, fog: 0.1 }, 6)
    b.decorate(upper[1])
    // 下面那條：很窄、很濁
    b.zone(lower, { fog: b.range(0.6, 0.95), fx: b.range(-1, 1) }, 6)
    b.go(b.x + b.range(25, 35), b.y, 'run', 4)
  },
}

/** 打亂順序（雜湊的亂數） */
function shuffle<T>(b: Builder, a: T[]): T[] {
  for (let k = a.length - 1; k > 0; k--) {
    const j = Math.floor(b.rnd() * (k + 1))
    ;[a[k], a[j]] = [a[j], a[k]]
  }
  return a
}

/**
 * 路線排完以後：豎井的井口直直往前（看起來路還沒完）的假路、旁邊的死路。
 * 每一條先檢查外框不會碰到別的通道（只有接上去的那一段例外）才加：死路一定是死路，不會意外打通
 */
function deadEnds(b: Builder): void {
  const { segs } = b.plan
  // 豎井的井口直直往前
  for (let k = 1; k < segs.length - 1; k++) {
    const sh = segs[k]
    const prev = segs[k - 1]
    if (sh.kind !== 'shaft' || prev.ay !== prev.by || Math.abs(prev.bx - prev.ax) < 20 || !b.chance(0.45)) continue
    const d = Math.sign(prev.bx - prev.ax)
    const len = b.range(35, 70)
    const s = b.seg(prev.bx, prev.by, prev.bx + d * len, prev.by, 'run', prev.padY, 4)
    const box = Builder.boxOf(s)
    const pr = b.range(7, 11)
    box.x0 -= d < 0 ? pr + 4 : 0
    box.x1 += d > 0 ? pr + 4 : 0
    const skip = new Set([b.segBox[k - 1], b.segBox[k]])
    if (!b.free(box, 14, skip)) continue
    b.spur('decoy', prev.bx, prev.by, [[prev.bx + d * len, prev.by, prev.padY, 4]])
    b.pocket(prev.bx + d * len, prev.by, b.chance(0.5))
  }
  // 旁邊岔出去的死路：先很陡地往上（或往下）一層，再橫著走一段，盡頭是塌掉的小房間。
  // 橫的那段在另一層（跟主通道隔一層岩石），看起來就是另一條路；要開進去、發聲納才知道是死的
  // 想要幾條（至少讓死路、假路加起來有 3 條）
  const want = Math.max(3 + Math.floor(b.rnd() * 3) - b.plan.spurs.filter((s) => s.kind === 'decoy').length, 1)
  let got = 0
  for (let tries = 0; tries < 600 && (got < want || (tries < 160 && got < want + 1)); tries++) {
    const k = 1 + Math.floor(b.rnd() * (segs.length - 2))
    const p = segs[k]
    const len0 = Math.abs(p.bx - p.ax)
    if ((p.kind !== 'run' && p.kind !== 'cavern' && p.kind !== 'ice') || len0 < 50) continue
    const t = b.range(0.25, 0.75)
    const ax = p.ax + (p.bx - p.ax) * t
    const ay = yOn(p, ax)
    const d = b.chance(0.6) ? 1 : -1
    const dx1 = d * b.range(0, 14)
    const dx2 = d * b.range(35, 70)
    let dy = (b.chance(0.5) ? 1 : -1) * (rowGap(p.padY, 3.5) + b.range(0, 10))
    if (ay + dy > Y_HI - 6 || ay + dy < Y_LO + 6) dy = -dy
    if (ay + dy > Y_HI - 6 || ay + dy < Y_LO + 6) continue
    const pad = b.range(2.5, 3.5)
    const px = b.range(1.6, 2.6)
    const bx = ax + dx1
    const by = ay + dy
    const ex = bx + dx2
    const ey = by + b.range(-4, 4)
    const pts: Pt[] = []
    for (let u = 0; u < 1; u += 0.1) pts.push({ x: ax + dx1 * u, y: ay + dy * u })
    const full = pts.length
    for (let u = 0; u <= 1.0001; u += 0.1) pts.push({ x: bx + (ex - bx) * u, y: by + (ey - by) * u })
    if (!b.sideFree(pts, full, pad, Math.max(px, 3), ax, ay)) continue
    const sp = b.spur('dead', ax, ay, [[bx, by, Math.min(pad, 2.5), px], [ex, ey, pad, 3]])
    const inIce = b.plan.zones.some((z) => z.ice > 0 && ax > z.x0 && ax < z.x1 && ay > z.y0 && ay < z.y1)
    b.pocket(sp.end.x, sp.end.y, b.chance(0.7), inIce, d)
    got++
  }
}

/** 零星的熱泉：普通的通道裡偶爾冒出一個（不會只在「熱泉」那一段才有） */
function scatterVents(b: Builder): void {
  const { segs, vents } = b.plan
  for (let k = 2; k < segs.length - 2; k++) {
    const s = segs[k]
    if (s.kind !== 'run' || Math.abs(s.bx - s.ax) < 45 || Math.abs(s.by - s.ay) > Math.abs(s.bx - s.ax) * 0.2) continue
    if (!b.chance(0.12 + 0.18 * (k / segs.length))) continue
    const x = s.ax + (s.bx - s.ax) * b.range(0.25, 0.75)
    if (vents.some((v) => Math.abs(v.x - x) < 25 && Math.abs(v.y - yOn(s, x)) < 40)) continue
    b.vent(x, b.floor(s, x), Math.max(0.5, s.padY - 1.5), b.range(0.2, 0.7))
  }
}

/** 產生一個關卡（同一個種子、同一個配方每次都一樣） */
export function planLevel(seed: number, def: LevelDef = LEVEL_1): LevelPlan {
  const b = new Builder(seed, def.name)
  const plan = b.plan
  // 起點：一個房間，潛水艇停在中間
  b.x = 0
  b.y = b.range(-10, 25)
  plan.route.push({ x: 0, y: b.y })
  plan.start = { x: 0, y: b.y }
  b.room({ x0: -EL - 14, x1: 34, y0: b.y - ED - 6, y1: b.y + EU + 6, r: 7, rough: 0 })
  run(b, b.range(50, 70), 0, 5)
  const fill: ActName[] = []
  for (let k = 0; k < def.fillerCount; k++) fill.push(def.fillers[Math.floor(b.rnd() * def.fillers.length)])
  // 照難度排：同一級的打亂，鄰近的等級混一點
  const acts = shuffle(b, [...def.acts, ...fill])
    .map((a) => ({ a, k: (TIER[a] ?? 1) + b.range(0, 1.1) }))
    .sort((p, q) => p.k - q.k)
    .map((p) => p.a)
  acts.forEach((a, k) => {
    b.diff = acts.length > 1 ? k / (acts.length - 1) : 0
    // 名字等開完再記：段落前面可能先接一個豎井（記成 drop／climb），順序才對得上路線
    ACTS[a](b)
    if (a !== 'drop' && a !== 'climb') plan.acts.push(a)
  })
  // 終點：再開一段到信標前面的房間
  run(b, b.range(40, 60), 0, 5)
  const gx = b.x
  const gy = b.y
  plan.goal = { x: gx, y: gy }
  const floor = gy - ED - 7
  b.room({ x0: gx - 34, x1: gx + ER + 20, y0: floor, y1: gy + EU + 7, r: 7, rough: 0 })
  plan.beacon = { x: gx + ER + 7, y: gy + 3, floor }
  deadEnds(b)
  scatterVents(b)
  return plan
}

/** 路線全長（公尺） */
export function routeLength(plan: LevelPlan): number {
  let L = 0
  for (const s of plan.segs) L += Math.hypot(s.bx - s.ax, s.by - s.ay)
  return L
}

/** 全部的段落（路線 + 支線）：地形照這些挖 */
export function allSegs(plan: LevelPlan): Seg[] {
  const out = [...plan.segs]
  for (const sp of plan.spurs) out.push(...sp.segs)
  return out
}
