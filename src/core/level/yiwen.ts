/**
 * 關卡裡的異文：互助的怪物，不攻擊（使用者決定的）。住在哪裡、東西放哪裡是 den.ts，怎麼說話是 talk.ts，長什麼樣子是 yiwenskin.ts。
 *
 * 走一趟（YW）：
 *   WAIT    牠看不懂聲音、只看得到光：船開著探照燈從牠前面經過，念力就把船拉過去。關著燈的話看不到你，可以溜過去
 *   TALK    三句話（talk.ts）。每聽懂一句，海圖上圈出一件牠弄丟的東西大概在哪裡：那一句最後一個字就是那件東西的字
 *   SEEK    在大廳裡找回來。海圖（Tab）上標著在哪裡，可是一件一件看法不一樣（den.ts 的 RELIC）：聲納掃過才看得到、關燈才看得到、
 *           開燈才看得到，用錯了就完全看不見（shown；使用者決定的）。用對方法看到了（整個在畫面裡），牠就用念力抓住、拔起來、拉過去，
 *           身上缺的那一份就亮起來。以前要開到旁邊撈、再帶回去給牠：時間大半花在來回跑，解謎反而只佔一點點
 *   CHARGE  三件都還牠了：牠移到牆邊，船跟過去，按住探照燈幫牠蓄力，放開就開砲（只有牠打得穿岩石，打在哪裡見 den.ts）
 *   FIRE    岩石熔出一個洞（bore.ts）
 *   DONE    幫完了，牠完全消失（使用者決定的）：光束一收就淡掉，畫面、海圖、小地圖上都沒有了，只剩那個洞。牠的大廳千眼還是不會進來
 *
 * 不幫牠：聽完了、東西還沒找齊就想從出口離開，先被拖慢，硬闖就沿著來的路甩回入口那一頭（不撞牆、不扣船殼）。甩過 TOSS_MAX 次就不擋了
 * （沒有獎勵；回頭還是可以繼續幫），所以不理牠也一定過得了關。
 * 好處：一塊鋼板（捷徑的當場給，密室的在密室裡），再加一條捷徑（省一大段路）或牠的海圖室（密室：後面怎麼走、箱子、千眼睡在哪裡
 * 都畫到海圖上，guide.ts）；成績卡上多一個牠的字。
 * 千眼追著船進了大廳：牠轉過去看著千眼，用念力抓住、捏爆，不會再回來（protect；使用者決定的：看得出來是牠在保護你）。離太遠的話一閃到船旁邊來擋。
 * 船在牠的大廳裡，睡著的千眼吵不醒（hosts）；千眼的地盤也離大廳很遠（lair.ts 的 APART）：不要一邊找遺物、一邊被攻擊。
 * 只保護到這裡：沒被牠消滅的千眼，離開大廳、開一段路以後遇到了照樣會咬（使用者決定的）
 * 從牠第一次抓住船開始，在牠的大廳、密室裡的時間都不算進「準時」（heldT）：以前只扣被抓著的，幫牠反而會少一顆星。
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
import { EYE, NBUB, type Eyes } from './eyes'
import { type Den, RELIC, RELICS, type Stand } from './den'
import { Guide } from './guide'
import type { Level } from './level'
import { LOOT } from './loot'
import { BODY_MID } from './plan'
import { Look, yiwenLum } from './yiwenskin'

export const YW = { WAIT: 0, TALK: 1, SEEK: 2, CHARGE: 3, FIRE: 4, DONE: 5 } as const
/** 遺物：插在原來的地方、被念力抓住拔起來、正飛去給牠、還給牠了 */
export const REL = { HOME: 0, CARRY: 1, FLY: 2, GIVEN: 3 } as const

/** 牠看得到多遠的燈光、開砲的時候多遠就把船拉過去（公尺，離停船的地方） */
const SEE_R = 75
const CALL_R = 60
/** 放手以後幾秒內不再抓：說到一半走開了、開砲的時候走開了 */
const REST_TALK = 25
const REST_SHOT = 20
/** 說完了幾秒以後放開 */
const BYE = 0.9
/** 開燈才看得到的那一種：靠近到這麼近（公尺），光錐沒有正對著也看得到一點光（燈只照前面，不然到了旁邊反而看不到） */
const HINT_R = 34
/** 關燈才看得到的那一種多遠看得到、眼睛適應到幾成（World.dark）才算看得到 */
const DARK_R = 95
const DARK_K = 0.5
/** 聲納掃到以後亮幾秒 */
const ECHO_T = 2.6
/**
 * 看到遺物（用對方法、離畫面的邊 SIGHT_IN 公尺以上）這麼多秒，牠就動手（使用者選的：不用開到旁邊撈，也不用帶回去）。
 * 先抓緊、拔起來 PLUCK 公尺，看得出來是牠拿的；再越飛越快拉過去，飛幾秒照多遠算（FLY_V 公尺／秒，最少、最多幾秒）。
 * 一開始先往空的地方彎 ARC 公尺（插在地上的往上、倒掛的往下），才不會馬上鑽進旁邊的石頭裡
 */
const SIGHT_T = 0.6
const SIGHT_IN = 4
const PLUCK_T = 0.7
const PLUCK = 3
const FLY_V = 75
const FLY_T = [1.1, 2.2]
const ARC = 18
/** 一件到了以後隔幾秒才拿下一件（一件一件拿，看得清楚） */
const FLY_GAP = 0.5
/** 抓著遺物的那一圈：半徑幾公尺、底下一直有多亮、整圈多亮（一樣除以 yiwenLum，開著燈也看得清楚） */
const PREY_R = 7.5
const PREY_LIT = 0.4
const PREY_RING = 1.2
/** 就在遺物旁邊（公尺）、可是看法不對：寫要換哪一種 */
const WRONG_R = 28
/** 出口前後：離出口還有幾公尺開始拖慢、過了幾公尺甩回去、過了這麼遠就追不到了；離路線多近才算在出口的通道裡 */
const SLOW_S = 30
const TOSS_S = 6
const GONE_S = 90
const WAY_R = 15
/** 拖慢：在最裡面的時候一秒把往外的速度去掉幾成（1／秒） */
const DRAG = 6
/** 甩回去：最多幾次、甩多遠（公尺）、離入口至少留幾公尺、先花幾秒抓到水路中間、平均多快、最少最多幾秒 */
export const TOSS_MAX = 1
const TOSS_D = 220
const TOSS_IN = 26
const TOSS_T0 = 0.7
const TOSS_V = 48
const TOSS_T = [1.6, 5]
/**
 * 消滅千眼：進了大廳、離船這麼近（公尺），或三個放得進同一個畫面（POST_BOX）就動手。追著船、離船 WARD_SHIP 以內的先解決掉才抓船。
 * 先看著牠幾秒（離船 WARD_RUSH 就要撞上來、異文要閃過來的話馬上抓）、抓在半空中幾秒、最後這幾秒慢慢捏扁（捏到底就爆掉）。
 * 要用掉很多能量（使用者要的）：抓住以後 WARD_FULL 秒，身上的點一顆接一顆全部亮起來，一路越轉越快、畫面越來越抖；
 * 爆掉以後力氣用完，慢慢暗下去、停下來
 */
const WARD_NEAR = 34
const WARD_SHIP = 120
const WARD_RUSH = 24
const WARD_LOOK = 0.6
const WARD_GRIP = 5
const WARD_CRUSH = 3.4
const WARD_FULL = 2.2
const WARD_REST = 0.45
/** 一秒轉幾弧度：剛抓住、爆掉以前（中間照指數加速，一路都看得出來在變快）；自己的翻轉快幾倍（太快會看不清楚，轉圈才是主角） */
const WARD_ROLL = [0.6, 5.5]
const WARD_FOLD = [1.2, 1.4]
/** 畫面抖多大（公尺）：爆掉以前最大，剛好接上爆掉那一下的震動（world.ts 的 jolt，1 = 0.6 公尺） */
const WARD_SHAKE = 0.9
/** 爆掉的聲音從吸緊到炸開要這麼久（audio.ts 的 fling）：提早這麼多秒開始放 */
const WARD_POP = 0.55
/**
 * 抓著的時候順便拉到看得清楚的地方（最多拉幾公尺；衝過來的時候被抓住的話常常在畫面邊上、貼著洞頂，念力那一圈會被切掉）：
 * 離異文、離岩石最好這麼遠，離船左右、上下最好這麼遠
 */
const WARD_PULL = 30
const WARD_GAP = 37
const WARD_ROOM = 23
const WARD_CLEAR = [40, 29]
/**
 * 異文閃到哪裡擋：離千眼幾公尺、離船至少幾公尺、四周至少空幾公尺；閃過去、閃回來各淡幾秒；捏爆幾秒以後就回去。
 * 這段時間船也被念力拖慢到這麼快（公尺／秒）：不然一下就開走了，什麼都沒看到
 */
const POST_R = [30, 38, 44, 50]
const POST_SHIP = 24
const POST_GAP = 11
/** 異文、千眼、船左右、上下最多差幾公尺才放得進同一個畫面；差這麼少的話連念力那一圈都放得下，異文不用閃過來 */
const POST_BOX = [80, 44]
const POST_SNUG = [62, 34]
const BLINK = 0.2
const POST_T = 1.4
const POST_V = 5
/**
 * 出手的時候身體、念力那一圈多亮（除以 yiwenLum：開著燈的時候牠自己的光會變暗，而牠閃到船後面、燈照不到，不補的話只看得到一顆球；
 * 那一圈太暗的話蓋在千眼身上只剩一條黑的）
 */
const WARD_LIT = 1
const WARD_RING = 1.7
/**
 * 念力那一圈離千眼的身體幾公尺、底下一直有多亮；抓下去的時候從幾倍大收緊、幾秒收好，爆掉的時候幾秒散開、大多少倍。
 * 圈裡面 RING_IN 以內是空的（yiwenskin.ts 的 ring）：身體要整個在這裡面，才看得出來是包著牠，也不會蓋住眼睛
 */
const RING_PAD = 1
const RING_LIT = 0.22
const RING_WIDE = 0.5
const RING_T = [0.35, 0.4]
const RING_IN = 0.7
/** 鏡頭偏過去的時候船離畫面邊邊至少幾公尺（左右、上下）；異文、千眼、船各要留多大的位子 */
const WARD_VIEW = [18, 8]
const VIEW_OF = { alien: 14, eyes: 19, sub: [19, 7] }
/** 除錯的場面（?yiwen=6）：千眼最遠從幾公尺外衝過來 */
const AMBUSH_R = 110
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
/** 密室裡的三件遺物：左右隔幾公尺，旁邊的、中間的比密室中間高幾公尺（船停在下面擋不到） */
const SHELF = [16, 10, 12.5]
/** 淡出、淡入要幾秒（換地方、幫完了消失） */
const FADE = 0.7
/** 等人的時候照第一句的閃法叫一聲：隔幾秒、多近才聽得到（公尺） */
const CALL_T = 7
const CALL_HEAR = 170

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
  /** 看到過了：牠還沒說，海圖上也標出來 */
  found: boolean
  /** 上一次被聲納掃到 */
  pingT: number
  /** 連續看到幾秒了（看到 SIGHT_T 秒牠就來拿） */
  sight: number
}

/** 玩到一半的進度（progress.ts）：說過的、還了的、甩過幾次、洞打開了沒、有幾秒不算進準時 */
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
  /** 船就在哪一件旁邊、可是看法不對（-1 = 沒有）：要換一種才看得到 */
  near = -1
  /** 牠正用念力拉走第幾件（-1 = 沒有） */
  carrying = -1
  /** 看到過牠了（海圖上標出來） */
  seen = false
  /** 甩過幾次、上一次什麼時候甩完、正在被拖慢多少（0～1） */
  tossed = 0
  tossT = -Infinity
  slow = 0
  private toss: { t: number; T: number; s0: number; s1: number; ox: number; oy: number } | null = null
  /** 正在對付的那隻千眼：什麼時候開始看著牠、抓住（NaN = 還沒），抓住的時候牠在哪裡、要拉過來多少 */
  private ward: { e: Eyes; t: number; held: number; x: number; y: number; dx: number; dy: number } | null = null
  /** 閃到哪裡擋（null = 在自己的地方） */
  private post: { x: number; y: number } | null = null
  /** 對付千眼的時候身體亮起來幾成；念力抓牠抓多緊、捏得多扁 */
  private wardK = 0
  private wardG = 0
  private wardC = 0
  /** 念力那一圈：中間在哪裡、左右和上下幾公尺（剛好包住牠的身體），現在是幾倍大 */
  private readonly hoop = { x: 0, y: 0, w: 1, h: 1, k: 1 }
  /** 出多少力（0～1）：身上的點亮幾成；捏了多久（0～1，1 = 要爆了）：轉多快、畫面抖多大 */
  private effort = 0
  private spun = 0
  /** 上一次抓住千眼、開始捏扁是什麼時候（聲音用） */
  gripT = -Infinity
  crushT = -Infinity
  /** 開砲蓄了幾成、燈按著嗎 */
  charge = 0
  held = false
  private fullT = NaN
  private idleT = 0
  private idles = 0
  /** 不算進準時的時間（秒）：被抓著、被甩著，還有幫牠的時候在大廳、密室裡的 */
  heldT = 0
  /** 什麼時候以後才再抓；什麼時候淡出、去哪裡 */
  private restT = -Infinity
  private stand: Stand
  private next: Stand | null = null
  /** 上一次抓住遺物、收到、開砲（畫面、聲音用） */
  pickT = -Infinity
  giveT = -Infinity
  fireT = -Infinity
  /** 等人的時候嗡了幾聲（world-sound.ts 跟上一格比，多了就響）、這一聲多長 */
  calls = 0
  callLen = 0
  /** 鏡頭往牠那邊偏多少（慢慢靠過去、慢慢回來） */
  private panX = 0
  private panY = 0
  /** 牠的海圖（密室的箱子撿到以後才有，見 guide.ts） */
  guide: Guide | null = null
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
    this.relics = den.relics.map((r, i) => ({
      kind: r.kind, hx: r.x, hy: r.y, x: r.x, y: r.y, rune: talk[i].runes[talk[i].runes.length - 1],
      st: REL.HOME, since: 0, found: false, pingT: -Infinity, sight: 0,
    }))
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
  /** 第 i 件牠說過在哪裡了嗎（海圖上標出來） */
  told(i: number): boolean {
    return i < this.lines
  }
  /** 幫完了、消失了（噴完的那一刻就開始淡掉）：海圖、小地圖不要再標牠 */
  get gone(): boolean {
    return this.state === YW.DONE || (this.state === YW.FIRE && this.since + FIRE_T + OFF_T <= this.now)
  }
  /** 牠現在（或等一下）在哪裡：海圖用 */
  get home(): Stand {
    return this.next ?? this.stand
  }
  /** 牠的海圖什麼時候到手的（撿到密室那一箱的時候；還沒、這一關是捷徑的話是 -Infinity） */
  get chartT(): number {
    const { items, all } = this.level.salvage
    return this.open && items.length > all && items[all].taken ? items[all].since : -Infinity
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
    if (this.grab || this.toss || (this.state !== YW.WAIT && this.mine(w.sub.x, w.sub.y))) this.heldT += dt
    // 正在對付千眼：解決了才開口說話
    if (!(this.ward && this.talk?.phase === TALK.PULL)) this.talk?.step(w, dt)
    this.grab?.step(w, dt)
    // 抓到一半船壞了：放手，讓玩家去修
    if (this.grab && !Yiwen.well(w)) this.quit(w, REST_TALK)
    // 看得到船嗎、拉得過去嗎：一秒看幾次就好
    const tick = !this.level.done && Math.floor(t * 4) !== Math.floor((t - dt) * 4)
    if (tick && !this.seen && Math.hypot(w.sub.x - this.stand.x, w.sub.y - this.stand.y) < 0.55 * w.viewW + 20) this.seen = true
    switch (this.state) {
      case YW.WAIT:
        this.call(w, dt)
        if (tick && t > this.restT && !this.toss && !this.ward && !this.away && w.lampOn && Yiwen.well(w) && this.reach(w, this.den.talk, SEE_R)) {
          if (this.chased()) break
          this.hold(w, this.den.talk)
          this.talk = new Talk(this.grab!, this.den.seed, t, this.lines)
          this.go(YW.TALK, t)
        }
        break
      case YW.TALK:
        this.speak(w)
        break
      case YW.SEEK:
        if (this.given === RELICS && t - this.giveT > 1.6 && !this.ward && !this.away) this.settleUp(w)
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
        if (!this.guide && this.chartT > -Infinity) this.guide = new Guide(this.level, this.den.s1)
        break
    }
    this.move(dt)
    this.guard(w, dt)
    this.protect(w, dt)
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
  /** 三件遺物：用對方法看到了，牠就用念力抓住、拔起來、拉回自己身上。一件一件來 */
  private things(w: World, dt: number): void {
    const t = w.t
    const mx = w.sub.x - 1.6
    const my = w.sub.y + BODY_MID
    this.near = -1
    if (this.carrying >= 0) this.haul(w, this.relics[this.carrying], this.den.relics[this.carrying].up)
    if (this.level.done) return
    // 說完話、沒在忙才騰得出手
    const free = this.state === YW.SEEK && !this.grab && !this.toss && !this.ward && !this.away && this.look.on > 0.9
    for (let i = 0; i < RELICS; i++) {
      const r = this.relics[i]
      if (r.st !== REL.HOME) continue
      const d = Math.hypot(r.x - mx, r.y - my)
      const seen = r.kind === RELIC.SONAR ? r.found : this.spotted(w, r, d)
      if (seen) r.found = true
      const inside = Math.abs(r.x - w.cam.x) < w.viewW / 2 - SIGHT_IN && Math.abs(r.y - w.cam.y) < w.viewH / 2 - SIGHT_IN
      r.sight = seen && inside ? r.sight + dt : 0
      if (!free) continue
      if (this.carrying < 0 && r.sight > SIGHT_T && t - this.giveT > FLY_GAP) this.pluck(w, i)
      else if (d < WRONG_R && !this.shown(w, r)) this.near = i
    }
  }

  /** 念力抓住第 i 件 */
  private pluck(w: World, i: number): void {
    const r = this.relics[i]
    this.carrying = i
    r.st = REL.CARRY
    r.since = this.pickT = w.t
    for (let k = 0; k < 14; k++) w.bubbles.spawn(r.x + (hash1(k, 6263) - 0.5) * 3, r.y - 2 + 4 * hash1(k, 6269), 0, 0.6, 0.08 + 0.16 * hash1(k, 6271), 2 + 2 * hash1(k, 6277))
  }

  /** 抓著的那一件：先拔起來（一直抖），再越飛越快拉到牠身上。終點是牠平常在的地方：牠可能剛好閃去擋千眼 */
  private haul(w: World, r: RelicNow, up: number): void {
    const t = w.t
    const u = t - r.since
    if (r.st === REL.CARRY) {
      r.x = r.hx + 0.35 * Math.sin(t * 43)
      r.y = r.hy + up * PLUCK * smoothstep(0.2, 1, u / PLUCK_T) + 0.2 * Math.sin(t * 37)
      if (u < PLUCK_T) return
      r.st = REL.FLY
      r.since = t
      return
    }
    const { x, y } = this.stand
    const y0 = r.hy + up * PLUCK
    const q = Math.min(1, u / Math.max(FLY_T[0], Math.min(FLY_T[1], Math.hypot(x - r.hx, y - y0) / FLY_V)))
    const e = q * q * (1.5 - 0.5 * q)
    const a = (1 - e) * (1 - e)
    const b = 2 * (1 - e) * e
    r.x = a * r.hx + b * (0.7 * r.hx + 0.3 * x) + e * e * x
    r.y = a * y0 + b * (0.7 * y0 + 0.3 * y + up * ARC) + e * e * y
    const h = Math.floor(t * 60)
    w.bubbles.spawn(r.x + (hash1(h, 6281) - 0.5) * 2, r.y + (hash1(h, 6287) - 0.5) * 4, 0, 0.5, 0.06 + 0.14 * hash1(h, 6299), 1 + hash1(h, 6301))
    if (q < 1) return
    r.st = REL.GIVEN
    r.since = t
    this.carrying = -1
    this.given++
    this.giveT = t
    w.jolt = Math.max(w.jolt, 0.25)
  }

  /** 現在的看法對嗎：每一種只有一種看法，用錯了完全看不見（使用者決定的） */
  private shown(w: World, r: RelicNow): boolean {
    return r.kind === RELIC.SONAR ? r.found : r.kind === RELIC.DARK ? w.dark > DARK_K : w.lampOn
  }

  /** 遠遠地就看到了：關燈看得到微光的、探照燈照到反光的（聲納的在 pinged） */
  private spotted(w: World, r: RelicNow, d: number): boolean {
    const s = w.sub
    if (r.kind === RELIC.DARK) return w.dark > DARK_K && d < DARK_R && Math.abs(r.x - s.x) < w.viewW / 2 && Math.abs(r.y - s.y) < w.viewH / 2
    if (r.kind !== RELIC.LAMP || !w.lampOn) return false
    if (d < HINT_R) return true
    if (!w.lamp || d > 80) return false
    // 在光錐裡（render.ts 的 BEAM_HALF，往下斜一點），中間沒有被岩石擋住
    const lx = s.x + s.k * LAMP_U
    const ly = s.y + LAMP_V
    const L = Math.hypot(r.x - lx, r.y - ly)
    const a = Math.atan2(r.y - ly, (r.x - lx) * s.k)
    return L < 62 && Math.abs(a + 0.12) < 0.36 && w.terrain.march(lx, ly, (r.x - lx) / L, (r.y - ly) / L, L) > L - 4
  }

  /** 聲納的波前從 r0 掃到 r1：只有聲納那一種會留下回波（其他的把聲音吃掉）；掃過一次就一直看得到 */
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

  // ── 消滅千眼 ─────────────────────────────────────────────────────
  /** 不在自己的地方（閃到船旁邊擋千眼、還沒閃回去） */
  private get away(): boolean {
    return this.look.x !== this.stand.x || this.look.y !== this.stand.y
  }

  private inBox(x: number, y: number): boolean {
    const b = this.den.box
    return x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1
  }

  /** 在牠的地方：大廳；密室打開以後，洞和密室也算（捷徑不算：那一頭已經是後面的路了） */
  private mine(x: number, y: number): boolean {
    const h = this.hole
    return this.inBox(x, y) || (this.open && this.den.bore.room !== null && x > h.x0 && x < h.x1 && y > h.y0 && y < h.y1)
  }

  /** 船在牠的大廳裡，牠也還在：這裡的王是牠，睡著的千眼吵不醒（level.ts 的 hushed） */
  hosts(w: World): boolean {
    return !this.gone && this.inBox(w.sub.x, w.sub.y)
  }

  /** 醒著的千眼進了大廳；船在大廳裡、千眼還在門口就要撞過來的也算 */
  private inside(w: World, e: Eyes): boolean {
    return e.loose && (this.inBox(e.ox, e.oy) || (e.striking && e.near < WARD_NEAR && this.inBox(w.sub.x, w.sub.y)))
  }

  /** 聲音用：對付千眼用了多少力（0～1），一路越來越大 */
  get strain(): number {
    return this.effort * (0.3 + 0.7 * this.spun)
  }

  /** 牠現在管得了千眼嗎：幫完了消失了、正在開砲、換地方的時候不行 */
  private get able(): boolean {
    return !this.ward && !this.next && !this.away && this.look.on > 0.9 && this.state !== YW.FIRE && !this.gone && !this.level.done
  }

  /** 千眼正追著船、快到了（剛咬完、正在散開的也算）：先不抓船，等牠進來解決掉再說 */
  private chased(): boolean {
    for (const e of this.level.eyes) if ((e.striking || e.tailing) && e.near < WARD_SHIP) return true
    return false
  }

  /** 異文、千眼、船都在同一個畫面裡 */
  private together(w: World, e: Eyes): boolean {
    return Yiwen.fits(w, e, this.look.x, this.look.y, POST_BOX)
  }

  /** 異文在 (x, y) 的話，三個放得進同一個畫面嗎 */
  private static fits(w: World, e: Eyes, x: number, y: number, box: readonly number[]): boolean {
    const sx = w.sub.x
    const sy = w.sub.y + BODY_MID
    return Math.max(x, e.ox, sx) - Math.min(x, e.ox, sx) <= box[0] && Math.max(y, e.oy, sy) - Math.min(y, e.oy, sy) <= box[1]
  }

  /**
   * 開始對付牠：看得到的話先轉過去看著牠；太遠的話馬上抓住，一閃到船旁邊（船被抓著的時候不閃，說話的地方不能換）。
   * 旁邊太窄閃不過去的話先不動手（回傳 false），真的要咬到了才隔著很遠抓
   */
  private face(w: World, e: Eyes): boolean {
    const here = this.together(w, e)
    const post = this.grab || Yiwen.fits(w, e, this.look.x, this.look.y, POST_SNUG) ? null : this.pick(w, e)
    if (!here && !post && !(e.striking && e.near < WARD_NEAR)) return false
    this.ward = { e, t: w.t, held: NaN, x: 0, y: 0, dx: 0, dy: 0 }
    this.post = post
    if (post || !here) this.clutch(w)
    return true
  }

  /** 閃到哪裡：離千眼、離船都有一段距離，四周夠空，盡量在船的那一邊（擋在中間、不會被千眼的身體蓋住）。沒有的話 null（不閃，隔著很遠抓） */
  private pick(w: World, e: Eyes): { x: number; y: number } | null {
    const T = w.terrain
    const sx = w.sub.x
    const sy = w.sub.y + BODY_MID
    const to = Math.atan2(sy - e.oy, sx - e.ox)
    let best = -Infinity
    let at: { x: number; y: number } | null = null
    for (const r of POST_R) {
      for (let k = 0; k < 16; k++) {
        const a = to + (k * Math.PI) / 8
        const x = e.ox + r * Math.cos(a)
        const y = e.oy + 0.7 * r * Math.sin(a)
        if (Math.hypot(x - sx, y - sy) < POST_SHIP || !T.loadedAt(x, y)) continue
        if (!Yiwen.fits(w, e, x, y, POST_BOX)) continue
        const gap = T.sdfLoaded(x, y)
        if (gap < POST_GAP) continue
        // 離千眼太近的話，牠四周壞掉的畫面會蓋住千眼
        const q = Math.min(gap, 20) + 7 * Math.cos(a - to) - 0.25 * Math.abs(y - sy) - 0.8 * Math.max(0, WARD_GAP - Math.hypot(x - e.ox, y - e.oy))
        if (q <= best) continue
        best = q
        at = { x, y }
      }
    }
    return at
  }

  /** 抓住 */
  private clutch(w: World): void {
    const q = this.ward!
    const { e } = q
    const at = this.post ?? this.look
    e.seize(at.x, at.y, w.t)
    q.held = this.gripT = w.t
    q.x = e.ox
    q.y = e.oy
    this.pull(w, at)
  }

  /** 把千眼拉到哪裡：挑空曠、跟異文和船都不會疊在一起、三個放得進畫面的地方，不要拉太遠 */
  private pull(w: World, at: { x: number; y: number }): void {
    const q = this.ward!
    const T = w.terrain
    const { alien, eyes, sub } = VIEW_OF
    const sx = w.sub.x
    const sy = w.sub.y + BODY_MID
    q.dx = q.dy = 0
    let best = Infinity
    for (let n = 0; n <= 80; n++) {
      const r = (WARD_PULL * Math.ceil(n / 16)) / 5
      const a = (n * Math.PI) / 8
      const dx = r * Math.cos(a)
      const dy = r * Math.sin(a)
      const x = q.x + dx
      const y = q.y + dy
      if (!T.loadedAt(x, y)) continue
      const wide = Math.max(at.x + alien, x + eyes, sx + sub[0]) - Math.min(at.x - alien, x - eyes, sx - sub[0])
      const high = Math.max(at.y + alien, y + eyes, sy + sub[1]) - Math.min(at.y - alien, y - eyes, sy - sub[1])
      const cost = 0.15 * r + Math.max(0, WARD_ROOM - T.sdfLoaded(x, y)) + 1.2 * Math.max(0, WARD_GAP - Math.hypot(x - at.x, y - at.y)) +
        40 * Math.max(0, 1 - Math.hypot((x - sx) / WARD_CLEAR[0], (y - sy) / WARD_CLEAR[1])) + Math.max(0, wide - w.viewW) + Math.max(0, high - w.viewH)
      if (cost >= best) continue
      best = cost
      q.dx = dx
      q.dy = dy
    }
  }

  /** 千眼進了大廳：看著牠、抓住、捏爆 */
  private protect(w: World, dt: number): void {
    const t = w.t
    if (this.able) {
      for (let k = 0; k < this.level.eyes.length; k++) {
        const e = this.level.eyes[k]
        if (this.inside(w, e) && (e.near < WARD_NEAR || this.together(w, e)) && this.face(w, e)) break
      }
    }
    const q = this.ward
    if (!q) {
      this.post = null
      this.wardK = Math.max(0, this.wardK - dt / UNAIM_T)
      this.wardG = Math.max(0, this.wardG - dt / 0.3)
      this.wardC = Math.max(0, this.wardC - dt / 0.3)
      this.tire(dt)
      return
    }
    const { e } = q
    this.wardK = Math.min(1, this.wardK + dt / WARD_LOOK)
    if (Number.isNaN(q.held)) {
      this.effort = Math.max(this.effort, 0.25 * this.wardK)
      // 還沒抓就自己散掉、睡著了（咬完、被燙到）
      if (!e.loose) this.ward = null
      else if (t - q.t > WARD_LOOK || (e.striking && e.near < WARD_RUSH)) this.clutch(w)
      return
    }
    const u = t - q.held
    const s = w.sub
    const fast = Math.hypot(s.vx, s.vy)
    if (!this.grab && u < WARD_GRIP + 0.5 && fast > POST_V) {
      const k = 1 - (1 - POST_V / fast) * (1 - Math.exp(-9 * dt))
      s.vx *= k
      s.vy *= k
    }
    if (e.state !== EYE.HELD) {
      // 爆掉了：看著碎塊散光才閃回去
      this.wardG = Math.max(0, this.wardG - dt / RING_T[1])
      this.wardC = Math.max(0, this.wardC - dt / 0.3)
      this.hoop.k += (RING_WIDE * dt) / RING_T[1]
      this.tire(dt)
      if (u > WARD_GRIP + POST_T) this.ward = null
      return
    }
    // 抓著：拉到看得清楚的地方、一直掙扎；最後越捏越扁（一直往外撐回來一點），抖得越厲害
    const up = smoothstep(0, WARD_GRIP - WARD_CRUSH, u)
    const c = (this.wardC = smoothstep(WARD_GRIP - WARD_CRUSH, WARD_GRIP, u))
    e.squash = c + 0.45 * c * (1 - c) * Math.sin(u * 8)
    this.effort = Math.max(this.effort, smoothstep(-0.2, WARD_FULL, u))
    this.spun = Math.min(1, u / WARD_GRIP)
    if (u > WARD_GRIP - WARD_POP && this.crushT < q.held) this.crushT = t
    const x = q.x + q.dx * up + (1.2 * up + 0.8 * c) * Math.sin(u * 13)
    const y = q.y + q.dy * up + 0.9 * up * Math.sin(u * 17)
    e.haul(x - e.ox, y - e.oy)
    this.wardG = smoothstep(0, 0.25, u)
    this.wrap(e)
    this.hoop.k = 1 + RING_WIDE * (1 - smoothstep(0, RING_T[0], u))
    if (u < WARD_GRIP) return
    w.jolt = Math.max(w.jolt, WARD_SHAKE / 0.6)
    for (let k = 0; k < 40; k++) {
      const a = hash1(k, 6353) * Math.PI * 2
      const v = 5 + 13 * hash1(k, 6359)
      w.bubbles.spawn(e.ox + 5 * Math.cos(a), e.oy + 3 * Math.sin(a), v * Math.cos(a), v * Math.sin(a), 0.1 + 0.3 * hash1(k, 6361), 1.2 + 2 * hash1(k, 6367))
    }
    e.kill(t)
  }

  /** 力氣慢慢用完：點暗下去、轉得越來越慢 */
  private tire(dt: number): void {
    const k = Math.exp(-dt / WARD_REST)
    this.effort = Math.max(0, this.effort * k - 0.02 * dt)
    this.spun *= k
  }

  /** 念力那一圈剛好包住千眼的身體（被捏扁的時候跟著縮） */
  private wrap(e: Eyes): void {
    const { bx, by, br } = e
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (let k = 0; k < NBUB; k++) {
      if (br[k] <= 0) continue
      x0 = Math.min(x0, bx[k] - br[k])
      x1 = Math.max(x1, bx[k] + br[k])
      y0 = Math.min(y0, by[k] - br[k])
      y1 = Math.max(y1, by[k] + br[k])
    }
    if (x1 <= x0) return
    const q = this.hoop
    q.x = (x0 + x1) / 2
    q.y = (y0 + y1) / 2
    const w = (x1 - x0) / 2
    const h = (y1 - y0) / 2
    // 長方形剛好框住，橢圓還差四個角：放大到每一顆泡泡都在裡面
    let m = 1
    for (let k = 0; k < NBUB; k++) if (br[k] > 0) m = Math.max(m, Math.hypot((bx[k] - q.x) / w, (by[k] - q.y) / h) + br[k] / Math.max(w, h))
    q.w = (w * m + RING_PAD) / RING_IN
    q.h = (h * m + RING_PAD) / RING_IN
  }

  /** 對付千眼的時候鏡頭偏多少（放在 pt）：異文、千眼（連念力那一圈）、船都在畫面裡，放不下的話船優先（還是玩家在開） */
  private wardPan(w: World): void {
    const q = this.ward!
    const held = !Number.isNaN(q.held)
    const at = this.post ?? this.look
    const ex = held ? q.x + q.dx : q.e.ox
    const ey = held ? q.y + q.dy : q.e.oy
    const { alien, eyes, sub } = VIEW_OF
    const mid = (a: number, ra: number, b: number, rb: number, c: number, rc: number): number =>
      (Math.min(a - ra, b - rb, c - rc) + Math.max(a + ra, b + rb, c + rc)) / 2
    const x = mid(at.x, alien, ex, eyes, w.sub.x, sub[0]) - w.cam.x
    const y = mid(at.y, alien, ey, eyes, w.sub.y + BODY_MID, sub[1]) - w.cam.y
    const mx = Math.max(0, w.viewW / 2 - WARD_VIEW[0])
    const my = Math.max(0, w.viewH / 2 - WARD_VIEW[1])
    this.pt.x = Math.max(-mx, Math.min(mx, x))
    this.pt.y = Math.max(-my, Math.min(my, y))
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
      // 閃到船旁邊擋千眼、閃回來：比換地方快
      const to = this.post ?? this.stand
      if (L.x === to.x && L.y === to.y) L.on = Math.min(1, L.on + dt / (this.post ? BLINK : FADE))
      else if ((L.on -= dt / BLINK) <= 0) {
        L.on = 0
        L.x = to.x
        L.y = to.y
      }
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
      lit = Math.max(Math.min(1, lit), (WARD_LIT / yiwenLum(w)) * this.wardK)
      L.lit += (lit - L.lit) * Math.min(1, 14 * dt)
    }
    // 念力
    const G = this.grab
    const pull = G ? G.grip(t) * (G.there ? 0.4 : 1) : 0
    // 牠消失了，抓著船的那一圈光也跟著淡掉
    L.grip = Math.max(this.gone ? pull * L.on : pull, this.toss ? 1 : 0, 0.8 * this.slow)
    L.gx = mx
    L.gy = my
    L.ringShip()
    // 抓著千眼的時候那一圈在千眼身上
    if (this.wardG > L.grip) {
      const q = this.hoop
      L.grip = (WARD_RING / yiwenLum(w)) * this.wardG
      L.gx = q.x
      L.gy = q.y
      L.gw = q.w * q.k
      L.gh = q.h * q.k
      L.gb = RING_LIT
    }
    // 拿遺物的時候那一圈在遺物身上：抓下去的時候收緊，一路跟著飛
    const ringK = PREY_RING / yiwenLum(w)
    if (this.carrying >= 0 && ringK > L.grip) {
      const r = this.relics[this.carrying]
      const u = r.st === REL.CARRY ? t - r.since : Infinity
      L.grip = ringK * smoothstep(0, 0.25, u)
      L.gx = r.x
      L.gy = r.y
      L.gw = L.gh = PREY_R * (1 + 2 * RING_WIDE * (1 - smoothstep(0, RING_T[0], u)))
      L.gb = PREY_LIT
    }
    // 出力：身上的點全部亮起來，越轉越快
    const force = (L.power = this.effort)
    if (force > 0.005) L.spin(dt, force * WARD_ROLL[0] * (WARD_ROLL[1] / WARD_ROLL[0]) ** this.spun, force * (WARD_FOLD[0] + WARD_FOLD[1] * this.spun))
    // 遺物
    for (let i = 0; i < RELICS; i++) {
      const r = this.relics[i]
      const o = L.relics[i]
      o.x = r.x
      o.y = r.y
      o.rune = r.st === REL.GIVEN ? -1 : r.rune
      if (r.st === REL.GIVEN) {
        if (this.open) this.shelve(i, t)
        continue
      }
      if (r.st !== REL.HOME) {
        o.a = 0.5
        o.g = 1.15
        continue
      }
      const d = Math.hypot(r.x - mx, r.y - my)
      o.a = o.g = 0
      if (r.kind === RELIC.SONAR) {
        // 還沒掃到什麼都沒有；掃到的那一刻很亮，之後一直留著一點光
        if (!r.found) continue
        o.a = 0.22
        o.g = Math.min(1.3, 0.34 + (t >= r.pingT ? 1.1 * Math.exp((r.pingT - t) / ECHO_T) : 0))
      } else if (r.kind === RELIC.DARK) o.g = 0.95 * smoothstep(0.3, 1, w.dark) * (0.85 + 0.15 * Math.sin(t * 1.7)) * (1 - smoothstep(DARK_R - 20, DARK_R, d))
      else if (w.lampOn) {
        o.a = 1.1
        o.g = 0.4 * (1 - smoothstep(HINT_R - 9, HINT_R + 3, d))
      }
      // 牠注意到了：越來越亮，然後就抓起來
      if (this.state === YW.SEEK) o.g += 0.6 * Math.min(1, r.sight / SIGHT_T)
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
    else if (this.ward && !G) this.wardPan(w)
    else {
      this.pt.x = G ? G.pan(w) : 0
      this.pt.y = 0
    }
    const pace = 1 - Math.exp(-(fire ? 3 * smoothstep(0, 0.35, t - this.fireT) : this.ward ? 2.6 : 1.7) * dt)
    this.panX += (this.pt.x - this.panX) * pace
    this.panY += (this.pt.y - this.panY) * pace
    if (Math.abs(this.panX) + Math.abs(this.panY) < 0.01 && !G) this.panX = this.panY = 0
    // 捏著千眼：越用力抖得越厲害（爆掉以後換成 jolt 慢慢停）
    const k = (G ? G.shock(t) : 0) + (this.ward?.e.state === EYE.HELD ? WARD_SHAKE * this.spun * this.spun : 0)
    w.shake.x += this.panX + k * Math.sin(t * 37)
    w.shake.y += this.panY + 0.7 * k * Math.sin(t * 29 + 1)
  }

  /** 密室裡：還牠的三件浮在箱子上面發光（遠遠從洞口就看得到裡面有東西），海圖到手的那一刻亮一下。捷徑沒有密室，不畫 */
  private shelve(i: number, t: number): void {
    const { room } = this.den.bore
    if (!room) return
    const o = this.look.relics[i]
    o.x = room.x + (i - 1) * SHELF[0]
    o.y = room.y + (i === 1 ? SHELF[2] : SHELF[1]) + 0.4 * Math.sin(t * 0.8 + i * 2)
    o.rune = this.relics[i].rune
    o.a = 0.3
    o.g = (0.55 + 0.1 * Math.sin(t * 1.3 + i * 2) + 1.3 * Math.exp(-Math.max(0, t - this.chartT) / 0.9)) * smoothstep(0, 1.5, t - this.since)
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

  /**
   * 除錯、截圖（?yiwen=）：2 話說完了、4 都還牠了等著開砲、5 洞打開了，船放在牠面前；3 還差一件，船停在它旁邊、看法換對了（馬上被拿走）；
   * 7 洞打開了，船在通到密室的洞裡（捷徑的話在洞口）。1 是還沒遇到，不動。6 看牠消滅千眼
   */
  debug(w: World, k: number): void {
    if (!(k >= 2)) return
    if (k === 6) {
      this.ambush(w)
      return
    }
    this.load(w, { lines: RELICS, given: k >= 4 ? [0, 1, 2] : k === 3 ? [1, 2] : [], found: [], tossed: 0, open: k >= 5, held: 0 })
    if (k === 3) this.beside(w, 0)
    else if (k === 7) {
      const { ax, ay, bx, by, room } = this.den.bore
      const u = room ? Math.max(0, 1 - 45 / Math.hypot(bx - ax, by - ay)) : 0
      w.teleport(ax + (bx - ax) * u, ay + (by - ay) * u, Math.sign(bx - ax) || 1)
    } else {
      const st = k >= 4 ? this.den.shot : this.den.talk
      w.teleport(st.ax, st.ay, Math.sign(st.x - st.ax) || 1)
    }
  }

  /** 船停在第 i 件遺物旁邊三十公尺左右（放得下的地方），看法換成看得到它的 */
  private beside(w: World, i: number): void {
    const r = this.relics[i]
    const { up } = this.den.relics[i]
    w.teleport(r.hx, r.hy + up * 12 - BODY_MID, 1)
    for (const [dx, dy] of [[-30, 8], [30, 8], [-24, 12], [24, 12], [-30, 16], [30, 16], [0, 14]]) {
      const x = r.hx + dx
      const y = r.hy + up * dy - BODY_MID
      if (!w.fitsAt(x, y) || !w.clearTo(x, y)) continue
      w.teleport(x, y, dx > 0 ? -1 : 1, true)
      break
    }
    w.sub.light = r.kind === RELIC.LAMP
    w.autoPing = r.kind === RELIC.SONAR
    if (r.kind === RELIC.SONAR) w.nextPing = w.t + 1
  }

  /** 船停在牠面前，千眼從畫面外面直直衝過來：挑看得到船、最遠的地方，盡量不要從牠那一邊來 */
  private ambush(w: World): void {
    const st = this.den.talk
    const e = this.level.eyes[0]
    const T = w.terrain
    const y = st.ay + BODY_MID
    w.teleport(st.ax, st.ay, Math.sign(st.x - st.ax) || 1)
    if (!e) return
    let best = -Infinity
    let bx = st.ax
    let by = y
    for (let k = 0; k < 24; k++) {
      const a = (k * Math.PI) / 12
      const ux = Math.cos(a)
      const uy = Math.sin(a)
      let r = 0
      while (r < AMBUSH_R && T.sdf(st.ax + ux * (r + 4), y + uy * (r + 4)) > 11) r += 4
      const q = r - 25 * Math.abs(uy) - 30 * ux * Math.sign(st.x - st.ax)
      if (q <= best) continue
      best = q
      bx = st.ax + ux * r
      by = y + uy * r
    }
    e.stage(bx, by, st.ax, y, w.t)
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
