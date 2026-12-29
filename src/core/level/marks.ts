/**
 * 沿路的信標（中途的紀錄點）、終點的船塢閘門放在哪裡：藍圖整張排好以後最後才挑（不用亂數，地形和危險的位置都不會因為它們而改變）。
 *
 * 信標：以前只有終點一座，現在終點換成閘門（home.ts），信標沿路放（使用者要求的：樣子一樣）。開進它的圈就記下來，
 *   重新整理、網頁被手機收掉以後從那裡接著開（world.ts 的 snapshot、platform/save.ts）。大約每 MARK_EVERY 公尺一座：
 *   一關十幾分鐘，最多重開三四分鐘。
 *   放在水平的通道裡（底下就是地板，桿子插得住）；千眼的地盤不放。盡量挑安靜的地方（接著開的時候才不會一開始就手忙腳亂）：
 *   火山和熱泉推得到的地方、冰洞、海流、帶電的礦石……各算繞了多遠（PENALTY），跟離想放的位置多遠加起來挑最少的。
 *   一定要完全沒有危險的話，六十關有一半一座都放不下
 * 終點附近沒有特殊地形（goalAlone，使用者要求的：基地不會蓋在大火山旁邊）
 * 閘門：終點的房間往裡面多挖一點才放得下；照真的地板決定門檻多高（岩壁有起伏，藍圖上的地板會差好幾公尺）
 */
import { CaveShape } from './cave'
import { without } from './lair'
import { BODY_MID, type Box, boxOf, ED, EL, ER, EU, iceAreas, leave, type Leg, type LevelPlan, type Room, routeLength, throwBoxes, type Volcano } from './plan'

export interface Mark {
  /** 圈的中心（潛水艇的原點開到這裡；接著開也是從這裡）；燈在圈的正中間（往上 BODY_MID） */
  x: number
  y: number
  /** 桿子插在多高的地板 */
  floor: number
  /** 路線上第幾公尺 */
  s: number
}

/** 大約每幾公尺一座；離起點、終點、別的信標（直線）至少幾公尺：同時只會看到一座 */
const MARK_EVERY = 1000
/** 一關至少幾座（異文的大廳裡不放：佔掉太多的話那一關就沒有牠，plan.ts 的 finish） */
export const MARK_MIN = 2
const MARK_APART = 220
/** 圈底下幾公尺以內要有地板：再深就是豎井、大洞窟，桿子太長 */
const MARK_DEEP = 24
/** 離危險的水域、礦石、斷崖幾公尺以內算在裡面；離千眼的地盤、異文的大廳幾公尺（路線上） */
const MARK_CLEAR = 22
/** 放在危險的地方，等於多離想放的位置幾公尺：火山、熱泉噴得到；冰洞；濃煙、濁流、帶電的礦石、斷崖；海流、冷水 */
const PENALTY = { THROW: 320, ICE: 200, HARSH: 240, FLOW: 90 }
const LAIR_CLEAR = 60
const DEN_CLEAR = 20

/** 閘門（home.ts 的尺寸 × 幾倍，從大的試起；使用者要兩倍大）、門檻離地板多高、門的中間離終點多遠（公尺，照順序試；更裡面的最後才試，開進去要比較久） */
const HOME_SIZE = [2, 1.75, 1.5, 1.25, 1]
const HOME_UP = 1.4
const HOME_FAR = [46, 42, 38, 34, 30, 26, 22, 50, 54, 58, 62, 66, 70]
/** 門佔的範圍（home.ts 的尺寸）：[前面、裡面、多高]。放不下整個的話，門框的邊邊埋進岩石一點（門洞、一圈燈號都還看得到） */
const HOME_BOX = [[16.5, 15, 27.5], [13, 13, 23], [11.5, 11.5, 19]] as const

/** 沿著欄 x 從 y 往下找地板（最多找 deep 公尺；一開始就在岩石裡、找不到是 NaN） */
function floorAt(cave: CaveShape, x: number, y: number, deep: number): number {
  if (cave.column(x) || cave.rock(x, y)) return NaN
  for (let d = 0; d <= deep; d += 0.25) if (cave.rock(x, y - d)) return y - d
  return NaN
}

/** 門那一邊幾公尺、上下幾公尺以內也要清乾淨（閘門最遠放在 70 公尺，兩倍大的五十幾公尺高） */
const CALM_IN = 110
const CALM_UP = 62
/** 火山的煙、噴發柱（VOLC_R0 + VOLC_R1 × 大小^0.6 公尺）離終點、閘門至少再遠幾公尺：半個畫面多一點，在門口看不到 */
const VOLC_R0 = 14
const VOLC_R1 = 34
const VOLC_FAR = 60

/**
 * 終點附近不放特殊地形（使用者要求的，跟千眼的地盤一樣）：最後那一格路線、閘門的四周、從那裡岔出去的支線，
 * 冰、濁水、熱泉、冷泉、礦石、斷崖、海流都清掉，變成普通的洞穴；看得到的火山整群拿掉，挖給它的盆地也填回去。
 * 路線不變。要最先做：後面的整理（石頭接到岩壁上、熱傳到哪裡、門放在哪裡）都照清完的算
 */
export function goalAlone(plan: LevelPlan): void {
  const { goal, home, legs } = plan
  const last = legs[legs.length - 1]
  const far = goal.x + home.dir * CALM_IN
  const turf: Box[] = [
    boxOf(plan.segs.slice(last.seg0, last.seg1)),
    { x0: Math.min(goal.x, far), x1: Math.max(goal.x, far), y0: goal.y - ED - 12, y1: goal.y + CALM_UP },
  ]
  const from = plan.route.slice(last.seg0 + 1)
  for (const { segs } of plan.spurs) {
    if (segs.length > 0 && from.some((p) => Math.hypot(p.x - segs[0].ax, p.y - segs[0].ay) < 1.5)) turf.push(...segs.map((g) => boxOf([g])))
  }

  // 火山：同一群的共用一個時鐘，要拿就整群一起拿
  const gate = goal.x + home.dir * 50
  const near = (v: Volcano): boolean => {
    const dx = Math.max(Math.min(goal.x, gate) - v.x, 0, v.x - Math.max(goal.x, gate))
    return Math.hypot(dx, v.y - goal.y) < VOLC_FAR + VOLC_R0 + VOLC_R1 * v.s ** 0.6
  }
  const of = (v: Volcano): Leg => legOf(plan, v)
  const gone = new Set(plan.volcanoes.filter((v) => near(v) || of(v) === last).map((v) => v.clock))
  const dead = plan.volcanoes.filter((v) => gone.has(v.clock))
  const quiet = new Set(dead.map(of))
  plan.volcanoes = plan.volcanoes.filter((v) => !gone.has(v.clock))
  for (const v of plan.volcanoes) quiet.delete(of(v))
  quiet.add(last)
  for (const l of quiet) {
    // 沒有火山了：盆地填回去（超大洞窟本來就是一個大洞，留著），煙、火山的岩壁也不要
    if (l.biome === 'volcano') {
      turf.push(l.box ?? boxOf(plan.segs.slice(l.seg0, l.seg1)))
      if (!l.box) plan.rooms = plan.rooms.filter((r) => !dead.some((v) => of(v) === l && v.x > r.x0 && v.x < r.x1 && Math.abs(v.floor - 1 - r.y0) < 0.5))
    }
    if (l === last || l.biome === 'volcano') l.biome = 'cave'
    if (l.act === 'volcano' || l.act === 'ice') l.act = 'cavern'
  }

  const touch = (b: Box, gx: number, gy: number): boolean => turf.some((c) => b.x0 < c.x1 + gx && b.x1 > c.x0 - gx && b.y0 < c.y1 + gy && b.y1 > c.y0 - gy)
  // 水域的邊上左右 15、上下 10 公尺慢慢變；隔壁伸進來的退到外面，退不了的（就在這裡面的）拿掉。岩壁的樣子也一起退
  plan.zones = plan.zones.filter((z) => !touch(z, 15, 10) || leave(z, turf, 15, 10, 20, 12))
  Object.assign(plan, without(plan, turf))
  plan.vents = plan.vents.filter((v) => v.dir > 0 || !touch({ x0: v.x, x1: v.x, y0: Math.min(v.y, v.floor), y1: Math.max(v.y, v.floor) }, 6, 6))
  for (const o of [...plan.spikes.filter((q) => touch({ x0: q.x, x1: q.x, y0: q.tip, y1: q.tip }, 0, 6)), ...plan.blobs.filter((q) => touch({ x0: q.x, x1: q.x, y0: q.y, y1: q.y }, 0, 6))]) o.ice = false
}

/** 火山 v 在哪一格路線：離它最近、而且在山腳上面的那一格火山 */
function legOf(plan: LevelPlan, v: Volcano): Leg {
  let best = Infinity
  let out = plan.legs[plan.legs.length - 1]
  for (const l of plan.legs) {
    if (l.biome !== 'volcano') continue
    const b = l.box ?? boxOf(plan.segs.slice(l.seg0, l.seg1))
    if (b.y1 < v.floor) continue
    const d = Math.hypot(Math.max(b.x0 - v.x, 0, v.x - b.x1), Math.max(b.y0 - v.y, 0, v.y - b.y1))
    if (d < best) {
      best = d
      out = l
    }
  }
  return out
}

/**
 * 終點的房間裡面再挖一間高的，放閘門。隔壁、上面就是別的洞的話放小一點的：不要打通，多一條捷徑
 * （六十關裡大約五十幾關放得下最大的；其他的多半貼著地圖的邊）。要在石頭接到岩壁上（settle.ts）以前做
 */
export function digHome(plan: LevelPlan): void {
  const { goal, home } = plan
  const d = home.dir
  const y0 = goal.y - ED - 7
  const room = plan.rooms.find((r) => r.y0 === y0 && goal.x > r.x0 && goal.x < r.x1)
  if (!room) return
  const cave = new CaveShape(plan)
  const wall = d > 0 ? room.x1 : room.x0
  // 本來就有一條路從終點的房間穿出去：同樣高度的洞本來就通，不算打通
  let through = false
  for (let y = room.y0; y < room.y1; y += 2) if (!cave.column(wall + d * 6) && cave.depth(wall + d * 6, y) < 0) through = true

  /** 大廳 b 會不會挖到死路（死路常常就從終點往上、往下岔出去，終點正上方那一段下面不檢查，要另外看） */
  const breaks = (b: Box): boolean =>
    plan.spurs.some((sp) => (sp.kind === 'dead' || sp.kind === 'decoy') && sp.segs.some((q) => {
      const n = Math.ceil(Math.hypot(q.bx - q.ax, q.by - q.ay) / 2) + 1
      for (let k = 0; k <= n; k++) {
        const x = q.ax + ((q.bx - q.ax) * k) / n
        const y = q.ay + ((q.by - q.ay) * k) / n
        // 還在終點的房間裡：本來就通
        if (y > room.y0 && y < room.y1 && (x - wall) * d < 0) continue
        const w = Math.max(EL, ER) + q.padX + 7
        if (x > b.x0 - w && x < b.x1 + w && y > b.y0 - EU - q.padY - 6 && y < b.y1 + ED + q.padY + 6) return true
      }
      return false
    }))
  const hallOf = (s: number, far: number, box: readonly [number, number, number]): Room => {
    const a = goal.x + d * (far - box[0] * s - 2)
    const b = goal.x + d * (far + box[1] * s + 2)
    return { x0: Math.min(a, b), x1: Math.max(a, b), y0, y1: y0 + HOME_UP + box[2] * s + 2, r: 4, rough: 0 }
  }
  const fits = (s: number, far: number, box: readonly [number, number, number]): boolean => {
    if (breaks(hallOf(s, far, box))) return false
    const top = y0 + HOME_UP + box[2] * s + 2
    for (let u = -box[0] * s - 2; u <= box[1] * s + 9; u += 3) {
      const x = goal.x + d * (far + u)
      // 終點正上方、正下方是開過來的路
      if ((x - goal.x) * d < 20) continue
      if (cave.column(x)) {
        if (u <= box[1] * s + 2) return false
        continue
      }
      const old = (x - wall) * d < 5
      for (let y = old ? y0 - 3 : y0 - 8; y <= top + 8; y += 3) {
        if ((old || through) && y < room.y1 + 5 && y > (old ? -Infinity : y0 - 5)) continue
        if (cave.depth(x, y) < 0) return false
      }
    }
    return true
  }
  for (const s of HOME_SIZE) {
    for (const box of HOME_BOX) {
      for (const far of HOME_FAR) {
        if (!fits(s, far, box)) continue
        home.x = goal.x + d * far
        home.s = s
        const hall = hallOf(s, far, box)
        plan.rooms.push(hall)
        clear(plan, hall)
        return
      }
    }
  }
  // 都放不下（很少）：就放在原來的房間裡，不挖
  home.x = goal.x + d * (ER + 5)
}

/** 門前面不要有石柱、大石頭（原來的通道留下來的，會擋住半扇門）、熱泉；故意浮著的大岩塊也不要 */
function clear(plan: LevelPlan, b: Box): void {
  plan.spikes = plan.spikes.filter((s) => s.x + s.w < b.x0 || s.x - s.w > b.x1 || Math.max(s.base, s.tip) < b.y0 - 3 || Math.min(s.base, s.tip) > b.y1 + 3)
  plan.blobs = plan.blobs.filter((o) => o.x + o.rx < b.x0 || o.x - o.rx > b.x1 || o.y + o.ry < b.y0 || o.y - o.ry > b.y1)
  plan.vents = plan.vents.filter((v) => !inBox(b, v.x, v.y, 0))
}

/** 閘門的門檻多高：底下最高的那塊地板再往上 HOME_UP 公尺（地基很深，插進低的地方；render 的時候岩石會蓋住） */
export function settleHome(plan: LevelPlan): void {
  const { goal, home } = plan
  const cave = new CaveShape(plan)
  let top = -Infinity
  // 只量門洞底下：門框的邊邊會埋進旁邊的岩壁，量到那裡的話整扇門會被墊高
  for (let u = -10 * home.s; u <= 10 * home.s; u += 2) {
    const f = floorAt(cave, home.x + u, goal.y - 4, 20)
    if (f > top) top = f
  }
  home.y = (top > -Infinity ? top : goal.y - ED - 7) + HOME_UP
}

const inBox = (b: Box, x: number, y: number, r: number): boolean => x > b.x0 - r && x < b.x1 + r && y > b.y0 - r && y < b.y1 + r

export function placeMarks(plan: LevelPlan): Mark[] {
  const L = routeLength(plan)
  const n = Math.round(L / MARK_EVERY) - 1
  if (n <= 0) return []
  const cave = new CaveShape(plan)
  const thrown = throwBoxes(plan)
  const ice = iceAreas(plan)
  const harsh: Box[] = [...plan.charges, ...plan.cliffs.map((c) => ({ x0: c.x0, x1: c.x1, y0: c.yb, y1: c.yt })), ...plan.zones.filter((z) => z.surge > 0 || z.smoke > 0)]
  const flow: Box[] = plan.zones.filter((z) => z.cold > 0 || Math.hypot(z.fx, z.fy) > 0.8)
  const lairs = plan.lairs
  const { start, goal } = plan
  const out: Mark[] = []

  /** 路線上 s 公尺的地方放不放得下一座（放不下、扣分到 low 以上是 null）。先算扣分再量地板：量地板貴得多，大多用不到 */
  const at = (s: number, low: number): Mark | null => {
    let left = s
    let k = 1
    const r = plan.route
    for (; k < r.length - 1; k++) {
      const d = Math.hypot(r[k].x - r[k - 1].x, r[k].y - r[k - 1].y)
      if (left <= d) break
      left -= d
    }
    const a = r[k - 1]
    const b = r[k]
    const d = Math.hypot(b.x - a.x, b.y - a.y)
    // 斜的、直的那一段不放（桿子插在旁邊的坡上，圈有一半在岩石裡）
    if (d < 1 || Math.abs(b.y - a.y) > 0.6 * Math.abs(b.x - a.x)) return null
    const x = a.x + ((b.x - a.x) * left) / d
    const y = a.y + ((b.y - a.y) * left) / d
    const far = (p: { x: number; y: number }): boolean => Math.hypot(p.x - x, p.y - y) > MARK_APART
    if (!far(start) || !far(goal) || !out.every(far)) return null
    if (lairs.some((l) => s > l.s0 - LAIR_CLEAR && s < l.s1 + LAIR_CLEAR)) return null
    if (lairs.some((l) => l.turf.some((c) => inBox(c, x, y, 0)))) return null
    // 異文的大廳裡也不放：接著開的時候牠還抓著船
    if (plan.den && s > plan.den.s0 - DEN_CLEAR && s < plan.den.s1 + DEN_CLEAR) return null
    if (cost(x, y) >= low) return null
    const floor = floorAt(cave, x, y + BODY_MID, MARK_DEEP)
    return Number.isNaN(floor) ? null : { x, y, floor, s }
  }

  const cost = (x: number, y: number): number => {
    const hit = (bs: readonly Box[]): boolean => bs.some((c) => inBox(c, x, y + BODY_MID, MARK_CLEAR))
    return (hit(thrown) ? PENALTY.THROW : 0) + (hit(ice) ? PENALTY.ICE : 0) + (hit(harsh) ? PENALTY.HARSH : 0) + (hit(flow) ? PENALTY.FLOW : 0)
  }
  const step = L / (n + 1)
  for (let k = 1; k <= n; k++) {
    let best: Mark | null = null
    let low = Infinity
    // 從想放的地方往前、往後找；離那裡的距離已經比最好的還貴就不用找了
    for (let u = 0; u < 0.45 * step && u < low; u += 6) {
      for (const s of [k * step - u, k * step + u]) {
        const m = at(s, low - u)
        if (!m) continue
        low = u + cost(m.x, m.y)
        best = m
      }
    }
    if (best) out.push(best)
  }
  return out.sort((a, b) => a.s - b.s)
}
