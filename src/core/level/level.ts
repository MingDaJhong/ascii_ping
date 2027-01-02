/**
 * 一個關卡玩的時候的狀態：藍圖（plan.ts）、地形（cave.ts）、走了多遠、到了沒、現在有什麼危險（儀表用）。
 * RouteBot：照路線開的自動駕駛（測試用它從起點開到終點，證明真的開得到；?bot 可以在畫面上看它開）
 */
import { FAULT, SEQ_KEYS, type FaultKey } from '../fault'
import type { World } from '../world'
import { CaveShape } from './cave'
import { hazardAt, newHaz, shakeAt, surgeNow, zoneW, type SurgeNow } from './env'
import { Coach } from './coach'
import { BITES, Eyes } from './eyes'
import { GATE_IN, HOME } from './home'
import { Salvage } from './loot'
import { GRIP } from './maul'
import type { Blips } from '../ocean'
import type { Ping } from '../sonar'
import { BODY_MID, GOAL_R, LEVEL_1, LEVELS, routeLength, type LevelDef, type LevelPlan } from './plan'
import { type Result, resultOf } from './score'
import { LORD, Lord } from './lord'
import { Yiwen } from './yiwen'

/** 過載斷電開機以後聲納重新啟動的倒數（「聲納重新啟動 12」）：每一秒的字串第一次用到才做，之後重複用 */
const SONAR_WAIT: string[] = []
function sonarWait(k: number): string {
  return (SONAR_WAIT[k] ??= `聲納重新啟動 ${k}`)
}

/** 路線折回來、兩段疊在一起：離兩段差不到這麼多（公尺）就當成一樣近（見 progress） */
const FOLD_TIE = 1
/**
 * 離路線這麼近（公尺）就算在那一段上（見 reached）：路線的四周至少 7 公尺是挖空的（plan.ts 的 EL、ER、ED、EU，往下的最小），
 * 所以一定在同一條通道裡，不會是隔著岩石的另一條
 */
const ON_ROUTE = 6

/** 閘門：船離門多近（公尺）就開、開了以後離多遠才關；開、關各要幾秒 */
const GATE_NEAR = 84
const GATE_FAR = 110
const GATE_OPEN = 5
const GATE_SHUT = 3.2

/** ?maul：千眼從路線後面幾公尺衝過來 */
const MAUL_BACK = 90

/** RouteBot 經過異文的大廳：進去以前、出來以後幾公尺關著燈（牠看不到就不會抓） */
const HUSH = [120, 60]
/** RouteBot 經過井主的井：前後幾公尺關燈、關聲納 */
const MUTE = 20

/** ?eyes= 放在哪裡：離千眼的窩這麼近（公尺）、直直看得到牠的第一個地方，再往回退一點 */
const MEET_R = 105
const MEET_BACK = 15
/** ?yiwen= 放在大廳前面幾公尺 */
const DEN_BACK = 30
/** ?lord=1 放在井口前面幾公尺 */
const WELL_BACK = 20

export class Level {
  readonly shape: CaveShape
  /** 路線全長、每個點以前走了多遠 */
  readonly length: number
  private readonly cum: Float64Array
  /** 什麼時候到的（世界時間；還沒到是 NaN）、過關那一刻的成績 */
  doneAt = NaN
  result: Result | null = null
  /** 記到第幾座信標了（沿路的紀錄點，plan.marks；-1 = 一座都還沒）、什麼時候記的 */
  mark = -1
  markT = -Infinity
  /**
   * 終點的閘門（home.ts）：開了多少（0～1）、現在往哪邊動（1 開、-1 關、0 停著）；
   * berthed：船停進船塢了（World.berth），門在它後面關上；lockT：關好、鎖上的時間（結算的卡片這時候才出現）
   */
  gate = 0
  gateDir = 0
  berthed = false
  lockT = NaN
  /** 打撈箱、撿到的鋼板 */
  readonly salvage: Salvage
  /** 新手關的教學（其他的關卡是 null） */
  readonly coach: Coach | null
  /** 千眼（一個窩一隻） */
  readonly eyes: Eyes[]
  /** 異文（大部分的關卡沒有） */
  readonly yiwen: Yiwen | null
  /** 井主（這一關沒有合適的井的話是 null） */
  readonly lord: Lord | null

  readonly plan: LevelPlan
  /** 這是哪一種關卡 */
  readonly def: LevelDef

  constructor(plan: LevelPlan) {
    this.plan = plan
    this.def = LEVELS.find((d) => d.name === plan.name) ?? LEVEL_1
    this.salvage = new Salvage(plan)
    this.coach = this.def.id === 'train' ? new Coach() : null
    this.eyes = plan.lairs.map((l) => new Eyes(l, plan))
    this.shape = new CaveShape(plan)
    this.length = routeLength(plan)
    this.cum = new Float64Array(plan.route.length)
    for (let k = 1; k < plan.route.length; k++) {
      const a = plan.route[k - 1]
      const b = plan.route[k]
      this.cum[k] = this.cum[k - 1] + Math.hypot(b.x - a.x, b.y - a.y)
    }
    this.yiwen = plan.den ? new Yiwen(plan.den, this) : null
    this.lord = plan.well ? new Lord(plan.well, this) : null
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
   * 上下兩層很近的時候不要跳到另一層）；from 是 NaN 就看整條。
   * 路線有時候先往前一段、再照原路折回來（兩段疊在一起）：差不多近（FOLD_TIE）的話算後面那一段。
   * 以前挑到前面那一段的話 RouteBot 以為自己沒有前進，在原地來來回回，一直到不了終點（地形 105）
   */
  progress(x: number, y: number, from = NaN): number {
    let best = Infinity
    let s = 0
    for (let k = 1; k < this.cum.length; k++) {
      if (!Number.isNaN(from) && (this.cum[k] < from - 40 || this.cum[k - 1] > from + 80)) continue
      const d = this.near(k, x, y)
      if (d <= best + FOLD_TIE) s = this.nearS
      best = Math.min(best, d)
    }
    return s
  }

  /**
   * 走到哪裡了（儀表、海圖的「據點還有多遠」）：跟 progress 一樣，再加上「現在就在路線更後面的某一段上」（ON_ROUTE 公尺以內）
   * 的話直接算到那裡。路線常常先往前再折回來（火山、豎井的出入口），玩家不會照著折、會直接開過去：一次少走超過 80 公尺的話
   * progress 看不到那麼遠，以前「還有多遠」就停在那裡不動，到了終點還寫兩千多公尺（三關裡大約有一關會這樣）
   */
  reached(x: number, y: number, from: number): number {
    let s = this.progress(x, y, from)
    for (let k = 1; k < this.cum.length; k++) {
      if (this.cum[k] > s && this.near(k, x, y) < ON_ROUTE) s = Math.max(s, this.nearS)
    }
    return s
  }

  /** (x, y) 離路線上 a～b 公尺那一段不到 r 公尺的話，最近的是第幾公尺；不然是 NaN */
  within(x: number, y: number, a: number, b: number, r: number): number {
    let s = NaN
    for (let k = 1; k < this.cum.length; k++) {
      if (this.cum[k] < a || this.cum[k - 1] > b) continue
      const d = this.near(k, x, y)
      if (d > r || this.nearS < a || this.nearS > b) continue
      r = d
      s = this.nearS
    }
    return s
  }

  /** (x, y) 離路線第 k 段（route[k - 1] 到 route[k]）多遠；最近的那一點走了多遠寫在 nearS */
  private near(k: number, x: number, y: number): number {
    const a = this.plan.route[k - 1]
    const b = this.plan.route[k]
    const ex = b.x - a.x
    const ey = b.y - a.y
    const L2 = ex * ex + ey * ey
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * ex + (y - a.y) * ey) / L2)) : 0
    this.nearS = this.cum[k - 1] + t * Math.sqrt(L2)
    return Math.hypot(x - a.x - ex * t, y - a.y - ey * t)
  }
  private nearS = 0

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

  /** 聲納的波前從 r0 掃到 r1：打撈箱、異文的遺物、千眼留下回波（千眼、井主也聽到了） */
  pinged(p: Ping, r0: number, r1: number, blips: Blips): void {
    this.salvage.pinged(p, r0, r1, blips)
    this.yiwen?.pinged(p, r0, r1, blips)
    this.lord?.pinged(p, r0, r1, blips)
    for (let k = 0; k < this.eyes.length; k++) {
      this.eyes[k].hush = this.hushed(k)
      this.eyes[k].pinged(p, r0, r1, blips)
    }
  }

  /** 船在異文的大廳裡、井主的井裡（牠還在的時候） */
  private visiting = false

  /** 第 k 隻千眼現在吵不醒：同一時間只會有一個王（使用者決定的），別隻醒著、船正在異文那裡的時候都不行 */
  private hushed(k: number): boolean {
    if (this.visiting) return true
    for (let i = 0; i < this.eyes.length; i++) if (i !== k && this.eyes[i].astir) return true
    return false
  }

  /** 這一關被千眼撞了幾次：不管哪一隻撞的都算、不會消（使用者決定的）。滿 BITES 次就是處決，處決完從頭算 */
  get bites(): number {
    let n = 0
    for (let k = 0; k < this.eyes.length; k++) n += this.eyes[k].bites
    return n
  }

  /** 千眼正在處決船的話到哪裡了（maul.ts 的 GRIP） */
  get grip(): number {
    let g: number = GRIP.NONE
    for (let k = 0; k < this.eyes.length; k++) g = Math.max(g, this.eyes[k].grip)
    return g
  }

  /** 離船最近的一隻千眼（散掉了、離得很遠的不算；沒有 = null）：圖標、聲音、第一次遇到的教學用 */
  nearEyes(): Eyes | null {
    let best: Eyes | null = null
    for (let k = 0; k < this.eyes.length; k++) {
      const e = this.eyes[k]
      if (e.here && !e.sated && e.near < (best ? best.near : Infinity)) best = e
    }
    return best
  }

  /**
   * 第 k 隻千眼，從路線上幾公尺的地方開始遇得到（?eyes= 用；這一關沒有千眼的話是 NaN）：
   * 地盤裡第一個直直看得到窩的地方（發一次聲納就掃得到牠）；窩在彎進去的死路裡、都看不到的話就是離窩最近的地方
   */
  eyesAt(k: number): number {
    const L = this.plan.lairs
    if (L.length === 0) return NaN
    const l = L[Math.max(0, Math.min(L.length - 1, k))]
    // 不用 this.shape：它記著現在算到哪一欄，地形可能正算到一半
    const cave = new CaveShape(this.plan)
    let best = Infinity
    let at = l.s0
    for (let s = l.s0; s <= l.s1; s += 5) {
      this.pointAt(s, this.fa)
      const { x } = this.fa
      const y = this.fa.y + BODY_MID
      const d = Math.hypot(l.x - x, l.y - y)
      if (d < best) {
        best = d
        at = s
      }
      if (d > MEET_R) continue
      let open = true
      for (let u = 0; open && u < d; u += 3) {
        const px = x + ((l.x - x) * u) / d
        open = !cave.column(px) && cave.depth(px, y + ((l.y - y) * u) / d) < 0
      }
      if (open) return Math.max(l.s0, s - MEET_BACK)
    }
    return Math.max(l.s0, at - MEET_BACK)
  }

  /** 異文的大廳前面一點點，路線上幾公尺（?yiwen= 用；這一關沒有的話是 NaN） */
  yiwenAt(): number {
    const { den } = this.plan
    return den ? Math.max(0, den.s0 - DEN_BACK) : NaN
  }

  /**
   * 井主的井，路線上幾公尺（?lord= 用；這一關沒有的話是 NaN）：1、11 在井口外面一點，10 在千眼的育嬰房的洞口外面（沒有小孩的關卡是 NaN），
   * 13 在井的出口前面，其他的直接在井的中間
   */
  lordAt(k: number): number {
    const { well, lairs } = this.plan
    if (k === 10) {
      const p = lairs.find((o) => o.gem)?.gem!.mouth
      return p ? Math.max(0, this.progress(p.x, p.y - BODY_MID) - WELL_BACK * 2) : NaN
    }
    if (k === 11) k = 1
    if (well && k === 13) return well.s1 - 70
    return !well ? NaN : k >= 2 ? well.s0 + 0.35 * (well.s1 - well.s0) : Math.max(0, well.s0 - WELL_BACK)
  }

  /** 除錯（?maul）：船已經被撞了三次，千眼正從後面衝過來撞第四次（maul.ts）。有小孩的關卡是媽媽來，小孩在船上 */
  stageMaul(w: World): void {
    const e = this.eyes.find((q) => q.lair.gem) ?? this.eyes[0]
    if (!e) return
    if (e.lair.gem) this.lord?.gem?.give()
    e.bites = BITES - 1
    const { x, y } = w.sub
    this.pointAt(Math.max(0, this.progress(x, y) - MAUL_BACK), this.fa)
    e.stage(this.fa.x, this.fa.y + BODY_MID, x, y + BODY_MID, w.t)
  }

  /** 給畫面的：門開多少，船進去了加 GATE_IN（home.ts 的 g） */
  get gateNow(): number {
    return this.gate + (this.berthed ? GATE_IN : 0)
  }

  /** 閘門：船靠近就開，開走了就關；過關、船停進去以後關上、鎖起來 */
  private stepGate(w: World, dt: number): void {
    const { home } = this.plan
    const d = Math.hypot(w.sub.x - home.x, w.sub.y - home.y - HOME.BERTH * home.s)
    const open = !this.berthed && (this.done || d < (this.gate > 0 ? GATE_FAR : GATE_NEAR))
    this.gateDir = open ? (this.gate < 1 ? 1 : 0) : this.gate > 0 ? -1 : 0
    this.gate = Math.max(0, Math.min(1, this.gate + (this.gateDir * dt) / (this.gateDir > 0 ? GATE_OPEN : GATE_SHUT)))
    if (this.berthed && this.gate === 0 && Number.isNaN(this.lockT)) {
      this.lockT = w.t
      w.jolt = Math.max(w.jolt, 0.5)
    }
  }

  /** 每一步：閘門、打撈、教學、千眼、開進信標的圈了沒、到了沒 */
  update(w: World, dt: number): void {
    this.stepGate(w, dt)
    if (this.done) return
    // 沿路的信標：開進圈裡就記下來（跳過前面的也算；回頭開進已經過了的不算）
    const marks = this.plan.marks
    for (let k = marks.length - 1; k > this.mark; k--) {
      if (Math.hypot(w.sub.x - marks[k].x, w.sub.y - marks[k].y) >= GOAL_R) continue
      this.mark = k
      this.markT = w.t
    }
    this.salvage.step(w, dt)
    this.coach?.step(w)
    this.visiting = (this.yiwen !== null && this.yiwen.hosts(w)) || (this.lord !== null && this.lord.hosts(w))
    const kid = this.lord?.gem?.on ? this.lord.gem : null
    for (let k = 0; k < this.eyes.length; k++) {
      this.eyes[k].hush = this.hushed(k)
      this.eyes[k].wrath = kid !== null && kid.lair === this.eyes[k].lair
      this.eyes[k].step(w, dt)
    }
    this.lord?.step(w, dt)
    const { goal } = this.plan
    // 正被千眼抓著的話不算到：牠們會停在半空中（過關以後怪物就不動了）
    if (this.grip === GRIP.NONE && Math.hypot(w.sub.x - goal.x, w.sub.y - goal.y) < GOAL_R) {
      this.doneAt = w.t
      this.result = resultOf(w)
    }
  }

  private readonly sn: SurgeNow = { x: 0, w: 20, a: 0, dir: 1 }

  /**
   * 潛水艇附近現在有什麼要注意的（畫面上一小行；沒有 = null）。最要緊的先說。
   * 只寫一個短句、不寫數字和說明：長句子眼睛會離開船（多少 % 看左上的船況，怎麼修看船上方的提示）。
   * 畫面上看得到的不寫（冰牆、泥沙、黑煙、混濁的水、海流；火山、熱泉要噴了、噴發中、地震），
   * 船殼受損也不寫（左上的「船殼」七成以上變紅，以前一直掛著一行字，很吵）
   */
  warning(w: World): string | null {
    const { x, y } = w.sub
    const yc = y + BODY_MID
    const t = w.t
    if (w.off) return '過熱停機'
    const F = w.faults
    if (w.blackout) return F.igniting ? '等待點火' : '進水斷電'
    if (F.has(FAULT.SHOCK)) return '過載斷電'
    // 故障：有按鍵提示（手勢）的時候這一行藏起來，船上的圖標已經標出來了
    if (F.has(FAULT.BREACH)) return '船殼破洞'
    if (F.has(FAULT.FREEZE)) return '冰封'
    if (F.has(FAULT.JAM)) return '舵卡死'
    if (F.has(FAULT.PROP)) return '螺旋槳損壞'
    if (F.has(FAULT.TANGLE)) return '螺旋槳纏住'
    if (F.has(FAULT.POWER)) return '系統當機'
    if (w.heat > 0.55) return '船殼過熱'
    if (w.overVolt) return '電壓干擾聲納'
    if (w.sonarWait > 0) return sonarWait(Math.ceil(w.sonarWait))
    if (w.stall > 0) return '引擎熄火'
    for (const z of this.plan.zones) {
      if (z.surge <= 0 || zoneW(z, x, yc) <= 0) continue
      const s = surgeNow(z, t, this.sn)
      if (s.a > 0 && Math.abs(s.x - x) < 110 && (s.x - x) * s.dir < s.w) return '濁流'
    }
    if (w.hullIce > 0.5) return '船殼結冰'
    if (w.icing > 0.15) return '螺旋槳結冰'
    return null
  }

  /** 畫面晃多少（公尺） */
  shake(x: number, y: number, t: number): number {
    return shakeAt(this.plan, x, y, t)
  }
}

/**
 * 照路線開的自動駕駛（測試、?bot）：對準路線上前面一點的點，速度照距離調；轉彎（像豎井的井口）的地方先開到轉角、
 * 停好再轉，不抄近路（抄近路的話碰撞框會撞到轉角）。
 * 只有很急的轉彎（超過 40°）、或窄的地方（豎井、窄縫）的轉彎才停；普通的彎順著開過去。
 * 跟玩家一樣看情況：前面的路上有熱泉、火山正在噴（或快要噴）、濁流經過的話，停下來等，安靜了再過去；
 * 停的地方等一下也會被噴到的話先往回退；已經被噴到了就全速往前衝（不管被推離路線多遠）。等多久記在 waited。
 * 一直等了 12 秒還沒有空檔（一整片地熱）的話，不等了，衝過去 6 秒。
 * 火山：往前看 120 公尺，照開到那裡要多久看那時候會不會被噴到（大火山的噴發柱很寬，剛好在下一次噴之前開進去的話
 * 會在中間被噴到、過熱停機），會的話等（火山一輪很長，不會等一陣子就硬衝）；穿過火山的時候開快一點。
 * 過熱停機、進水斷電的時候什麼都不能做，算在等（斷電的時候一樣抓時機補洞）。
 * 離路線 2.5 公尺以上的話先開回路線上最近的那一點（往前一點），再往前（大洞窟、海流裡不會斜斜地撞上出口旁邊的牆）；
 * 卡住（2.5 秒沒前進）就往回退一點、對準路線再試；離路線很遠又卡住（被噴發柱吹到岩壁的凹處）的話往附近最空的方向開出去再回來
 * （離得遠、可是一直在靠近的不算卡住：超大洞窟裡被撞開、沉下去的話，光是開回來就要好幾秒）。
 * 螺旋槳結冰超過 45%、旁邊沒有危險的時候，全速前進接全速倒車把冰震掉（4 秒一次）。
 * 船頭朝路線往的那一邊（input.face；往回退、等的時候不轉）。
 * 經過異文的大廳關著燈溜過去（牠只看得到光；跟牠說話不是過關一定要的），出來再打開；經過井主的井連聲納也關掉。
 * 故障跟玩家一樣用按鍵修（World.press）：抓時機的（破洞、冰封、系統當機）游標到了就按空白鍵，邊修邊開；
 * 要用方向鍵的（纏住 ↑ ↓ 連按、舵卡死照順序）每 0.14 秒按一下（人大概一秒按七下），
 * 修的時候方向鍵被拿去按了，船不太能開（放開就煞車），修好才繼續開
 */
export class RouteBot {
  /** 走到路線的哪裡了（公尺） */
  s = 0
  /** 正關著燈經過異文的大廳 */
  private hush = false
  /** 正關著燈、不發聲納地經過井主的井（出來以後聲納照原來的設定） */
  private mute = false
  private auto = true
  /** 現在是不是在等危險過去、總共等了幾秒 */
  waiting = false
  waited = 0
  private readonly tgt = { x: 0, y: 0 }
  private readonly ahead = { x: 0, y: 0 }
  private readonly on = { x: 0, y: 0 }
  private readonly hz = newHaz()
  private bestS = 0
  private bestT = 0
  /** 最近一次算「有前進」的時候離路線多遠 */
  private bestOff = Infinity
  private backUntil = -Infinity
  /** 偏離路線又卡住（被噴發柱吹到岩壁的凹處，直直往路線開被岩石擋住）：往最空的方向開出去，開到什麼時候、往哪裡 */
  private escUntil = -Infinity
  private escX = 0
  private escY = 0
  /** 連續等了幾秒、不等了衝到什麼時候 */
  private waitRun = 0
  private goUntil = -Infinity
  private shakeAt = -Infinity
  /** 震冰震了幾次 */
  shakes = 0
  /** 修故障：上一次按方向鍵是什麼時候、按哪個（按著 0.08 秒）、交替到哪一邊；修了幾秒 */
  private pressAt = -Infinity
  private key: FaultKey | null = null
  private alt = 0
  repairing = 0

  readonly level: Level

  constructor(level: Level) {
    this.level = level
  }

  /** (x, y) 在時間 t 危不危險（會被噴到、被濁流沖到、太燙）；volcOnly 只看火山 */
  private hot(x: number, y: number, t: number, volcOnly = false): boolean {
    const H = hazardAt(this.level.plan, x, y, 0, 0, t, this.hz, volcOnly)
    return H.turb > 0.15 || Math.abs(H.ay) > 2.5 || H.burn > 0.3
  }

  /** (x, y) 附近有沒有火山（噴發柱、火山彈碰得到的範圍；上下離兩層以上的不算） */
  private nearVolc(x: number, y: number): boolean {
    for (const c of this.level.plan.volcanoes) if (Math.abs(c.x - x) < 25 + 18 * c.s && y > c.floor - 40 && y < c.y + 75 * c.s) return true
    return false
  }

  /** 前面的火山會在 cap 公尺以後噴到路上：先開到那裡前面就停（Infinity = 沒有） */
  private cap = Infinity

  /**
   * 前面的路會不會危險：0 不會；1 前面 30 公尺、接下來 3 秒；2 再往前 120 公尺有火山，開到那裡的時候會被噴到，
   * 而且就在前面（遠的話不用停：cap 記著最多開到哪裡）
   */
  private blocked(t: number): number {
    this.cap = Infinity
    for (let d = 6; d <= 30; d += 6) {
      this.level.pointAt(this.s + d, this.ahead)
      for (let dt = 0; dt <= 3; dt += 1.5) if (this.hot(this.ahead.x, this.ahead.y, t + dt)) return 1
    }
    for (let d = 12; d <= 120; d += 12) {
      this.level.pointAt(this.s + d, this.ahead)
      if (!this.nearVolc(this.ahead.x, this.ahead.y)) continue
      const ta = d / 16 + 1
      for (const dt of [ta - 2, ta, ta + 2]) {
        if (!this.hot(this.ahead.x, this.ahead.y, t + dt, true)) continue
        if (d <= 42) return 2
        this.cap = d - 32
        return 0
      }
    }
    return 0
  }

  /** 井主的井裡不發聲納、異文的大廳附近關燈；被井主拖進夢裡的話，指針掃到燒得最旺的那一段就按 */
  private keepQuiet(w: World): void {
    const { lord, plan: { den } } = this.level
    const mute = lord !== null && !lord.over && this.s > lord.well.s0 - MUTE && this.s < lord.well.s1 + MUTE
    if (mute !== this.mute) {
      if (mute) this.auto = w.autoPing
      w.autoPing = mute ? false : this.auto
      this.mute = mute
    }
    // 被拖進夢裡：指針掃到燒得最旺的那一段才按
    if (lord?.dreaming && lord.past > 0.02 && lord.past < lord.wide - 0.01) lord.tap(w)
    const hush = mute || (den !== null && this.s > den.s0 - HUSH[0] && this.s < den.s1 + HUSH[1])
    if (hush || this.hush) w.sub.light = !hush
    this.hush = hush
  }

  /** 下一個要停準的轉角是第幾個點（方向變超過 15°；route[j] 是 segs[j - 1] 跟 segs[j] 接的地方）。沒有的話是終點 */
  private nextCorner(): number {
    const L = this.level
    const { route: r, segs } = L.plan
    let k = 1
    while (k < r.length - 1 && L.at(k) <= this.s + 0.01) k++
    for (let j = k; j < r.length - 1; j++) {
      const sa = segs[j - 1]
      const sb = segs[j]
      const a = r[j - 1]
      const b = r[j]
      const c = r[j + 1]
      const a1 = Math.atan2(b.y - a.y, b.x - a.x)
      const a2 = Math.atan2(c.y - b.y, c.x - b.x)
      let da = Math.abs(a2 - a1)
      if (da > Math.PI) da = 2 * Math.PI - da
      // 超大洞窟裡的轉彎不用停準（四周都很空）；折回來的急轉彎還是要，不然抄近路離開路線又被拉回來，一直在原地繞
      if (sa?.kind === 'vast' && sb?.kind === 'vast' && da < 1.2) continue
      const tight = !sa || !sb || sa.kind === 'shaft' || sb.kind === 'shaft' || sa.kind === 'squeeze' || sb.kind === 'squeeze' ||
        Math.min(sa.padY, sb.padY) < 2.6 || Math.min(sa.padX, sb.padX) < 2.5
      if ((da > 0.26 && tight) || da > 0.7) return j
    }
    return r.length - 1
  }

  /** 卡住了：往回退一點再試；離路線很遠（off 公尺）的話是直直往路線開被擋住了，往附近最空的方向開出去 2 秒再回來 */
  private unstick(w: World, off: number): void {
    const { t, sub: { x, y } } = w
    if (off > 4) {
      let best = -Infinity
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2
        const d = w.terrain.sdf(x + 8 * Math.cos(a), y + BODY_MID + 8 * Math.sin(a))
        if (d > best) {
          best = d
          this.escX = Math.cos(a)
          this.escY = Math.sin(a)
        }
      }
      this.escUntil = t + 2
      this.bestT = this.escUntil
    } else {
      this.backUntil = t + 1.5
      this.bestT = this.backUntil
    }
  }

  /** 修故障（見上面）：方向鍵被拿去修的話回傳 true（這一步不開） */
  private repair(w: World, dt: number): boolean {
    const F = w.faults
    const t = w.t
    if (F.active === 0) return false
    if (F.qteFor >= 0 && F.qteIn(t)) w.press('space')
    // 螺旋槳、破洞的點火：按住空白鍵試轉，轉速到綠色那一段的時候放開（跟玩家一樣）
    if (F.spinFor >= 0) {
      if (!F.spinning) w.press('space')
      else if (F.spinIn(t)) w.release('space')
    }
    // 過載斷電、點火：照順序輸入開機碼、點火碼（跟玩家一樣每 0.14 秒按一個；斷電了，方向鍵只拿來輸入碼，船不會動）
    if (F.bootFor >= 0) {
      this.repairing += dt
      if (t - this.pressAt >= 0.14) {
        this.pressAt = t
        // 開完機換點火碼的那一格還沒排好（-1）：等下一格
        if (F.bootNext >= 0) w.press(SEQ_KEYS[F.bootNext])
      }
      w.input.x = w.input.y = 0
      return true
    }
    // 一次修一種（跟玩家一樣照 Faults.focus：別的按了不算）
    const fk = F.focus
    if (fk !== FAULT.TANGLE && fk !== FAULT.JAM) return false
    this.repairing += dt
    if (t - this.pressAt >= 0.14) {
      this.pressAt = t
      this.alt ^= 1
      const key: FaultKey = fk === FAULT.JAM ? SEQ_KEYS[F.seq[F.seqK]] : this.alt ? 'up' : 'down'
      w.press(key)
      this.key = key
    }
    // 按著的那一下也在開（跟玩家一樣：方向鍵按下去就會動）；沒按的時候放開（煞車）
    const d = t - this.pressAt < 0.08 ? this.key : null
    w.input.x = d === 'left' ? -1 : d === 'right' ? 1 : 0
    w.input.y = d === 'up' ? 1 : d === 'down' ? -1 : 0
    return true
  }

  drive(w: World, dt = 0): void {
    const L = this.level
    this.keepQuiet(w)
    if (this.repair(w, dt)) {
      this.waiting = true
      this.bestT = w.t
      return
    }
    const { x, y, vx, vy } = w.sub
    // 被異文甩回大廳裡、被井主往回拖：從那裡重新找路（不然以為自己還在前面，一直倒車）
    if (L.yiwen?.thrown || L.lord?.state === LORD.GRAB) {
      this.s = this.bestS = L.progress(x, y)
      this.bestT = w.t
      return
    }
    const here = L.progress(x, y, this.s)
    this.s = Math.max(this.s, here)
    const corner = this.nextCorner()
    const cp = L.plan.route[corner]
    if (Math.hypot(cp.x - x, cp.y - y) < 1.6 && corner < L.plan.route.length - 1) this.s = Math.max(this.s, L.at(corner) + 0.05)
    // 被噴到了：衝出去。前面有危險：停下來等（這裡等一下也會被噴到的話往回退）
    const t = w.t
    const rush = this.hot(x, y, t)
    // 等太久了（一整片地熱，一直沒有空檔）：不等了，衝過去
    const go = t < this.goUntil
    const why = rush || go ? 0 : this.blocked(t)
    this.waiting = why > 0 || w.off || w.blackout
    const retreat = why > 0 && (this.hot(x, y, t + 1.5) || this.hot(x, y, t + 3))
    if (this.waiting) {
      this.waited += dt
      this.waitRun += why === 1 ? dt : 0
      if (this.waitRun > 12) {
        this.goUntil = t + 6
        this.waitRun = 0
      }
    } else if (!go) this.waitRun = 0
    // 離路線多遠（到路線上最近的點；被海流沖回去的話不是到 this.s）：遠的話先開回路線上（最近的那一點再往前 3 公尺）
    L.pointAt(here, this.on)
    const off = Math.hypot(this.on.x - x, this.on.y - y)
    // 卡住了：往回退一點再試（退完以後有 2.5 秒往前開）。還沒回到路線上，但一直在靠近的不算
    if (this.s > this.bestS + 1 || this.waiting || rush || off < this.bestOff - 1) {
      this.bestS = Math.max(this.bestS, this.s)
      this.bestT = t
      this.bestOff = off
    }
    if (t - this.bestT > 2.5 && t > this.backUntil && t > this.escUntil) this.unstick(w, off)
    if (t < this.escUntil && !w.off && !w.blackout) {
      this.bestOff = Infinity
      w.input.x = this.escX || 1e-4
      w.input.y = this.escY || 1e-4
      return
    }
    const back = t < this.backUntil
    // 目標點在前面多遠：速度大約是距離的一半（穿過火山的時候放遠一點，開得快）。
    // 離路線遠的話先開回路線上：路線是斜的時候會一直差幾公尺，每一步只往前看 3 公尺等於慢慢爬，火山上面不能這樣（下一輪就噴到了）
    const volc = this.nearVolc(x, y)
    const lead = volc ? 36 : 14
    const ahead = off > 2.5 && !rush ? Math.min(here + (volc ? 14 : 3), this.s + lead) : this.s + lead
    const look = retreat ? this.s - 15 : back ? this.s - 8 : this.waiting ? this.s : Math.min(ahead, L.at(corner), this.s + this.cap)
    L.pointAt(look, this.tgt)
    const ex = this.tgt.x - x
    const ey = this.tgt.y - y
    // 速度照距離（越近越慢），但留一點最低速度：螺旋槳結冰推力小的時候，只照距離的話會停在差一兩公尺的地方
    // 穿過火山的時候開快一點（大火山噴完的空檔照全速算，太慢的話會在中間被下一次噴到）
    const vm = volc ? 19 : 9.5
    const vxDes = Math.max(-vm, Math.min(vm, 0.5 * ex + 0.4 * Math.sign(ex) * Math.min(1, Math.abs(ex))))
    const vyDes = Math.max(-9, Math.min(9, 0.6 * ey + 0.5 * Math.sign(ey) * Math.min(1, Math.abs(ey))))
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
    // 過熱重新啟動以後的引擎餘熱（world.ts 的 AFTER_BURN）：船溫高的時候收一半油門，全速一直開會再過熱停機
    if (w.afterHeat > 0 && w.heat > 0.75) w.input.x = Math.max(-0.5, Math.min(0.5, w.input.x)) || 1e-4
  }
}
