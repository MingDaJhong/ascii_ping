/**
 * 井主：住在很深的井裡（well.ts；還沒放進關卡，那裡的 LORD_ON），靠「讀心」找船。船上的人越瘋（san，0～1，越高越糟），牠越找得到船、靠得越近。
 *
 * 規則（使用者決定的）：
 *   san 會漲   看到牠（探照燈照到）、聽到牠（聲納掃到）、離牠太近。燈和聲納關掉、躲到岩石後面就不漲
 *   酒         開局一瓶（1 = 100%），打撈可以再拿到，最多 BOOZE_MAX。san 不再漲了就自己開始喝，降得很快；1% 的酒抵 2% 的 san
 *   san 滿了   還有酒：硬灌，一次用掉半瓶，san 歸零。沒酒了：解夢（DREAM，20 秒，見下面）
 *   倒酒       也可以主動把半瓶酒倒給牠，直接進解夢（少解一題）
 *   撞牠       牠會退開、san 不再漲，可是牠會記仇（grudge）：船殼受傷、san 馬上多一截、之後漲得更快，退開的時間一次比一次短，
 *              解夢成功也只放你走。撞到第三次直接被抓進解夢。不然大家都用撞的，這個王就沒意思了
 *   解夢       四隻眼睛圍著船，只有一隻真的在看你：按牠的方向。答對 need 題就贏；按錯少 WRONG_T 秒。
 *              贏了：沒撞過牠的話，牠用觸手把船送到井的另一頭（CARRY）；輸了：船被拍碎。不管輸贏，這一關牠都不再出手（不會卡死）
 *
 * san 高的時候會看到假的東西：聲納多出假的回波（pinged）、黑暗裡睜開假的眼睛（lie），不是只有畫面變糊。
 *
 * 牠在岩石後面游（不算碰撞，岩石擋住牠：lordskin.ts 只畫在水裡），所以不會卡住；中間有岩石的話看不到船，也讀不到。
 * 全部決定性（雜湊），每一步不配置記憶體
 */
import { hash1, hash2, smoothstep } from '../noise'
import type { Blips } from '../ocean'
import { type Ping, ringAmp, SPEED } from '../sonar'
import type { World } from '../world'
import type { Level } from './level'
import { LordCloth } from './lordcloth'
import { BODY_MID } from './plan'
import type { Well } from './well'

/** 不在、跟著船、被撞退、解夢、拍下來、送船、離開、這一關不再出現 */
export const LORD = { AWAY: 0, STALK: 1, BACK: 2, DREAM: 3, CRUSH: 4, CARRY: 5, LEAVE: 6, DONE: 7 } as const
/** san 為什麼在漲（畫面上的圖標）：沒有、看到牠、聽到牠、太近 */
export const CAUSE = { NONE: 0, LAMP: 1, PING: 2, NEAR: 3 } as const

// ── san、酒（1 = 100%，每秒）──
/** 探照燈照著牠；聲納掃到牠一次；貼得很近 */
const LIT = 0.1
const HEAR = 0.16
const NEAR = 0.045
/** 離牠多近開始漲、多近漲最快（公尺） */
const NEAR_R = [48, 36]
/** 漲得比這個慢就當成沒在漲（可以開始喝） */
const STILL = 0.004
/** san 停了幾秒開始喝；喝的時候 san 每秒降多少、一份酒抵幾份 san */
const DRINK_WAIT = 1.2
const DRINK = 0.2
export const BOOZE_K = 2
export const BOOZE_MAX = 2
/** 一次硬灌多少、倒給牠多少 */
export const GULP = 0.5
/** 沒酒的時候在井裡、離開井以後 san 每秒自己降多少 */
const EASE_IN = 0.01
const EASE_OUT = 0.05

// ── 牠怎麼動 ──
/** 進井幾秒以後才出現 */
const RISE_T = 5
/** 牠離船幾公尺：san 滿的時候；san 四成的時候離畫面的邊幾公尺；沒有讀到的時候在畫面外面幾公尺 */
const CLOSE = 40
const MID_IN = 2
const OUT = 30
/** 每隔一陣子靠過來看一下（秒：最短隔多久、再加多少、看多久），看的時候等於 san 多高 */
const PEEK_GAP = [8, 8]
const PEEK_T = 9
const PEEK = 0.9
/** 讀不到了（san 喝到 0、剛硬灌完）：退開多久不來看 */
const REST_T = 16
/** 這一輪瘋到幾成以上，壓下來才算甩掉牠（不然只聽到一聲聲納、喝一口酒就換到十幾秒的安全，一直發聲納反而最安全） */
const READ = 0.2
/** 聽到一聲聲納，提早幾秒靠過來 */
const LURE = 3
const GULP_REST = 10
/** 換到船頭那一邊至少隔幾秒；繞過去的時候從船底下幾公尺過 */
const SIDE_T = 9
const UNDER = 64

// ── 撞牠 ──
/** 撞上去至少多快（公尺／秒）；san 多多少（第一次、第二次）；之後漲得快幾倍（一次乘一次）；退開幾秒 */
const RAM_V = 14
/** 看路線前面幾公尺：路往牠那邊橫著走的話牠會讓開，全速照路線開不能算撞牠 */
const AHEAD = 45
/** 船慢慢開過來的話牠往後讓（最快跟到每秒幾公尺）：要全速衝過去才算撞，照路線開的時候不會不小心撞到 */
const YIELD = 13
const RAM_SAN = [0.3, 0.4]
const RAM_K = 1.5
const BACK_T = [24, 12]
export const RAMS = 3

// ── 解夢 ──
export const DREAM_T = 20
const NEED = 6
const WRONG_T = 2
/** 眼睛閉上、睜開各幾秒（一題之間） */
const BLINK = 0.3
/** 四隻眼睛在哪邊（右、上、左、下），離船的中間幾公尺 */
export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const
const RING = [28, 17]
/** 按住倒酒幾秒才倒（P 旁邊的鍵，不要一碰就倒掉半瓶） */
const POUR_T = 0.7

/** 還沒滿的時候觸手最多先伸進來幾成；san 多少以上聽得到心跳 */
const CREEP = 0.66
export const BEAT = 0.08

/** 送船：每秒幾公尺、頭尾各幾秒慢下來 */
const TOW_V = 50
const TOW_R = 2.2
/** 假的眼睛最多幾隻 */
export const LIES = 34
/** 瘋到幾成開始看到牠身邊的紅眼睛（到 1 的時候全部睜開） */
const LIE_FROM = 0.5

export interface LordSave {
  san: number
  booze: number
  grudge: number
  over: boolean
}

export class Lord {
  readonly well: Well
  state: number = LORD.AWAY
  since = 0
  /** 瘋狂值、酒 */
  san = 0
  booze = 1
  /** 撞過牠幾次；這一關解過夢了 */
  grudge = 0
  over = false
  /** san 為什麼在漲、正在喝；上一次硬灌、撞牠、倒酒、答對、答錯的時間（聲音、圖標） */
  cause: number = CAUSE.NONE
  drinking = false
  gulpT = -Infinity
  ramT = -Infinity
  pourT = -Infinity
  okT = -Infinity
  wrongT = -Infinity
  /** 倒酒按住幾成 */
  pouring = 0
  /** 解夢花掉的時間（評分不算） */
  heldT = 0

  // ── 樣子（lordskin.ts）──
  /** 眼睛的中間在哪裡、出現了幾成、觸手伸向船幾成、看著哪裡 */
  x = 0
  y = 0
  show = 0
  reach = 0
  tx = 0
  ty = 0
  /** 解夢的四隻眼睛伸進來幾成、睜開幾成、各看哪個方向（弧度）、真的在看你的是哪一隻 */
  grip = 0
  lids = 0
  readonly gaze = new Float32Array(4)
  answer = 0
  /** 答對幾題、要幾題、什麼時候結束 */
  got = 0
  need = NEED
  end = 0
  /** 假的眼睛：在哪裡、多大、睜開幾成 */
  readonly lx = new Float32Array(LIES)
  readonly ly = new Float32Array(LIES)
  readonly lr = new Float32Array(LIES)
  readonly lo = new Float32Array(LIES)
  private readonly ox = new Float32Array(LIES)
  private readonly oy = new Float32Array(LIES)
  /** 露出多少眼睛（跟著 san，但是慢慢變：喝酒的時候 san 一下子掉下來） */
  eyes = 0
  /** 身體：面向哪邊、斗篷飄到哪裡（只影響畫面） */
  readonly cloth = new LordCloth()
  /** san 現在一秒漲多少；這一次漲（停下來喝酒才重算）總共漲了多少；心跳：第幾下、這一下過了幾成 */
  rate = 0
  gain = 0
  beats = 0
  beat = 0
  private readonly lk = new Int32Array(LIES).fill(-1)

  private vx = 0
  private vy = 0
  private side = 1
  private sideT = -Infinity
  private lastUp = -Infinity
  private causeT = -Infinity
  /** 聲納掃到、還沒加進 san 的 */
  private heard = 0
  private clear = false
  private restT = -Infinity
  /** 前面的路往牠那邊多少（ahead()，一秒算八次） */
  private path = 0
  /** 這一輪（從 0 開始漲）最瘋到多少 */
  private top = 0
  private peekT = Infinity
  private peeks = 0
  private pour_ = false
  private outT = 0
  private turnT = 0
  private round = 0
  private tow: { t: number; T: number; s0: number; s1: number; ox: number; oy: number } | null = null
  private readonly pt = { x: 0, y: 0 }
  private readonly level: Level

  constructor(well: Well, level: Level) {
    this.well = well
    this.level = level
  }

  private rnd(n: number, salt: number): number {
    return hash2(n, salt, this.well.seed)
  }

  /** 解夢、送船的時候：方向鍵、聲納、燈都不聽玩家的 */
  get busy(): boolean {
    return this.state === LORD.DREAM || this.state === LORD.CRUSH || this.state === LORD.CARRY
  }
  get dreaming(): boolean {
    return this.state === LORD.DREAM
  }
  /** 船在井裡，牠也還會出手：這裡的王是牠，千眼吵不醒（level.ts 的 hushed） */
  hosts(w: World): boolean {
    return !this.over && this.inside(w, 0)
  }
  /** 現在可以倒酒：牠看得到、還有半瓶 */
  get canPour(): boolean {
    return this.state === LORD.STALK && this.booze >= GULP && this.show > 0.6
  }
  /** 畫面上要不要顯示 san */
  get here(): boolean {
    return this.state !== LORD.AWAY && this.state !== LORD.DONE
  }

  private inside(w: World, m: number): boolean {
    const b = this.well.box
    const y = w.sub.y + BODY_MID
    return w.sub.x > b.x0 - m && w.sub.x < b.x1 + m && y > b.y0 - m && y < b.y1 + m
  }

  private go(state: number, t: number): void {
    this.state = state
    this.since = t
  }

  // ── World 每一步叫的 ─────────────────────────────────────────────
  /** 走這一步之前：解夢、送船的時候方向鍵收起來（醒來以後要放開再按才算：畫面那一層只有按下、放開才會改 input） */
  drive(w: World): void {
    if (this.busy) w.input.x = w.input.y = 0
  }

  /** 用觸手送船：沿著路線搬（路線四周一定是空的） */
  carry(w: World, dt: number): boolean {
    const q = this.tow
    if (!q) return false
    const s = w.sub
    const u = w.t - q.t
    const v = (q.s1 - q.s0) / (q.T - TOW_R)
    const left = q.T - u
    const S = u >= q.T ? q.s1 : u < TOW_R ? q.s0 + (v * u * u) / (2 * TOW_R) : left < TOW_R ? q.s1 - (v * left * left) / (2 * TOW_R) : q.s0 + v * (u - TOW_R / 2)
    // 轉角抹圓
    const r = Math.min(26, S - q.s0, q.s1 - S)
    let x = 0
    let y = 0
    for (let k = -2; k <= 2; k++) {
      this.level.pointAt(S + (k * r) / 2, this.pt)
      x += this.pt.x / 5
      y += this.pt.y / 5
    }
    const k = 1 - smoothstep(0, TOW_R, u)
    x += q.ox * k
    y += q.oy * k
    s.vx = dt > 0 ? (x - s.x) / dt : 0
    s.vy = dt > 0 ? (y - s.y) / dt : 0
    s.x = x
    s.y = y
    if (u >= q.T) {
      s.vx = s.vy = 0
      this.tow = null
      this.go(LORD.LEAVE, w.t)
    }
    return true
  }

  step(w: World, dt: number): void {
    const { t } = w
    if (this.state === LORD.DONE) {
      this.san = Math.max(0, this.san - EASE_OUT * dt)
      return
    }
    const s = w.sub
    const cx = s.x - 1.6 * s.k
    const cy = s.y + BODY_MID
    this.tx = cx
    this.ty = cy
    switch (this.state) {
      case LORD.AWAY:
        this.san = Math.max(0, this.san - EASE_OUT * dt)
        this.show = Math.max(0, this.show - dt)
        // 進來一陣子才出現；千眼還醒著（追進來的）、船壞著的話等一下
        if (this.inside(w, -10) && !w.powerless && !this.level.eyes.some((e) => e.astir)) this.outT += dt
        else this.outT = 0
        if (this.outT > RISE_T) this.rise(w, cx, cy)
        break
      case LORD.STALK:
      case LORD.BACK:
        this.stalk(w, dt, cx, cy)
        break
      case LORD.DREAM:
        this.dream(w, dt)
        break
      case LORD.CRUSH:
        this.grip = 1 + 0.8 * smoothstep(0, 0.4, t - this.since)
        if (t - this.since > 0.45) {
          w.held = false
          w.crushed()
          this.go(LORD.LEAVE, t)
        }
        break
      case LORD.CARRY: {
        // 陪在旁邊一起走：先加上船的速度，再慢慢靠到旁邊
        const q = Math.min(1, 2 * dt)
        this.x += s.vx * dt + (cx + this.side * 34 - this.x) * q
        this.y += s.vy * dt + (cy + 2 - this.y) * q
        this.show += (1 - this.show) * q
        this.reach += (1 - this.reach) * q
        break
      }
      case LORD.LEAVE:
        this.y -= 15 * dt
        this.show = Math.max(0, this.show - dt / 2.6)
        if (t - this.since > 3) {
          this.show = 0
          this.go(LORD.DONE, t)
        }
        break
    }
    if (this.state !== LORD.DREAM && this.state !== LORD.CRUSH) {
      // 很瘋的時候觸手已經從畫面四周慢慢伸進來了，滿了就是牠們抓住船
      const creep = this.over ? 0 : CREEP * smoothstep(0.45, 1, this.san)
      this.grip = this.grip > creep ? Math.max(creep, Math.min(1, this.grip) - 1.4 * dt) : Math.min(creep, this.grip + 0.6 * dt)
      this.lids = Math.max(0, this.lids - 4 * dt)
    }
    if (this.state !== LORD.CARRY) this.reach += ((this.state === LORD.STALK ? smoothstep(0.15, 0.95, this.san) : 0) - this.reach) * Math.min(1, 1.5 * dt)
    this.lie(w)
    this.eyes += (this.san - this.eyes) * Math.min(1, 3 * dt)
    if (this.show > 0.02) this.cloth.step(t, dt, this.x, this.y, cx, cy, this.eyes)
    else this.cloth.reset()
    if (this.san > BEAT) {
      this.beat += dt / (1.8 - 1.05 * this.san)
      if (this.beat >= 1) {
        this.beat = 0
        this.beats++
      }
    } else this.beat = 1
  }

  /** 從船底下的黑暗裡浮上來 */
  private rise(w: World, cx: number, cy: number): void {
    this.outT = 0
    this.side = w.sub.k < 0 ? -1 : 1
    this.sideT = w.t
    this.x = cx + this.side * (w.viewW / 2 + OUT)
    this.y = cy - 40
    this.vx = this.vy = 0
    this.peekT = w.t + 3
    this.go(LORD.STALK, w.t)
  }

  // ── 跟著船 ───────────────────────────────────────────────────────
  private stalk(w: World, dt: number, cx: number, cy: number): void {
    const { t } = w
    if (this.inside(w, 25)) this.outT = 0
    else if ((this.outT += dt) > 1.5) {
      this.outT = 0
      this.go(LORD.AWAY, t)
      return
    }
    const back = this.state === LORD.BACK
    if (back && t - this.since > BACK_T[Math.min(BACK_T.length, this.grudge) - 1]) {
      this.peekT = t + 2
      this.go(LORD.STALK, t)
      return
    }
    this.feel(w, dt, cx, cy)
    if (this.state !== LORD.STALK && this.state !== LORD.BACK) return
    this.swim(w, dt, cx, cy, back)
    if (!back) this.ram(w, cx, cy)
    // 倒酒：按住才倒
    this.pouring = this.pour_ && this.canPour ? this.pouring + dt / POUR_T : 0
    if (this.pouring >= 1) {
      this.pouring = 0
      this.booze -= GULP
      this.pourT = t
      this.sleep(w, true)
    }
  }

  /** 前面的路是不是往牠那邊橫著走（0～1）：井的入口、出口、轉彎的地方 */
  private ahead(w: World): number {
    const s = this.level.within(w.sub.x, w.sub.y, this.well.s0, this.well.s1, Infinity)
    this.level.pointAt(s, this.pt)
    const { x, y } = this.pt
    this.level.pointAt(s + AHEAD, this.pt)
    const dx = this.pt.x - x
    return Math.max(0, (dx * this.side) / (Math.hypot(dx, this.pt.y - y) || 1))
  }

  /** 牠想離船幾公尺：k 是牠讀到多少（san，靠過來看的時候當成很高） */
  private gap(w: World, k: number): number {
    const half = w.viewW / 2
    const far = half + OUT
    const mid = half - MID_IN
    const close = Math.min(CLOSE, Math.max(30, half - 8))
    return k < 0.4 ? far + ((mid - far) * Math.max(-0.4, k)) / 0.4 : mid + (Math.min(close, mid) - mid) * Math.min(1, (k - 0.4) / 0.5)
  }

  private swim(w: World, dt: number, cx: number, cy: number, back: boolean): void {
    const { t } = w
    const s = w.sub
    // 靠過來看一下
    if (t > this.peekT + PEEK_T) this.peekT = t + PEEK_GAP[0] + PEEK_GAP[1] * this.rnd(++this.peeks, 1)
    const peek = t > this.peekT
    const k = back || w.powerless ? -0.4 : t < this.restT ? -0.2 : Math.max(this.san, peek ? PEEK : 0)
    // 牠要你看到牠：慢慢繞到船頭那一邊
    if (!back && t - this.sideT > SIDE_T && s.k * this.side < -0.5) {
      this.side = -this.side
      this.sideT = t
    }
    const dx = this.x - cx
    const crossing = dx * this.side < 24
    const gx = cx + this.side * this.gap(w, k)
    const gy = cy + 3 * Math.sin(t * 0.23 + 2) + 1.5 * Math.sin(t * 0.61) - (crossing ? UNDER : 0)
    const vm = back ? 34 : crossing ? 26 : 11 + 5 * this.san
    // 船慢慢靠過來牠會讓開（照路線開不會莫名其妙撞到）；全速衝過來牠不躲：撞得到，可是要付代價
    const toward = s.vx * this.side
    const charge = back || crossing || this.path > 0.75 ? 0 : smoothstep(YIELD - 2, YIELD + 2, toward)
    const push = toward > 0 ? this.side * Math.min(YIELD, toward) * (1 - charge) : 0
    let wx = Math.max(-vm, Math.min(vm, 0.8 * (gx - this.x))) + push
    if (wx * this.side > 0) wx *= 1 - charge
    // 上下跟得上船（井裡都在往上往下開），左右不跟：這樣才撞得到牠、也甩得開一下
    const wy = s.vy + Math.max(-16, Math.min(16, 0.8 * (gy - this.y)))
    const q = Math.min(1, (back || charge > 0.5 ? 5 : 1.8) * dt)
    this.vx += (wx - this.vx) * q
    this.vy += (wy - this.vy) * q
    this.x += this.vx * dt
    this.y += this.vy * dt
    this.show += ((back && t - this.since > 0.6 ? 0 : 1) - this.show) * Math.min(1, 1.2 * dt)
  }

  /** san 漲跌、喝酒 */
  private feel(w: World, dt: number, cx: number, cy: number): void {
    const { t } = w
    const dx = this.x - cx
    const dy = this.y - cy
    const d = Math.hypot(dx, dy)
    if (Math.floor(t * 8) !== Math.floor((t - dt) * 8)) {
      this.clear = this.sees(w, cx, cy, d)
      this.path = this.ahead(w)
    }
    const half = w.viewW / 2
    // 整隻都在畫面外面的時候不算看到牠（不知道為什麼在漲）
    const seen = this.clear && this.state === LORD.STALK ? this.show * (1 - smoothstep(half - 4, half + 10, Math.abs(dx))) : 0
    const mad = RAM_K ** this.grudge
    let up = 0
    let why: number = CAUSE.NONE
    if (seen > 0 && w.lamp) {
      // 光錐照不照得到牠（牠的臉很大，照到邊邊也算）
      const f = dx * Math.sign(w.sub.k)
      const off = Math.abs(Math.atan2(dy, f) + 0.12)
      const v = LIT * seen * (1 - smoothstep(0.4, 0.4 + 18 / Math.max(18, d), off))
      if (v > up) why = CAUSE.LAMP
      up += v
    }
    if (seen > 0) {
      const v = NEAR * seen * smoothstep(NEAR_R[0], NEAR_R[1], d)
      if (v > up) why = CAUSE.NEAR
      up += v
    }
    if (this.heard > 0) {
      // 聽到的一下子加進去（0.3 秒）：量表看得到在跳
      const v = Math.min(this.heard, 0.3 * dt)
      this.heard -= v
      if (v / dt > up) why = CAUSE.PING
      up += v / dt
    }
    up *= mad
    this.rate = up
    if (up > STILL) {
      this.lastUp = t
      if (this.drinking) this.gain = 0
      this.san += up * dt
      this.gain += up * dt
      this.top = Math.max(this.top, this.san)
      if (why !== this.cause || t - this.causeT > 0.1) this.causeT = t
      this.cause = why
    } else if (t - this.lastUp > 0.5) this.cause = CAUSE.NONE
    this.drinking = false
    if (t - this.lastUp > DRINK_WAIT && this.san > 0) {
      if (this.booze > 0) {
        const v = Math.min(this.san, DRINK * dt, this.booze * BOOZE_K)
        this.san -= v
        this.booze = Math.max(0, this.booze - v / BOOZE_K)
        this.drinking = true
        if (this.san <= 1e-6) {
          if (this.top > READ) this.lose(t, REST_T)
          this.san = this.top = 0
        }
      } else this.san = Math.max(0, this.san - EASE_IN * dt)
    }
    if (this.san >= 1) this.full(w)
  }

  /** 讀不到船了：退開一陣子 */
  private lose(t: number, len: number): void {
    this.san = this.top = 0
    this.restT = t + len
    this.peekT = this.restT + 2 + 6 * this.rnd(++this.peeks, 2)
  }

  /** san 滿了：還有酒就硬灌，沒有就被拖進夢裡 */
  private full(w: World): void {
    if (this.booze <= 0) {
      this.sleep(w, false)
      return
    }
    const v = Math.min(GULP, this.booze)
    this.booze -= v
    this.san = 1 - v * BOOZE_K
    this.heard = 0
    this.gulpT = w.t
    this.lastUp = w.t
    if (this.san <= 0) this.lose(w.t, GULP_REST)
  }

  /** 中間有沒有岩石：從船走到牠的臉（最後一段不看，臉很大） */
  private sees(w: World, cx: number, cy: number, d: number): boolean {
    const ux = (this.x - cx) / Math.max(1e-6, d)
    const uy = (this.y - cy) / Math.max(1e-6, d)
    for (let u = 4; u < d - 18; ) {
      const v = w.terrain.sdfLoaded(cx + ux * u, cy + uy * u)
      if (v < 0.4) return false
      u += Math.max(1.5, v)
    }
    return true
  }

  // ── 撞牠 ─────────────────────────────────────────────────────────
  private ram(w: World, cx: number, cy: number): void {
    const s = w.sub
    if (this.show < 0.7 || w.t - this.ramT < 1) return
    const n = Math.sign(this.x - cx) || 1
    // 船自己衝過去的才算（牠從船底下繞過去的時候也很快）
    const v = Math.min(s.vx * n, (s.vx - this.vx) * n)
    if (v < RAM_V) return
    // 船身（中間到朝牠那一頭）最近的地方碰到牠的臉
    const ex = Math.max(0, (this.x - cx) * n - 17) / 17
    const ey = (cy - this.y) / 25
    if (ex * ex + ey * ey > 1) return
    const k = this.grudge++
    this.ramT = w.t
    this.heard = 0
    w.rammed(-n, v)
    if (this.grudge >= RAMS) {
      this.san = 1
      this.sleep(w, false)
      return
    }
    this.san = Math.min(1, this.san + RAM_SAN[k])
    this.gain += RAM_SAN[k]
    this.lastUp = w.t
    this.vx = 30 * n
    this.go(LORD.BACK, w.t)
    if (this.san >= 1) this.full(w)
  }

  // ── 解夢 ─────────────────────────────────────────────────────────
  /** 被拖進夢裡；gift：主動倒酒給牠（少解一題） */
  private sleep(w: World, gift: boolean): void {
    this.go(LORD.DREAM, w.t)
    this.got = 0
    this.need = NEED + this.grudge - (gift ? 1 : 0)
    this.end = w.t + DREAM_T + 1.6
    this.turnT = w.t + 1.2
    this.lids = 0
    this.drinking = false
    this.cause = CAUSE.NONE
    w.held = true
    w.jolt = Math.max(w.jolt, 1)
    this.arrange()
  }

  private dream(w: World, dt: number): void {
    const { t } = w
    const s = w.sub
    this.heldT += dt
    const k = Math.exp(-2.5 * dt)
    s.vx *= k
    s.vy *= k
    this.grip = Math.min(1, this.grip + dt / 1.1)
    this.show = Math.max(0, this.show - 1.2 * dt)
    // 一題之間閉上、換題、再睜開
    const u = t - this.turnT
    if (u >= 0 && u - dt < 0) this.arrange()
    this.lids = u < 0 ? Math.min(this.lids, Math.max(0, -u / BLINK)) : Math.min(1, u / BLINK)
    if (this.got >= this.need && u > -BLINK * 0.2) this.win(w)
    else if (t >= this.end) {
      this.over = true
      this.san = 0
      this.go(LORD.CRUSH, t)
    }
  }

  /** 換一題：哪一隻真的在看你、別隻看哪裡（越後面看的方向越接近，越難分） */
  private arrange(): void {
    const n = ++this.round
    const was = this.answer
    this.answer = Math.floor(this.rnd(n, 11) * 4)
    if (this.answer === was && this.rnd(n, 12) < 0.6) this.answer = (was + 1 + Math.floor(this.rnd(n, 13) * 3)) % 4
    for (let k = 0; k < 4; k++) {
      const at = Math.atan2(-DIRS[k][1], -DIRS[k][0])
      const h = this.rnd(n * 8 + k, 14)
      const off = this.got < 3 ? 0.5 + 0.5 * h : 0.42 + 0.3 * h
      this.gaze[k] = k === this.answer ? at : at + (this.rnd(n * 8 + k, 15) < 0.5 ? -1 : 1) * off * Math.PI
    }
  }

  /** 解夢：選第 k 隻（DIRS 的順序：右上左下） */
  pick(w: World, k: number): void {
    const { t } = w
    if (this.state !== LORD.DREAM || t < this.turnT + BLINK || this.got >= this.need) return
    if (k === this.answer) {
      this.got++
      this.okT = t
    } else {
      this.end -= WRONG_T
      this.wrongT = t
      w.jolt = Math.max(w.jolt, 0.7)
    }
    this.turnT = t + BLINK + 0.1
  }

  private win(w: World): void {
    const { t } = w
    const s = w.sub
    this.over = true
    this.san = 0
    w.held = false
    const { s1 } = this.well
    const at = this.level.within(s.x, s.y, this.well.s0, s1, Infinity)
    // 撞過牠：只放你走
    if (this.grudge > 0 || !(s1 - at > 60)) {
      this.go(LORD.LEAVE, t)
      return
    }
    this.level.pointAt(at, this.pt)
    this.tow = { t, T: 2 * TOW_R + (s1 - at) / TOW_V, s0: at, s1, ox: s.x - this.pt.x, oy: s.y - this.pt.y }
    this.x = this.tx + this.side * 60
    this.y = this.ty - 30
    this.go(LORD.CARRY, t)
  }

  // ── 假的東西 ─────────────────────────────────────────────────────
  /** 快瘋的時候牠身邊睜開一堆紅眼睛（幻象）：跟著牠飄，一隻幾秒，越瘋越多 */
  private lie(w: World): void {
    const { t } = w
    // 解夢的時候收起來：那時候就是要分辨哪隻眼睛在看你，再混進假的不公平
    const awake = (this.busy ? Math.max(0, 1 - 2 * (t - this.since)) : 1) * this.show
    for (let k = 0; k < LIES; k++) {
      const P = 5 + 4 * this.rnd(k, 21)
      const c = Math.floor(t / P + this.rnd(k, 22))
      const u = t / P + this.rnd(k, 22) - c
      if (c !== this.lk[k]) {
        this.lk[k] = c
        // 在牠兩邊，不擋住兜帽；大部分在靠船的那一邊（另一邊常常在畫面外面）。高度照順序錯開，不會疊成一團
        const h = k * 0.618 + 0.16 * this.rnd(c * LIES + k, 23)
        const r = this.rnd(c * LIES + k, 24)
        const y = 54 * (h - Math.floor(h)) - 26
        // 兜帽那個高度的站遠一點：不擋住裡面的紅眼睛
        const hood = 12 * Math.exp(-(((y - 15) / 10) ** 2))
        this.ox[k] = -this.side * (k % 4 === 3 ? -9 - 10 * r : 13 + hood + (19 - 0.6 * hood) * r)
        this.oy[k] = y
        this.lr[k] = 1.1 + 2.6 * this.rnd(c * LIES + k, 25) ** 1.6
      }
      this.lx[k] = this.x + this.ox[k] + 0.9 * Math.sin(t * 0.7 + k)
      this.ly[k] = this.y + this.oy[k] + 0.7 * Math.sin(t * 0.9 + 2 * k)
      const on = Math.min(1, Math.max(0, this.eyes - LIE_FROM - (0.36 * k) / LIES) * 14)
      this.lo[k] = on > 0 ? smoothstep(0.03, 0.1, u) * (1 - smoothstep(0.86, 0.94, u)) * on * awake : 0
    }
  }

  /** 聲納的波前從 r0 掃到 r1：掃到牠（聽到了）；瘋了以後多出假的回波（一團一團，像有東西在那裡） */
  pinged(p: Ping, r0: number, r1: number, blips: Blips): void {
    // 剛讀不到船、退開休息的時候不算：那一段是真的安全
    if (this.state === LORD.STALK && this.show > 0.5 && p.t0 > this.restT) {
      const dx = this.x - p.ox
      const dy = this.y - p.oy
      const r = Math.hypot(dx, dy)
      if (r >= r0 && r < r1 && p.shade(dx, dy, r) > 0.5) {
        this.heard += HEAR
        // 波前到牠那裡的時間就是現在
        const now = p.t0 + r / SPEED
        if (this.peekT > now) this.peekT = Math.max(now, this.peekT - LURE)
      }
    }
    const n = Math.floor(9 * (this.san - 0.1))
    for (let k = 0; k < n; k++) {
      const h = p.id * 8 + k
      const a = this.rnd(h, 31) * 2 * Math.PI
      const R = 34 + 70 * this.rnd(h, 32)
      const ox = Math.cos(a) * R
      const oy = Math.sin(a) * R
      if (R + 9 < r0 || R - 9 > r1) continue
      const big = 3 + 4 * hash1(h, 33)
      for (let q = 0; q < 9; q++) {
        const b = (q / 8) * 2 * Math.PI
        const dx = ox + (q < 8 ? Math.cos(b) * big : 0)
        const dy = oy + (q < 8 ? Math.sin(b) * big * 0.55 : 0)
        const r = Math.hypot(dx, dy)
        if (r >= r0 && r < r1 && p.shade(dx, dy, r) > 0.5) blips.add(p.ox + dx, p.oy + dy, p.t0 + r / SPEED, ringAmp(r) + 0.35)
      }
    }
  }

  // ── 玩家按的 ─────────────────────────────────────────────────────
  /** 按住、放開倒酒 */
  pour(on: boolean): void {
    this.pour_ = on
  }

  /** 撈到一瓶酒 */
  bottle(): void {
    this.booze = Math.min(BOOZE_MAX, this.booze + 1)
  }

  // ── 存檔、除錯 ───────────────────────────────────────────────────
  save(): LordSave {
    return { san: this.san, booze: this.booze, grudge: this.grudge, over: this.over }
  }

  load(p: LordSave): void {
    this.san = Math.max(0, Math.min(0.9, p.san))
    this.booze = Math.max(0, Math.min(BOOZE_MAX, p.booze))
    this.grudge = p.grudge
    this.over = p.over
    this.state = p.over ? LORD.DONE : LORD.AWAY
  }

  /** 除錯（?lord=）：1 井口，不動；2 牠已經在旁邊、san 五成；3 快滿了、沒酒；4 直接解夢；5 解夢成功、送船；6 撞過牠兩次了 */
  debug(w: World, k: number): void {
    if (!(k >= 2)) return
    const s = w.sub
    this.rise(w, s.x, s.y + BODY_MID)
    this.y += 40
    this.x = s.x + this.side * this.gap(w, 0.5)
    this.show = 1
    this.san = k === 3 ? 0.92 : 0.5
    if (k === 3) this.booze = 0
    if (k === 6) this.grudge = RAMS - 1
    if (k === 4 || k === 5) this.sleep(w, false)
    if (k === 5) {
      this.grip = 1
      this.win(w)
    }
  }
}

/** 四隻眼睛中的第 k 隻離船的中間多遠（公尺） */
export const eyeAt = (k: number, grip: number, out: { x: number; y: number }): void => {
  // 拍下來的時候（grip 超過 1）往船身合起來
  const g = grip > 1 ? 1 - 0.85 * (grip - 1) / 0.8 : 1
  out.x = DIRS[k][0] * RING[0] * g
  out.y = DIRS[k][1] * RING[1] * g
}
