/**
 * 項鍊缺的眼睛：井主（lord.ts）的墜子正中間少了一顆。使用者挑的特殊道具（2026-12-30）：潛進千眼的窩裡拿，還給牠，牠才會幫忙。
 * 那顆眼睛是千眼的小孩（使用者決定的，2026-12-31）：井主的項鍊就是一串千眼的小孩，媽媽守著的是最後一個。
 *
 * 規則：
 *   在哪裡   井前面的一條死路：媽媽睡在最裡面，小孩在牠面前（lair.ts 的 inBurrow）。路過撿不到，要一路潛進去。
 *            井前面沒有夠深的死路的關卡就沒有：那裡的項鍊是完整的，井主只會抓你，不會幫忙
 *   育嬰房   整條死路長滿會發光的觸鬚，越裡面越亮（render.ts 的 NEST）：不用文字，關了燈就看得出裡面有東西。
 *            （以前是一排小眼珠帶路；變成小孩以後那樣像有很多小孩掉在外面，拿掉了）
 *   拿走     船頭、船底快碰到就吸過來。媽媽半睜開眼睛瞄一下（Eyes.rob）：燈還開著的話就看到你了。
 *            沒看到的話又睡了，過十幾秒才發現小孩不見了，衝出來找（Eyes.miss）：關著燈、慢慢開，牠會從旁邊擠過去
 *   帶著     浮在船頭上面，瞳孔看著井主在的地方；媽媽追過來就看著媽媽。媽媽追得更快、更久、更遠（eyes.ts 的 WRATH）
 *   叫       船撞到岩壁牠就叫一聲：畫面上兩圈綠色的波，越傳越快、傳遍整張地圖（cryR），岩石擋不住。媽媽不管在哪裡都聽得到，馬上衝過來；
 *            別隻千眼要在聲納範圍（RANGE）以內（使用者決定的，2026-12-31：以前媽媽也只聽得到 150 公尺，離遠了怎麼撞都沒事，太簡單）
 *   傳聲納   船發聲納，牠會跟著傳出去（Ping.kin；畫面上聲納圈的後面多一圈淡綠色）：媽媽在 KIN_R 公尺以內都聽得到一點，
 *            牆一樣擋得掉一部分（eyes.ts 的 startle）。聲納掃到的、撞到牆的照舊（使用者決定的，2027-01-01）
 *   搶回去   帶著的時候被千眼處決（maul.ts）：船裂開的那一下叫一聲，被扯走、包進牠聚回來的身體裡。牠回窩裡睡了，小孩才又在窩裡，要重偷一次。
 *            不然偷了就全速衝、船壞了再修，比慢慢躲還快（量過：六關裡挑三關，快 31～75 秒）
 *   遇到井主 牠一認出來就不抓你了（使用者決定的，2026-12-31）。接下來看媽媽在不在附近：
 *              不在   直接互助，不用解夢、撞過牠也沒關係：小孩飛回墜子，整條項鍊跟著亮起來，牠把船送到井的另一頭（Lord.help）
 *              在     小孩嚇得叫媽媽（wail），媽媽衝過來把井主趕走、搶走整條項鍊（feud.ts），小孩也回到牠身邊（KIN），以後不再追你
 *   掉了     打跑牠、一直沒遇到牠就過了井：闔上眼睛沉下去。代價不會一直跟到終點
 */
import { hash1, smoothstep } from '../noise'
import { SPEED } from '../sonar'
import type { World } from '../world'
import { EYE, type Eyes } from './eyes'
import type { Lair } from './lair'
import type { Lord } from './lord'
import { BODY_MID } from './plan'

/** 在窩裡、在船上、飛回墜子、裝回去了、掉了、被媽媽搶回去（還沒回到窩裡；存檔當成在窩裡）、媽媽趕走井主以後回到牠身邊（不能再偷） */
export const GEM = { HOME: 0, CARRY: 1, FLY: 2, BACK: 3, LOST: 4, TAKEN: 5, KIN: 6 } as const
/** 撞到岩壁多猛（公尺／秒）小孩會叫：輕輕擦過去不算；叫一次以後幾秒內不再叫（貼著岩壁刮算同一次） */
const CRY_V = 2.5
const CRY_GAP = 2.5
/**
 * 叫了 u 秒，波前傳到幾公尺：一開始跟聲納一樣快（SPEED），越傳越快（指數），八秒傳遍整張地圖。
 * 一直照聲納的速度的話，七百公尺外的媽媽要十八秒才聽到
 */
const CRY_K = 0.4
export const cryR = (u: number): number => (u > 0 ? (SPEED / CRY_K) * (Math.exp(CRY_K * u) - 1) : 0)
/** 傳到這麼遠就傳完了（公尺；比最大的地圖還大） */
const CRY_END = 6000
/** 叫的時候整隻發抖幾秒（lordskin.ts） */
export const SOB_T = 1.1
/** 船殼離眼睛幾公尺以內就吸過來；船殼當成一個扁扁的方塊（中間往左右、上下各幾公尺）。不照打撈箱的算法：從上面下來的話，還很遠就拿到了，不用靠近千眼 */
const REACH = 5
const HULL = [16, 4] as const
/** 浮在船的哪裡（中間往船頭、往上，公尺）；跟得多緊（剛吸過來的前面 PULL_T 秒慢一點，看得到它飛過來）；船開快、升降快的話往後、往下偏多少 */
const HANG = [8.5, 7.4] as const
const FOLLOW = [5, 10] as const
const PULL_T = 0.8
const LAG = [0.14, 0.12] as const
/** 船這麼近（公尺）的時候窩裡的小孩睜大眼睛、看著船 */
const WATCH = 46
/** 瞳孔偏多少（眼睛的半徑的幾成）、轉過去多快 */
const GAZE = 0.5
const TURN = 4
/** 媽媽這麼近（公尺）的時候小孩看著牠 */
const MOM_R = 120
/** 回到媽媽身體裡：從船上飛過去、處決的時候被扯走各幾秒（等牠整隻聚回來才包進去）；一開始、最後追得多緊（越飛越快） */
const JOIN_T = 1.4
const TORN_T = 2.2
const SNATCH = [1, 16] as const
/** 掉了以後幾秒沉到看不見 */
const SINK_T = 3

export class Gem {
  state: number = GEM.HOME
  since = 0
  /** 在哪裡、睜開幾成、瞳孔往哪邊偏、出現幾成；飛回墜子幾成 */
  x = 0
  y = 0
  open = 0.5
  gx = 0
  gy = 0
  fade = 1
  fly = 0
  /** 上一次叫是什麼時候、在哪裡（波前在 cryR，畫在 render.ts 的 cry） */
  cryT = -Infinity
  cx = 0
  cy = 0
  /** 拿走、裝回墜子的時間；牠很高興（要送船）：整條項鍊跟著亮起來 */
  takeT = -Infinity
  backT = Infinity
  glad = false
  /** 媽媽的窩（?lord=5 直接給的沒有） */
  readonly lair: Lair | null
  /** 被哪一隻扯走的 */
  private by: Eyes | null = null
  /** 離船的中間多遠；什麼時候開始飛、飛幾秒 */
  private ox = 0
  private oy = 0
  private flyT = 0
  private flyD = 1

  constructor(lair: Lair | null) {
    this.lair = lair
    if (!lair?.gem) return
    this.x = lair.gem.x
    this.y = lair.gem.y
  }

  /** 在船上（還沒還回去）：媽媽追著不放 */
  get on(): boolean {
    return this.state === GEM.CARRY || this.state === GEM.FLY
  }

  /** 直接帶在船上（接著開、除錯） */
  give(): void {
    this.state = GEM.CARRY
    this.ox = HANG[0]
    this.oy = HANG[1]
    this.fade = 1
    this.fly = 0
  }

  /** at 開始飛回墜子，飛 d 秒 */
  home(at: number, d: number, glad = false): void {
    this.state = GEM.FLY
    this.since = this.flyT = at
    this.flyD = d
    this.glad = glad
  }

  /** 沒有要還了：掉下去 */
  drop(t: number): void {
    this.state = GEM.LOST
    this.since = t
  }

  /** 接著開 */
  load(state: number): void {
    if (state === GEM.CARRY) this.give()
    else this.state = state
    if (state === GEM.BACK) this.backT = -Infinity
    if (state === GEM.LOST || state === GEM.KIN) this.fade = 0
  }

  /** 看到井主，嚇得叫媽媽：跟撞到岩壁一樣，傳遍整張地圖 */
  wail(t: number): void {
    this.cryT = t
    this.cx = this.x
    this.cy = this.y
  }

  /** 媽媽趕走井主了：從船上飛回牠身邊 */
  join(t: number): void {
    this.state = GEM.KIN
    this.since = t
  }

  /** 船被處決、裂開的那一下（eyes.ts 的 tear）：被 by 扯走，叫一聲（整團眼睛裡看得到牠是從哪裡被拿走的） */
  snatch(by: Eyes, t: number): void {
    if (this.state !== GEM.CARRY) return
    this.by = by
    this.state = GEM.TAKEN
    this.since = t
    this.wail(t)
  }

  /** lair 那一隻的小孩還在（在窩裡、剛搶回來）：牠還會再來 */
  awaits(lair: Lair): boolean {
    return lair === this.lair && (this.state === GEM.HOME || this.state === GEM.TAKEN)
  }

  /** 船撞到岩壁：小孩叫一聲，波前掃到媽媽牠就聽到（Eyes.called） */
  private cry(w: World, dt: number): void {
    const { t } = w
    if (this.state === GEM.CARRY && w.knock > CRY_V && t - this.cryT > CRY_GAP) this.wail(t)
    const r0 = cryR(t - this.cryT - dt)
    if (!(r0 < CRY_END)) return
    const r1 = cryR(t - this.cryT)
    for (const e of w.level!.eyes) e.called(this.cx, this.cy, r0, r1, t)
  }

  step(w: World, dt: number, L: Lord): void {
    const { t } = w
    this.cry(w, dt)
    const s = w.sub
    const cx = s.x
    const cy = s.y + BODY_MID
    const el = t - this.since
    let open = 0.9
    switch (this.state) {
      case GEM.HOME: {
        const { gem } = this.lair!
        this.x = gem!.x + 0.5 * Math.sin(t * 0.6)
        this.y = gem!.y + 0.8 * Math.sin(t * 0.9 + 1)
        const dx = Math.abs(this.x - cx)
        const dy = Math.abs(this.y - cy)
        const near = dx < WATCH && dy < WATCH
        this.fade += (1 - this.fade) * Math.min(1, 1.5 * dt)
        if (!near) open = 0.55
        this.look(near ? cx : NaN, cy, w, L, dt)
        if (Math.hypot(Math.max(0, dx - HULL[0]), Math.max(0, dy - HULL[1])) < REACH && !w.powerless && !w.level!.done) this.take(w)
        break
      }
      case GEM.CARRY:
      case GEM.FLY: {
        const m = this.mom(w)
        const q = 1 - Math.exp(-(t - this.takeT < PULL_T ? FOLLOW[0] : FOLLOW[1]) * dt)
        this.ox += (HANG[0] * s.k - LAG[0] * s.vx - this.ox) * q
        this.oy += (HANG[1] + 0.5 * Math.sin(t * 1.3) - LAG[1] * s.vy - this.oy) * q
        this.x = cx + this.ox
        this.y = cy + this.oy
        if (m || t - this.cryT < SOB_T) open = 1
        this.look(m && this.state === GEM.CARRY ? m.x : NaN, m ? m.y : 0, w, L, dt)
        if (this.state !== GEM.FLY) break
        const u = Math.max(0, Math.min(1, (t - this.flyT) / this.flyD))
        this.fly = u * u * (3 - 2 * u)
        if (u < 1) break
        this.state = GEM.BACK
        this.since = this.backT = t
        break
      }
      case GEM.TAKEN:
      case GEM.KIN: {
        const kin = this.state === GEM.KIN
        const m = (kin ? null : this.by) ?? this.mother(w)
        if (!m || (kin && this.fade <= 0)) break
        open = 1
        const u = Math.min(1, el / (kin ? JOIN_T : TORN_T))
        const q = 1 - Math.exp(-(SNATCH[0] + SNATCH[1] * u * u) * dt)
        // 身體的正中間：牠正在那裡聚起來
        this.x += (m.ox - this.x) * q
        this.y += (m.oy - this.y) * q
        this.look(m.ox, m.oy, w, L, dt)
        this.fade = 1 - smoothstep(0.7, 1, u)
        // 牠回窩裡睡了（被異文消滅了也算）：小孩又在窩裡
        if (!kin && u >= 1 && (m.state === EYE.SLEEP || m.state === EYE.BACK || m.state === EYE.DEAD)) this.state = GEM.HOME
        break
      }
      case GEM.LOST:
        open = 0.04
        this.fade = 1 - smoothstep(0.3 * SINK_T, SINK_T, el)
        this.y -= Math.min(6, 2 + 3 * el) * dt
        break
    }
    this.open += (open - this.open) * Math.min(1, 5 * dt)
  }

  /** 牠的媽媽（?lord=5 直接給的沒有） */
  mother(w: World): Eyes | null {
    for (const e of w.level!.eyes) if (e.lair === this.lair) return e
    return null
  }

  /** 媽媽在附近、醒著（正圍著船咬的也算）：小孩一直看著牠 */
  private mom(w: World): Eyes | null {
    const m = this.mother(w)
    return m && (m.loose || m.state === EYE.SWARM) && m.near < MOM_R ? m : null
  }

  /** 吸到船上：媽媽會動一下 */
  private take(w: World): void {
    const { t } = w
    const s = w.sub
    this.state = GEM.CARRY
    this.since = this.takeT = t
    this.ox = this.x - s.x
    this.oy = this.y - s.y - BODY_MID
    this.open = 1
    for (let k = 0; k < 14; k++) w.bubbles.spawn(this.x + 4 * hash1(k, 6301) - 2, this.y + 4 * hash1(k, 6303) - 2, 0, 0.5, 0.08 + 0.16 * hash1(k, 6305), 2 + 2 * hash1(k, 6307))
    for (const e of w.level!.eyes) if (e.lair === this.lair) e.rob(t)
  }

  /** 瞳孔轉過去看 (x, y)；x 是 NaN 就看井主：還沒進井看著井的方向，在井裡牠還沒出現就到處找 */
  private look(x: number, y: number, w: World, L: Lord, dt: number): void {
    let px = x
    let py = y
    if (Number.isNaN(x)) {
      const b = L.well.box
      if (L.show > 0.3) {
        px = L.x
        py = L.y
      } else {
        px = Math.max(b.x0, Math.min(b.x1, this.x))
        py = Math.max(b.y0, Math.min(b.y1, this.y))
        if (px === this.x && py === this.y) {
          px += Math.cos(1.1 * w.t)
          py += Math.sin(0.7 * w.t)
        }
      }
    }
    const d = Math.hypot(px - this.x, py - this.y) || 1
    const q = Math.min(1, TURN * dt)
    this.gx += ((GAZE * (px - this.x)) / d - this.gx) * q
    this.gy += ((GAZE * (py - this.y)) / d - this.gy) * q
  }
}
