/**
 * 井主（lord.ts）住哪口井：高 WELL_H 公尺以上的井，沒有火山、不是冰洞，離別的王（千眼的地盤、異文的大廳）APART 公尺以上
 * （同一時間只有一個王）。清掉井裡的特殊地形以後，一關一定要有的東西還要在。前 40 關裡有 24 口井，合格的 9 口，全部都放。
 *
 * 先挑「項鍊缺的眼睛」（gem.ts）做得到的井：井前面有一條夠深的死路，可以讓一隻千眼睡在最裡面守著那顆眼睛
 * （guarded，那一關的千眼照這個重新排）。都沒有的話照樣放牠，項鍊是完整的。
 *
 * 跟異文的大廳（den.ts）一樣最後才挑、不用亂數：沒有井主的關卡，藍圖一個字都不變
 */
import { APART, CHASE_GAP, CHASE_OUT, type Lair, MID, placeLairs, WELL_H, without } from './lair'
import { BODY_MID, type Box, boxOf, type LevelPlan } from './plan'

/**
 * 關卡裡有沒有井主。先不放：牠還要調很多（使用者決定的，2026-12-29）。現在只有網址寫 ?lord=、`LORD=1 pnpm frame` 才叫得出來
 * （planLevel 的第三個參數），沒有牠的關卡跟以前一模一樣。調好了把這裡改成 true，說明頁（ui/manual.ts）也要加牠
 */
export const LORD_ON: boolean = false

export interface Well {
  /** 路線上從幾公尺到幾公尺 */
  s0: number
  s1: number
  /** 井的範圍 */
  box: Box
  seed: number
}

/**
 * 放得下的話，回傳多了牠的藍圖（井裡清乾淨）；放不下是 null。原來的 plan 不動。bare：還沒放怪物、還沒清地盤的時候的藍圖；
 * ok：清完以後一關一定要有的東西都還在
 */
export function placeWell(plan: LevelPlan, bare: LevelPlan, ok: (p: LevelPlan) => boolean): LevelPlan | null {
  const cum = [0]
  for (const g of plan.segs) cum.push(cum[cum.length - 1] + Math.hypot(g.bx - g.ax, g.by - g.ay))
  const { den } = plan
  let plain: LevelPlan | null = null
  for (const l of plan.legs) {
    if (l.kind !== 'vast' || l.biome === 'ice') continue
    const box = l.box ?? boxOf(plan.segs.slice(l.seg0, l.seg1))
    if (box.y1 - box.y0 < WELL_H) continue
    const s0 = cum[l.seg0]
    const s1 = cum[l.seg1]
    // 火山噴得到、熱得到的地方碰到井就不行（跟 lair.ts 一樣）：火山是地形的一部分，清不掉
    const hot = plan.volcanoes.some((v) => {
      const r = 14 + 34 * v.s ** 0.6
      return v.x - r < box.x1 && v.x + r > box.x0 && v.floor - 6 < box.y1 && v.top + 6 > box.y0
    })
    const far = (a: number, b: number): boolean => a - s1 >= APART || s0 - b >= APART
    if (hot || (den && !far(den.s0, den.s1))) continue
    const well = { s0, s1, box: { ...box }, seed: plan.seed * 37 + 5 }
    const p = guarded(bare, den, well, ok)
    if (p && ok(p)) return p
    if (plain || !plan.lairs.every((o) => far(o.s0, o.s1))) continue
    const q = { ...plan, ...without(plan, [box]), well }
    if (ok(q)) plain = q
  }
  return plain
}

/** 異文打開的捷徑通到哪裡：離千眼的地盤至少幾公尺（跟 den.ts 的 LAIR_GAP 一樣，前面、後面） */
const EXIT_GAP = [250, 80] as const

/** 千眼重新排過、井前面的死路裡有一隻守著項鍊缺的眼睛（gem.ts）；放不下是 null */
function guarded(bare: LevelPlan, den: LevelPlan['den'], well: Well, ok: (p: LevelPlan) => boolean): LevelPlan | null {
  const cleared = den ? [den.box, well.box] : [well.box]
  // 牠還沒放進去，先當成有（ok 會看有沒有千眼）
  const lairs = placeLairs(bare, den?.leg, { ...well, cleared, fits: (turf) => ok({ ...bare, lairs: [{} as Lair], ...without(bare, cleared.concat(turf)) }) })
  if (lairs.length === 0) return null
  const to = den?.bore.to ?? -1
  if (to >= 0 && lairs.some((o) => to > o.s0 - EXIT_GAP[0] && to < o.s1 + EXIT_GAP[1])) return null
  // 那條死路裡的寶物就是眼睛：打撈箱不放（在千眼的身體底下，拿不到）
  const { x, y } = lairs.find((l) => l.gem)!
  const caches = bare.caches.filter((c) => Math.hypot(c.x - x, c.y - y) > 40)
  return { ...bare, den, lairs, well, caches, ...without(bare, cleared.concat(lairs.flatMap((l) => l.turf))) }
}

/**
 * 井主的項鍊變成的千眼（lord.ts 的 shed）的窩：在井裡的 (x, y)，玩到一半才有，藍圖不動。跟別隻一樣找不到船就游回這裡睡。
 * 水路是井和兩頭各 CHASE_OUT 公尺的路線（一樣追得出去），碰到冰洞、火山、別的王的地盤就停（跟 lair.ts 一樣）
 */
export function wellLair(plan: LevelPlan, well: Well, x: number, y: number): Lair {
  const R = plan.route
  const cum = [0]
  for (let k = 1; k < R.length; k++) cum.push(cum[k - 1] + Math.hypot(R[k].x - R[k - 1].x, R[k].y - R[k - 1].y))
  let lo = Math.max(0, well.s0 - CHASE_OUT)
  let hi = Math.min(cum[cum.length - 1], well.s1 + CHASE_OUT)
  const shut = (a: number, b: number): void => {
    if (b <= well.s0 + 1) lo = Math.max(lo, b)
    if (a >= well.s1 - 1) hi = Math.min(hi, a)
  }
  for (const l of plan.legs) if (l.biome === 'ice' || l.biome === 'volcano') shut(cum[l.seg0], cum[l.seg1])
  for (const o of plan.den ? [...plan.lairs, plan.den] : plan.lairs) shut(o.s0 - CHASE_GAP, o.s1 + CHASE_GAP)
  // 路線上離窩最近的地方：從那裡接過去
  let best = Infinity
  let join = well.s0
  for (let k = 1; k < R.length; k++) {
    if (cum[k] < well.s0 || cum[k - 1] > well.s1) continue
    const ex = R[k].x - R[k - 1].x
    const ey = R[k].y - R[k - 1].y
    const L2 = ex * ex + ey * ey
    const u = L2 > 0 ? Math.max(0, Math.min(1, ((x - R[k - 1].x) * ex + (y - BODY_MID - R[k - 1].y) * ey) / L2)) : 0
    const d = Math.hypot(x - R[k - 1].x - ex * u, y - BODY_MID - R[k - 1].y - ey * u)
    if (d >= best) continue
    best = d
    join = Math.max(well.s0, Math.min(well.s1, cum[k - 1] + u * Math.sqrt(L2)))
  }
  const stops = [lo, ...cum.filter((c) => c > lo + 1 && c < hi - 1 && Math.abs(c - join) > 1), join, hi].sort((a, b) => a - b)
  const nodes = stops.map((s) => {
    let k = 1
    while (k < R.length - 1 && cum[k] < s) k++
    const u = cum[k] > cum[k - 1] ? Math.max(0, Math.min(1, (s - cum[k - 1]) / (cum[k] - cum[k - 1]))) : 0
    return { x: R[k - 1].x + (R[k].x - R[k - 1].x) * u, y: R[k - 1].y + (R[k].y - R[k - 1].y) * u + BODY_MID }
  })
  const links = stops.map((_, k) => [k - 1, k + 1].filter((q) => q >= 0 && q < stops.length))
  const j = stops.indexOf(join)
  const home = nodes.push({ x, y }) - 1
  links.push([j])
  links[j].push(home)
  // 睡著的時候頭朝著路線，身體往另一邊
  const d = Math.hypot(x - nodes[j].x, y - nodes[j].y)
  const nook = d > 1 ? { x: x + ((x - nodes[j].x) * MID) / d, y: y + ((y - nodes[j].y) * MID) / d } : { x: x + MID, y }
  return { x, y, s0: well.s0, s1: well.s1, turf: [], hall: { ...well.box }, seed: well.seed * 3 + 1, nodes, links, home, nook }
}
