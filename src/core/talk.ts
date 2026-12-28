/**
 * 跟「異文」用燈對話的試玩（只有 ?talk 才載入，還沒放進關卡）。
 *
 * 異文吃掉聲音、只看得懂光：探照燈就是船的嘴巴。一句話這樣走（TALK）：
 *   SAY     牠說一句：身體一長一短地亮（跟低沉的嗡嗡聲一起），身體中間一個一個浮出外星字
 *   DECODE  對頻，把亂碼解成「怎麼閃」。兩條波：牠的、你的。方向鍵拉寬、壓窄你的波，疊到牠的上面，亂碼越準越清楚，疊準了整句一次解開
 *           （先做過一個字一捲、捲進框裡按空白鍵：跟修船的抓時機同一種玩法，又一直在等，使用者比過以後選了對頻）
 *   REPLY   照著用探照燈打回去：按住 L 燈才亮，短按是點、按久一點是劃。打錯只重來這一句，不受傷
 *   NOD     聽懂了，下一句
 * 一輪三句，2、3、3 個字，越後面閃越多下（LINES）。牠說話的時候本來就照著閃：看得懂、記得住的人不用解碼，DECODE 的時候直接用燈打回去也算。
 *
 * 字跟閃法是固定的：一個字上面的小東西就是怎麼閃（點 = 短、槓 = 長，見 CODES），玩久了真的看得懂。
 *
 * 對話的時候念力把船拉住（hold）：推得動一點點、走不掉，所以不用顧方向，兩隻手空出來解碼、打燈。
 *
 * 這裡不碰 DOM：提示、聲音、按鍵在 ui/talk-scene.ts，牠的樣子在 beast.ts。句子照雜湊決定（第幾輪、第幾句），每次打開都一樣
 */
import { Brush, WrongLetters } from './beast'
import type { Field } from './field'
import { SKIN } from './field'
import { MAT } from './grid'
import { BODY_MID } from './level/plan'
import { hash1, smoothstep, vnoise2 } from './noise'
import type { World } from './world'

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
/** 聽懂了演多久、幾秒沒有動靜牠就晃一下船再說一次 */
const NOD_T = 1.5
const IDLE = 12
/** 沒在說話的時候身體多亮（說話的時候最亮是 1）：看得到牠在那裡，又暗得出一長一短 */
export const IDLE_G = 0.2
/**
 * 三句：[幾個字, 最少閃幾下, 最多閃幾下]。第一句一短一長，等於教學；
 * 第三句跟第二句一樣三個字、閃的次數多一點（使用者要的 2、3、3：四個字太長）
 */
export const LINES: readonly (readonly [number, number, number])[] = [[2, 2, 2], [3, 4, 4], [3, 5, 6]]

/** 異文的字用 hifi.ts 的第 10～49 個（主幹 8 種 × 小東西 5 種）；第幾種小東西 → 怎麼閃：一點、兩點、一槓、兩槓、三點 */
const RUNE0 = 10
const STEMS = 8
const CODES = ['.', '..', '-', '--', '...']
export const codeOf = (rune: number): string => CODES[Math.floor((rune - RUNE0) / STEMS)]

/** 異文在船停下來的地方前面多遠、多高（公尺） */
const AHEAD = 42
const ABOVE = 4
/** 船從這麼遠被拉過去、最快多快；離停的地方這麼近就開始說（一直推著油門也推不到這麼遠，不會卡在這裡） */
const FROM = 30
const PULL_V = 11
const NEAR = 4.5
/**
 * 念力抓多緊：船往目標速度靠過去多快（1／秒）。拉過去的時候抓得緊（油門往後推到底也抵抗不了，只是慢一點）；
 * 說話的時候鬆一點，推油門推得動大約 4 公尺
 */
const GRIP_PULL = 10
const GRIP = 4

/** 閃一下：牠說的時候從第幾秒亮到第幾秒、是哪一個字的、是不是長的 */
interface Blink {
  on: number
  off: number
  word: number
  long: boolean
}

export class Talk {
  phase: number = TALK.PULL
  /** 這個階段什麼時候開始的（世界時間） */
  since = 0
  /** 第幾輪、第幾句；每換一句 key 加 1（提示要重排） */
  round = 0
  line = 0
  key = 0
  /** 這一句的字（異文的第幾個字）、怎麼閃 */
  runes: number[] = []
  blinks: Blink[] = []
  private sayLen = 0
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
  /** 上一次有動靜、念力晃船是什麼時候 */
  private idleT = 0
  private tugT = -Infinity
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
  /** 花在對頻上幾秒：這一輪、這一句（調越久聲音越小） */
  decodeT = 0
  lineT = 0
  /** 這一輪從什麼時候開始、燈打錯幾次 */
  private startT = 0
  wrongs = 0
  /** 發生過幾次（ui 跟上一步比，多了就響）：牠嗡一聲（這一聲多長）、被念力抓住、聽懂了 */
  hums = 0
  humLen = DIT
  grabs = 0
  nods = 0
  /** 船停在哪裡、異文在哪裡 */
  readonly ax: number
  readonly ay: number
  readonly mx: number
  readonly my: number
  private seq = 0

  /** 船現在在哪裡就從哪裡開始（場地由 ui/sonar-scene.ts 選：峽谷最寬的一段） */
  constructor(w: World) {
    this.ax = w.sub.x + FROM
    this.ay = w.terrain.pathY(this.ax) - BODY_MID
    this.mx = this.ax + AHEAD
    this.my = this.ay + ABOVE
    // 牠把聲音吃掉，發聲納沒有用；船頭一直朝著牠
    w.autoPing = false
    w.input.face = 1
    w.sub.light = true
    this.since = this.idleT = w.t
    this.compose()
  }

  private rnd(): number {
    return hash1(++this.seq, 6871)
  }

  /** 排這一句：幾個字、怎麼閃、兩條波 */
  private compose(): void {
    const [n, lo, hi] = LINES[this.line]
    // 有短有長、相鄰的兩個字不一樣、閃的次數剛好；試不到就用固定的
    let kinds = [0, 2, 1, 3].slice(0, n)
    for (let a = 0; a < 300; a++) {
      const p = Array.from({ length: n }, () => Math.floor(this.rnd() * CODES.length))
      const flat = p.map((k) => CODES[k]).join('')
      if (flat.length < lo || flat.length > hi || !flat.includes('.') || !flat.includes('-') || p.some((k, i) => i > 0 && k === p[i - 1])) continue
      kinds = p
      break
    }
    // 主幹打散：一句裡的字都長得不一樣，才認得出來
    const stems = this.shuffle()
    this.runes = kinds.map((kind, i) => RUNE0 + kind * STEMS + stems[i])
    this.blinks = []
    let t = 0.3
    this.runes.forEach((rune, i) => {
      for (const c of codeOf(rune)) {
        const len = c === '-' ? 3 * DIT : DIT
        this.blinks.push({ on: t, off: t + len, word: i, long: c === '-' })
        t += len + DIT
      }
      t += REST - DIT
    })
    this.sayLen = t - REST + SAY_END
    // 換句的時候燈還按著（試玩的「下一句」）：放開的那一下不要算進新的這一句
    this.solved = this.counting = false
    this.sent = 0
    this.key++
    this.retune()
  }

  /** 對頻：這一句牠的波長什麼樣子、你的波一開始在哪裡 */
  private retune(): void {
    const r = (k: number): number => hash1(this.key * 8 + k, 6883)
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

  /** 0～STEMS - 1 打散 */
  private shuffle(): number[] {
    const a = Array.from({ length: STEMS }, (_, k) => k)
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rnd() * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }

  private go(phase: number, t: number): void {
    this.phase = phase
    this.since = this.idleT = t
  }

  /** 對頻：現在差得夠少，算疊準 */
  get near(): boolean {
    return Math.abs(this.mine.f - this.its.f) <= TOL && Math.abs(this.mine.a - this.its.a) <= TOL * TOL_A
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
      this.idleT = t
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

  /** 空白鍵：三句都說完了的話再來一輪。對頻的時候不用按；看到疊準了順手按下去的話直接算，沒疊準按了也不罰 */
  press(t: number): void {
    this.idleT = t
    if (this.phase === TALK.END) {
      if (t - this.since > 0.6) this.again(t)
      return
    }
    if (this.phase === TALK.DECODE && this.near) this.locked(t)
  }

  /** 再來一輪：換三句，船已經在牠面前了，不用再拉一次 */
  private again(t: number): void {
    this.round++
    this.line = 0
    this.wrongs = this.decodeT = 0
    this.compose()
    this.startT = t
    this.go(TALK.SAY, t)
  }

  /** 探照燈：按下去、放開（按住才亮） */
  lamp(on: boolean, t: number): void {
    if (on === this.held) return
    this.held = on
    this.idleT = t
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
    if (++this.sent < this.blinks.length) return
    // 沒解開就直接打對了：看得懂，一樣算解開
    this.solved = true
    this.nods++
    this.go(TALK.NOD, t)
  }

  /** 燈不是玩家自己放開的（打開選單、切到別的視窗）：放掉，這一下不算對也不算錯 */
  drop(): void {
    this.held = this.counting = false
  }

  /** 試玩用：這一句跳過，直接下一句（最後一句的話回到第一句） */
  skip(t: number): void {
    if (this.phase === TALK.PULL) return
    if (this.phase === TALK.END || this.line + 1 >= LINES.length) this.again(t)
    else this.nextLine(t)
  }

  private nextLine(t: number): void {
    this.line++
    this.compose()
    this.go(TALK.SAY, t)
  }

  private wrong(t: number): void {
    this.sent = 0
    this.wrongs++
    this.badT = t
  }

  /** 這一下按多久了（0 = 剛按、1 = 夠長了）；沒按著、不算的時候是 -1 */
  holding(t: number): number {
    return this.held && this.counting ? Math.min(1, (t - this.downT) / LONG) : -1
  }

  /** 燈現在該亮嗎：剛開始是玩家自己開著的，念力抓住的時候被牠關掉，之後按住才亮 */
  lit(t: number): boolean {
    if (this.phase === TALK.PULL && t - this.since < 1) return true
    return this.held || t - this.downT < MIN_ON
  }

  /** 這一輪到現在幾秒（說完了就停在那裡） */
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
        if (u >= 0.9 && u - dt < 0.9) this.grabs++
        if (u > 1.5 && Math.hypot(this.ax - w.sub.x, this.ay - w.sub.y) < NEAR) {
          this.startT = t
          this.go(TALK.SAY, t)
        }
        break
      case TALK.SAY:
        for (const b of this.blinks) {
          if (b.on > u || b.on <= u - dt) continue
          this.humLen = b.off - b.on
          this.hums++
        }
        if (u >= this.sayLen) this.go(this.solved ? TALK.REPLY : TALK.DECODE, t)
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
          this.tugT = t
          this.grabs++
          this.sent = 0
          this.go(TALK.SAY, t)
        }
        break
      case TALK.NOD:
        if (u < NOD_T) break
        if (this.line + 1 < LINES.length) this.nextLine(t)
        else this.go(TALK.END, t)
        break
    }
    w.sub.light = this.lit(t)
    this.hold(w, dt)
  }

  /** 念力現在抓多緊（0～1） */
  grip(t: number): number {
    return this.phase === TALK.PULL ? smoothstep(0.9, 1.8, t - this.since) : 1
  }

  /** 念力晃船晃到哪裡（0～1～0） */
  private tug(t: number): number {
    const u = (t - this.tugT) / 1.1
    return u > 0 && u < 1 ? Math.sin(Math.PI * u) : 0
  }

  /**
   * 念力：把船往停的地方拉，遠的時候照固定的速度，近了慢下來。整艘一起拉（沒有力矩），所以船身是平的。
   * 玩家推油門還是推得動幾公尺：感覺得到是被抓著，不是操作壞掉
   */
  private hold(w: World, dt: number): void {
    const s = w.sub
    const t = w.t
    // 推過方向鍵的話 World 會記「幾秒以後自動駕駛」：每一步都蓋掉，不然放開 8 秒船就自己開走
    w.manualUntil = Infinity
    const tug = this.tug(t)
    const dx = this.ax + 6 * tug - s.x
    const dy = this.ay - s.y
    const d = Math.hypot(dx, dy)
    const v = d > 1e-6 ? Math.min(PULL_V, 2.2 * d) / d : 0
    const q = this.grip(t) * (1 - Math.exp(-(this.phase === TALK.PULL ? GRIP_PULL : GRIP) * dt))
    s.vx += (dx * v - s.vx) * q
    s.vy += (dy * v - s.vy) * q
    // 鏡頭往異文那邊偏一點，船和牠都在畫面裡（畫面窄的時候多偏一點）；抓住、晃船的時候跟著震
    const u = this.phase === TALK.PULL ? smoothstep(0.4, 3, t - this.since) : 1
    const pan = Math.max(9, AHEAD + 21 - 0.55 * w.viewW)
    const shock = 0.35 * tug + (this.phase === TALK.PULL ? 0.3 * Math.max(0, 1 - Math.abs(t - this.since - 1.3) / 0.6) : 0)
    w.shake.x = pan * u + shock * Math.sin(t * 37)
    w.shake.y = shock * 0.7 * Math.sin(t * 29 + 1)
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
}

/** 把對話中的異文、抓著船的念力畫進 Field（render.ts 的 show；跟 ?beast 一樣只有 CPU 版） */
export class TalkShow {
  talk: Talk | null = null
  private readonly brush = new Brush()
  private readonly body = new WrongLetters()

  constructor() {
    // 牠四周壞掉的畫面一秒換不到三次：大片地閃更快的話對光敏感的人會不舒服
    this.body.churn = 2.5
  }

  draw(f: Field, x0: number, y0: number, mps: number, beam: Float32Array, w: World): void {
    const n = f.W * f.H
    if (!f.alt || f.alt.length !== n) f.alt = new Uint8Array(n)
    f.alt.fill(0)
    f.altT = w.t
    const T = this.talk
    if (!T) return
    const { brush: b, body } = this
    const t = w.t
    b.begin(f, x0, y0, mps, beam, w, SKIN.RUNES, T.mx, T.my)
    this.grab(b, w, T.grip(t) * (T.phase === TALK.PULL ? 1 : 0.4))
    body.lit = T.glow(t)
    body.rune = T.rune(t)
    body.runeK = T.phase === TALK.SAY ? 0.35 + 0.65 * body.lit : T.phase === TALK.DECODE ? 0.25 + 0.5 * T.clear : 0.5
    body.draw(b, t, T.mx, T.my)
  }

  /** 念力：船的四周一圈淡淡的異文在流動，抓得越緊越亮 */
  private grab(b: Brush, w: World, k: number): void {
    if (k < 0.02) return
    const t = w.t
    const cx = w.sub.x - 1.6
    const cy = w.sub.y + BODY_MID
    b.region(cx - 25, cx + 25, cy - 12, cy + 12, (x, y) => {
      const u = (x - cx) / 25
      const v = (y - cy) / 12
      const q = Math.sqrt(u * u + v * v)
      const e = 1 - Math.abs(q - 0.82) / 0.18
      if (e <= 0) return false
      const g = k * e * (0.05 + 0.9 * Math.max(0, vnoise2(x * 0.3 - t * 0.9, y * 0.45, 311) - 0.55))
      if (g < 0.03) return false
      b.a = 0
      b.m = b.gm = MAT.PLASMA
      b.g = g
      b.e = 0
      return true
    })
  }
}
