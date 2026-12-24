/**
 * 關卡（core/level/）：產生出來的洞穴一定開得過去、碰撞框跟畫出來的潛水艇一樣大、危險很兇但公平、到了就過關。
 * 「開得過去」分兩層證明：
 *   1. 幾何：整條路線、每一條支線上每一點，碰撞框（朝左朝右、俯仰、上下晃到最大）離岩石都還有空間
 *   2. 實際開：RouteBot 用跟玩家一樣的操作（input.x、input.y、轉身）從起點開到終點，熱泉、火山、海流、濁流、結冰都照常
 * 地形：上下四層的洞穴網路，路線往左、往右、往上、往下都有，終點在哪裡猜不到；每一段環境（地熱、火山、冰層、濁水、洞穴）
 * 連著好幾格；死路真的是死路（從盡頭灌水灌不到別的地方）、層跟層中間有岩石、超大的洞窟、隱藏的窄井、繞一圈的分岔。
 * 危險：噴發的時間、長短、強弱、種類不規則（但一定有安靜的空檔），而且真的會影響開船：推、甩、熄火、結冰、被水沖走、看不到
 */
import { describe, expect, it } from 'vitest'
import { FAULT, NFAULT } from '../src/core/fault'
import { hullSpin, U_G } from '../src/core/hydro'
import { OBJ } from '../src/core/field'
import { MAT } from '../src/core/grid'
import { RouteBot } from '../src/core/level/level'
import {
  ACOUSTIC, bombAt, BOMBS, BURST, CLIFF_ACC, CLIFF_KEEP, DOUBLE, ventVmax, envCell, EnvFrame, frameEnv, hazardAt, LONG, newHaz, newVentNow, newVolcNow, QUIET_C, QUIET_V,
  quietOf, surgeNow, TREMOR,
  ventNow, volcNow, type EnvCell, type SurgeNow,
} from '../src/core/level/env'
import {
  BODY_MID, bandOf, BUSY_FLOW, BUSY_FOG, type Charge, CHATTER, CHG_EDGE, CHG_MAX_EACH, type Cliff, CLIFF_MAX, CLIFF_W0, CLIFF_W1, ED, EL, ER, EU, GEYSER, GOAL_R, iceAreas, LAYERS, LEVEL_1, type Ore, ORE_EDGE,
  planLevel, PULSE, routeLength, STYLE, SUPER, TRAIN_SEED, TRAINING, type LevelPlan, type Seg, type Spur, type Vent, type Volcano, type Zone, yOn,
} from '../src/core/level/plan'
import { CaveShape } from '../src/core/level/cave'
import { chgNear, CHG_HULL, CHG_HULL_R, CHG_NEAR, LUME_LIT, lumeK, PL_R, Renderer } from '../src/core/render'
import { ORE_ECHO, RANGE, SPEED } from '../src/core/sonar'
import { CHUNK, CHUNK_M, ROWS, STRIDE, TMAT } from '../src/core/terrain'
import { BOB_MAX, HITBOX, PITCH_MAX, SubSprite, type SubPose } from '../src/core/sub'
import { AFTER_T, DARK_IN, DARK_OUT, GRACE, GRACE_MAX, HULL_LOSS, ICE_LOSS, RESTART, SHAKE_EVERY, SHUT_T, STALL_K, World } from '../src/core/world'

/** 潛水艇原點在 (x, y)、俯仰 pitch、朝 k（1 右、-1 左，轉身的時候在中間）的時候，碰撞框離岩石最近多遠（負的 = 陷進岩石） */
function clearance(w: World, x: number, y: number, pitch: number, k = 1): number {
  const c = Math.cos(pitch)
  const s = Math.sin(pitch)
  let m = Infinity
  for (const [u0, v, r] of HITBOX) {
    const u = k * u0
    m = Math.min(m, w.terrain.sdf(x + u * c - v * s, y + u * s + v * c) - r)
  }
  return m
}

const now = (w: World): number => {
  // 碰撞用的姿勢（畫面上的船被推斜的時候，碰撞一樣照平的）
  const p = w.hitPose()
  return clearance(w, p.x, p.y, p.pitch, p.k)
}

/** 一段路上（每 0.5 公尺，朝左朝右、俯仰、上下晃到最大）碰撞框離岩石最近多遠 */
function segClearance(w: World, s: Seg): number {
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

/** 路線在 x、高度在 y0～y1 之間的那一段的高度（好幾層的地方挑對的那一層；沒有就 NaN） */
function routeYAt(p: LevelPlan, x: number, y0: number, y1: number): number {
  for (const s of p.segs) {
    if (x < Math.min(s.ax, s.bx) || x > Math.max(s.ax, s.bx) || s.ax === s.bx) continue
    const y = yOn(s, x)
    if (y >= y0 && y <= y1) return y
  }
  return NaN
}

const level = (seed: number, coarse = false): World => {
  const w = new World(seed, 0, planLevel(seed), false, coarse)
  w.autoPing = false
  return w
}

/**
 * 沿著路線，岩壁旁邊（距離 2 公尺以內）左右相鄰兩格的距離最多差多少。密度在某一欄跳一下的話距離會跳 6～13 公尺，
 * 像一道看不見的薄牆；密度本身是連續的、只是有摺痕的地方（「密度 / 斜率」估得不準）最多跳 3 公尺多
 */
function worstJump(w: World): number {
  const L = w.level!
  const p = { x: 0, y: 0 }
  let worst = 0
  for (let s = 0; s < L.length; s += 6) {
    L.pointAt(s, p)
    if (s % 300 < 6) w.teleport(p.x, p.y)
    const x0 = Math.round(p.x / 0.25) * 0.25 + 0.125
    for (let dx = -3; dx <= 3; dx += 0.25) {
      for (let y = p.y - 10; y <= p.y + 18; y += 1) {
        const a = w.terrain.sdf(x0 + dx, y)
        const b = w.terrain.sdf(x0 + dx + 0.25, y)
        if (Math.min(a, b) < 2) worst = Math.max(worst, Math.abs(a - b))
      }
    }
  }
  return worst
}

/** 三關照路線開下來每一種故障遇過幾次（照路線開的測試累計） */
const seenFaults = new Array<number>(NFAULT).fill(0)

const run = (w: World, s: number, each?: () => void): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) {
    each?.()
    w.step(1 / 30)
  }
}

/** 一大片水（沒有岩壁）：整片都是同一個水域 o（測試結冰、海流） */
function sea(o: Partial<Zone>): World {
  const p = planLevel(1)
  const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog: 0, smoke: 0, ice: 0, top: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0, seed: 1, ...o }
  const plan: LevelPlan = { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [zone], charges: [] }
  const w = new World(1, 0, plan)
  w.terrain.sdf = () => 100
  w.autoPing = false
  return w
}

/** (x, y) 在不在冰的路段裡 */
const inIce = (p: LevelPlan, x: number, y: number): boolean => iceAreas(p).some((c) => x > c.x0 && x < c.x1 && y > c.y0 && y < c.y1)

/** 往左（d = -1）、往右（d = 1）走的路總共多長 */
function along(p: LevelPlan, d: number): number {
  let m = 0
  for (let k = 1; k < p.route.length; k++) m += Math.max(0, d * (p.route[k].x - p.route[k - 1].x))
  return m
}

/**
 * 死路是不是死的：岔出去的地方（接上去的那幾段路線的看得到的洞穴，再往外 8 公尺）堵起來，從盡頭沿著海水（每 1.5 公尺一格）
 * 往外灌，灌不到路線的其他地方、也灌不出支線旁邊 60 公尺的範圍
 */
function sealed(w: World, plan: LevelPlan, sp: Spur): boolean {
  const G = 1.5
  const ax = sp.segs[0].ax
  const ay = sp.segs[0].ay
  const inEnv = (s: Seg, x: number, y: number, m: number): boolean => {
    const x0 = Math.min(s.ax, s.bx) - EL - s.padX - m
    const x1 = Math.max(s.ax, s.bx) + ER + s.padX + m
    if (x < x0 || x > x1) return false
    // 斜的一段：照 x 算那裡的中心高度
    const dx = s.bx - s.ax
    const t = Math.abs(dx) < 1e-6 ? 0.5 : Math.max(0, Math.min(1, (x - s.ax) / dx))
    const cy = s.ay + (s.by - s.ay) * t
    const lo = Math.abs(dx) < 1e-6 ? Math.min(s.ay, s.by) : cy
    const hi = Math.abs(dx) < 1e-6 ? Math.max(s.ay, s.by) : cy
    return y > lo - ED - s.padY - m && y < hi + EU + s.padY + m
  }
  const own = plan.segs.filter((s) => inEnv(s, ax, ay, 2))
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (const s of sp.segs) {
    x0 = Math.min(x0, s.ax, s.bx)
    x1 = Math.max(x1, s.ax, s.bx)
    y0 = Math.min(y0, s.ay, s.by)
    y1 = Math.max(y1, s.ay, s.by)
  }
  x0 -= 60
  x1 += 60
  y0 -= 60
  y1 += 60
  const W = Math.ceil((x1 - x0) / G)
  const H = Math.ceil((y1 - y0) / G)
  const cx = (i: number): number => x0 + (i + 0.5) * G
  const cy = (j: number): number => y0 + (j + 0.5) * G
  const ok = new Int8Array(W * H).fill(-1)
  const open = (i: number, j: number): boolean => {
    const q = j * W + i
    if (ok[q] < 0) {
      const x = cx(i)
      const y = cy(j)
      ok[q] = !own.some((s) => inEnv(s, x, y, 8)) && w.terrain.sdf(x, y) > 0.8 ? 1 : 0
    }
    return ok[q] === 1
  }
  // 路線上其他的點（不在堵起來的地方）
  const target = new Uint8Array(W * H)
  for (let k = 1; k < plan.route.length; k++) {
    const a = plan.route[k - 1]
    const b = plan.route[k]
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2)
    for (let m = 0; m <= n; m++) {
      const x = a.x + ((b.x - a.x) * m) / n
      const y = a.y + BODY_MID + ((b.y - a.y) * m) / n
      const i = Math.floor((x - x0) / G)
      const j = Math.floor((y - y0) / G)
      if (i >= 0 && j >= 0 && i < W && j < H) target[j * W + i] = 1
    }
  }
  const i0 = Math.floor((sp.end.x - x0) / G)
  const j0 = Math.floor((sp.end.y + BODY_MID - y0) / G)
  if (!open(i0, j0)) return false
  const seen = new Uint8Array(W * H)
  const stack = [j0 * W + i0]
  seen[stack[0]] = 1
  while (stack.length) {
    const q = stack.pop()!
    const i = q % W
    const j = (q - i) / W
    if (target[q] || i === 0 || j === 0 || i === W - 1 || j === H - 1) return false
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di
      const nj = j + dj
      const nq = nj * W + ni
      if (seen[nq] || !open(ni, nj)) continue
      seen[nq] = 1
      stack.push(nq)
    }
  }
  return true
}

describe('關卡：產生', () => {
  it('同一個種子產生一模一樣的關卡（藍圖、地形），不同的種子不一樣', () => {
    expect(JSON.stringify(planLevel(7))).toBe(JSON.stringify(planLevel(7)))
    expect(JSON.stringify(planLevel(7))).not.toBe(JSON.stringify(planLevel(8)))
    const a = level(7)
    const b = level(7)
    const p = a.level!.plan
    for (let k = 0; k < p.route.length; k += 3) {
      const { x, y } = p.route[k]
      for (let dy = -20; dy <= 20; dy += 7) expect(a.terrain.sdf(x, y + dy)).toBe(b.terrain.sdf(x, y + dy))
    }
  })

  it('長度差不多（3.8 公里左右）；每一關五種環境都有，火山至少三座、冰層至少三格、地熱至少四格，地熱是一整片連著噴的', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      const m = `種子 ${seed}`
      const L = routeLength(p)
      expect(L, m).toBeGreaterThan(3300)
      expect(L, m).toBeLessThan(4400)
      for (const bio of LEVEL_1.biomes) expect(p.legs.some((l) => l.biome === bio), `${m} ${bio}`).toBe(true)
      expect(p.legs.filter((l) => l.act === 'volcano').length, m).toBeGreaterThanOrEqual(3)
      expect(p.volcanoes.length, m).toBeGreaterThanOrEqual(3)
      expect(p.legs.filter((l) => l.biome === 'ice').length, m).toBeGreaterThanOrEqual(3)
      expect(p.legs.filter((l) => l.biome === 'vent').length, m).toBeGreaterThanOrEqual(4)
      // 一串連在一起噴的熱泉（同一個 ev）至少四個
      const chains = new Map<number, number>()
      for (const v of p.vents) if (v.ev !== undefined) chains.set(v.ev, (chains.get(v.ev) ?? 0) + 1)
      expect(Math.max(0, ...chains.values()), m).toBeGreaterThanOrEqual(4)
      expect(p.vents.filter((v) => v.dir > 0).length, m).toBeGreaterThanOrEqual(15)
      expect(p.vents.some((v) => v.dir < 0), m).toBe(true)
      expect(p.zones.some((z) => z.fog >= 0.45), m).toBe(true)
      expect(p.zones.some((z) => z.cold > 0), m).toBe(true)
      expect(p.zones.some((z) => z.fx !== 0), m).toBe(true)
      expect(p.veils.length, m).toBeGreaterThanOrEqual(1)
      // 岩壁的樣子：火山、冰、泥沙、地熱都有
      for (const st of [STYLE.VOLCANIC, STYLE.ICE, STYLE.SILT, STYLE.CRUST]) expect(p.zones.some((z) => z.style === st), `${m} 岩壁 ${st}`).toBe(true)
      // 中途一定有窄縫（或蛇行）
      expect(p.segs.some((s) => s.kind === 'squeeze') || p.legs.some((l) => l.act === 'slalom'), m).toBe(true)
    }
    // 濁流、泥沙碎屑不是每一關都有，但常常有
    let surge = 0
    let debris = 0
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      if (p.zones.some((z) => z.surge > 0)) surge++
      if (p.floes.length > 0) debris++
    }
    expect(surge).toBeGreaterThan(15)
    expect(debris).toBeGreaterThan(15)
  })

  it('環境一段一段的：同一種環境常常連著三格以上（一整片地熱、一整片冰層），不是每一格都換', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const p = planLevel(seed)
      let longest = 1
      let run = 1
      for (let k = 1; k < p.legs.length; k++) {
        run = p.legs[k].biome === p.legs[k - 1].biome ? run + 1 : 1
        longest = Math.max(longest, run)
      }
      expect(longest, `種子 ${seed}`).toBeGreaterThanOrEqual(3)
      // 換環境的次數比格子少很多
      const changes = p.legs.filter((l, k) => k > 0 && l.biome !== p.legs[k - 1].biome).length
      expect(changes, `種子 ${seed}`).toBeLessThan(p.legs.length * 0.5)
    }
  })

  it('不是一直往右開、終點猜不到：每一關往左、往右都開很久，上上下下好幾層；終點有時候在左邊、右邊、上面、下面', () => {
    let left = 0
    let right = 0
    let up = 0
    let down = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      const m = `種子 ${seed}`
      expect(along(p, -1), m).toBeGreaterThan(300)
      expect(along(p, 1), m).toBeGreaterThan(300)
      const ys = p.route.map((r) => r.y)
      expect(Math.max(...ys) - Math.min(...ys), m).toBeGreaterThan(200)
      // 不會一直線：同一個方向直直開最多三格（每一格 150 公尺左右）
      let run = 0
      let dir = 0
      for (const l of p.legs) {
        const d = l.kind === 'h' ? Math.sign(l.bx - l.ax) : 0
        run = d !== 0 && d === dir ? run + 1 : d !== 0 ? 1 : 0
        dir = d
        expect(run, m).toBeLessThanOrEqual(3)
      }
      const dx = p.goal.x - p.start.x
      const dy = p.goal.y - p.start.y
      if (dx < -100) left++
      if (dx > 100) right++
      if (dy > 40) up++
      if (dy < -40) down++
    }
    for (const n of [left, right, up, down]) expect(n).toBeGreaterThanOrEqual(6)
  })

  it('層跟層分開：每一格橫的路（看得到的洞穴）都在自己那一層裡面（盆地很深的火山可以用到下面那一層）', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const p = planLevel(seed)
      for (const l of p.legs) {
        if (l.kind !== 'h') continue
        const r = Array.from({ length: LAYERS }, (_, k) => k).find((k) => l.ay >= bandOf(k).lo && l.ay <= bandOf(k).hi)!
        const lo = l.deep ? bandOf(r - 1).lo : bandOf(r).lo
        const hi = bandOf(r).hi
        for (const s of p.segs.slice(l.seg0, l.seg1)) {
          const m = `種子 ${seed} ${l.act} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`
          expect(Math.min(s.ay, s.by) - ED - s.padY, m).toBeGreaterThanOrEqual(lo - 0.01)
          expect(Math.max(s.ay, s.by) + EU + s.padY, m).toBeLessThanOrEqual(hi + 0.01)
        }
      }
    }
  })

  it('垂直的豎井：都是直的、至少 14 公尺；往下、往上的各至少一個超過 34 公尺深', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const shafts = planLevel(seed).segs.filter((s) => s.kind === 'shaft')
      expect(shafts.every((s) => s.ax === s.bx && Math.abs(s.by - s.ay) >= 14), `種子 ${seed}`).toBe(true)
      expect(shafts.some((s) => s.ay - s.by >= 34), `種子 ${seed} 往下`).toBe(true)
      expect(shafts.some((s) => s.by - s.ay >= 34), `種子 ${seed} 往上`).toBe(true)
    }
  })

  it('支線：每一關至少 3 條死路／假路（盡頭是放寶藏的小房間）、一條分岔（兩頭都接回路線）', () => {
    const onRoute = (p: LevelPlan, x: number, y: number): boolean => p.route.some((r) => Math.hypot(r.x - x, r.y - y) < 0.01)
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      const m = `種子 ${seed}`
      const dead = p.spurs.filter((s) => s.kind === 'dead' || s.kind === 'decoy')
      expect(dead.length, m).toBeGreaterThanOrEqual(3)
      for (const d of dead) expect(p.caches.some((c) => Math.hypot(c.x - d.end.x, c.y - d.end.y) < 0.01), m).toBe(true)
      const loops = p.spurs.filter((s) => s.kind === 'loop')
      expect(loops.length, m).toBeGreaterThanOrEqual(1)
      for (const l of loops) {
        expect(onRoute(p, l.segs[0].ax, l.segs[0].ay), m).toBe(true)
        expect(onRoute(p, l.end.x, l.end.y), m).toBe(true)
      }
    }
  })

  it('隱藏通道：很窄的豎井（左右只多 1.8 公尺以內），井口旁邊有一條寬的假路直直往前、一團泥沙遮著（在冰洞裡的話冰牆已經遮著，不再加泥沙）', () => {
    let cold = 0
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      const hidden = p.segs.filter((s) => s.kind === 'shaft' && s.padX <= 1.8).find((sh) =>
        p.spurs.some((sp) => sp.kind === 'decoy' && Math.hypot(sp.segs[0].ax - sh.ax, sp.segs[0].ay - sh.ay) < 0.01))
      expect(hidden, `種子 ${seed}`).toBeDefined()
      const ice = inIce(p, hidden!.ax, hidden!.ay)
      if (ice) cold++
      expect(p.veils.some((v) => Math.abs(v.x - hidden!.ax) < 1 && Math.abs(v.y - hidden!.ay) < 30), `種子 ${seed}`).toBe(!ice)
    }
    // 大部分的隱藏通道不在冰洞裡
    expect(cold).toBeLessThan(10)
  })

  it('超大洞窟：至少 340 × 125 公尺（好幾格寬、兩層以上高），裡面大部分是水（開很久才碰到下一面牆）', () => {
    for (const seed of [1, 2, 3]) {
      const w = level(seed)
      const p = w.level!.plan
      const room = p.rooms.find((r) => r.rough > 0)!
      expect(room.x1 - room.x0, `種子 ${seed}`).toBeGreaterThanOrEqual(340)
      expect(room.y1 - room.y0, `種子 ${seed}`).toBeGreaterThanOrEqual(125)
      w.teleport((room.x0 + room.x1) / 2, (room.y0 + room.y1) / 2)
      let water = 0
      let n = 0
      let far = 0
      for (let x = room.x0 + 10; x < room.x1 - 10; x += 8) {
        for (let y = room.y0 + 10; y < room.y1 - 10; y += 8) {
          const d = w.terrain.sdf(x, y)
          n++
          if (d > 0) water++
          if (d >= 16) far++
        }
      }
      expect(water / n, `種子 ${seed}`).toBeGreaterThan(0.75)
      expect(far / n, `種子 ${seed}`).toBeGreaterThan(0.4)
    }
  })
})

describe('關卡：開得過去', () => {
  // 核心比碰撞框大 CORE_PAD（0.9 公尺）。核心裡面地形的距離不會比「到核心邊緣」近（Shape.clear），
  // 所以沿著路線碰撞框外面一定還有 0.9 公尺左右（雙線性內插差一點點）
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    it(`種子 ${seed}：整條路線、每一條支線上碰撞框（朝左朝右、俯仰、上下晃到最大）離岩石都還有 0.8 公尺以上`, () => {
      const w = level(seed)
      const p = w.level!.plan
      for (const s of p.segs) expect(segClearance(w, s), `路線 ${s.kind} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`).toBeGreaterThan(0.8)
      for (const sp of p.spurs) {
        for (const s of sp.segs) expect(segClearance(w, s), `支線 ${sp.kind} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`).toBeGreaterThan(0.8)
      }
    }, 30_000)
  }

  it('死路真的是死路：堵住岔出去的地方，從盡頭灌水灌不到路線的其他地方', () => {
    for (const seed of [1, 2, 3]) {
      const w = level(seed)
      const p = w.level!.plan
      for (const sp of p.spurs) {
        if (sp.kind !== 'dead' && sp.kind !== 'decoy') continue
        w.teleport(sp.end.x, sp.end.y)
        expect(sealed(w, p, sp), `種子 ${seed} ${sp.kind} (${sp.segs[0].ax.toFixed(0)}, ${sp.segs[0].ay.toFixed(0)})`).toBe(true)
      }
    }
  }, 60_000)

  it('疊在一起的兩層通道（之字形、分岔、死路）中間有岩石：除了豎井、煙囪、房間，上下不會打通', () => {
    let total = 0
    for (const seed of [1, 2, 3]) {
      const w = level(seed)
      const p = w.level!.plan
      const segs = [...p.segs, ...p.spurs.flatMap((s) => s.segs)]
      const flat = segs.filter((s) => Math.abs(s.bx - s.ax) >= 30 && Math.abs(s.by - s.ay) < 0.2 * Math.abs(s.bx - s.ax))
      const steep = segs.filter((s) => !flat.includes(s))
      let checked = 0
      for (let i = 0; i < flat.length; i++) {
        for (let j = 0; j < flat.length; j++) {
          const a = flat[i]
          const b = flat[j]
          const lo = Math.max(Math.min(a.ax, a.bx), Math.min(b.ax, b.bx)) + 5
          const hi = Math.min(Math.max(a.ax, a.bx), Math.max(b.ax, b.bx)) - 5
          for (let x = lo; x < hi; x += 4) {
            const ya = a.ay + ((a.by - a.ay) * (x - a.ax)) / (a.bx - a.ax)
            const yb = b.ay + ((b.by - b.ay) * (x - b.ax)) / (b.bx - b.ax)
            const gap = yb - ya
            if (gap < 25 || gap > 150) continue
            // 中間有豎井、斜的路（跨過兩條的中間）、房間的話不算
            const mid = (ya + yb) / 2
            if (steep.some((s) => x > Math.min(s.ax, s.bx) - 45 && x < Math.max(s.ax, s.bx) + 45 && Math.max(s.ay, s.by) > mid && Math.min(s.ay, s.by) < mid)) continue
            if (p.rooms.some((r) => x > r.x0 - 30 && x < r.x1 + 30 && r.y1 > ya && r.y0 < yb)) continue
            w.teleport(x, ya)
            let rock = Infinity
            for (let y = ya + BODY_MID; y <= yb + BODY_MID; y += 0.5) rock = Math.min(rock, w.terrain.sdf(x, y))
            expect(rock, `種子 ${seed} x ${x.toFixed(0)}：${ya.toFixed(0)} 跟 ${yb.toFixed(0)} 中間`).toBeLessThan(-1.5)
            checked++
          }
        }
      }
      // 每一關疊在一起的平路多少不一定（排法隨機）：三關加起來要真的檢查到夠多的地方
      expect(checked, `種子 ${seed}`).toBeGreaterThan(5)
      total += checked
    }
    expect(total).toBeGreaterThan(50)
  }, 60_000)

  it('沒有看不見的牆：路線附近岩壁旁邊的距離不會一格跳很多', () => {
    for (const seed of [1, 2, 3]) expect(worstJump(level(seed)), `種子 ${seed}`).toBeLessThan(4.5)
  }, 60_000)

  // 手機用簡化的地形（Terrain 的 coarse：岩石深處、離岩壁很遠的海水用旁邊的點內插，一塊少算四成）：
  // 核心一樣最後挖出來，所以一樣過得去；海水、岩壁附近都是真的算的，所以一樣沒有看不見的牆
  for (const seed of [1, 2]) {
    it(`種子 ${seed}：手機的簡化地形一樣過得去（碰撞框離岩石 0.8 公尺以上），也沒有看不見的牆`, () => {
      const w = level(seed, true)
      const p = w.level!.plan
      for (const s of p.segs) expect(segClearance(w, s), `路線 ${s.kind} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`).toBeGreaterThan(0.8)
      for (const sp of p.spurs) {
        for (const s of sp.segs) expect(segClearance(w, s), `支線 ${sp.kind} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`).toBeGreaterThan(0.8)
      }
      expect(worstJump(w)).toBeLessThan(4.5)
    }, 60_000)
  }

  it('窄縫真的窄：最斜、晃到最大的時候，每一段窄縫碰撞框外面都不到 4 公尺，每一關最窄的地方不到 2.5 公尺（但都還過得去）', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const w = level(seed)
      let narrowest = Infinity
      for (const sg of w.level!.plan.segs.filter((s) => s.kind === 'squeeze')) {
        const m = segClearance(w, sg)
        expect(m, `種子 ${seed}`).toBeLessThan(4)
        expect(m, `種子 ${seed}`).toBeGreaterThan(0.8)
        narrowest = Math.min(narrowest, m)
      }
      expect(narrowest, `種子 ${seed}`).toBeLessThan(2.5)
    }
  })

  // 種子 5：窄的豎井裡被海流甩來甩去，岩壁以前會把船越扳越斜、最後整艘倒過來
  for (const seed of [1, 2, 3, 5]) {
    it(`種子 ${seed}：照路線開（跟玩家一樣用方向鍵）從起點開到終點，危險照常，會停下來等、會震冰，不會卡住、不會撞進岩石`, () => {
      const w = level(seed)
      const L = w.level!
      const bot = new RouteBot(L)
      const dt = 1 / 30
      let worst = Infinity
      let lastS = 0
      let lastT = 0
      let stuck = 0
      let ice = 0
      let steep = 0
      while (!L.done && w.t < 2000 && stuck < 40) {
        bot.drive(w, dt)
        w.step(dt)
        steep = Math.max(steep, Math.abs(w.tilt))
        worst = Math.min(worst, now(w))
        ice = Math.max(ice, w.icing)
        if (bot.s > lastS + 2 || bot.waiting) {
          lastS = Math.max(lastS, bot.s)
          lastT = w.t
        }
        stuck = Math.max(stuck, w.t - lastT)
      }
      expect(L.done).toBe(true)
      // 濁流沖過來的時候會被推回去一陣子
      expect(stuck).toBeLessThan(30)
      // 被熱泉頂在天花板上的時候會陷進去一點點
      expect(worst).toBeGreaterThan(-0.3)
      // 被火山噴斜會自己扶正，不會倒過來（倒過來就噴穿了）
      expect(steep).toBeLessThan(Math.PI / 2)
      // 會停下來等噴發的空檔：很少被超級火山正面噴穿（噴穿了也修得好、開得到終點）
      expect(w.wrecks).toBeLessThanOrEqual(2)
      // 危險真的有影響：要停下來等、螺旋槳會結冰
      expect(bot.waited).toBeGreaterThan(10)
      expect(ice).toBeGreaterThan(0.3)
      expect(bot.shakes).toBeGreaterThanOrEqual(1)
      // 路上出的故障，每一次都修好了才開得到終點（次數四關一起看：種子 1 比較簡單，有時候一次都沒有）
      for (let k = 0; k < seenFaults.length; k++) seenFaults[k] += w.faults.seen[k]
    }, 90_000)
  }

  it('這幾關開下來各種故障都遇過（冰封、舵卡死、當機、破洞…，至少四種，平均一關兩次以上）；路上沒有會纏住螺旋槳的東西', () => {
    expect(seenFaults.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(8)
    expect(seenFaults.filter((n) => n > 0).length).toBeGreaterThanOrEqual(4)
    expect(seenFaults[FAULT.TANGLE]).toBe(0)
  })
})

describe('關卡：危險的組合', () => {
  it('火山盆地、橫的地熱段有時候再加上海流（不是每一段都有）', () => {
    // 每一段的中間有沒有海流
    const share = (bio: string, act: string | null): number => {
      let n = 0
      let flow = 0
      for (let seed = 1; seed <= 12; seed++) {
        const p = planLevel(seed)
        for (const l of p.legs) {
          if (l.biome !== bio || l.kind !== 'h' || (act && l.act !== act)) continue
          const mx = (l.ax + l.bx) / 2
          const my = (l.ay + l.by) / 2
          n++
          if (p.zones.some((z) => Math.abs(z.fx) > 2 && mx > z.x0 && mx < z.x1 && my > z.y0 && my < z.y1)) flow++
        }
      }
      expect(n, bio).toBeGreaterThan(12)
      return flow / n
    }
    for (const s of [share('volcano', 'volcano'), share('vent', null)]) {
      expect(s).toBeGreaterThan(0.15)
      expect(s).toBeLessThan(0.7)
    }
  })

  it('冰洞裡只有冷泉：前景的冰牆已經擋掉大半的視線，不再疊上熱泉、火山、泥沙、濃煙、強海流、礦脈、斷崖、帶電的礦石', () => {
    let brine = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      const over = (o: { x0: number; x1: number; y0: number; y1: number }): boolean =>
        iceAreas(p).some((c) => o.x0 < c.x1 && o.x1 > c.x0 && o.y0 < c.y1 && o.y1 > c.y0)
      const m = `種子 ${seed}`
      for (const v of p.vents) if (inIce(p, v.x, v.floor) || inIce(p, v.x, v.y)) expect(v.dir, `${m} 熱泉 ${v.x.toFixed(0)}`).toBe(-1)
      for (const v of p.volcanoes) expect(inIce(p, v.x, v.y), `${m} 火山 ${v.x.toFixed(0)}`).toBe(false)
      for (const v of p.veils) expect(inIce(p, v.x, v.y), `${m} 泥沙 ${v.x.toFixed(0)}`).toBe(false)
      for (const o of [...p.ores, ...p.charges]) expect(over(o), `${m} 礦石 ${o.x0.toFixed(0)}`).toBe(false)
      for (const c of p.cliffs) expect(over({ x0: c.x0, x1: c.x1, y0: c.yb, y1: c.yt }), `${m} 斷崖 ${c.x0.toFixed(0)}`).toBe(false)
      for (const z of p.zones) if (over(z)) expect(z.smoke > 0 || z.fog >= 0.3 || z.surge > 0 || Math.hypot(z.fx, z.fy) > 1, `${m} 水域 ${z.x0.toFixed(0)}`).toBe(false)
      // 照噴口算：冰柱的根插在真的冰層裡（settle.ts），常常比冰洞的範圍高一點
      if (p.vents.some((v) => inIce(p, v.x, v.y))) brine++
    }
    // 冷泉還在：大部分的關都有
    expect(brine).toBeGreaterThan(25)
  })

  it('濁水大約三成有強海流（一整片一起決定），其他的只剩緩流', () => {
    let murk = 0
    let strong = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      /** 這一段路的中點在哪幾個水域裡 */
      const zonesAt = (l: { ax: number; ay: number; bx: number; by: number }): Zone[] => {
        const mx = (l.ax + l.bx) / 2
        const my = (l.ay + l.by) / 2
        return p.zones.filter((z) => mx >= z.x0 && mx <= z.x1 && my >= z.y0 && my <= z.y1)
      }
      // 一整片濁水（連著的幾段）：有一段海流超過 BUSY_FLOW 就算強
      let inMurk = false
      let fast = false
      for (const l of [...p.legs, null]) {
        if (l?.biome === 'murk') {
          inMurk = true
          if (zonesAt(l).some((z) => Math.hypot(z.fx, z.fy) > BUSY_FLOW)) fast = true
        } else if (inMurk) {
          murk++
          if (fast) strong++
          inMurk = fast = false
        }
      }
    }
    // 以前濁水區 96% 有強海流
    expect(strong / murk).toBeGreaterThan(0.15)
    expect(strong / murk).toBeLessThan(0.5)
  }, 60_000)
})

describe('關卡：礦脈區', () => {
  /** 路線上在礦脈區 o 裡面（離邊 ORE_EDGE + 5 公尺以上）的點 */
  const inside = (p: LevelPlan, o: Ore): { x: number; y: number }[] => {
    const m = ORE_EDGE + 5
    const out: { x: number; y: number }[] = []
    for (let i = 1; i < p.route.length; i++) {
      const a = p.route[i - 1]
      const b = p.route[i]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      for (let s = 0; s < len; s += 4) {
        const x = a.x + ((b.x - a.x) * s) / len
        const y = a.y + ((b.y - a.y) * s) / len
        if (x > o.x0 + m && x < o.x1 - m && y > o.y0 + m && y < o.y1 - m) out.push({ x, y })
      }
    }
    return out
  }

  it('橫的通道、豎井、超大洞窟都可能有；一關一到三塊，路線大約一成在礦脈裡', () => {
    const kinds = new Set<string>()
    let L = 0
    let M = 0
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      expect(p.ores.length, `種子 ${seed}`).toBeGreaterThanOrEqual(1)
      expect(p.ores.length, `種子 ${seed}`).toBeLessThanOrEqual(3)
      for (const o of p.ores) kinds.add(o.kind)
      for (let i = 1; i < p.route.length; i++) {
        const a = p.route[i - 1]
        const b = p.route[i]
        const len = Math.hypot(b.x - a.x, b.y - a.y)
        for (let s = 0; s < len; s += 2) {
          const x = a.x + ((b.x - a.x) * s) / len
          const y = a.y + ((b.y - a.y) * s) / len
          L++
          if (p.ores.some((o) => x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1)) M++
        }
      }
    }
    expect([...kinds].sort()).toEqual(['h', 'v', 'vast'])
    expect(M / L).toBeGreaterThan(0.05)
    expect(M / L).toBeLessThan(0.15)
  })

  it('礦脈區裡的岩壁大部分是礦石、外面沒有；只換岩石的種類，地形的形狀（密度）一模一樣', () => {
    for (const seed of [1, 4]) {
      const p = planLevel(seed)
      const a = new CaveShape(p)
      const b = new CaveShape({ ...p, ores: [] })
      for (const o of p.ores) {
        let surf = 0
        let ore = 0
        const m = ORE_EDGE
        for (let x = o.x0 + m; x < o.x1 - m; x += 1.5) {
          if (a.column(x) !== b.column(x)) throw new Error('column 不一樣')
          for (let y = o.y0 + m; y < o.y1 - m; y += 1.5) {
            const da = a.density(x, y)
            expect(b.density(x, y)).toBe(da)
            expect(b.mat).not.toBe(TMAT.ORE)
            if (Math.abs(da) > 1.5 || a.mat === TMAT.ICE) continue
            surf++
            if (a.mat === TMAT.ORE) ore++
          }
        }
        expect(surf, `種子 ${seed} ${o.kind}`).toBeGreaterThan(30)
        expect(ore / surf, `種子 ${seed} ${o.kind}`).toBeGreaterThan(0.6)
      }
      // 外面（離每一塊都 ORE_EDGE 以上）：路線旁邊的岩壁沒有礦石
      const far = (x: number, y: number): boolean => p.ores.every((o) => x < o.x0 - ORE_EDGE || x > o.x1 + ORE_EDGE || y < o.y0 - ORE_EDGE || y > o.y1 + ORE_EDGE)
      let n = 0
      for (const r of p.route) {
        for (let dx = -30; dx <= 30; dx += 3) {
          const x = r.x + dx
          if (a.column(x)) continue
          for (let dy = -30; dy <= 30; dy += 3) {
            if (!far(x, r.y + dy)) continue
            a.density(x, r.y + dy)
            expect(a.mat).not.toBe(TMAT.ORE)
            n++
          }
        }
      }
      expect(n).toBeGreaterThan(1000)
    }
  })

  it('礦石的回波只有一半（主畫面的回波記憶、小聲納螢幕都是）；一般的岩石不變', () => {
    const p = planLevel(1)
    const o = p.ores[0]
    const at = inside(p, o)
    expect(at.length).toBeGreaterThan(0)
    const q = at[Math.floor(at.length / 2)]
    const make = (plan: LevelPlan): World => {
      const w = new World(1, 0, plan)
      w.autoPing = false
      w.teleport(q.x, q.y, 1)
      w.ping()
      run(w, (RANGE + 10) / SPEED)
      return w
    }
    const w1 = make(p)
    const w2 = make({ ...p, ores: [] })
    let ore = 0
    let rock = 0
    const k0 = Math.floor((q.x - RANGE) / CHUNK_M)
    const k1 = Math.floor((q.x + RANGE) / CHUNK_M)
    for (let k = k0; k <= k1; k++) {
      if (!w1.terrain.has(k) || !w2.terrain.has(k)) continue
      const c1 = w1.terrain.chunk(k)
      const c2 = w2.terrain.chunk(k)
      for (let b = 0; b < ROWS; b++) {
        for (let a = 0; a < CHUNK; a++) {
          const A2 = c2.echoA[b * CHUNK + a]
          if (A2 < 0.01) continue
          const A1 = c1.echoA[b * CHUNK + a]
          if (c1.mat[b * STRIDE + a] === TMAT.ORE) {
            expect(A1 / A2).toBeCloseTo(ORE_ECHO, 5)
            ore++
          } else {
            expect(A1).toBe(A2)
            rock++
          }
        }
      }
    }
    expect(ore).toBeGreaterThan(100)
    expect(rock).toBeGreaterThan(100)
    // 小聲納螢幕：記下了哪些方向碰到的是礦石
    expect(w1.pings[w1.pings.length - 1].ore.some((v) => v === 1)).toBe(true)
    expect(w2.pings[w2.pings.length - 1].ore.every((v) => v === 0)).toBe(true)
  }, 30_000)

  it('礦石的回波消散得非常快：波前掃過那一下看得到，一秒多以後幾乎全沒了（一般的岩壁還在）', () => {
    // 第 9 關橫的通道那一塊（岩壁近：波前很快就掃到）
    const p = planLevel(9)
    const at = inside(p, p.ores.find((o) => o.kind === 'h')!)
    const q = at[Math.floor(at.length / 2)]
    const r = new Renderer()
    /** 探照燈關掉，只看聲納：畫面上亮著的回波有幾個取樣點 */
    const echoes = (w: World): number => {
      const f = r.render(w, 160, 48)
      let n = 0
      for (let k = 0; k < f.sv.length; k++) if (f.so[k] === OBJ.ROCK && (f.sm[k] === MAT.ECHO || f.sm[k] === MAT.ECHO_HOT) && f.sv[k] > 0.05) n++
      return n
    }
    const make = (plan: LevelPlan): World => {
      const w = new World(1, 0, plan)
      w.autoPing = false
      w.sub.light = false
      w.teleport(q.x, q.y, 1)
      r.render(w, 160, 48)
      w.ping()
      return w
    }
    const w1 = make(p)
    const w2 = make({ ...p, ores: [] })
    // 波前剛掃過附近的岩壁（0.6 秒：24 公尺）
    run(w1, 0.6)
    run(w2, 0.6)
    const early = [echoes(w1), echoes(w2)]
    // 再過 1.2 秒：一般的岩壁還留著回波（1～2 秒才褪），礦石的早就沒了
    run(w1, 1.2)
    run(w2, 1.2)
    const late = [echoes(w1), echoes(w2)]
    expect(early[1]).toBeGreaterThan(200)
    expect(early[0]).toBeGreaterThan(early[1] * 0.2)
    expect(late[1]).toBeGreaterThan(200)
    expect(late[0]).toBeLessThan(late[1] * 0.25)
    expect(late[0] / early[0]).toBeLessThan((late[1] / early[1]) * 0.5)
  }, 30_000)

  it('探照燈照到的礦石有自己的顏色（暗暗的金屬色、金色的反光顆粒），畫進 Field', () => {
    const r = new Renderer()
    let seen = 0
    for (let seed = 1; seed <= 12 && seen === 0; seed++) {
      const p = planLevel(seed)
      const o = p.ores.find((o) => o.kind !== 'vast')
      if (!o) continue
      const w = new World(seed, 0, p)
      w.autoPing = false
      for (const q of inside(p, o).filter((_, i) => i % 4 === 0)) {
        for (const face of [1, -1]) {
          w.teleport(q.x, q.y, face)
          run(w, 0.3)
          const f = r.render(w, 160, 48)
          if (f.sm.some((m) => m === MAT.ORE) && f.sm.some((m) => m === MAT.ORE_GLINT)) seen++
        }
      }
    }
    expect(seen).toBeGreaterThan(0)
  }, 60_000)
})

describe('關卡：帶電的礦石區', () => {
  /** 路線上在帶電礦石區 c 裡面（離邊 CHG_EDGE + 2 公尺以上）的點 */
  const inside = (p: LevelPlan, c: Charge): { x: number; y: number }[] => {
    const m = CHG_EDGE + 2
    const out: { x: number; y: number }[] = []
    for (let i = 1; i < p.route.length; i++) {
      const a = p.route[i - 1]
      const b = p.route[i]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      for (let s = 0; s < len; s += 4) {
        const x = a.x + ((b.x - a.x) * s) / len
        const y = a.y + ((b.y - a.y) * s) / len
        if (x > c.x0 + m && x < c.x1 - m && y > c.y0 + m && y < c.y1 - m) out.push({ x, y })
      }
    }
    return out
  }
  const inBox = (r: { x: number; y: number }, c: Charge): boolean => r.x > c.x0 && r.x < c.x1 && r.y > c.y0 && r.y < c.y1
  /** 一格路線上每 4 公尺左右一個點 */
  const legPoints = (p: LevelPlan, leg: LevelPlan['legs'][number]): { x: number; y: number }[] =>
    p.segs.slice(leg.seg0, leg.seg1).flatMap((s) => {
      const n = Math.max(1, Math.round(Math.hypot(s.bx - s.ax, s.by - s.ay) / 4))
      return Array.from({ length: n }, (_, k) => ({ x: s.ax + ((s.bx - s.ax) * (k + 0.5)) / n, y: s.ay + ((s.by - s.ay) * (k + 0.5)) / n }))
    })

  it('每一關至少一塊，橫的幾乎每一關都有、豎井大部分的關有（有些關的豎井都在熱泉、火山、冰洞、強海流裡），各最多 CHG_MAX_EACH 塊；常常整條通道都是；路線從裡面穿過去；不在起點、不跟礦脈區疊在一起；同一個種子每次一樣', () => {
    let whole = 0
    let noFlat = 0
    let noShaft = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      expect(planLevel(seed).charges).toEqual(p.charges)
      const count = (kind: Charge['kind']): number => p.charges.filter((c) => c.kind === kind).length
      expect(p.charges.length, `種子 ${seed}`).toBeGreaterThanOrEqual(1)
      expect(Math.max(count('h'), count('v')), `種子 ${seed}`).toBeLessThanOrEqual(CHG_MAX_EACH)
      if (count('h') === 0) noFlat++
      if (count('v') === 0) noShaft++
      // 整條通道都是：一格路線九成以上在帶電礦石區裡
      if (p.legs.some((leg) => {
        const pts = legPoints(p, leg)
        return pts.filter((r) => p.charges.some((c) => inBox(r, c))).length > pts.length * 0.9
      })) whole++
      for (const c of p.charges) {
        const msg = `種子 ${seed} ${c.kind} x ${c.x0.toFixed(0)}`
        expect(inside(p, c).length, msg).toBeGreaterThan(3)
        expect(p.start.x > c.x0 && p.start.x < c.x1 && p.start.y > c.y0 && p.start.y < c.y1, msg).toBe(false)
        for (const o of p.ores) expect(c.x0 < o.x1 && c.x1 > o.x0 && c.y0 < o.y1 && c.y1 > o.y0, msg).toBe(false)
      }
    }
    expect(noFlat).toBeLessThanOrEqual(4)
    expect(noShaft).toBeLessThanOrEqual(12)
    expect(whole).toBeGreaterThanOrEqual(10)
  })

  it('不放在火山推得到的地方：一噴就被推去撞岩壁，小心開也躲不掉（使用者要求）', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      for (const c of p.charges) {
        for (const r of inside(p, c)) {
          for (const v of p.volcanoes) {
            // 上下：山腳到噴發柱大概的高度（或洞頂）
            if (r.y < v.floor || r.y > Math.min(v.top, v.y + 60 * v.s)) continue
            expect(Math.abs(r.x - v.x), `種子 ${seed} 火山 ${v.x.toFixed(0)}`).toBeGreaterThan(10 + 30 * v.s ** 0.6)
          }
        }
      }
    }
  })

  it('地熱的路段一點都不放，零星的熱泉推得到的地方也不放（使用者要求）；新手關也一樣', () => {
    let pairs = 0
    for (let seed = 0; seed <= 40; seed++) {
      const p = seed === 0 ? planLevel(TRAIN_SEED, TRAINING) : planLevel(seed)
      const m = seed === 0 ? '新手關' : `種子 ${seed}`
      for (const leg of p.legs) {
        if (leg.biome !== 'vent') continue
        for (const r of legPoints(p, leg)) expect(p.charges.some((c) => inBox(r, c)), `${m} 地熱 ${r.x.toFixed(0)}`).toBe(false)
      }
      for (const c of p.charges) {
        for (const r of inside(p, c)) {
          for (const v of p.vents) {
            if (v.dir < 0 || r.y < v.floor || r.y > v.y + v.h) continue
            pairs++
            // 停著不動被噴，橫著差 24 公尺以外就完全推不動（用真的船量的）
            expect(Math.abs(r.x - v.x), `${m} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(24)
          }
        }
      }
    }
    // 真的有比到（不是剛好都在不同的高度）
    expect(pairs).toBeGreaterThan(100)
  })

  it('區域裡的岩壁大部分是帶電的礦石、外面沒有；只換岩石的種類，地形的形狀（密度）一模一樣', () => {
    for (const seed of [1, 2]) {
      const p = planLevel(seed)
      const a = new CaveShape(p)
      const b = new CaveShape({ ...p, charges: [] })
      for (const c of p.charges) {
        let surf = 0
        let chg = 0
        const m = CHG_EDGE
        for (let x = c.x0 + m; x < c.x1 - m; x += 1.5) {
          if (a.column(x) !== b.column(x)) throw new Error('column 不一樣')
          for (let y = c.y0 + m; y < c.y1 - m; y += 1.5) {
            const da = a.density(x, y)
            expect(b.density(x, y)).toBe(da)
            expect(b.mat).not.toBe(TMAT.CHARGE)
            if (Math.abs(da) > 1.5 || a.mat === TMAT.ICE) continue
            surf++
            if (a.mat === TMAT.CHARGE) chg++
          }
        }
        expect(surf, `種子 ${seed} ${c.kind}`).toBeGreaterThan(30)
        expect(chg / surf, `種子 ${seed} ${c.kind}`).toBeGreaterThan(0.5)
      }
      // 外面（離每一塊都 CHG_EDGE 以上）：路線旁邊的岩壁沒有帶電的礦石
      const far = (x: number, y: number): boolean =>
        p.charges.every((c) => x < c.x0 - CHG_EDGE || x > c.x1 + CHG_EDGE || y < c.y0 - CHG_EDGE || y > c.y1 + CHG_EDGE)
      let n = 0
      for (const r of p.route) {
        for (let dx = -30; dx <= 30; dx += 3) {
          const x = r.x + dx
          if (a.column(x)) continue
          for (let dy = -30; dy <= 30; dy += 3) {
            if (!far(x, r.y + dy)) continue
            a.density(x, r.y + dy)
            expect(a.mat).not.toBe(TMAT.CHARGE)
            n++
          }
        }
      }
      expect(n).toBeGreaterThan(1000)
    }
  })

  it('帶電的礦石自己發光（燈關著也看得到），岩壁上冒火花；船越近越亮', () => {
    // 離船身多近：碰到是 1，CHG_NEAR 公尺外是 0，越近越大；船身是橫的（照俯仰轉）
    expect(chgNear(0, 0, 1, 0)).toBe(1)
    expect(chgNear(CHG_HULL + CHG_HULL_R + CHG_NEAR + 0.1, 0, 1, 0)).toBe(0)
    expect(chgNear(0, CHG_HULL_R + 2, 1, 0)).toBeGreaterThan(chgNear(0, CHG_HULL_R + 4, 1, 0))
    expect(chgNear(0, CHG_HULL, 0, 1)).toBe(1)
    const r = new Renderer()
    const p = planLevel(1)
    const w = new World(1, 0, p)
    w.autoPing = false
    w.sub.light = false
    let glow = 0
    let spark = 0
    for (const c of p.charges) {
      for (const q of inside(p, c).filter((_, i) => i % 6 === 0)) {
        w.teleport(q.x, q.y, 1)
        run(w, 0.3)
        const f = r.render(w, 160, 48)
        let g = false
        let z = false
        for (let k = 0; k < f.sm.length; k++) {
          if (f.so[k] !== OBJ.ROCK) continue
          if (f.sm[k] === MAT.CHARGE) g = true
          else if (f.sm[k] === MAT.ZAP) z = true
        }
        if (g) glow++
        if (z) spark++
      }
    }
    expect(glow).toBeGreaterThan(3)
    expect(spark).toBeGreaterThan(0)
  }, 60_000)

  it('帶電的礦石外面 PL_R 公尺以內的海水裡有電漿（只在帶電的那幾叢外面），光絲會動；拿掉帶電的礦石區就沒有', () => {
    const r = new Renderer()
    const p = planLevel(1)
    const plain = { ...p, charges: [] }
    const w = new World(1, 0, p)
    const v = new World(1, 0, plain)
    for (const o of [w, v]) {
      o.autoPing = false
      o.sub.light = false
    }
    let seen = 0
    let moved = 0
    let bad = 0
    let none = 0
    for (const c of p.charges) {
      for (const q of inside(p, c).filter((_, i) => i % 6 === 0)) {
        w.teleport(q.x, q.y, 1)
        run(w, 0.3)
        const f = r.render(w, 160, 48)
        const a = Uint8Array.from(f.sm)
        let n = 0
        for (let k = 0; k < f.sm.length; k++) {
          if (f.sm[k] !== MAT.PLASMA) continue
          n++
          // 每一點：海水、離岩壁 PL_R 以內、這一格的岩石種類是帶電的
          const x = r.x0 + ((k % f.SW) + 0.5) * r.mps
          const y = r.y0 - (Math.floor(k / f.SW) + 0.5) * r.mps
          const ds = w.terrain.sdf(x, y)
          if (f.so[k] !== OBJ.WATER || ds < 0 || ds >= PL_R || w.terrain.matAt(x, y) !== TMAT.CHARGE) bad++
        }
        if (n > 0) seen++
        // 同一個鏡頭過一下子再畫：光絲扭動、閃爍
        w.t += 0.4
        const g = r.render(w, 160, 48)
        let d = 0
        for (let k = 0; k < g.sm.length; k++) if ((a[k] === MAT.PLASMA) !== (g.sm[k] === MAT.PLASMA)) d++
        if (d > 0) moved++
        // 同一個地方、沒有帶電的礦石區：沒有電漿
        v.teleport(q.x, q.y, 1)
        run(v, 0.3)
        const h = r.render(v, 160, 48)
        for (let k = 0; k < h.sm.length; k++) if (h.sm[k] === MAT.PLASMA) none++
      }
    }
    expect(bad).toBe(0)
    expect(seen).toBeGreaterThan(3)
    expect(moved).toBeGreaterThan(3)
    expect(none).toBe(0)
  }, 60_000)
})

describe('關卡：結冰的岩石', () => {
  it('冰的路段四周的岩壁幾乎都是冰、結冰的岩石，別的環境幾乎沒有；只換岩石的種類，地形的形狀（密度）一模一樣', () => {
    for (const seed of [1, 2, 3, 4]) {
      const p = planLevel(seed)
      const a = new CaveShape(p)
      // 同一關，但是把冰的路段當成一般的洞穴
      const b = new CaveShape({ ...p, legs: p.legs.map((l) => (l.biome === 'ice' ? { ...l, biome: 'cave' as const } : l)) })
      const n = { ice: 0, other: 0 }
      const iced = { ice: 0, other: 0 }
      const frost = { ice: 0, other: 0 }
      for (const l of p.legs) {
        const k = l.biome === 'ice' ? 'ice' : 'other'
        for (const s of p.segs.slice(l.seg0, l.seg1)) {
          for (let u = 0; u < 1; u += 0.25) {
            const x = s.ax + (s.bx - s.ax) * u
            const y = s.ay + (s.by - s.ay) * u
            expect(a.column(x)).toBe(b.column(x))
            for (let dy = -30; dy <= 30; dy += 0.75) {
              const d = a.density(x, y + dy)
              if (b.density(x, y + dy) !== d) throw new Error(`種子 ${seed}：形狀不一樣 (${x}, ${y + dy})`)
              expect(b.mat).not.toBe(TMAT.ICED)
              // 只看岩壁的表面
              if (Math.abs(d) > 1.5) continue
              n[k]++
              if (a.mat === TMAT.ICED) iced[k]++
              if (a.mat === TMAT.ICE) frost[k]++
            }
          }
        }
      }
      const m = `種子 ${seed}`
      expect(n.ice, m).toBeGreaterThan(100)
      expect((iced.ice + frost.ice) / n.ice, m).toBeGreaterThan(0.85)
      expect(iced.ice / n.ice, m).toBeGreaterThan(0.4)
      expect(iced.other / n.other, m).toBeLessThan(0.05)
    }
  })
})

describe('關卡：海中斷崖', () => {
  /** 路線上在斷崖 c 裡面（離左右兩面 5 公尺以上、上下緣 3 公尺以上）的點 */
  const through = (p: LevelPlan, c: Cliff): { x: number; y: number }[] => {
    const out: { x: number; y: number }[] = []
    for (let i = 1; i < p.route.length; i++) {
      const a = p.route[i - 1]
      const b = p.route[i]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      for (let s = 0; s < len; s += 2) {
        const x = a.x + ((b.x - a.x) * s) / len
        const y = a.y + ((b.y - a.y) * s) / len
        if (x > c.x0 + 5 && x < c.x1 - 5 && y > c.yb + 3 && y < c.yt - 3) out.push({ x, y })
      }
    }
    return out
  }
  /** 斷崖範圍裡最濁、海流最強的水域 */
  const busy = (p: LevelPlan, c: Cliff): boolean => {
    let fog = 0
    let flow = 0
    for (const z of p.zones) {
      if (z.x1 < c.x0 || z.x0 > c.x1 || z.y1 < c.yb || z.y0 > c.yt) continue
      fog = Math.max(fog, z.fog)
      flow = Math.max(flow, Math.hypot(z.fx, z.fy))
    }
    return fog > BUSY_FOG && flow > BUSY_FLOW
  }

  it('一關一到兩塊，路線從中間穿過去；大小、高度合理；起點不在裡面；同一個種子每次一樣', () => {
    const H = newHaz()
    let none = 0
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      expect(planLevel(seed).cliffs).toEqual(p.cliffs)
      expect(p.cliffs.length, `種子 ${seed}`).toBeLessThanOrEqual(CLIFF_MAX)
      if (p.cliffs.length === 0) none++
      for (const c of p.cliffs) {
        const msg = `種子 ${seed} 斷崖 ${c.x0.toFixed(0)}`
        expect(Number.isFinite(c.yb) && Number.isFinite(c.yt), msg).toBe(true)
        expect(c.x1 - c.x0, msg).toBeGreaterThanOrEqual(CLIFF_W0 - 1e-6)
        expect(c.x1 - c.x0, msg).toBeLessThanOrEqual(CLIFF_W1 + 1e-6)
        expect(c.yt - c.yb, msg).toBeGreaterThan(ED + EU)
        expect(through(p, c).length, msg).toBeGreaterThan(5)
        expect(c.k, msg).toBeGreaterThan(0.5)
      }
      expect(hazardAt(p, p.start.x, p.start.y, 0, 0, 0, H).cliff, `種子 ${seed}`).toBe(0)
    }
    expect(none).toBeLessThanOrEqual(3)
  })

  it('濁水區少放、又濁海流又強的地方更少（開進去分不出是被海流推還是在掉），但偶爾還是會碰到', () => {
    let n = 0
    let murk = 0
    let crowded = 0
    for (let seed = 1; seed <= 60; seed++) {
      const p = planLevel(seed)
      for (const c of p.cliffs) {
        n++
        if (busy(p, c)) crowded++
        const inMurk = p.legs.some((leg) => leg.kind === 'h' && leg.biome === 'murk' && p.segs.slice(leg.seg0, leg.seg1 + 1).some((g) =>
          Math.max(g.ax, g.bx) > c.x0 && Math.min(g.ax, g.bx) < c.x1 && Math.max(g.ay, g.by) > c.yb && Math.min(g.ay, g.by) < c.yt))
        if (inMurk) murk++
      }
    }
    // 不管的話一半多在濁水區、將近一半又濁海流又強
    expect(murk / n).toBeLessThan(0.4)
    expect(crowded / n).toBeLessThan(0.3)
    expect(crowded).toBeGreaterThan(0)
  })

  it('開進去整艘往下掉：放開沒有反推（一下子掉很快）；按住 ↑ 撐得住；船身一半進去掉得少一點', () => {
    const make = (): World => {
      const w = sea({})
      w.teleport(0, 0, 1)
      w.level!.plan.cliffs = [{ x0: -60, x1: 60, yb: -1000, yt: 40, k: 1, ph: 0 }]
      return w
    }
    // 放開
    const w = make()
    run(w, 2)
    expect(w.haz.cliff).toBe(1)
    expect(w.haz.sink).toBeCloseTo(CLIFF_ACC, 6)
    expect(w.sub.vy).toBeLessThan(-4)
    // 按住 ↑：撐得住，還慢慢往上
    const up = make()
    run(up, 2, () => {
      up.input.y = 1
    })
    expect(up.sub.vy).toBeGreaterThan(2)
    // 沒有斷崖：放開就停住
    const calm = sea({})
    calm.teleport(0, 0, 1)
    run(calm, 2)
    expect(calm.haz.cliff).toBe(0)
    expect(Math.abs(calm.sub.vy)).toBeLessThan(0.3)
    // 斷崖面在船身中間：一部分在裡面；離開斷崖面就沒事
    const H = newHaz()
    const p: LevelPlan = { ...w.level!.plan, cliffs: [{ x0: 0, x1: 100, yb: -1000, yt: 1000, k: 1, ph: 0 }] }
    const half = hazardAt(p, 0, 0, 0, 0, 0, H).cliff
    expect(half).toBeGreaterThan(0.2)
    expect(half).toBeLessThan(1)
    expect(hazardAt(p, -30, 0, 0, 0, 0, H).cliff).toBe(0)
    expect(hazardAt(p, 50, 0, 0, 0, 0, H).cliff).toBe(1)
  })

  it('平常看不到；聲納掃過去邊界亮一條（自己的材質），幾秒就褪掉；濁水擋不住（是聲納看到的）', () => {
    const r = new Renderer()
    const count = (w: World): number => {
      const f = r.render(w, 160, 48)
      let n = 0
      for (let k = 0; k < f.sm.length; k++) if (f.sm[k] === MAT.CLIFF) n++
      return n
    }
    const make = (fog: number): World => {
      const p = planLevel(7)
      const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog, smoke: 0, ice: 0, top: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0, seed: 3 }
      const w = new World(7, 0, { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: fog > 0 ? [zone] : [] })
      w.autoPing = false
      w.sub.light = false
      const s = w.sub
      // 船頭前面 12 公尺是斷崖面（起點的房間裡：都是水）
      w.level!.plan.cliffs = [{ x0: s.x + 12, x1: s.x + 60, yb: s.y - 40, yt: s.y + 40, k: 1, ph: 0 }]
      return w
    }
    const w = make(0)
    run(w, 0.5)
    expect(count(w)).toBe(0)
    w.ping()
    run(w, 1)
    const lit = count(w)
    expect(lit).toBeGreaterThan(20)
    run(w, CLIFF_KEEP + 1)
    expect(count(w)).toBe(0)
    // 很濁的水裡一樣看得到
    expect(ACOUSTIC[MAT.CLIFF]).toBe(1)
    const m = make(1.3)
    run(m, 0.5)
    m.ping()
    run(m, 1)
    expect(count(m)).toBeGreaterThan(lit * 0.5)
  }, 30_000)
})

describe('關卡：碰撞', () => {
  it('在窄縫裡全速往上、往下、斜著撞牆：只會輕輕陷進去一點，不會穿過岩石，也不會卡住', () => {
    for (const seed of [1, 2, 3]) {
      const w = level(seed)
      const sq = w.level!.plan.segs.find((s) => s.kind === 'squeeze')!
      w.teleport((sq.ax + sq.bx) / 2, (sq.ay + sq.by) / 2)
      let worst = Infinity
      // 這裡只測碰撞：全速來回撞牆十幾秒船殼的損傷會滿（破洞、進水兩成半就斷電，最後開不動），損傷一直歸零
      const drive = (ix: number, iy: number, sec: number): void => run(w, sec, () => {
        w.input.x = ix || 1e-4
        w.input.y = iy || 1e-4
        w.dent = 0
        worst = Math.min(worst, now(w))
      })
      drive(0, 1, 4)
      drive(0, -1, 4)
      drive(1, 1, 5)
      drive(-1, -1, 5)
      expect(worst, `種子 ${seed}`).toBeGreaterThan(-0.6)
      // 還在洞裡（船身中間是海水）、還在路線附近
      expect(w.terrain.sdf(w.sub.x, w.sub.y + BODY_MID), `種子 ${seed}`).toBeGreaterThan(1)
      // 放開以後開得回路線上：往反方向開得動
      const x0 = w.sub.x
      drive(1, 0, 4)
      expect(w.sub.x - x0, `種子 ${seed}`).toBeGreaterThan(5)
    }
  })

  it('熱泉把潛水艇往上推：推得動，但有上限，撞到天花板也不會推進岩石裡', () => {
    for (const seed of [1, 2, 3]) {
      const w = level(seed)
      // 噴得到路線的熱泉：潛水艇停在路線上、熱泉正上方
      const p = w.level!.plan
      // 噴得到路線、200 秒內會用力噴一次的熱泉（很久才噴一次的間歇泉常常跳過好幾格）
      const vn = newVentNow()
      const first = (q: (typeof p.vents)[number]): number => {
        for (let t = 0; t < 200; t += 0.05) if (ventNow(q, t, vn).a > 0.5) return t
        return NaN
      }
      const v = p.vents.find((q) => q.dir > 0 && routeYAt(p, q.x, q.y, q.y + q.h - 4) > q.y + 4 && first(q) >= 0)!
      w.teleport(v.x, routeYAt(p, v.x, v.y, v.y + v.h - 4))
      w.t = Math.max(0, first(v) - 5)
      let worst = Infinity
      let up = 0
      run(w, 20, () => {
        w.input.x = 1e-4
        w.input.y = 1e-4
        worst = Math.min(worst, now(w))
        up = Math.max(up, w.sub.vy)
      })
      expect(up, `種子 ${seed}`).toBeGreaterThan(1)
      // 上限照最高的那一個（一串熱泉一起噴的話旁邊的也在推）
      const hMax = Math.max(...p.vents.filter((q) => q.dir > 0 && Math.abs(q.x - v.x) < 30).map((q) => q.h))
      expect(up, `種子 ${seed}`).toBeLessThan(ventVmax(hMax) + 0.3)
      // 地熱帶有時候加了側流（危險的組合）：頂在天花板上還被橫著推，會多擦進去一點點
      expect(worst, `種子 ${seed}`).toBeGreaterThan(-0.35)
    }
  })

  it('碰撞框蓋住畫出來的整艘潛水艇（差不到 0.5 公尺），也不會比船身大出 0.5 公尺以上', () => {
    const sp = new SubSprite()
    const pose: SubPose = { x: 0, y: 0, pitch: 0, k: 1, kz: 0, prop: 0, propSpeed: 15, t: 0.05, light: true, power: true, pingAge: Infinity, flip: 0, ice: 0, snag: 0, hole: 0, holeU: 0, holeV: 0 }
    const G = 0.1
    const U0 = -19
    const V0 = -6
    const NU = Math.round(36 / G)
    const NV = Math.round(19 / G)
    const solid = new Uint8Array(NU * NV)
    for (let b = 0; b < NV; b++) {
      for (let a = 0; a < NU; a++) {
        const u = U0 + (a + 0.5) * G
        const v = V0 + (b + 0.5) * G
        for (const prop of [0, 0.4, 0.8, 1.2]) {
          pose.prop = prop
          if (sp.shade(u, v, pose, 0.08)) {
            solid[b * NU + a] = 1
            break
          }
        }
      }
    }
    // 畫出來的每一點：離最近的圓多遠（在圓外面多遠）
    let uncovered = 0
    for (let b = 0; b < NV; b++) {
      for (let a = 0; a < NU; a++) {
        if (!solid[b * NU + a]) continue
        const u = U0 + (a + 0.5) * G
        const v = V0 + (b + 0.5) * G
        let d = Infinity
        for (const [cu, cv, r] of HITBOX) d = Math.min(d, Math.hypot(u - cu, v - cv) - r)
        uncovered = Math.max(uncovered, d)
      }
    }
    expect(uncovered).toBeLessThan(0.5)
    // 每個圓的邊：0.5 公尺內要有畫出來的點（不然碰撞框比船身大，看起來還沒碰到就撞到了）
    const near = (u: number, v: number, R: number): boolean => {
      const a0 = Math.floor((u - R - U0) / G)
      const b0 = Math.floor((v - R - V0) / G)
      const n = Math.ceil((2 * R) / G) + 1
      for (let b = b0; b <= b0 + n; b++) {
        for (let a = a0; a <= a0 + n; a++) {
          if (a < 0 || b < 0 || a >= NU || b >= NV || !solid[b * NU + a]) continue
          if (Math.hypot(U0 + (a + 0.5) * G - u, V0 + (b + 0.5) * G - v) <= R) return true
        }
      }
      return false
    }
    for (const [cu, cv, r] of HITBOX) {
      for (let k = 0; k < 32; k++) {
        const t = (k / 32) * Math.PI * 2
        expect(near(cu + r * Math.cos(t), cv + r * Math.sin(t), 0.55), `圓 (${cu}, ${cv}, ${r})`).toBe(true)
      }
    }
  })
})

/** 一段時間裡「有在噴」的每一段：[開始, 結束]（相隔不到 merge 秒的接在一起：火山連噴兩次算一次） */
function bursts(on: (t: number) => boolean, T: number, merge = 0): [number, number][] {
  const out: [number, number][] = []
  let start = NaN
  for (let t = 0; t <= T; t += 0.02) {
    const o = on(t)
    if (o && Number.isNaN(start)) start = t
    if (!o && !Number.isNaN(start)) {
      const last = out[out.length - 1]
      if (last && start - last[1] < merge) last[1] = t
      else out.push([start, t])
      start = NaN
    }
  }
  return out
}

/** 火山有在噴的每一段（同一輪的接在一起：連噴兩次算一次） */
function cycleBursts(at: (t: number) => { erupt: number; cycle: number }, T: number): [number, number][] {
  const out: [number, number][] = []
  let cyc = NaN
  let on = false
  for (let t = 0; t <= T; t += 0.02) {
    const s = at(t)
    if (s.erupt > 0) {
      if (on) continue
      on = true
      if (s.cycle === cyc) continue
      cyc = s.cycle
      out.push([t, t])
    } else if (on) {
      on = false
      out[out.length - 1][1] = t
    }
  }
  return out
}

const cv = (a: number[]): number => {
  const m = a.reduce((s, x) => s + x, 0) / a.length
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length) / m
}

describe('關卡：危險不規則（但一定有空檔）', () => {
  it('熱泉：每一次噴的間隔、長短都不一樣；每噴完一次至少安靜 QUIET_V 秒', () => {
    const o = newVentNow()
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const v of planLevel(seed).vents) {
        const b = bursts((t) => ventNow(v, t, o).a > 0, 300)
        for (let k = 1; k < b.length; k++) expect(b[k][0] - b[k - 1][1], `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(QUIET_V - 0.05)
        if (b.length < 6) continue
        const gaps = b.slice(1).map((q, k) => q[0] - b[k][0])
        expect(cv(gaps), `種子 ${seed} 熱泉 ${v.x.toFixed(0)} 間隔`).toBeGreaterThan(0.1)
        expect(cv(b.map((q) => q[1] - q[0])), `種子 ${seed} 熱泉 ${v.x.toFixed(0)} 長短`).toBeGreaterThan(0.1)
      }
    }
  })

  it('火山：大小差很多；噴發有很多種（虛驚一場的地震、一下爆開、噴很久、連噴兩次），間隔不規則，每次噴完至少安靜 quietOf 秒（越大越久）', () => {
    const o = newVolcNow()
    const types = new Set<number>()
    const sizes: number[] = []
    for (let seed = 1; seed <= 20; seed++) {
      for (const c of planLevel(seed).volcanoes) {
        sizes.push(c.s)
        for (let t = 0; t < 400; t += 0.1) {
          const s = volcNow(c, t, o)
          if (s.warn > 0 || s.erupt > 0) types.add(s.type)
        }
        if (seed > 5) continue
        // 同一輪的（連噴兩次）算一次；一輪很長的火山（同一群的、超級火山）400 秒只有幾輪，看 800 秒估得比較準
        const T = 800
        const b = cycleBursts((t) => volcNow(c, t, o), T)
        const q = Math.max(quietOf(c), c.quiet)
        expect(q).toBeGreaterThanOrEqual(QUIET_C)
        for (let k = 1; k < b.length; k++) expect(b[k][0] - b[k - 1][1], `種子 ${seed} 火山 ${c.x.toFixed(0)}`).toBeGreaterThan(q - 0.05)
        // 一輪越長噴得越少（同一群的火山一輪比較長）：平均八成的輪會噴，至少三成
        expect(b.length, `種子 ${seed} 火山 ${c.x.toFixed(0)}`).toBeGreaterThan(Math.min(12, (0.3 * T) / c.period))
        const gaps = b.slice(1).map((q, k) => q[0] - b[k][0])
        // 同一群的火山每一輪最後一定一起安靜，節奏比單獨的火山整齊一點（每一輪噴不噴、什麼時候、多久還是照雜湊）
        expect(cv(gaps), `種子 ${seed} 火山 ${c.x.toFixed(0)} 間隔`).toBeGreaterThan(c.quiet > 0 ? 0.1 : 0.15)
        // 長短：火山多了好幾倍，偶爾一座剛好大多抽到同一種（例如連噴兩次），門檻留一點餘裕
        expect(cv(b.map((q) => q[1] - q[0])), `種子 ${seed} 火山 ${c.x.toFixed(0)} 長短`).toBeGreaterThan(0.25)
      }
    }
    for (const t of [TREMOR, BURST, LONG, DOUBLE]) expect(types).toContain(t)
    expect(Math.min(...sizes)).toBeLessThan(0.9)
    expect(Math.max(...sizes)).toBeGreaterThan(2)
  })

  it('火山群：每一格有好幾座火山（各噴各的），但每一輪最後整群一起安靜，久到全速穿得過去；每一關至少一座超級火山', () => {
    const o = newVolcNow()
    for (let seed = 1; seed <= 12; seed++) {
      const p = planLevel(seed)
      expect(p.volcanoes.some((c) => c.s >= SUPER), `種子 ${seed} 超級火山`).toBe(true)
      expect(p.volcanoes.length, `種子 ${seed}`).toBeGreaterThanOrEqual(8)
      const clocks = new Map<number, Volcano[]>()
      for (const c of p.volcanoes) clocks.set(c.clock, [...(clocks.get(c.clock) ?? []), c])
      const groups = [...clocks.values()].filter((g) => g.length >= 2)
      expect(groups.length, `種子 ${seed} 火山群`).toBeGreaterThanOrEqual(2)
      if (seed > 4) continue
      for (const g of groups) {
        // 整群一起看：每一輪都有一段整群都沒在噴（也沒在地震）的空檔，至少 quiet 秒
        const span = Math.max(...g.map((c) => c.x)) - Math.min(...g.map((c) => c.x))
        expect(g[0].quiet * 11, `種子 ${seed}`).toBeGreaterThan(span + 36)
        let longest = 0
        let run = 0
        let rounds = 0
        let last = 0
        for (let t = 0; t <= 400; t += 0.05) {
          const busy = g.some((c) => {
            const s = volcNow(c, t, o)
            return s.erupt > 0 || s.warn > 0
          })
          run = busy ? 0 : run + 0.05
          longest = Math.max(longest, run)
          if (run >= g[0].quiet - 0.1 && t - last > g[0].period * 0.5) {
            rounds++
            last = t
          }
        }
        expect(longest, `種子 ${seed} 火山群 ${g[0].x.toFixed(0)}`).toBeGreaterThan(g[0].quiet - 0.1)
        expect(rounds, `種子 ${seed} 火山群 ${g[0].x.toFixed(0)}`).toBeGreaterThanOrEqual(Math.floor(400 / g[0].period) - 2)
      }
    }
  })

  it('連鎖爆發：火山群有時候整群一座接一座炸開（主火山先炸，離越遠越晚），炸完一樣整群一起安靜', () => {
    const o = newVolcNow()
    let chains = 0
    for (let seed = 1; seed <= 4; seed++) {
      const p = planLevel(seed)
      const clocks = new Map<number, Volcano[]>()
      for (const c of p.volcanoes) clocks.set(c.clock, [...(clocks.get(c.clock) ?? []), c])
      for (const g of clocks.values()) {
        if (g.length < 3) continue
        // 每一輪（共用時鐘，輪的編號整群一樣）每個成員第一次「連鎖」開始噴的時間
        const starts = new Map<number, Map<Volcano, number>>()
        for (let t = 0; t < 8 * g[0].period; t += 0.05) {
          for (const c of g) {
            const s = volcNow(c, t, o)
            if (!(s.erupt > 0 && s.chain)) continue
            const m = starts.get(s.cycle) ?? new Map<Volcano, number>()
            starts.set(s.cycle, m)
            if (!m.has(c)) m.set(c, t)
          }
        }
        for (const first of starts.values()) {
          // 一開始就在炸的那一輪（t = 0 已經在連鎖中）不算
          if (first.size < g.length || [...first.values()].some((t) => t < 0.1)) continue
          chains++
          const byLag = [...g].sort((a, b) => a.lag - b.lag)
          for (let k = 1; k < byLag.length; k++) {
            // 離主火山越遠越晚炸（同一輪：差的就是 lag，時間軸拉長壓短最多 35%）
            const dt = first.get(byLag[k])! - first.get(byLag[0])!
            expect(dt, `種子 ${seed}`).toBeGreaterThan((byLag[k].lag - byLag[0].lag) * 0.6 - 0.1)
          }
        }
      }
    }
    expect(chains).toBeGreaterThan(2)
  })

  it('熱泉有三種（一陣一陣、一下一下、很久才噴一次的大間歇泉），大小、高低不一樣；一群熱泉不會排成等距的一排', () => {
    const kinds = new Set<number>()
    for (let seed = 1; seed <= 10; seed++) {
      const vs = planLevel(seed).vents.filter((v) => v.dir > 0)
      for (const v of vs) kinds.add(v.kind)
      const w = vs.map((v) => v.w)
      const h = vs.map((v) => v.h)
      expect(Math.max(...w) / Math.min(...w), `種子 ${seed}`).toBeGreaterThan(1.4)
      expect(Math.max(...h) / Math.min(...h), `種子 ${seed}`).toBeGreaterThan(1.4)
      // 一群（相鄰不到 70 公尺、差不多高）三個以上：間隔、大小不會都一樣。
      // 照高度分開分組（別層的熱泉 x 夾在中間的話，不要把同一串切斷）
      const sorted = [...vs].sort((a, b) => a.x - b.x)
      const groups: Vent[][] = []
      for (const v of sorted) {
        const g = groups.find((q) => Math.abs(v.floor - q[q.length - 1].floor) < 10 && v.x - q[q.length - 1].x < 70)
        if (g) g.push(v)
        else groups.push([v])
      }
      for (const g of groups) {
        if (g.length < 3) continue
        const gaps = g.slice(1).map((v, k) => v.x - g[k].x)
        const ws = g.map((v) => v.w)
        const even = Math.max(...gaps) / Math.min(...gaps) < 1.2 && Math.max(...ws) / Math.min(...ws) < 1.2
        expect(even, `種子 ${seed} 熱泉 ${g.map((v) => v.x.toFixed(0)).join(', ')}`).toBe(false)
      }
    }
    for (const k of [PULSE, CHATTER, GEYSER]) expect(kinds).toContain(k)
  })
})

/** 這座火山第一次「一下爆開」（衝擊波最強）的噴發是第幾秒開始 */
function firstBurst(c: Volcano): number {
  const o = newVolcNow()
  for (let t = 0; t < 600; t += 0.02) {
    const s = volcNow(c, t, o)
    if (s.erupt > 0 && s.type === BURST && s.te < 0.05) return t - s.te
  }
  return NaN
}

/** 一大片水、只有一座火山（火山口在 (0, 0)）：測過熱、氣泡、洞頂 */
function volcWorld(o: Partial<Volcano> = {}, seed?: number): { w: World; c: Volcano } {
  const p = planLevel(1)
  const c: Volcano = {
    x: 0, y: 0, floor: -12, h: 12, halfL: 20, halfR: 20, crater: 2, s: 1.5, period: 22, phase: 0, seed: 77,
    flowL: 0, flowR: 0, fume: 0.5, degas: 0, clock: 77, quiet: 0, lag: 0, lagMax: 0, top: 300, ...o,
  }
  // seed：撞擊照關卡的種子擲會不會故障（換一個種子換一種結果）
  const plan: LevelPlan = { ...p, vents: [], volcanoes: [c], floes: [], veils: [], zones: [], seed: seed ?? p.seed }
  const w = new World(1, 0, plan)
  w.autoPing = false
  w.terrain.sdf = () => 100
  w.terrain.normal = (_x, _y, n) => {
    n.x = 0
    n.y = 1
  }
  return { w, c }
}

/** 火山 c 第一次噴得很兇（erupt > 0.8）是第幾秒 */
function strong(c: Volcano): number {
  const o = newVolcNow()
  for (let t = 0; t < 600; t += 0.05) if (volcNow(c, t, o).erupt > 0.8) return t
  return NaN
}

describe('關卡：危險怎麼影響開船', () => {
  it('被噴發柱噴到：船殼一兩秒就過熱停機（推力、升降、所有的燈全關），離開以後冷下來（停夠久）才重新啟動', () => {
    const { w, c } = volcWorld()
    const t0 = strong(c)
    expect(t0).toBeGreaterThan(0)
    w.teleport(c.x, c.y + 8)
    w.t = t0
    let offAt = NaN
    run(w, 3, () => {
      w.input.x = w.input.y = 1e-4
      // 停在噴發柱裡（不要被推出去）
      w.sub.x = c.x
      w.sub.y = c.y + 8
      w.sub.vx = w.sub.vy = 0
      if (w.off && Number.isNaN(offAt)) offAt = w.t
    })
    expect(offAt - t0).toBeLessThan(2.5)
    expect(w.off).toBe(true)
    expect(w.thrustK).toBe(0)
    expect(w.lampOn).toBe(false)
    expect(w.pose().power).toBe(false)
    expect(w.level!.warning(w)).toContain('過熱停機')
    // 停機的時候按方向鍵沒用
    const vx0 = w.sub.vx
    w.teleport(c.x + 200, c.y + 8)
    w.off = true
    w.offT = SHUT_T
    w.heat = 1
    run(w, 1, () => (w.input.x = 1))
    expect(Math.abs(w.sub.vx - vx0)).toBeLessThan(0.5)
    // 離開噴發柱：冷下來、停夠 SHUT_T 秒才重新啟動
    let back = NaN
    run(w, SHUT_T + 4, () => {
      w.input.x = w.input.y = 1e-4
      if (!w.off && Number.isNaN(back)) back = w.t
    })
    expect(back - (w.t - SHUT_T - 4)).toBeGreaterThan(SHUT_T - 1.05)
    expect(w.off).toBe(false)
    expect(w.heat).toBeLessThan(RESTART)
    // 重新啟動以後緊急冷卻：馬上又在噴發柱裡也不會立刻再停機，有 GRACE 秒逃出去
    w.teleport(c.x, c.y + 8)
    w.off = false
    w.heat = 0.6
    w.grace = GRACE
    w.t = t0
    let hot = 0
    run(w, GRACE - 0.2, () => {
      w.input.x = w.input.y = 1e-4
      w.sub.x = c.x
      w.sub.y = c.y + 8
      w.sub.vx = w.sub.vy = 0
      hot = Math.max(hot, w.heat)
    })
    expect(w.off).toBe(false)
    expect(hot).toBeLessThanOrEqual(GRACE_MAX + 1e-9)
  })

  it('引擎餘熱：重新啟動以後 AFTER_T 秒推進會讓船溫往上爬，全速一直開幾秒又過熱停機、半速慢慢冷下來，過了就沒事', () => {
    const { w, c } = volcWorld()
    // 離火山很遠（環境不會熱），剛冷到可以重新啟動
    const restart = (): void => {
      w.teleport(c.x + 200, c.y + 8)
      w.off = true
      w.offT = 1e-3
      w.heat = RESTART - 0.01
      w.afterHeat = 0
      run(w, 1 / 30, () => (w.input.x = w.input.y = 1e-4))
      expect(w.off).toBe(false)
      expect(w.afterHeat).toBeGreaterThan(AFTER_T - 0.1)
    }
    const hold = (): void => {
      w.sub.x = c.x + 200
      w.sub.y = c.y + 8
      w.sub.vx = w.sub.vy = 0
    }
    // 全速一直開：緊急冷卻（GRACE）一過很快就又停機，在餘熱結束以前
    restart()
    const n0 = w.shutdowns
    let offAt = NaN
    const t0 = w.t
    run(w, AFTER_T, () => {
      w.input.x = 1
      w.input.y = 1e-4
      hold()
      if (w.off && Number.isNaN(offAt)) offAt = w.t - t0
    })
    expect(w.shutdowns).toBe(n0 + 1)
    expect(offAt).toBeGreaterThan(GRACE)
    expect(offAt).toBeLessThan(GRACE + 3)
    // 半速：不會停機，船溫一路往下
    restart()
    const h0 = w.heat
    let hot = 0
    run(w, AFTER_T - 0.5, () => {
      w.input.x = 0.5
      w.input.y = 1e-4
      hold()
      hot = Math.max(hot, w.heat)
    })
    expect(w.off).toBe(false)
    expect(hot).toBeLessThanOrEqual(h0 + 1e-9)
    expect(w.heat).toBeLessThan(h0 - 0.3)
    // 餘熱過了：全速開也不會熱
    run(w, 1, () => hold())
    expect(w.afterHeat).toBe(0)
    const h1 = w.heat
    run(w, 5, () => {
      w.input.x = 1
      w.input.y = 1e-4
      hold()
    })
    expect(w.heat).toBeLessThan(h1)
  })

  it('地熱再怎麼噴都不會過熱停機（船殼最熱一半以下）：火山的危險等級比地熱高很多', () => {
    const p = planLevel(1)
    const plan: LevelPlan = { ...p, volcanoes: [], zones: [] }
    const w = new World(1, 0, plan)
    w.autoPing = false
    w.terrain.sdf = () => 100
    // 一整串熱泉裡最兇的那一個，停在它的正上方 120 秒
    const v = plan.vents.filter((q) => q.dir > 0).reduce((a, q) => (q.power * q.w > a.power * a.w ? q : a))
    let hot = 0
    w.teleport(v.x, v.y + 6)
    run(w, 120, () => {
      w.input.x = w.input.y = 1e-4
      w.sub.x = v.x
      w.sub.y = v.y + 6
      w.sub.vx = w.sub.vy = 0
      hot = Math.max(hot, w.heat)
    })
    expect(hot).toBeGreaterThan(0.1)
    expect(hot).toBeLessThan(0.5)
    expect(w.shutdowns).toBe(0)
  })

  it('火山的氣泡柱（脫氣）：水變輕，潛水艇往下掉；按著 ↑ 還撐得住', () => {
    const { w, c } = volcWorld({ degas: 1 })
    const o = newVolcNow()
    // 沒在噴、也沒在地震的時候
    let t = 0
    while (volcNow(c, t, o).erupt > 0 || o.warn > 0 || o.degas < 0.6) t += 0.1
    w.teleport(c.x, c.y + 10)
    w.t = t
    expect(hazardAt(w.level!.plan, c.x, c.y + 10, 0, 0, t, newHaz()).sink).toBeGreaterThan(2)
    run(w, 1.5, () => (w.input.x = w.input.y = 1e-4))
    expect(w.sub.vy).toBeLessThan(-0.8)
    w.teleport(c.x, c.y + 10)
    w.t = t
    run(w, 1.5, () => {
      w.input.x = 1e-4
      w.input.y = 1
    })
    expect(w.sub.vy).toBeGreaterThan(0.5)
  })

  it('噴發柱、火山彈不會穿過洞頂（不會噴到隔著岩石的上一層）', () => {
    const { w, c } = volcWorld({ s: 3, top: 25 })
    const t0 = strong(c)
    const o = volcNow(c, t0, newVolcNow())
    expect(o.H).toBeLessThan(25)
    const plan = w.level!.plan
    expect(hazardAt(plan, c.x, c.y + 8, 0, 0, t0, newHaz()).burn).toBeGreaterThan(0.5)
    expect(hazardAt(plan, c.x, c.y + 40, 0, 0, t0, newHaz()).burn).toBe(0)
  })

  it('火山彈：一下爆開的時候一顆一顆噴出來，打到會很燙；超級火山的也只飛幾十公尺高', () => {
    const c: Volcano = {
      x: 0, y: 0, floor: -40, h: 40, halfL: 80, halfR: 80, crater: 5, s: 5, period: 50, phase: 0, seed: 3,
      flowL: 0, flowR: 0, fume: 0, degas: 0, clock: 3, quiet: 0, lag: 0, lagMax: 0, top: 1e3,
    }
    const o = newVolcNow()
    const b = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }
    let n = 0
    let top = 0
    for (let t = 0; t < 600; t += 0.05) {
      volcNow(c, t, o)
      for (let k = 0; k < BOMBS; k++) {
        if (!bombAt(o, k, b)) continue
        n++
        top = Math.max(top, b.y - c.y)
      }
    }
    expect(n).toBeGreaterThan(100)
    expect(top).toBeGreaterThan(20)
    expect(top).toBeLessThan(90)
  })


  it('熱泉往上推、冷泉只往下帶一點點（不推斜，主要是冷）；只噴到船的一頭那一頭被推起來；平平的船身不會被亂流左右甩；往上衝到上限就不再推', () => {
    const H = newHaz()
    const o = newVentNow()
    for (const seed of [1, 2, 3]) {
      const plan = planLevel(seed)
      for (const v of plan.vents) {
        let t = 0
        while (t < 200 && ventNow(v, t, o).a < 0.5) t += 0.05
        if (t >= 200) continue
        // 只看這一個（旁邊的熱泉、冷泉、火山不算：一串熱泉擠在一起，旁邊的也會推）；熱泉連海流也不算，冷泉留著冷水
        const p: LevelPlan = { ...plan, vents: [v], volcanoes: [], zones: v.dir > 0 ? [] : plan.zones }
        if (v.dir > 0) {
          // 細的熱水柱推得少（只噴到船身的一小段），粗的推很大力
          const up = hazardAt(p, v.x, v.y + 5, 0, 0, t, H).ay
          expect(up, `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(v.w >= 2 ? 2 : 0.3)
          expect(H.heat).toBeGreaterThan(0)
          // 往上衝得比每一個熱泉的上限都快：不再推
          expect(hazardAt(p, v.x, v.y + 5, 0, 20, t, H).ay).toBeCloseTo(0, 6)
          // 只噴到一頭：那一頭被推起來（每一段船身照它那裡的水流算阻力，hydro.ts 的 hullSpin；
          // 船在熱泉右邊的話左邊那一頭被推起來 = 順時針 = 負的），正對著噴的話兩頭差不多，轉得少很多
          const spin = (dx: number): number => hullSpin(hazardAt(p, v.x + dx, v.y + 5, 0, 0, t, H).wy, 0, 0, 0, 1)
          const sr = spin(10)
          const sl = spin(-10)
          expect(sr, `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeLessThan(0)
          expect(sl, `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(0)
          expect(Math.abs(spin(0)), `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeLessThan(0.5 * Math.max(-sr, sl))
          // 亂流：平平的船身只有船頭擋到旁邊來的水，幾乎推不動（不會被左右甩）；斜起來才被橫著沖
          // （只看還在用力噴的時候：一下一下的那種很快就停了）
          const side = (ang: number): number => {
            let m = 0
            for (let k = 0; k < 40; k++) {
              if (ventNow(v, t + k * 0.05, o).a < 0.4) continue
              m = Math.max(m, Math.abs(hazardAt(p, v.x, v.y + 5, 0, 0, t + k * 0.05, H, false, ang).ax))
            }
            return m
          }
          const flat = side(0)
          expect(flat, `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeLessThan(0.01 * up)
          if (flat > 1e-6) expect(side(1), `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(10 * flat)
        } else {
          // 冷泉：鹵水靠比較重慢慢往下沉，只往下帶一點點（BRINE_PUSH），主要是很冷（螺旋槳很快結冰）
          const ay = hazardAt(p, v.x, v.y - 8, 0, 0, t, H).ay
          expect(ay, `種子 ${seed} 冷泉 ${v.x.toFixed(0)}`).toBeLessThan(-0.1)
          expect(ay, `種子 ${seed} 冷泉 ${v.x.toFixed(0)}`).toBeGreaterThan(-1.5)
          expect(H.cold).toBeGreaterThan(0.15)
          // 不推斜：鹵水慢慢往下滴，只碰到船頭、船尾也不轉（不會被鹵水弄翻）
          for (const dx of [10, -10]) {
            hazardAt(p, v.x + dx, v.y - 8, 0, 0, t, H)
            expect(H.tq).toBe(0)
            expect(H.wy.every((q) => q === 0)).toBe(true)
          }
        }
      }
    }
  })

  it('噴發柱照真的物理推船身（每一段的阻力）：正中間整艘持平往上衝，偏一邊的話那一頭翹起來，偏越多越斜', () => {
    const { w, c } = volcWorld({ s: 5 })
    const t0 = strong(c)
    let up = 0
    const most = (dx: number): number => {
      w.teleport(c.x - dx, c.y + 10)
      // 只看推斜（撞擊不要造成故障；teleport 會清掉，所以放在後面）
      w.faults.rearm.fill(Infinity)
      w.t = t0 - 0.5
      let m = 0
      up = 0
      run(w, 3, () => {
        w.input.x = w.input.y = 1e-4
        if (Math.abs(w.tilt) > Math.abs(m)) m = w.tilt
        up = Math.max(up, w.sub.vy)
      })
      return m
    }
    // 噴發柱在船身正下方：兩頭的水流差不多，幾乎不轉，整艘往上衝
    expect(Math.abs(most(0))).toBeLessThan(0.1)
    expect(up).toBeGreaterThan(8)
    // 噴在右邊（船頭那邊）右邊那一頭翹起來、噴在左邊（船尾）左邊那一頭翹起來
    const r6 = most(6)
    expect(r6).toBeGreaterThan(0.35)
    expect(most(-6)).toBeLessThan(-0.35)
    expect(most(10)).toBeGreaterThan(r6)
  }, 60_000)

  it('火山彈照真的動量：幾噸重的石頭推不太動一千噸的潛水艇；打在船頭讓船身轉，打在重心不轉', () => {
    const c: Volcano = {
      x: 0, y: 0, floor: -40, h: 40, halfL: 80, halfR: 80, crater: 5, s: 5, period: 50, phase: 0, seed: 3,
      flowL: 0, flowR: 0, fume: 0, degas: 0, clock: 3, quiet: 0, lag: 0, lagMax: 0, top: 1e3,
    }
    const p: LevelPlan = { ...planLevel(1), vents: [], volcanoes: [c], zones: [], cliffs: [] }
    const o = newVolcNow()
    const b = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }
    const b2 = { ...b }
    const H = newHaz()
    let n = 0
    for (let t = 0; t < 600 && n < 5; t += 0.05) {
      // 只看一顆火山彈（衝擊波也會推、讓船身轉；附近沒有別顆；不在噴發柱裡）
      if (volcNow(c, t, o).sh > 0) continue
      for (let k = 0; k < BOMBS; k++) {
        if (!bombAt(o, k, b) || Math.abs(b.vy) < 3) continue
        let alone = true
        for (let j = 0; j < BOMBS; j++) if (j !== k && bombAt(o, j, b2) && Math.hypot(b2.x - b.x, b2.y - b.y) < 30) alone = false
        if (!alone) continue
        hazardAt(p, b.x - 10, b.y, 0, 0, t, H)
        if (!H.bomb || H.wy.some((q) => q !== 0)) continue
        n++
        // 打在右邊那一頭（船頭）：往上飛的話右邊那一頭被推起來（逆時針，正的），往下掉的話被推下去
        expect(Math.sign(H.tq)).toBe(Math.sign(b.vy))
        expect(Math.hypot(H.ax, H.ay)).toBeGreaterThan(0)
        expect(Math.hypot(H.ax, H.ay)).toBeLessThan(3)
        const end = Math.abs(H.tq)
        // 打在重心
        hazardAt(p, b.x - U_G, b.y, 0, 0, t, H)
        expect(H.bomb).toBe(1)
        expect(Math.abs(H.tq)).toBeLessThan(0.05 * end)
      }
    }
    expect(n).toBeGreaterThan(0)
  })

  it('大火山一下爆開：衝擊波把潛水艇推開好幾公尺、引擎熄火（推力剩三成）、探照燈一閃一閃', () => {
    let seed = 0
    let c: Volcano | undefined
    for (seed = 1; seed <= 20 && !c; seed++) c = planLevel(seed).volcanoes.find((v) => v.s > 2 && !Number.isNaN(firstBurst(v)))
    expect(c).toBeDefined()
    const w = new World(seed - 1, 0, planLevel(seed - 1))
    w.terrain.sdf = () => 100
    w.autoPing = false
    const v = w.level!.plan.volcanoes.find((q) => q.x === c!.x)!
    const t0 = firstBurst(v)
    // 噴發柱、火山彈打不到（會過熱停機），衝擊波打得到的地方
    w.teleport(v.x + 30, v.y + 6 - BODY_MID)
    // 這裡只看衝擊波本身（撞擊引起的故障在 fault.test.ts 測；teleport 會清掉，所以放在後面）
    w.faults.rearm.fill(Infinity)
    w.t = t0 - 0.3
    const x0 = w.sub.x
    let stalled = false
    let dark = false
    let minK = 1
    run(w, 2.5, () => {
      w.input.x = 1e-4
      w.input.y = 1e-4
      if (w.stall > 0) stalled = true
      if (w.stall > 0 && !w.lamp) dark = true
      minK = Math.min(minK, w.thrustK)
    })
    expect(w.sub.x - x0).toBeGreaterThan(3)
    expect(stalled).toBe(true)
    expect(dark).toBe(true)
    expect(minK).toBeCloseTo(STALL_K, 5)
  })

  it('被火山打到船殼也受損（跟撞岩壁同一個量表，儀表閃一下）；熱泉噴不會', () => {
    let seed = 0
    let c: Volcano | undefined
    for (seed = 1; seed <= 20 && !c; seed++) c = planLevel(seed).volcanoes.find((v) => v.s > 2 && !Number.isNaN(firstBurst(v)))
    seed--
    const hurt = (dx: number): World => {
      const w = new World(seed, 0, planLevel(seed))
      w.terrain.sdf = () => 100
      w.autoPing = false
      const v = w.level!.plan.volcanoes.find((q) => q.x === c!.x)!
      w.teleport(v.x + dx, v.y + 6 - BODY_MID)
      // 只看損傷（撞擊引起的故障在 fault.test.ts 測）
      w.faults.rearm.fill(Infinity)
      w.t = firstBurst(v) - 0.3
      run(w, 2.5, () => {
        w.input.x = 1e-4
        w.input.y = 1e-4
      })
      return w
    }
    // 衝擊波掃過（30 公尺）、再遠一點還會被火山彈打到（70 公尺）
    for (const dx of [30, 70]) {
      const w = hurt(dx)
      expect(w.dent, `${dx} 公尺`).toBeGreaterThan(0.02)
      expect(w.dentHit).toBeGreaterThan(0.01)
    }
    // 熱泉：一直被噴、往上推，船殼不會受損（地熱只會推、燙，不會撞壞船）
    const plan = planLevel(1)
    const v = plan.vents.find((q) => q.dir > 0)!
    const o = newVentNow()
    let t = 0
    while (t < 300 && ventNow(v, t, o).a < 0.5) t += 0.05
    const w = new World(1, 0, { ...plan, vents: [v], volcanoes: [] })
    w.terrain.sdf = () => 100
    w.autoPing = false
    w.teleport(v.x + 8, v.y + 3 - BODY_MID)
    w.t = t
    run(w, 4, () => {
      w.input.x = 1e-4
      w.input.y = -1
    })
    expect(w.dent).toBe(0)
  })

  it('冷的水裡螺旋槳結冰：越結越多、推力變小、開不快；全速前後切換震掉一些（3 秒一次）；離開冷水慢慢化掉', () => {
    const top = (w: World): number => {
      run(w, 20, () => {
        w.input.x = 1
        w.input.y = 1e-4
      })
      return w.sub.vx
    }
    const warm = top(sea({}))
    const w = sea({ cold: 1 })
    // 這裡只看螺旋槳的冰（很冷的水裡船殼也會結冰；冰封在 fault.test.ts 測）：不讓它凍住
    w.faults.rearm.fill(Infinity)
    const cold = top(w)
    expect(w.icing).toBeGreaterThan(0.8)
    expect(w.thrustK).toBeCloseTo((1 - ICE_LOSS * w.icing) * (1 - HULL_LOSS * w.hullIce), 6)
    expect(cold).toBeLessThan(0.75 * warm)
    // 有點冷的水只結一層薄冰
    const mild = sea({ cold: 0.3 })
    top(mild)
    expect(mild.icing).toBeGreaterThan(0.2)
    expect(mild.icing).toBeLessThan(0.45)
    // 震冰
    const swing = (): void => {
      run(w, 0.4, () => {
        w.input.x = 1
      })
      run(w, 0.5, () => {
        w.input.x = -1
      })
    }
    const before = w.icing
    swing()
    expect(before - w.icing).toBeGreaterThan(0.15)
    // 馬上再震一次：還不行
    const again = w.icing
    swing()
    expect(w.icing).toBeGreaterThan(again - 0.02)
    run(w, SHAKE_EVERY)
    const third = w.icing
    swing()
    expect(third - w.icing).toBeGreaterThan(0.1)
    // 離開冷水：慢慢化
    w.level!.plan.zones[0].cold = 0
    const melt0 = w.icing
    run(w, 10, () => {
      w.input.x = 1e-4
    })
    expect(melt0 - w.icing).toBeGreaterThan(0.3)
  })

  it('海流：放開會被水帶走；逆著海流開比較慢', () => {
    const drift = sea({ fx: 2.5 })
    run(drift, 12, () => {
      drift.input.x = 1e-4
      drift.input.y = 1e-4
    })
    expect(drift.sub.vx).toBeGreaterThan(2)
    expect(drift.sub.x - drift.level!.plan.start.x).toBeGreaterThan(15)
    const still = sea({})
    const against = sea({ fx: -3 })
    for (const w of [still, against]) {
      run(w, 15, () => {
        w.input.x = 1
        w.input.y = 1e-4
      })
    }
    expect(against.sub.vx).toBeLessThan(still.sub.vx - 2)
  })

  it('泥沙跟著潛水艇那裡的海流飄：World.drift 照海流累計（往右的海流往右飄，沒有海流不動）；畫面的泥沙整片移 drift 公尺', () => {
    const right = sea({ fx: 2.5, fog: 0.8 })
    const left = sea({ fx: -3, fog: 0.8 })
    const still = sea({ fog: 0.8 })
    for (const w of [right, left, still]) run(w, 4)
    expect(right.drift).toBeCloseTo(2.5 * 4, 1)
    expect(left.drift).toBeCloseTo(-3 * 4, 1)
    expect(still.drift).toBe(0)
    // drift = d、潛水艇在 d 的時候在 x + d 看到的，跟 drift = 0、潛水艇在 0 的時候在 x 看到的一樣（泥沙團、紋路一起移）
    const p = planLevel(1)
    const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog: 0.8, smoke: 0, ice: 0, top: 0, cold: 0, fx: 2.5, fy: 0, gust: 0, surge: 0, seed: 3 }
    const plan: LevelPlan = { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [zone], charges: [] }
    const c: EnvCell = { m: 0, v: 0, mat: 0, shaft: 0, a: 0 }
    const E0 = frameEnv(plan, 5, 0, 0, -100, 100, -60, 60, 1, 0, 0, new EnvFrame(), 0)
    const d = 7.3
    const E1 = frameEnv(plan, 5, d, 0, -100 + d, 100 + d, -60, 60, 1, d, 0, new EnvFrame(), d)
    const E2 = frameEnv(plan, 5, d, 0, -100 + d, 100 + d, -60, 60, 1, d, 0, new EnvFrame(), 0)
    let diff = 0
    let spread = 0
    for (let k = 0; k < 40; k++) {
      const x = -40 + k * 2.1
      const y = -12 + (k % 7) * 3.7
      const a = envCell(E0, x, y, 0.3, c).v
      diff = Math.max(diff, Math.abs(envCell(E1, x + d, y, 0.3, c).v - a))
      spread = Math.max(spread, Math.abs(envCell(E2, x + d, y, 0.3, c).v - a))
    }
    expect(diff).toBeLessThan(1e-9)
    // 潛水艇一樣在 d、但泥沙沒有跟著移（drift = 0）的話就不一樣：相等是因為泥沙跟著海流移了
    expect(spread).toBeGreaterThan(0.01)
  })

  it('濁流：一大團泥沙沿著通道沖過來，前緣的水流很急、推不動', () => {
    const H = newHaz()
    const s: SurgeNow = { x: 0, w: 20, a: 0, dir: 1 }
    let found = 0
    for (let seed = 1; seed <= 10; seed++) {
      const p = planLevel(seed)
      for (const z of p.zones) {
        if (z.surge <= 0) continue
        // 前緣（很濃的那一團）在水域中間的時候
        let t = 0
        while (t < 300 && (surgeNow(z, t, s).a < 0.6 || s.x < z.x0 + 20 || s.x > z.x1 - 20)) t += 0.1
        if (t >= 300) continue
        hazardAt(p, s.x, (z.y0 + z.y1) / 2 - BODY_MID, 0, 0, t, H)
        expect(Math.abs(H.ux), `種子 ${seed}`).toBeGreaterThan(3)
        expect(H.drag, `種子 ${seed}`).toBeGreaterThan(0.2)
        found++
      }
    }
    expect(found).toBeGreaterThan(3)
  })

  it('混濁的水：離潛水艇越遠越看不到（很濁的地方 30 公尺外暗掉一大半，但不會整片黑掉：MURK），清的水看得很遠', () => {
    const p = planLevel(1)
    const E = new EnvFrame()
    const c: EnvCell = { m: 0, v: 0, mat: 0, shaft: 0, a: 0 }
    const murk = (fog: number, d: number): number => {
      const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog, smoke: 0, ice: 0, top: 0, cold: fog > 0 ? 0 : 0.001, fx: 0, fy: 0, gust: 0, surge: 0, seed: 3 }
      const plan: LevelPlan = { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [zone], charges: [] }
      frameEnv(plan, 5, 0, 0, -100, 100, -60, 60, 1, 0, 0, E)
      let sum = 0
      for (let k = 0; k < 64; k++) {
        const a = (k / 64) * Math.PI * 2
        sum += envCell(E, d * Math.cos(a), d * Math.sin(a), 1, c).m
      }
      return sum / 64
    }
    expect(murk(1, 3)).toBeLessThan(0.3)
    expect(murk(1, 30)).toBeGreaterThan(0.55)
    expect(murk(1, 30)).toBeGreaterThan(murk(1, 3) + 0.4)
    // 濁水只是難開：再濁也看得到一點
    expect(murk(1.3, 30)).toBeGreaterThan(murk(1, 30))
    expect(murk(1.3, 30)).toBeLessThan(0.9)
    expect(murk(0.45, 30)).toBeLessThan(murk(1.3, 30))
    expect(murk(0, 30)).toBeLessThan(0.1)
  })

  it('濁水開燈的反光：泥沙被照亮，船的四周一團白茫茫，聲納看到的東西也被蓋掉（開燈反而看不遠）；關燈、清的水不會', () => {
    const p = planLevel(1)
    const E = new EnvFrame()
    const c: EnvCell = { m: 0, v: 0, mat: 0, shaft: 0, a: 0 }
    /** 離潛水艇 d 公尺那一圈平均：霧自己多亮（v）、聲納看到的被擋多少（a） */
    const ring = (fog: number, glare: number, d: number): { v: number; a: number } => {
      const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog, smoke: 0, ice: 0, top: 0, cold: fog > 0 ? 0 : 0.001, fx: 0, fy: 0, gust: 0, surge: 0, seed: 3 }
      const plan: LevelPlan = { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [zone], charges: [] }
      frameEnv(plan, 5, 0, 0, -100, 100, -60, 60, 1, 0, 0, E)
      E.glare = glare
      let v = 0
      let a = 0
      for (let k = 0; k < 64; k++) {
        const q = (k / 64) * Math.PI * 2
        envCell(E, d * Math.cos(q), d * Math.sin(q), 1, c)
        v += c.v
        a += c.a
      }
      return { v: v / 64, a: a / 64 }
    }
    const off = ring(1, 0, 12)
    const on = ring(1, 1, 12)
    expect(on.v).toBeGreaterThan(off.v + 0.04)
    // 聲納：平常霧只擋三成多（聲波穿得過去），開燈的時候泥沙那一份被反光蓋掉，二十幾公尺外大部分看不到
    expect(off.a).toBeLessThan(0.35)
    expect(on.a).toBeGreaterThan(Math.max(off.a + 0.2, 2 * off.a))
    expect(ring(1, 1, 24).a).toBeGreaterThan(0.6)
    expect(on.a).toBeLessThanOrEqual(0.95)
    // 船身旁邊（1 公尺以內）不亮：看得到船；很遠的地方淡掉
    expect(ring(1, 1, 0.5).v - ring(1, 0, 0.5).v).toBeLessThan(0.02)
    expect(ring(1, 1, 90).v - ring(1, 0, 90).v).toBeLessThan(0.5 * (on.v - off.v))
    // 清的水開燈不會反光
    const c0 = ring(0, 0, 12)
    const c1 = ring(0, 1, 12)
    expect(c1.v).toBeCloseTo(c0.v, 6)
    expect(c1.a).toBeCloseTo(c0.a, 6)
  })
})

describe('關卡：到了就過關、畫面', () => {
  it('發光的路標：每一關都有；很淡，關燈以後眼睛慢慢適應黑暗才整個亮起來，一開燈馬上看不到', () => {
    for (const seed of [1, 2, 3]) expect(planLevel(seed).lumes.length, `種子 ${seed}`).toBeGreaterThan(0)
    expect(lumeK(0)).toBeCloseTo(LUME_LIT, 9)
    expect(lumeK(1)).toBe(1)
    const w = level(1)
    const L = w.level!
    const lu = L.plan.lumes[0]
    // 船停在離路標最近的路線上
    const q = { x: 0, y: 0 }
    let best = 0
    let bd = Infinity
    for (let s = 0; s < L.length; s += 2) {
      L.pointAt(s, q)
      const d = Math.hypot(q.x - lu.x, q.y - lu.y)
      if (d < bd) {
        bd = d
        best = s
      }
    }
    L.pointAt(best, q)
    w.teleport(q.x, q.y, lu.x > q.x ? 1 : -1)
    const r = new Renderer()
    const glow = (): number => {
      const f = r.render(w, 160, 48)
      let sum = 0
      for (let i = 0; i < f.sm.length; i++) if (f.sm[i] === MAT.LUME) sum += f.sv[i]
      return sum
    }
    // 關燈：眼睛 DARK_IN 秒適應黑暗
    w.sub.light = false
    run(w, 0.4, () => (w.input.x = w.input.y = 1e-4))
    expect(w.dark).toBeGreaterThan(0)
    expect(w.dark).toBeLessThan(1)
    run(w, DARK_IN, () => (w.input.x = w.input.y = 1e-4))
    expect(w.dark).toBe(1)
    const dark = glow()
    expect(dark).toBeGreaterThan(5)
    // 開燈：DARK_OUT 秒就看不太到了
    w.sub.light = true
    run(w, DARK_OUT + 0.05, () => (w.input.x = w.input.y = 1e-4))
    expect(w.dark).toBe(0)
    expect(glow()).toBeLessThan(0.2 * dark)
  })

  it('潛水艇開進目的地那一圈就過關，時間停在那一刻', () => {
    const w = level(3)
    const L = w.level!
    run(w, 1)
    expect(L.done).toBe(false)
    const g = L.plan.goal
    w.teleport(g.x - GOAL_R + 2, g.y)
    run(w, 0.5)
    expect(L.done).toBe(true)
    const at = L.doneAt
    run(w, 1)
    expect(L.doneAt).toBe(at)
  })

  it('畫面：火山、冰層、熱泉的蒸氣、冷泉的鹵水、目的地都畫進 Field（有自己的材質），自由探索沒有', () => {
    const r = new Renderer()
    const mats = (w: World): Set<number> => new Set(r.render(w, 160, 48).mat)
    /** 潛水艇放在 (x, y) 附近、船頭朝右（探照燈照右邊），時間跳到 t（同一個世界重複用：地形算過的塊不用重算） */
    const worlds = new Map<number, World>()
    const at = (seed: number, x: number, y: number, t: number): World => {
      const w = worlds.get(seed) ?? level(seed)
      worlds.set(seed, w)
      w.teleport(x, y, 1)
      w.t = t
      r.render(w, 160, 48)
      run(w, 0.2)
      return w
    }
    const w = level(1)
    const plan = w.level!.plan
    // 火山（噴發的時候）
    const c = plan.volcanoes[0]
    const vo = newVolcNow()
    let tc = 0
    while (volcNow(c, tc, vo).erupt < 0.5) tc += 0.05
    expect(mats(at(1, c.x - 25, c.y + 8, tc)).has(MAT.LAVA)).toBe(true)
    // 熔岩流：山坡上一條條發亮的熔岩（拿掉熔岩流的話少很多）
    const cf = plan.volcanoes.find((v) => v.flowL > 15 || v.flowR > 15)!
    const side = cf.flowL > cf.flowR ? -1 : 1
    const fL = Math.max(cf.flowL, cf.flowR)
    const xf = cf.x + side * 0.5 * fL
    const yf = cf.floor + cf.h - (cf.h / (side < 0 ? cf.halfL : cf.halfR)) * 0.5 * fL + 14
    const lavaN = (flows: boolean): number => {
      const wa = at(1, xf, yf, 3)
      const cv = wa.level!.plan.volcanoes.find((v) => v.x === cf.x)!
      const [l0, r0] = [cv.flowL, cv.flowR]
      if (!flows) cv.flowL = cv.flowR = 0
      const f = r.render(wa, 160, 48)
      cv.flowL = l0
      cv.flowR = r0
      return f.sm.reduce((a, m) => a + (m === MAT.LAVA ? 1 : 0), 0)
    }
    expect(lavaN(true)).toBeGreaterThan(lavaN(false) + 20)
    // 冰層（冰牆、冰的岩石）
    const ice = plan.zones.find((z) => z.ice > 0)!
    const xi = (ice.x0 + ice.x1) / 2
    const mi = mats(at(1, xi, routeYAt(plan, xi, ice.top - 30, ice.top), 3))
    expect(mi.has(MAT.ICE) || mi.has(MAT.ICE_FG)).toBe(true)
    // 熱泉的蒸氣、冷泉的鹵水（噴的時候；很濁的水裡看不到，不算）
    const vn = newVentNow()
    // 每種（熱泉、冷泉）各挑幾個看（全部看太久：每換一個地方地形要重算）
    const seen = [0, 0]
    for (const v of plan.vents) {
      // 很濁、霧很濃的水裡看不到（霧的邊緣還有左右 15、上下 10 公尺慢慢變淡）
      if (plan.zones.some((z) => z.fog > 0.3 && v.x > z.x0 - 15 && v.x < z.x1 + 15 && v.y > z.y0 - 10 && v.y < z.y1 + 10)) continue
      if (seen[v.dir > 0 ? 0 : 1]++ >= 6) continue
      let t = 0
      while (t < 200 && ventNow(v, t, vn).a < 0.7) t += 0.05
      if (t >= 200) continue
      const m = mats(at(1, v.x + 8, v.dir > 0 ? v.y + 4 : v.y - 12, t))
      expect(m.has(v.dir > 0 ? MAT.STEAM : MAT.BRINE), `熱泉 ${v.x.toFixed(0)}`).toBe(true)
    }
    // 目的地
    const L = w.level!
    const g = { x: 0, y: 0 }
    L.pointAt(L.length - 15, g)
    expect(mats(at(1, g.x, g.y, 2)).has(MAT.BEACON)).toBe(true)
    // 自由探索
    const free = new World(1, 0)
    for (const m of [MAT.LAVA, MAT.ICE, MAT.ICE_FG, MAT.BEACON, MAT.SILT, MAT.BRINE, MAT.DEBRIS]) expect(mats(free).has(m)).toBe(false)
  }, 150_000)
})
