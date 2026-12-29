/**
 * 關卡（core/level/）：產生出來的洞穴一定開得過去、碰撞框跟畫出來的潛水艇一樣大、危險很兇但公平、到了就過關。
 * 「開得過去」分兩層證明：
 *   1. 幾何：整條路線、每一條支線上每一點，碰撞框（朝左朝右、俯仰、上下晃到最大）離岩石都還有空間
 *   2. 實際開：RouteBot 用跟玩家一樣的操作（input.x、input.y、轉身）從起點開到終點，熱泉、火山、海流、濁流、結冰都照常
 * 地形：上下四層的洞穴網路，路線往左、往右、往上、往下都有，終點在哪裡猜不到；每一段環境（地熱、火山、冰層、濁水、洞穴）
 * 連著好幾格；死路真的是死路（從盡頭灌水灌不到別的地方）、層跟層中間有岩石、超大的洞窟、隱藏的窄井、繞一圈的分岔。
 * 危險：噴發的時間、長短、強弱、種類不規則（但一定有安靜的空檔），而且真的會影響開船：推、甩、熄火、結冰、被水沖走、看不到
 *
 * 拆成好幾個檔案（以前全部在 level.test.ts，一個檔案只能一個一個跑，整套測試都在等它）：vitest 一個檔案開一個執行緒，會同時跑。
 * 全部一起跑：pnpm vitest run tests/level/。這裡是共用的工具
 */
import { expect } from 'vitest'
import { planLevel, type LevelPlan, type Seg, type Zone, yOn } from '../../src/core/level/plan'
import { BOB_MAX, HITBOX, PITCH_MAX } from '../../src/core/sub'
import { Chunk } from '../../src/core/terrain'
import { World } from '../../src/core/world'

/** 潛水艇原點在 (x, y)、俯仰 pitch、朝 k（1 右、-1 左，轉身的時候在中間）的時候，碰撞框離岩石最近多遠（負的 = 陷進岩石） */
export function clearance(w: World, x: number, y: number, pitch: number, k = 1): number {
  const c = Math.cos(pitch)
  const s = Math.sin(pitch)
  let m = Infinity
  for (const [u0, v, r] of HITBOX) {
    const u = k * u0
    m = Math.min(m, w.terrain.sdf(x + u * c - v * s, y + u * s + v * c) - r)
  }
  return m
}

/** 一段路上（每 0.5 公尺，朝左朝右、俯仰、上下晃到最大）碰撞框離岩石最近多遠 */
export function segClearance(w: World, s: Seg): number {
  let m = Infinity
  const n = Math.max(1, Math.ceil(Math.hypot(s.bx - s.ax, s.by - s.ay) * 2))
  for (let i = 0; i <= n; i++) {
    const x = s.ax + ((s.bx - s.ax) * i) / n
    const y = s.ay + ((s.by - s.ay) * i) / n
    for (const k of [-1, 1]) {
      for (const pitch of [-PITCH_MAX, 0, PITCH_MAX]) for (const bob of [-BOB_MAX, BOB_MAX]) m = Math.min(m, clearance(w, x, y + bob, pitch, k))
    }
  }
  return m
}

/**
 * 整條路線、每一條支線上，碰撞框離岩石都還有空間。
 * 核心比碰撞框大 CORE_PAD（0.9 公尺）。核心裡面地形的距離不會比「到核心邊緣」近（Shape.clear），
 * 所以沿著路線碰撞框外面一定還有 0.9 公尺左右（雙線性內插差一點點）
 */
export function routeClear(seed: number): void {
  const w = level(seed)
  const p = w.level!.plan
  for (const s of p.segs) expect(segClearance(w, s), `路線 ${s.kind} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`).toBeGreaterThan(0.8)
  for (const sp of p.spurs) {
    for (const s of sp.segs) expect(segClearance(w, s), `支線 ${sp.kind} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`).toBeGreaterThan(0.8)
  }
}

/** 路線在 x、高度在 y0～y1 之間的那一段的高度（好幾層的地方挑對的那一層；沒有就 NaN） */
export function routeYAt(p: LevelPlan, x: number, y0: number, y1: number): number {
  for (const s of p.segs) {
    if (x < Math.min(s.ax, s.bx) || x > Math.max(s.ax, s.bx) || s.ax === s.bx) continue
    const y = yOn(s, x)
    if (y >= y0 && y <= y1) return y
  }
  return NaN
}

/** 關卡（種子 seed）：地形用到的時候才算，算過的留著（見 reuse） */
export const level = (seed: number, coarse = false): World => reuse(seed, planLevel(seed), coarse)

/** 算過的地形塊（種子、簡化的還是完整的、第幾欄、第幾排），最多留 KEEP 塊（一塊 0.4 MB，八個執行緒各一份），舊的先丟 */
const kept = new Map<string, Chunk>()
const KEEP = 600
/**
 * 地形用到的時候才算，算過的留給同一個種子的下一個世界（同一個檔案裡）。
 * World 平常一放好就把四周幾十塊都算好（一塊一、二十毫秒），整套測試開一百多個世界，大半的時間都在算一樣的、用不到的地形。
 * 地形是真的：碰撞、打洞都跟平常一樣（打洞是換成新的一塊，留著的不會被挖到）。
 * plan 一定要是這個種子原本的藍圖：改了岩壁、石頭、房間的要自己 new World（留著的那幾塊會混到別的測試）
 */
export function reuse(seed: number, plan: LevelPlan, coarse = false): World {
  const w = new World(seed, 0, plan, true, coarse)
  w.autoPing = false
  const T = w.terrain
  // 有「別的執行緒」就不會自己先算；它什麼都不做，等用到了才當場算
  T.farm = { room: () => 0, send: () => {} }
  // 畫面、回波、千眼找路會先問「算好了沒」，沒有就跳過（遊戲裡先算好的範圍夠大，碰不到）：這裡一律說好了，問到的當場算，不會漏看岩壁
  T.has = () => true
  const build = T.build.bind(T)
  T.build = (k, j) => {
    const id = `${seed} ${coarse} ${k} ${j}`
    const c = kept.get(id) ?? build(k, j)
    kept.delete(id)
    kept.set(id, c)
    if (kept.size > KEEP) kept.delete(kept.keys().next().value!)
    return new Chunk(k, j, c, c.flat)
  }
  return w
}

export const run = (w: World, s: number, each?: () => void): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) {
    each?.()
    w.step(1 / 30)
  }
}

/** 一直跑到 f() 成立（最多 sec 秒） */
export function until(w: World, sec: number, f: () => boolean, each?: () => void): boolean {
  const end = w.t + sec
  while (w.t < end && !f()) run(w, 1 / 30, each)
  return f()
}

/** 一大片水（沒有岩壁）：整片都是同一個水域 o（測試結冰、海流） */
export function sea(o: Partial<Zone>): World {
  const p = planLevel(1)
  const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog: 0, smoke: 0, ice: 0, top: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0, seed: 1, ...o }
  const plan: LevelPlan = { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [zone], charges: [] }
  const w = new World(1, 0, plan, true)
  w.terrain.sdf = () => 100
  w.autoPing = false
  return w
}
