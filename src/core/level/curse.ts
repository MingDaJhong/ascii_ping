/**
 * 夢沒有醒：解夢沒解開的第二種收場（另一種是船被拍碎；規則在 lord.ts，畫法在 curseskin.ts）。
 *
 * 以前是項鍊斷掉、變成一隻千眼追船。使用者說不對：井主要船幫牠找齊項鍊，就不應該把項鍊留下來。
 * 改成像被詛咒：觸手鬆開、眼睛闔上，牠帶著項鍊走了，可是夢裡的火燒到外面來。看到的一下是假的、一下是真的：
 *
 *   假的   整片岩壁都在燒，一眼就知道不是真的。每一次長得都不一樣：船的四周空著，只開一條假的路，船頭前面常常是一堵燒著的牆，
 *          還一直往船擠過來。撞不到，開過去就穿過去了；可是真的岩壁、回波這時候全部看不到，只能靠剛剛記得的開
 *   真的   火從船的四周往外燒穿，露出真的岩壁；剛露出來的那一下照回波的樣子亮一下（綠的），不用等下一次 ping 就看得到路
 *
 * 長短照雜湊（一秒閃不到一次）；一開始假的久，後來真的越來越久，慢慢醒過來。
 *
 * 夢是在井裡做的，井又寬又高，看不到岩壁也撞不到東西（使用者試過：「在井裡很安全，詛咒沒影響」）。所以還在井裡的時候是輕的（mild）：
 * 火只從畫面的邊上竄進來一下就退，船的四周一直看得到真的，也不倒數（不然在井裡等到醒最划算）。一出井火整個撲過來，
 * 從這時候開始算 CURSE_T 秒；鑽回井裡就退到邊上、停止倒數。san 就是還剩多久：在井裡是滿的，出了井一路退到 0。
 *
 * 存檔不記：接著開就醒了。全部決定性，每一步不配置記憶體
 */
import { hash2 } from '../noise'
import { echoDecayFast } from '../sonar'
import type { World } from '../world'
import { BODY_MID } from './plan'

/** 出井以後幾秒 */
export const CURSE_T = 40
/** 假的、真的一段各幾秒（剛開始、快醒了），每一段再長一點、短一點幾成 */
const FAKE = [2.3, 1.4] as const
const REAL = [1.5, 2.8] as const
const VARY = 0.22
/**
 * 還在井裡：火竄進來蓋住幾成（畫面四周先蓋，這麼多剛好燒不到船旁邊）、一陣火幾秒、隔幾秒再來（一開始、第 LAST 段以後：
 * 開完一口井要一百秒，一直來會煩）、一秒燒進來、退掉幾成
 */
const MILD = { COVER: 0.35, FAKE: 1.9, REAL: [3.4, 6], LAST: 16, IN: 0.9, OUT: 0.6 } as const
/** 第一段假的幾秒：夢才剛闔上，要來得及看懂（在井裡也是整片都燒） */
const FIRST = 2.8
/** 燒起來、燒穿各幾秒（算在那一段裡） */
const CATCH = 0.45
const BURN = 0.6
/** 真的岩壁燒穿以後幾秒最亮（差不多整個畫面都露出來了） */
const BARE = 0.3
/** 假的那一段以船幾秒以後的地方為中間（船一直在動） */
const AHEAD = 0.5
/** 假的路跟船頭差幾度（最少、最多）：不會剛好在前面 */
const ROAD = [50, 140] as const

export class Curse {
  /** 還沒醒、什麼時候開始的；出井以後一共幾秒、已經過了幾秒 */
  on = false
  t0 = 0
  T = CURSE_T
  out = 0
  /** 還在井裡：輕的，也不倒數 */
  mild = true
  /** 這一段是假的嗎、第幾段、什麼時候開始、幾秒 */
  fake = false
  n = 0
  since = 0
  len = 0
  /** 假的蓋住幾成（換的時候慢慢燒開）；火燒了幾秒 */
  cover = 0
  flow = 0
  /** 假的地形：以哪裡為中間、雜訊的種子、那條假的路往哪邊（cos、sin）；井主站的地方也要空著（離中間多遠，沒有的話很遠） */
  ax = 0
  ay = 0
  seed = 0
  c = 1
  s = 0
  hx = 1e4
  hy = 1e4
  private readonly salt: number

  constructor(salt: number) {
    this.salt = salt
  }

  /** 還剩幾成（san 照這個退） */
  get left(): number {
    return this.on ? Math.max(0, 1 - this.out / this.T) : 0
  }

  /** 現在整片都是假的：真的岩壁、小聲納的回波、據點的箭頭都不能信（在井裡火只燒到邊上，這些都還是真的） */
  get lying(): boolean {
    return this.on && this.fake && (!this.mild || this.n === 0)
  }

  /** 這一段過了幾成（岩壁擠過來多少） */
  used(t: number): number {
    return Math.min(1, (t - this.since) / this.len)
  }

  /** 真的岩壁自己亮著幾成（1 = 跟波剛打到一樣亮） */
  bare(t: number): number {
    return this.on && !this.fake && !this.mild ? echoDecayFast(Math.max(0, t - this.since - BARE)) : 0
  }

  /** 夢闔上了，火留在外面。(x, y) 是井主站的地方 */
  start(w: World, x: number, y: number): void {
    this.on = this.mild = true
    this.t0 = this.since = w.t
    this.n = this.out = 0
    this.fake = true
    this.len = FIRST
    // 眼皮還蓋著，不用慢慢燒起來
    this.cover = 1
    this.flow = 0
    this.scene(w)
    this.hx = x - this.ax
    this.hy = y - this.ay
  }

  /** inside：船還在井裡 */
  step(w: World, dt: number, inside: boolean): void {
    if (!this.on) return
    this.flow += dt
    if (!inside) this.out += dt
    if (inside !== this.mild) {
      this.mild = inside
      // 一出井，火馬上撲過來
      if (!inside) this.turn(w, true)
    }
    const over = this.out >= this.T
    if (over ? this.fake : w.t - this.since >= this.len) this.turn(w, !this.fake)
    const soft = this.mild && this.n > 0
    const to = !this.fake ? 0 : soft ? MILD.COVER : 1
    if (this.cover < to) this.cover = Math.min(to, this.cover + dt * (soft ? MILD.IN : 1 / CATCH))
    else this.cover = Math.max(to, this.cover - dt * (soft && this.cover <= MILD.COVER ? MILD.OUT : 1 / BURN))
    if (over && this.cover === 0) this.on = false
  }

  /** 假的換真的、真的換假的 */
  private turn(w: World, fake: boolean): void {
    this.fake = fake
    this.since = w.t
    const [a, b] = this.mild && !fake ? MILD.REAL : fake ? FAKE : REAL
    const len = this.mild && fake ? MILD.FAKE : a + (b - a) * Math.min(1, this.mild ? this.n / MILD.LAST : this.out / this.T)
    this.len = len * (1 + VARY * (2 * this.rnd(++this.n, 1) - 1))
    if (fake) this.scene(w)
  }

  /** 換一片假的地形 */
  private scene(w: World): void {
    const s = w.sub
    this.ax = s.x + AHEAD * s.vx
    this.ay = s.y + BODY_MID + AHEAD * s.vy
    this.seed = Math.floor(1e6 * this.rnd(this.n, 2))
    // 往上、往下輪流，每次都不一樣
    const up = ((this.n >> 1) + (this.salt & 1)) % 2 === 0 ? 1 : -1
    const a = ((ROAD[0] + (ROAD[1] - ROAD[0]) * this.rnd(this.n, 3)) * Math.PI) / 180
    this.c = Math.cos(a) * (s.k < 0 ? -1 : 1)
    this.s = Math.sin(a) * up
    this.hx = this.hy = 1e4
  }

  private rnd(n: number, k: number): number {
    return hash2(n, k, this.salt ^ 0x5f3)
  }
}
