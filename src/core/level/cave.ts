/**
 * 關卡的地形（terrain.ts 的 Shape）：照 plan.ts 的藍圖挖出來的洞穴。
 *
 * 密度（正的是岩石，大約是到岩壁的距離）一層一層疊：
 *   1. 看得到的洞穴：路線、支線（死路、假路、分岔、煙囪）每一段「碰撞框 + padX、padY 沿著那一段掃過去」的圓角形狀、
 *      洞窟和死路盡頭的房間，平滑地接在一起（smin）
 *   2. 岩壁的起伏：大的鼓起、凹進去，加上小的坑坑洞洞（只在岩壁附近算）；超大洞窟的牆再加一層很大的凹凸。
 *      每個環境的岩壁長得不一樣（Zone.style，邊上慢慢變，密度不會跳）：火山是尖尖的脊、冰很平滑、
 *      濁水的泥沙大大軟軟地鼓起來、地熱是一顆一顆的硬殼
 *   3. 地形特徵：鐘乳石、石筍、大石頭、冰脊、冰柱、火山（兩邊坡度、火山口寬窄都不一樣）、熱泉的煙囪
 *      （取比較大的：疊上去的岩石）
 *   4. 最後挖出核心（碰撞框沿著路線、支線掃過去 + CORE_PAD）：上面疊了什麼都挖掉，所以一定過得去
 *
 * 冰層：冰的區域（Zone.ice，一塊長方形）裡，冰層底（top - 2）以上的岩石都是冰；冰脊、冰柱也是冰（TMAT.ICE，畫面是淡藍色）
 * 礦脈區（plan.ores）：裡面的岩石（不是冰的）大部分是礦石（TMAT.ORE，聲納的回波只有一半）；邊界、中間夾的普通岩石照雜訊。
 * 只換岩石的種類，密度不變（地形的形狀跟沒有礦一樣）
 * 結冰的岩石（TMAT.ICED）：冰的通道（路線那一格是冰的，加上接在旁邊的支線、房間）四周剩下的岩石。
 * 兩種通道中間的岩石照離哪一種近，交界彎彎曲曲（跟前景冰牆的範圍一樣）：不會結到隔壁火山的牆上
 */
import { clamp, fbm2, hash1, smoothstep } from '../noise'
import { DMAX, TMAT, type Shape } from '../terrain'
import { allSegs, type Box, type Charge, CHG_EDGE, ED, EL, ER, EU, type LevelPlan, type Ore, ORE_EDGE, type Seg, STYLE, type Zone, yOn } from './plan'

/** 地形特徵影響多遠（跟 terrain.ts 的 REACH 一樣：距離記到 DMAX 為止） */
const REACH = DMAX + 2

/** 一段一段的折線（-0.5～0.5）：每隔 1 一個亂數高度，中間直直連過去（雜訊是彎彎的），轉折的地方是尖的 */
function zigzag(u: number, seed: number): number {
  const i = Math.floor(u)
  const a = hash1(i, seed)
  return a + (hash1(i + 1, seed) - a) * (u - i) - 0.5
}
/** 岩壁的起伏只在離岩壁多遠以內算 */
const ROUGH = DMAX + 8
/** 結冰的岩石跟一般岩石的交界，最多往兩邊彎幾公尺 */
const ICED_EDGE = 5
/** 冰退掉的地方（plan.melts）四周的岩石一起退幾公尺、邊界彎彎曲曲多少 */
const BARE = 9
const BARE_ROUGH = 7
/**
 * 帶電的礦石區：雜訊超過多少才是帶電的礦石（0.6 + 雜訊 > CHG_FILL）。0.42 大約七成的岩壁表面是：
 * 一大片一大片的，中間留一點空隙（整面牆都是的話看起來像一條發光的管子，沒有礦脈的感覺）
 */
const CHG_FILL = 0.42

/**
 * 一個方框沿著線段 A → B 掃過去的形狀（凸六邊形，再往外圓 r 公尺）的距離場（外面正、裡面負）。
 * 方框相對原點往左 l、右 rr、下 d、上 u。水平、垂直的線段是一個圓角矩形（便宜）
 */
export class Sweep {
  readonly x0: number
  readonly x1: number
  readonly y0: number
  readonly y1: number
  private readonly box: boolean
  private readonly cx: number
  private readonly cy: number
  private readonly hx: number
  private readonly hy: number
  private readonly v = new Float64Array(12)
  readonly r: number

  constructor(ax: number, ay: number, bx: number, by: number, l: number, rr: number, d: number, u: number, r: number) {
    this.r = r
    if (bx < ax) {
      ;[ax, bx] = [bx, ax]
      ;[ay, by] = [by, ay]
    }
    this.x0 = ax - l
    this.x1 = bx + rr
    this.y0 = Math.min(ay, by) - d
    this.y1 = Math.max(ay, by) + u
    // 內縮 r（之後再往外圓 r）
    l -= r
    rr -= r
    d -= r
    u -= r
    this.box = Math.abs(bx - ax) < 1e-6 || Math.abs(by - ay) < 1e-6
    this.cx = (this.x0 + this.x1) / 2
    this.cy = (this.y0 + this.y1) / 2
    this.hx = (this.x1 - this.x0) / 2 - r
    this.hy = (this.y1 - this.y0) / 2 - r
    // 六邊形（逆時針）：A 在左下、B 在右上，或 A 在左上、B 在右下
    const v = this.v
    const pts = by >= ay
      ? [ax - l, ay - d, ax + rr, ay - d, bx + rr, by - d, bx + rr, by + u, bx - l, by + u, ax - l, ay + u]
      : [ax - l, ay - d, bx - l, by - d, bx + rr, by - d, bx + rr, by + u, ax + rr, ay + u, ax - l, ay + u]
    for (let k = 0; k < 12; k++) v[k] = pts[k]
  }

  /**
   * 到外框的距離（框外面幾公尺；裡面是 0）：形狀在框裡面，所以在框外面的話 sd ≥ 這個，先用它判斷要不要算
   * （在框裡面 sd 可能是負的，這個說不準：一定要算）
   */
  boxDist(x: number, y: number): number {
    const dx = Math.max(this.x0 - x, x - this.x1, 0)
    const dy = Math.max(this.y0 - y, y - this.y1, 0)
    return Math.sqrt(dx * dx + dy * dy)
  }

  sd(x: number, y: number): number {
    if (this.box) {
      const qx = Math.abs(x - this.cx) - this.hx
      const qy = Math.abs(y - this.cy) - this.hy
      const ox = Math.max(qx, 0)
      const oy = Math.max(qy, 0)
      return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - this.r
    }
    // 凸多邊形：裡面 = 到每條邊的直線的距離取最大（負的）；外面 = 到最近的邊
    const v = this.v
    let inside = -Infinity
    let d2 = Infinity
    for (let i = 0, j = 5; i < 6; j = i++) {
      const vx = v[2 * i]
      const vy = v[2 * i + 1]
      const ex = v[2 * j] - vx
      const ey = v[2 * j + 1] - vy
      const wx = x - vx
      const wy = y - vy
      const ee = ex * ex + ey * ey
      if (ee < 1e-12) continue
      // 到這條邊的直線的距離（外面正）：多邊形是逆時針，e 是倒著走（i → j），外面在 e 的左邊
      const s = (wy * ex - wx * ey) / Math.sqrt(ee)
      if (s > inside) inside = s
      const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / ee))
      const bx = wx - ex * t
      const by = wy - ey * t
      const dd = bx * bx + by * by
      if (dd < d2) d2 = dd
    }
    return (inside > 0 ? Math.sqrt(d2) : inside) - this.r
  }
}

/** 路線的第 k 段是不是冰的通道 */
function iceSeg(plan: LevelPlan, k: number): boolean {
  for (const l of plan.legs) if (k >= l.seg0 && k < l.seg1) return l.biome === 'ice'
  return false
}

/** 離 (x, y) 最近的那一段路線是不是冰的通道（支線、房間用） */
function iceNear(plan: LevelPlan, x: number, y: number): boolean {
  let best = Infinity
  let ice = false
  for (const l of plan.legs) {
    for (let k = l.seg0; k < l.seg1; k++) {
      const s = plan.segs[k]
      const ex = s.bx - s.ax
      const ey = s.by - s.ay
      const t = clamp(((x - s.ax) * ex + (y - s.ay) * ey) / (ex * ex + ey * ey || 1), 0, 1)
      const dx = x - s.ax - ex * t
      const dy = y - s.ay - ey * t
      const d = dx * dx + dy * dy
      if (d < best) {
        best = d
        ice = l.biome === 'ice'
      }
    }
  }
  return ice
}

/** 平滑的聯集（兩塊水接起來的地方是圓的） */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}

export class CaveShape implements Shape {
  mat = 0
  /** 這一點到岩石至少多遠：在核心裡面的話是到核心邊緣的距離（核心一定是水） */
  clear = 0
  lo = 0
  hi = 0
  /** 每一段（路線 + 支線）的「看得到的洞穴」、「核心」 */
  private readonly vis: Sweep[] = []
  private readonly core: Sweep[] = []
  private readonly rooms: Sweep[] = []
  /** 每個房間的大範圍凹凸（公尺） */
  private readonly rough: number[] = []
  // 這一欄附近的（column() 篩好）
  private nv: Sweep[] = []
  private nc: Sweep[] = []
  private nr: Sweep[] = []
  private ns: LevelPlan['spikes'] = []
  private nb: LevelPlan['blobs'] = []
  private nvol: LevelPlan['volcanoes'] = []
  private nvent: LevelPlan['vents'] = []
  private nrough: number[] = []
  /** 每一段、每個房間是不是冰的通道；這一欄附近的（跟 nv、nr 同一個順序） */
  private readonly visIce: boolean[] = []
  private readonly roomIce: boolean[] = []
  private nvIce: boolean[] = []
  private nrIce: boolean[] = []
  /** density() 用：每個房間的距離（不要每次配置） */
  private rd = new Float64Array(64)
  /** 這一欄碰得到的冰層（Zone.ice > 0） */
  private nice: Zone[] = []
  /** 這一欄碰得到的岩壁樣子（Zone.style）、在這一欄左右的權重 */
  private nsty: Zone[] = []
  private nstyW: number[] = []
  /** 這一欄碰得到的礦脈區、在這一欄左右的權重 */
  /** 這一欄附近冰退掉的地方（melt.ts） */
  private nbare: Box[] = []
  private nore: Ore[] = []
  private noreW: number[] = []
  /** 這一欄碰得到的帶電礦石區、在這一欄左右的權重 */
  private nchg: Charge[] = []
  private nchgW: number[] = []
  /** 魚群用：每一欄有哪幾段路線、支線（隨便挑一段，魚會在每一層出現） */
  private readonly flat: Seg[]

  readonly plan: LevelPlan

  constructor(plan: LevelPlan) {
    this.plan = plan
    for (const s of allSegs(plan)) {
      const round = Math.min(1.2 + 2.2 * Math.min(s.padX, s.padY), 7)
      this.vis.push(new Sweep(s.ax, s.ay, s.bx, s.by, EL + s.padX, ER + s.padX, ED + s.padY, EU + s.padY, round))
      this.core.push(new Sweep(s.ax, s.ay, s.bx, s.by, EL, ER, ED, EU, 0))
    }
    for (const r of plan.rooms) {
      this.rooms.push(new Sweep(r.x0, r.y0, r.x1, r.y0, 0, 0, 0, r.y1 - r.y0, r.r))
      this.rough.push(r.rough)
    }
    this.rd = new Float64Array(Math.max(1, plan.rooms.length))
    // 支線、房間照離路線的哪一格最近（支線從那一格岔出去）
    const icy = plan.legs.some((l) => l.biome === 'ice')
    allSegs(plan).forEach((s, k) => this.visIce.push(icy && (k < plan.segs.length ? iceSeg(plan, k) : iceNear(plan, (s.ax + s.bx) / 2, (s.ay + s.by) / 2))))
    for (const r of plan.rooms) this.roomIce.push(icy && iceNear(plan, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2))
    this.flat = allSegs(plan).filter((s) => s.ax !== s.bx)
  }

  column(x: number): boolean {
    const R = ROUGH + 6
    const nv = this.nv
    const nc = this.nc
    const nr = this.nr
    nv.length = 0
    nc.length = 0
    nr.length = 0
    this.nrough.length = 0
    this.nvIce.length = this.nrIce.length = 0
    let lo = Infinity
    let hi = -Infinity
    for (let k = 0; k < this.vis.length; k++) {
      const s = this.vis[k]
      if (x >= s.x0 - R && x <= s.x1 + R) {
        nv.push(s)
        this.nvIce.push(this.visIce[k])
        nc.push(this.core[k])
        lo = Math.min(lo, s.y0)
        hi = Math.max(hi, s.y1)
      }
    }
    let big = 0
    for (let k = 0; k < this.rooms.length; k++) {
      const r = this.rooms[k]
      if (x >= r.x0 - R && x <= r.x1 + R) {
        nr.push(r)
        this.nrIce.push(this.roomIce[k])
        this.nrough.push(this.rough[k])
        big = Math.max(big, this.rough[k])
        lo = Math.min(lo, r.y0)
        hi = Math.max(hi, r.y1)
      }
    }
    if (nv.length === 0 && nr.length === 0) return true
    // 離看得到的洞穴 REACH + 起伏以外一定是很深的岩石：那些列不用算
    this.lo = lo - REACH - 10 - 1.5 * big
    this.hi = hi + REACH + 10 + 1.5 * big
    this.ns.length = 0
    for (const f of this.plan.spikes) if (Math.abs(x - f.x) < f.w + Math.abs(f.bend) + REACH) this.ns.push(f)
    this.nb.length = 0
    for (const f of this.plan.blobs) if (Math.abs(x - f.x) < Math.max(f.rx, f.ry) + REACH) this.nb.push(f)
    this.nvol.length = 0
    for (const f of this.plan.volcanoes) if (Math.abs(x - f.x) < Math.max(f.halfL, f.halfR) + 2 + REACH) this.nvol.push(f)
    this.nvent.length = 0
    for (const f of this.plan.vents) if (f.dir > 0 && Math.abs(x - f.x) < 1.25 * f.w + REACH) this.nvent.push(f)
    this.nice.length = 0
    for (const z of this.plan.zones) if (z.ice > 0 && x >= z.x0 - 6 && x <= z.x1 + 6) this.nice.push(z)
    this.nbare.length = 0
    for (const b of this.plan.melts) if (x > b.x0 - BARE - BARE_ROUGH && x < b.x1 + BARE + BARE_ROUGH) this.nbare.push(b)
    this.nsty.length = 0
    this.nstyW.length = 0
    for (const z of this.plan.zones) {
      if (!z.style || x < z.x0 - 15 || x > z.x1 + 15) continue
      this.nsty.push(z)
      this.nstyW.push(smoothstep(z.x0 - 15, z.x0 + 15, x) * smoothstep(z.x1 + 15, z.x1 - 15, x))
    }
    this.nore.length = 0
    this.noreW.length = 0
    for (const o of this.plan.ores ?? []) {
      if (x <= o.x0 - ORE_EDGE || x >= o.x1 + ORE_EDGE) continue
      this.nore.push(o)
      this.noreW.push(smoothstep(o.x0 - ORE_EDGE, o.x0 + ORE_EDGE, x) * smoothstep(o.x1 + ORE_EDGE, o.x1 - ORE_EDGE, x))
    }
    this.nchg.length = 0
    this.nchgW.length = 0
    for (const c of this.plan.charges ?? []) {
      if (x <= c.x0 - CHG_EDGE || x >= c.x1 + CHG_EDGE) continue
      this.nchg.push(c)
      this.nchgW.push(smoothstep(c.x0 - CHG_EDGE, c.x0 + CHG_EDGE, x) * smoothstep(c.x1 + CHG_EDGE, c.x1 - CHG_EDGE, x))
    }
    return false
  }

  density(x: number, y: number): number {
    const seed = this.plan.seed
    // 1. 看得到的洞穴（到水的距離：岩石裡是正的）
    let F = 1e9
    // 離最近的冰的通道、別的通道多遠（跳過的一定比最近的遠 6 公尺以上，當成很遠就好）
    let dIce = Infinity
    let dRest = Infinity
    for (let k = 0; k < this.nv.length; k++) {
      const s = this.nv[k]
      const bd = s.boxDist(x, y)
      if (bd > 0 && bd > F + 6) continue
      const d = s.sd(x, y)
      if (this.nvIce[k]) dIce = Math.min(dIce, d)
      else dRest = Math.min(dRest, d)
      F = smin(F, d, 6)
    }
    // 超大洞窟的牆：離這個房間最近的地方再加一層很大的凹凸。凹凸多大要慢慢變（房間的牆比別的牆近 4～12 公尺之間淡進來）：
    // 一下有一下沒有的話密度會跳，算出一道看不見的薄牆
    const nr = this.nr.length
    const rd = this.rd
    for (let k = 0; k < nr; k++) {
      const r = this.nr[k]
      const bd = r.boxDist(x, y)
      rd[k] = Infinity
      if (bd > 0 && bd > F + (this.nrough[k] > 0 ? 12 : 8)) continue
      rd[k] = r.sd(x, y)
      if (this.nrIce[k]) dIce = Math.min(dIce, rd[k])
      else dRest = Math.min(dRest, rd[k])
      F = smin(F, rd[k], 8)
    }
    let big = 0
    for (let k = 0; k < nr; k++) {
      if (this.nrough[k] > 0 && rd[k] < F + 12) big = Math.max(big, this.nrough[k] * smoothstep(F + 12, F + 4, rd[k]))
    }
    // 2. 岩壁的起伏（離岩壁很遠就不用算；要慢慢淡掉，切一刀的話距離會跳，像一道看不見的牆）
    const aw = Math.abs(F)
    const RB = ROUGH + 1.5 * big
    if (aw < RB) {
      // 岩壁的樣子：每一種取最大的權重（邊上 15 公尺、上下 10 公尺慢慢變）
      let wv = 0
      let wi = 0
      let wsl = 0
      let wc = 0
      for (let k = 0; k < this.nsty.length; k++) {
        const z = this.nsty[k]
        const w = this.nstyW[k] * smoothstep(z.y0 - 10, z.y0 + 10, y) * smoothstep(z.y1 + 10, z.y1 - 10, y)
        if (w <= 0) continue
        if (z.style === STYLE.VOLCANIC) wv = Math.max(wv, w)
        else if (z.style === STYLE.ICE) wi = Math.max(wi, w)
        else if (z.style === STYLE.SILT) wsl = Math.max(wsl, w)
        else if (z.style === STYLE.CRUST) wc = Math.max(wc, w)
      }
      let g = 2.6 * fbm2(x / 26, y / 26, 2, seed + 71) + 2.8 * fbm2(x / 14, y / 14, 3, seed + 21) +
        (1.0 - 0.75 * wi) * fbm2(x / 4.5, y / 4.5, 2, seed + 33) + big * fbm2(x / 70, y / 55, 2, seed + 83)
      // 濁水：大大軟軟的泥沙鼓起來（小的坑洞被泥蓋住）
      if (wsl > 0) g += wsl * 3 * fbm2(x / 38, y / 16, 2, seed + 93)
      F += smoothstep(RB, RB - 8 - big, aw) * g
      // 細的紋路只加在岩壁表面附近（已經加上大的起伏以後，離岩壁 5 公尺以內）：加在水的中間的話，
      // 「距離 = 密度 / 斜率」的斜率被雜訊放大，水裡會算出一道看不見的牆
      const near = wv + wc + wi > 0 ? smoothstep(5, 1.5, Math.abs(F)) : 0
      if (near > 0) {
        // 火山：尖尖的脊（雜訊取絕對值翻過來）
        if (wv > 0) F += near * wv * 2.2 * (0.3 - Math.abs(fbm2(x / 9, y / 7, 2, seed + 91)))
        // 地熱：一顆一顆的硬殼
        if (wc > 0) F += near * wc * 0.8 * fbm2(x / 2.6, y / 2.6, 2, seed + 97)
        // 冰：直的邊、尖的角。冰是一片一片裂開的，不像岩石磨得圓圓的，所以用一段一段的折線（橫的、直的各一條，都有點斜）
        if (wi > 0) F += near * wi * 1.7 * (zigzag(x / 6.5 + y / 19, seed + 101) + zigzag(y / 7.5 - x / 23, seed + 103))
      }
    }
    let mat: number = TMAT.ROCK
    for (const z of this.nice) if (y > z.top - 2 && y > z.y0 && y < z.y1 + 30) mat = TMAT.ICE
    // 3. 地形特徵
    for (const f of this.ns) {
      const lo = Math.min(f.base, f.tip)
      const hi = Math.max(f.base, f.tip)
      if (y < lo - REACH || y > hi + REACH) continue
      const t = clamp((y - f.tip) / (f.base - f.tip), 0, 1)
      const w = f.w * Math.min(t ** 0.75, 3 * t)
      const cx = f.x + f.bend * (1 - t) * (1 - t)
      let g = w - Math.abs(x - cx)
      if (y < lo || y > hi) g = Math.min(g, -Math.abs(y < lo ? lo - y : y - hi))
      if (g > -8 && !f.ice) g += clamp((g + 8) / 3, 0, 1) * 1.0 * fbm2(x / 3.5, y / 3.5, 2, seed + 55)
      if (g > F) {
        F = g
        mat = f.ice ? TMAT.ICE : TMAT.ROCK
      }
    }
    for (const f of this.nb) {
      const dx = x - f.x
      const dy = y - f.y
      let g: number
      if (f.ice) {
        // 冰脊：歪歪的菱形（四條直的邊、尖尖的角），在原本的橢圓裡面，所以通道只會比較寬。
        // 照座標決定往哪邊歪；歪了以後斜率變大，除回去才還是「離邊多遠」
        const lean = 0.5 * (hash1(Math.round(f.x * 10), seed + 105) - 0.5)
        const m = f.rx * f.ry / Math.sqrt(f.rx * f.rx + f.ry * f.ry) / (1 + Math.abs(lean))
        g = (1 - Math.abs(dx - lean * dy) / f.rx - Math.abs(dy) / f.ry) * m
      } else {
        const qx = dx / f.rx
        const qy = dy / f.ry
        const k0 = Math.sqrt(qx * qx + qy * qy)
        const k1 = Math.sqrt((qx / f.rx) ** 2 + (qy / f.ry) ** 2)
        g = k1 > 1e-6 ? -(k0 * (k0 - 1)) / k1 : Math.min(f.rx, f.ry)
      }
      g = Math.min(g, Math.max(f.rx, f.ry) - Math.sqrt(dx * dx + dy * dy))
      // 冰的邊是直的，岩石坑坑洞洞
      if (g > -8 && !f.ice) g += clamp((g + 8) / 3, 0, 1) * 1.1 * fbm2(x / 3.5, y / 3.5, 2, seed + 57)
      if (g > F) {
        F = g
        mat = f.ice ? TMAT.ICE : TMAT.ROCK
      }
    }
    // 火山：兩邊的斜坡（坡度不一樣），頂上一個火山口；大的火山山坡上有一道一道的溝
    for (const v of this.nvol) {
      const dx = x - v.x
      const k = dx < 0 ? v.h / v.halfL : v.h / v.halfR
      const cr = (dx / v.crater) ** 2
      const top = v.floor + v.h - k * Math.abs(dx) - 2.4 * Math.sqrt(v.s) * Math.exp(-cr) +
        (0.6 + 0.4 * v.s) * fbm2(x / (3 * v.s), y / 3, 2, seed + 59)
      // 換算成距離：兩邊都用比較陡的那邊的坡度（左右不一樣的話山頂那一欄的密度會跳，算出一道看不見的薄牆）
      const kn = v.h / Math.min(v.halfL, v.halfR)
      let g = (top - y) * 0.85 / Math.sqrt(1 + kn * kn * 0.5)
      // 山腳下面只算 4 公尺（底是平的；再下面本來就是盆地底下的岩石）：斜坡往下延伸會越來越寬，
      // 一路算下去的話會填到旁邊的豎井、下面那一層的洞穴
      g = Math.min(g, y - (v.floor - 4))
      // 離山腳越遠一定越小：column() 只在山腳外 REACH 公尺以內算火山，那裡一定要已經比 -REACH 小，
      // 不然很緩的山坡在那一欄突然算進來，密度會跳（一道看不見的牆）
      g = Math.min(g, Math.max(v.halfL, v.halfR) + 2 - Math.abs(dx))
      if (g > F) {
        F = g
        mat = TMAT.ROCK
      }
    }
    // 熱泉的煙囪：細細的一根
    for (const v of this.nvent) {
      const t = clamp((y - v.floor + 5) / (v.y - v.floor + 5), 0, 1)
      let g = v.w * (1.25 - 0.5 * t) - Math.abs(x - v.x)
      if (y > v.y) g = Math.min(g, v.y - y)
      // 插進地板 6 公尺就好（下面可能還有一層洞穴）
      g = Math.min(g, y - (v.floor - 6))
      if (g > F) {
        F = g
        mat = TMAT.ROCK
      }
    }
    // 4. 挖出核心（平滑的 min：接的地方是圓的）
    let C = 1e9
    for (const s of this.nc) {
      const bd = s.boxDist(x, y)
      if (bd > 0 && bd > C) continue
      C = Math.min(C, s.sd(x, y))
    }
    const k = 3
    const hk = Math.max(k - Math.abs(F - C), 0) / k
    F = Math.min(F, C) - hk * hk * k * 0.25
    // 礦脈區：岩石換成礦石（只看岩壁表面附近：再深的岩石畫面、聲納都碰不到）。
    // 邊上慢慢變少、邊界彎彎曲曲，中間偶爾夾一塊普通的岩石：礦是一塊一塊的，不是一個方框
    if (mat === TMAT.ROCK && F < 10) {
      for (let q = 0; q < this.nore.length; q++) {
        const o = this.nore[q]
        if (y <= o.y0 - ORE_EDGE || y >= o.y1 + ORE_EDGE) continue
        const w = this.noreW[q] * smoothstep(o.y0 - ORE_EDGE, o.y0 + ORE_EDGE, y) * smoothstep(o.y1 + ORE_EDGE, o.y1 - ORE_EDGE, y)
        if (w > 0.2 && w * (0.8 + 0.9 * fbm2(x / 16, y / 11, 2, o.seed + 61)) > 0.5) {
          mat = TMAT.ORE
          break
        }
      }
    }
    // 帶電的礦石區：一叢一叢的（雜訊，大約 7 公尺一叢），中間有沒帶電的空隙，邊上慢慢變少。
    // 只換岩石的種類（形狀不變），所以不會在相鄰兩欄之間跳出看不見的牆
    if (mat === TMAT.ROCK && F < 10) {
      for (let q = 0; q < this.nchg.length; q++) {
        const c = this.nchg[q]
        if (y <= c.y0 - CHG_EDGE || y >= c.y1 + CHG_EDGE) continue
        const w = this.nchgW[q] * smoothstep(c.y0 - CHG_EDGE, c.y0 + CHG_EDGE, y) * smoothstep(c.y1 + CHG_EDGE, c.y1 - CHG_EDGE, y)
        if (w > 0.2 && w * (0.6 + fbm2(x / 7, y / 7, 2, c.seed + 71)) > CHG_FILL) {
          mat = TMAT.CHARGE
          break
        }
      }
    }
    // 冰的通道四周剩下的岩石都結冰。跟別的通道交界的地方彎彎曲曲（不是一條直線切開）
    if (mat === TMAT.ROCK && F < 10 && dIce < Infinity) {
      const e = dRest - dIce
      if (e > ICED_EDGE || (e > -ICED_EDGE && e + 2 * ICED_EDGE * fbm2(x / 9, y / 9, 2, seed + 107) > 0)) mat = TMAT.ICED
    }
    // 火山的熱傳得到的那一段：冰、結冰的岩石變回普通的岩石（只換種類，形狀不變）。邊界彎彎曲曲，像融到一半
    if ((mat === TMAT.ICE || mat === TMAT.ICED) && F < 10 && this.nbare.length > 0) {
      const edge = BARE + BARE_ROUGH * 2 * fbm2(x / 8, y / 8, 2, seed + 109)
      for (const b of this.nbare) {
        const dx = Math.max(b.x0 - x, x - b.x1, 0)
        const dy = Math.max(b.y0 - y, y - b.y1, 0)
        if (dx * dx + dy * dy < edge * edge && edge > 0) {
          mat = TMAT.ROCK
          break
        }
      }
    }
    this.mat = mat
    this.clear = C < 0 ? -C : 0
    return F
  }

  /**
   * 路線（或支線）在 x、高度 y0～y1 之間的一段：好幾段都有的話照 x 所在的那 70 公尺（魚群一群一格）用雜湊挑一段，
   * 不是只在最先蓋的那一條（沒有就 null）
   */
  private segAt(x: number, y0 = -Infinity, y1 = Infinity): Seg | null {
    let n = 0
    for (const s of this.flat) if (x >= Math.min(s.ax, s.bx) && x <= Math.max(s.ax, s.bx) && yOn(s, x) >= y0 && yOn(s, x) < y1) n++
    if (n === 0) return null
    let k = Math.floor(hash1(Math.floor(x / 70), this.plan.seed + 7) * n)
    for (const s of this.flat) {
      if (x >= Math.min(s.ax, s.bx) && x <= Math.max(s.ax, s.bx) && yOn(s, x) >= y0 && yOn(s, x) < y1 && k-- === 0) return s
    }
    return null
  }

  readonly layered = true
  laneY = 0
  laneH = 0
  lane(x: number, y0: number, y1: number): boolean {
    const s = this.segAt(x, y0, y1)
    if (!s) return false
    this.laneY = yOn(s, x) + (EU - ED) / 2
    this.laneH = (EU + ED) / 2 + s.padY
    return true
  }

  centerY(x: number): number {
    const s = this.segAt(x)
    return (s ? yOn(s, x) : this.plan.goal.y) + (EU - ED) / 2
  }

  halfH(x: number): number {
    const s = this.segAt(x)
    return (EU + ED) / 2 + (s ? s.padY : 4)
  }

  pathY(x: number): number {
    const s = this.segAt(x)
    return s ? yOn(s, x) : this.plan.goal.y
  }

  prune(): void {
    // 藍圖整個都在記憶體裡（幾 KB），沒有要丟的
  }
}
