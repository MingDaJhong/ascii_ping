/**
 * 大石頭、尖石、熱泉、冷泉接到真的岩石上（藍圖整張排好以後做一次）。
 *
 * 為什麼要做：plan.ts 放東西的時候只知道「這一段通道的地板、天花板大概在哪裡」，真的洞是 cave.ts 後來才挖的，中間差很多：
 *   - 底下是接著往下的豎井、支線（繞一圈的路、死路）的井口：地板整個被挖掉
 *   - 地板比預計的低很多（盆地、房間），岩壁本身也有起伏
 *   - 斜的通道：核心（碰撞框掃過去）比中心線低好幾公尺，東西被削掉一截
 * 不對過的話，熱水從水中間憑空噴出來，石筍、大石頭整塊浮在水裡。
 * 所以拿真的挖出來的洞（CaveShape）一個一個對：接得到岩石的接上去，附近沒有岩石的拿掉。
 *
 * 本來就對的完全不動；不用亂數：路線、別的危險的位置都不變
 */
import { clamp, hash1 } from '../noise'
import { CaveShape } from './cave'
import { type Blob, ED, EU, type LevelPlan, type Spike, type Vent } from './plan'

/** 真的岩壁離藍圖上的最多幾公尺：再遠就是另一層的洞了 */
const DROP = 14

/** 石頭先接好，熱泉、冷泉再對（噴口可能在石頭旁邊） */
export function settle(plan: LevelPlan): void {
  settleRocks(plan)
  settleVents(plan)
}


/** 一個點是什麼：核心（一定過得去的水）、水、岩石 */
const CORE = 0
const WATER = 1
const ROCK = 2

/** 問真的挖出來的洞，一次一欄（藍圖裡的石頭換過以後要再 at() 一次） */
class Probe {
  private readonly shape: CaveShape
  private x = NaN
  private solid = false

  constructor(plan: LevelPlan) {
    this.shape = new CaveShape(plan)
  }

  at(x: number): void {
    this.x = x
    this.solid = this.shape.column(x)
  }

  /** 這一欄的高度 y 是什麼（CORE、WATER、ROCK） */
  ask(y: number): number {
    return this.core(y) ? CORE : this.rock(y) ? ROCK : WATER
  }

  rock(y: number): boolean {
    return this.solid || this.shape.rock(this.x, y)
  }

  core(y: number): boolean {
    return !this.solid && this.shape.inCore(this.x, y)
  }

  /** 離岩壁大約幾公尺（岩石裡是 0） */
  gap(y: number): number {
    return this.solid ? 0 : Math.max(0, -this.shape.depth(this.x, y))
  }
}

// ── 大石頭、尖石 ─────────────────────────────────────────────────

/** 岩壁至少這麼厚才接得住（公尺）：起伏剩下的一小片不算 */
const SLAB = 3
/** 根插進岩石不到 GRIP 公尺的算沒接著：延長到插進去 HANG 公尺 */
const GRIP = 1
const HANG = 4
/** 尖石的根左右兩邊（寬度的 SIDE）也要在岩石裡，不然看得到平平的底。延長的時候底部跟著變寬，最多 WIDEN 倍 */
const SIDE = 0.8
const WIDEN = 1.6
/** 大石頭的中間離岩壁表面是半徑的幾成：大半塊埋在裡面，像掉下來卡住的 */
const SEAT = 0.3
/** 剩下的小碎塊在這麼小以內就算了（平方公尺） */
const CRUMB = 1

/** 一塊石頭的範圍，和 (x, y) 是不是它（形狀跟 cave.ts 一樣，沒有算邊上的坑坑洞洞） */
interface Shape {
  x0: number
  x1: number
  y0: number
  y1: number
  has(x: number, y: number): boolean
}

function spikeShape(s: Spike): Shape {
  const r = s.w + Math.abs(s.bend)
  return {
    x0: s.x - r, x1: s.x + r, y0: Math.min(s.base, s.tip), y1: Math.max(s.base, s.tip),
    has(x, y) {
      const t = (y - s.tip) / (s.base - s.tip)
      return t > 0 && t < 1 && Math.abs(x - s.x - s.bend * (1 - t) * (1 - t)) < s.w * Math.min(t ** 0.75, 3 * t)
    },
  }
}

function blobShape(b: Blob, seed: number): Shape {
  const lean = b.ice ? 0.5 * (hash1(Math.round(b.x * 10), seed + 105) - 0.5) : 0
  return {
    x0: b.x - b.rx, x1: b.x + b.rx, y0: b.y - b.ry, y1: b.y + b.ry,
    has(x, y) {
      const dx = x - b.x
      const dy = y - b.y
      return b.ice ? Math.abs(dx - lean * dy) / b.rx + Math.abs(dy) / b.ry < 1 : (dx / b.rx) ** 2 + (dy / b.ry) ** 2 < 1
    },
  }
}

/** 把石頭接到真的岩壁上（cave：岩壁、火山，加上已經接好的石頭） */
class Planter {
  private readonly cave: Probe
  private readonly seed: number

  constructor(plan: LevelPlan) {
    this.cave = new Probe(plan)
    this.seed = plan.seed
  }

  /** 挖掉核心以後，有幾平方公尺沒有連到岩壁（浮在水裡）：1 公尺一格，剩下的每一塊都要碰得到岩壁 */
  private loose(s: Shape): number {
    const { cave } = this
    const w = Math.ceil(s.x1 - s.x0)
    const h = Math.ceil(s.y1 - s.y0)
    // 0 不是（或是核心）、WATER 這塊石頭（放進來以前是水）、ROCK 本來就是岩壁
    const g = new Uint8Array(w * h)
    for (let i = 0; i < w; i++) {
      const x = s.x0 + i + 0.5
      cave.at(x)
      for (let j = 0; j < h; j++) {
        const y = s.y0 + j + 0.5
        if (s.has(x, y)) g[j * w + i] = cave.ask(y)
      }
    }
    let out = 0
    const todo: number[] = []
    for (let k0 = 0; k0 < g.length; k0++) {
      if (g[k0] !== WATER) continue
      let n = 0
      let held = false
      g[k0] = 0
      todo.push(k0)
      while (todo.length > 0) {
        const k = todo.pop()!
        const i = k % w
        n++
        for (const q of [i > 0 ? k - 1 : -1, i < w - 1 ? k + 1 : -1, k - w, k + w]) {
          if (q < 0 || q >= g.length) continue
          if (g[q] === ROCK) held = true
          else if (g[q] === WATER) {
            g[q] = 0
            todo.push(q)
          }
        }
      }
      if (!held) out += n
    }
    return out <= CRUMB ? 0 : out
  }

  /**
   * 從 (x, y) 往 (dx, dy) 走幾公尺碰到岩壁（最多 far 公尺，沒有是 NaN）。
   * 走了 dry 公尺以後碰到核心就不算：石頭不會穿過路線掉到另一邊
   */
  private wall(x: number, y: number, dx: number, dy: number, far: number, dry = Infinity): number {
    const { cave } = this
    if (dx === 0) cave.at(x)
    const ask = (k: number): number => {
      if (dx !== 0) cave.at(x + dx * k)
      return cave.ask(y + dy * k)
    }
    for (let k = 0; k <= far; ) {
      const a = ask(k)
      if (a !== ROCK) {
        if (k > dry && a === CORE) return NaN
        // 離岩壁還很遠就跨大步一點（距離是估的，只跨一半）
        k += Math.max(0.5, Math.floor(cave.gap(y + dy * k)) / 2)
        continue
      }
      let t = 0.5
      while (t < SLAB && ask(k + t) === ROCK) t += 0.5
      if (t >= SLAB) return k
      k += t
    }
    return NaN
  }

  /** 大部分的石頭：上面或下面埋在岩壁裡、中間和另一邊沒有碰到核心，一定是一整塊接著（不用一格一格算） */
  private seated(b: Blob): boolean {
    const { cave } = this
    cave.at(b.x)
    const up = cave.ask(b.y + 0.7 * b.ry)
    const down = cave.ask(b.y - 0.7 * b.ry)
    return (up === ROCK || down === ROCK) && up !== CORE && down !== CORE && cave.ask(b.y) !== CORE
  }

  /** 接到岩壁上；附近沒有岩壁、接了還是浮著是 false */
  blob(b: Blob): boolean {
    if (this.seated(b) || this.loose(blobShape(b, this.seed)) === 0) return true
    if (2 * b.ry > ED + EU) {
      // 比核心還高的是柱子（中間挖出一個洞，上下兩截都看得到）：重新對到真的天花板、地板
      const up = this.wall(b.x, b.y, 0, 1, b.ry + DROP)
      const down = this.wall(b.x, b.y, 0, -1, b.ry + DROP)
      b.y += (up - down) / 2
      b.ry = (up + down) / 2 + HANG
    } else {
      // 掉到（貼到）最近的岩壁上
      let best = Infinity
      let tx = 0
      let ty = 0
      for (const [dx, dy, r] of [[0, -1, b.ry], [0, 1, b.ry], [-1, 0, b.rx], [1, 0, b.rx]]) {
        const k = this.wall(b.x, b.y, dx, dy, r + DROP, r)
        if (!(k - r < best)) continue
        best = k - r
        tx = dx * (k - SEAT * r)
        ty = dy * (k - SEAT * r)
      }
      if (best === Infinity) return false
      b.x += tx
      b.y += ty
    }
    return b.ry > 0 && this.loose(blobShape(b, this.seed)) === 0
  }

  /** 尖石的根（中間、左右兩邊）是不是都在岩石裡 */
  private rooted(s: Spike, d: number): boolean {
    const { cave } = this
    cave.at(s.x)
    if (!(cave.rock(s.base) && cave.rock(s.base - d * GRIP) && cave.rock(s.base + d * (SLAB - GRIP)))) return false
    for (const g of [-SIDE, SIDE]) {
      cave.at(s.x + g * s.w)
      if (!cave.rock(s.base)) return false
    }
    return true
  }

  /** 一樣，尖石 */
  spike(s: Spike): boolean {
    const { cave } = this
    const d = s.base > s.tip ? 1 : -1
    let moved = false
    if (!this.rooted(s, d)) {
      // 尖端不動（通道的寬窄不變），根往岩壁裡延長：從尖端的高度往根的方向找岩壁
      const len = Math.abs(s.base - s.tip)
      const top = this.wall(s.x, s.tip, 0, d, len + DROP)
      if (Number.isNaN(top)) return false
      // 根變長、底部照比例變寬（cave.ts 的寬度是「離尖端多遠」的 0.75 次方）：原本看得到的那一截形狀才不會變
      const wide = (k: number): number => clamp((k / len) ** 0.75, 1, WIDEN)
      let need = Math.max(len, top + HANG)
      const w = s.w * wide(need)
      for (const g of [-SIDE, SIDE]) {
        const k = this.wall(s.x + g * w, s.tip, 0, d, len + DROP)
        if (k + GRIP > need) need = k + GRIP
      }
      // 岩壁後面可能是另一條通道：不要從那邊的天花板穿出來
      cave.at(s.x)
      let k = top + SLAB
      while (k < need && cave.rock(s.tip + d * (k + 1))) k += 0.5
      if (k > len) {
        s.w *= wide(k)
        s.base = s.tip + d * k
      }
      moved = true
    }
    // 中間被別的通道切斷的話，尖端那一截會浮著：縮到切斷的地方
    cave.at(s.x)
    let cut = NaN
    for (let k = Math.abs(s.base - s.tip); k > 0; k--) {
      const c = cave.core(s.tip + d * k)
      if (c && Number.isNaN(cut)) cut = k
      else if (!c && !Number.isNaN(cut)) {
        s.tip += d * cut
        moved = true
        break
      }
    }
    return !moved || (Math.abs(s.base - s.tip) > HANG + 1 && this.loose(spikeShape(s)) === 0)
  }
}

function settleRocks(plan: LevelPlan): void {
  // 只有岩壁、火山的洞：確定接好的石頭再一塊一塊放進去（後面的可以疊在前面的上面，像崩下來的一堆）
  const made: LevelPlan = { ...plan, vents: [], blobs: [], spikes: [] }
  const planter = new Planter(made)
  // 浮在超大洞窟裡的岩塊（free）是故意的，不動；冷泉的冰柱跟著冷泉一起對（settleVents）
  const icicles = new Set<Spike>()
  for (const v of plan.vents) {
    const s = icicleOf(plan, v)
    if (s) icicles.add(s)
  }
  plan.blobs = plan.blobs.filter((b) => {
    if (b.free) return true
    const ok = planter.blob(b)
    if (ok) made.blobs.push(b)
    return ok
  })
  plan.spikes = plan.spikes.filter((s) => {
    if (icicles.has(s)) return true
    const ok = planter.spike(s)
    if (ok) made.spikes.push(s)
    return ok
  })
}

/** 冷泉的那根冰柱（熱泉沒有） */
function icicleOf(plan: LevelPlan, v: Vent): Spike | undefined {
  return v.dir < 0 ? plan.spikes.find((s) => s.ice && s.x === v.x && s.tip === v.y) : undefined
}

// ── 熱泉、冷泉 ───────────────────────────────────────────────────

/** 地板裡面 DEEP 公尺至少 THICK 公尺是岩石：細的裂縫沒關係，浮在水裡的石頭不行 */
const DEEP = 14
const THICK = 10
/** 煙囪的根往地板下面插 6 公尺（cave.ts）：真的地板低這麼多以內都還插得到，不用動 */
const ROOT = 5
/** 噴口最多埋在岩石裡幾公尺（貼到表面就好）；再深就是埋在石筍、大石頭裡面了，那裡不放 */
const BURY = 5
/** 底下沒有岩石的熱泉最多往旁邊挪幾公尺；挪過去以後離別的熱泉至少幾公尺（擠在一起的話兩道水柱疊成一道） */
const SHIFT = 6
const APART = 3
/** 噴口離岩石表面這麼近就算貼著 */
const TOUCH = 0.3
const STEP = 0.25

/**
 * 熱泉、冷泉的噴口貼到真的岩石上：底下沒有岩石的，旁邊幾公尺有地板就挪過去，沒有就拿掉（沒有岩石就不會有熱泉）。
 * 冷泉一樣要掛在真的冰上，天花板被挖掉的連冰柱一起拿掉
 */
function settleVents(plan: LevelPlan): void {
  // 一開始沒有煙囪（要找的是煙囪底下的地板），決定好了再放回去看煙囪剩多高
  const bare: LevelPlan = { ...plan, vents: [] }
  const cave = new Probe(bare)
  /**
   * 這一欄，噴口對面的岩石表面在哪裡（熱泉是地板、冷泉是天花板；沒有是 NaN）：從噴口前面的水往回找第一塊岩石。
   * 通道的核心一定是水；附近沒有核心（超大洞窟）就從噴口前面的第一格水開始
   */
  const face = (v: Vent): number => {
    let from = NaN
    for (let k = -1; k < DROP && Number.isNaN(from); k += 0.5) if (cave.core(v.floor + v.dir * k)) from = v.floor + v.dir * k
    for (let k = 0; k < DROP && Number.isNaN(from); k += 0.5) if (!cave.rock(v.y + v.dir * k)) from = v.y + v.dir * k
    if (Number.isNaN(from)) return NaN
    const far = Math.abs(from - v.floor) + DROP
    for (let k = 0; k <= far; k += STEP) if (cave.rock(from - v.dir * k)) return from - v.dir * k
    return NaN
  }
  /** 同上，要夠厚、離噴口不會太深才算地板 */
  const ground = (v: Vent): number => {
    const top = face(v)
    if (Number.isNaN(top) || v.dir * (top - v.y) > BURY) return NaN
    let thick = 0
    for (let k = 0.5; k <= DEEP; k += 0.5) if (cave.rock(top - v.dir * k)) thick += 0.5
    return thick >= THICK ? top : NaN
  }
  /** 熱泉底下沒有岩石：旁邊幾公尺有差不多高的地板就挪過去（再往裡面 1 公尺，不要剛好站在邊上） */
  const aside = (v: Vent, all: readonly Vent[]): boolean => {
    const fits = (x: number): boolean => {
      cave.at(x)
      if (all.some((o) => o !== v && o.dir > 0 && Math.abs(o.x - x) < APART && Math.abs(o.y - v.y) < DROP)) return false
      return Math.abs(ground(v) - v.floor) <= ROOT
    }
    for (let k = 0.5; k <= SHIFT; k += 0.5) {
      for (const g of [-1, 1]) {
        if (!fits(v.x + g * k)) continue
        v.x += g * (fits(v.x + g * (k + 1)) ? k + 1 : k)
        return true
      }
    }
    return false
  }

  const all = plan.vents
  plan.vents = all.filter((v) => {
    const icicle = icicleOf(plan, v)
    // 冰柱本身不算天花板
    if (icicle) bare.spikes = plan.spikes.filter((s) => s !== icicle)
    cave.at(v.x)
    let top = ground(v)
    if (Number.isNaN(top) && v.dir > 0 && aside(v, all)) {
      cave.at(v.x)
      top = ground(v)
    }
    if (Number.isNaN(top) && icicle) plan.spikes = bare.spikes
    bare.spikes = plan.spikes
    if (Number.isNaN(top)) return false
    // 根（Vent.floor）插不到岩石：整根移到真的地板（天花板）上
    const off = v.dir * (v.floor - top)
    if (off > (v.dir > 0 ? ROOT : -GRIP)) {
      const d = -v.dir * (v.dir > 0 ? off : off + HANG)
      v.floor += d
      v.y += d
      if (icicle) {
        icicle.base += d
        icicle.tip += d
      }
    }
    return true
  })

  // 煙囪、冰柱放回去：頂端被核心削掉的話噴口退到剩下的岩石上，埋在岩石裡的移到表面（噴到的高度都不變）。
  // 煙囪的形狀跟著噴口變一點點，所以多對幾次
  bare.vents = plan.vents
  bare.spikes = plan.spikes
  for (const v of plan.vents) {
    for (let n = 0; n < 4; n++) {
      cave.at(v.x)
      const off = v.dir * (v.y - face(v))
      if (!(Math.abs(off) > TOUCH)) break
      v.h += off
      v.y -= v.dir * off
    }
  }
}
