/**
 * 關卡玩到一半的進度：開進沿路的信標（marks.ts）那一刻記下來，之後從那裡接著開（存在哪裡是 platform/save.ts 的事）。
 *
 * 只記「再開一次不能還原的」：開到哪一座信標、花了多久、損傷、撿到什麼、壞過幾次（過關的成績要算）、被千眼撞了幾次、幫異文幫到哪裡。
 * 地形、熱泉和火山什麼時候噴都是種子和時間算出來的，時間接上了就一樣。
 * 正在修的故障、進水、船溫、電壓不記：接著開的時候船是停好的，不要一打開就在搶修
 */
import type { World } from '../world'
import { BITES } from './eyes'
import { GOAL_R } from './plan'
import type { LordSave } from './lord'
import type { YiwenSave } from './yiwen'

export interface Progress {
  /** 第幾座信標、它在哪裡（新版本的地形可能不一樣：對不起來就不能用） */
  k: number
  x: number
  y: number
  /** 世界時間（秒） */
  t: number
  dent: number
  belly: number
  wear: number
  /** 打撈箱：撿走的、發現的（第幾箱）、船上的鋼板 */
  taken: number[]
  found: number[]
  plates: number
  /** 故障：總共幾次、修好幾次、每一種幾次；斷電、停機、被噴穿、被咬壞、過載各幾次 */
  total: number
  repaired: number
  seen: number[]
  blackouts: number
  shutdowns: number
  wrecks: number
  mauls: number
  shocks: number
  /** 每一隻千眼撞了幾次（加起來算；正要處決的時候存的，接著開最多還剩一次機會） */
  bites: number[]
  /** 處決過船、吃飽了的千眼（第幾隻；舊的存檔沒有這一項） */
  full?: number[]
  /** 被異文消滅的千眼（第幾隻；舊的存檔沒有這一項） */
  dead?: number[]
  /** 異文（這一關沒有、舊的存檔沒有這一項） */
  yiwen?: YiwenSave
  /** 井主：san、撞過牠幾次、解過夢了沒、項鍊缺的眼睛在哪裡（這一關沒有、舊的存檔沒有這一項；夢沒有醒的不記，接著開就醒了） */
  lord?: LordSave
  light: boolean
  autoPing: boolean
}

/** 損傷最多接著開到這樣：滿了的話一打開就破洞 */
const HURT_MAX = 0.9

/** 現在的進度（還沒開進任何一座信標是 null） */
export function snapshot(w: World): Progress | null {
  const lv = w.level
  if (!lv || lv.mark < 0) return null
  const m = lv.plan.marks[lv.mark]
  const { items } = lv.salvage
  const idx = (f: (i: number) => boolean): number[] => items.map((_, i) => i).filter(f)
  return {
    k: lv.mark, x: m.x, y: m.y, t: w.t,
    dent: w.dent, belly: w.belly, wear: w.propWear,
    taken: idx((i) => items[i].taken), found: idx((i) => items[i].found), plates: lv.salvage.plates,
    total: w.faults.total, repaired: w.faults.repaired, seen: [...w.faults.seen],
    blackouts: w.blackouts, shutdowns: w.shutdowns, wrecks: w.wrecks, mauls: w.mauls, shocks: w.shocks,
    bites: lv.eyes.map((e) => e.bites), full: lv.eyes.map((_, i) => i).filter((i) => lv.eyes[i].sated),
    dead: lv.eyes.map((_, i) => i).filter((i) => lv.eyes[i].dead), ...(lv.yiwen ? { yiwen: lv.yiwen.save() } : {}),
    ...(lv.lord ? { lord: lv.lord.save() } : {}), light: w.sub.light, autoPing: w.autoPing,
  }
}

/** 剛建好的世界 w 從 p 接著開；地形對不起來的話不動它，回傳 false */
export function resume(w: World, p: Progress): boolean {
  const lv = w.level
  const m = lv?.plan.marks[p.k]
  if (!lv || !m || Math.hypot(m.x - p.x, m.y - p.y) > GOAL_R) return false
  // 井主放進關卡以前存的：有千眼的小孩的關卡，千眼換了地方住、少一個打撈箱，第幾隻、第幾箱都對不起來
  if (lv.lord?.gem && !p.lord) return false
  w.teleport(m.x, m.y, lv.faceAt(m.s), true)
  w.t = p.t
  w.nextPing = p.t + 0.8
  lv.mark = p.k
  w.dent = Math.min(HURT_MAX, p.dent)
  w.belly = Math.min(HURT_MAX, p.belly)
  w.propWear = Math.min(HURT_MAX, p.wear)
  const S = lv.salvage
  for (const i of p.found) if (S.items[i]) S.items[i].found = true
  for (const i of p.taken) {
    if (!S.items[i] || S.items[i].taken) continue
    S.items[i].taken = S.items[i].out = true
    if (!S.items[i].bonus) S.taken++
  }
  S.plates = p.plates
  w.faults.total = p.total
  w.faults.repaired = p.repaired
  p.seen.forEach((n, i) => {
    if (i < w.faults.seen.length) w.faults.seen[i] = n
  })
  w.blackouts = p.blackouts
  w.shutdowns = p.shutdowns
  w.wrecks = p.wrecks
  w.mauls = p.mauls
  w.shocks = p.shocks
  if (p.lord) lv.lord?.load(p.lord)
  let left = BITES - 1
  p.bites.forEach((n, i) => {
    if (lv.eyes[i]) left -= lv.eyes[i].bites = Math.max(0, Math.min(left, n))
  })
  for (const i of p.full ?? []) if (lv.eyes[i]) lv.eyes[i].sated = true
  for (const i of p.dead ?? []) lv.eyes[i]?.bury()
  if (p.yiwen) lv.yiwen?.load(w, p.yiwen)
  w.sub.light = p.light
  w.autoPing = p.autoPing
  return true
}
