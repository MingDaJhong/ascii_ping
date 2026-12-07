/**
 * 一個關卡玩的時候的狀態：藍圖（plan.ts）、地形（cave.ts）、走了多遠、到了沒、現在有什麼危險（儀表用）。
 * RouteBot：照路線開的自動駕駛（測試用它從起點開到終點，證明真的開得到；?bot 可以在畫面上看它開）
 */
import type { World } from '../world'
import { CaveShape } from './cave'
import {
  envCell, EnvFrame, frameEnv, hazardAt, newHaz, newVentNow, newVolcNow, shakeAt, surgeNow, ventNow, volcNow, zoneW,
  type EnvCell, type SurgeNow,
} from './env'
import { BODY_MID, GOAL_R, LEVEL_1, planLevel, routeLength, type LevelDef, type LevelPlan } from './plan'

export class Level {
  readonly shape: CaveShape
  /** 路線全長、每個點以前走了多遠 */
  readonly length: number
  private readonly cum: Float64Array
  /** 什麼時候到的（世界時間；還沒到是 NaN） */
  doneAt = NaN

  constructor(readonly plan: LevelPlan) {
    this.shape = new CaveShape(plan)
    this.length = routeLength(plan)
    this.cum = new Float64Array(plan.route.length)
    for (let k = 1; k < plan.route.length; k++) {
      const a = plan.route[k - 1]
      const b = plan.route[k]
      this.cum[k] = this.cum[k - 1] + Math.hypot(b.x - a.x, b.y - a.y)
    }
  }

  static generate(seed: number, def: LevelDef = LEVEL_1): Level {
    return new Level(planLevel(seed, def))
  }

  get done(): boolean {
    return !Number.isNaN(this.doneAt)
  }

  /** 第 k 個路線點以前走了多遠 */
  at(k: number): number {
    return this.cum[k]
  }

  /**
   * (x, y) 投影到路線上：走了多遠（公尺）。只看 [from - 40, from + 80] 這一段（路線會繞回來，
   * 上下兩層很近的時候不要跳到另一層）；from 是 NaN 就看整條
   */
  progress(x: number, y: number, from = NaN): number {
    const r = this.plan.route
    let best = Infinity
    let s = 0
    for (let k = 1; k < r.length; k++) {
      if (!Number.isNaN(from) && (this.cum[k] < from - 40 || this.cum[k - 1] > from + 80)) continue
      const a = r[k - 1]
      const b = r[k]
      const ex = b.x - a.x
      const ey = b.y - a.y
      const L2 = ex * ex + ey * ey
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / L2)) : 0
      const d = Math.hypot(x - a.x - ex * t, y - a.y - ey * t)
      if (d < best) {
        best = d
        s = this.cum[k - 1] + t * Math.sqrt(L2)
      }
    }
    return s
  }

  /** 路線上 s 公尺的地方（寫到 out） */
  pointAt(s: number, out: { x: number; y: number }): void {
    const r = this.plan.route
    let k = 1
    while (k < r.length - 1 && this.cum[k] < s) k++
    const a = r[k - 1]
    const b = r[k]
    const L = this.cum[k] - this.cum[k - 1]
    const t = L > 0 ? Math.max(0, Math.min(1, (s - this.cum[k - 1]) / L)) : 1
    out.x = a.x + (b.x - a.x) * t
    out.y = a.y + (b.y - a.y) * t
  }

  /**
   * 路線在 s 公尺的地方往哪邊走（1 右、-1 左）：看前面 30 公尺左右差多少（豎井往上、往下的時候看更前面；
   * 都是直的就照 dflt）。放潛水艇（?at=）、RouteBot 轉身用
   */
  faceAt(s: number, dflt = 1): number {
    const a = this.fa
    const b = this.fb
    this.pointAt(s, a)
    for (let d = 30; d <= 120; d += 30) {
      this.pointAt(s + d, b)
      if (Math.abs(b.x - a.x) > 6) return b.x > a.x ? 1 : -1
    }
    return dflt
  }
  private readonly fa = { x: 0, y: 0 }
  private readonly fb = { x: 0, y: 0 }

  /** 潛水艇（原點 x, y）到目的地那一圈的中心多遠 */
  goalDist(x: number, y: number): number {
    const g = this.plan.goal
    return Math.hypot(x - g.x, y + BODY_MID - (g.y + BODY_MID))
  }

  /** 每一步：到了沒 */
  update(w: World): void {
    if (!this.done && this.goalDist(w.sub.x, w.sub.y) < GOAL_R) this.doneAt = w.t
  }

  private readonly vn = newVentNow()
  private readonly cn = newVolcNow()
  private readonly sn: SurgeNow = { x: 0, w: 20, a: 0, dir: 1 }
  private readonly E = new EnvFrame()
  private readonly ec: EnvCell = { m: 0, v: 0, mat: 0, shaft: 0 }

  /** 潛水艇附近現在有什麼要注意的（儀表顯示；沒有 = null）。最要緊的先說 */
  warning(w: World): string | null {
    const { x, y } = w.sub
    const yc = y + BODY_MID
    const t = w.t
    if (w.stall > 0) return '被衝擊波打到：引擎熄火、燈不穩，推力剩三成'
    for (const c of this.plan.volcanoes) {
      if (Math.abs(c.x - x) > 110 + 60 * c.s || Math.abs(c.y - yc) > 120) continue
      const s = volcNow(c, t, this.cn)
      if (s.erupt > 0) return c.s > 2 ? '大火山噴發：衝擊波、熔岩、火山灰' : '火山噴發：熔岩、火山灰往上沖'
      if (s.warn > 0) return '地震：火山快要噴發了（也可能只是地震）'
    }
    for (const z of this.plan.zones) {
      if (z.surge <= 0 || zoneW(z, x, yc) <= 0) continue
      const s = surgeNow(z, t, this.sn)
      if (s.a > 0 && Math.abs(s.x - x) < 110 && (s.x - x) * s.dir < s.w) return '濁流沖過來了：一大團泥沙、水流很急'
    }
    for (const v of this.plan.vents) {
      if (Math.abs(v.x - x) > 40 || Math.abs(v.y - yc) > v.h + 20) continue
      const s = ventNow(v, t, this.vn)
      const cold = v.dir < 0
      if (s.a > 0) return cold ? '冷泉：冰冷的鹵水往下沖，螺旋槳很快結冰' : '熱泉噴發：會把潛水艇往上推'
      if (s.pre > 0) return cold ? '冷泉要流下來了' : '熱泉要噴了'
    }
    if (w.icing > 0.15) return `螺旋槳結冰 ${Math.round(w.icing * 100)}%：推力變小（全速前後切換可以震掉一些冰；熱泉附近化得快）`
    const H = w.haz
    if (Math.hypot(H.ux, H.uy) > 1.6) return '海流很強：放開會被帶走'
    const E = frameEnv(this.plan, t, w.cam.x, w.cam.y, x - 30, x + 30, yc - 30, yc + 30, 1, x, yc, this.E)
    for (let k = 0; k < E.nFloe; k++) {
      const f = E.floes[k]
      if (Math.abs(f.x - x) < f.hx + 10 && Math.abs(f.y - yc) < f.hy + 8) return f.kind === 0 ? '浮冰擋住視線：發聲納看地形' : '泥沙擋住視線：發聲納看地形'
    }
    if (envCell(E, x + 20, yc, 0, this.ec).m > 0.5) return '水很混濁：看不到前面，發聲納看地形'
    return null
  }

  /** 畫面晃多少（公尺） */
  shake(x: number, t: number): number {
    return shakeAt(this.plan, x, t)
  }
}

/**
 * 照路線開的自動駕駛（測試、?bot）：對準路線上前面一點的點，速度照距離調；轉彎（像豎井的井口）的地方先開到轉角、
 * 停好再轉，不抄近路（抄近路的話碰撞框會撞到轉角）。
 * 只有很急的轉彎（超過 40°）、或窄的地方（豎井、窄縫）的轉彎才停；普通的彎順著開過去。
 * 跟玩家一樣看情況：前面的路上有熱泉、火山正在噴（或快要噴）、濁流經過的話，停下來等，安靜了再過去；
 * 停的地方等一下也會被噴到的話先往回退；已經被噴到了就全速往前衝（不管被推離路線多遠）。等多久記在 waited。
 * 一直等了 12 秒還沒有空檔（一整片地熱）的話，不等了，衝過去 6 秒。
 * 離路線 2.5 公尺以上的話先開回路線上最近的那一點（往前一點），再往前（大洞窟、海流裡不會斜斜地撞上出口旁邊的牆）；
 * 卡住（2.5 秒沒前進）就往回退一點、對準路線再試。
 * 螺旋槳結冰超過 45%、旁邊沒有危險的時候，全速前進接全速倒車把冰震掉（4 秒一次）。
 * 船頭朝路線往的那一邊（input.face；往回退、等的時候不轉）
 */
export class RouteBot {
  /** 走到路線的哪裡了（公尺） */
  s = 0
  /** 現在是不是在等危險過去、總共等了幾秒 */
  waiting = false
  waited = 0
  private readonly tgt = { x: 0, y: 0 }
  private readonly ahead = { x: 0, y: 0 }
  private readonly on = { x: 0, y: 0 }
  private readonly hz = newHaz()
  private bestS = 0
  private bestT = 0
  private backUntil = -Infinity
  /** 連續等了幾秒、不等了衝到什麼時候 */
  private waitRun = 0
  private goUntil = -Infinity
  private shakeAt = -Infinity
  /** 震冰震了幾次 */
  shakes = 0

  constructor(readonly level: Level) {}

  /** (x, y) 在時間 t 危不危險（會被噴到、被濁流沖到） */
  private hot(x: number, y: number, t: number): boolean {
    const H = hazardAt(this.level.plan, x, y, 0, 0, t, this.hz)
    return H.turb > 0.15 || Math.abs(H.ay) > 2.5
  }

  /** 前面 30 公尺的路上、接下來 3 秒會不會危險 */
  private blocked(t: number): boolean {
    for (let d = 6; d <= 30; d += 6) {
      this.level.pointAt(this.s + d, this.ahead)
      for (let dt = 0; dt <= 3; dt += 1.5) if (this.hot(this.ahead.x, this.ahead.y, t + dt)) return true
    }
    return false
  }

  drive(w: World, dt = 0): void {
    const L = this.level
    const r = L.plan.route
    const { x, y, vx, vy } = w.sub
    const here = L.progress(x, y, this.s)
    this.s = Math.max(this.s, here)
    // 下一個轉角（方向變超過 15°；route[j] 是 segs[j - 1] 跟 segs[j] 接的地方）
    let k = 1
    while (k < r.length - 1 && L.at(k) <= this.s + 0.01) k++
    let corner = r.length - 1
    const segs = L.plan.segs
    for (let j = k; j < r.length - 1; j++) {
      const sa = segs[j - 1]
      const sb = segs[j]
      // 超大洞窟裡的轉彎不用停準（四周都很空）
      if (sa?.kind === 'vast' && sb?.kind === 'vast') continue
      const a = r[j - 1]
      const b = r[j]
      const c = r[j + 1]
      const a1 = Math.atan2(b.y - a.y, b.x - a.x)
      const a2 = Math.atan2(c.y - b.y, c.x - b.x)
      let da = Math.abs(a2 - a1)
      if (da > Math.PI) da = 2 * Math.PI - da
      const tight = !sa || !sb || sa.kind === 'shaft' || sb.kind === 'shaft' || sa.kind === 'squeeze' || sb.kind === 'squeeze' ||
        Math.min(sa.padY, sb.padY) < 2.6 || Math.min(sa.padX, sb.padX) < 2.5
      if ((da > 0.26 && tight) || da > 0.7) {
        corner = j
        break
      }
    }
    const cp = r[corner]
    if (Math.hypot(cp.x - x, cp.y - y) < 1.6 && corner < r.length - 1) this.s = Math.max(this.s, L.at(corner) + 0.05)
    // 被噴到了：衝出去。前面有危險：停下來等（這裡等一下也會被噴到的話往回退）
    const t = w.t
    const rush = this.hot(x, y, t)
    // 等太久了（一整片地熱，一直沒有空檔）：不等了，衝過去
    const go = t < this.goUntil
    this.waiting = !rush && !go && this.blocked(t)
    const retreat = this.waiting && (this.hot(x, y, t + 1.5) || this.hot(x, y, t + 3))
    if (this.waiting) {
      this.waited += dt
      this.waitRun += dt
      if (this.waitRun > 12) {
        this.goUntil = t + 6
        this.waitRun = 0
      }
    } else if (!go) this.waitRun = 0
    // 卡住了：往回退一點再試（退完以後有 2.5 秒往前開）
    if (this.s > this.bestS + 1 || this.waiting || rush) {
      this.bestS = Math.max(this.bestS, this.s)
      this.bestT = t
    }
    if (t - this.bestT > 2.5 && t > this.backUntil) {
      this.backUntil = t + 1.5
      this.bestT = this.backUntil
    }
    const back = t < this.backUntil
    // 離路線多遠（到路線上最近的點；被海流沖回去的話不是到 this.s）：遠的話先開回路線上（最近的那一點再往前 3 公尺）
    L.pointAt(here, this.on)
    const off = Math.hypot(this.on.x - x, this.on.y - y)
    const ahead = off > 2.5 && !rush ? Math.min(here + 3, this.s + 10) : this.s + 10
    const look = retreat ? this.s - 15 : back ? this.s - 8 : this.waiting ? this.s : Math.min(ahead, L.at(corner))
    L.pointAt(look, this.tgt)
    const ex = this.tgt.x - x
    const ey = this.tgt.y - y
    // 速度照距離（越近越慢），但留一點最低速度：螺旋槳結冰推力小的時候，只照距離的話會停在差一兩公尺的地方
    const vxDes = Math.max(-6.5, Math.min(6.5, 0.5 * ex + 0.4 * Math.sign(ex) * Math.min(1, Math.abs(ex))))
    const vyDes = Math.max(-3, Math.min(3, 0.6 * ey + 0.5 * Math.sign(ey) * Math.min(1, Math.abs(ey))))
    w.input.x = Math.max(-1, Math.min(1, (vxDes - vx) * 0.9 + vxDes * 0.145)) || 1e-4
    w.input.y = Math.max(-1, Math.min(1, (vyDes - vy) * 1.2 + vyDes * 0.14)) || 1e-4
    if (!back && !retreat) w.input.face = L.faceAt(this.s, w.sub.face)
    // 震冰：0.35 秒全速前進、0.45 秒全速倒車
    if (w.icing > 0.45 && !rush && !this.waiting && t > this.shakeAt + 4) {
      this.shakeAt = t
      this.shakes++
    }
    const e = t - this.shakeAt
    if (e < 0.35) w.input.x = 1
    else if (e < 0.8) w.input.x = -1
  }
}
