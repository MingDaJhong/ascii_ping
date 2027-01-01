/**
 * 井主（lord.ts）住哪口井：高 WELL_H 公尺以上的井，沒有火山、不是冰洞，離別的王（千眼的地盤、異文的大廳）APART 公尺以上
 * （同一時間只有一個王）。清掉井裡的特殊地形以後，一關一定要有的東西還要在。前 40 關裡有 24 口井，合格的 9 口，全部都放。
 *
 * 先挑「項鍊缺的眼睛」（千眼的小孩，gem.ts）做得到的井：井前面有一條夠深的死路，可以讓一隻千眼睡在最裡面守著牠的小孩
 * （guarded，那一關的千眼照這個重新排）。都沒有的話照樣放牠，項鍊是完整的。
 *
 * 跟異文的大廳（den.ts）一樣最後才挑、不用亂數：沒有井主的關卡，藍圖一個字都不變
 */
import { LAIR_GAP } from './den'
import { APART, type Lair, placeLairs, WELL_H, without } from './lair'
import type { Box, LevelPlan } from './plan'
import { hits, hotBoxes, legBox, Track } from './track'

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
  const { cum } = new Track(plan)
  const hot = hotBoxes(plan)
  const { den } = plan
  let plain: LevelPlan | null = null
  for (const l of plan.legs) {
    if (l.kind !== 'vast' || l.biome === 'ice') continue
    const box = legBox(plan, l)
    if (box.y1 - box.y0 < WELL_H) continue
    const s0 = cum[l.seg0]
    const s1 = cum[l.seg1]
    const far = (a: number, b: number): boolean => a - s1 >= APART || s0 - b >= APART
    if (hot.some((h) => hits(h, box)) || (den && !far(den.s0, den.s1))) continue
    const well = { s0, s1, box: { ...box }, seed: plan.seed * 37 + 5 }
    const p = guarded(bare, den, well, ok)
    if (p && ok(p)) return p
    if (plain || !plan.lairs.every((o) => far(o.s0, o.s1))) continue
    const q = { ...plan, ...without(plan, [box]), well }
    if (ok(q)) plain = q
  }
  return plain
}

/** 千眼重新排過、井前面的死路裡有一隻守著牠的小孩（gem.ts）；放不下是 null */
function guarded(bare: LevelPlan, den: LevelPlan['den'], well: Well, ok: (p: LevelPlan) => boolean): LevelPlan | null {
  const cleared = den ? [den.box, well.box] : [well.box]
  // 牠還沒放進去，先當成有（ok 會看有沒有千眼）
  const lairs = placeLairs(bare, den?.leg, { ...well, cleared, fits: (turf) => ok({ ...bare, lairs: [{} as Lair], ...without(bare, cleared.concat(turf)) }) })
  if (lairs.length === 0) return null
  // 異文打開的捷徑通到哪裡：一樣要離千眼的地盤夠遠
  const to = den?.bore.to ?? -1
  if (to >= 0 && lairs.some((o) => to > o.s0 - LAIR_GAP[0] && to < o.s1 + LAIR_GAP[1])) return null
  // 那條死路裡的寶物就是小孩：打撈箱不放（在千眼的身體底下，拿不到）
  const { x, y, gem } = lairs.find((l) => l.gem)!
  const caches = bare.caches.filter((c) => Math.hypot(c.x - x, c.y - y) > 40)
  return { ...bare, den, lairs, well, caches, lumes: bare.lumes.concat(gem!.glow), ...without(bare, cleared.concat(lairs.flatMap((l) => l.turf))) }
}
