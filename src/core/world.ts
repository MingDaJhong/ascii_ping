/**
 * 世界：時間、地形、潛水艇、鏡頭、聲納的 ping、氣泡、魚、回波。step(dt) 往前走一格；畫面（render.ts）只讀不改。
 *
 * 潛水艇刻意做得很簡單（之後做成遊戲再加）：
 * - 左右是推進器（油門 -1～1，有慣性、水的阻力），上下是壓艙水，船頭跟著升降的速度微微抬起、壓低。
 *   手感要跟手：按下去很快就有反應，放開就反推停下來（不會一直滑、一直飄），參數在下面的 THRUST、LIFT…
 * - 碰到岩壁就沿著法向量推出來，往牆裡的速度去掉（不會穿牆，也沒有損傷）
 * - 沒在操作的時候自動駕駛：往右巡航，照地形的通道（Terrain.pathY，一定過得去）升降
 * - 自動聲納：每 autoEvery 秒發一次 ping；手動發的話，自動的計時從那時候重新算
 */
import { Blips, Bubbles, fishNear, type Fish } from './ocean'
import { cast, LIFE, Ping, RANGE, ringAmp, SPEED, updateEcho } from './sonar'
import { DOME_U, HULL_R, toWorld, type SubPose } from './sub'
import { Terrain } from './terrain'

export interface Sub {
  x: number
  y: number
  vx: number
  vy: number
  pitch: number
  prop: number
  propSpeed: number
  /** 油門（-1～1，正的往船頭） */
  throttle: number
  light: boolean
}

/**
 * 推進器：加速度 = 油門 × THRUST − 水的阻力（DRAG1 × 速度 + DRAG2 × 速度²）。
 * 全速大約 6.9 m/s（13 節多），自動駕駛巡航（油門 CRUISE）大約 4.6 m/s（9 節）。
 * 最高速度一樣的話，推力、阻力都大一點，速度就比較快跟上油門（全速附近不到 1 秒）：手感才不會黏黏的
 */
const THRUST = 6
const DRAG1 = 0.45
const DRAG2 = 0.06
/** 自動駕駛的油門 */
const CRUISE = 0.55
/** 油門多快跟上操作（每秒）：太慢的話，按下去要等一下才開始加速 */
const THROTTLE_RATE = 6
/** 壓艙水（升降）：按著最快 LIFT / VDRAG（約 2.2 m/s），不到 1 秒就追上 */
const LIFT = 2.6
const VDRAG = 1.2
/**
 * 手動的時候放開方向鍵：多出來的阻力（反推、排水），滑一下就停。
 * 沒有的話全速放開要滑 20 幾公尺、放開 ↑ 還會再往上飄，很難停在想要的地方
 */
const BRAKE_X = 0.4
const BRAKE_Y = 1.6
/**
 * 自動駕駛往前看多遠（公尺）：對準這麼遠的通道高度。升降反應快，看太遠的話下坡時會太早往下壓，
 * 船尾被後面比較高的地板刮到（16 個種子各開 1800 公尺試過：14 公尺都不會碰到岩壁，22 公尺會）
 */
const SIGHT = 14
/** 船身加指揮塔、桅杆的上下中間（局部座標 v；龍骨 -4.6，桅杆頂 12.4） */
const BODY_MID = 3.9

/** 碰撞檢查用的點（局部座標 u、v 和半徑）：沿著船身、指揮塔、上下的舵 */
const PROBES: [number, number, number][] = [
  [-13.5, 0, 1.7], [-9, 0, 3.2], [-4, 0, 3.7], [1, 0, 3.7], [6, 0, 3.7], [10.5, 0, 3.2], [14, 0, 2.1],
  [1, HULL_R + 2.6, 2.7], [1.5, HULL_R + 6.5, 1.0], [-14, 2.6, 1.2], [-14, -2.4, 1.2],
]

export class World {
  t = 0
  readonly terrain: Terrain
  readonly sub: Sub
  readonly cam = { x: 0, y: 0 }
  readonly pings: Ping[] = []
  pingCount = 0
  lastPing = -Infinity
  autoPing = true
  autoEvery = 5
  nextPing = 0.8
  readonly bubbles = new Bubbles()
  readonly blips = new Blips()
  readonly fish: Fish[] = []
  fishN = 0
  /** 玩家的操作（-1～1，x 往右、y 往上）；放開超過 MANUAL_HOLD 秒就回到自動駕駛 */
  readonly input = { x: 0, y: 0 }
  manualUntil = -Infinity
  /** 畫面看得到多寬（公尺）：鏡頭照這個決定往前多看一點 */
  viewW = 110
  /** 剛剛有沒有撞到岩壁（畫面可以晃一下、HUD 顯示） */
  bump = 0
  private stuck = 0
  private reverseUntil = -Infinity
  private bubbleAcc = 0
  private camReady = false
  private readonly tmp = { x: 0, y: 0 }
  private readonly nrm = { x: 0, y: 0 }
  private readonly poseOut: SubPose = { x: 0, y: 0, pitch: 0, prop: 0, propSpeed: 0, t: 0, light: true, pingAge: Infinity }

  constructor(seed = 1, x = 0) {
    this.terrain = new Terrain(seed)
    const y = this.terrain.pathY(x) - BODY_MID
    this.sub = { x, y, vx: 4.5, vy: 0, pitch: 0, prop: 0, propSpeed: 7, throttle: CRUISE, light: true }
    this.terrain.prefetch(x - 180, x + 200, Infinity)
  }

  static readonly MANUAL_HOLD = 8

  /** 畫面用的姿勢：加上一點上下浮動、俯仰的晃動（不影響碰撞） */
  pose(): SubPose {
    const s = this.sub
    const t = this.t
    const p = this.poseOut
    p.x = s.x
    p.y = s.y + 0.16 * Math.sin(t * 0.8) + 0.06 * Math.sin(t * 1.9 + 1)
    p.pitch = s.pitch + 0.012 * Math.sin(t * 0.55)
    p.prop = s.prop
    p.propSpeed = s.propSpeed
    p.t = t
    p.light = s.light
    p.pingAge = t - this.lastPing
    return p
  }

  /** 發一個 ping（太密的話不發，回傳 false） */
  ping(): boolean {
    if (this.t - this.lastPing < 0.45) return false
    toWorld(this.pose(), DOME_U, 0, this.tmp)
    const p = new Ping(++this.pingCount, this.tmp.x, this.tmp.y, this.t)
    cast(p, this.terrain)
    this.pings.push(p)
    this.lastPing = this.t
    this.nextPing = this.t + this.autoEvery
    return true
  }

  /** 是不是自動駕駛中 */
  get autopilot(): boolean {
    return this.t >= this.manualUntil
  }

  step(dt: number): void {
    dt = Math.min(0.1, Math.max(0, dt))
    this.t += dt
    const t = this.t
    const s = this.sub
    const { input, terrain } = this
    if (input.x !== 0 || input.y !== 0) this.manualUntil = t + World.MANUAL_HOLD

    let throttle: number
    let lift: number
    let brakeX = 0
    let brakeY = 0
    if (this.autopilot) [throttle, lift] = this.drive(dt)
    else {
      throttle = input.x
      lift = input.y
      if (throttle === 0) brakeX = BRAKE_X
      if (lift === 0) brakeY = BRAKE_Y
    }
    s.throttle += (throttle - s.throttle) * Math.min(1, dt * THROTTLE_RATE)
    const ax = s.throttle * THRUST - s.vx * (DRAG1 + brakeX + DRAG2 * Math.abs(s.vx))
    const ay = lift * LIFT - s.vy * (VDRAG + brakeY)
    s.vx += ax * dt
    s.vy += ay * dt
    s.x += s.vx * dt
    s.y += s.vy * dt
    this.collide(dt)
    const pitch = Math.max(-0.14, Math.min(0.14, s.vy * 0.06))
    s.pitch += (pitch - s.pitch) * Math.min(1, dt * 1.2)
    const spin = 1.2 + 11 * s.throttle
    s.propSpeed += (spin - s.propSpeed) * Math.min(1, dt * 3)
    s.prop += s.propSpeed * dt

    // 螺旋槳的氣泡：轉得越快冒越多
    const pose = this.pose()
    this.bubbleAcc += (1 + 9 * Math.abs(s.throttle)) * dt
    while (this.bubbleAcc >= 1) {
      this.bubbleAcc--
      const k = this.bubbles.n + this.pingCount * 7 + Math.floor(t * 1000)
      const rnd = (m: number): number => ((Math.sin(k * 12.9898 + m * 78.233) * 43758.5453) % 1 + 1) % 1
      toWorld(pose, -16.9 + rnd(1) * 0.6, (rnd(2) - 0.5) * 4.6, this.tmp)
      const back = -Math.sign(s.throttle || 1) * (0.6 + 1.6 * Math.abs(s.throttle))
      this.bubbles.spawn(this.tmp.x, this.tmp.y, back + s.vx * 0.3 + (rnd(3) - 0.5), (rnd(4) - 0.3) * 0.6, 0.06 + 0.12 * rnd(5) ** 2, 2.2 + 2.5 * rnd(6))
    }
    this.bubbles.step(dt, terrain)

    // 聲納
    if (this.autoPing && t >= this.nextPing) this.ping()
    this.fishN = fishNear(terrain, s.x - RANGE, s.x + RANGE, t, this.fish)
    for (let k = 0; k < this.pings.length; k++) {
      const p = this.pings[k]
      if (t - p.t0 > LIFE) {
        this.pings.splice(k--, 1)
        continue
      }
      // 魚：波前這一格掃過的，在牠現在的位置留下回波
      const r0 = p.lastR
      const r1 = Math.min(RANGE, p.radius(t))
      if (r1 > r0) {
        for (let f = 0; f < this.fishN; f++) {
          const fi = this.fish[f]
          const dx = fi.x - p.ox
          const dy = fi.y - p.oy
          const r = Math.hypot(dx, dy)
          if (r >= r0 && r < r1 && p.shade(dx, dy, r) > 0.5) this.blips.add(fi.x, fi.y, p.t0 + r / SPEED, ringAmp(r) * 0.9 + 0.2)
        }
      }
      updateEcho(terrain, p, t)
    }
    this.blips.prune(t)

    this.follow(dt)
    // 地形：附近（含聲納的範圍）先算好，太遠的丟掉。一塊要算十幾毫秒，所以每一步只算一點（大約 1.5 毫秒）
    terrain.prefetch(s.x - RANGE - 40, s.x + RANGE + 60, 1.5)
    if (terrain.size > 24) terrain.prune(s.x - RANGE - 120, s.x + RANGE + 140)
  }

  /**
   * 自動駕駛：回傳 [油門, 升降]。照地形的通道（Terrain.pathY，一定過得去）開：船身加指揮塔的中間對準通道中線，
   * 往前看 SIGHT 公尺先升降。手動開到別的地方再交回來，可能會卡在岩壁上：推不動超過 2.5 秒就倒車 2 秒再試
   */
  private drive(dt: number): [number, number] {
    const s = this.sub
    const target = this.terrain.pathY(s.x + SIGHT) - BODY_MID
    // 差多少就升降多少（差 4 公尺以上全力），再減一點現在的升降速度（快到的時候不要衝過頭）
    const lift = Math.max(-1, Math.min(1, (target - s.y) * 0.25 - s.vy * 0.15))
    if (this.t < this.reverseUntil) return [-0.5, lift]
    if (s.throttle > 0.3 && s.vx < 0.25) this.stuck += dt
    else this.stuck = Math.max(0, this.stuck - dt * 2)
    if (this.stuck > 2.5) {
      this.stuck = 0
      this.reverseUntil = this.t + 2
    }
    return [CRUISE, lift]
  }

  /** 碰到岩壁：沿著法向量推出來、去掉往牆裡的速度 */
  private collide(dt: number): void {
    const s = this.sub
    const pose = this.pose()
    let px = 0
    let py = 0
    let nx = 0
    let ny = 0
    let hit = false
    for (const [u, v, r] of PROBES) {
      toWorld(pose, u, v, this.tmp)
      const d = this.terrain.sdf(this.tmp.x, this.tmp.y)
      const pen = r - d
      if (pen <= 0) continue
      this.terrain.normal(this.tmp.x, this.tmp.y, this.nrm)
      px += this.nrm.x * pen
      py += this.nrm.y * pen
      nx += this.nrm.x
      ny += this.nrm.y
      hit = true
    }
    if (!hit) {
      this.bump = Math.max(0, this.bump - dt * 2)
      return
    }
    s.x += px * 0.5
    s.y += py * 0.5
    const n = Math.hypot(nx, ny) || 1
    nx /= n
    ny /= n
    const vn = s.vx * nx + s.vy * ny
    if (vn < 0) {
      s.vx -= nx * vn * 1.15
      s.vy -= ny * vn * 1.15
      this.bump = Math.min(1, this.bump + Math.min(1, -vn * 0.5))
    }
  }

  /**
   * 鏡頭跟著潛水艇，往前進的方向多看一點；上下偏向峽谷的中間（天花板、地板都看得到）。
   * 畫面很窄的時候（手機直拿，只看得到 44 公尺寬），往前多看的距離要縮小，
   * 整艘潛水艇（船尾 u = -19.6、船頭 16.4 公尺，前後再留一點）才都在畫面裡
   */
  private follow(dt: number): void {
    const s = this.sub
    const hw = this.viewW / 2
    const lo = 18 - hw
    const hi = Math.max(lo, hw - 21)
    const lead = Math.max(lo, Math.min(hi, Math.max(-12, Math.min(14, s.vx * 2.2)) + this.viewW * 0.06))
    const tx = s.x + lead
    const ty = s.y * 0.7 + this.terrain.centerY(s.x + 20) * 0.3 + 2.2
    if (!this.camReady) {
      this.cam.x = tx
      this.cam.y = ty
      this.camReady = true
      return
    }
    const k = 1 - Math.exp(-dt * 2)
    this.cam.x += (tx - this.cam.x) * k
    this.cam.y += (ty - this.cam.y) * k
  }
}
