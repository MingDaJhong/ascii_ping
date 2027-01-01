/**
 * 千眼（level/eyes.ts）的窩、地盤：藍圖整張排好以後最後才挑。只用雜湊、不用亂數，地形和別的危險都不會因為多了牠而改變。
 *
 * 放在哪裡（兩種）：
 *   大廳  超大洞窟裡，路線的旁邊。牆在聲納範圍外面，找出口一定要發聲納，發了牠就聽到：「聲納是你的眼睛，也是牠的耳朵」最明顯的地方，
 *         四周很空，躲得開（井不放：那裡留給更大的東西）
 *   通道  死路、假路的洞口往裡面一點。經過岔路口的時候看得到洞裡塞著一團東西；吵到牠，牠就擠出來追。盡頭的打撈箱也變成牠看著的
 * 兩種都盡量挑從路線上看得到的（玩的人看得到牠才有戲）：安靜、慢慢地從一大團睡著的眼睛旁邊開過去是最緊張的一段。
 * 死路會轉彎的話偶爾看不到（大約十隻裡一隻），那就要靠聲納。身體不能擋在路線上，回家以後躺下來也不能（nook）
 * 不放的地方：冰洞（前景的冰牆已經擋掉大半的視線）、火山旁邊、開頭那一段、終點前面。新手關沒有
 *
 * 一關通常一隻，有時候兩隻、很少三隻（TWO_P）：各有各的地盤，中間隔得開（跟異文的大廳也是，APART），不會一次吵醒兩隻。進關卡的時候會先講（ui/coach-text.ts 的 packLine）
 *
 * 地盤裡只有牠（lairAlone，使用者要求的）：不能發聲納已經很難了，再疊上濁水、熱泉、帶電的礦石……就太過分。窩挑好以後才清，
 * 岩石的形狀不變。只管地盤裡面：被牠一路追到別的地方，遇到什麼就是什麼
 *
 * 水路：牠不會穿牆。把路線、支線連成一張點跟線的圖（點在通道的正中間），牠照圖走；中間直直過得去的話（大廳裡）就直接游過去。
 * 圖比地盤長得多（CHASE_OUT）：咬過一口以後留下來的小眼睛會一直跟著船，窄的通道也一樣追得到（使用者決定的）；
 * 追到冰洞、火山、另一隻的地盤、異文的大廳（den.ts）前面就停。
 * 守著小孩的那一隻，小孩被偷走以後沒有這些限制：從起點到井底，整張地圖都找得到（outer，使用者決定的）
 */
import { hash1 } from '../noise'
import { CaveShape } from './cave'
import { BODY_MID, type Box, boxOf, CHG_MIN, FLOE_PAR, isMurk, leave, type Leg, type LevelPlan, type Lume, ORE_GAP, type Seg, type Spur, STYLE } from './plan'
import { hits, hotBoxes, legBox, Track } from './track'

export interface Lair {
  /** 窩（身體的中間） */
  x: number
  y: number
  /** 地盤：路線上從幾公尺到幾公尺（在這裡吵到牠；追出去可以更遠） */
  s0: number
  s1: number
  /** 地盤佔的範圍（路線 s0～s1、從那裡岔出去的支線、整個大廳）：裡面沒有別的特殊地形（lairAlone） */
  turf: Box[]
  /** 大廳的範圍（通道的窩是 null） */
  hall: Box | null
  seed: number
  /** 水路（地盤加上追得到的地方）：每個點在哪裡、接到哪些點；home：窩是第幾個點 */
  nodes: { x: number; y: number }[]
  links: number[][]
  home: number
  /** 哪幾個點平常不去，小孩被偷走以後才去；冰洞、火山的路段從路線上幾公尺到幾公尺：船在那裡的時候不靠近（只有守著小孩的那一隻有） */
  outer?: boolean[]
  rough?: number[][]
  /** 回家的時候頭游到哪裡：窩的裡面 MID 公尺（身體跟在頭後面，這樣才會剛好躺在窩裡，不會拖到路線上） */
  nook: { x: number; y: number }
  /** 牠守著小孩（井主的項鍊缺的那一顆，gem.ts；只有井主的關卡、井前面的那一隻才有）：在哪裡、死路的洞口在哪裡、整條死路發光的圈 */
  gem?: { x: number; y: number; mouth: { x: number; y: number }; glow: Lume[] }
}

/**
 * 井主的井在路線上幾公尺（well.ts）。第一隻一定睡在井前面一條死路的最裡面，守著牠的小孩；別隻也離井 APART 公尺以上。
 * cleared：除了地盤以外也會清掉的地方；fits：再清掉 turf 的話，一關一定要有的東西都還在
 */
export interface Guard {
  s0: number
  s1: number
  cleared: Box[]
  fits: (turf: Box[]) => boolean
}

/** 身體的中間在頭後面幾公尺 */
export const MID = 15

/** 開頭幾公尺、終點前面幾公尺不放 */
const CALM_S = 350
const END_S = 120
/** 地盤：大廳往外多幾公尺的通道、死路的岔路口前後各幾公尺（寬的會讓這一關少一樣東西的話用窄的，見 loss） */
const HALL_OUT = 90
const FORK_OUT = [140, 90]
/** 通道的地盤至少多長（岔路口有一邊是冰洞、火山的話只剩一邊）；岔路口前後都有 FORK_SIDE 公尺才算好的窩 */
const FORK_MIN = 80
const FORK_SIDE = 50
/** 路線離火山噴得到的地方至少幾公尺（通道的一半寬再多一點） */
const WALL_R = 15
/**
 * 王的密度：兩個王的地盤中間至少隔幾公尺（路線上；千眼跟千眼、千眼跟異文的大廳都一樣）。使用者決定的：同一個地方不要又要找遺物、又要被攻擊，
 * 結束以後開一段路再遇到下一個才合理。隔 CHASE_OUT 以上的先挑，才不會一隻還在追、另一隻也醒了
 */
export const APART = 400
/** 千眼的窩離異文的大廳直線至少幾公尺：路線上隔很遠，可是只隔一道牆的話也不行（出了大廳的牆邊牠就聽得到） */
const DEN_R = 150
/** 追出地盤最遠幾公尺（路線上；小孩被偷走的媽媽沒有限制）；離另一隻的地盤這麼近就不過去 */
export const CHASE_OUT = 600
export const CHASE_GAP = 60
/** 井（超大洞窟裡特別高的）不放 */
export const WELL_H = 600
/** 死路在窩的後面至少還有幾公尺：太短的話放不下後半身 */
const SPUR_IN = 10
/**
 * 一關幾隻（使用者決定的：通常一隻，有機會兩、三隻；放不下不勉強，也不用擠在同一區）。隔得夠遠（APART）、放得下兩隻的關卡不多，
 * 放得下的話放兩隻的機會；三隻的更少，就放滿。實際大約：一隻的八成多、兩隻的一成多、三隻的百分之一
 */
const TWO_P = 0.8
/** 窩的正中間離岩壁至少幾公尺（大廳） */
const ROOMY = 11
/**
 * 船照路線開過去的時候，船身離牠的身體最好幾公尺、至少幾公尺。太近的話慢慢開也會吵到牠；太遠的話整隻都在畫面外面。
 * 照船身的形狀算（中心往左右、上下各幾公尺）：船很長，轉彎的地方船頭會先伸過去，只看船的中心的話會以為還很遠
 */
const PASS = 13
const PASS_MIN = 9
const SHIP_X = 17
const SHIP_Y = 5
/** 身體的前面離窩的正中間幾公尺（頭在 MID 公尺，再加一顆泡泡） */
const FRONT = MID + 6
/** 頭在畫面裡（離船左右、上下各幾公尺以內）；路線上至少幾公尺看得到牠 */
const VIEW_X = 48
const VIEW_Y = 28
const SEEN_MIN = 24
/** 通道的窩：從岔路口往裡面幾公尺（FRONT + PASS + 船身）。直的井近很多：船身很扁，而且畫面上下看得比左右少 */
const DEN_X = 49
const DEN_Y = 37
/**
 * 守著小孩的那一隻（Guard）睡在死路的最裡面，不是洞口：要真的潛進去才拿得到。兩個數字的是橫的、直的死路。
 * END：窩離死路的終點幾公尺（後面還有十幾公尺的水，直的比較少）；AHEAD：小孩在窩前面幾公尺（頭的前面再空幾公尺，船伸過來的時候還沒碰到牠）；
 * MOUTH：小孩離洞口（路線）至少幾公尺：路過撿不到
 */
const DEEP = { END: [2, 6], AHEAD: 32, MOUTH: [40, 23] } as const
/**
 * 育嬰房：整條死路的岩壁都抹上會發光的黏液，從洞口到最裡面越來越濃（FAINT：洞口那一圈有多濃。路過只看得到一點點綠光，
 * 關燈才看得出裡面整條在發亮：隱蔽，可是找得到）。一圈一圈排過去：隔幾公尺一圈、一圈多大（橫的、直的死路：直的左右寬很多）、排到窩的後面幾公尺。
 * 畫面上最多八圈（env.ts 的 NLUME），不要排太密
 */
const GLOW = { FAINT: 0.55, STEP: [14, 20], R: [19, 34], PAST: 10 } as const
/** 牠的正中間游得過去：離岩壁至少幾公尺 */
const SLIM = 4
/** 清完地盤，熱泉至少還要剩幾成（不然地熱的路段都不熱了）；幾個連在一起才算一串（一個接一個噴） */
const VENTS_LEFT = 0.6
const CHAIN = 4

interface Pt {
  x: number
  y: number
}

/** 大廳的窩：在哪裡、從路線上幾公尺的地方接過去 */
interface Spot {
  c: Pt
  join: number
}
/** 挑大廳的窩的時候，路線每幾公尺看一次 */
const WAY_STEP = 6

/** 可以放窩的死路、假路：窩在裡面 deep 公尺，地盤是路線 s0～s1；q 越小越先挑，good：岔路口前後的地盤都夠長 */
interface Fork {
  sp: Spur
  deep: number
  nest: Pt
  s0: number
  s1: number
  water: Water
  turf: Box[]
  q: number
  good: boolean
}

/** 可以放窩的大廳（plan.legs 的第 i 格）；loss：清掉以後這一關會少多少東西 */
interface Hall {
  i: number
  s0: number
  s1: number
  turf: Box[]
  loss: number
  q: number
}

/** 牠游得到的水路 */
type Water = Pick<Lair, 'nodes' | 'links' | 'home' | 'outer'>
/** 水路從哪裡接到窩：從路線的 join 公尺接出來（大廳），或在支線 den 裡面 at 公尺（通道，join 是 NaN） */
interface Root {
  join: number
  den: Spur | null
  at: number
}

/** 清地盤的時候：熱泉左右幾公尺以內碰得到地盤就拿掉（更遠的推不動船）；水域退到外面以後至少要剩多寬、多高 */
const VENT_NEAR = 12
const ZONE_W = 40
const ZONE_H = 25

type Extras = Pick<LevelPlan, 'zones' | 'vents' | 'ores' | 'charges' | 'cliffs' | 'veils' | 'floes'>

/**
 * 把 turf 裡的特殊地形清掉以後剩下什麼（不改 plan）：伸進來的退到外面，退不了的拿掉。
 * 岩壁的樣子留著（Zone.style），所以岩石的形狀不變：石筍、大石頭還是接在岩壁上（settle.ts 已經接好了）
 */
export function without(plan: LevelPlan, turf: Box[]): Extras {
  const touch = (b: Box, gx = 0, gy = 0): boolean => turf.some((c) => hits(b, c, gx, gy))
  const zones: LevelPlan['zones'] = []
  for (const z of plan.zones) {
    const harsh = z.smoke > 0 || z.fog > 0.1 || z.surge > 0 || Math.hypot(z.fx, z.fy) > 1
    // 水域的邊上左右 15、上下 10 公尺慢慢變。隔壁冰洞的水不動（冰的形狀照它）
    if (!harsh || z.ice > 0 || z.cold > 0 || !touch(z, 15, 10)) {
      zones.push(z)
      continue
    }
    if (z.style) zones.push({ ...z, fog: 0, smoke: 0, fx: 0, fy: 0, gust: 0, surge: 0 })
    const o = { ...z, style: STYLE.NONE }
    if (leave(o, turf, 15, 10, ZONE_W, ZONE_H)) zones.push(o)
  }
  // 礦石區只沿著通道縮（橫的縮左右、豎井縮上下），不然會剩洞頂上薄薄的一條
  const ore = <T extends Box & { kind: 'h' | 'v' | 'vast' }>(a: T[]): T[] => a.map((c) => ({ ...c })).filter((c) => !touch(c) ||
    leave(c, turf, ORE_GAP, ORE_GAP, c.kind === 'v' ? c.x1 - c.x0 : CHG_MIN, c.kind === 'h' ? c.y1 - c.y0 : CHG_MIN))
  return {
    zones,
    vents: plan.vents.filter((v) => v.dir < 0 || !touch({ x0: v.x - v.w, x1: v.x + v.w, y0: v.floor, y1: v.y + v.h }, VENT_NEAR)),
    ores: ore(plan.ores),
    charges: ore(plan.charges),
    cliffs: plan.cliffs.filter((c) => !touch({ x0: c.x0, x1: c.x1, y0: c.yb, y1: c.yt }, 8, 4)),
    veils: plan.veils.filter((v) => !touch({ x0: v.x - v.rx, x1: v.x + v.rx, y0: v.y - v.ry, y1: v.y + v.ry })),
    // 漂在前面的泥沙：座標是視差層的（floe()），換回世界的範圍再看
    floes: plan.floes.map((f) => ({ ...f })).filter((f) => {
      const m = f.hx + 30
      const y = f.y / FLOE_PAR
      const o = { x0: (f.x0 + m) / FLOE_PAR, x1: (f.x0 + f.span - m) / FLOE_PAR, y0: y - 14, y1: y + 14 }
      if (!touch(o)) return true
      if (!leave(o, turf, 0, 0, ZONE_W, 28)) return false
      f.x0 = o.x0 * FLOE_PAR - m
      f.span = (o.x1 - o.x0) * FLOE_PAR + 2 * m
      return true
    }),
  }
}

/** 地盤裡只有千眼：把每一隻的地盤清乾淨（最後才做，不用亂數） */
export function lairAlone(plan: LevelPlan): void {
  Object.assign(plan, without(plan, plan.lairs.flatMap((l) => l.turf)))
}

/** 沿著支線從岔路口往裡面 d 公尺的地方（比支線長的話就是盡頭） */
function along(sp: Spur, d: number): Pt {
  for (const g of sp.segs) {
    const len = Math.hypot(g.bx - g.ax, g.by - g.ay)
    if (d <= len) return { x: g.ax + ((g.bx - g.ax) * d) / len, y: g.ay + ((g.by - g.ay) * d) / len + BODY_MID }
    d -= len
  }
  return { x: sp.end.x, y: sp.end.y + BODY_MID }
}

/** 直的死路（井） */
const upright = ({ segs: [g] }: Spur): boolean => Math.abs(g.by - g.ay) > Math.abs(g.bx - g.ax)

/** 窩在 c、頭朝著 w 睡的時候，頭在哪裡 */
function headOf(c: Pt, w: Pt): Pt {
  const d = Math.hypot(w.x - c.x, w.y - c.y) || 1
  return { x: c.x + ((w.x - c.x) * MID) / d, y: c.y + ((w.y - c.y) * MID) / d }
}
/** 船在 w 的時候，h 在畫面裡 */
const inView = (w: Pt, h: Pt): boolean => Math.abs(w.x - h.x) < VIEW_X && Math.abs(w.y - h.y) < VIEW_Y

/**
 * 水路：路線 s0～s1，加上岔出去的支線，再接到窩（nest）。
 * lo、hi：平常只追到這裡，外面的點記在 outer（s0、s1 是整張地圖的時候才給）
 */
function waterway(plan: LevelPlan, track: Track, s0: number, s1: number, nest: Pt, { join, den, at: deep }: Root, lo = s0, hi = s1): Water {
  const nodes: Pt[] = []
  const links: number[][] = []
  const outer: boolean[] = []
  let out = false
  const add = (x: number, y: number): number => {
    nodes.push({ x, y: y + BODY_MID })
    links.push([])
    outer.push(out)
    return nodes.length - 1
  }
  const tie = (a: number, b: number): void => {
    links[a].push(b)
    links[b].push(a)
  }
  const stops = [s0, ...track.cum.filter((c) => c > s0 + 1 && c < s1 - 1), s1]
  if (!Number.isNaN(join)) stops.push(join)
  for (const q of [lo, hi]) if (stops.every((c) => Math.abs(c - q) > 1)) stops.push(q)
  stops.sort((a, b) => a - b)
  let last = -1
  let home = -1
  for (const s of stops) {
    const p = track.at(s)
    out = s < lo - 1 || s > hi + 1
    const k = add(p.x, p.y)
    if (last >= 0) tie(last, k)
    last = k
    if (s === join) {
      home = add(nest.x, nest.y - BODY_MID)
      tie(k, home)
    }
  }
  const main = nodes.length
  const nodeAt = (x: number, y: number): number => {
    for (let k = 0; k < main; k++) if (Math.hypot(nodes[k].x - x, nodes[k].y - y - BODY_MID) < 1.5) return k
    return -1
  }
  for (const sp of plan.spurs) {
    const g = sp.segs[0]
    let k = g ? nodeAt(g.ax, g.ay) : -1
    if (k < 0) continue
    out = outer[k]
    let run = 0
    for (const s of sp.segs) {
      const len = Math.hypot(s.bx - s.ax, s.by - s.ay)
      if (sp === den && home < 0 && run + len > deep) {
        home = add(nest.x, nest.y - BODY_MID)
        tie(k, home)
        k = home
      }
      run += len
      const q = sp.kind === 'loop' && s === sp.segs[sp.segs.length - 1] ? nodeAt(s.bx, s.by) : -1
      const n = q >= 0 ? q : add(s.bx, s.by)
      tie(k, n)
      k = n
    }
  }
  return { nodes, links, home, ...(lo > s0 || hi < s1 ? { outer } : {}) }
}

/**
 * 找窩：一開始先把整張藍圖看一遍，記下放得下的死路（forks；burrows 是守著小孩的那一隻用的，睡在最裡面）和大廳（halls，好的排前面），
 * 之後一隻一隻放（inHall、inFork、inBurrow，放不下回傳 false），最後把水路接長（stretch）
 */
class Scout {
  readonly out: Lair[] = []
  readonly forks: Fork[] = []
  readonly halls: Hall[]
  private readonly burrows: Fork[] = []
  /** 每一隻的水路從哪裡接到窩 */
  private readonly roots: Root[] = []
  private readonly plan: LevelPlan
  /** 異文的大廳是第幾格 */
  private readonly taken: number
  private readonly well: Guard | undefined
  private readonly track: Track
  private readonly cave: CaveShape
  /** 每一格路線的範圍 */
  private readonly boxes: Box[]
  private readonly hot: Box[]

  constructor(plan: LevelPlan, taken: number, well: Guard | undefined) {
    this.plan = plan
    this.taken = taken
    this.well = well
    this.track = new Track(plan)
    this.cave = new CaveShape(plan)
    this.boxes = plan.legs.map((l) => legBox(plan, l))
    this.hot = hotBoxes(plan)
    plan.spurs.forEach((sp, n) => this.findFork(sp, n))
    this.halls = this.findHalls()
  }

  rnd(n: number): number {
    return hash1(n, this.plan.seed + 7013)
  }

  /** 冰洞、火山的路段、異文的大廳：不去 */
  private shut(l: Leg): boolean {
    return l.biome === 'ice' || l.biome === 'volcano' || l === this.plan.legs[this.taken]
  }

  /** 直直游過去不會碰到岩壁 */
  private open(a: Pt, b: Pt): boolean {
    const { cave } = this
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3))
    for (let k = 0; k <= n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n
      if (cave.column(x) || -cave.depth(x, a.y + ((b.y - a.y) * k) / n) < SLIM) return false
    }
    return true
  }

  /**
   * 沿著路線從 s 往 dir 那邊一段一段走，最多 far 公尺，碰到去不了的路段、火山噴得到的地方就停（halls：大廳也停）。
   * 一段一段量，不是整格路段一起算：一格一、兩百公尺，只有一角靠近火山的話別的地方還是可以放
   */
  private walk(s: number, dir: number, far: number, halls: boolean): number {
    const { track, hot } = this
    const STEP = 5
    for (let d = STEP; ; d += STEP) {
      const q = s + dir * (d - STEP / 2)
      const p = track.at(q)
      const l = track.legAt(q)
      if (d - STEP >= far || q < 0 || q > track.total || this.shut(l) || (halls && l.kind === 'vast') ||
        hot.some((h) => p.x > h.x0 - WALL_R && p.x < h.x1 + WALL_R && p.y > h.y0 - WALL_R && p.y < h.y1 + WALL_R)) return s + dir * Math.min(d - STEP, far)
    }
  }

  /** 地盤從路線的 s 往 dir 那邊最多鋪到哪裡（最多 far 公尺；開頭、終點前面留著） */
  private reach(s: number, dir: number, far: number): number {
    return Math.max(CALM_S, Math.min(this.track.total - END_S, this.walk(s, dir, far, true)))
  }

  /** 從地盤的邊上（路線的 s）往 dir 那邊追出去，最遠到路線的哪裡 */
  private chase(s: number, dir: number, me: Lair): number {
    const { well } = this
    let end = Math.max(CALM_S, Math.min(this.track.total - END_S, this.walk(s, dir, CHASE_OUT, false)))
    for (const o of this.out) {
      if (o === me) continue
      if (dir > 0 && o.s0 > s) end = Math.min(end, o.s0 - CHASE_GAP)
      if (dir < 0 && o.s1 < s) end = Math.max(end, o.s1 + CHASE_GAP)
    }
    if (well && dir > 0 && well.s0 > s) end = Math.min(end, well.s0 - CHASE_GAP)
    if (well && dir < 0 && well.s1 < s) end = Math.max(end, well.s1 + CHASE_GAP)
    return dir > 0 ? Math.max(s, end) : Math.min(s, end)
  }

  /** 路線 s0～s1 離別的王（放好的千眼、異文的大廳、井主的井）都夠遠 */
  free(s0: number, s1: number): boolean {
    const { cum } = this.track
    const { well } = this
    const den = this.plan.legs[this.taken]
    return this.out.every((l) => s0 > l.s1 + APART || s1 < l.s0 - APART) &&
      (!den || s0 > cum[den.seg1] + APART || s1 < cum[den.seg0] - APART) && (!well || s0 > well.s1 + APART || s1 < well.s0 - APART)
  }

  /** 窩離異文的大廳夠遠 */
  private aloof(p: Pt): boolean {
    const b = this.boxes[this.taken]
    return !b || Math.hypot(Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.y0 - p.y, 0, p.y - b.y1)) >= DEN_R
  }

  /** 地盤佔的範圍：路線 s0～s1 的每一截、從那裡岔出去的支線、整個大廳 */
  private turfOf(s0: number, s1: number, hall: Box | null): Box[] {
    const { plan } = this
    const { cum } = this.track
    const a: Box[] = hall ? [{ ...hall }] : []
    plan.segs.forEach((g, k) => {
      const len = cum[k + 1] - cum[k]
      const u = Math.max(0, (s0 - cum[k]) / len)
      const v = Math.min(1, (s1 - cum[k]) / len)
      if (!(u < v)) return
      const dx = g.bx - g.ax
      const dy = g.by - g.ay
      a.push(boxOf([{ ...g, ax: g.ax + dx * u, ay: g.ay + dy * u, bx: g.ax + dx * v, by: g.ay + dy * v }]))
    })
    const on = (x: number, y: number): boolean => plan.route.some((p, k) => cum[k] > s0 - 1 && cum[k] < s1 + 1 && Math.hypot(p.x - x, p.y - y) < 1.5)
    for (const { kind, segs } of plan.spurs) {
      const g: Seg | undefined = segs[0]
      const e = segs[segs.length - 1]
      if (g && (on(g.ax, g.ay) || (kind === 'loop' && on(e.bx, e.by)))) for (const s of segs) a.push(boxOf([s]))
    }
    return a
  }

  /**
   * 除了已經挑好的地盤，再清 turf 這些地方的話，這一關會少多少東西（0 = 每一種地形別的地方都還遇得到）：
   * 每一關一定要有的礦脈、帶電的礦石、濁水整關都沒了最糟，再來是熱泉剩不到 VENTS_LEFT，一整串的熱泉、斷崖、泥沙團比較不要緊
   */
  loss(turf: Box[]): number {
    const { plan } = this
    const used = this.out.flatMap((l) => l.turf).concat(this.well?.cleared ?? [])
    const was = without(plan, used)
    const r = without(plan, used.concat(turf))
    const hot = (a: Extras): number => a.vents.filter((v) => v.dir > 0).length
    const has: [number, (a: Extras) => boolean][] = [
      [4, (a) => a.ores.length > 0],
      [4, (a) => a.charges.length > 0],
      [4, (a) => a.zones.some(isMurk)],
      [3, (a) => hot(a) >= VENTS_LEFT * hot(plan)],
      [1, (a) => a.vents.some((v) => v.ev !== undefined && a.vents.filter((q) => q.ev === v.ev).length >= CHAIN)],
      [1, (a) => a.cliffs.length > 0],
      [1, (a) => a.veils.length > 0],
    ]
    return has.reduce((n, [k, f]) => n + (f(was) && !f(r) ? k : 0), 0)
  }

  /** 第 n 條支線放得下的話記到 forks（窩在洞口旁邊）、burrows（在最裡面） */
  private findFork(sp: Spur, n: number): void {
    const { plan } = this
    const { cum, total } = this.track
    if (sp.kind !== 'dead' && sp.kind !== 'decoy') return
    const g = sp.segs[0]
    if (!g) return
    let len = 0
    for (const s of sp.segs) len += Math.hypot(s.bx - s.ax, s.by - s.ay)
    const front = upright(sp) ? DEN_Y : DEN_X
    if (len < front + SPUR_IN) return
    // 從路線的哪一個點岔出去（大廳的出入口不算）
    const k = plan.route.findIndex((p) => Math.hypot(p.x - g.ax, p.y - g.ay) < 0.5)
    const i = plan.legs.findIndex((l) => l.seg0 === k)
    if (k < 0 || i < 1 || cum[k] < CALM_S || cum[k] > total - END_S || plan.legs[i].kind === 'vast' || plan.legs[i - 1].kind === 'vast') return
    const add = (list: Fork[], deep: number): void => {
      const nest = along(sp, deep)
      FORK_OUT.forEach((far, m) => {
        const s0 = this.reach(cum[k], -1, far)
        const s1 = this.reach(cum[k], 1, far)
        if (s1 - s0 < FORK_MIN || !this.free(s0, s1) || !this.aloof(nest)) return
        const water = waterway(plan, this.track, s0, s1, nest, { join: NaN, den: sp, at: deep })
        const good = Math.min(cum[k] - s0, s1 - cum[k]) >= FORK_SIDE
        if (water.home >= 0) list.push({ sp, deep, nest, s0, s1, water, turf: this.turfOf(s0, s1, null), q: m + this.rnd(n + 400), good })
      })
    }
    add(this.forks, front)
    const v = upright(sp) ? 1 : 0
    const deep = len - DEEP.END[v]
    if (this.well && deep - DEEP.AHEAD >= DEEP.MOUTH[v]) add(this.burrows, deep)
  }

  /** 放得下的大廳：整格都不在火山旁邊（整個都要能放） */
  private findHalls(): Hall[] {
    const { plan, boxes } = this
    const { cum, total } = this.track
    const ok = plan.legs.map((l, i) => l.kind === 'vast' && boxes[i].y1 - boxes[i].y0 < WELL_H && !this.shut(l) &&
      !this.hot.some((h) => hits(h, boxes[i])) && cum[l.seg0] >= CALM_S && cum[l.seg1] <= total - END_S)
    return plan.legs.map((_, i) => i).filter((i) => ok[i]).map((i) => {
      const s0 = this.reach(cum[plan.legs[i].seg0], -1, HALL_OUT * 0.5)
      const s1 = this.reach(cum[plan.legs[i].seg1], 1, HALL_OUT)
      const turf = this.turfOf(s0, s1, boxes[i])
      return { i, s0, s1, turf, loss: this.loss(turf), q: this.rnd(i + 200) }
    }).filter((h) => this.free(h.s0, h.s1)).sort((a, b) => a.loss - b.loss || a.q - b.q)
  }

  /** 在大廳裡挑一個地方放窩；沒有夠空、又接得到路線的地方回傳 false */
  inHall({ i, s0, s1, turf }: Hall): boolean {
    const { plan, track } = this
    const lg = plan.legs[i]
    /** 這一段路線每 WAY_STEP 公尺一個點 */
    const way: Pt[] = []
    for (let s = track.cum[lg.seg0]; s <= track.cum[lg.seg1]; s += WAY_STEP) {
      const p = track.at(s)
      way.push({ x: p.x, y: p.y + BODY_MID })
    }
    const pick = this.pickSpot(this.roomy(lg, this.boxes[i], way), way, track.cum[lg.seg0])
    if (!pick) return false
    const { c, join } = pick
    // 頭朝著路線睡，回家的時候游到另一邊：那邊放不下就少游一點
    const p = track.at(join)
    const d = Math.hypot(p.x - c.x, p.y + BODY_MID - c.y)
    let nook = c
    for (let m = MID; m > 0; m -= 3) {
      const q = { x: c.x - ((p.x - c.x) * m) / d, y: c.y - ((p.y + BODY_MID - c.y) * m) / d }
      if (!this.open(c, q)) continue
      nook = q
      break
    }
    const root = { join, den: null, at: 0 }
    this.out.push({
      x: c.x, y: c.y, s0, s1, turf, hall: { ...this.boxes[i] }, seed: plan.seed * 31 + 1 + 8 * this.out.length,
      ...waterway(plan, track, s0, s1, c, root), nook: { x: nook.x, y: nook.y },
    })
    this.roots.push(root)
    return true
  }

  /** 大廳裡夠空的地方，好的排前面：在路線旁邊、開過去的時候畫面上看得到最久的；離入口遠一點（進來不會馬上撞到） */
  private roomy(lg: Leg, b: Box, way: Pt[]): Pt[] {
    const { cave } = this
    const cand: (Pt & { q: number })[] = []
    for (let x = b.x0 + 16; x <= b.x1 - 16; x += 12) {
      if (cave.column(x)) continue
      for (let y = b.y0 + 14; y <= b.y1 - 14; y += 12) {
        const dA = Math.hypot(x - lg.ax, y - (lg.ay + BODY_MID))
        const dB = Math.hypot(x - lg.bx, y - (lg.by + BODY_MID))
        const c = { x, y }
        if (dA < 100 || dB < 70 || !this.aloof(c) || -cave.depth(x, y) < ROOMY) continue
        let near = way[0]
        let d = Infinity
        let gap = Infinity
        for (const w of way) {
          // 船在 w 的時候，船身離牠的身體多遠
          gap = Math.min(gap, Math.hypot(Math.max(0, Math.abs(w.x - x) - SHIP_X), Math.max(0, Math.abs(w.y - y) - SHIP_Y)) - FRONT)
          const e = Math.hypot(w.x - x, w.y - y)
          if (e < d) {
            d = e
            near = w
          }
        }
        if (gap < PASS_MIN) continue
        const h = headOf(c, near)
        let seen = 0
        for (const w of way) if (inView(w, h)) seen += WAY_STEP
        cand.push({ x, y, q: 0.9 * Math.min(seen, 70) - 1.2 * Math.max(0, gap - PASS) + 0.06 * Math.min(dA, 220) + 12 * this.rnd(cand.length + 100) })
      }
    }
    return cand.sort((p, q) => q.q - p.q)
  }

  /**
   * 要有一條直直的水路接到路線上（從路線上最近的、看得到窩的地方接出去）；中間有岩石擋著、經過的時候看不到的放到最後才用。
   * way 從路線的 from 公尺開始
   */
  private pickSpot(cand: Pt[], way: Pt[], from: number): Spot | null {
    let spare: Spot | null = null
    for (const c of cand.slice(0, 40)) {
      let best = Infinity
      let join = NaN
      let near = way[0]
      way.forEach((w, k) => {
        const d = Math.hypot(w.x - c.x, w.y - c.y)
        if (d >= best || !this.open(w, c)) return
        best = d
        join = from + k * WAY_STEP
        near = w
      })
      if (Number.isNaN(join)) continue
      const h = headOf(c, near)
      let seen = 0
      for (const w of way) if (inView(w, h) && this.open(w, h)) seen += WAY_STEP
      if (seen >= SEEN_MIN) return { c, join }
      spare ??= { c, join }
    }
    return spare
  }

  /** 在通道裡放一隻。more：第二、三隻，只用好的窩，而且清掉地盤以後這一關不能少東西（放不下就算了） */
  inFork(more: boolean): boolean {
    const far = (s0: number, s1: number): boolean => this.out.every((l) => s0 > l.s1 + CHASE_OUT || s1 < l.s0 - CHASE_OUT)
    const [f] = this.forks.filter((o) => this.free(o.s0, o.s1)).map((o) => ({ ...o, loss: this.loss(o.turf), far: far(o.s0, o.s1) }))
      .filter((o) => !more || (o.good && o.loss === 0))
      .sort((a, b) => a.loss - b.loss || Number(b.good) - Number(a.good) || Number(b.far) - Number(a.far) || a.q - b.q)
    if (!f) return false
    this.out.push({
      x: f.nest.x, y: f.nest.y, s0: f.s0, s1: f.s1, turf: f.turf, hall: null, seed: this.plan.seed * 31 + 2 + this.out.length,
      ...f.water, nook: along(f.sp, f.deep + MID),
    })
    this.roots.push({ join: NaN, den: f.sp, at: f.deep })
    return true
  }

  /** 守著小孩的那一隻：井前面、最深的死路，離井近的先挑（撿到以後不用帶太遠） */
  inBurrow({ s0: top, fits }: Guard): boolean {
    const [f] = this.burrows.filter((o) => o.s1 < top && this.free(o.s0, o.s1) && fits(o.turf)).map((o) => ({ ...o, loss: this.loss(o.turf) }))
      .sort((a, b) => a.loss - b.loss || b.deep + 0.02 * b.s1 - (a.deep + 0.02 * a.s1))
    if (!f) return false
    const { x, y } = f.nest
    const e = f.sp.segs[f.sp.segs.length - 1]
    const len = Math.hypot(e.bx - e.ax, e.by - e.ay)
    const ux = (e.bx - e.ax) / len
    const uy = (e.by - e.ay) / len
    const v = upright(f.sp) ? 1 : 0
    const glow: Lume[] = []
    // 從最裡面往洞口排：濃的那一頭一定對準小孩、媽媽；洞口一定要有一圈，路過才看得到
    for (let d = f.deep + GLOW.PAST; d > -0.4 * GLOW.STEP[v]; d -= GLOW.STEP[v]) {
      const q = Math.max(0, d)
      glow.push({ ...along(f.sp, q), r: GLOW.R[v], kin: Math.min(1, GLOW.FAINT + ((1 - GLOW.FAINT) * q) / (f.deep - DEEP.AHEAD)) })
    }
    this.out.push({
      x, y, s0: f.s0, s1: f.s1, turf: f.turf, hall: null, seed: this.plan.seed * 31 + 2, ...f.water,
      // 盡頭後面還有一點水：回家的時候身體才不會往前躺，壓到眼睛
      nook: { x: x + ux * 0.8 * MID, y: y + uy * 0.8 * MID },
      gem: { ...along(f.sp, f.deep - DEEP.AHEAD), mouth: along(f.sp, 0), glow },
    })
    this.roots.push({ join: NaN, den: f.sp, at: f.deep })
    return true
  }

  /** 每一隻的地盤都定了，才知道牠可以追多遠：水路接長 */
  stretch(): void {
    const { plan, track, well } = this
    this.out.forEach((l, k) => {
      const lo = this.chase(l.s0, -1, l)
      const hi = this.chase(l.s1, 1, l)
      Object.assign(l, l.gem && well ? waterway(plan, track, 0, well.s1, l, this.roots[k], lo, hi) : waterway(plan, track, lo, hi, l, this.roots[k]))
      if (l.gem) l.rough = plan.legs.filter((g) => g.biome === 'ice' || g.biome === 'volcano').map((g) => [track.cum[g.seg0], track.cum[g.seg1]])
    })
  }
}

/**
 * taken：這一格路線（plan.legs 的第幾個）是異文的大廳，牠不進去、也不追進去（den.ts）；
 * well：井主的井（一樣不進去）。井前面沒有死路放得下守著眼睛的那一隻的話回傳空的
 */
export function placeLairs(plan: LevelPlan, taken = -1, well?: Guard): Lair[] {
  const s = new Scout(plan, taken, well)
  const { out, halls } = s
  if (well) {
    if (!s.inBurrow(well)) return []
  } else {
    // 第一隻先看大廳。清掉大廳會讓這一關少東西（例如整關的濁水都在那裡）、有的通道少得比較少的話，讓給通道
    const [best] = halls
    if (!(best && s.forks.every((f) => s.loss(f.turf) >= best.loss) && s.inHall(best))) s.inFork(false)
  }
  // 再看還放得下幾隻：通道的先挑（跟大廳的打法不一樣），沒有了才再用一個大廳
  while (out.length > 0 && out.length < 3) {
    if (!s.inFork(true) && !halls.some((h) => s.free(h.s0, h.s1) && s.loss(h.turf) === 0 && s.inHall(h))) break
  }
  if (out.length === 2 && s.rnd(2) >= TWO_P) out.pop()
  s.stretch()
  return out.sort((a, b) => a.s0 - b.s0)
}
