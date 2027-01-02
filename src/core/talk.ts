/**
 * 跟「異文」用燈對話：三句話怎麼走、念力怎麼抓船。關卡裡什麼時候開始、說完以後怎樣在 level/yiwen.ts；
 * 這裡的 Solo 是 ?talk 的練習場：自由探索的峽谷裡只有對話，說完了再來一輪。
 *
 * 異文吃掉聲音、只看得懂光：探照燈就是船的嘴巴。一句話這樣走（TALK）：
 *   SAY     牠說一句：身體一長一短地亮（跟低沉的嗡嗡聲一起），身體中間一個一個浮出外星字
 *   DECODE  對頻，把亂碼解成「怎麼閃」。兩條波：牠的、你的。方向鍵拉寬、壓窄你的波，疊到牠的上面，亂碼越準越清楚，疊準了整句一次解開
 *           （先做過一個字一捲、捲進框裡按空白鍵：跟修船的抓時機同一種玩法，又一直在等，使用者比過以後選了對頻）
 *   REPLY   照著用探照燈打回去：按住 L 燈才亮，短按是點、按久一點是劃。打錯只重來這一句，不受傷
 *   NOD     聽懂了，下一句
 * 三句是 2、3、3 個字，越後面閃越多下（LINES）。牠說話的時候本來就照著閃：看得懂、記得住的人不用解碼，DECODE 的時候直接用燈打回去也算。
 *
 * 字跟閃法是固定的：一個字上面的小東西就是怎麼閃（點 = 短、槓 = 長，見 CODES），玩久了真的看得懂。
 *
 * 對話的時候念力把船拉住（Grab）：推得動一點點、走不掉，所以不用顧方向，兩隻手空出來解碼、打燈。
 *
 * 不會卡死在對話裡：同一句打錯 GIVE 次牠就當你說對了；對頻調太久，容許的誤差慢慢放寬；
 * 一直沒有動靜（人走開了），念力晃三次船以後牠就膩了（bored），放不放手看是誰開的（關卡裡會放）。
 *
 * 這裡不碰 DOM：提示、聲音、按鍵在 ui/talk-scene.ts，牠的樣子在 level/yiwenskin.ts。句子照雜湊決定，每次打開都一樣
 */
import type { Stand } from './level/den'
import { BODY_MID } from './level/plan'
import { Look, RUNE0 } from './level/yiwenskin'
import { hash1, smoothstep } from './noise'
import type { World } from './world'

/** 世界裡的異文（World.alien）：關卡裡的（level/yiwen.ts）、?talk 的練習（Solo）。World 每一步叫 drive → carry → step */
export interface Alien {
  /** 牠的樣子（畫面照這個畫） */
  readonly look: Look
  /** 正在說的話（沒在說是 null）、正抓著船的念力（沒抓是 null） */
  readonly talk: Talk | null
  readonly grab: Grab | null
  /** 空白鍵、探照燈現在是拿來跟牠說話、開砲的（不發聲納、按住燈才亮） */
  readonly busy: boolean
  /** 走這一步之前：方向鍵被拿去用的話先收起來 */
  drive(w: World): void
  /** 船現在是被念力甩著走的話，搬到這一步該在的地方，回傳 true（不算推力、碰撞） */
  carry(w: World, dt: number): boolean
  /** 走完這一步以後 */
  step(w: World, dt: number): void
  /** 空白鍵；探照燈按下去、放開；燈不是玩家自己放開的（選單、切到別的視窗） */
  press(t: number): void
  lamp(on: boolean, t: number): void
  drop(): void
  /** 這個世界不要了（重來、換地形）：聲納、燈還成抓住以前的樣子，下一個世界才不會照著被牠關掉的 */
  leave(w: World): void
}

/** 一句話走到哪裡：念力把船拉過來、牠在說、解碼、打燈回話、聽懂了、三句都說完了 */
export const TALK = { PULL: 0, SAY: 1, DECODE: 2, REPLY: 3, NOD: 4, END: 5 } as const

/**
 * 一短多長（秒）；一長是三短，同一個字裡面隔一短。一短加間隔 0.36 秒，一秒最多閃不到三次：
 * 牠很大一隻，閃得更快的話對光敏感的人會不舒服
 */
export const DIT = 0.18
/** 字跟字中間隔多久、說完以後停一下再開始解碼（秒） */
const REST = 0.55
const SAY_END = 0.45
/** 按住 L 幾秒以上算長（以下算短） */
export const LONG = 0.28
/** 燈至少亮這麼久（秒）：點得很快的時候，一按一放可能在同一格裡，畫面上會看不到 */
const MIN_ON = 0.1
/** 對頻：一條波有兩個數字，寬窄（示波器裡有幾個波，越多越窄）、高低（0～1）；各自的範圍 */
const F_LO = 1.3
const F_HI = 7.2
const A_LO = 0.2
/** 剛按下去、按久了一秒調多少（幾個波）：點一下是微調，按住才快；高低的調法是它的幾成 */
const TURN_SLOW = 0.6
const TURN_FAST = 3.4
const TURN_A = 0.4
/** 差多少以內算疊準（幾個波；使用者試過鬆、中、緊，選了中），高低是它的幾成；疊準多久才解開（秒）：掃過去的不算，要停得住 */
const TOL = 0.15
const TOL_A = 0.7
export const LOCK_T = 0.3
/** 差多少以內手一放開就自己吸過去（疊準的幾倍）、吸多快（1／秒）：最後那一點點不用一下一下慢慢點，那樣很繁瑣 */
const PULL_IN = 2.6
const PULL_K = 5
/** 第二句牠的波會慢慢飄：飄多遠（幾個波）、多快（1／秒） */
const DRIFT = 0.8
const DRIFT_W = 0.55
/** 聽懂了演多久（只亮一下：太長就是在等）、幾秒沒有動靜牠就晃一下船再說一次、晃幾次以後膩了 */
const NOD_T = 0.9
const IDLE = 12
const BORED = 3
/** 體諒手感不好的人：同一句打錯幾次牠就當你說對了；對頻調了 [從, 到] 幾秒，容許的誤差慢慢放寬到幾倍（不超過自己吸過去的範圍） */
const GIVE = 6
const LAX = [20, 40]
const LAX_K = 2.5
/** 沒在說話的時候身體多亮（說話的時候最亮是 1）：看得到牠在那裡，又暗得出一長一短 */
export const IDLE_G = 0.2
/**
 * 三句：[幾個字, 最少閃幾下, 最多閃幾下]。第一句一短一長，等於教學；
 * 第三句跟第二句一樣三個字、閃的次數多一點（使用者要的 2、3、3：四個字太長）
 */
export const LINES: readonly (readonly [number, number, number])[] = [[2, 2, 2], [3, 4, 4], [3, 5, 6]]

/** 異文的字用 hifi.ts 的第 RUNE0 個開始的 40 個（主幹 8 種 × 小東西 5 種）；第幾種小東西 → 怎麼閃：一點、兩點、一槓、兩槓、三點 */
const STEMS = 8
const CODES = ['.', '..', '-', '--', '...']
export const codeOf = (rune: number): string => CODES[Math.floor((rune - RUNE0) / STEMS)]

/** 念力把船拉過來最快多快（公尺／秒）；離停的地方這麼近就算停好了（一直推著油門也推不到這麼遠，不會卡在這裡） */
const PULL_V = 18
const NEAR = 4.5
/**
 * 念力抓多緊：船往目標速度靠過去多快（1／秒）。拉過去的時候抓得緊（油門往後推到底也抵抗不了，只是慢一點）；
 * 說話的時候鬆一點，推油門推得動大約 4 公尺
 */
const GRIP_PULL = 10
const GRIP = 4
/** 牠看到燈以後幾秒才抓住船、抓到最緊；晃一下船要多久 */
const GRAB_T = 0.9
const GRAB_FULL = 1.8
const TUG_T = 1.1

/** 閃一下：牠說的時候從第幾秒亮到第幾秒、是哪一個字的、是不是長的 */
interface Blink {
  on: number
  off: number
  word: number
  long: boolean
}
/** 一句話：哪幾個字（異文的第幾個字）、怎麼閃、說完要幾秒 */
export interface Line {
  runes: number[]
  blinks: Blink[]
  len: number
}

/**
 * 排三句話（同一個 seed 每次一樣）：有短有長、相鄰的兩個字閃法不一樣、一句裡的字長得都不一樣才認得出來、閃的次數照 LINES。
 * 三句的最後一個字也都不一樣：那個字就是牠要找的東西（level/yiwen.ts 的遺物）
 */
export function linesOf(seed: number): Line[] {
  let seq = 0
  const rnd = (): number => hash1(++seq, seed)
  const ends: number[] = []
  return LINES.map(([n, lo, hi]) => {
    // 試不到就用固定的
    let runes = [0, 2, 1, 3].slice(0, n).map((kind, i) => RUNE0 + kind * STEMS + ((i + 3 * ends.length) % STEMS))
    for (let a = 0; a < 400; a++) {
      const kinds = Array.from({ length: n }, () => Math.floor(rnd() * CODES.length))
      const flat = kinds.map((k) => CODES[k]).join('')
      if (flat.length < lo || flat.length > hi || !flat.includes('.') || !flat.includes('-') || kinds.some((k, i) => i > 0 && k === kinds[i - 1])) continue
      const stems = Array.from({ length: STEMS }, (_, k) => k)
      for (let i = stems.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1))
        ;[stems[i], stems[j]] = [stems[j], stems[i]]
      }
      const p = kinds.map((kind, i) => RUNE0 + kind * STEMS + stems[i])
      if (ends.includes(p[n - 1])) continue
      runes = p
      break
    }
    ends.push(runes[n - 1])
    const blinks: Blink[] = []
    let t = 0.3
    runes.forEach((rune, i) => {
      for (const c of codeOf(rune)) {
        const len = c === '-' ? 3 * DIT : DIT
        blinks.push({ on: t, off: t + len, word: i, long: c === '-' })
        t += len + DIT
      }
      t += REST - DIT
    })
    return { runes, blinks, len: t - REST + SAY_END }
  })
}

/**
 * 念力抓著船：拉到停的地方、抓住、偶爾晃一下，最後還給玩家。說話、開砲的時候都是這一個。
 * 整艘一起拉（沒有力矩），所以船身是平的；玩家推油門還是推得動幾公尺：感覺得到是被抓著，不是操作壞掉
 */
export class Grab {
  readonly stand: Stand
  /** 什麼時候看到船的（世界時間；GRAB_T 秒以後才真的抓住）、停好了嗎 */
  readonly since: number
  there = false
  /** 抓住、晃船幾次了（聲音那一層跟上一步比，多了就響） */
  grabs = 0
  private tugT = -Infinity
  /** 牠在船的哪一邊（1 右、-1 左） */
  private readonly dir: number
  /** 抓住以前玩家自己的設定，放開的時候還回去 */
  private readonly auto: boolean
  private readonly light: boolean

  constructor(w: World, stand: Stand) {
    this.stand = stand
    this.since = w.t
    this.dir = Math.sign(stand.x - stand.ax) || 1
    this.auto = w.autoPing
    this.light = w.sub.light
    // 牠把聲音吃掉，發聲納沒有用；船頭一直朝著牠
    w.autoPing = false
    w.input.face = this.dir
  }

  /** 放開：聲納、燈、船頭照抓住以前的 */
  free(w: World): void {
    w.autoPing = this.auto
    w.sub.light = this.light
    w.input.face = 0
  }

  /** 晃一下船 */
  tug(t: number): void {
    this.tugT = t
    this.grabs++
  }

  /** 現在抓多緊（0～1） */
  grip(t: number): number {
    return this.there ? 1 : smoothstep(GRAB_T, GRAB_FULL, t - this.since)
  }

  /** 晃到哪裡（0～1～0） */
  private sway(t: number): number {
    const u = (t - this.tugT) / TUG_T
    return u > 0 && u < 1 ? Math.sin(Math.PI * u) : 0
  }

  /** 畫面跟著震多大（公尺）：抓住的那一下、晃船的時候 */
  shock(t: number): number {
    return 0.35 * this.sway(t) + (this.there ? 0 : 0.3 * Math.max(0, 1 - Math.abs(t - this.since - 1.3) / 0.6))
  }

  /** 鏡頭往牠那邊偏多少（公尺）：船和牠都在畫面裡（畫面窄的時候多偏一點） */
  pan(w: World): number {
    return this.dir * Math.max(9, Math.abs(this.stand.x - this.stand.ax) + 21 - 0.55 * w.viewW)
  }

  /** 每一步：把船往停的地方拉，遠的時候照固定的速度，近了慢下來 */
  step(w: World, dt: number): void {
    const s = w.sub
    const t = w.t
    const u = t - this.since
    if (u >= GRAB_T && u - dt < GRAB_T) this.grabs++
    // 推過方向鍵的話 World 會記「幾秒以後自動駕駛」：每一步都蓋掉，不然放開 8 秒船就自己開走（自由探索）
    w.manualUntil = Infinity
    const dx = this.stand.ax + 6 * this.dir * this.sway(t) - s.x
    const dy = this.stand.ay - s.y
    const d = Math.hypot(dx, dy)
    const v = d > 1e-6 ? Math.min(PULL_V, 2.2 * d) / d : 0
    const q = this.grip(t) * (1 - Math.exp(-(this.there ? GRIP : GRIP_PULL) * dt))
    s.vx += (dx * v - s.vx) * q
    s.vy += (dy * v - s.vy) * q
    if (u > 1.5 && Math.hypot(this.stand.ax - s.x, this.stand.ay - s.y) < NEAR) this.there = true
  }
}

export class Talk {
  phase: number = TALK.PULL
  /** 這個階段什麼時候開始的（世界時間） */
  since: number
  /** 第幾句；每換一句 key 加 1（提示要重排） */
  line: number
  key = 1
  readonly lines: Line[]
  readonly grab: Grab
  /** 解開了（看得到怎麼閃） */
  solved = false
  /** 燈打對幾下了；燈按著嗎、什麼時候按下去的、這一下算不算（牠還在說的時候按的不算） */
  sent = 0
  held = false
  private downT = -Infinity
  private counting = false
  /** 上一次按對、按錯（提示變綠、變紅晃一下） */
  okT = -Infinity
  badT = -Infinity
  /** 上一次有動靜是什麼時候、連續晃了幾次船都沒有動靜；膩了：可以放人走了 */
  private idleT: number
  private idles = 0
  bored = false
  /** 對頻：牠的波、你的波（f 寬窄、a 高低），疊準幾秒了、什麼時候疊準的 */
  readonly its = { f: 0, a: 0 }
  readonly mine = { f: 0, a: 0 }
  fit = 0
  lockT = -Infinity
  private itsF = 0
  /** 方向鍵、搖桿（世界走之前先記下來，見 drive）、同一個方向按多久了、手還按著（對頻用掉了，先不要推船） */
  private inX = 0
  private inY = 0
  private turn = 0
  private turnX = 0
  private turnY = 0
  private kept = false
  /** 花在對頻上幾秒：全部、這一句（調越久聲音越小） */
  decodeT = 0
  lineT = 0
  /** 從什麼時候開始說的、燈打錯幾次（全部、這一句） */
  private startT: number
  wrongs = 0
  private misses = 0
  /** 發生過幾次（ui 跟上一步比，多了就響）：牠嗡一聲（這一聲多長）、聽懂了 */
  hums = 0
  humLen = DIT
  nods = 0
  private readonly seed: number

  /** grab：抓著船的念力（還沒停好的話等停好才開始說）；from：從第幾句開始（前面的說過了） */
  constructor(grab: Grab, seed: number, t: number, from = 0) {
    this.grab = grab
    this.seed = seed
    this.lines = linesOf(seed)
    this.line = from
    this.since = this.idleT = this.startT = t
    if (grab.there) this.phase = TALK.SAY
    this.retune()
  }

  /** 這一句的字（異文的第幾個字）、怎麼閃 */
  get runes(): number[] {
    return this.lines[this.line].runes
  }
  get blinks(): Blink[] {
    return this.lines[this.line].blinks
  }

  /** 對頻：這一句牠的波長什麼樣子、你的波一開始在哪裡 */
  private retune(): void {
    const r = (k: number): number => hash1(this.line * 8 + k, this.seed + 12)
    const { its, mine } = this
    its.f = this.itsF = 3.4 + 1.6 * r(1)
    // 一開始差一大截：一眼看得出來要拉寬還是壓窄
    mine.f = its.f + (r(2) < 0.5 ? -1 : 1) * (1.3 + 0.6 * r(3))
    its.a = mine.a = 0.75
    if (this.line === 2) {
      its.a = r(4) < 0.5 ? 0.38 + 0.12 * r(5) : 0.82 + 0.16 * r(5)
      mine.a = its.a < 0.6 ? its.a + 0.34 + 0.12 * r(6) : its.a - 0.36 - 0.12 * r(6)
    }
    this.fit = this.turn = this.lineT = 0
  }

  private go(phase: number, t: number): void {
    this.phase = phase
    this.since = this.idleT = t
  }

  /** 玩家有動靜 */
  private stir(t: number): void {
    this.idleT = t
    this.idles = 0
  }

  /** 差多少以內算疊準（幾個波）：這一句調很久了就慢慢放寬 */
  private get tol(): number {
    return TOL * (1 + (LAX_K - 1) * smoothstep(LAX[0], LAX[1], this.lineT))
  }

  /** 對頻：現在差得夠少，算疊準 */
  get near(): boolean {
    const tol = this.tol
    return Math.abs(this.mine.f - this.its.f) <= tol && Math.abs(this.mine.a - this.its.a) <= tol * TOL_A
  }

  /** 對頻：有多接近（0 = 差很遠、1 = 疊準了）。亂碼多清楚、牠的身體多亮都照這個 */
  get clear(): number {
    return 1 - smoothstep(0.08, 1, Math.hypot((this.mine.f - this.its.f) / 1.5, (this.mine.a - this.its.a) / 0.5))
  }

  /**
   * 世界走這一步之前：對頻的時候方向鍵、搖桿拿去調波，不要連船一起推（反正被念力抓著，推了只是晃）。
   * 疊準的那一刻手通常還按著：放開以前都不推，不然船會突然抖一下。step() 會放回去
   */
  drive(w: World): void {
    this.inX = w.input.x
    this.inY = w.input.y
    if (this.phase === TALK.DECODE) this.kept = true
    else if (this.inX === 0 && this.inY === 0) this.kept = false
    if (this.kept) w.input.x = w.input.y = 0
  }

  /** 對頻的一步：照方向鍵調自己的波，疊準夠久就整句解開 */
  private tune(t: number, dt: number): void {
    const { its, mine } = this
    if (this.line === 1) its.f = this.itsF + DRIFT * Math.sin(DRIFT_W * (t - this.since))
    const x = this.inX
    const y = this.line === 2 ? this.inY : 0
    const sx = Math.sign(x)
    const sy = Math.sign(y)
    if (sx === 0 && sy === 0) this.turn = 0
    else {
      // 調過頭往回按：從慢的開始，才停得準
      if (sx * this.turnX < 0 || sy * this.turnY < 0) this.turn = 0
      this.turn += dt
      this.stir(t)
    }
    this.turnX = sx
    this.turnY = sy
    const v = (TURN_SLOW + (TURN_FAST - TURN_SLOW) * smoothstep(0.06, 0.55, this.turn)) * dt
    mine.f = Math.min(F_HI, Math.max(F_LO, mine.f + x * v))
    mine.a = Math.min(1, Math.max(A_LO, mine.a + y * v * TURN_A))
    // 夠近了、手放開：自己吸過去貼好（牠的波在飄的話也跟著）。寬窄、高低各看各的
    const q = 1 - Math.exp(-PULL_K * dt)
    const tol = TOL * PULL_IN
    if (sx === 0 && Math.abs(its.f - mine.f) <= tol) mine.f += (its.f - mine.f) * q
    if (sy === 0 && Math.abs(its.a - mine.a) <= tol * TOL_A) mine.a += (its.a - mine.a) * q
    this.fit = this.near ? this.fit + dt : Math.max(0, this.fit - 3 * dt)
    if (this.fit >= LOCK_T) this.locked(t)
  }

  /** 疊準了：整句一次解開 */
  private locked(t: number): void {
    this.mine.f = this.its.f
    this.mine.a = this.its.a
    this.solved = true
    this.okT = this.lockT = t
    this.go(TALK.REPLY, t)
  }

  /** 空白鍵：對頻的時候不用按；看到疊準了順手按下去的話直接算，沒疊準按了也不罰 */
  press(t: number): void {
    this.stir(t)
    if (this.phase === TALK.DECODE && this.near) this.locked(t)
  }

  /** 探照燈：按下去、放開（按住才亮） */
  lamp(on: boolean, t: number): void {
    if (on === this.held) return
    this.held = on
    this.stir(t)
    if (on) {
      this.downT = t
      this.counting = this.phase === TALK.DECODE || this.phase === TALK.REPLY
      return
    }
    if (!this.counting) return
    this.counting = false
    const long = t - this.downT >= LONG
    if (this.blinks[this.sent].long !== long) {
      this.wrong(t)
      return
    }
    this.okT = t
    if (++this.sent >= this.blinks.length) this.got(t)
  }

  /** 這一句聽懂了（沒解開就直接打對的話：看得懂，一樣算解開） */
  private got(t: number): void {
    this.sent = this.blinks.length
    this.solved = true
    this.nods++
    this.go(TALK.NOD, t)
  }

  /** 燈不是玩家自己放開的（打開選單、切到別的視窗）：放掉，這一下不算對也不算錯 */
  drop(): void {
    this.held = this.counting = false
  }

  /** 換下一句（說完了是 END） */
  next(t: number): void {
    if (this.line + 1 >= this.lines.length) {
      this.go(TALK.END, t)
      return
    }
    this.line++
    this.key++
    // 換句的時候燈還按著：放開的那一下不要算進新的這一句
    this.solved = this.counting = false
    this.sent = this.misses = 0
    this.retune()
    this.go(TALK.SAY, t)
  }

  private wrong(t: number): void {
    this.sent = 0
    this.wrongs++
    this.badT = t
    // 一直打不對：牠懂你的意思了
    if (++this.misses >= GIVE) this.got(t)
  }

  /** 這一下按多久了（0 = 剛按、1 = 夠長了）；沒按著、不算的時候是 -1 */
  holding(t: number): number {
    return this.held && this.counting ? Math.min(1, (t - this.downT) / LONG) : -1
  }

  /** 燈現在該亮嗎：剛開始是玩家自己開著的，念力抓住的時候被牠關掉，之後按住才亮 */
  lit(t: number): boolean {
    if (this.phase === TALK.PULL && t - this.grab.since < 1) return true
    return this.held || t - this.downT < MIN_ON
  }

  /** 說到現在幾秒（說完了就停在那裡） */
  took(t: number): number {
    return Math.max(0, (this.phase === TALK.END ? this.since - NOD_T : t) - this.startT)
  }

  /** 每一步（世界走完一步以後） */
  step(w: World, dt: number): void {
    const t = w.t
    const u = t - this.since
    w.input.x = this.inX
    w.input.y = this.inY
    if (this.phase === TALK.DECODE) {
      this.decodeT += dt
      this.lineT += dt
      this.tune(t, dt)
    }
    switch (this.phase) {
      case TALK.PULL:
        if (!this.grab.there) break
        this.startT = t
        this.go(TALK.SAY, t)
        break
      case TALK.SAY:
        for (const b of this.blinks) {
          if (b.on > u || b.on <= u - dt) continue
          this.humLen = b.off - b.on
          this.hums++
        }
        if (u >= this.lines[this.line].len) this.go(this.solved ? TALK.REPLY : TALK.DECODE, t)
        break
      case TALK.DECODE:
      case TALK.REPLY:
        // 該短的按太久了：不用等放開，馬上知道錯了
        if (this.counting && !this.blinks[this.sent].long && t - this.downT >= LONG) {
          this.counting = false
          this.wrong(t)
        }
        // 一直沒有動靜：念力晃一下船，再說一次（解出來的留著）
        if (!this.held && t - this.idleT > IDLE) {
          this.grab.tug(t)
          this.sent = 0
          this.bored = ++this.idles >= BORED
          this.go(TALK.SAY, t)
        }
        break
      case TALK.NOD:
        if (u >= NOD_T) this.next(t)
        break
    }
    w.sub.light = this.lit(t)
  }

  /** 牠的身體現在多亮（0～1）：說話的時候照著閃，你打對一下牠亮一下，聽懂了慢慢亮起來再暗下去 */
  glow(t: number): number {
    const u = t - this.since
    if (this.phase === TALK.NOD) return IDLE_G + (0.95 - IDLE_G) * Math.sin(Math.PI * Math.min(1, u / NOD_T))
    if (this.phase === TALK.END) return 0.34 + 0.12 * Math.sin(u * 1.1)
    if (this.phase !== TALK.SAY) return IDLE_G + 0.2 * Math.exp(-Math.max(0, t - this.okT) / 0.2) + (this.phase === TALK.DECODE ? 0.4 * this.clear ** 2 : 0)
    let k = 0
    // 亮、暗都有一點點坡度，不要硬硬地跳
    for (const b of this.blinks) if (u > b.on) k = Math.max(k, u < b.off ? Math.min(1, (u - b.on) / 0.05) : Math.exp(-(u - b.off) / 0.07))
    return IDLE_G + (1 - IDLE_G) * k
  }

  /** 說到第幾個字了（-1 = 還沒開始說）；不是牠在說的時候是全部 */
  heard(t: number): number {
    if (this.phase === TALK.PULL) return -1
    if (this.phase !== TALK.SAY) return this.runes.length - 1
    const u = t - this.since
    let k = -1
    for (const b of this.blinks) if (u > b.on - 0.12) k = b.word
    return k
  }

  /** 身體中間現在浮出哪一個字（-1 = 沒有）：牠說到的、正在解的（整句一起解：輪流）、正在打回去的那一個 */
  rune(t: number): number {
    if (this.phase === TALK.DECODE && this.sent === 0) return this.runes[Math.floor((t - this.since) / 0.8) % this.runes.length]
    if (this.phase === TALK.DECODE || this.phase === TALK.REPLY) return this.runes[this.blinks[this.sent].word]
    const k = this.phase === TALK.SAY ? this.heard(t) : -1
    return k >= 0 ? this.runes[k] : -1
  }

  /** 牠說話的樣子寫進 Look */
  paint(L: Look, t: number): void {
    L.lit = this.glow(t)
    L.rune = this.rune(t)
    L.runeK = this.phase === TALK.SAY ? 0.35 + 0.65 * L.lit : this.phase === TALK.DECODE ? 0.25 + 0.5 * this.clear : 0.5
  }
}

/** ?talk 的練習場：船從這麼遠被拉過去（公尺）；牠在船停下來的地方前面多遠、多高 */
const FROM = 30
const AHEAD = 42
const ABOVE = 4
const SOLO_SEED = 6871

/** ?talk：自由探索的峽谷裡只有對話，沒有遺物，說完了再來一輪（練習、試手感用） */
export class Solo implements Alien {
  readonly look = new Look()
  talk: Talk
  round = 0
  readonly busy = true
  readonly grab: Grab

  /** 船現在在哪裡就從哪裡開始（場地由 ui/sonar-scene.ts 選：峽谷最寬的一段） */
  constructor(w: World) {
    const ax = w.sub.x + FROM
    const ay = w.terrain.pathY(ax) - BODY_MID
    const { look } = this
    look.x = ax + AHEAD
    look.y = ay + ABOVE
    w.sub.light = true
    this.grab = new Grab(w, { x: look.x, y: look.y, ax, ay })
    this.talk = new Talk(this.grab, SOLO_SEED, w.t)
  }

  drive(w: World): void {
    this.talk.drive(w)
  }
  carry(): boolean {
    return false
  }
  step(w: World, dt: number): void {
    const t = w.t
    const { grab, look } = this
    this.talk.step(w, dt)
    grab.step(w, dt)
    this.talk.paint(look, t)
    look.grip = grab.grip(t) * (grab.there ? 0.4 : 1)
    look.gx = w.sub.x - 1.6
    look.gy = w.sub.y + BODY_MID
    // 鏡頭慢慢偏過去，抓住、晃船的時候跟著震
    const k = grab.shock(t)
    w.shake.x += grab.pan(w) * smoothstep(0.4, 3, t - grab.since) + k * Math.sin(t * 37)
    w.shake.y += 0.7 * k * Math.sin(t * 29 + 1)
  }

  /** 空白鍵：說完了的話再來一輪 */
  press(t: number): void {
    if (this.talk.phase !== TALK.END) this.talk.press(t)
    else if (t - this.talk.since > 0.6) this.again(t)
  }
  lamp(on: boolean, t: number): void {
    this.talk.lamp(on, t)
  }
  drop(): void {
    this.talk.drop()
  }
  leave(w: World): void {
    this.grab.free(w)
  }

  /** 再來一輪：換三句，船已經在牠面前了，不用再拉一次 */
  private again(t: number): void {
    this.talk = new Talk(this.grab, SOLO_SEED + 101 * ++this.round, t)
  }

  /** 試玩用：這一句跳過，直接下一句（最後一句的話換下一輪） */
  skip(t: number): void {
    const T = this.talk
    if (T.phase === TALK.PULL) return
    if (T.phase === TALK.END || T.line + 1 >= T.lines.length) this.again(t)
    else T.next(t)
  }
}
