/** tests/world.test.ts、world-drive.test.ts 共用的工具 */
import { planLevel } from '../src/core/level/plan'
import { HITBOX, toWorld } from '../src/core/sub'
import { World } from '../src/core/world'

export const run = (w: World, s: number): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) w.step(1 / 60)
}

/** 跑 s 秒，每一步先叫 each（操作、量東西） */
export const runWith = (w: World, s: number, dt: number, each: () => void): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) {
    each()
    w.step(dt)
  }
}

/** 碰撞框（畫面上的姿勢，含俯仰、朝左朝右）離岩石最近多遠；負的 = 陷進岩石 */
export const clearance = (w: World): number => {
  const p = w.pose()
  const at = { x: 0, y: 0 }
  let m = Infinity
  for (const [u, v, r] of HITBOX) {
    toWorld(p, u, v, at)
    m = Math.min(m, w.terrain.sdf(at.x, at.y) - r)
  }
  return m
}

/** 關卡模式、四周都是水（沒有危險）：測轉身用 */
export const openLevel = (): World => {
  const plan = planLevel(1)
  plan.vents = []
  plan.volcanoes = []
  plan.zones = []
  // 帶電的礦石區也拿掉：測試換掉了地形的形狀，岩石的種類還是照第 1 關（剛好在帶電礦石區裡的話一碰到牆就跳電）
  plan.charges = []
  const w = new World(1, 0, plan)
  w.autoPing = false
  w.terrain.sdf = () => 100
  w.terrain.normal = (_x, _y, o) => {
    o.x = 0
    o.y = 1
  }
  w.teleport(0, 0, 1)
  return w
}

/** 用函數當地形（正的是水）：法向量照數值微分算 */
export const mockTerrain = (w: World, sdf: (x: number, y: number) => number): void => {
  w.terrain.sdf = sdf
  w.terrain.normal = (x, y, o) => {
    const e = 0.05
    const gx = sdf(x + e, y) - sdf(x - e, y)
    const gy = sdf(x, y + e) - sdf(x, y - e)
    const n = Math.hypot(gx, gy) || 1
    o.x = gx / n
    o.y = gy / n
  }
}

/** 船身加指揮塔的上下中間（局部座標）：自動駕駛把它對準通道的中線 */
export const BODY_MID = 3.9
