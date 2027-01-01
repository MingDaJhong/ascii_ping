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
import { clamp, Fbm, fbm2, hash1, smoothstep } from '../noise'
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
/** 起伏最多把岩壁推幾公尺（超大洞窟再加它自己的 rough）：離岩壁比這個遠，是不是岩石就不會因為起伏改變（見 shapeAt 的雜訊，每一種都不超過 1） */
const PUSH = 2.6 + 2.8 + 1 + 3 + 0.7 + 0.8 + 1.7
/** 挖核心的時候接的地方圓多大 */
const CARVE = 3
/** 找這一欄附近的通道、房間：每一段左右再多看幾公尺；索引一格幾公尺寬 */
const LOOK = ROUGH + 6
/**
 * 上下隔這麼遠（公尺）的通道、房間不用看（一欄平均有十幾段，上下也在附近的只有五、六段）。
 * 要比 LOOK 遠很多：一段一段疊起來（smin）的時候，稍微遠一點的會讓近的差一點點
 */
const LOOK_Y = 64
const SLOT = 16
const NONE: number[] = []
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
 * 方框相對原點往左 l、右 rr、下 d、上 u。水平、垂直的線段是一個圓角矩形（便宜）。
 * 地形是一欄一欄問的：跟高度無關的部分 aim(x) 先算好，同一欄的每個高度用 at(y) 問
 */
export class Sweep {
  readonly x0: number
  readonly x1: number
  readonly y0: number
  readonly y1: number
  readonly r: number
  private readonly box: boolean
  private readonly cx: number
  private readonly cy: number
  private readonly hx: number
  private readonly hy: number
  /** 六邊形的每一條邊（長度是 0 的不算）：起點、方向、長度的平方、長度 */
  private n = 0
  private readonly vx = new Float64Array(6)
  private readonly vy = new Float64Array(6)
  private readonly ex = new Float64Array(6)
  private readonly ey = new Float64Array(6)
  private readonly ee = new Float64Array(6)
  private readonly len = new Float64Array(6)
  // 這一欄的（aim 算好）：離外框左右多遠的平方、離矩形的邊多遠、離每條邊的起點多遠（和它乘上邊的方向）
  dx2 = 0
  private qx = 0
  private readonly wx = new Float64Array(6)
  private readonly we = new Float64Array(6)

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
    if (this.box) return
    // 六邊形（逆時針）：A 在左下、B 在右上，或 A 在左上、B 在右下
    const v = by >= ay
      ? [ax - l, ay - d, ax + rr, ay - d, bx + rr, by - d, bx + rr, by + u, bx - l, by + u, ax - l, ay + u]
      : [ax - l, ay - d, bx - l, by - d, bx + rr, by - d, bx + rr, by + u, ax + rr, ay + u, ax - l, ay + u]
    for (let i = 0, j = 5; i < 6; j = i++) {
      const ex = v[2 * j] - v[2 * i]
      const ey = v[2 * j + 1] - v[2 * i + 1]
      const ee = ex * ex + ey * ey
      if (ee < 1e-12) continue
      const n = this.n++
      this.vx[n] = v[2 * i]
      this.vy[n] = v[2 * i + 1]
      this.ex[n] = ex
      this.ey[n] = ey
      this.ee[n] = ee
      this.len[n] = Math.sqrt(ee)
    }
  }

  /** 接下來都問 x 這一欄 */
  aim(x: number): void {
    const dx = Math.max(this.x0 - x, x - this.x1, 0)
    this.dx2 = dx * dx
    if (this.box) {
      this.qx = Math.abs(x - this.cx) - this.hx
      return
    }
    for (let i = 0; i < this.n; i++) {
      this.wx[i] = x - this.vx[i]
      this.we[i] = this.wx[i] * this.ey[i]
    }
  }

  /**
   * 到外框的距離的平方（框外面；裡面是 0）：形狀在框裡面，所以在框外面的話 at(y) 一定不比它近，先用它判斷要不要算
   * （在框裡面 at(y) 可能是負的，這個說不準：一定要算）
   */
  box2(y: number): number {
    const dy = y < this.y0 ? this.y0 - y : y > this.y1 ? y - this.y1 : 0
    return this.dx2 + dy * dy
  }

  /** 這一欄的高度 y 離它多遠 */
  at(y: number): number {
    if (this.box) {
      const { qx } = this
      const qy = Math.abs(y - this.cy) - this.hy
      return (qx > 0 && qy > 0 ? Math.sqrt(qx * qx + qy * qy) : Math.max(qx, qy)) - this.r
    }
    // 凸多邊形：裡面 = 到每條邊的直線的距離取最大（負的）；外面 = 到最近的邊
    const { n, vy, ex, ey, ee, wx } = this
    let inside = -Infinity
    for (let i = 0; i < n; i++) {
      // 到這條邊的直線的距離（外面正）：多邊形是逆時針，e 是倒著走，外面在 e 的左邊
      const s = ((y - vy[i]) * ex[i] - this.we[i]) / this.len[i]
      if (s > inside) inside = s
    }
    if (!(inside > 0)) return inside - this.r
    let d2 = Infinity
    for (let i = 0; i < n; i++) {
      const wy = y - vy[i]
      const t = Math.max(0, Math.min(1, (wx[i] * ex[i] + wy * ey[i]) / ee[i]))
      const bx = wx[i] - ex[i] * t
      const by = wy - ey[i] * t
      const dd = bx * bx + by * by
      if (dd < d2) d2 = dd
    }
    return Math.sqrt(d2) - this.r
  }

  sd(x: number, y: number): number {
    this.aim(x)
    return this.at(y)
  }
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

/**
 * 比 far 公尺遠嗎（d2 是距離的平方；0 = 在外框裡面，說不準，不算遠）。
 * 要開根號再比：相鄰的兩段共用一條邊，平方再比的話四捨五入不一樣，會挑到另一段，地形差最後一個位元
 */
const beyond = (d2: number, far: number): boolean => d2 > 0 && Math.sqrt(d2) > far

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
  /** nearest() 用：每一段的外框多遠（平方） */
  private readonly d2: Float64Array
  /** 這一欄碰得到的冰層（Zone.ice > 0） */
  private nice: Zone[] = []
  /** 這一欄碰得到的岩壁樣子（Zone.style）、在這一欄左右的權重 */
  private nsty: Zone[] = []
  private nstyW: number[] = []
  /** 這一欄附近冰退掉的地方（melt.ts） */
  private nbare: Box[] = []
  private nore: Ore[] = []
  private noreW: number[] = []
  /** 這一欄碰得到的帶電礦石區、在這一欄左右的權重 */
  private nchg: Charge[] = []
  private nchgW: number[] = []
  /** 魚群用：每一欄有哪幾段路線、支線（隨便挑一段，魚會在每一層出現） */
  private readonly flat: Seg[]
  /** 索引：從 left 開始，每 SLOT 公尺一格，那一格碰得到第幾段、第幾間房間（一關有幾百段，不用每一欄都從頭找） */
  private left = Infinity
  private readonly visIn: number[][] = []
  private readonly roomIn: number[][] = []
  /** 附近的那幾段的 aim() 是照哪一個 x 算的 */
  private aimed = NaN
  // 岩壁的起伏：大的兩種、小的坑洞、超大洞窟的牆、濁水的泥沙；細的紋路：火山的脊、地熱的硬殼；尖石、大石頭、火山的坡；兩種結冰的交界
  private readonly zBig: Fbm
  private readonly zMid: Fbm
  private readonly zPit: Fbm
  private readonly zVast: Fbm
  private readonly zMud: Fbm
  private readonly zRidge: Fbm
  private readonly zCrust: Fbm
  private readonly zSpike: Fbm
  private readonly zBlob: Fbm
  private readonly zSlope: Fbm
  private readonly zIced: Fbm
  private readonly zBare: Fbm
  // water() 順便算好的：旁邊的超大洞窟的牆凹凸多大：離最近的冰的通道、別的通道多遠（kindAt 用）
  private big = 0
  // 離最近的冰的通道、別的通道多遠（kindAt 用）
  private dIce = Infinity
  private dRest = Infinity

  readonly plan: LevelPlan

  constructor(plan: LevelPlan) {
    this.plan = plan
    const { seed } = plan
    this.zBig = new Fbm(2, seed + 71)
    this.zMid = new Fbm(3, seed + 21)
    this.zPit = new Fbm(2, seed + 33)
    this.zVast = new Fbm(2, seed + 83)
    this.zMud = new Fbm(2, seed + 93)
    this.zRidge = new Fbm(2, seed + 91)
    this.zCrust = new Fbm(2, seed + 97)
    this.zSpike = new Fbm(2, seed + 55)
    this.zBlob = new Fbm(2, seed + 57)
    this.zSlope = new Fbm(2, seed + 59)
    this.zIced = new Fbm(2, seed + 107)
    this.zBare = new Fbm(2, seed + 109)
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
    this.d2 = new Float64Array(this.vis.length)
    // 支線、房間照離路線的哪一格最近（支線從那一格岔出去）
    const icy = plan.legs.some((l) => l.biome === 'ice')
    allSegs(plan).forEach((s, k) => this.visIce.push(icy && (k < plan.segs.length ? plan.legs.some((l) => l.biome === 'ice' && k >= l.seg0 && k < l.seg1) : iceNear(plan, (s.ax + s.bx) / 2, (s.ay + s.by) / 2))))
    for (const r of plan.rooms) this.roomIce.push(icy && iceNear(plan, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2))
    this.flat = allSegs(plan).filter((s) => s.ax !== s.bx)
    for (const s of this.vis) this.left = Math.min(this.left, s.x0 - LOOK)
    for (const s of this.rooms) this.left = Math.min(this.left, s.x0 - LOOK)
    this.index(this.vis, this.visIn)
    this.index(this.rooms, this.roomIn)
  }

  private index(list: Sweep[], out: number[][]): void {
    list.forEach((s, k) => {
      const b = Math.floor((s.x1 + LOOK - this.left) / SLOT)
      while (out.length <= b) out.push([])
      for (let a = Math.floor((s.x0 - LOOK - this.left) / SLOT); a <= b; a++) out[a].push(k)
    })
  }

  column(x: number, y0 = -Infinity, y1 = Infinity): boolean {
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
    const slot = Math.floor((x - this.left) / SLOT)
    for (const k of this.visIn[slot] ?? NONE) {
      const s = this.vis[k]
      if (x < s.x0 - LOOK || x > s.x1 + LOOK) continue
      lo = Math.min(lo, s.y0)
      hi = Math.max(hi, s.y1)
      if (s.y1 < y0 - LOOK_Y || s.y0 > y1 + LOOK_Y) continue
      nv.push(s)
      this.nvIce.push(this.visIce[k])
      nc.push(this.core[k])
    }
    let big = 0
    for (const k of this.roomIn[slot] ?? NONE) {
      const r = this.rooms[k]
      if (x < r.x0 - LOOK || x > r.x1 + LOOK) continue
      big = Math.max(big, this.rough[k])
      lo = Math.min(lo, r.y0)
      hi = Math.max(hi, r.y1)
      if (r.y1 < y0 - LOOK_Y || r.y0 > y1 + LOOK_Y) continue
      nr.push(r)
      this.nrIce.push(this.roomIce[k])
      this.nrough.push(this.rough[k])
    }
    if (lo > hi) return true
    this.aim(x)
    // 離看得到的洞穴 REACH + 起伏以外一定是很深的岩石：那些列不用算
    this.lo = lo - REACH - 10 - 1.5 * big
    this.hi = hi + REACH + 10 + 1.5 * big
    this.ns.length = 0
    for (const f of this.plan.spikes) {
      if (Math.abs(x - f.x) >= f.w + Math.abs(f.bend) + REACH) continue
      if (Math.max(f.base, f.tip) >= y0 - REACH && Math.min(f.base, f.tip) <= y1 + REACH) this.ns.push(f)
    }
    this.nb.length = 0
    for (const f of this.plan.blobs) {
      const r = Math.max(f.rx, f.ry) + REACH
      if (Math.abs(x - f.x) < r && f.y + r >= y0 && f.y - r <= y1) this.nb.push(f)
    }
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

  private aim(x: number): void {
    this.aimed = x
    for (const s of this.nv) s.aim(x)
    for (const s of this.nr) s.aim(x)
    for (const s of this.nc) s.aim(x)
  }

  /** 離核心多遠（裡面是負的） */
  private coreAt(x: number, y: number): number {
    if (x !== this.aimed) this.aim(x)
    const { nc, d2 } = this
    const first = this.nearest(nc, y)
    if (first < 0) return 1e9
    // 從外框最近的那一段開始：其他的大多一看外框就知道比較遠
    let C = nc[first].at(y)
    for (let k = 0; k < nc.length; k++) if (k !== first && !beyond(d2[k], C)) C = Math.min(C, nc[k].at(y))
    return C
  }

  /** 每一段的外框離 y 多遠（平方）記在 d2，回傳最近的是第幾段（沒有是 -1） */
  private nearest(list: Sweep[], y: number): number {
    const { d2 } = this
    let at = -1
    let best = Infinity
    for (let k = 0; k < list.length; k++) {
      const d = (d2[k] = list[k].box2(y))
      if (d < best) {
        best = d
        at = k
      }
    }
    return at
  }

  // 要先 column(x)，再問那一欄的高度。只問需要的就好：產生關卡的時候大多只要知道是不是岩石，比算出 density 快好幾倍

  /** 在核心裡面（路線、支線一定開得過去的那一塊） */
  inCore(x: number, y: number): boolean {
    if (x !== this.aimed) this.aim(x)
    for (let k = 0; k < this.nc.length; k++) if (this.nc[k].box2(y) === 0 && this.nc[k].at(y) < 0) return true
    return false
  }

  /** 是不是岩石（跟 density(x, y) > 0 一樣） */
  rock(x: number, y: number): boolean {
    return !this.inCore(x, y) && this.shapeAt(x, y, this.coreAt(x, y), true) > 0
  }

  /** 跟 density 一樣的數字，不管是哪一種岩石 */
  depth(x: number, y: number): number {
    return this.shapeAt(x, y, this.coreAt(x, y), false)
  }

  density(x: number, y: number): number {
    const C = this.coreAt(x, y)
    const F = this.shapeAt(x, y, C, false)
    if (F < 10) this.kindAt(x, y)
    this.clear = C < 0 ? -C : 0
    return F
  }

  /** 形狀（正的是岩石），C 是離核心多遠。sign：只要正負對就好，離岩壁很遠的地方不用算起伏 */
  private shapeAt(x: number, y: number, C: number, sign: boolean): number {
    const F = this.water(y)
    // 很深的岩石：起伏推不到水裡，挖核心也只挖得到離核心 CARVE 公尺以內
    if (sign && F > PUSH + this.big + 1.25 * CARVE) return C
    // 4. 挖出核心（平滑的 min：接的地方是圓的）
    return smin(this.rocks(x, y, this.wall(x, y, F, sign)), C, CARVE)
  }

  /** 1. 看得到的洞穴：這一欄的高度 y 離水多遠（岩石裡是正的）。順便記下 big、dIce、dRest */
  private water(y: number): number {
    let F = 1e9
    // 離最近的冰的通道、別的通道多遠（跳過的一定比最近的遠 6 公尺以上，當成很遠就好）
    let dIce = Infinity
    let dRest = Infinity
    const { nv, nr, nrough, rd, d2 } = this
    // 疊的順序不能換（smin 換了順序結果不一樣）。可是最近的那一段前面如果都離它很遠，疊到它的時候一定剛好等於它，前面的不用算：
    // 每疊一次最多比兩邊小的那個再少 1.5，所以前面第 n 段都比它遠 6 + 1.5 n 以上，疊完還是比它遠 6 以上，接上去就是它自己
    const first = this.nearest(nv, y)
    const near = first < 0 ? 0 : nv[first].at(y)
    let from = Math.max(0, first)
    for (let k = 0; k < first; k++) {
      if (beyond(d2[k], near + 6 + 1.5 * first)) continue
      from = 0
      break
    }
    for (let k = from; k < nv.length; k++) {
      if (beyond(d2[k], F + 6)) continue
      const d = k === first ? near : nv[k].at(y)
      if (this.nvIce[k]) dIce = Math.min(dIce, d)
      else dRest = Math.min(dRest, d)
      F = smin(F, d, 6)
    }
    for (let k = 0; k < nr.length; k++) {
      const r = nr[k]
      rd[k] = Infinity
      if (beyond(r.box2(y), F + (nrough[k] > 0 ? 12 : 8))) continue
      rd[k] = r.at(y)
      if (this.nrIce[k]) dIce = Math.min(dIce, rd[k])
      else dRest = Math.min(dRest, rd[k])
      F = smin(F, rd[k], 8)
    }
    // 超大洞窟的牆：離這個房間最近的地方再加一層很大的凹凸。凹凸多大要慢慢變（房間的牆比別的牆近 4～12 公尺之間淡進來）：
    // 一下有一下沒有的話密度會跳，算出一道看不見的薄牆
    let big = 0
    for (let k = 0; k < nr.length; k++) {
      if (nrough[k] > 0 && rd[k] < F + 12) big = Math.max(big, nrough[k] * smoothstep(F + 12, F + 4, rd[k]))
    }
    this.big = big
    this.dIce = dIce
    this.dRest = dRest
    return F
  }

  /** 2. 岩壁的起伏疊到 F 上（離岩壁很遠就不用算；要慢慢淡掉，切一刀的話距離會跳，像一道看不見的牆） */
  private wall(x: number, y: number, F: number, sign: boolean): number {
    const { big } = this
    const aw = Math.abs(F)
    const RB = ROUGH + 1.5 * big
    if (aw >= RB || (sign && F < -PUSH - big)) return F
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
    let g = 2.6 * this.zBig.at(x / 26, y / 26) + 2.8 * this.zMid.at(x / 14, y / 14) + (1.0 - 0.75 * wi) * this.zPit.at(x / 4.5, y / 4.5)
    if (big > 0) g += big * this.zVast.at(x / 70, y / 55)
    // 濁水：大大軟軟的泥沙鼓起來（小的坑洞被泥蓋住）
    if (wsl > 0) g += wsl * 3 * this.zMud.at(x / 38, y / 16)
    F += smoothstep(RB, RB - 8 - big, aw) * g
    // 細的紋路只加在岩壁表面附近（已經加上大的起伏以後，離岩壁 5 公尺以內）：加在水的中間的話，
    // 「距離 = 密度 / 斜率」的斜率被雜訊放大，水裡會算出一道看不見的牆
    const near = wv + wc + wi > 0 ? smoothstep(5, 1.5, Math.abs(F)) : 0
    if (near > 0) {
      const { seed } = this.plan
      // 火山：尖尖的脊（雜訊取絕對值翻過來）
      if (wv > 0) F += near * wv * 2.2 * (0.3 - Math.abs(this.zRidge.at(x / 9, y / 7)))
      // 地熱：一顆一顆的硬殼
      if (wc > 0) F += near * wc * 0.8 * this.zCrust.at(x / 2.6, y / 2.6)
      // 冰：直的邊、尖的角。冰是一片一片裂開的，不像岩石磨得圓圓的，所以用一段一段的折線（橫的、直的各一條，都有點斜）
      if (wi > 0) F += near * wi * 1.7 * (zigzag(x / 6.5 + y / 19, seed + 101) + zigzag(y / 7.5 - x / 23, seed + 103))
    }
    return F
  }

  /** 3. 地形特徵疊到 F 上（取比較大的：疊上去的岩石）；這一點是岩石還是冰寫到 mat */
  private rocks(x: number, y: number, F: number): number {
    let mat: number = TMAT.ROCK
    for (const z of this.nice) if (y > z.top - 2 && y > z.y0 && y < z.y1 + 30) mat = TMAT.ICE
    for (const f of this.ns) {
      const lo = Math.min(f.base, f.tip)
      const hi = Math.max(f.base, f.tip)
      if (y < lo - REACH || y > hi + REACH) continue
      const t = clamp((y - f.tip) / (f.base - f.tip), 0, 1)
      const w = f.w * Math.min(t ** 0.75, 3 * t)
      const cx = f.x + f.bend * (1 - t) * (1 - t)
      let g = w - Math.abs(x - cx)
      if (y < lo || y > hi) g = Math.min(g, -Math.abs(y < lo ? lo - y : y - hi))
      if (g > -8 && !f.ice) g += clamp((g + 8) / 3, 0, 1) * 1.0 * this.zSpike.at(x / 3.5, y / 3.5)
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
        const lean = 0.5 * (hash1(Math.round(f.x * 10), this.plan.seed + 105) - 0.5)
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
      if (g > -8 && !f.ice) g += clamp((g + 8) / 3, 0, 1) * 1.1 * this.zBlob.at(x / 3.5, y / 3.5)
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
        (0.6 + 0.4 * v.s) * this.zSlope.at(x / (3 * v.s), y / 3)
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
    this.mat = mat
    return F
  }

  /** 岩石是哪一種（shapeAt 已經分出岩石、冰）：只看岩壁表面附近（F < 10），再深的岩石畫面、聲納都碰不到 */
  private kindAt(x: number, y: number): void {
    const { dIce, dRest } = this
    let mat = this.mat
    // 礦脈區：岩石換成礦石。
    // 邊上慢慢變少、邊界彎彎曲曲，中間偶爾夾一塊普通的岩石：礦是一塊一塊的，不是一個方框
    if (mat === TMAT.ROCK) {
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
    if (mat === TMAT.ROCK) {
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
    if (mat === TMAT.ROCK && dIce < Infinity) {
      const e = dRest - dIce
      if (e > ICED_EDGE || (e > -ICED_EDGE && e + 2 * ICED_EDGE * this.zIced.at(x / 9, y / 9) > 0)) mat = TMAT.ICED
    }
    // 火山的熱傳得到的那一段：冰、結冰的岩石變回普通的岩石（只換種類，形狀不變）。邊界彎彎曲曲，像融到一半
    if ((mat === TMAT.ICE || mat === TMAT.ICED) && this.nbare.length > 0) {
      const edge = BARE + BARE_ROUGH * 2 * this.zBare.at(x / 8, y / 8)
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
