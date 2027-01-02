/**
 * 異文（yiwen.ts）的大廳：住在哪一個超大洞窟、牠和船停在哪裡、三件遺物在哪裡、最後的激光打在哪一面牆上。
 * 藍圖整張排好以後才挑，只用雜湊、不用亂數：地形不會因為多了牠而改變（跟千眼的窩一樣，lair.ts）。
 *
 * 稀有（使用者決定的：一半的機會或更少）：大約三成的關卡遇得到（YIWEN_P）。解謎不難、又有好處，太常出現的話太輕鬆；
 * 以後怪物多了再調高。
 * 放在哪裡：普通的超大洞窟。冰洞、火山旁邊不行（冰牆擋住視線、一直過熱）；井也不行（留給更大的東西，見 lair.ts）。
 * 大廳裡只有牠：熱泉、海流、濁水、帶電的礦石都清掉（跟千眼的地盤一樣）。清了以後整關就沒有濁水、礦石的話不放在那裡。
 * 千眼的水路不通到這裡（lair.ts 把這一格當成去不了的地方），可是看得到船的話會跟進來：異文會把牠消滅（yiwen.ts 的 protect），
 * 所以跟異文說話的時候不會被咬。
 *
 * 三件遺物都在大廳裡（使用者要的：不要整張地圖找），離牠、離路線都有一段距離，要自己繞過去找。
 * 每一種放在配得上牠的地方（使用者要的：擺放的位子要設計過）：
 *   開燈  地板上、船開過去的時候前面一長段是空的：探照燈照前面，一路照得到
 *   關燈  空曠的地方、最好倒掛在洞頂：關了燈抬頭就看到一點光，燈本來也照不到上面
 *   聲納  凹進去、四周都是岩石的角落：眼睛看不到，聲音才掃得到
 *
 * 激光（只有牠打得穿岩石）：交齊三件以後牠移到牆邊，從身上直直打出去。兩種：
 *   捷徑  通到後面的路上，省幾百公尺。要剛好有一段路離大廳夠近、中間是一整塊岩石
 *   密室  其他的打開一間封在岩石裡的小房間（牠的海圖室），裡面有一箱鋼板和牠的海圖（guide.ts）。盡量挑離大廳出口近的：
 *         拿完順路就走，不用再從大廳深處繞回來
 * 兩種都不是過關一定要走的：不理牠也到得了終點
 */
import { hash1 } from '../noise'
import { HITBOX } from '../sub'
import type { Bore } from './bore'
import { CaveShape } from './cave'
import { type Lair, lairAlone, placeLairs, WELL_H, without } from './lair'
import { BODY_MID, type Box, EL, EU, isMurk, type Leg, type LevelPlan } from './plan'
import { hits, hotBoxes, legBox, Track } from './track'

/** 遺物怎麼看得到：聲納掃過、關燈、開燈。用錯了就看不見 */
export const RELIC = { SONAR: 0, DARK: 1, LAMP: 2 } as const
export const RELICS = 3

export interface Relic {
  /** 在哪裡（中心） */
  x: number
  y: number
  kind: number
  /** 插在地板上（1）、倒掛在洞頂（-1） */
  up: number
}

/** 牠在哪裡（身體的中間）、船（原點）停在牠面前的哪裡 */
export interface Stand {
  x: number
  y: number
  ax: number
  ay: number
}

export interface Den {
  /** 路線的第幾格（plan.legs）、大廳的範圍、路線上從幾公尺到幾公尺 */
  leg: number
  box: Box
  s0: number
  s1: number
  /** 平常在哪裡（說話、交遺物）、開砲的時候在哪裡 */
  talk: Stand
  shot: Stand
  relics: Relic[]
  bore: Bore
  seed: number
}

/** 放得下的關卡裡幾成真的有（放得下的大約三成五，所以整體大約三成）；要更稀有就調小 */
export const YIWEN_P = 0.85
/** 說話的時候牠在船的前面多遠、多高（公尺） */
export const AHEAD = 42
export const ABOVE = 4

/** 離起點、終點至少幾公尺（路線上） */
const CALM_S = 250
const END_S = 250
/** 量地形的格子多大（公尺）、大廳外面多量幾公尺（激光最遠打到那裡） */
const G = 8
const FAR = 240
/** 船放得下：碰撞框裡每一格離岩壁至少幾公尺 */
const SLACK = 5
/** 牠的四周至少幾公尺是空的、船從入口開幾公尺到牠面前 */
const ROOMY = 19
const WALK_IN = [60, 260]
/** 船停的地方離路線最多幾公尺：照路線開就會經過，念力直直拉得過去 */
const OFF_ROUTE = 40
/** 遺物離牠、離路線、彼此至少幾公尺；離地板（洞頂）幾公尺（字的一半高） */
const RELIC_HIM = 58
const RELIC_WAY = 24
/**
 * 在畫面裡看到了就算找到（yiwen.ts 的 SIGHT_T）：離路線盡量遠一點，不要照路線開過去就全部看到了。開燈的那一件前面至少幾公尺是空的。
 * 看四周空不空：前後左右幾格
 */
const RELIC_FAR = 38
const LAMP_RUN = 40
const VIEW = 7
const RELIC_APART = 58
const RELIC_UP = 2.9
/**
 * 船開得到旁邊才算數（看到就好、不用真的開到，可是插在開不進去的縫裡會看不到、也照不到）：遺物附近再量細一點（FINE 公尺一格），
 * 船身中間停得到 PICK_R 公尺以內、碰撞框四周留 PICK_GAP 公尺，至少 PICK_N 個地方。左右 PLANT 公尺裡挑最好停的
 */
const FINE = 2
const PICK_R = 10
const PICK_GAP = 0.7
const PICK_N = 6
const PLANT = [0, 4, -4, 8, -8, 12, -12]
/** 開砲的時候：牠離洞口幾公尺（照順序試）、四周至少幾公尺是空的 */
const AIM = [28, 36, 44, 20, 52, 60]
const AIM_ROOMY = 14
/** 往上、往下打的時候，能量球（在牠前面 BALL 公尺）到岩壁上下最多差幾公尺：再遠的話一個畫面放不下，球會被切掉（使用者回報過） */
const BALL = 10
const AIM_VIEW = 44
/**
 * 洞的兩邊至少留幾公尺岩石（不要打通隔壁的洞）。兩頭從岩壁往裡面 LIP 公尺以內不看：牆是斜的，旁邊本來就是大廳、就是路。
 * 洞口離岩壁最多幾公尺（船很長，放得下的地方離牆二十幾公尺）
 */
const WALL = 8
const LIP = 22
const NEAR_WALL = 64
/** 捷徑：洞最長幾公尺、省幾公尺到幾公尺才算（太多的話等於跳過半關）、最想要省幾公尺；岩石至少幾公尺厚 */
const CUT = 230
const SAVE = [160, 1050]
const SAVE_BEST = 520
const THICK = 14
/** 後面的每一個地方試幾個起點、每一個比上一個遠幾公尺 */
const FROMS = 4
const FROM_STEP = 9
/** 捷徑的出口離千眼的地盤至少幾公尺（路線上）：地盤在前面、在後面。剛幫完異文，要先開一段路才遇到下一個王 */
export const LAIR_GAP = [250, 80]
/** 密室：半徑（公尺）；差不多近的洞口裡隨便挑（差這麼多公尺以內） */
const ROOM_X = 34
const ROOM_Y = 19
const VAULT_ANY = 20

interface Pt {
  x: number
  y: number
}

/** 可以放遺物的地方（大廳的第 k 格）：離牠幾公尺（d）、地板還是洞頂（up）、離路線夠遠（far）、往左右直直開得了幾公尺（run）、四周幾成是空的（open） */
interface Spot extends Pt {
  k: number
  d: number
  up: number
  far: boolean
  run: number
  open: number
}

/** 大廳和四周的地形量成一格一格：離岩壁幾公尺（岩石裡是負的），之後找地方都查這張表（測試也用它找路） */
export class Cells {
  readonly nx: number
  readonly ny: number
  readonly x0: number
  readonly y0: number
  readonly gap: Float32Array
  /** 船（原點在格子中間）放得下 */
  readonly free: Uint8Array

  constructor(cave: CaveShape, b: Box) {
    this.x0 = b.x0
    this.y0 = b.y0
    const nx = (this.nx = Math.ceil((b.x1 - b.x0) / G))
    const ny = (this.ny = Math.ceil((b.y1 - b.y0) / G))
    const gap = (this.gap = new Float32Array(nx * ny).fill(-DEEP))
    for (let i = 0; i < nx; i++) {
      if (cave.column(this.x0 + (i + 0.5) * G)) continue
      for (let j = 0; j < ny; j++) gap[j * nx + i] = Math.max(-DEEP, -cave.depth(this.x0 + (i + 0.5) * G, this.y0 + (j + 0.5) * G))
    }
    this.free = new Uint8Array(nx * ny)
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 2; i < nx - 2; i++) {
        let ok = 1
        for (let b = -1; b <= 1 && ok; b++) for (let a = -2; a <= 2; a++) if (gap[(j + b) * nx + i + a] < SLACK) ok = 0
        this.free[j * nx + i] = ok
      }
    }
  }

  /** (x, y) 在第幾格（外面是 -1） */
  cell(x: number, y: number): number {
    const i = Math.floor((x - this.x0) / G)
    const j = Math.floor((y - this.y0) / G)
    return i < 0 || j < 0 || i >= this.nx || j >= this.ny ? -1 : j * this.nx + i
  }

  /** (x, y) 離岩壁幾公尺（外面當成岩石） */
  at(x: number, y: number): number {
    const k = this.cell(x, y)
    return k < 0 ? -DEEP : this.gap[k]
  }

  fits(x: number, y: number): boolean {
    const k = this.cell(x, y)
    return k >= 0 && this.free[k] === 1
  }

  /** 船直直開得過去 */
  clear(a: Pt, b: Pt): boolean {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4) + 1
    for (let k = 0; k <= n; k++) if (!this.fits(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n)) return false
    return true
  }

  /** 船從 p 開到每一格要幾公尺（到不了是 Infinity）；p 剛好放不下的話從旁邊最近的格子開始 */
  flood(p: Pt): Float32Array {
    const { nx, ny, free } = this
    const d = new Float32Array(nx * ny).fill(Infinity)
    let from = -1
    let best = 60
    for (let k = 0; k < free.length; k++) {
      if (!free[k]) continue
      const e = Math.hypot(this.x0 + ((k % nx) + 0.5) * G - p.x, this.y0 + (Math.floor(k / nx) + 0.5) * G - p.y)
      if (e < best) {
        best = e
        from = k
      }
    }
    if (from < 0) return d
    const q = [from]
    d[from] = 0
    for (let at = 0; at < q.length; at++) {
      const k = q[at]
      const i = k % nx
      const j = (k - i) / nx
      for (let b = -1; b <= 1; b++) {
        for (let a = -1; a <= 1; a++) {
          if (i + a < 0 || j + b < 0 || i + a >= nx || j + b >= ny) continue
          const m = k + b * nx + a
          const e = d[k] + G * (a !== 0 && b !== 0 ? Math.SQRT2 : 1)
          if (!free[m] || e >= d[m] - 1e-3) continue
          d[m] = e
          q.push(m)
        }
      }
    }
    return d
  }
}
/** 岩石裡再深都當成這麼深 */
const DEEP = 9

/**
 * 遺物插在船（原點）p 下面的地板上（up = -1：上面的洞頂）的哪裡：左右看一看，挑船最好停的地方；都停不到是 null。
 * 大廳的格子一格 8 公尺，地板高高低低、兩邊的石頭擋著都看不出來，以前有的遺物船怎麼停都差幾公尺
 */
function plant(cave: CaveShape, p: Pt, up: number): Pt | null {
  if (cave.column(p.x)) return null
  const cy = p.y + BODY_MID
  let u = 0
  while (u < 30 && cave.depth(p.x, cy - up * u) < 0) u += 0.5
  if (u >= 30) return null
  // 往上看到船停著的時候碰撞框的頂
  const NX = 37
  const NY = 20
  const x0 = p.x - ((NX - 1) / 2) * FINE
  const base = cy - up * (u + 6)
  const gap = new Float32Array(NX * NY)
  for (let i = 0; i < NX; i++) {
    const rock = cave.column(x0 + i * FINE)
    for (let j = 0; j < NY; j++) gap[j * NX + i] = rock ? -DEEP : -cave.depth(x0 + i * FINE, base + up * j * FINE)
  }
  /** 離岩壁幾公尺（格子之間內插；v：從 base 往外幾公尺） */
  const at = (x: number, v: number): number => {
    const a = Math.max(0, Math.min(NX - 1.001, (x - x0) / FINE))
    const b = Math.max(0, Math.min(NY - 1.001, v / FINE))
    const i = Math.floor(a)
    const j = Math.floor(b)
    const g = (n: number): number => gap[(j + n) * NX + i] * (i + 1 - a) + gap[(j + n) * NX + i + 1] * (a - i)
    return g(0) * (j + 1 - b) + g(1) * (b - j)
  }
  /** 船身中間在 (x, v) 放得下（朝左朝右都要） */
  const fits = (x: number, v: number): boolean => {
    for (const [a, b, r] of HITBOX) for (const k of [-1, 1]) if (at(x + 1.6 + k * a, v + up * (b - BODY_MID)) < r + PICK_GAP) return false
    return true
  }
  const v0 = up * (cy - base)
  let out: Pt | null = null
  let most = PICK_N - 1
  for (const d of PLANT) {
    const x = p.x + d
    let v = u + 6
    while (v > 0 && at(x, v) > 0) v -= 0.25
    if (v <= 0) continue
    let n = 0
    for (let b = 2; b <= PICK_R; b += 2) {
      for (let a = -8; a <= 8; a += 4) {
        if (a * a + b * b > PICK_R * PICK_R) continue
        const sx = x + a
        const sv = v + RELIC_UP + b
        // 從大廳直直開得下來
        let ok = fits(sx, sv)
        for (let q = 0.25; ok && q < 1; q += 0.25) ok = fits(sx + (p.x - sx) * q, sv + (v0 - sv) * q)
        if (ok) n++
      }
    }
    if (n <= most) continue
    most = n
    out = { x, y: base + up * (v + RELIC_UP) }
  }
  return out
}

const rndOf = (plan: LevelPlan, n: number): number => hash1(n, plan.seed + 9241)

/** 這個地方配不配得上這一種遺物：越大越好（公尺） */
const suits = (p: Spot, kind: number): number =>
  kind === RELIC.LAMP ? 1.1 * Math.min(p.run, 64) - (p.up < 0 ? 70 : 0) : kind === RELIC.DARK ? 110 * p.open + (p.up < 0 ? 45 : 0) : 120 * (1 - p.open)

/** 一個大廳（路線的第 n 格）：牠和船停在哪裡、激光打哪裡、三件遺物放哪裡。照順序一樣一樣挑，有一樣放不下就不住這裡 */
class Hall {
  private readonly plan: LevelPlan
  private readonly track: Track
  private readonly cave: CaveShape
  /** 火山噴得到、熱得到的地方 */
  private readonly hot: Box[]
  private readonly n: number
  private readonly leg: Leg
  private readonly box: Box
  private readonly s0: number
  private readonly s1: number
  private readonly C: Cells
  /** 這一段路線 */
  private readonly way: Pt[] = []
  /** 船開得到的格子、從牠面前開到每一格要幾公尺（牠的位子挑好以後才算） */
  private readonly cells: (Pt & { k: number })[] = []
  private dHim: Float32Array = new Float32Array(0)

  constructor(plan: LevelPlan, track: Track, cave: CaveShape, hot: Box[], n: number) {
    this.plan = plan
    this.track = track
    this.cave = cave
    this.hot = hot
    this.n = n
    const l = (this.leg = plan.legs[n])
    const b = (this.box = legBox(plan, l))
    this.s0 = track.cum[l.seg0]
    this.s1 = track.cum[l.seg1]
    this.C = new Cells(cave, { x0: b.x0 - FAR, x1: b.x1 + FAR, y0: b.y0 - FAR, y1: b.y1 + FAR })
    for (let s = this.s0; s <= this.s1; s += 8) this.way.push(track.at(s))
  }

  /** lairs：千眼搬家以後住哪裡 */
  den(lairs: Lair[]): Den | null {
    const { C, plan, box } = this
    const talk = this.stand()
    if (!talk) return null
    this.dHim = C.flood({ x: talk.ax, y: talk.ay })
    for (let k = 0; k < C.free.length; k++) if (this.dHim[k] < Infinity && this.inside(k)) this.cells.push({ ...this.mid(k), k })
    const beam = this.shortcut(lairs) ?? this.vault()
    const relics = beam && this.relics(talk, beam.bore)
    if (!relics) return null
    return { leg: this.n, box: { ...box }, s0: this.s0, s1: this.s1, talk, shot: beam.shot, relics, bore: beam.bore, seed: plan.seed * 37 + 5 }
  }

  /** 第 k 格的中間 */
  private mid(k: number): Pt {
    const { C } = this
    return { x: C.x0 + ((k % C.nx) + 0.5) * G, y: C.y0 + (Math.floor(k / C.nx) + 0.5) * G }
  }
  /** 第 k 格在大廳裡 */
  private inside(k: number): boolean {
    const { box: b } = this
    const { x, y } = this.mid(k)
    return x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1
  }

  /** 隔壁冰洞的冰水會滲進大廳的角落（清不掉：冰的形狀照它）。船要停下來的地方都避開，不然撿到一半螺旋槳結冰 */
  private icy(x: number, y: number): boolean {
    return this.plan.zones.some((z) => (z.cold > 0 || z.ice > 0) && hits({ x0: x, x1: x, y0: y, y1: y }, z, 16))
  }

  /** 離路線幾公尺 */
  private toWay(x: number, y: number): number {
    const { way } = this
    let d = Infinity
    for (let k = 0; k < way.length; k++) d = Math.min(d, (way[k].x - x) ** 2 + (way[k].y - y) ** 2)
    return Math.sqrt(d)
  }

  /** 牠在哪裡：從入口開一下就到，船停的地方在路線旁邊（念力直直拉得到），牠自己盡量不要擋在路線上 */
  private stand(): Stand | null {
    const { C, plan, leg, way } = this
    const dIn = C.flood(this.track.at(this.s0 + 20))
    const ahead = Math.sign(leg.bx - leg.ax) || 1
    let talk: Stand | null = null
    let high = -Infinity
    for (let k = 0; k < C.free.length; k++) {
      if (!C.free[k] || !(dIn[k] > WALK_IN[0] && dIn[k] < WALK_IN[1]) || !this.inside(k)) continue
      const p = this.mid(k)
      const near = this.toWay(p.x, p.y)
      if (near > OFF_ROUTE || this.icy(p.x, p.y) || !way.some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= OFF_ROUTE && C.clear(q, p))) continue
      for (const dir of [1, -1]) {
        const x = p.x + dir * AHEAD
        const y = p.y + ABOVE
        if (C.at(x, y) < ROOMY) continue
        const q = Math.min(38, this.toWay(x, y - BODY_MID)) - 0.6 * near + (dir === ahead ? 12 : 0) - 0.05 * Math.abs(dIn[k] - 130) + 14 * rndOf(plan, k * 2 + dir + 1000)
        if (q <= high) continue
        high = q
        talk = { x, y, ax: p.x, ay: p.y }
      }
    }
    return talk
  }

  // ── 激光打哪裡 ──
  /** 洞口在 g、往 (ux, uy) 打、岩壁在洞口前面 far 公尺：牠退到洞口後面幾公尺、船停在牠後面。放不下是 null */
  private aim(g: Pt, ux: number, uy: number, far: number): Stand | null {
    const { C, dHim } = this
    for (const t of AIM) {
      if (Math.abs(uy) * (t + far - BALL) > AIM_VIEW) continue
      const x = g.x - ux * t
      const y = g.y + BODY_MID - uy * t
      if (C.at(x, y) < AIM_ROOMY) continue
      let open = true
      for (let u = 6; open && u < t; u += 6) open = C.at(x + ux * u, y + uy * u) > 3
      if (!open) continue
      // 激光不會掃到船
      for (const dir of ux < 0 ? [-1, 1] : [1, -1]) {
        const s: Stand = { x, y, ax: x - dir * AHEAD, ay: y - ABOVE }
        const k = C.cell(s.ax, s.ay)
        if (ux * dir > -0.5 && k >= 0 && dHim[k] < Infinity && !this.icy(s.ax, s.ay) && C.clear({ x: s.ax, y: s.ay }, { x: x - dir * 24, y: s.ay })) return s
      }
    }
    return null
  }

  /** 從 g 往 (ux, uy) 看，幾公尺的地方碰到岩壁；太遠是 0 */
  private wall(g: Pt, ux: number, uy: number): number {
    for (let t = 8; t < NEAR_WALL; t += 4) if (this.C.at(g.x + ux * t, g.y + BODY_MID + uy * t) < 0) return t
    return 0
  }

  /** 洞從 t0 到 t1 公尺，中間、兩邊都是岩石（不會打通隔壁的洞） */
  private solid(g: Pt, ux: number, uy: number, t0: number, t1: number): boolean {
    const half = Math.abs(ux) * (EU + WALL) + Math.abs(uy) * (EL + WALL)
    for (let t = t0; t <= t1; t += 6) for (let v = -1; v <= 1; v += 0.5) if (this.C.at(g.x + ux * t - uy * half * v, g.y + BODY_MID + uy * t + ux * half * v) > -0.5) return false
    return true
  }

  /** 捷徑：後面的路上每 12 公尺看一次，從大廳裡離那裡近的幾個地方直直打過去 */
  private shortcut(lairs: Lair[]): { shot: Stand; bore: Bore } | null {
    const { C, cells, plan, track, s1 } = this
    let out: { shot: Stand; bore: Bore } | null = null
    let low = Infinity
    for (let s = s1 + SAVE[0]; s < track.total - END_S; s += 12) {
      if (lairs.some((o) => s > o.s0 - LAIR_GAP[0] && s < o.s1 + LAIR_GAP[1])) continue
      const p = track.at(s)
      if (C.cell(p.x, p.y) < 0) continue
      const { biome } = track.legAt(s)
      if (biome === 'ice' || biome === 'volcano' || this.hot.some((h) => hits({ x0: p.x, x1: p.x, y0: p.y, y1: p.y }, h, 20))) continue
      /** 上一次試的地方離那裡多遠：每次換遠 FROM_STEP 公尺以上的 */
      let from = 0
      for (let n = 0; n < FROMS; n++) {
        let g: Pt | null = null
        let T = CUT
        for (const c of cells) {
          const e = Math.hypot(c.x - p.x, c.y - p.y)
          if (e >= T || e < from) continue
          T = e
          g = c
        }
        if (!g) break
        from = T + FROM_STEP
        const save = s - s1 - T
        const q = Math.abs(save - SAVE_BEST) + 0.5 * T
        if (save < SAVE[0] || save > SAVE[1] || q >= low) continue
        const ux = (p.x - g.x) / T
        const uy = (p.y - g.y) / T
        const t0 = this.wall(g, ux, uy)
        const t1 = T - this.wall(p, -ux, -uy)
        // 兩頭都要碰得到岩壁，中間從頭到尾是岩石（只看中間那一條，旁邊的在 LIP 以後才看）
        let rock = t0 > 0 && t1 < T && t1 - t0 >= THICK
        for (let t = t0; rock && t < t1; t += 4) rock = C.at(g.x + ux * t, g.y + BODY_MID + uy * t) < 0
        if (!rock || !this.solid(g, ux, uy, t0 + LIP, t1 - LIP)) continue
        const shot = this.aim(g, ux, uy, t0)
        if (!shot) continue
        low = q
        out = { shot, bore: { ax: g.x, ay: g.y, bx: p.x, by: p.y, room: null, to: s, seed: plan.seed * 31 + 17 } }
      }
    }
    return out
  }

  /** 密室：大廳的牆邊，往外打；從離出口近的地方開始試 */
  private vault(): { shot: Stand; bore: Bore } | null {
    const { C, cells, plan } = this
    const dOut = C.flood(this.track.at(this.s1 - 12))
    const tries: { g: Pt; ux: number; uy: number; q: number }[] = []
    for (const c of cells) {
      for (let n = 0; n < 6; n++) {
        const ux = (n < 3 ? 1 : -1) * (n % 3 === 0 ? 1 : 0.94)
        const uy = n % 3 === 0 ? 0 : n % 3 === 1 ? 0.34 : -0.34
        if (C.fits(c.x + ux * 1.5 * G, c.y + uy * 1.5 * G)) continue
        tries.push({ g: c, ux, uy, q: Math.min(1e6, dOut[c.k]) + VAULT_ANY * rndOf(plan, c.k * 6 + n + 5000) })
      }
    }
    tries.sort((p, q) => p.q - q.q)
    for (const { g, ux, uy } of tries) {
      const w = this.wall(g, ux, uy)
      if (w === 0) continue
      const t = w + THICK + ROOM_X
      const x = g.x + ux * t
      const y = g.y + uy * t + BODY_MID
      let rock = this.solid(g, ux, uy, w + LIP, t)
      for (let u = -ROOM_X - WALL; rock && u <= ROOM_X + WALL; u += 6) for (let v = -ROOM_Y - WALL; v <= ROOM_Y + WALL; v += 6) if (C.at(x + u, y + v) > -0.5) rock = false
      const shot = rock ? this.aim(g, ux, uy, w) : null
      if (shot) return { shot, bore: { ax: g.x, ay: g.y, bx: x, by: y - BODY_MID, room: { x, y, rx: ROOM_X, ry: ROOM_Y }, to: -1, seed: plan.seed * 31 + 17 } }
    }
    return null
  }

  // ── 三件遺物：插在船開得到的地板上，或倒掛在洞頂，散開 ──
  private spots(talk: Stand, bore: Bore): Spot[] {
    const { C, dHim } = this
    const out: Spot[] = []
    for (const { x, y, k } of this.cells) {
      // 船再下去（上去）一格就放不下了：那裡就是地板、洞頂、大石頭
      const up = C.free[k - C.nx] ? (C.free[k + C.nx] ? 0 : -1) : 1
      if (up === 0 || Math.hypot(x - talk.x, y + BODY_MID - talk.y) < RELIC_HIM || this.icy(x, y)) continue
      const way = this.toWay(x, y)
      // 不要剛好在洞口前面（激光會掃過去）
      if (way < RELIC_WAY || Math.hypot(x - bore.ax, y - bore.ay) < RELIC_WAY) continue
      let run = 0
      for (const dir of [1, -1]) {
        let m = 0
        while (m < 12 && C.free[k + dir * (m + 1)]) m++
        run = Math.max(run, m * G)
      }
      let open = 0
      for (let j = -VIEW; j <= VIEW; j++) for (let i = -VIEW; i <= VIEW; i++) if (C.at(x + i * G, y + BODY_MID + j * G) > 0) open++
      out.push({ x, y, k, d: dHim[k], up, far: way >= RELIC_FAR, run, open: open / (2 * VIEW + 1) ** 2 })
    }
    return out
  }

  private relics(talk: Stand, bore: Bore): Relic[] | null {
    const spots = this.spots(talk, bore)
    const used: Pt[] = []
    const out: Relic[] = []
    // 開燈的最挑，先放
    for (const kind of [RELIC.LAMP, RELIC.DARK, RELIC.SONAR]) {
      const r = this.place(kind, spots, used)
      if (!r) return null
      out.push(r)
    }
    // 牠先說哪一件每一關不一樣
    return out.sort((p, q) => rndOf(this.plan, p.kind + 700) - rndOf(this.plan, q.kind + 700))
  }

  /** 挑一個地方放 kind 這一種遺物（記到 used：下一件要隔開） */
  private place(kind: number, spots: Spot[], used: Pt[]): Relic | null {
    // 先照理想的挑，沒有的話一步一步放寬：開燈的先不管離路線多遠、前面短一點，最後才放洞頂
    for (let loose = 0; loose < 3; loose++) {
      const pool = spots.filter((p) => loose === 2 || (kind === RELIC.LAMP ? p.up > 0 && (loose === 1 || (p.far && p.run >= LAMP_RUN)) : p.far))
      for (;;) {
        let best = -1
        let top = -Infinity
        pool.forEach((p, i) => {
          let near = Math.min(170, p.d)
          for (const u of used) {
            const e = Math.hypot(u.x - p.x, u.y - p.y)
            if (e < RELIC_APART) return
            near = Math.min(near, e)
          }
          const q = near + suits(p, kind) + 50 * rndOf(this.plan, p.k + 300 + 5000 * kind)
          if (q <= top) return
          top = q
          best = i
        })
        if (best < 0) break
        const [p] = pool.splice(best, 1)
        const r = plant(this.cave, p, p.up)
        if (!r) continue
        used.push(p)
        return { ...r, kind, up: p.up }
      }
    }
    return null
  }
}

/**
 * 放得下的話，回傳多了牠的藍圖（千眼換地方住、大廳清乾淨）；放不下是 null。原來的 plan 不動，
 * 所以沒有牠的關卡跟以前一模一樣。ok：清完以後，一關一定要有的東西都還在（plan.ts 的 whole、兩座信標）
 */
export function placeDen(plan: LevelPlan, ok: (p: LevelPlan) => boolean): LevelPlan | null {
  if (rndOf(plan, 0) >= YIWEN_P) return null
  const track = new Track(plan)
  const hot = hotBoxes(plan)
  /** 清掉一個大廳會少掉幾塊礦脈、帶電的礦石、斷崖：少的先挑，那些東西才不會越來越少見 */
  const lost: number[] = []
  const count = (p: Pick<LevelPlan, 'ores' | 'charges' | 'cliffs'>): number => p.ores.length + p.charges.length + p.cliffs.length
  const halls = plan.legs.map((_, i) => i).filter((i) => {
    const l = plan.legs[i]
    if (l.kind !== 'vast' || l.biome === 'ice' || l.biome === 'volcano' || track.cum[l.seg0] < CALM_S || track.cum[l.seg1] > track.total - END_S) return false
    const b = legBox(plan, l)
    if (b.y1 - b.y0 >= WELL_H || hot.some((h) => hits(h, b))) return false
    // 清掉這個大廳裡的特殊地形以後，每一關一定要有的還要在（plan.ts 的 whole）
    const rest = without(plan, [b])
    lost[i] = count(plan) - count(rest)
    return rest.ores.length > 0 && rest.charges.length > 0 && rest.zones.some(isMurk)
  }).sort((a, b) => lost[a] - lost[b] || rndOf(plan, a + 10) - rndOf(plan, b + 10))
  if (halls.length === 0) return null
  const cave = new CaveShape(plan)
  for (const n of halls) {
    const lairs = placeLairs(plan, n)
    const den = lairs.length > 0 ? new Hall(plan, track, cave, hot, n).den(lairs) : null
    if (!den) continue
    const p: LevelPlan = { ...plan, lairs, den }
    lairAlone(p)
    // 大廳裡只有牠：特殊地形清掉（最後才做，不用亂數）
    Object.assign(p, without(p, [den.box]))
    // 本來有斷崖的，千眼搬家以後（牠的地盤裡也不能有）也要留至少一塊
    if (ok(p) && (plan.cliffs.length === 0 || p.cliffs.length > 0)) return p
  }
  return null
}
