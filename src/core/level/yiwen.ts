/**
 * 關卡裡的異文：互助的怪物，不攻擊（使用者決定的）。住在哪裡、東西放哪裡是 den.ts，怎麼說話是 talk.ts，長什麼樣子是 yiwenskin.ts。
 *
 * 走一趟（YW）：
 *   WAIT    牠看不懂聲音、只看得到光：船開著探照燈從牠前面經過，念力就把船拉過去。關著燈的話看不到你，可以溜過去
 *   TALK    三句話（talk.ts）。每聽懂一句，海圖上圈出一件牠弄丟的東西大概在哪裡：那一句最後一個字就是那件東西的字
 *   SEEK    在大廳裡找回來，一件一件找法不一樣（den.ts 的 RELIC）：聲納掃得到、關燈才看得到微光、探照燈照到才反光。
 *           撿法跟打撈箱一樣（靠近、慢下來、停兩秒），撿到以後繞著船飄；回到牠附近，牠自己收走，身上缺的那一份就亮起來
 *   CHARGE  三件都還牠了：牠移到牆邊，船跟過去，按住探照燈幫牠蓄力，放開就開砲（只有牠打得穿岩石，打在哪裡見 den.ts）
 *   FIRE    岩石熔出一個洞（bore.ts）
 *   DONE    幫完了，牠完全消失（使用者決定的）：光束一收就淡掉，畫面、海圖、小地圖上都沒有了，只剩那個洞。牠的大廳千眼還是不會進來
 *
 * 不幫牠：聽完了、東西還沒找齊就想從出口離開，先被拖慢，硬闖就沿著來的路甩回入口那一頭（不撞牆、不扣船殼）。甩過 TOSS_MAX 次就不擋了
 * （沒有獎勵；回頭還是可以繼續幫），所以不理牠也一定過得了關。
 * 好處：一塊鋼板（捷徑的當場給，密室的在密室裡）、省一大段路或一間密室、成績卡上多一個牠的字。
 * 被抓著的時間不算進「準時」（held）：那段時間玩家動不了，不能怪他慢。
 *
 * 不會卡死：船壞了、沒電的時候牠不抓，抓到一半壞了就放手；一直沒有動靜（人走開了）也會放手，隔一陣子才再抓。
 */
import { hash1, smoothstep } from '../noise'
import type { Blips } from '../ocean'
import { type Ping, ringAmp, SPEED } from '../sonar'
import { LAMP_U, LAMP_V } from '../sub'
import { type Alien, Grab, linesOf, Talk, TALK } from '../talk'
import type { World } from '../world'
import { BoreShape } from './bore'
import { type Den, RELIC, RELICS, type Stand } from './den'
import type { Level } from './level'
import { LOOT, LOOT_R, LOOT_T, LOOT_V } from './loot'
import { BODY_MID } from './plan'
import { Look } from './yiwenskin'

export const YW = { WAIT: 0, TALK: 1, SEEK: 2, CHARGE: 3, FIRE: 4, DONE: 5 } as const
/** 遺物：插在原來的地方、繞著船飄、正飛去給牠、還給牠了 */
export const REL = { HOME: 0, CARRY: 1, FLY: 2, GIVEN: 3 } as const

/** 牠看得到多遠的燈光、開砲的時候多遠就把船拉過去（公尺，離停船的地方） */
const SEE_R = 75
const CALL_R = 60
/** 放手以後幾秒內不再抓：說到一半走開了、開砲的時候走開了 */
const REST_TALK = 25
const REST_SHOT = 20
/** 說完了幾秒以後放開 */
const BYE = 0.9
/** 靠近到這麼近（公尺）不管哪一種都看得到一點光：到了圈起來的地方就一定找得到 */
const HINT_R = 26
/** 關燈看得到的那一種多遠看得到 */
const DARK_R = 95
/** 聲納掃到以後亮幾秒 */
const ECHO_T = 2.6
/** 撿的時候離開、太快的話每秒退多少 */
const LEAK = 0.8
/** 離牠多近（公尺）就收走、飛過去幾秒、兩件之間隔幾秒 */
const GIVE_R = 52
const FLY_T = 1.7
const FLY_GAP = 0.5
/** 離大廳這麼遠（公尺）：帶著的東西離不開牠的地方，自己回去 */
const LEASH = 70
/** 出口前後：離出口還有幾公尺開始拖慢、過了幾公尺甩回去、過了這麼遠就追不到了；離路線多近才算在出口的通道裡 */
const SLOW_S = 30
const TOSS_S = 6
const GONE_S = 90
const WAY_R = 15
/** 拖慢：在最裡面的時候一秒把往外的速度去掉幾成（1／秒） */
const DRAG = 6
/** 甩回去：最多幾次、甩多遠（公尺）、離入口至少留幾公尺、先花幾秒抓到水路中間、平均多快、最少最多幾秒 */
export const TOSS_MAX = 2
const TOSS_D = 220
const TOSS_IN = 26
const TOSS_T0 = 0.7
const TOSS_V = 48
const TOSS_T = [1.6, 5]
/** 甩的時候轉角抹圓：前後幾公尺平均 */
const ROUND = 9
/** 開砲：按住幾秒蓄滿、放開退多快（秒）、滿了一直按著幾秒自己發射、幾秒沒動靜晃一下船、晃幾次放手 */
export const CHARGE_T = 2.2
const DECAY_T = 1.6
const HOLD_MAX = 2.5
const IDLE = 12
const BORED = 3
/** 激光：幾秒打到岩壁、在岩石裡一秒前進幾公尺、至少打幾秒、噴完幾秒收乾淨（使用者要的：噴完馬上消失）、根部一半多寬、能量球的半徑 */
const MUZZLE = 0.15
const BORE_V = 105
const FIRE_T = 2.6
const OFF_T = 0.22
/** 噴完以後鏡頭再停幾秒看粉塵，才放開船 */
const LOOK_T = 1.8
const BEAM_W = 3.5
const BALL_R = 5
/** 沒有要開砲了，對準的那個頂點幾秒轉回去 */
const UNAIM_T = 1
/** 岩石的粉塵：打穿以後幾秒散光；洞口滾出來的那一團一開始多大、再大多少（公尺），盡頭那一團 */
const DUST_T = 10
const PUFF = [8, 16.5]
const PUFF_END = [5.5, 12]
/** 淡出、淡入要幾秒（換地方、幫完了消失） */
const FADE = 0.7
/** 等人的時候照第一句的閃法叫一聲：隔幾秒、多近才聽得到（公尺） */
const CALL_T = 7
const CALL_HEAR = 170
/** 海圖上的圈：半徑、中心離真正的地方最多偏幾公尺（只圈出大概，還是要自己找） */
export const CIRCLE_R = 30
const CIRCLE_OFF = 17

/** 一件遺物 */
export interface RelicNow {
  readonly kind: number
  /** 本來插在哪裡、現在在哪裡 */
  readonly hx: number
  readonly hy: number
  x: number
  y: number
  readonly rune: number
  st: number
  /** 這個狀態什麼時候開始的 */
  since: number
  /** 看到過了：海圖上標真正的位置（不然只有圈） */
  found: boolean
  /** 上一次被聲納掃到 */
  pingT: number
  /** 海圖上的圈（中心） */
  readonly cx: number
  readonly cy: number
}

/** 玩到一半的進度（progress.ts）：說過的、交了的、甩過幾次、洞打開了沒、被抓了幾秒。撿了還沒交的回原來的地方 */
export interface YiwenSave {
  lines: number
  given: number[]
  found: number[]
  tossed: number
  open: boolean
  held: number
}

const ease = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (u * (6 * u - 15) + 10))

export class Yiwen implements Alien {
  readonly look = new Look()
  readonly den: Den
  private readonly level: Level
  private readonly hole: BoreShape
  /** 洞從洞口到盡頭幾公尺、往哪裡 */
  private readonly len: number
  private readonly ux: number
  private readonly uy: number
  /** 對準了幾成（牠把一個頂點轉過去對著要打的地方）；岩壁在洞口前面幾公尺（粉塵從那裡開始） */
  private aim = 0
  private wall = 0
  state: number = YW.WAIT
  since = 0
  /** 這一步是幾秒 */
  private now = 0
  talk: Talk | null = null
  grab: Grab | null = null
  /** 聽懂幾句了（圈出幾件）、還了幾件、洞打開了 */
  lines = 0
  given = 0
  open = false
  readonly relics: RelicNow[]
  /** 正在撿哪一件（-1 = 附近沒有）、撿了幾成、是不是開太快 */
  near = -1
  prog = 0
  fast = false
  /** 看到過牠了（海圖上標出來） */
  seen = false
  /** 甩過幾次、上一次什麼時候甩完、正在被拖慢多少（0～1） */
  tossed = 0
  tossT = -Infinity
  slow = 0
  private toss: { t: number; T: number; s0: number; s1: number; ox: number; oy: number } | null = null
  /** 開砲蓄了幾成、燈按著嗎 */
  charge = 0
  held = false
  private fullT = NaN
  private idleT = 0
  private idles = 0
  /** 被抓著總共幾秒（不算進準時） */
  heldT = 0
  /** 什麼時候以後才再抓；什麼時候淡出、去哪裡 */
  private restT = -Infinity
  private stand: Stand
  private next: Stand | null = null
  /** 上一次撿到、收到、開砲（畫面、聲音用） */
  pickT = -Infinity
  giveT = -Infinity
  fireT = -Infinity
  /** 等人的時候嗡了幾聲（world-sound.ts 跟上一格比，多了就響）、這一聲多長 */
  calls = 0
  callLen = 0
  /** 鏡頭往牠那邊偏多少（慢慢靠過去、慢慢回來） */
  private panX = 0
  private panY = 0
  private readonly pt = { x: 0, y: 0 }
  private readonly wake: number[]

  constructor(den: Den, level: Level) {
    this.den = den
    this.level = level
    this.hole = new BoreShape(den.bore)
    const { ax, ay, bx, by, room } = den.bore
    this.len = Math.hypot(bx - ax, by - ay) + (room ? room.rx : 6)
    this.ux = (bx - ax) / Math.hypot(bx - ax, by - ay)
    this.uy = (by - ay) / Math.hypot(bx - ax, by - ay)
    this.stand = den.talk
    // 三句話建好就知道牠要什麼：每一句最後一個字
    const talk = linesOf(den.seed)
    this.relics = den.relics.map((r, i) => {
      const a = hash1(i * 2 + 1, den.seed) * Math.PI * 2
      const d = CIRCLE_OFF * Math.sqrt(hash1(i * 2 + 2, den.seed))
      return {
        kind: r.kind, hx: r.x, hy: r.y, x: r.x, y: r.y, rune: talk[i].runes[talk[i].runes.length - 1],
        st: REL.HOME, since: 0, found: false, pingT: -Infinity, cx: r.x + d * Math.cos(a), cy: r.y + d * Math.sin(a),
      }
    })
    this.look.part.fill(0)
    this.look.x = den.talk.x
    this.look.y = den.talk.y
    // 等人的時候照第一句閃：從第幾秒亮到第幾秒，兩個兩個一組
    this.wake = talk[0].blinks.flatMap((b) => [b.on, b.off])
  }

  /** 空白鍵、探照燈現在是跟牠說話、開砲用的 */
  get busy(): boolean {
    return this.grab !== null
  }
  /** 正被甩著走 */
  get thrown(): boolean {
    return this.toss !== null
  }
  /** 第 i 件在海圖上圈出來了嗎 */
  told(i: number): boolean {
    return i < this.lines
  }
  /** 還帶在船上的有幾件 */
  get carrying(): number {
    let n = 0
    for (let i = 0; i < RELICS; i++) if (this.relics[i].st === REL.CARRY) n++
    return n
  }
  /** 幫完了、消失了（噴完的那一刻就開始淡掉）：海圖、小地圖不要再標牠 */
  get gone(): boolean {
    return this.state === YW.DONE || (this.state === YW.FIRE && this.since + FIRE_T + OFF_T <= this.now)
  }
  /** 牠現在（或等一下）在哪裡：海圖用 */
  get home(): Stand {
    return this.next ?? this.stand
  }
  /** 三件都還給牠、洞也打開了：成績卡上牠的字（-1 = 沒有） */
  get stamp(): number {
    return this.open ? this.relics[0].rune : -1
  }

  private go(state: number, t: number): void {
    this.state = state
    this.since = t
  }

  // ── 抓船、放開 ───────────────────────────────────────────────────
  /** 船好好的才抓：正在修、進水、沒電的時候不要來亂 */
  private static well(w: World): boolean {
    return w.faults.active === 0 && !w.powerless && w.flood < 0.02
  }

  /** 船在停的地方 r 公尺以內，直直拉得過去 */
  private reach(w: World, st: Stand, r: number): boolean {
    const s = w.sub
    return Math.hypot(st.ax - s.x, st.ay - s.y) < r && w.clearTo(st.ax, st.ay)
  }

  private hold(w: World, st: Stand): void {
    this.grab = new Grab(w, st)
    w.held = true
    this.held = false
    this.seen = true
    // 念力抓船的時候，追過來的千眼也被趕走：不然一邊被咬、一邊動不了
    for (const e of this.level.eyes) e.shoo(w.t)
  }

  private release(w: World): void {
    this.grab?.free(w)
    this.grab = null
    this.talk = null
    this.held = false
    w.held = false
  }

  // ── World 每一步叫的 ─────────────────────────────────────────────
  drive(w: World): void {
    this.talk?.drive(w)
  }

  /** 甩回去：沿著路線搬（路線四周一定是空的，不會撞牆），頭尾慢、中間快 */
  carry(w: World, dt: number): boolean {
    const q = this.toss
    if (!q) return false
    const s = w.sub
    const u = w.t - q.t
    const S = q.s0 + (q.s1 - q.s0) * ease((u - TOSS_T0) / q.T)
    this.spot(S, Math.min(ROUND, Math.abs(S - q.s0), Math.abs(S - q.s1)))
    const k = 1 - smoothstep(0, TOSS_T0, u)
    const x = this.pt.x + q.ox * k
    const y = this.pt.y + q.oy * k
    s.vx = dt > 0 ? (x - s.x) / dt : 0
    s.vy = dt > 0 ? (y - s.y) / dt : 0
    s.x = x
    s.y = y
    if (u >= TOSS_T0 + q.T) {
      s.vx = s.vy = 0
      this.toss = null
      this.tossT = w.t
    }
    return true
  }

  /** 路線上 S 公尺的地方，轉角抹圓（前後 r 公尺平均） */
  private spot(S: number, r: number): void {
    let x = 0
    let y = 0
    for (let k = -2; k <= 2; k++) {
      this.level.pointAt(S + (k * r) / 2, this.pt)
      x += this.pt.x
      y += this.pt.y
    }
    this.pt.x = x / 5
    this.pt.y = y / 5
  }

  step(w: World, dt: number): void {
    const t = (this.now = w.t)
    if (this.grab || this.toss) this.heldT += dt
    this.talk?.step(w, dt)
    this.grab?.step(w, dt)
    // 抓到一半船壞了：放手，讓玩家去修
    if (this.grab && !Yiwen.well(w)) this.quit(w, REST_TALK)
    // 看得到船嗎、拉得過去嗎：一秒看幾次就好
    const tick = !this.level.done && Math.floor(t * 4) !== Math.floor((t - dt) * 4)
    if (tick && !this.seen && Math.hypot(w.sub.x - this.stand.x, w.sub.y - this.stand.y) < 0.55 * w.viewW + 20) this.seen = true
    switch (this.state) {
      case YW.WAIT:
        this.call(w, dt)
        if (tick && t > this.restT && !this.toss && w.lampOn && Yiwen.well(w) && this.reach(w, this.den.talk, SEE_R)) {
          this.hold(w, this.den.talk)
          this.talk = new Talk(this.grab!, this.den.seed, t, this.lines)
          this.go(YW.TALK, t)
        }
        break
      case YW.TALK:
        this.speak(w)
        break
      case YW.SEEK:
        if (this.given === RELICS && t - this.giveT > 1.6) this.settleUp(w)
        break
      case YW.CHARGE:
        this.arm(w, dt, tick)
        break
      case YW.FIRE:
        this.fire(w)
        break
      case YW.DONE:
        // 之後才算好的地形塊也要打開
        this.dig(w, Infinity)
        break
    }
    this.move(dt)
    this.guard(w, dt)
    this.things(w, dt)
    this.paint(w, dt)
  }

  /** 等人：一陣一陣照第一句的閃法叫，身體亮起來就嗡一聲：看得到、聽得到牠在那裡 */
  private call(w: World, dt: number): void {
    const u = w.t % CALL_T
    const { wake } = this
    for (let k = 0; k < wake.length; k += 2) {
      if (u <= wake[k] || u - dt > wake[k] || Math.hypot(w.sub.x - this.stand.x, w.sub.y - this.stand.y) > CALL_HEAR) continue
      this.callLen = wake[k + 1] - wake[k]
      this.calls++
    }
  }

  /** 放手，隔 rest 秒才再抓 */
  private quit(w: World, rest: number): void {
    this.release(w)
    this.restT = w.t + rest
    if (this.state === YW.TALK) this.go(YW.WAIT, w.t)
  }

  // ── 說話 ─────────────────────────────────────────────────────────
  private speak(w: World): void {
    const T = this.talk
    if (!T) return
    this.lines = Math.max(this.lines, T.line + (T.phase >= TALK.NOD ? 1 : 0))
    if (T.phase === TALK.END && w.t - T.since > BYE) {
      this.release(w)
      this.go(YW.SEEK, w.t)
    } else if (T.bored) this.quit(w, REST_TALK)
  }

  // ── 找東西 ───────────────────────────────────────────────────────
  /** 三件遺物：撿起來、繞著船飄、飛去給牠 */
  private things(w: World, dt: number): void {
    const t = w.t
    const s = w.sub
    const mx = s.x - 1.6
    const my = s.y + BODY_MID
    const b = this.den.box
    const away = Math.max(b.x0 - s.x, s.x - b.x1, b.y0 - s.y, s.y - b.y1) > LEASH
    let near = -1
    let fly = false
    for (let i = 0; i < RELICS; i++) {
      const r = this.relics[i]
      if (r.st === REL.FLY) {
        fly = true
        const u = ease((t - r.since) / FLY_T)
        const o = this.orbit(i, mx, my, t)
        r.x = o.x + (this.look.x - o.x) * u
        r.y = o.y + (this.look.y - o.y) * u
        if (u >= 1) {
          r.st = REL.GIVEN
          r.since = t
          this.given++
          this.giveT = t
          w.jolt = Math.max(w.jolt, 0.25)
        }
      } else if (r.st === REL.CARRY) {
        if (away) {
          // 帶不出去：回到原來的地方
          r.st = REL.HOME
          r.since = t
          r.x = r.hx
          r.y = r.hy
          continue
        }
        const o = this.orbit(i, mx, my, t)
        // 差很遠（剛甩過、剛接著開）：直接跟上
        const q = Math.hypot(o.x - r.x, o.y - r.y) > 60 ? 1 : 1 - Math.exp(-4 * dt)
        r.x += (o.x - r.x) * q
        r.y += (o.y - r.y) * q
      } else if (r.st === REL.HOME && !this.level.done) {
        const d = Math.hypot(r.x - mx, r.y - my)
        if (!r.found && (d < HINT_R || this.spotted(w, r, d))) r.found = true
        if (d < LOOT_R) near = i
      }
    }
    // 一件一件收：聽得懂牠要什麼（說完話）以後，船在附近、看得到牠
    if (!fly && this.state === YW.SEEK && !this.toss && t - this.giveT > FLY_GAP && Math.hypot(this.look.x - mx, this.look.y - my) < GIVE_R) {
      for (let i = 0; i < RELICS; i++) {
        const r = this.relics[i]
        if (r.st !== REL.CARRY || t - r.since < 0.8) continue
        r.st = REL.FLY
        r.since = t
        break
      }
    }
    if (near !== this.near) {
      this.near = near
      this.prog = 0
    }
    if (near < 0) return
    this.fast = Math.hypot(s.vx, s.vy) > LOOT_V
    if (this.fast || w.powerless || this.grab || this.toss) {
      this.prog = Math.max(0, this.prog - LEAK * dt)
      return
    }
    this.prog += dt / LOOT_T
    if (this.prog < 1) return
    const r = this.relics[near]
    r.st = REL.CARRY
    r.since = t
    r.found = true
    this.pickT = t
    this.near = -1
    this.prog = 0
    for (let k = 0; k < 14; k++) w.bubbles.spawn(r.x + (hash1(k, 6263) - 0.5) * 3, r.y - 2 + 4 * hash1(k, 6269), 0, 0.6, 0.08 + 0.16 * hash1(k, 6271), 2 + 2 * hash1(k, 6277))
  }

  /** 第 i 件繞著船飄到哪裡 */
  private orbit(i: number, mx: number, my: number, t: number): { x: number; y: number } {
    const a = t * 0.55 + (i * Math.PI * 2) / RELICS
    this.pt.x = mx + 23 * Math.cos(a)
    this.pt.y = my + 11 * Math.sin(a)
    return this.pt
  }

  /** 遠遠地就看到了：關燈看得到微光的、探照燈照到反光的（聲納的在 pinged） */
  private spotted(w: World, r: RelicNow, d: number): boolean {
    const s = w.sub
    if (r.kind === RELIC.DARK) return w.dark > 0.6 && d < DARK_R && Math.abs(r.x - s.x) < w.viewW / 2 && Math.abs(r.y - s.y) < w.viewH / 2
    if (r.kind !== RELIC.LAMP || !w.lamp || d > 80) return false
    // 在光錐裡（render.ts 的 BEAM_HALF，往下斜一點），中間沒有被岩石擋住
    const lx = s.x + s.k * LAMP_U
    const ly = s.y + LAMP_V
    const L = Math.hypot(r.x - lx, r.y - ly)
    const a = Math.atan2(r.y - ly, (r.x - lx) * s.k)
    return L < 62 && Math.abs(a + 0.12) < 0.36 && w.terrain.march(lx, ly, (r.x - lx) / L, (r.y - ly) / L, L) > L - 4
  }

  /** 聲納的波前從 r0 掃到 r1：只有聲納那一種會留下回波（其他的把聲音吃掉） */
  pinged(p: Ping, r0: number, r1: number, blips: Blips): void {
    for (let i = 0; i < RELICS; i++) {
      const o = this.relics[i]
      if (o.kind !== RELIC.SONAR || o.st !== REL.HOME) continue
      const dx = o.x - p.ox
      const dy = o.y - p.oy
      const r = Math.hypot(dx, dy)
      if (r < r0 || r >= r1 || p.shade(dx, dy, r) <= 0.5) continue
      o.pingT = p.t0 + r / SPEED
      o.found = true
      blips.add(o.x, o.y, o.pingT, ringAmp(r) + 0.5)
    }
  }

  // ── 不讓人跑掉 ───────────────────────────────────────────────────
  /** 出口：先拖慢，硬闖就甩回去 */
  private guard(w: World, dt: number): void {
    let want = 0
    // 三件都還牠了就是幫完了：不想等牠開砲也可以走
    if (!this.grab && !this.toss && this.tossed < TOSS_MAX && this.state === YW.SEEK && this.given < RELICS && !this.level.done) {
      const s = w.sub
      const { s1 } = this.den
      const at = this.level.within(s.x, s.y, s1 - SLOW_S - 10, s1 + GONE_S, WAY_R)
      if (at > s1 - SLOW_S) {
        // 路線在這裡往哪裡走：只擋往外開的
        this.level.pointAt(at - 3, this.pt)
        const x = this.pt.x
        const y = this.pt.y
        this.level.pointAt(at + 3, this.pt)
        const L = Math.hypot(this.pt.x - x, this.pt.y - y) || 1
        const dx = (this.pt.x - x) / L
        const dy = (this.pt.y - y) / L
        const v = s.vx * dx + s.vy * dy
        if (v > 0.3) {
          want = Math.min(1, (at - s1 + SLOW_S) / (SLOW_S + TOSS_S))
          const cut = v * (1 - Math.exp(-DRAG * want * dt))
          s.vx -= cut * dx
          s.vy -= cut * dy
          if (at > s1 + TOSS_S && Yiwen.well(w)) this.fling(w, at)
        }
      }
    }
    this.slow += (want - this.slow) * Math.min(1, 3 * dt)
  }

  /** 甩回入口那一頭 */
  private fling(w: World, at: number): void {
    const { s0, s1 } = this.den
    const to = Math.max(s0 + TOSS_IN, s1 - TOSS_D)
    this.level.pointAt(at, this.pt)
    const s = w.sub
    this.toss = { t: w.t, T: Math.max(TOSS_T[0], Math.min(TOSS_T[1], (at - to) / TOSS_V)), s0: at, s1: to, ox: s.x - this.pt.x, oy: s.y - this.pt.y }
    this.tossed++
    w.jolt = Math.max(w.jolt, 1)
  }

  // ── 開砲 ─────────────────────────────────────────────────────────
  /** 三件都還了：捷徑的話當場給一塊鋼板（密室的放在裡面），牠移到牆邊 */
  private settleUp(w: World): void {
    const S = this.level.salvage
    if (!this.den.bore.room) {
      S.plates++
      S.gotT = w.t
      S.gotKind = LOOT.PLATE
    }
    this.next = this.den.shot
    this.charge = 0
    this.idles = 0
    this.go(YW.CHARGE, w.t)
  }

  /** 船靠過來就拉到牠後面；按住燈蓄力，滿了放開就開砲 */
  private arm(w: World, dt: number, tick: boolean): void {
    const t = w.t
    const G = this.grab
    if (!G) {
      this.charge = Math.max(0, this.charge - dt / DECAY_T)
      if (!tick || t < this.restT || this.toss || this.next || this.look.on < 0.9 || !Yiwen.well(w) || !this.reach(w, this.den.shot, CALL_R)) return
      this.hold(w, this.den.shot)
      this.idleT = t
      this.fullT = NaN
      return
    }
    // 剛被抓住的時候燈是牠關掉的，之後按住才亮
    w.sub.light = this.held || t - G.since < 1
    if (!G.there) {
      this.idleT = t
      return
    }
    if (this.held) {
      this.idleT = t
      this.idles = 0
      this.charge = Math.min(1, this.charge + dt / CHARGE_T)
      if (this.charge >= 1 && Number.isNaN(this.fullT)) this.fullT = t
      // 滿了還一直按著：牠忍不住了
      if (t - this.fullT > HOLD_MAX) this.shoot(w)
    } else if (this.charge >= 1) this.shoot(w)
    else {
      this.charge = Math.max(0, this.charge - dt / DECAY_T)
      if (t - this.idleT <= IDLE) return
      G.tug(t)
      this.idleT = t
      if (++this.idles < BORED) return
      this.idles = 0
      this.quit(w, REST_SHOT)
    }
  }

  private shoot(w: World): void {
    this.fireT = w.t
    const { ax, ay } = this.den.bore
    const d = w.terrain.march(ax, ay + BODY_MID, this.ux, this.uy, 70)
    this.wall = Number.isFinite(d) ? d : 8
    this.go(YW.FIRE, w.t)
    w.sub.light = false
    w.jolt = Math.max(w.jolt, 1.5)
  }

  private fire(w: World): void {
    const t = w.t
    const u = t - this.fireT
    w.sub.light = false
    // 岩石裡打到幾公尺了
    const reach = Math.max(0, u - MUZZLE) * BORE_V
    const done = this.dig(w, reach < this.len ? reach : Infinity)
    if (u < FIRE_T || !done) {
      if (u < FIRE_T) {
        w.jolt = Math.max(w.jolt, 0.75)
        this.debris(w, Math.min(reach, this.len))
      }
      return
    }
    if (u < FIRE_T + LOOK_T) return
    this.open = true
    this.release(w)
    this.go(YW.DONE, t)
  }

  /** 打洞：一步最多挖一塊（一塊幾毫秒）；整個都打開了，密室裡的箱子才撿得到 */
  private dig(w: World, reach: number): boolean {
    const ok = w.terrain.dig(this.hole, reach, 1)
    if (ok && reach === Infinity) this.level.salvage.unlock()
    return ok
  }

  /** 激光的頭那裡：熔掉的岩石碎屑、氣泡 */
  private debris(w: World, r: number): void {
    const { ax, ay } = this.den.bore
    const n = w.bubbles.n
    for (let k = 0; k < 3; k++) {
      const h = Math.floor(w.t * 60) * 5 + k
      const u = Math.max(0, r - 14 * hash1(h, 6311))
      const v = (hash1(h, 6317) - 0.5) * 14
      w.bubbles.spawn(ax + this.ux * u - this.uy * v, ay + BODY_MID + this.uy * u + this.ux * v, -this.ux * (4 + 8 * hash1(h, 6323)), (hash1(h, 6329) - 0.5) * 6,
        0.1 + 0.35 * hash1(h + n, 6337), 0.8 + 1.6 * hash1(h, 6343))
    }
  }

  // ── 換地方、消失 ─────────────────────────────────────────────────
  /** 一閃就到了：在原來的地方淡掉，在新的地方出現。幫完了就只淡掉 */
  private move(dt: number): void {
    const L = this.look
    if (this.gone) {
      L.on = Math.max(0, L.on - dt / FADE)
      return
    }
    if (!this.next) {
      L.on = Math.min(1, L.on + dt / FADE)
      return
    }
    L.on -= dt / FADE
    if (L.on > 0) return
    L.on = 0
    this.stand = this.next
    this.next = null
    L.x = this.stand.x
    L.y = this.stand.y
  }

  // ── 鍵 ───────────────────────────────────────────────────────────
  press(t: number): void {
    this.talk?.press(t)
    this.idleT = t
  }

  lamp(on: boolean, t: number): void {
    this.held = on
    this.talk?.lamp(on, t)
    this.idleT = t
  }

  /** 燈不是玩家自己放開的（打開選單、切到別的視窗）：放掉，不算開砲 */
  drop(): void {
    this.talk?.drop()
    if (this.held && this.charge >= 1) this.charge = 0.98
    this.held = false
    this.fullT = NaN
  }

  leave(w: World): void {
    this.grab?.free(w)
  }

  // ── 樣子 ─────────────────────────────────────────────────────────
  private paint(w: World, dt: number): void {
    const t = w.t
    const L = this.look
    const s = w.sub
    const mx = s.x - 1.6
    const my = s.y + BODY_MID
    const q = 1 - Math.exp(-2.2 * dt)
    for (let k = 0; k < RELICS; k++) L.part[k] += ((this.relics[k].st === REL.GIVEN ? 1 : 0) - L.part[k]) * q
    // 身體
    L.rune = -1
    L.runeK = 0
    if (this.talk) this.talk.paint(L, t)
    else {
      let lit = 0.24 + 0.07 * Math.sin(t * 0.9) + 0.5 * Math.exp(-Math.max(0, t - this.giveT) / 0.7)
      if (this.state === YW.WAIT) {
        const u = t % CALL_T
        for (let k = 0; k < this.wake.length; k += 2) if (u > this.wake[k] && u < this.wake[k + 1] + 0.3) lit = Math.max(lit, 0.7 * Math.min(1, (this.wake[k + 1] + 0.3 - u) / 0.3))
      } else if (this.state === YW.SEEK) {
        // 一直浮著還沒拿回來的那幾個字：牠要的就是這些
        const n = RELICS - this.given
        if (n > 0) {
          let k = Math.floor(t / 1.6) % n
          for (let i = 0; i < RELICS; i++) {
            if (this.relics[i].st === REL.GIVEN || k-- !== 0) continue
            L.rune = this.relics[i].rune
            L.runeK = 0.55 * Math.sin(Math.PI * ((t / 1.6) % 1))
          }
        }
      } else if (this.state === YW.CHARGE) lit = 0.3 + 0.7 * this.charge
      else if (this.state === YW.FIRE) lit = 1
      else lit += 0.12
      L.lit += (Math.min(1, lit) - L.lit) * Math.min(1, 14 * dt)
    }
    // 念力
    const G = this.grab
    const pull = G ? G.grip(t) * (G.there ? 0.4 : 1) : 0
    // 牠消失了，抓著船的那一圈光也跟著淡掉
    L.grip = Math.max(this.gone ? pull * L.on : pull, this.toss ? 1 : 0, 0.8 * this.slow)
    L.gx = mx
    L.gy = my
    // 遺物
    for (let i = 0; i < RELICS; i++) {
      const r = this.relics[i]
      const o = L.relics[i]
      o.x = r.x
      o.y = r.y
      o.rune = r.st === REL.GIVEN ? -1 : r.rune
      if (r.st !== REL.HOME) {
        o.a = 0.5
        o.g = 0.75 + 0.15 * Math.sin(t * 2 + i * 2)
        continue
      }
      const d = Math.hypot(r.x - mx, r.y - my)
      let g = 0.34 * (1 - smoothstep(HINT_R - 9, HINT_R + 3, d)) + (r.found ? 0.13 : 0) + (i === this.near ? 0.5 * this.prog : 0)
      if (r.kind === RELIC.SONAR && t >= r.pingT) g += 1.1 * Math.exp((r.pingT - t) / ECHO_T)
      if (r.kind === RELIC.DARK) g += 0.75 * smoothstep(0.35, 1, w.dark) * (0.85 + 0.15 * Math.sin(t * 1.7)) * (1 - smoothstep(DARK_R - 20, DARK_R, d))
      o.a = r.kind === RELIC.LAMP ? 1.1 : 0.22
      o.g = Math.min(1.3, g)
    }
    // 激光：蓄力的時候把一個頂點轉過去對準，從那個頂點打出來
    const aim = this.state === YW.FIRE ? 1 : this.state === YW.CHARGE ? smoothstep(0, 0.85, this.charge) : 0
    this.aim = Math.max(aim, this.aim - dt / UNAIM_T)
    L.turn(t, dt, this.aim, this.ux, this.uy)
    this.ray(t)
    this.grit(t)
    // 鏡頭慢慢偏過去，抓住、晃船的時候跟著震。開砲：移過去拍牠和岩壁（船在牠後面，會暫時看不到；這時候船是牠抓著的，不用開）
    const fire = this.state === YW.FIRE
    if (fire) this.aimPan(w)
    else {
      this.pt.x = G ? G.pan(w) : 0
      this.pt.y = 0
    }
    const pace = 1 - Math.exp(-(fire ? 3 * smoothstep(0, 0.35, t - this.fireT) : 1.7) * dt)
    this.panX += (this.pt.x - this.panX) * pace
    this.panY += (this.pt.y - this.panY) * pace
    if (Math.abs(this.panX) + Math.abs(this.panY) < 0.01 && !G) this.panX = this.panY = 0
    const k = G ? G.shock(t) : 0
    w.shake.x += this.panX + k * Math.sin(t * 37)
    w.shake.y += this.panY + 0.7 * k * Math.sin(t * 29 + 1)
  }

  /** 照激光的方向，從畫面中間走幾公尺以內還離邊邊 m 公尺以上（左右多留 8 公尺） */
  private inView(w: World, m: number): number {
    return Math.min((0.5 * w.viewW - m - 8) / Math.max(0.01, Math.abs(this.ux)), (0.5 * w.viewH - m) / Math.max(0.01, Math.abs(this.uy)))
  }

  /**
   * 開砲的時候鏡頭偏多少（放在 pt）：牠和被打穿的岩壁都在畫面裡。岩壁那一頭平常多留一點（看得到粉塵滾出來），
   * 能量球會被切掉的話少留一點；離太遠、怎麼樣都放不下就岩壁優先
   */
  private aimPan(w: World): void {
    const { shot, bore } = this.den
    const { ux, uy } = this
    const x = bore.ax + ux * this.wall
    const y = bore.ay + BODY_MID + uy * this.wall
    const { beam } = this.look
    let back = Math.min(0.5 * Math.hypot(x - shot.x, y - shot.y), this.inView(w, 10))
    const tight = this.inView(w, 4)
    const need = Math.hypot(x - beam.x, y - beam.y) - tight
    if (need <= tight) back = Math.max(back, need)
    this.pt.x = x - ux * back - w.cam.x
    this.pt.y = y - uy * back - w.cam.y
  }

  /** 能量球、激光 */
  private ray(t: number): void {
    const b = this.look.beam
    const { shot, bore } = this.den
    b.k = b.ball = b.pull = 0
    b.len = 0
    b.ux = this.ux
    b.uy = this.uy
    if (this.state === YW.CHARGE) {
      // 蓄力：頂點上聚出一顆球，越滿越大；按著的時候四周的光往裡面吸
      if (this.charge <= 0.02) return
      this.look.tipAt(b)
      const full = this.charge >= 1 ? 0.06 * Math.sin((t - this.fullT) * 7) : 0
      b.ball = Math.min(1, 0.4 + this.charge) * this.look.on
      b.r = BALL_R * (0.15 + 0.85 * this.charge + full)
      b.pull = this.held ? this.look.on : 0
      return
    }
    const u = t - this.fireT
    if (!(u >= 0 && u < FIRE_T + OFF_T)) return
    this.look.tipAt(b)
    // 噴完：整道一下子細下去，沒了
    const on = 1 - smoothstep(FIRE_T, FIRE_T + OFF_T, u)
    const mouth = Math.hypot(bore.ax - shot.x, bore.ay + BODY_MID - shot.y)
    const end = u < MUZZLE ? (mouth * u) / MUZZLE : mouth + Math.min(this.len, (u - MUZZLE) * BORE_V)
    b.k = Math.min(1, u / 0.06, 3 * on)
    b.w = BEAM_W * on
    b.len = Math.max(0, end - Math.hypot(b.x - shot.x, b.y - shot.y))
    b.ball = on
    b.r = BALL_R * (1 + 0.2 * smoothstep(0, 0.12, u)) * on
  }

  /** 岩石的粉塵：打到哪裡揚到哪裡，洞口、盡頭各滾出來一團；一開始很濃，慢慢沉下去、散掉 */
  private grit(t: number): void {
    const q = this.look.dust
    const { bore } = this.den
    const { ux, uy } = this
    const len = Math.max(0, this.len - this.wall)
    /** 打到岩壁、打到盡頭以後幾秒 */
    const u = t - this.fireT - MUZZLE - this.wall / BORE_V
    const v = u - len / BORE_V
    q.k = 0
    if (!(u > 0 && u < DUST_T)) return
    q.k = 1 - smoothstep(0.45 * DUST_T, DUST_T, u)
    q.g = 0.55 + 0.4 * this.look.beam.k
    q.x = bore.ax + ux * this.wall
    q.y = bore.ay + BODY_MID + uy * this.wall
    q.ux = ux
    q.uy = uy
    q.len = Math.min(len, u * BORE_V)
    q.t = u
    q.thr = 0.12 + 0.5 * smoothstep(1.5, DUST_T, u)
    q.rm = PUFF[0] + PUFF[1] * (1 - Math.exp(-u / 1.6))
    q.re = v > 0 ? PUFF_END[0] + PUFF_END[1] * (1 - Math.exp(-v / 1.6)) : 0
    q.sh = 14 * (1 - Math.exp(-u / 2))
  }

  // ── 存檔 ─────────────────────────────────────────────────────────
  save(): YiwenSave {
    const idx = (f: (r: RelicNow) => boolean): number[] => this.relics.map((_, i) => i).filter((i) => f(this.relics[i]))
    return { lines: this.lines, given: idx((r) => r.st >= REL.FLY), found: idx((r) => r.found), tossed: this.tossed, open: this.open, held: this.heldT }
  }

  /** 除錯、截圖（?yiwen=）：2 話說完了、3 三件都帶在船上、4 都還牠了等著開砲、5 洞打開了；船放在牠面前。1 是還沒遇到，不動 */
  debug(w: World, k: number): void {
    if (!(k >= 2)) return
    const all = [0, 1, 2]
    this.load(w, { lines: RELICS, given: k >= 4 ? all : [], found: k >= 3 ? all : [], tossed: 0, open: k >= 5, held: 0 })
    if (k === 3) for (const r of this.relics) r.st = REL.CARRY
    const st = k >= 4 ? this.den.shot : this.den.talk
    w.teleport(st.ax, st.ay, Math.sign(st.x - st.ax) || 1)
  }

  /** 剛建好的世界從 p 接著開 */
  load(w: World, p: YiwenSave): void {
    this.lines = Math.max(0, Math.min(RELICS, p.lines))
    this.tossed = p.tossed
    this.heldT = p.held
    this.seen = this.lines > 0 || p.found.length > 0
    for (const i of p.found) if (this.relics[i]) this.relics[i].found = true
    for (const i of p.given) {
      if (!this.relics[i]) continue
      this.relics[i].st = REL.GIVEN
      this.look.part[i] = 1
      this.given++
    }
    if (p.open) {
      this.open = true
      this.state = YW.DONE
      this.look.on = 0
      // 已經打開的洞：附近的地形一算好就是開著的，不要一塊一塊冒出來
      w.terrain.dig(this.hole, Infinity)
    } else if (this.given === RELICS) {
      this.state = YW.CHARGE
      this.stand = this.den.shot
      this.look.x = this.stand.x
      this.look.y = this.stand.y
    } else if (this.lines === RELICS) this.state = YW.SEEK
    this.since = w.t
  }
}
