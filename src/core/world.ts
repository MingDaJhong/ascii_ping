/**
 * 世界：時間、地形、潛水艇、鏡頭、聲納的 ping、氣泡、魚、回波。step(dt) 往前走一格；畫面（render.ts）只讀不改。
 *
 * 潛水艇刻意做得很簡單（之後做成遊戲再加）：
 * - 左右是推進器（油門 -1～1，有慣性、水的阻力），上下是壓艙水，船頭跟著升降的速度微微抬起、壓低。
 *   手感要跟手：按下去很快就有反應，放開就反推停下來（不會一直滑、一直飄），參數在下面的 THRUST、LIFT…
 * - 碰到岩壁就沿著法向量推出來，往牆裡的速度去掉（不會穿牆，也沒有損傷）
 * - 沒在操作的時候自動駕駛：往右巡航，照地形的通道（Terrain.pathY，一定過得去）升降
 * - 自動聲納：每 autoEvery 秒發一次 ping；手動發的話，自動的計時從那時候重新算
 *
 * 關卡（new World(seed, 0, plan)，core/level/）：地形換成照藍圖挖的洞穴，潛水艇停在起點、沒有自動駕駛（放開就停），
 * 開到信標前面那一圈就過關（level.doneAt）。環境（level/env.ts 的 hazardAt）每一步：
 * - 熱泉、噴發柱往上推（冷泉往下），亂流左右甩；噴發的衝擊波一下把潛水艇推開，引擎熄火一兩秒（推力剩三成）、燈一閃一閃
 * - 海流、濁流：水在流，阻力照「相對水」的速度算，放開就被帶著走，要一直開才停得住
 * - 火山灰、濁流裡多出來的阻力（推不動、開不快）
 * - 冷的水裡螺旋槳慢慢結冰，越冷結得越厚（冷泉的鹵水結滿），冰越多推力越小；熱泉、噴發柱附近化得快，離開冷水慢慢化，
 *   全速前進突然換成全速倒車可以把冰震掉一些
 */
import { Camera } from './camera'
import { hash1 } from './noise'
import { hazardAt, newHaz, newVentNow, newVolcNow, ventNow, volcNow } from './level/env'
import { Level } from './level/level'
import type { LevelPlan } from './level/plan'
import { Blips, Bubbles, fishNear, type Fish } from './ocean'
import { cast, ECHO_KEEP, ECHO_PINGS, LIFE, Ping, RANGE, ringAmp, SPEED, updateEcho } from './sonar'
import { DOME_U, HITBOX, toWorld, type SubPose } from './sub'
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
const THRUST = 16
const DRAG1 = 0.45
const DRAG2 = 0.06
/** 自動駕駛的油門 */
const CRUISE = 0.55
/** 油門多快跟上操作（每秒）：太慢的話，按下去要等一下才開始加速 */
const THROTTLE_RATE = 6
/** 壓艙水（升降）：按著最快 LIFT / VDRAG（約 2.2 m/s），不到 1 秒就追上 */
const LIFT = 8.6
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
/**
 * 結冰：冰會結到「冷度 × ICE_COLD」為止（有點冷的水結一層薄冰、冷泉的鹵水結滿），全速開的時候每秒補上差距的 ICE_RATE；
 * 冰滿的時候推力剩多少（1 - ICE_LOSS）；熱的地方每秒化多少（乘在熱度上）、離開冷水每秒化多少
 */
export const ICE_RATE = 0.12
export const ICE_COLD = 1.3
export const ICE_LOSS = 0.75
const MELT = 0.5
const THAW = 0.035
/** 碰撞最多陷進去多少（公尺） */
const MAX_PEN = 0.2
/** 引擎熄火的時候推力剩多少 */
export const STALL_K = 0.3
/** 全速前後切換一次震掉多少冰、隔幾秒才能再震 */
export const SHAKE_ICE = 0.2
export const SHAKE_EVERY = 3


export class World {
  t = 0
  readonly terrain: Terrain
  readonly sub: Sub
  /** 鏡頭（camera.ts）；cam 是畫面中間的世界座標 */
  readonly camera = new Camera()
  readonly cam = this.camera.pos
  readonly pings: Ping[] = []
  /**
   * 傳完的 ping（不在 pings 裡了）再留 ECHO_KEEP 秒：GPU 版的回波記憶是從最近幾個 ping 直接算的（platform/gpu/），
   * 要知道它們在哪裡發的、往每個方向碰到岩石多遠。舊的在前面
   */
  readonly pastPings: Ping[] = []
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
  /** 畫面看得到多寬、多高（公尺，render.ts 的 viewOf 每一格填）：鏡頭照這個決定潛水艇放在畫面的哪裡（整艘都看得到） */
  viewW = 110
  viewH = 56
  /** 剛剛有沒有撞到岩壁（畫面可以晃一下、HUD 顯示） */
  bump = 0
  /** 關卡（自由探索是 null） */
  readonly level: Level | null
  /** 畫面晃動（公尺，加在鏡頭上；火山噴發） */
  readonly shake = { x: 0, y: 0 }
  /** 這一步環境對潛水艇做了什麼（level/env.ts 的 hazardAt；儀表、測試看） */
  readonly haz = newHaz()
  /** 螺旋槳上的冰（0～1）、引擎還要熄火幾秒 */
  icing = 0
  stall = 0
  private readonly hazBubble: Float64Array
  private bubbleSeq = 0
  private hardSign = 0
  private hardT = -Infinity
  private shookT = -Infinity
  private readonly vn = newVentNow()
  private readonly cn = newVolcNow()
  private stuck = 0
  private reverseUntil = -Infinity
  private bubbleAcc = 0
  private readonly tmp = { x: 0, y: 0 }
  private readonly nrm = { x: 0, y: 0 }
  private readonly poseOut: SubPose = { x: 0, y: 0, pitch: 0, prop: 0, propSpeed: 0, t: 0, light: true, pingAge: Infinity }

  constructor(seed = 1, x = 0, plan?: LevelPlan) {
    this.level = plan ? new Level(plan) : null
    this.hazBubble = new Float64Array(plan ? plan.vents.length + plan.volcanoes.length : 0)
    if (this.level) {
      this.terrain = new Terrain(seed, this.level.shape)
      const st = this.level.plan.start
      this.sub = { x: st.x, y: st.y, vx: 0, vy: 0, pitch: 0, prop: 0, propSpeed: 1.2, throttle: 0, light: true }
      // 關卡沒有自動駕駛：放開就停在原地
      this.manualUntil = Infinity
      x = st.x
    } else {
      this.terrain = new Terrain(seed)
      const y = this.terrain.pathY(x) - BODY_MID
      this.sub = { x, y, vx: 4.5, vy: 0, pitch: 0, prop: 0, propSpeed: 7, throttle: CRUISE, light: true }
    }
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
    p.light = this.lamp
    p.pingAge = t - this.lastPing
    return p
  }

  /** 把潛水艇搬到 (x, y)、停住，鏡頭直接跳過去（除錯、pnpm frame 用） */
  teleport(x: number, y: number): void {
    const s = this.sub
    s.x = x
    s.y = y
    s.vx = s.vy = 0
    s.throttle = 0
    this.icing = 0
    this.stall = 0
    this.camera.reset()
    this.terrain.prefetch(x - 180, x + 200, Infinity)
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

  /** 探照燈現在亮不亮：引擎熄火的時候電壓不穩，一閃一閃 */
  get lamp(): boolean {
    if (!this.sub.light) return false
    return this.stall <= 0 || hash1(Math.floor(this.t * 11), 977) > 0.45
  }

  /** 推力剩幾成（結冰、熄火） */
  get thrustK(): number {
    return (1 - ICE_LOSS * this.icing) * (this.stall > 0 ? STALL_K : 1)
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
    // 關卡沒有自動駕駛（manualUntil 一直是 Infinity）：放開就停在原地，不會被自由探索的自動駕駛接手開走
    if ((input.x !== 0 || input.y !== 0) && !this.level) this.manualUntil = t + World.MANUAL_HOLD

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
    const H = this.haz
    if (this.level) this.environment(dt)
    // 阻力照相對水的速度算（有海流的話放開就被帶著走）
    const rvx = s.vx - H.ux
    const rvy = s.vy - H.uy
    const ax = s.throttle * THRUST * this.thrustK - rvx * (DRAG1 + brakeX + DRAG2 * Math.abs(rvx) + H.drag) + H.ax
    const ay = lift * LIFT * (this.stall > 0 ? 0.6 : 1) - rvy * (VDRAG + brakeY + H.drag) + H.ay
    s.vx += ax * dt
    s.vy += ay * dt
    s.x += s.vx * dt
    s.y += s.vy * dt
    this.collide(dt)
    const pitch = Math.max(-0.14, Math.min(0.14, s.vy * 0.06))
    s.pitch += (pitch - s.pitch) * Math.min(1, dt * 1.2)
    // 結冰、熄火的時候螺旋槳轉得慢（看得出來）
    const spin = (1.2 + 11 * s.throttle) * (1 - 0.7 * this.icing) * (this.stall > 0 ? 0.35 : 1)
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
    if (this.level) this.hazardBubbles(dt)
    this.bubbles.step(dt, terrain)

    // 聲納
    if (this.autoPing && t >= this.nextPing) this.ping()
    this.fishN = fishNear(terrain, s.x - RANGE, s.x + RANGE, t, this.fish)
    for (let k = 0; k < this.pings.length; k++) {
      const p = this.pings[k]
      if (t - p.t0 > LIFE) {
        this.pings.splice(k--, 1)
        this.pastPings.push(p)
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
    const past = this.pastPings
    while (past.length > 0 && (t - past[0].t0 > ECHO_KEEP || past.length > ECHO_PINGS)) past.shift()

    this.follow(dt)
    if (this.level) {
      this.level.update(this)
      const a = this.level.shake(s.x, t)
      this.shake.x = a * Math.sin(t * 37)
      this.shake.y = a * 0.7 * Math.sin(t * 29 + 1)
    }
    // 地形：附近（含聲納的範圍）先算好，太遠的丟掉。一塊要算十幾毫秒，所以每一步只算一點（大約 1.5 毫秒）
    terrain.prefetch(s.x - RANGE - 40, s.x + RANGE + 60, 1.5)
    if (terrain.size > 24) terrain.prune(s.x - RANGE - 120, s.x + RANGE + 140)
  }

  /**
   * 關卡的環境（level/env.ts 的 hazardAt）：外力、海流、阻力寫在 this.haz；
   * 螺旋槳結冰、化冰；被衝擊波打到的話引擎熄火
   */
  private environment(dt: number): void {
    const s = this.sub
    const t = this.t
    const H = hazardAt(this.level!.plan, s.x, s.y, s.vx, s.vy, t, this.haz)
    // 冷的水裡越轉越多冰（停著也會慢慢結），結到跟水一樣冷為止；熱的地方化得快，離開冷水慢慢化
    const grow = ICE_RATE * (0.35 + 0.65 * Math.abs(s.throttle)) * Math.max(0, Math.min(1, H.cold * ICE_COLD) - this.icing)
    const melt = H.heat * MELT + (H.cold < 0.02 ? THAW : 0)
    this.icing = Math.max(0, Math.min(1, this.icing + (grow - melt) * dt))
    // 全速前進突然換成全速倒車（或反過來）：把冰震掉一些，碎冰往後噴（3 秒一次：一直狂按也不會整個震掉）
    const sg = s.throttle > 0.6 ? 1 : s.throttle < -0.6 ? -1 : 0
    if (sg !== 0) {
      if (sg === -this.hardSign && t - this.hardT < 0.8 && this.icing > 0.02 && t - this.shookT > SHAKE_EVERY) {
        this.icing = Math.max(0, this.icing - SHAKE_ICE)
        this.shookT = t
        const pose = this.pose()
        for (let k = 0; k < 10; k++) {
          const r = (m: number): number => hash1(this.bubbleSeq++ * 7 + m, 3301)
          toWorld(pose, -16.9 + r(1) * 1.5, (r(2) - 0.5) * 5, this.tmp)
          this.bubbles.spawn(this.tmp.x, this.tmp.y, (r(3) - 0.5) * 4 - sg * 2, (r(4) - 0.4) * 2, 0.15 + 0.2 * r(5), 1.5 + 2 * r(6))
        }
      }
      this.hardSign = sg
      this.hardT = t
    }
    if (H.shock > 0.25) this.stall = Math.max(this.stall, 1.2 + 2 * H.shock)
    this.stall = Math.max(0, this.stall - dt)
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
    let deep = 0
    for (const [u, v, r] of HITBOX) {
      toWorld(pose, u, v, this.tmp)
      const d = this.terrain.sdf(this.tmp.x, this.tmp.y)
      const pen = r - d
      if (pen <= 0) continue
      deep = Math.max(deep, pen)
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
    // 被很大的力（熱泉、衝擊波）壓在岩壁上：陷進去超過 MAX_PEN 的部分直接推出來（平常輕輕碰到還是軟軟的）
    if (deep > MAX_PEN) {
      s.x += nx * (deep - MAX_PEN)
      s.y += ny * (deep - MAX_PEN)
    }
    const vn = s.vx * nx + s.vy * ny
    if (vn < 0) {
      s.vx -= nx * vn * 1.15
      s.vy -= ny * vn * 1.15
      this.bump = Math.min(1, this.bump + Math.min(1, -vn * 0.5))
    }
  }

  /**
   * 熱泉、火山冒的泡泡（畫面附近的才冒）：噴的時候一大串，快要噴的時候零零星星。
   * 亂數用雜湊（第幾個泡泡），同樣的操作每次都一樣
   */
  private hazardBubbles(dt: number): void {
    const plan = this.level!.plan
    const t = this.t
    const cx = this.cam.x
    const rnd = (): number => hash1(this.bubbleSeq++, plan.seed + 4049)
    let k = 0
    for (const v of plan.vents) {
      const acc = k++
      if (Math.abs(v.x - cx) > this.viewW) continue
      const s = ventNow(v, t, this.vn)
      // 冷泉流的是鹵水，不冒泡
      this.hazBubble[acc] += v.dir > 0 ? (s.a * 24 * (v.w / 1.6) + s.pre * 6) * dt : 0
      while (this.hazBubble[acc] >= 1) {
        this.hazBubble[acc]--
        const r = rnd()
        this.bubbles.spawn(v.x + (rnd() - 0.5) * 1.4 * (v.w / 1.6), v.y + 0.3, (rnd() - 0.5) * 0.8, 2 + 5 * s.a * r, 0.07 + 0.2 * rnd() ** 2, 2.5 + 3 * rnd())
      }
    }
    for (const c of plan.volcanoes) {
      const acc = k++
      if (Math.abs(c.x - cx) > this.viewW + 20 + 30 * c.s) continue
      const s = volcNow(c, t, this.cn)
      this.hazBubble[acc] += (s.erupt * 40 * c.s + s.warn * 5 + s.sh * 60) * dt
      while (this.hazBubble[acc] >= 1) {
        this.hazBubble[acc]--
        this.bubbles.spawn(c.x + (rnd() - 0.5) * 3 * c.s, c.y + 0.6, (rnd() - 0.5) * 2.5 * c.s, 3 + 6 * s.erupt * rnd() * Math.sqrt(c.s), 0.1 + 0.3 * rnd() ** 2, 3 + 3 * rnd())
      }
    }
  }

  /** 鏡頭（camera.ts）：潛水艇固定在畫面中間附近，跟著它在世界裡的位置 */
  private follow(dt: number): void {
    this.camera.update(dt, this.sub, this.viewW, this.viewH)
  }
}
