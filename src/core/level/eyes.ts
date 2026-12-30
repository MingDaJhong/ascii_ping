/**
 * 千眼：一大團擠在一起的泡泡，表面一直冒出眼睛又消失，塞得滿整條通道（原形是〈瘋狂山脈〉的修格斯，公版；換成外星球深海的樣子）。
 * 這裡是牠怎麼聽、怎麼游、身體每一顆泡泡和每一隻眼睛在哪裡；怎麼畫在 eyeskin.ts。窩放在哪裡見 lair.ts。
 *
 * 規則只有一句：聲納是你的眼睛，也是牠的耳朵。
 *   - 聲納的波前掃到牠的那一刻，你看到牠、牠也聽到你（躲在岩石後面沒被掃到的話，兩邊都不知道）
 *   - 睡著的時候第一聲讓牠睜開眼睛（STIR，黃色）、游去聲音那裡找船：安靜、關燈的話牠找一陣子就回去睡；
 *     再吵一次、看到燈 LAMP_T 秒，牠才追過來咬
 *   - 螺旋槳：開越快越吵（noiseOf），慢慢開聽不到；升降是壓艙水，沒有聲音；撞到岩壁很大聲
 *   - 牠游去「聲音發出來的地方」，不是你現在的地方：發一次聲納就離開，牠會撲空，在那裡找一陣子才回去睡
 *   - 只有閉著眼睛睡著才看不到燈；眼睛一張開就看得到探照燈（LAMP_R，中間沒有岩石擋住），要關燈才躲得掉
 *   - 追出地盤以後，只要還看得到船就繼續跟；看不到了才放棄
 *   - 眼睛看著牠以為你在的地方。顏色就是牠現在怎樣：綠 沒發現、黃 在找、紅 聽到了正在過來
 *   - 碰到就咬一口（船殼受損、整艘被撞開）。咬滿 BITES 口船直接壞掉（World.bitten），牠也飽了，不再出來。船壞著、沒電的時候不咬
 *   - 怕燙：碰到正在噴的熱泉會散掉，過一陣子才在窩裡重新聚起來，可以把牠引過去
 *   - 同一時間只會有一個王（使用者決定的）：有一隻醒著，或船在異文的大廳裡，別隻就吵不醒（hush，level.ts 的 hushed）。
 *     追進異文的大廳會被牠消滅（kill），不會再回來；別隻千眼不受影響，路上遇到了照樣會咬
 *
 * 咬完不是就沒事了（使用者要的：像 Boss 一樣甩不掉）：
 *   - 身體撞散，留下一隻小眼睛跟著船（TAIL），後面的身體一顆一顆長回來，長滿了就再撞一次。牠比船快，窄的通道也追得到
 *   - 停下來、關燈、不發聲納，LOSE_T 秒牠就跟丟了：小眼睛在附近遊蕩（ROAM）、身體重組、再巡邏一陣子（SEARCH），才回窩裡睡。
 *     這段時間牠也看得到船在動（seenV：動得越快越遠看得到），停著的話從旁邊游過去也不會發現
 *
 * 身體照牠游過的路擺（像一列車）：頭在前面，泡泡一顆一顆跟在後面，轉彎的時候跟著彎，才塞得進通道。
 * 還有一種是井主的項鍊變的（hatch，lord.ts 的 shed）：沒解開牠的夢，項鍊斷掉聚成一隻，之後跟別隻一樣，住在井裡。
 *
 * 決定性：只看世界的時間、雜湊。每一步不配置記憶體
 */
import { hash1, hash2, smoothstep } from '../noise'
import type { Blips } from '../ocean'
import { type Ping, RANGE, ringAmp, SPEED } from '../sonar'
import { HITBOX, toWorld } from '../sub'
import type { Terrain } from '../terrain'
import type { World } from '../world'
import { hazardAt, newHaz } from './env'
import { type Lair, MID } from './lair'
import { BODY_MID, type LevelPlan } from './plan'

/**
 * 睡著、被吵到（睜開幾隻眼睛看過來）、醒過來、游過去撞、在附近找（巡邏）、游回窩、
 * 只剩一隻小眼睛跟著船、小眼睛跟丟了在附近遊蕩、散掉、不在、重新聚起來、被異文的念力抓著、被消滅了（不會再回來）、
 * 正從井主的項鍊裡竄出來
 */
export const EYE = { SLEEP: 0, STIR: 1, WAKE: 2, HUNT: 3, SEARCH: 4, HOME: 5, TAIL: 6, ROAM: 7, BURST: 8, AWAY: 9, BACK: 10, HELD: 11, DEAD: 12, HATCH: 13 } as const
/** 心情（眼睛的顏色）：沒發現、在找、聽到了 */
export const MOOD = { CALM: 0, WARY: 1, HOT: 2 } as const

/** 幾顆泡泡、幾隻眼睛 */
export const NBUB = 17
export const NEYE = 46

/**
 * 游多快（公尺／秒）：去聲音那裡、快到的時候撲過去、找、回家。船全速大約 21，慢慢開 9 左右。
 * 追的時候一定要比船的全速快（使用者要的：以前 13，全速直直開走就沒事了，一次都咬不到），逃不掉、只能躲
 */
const V_HUNT = 33
const V_LUNGE = 56
const V_SEARCH = 12
/** 剛睜開眼睛、游去聲音那裡找船：先看幾秒才動、多快 */
const STIR_LOOK = 0.8
const V_STIR = 13
const V_HOME = 7
/** 船不在附近的時候回家游多快（追出去很遠） */
const V_BACK = 13
/** 剛聽到、離這麼近就撲過去 */
const LUNGE_R = 48
const ACC = 90
/**
 * 加速是指數的（使用者要的：衝撞要有加速度的感覺）：速度每秒變成 e^k 倍，起步慢、越衝越猛，撞到的那一刻最快。
 * 追過來：從 DASH_0 開始、DASH_K；撲過去：從 V_HUNT 接著、LUNGE_K；長滿了撞過來：比船快 RAM_0 開始、RAM_K
 */
const DASH_0 = 6
const DASH_K = 2.4
const LUNGE_K = 1.3
const RAM_0 = 5
const RAM_K = 2.4
/** 每個狀態幾秒：被吵到以後最多游多久去聲音那裡、醒過來（眼睛一下子全部張開）、找多久、散掉、重新聚起來 */
const STIR_T = 15
const WAKE_T = 1.1
/** 守著的眼睛被拿走的時候瞄幾秒：比看清楚燈要的時間（LAMP_T）長一點，燈沒關掉一定會醒 */
const PEEK_T = 2.8
const SEARCH_T = 16
const BURST_T = 1.5
/** 最多被異文抓著幾秒（保險） */
const HELD_MAX = 12
/** 被捏爆的時候身體縮掉幾成（長、寬、每一顆泡泡）；爆開到散光幾秒（比平常散掉快）、碎塊飛多遠（平常的幾倍） */
const SQUASH = [0.55, 0.45, 0.35]
const KILL_T = 0.9
const KILL_FAR = 1.5
const BACK_T = 2.4
/** 去聲音那裡最多幾秒（被地形卡住的保險） */
const HUNT_MAX = 40
/** 被熱泉燙散以後幾秒才再聚起來（船修好了才開始算） */
const REST = 28
/** 咬幾口船就壞掉（牠也飽了） */
export const BITES = 3
/** 離窩這麼近的話先不聚起來（不要突然冒在船的旁邊） */
const NEST_CLEAR = 70

/** 小眼睛：最快多快（比船的全速快一點：甩不掉，只能躲）、離船幾公尺、跟丟以後遊蕩多快 */
const V_TAIL = 34
const TAIL_D = 16
const V_ROAM = 10
/** 咬了第一口、第二口以後，身體幾秒長回來（越來越快）：這段時間要躲好 */
const FORM_T = [11, 8]
/** 船壞著的時候身體最多長到幾成：修好以後還有幾秒可以躲 */
const FORM_WAIT = 0.65
/** 幾秒沒看到船動、沒聽到聲音就跟丟了；至少遊蕩幾秒（快長滿的時候才跟丟也要先找一下）、遊蕩的時候長得快幾倍（躲著的人不用等太久） */
const LOSE_T = 3
const ROAM_MIN = 8
const ROAM_GROW = 1.6
/**
 * 長滿了撞過去：先往後縮，像拉弓，有一段助跑才看得出加速（至少幾秒、還沒縮夠的話最多幾秒、身體離船幾公尺才夠、縮多快）；
 * 然後最快多快、轉彎的地方（看不到船）最快多快、速度最多每秒變多少、最多幾秒
 */
const RAM_WAKE = 0.9
const WIND_MAX = 1.5
const WIND_D = 40
const V_WIND = 60
const V_RAM = 64
const V_BEND = 42
const RAM_ACC = 200
const RAM_T = 7
/**
 * 從井主的項鍊裡竄出來：幾秒整團拉出來。出來以後叫一聲、往後縮再撲過去（跟長滿了那一撞一樣），可是撲的是牠叫的時候船在的地方：
 * 項鍊一散開就關燈、一路往上或往下閃（升降沒有聲音）躲得掉，等牠叫了才動就來不及了
 */
const HATCH_T = 2.3
/** 出來以後往後縮幾公尺。長滿了那一撞是照離船多遠；這裡的路是彎的，照離船多遠的話會一路退過頭 */
const HATCH_D = 34
/** 衝得多快（公尺／秒）身體開始拉長、拉到最長；拉長、縮起來的時候長幾成、窄幾成 */
const FAST = [34, 60]
const FAST_LEN = 0.32
const FAST_WID = 0.2
/**
 * 重組以後在附近巡邏：幾秒、多快；遊蕩、巡邏的時候在離船最後出現的地方幾公尺到幾公尺之間繞。
 * 身體 30 公尺長：頭要離遠一點，身體才不會一直蓋在停著的船上
 */
const PATROL_T = 20
const V_PATROL = 11
const ROAM_R = [16, 38]
const PATROL_R = [36, 62]
/** 小眼睛：外面那顆泡泡、眼睛的半徑（公尺） */
const SEED_R = 2.6
const SEED_EYE = 1.9

/**
 * 螺旋槳多快以下完全聽不到（公尺／秒）、全速的時候多遠聽得到（公尺）。一開始是 6、80（使用者覺得太敏感），
 * 調到 7、66 又太鈍，一路加強到現在這樣。聲納不受這個影響（掃到牠就聽到，pinged）。
 * 全速聽得到的距離不要超過 ui/ear-mark.ts 的 SHOW（120）：圖標還沒出現就把牠吵醒，玩的人不知道為什麼
 */
const QUIET_V = 5
export const LOUD_V = 21
export const NOISE_R = 115
/**
 * 醒過來、正在追、正在找的時候，全速的船多遠聽得到（公尺）：吵醒了耳朵就尖了。只用 NOISE_R 的話，牠醒過來那一秒多，
 * 全速的船已經開到聽不到的地方，牠只會游去舊的地方亂找。慢慢開（QUIET_V 以下）一樣完全聽不到，躲得掉
 */
const HUNT_R = 210
/** 越快越吵的曲線（noiseOf） */
const NOISE_POW = 1.3
/** 船動得比這個慢（公尺／秒，World.slip：自己開的才算）就算停著：牠看不到，碰到了也不知道 */
const STILL_V = 1.5
/**
 * 咬過一口以後也看得到船在動：動得多快（公尺／秒）× SEE_K 加 SEE_0 公尺以內，最遠 SEE_MAX。
 * SEE_0 要比小眼睛跟著的距離（TAIL_D）遠：慢慢溜走也看得到，被咬了一定要停下來（使用者要的）
 */
const SEE_0 = 22
const SEE_K = 5
const SEE_MAX = 75
/**
 * 眼睛張開的時候多遠看得到探照燈（公尺；中間沒有岩石擋住）：停著、不出聲也一樣，要關燈才躲得掉（使用者要的：
 * 全身都是眼睛，看不到光說不過去；只有閉著眼睛睡著才沒反應）。剛睜開眼睛的時候馬上朝著燈游過來，
 * 連續看到 LAMP_T 秒才確定是船、開始追：來得及按一下 L
 */
const LAMP_R = 110
const LAMP_T = 1.8
/** 螺旋槳要連續吵幾秒：睡著的時候才會睜開眼睛、睜開眼睛以後才會追（一下子不算） */
const ROUSE_T = 0.3
const ANGER_T = 1.3
/** 第一聲以後這麼快的第二聲不算（同一下的回音） */
const TWICE_T = 0.8
/** 撞岩壁多猛（公尺／秒）以上牠聽得到、多遠聽得到（KNOCK_R + KNOCK_K × 多猛） */
export const KNOCK_V = 1.2
export const KNOCK_R = 75
export const KNOCK_K = 13
/** 擦著岩壁一直刮算同一聲：停這麼久（秒）以後再撞才算新的（不然刮一下就等於吵牠兩次） */
const KNOCK_T = 2.5
/** 近到這樣（公尺），船在動牠就知道 */
const FEEL_R = 6
/** 聲音在水路（lair.ts）外面幾公尺以內牠還會過來（最多游到水路的盡頭） */
const OUT_R = 60
/** 找路的時候多遠以內的點才看看是不是直直過得去（公尺）：再遠的照水路走就好 */
const NEAR_NODE = 160

/** 身體多長、多寬的一半（公尺） */
const LEN = 17
const WID = 10
/** 泡泡黏在一起的皮最多比泡泡多出去幾公尺（eyeskin.ts 的 EYES_SOFT；好幾顆疊在一起比較厚） */
export const SKIN_R = 4
/** 記得游過的路（一公尺一個點） */
const TRAIL = 120

/** 還沒長出來的泡泡放在哪裡（公尺；聲納、碰撞、畫面都碰不到） */
const GONE = 1e5

const TAU = Math.PI * 2

/** 開這麼快（相對水，公尺／秒）多吵：0～1 */
export function noiseOf(v: number): number {
  return Math.max(0, Math.min(1, (Math.abs(v) - QUIET_V) / (LOUD_V - QUIET_V))) ** NOISE_POW
}

/** 牠看得到船在動的時候（Eyes.looks），離牠 d 公尺最多可以動多快（公尺／秒）不被發現：看得到、聽得到螺旋槳取小的。keen：聽得幾倍遠 */
export function seenV(d: number, keen = 1): number {
  const hear = QUIET_V + (LOUD_V - QUIET_V) * Math.min(1, Math.max(0, d) / (NOISE_R * keen)) ** (1 / NOISE_POW)
  return d < SEE_MAX ? Math.min(hear, Math.max(STILL_V, (d - SEE_0) / SEE_K)) : hear
}

export class Eyes {
  readonly lair: Lair
  state: number = EYE.SLEEP
  /** 這個狀態從什麼時候開始 */
  since = 0
  mood: number = MOOD.CALM
  /** 頭的位置、速度 */
  x: number
  y: number
  vx = 0
  vy = 0
  /** 聚在一起幾成：0 散掉了（不在）、1 一整團 */
  g = 1
  /** 咬散以後身體長回來幾成：0 只剩一隻小眼睛、1 一整團 */
  form = 1
  /** 咬過一口：那隻小眼睛還在（長回來以後變成身上最大的那一隻），一直到牠睡著 */
  pin = false
  /** 醒著幾成（眼睛張開多少） */
  awake = 0
  /** 眼睛看著哪裡 */
  lx: number
  ly: number
  /** 身體表面離船幾公尺（碰到的話是負的）；離得很遠的時候只是大概 */
  near = Infinity
  /** 咬了幾口、上一次什麼時候咬的、上一次叫（聽到聲音）是什麼時候 */
  bites = 0
  biteT = -Infinity
  cryT = -Infinity
  /** 上一次聽到聲音是什麼時候 */
  heardT = -Infinity
  /** 現在看得到船的探照燈（圖標用） */
  lit = false
  /** 到什麼時候以前先不管燈（世界時間）：第一次遇到千眼、還在讀怎麼躲的時候（ui/sonar-scene.ts 的 eyesTip） */
  blind = -Infinity

  // 身體（畫面兩個版本都用這一份）：泡泡的中心、半徑
  readonly bx = new Float64Array(NBUB)
  readonly by = new Float64Array(NBUB)
  readonly br = new Float64Array(NBUB)
  // 眼睛：中心、半徑、張開幾成、瞳孔偏到哪裡（眼睛的半徑的幾成）、是不是直的瞳孔
  readonly ex = new Float64Array(NEYE)
  readonly ey = new Float64Array(NEYE)
  readonly er = new Float64Array(NEYE)
  readonly eo = new Float64Array(NEYE)
  readonly px = new Float64Array(NEYE)
  readonly py = new Float64Array(NEYE)
  readonly slit = new Uint8Array(NEYE)
  /** 身體蓋到的範圍（含外面那層皮）、身體的中間（皮的顏色跟著它走） */
  x0 = 0
  x1 = 0
  y0 = 0
  y1 = 0
  ox = 0
  oy = 0
  /** 身體的時鐘（激動的時候走得快：泡泡轉、眼睛冒出來都照這個） */
  ph: number

  private readonly plan: LevelPlan
  /** 要去哪裡（聲音發出來的地方）、現在往哪個點游（-1 = 直直往 goal） */
  private gx: number
  private gy: number
  private node = -1
  /** 每個點到 goal 還有幾公尺、下一個點（-1 = goal） */
  private readonly D: Float64Array
  private readonly nx: Int16Array
  private readonly done: Uint8Array
  private planT = -Infinity
  // 游過的路
  private readonly qx = new Float64Array(TRAIL)
  private readonly qy = new Float64Array(TRAIL)
  private readonly qs = new Float64Array(TRAIL)
  private qn = 0
  private run = 0
  /** 往哪邊游（單位向量） */
  private ux = 1
  private uy = 0
  /** 身體拉多長：1 衝到最快（又長又窄）、0 平常、負的是往後縮成一團 */
  private fast = 0
  /** 從什麼時候開始撲過去（NaN = 還沒） */
  private lungeT = NaN
  /** 鎖定了船、正在撞過去（長滿的時候還跟著船） */
  private ram = false
  /** 剛從項鍊裡出來，第一次撲過去以前（一樣先往後縮） */
  private fresh = false
  /** 整團出來的時候游了幾公尺（看往後縮了多少） */
  private out = 0
  /** 從項鍊裡竄出來走的弧（貝茲曲線的四個點） */
  private readonly arc = new Float64Array(8)
  /** 重組以後的巡邏（SEARCH 的一種）；遊蕩、巡邏繞著哪裡 */
  private patrol = false
  private wx = 0
  private wy = 0
  private T: Terrain | null = null
  /** 身體現在擠得多窄（每一顆泡泡那裡的通道；1 = 不用擠） */
  private readonly thin = new Float64Array(NBUB).fill(1)
  private ear = 0
  private rest = 0
  private deaf = -Infinity
  /** 吵不醒：別的王醒著（Level 每一步更新） */
  hush = false
  /** 聽得幾倍遠：船上帶著井主的項鍊缺的眼睛的時候（gem.ts 的 KEEN；Level 每一步更新） */
  keen = 1
  /** 守著的眼睛剛被拿走：半睜開眼睛瞄一下，沒看到船就繼續睡 */
  private peek = false
  /** 被異文消滅了；正被捏得多扁（0～1） */
  dead = false
  squash = 0
  private roam = -1
  private hears = 0
  private knockT = -Infinity
  private hotT = -Infinity
  private stuckT = 0
  private readonly hz = newHaz()
  private readonly tmp = { x: 0, y: 0 }
  private readonly nrm = { x: 0, y: 0 }
  // spine()、snap() 的結果
  private sx = 0
  private sy = 0
  private tx = 1
  private ty = 0
  private ea = 0
  private eb = 0
  private cx = 0
  private cy = 0
  private best = 0

  constructor(lair: Lair, plan: LevelPlan) {
    this.lair = lair
    this.plan = plan
    const n = lair.nodes.length
    this.D = new Float64Array(n)
    this.nx = new Int16Array(n)
    this.done = new Uint8Array(n)
    this.ph = 40 * hash1(3, lair.seed)
    this.x = this.y = 0
    this.lay()
    this.gx = this.lx = this.x
    this.gy = this.ly = this.y
  }

  /** 看不看得到（散掉了就沒有） */
  get here(): boolean {
    return this.g > 0.02 || this.pin
  }

  /** 正在追、正在找（警告、聲音用） */
  get hunting(): boolean {
    const s = this.state
    return s === EYE.WAKE || s === EYE.HUNT || s === EYE.SEARCH || s === EYE.HATCH || this.tailing
  }

  /** 只剩一隻小眼睛跟著船（剛撞散、還在散開的那一下也算）、跟丟了在附近遊蕩 */
  get tailing(): boolean {
    const s = this.state
    return s === EYE.TAIL || s === EYE.ROAM || (s === EYE.BURST && this.pin)
  }

  /** 醒著、在外面（連剛咬完正在散開、被抓著的也算）：同一時間只有一隻 */
  get astir(): boolean {
    return this.loose || this.tailing || this.state === EYE.HELD || this.state === EYE.HATCH
  }

  /** 看得到船在動（咬過一口以後，到牠放棄、游回窩為止）；平常只聽得到 */
  get looks(): boolean {
    const s = this.state
    return this.pin && (this.tailing || s === EYE.WAKE || s === EYE.HUNT || s === EYE.SEARCH)
  }

  /** 眼睛張開著：看得到探照燈。只有睡著（和散掉、正在聚起來）的時候看不到 */
  private get wide(): boolean {
    return this.state !== EYE.SLEEP && this.state < EYE.BURST
  }

  /** 全速的船現在多遠聽得到（公尺）。咬過一口以後改用看的（seenV） */
  get earR(): number {
    const s = this.state
    return (!this.pin && (s === EYE.WAKE || s === EYE.HUNT || s === EYE.SEARCH) ? HUNT_R : NOISE_R) * this.keen
  }

  /** 在窩裡擺好：頭朝著路線那一邊，身體的中間在窩的正中間，後半身往裡面（通道會轉彎的話跟著彎） */
  private lay(): void {
    const { nodes, links, home, nook } = this.lair
    const h = nodes[home]
    const q = nodes[links[home][0] ?? home]
    const d = Math.hypot(q.x - h.x, q.y - h.y) || 1
    this.ux = (q.x - h.x) / d
    this.uy = (q.y - h.y) / d
    this.x = h.x + this.ux * MID
    this.y = h.y + this.uy * MID
    this.vx = this.vy = 0
    const n = Math.hypot(nook.x - h.x, nook.y - h.y)
    const bx = n > 1 ? (nook.x - h.x) / n : -this.ux
    const by = n > 1 ? (nook.y - h.y) / n : -this.uy
    this.qn = 0
    this.run = 40
    for (let k = 40; k >= 0; k--) {
      const s = k - MID // 過了窩的中間、往裡面幾公尺（負的是頭那一邊）
      if (s > 0) this.mark(h.x + bx * s, h.y + by * s, 40 - k)
      else this.mark(h.x - this.ux * s, h.y - this.uy * s, 40 - k)
    }
  }

  private mark(x: number, y: number, s: number): void {
    const i = this.qn++ % TRAIL
    this.qx[i] = x
    this.qy[i] = y
    this.qs[i] = s
  }

  private go(state: number, t: number): void {
    this.state = state
    this.since = t
    this.lungeT = NaN
    this.stuckT = t
  }

  // ── 聽 ──────────────────────────────────────────────────────────
  /** 聽到 (x, y) 有聲音（或看到船在那裡）。離地盤太遠的不管（回傳 false），除非眼睛張開著、直直看得到那裡 */
  private hear(x: number, y: number, t: number): boolean {
    if (this.state >= EYE.BURST || t < this.deaf || (this.hush && this.state === EYE.SLEEP)) return false
    const { hall } = this.lair
    if (!(hall && x > hall.x0 && x < hall.x1 && y > hall.y0 && y < hall.y1)) {
      const d = this.snap(x, y)
      const nx = this.cx
      const ny = this.cy
      if (d > 14 && !(this.wide && this.T && this.clear(this.T, this.x, this.y, x, y))) {
        if (d > OUT_R) return false
        // 通道裡、水路外面，又看不到：游到水路上最近的地方
        x = nx
        y = ny
      }
    }
    const moved = Math.hypot(x - this.gx, y - this.gy)
    this.gx = x
    this.gy = y
    this.heardT = t
    if (moved > 6) this.planT = -Infinity
    if (this.state === EYE.SLEEP) this.go(EYE.STIR, t)
    else if (this.state === EYE.STIR) {
      if (t - this.since < TWICE_T) return true
      this.peek = false
      this.go(EYE.WAKE, t)
      this.cryT = t
      this.hears++
    } else if (this.state === EYE.SEARCH || this.state === EYE.HOME) {
      this.go(EYE.HUNT, t)
      this.hears++
      if (t - this.cryT > 8) this.cryT = t
    } else if (this.state === EYE.ROAM) this.go(EYE.TAIL, t)
    return true
  }

  /**
   * 聲納的波前從 r0 掃到 r1：掃到身體的話留下回波，牠也聽到了。聲納的範圍（RANGE）以外你看不到回波，牠也聽不到。
   * 還沒長出來的泡泡放在很遠的地方（body()），掃不到
   */
  pinged(p: Ping, r0: number, r1: number, blips: Blips): void {
    if (this.g < 0.5 || r0 > RANGE) return
    let hit = false
    for (let k = 0; k < NBUB; k += 2) {
      const dx = this.bx[k] - p.ox
      const dy = this.by[k] - p.oy
      const r = Math.hypot(dx, dy)
      if (r < r0 || r >= r1 || r > RANGE || p.shade(dx, dy, r) <= 0.5) continue
      hit = true
      blips.add(this.bx[k], this.by[k], p.t0 + r / SPEED, ringAmp(r) + 0.3)
    }
    if (hit) this.hear(p.ox, p.oy, p.t0 + r1 / SPEED)
  }

  /** 螺旋槳、撞岩壁、近到摸得到、探照燈；咬過一口以後也看得到船在動（跟著船的時候轉角擋住也不會跟丟） */
  private listen(w: World, dt: number): void {
    const s = w.sub
    const y = s.y + BODY_MID
    const moves = w.slip > STILL_V
    const lamp = w.lampOn && this.wide && this.near < LAMP_R && w.t > this.blind && w.t >= this.deaf
    const seen = moves && this.looks && this.near < Math.min(SEE_MAX, SEE_0 + SEE_K * w.slip)
    const open = (lamp || seen) && (this.state === EYE.TAIL || this.clear(w.terrain, this.x, this.y, s.x, y))
    this.lit = lamp && open
    const loud = (w.noise > 0 && this.near < this.earR * w.noise) || (this.near < FEEL_R && moves) || open
    this.ear = loud ? this.ear + dt : Math.max(0, this.ear - dt)
    if (this.state === EYE.STIR && this.lit && Math.hypot(s.x - this.gx, y - this.gy) > 6) this.head(s.x, y)
    if (loud && this.ear > (this.state === EYE.SLEEP ? ROUSE_T : this.state === EYE.STIR ? (this.lit ? LAMP_T : ANGER_T) : 0)) this.hear(s.x, y, w.t)
    if (w.knock > KNOCK_V && this.near < (KNOCK_R + KNOCK_K * w.knock) * this.keen) {
      const fresh = w.t - this.knockT > KNOCK_T
      this.knockT = w.t
      if (fresh || this.state > EYE.STIR) this.hear(s.x, y, w.t)
    }
  }

  // ── 找路 ────────────────────────────────────────────────────────
  /** 水路上離 (x, y) 最近的地方（cx, cy）、在哪兩個點中間（ea, eb）；回傳多遠 */
  private snap(x: number, y: number): number {
    const { nodes, links } = this.lair
    let best = Infinity
    for (let a = 0; a < nodes.length; a++) {
      const L = links[a]
      for (let q = 0; q < L.length; q++) {
        const b = L[q]
        if (b < a) continue
        const p = nodes[a]
        const ex = nodes[b].x - p.x
        const ey = nodes[b].y - p.y
        const L2 = ex * ex + ey * ey
        const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - p.x) * ex + (y - p.y) * ey) / L2)) : 0
        const d = Math.hypot(x - p.x - ex * t, y - p.y - ey * t)
        if (d < best) {
          best = d
          this.cx = p.x + ex * t
          this.cy = p.y + ey * t
          this.ea = a
          this.eb = b
        }
      }
    }
    return best
  }

  /** 直直游得過去嗎（地形還沒算好的地方當成過不去：照水路的點走就不會穿牆） */
  private clear(T: Terrain, ax: number, ay: number, bx: number, by: number): boolean {
    const dx = bx - ax
    const dy = by - ay
    const L = Math.hypot(dx, dy)
    for (let s = 0; s < L;) {
      const x = ax + (dx * s) / L
      const y = ay + (dy * s) / L
      if (!T.loadedAt(x, y)) return false
      const d = T.sdf(x, y)
      if (d < 3.5) return false
      s += Math.max(2, d - 1)
    }
    return T.loadedAt(bx, by) && T.sdf(bx, by) > 0.5
  }

  /** 照水路算每個點離 goal 多遠、下一個往哪裡，挑現在該往哪個點游 */
  private route(T: Terrain): void {
    const { D, nx, done } = this
    const { nodes, links } = this.lair
    if (this.clear(T, this.x, this.y, this.gx, this.gy)) {
      this.node = -1
      return
    }
    const n = nodes.length
    let any = false
    for (let k = 0; k < n; k++) {
      done[k] = 0
      nx[k] = -1
      const p = nodes[k]
      const d = Math.hypot(p.x - this.gx, p.y - this.gy)
      const see = d < NEAR_NODE && this.clear(T, p.x, p.y, this.gx, this.gy)
      D[k] = see ? d : Infinity
      if (see) any = true
    }
    if (!any) {
      this.snap(this.gx, this.gy)
      for (let q = 0; q < 2; q++) {
        const k = q === 0 ? this.ea : this.eb
        D[k] = Math.hypot(nodes[k].x - this.gx, nodes[k].y - this.gy)
      }
    }
    for (let m = 0; m < n; m++) {
      let k = -1
      for (let q = 0; q < n; q++) if (!done[q] && D[q] < Infinity && (k < 0 || D[q] < D[k])) k = q
      if (k < 0) break
      done[k] = 1
      const L = links[k]
      for (let q = 0; q < L.length; q++) {
        const b = L[q]
        const d = D[k] + Math.hypot(nodes[b].x - nodes[k].x, nodes[b].y - nodes[k].y)
        if (d < D[b]) {
          D[b] = d
          nx[b] = k
        }
      }
    }
    let best = Infinity
    this.node = -1
    for (let k = 0; k < n; k++) {
      const p = nodes[k]
      const e = Math.hypot(p.x - this.x, p.y - this.y)
      const d = D[k] + e
      if (d < best && e < NEAR_NODE && this.clear(T, this.x, this.y, p.x, p.y)) {
        best = d
        this.node = k
      }
    }
    if (this.node < 0) {
      this.snap(this.x, this.y)
      const a = this.ea
      const b = this.eb
      this.node = D[a] + Math.hypot(nodes[a].x - this.x, nodes[a].y - this.y) < D[b] + Math.hypot(nodes[b].x - this.x, nodes[b].y - this.y) ? a : b
    }
  }

  // ── 每一步 ──────────────────────────────────────────────────────
  step(w: World, dt: number): void {
    if (this.state === EYE.DEAD) return
    const t = w.t
    const s = w.sub
    const T = w.terrain
    this.T = T
    // 船離牠很遠：睡著的、散掉的都看不到，只算休息的時間；還在半路上的直接回窩裡（那裡的地形也收掉了，游不回去）
    const far = Math.hypot(s.x - this.x, s.y - this.y) > 420
    if (far) {
      this.near = Infinity
      this.lit = false
      if (this.state === EYE.AWAY) this.rested(w, dt)
      else if (this.state !== EYE.SLEEP && this.state < EYE.BURST) this.nap(t)
      if (this.state === EYE.SLEEP || this.state === EYE.AWAY) return
    }
    if (this.state < EYE.BURST) this.listen(w, dt)
    else this.lit = this.tailing && w.lampOn
    // 聽完才算：聽到聲音剛換的狀態要從 0 開始（不然睡很久的牠被撞岩壁的聲音吵到，馬上又睡回去）
    const el = t - this.since
    let v = 0
    let mood: number = MOOD.WARY
    let awake = 1
    switch (this.state) {
      case EYE.SLEEP:
        mood = MOOD.CALM
        awake = 0
        if (this.awake < 0.03) this.pin = false
        break
      case EYE.STIR:
        if (this.peek) {
          // 躺著不動，只瞄一眼；看到燈的話跟平常一樣，看清楚了才追（listen）
          awake = 0.5
          if (el < PEEK_T) break
          this.peek = false
          this.go(EYE.SLEEP, t)
          break
        }
        // 先看一眼，再游去聲音那裡找船；到了（或游太久）就在附近找，找不到才回去睡
        awake = el < STIR_LOOK ? 0.3 : 0.6
        v = el < STIR_LOOK ? 0 : V_STIR
        if (el > STIR_T || (el > STIR_LOOK && !this.lit && Math.hypot(this.gx - this.x, this.gy - this.y) < 6)) this.seek(t)
        break
      case EYE.WAKE:
        mood = MOOD.HOT
        // 長滿了：叫一聲、往後縮，再撞過去
        if (this.ram) v = this.trail(w, this.near, WIND_D)
        if (this.ram ? el > WIND_MAX || (el > RAM_WAKE && this.near > WIND_D - 6) : el > (this.fresh ? RAM_WAKE : WAKE_T)) {
          this.fresh = false
          this.go(EYE.HUNT, t)
        }
        break
      case EYE.HUNT: {
        mood = MOOD.HOT
        if (this.ram) {
          // 鎖定了船：這時候才停下來已經來不及
          v = Math.min(V_RAM, Math.hypot(s.vx, s.vy) + RAM_0 * Math.exp(RAM_K * el))
          if (!this.hear(s.x, s.y + BODY_MID, t) || el > RAM_T) this.guard(t)
          break
        }
        const dx = this.gx - this.x
        const dy = this.gy - this.y
        const d = Math.hypot(dx, dy)
        if (d >= LUNGE_R || t - this.heardT >= 1.5) this.lungeT = NaN
        else if (Number.isNaN(this.lungeT)) this.lungeT = t
        v = Math.min(V_HUNT, DASH_0 * Math.exp(DASH_K * el))
        if (!Number.isNaN(this.lungeT)) v = Math.min(V_LUNGE, v * Math.exp(LUNGE_K * (t - this.lungeT)))
        // 頭要真的游到那裡才停：太早停的話身體剛好擦過停著的船，撞不到。衝太快、從旁邊過頭了也算到了（不然會一直繞圈）
        const there = d < 3 || (d < 16 && dx * this.vx + dy * this.vy < 0)
        if ((there && t - this.heardT > 0.5) || el > HUNT_MAX) {
          this.seek(t)
        }
        break
      }
      case EYE.SEARCH:
        // 在聲音的附近東看西看；重組以後的巡邏比較久、繞得比較遠
        v = this.patrol ? V_PATROL : V_SEARCH
        if (this.patrol) this.wander(T, el, 3.2, PATROL_R)
        else this.look(T, el)
        if (el > (this.patrol ? PATROL_T : SEARCH_T)) this.home(t)
        break
      case EYE.TAIL:
        mood = MOOD.HOT
        v = this.trail(w, Math.hypot(s.x - this.x, s.y + BODY_MID - this.y), TAIL_D)
        this.grow(dt, w.faults.active > 0 || w.powerless || w.flood > 0.02 ? FORM_WAIT : 1)
        if (t - this.heardT > LOSE_T) {
          this.go(EYE.ROAM, t)
          this.settle()
        } else if (this.form >= 1) {
          this.ram = true
          this.cryT = t
          this.go(EYE.WAKE, t)
        }
        break
      case EYE.ROAM:
        v = V_ROAM
        this.grow(dt * ROAM_GROW, 1)
        this.wander(T, el, 2.2, ROAM_R)
        if (this.form >= 1 && el > ROAM_MIN) this.guard(t)
        break
      case EYE.HOME:
        // 船不在附近的話游快一點（追出去很遠的時候）
        v = this.near > 90 ? V_BACK : V_HOME
        awake = 0.45
        if (Math.hypot(this.lair.nook.x - this.x, this.lair.nook.y - this.y) < 4) this.go(EYE.SLEEP, t)
        break
      case EYE.BURST:
        awake = 0
        this.g = Math.max(0, 1 - el / (this.dead ? KILL_T : BURST_T))
        if (this.dead) {
          // 被捏爆：從捏扁的樣子直接炸開（不會先彈回原來的大小），眼睛一下子全部滅掉
          mood = MOOD.HOT
          this.awake *= Math.exp(-14 * dt)
          if (el > KILL_T) {
            this.bury()
            return
          }
        } else if (el > BURST_T) {
          if (this.pin) {
            // 咬完散掉了：小眼睛留下來跟著船
            this.g = 1
            this.form = 0
            this.heardT = t
            this.go(EYE.TAIL, t)
          } else {
            this.g = 0
            this.rest = 0
            this.go(EYE.AWAY, t)
          }
        }
        break
      case EYE.AWAY:
        awake = 0
        this.rested(w, dt)
        break
      case EYE.HELD:
        // 動不了，只能瞪著抓牠的那一個；搬到哪裡、什麼時候捏爆是異文決定的（haul、kill）
        mood = MOOD.HOT
        if (el > HELD_MAX) this.melt(t)
        break
      case EYE.HATCH: {
        mood = MOOD.HOT
        const e = smoothstep(0, 1, el / HATCH_T)
        this.slide(e)
        this.form = e
        if (el >= HATCH_T) {
          this.form = 1
          this.pin = false
          this.fresh = true
          this.out = this.run
          this.gx = s.x
          this.gy = s.y + BODY_MID
          this.planT = -Infinity
          this.heardT = this.cryT = t
          this.hears++
          this.go(EYE.WAKE, t)
        }
        break
      }
      case EYE.BACK:
        mood = MOOD.CALM
        awake = 0.1
        this.g = smoothstep(0, BACK_T, el)
        if (el > BACK_T) {
          this.g = 1
          this.go(EYE.SLEEP, t)
        }
        break
    }
    this.mood = mood
    this.awake += (awake - this.awake) * Math.min(1, dt * (awake > this.awake ? 5 : 1.6))
    this.ph += dt * (0.55 + 1.1 * this.awake)
    if (this.g <= 0) {
      this.near = Infinity
      return
    }
    if (this.state < EYE.BURST) this.swim(w, v, dt)
    this.gaze(w, dt)
    this.body(T, dt)
    this.reach(w)
    if (this.state > EYE.SLEEP && this.state < EYE.BURST) this.scald(t)
  }

  /** 沿著剛剛游過來的路往後退 d 公尺：整個身體跟著退，不會調頭、不會退進岩石 */
  private rewind(d: number): void {
    this.spine(d)
    this.x = this.sx
    this.y = this.sy
    this.ux = this.tx
    this.uy = this.ty
    this.run -= d
    this.vx = this.vy = 0
    while (this.qn > 1 && this.qs[(this.qn - 1) % TRAIL] > this.run) this.qn--
  }

  /** 跟著船：現在離 now 公尺、要離 far 公尺，游多快（公尺／秒；負的是太近了，往後退） */
  private trail(w: World, now: number, far: number): number {
    const s = w.sub
    const d = now - far
    return d > 0 ? Math.min(V_TAIL, 1.2 * d + Math.hypot(s.vx, s.vy)) : d < -4 ? -5 : 0
  }

  /** 身體長回來（最多長到 cap） */
  private grow(dt: number, cap: number): void {
    if (this.form < cap) this.form = Math.min(cap, this.form + dt / FORM_T[Math.min(FORM_T.length, Math.max(1, this.bites)) - 1])
  }

  /** 遊蕩、巡邏：繞著船最後出現的地方 */
  private settle(): void {
    this.roam = -1
    this.wx = this.gx
    this.wy = this.gy
  }

  /** 到了聲音發出來的地方：在附近找船 */
  private seek(t: number): void {
    this.go(EYE.SEARCH, t)
    this.patrol = false
    this.roam = -1
  }

  /** 重組好了：在附近巡邏一陣子才回去睡 */
  private guard(t: number): void {
    if (this.state !== EYE.ROAM) this.settle()
    this.roam = -1
    this.ram = false
    this.patrol = true
    this.go(EYE.SEARCH, t)
  }

  /** 在聲音的附近找：每隔一下挑旁邊一個地方游過去 */
  private look(T: Terrain, el: number): void {
    const n = Math.floor(el / 2.4)
    if (n === this.roam) return
    this.roam = n
    const h = n * 7 + this.hears * 131
    const a = hash1(h, this.lair.seed) * TAU
    const r = 8 + 14 * hash1(h + 1, this.lair.seed)
    const x = this.x + Math.cos(a) * r
    const y = this.y + Math.sin(a) * r * 0.6
    if (this.clear(T, this.x, this.y, x, y)) this.head(x, y)
  }

  /**
   * 繞著船最後出現的地方遊蕩：每 every 秒挑一個離那裡 R[0]～R[1] 公尺的地方游過去。四周很空的地方隨便挑，
   * 窄的通道裡挑水路上的（直直過得去的地方很少，不然牠會一直停在船上面）
   */
  private wander(T: Terrain, el: number, every: number, R: readonly number[]): void {
    const n = Math.floor(el / every)
    if (n === this.roam) return
    this.roam = n
    const { nodes, links, seed } = this.lair
    const h = n * 977 + this.bites * 577 + this.hears * 131
    this.best = -Infinity
    for (let q = 0; q < 6; q++) {
      const a = hash2(h, q, seed + 1) * TAU
      const r = R[0] + (R[1] - R[0]) * hash2(h, q, seed + 2)
      const x = this.wx + Math.cos(a) * r
      const y = this.wy + Math.sin(a) * r * 0.6
      if (this.clear(T, this.x, this.y, x, y)) this.weigh(T, x, y, R, hash2(h, q, seed + 3))
    }
    for (let a = 0; a < nodes.length; a++) {
      const p = nodes[a]
      if (Math.abs(p.x - this.wx) > 250) continue
      const L = links[a]
      for (let q = 0; q < L.length; q++) {
        if (L[q] < a) continue
        const e = nodes[L[q]]
        for (let j = 0; j < 3; j++) {
          const u = hash2(h + j, a * 256 + q, seed + 4)
          this.weigh(T, p.x + (e.x - p.x) * u, p.y + (e.y - p.y) * u, R, hash2(h + j, a * 256 + q, seed + 5))
        }
      }
    }
    if (this.best > -Infinity) this.head(this.cx, this.cy)
  }

  /**
   * 遊蕩：(x, y) 好不好（最好的記在 cx、cy）。船通常就停在 (wx, wy)：盡量不要從那裡穿過去，
   * 繞到一邊以後就待在那一邊，躲著的人才有機會走；luck 是 0～1 的雜湊
   */
  private weigh(T: Terrain, x: number, y: number, R: readonly number[], luck: number): void {
    const d = Math.hypot(x - this.wx, y - this.wy)
    if (d < R[0] || d > R[1] || !T.loadedAt(x, y)) return
    const ex = x - this.x
    const ey = y - this.y
    const L2 = ex * ex + ey * ey
    const u = L2 > 0 ? Math.max(0, Math.min(1, ((this.wx - this.x) * ex + (this.wy - this.y) * ey) / L2)) : 0
    const q = Math.min(14, Math.hypot(this.wx - this.x - ex * u, this.wy - this.y - ey * u)) + 8 * luck
    if (q <= this.best) return
    this.best = q
    this.cx = x
    this.cy = y
  }

  /** 換一個地方去 */
  private head(x: number, y: number): void {
    this.gx = x
    this.gy = y
    this.planT = -Infinity
  }

  /** 睡著的時候，守著的眼睛被拿走了（gem.ts）：動一下，眼睛半睜開看看前面 */
  rob(t: number): void {
    if (this.state !== EYE.SLEEP) return
    this.peek = true
    this.ear = 0
    this.gx = this.x + 40 * this.ux
    this.gy = this.y + 40 * this.uy
    this.go(EYE.STIR, t)
  }

  /** 直接在窩裡睡好 */
  private nap(t: number): void {
    this.peek = false
    this.lay()
    this.g = this.form = 1
    this.awake = 0
    this.pin = this.ram = false
    this.go(EYE.SLEEP, t)
  }

  /** 整團散掉、不留小眼睛（被燙到、游不回家）：過一陣子才在窩裡聚起來 */
  private melt(t: number): void {
    this.pin = this.ram = false
    this.go(EYE.BURST, t)
  }

  // ── 被異文消滅（yiwen.ts 的 protect）───────────────────────────────
  /** 醒著、在外面游（不是在睡、散掉、已經被抓著） */
  get loose(): boolean {
    return this.state > EYE.SLEEP && this.state < EYE.BURST
  }

  /** 正要咬下去了：追過來、往後縮準備撞 */
  get striking(): boolean {
    return this.state === EYE.HUNT || this.coil
  }

  /** 往後縮，像拉弓：長滿了要撞過來、剛從項鍊裡出來要撲過來 */
  private get coil(): boolean {
    return this.state === EYE.WAKE && (this.ram || this.fresh)
  }

  /** 被 (x, y) 的念力抓住：叫一聲，全部的眼睛都轉過去瞪牠 */
  seize(x: number, y: number, t: number): void {
    this.go(EYE.HELD, t)
    this.ram = false
    this.vx = this.vy = 0
    this.gx = x
    this.gy = y
    this.cryT = t
  }

  /** 整團搬 (dx, dy) 公尺：連游過的路一起搬，身體的形狀不變 */
  haul(dx: number, dy: number): void {
    this.x += dx
    this.y += dy
    for (let k = 0; k < TRAIL; k++) {
      this.qx[k] += dx
      this.qy[k] += dy
    }
  }

  /** 消滅：整團散掉，不會再回來 */
  kill(t: number): void {
    this.dead = true
    this.melt(t)
  }

  /** 除錯用（?yiwen=6）：直接放到 (x, y)，已經聽到船在 (gx, gy)，正衝過去 */
  stage(x: number, y: number, gx: number, gy: number, t: number): void {
    const d = Math.hypot(gx - x, gy - y) || 1
    this.ux = (gx - x) / d
    this.uy = (gy - y) / d
    this.x = x
    this.y = y
    this.qn = 0
    this.run = 40
    for (let k = 40; k >= 0; k--) this.mark(x - this.ux * k, y - this.uy * k, 40 - k)
    this.g = this.form = this.awake = 1
    this.go(EYE.HUNT, t)
    this.gx = gx
    this.gy = gy
    this.heardT = this.cryT = t
  }

  /**
   * 井主的項鍊斷掉，變成牠：最大的那顆眼睛先從 (p[0], p[1]) 竄出來，沿著弧（貝茲曲線的四個點）繞到船的前面，身體一截一截跟著拉出來。
   * 還沒出來的那一截往 side 那邊排（離船越來越遠，在井主的斗篷後面，看不到）。從這時候開始就一直瞪著船
   */
  hatch(p: ArrayLike<number>, side: number, t: number): void {
    const { arc } = this
    for (let k = 0; k < 8; k++) arc[k] = p[k]
    const d = Math.hypot(p[2] - p[0], p[3] - p[1]) || 1
    this.ux = (p[2] - p[0]) / d
    this.uy = (p[3] - p[1]) / d
    this.x = p[0]
    this.y = p[1]
    this.vx = this.vy = 0
    this.qn = 0
    this.run = 60
    for (let k = 60; k >= 0; k--) this.mark(this.x + side * k, this.y, 60 - k)
    this.pin = true
    this.ram = false
    this.g = this.awake = 1
    this.form = 0
    this.go(EYE.HATCH, t)
  }

  /** 頭沿著弧走到 e（0～1），路記下來給身體跟 */
  private slide(e: number): void {
    const { arc } = this
    const f = 1 - e
    const a = f * f * f
    const b = 3 * f * f * e
    const c = 3 * f * e * e
    const d = e * e * e
    const dx = a * arc[0] + b * arc[2] + c * arc[4] + d * arc[6] - this.x
    const dy = a * arc[1] + b * arc[3] + c * arc[5] + d * arc[7] - this.y
    const m = Math.hypot(dx, dy)
    if (m < 1e-6) return
    this.ux = dx / m
    this.uy = dy / m
    this.x += dx
    this.y += dy
    this.run += m
    if (this.run - this.qs[(this.qn - 1) % TRAIL] >= 1) this.mark(this.x, this.y, this.run)
  }

  /** 已經沒了（接著開的時候也用） */
  bury(): void {
    this.state = EYE.DEAD
    this.dead = true
    this.pin = this.ram = this.lit = false
    this.g = this.awake = this.squash = 0
    this.near = Infinity
  }

  /** 散掉以後：船修好了才開始算時間，時間到了、船不在窩旁邊就回去聚起來 */
  private rested(w: World, dt: number): void {
    if (this.bites >= BITES) return
    if (w.faults.active === 0 && !w.powerless) this.rest += dt
    if (this.rest < REST || Math.hypot(w.sub.x - this.lair.x, w.sub.y + BODY_MID - this.lair.y) < NEST_CLEAR) return
    this.lay()
    this.form = 1
    this.go(EYE.BACK, w.t)
  }

  /** 游回窩裡：頭要游到窩的裡面，跟在後面的身體才會剛好躺在窩裡（不會有一截拖在路線上） */
  private home(t: number): void {
    this.go(EYE.HOME, t)
    this.ram = false
    this.gx = this.lair.nook.x
    this.gy = this.lair.nook.y
    this.planT = -Infinity
  }

  /** 往目標游：照水路一個點一個點走，看得到更前面的點就抄過去；靠近岩壁的話推開 */
  private swim(w: World, speed: number, dt: number): void {
    const t = w.t
    const T = w.terrain
    if (this.coil) {
      // 一開始縮得快、快縮夠了慢下來
      const back = this.fresh ? HATCH_D - (this.out - this.run) : WIND_D - this.near
      if (back > 2) {
        this.rewind(Math.min(V_WIND, 6 * back) * dt)
        this.stuckT = t
        return
      }
    }
    let ax = 0
    let ay = 0
    // 跟著船、撞過去的時候目標一直在動：路要常常重算
    const chase = this.ram || this.state === EYE.TAIL
    if (speed !== 0) {
      if (t - this.planT > (chase ? 0.2 : 0.5)) {
        this.planT = t
        this.route(T)
      }
      const nodes = this.lair.nodes
      if (this.node >= 0) {
        const p = nodes[this.node]
        if (Math.hypot(p.x - this.x, p.y - this.y) < 7) this.node = this.nx[this.node]
      }
      const px = this.node >= 0 ? nodes[this.node].x : this.gx
      const py = this.node >= 0 ? nodes[this.node].y : this.gy
      const dx = px - this.x
      const dy = py - this.y
      const d = Math.hypot(dx, dy)
      const v = this.node < 0 && !chase && this.state !== EYE.HUNT ? speed * Math.min(1, d / 10) :
        this.node >= 0 ? Math.min(speed, V_BEND) : speed
      if (d > 0.5) {
        ax = (dx / d) * v
        ay = (dy / d) * v
      }
    }
    if (this.tailing) {
      // 小眼睛很輕：停著的時候也一直飄來飄去
      ax += 1.6 * Math.sin(this.ph * 1.1)
      ay += 2.4 * Math.cos(this.ph * 0.83)
    }
    const ex = ax - this.vx
    const ey = ay - this.vy
    const e = Math.hypot(ex, ey)
    const acc = (chase ? RAM_ACC : ACC) * dt
    const k = e > acc ? acc / e : 1
    this.vx += ex * k
    this.vy += ey * k
    const sd = T.sdfLoaded(this.x, this.y)
    if (sd < 5 && T.loadedAt(this.x, this.y)) {
      T.normal(this.x, this.y, this.nrm)
      const push = (5 - sd) * 4 * dt
      this.vx += this.nrm.x * push * 4
      this.vy += this.nrm.y * push * 4
      if (sd < 2) {
        this.x += this.nrm.x * (2 - sd)
        this.y += this.nrm.y * (2 - sd)
      }
    }
    const mx = this.vx * dt
    const my = this.vy * dt
    const m = Math.hypot(mx, my)
    this.x += mx
    this.y += my
    this.run += m
    const v = m / Math.max(1e-6, dt)
    if (v > 1.5) {
      // 頭慢慢轉過去
      const q = Math.min(1, dt * 6)
      this.ux += (mx / m - this.ux) * q
      this.uy += (my / m - this.uy) * q
      const L = Math.hypot(this.ux, this.uy) || 1
      this.ux /= L
      this.uy /= L
    }
    const last = this.qs[(this.qn - 1) % TRAIL]
    if (this.run - last >= 1) this.mark(this.x, this.y, this.run)
    // 卡住了：在去的路上的話就在這裡找，回家的話散掉重來
    if (speed > 0 && v < 1 && this.state !== EYE.SEARCH) {
      if (t - this.stuckT > 3) {
        if (this.state === EYE.HOME) this.melt(t)
        else if (this.ram) this.guard(t)
        else if (this.state === EYE.HUNT || this.state === EYE.STIR) this.seek(t)
      }
    } else this.stuckT = t
  }

  /** 眼睛看著牠以為你在的地方；找的時候到處看；跟著船的時候一直盯著船 */
  private gaze(w: World, dt: number): void {
    const t = w.t
    let x = this.gx
    let y = this.gy
    if (this.state === EYE.TAIL || this.state === EYE.HATCH || (this.pin && this.state === EYE.BURST)) {
      x = w.sub.x
      y = w.sub.y + BODY_MID
    } else if (this.state === EYE.SEARCH || this.state === EYE.ROAM) {
      x = this.x + 40 * Math.cos(t * 1.7 + this.hears)
      y = this.y + 18 * Math.sin(t * 1.1)
    } else if (this.state === EYE.SLEEP || (this.state >= EYE.BURST && this.state !== EYE.HELD)) {
      x = this.x + this.ux * 40
      y = this.y + this.uy * 40
    }
    const k = Math.min(1, dt * 7)
    this.lx += (x - this.lx) * k
    this.ly += (y - this.ly) * k
  }

  /** 頭後面 d 公尺的地方（sx, sy）、那裡往哪邊游（tx, ty）；d 是負的就在頭的前面 */
  private spine(d: number): void {
    if (d <= 0) {
      this.sx = this.x - this.ux * d
      this.sy = this.y - this.uy * d
      this.tx = this.ux
      this.ty = this.uy
      return
    }
    const { qx, qy, qs } = this
    const goal = this.run - d
    let x1 = this.x
    let y1 = this.y
    let s1 = this.run
    const m = Math.max(0, this.qn - TRAIL)
    for (let k = this.qn - 1; k >= m; k--) {
      const i = k % TRAIL
      const L = s1 - qs[i]
      if (L > 0.05 && (qs[i] <= goal || k === m)) {
        const u = (s1 - goal) / L
        const dx = x1 - qx[i]
        const dy = y1 - qy[i]
        const n = Math.hypot(dx, dy) || 1
        this.sx = x1 - dx * u
        this.sy = y1 - dy * u
        this.tx = dx / n
        this.ty = dy / n
        return
      }
      if (L > 0.05) {
        x1 = qx[i]
        y1 = qy[i]
        s1 = qs[i]
      }
    }
    this.sx = x1
    this.sy = y1
    this.tx = this.ux
    this.ty = this.uy
  }

  /**
   * 泡泡、眼睛現在在哪裡。身體在長回來的時候（form < 1）：從小眼睛的後面開始，越來越長、泡泡一顆一顆冒出來；
   * 還沒冒出來的放到很遠的地方（GONE），兩個版本的畫法、聲納、碰撞都不用另外判斷
   */
  private body(T: Terrain, dt: number): void {
    const { ph, g, bx, by, br, thin, form } = this
    const sd = this.lair.seed
    const surge = 2.5 * this.awake
    const kt = Math.min(1, dt * 2.5)
    // 身體多長、多寬（幾成）；第 0 顆（小眼睛在裡面）：0 在頭上、1 在身體裡原本的位置
    const len = form < 1 ? form ** 0.7 : 1
    // 衝得越快拉得越長；撞過來以前往後縮的時候縮成一團
    const rush = this.state === EYE.HELD || this.coil ? -0.7 : this.state === EYE.HUNT ? smoothstep(FAST[0], FAST[1], Math.hypot(this.vx, this.vy)) : 0
    this.fast += (rush - this.fast) * Math.min(1, dt * 9)
    const long = (1 + FAST_LEN * this.fast) * (1 - SQUASH[0] * this.squash)
    const slim = (1 - FAST_WID * this.fast) * (1 - SQUASH[1] * this.squash)
    const pinch = 1 - SQUASH[2] * this.squash
    const melt = this.pin ? Math.min(g, smoothstep(0, 0.85, form)) : 1
    this.spine(MID * len)
    this.ox = this.sx
    this.oy = this.sy
    let xa = Infinity
    let xb = -Infinity
    let ya = Infinity
    let yb = -Infinity
    for (let k = 0; k < NBUB; k++) {
      const born = 0.78 * (k / NBUB)
      const size = k === 0 || form >= 1 ? 1 : smoothstep(born, born + 0.22, form)
      if (size <= 0) {
        bx[k] = by[k] = GONE
        br[k] = 0
        continue
      }
      const a = hash1(k, 501) * TAU + ph * (0.1 + 0.12 * hash1(k, 502)) * (k & 1 ? 1 : -1)
      const rho = Math.sqrt(hash1(k, 503)) * 0.85
      const p = Math.cos(a) * rho * LEN * long + surge * Math.sin(ph * 0.8 + a)
      const q = Math.sin(a) * rho * WID * slim + 1.1 * Math.cos(ph * 0.47 + 2 * k)
      this.spine((MID - p) * len)
      // 通道窄的地方往中間擠
      const room = T.sdfLoaded(this.sx, this.sy)
      thin[k] += (Math.max(0.45, Math.min(1, (room + 4) / 14)) - thin[k]) * kt
      const off = q * thin[k] * len
      let x = this.sx - this.ty * off + 0.8 * Math.sin(ph * 0.55 + k)
      let y = this.sy + this.tx * off
      let r = (3.4 + 4.8 * hash1(k, 504)) * (1 + 0.08 * Math.sin(ph * 1.15 + k * 1.7)) * size * pinch
      if (k === 0 && melt < 1) {
        x = this.x + (x - this.x) * melt
        y = this.y + (y - this.y) * melt
        r = SEED_R + (r - SEED_R) * melt
      } else if (g < 1) {
        // 散掉：每一顆往自己的方向鑽進岩縫，越來越小
        const b = hash1(k, sd + 21) * TAU
        const far = (this.dead ? KILL_FAR * Math.sqrt(1 - g) : 1 - g) * (16 + 16 * hash1(k, sd + 22))
        x += Math.cos(b) * far
        y += Math.sin(b) * far
        r *= g ** (this.dead ? 1.5 : 0.8)
      }
      bx[k] = x
      by[k] = y
      br[k] = r
      xa = Math.min(xa, x - r)
      xb = Math.max(xb, x + r)
      ya = Math.min(ya, y - r)
      yb = Math.max(yb, y + r)
    }
    this.x0 = xa - SKIN_R
    this.x1 = xb + SKIN_R
    this.y0 = ya - SKIN_R
    this.y1 = yb + SKIN_R
    const { eo, slit } = this
    const hold = 0.7 + 0.22 * this.awake
    if (this.pin) {
      // 咬過一口留下來的那隻：一直張著（偶爾眨一下），長回來以後變大；睡著了才閉起來
      const b = ph / 5
      const open = this.tailing ? 1 : smoothstep(0.03, 0.35, this.awake)
      eo[0] = open * smoothstep(0, 0.02, Math.abs(b - Math.floor(b) - 0.5))
      this.pupil(0, bx[0], by[0], SEED_EYE + (2.7 - SEED_EYE) * melt)
      slit[0] = 1
    }
    for (let n = this.pin ? 1 : 0; n < NEYE; n++) {
      const u0 = ph / (4.5 + 6 * hash1(n, 511)) + hash1(n, 512)
      const c = Math.floor(u0)
      const u = u0 - c
      // 睡著的時候只有幾隻瞇著，醒過來一隻接一隻全部張開
      const h1 = hash1(n, 517)
      const wake = smoothstep(0.8 * h1, 0.8 * h1 + 0.2, this.awake)
      const lid = n % 9 === 4 ? Math.max(wake, 0.38) : wake
      eo[n] = g * lid * smoothstep(0, 0.06, u) * (1 - smoothstep(hold, hold + 0.07, u))
      if (eo[n] < 0.05) {
        eo[n] = 0
        continue
      }
      const k = Math.floor(hash2(n, c, 513) * NBUB)
      if (br[k] < 1.5) {
        eo[n] = 0
        continue
      }
      const a = hash2(n, c, 514) * TAU
      const ro = br[k] * 0.78 * Math.sqrt(hash2(n, c, 515))
      const h = hash2(n, c, 516)
      slit[n] = h > 0.45 ? 1 : 0
      this.pupil(n, bx[k] + Math.cos(a) * ro, by[k] + Math.sin(a) * ro, (n === 0 ? 2.7 : 0.55 + 1.35 * h * h) * Math.min(1, br[k] / 3))
    }
  }

  /** 第 n 隻眼睛：在哪裡、多大，瞳孔偏向看著的地方 */
  private pupil(n: number, x: number, y: number, r: number): void {
    this.ex[n] = x
    this.ey[n] = y
    this.er[n] = r
    const d = Math.hypot(this.lx - x, this.ly - y) || 1
    const far = 0.32 * Math.min(1, d / 6)
    this.px[n] = (far * (this.lx - x)) / d
    this.py[n] = (far * (this.ly - y)) / d
  }

  /** 身體離船多遠，碰到了就咬 */
  private reach(w: World): void {
    const { bx, by, br } = this
    const s = w.sub
    const y = s.y + BODY_MID
    let near = Infinity
    for (let k = 0; k < NBUB; k++) near = Math.min(near, Math.hypot(bx[k] - s.x, by[k] - y) - br[k])
    this.near = near
    // 小眼睛不會咬；要撞過來以前叫的那一下也不咬
    if (near > 20 || this.state >= EYE.TAIL || this.g < 1 || this.coil) return
    const pose = w.pose()
    let best = Infinity
    let bk = 0
    for (let i = 0; i < HITBOX.length; i++) {
      const h = HITBOX[i]
      toWorld(pose, h[0], h[1], this.tmp)
      for (let k = 0; k < NBUB; k++) {
        const d = Math.hypot(bx[k] - this.tmp.x, by[k] - this.tmp.y) - br[k] - h[2]
        if (d < best) {
          best = d
          bk = k
        }
      }
    }
    this.near = Math.min(near, best)
    if (best > 0) return
    // 不知道船在這裡（在睡、在找、要回家）：船停著、沒有聲音的話從旁邊滑過去，不會發現
    if (this.state !== EYE.WAKE && this.state !== EYE.HUNT && w.slip < STILL_V && w.noise <= 0 && w.t - w.lastPing > 1) return
    // 船壞著、沒電：不咬，走開（不要欺負動不了的船）
    if (w.powerless || w.faults.active > 0 || w.flood > 0.02 || w.t - this.biteT < 3) {
      if (this.state === EYE.HUNT || this.state === EYE.SEARCH) {
        this.home(w.t)
        this.deaf = w.t + 8
      }
      return
    }
    const dx = s.x - bx[bk]
    const dy = y - by[bk]
    const d = Math.hypot(dx, dy) || 1
    this.bites++
    this.biteT = w.t
    // 咬滿了：船壞掉，牠也飽了；還沒的話留下一隻小眼睛
    const last = this.bites >= BITES
    this.melt(w.t)
    this.pin = !last
    w.bitten(dx / d, dy / d, last, Math.hypot(this.vx, this.vy))
  }

  /** 碰到正在噴的熱泉：燙得散掉 */
  private scald(t: number): void {
    if (t - this.hotT < 0.2) return
    this.hotT = t
    for (let q = 0; q < 2; q++) {
      this.spine(q * MID * this.form)
      const H = hazardAt(this.plan, this.sx, this.sy - BODY_MID, 0, 0, t, this.hz)
      // 濁流只是推，不燙
      if (H.heat > 0.28 && H.turb > 0.4) {
        this.melt(t)
        return
      }
    }
  }
}
