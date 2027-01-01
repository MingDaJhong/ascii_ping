/**
 * 關卡的藍圖：從一個種子產生一整個關卡（決定性的：同一個種子每次都一樣）。
 *
 * 大的形狀是一張「洞穴網路」：地形上下分成 LAYERS 層（每層之間隔 ROCK 公尺的岩石），左右每 CW 公尺一格，
 * 每一格有一個點（位置稍微亂一點）。路線是在這些點上隨便走的一條不會走回頭的路（walk）：往左、往右、往上、往下都有，
 * 起點、終點在哪裡都不一定（終點常常在起點的左邊、上面、下面），直直往同一邊最多走三格就要轉彎。
 * 途中會穿過兩到四個超大的洞窟（佔好幾格，大小、形狀都不一樣：vastPlan）：寬的大廳（vast）、上下很高的洞（abyss），
 * 大約一半的關卡有一口超大的井（上下一千公尺）。新手關只有一個大廳。
 *
 * 路線分成好幾大段「環境」（biome），每一段連著好幾格，所以一整片都是熱泉、一整片都是冰層：
 *   - cave 洞穴：彎彎曲曲的通道、很窄的窄縫、一上一下的蛇行、很多窄口（鐘乳石、石筍夾到只剩潛水艇過得去）、有魚的洞窟
 *   - vent 地熱：一長片的熱泉，好幾個連在一起，一個接一個噴（像一陣浪），豎井底下也有熱泉往上沖
 *   - volcano 火山：路線從一群火山上面經過（主火山加幾座寄生火山；盆地挖到下一層的話是超級火山），濃濃的火山煙霧、
 *     山坡上流著熔岩、有的火山一直冒氣泡（水變輕，潛水艇往下掉）；噴發的時候被噴到會過熱停機。危險等級比地熱高很多
 *   - ice 冰層：天花板是冰、冰脊垂下來只剩窄縫、冷泉往下流、前景的冰牆擋住視線、螺旋槳會結冰
 *   - murk 濁水：很濁、海流很強、有時候一大團濁流沖過來
 * 每一格（橫的一條、直的一條）照環境選一種做法（ACTS_H、vertical），在「往前」的方向（b.d，往左就是左右顛倒）蓋出來，
 * 最後一定接到下一個點。
 *
 * 路線蓋好以後再加支線：沒用到的格子變成死路（盡頭是塌掉的小房間，裡面有打撈箱：記在 caches，見 loot.ts）、
 * 轉角直直往前的假路（有的是隱藏通道：真正的路是旁邊一條很窄的豎井，用泥沙、尖石遮著）、
 * 路線上兩個相鄰的點之間多一條路（繞一小圈）。
 *
 * 一定過得去：路線、每一條支線的每一段，把潛水艇的碰撞框（sub.ts 的 hitEnvelope，所有俯仰角、朝左朝右都算進去）沿著那一段
 * 掃過去，再往外多留 CORE_PAD，這一塊叫「核心」，地形最後一步一定把核心挖空（cave.ts）。所以潛水艇的原點沿著路線走，
 * 碰撞框永遠碰不到岩石。地形特徵、煙囪、火山都放在核心外面（放進去也會被削平：窄口就是這樣做的）。
 * 不會意外打通：每一條路（看得到的洞穴，加上岩壁的起伏）都在自己那一層的範圍裡（bandOf），層跟層之間一定隔 ROCK 公尺的岩石；
 * 同一層左右兩條不相連的路至少隔一格；支線只用沒有人用的格子，而且從一個點岔出去的那個方向沒有別的路（lean）
 */
import { clamp, hash1 } from '../noise'
import { hitEnvelope } from '../sub'
import { type Den, placeDen } from './den'
import { type Lair, lairAlone, placeLairs } from './lair'
import { digHome, goalAlone, type Mark, MARK_MIN, placeMarks, settleHome } from './marks'
import { meltIce } from './melt'
import { settle } from './settle'
import { LORD_ON, placeWell, type Well } from './well'

/** 碰撞框沿著路線掃過去以後，核心再往外多留多少（距離場是估的、會有一點誤差） */
export const CORE_PAD = 0.9
const ENV = hitEnvelope()
/** 核心：潛水艇原點往左、右、下、上要多少空間 */
export const EL = -ENV[0] + CORE_PAD
export const ER = ENV[1] + CORE_PAD
export const ED = -ENV[2] + CORE_PAD
export const EU = ENV[3] + CORE_PAD
/** 潛水艇（含指揮塔）的上下中間：原點往上多少（目標圈的中心） */
export const BODY_MID = 3.9
/** 開到多近算到了（潛水艇的中間到那一圈的中心）：終點的據點、沿路的信標一樣大 */
export const GOAL_R = 11

// ── 格子 ──────────────────────────────────────────────────────────
/**
 * 上下幾層（一層大約 80 公尺；地形塊上下也切，要幾層都可以）。以前只有 4 層，要放得下上下一千公尺的井（WELL_ROWS 層）
 * 所以往上加；新手關還是只用最下面 4 層（LevelDef.layers）
 */
export const LAYERS = 18
/**
 * 層跟層中間（兩層看得到的洞穴之間）至少多厚的岩石：兩邊岩壁的起伏（各最多 ±6 公尺）、洞穴平滑接起來（smin）
 * 都會吃掉一點，留 20 公尺才不會有意外的洞
 */
export const ROCK = 20
/** 每一層看得到的洞穴多高（公尺）、最下面那一層從哪裡開始 */
const BAND_H = 60.5
const BAND_0 = -151
/** 上下隔一層差多高（公尺） */
export const LAYER_H = BAND_H + ROCK
/** 一格多寬、點的位置左右最多偏多少、左右幾格 */
export const CW = 150
const JIT = 26
const COLS = 14

/** 第 r 層（0 在最下面）看得到的洞穴可以在哪個高度 */
export function bandOf(r: number): { lo: number; hi: number } {
  const lo = BAND_0 + r * (BAND_H + ROCK)
  return { lo, hi: lo + BAND_H }
}

export type SegKind = 'run' | 'squeeze' | 'shaft' | 'cavern' | 'ice' | 'room' | 'vast'

/** 路線的一段：潛水艇的原點從 (ax, ay) 走到 (bx, by)（往哪個方向都可以）；看得到的洞穴是核心再往外 padX（左右）、padY（上下） */
export interface Seg {
  ax: number
  ay: number
  bx: number
  by: number
  padX: number
  padY: number
  kind: SegKind
}

/** 額外的水（圓角矩形）：洞窟、火山的盆地、死路的盡頭、起點、終點的房間。rough：大範圍的凹凸多大（公尺；大洞窟的牆） */
export interface Room {
  x0: number
  y0: number
  x1: number
  y1: number
  r: number
  rough: number
}

/**
 * 支線（不在路線上，但一樣挖了核心、開得進去）：
 * dead 死路、decoy 轉角直直往前看起來像正路的假路（也是死路）、loop 多出來的另一條路（兩頭都接回路線）、
 * chimney（沒在用了，留著讓舊的藍圖讀得進來）
 */
export type SpurKind = 'dead' | 'decoy' | 'loop' | 'chimney'

export interface Spur {
  kind: SpurKind
  segs: Seg[]
  /** 最後一段的終點（死路、假路的盡頭） */
  end: { x: number; y: number }
}

/** 從天花板垂下來（tip < base）或從地板長上去的尖石；ice = 冰柱 */
export interface Spike {
  x: number
  base: number
  tip: number
  w: number
  bend: number
  ice: boolean
}

/** 橢圓的石頭、冰塊（冰層下面垂下來的冰脊、豎井牆上凸出來的岩塊、洞窟裡的柱子） */
export interface Blob {
  x: number
  y: number
  rx: number
  ry: number
  ice: boolean
  /** 照藍圖的位置放，不用接到岩壁上（settle.ts）：故意浮在水裡的（超大洞窟）、凹室的地板（Builder.nook） */
  free?: boolean
}

/** 熱泉噴的方式：一陣一陣（pulse）、一下一下很短的（chatter）、很久才噴一次但很大的（geyser） */
export const PULSE = 0
export const CHATTER = 1
export const GEYSER = 2

/**
 * 熱泉（dir 1：噴口在煙囪頂端 (x, y)，往上噴熱水）或冷泉（dir -1：冰柱的尖端 (x, y)，往下流很冷的鹵水，會讓螺旋槳結冰）。
 * floor：煙囪插在哪裡（冷泉是冰層）。w 噴口多寬、h 噴多高（公尺）、power 推潛水艇多用力（公尺／秒²）。
 * 什麼時候噴照 kind、period（env.ts 的 ventNow：每 period 秒一格，每一格噴不噴、什麼時候噴、噴多久、多強都照雜湊）。
 * ev：一串連在一起的熱泉共用的雜湊種子（沒有就用 seed）：同一串的每一格噴不噴、噴多久都一樣，
 * 只差 phase（一個接一個晚一點噴，像一陣浪沿著地板傳過去）
 */
export interface Vent {
  x: number
  y: number
  floor: number
  w: number
  h: number
  power: number
  dir: number
  kind: number
  period: number
  phase: number
  seed: number
  ev?: number
}

/**
 * 火山：火山口在 (x, y)，山腳在 floor，山高 h，左右兩邊的山腳各多遠（halfL、halfR，兩邊的坡度不一樣），
 * 火山口多寬（crater）、多大（s：噴發柱多高多寬、熔岩碎塊和火山彈飛多遠、衝擊波多強、噴完安靜多久都照這個；
 * 小的寄生火山 0.4 左右、普通的 1～2、SUPER 以上是超級火山）。
 * 每 period 秒一格，每一格噴不噴、噴哪一種（突然的爆發、很久的噴發、連兩次、只有地震）照雜湊（env.ts 的 volcNow）。
 * 熔岩流（flowL、flowR）：從火山口沿著左、右的山坡往下流多遠（公尺，0 = 那邊沒有）；
 * fume：沒噴的時候一直冒的濃煙多濃；degas：一直冒的氣泡柱多強（脫氣：水變輕，潛水艇往下掉；0 = 沒有）。
 * 同一群的火山共用一個時鐘（clock：一輪多長、從哪裡開始、時間軸怎麼拉長壓短都一樣）：每一輪裡各噴各的，
 * 但每一輪最後整群一起安靜至少 quiet 秒（照整群多寬算，全速穿得過去；0 = 照 env.ts 的 quietOf 自己算）。
 * 有的輪是連鎖爆發：主火山先炸，其他的照離主火山多遠晚 lag 秒炸（lagMax：整群最晚的那一座；單獨的火山都是 0）
 */
export interface Volcano {
  x: number
  y: number
  floor: number
  h: number
  halfL: number
  halfR: number
  crater: number
  s: number
  period: number
  phase: number
  seed: number
  flowL: number
  flowR: number
  fume: number
  degas: number
  clock: number
  quiet: number
  lag: number
  lagMax: number
  /** 洞頂（噴發柱、煙、氣泡最高到這裡：不會穿過岩石噴到上面那一層） */
  top: number
  /** 熱沿著水路傳得到的範圍（melt.ts；岩石擋得住） */
  reach?: Box[]
}

/** 多大算超級火山（警告、儀表、測試用） */
export const SUPER = 3.5

/** 岩壁的樣子（Zone.style）：火山（尖尖的脊）、冰（平滑）、泥沙（大大的、軟軟的鼓起）、地熱（一顆一顆的硬殼） */
export const STYLE = { NONE: 0, VOLCANIC: 1, ICE: 2, SILT: 3, CRUST: 4 } as const

/**
 * 一塊範圍（x0～x1、y0～y1，邊上 15 公尺慢慢變）的水：
 * fog 混濁多少（0.45 中等、0.8 很濁、1.1 以上幾乎什麼都看不到）、smoke 火山的濃煙多濃（跟 fog 一樣擋視線，灰黑色、越低越濃）、
 * ice 上面是不是冰層（冰層的底在 top）、
 * cold 多冷（螺旋槳每秒結多少冰）、fx fy 海流（公尺／秒）、gust 海流忽大忽小多少、
 * surge 濁流（每 surge 秒一格，有時候一大團泥沙從一頭沖到另一頭；0 = 沒有）、style 岩壁的樣子（STYLE）
 */
export interface Zone {
  x0: number
  x1: number
  y0: number
  y1: number
  fog: number
  smoke: number
  ice: number
  top: number
  cold: number
  fx: number
  fy: number
  gust: number
  surge: number
  seed: number
  style?: number
}

/**
 * 漂在前面的泥沙、碎屑：畫在潛水艇前面、會擋住視線，不會撞到。
 * 在視差層的座標（ocean.ts 的海雪一樣），半寬、半高；跟著海流慢慢飄（vx 公尺／秒），飄出 x0～x0 + span
 * 就從另一頭進來（兩頭慢慢淡出、淡入，不會突然出現）。
 * 以前冰洞裡一塊一塊的浮冰也在這裡（所以叫 floe），現在冰洞前面是一整片冰牆（icewall.ts）
 */
export interface Floe {
  x: number
  y: number
  hx: number
  hy: number
  seed: number
  vx: number
  x0: number
  span: number
}

/**
 * 發光的路標（一個圓，中心 x、y，半徑 r）：圓裡面的岩壁表面長著一叢一叢會發冷光的菌落（render.ts 的 LUME_*）。
 * 很淡，只有關了探照燈、眼睛適應黑暗以後才看得到：放在「該往哪裡走」的地方（轉角真正的那口井、隱藏通道、超大洞窟的出口）
 */
export interface Lume {
  x: number
  y: number
  r: number
  /** 千眼的育嬰房（lair.ts 的 GLOW），不是路標：有多濃（0～1）。綠的，岩壁長滿發光的觸鬚（render.ts 的 NEST） */
  kin?: number
}
/** 路標一圈多大（公尺）：圓心放在岩壁上，照得到岩壁凹凸的地方 */
export const LUME_R = 7

/** 一團很濃的泥沙（橢圓）：遮住隱藏通道的入口、混濁的水裡一團一團的 */
export interface Veil {
  x: number
  y: number
  rx: number
  ry: number
  d: number
}

/**
 * 礦脈區（一塊長方形，邊上 ORE_EDGE 公尺慢慢淡掉、邊界照雜訊彎彎曲曲，中間偶爾夾一塊普通的岩石）：
 * 這一塊的岩石是礦石（TMAT.ORE，cave.ts 決定哪幾格是）。礦石吸收聲波，聲納的回波只有一半：
 * 聲納上那一段岩壁暗暗的、遠一點就看不太到，要靠探照燈（燈下是暗暗的金屬色、一點一點反光）。
 * 橫的通道、豎井、超大洞窟都可能有（combos() 最後才放）
 */
export interface Ore {
  x0: number
  x1: number
  y0: number
  y1: number
  seed: number
  /** 放在哪一種路線（橫的、豎井、超大洞窟；除錯、測試用） */
  kind: 'h' | 'v' | 'vast'
}

/** 礦脈區的邊上多寬慢慢淡掉（公尺） */
export const ORE_EDGE = 12

/**
 * 帶電的礦石區（一塊長方形，邊上 CHG_EDGE 公尺慢慢變少）：岩壁表面一叢一叢的帶電礦石（TMAT.CHARGE，cave.ts 決定哪幾格是；
 * 中間有沒帶電的空隙，不是整面牆都是）。礦脈自己發著藍紫色的光、偶爾閃火花：不用探照燈也看得到，船靠近的時候更亮（快碰到了）。
 * 碰到一下船殼的電壓就跳一半（world.ts 的 VOLT_HIT），滿了過載斷電（fault.ts 的 SHOCK，兩輪開機碼才開得了機）。
 * 橫的通道、豎井都有；超大洞窟不放（一整片躲不掉），窄縫、很窄的豎井也不放（擠過去一定會碰到），
 * 火山推得到的地方也不放（throwBoxes：火山上面的通道只比船高幾公尺，一噴就被推去撞岩壁，躲不掉），
 * 地熱的路段、零星的熱泉旁邊也一樣（使用者要求）
 */
export interface Charge {
  x0: number
  x1: number
  y0: number
  y1: number
  seed: number
  /** 放在哪一種路線（橫的、豎井；除錯、測試用） */
  kind: 'h' | 'v'
}

/** 帶電的礦石區的邊上多寬慢慢變少（公尺） */
export const CHG_EDGE = 8

/**
 * 海中斷崖（掉深）：一大團比較輕的水（比較淡、比較溫），左右兩邊是幾乎垂直的「斷崖面」（水平方向的密度鋒面），
 * 下緣是密度躍層（上下起伏的內波）。潛水艇開進去浮力突然變小，整艘往下掉，掉到下緣碰到比較重的水才停
 * （真的潛艇遇過，海軍叫「掉深」）；下緣在通道底下的話一路掉到海底。按著 ↑ 撐得住（env.ts 的 CLIFF_ACC 比升降小一點）。
 * 平常看不到，聲納掃過去的時候邊界散射一點回波（真的：密度躍層在漁船的聲納上是一條條波浪），幾秒就褪掉。
 * 形狀照 env.ts 的 cliffS（邊上照 sin 彎、慢慢晃）
 */
export interface Cliff {
  /** 左右兩個斷崖面（公尺） */
  x0: number
  x1: number
  /** 下緣（密度躍層）、上緣（在天花板的岩石裡，看不到）的高度 */
  yb: number
  yt: number
  /** 多輕（0～1：往下掉的加速度乘這個） */
  k: number
  /** 邊上彎曲、內波的相位（弧度） */
  ph: number
}

/** 環境 */
export type Biome = 'cave' | 'vent' | 'volcano' | 'ice' | 'murk'

/** 路線的一格：橫的（h）、直的（v）、穿過超大洞窟（vast）；在哪個環境、用哪一種做法、從哪裡到哪裡、是 segs 的第幾段到第幾段 */
export interface Leg {
  kind: 'h' | 'v' | 'vast'
  biome: Biome
  act: string
  ax: number
  ay: number
  bx: number
  by: number
  seg0: number
  seg1: number
  /** 火山的盆地往下挖到下面那一層（路線可能在下面那一層的範圍裡） */
  deep?: boolean
  /** 超大洞窟整個的範圍（好幾截房間合起來） */
  box?: Box
}

export interface LevelPlan {
  seed: number
  /** 第幾串亂數（planLevel 重產過幾次；0 = 第一次就合格） */
  salt: number
  name: string
  /** 路線的點（潛水艇的原點），第一個是起點、最後一個是終點 */
  route: { x: number; y: number }[]
  segs: Seg[]
  spurs: Spur[]
  rooms: Room[]
  spikes: Spike[]
  blobs: Blob[]
  vents: Vent[]
  volcanoes: Volcano[]
  zones: Zone[]
  floes: Floe[]
  veils: Veil[]
  /** 礦脈區（聲納的回波只有一半） */
  ores: Ore[]
  /** 帶電的礦石區（碰到會累積電壓，滿了過載斷電） */
  charges: Charge[]
  /** 海中斷崖（一團比較輕的水，開進去整艘往下掉） */
  cliffs: Cliff[]
  /** 沿路的信標（中途的紀錄點），照路線的先後（marks.ts） */
  marks: Mark[]
  /** 終點的船塢閘門（home.ts）：門檻的中間在 (x, y)；dir：從哪一邊開過去（1 = 往右開到）；s：home.ts 的尺寸放大幾倍 */
  home: { x: number; y: number; dir: number; s: number }
  start: { x: number; y: number }
  /** 終點的圈（據點前面） */
  goal: { x: number; y: number }
  /** 依序用了哪些做法（除錯、測試用） */
  acts: string[]
  /** 路線的每一格 */
  legs: Leg[]
  /** 死路盡頭的小房間（打撈箱放在這裡，loot.ts）；往上的死路箱子在井頂旁邊的凹室裡（nook，見 Builder.nook） */
  caches: { x: number; y: number; nook?: { x: number; y: number } }[]
  /** 發光的路標（只有關燈才看得到） */
  lumes: Lume[]
  /** 冰洞裡火山的熱傳得到的地方：冰退掉了，變成普通的岩石（melt.ts） */
  melts: Box[]
  /** 千眼的窩、地盤（lair.ts） */
  lairs: Lair[]
  /** 異文的大廳（den.ts）；大約三分之一的關卡有 */
  den: Den | null
  /** 井主住的井（well.ts）；還沒放進關卡，叫牠出來的話大約四分之一的關卡有 */
  well: Well | null
}

/** 一種關卡的配方：路線大約多長、會出現哪些環境 */
export interface LevelDef {
  /** 記錄、設定用的代號（改了的話玩家的最佳紀錄會不見） */
  id: 'main' | 'train'
  /** 名字也是亂數的一部分（同一個種子在不同的關卡長得不一樣）：改了名字地形會整個換掉 */
  name: string
  length: number
  /** 上下用幾層（最多 LAYERS） */
  layers: number
  /** 超大洞窟：one 一個大廳（新手關）；many 兩到四個，大小、形狀都不一樣，有時候有一口井 */
  vasts: 'one' | 'many'
  biomes: Biome[]
  /** 準時的那顆星（score.ts）：平均每秒走幾公尺 */
  pace: number
}

export const LEVEL_1: LevelDef = {
  id: 'main',
  name: '熱泉與冰層',
  length: 3800,
  layers: LAYERS,
  vasts: 'many',
  biomes: ['cave', 'vent', 'volcano', 'ice', 'murk'],
  pace: 5,
}

/**
 * 新手關：短（四、五分鐘），只有洞穴和熱泉（不會過熱停機、不會打壞船殼），路上一句一句教（coach.ts）。
 * 固定一個地形（TRAIN_SEED）：教學碰得到的東西（熱泉、路標、打撈箱）順序都挑過
 */
export const TRAINING: LevelDef = {
  id: 'train',
  name: '新手關',
  length: 1500,
  layers: 4,
  vasts: 'one',
  biomes: ['cave', 'vent'],
  pace: 3.5,
}
export const TRAIN_SEED = 7

export const LEVELS: readonly LevelDef[] = [TRAINING, LEVEL_1]

/** 前面的碎屑的視差：比世界移動得快一點（在鏡頭和潛水艇中間） */
export const FLOE_PAR = 1.3

interface Pt {
  x: number
  y: number
}

/** 普通通道最陡多斜（再陡就是豎井、之字形） */
const MAX_SLOPE = 0.42

/** 產生關卡時的狀態：現在路線走到哪裡、往哪邊（d）、可以用的高度（band）、加東西的工具 */
class Builder {
  x = 0
  y = 0
  /** 往前是右（1）還是左（-1） */
  d = 1
  /** 這一格看得到的洞穴可以在哪個高度 */
  band = { lo: bandOf(0).lo, hi: bandOf(LAYERS - 1).hi }
  n = 0
  /** 難度（0～1）：這一格在關卡裡的位置 */
  diff = 0
  /** 上一段濁水的海流（往右是正的）、在哪裡結束：連著的濁水海流通常同一個方向（不然接起來的地方兩股水流互相抵消） */
  flow = 0
  flowEnd = { x: NaN, y: NaN }
  /** 上一段濁水（橫的、豎井、超大洞窟都算）的海流強不強、在哪裡結束（murkStrong） */
  strong = true
  strongEnd = { x: NaN, y: NaN }
  readonly plan: LevelPlan

  readonly seed: number
  /** 同一個種子的第幾串亂數（planLevel 不合格的時候換下一串重產；0 跟以前一樣） */
  readonly salt: number

  constructor(seed: number, name: string, salt = 0) {
    this.seed = seed
    this.salt = salt
    this.plan = {
      seed, salt, name, route: [], segs: [], spurs: [], rooms: [], spikes: [], blobs: [], vents: [], volcanoes: [], zones: [], floes: [],
      veils: [], ores: [], charges: [], cliffs: [], marks: [], home: { x: 0, y: 0, dir: 1, s: 1 }, start: { x: 0, y: 0 }, goal: { x: 0, y: 0 }, acts: [], legs: [], caches: [], melts: [],
      lumes: [], lairs: [], den: null, well: null,
    }
  }

  /**
   * 這一段濁水（從 (ax, ay) 到 (bx, by)）的海流強不強：接著上一段濁水的話跟它一樣（一整片濁水一起強、一起弱，
   * 不會一段很強、下一段突然沒有），不然照雜湊抽（MURK_STRONG；不用亂數：亂數照樣抽，後面的地形不會跑掉）
   */
  murkStrong(ax: number, ay: number, bx: number, by: number): boolean {
    if (!(Math.hypot(ax - this.strongEnd.x, ay - this.strongEnd.y) < 1)) {
      this.strong = hash1(Math.floor(ax * 7 + ay * 13), this.plan.seed + 6029) < MURK_STRONG
    }
    this.strongEnd = { x: bx, y: by }
    return this.strong
  }

  /** 0～1 的亂數（雜湊，不是 Math.random：同一個種子每次都一樣） */
  rnd(): number {
    return hash1(this.n++, this.seed * 7919 + 101 + this.salt * 104729)
  }

  range(a: number, b: number): number {
    return a + (b - a) * this.rnd()
  }

  chance(p: number): boolean {
    return this.rnd() < p
  }

  /** 照權重挑一個 */
  pick<T>(opts: [T, number][]): T {
    let sum = 0
    for (const [, w] of opts) sum += w
    let r = this.rnd() * sum
    for (const [v, w] of opts) {
      r -= w
      if (r <= 0 && w > 0) return v
    }
    return opts.filter(([, w]) => w > 0)[0][0]
  }

  /** 往前 dx 公尺的 x */
  ahead(dx: number): number {
    return this.x + this.d * dx
  }

  /** padY 是 pad 的話，路線可以在哪個高度（看得到的洞穴不出這一格的範圍） */
  yr(pad: number): [number, number] {
    return [this.band.lo + ED + pad, this.band.hi - EU - pad]
  }

  /** 一段路。padY 太大的話縮到看得到的洞穴不出這一格的範圍 */
  seg(ax: number, ay: number, bx: number, by: number, kind: SegKind, padY: number, padX: number): Seg {
    const { lo, hi } = this.band
    const most = Math.max(0.6, Math.min(hi - EU - Math.max(ay, by), Math.min(ay, by) - ED - lo))
    return { ax, ay, bx, by, padX, padY: Math.min(padY, most), kind }
  }

  /** 路線往 (bx, by) 接一段 */
  go(bx: number, by: number, kind: SegKind, padY: number, padX = 4): Seg {
    const s = this.seg(this.x, this.y, bx, by, kind, padY, padX)
    this.plan.segs.push(s)
    this.plan.route.push({ x: bx, y: by })
    this.x = bx
    this.y = by
    return s
  }

  /** 支線：從 (ax, ay) 照 pts（[x, y, padY, padX, kind?]）一段一段接 */
  spur(kind: SpurKind, ax: number, ay: number, pts: [number, number, number, number, SegKind?][]): Spur {
    const segs: Seg[] = []
    let x = ax
    let y = ay
    for (const [bx, by, padY, padX, k] of pts) {
      segs.push(this.seg(x, y, bx, by, k ?? 'run', padY, padX))
      x = bx
      y = by
    }
    const sp: Spur = { kind, segs, end: { x, y } }
    this.plan.spurs.push(sp)
    return sp
  }

  room(r: Room): void {
    this.plan.rooms.push(r)
  }

  /** 這一段的天花板、地板（看得到的洞穴，還沒加起伏）在 x 的高度 */
  ceil(seg: Seg, x: number): number {
    return yOn(seg, x) + EU + seg.padY
  }

  floor(seg: Seg, x: number): number {
    return yOn(seg, x) - ED - seg.padY
  }

  /** 一塊水（範圍蓋住 segs 看得到的洞穴，再往外 pad 公尺）；o 是要改的欄位 */
  zone(segs: Seg[], o: Partial<Zone>, pad = 6): Zone {
    const { x0, x1, y0, y1 } = boxOf(segs)
    const z: Zone = {
      x0: x0 - pad, x1: x1 + pad, y0: y0 - pad, y1: y1 + pad,
      fog: 0, smoke: 0, ice: 0, top: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0, seed: Math.floor(this.rnd() * 1000), ...o,
    }
    this.plan.zones.push(z)
    return z
  }

  /**
   * 沿著 seg 擺鐘乳石、石筍、大石頭（兩端各留 margin 公尺；尖石最多伸進通道 padY + 1 公尺，碰到核心會被削平）。
   * 很密：平均十幾公尺一個
   */
  decorate(seg: Seg, margin = 10, ice = false): void {
    if (Math.abs(seg.bx - seg.ax) < 2 * margin + 4) return
    const x0 = Math.min(seg.ax, seg.bx) + margin
    const x1 = Math.max(seg.ax, seg.bx) - margin
    for (let x = x0 + this.range(0, 8); x < x1; x += this.range(9, 22)) {
      const r = this.rnd()
      const reach = Math.min(seg.padY + 1, this.range(2.5, 9))
      if (r < 0.42) {
        const c = this.ceil(seg, x)
        this.plan.spikes.push({ x, base: c + 5, tip: c - reach, w: this.range(1.6, 4.5), bend: this.range(-2.5, 2.5), ice })
      } else if (r < 0.78) {
        const f = this.floor(seg, x)
        this.plan.spikes.push({ x, base: f - 5, tip: f + reach, w: this.range(2, 5), bend: this.range(-2.5, 2.5), ice: false })
      } else {
        const rr = Math.min(seg.padY + 1, this.range(2, 5.5))
        const up = this.chance(0.3)
        this.plan.blobs.push({
          x, y: up ? this.ceil(seg, x) - rr * 0.2 : this.floor(seg, x) + rr * 0.2, rx: rr * this.range(1.1, 1.8), ry: rr, ice: ice && up,
        })
      }
    }
  }

  /**
   * 窄口：天花板、地板各一根很粗的尖石伸到核心（被削平），只剩潛水艇剛好過得去的縫（上下各一兩公尺）。
   * 兩根有時候錯開一點（S 形的窄口）
   */
  keyhole(seg: Seg, x: number, ice = false): void {
    const off = this.chance(0.4) ? this.range(-7, 7) : 0
    const w = this.range(3, 6.5)
    const c = this.ceil(seg, x)
    const f = this.floor(seg, x + off)
    this.plan.spikes.push({ x, base: c + 5, tip: c - seg.padY - 2.5, w, bend: this.range(-1.5, 1.5), ice })
    this.plan.spikes.push({ x: x + off, base: f - 5, tip: f + seg.padY + 2.5, w: w * this.range(0.8, 1.3), bend: this.range(-1.5, 1.5), ice: false })
  }

  /** 豎井（在 x，左右多 padX）高度 y 的牆上，左右各凸出一塊岩石（冰）到核心：井裡的窄口 */
  wallKey(x: number, y: number, padX: number, ice = false): void {
    const ry = this.range(3, 6)
    for (const side of [-1, 1]) {
      const wall = x + side * ((side < 0 ? EL : ER) + padX)
      const rx = padX + this.range(3.5, 6)
      this.plan.blobs.push({ x: wall + side * (rx - padX - 2.2), y: y + this.range(-2, 2), rx, ry, ice })
    }
  }

  /**
   * 一個熱泉：插在 floor、煙囪最高 maxH。size（0～1）決定噴口多寬、噴多高、推多用力；種類照亂數
   * （一陣一陣的最多、一下一下很短的、很久才噴一次但很大的），難度越高推得越用力
   */
  vent(x: number, floor: number, maxH: number, size: number, kind = -1): Vent {
    if (kind < 0) {
      const r = this.rnd()
      kind = r < 0.48 ? PULSE : r < 0.74 ? CHATTER : GEYSER
    }
    const fissure = this.chance(0.22) // 地上的裂縫（幾乎沒有煙囪）
    const h = Math.max(0.3, Math.min(maxH, fissure ? 0.4 : this.range(1.5, 5.5) * (0.6 + 0.7 * size)))
    const k = kind === GEYSER ? 1.35 : kind === CHATTER ? 0.7 : 1
    const v: Vent = {
      x, y: floor + h, floor, w: 1.0 + 1.7 * size,
      h: (14 + 30 * size) * this.range(0.85, 1.15) * (kind === GEYSER ? 1.3 : 1),
      power: (15 + 19 * size) * k * (0.9 + 0.4 * this.diff),
      dir: 1, kind,
      period: kind === PULSE ? this.range(8, 12) : kind === CHATTER ? this.range(4.4, 6.2) : this.range(14, 21),
      phase: 0, seed: Math.floor(this.rnd() * 1000),
    }
    v.phase = this.range(0, v.period)
    this.plan.vents.push(v)
    return v
  }

  /**
   * 一串熱泉（pts：[x, 地板, 煙囪最高多高]，照往前的順序）：同一種、同一個週期、同一個雜湊（ev），
   * 一個接一個晚 lag 秒噴（有時候從後面往前傳）。大小各不一樣
   */
  chain(pts: [number, number, number][], s0: number, s1: number): Vent[] {
    const r = this.rnd()
    const kind = r < 0.55 ? PULSE : r < 0.8 ? CHATTER : GEYSER
    const lag = this.range(0.25, 0.7)
    const back = this.chance(0.3)
    const ev = Math.floor(this.rnd() * 100000)
    const out: Vent[] = []
    pts.forEach(([x, floor, maxH], k) => {
      const v = this.vent(x, floor, maxH, this.range(s0, s1), kind)
      v.ev = ev
      if (out.length > 0) {
        v.period = out[0].period
        // 晚 k × lag 秒：ventNow 用 t + phase，所以 phase 少一點
        v.phase = out[0].phase - (back ? -k : k) * lag
      }
      out.push(v)
    })
    return out
  }

  /** 冷泉：冰層垂下來一根冰柱（從 base 到 tip），尖端往下流很冷的鹵水 */
  brine(x: number, base: number, tip: number): Vent {
    this.plan.spikes.push({ x, base, tip, w: this.range(1.4, 2.2), bend: 0, ice: true })
    const v: Vent = {
      x, y: tip, floor: base, w: this.range(0.9, 1.5), h: this.range(18, 34), power: this.range(9, 16) * (0.9 + 0.4 * this.diff),
      dir: -1, kind: this.chance(0.6) ? PULSE : CHATTER, period: 0, phase: 0, seed: Math.floor(this.rnd() * 1000),
    }
    v.period = v.kind === PULSE ? this.range(8, 12) : this.range(4.4, 6.2)
    v.phase = this.range(0, v.period)
    this.plan.vents.push(v)
    return v
  }

  /**
   * 死路的盡頭：一個小房間（裡面有打撈箱）；rubble 的話最裡面（d 是死路往哪邊走，0 = 直的）堆著崩下來的石頭，
   * 看得出來是塌掉的，不是還沒畫到
   */
  pocket(x: number, y: number, rubble: boolean, ice = false, d = 0): void {
    const r = this.range(7, 11)
    const x0 = d > 0 ? x - r : d < 0 ? x - r - 4 : x - r - 2
    const x1 = d > 0 ? x + r + 4 : d < 0 ? x + r : x + r + 2
    const y0 = Math.max(this.band.lo, y - ED - r * 0.4)
    const y1 = Math.min(this.band.hi, y + EU + r * 0.4)
    this.room({ x0, x1, y0, y1, r: Math.min(r * 0.8, (y1 - y0) / 2), rough: 0 })
    this.plan.caches.push({ x, y })
    if (rubble) {
      for (let k = 0; k < 3; k++) {
        const rr = this.range(2.5, 4.5)
        const bx = d === 0 ? x + this.range(-r, r) : x + d * (r + this.range(-3, 3))
        this.plan.blobs.push({ x: bx, y: y - ED + rr * 0.3 + k * this.range(1.5, 3.5), rx: rr * 1.3, ry: rr, ice })
      }
    }
  }

  /**
   * 往上的死路（盡頭在 (x, y)，井壁離中間 wall 公尺）：盡頭底下就是井，沒有地板可以放打撈箱（以前箱子浮在井的半空中）。
   * 井頂旁邊往岩石裡挖一個小凹室，箱子放在它的地板上（使用者挑的做法）。左右照雜湊、不用亂數：後面的路段才不會全部換位置
   */
  nook(x: number, y: number, wall: number): void {
    const { caches, seed } = this.plan
    const side = hash1(caches.length, seed + 6217) < 0.5 ? -1 : 1
    const w = x + side * wall
    const floor = Math.max(this.band.lo, y - NOOK_DOWN)
    this.room({
      x0: Math.min(w - side * NOOK_IN, w + side * NOOK_D), x1: Math.max(w - side * NOOK_IN, w + side * NOOK_D),
      y0: floor, y1: floor + NOOK_H, r: 3, rough: 0,
    })
    // 房間的角落會磨圓、井壁又有起伏，凹室口的地板常常缺一塊：從井壁裡面到外面鋪一塊扁扁的石頭，箱子才有平的地方放。
    // free：照這個位置放，settle.ts 不要移它（移走的話箱子就沒地方坐了）
    this.plan.blobs.push({ x: w + side * 4.5, y: floor - 2, rx: 7, ry: 2.2, ice: false, free: true })
    caches[caches.length - 1].nook = { x: w + side * NOOK_BOX, y: floor + 4 }
  }
}

/** 凹室：地板比死路的盡頭低幾公尺、裡面多高、多深，往井裡多挖幾公尺（跟井接起來），箱子離井壁多遠 */
const NOOK_DOWN = 4
const NOOK_H = 10
const NOOK_D = 9
const NOOK_IN = 4
const NOOK_BOX = 2.5

/** 路線的一段在 x 的高度（直的那段回傳中間） */
export function yOn(seg: Seg, x: number): number {
  const dx = seg.bx - seg.ax
  if (Math.abs(dx) < 1e-6) return (seg.ay + seg.by) / 2
  const t = Math.max(0, Math.min(1, (x - seg.ax) / dx))
  return seg.ay + (seg.by - seg.ay) * t
}

/** x 在不在這一段的左右範圍裡 */
const covers = (s: Seg, x: number): boolean => x >= Math.min(s.ax, s.bx) && x <= Math.max(s.ax, s.bx)

/** 碎屑：鏡頭在 wx 的時候在畫面上 (wx, wy) 附近，跟著海流飄 */
function floe(b: Builder, wx: number, wy: number, camY: number, flow: number, x0: number, x1: number): void {
  const hx = b.range(6, 14)
  const hy = b.range(4, 9)
  const lo = Math.min(x0, x1)
  const hi = Math.max(x0, x1)
  b.plan.floes.push({
    x: wx * FLOE_PAR, y: wy - camY * (1 - FLOE_PAR), hx, hy, seed: Math.floor(b.rnd() * 1000),
    vx: flow * b.range(0.6, 1.3) + b.range(-0.4, 0.4), x0: lo * FLOE_PAR - hx - 30, span: (hi - lo) * FLOE_PAR + 2 * hx + 60,
  })
}

/**
 * 以前冰洞裡 x0～x1 之間每隔一段（gap0～gap1 公尺）漂一塊浮冰，換成整片的冰牆（icewall.ts）以後拿掉了。
 * 亂數照樣用掉（一塊 6 個）：後面的水域、別的路段才不會全部換位置
 */
function skipFloes(b: Builder, x0: number, x1: number, gap0: number, gap1: number): void {
  for (let x = x0; x < x1; x += b.range(gap0, gap1)) for (let k = 0; k < 6; k++) b.rnd()
}

/**
 * 一座火山（山腳 floor、大小 s）：兩邊坡度不一樣，火山口寬窄不一樣；山腳最多 half 公尺寬。
 * 越大的火山一輪越長（噴得久、噴完也安靜得久：env.ts 的 quietOf）；大一點的山坡上常常有熔岩流，
 * 每座都冒濃煙，有的一直冒氣泡（脫氣）
 */
function volcano(b: Builder, x: number, floor: number, s: number, h: number, top: number, half = Infinity): Volcano {
  const halfL = Math.min(half, h / b.range(0.42, 0.85))
  const halfR = Math.min(half, h / b.range(0.42, 0.85))
  const flow = (hw: number): number => (s > 0.7 && b.chance(0.35 + 0.15 * s) ? hw * b.range(0.45, 0.95) : 0)
  const v: Volcano = {
    x, y: floor + h - 1.2 * Math.sqrt(s), floor, h, halfL, halfR,
    crater: b.range(1.6, 2.8) * Math.sqrt(s), s,
    period: b.range(10, 17) * (1 + 0.3 * Math.max(0, s - 1.5)), phase: 0, seed: Math.floor(b.rnd() * 1000),
    flowL: flow(halfL), flowR: flow(halfR), fume: b.range(0.35, 0.85), degas: b.chance(0.4) ? b.range(0.6, 1) : 0,
    clock: 0, quiet: 0, lag: 0, lagMax: 0, top,
  }
  v.clock = v.seed
  // 超級火山兩邊一定有熔岩流、一定冒氣泡
  if (s >= SUPER) {
    v.flowL = Math.max(v.flowL, halfL * b.range(0.7, 0.95))
    v.flowR = Math.max(v.flowR, halfR * b.range(0.7, 0.95))
    v.degas = Math.max(v.degas, 0.8)
  }
  // 一輪至少放得下「地震 + 噴很久 + 安靜的空檔」（大的火山噴得久、空檔也長；不然噴很久的那種會被壓短，長短都差不多）
  const big = Math.max(0, s - 1.5)
  v.period = Math.max(v.period, 1.35 * (QUIET_C0 + QUIET_S0 * Math.max(0, s - 1)) + 16 * (1 + 0.15 * big))
  v.phase = b.range(0, v.period)
  b.plan.volcanoes.push(v)
  return v
}

/**
 * 一群火山（plan.volcanoes 的第 i0 個以後）共用一個時鐘：一輪一樣長、一起開始，每一輪最後整群一起安靜 quiet 秒。
 * quiet 照整群多寬（加上最大那座的噴發柱、船身）算，全速（CROSS 公尺／秒，比全速慢一點留餘裕）穿得過去；
 * 一輪至少放得下噴完（連鎖爆發的話最晚那一座炸完）再安靜。連鎖：照離主火山多遠，每秒傳 CHAIN_V 公尺
 */
function cluster(b: Builder, i0: number): void {
  const vs = b.plan.volcanoes.slice(i0)
  if (vs.length < 2) return
  const main = vs.reduce((a, v) => (v.s > a.s ? v : a), vs[0])
  const x0 = Math.min(...vs.map((v) => v.x))
  const x1 = Math.max(...vs.map((v) => v.x))
  const plume = 2 * (1.6 + 0.42 * 20) * main.s ** 0.6
  const quiet = QUIET_C0 + QUIET_S0 * Math.max(0, main.s - 1) + (x1 - x0 + plume + 36) / CROSS
  const lagMax = Math.max(...vs.map((v) => Math.abs(v.x - main.x))) / CHAIN_V
  const period = Math.max(...vs.map((v) => v.period), 1.35 * quiet + 16 + lagMax)
  for (const v of vs) {
    v.clock = main.seed
    v.quiet = quiet
    v.period = period
    v.phase = main.phase
    v.lag = Math.abs(v.x - main.x) / CHAIN_V
    v.lagMax = lagMax
  }
}
/** 跟 env.ts 的 QUIET_C、QUIET_S 一樣（env.ts 會 import 這個檔案，不能反過來 import） */
const QUIET_C0 = 3.5
const QUIET_S0 = 1.8
/** 算火山群一起安靜多久的時候，假設潛水艇穿過去多快（全速約 21 m/s，留一點餘裕）；連鎖爆發傳多快 */
const CROSS = 17
const CHAIN_V = 22

// ── 橫的一格 ──────────────────────────────────────────────────────
interface Wander {
  kind?: SegKind
  /** 上下亂擺多少（公尺） */
  amp?: number
  /** 每一小段多長 */
  step?: [number, number]
  padX?: number
}

/**
 * 彎彎曲曲地開到 (x1, y1)：每 26～42 公尺轉一下，高度亂擺（但不會比 MAX_SLOPE 陡，最後一定接得上），
 * 不會有很長的一直線。回傳每一段
 */
function wander(b: Builder, x1: number, y1: number, pad: number, o: Wander = {}): Seg[] {
  const kind = o.kind ?? 'run'
  const amp = o.amp ?? 6
  const [s0, s1] = o.step ?? [26, 42]
  const padX = o.padX ?? 4
  const segs: Seg[] = []
  const D = Math.abs(x1 - b.x)
  const n = Math.max(1, Math.round(D / b.range(s0, s1)))
  const [lo, hi] = b.yr(pad)
  const xs = b.x
  for (let k = 1; k < n; k++) {
    const x = xs + ((x1 - xs) * k) / n + (b.range(-0.18, 0.18) * D) / n
    const done = Math.abs(x - b.x)
    const rem = Math.abs(x1 - x)
    let y = b.y + ((y1 - b.y) * done) / (done + rem) + b.range(-amp, amp)
    y = clamp(y, b.y - MAX_SLOPE * done, b.y + MAX_SLOPE * done)
    y = clamp(y, y1 - MAX_SLOPE * rem, y1 + MAX_SLOPE * rem)
    y = clamp(y, Math.min(lo, y1, b.y), Math.max(hi, y1, b.y))
    segs.push(b.go(x, y, kind, pad, padX))
  }
  segs.push(b.go(x1, y1, kind, pad, padX))
  return segs
}

/** segs 裡隨便挑 n 個地方做窄口（離兩端 10 公尺以上） */
function keyholes(b: Builder, segs: Seg[], n: number, ice = false): void {
  const ok = segs.filter((s) => Math.abs(s.bx - s.ax) >= 22)
  for (let k = 0; k < n && ok.length > 0; k++) {
    const s = ok[Math.floor(b.rnd() * ok.length)]
    const x = b.range(Math.min(s.ax, s.bx) + 10, Math.max(s.ax, s.bx) - 10)
    b.keyhole(s, x, ice)
  }
}

/**
 * 中間要一大段很高（padY = want）的地方（洞窟、熱泉的地板、冰層）：先決定那一段的高度 yc（照 at：0 這一格的底、1 頂）、
 * 前後要多長的斜坡才接得上（不會比 MAX_SLOPE 陡）；放不下就把 padY 變小
 */
function bigPlan(b: Builder, B: Pt, want: number, at: number): { pad: number; yc: number; lead: number; tail: number } {
  const L = Math.abs(B.x - b.x)
  let pad = want
  for (;;) {
    const [lo, hi] = b.yr(pad)
    if (hi >= lo) {
      const yc = lo + (hi - lo) * at
      const lead = Math.max(b.range(14, 22), Math.abs(yc - b.y) / (MAX_SLOPE * 0.9))
      const tail = Math.max(b.range(14, 22), Math.abs(yc - B.y) / (MAX_SLOPE * 0.9))
      if (L - lead - tail >= 40 || pad <= 3) return { pad, yc, lead, tail }
    }
    pad -= 1
  }
}

type ActH = (b: Builder, B: Pt) => void

// 洞穴：彎彎曲曲、很多窄口
function tunnel(b: Builder, B: Pt): void {
  const segs = wander(b, B.x, B.y, b.range(3, 6), { amp: 7 })
  for (const s of segs) b.decorate(s)
  keyholes(b, segs, b.chance(0.7) ? 1 + (b.chance(0.4) ? 1 : 0) : 0)
}

// 很窄的通道：上下只比潛水艇（加上俯仰）多一點點，還彎來彎去
function squeeze(b: Builder, B: Pt): void {
  const L = Math.abs(B.x - b.x)
  const x1 = b.ahead(L * b.range(0.15, 0.3))
  const x2 = x1 + b.d * Math.min(L * 0.55, b.range(45, 85))
  const [lo, hi] = b.yr(1.5)
  const r1 = MAX_SLOPE * Math.abs(x1 - b.x)
  const y1 = clamp(b.y + b.range(-6, 6), Math.max(lo, b.y - r1), Math.min(hi, b.y + r1))
  const a = wander(b, x1, y1, 3.5)
  const r2 = MAX_SLOPE * Math.abs(B.x - x2) * 0.8
  const y2 = clamp(clamp(y1 + b.range(-8, 8), B.y - r2, B.y + r2), lo, hi)
  const s = wander(b, x2, y2, b.range(0.7, 1.3), { kind: 'squeeze', amp: 2.5, step: [16, 28], padX: 2 })
  // 窄縫裡再一兩個窄口（岩壁的起伏剛好往外鼓的話，整段也還是很窄）
  keyholes(b, s, 1 + (b.chance(0.5) ? 1 : 0))
  const c = wander(b, B.x, B.y, 3.5)
  b.zone([...a, ...s, ...c], { fog: 0.06 })
  for (const g of c) b.decorate(g)
}

// 蛇行：很窄的通道一上一下
function slalom(b: Builder, B: Pt): void {
  const L = Math.abs(B.x - b.x)
  const x1 = b.ahead(L * b.range(0.12, 0.25))
  const [lo, hi] = b.yr(1.6)
  const r1 = MAX_SLOPE * Math.abs(x1 - b.x)
  const mid = clamp(clamp(b.y, lo + 6, hi - 6), b.y - r1, b.y + r1)
  const segs: Seg[] = [...wander(b, x1, mid, 3)]
  const n = 3 + Math.floor(b.rnd() * 2)
  const each = Math.min(28, (Math.abs(B.x - b.x) - 30) / n)
  for (let k = 0; k < n && each > 14; k++) {
    const dy = (k % 2 === 0 ? 1 : -1) * b.range(4, 6)
    const rem = MAX_SLOPE * (Math.abs(B.x - b.x) - each)
    const y = clamp(clamp(mid + dy, lo, hi), B.y - rem, B.y + rem)
    segs.push(b.go(b.ahead(each), y, 'squeeze', b.range(1.1, 1.6), 2))
  }
  segs.push(...wander(b, B.x, B.y, 3))
  b.zone(segs, { fog: 0.05 })
}

/** 洞窟一段（前後斜坡接上）：回傳中間那段（兩三小段，稍微起伏）、全部 */
function cavernRun(b: Builder, B: Pt, want: number, at: number, kind: SegKind, padX = 6): { mid: Seg[]; all: Seg[] } {
  const p = bigPlan(b, B, want, at)
  const all = wander(b, b.ahead(p.lead), p.yc, 4, { step: [p.lead + 1, p.lead + 2] })
  const xEnd = B.x - b.d * p.tail
  const mid: Seg[] = []
  const n = Math.max(1, Math.round(Math.abs(xEnd - b.x) / b.range(40, 70)))
  const [lo, hi] = b.yr(p.pad)
  const x0 = b.x
  for (let k = 1; k <= n; k++) {
    const y = k === n ? p.yc : clamp(p.yc + b.range(-3, 3), lo, hi)
    mid.push(b.go(x0 + ((xEnd - x0) * k) / n, y, kind, p.pad, padX))
  }
  all.push(...mid)
  all.push(...wander(b, B.x, B.y, 4, { step: [p.tail + 1, p.tail + 2] }))
  return { mid, all }
}

/** 洞窟裡的柱子：從地板到天花板一根，中間被核心挖出一個洞（拱門） */
function pillars(b: Builder, mid: Seg[], n: number): void {
  for (let k = 0; k < n; k++) {
    const s = mid[Math.floor(b.rnd() * mid.length)]
    if (Math.abs(s.bx - s.ax) < 30) continue
    const x = b.range(Math.min(s.ax, s.bx) + 12, Math.max(s.ax, s.bx) - 12)
    const yc = (b.ceil(s, x) + b.floor(s, x)) / 2
    b.plan.blobs.push({ x, y: yc, rx: b.range(3, 6), ry: (b.ceil(s, x) - b.floor(s, x)) / 2 + 4, ice: false })
  }
}

// 有魚群的洞窟（很高，中間有柱子）
function grotto(b: Builder, B: Pt): void {
  const { mid, all } = cavernRun(b, B, b.range(10, 16), b.range(0.3, 0.7), 'cavern')
  for (const s of mid) b.decorate(s, 14)
  pillars(b, mid, 1 + Math.floor(b.rnd() * 2))
  b.zone(all, { fog: 0.03 })
}

/** 熱泉沿著 segs 的地板擺（間隔不規則：有時候擠在一起、有時候隔很遠），一串一串（2～6 個）連著噴 */
function ventFloor(b: Builder, segs: Seg[], gap: [number, number], s0: number, s1: number): void {
  const xs = Math.min(...segs.map((s) => Math.min(s.ax, s.bx)))
  const xe = Math.max(...segs.map((s) => Math.max(s.ax, s.bx)))
  const pts: [number, number, number][] = []
  for (let x = xs + b.range(4, 14); x < xe - 6; x += b.chance(0.4) ? b.range(5, 10) : b.range(gap[0], gap[1])) {
    const s = segs.find((g) => covers(g, x))
    if (!s || Math.abs(s.by - s.ay) > Math.abs(s.bx - s.ax) * 0.6) continue
    pts.push([x, b.floor(s, x) + b.range(-0.5, 0.5), s.padY - 1.5])
  }
  if (b.d < 0) pts.reverse()
  for (let k = 0; k < pts.length;) {
    const n = Math.min(pts.length - k, 2 + Math.floor(b.rnd() * 5))
    b.chain(pts.slice(k, k + n), s0, s1)
    k += n
  }
}

// 地熱：很寬的一段，地板上一整排熱泉
function ventBelt(b: Builder, B: Pt): void {
  const { mid, all } = cavernRun(b, B, b.range(7, 11), b.range(0.35, 0.65), 'cavern')
  ventFloor(b, mid, [12 - 4 * b.diff, 26 - 8 * b.diff], 0.3, 1.1)
  for (const s of mid) b.decorate(s, 14)
  b.zone(all, { fog: b.range(0.1, 0.22), style: STYLE.CRUST })
}

// 地熱的窄通道：彎彎曲曲，地板一直有裂縫、小煙囪往上噴（噴發柱穿過路線）
function ventPipe(b: Builder, B: Pt): void {
  const segs = wander(b, B.x, B.y, b.range(4, 6), { amp: 6 })
  ventFloor(b, segs, [14, 30], 0.2, 0.8)
  for (const s of segs) b.decorate(s, 12)
  keyholes(b, segs, b.chance(0.5) ? 1 : 0)
  b.zone(segs, { fog: b.range(0.08, 0.16), style: STYLE.CRUST })
}

/**
 * 火山群：路線從一群火山上面經過，下面是盆地。主火山的大小先決定（普通的、大的；下面那一層沒用到的話盆地挖到那一層，
 * 是超級火山），盆地的深度、路線的高度照大小調；旁邊再長一到三座寄生火山（各噴各的）。整片是濃濃的火山煙霧
 */
function volcanoCave(b: Builder, B: Pt, deep: boolean, sup: boolean): void {
  const r = b.rnd()
  const big = deep || sup
  let s = big ? b.range(3.6, 4.4) : r < 0.25 ? b.range(1.0, 1.4) : b.range(1.5, 2.4)
  const hk = big ? 7 : 6.5
  let h = hk * s + b.range(0, big ? 4 : 2)
  // 超級火山要很深的盆地：山填滿盆地多一點
  const fill = big ? b.range(0.85, 0.95) : b.range(0.65, 0.9)
  const top = b.range(4, 7)
  // 路線的高度：盆地的底在這一格的底上面 3 公尺，火山口在核心下面 3 公尺以上
  const [lo, hi] = b.yr(top)
  const want = b.band.lo + 3 + h / fill + ED + 3
  const at = hi > lo ? clamp((want - lo) / (hi - lo) + b.range(0, 0.15), 0, 1) : 1
  const p = bigPlan(b, B, top, at)
  const all = wander(b, b.ahead(p.lead), p.yc, 4, { step: [p.lead + 1, p.lead + 2] })
  const xEnd = B.x - b.d * p.tail
  const seg = b.go(xEnd, p.yc + b.range(-2, 2), 'cavern', p.pad, 6)
  all.push(seg)
  const len = Math.abs(xEnd - seg.ax)
  const xm = (seg.ax + seg.bx) / 2 + b.range(-0.12, 0.12) * len
  // 盆地：路線（核心的底）下面到這一格的底
  const yr = Math.min(seg.ay, seg.by)
  const floor = Math.max(b.band.lo + 3, yr - ED - 3 - h / fill)
  const room = (yr - ED - 3 - floor) * 0.95
  h = Math.min(h, room)
  s = clamp((h - 1) / hk, 0.8, s)
  const half = len / 2 - 4
  b.room({ x0: xm - half, x1: xm + half, y0: floor, y1: yr, r: 10, rough: 0 })
  const i0 = b.plan.volcanoes.length
  volcano(b, xm, floor + 1, s, Math.max(5, h), b.band.hi, half - 3)
  // 寄生火山：兩、三座，左右輪流擺在主火山的山腳、山坡上（各噴各的，有的很小一直冒煙）
  const n = 2 + Math.floor(b.rnd() * 2)
  let side = b.chance(0.5) ? -1 : 1
  for (let k = 0; k < n && half > 16; k++, side = -side) {
    const xs = xm + side * b.range(0.35, 0.85) * half
    const ss = s * b.range(0.22, 0.5)
    const hs = Math.min(6.5 * ss + 1, room * 0.8)
    if (hs < 3) continue
    volcano(b, xs, floor + 1, Math.max(0.3, ss), hs, b.band.hi, half * 0.35)
  }
  cluster(b, i0)
  b.decorate(seg, 12)
  all.push(...wander(b, B.x, B.y, 4, { step: [p.tail + 1, p.tail + 2] }))
  b.zone(all, { fog: 0.08, smoke: big ? b.range(0.25, 0.4) : b.range(0.15, 0.3), style: STYLE.VOLCANIC }, 8).y0 = floor - 4
}

// 冰層下面的通道：天花板是冰、冰脊垂下來（有的垂到只剩窄縫）、冰柱尖端往下流冷鹵水、前景的冰牆擋住視線（icewall.ts）；越冷螺旋槳越快結冰
function iceRun(b: Builder, B: Pt): void {
  const { mid, all } = cavernRun(b, B, b.range(3.5, 5.5), b.range(0.7, 1), 'ice', 4)
  const top = Math.min(...mid.map((s) => Math.min(b.ceil(s, s.ax), b.ceil(s, s.bx))))
  const xs = Math.min(...mid.map((s) => Math.min(s.ax, s.bx)))
  const xe = Math.max(...mid.map((s) => Math.max(s.ax, s.bx)))
  const at = (x: number): Seg => mid.find((g) => covers(g, x)) ?? mid[0]
  // 冰脊：從冰層往下垂；有的垂到核心（只剩剛好過得去的縫）
  for (let x = xs + b.range(8, 16); x < xe - 10; x += b.range(14, 30)) {
    const s = at(x)
    const curtain = b.chance(0.3 + 0.25 * b.diff)
    const ry = (curtain ? s.padY + 1.2 : Math.min(s.padY + 1, b.range(3, 6))) + 3
    b.plan.blobs.push({ x, y: b.ceil(s, x) + 3, rx: curtain ? b.range(5, 9) : b.range(6, 12), ry, ice: true })
    if (b.chance(0.65)) {
      const xi = x + b.range(6, 11)
      const c = b.ceil(at(xi), xi)
      b.plan.spikes.push({ x: xi, base: c + 4, tip: c - Math.min(at(xi).padY + 1, b.range(2, 5)), w: b.range(1.2, 2.2), bend: 0, ice: true })
    }
  }
  // 冷泉：1～3 根冰柱，尖端停在通道上面一點，冷鹵水往下流過路線
  const nb = 1 + (b.chance(0.35 + 0.4 * b.diff) ? 1 : 0) + (b.chance(0.2) ? 1 : 0)
  for (let k = 0; k < nb; k++) {
    const x = xs + (xe - xs) * b.range(k / nb + 0.05, (k + 1) / nb - 0.05)
    const s = at(x)
    const c = b.ceil(s, x)
    b.brine(x, c + 4, c - b.range(1, Math.max(1.2, s.padY - 0.5)))
  }
  const flow = b.range(-0.9, 0.9)
  skipFloes(b, xs + b.range(10, 30), xe + 10, 28, 60)
  const z = b.zone(mid, { fog: 0.04, ice: 1, top, cold: (0.35 + 0.5 * b.diff) * b.range(0.8, 1.3), fx: flow, gust: 0.3 }, 8)
  z.y1 = top + 8
  b.zone(all, { style: STYLE.ICE })
}

/**
 * 濁水區有強海流的比例（一整片濁水一起決定，Builder.murkStrong）。以前每一片濁水都有很強的海流（96%），
 * 濁水、海流老是一起出現；沒抽中的只剩緩緩的水流（乘 MURK_CALM：泥沙還是看得到在飄）
 */
const MURK_STRONG = 0.3
const MURK_CALM = 0.15

// 混濁的水：泥沙揚起來，看不遠（要靠聲納）；有的海流很強（MURK_STRONG）、有時候一大團濁流沖過來；彎彎曲曲的
function murk(b: Builder, B: Pt): void {
  const x0 = b.x
  const y0 = b.y
  const segs = wander(b, B.x, B.y, b.range(3.5, 6.5), { amp: 9, step: [30, 50] })
  const r = b.rnd() + 0.3 * b.diff
  const fog = r < 0.35 ? b.range(0.45, 0.65) : r < 0.8 ? b.range(0.7, 0.95) : b.range(1.05, 1.3)
  // 海流順著或逆著往前的方向；接著上一段濁水的話通常跟它同一個方向
  const cont = Math.hypot(x0 - b.flowEnd.x, y0 - b.flowEnd.y) < 1 && b.chance(0.8)
  const sign = cont ? Math.sign(b.flow) : b.chance(0.55) ? -b.d : b.d
  const fx = sign * b.range(2.5, 6) * (0.8 + 0.4 * b.diff) * (b.murkStrong(x0, y0, B.x, B.y) ? 1 : MURK_CALM)
  b.flow = fx
  b.flowEnd = { x: B.x, y: B.y }
  b.zone(segs, {
    fog, fx, fy: b.range(-0.6, 0.6), gust: b.range(0.4, 0.9), surge: b.chance(0.45 + 0.4 * b.diff) ? b.range(16, 30) : 0, style: STYLE.SILT,
  }, 8)
  // 漂來漂去的泥沙、碎屑（擋住視線）
  const lo = Math.min(x0, B.x)
  const hi = Math.max(x0, B.x)
  for (let wx = lo + b.range(10, 40); wx < hi; wx += b.range(30, 60)) {
    const s = segs.find((g) => covers(g, wx)) ?? segs[0]
    floe(b, wx, yOn(s, wx) + b.range(-4, 10), yOn(s, wx) + 3, fx, lo, hi)
  }
  // 一團一團很濃的泥沙（靠著岩壁）
  for (let k = 0; k < 1 + Math.floor(b.rnd() * 2); k++) {
    const s = segs[Math.floor(b.rnd() * segs.length)]
    const x = b.range(Math.min(s.ax, s.bx), Math.max(s.ax, s.bx))
    b.plan.veils.push({ x, y: b.chance(0.5) ? b.ceil(s, x) - 2 : b.floor(s, x) + 2, rx: b.range(8, 16), ry: b.range(5, 9), d: b.range(0.6, 1.1) })
  }
  for (const s of segs) if (b.chance(0.5)) b.decorate(s, 14)
  keyholes(b, segs, b.chance(0.35) ? 1 : 0)
}

/** 每個環境的橫的一格有哪些做法（權重） */
const ACTS_H: Record<Biome, [string, number][]> = {
  cave: [['tunnel', 3], ['squeeze', 2], ['slalom', 1.6], ['grotto', 1.4]],
  vent: [['ventbelt', 3], ['ventpipe', 2]],
  volcano: [['volcano', 1]],
  ice: [['ice', 1]],
  murk: [['murk', 1]],
}

const H_FN: Record<string, ActH> = {
  tunnel, squeeze, slalom, grotto, ventbelt: ventBelt, ventpipe: ventPipe, ice: iceRun, murk,
}

// ── 直的一格：豎井、之字形、斜井 ──────────────────────────────────
/** sign，但 0 是 0 */
const sgn = (v: number): number => (v > 0.5 ? 1 : v < -0.5 ? -1 : 0)

/**
 * 從現在的點 A 到上一層（或下一層）的點 B：
 *   - shaft 豎井：先橫著到井的位置，直直上去（下去），再橫著到 B
 *   - zigzag 之字形：很陡的斜坡左右來回三、四次
 *   - ramp 斜井：一條很陡的斜的通道
 *   - mode 'straight'：井一定在 A 的正上方（下方）（轉角直直往前有假路）；'hidden' 再加上很窄（隱藏通道）
 * banA、banB：A、B 往哪邊已經有別的路（-1 左、1 右）：井不能往那邊斜（不然兩條路疊在一起）。
 * 照環境加東西：地熱、火山的井底有熱泉往上沖；冰層的牆上有冰、上面有冷泉往下流；濁水很濁、有往上或往下的水流；
 * 洞穴的井裡有窄口。回傳用了哪一種、從 A、B 出去往哪邊斜
 */
function vertical(b: Builder, B: Pt, biome: Biome, mode: 'any' | 'straight' | 'hidden' | 'shaft', banA: number[], banB: number[]):
  { act: string; leanA: number; leanB: number } {
  const A = { x: b.x, y: b.y }
  const dx = B.x - A.x
  const okA = (x: number): boolean => !banA.includes(sgn(x - A.x))
  const okB = (x: number): boolean => !banB.includes(sgn(x - B.x))
  let act = mode === 'any' ? b.pick<string>([['shaft', 4], ['zigzag', 3.5], ['ramp', Math.abs(dx) >= 22 && okA(B.x) && okB(A.x) ? 2.5 : 0]]) : mode
  const segs: Seg[] = []
  const ice = biome === 'ice'
  // 之字形：第一個轉角、最後一個轉角不能往不行的那邊
  const n = 3 + Math.floor(b.rnd() * 2)
  const xm = (A.x + B.x) / 2
  const amp = b.range(11, 19)
  let s0 = b.chance(0.5) ? 1 : -1
  const zx = (k: number, s: number): number => xm + (k % 2 ? s : -s) * amp
  if (act === 'zigzag') {
    if (!(okA(zx(1, s0)) && okB(zx(n - 1, s0)))) s0 = -s0
    if (!(okA(zx(1, s0)) && okB(zx(n - 1, s0)))) act = 'shaft'
  }
  if (act === 'shaft' || act === 'straight' || act === 'hidden') {
    let xs = A.x
    if (act === 'shaft') {
      // 井的位置：A、B 中間，往兩邊都可以的地方
      xs = A.x + dx * b.range(0.2, 0.8)
      if (!okA(xs) || !okB(xs)) xs = okB(A.x) ? A.x : B.x
      if (!okA(xs)) xs = A.x
    }
    // 離 B 不到 1 公尺的話井就在 B 的正上方（正下方）：最後一段接到 B 的時候，井才不會變成斜的
    if (act === 'shaft' && Math.abs(B.x - xs) < 1) xs = B.x
    // 隱藏的井很窄（左右只多 1.2～1.8 公尺）；普通的井 2 公尺以上，一看就知道哪一口是藏起來的
    const padX = act === 'hidden' ? b.range(1.2, 1.8) : b.range(2, 3.4)
    if (xs !== A.x) segs.push(b.go(xs, A.y, 'run', b.range(3, 4.5)))
    segs.push(b.go(xs, B.y, 'shaft', act === 'hidden' ? b.range(1.5, 2.5) : b.range(2, 3.5), padX))
    if (B.x !== xs) segs.push(b.go(B.x, B.y, 'run', b.range(3, 4.5)))
    // 井裡的窄口
    const nk = act === 'hidden' ? 0 : biome === 'cave' ? 1 + (b.chance(0.4) ? 1 : 0) : b.chance(0.35) ? 1 : 0
    for (let k = 0; k < nk; k++) b.wallKey(xs, A.y + (B.y - A.y) * b.range(0.3, 0.7), padX, ice)
  } else if (act === 'zigzag') {
    const pad = b.range(2.5, 3.8)
    for (let k = 1; k < n; k++) segs.push(b.go(zx(k, s0), A.y + ((B.y - A.y) * k) / n, 'run', pad, b.range(2, 3)))
    segs.push(b.go(B.x, B.y, 'run', pad, b.range(2, 3)))
  } else {
    segs.push(b.go(B.x, B.y, 'run', b.range(2.5, 4), b.range(2, 3)))
  }
  const leanA = sgn(segs[0].bx - A.x)
  const leanB = sgn(segs[segs.length - 1].ax - B.x)
  // 照環境加東西
  const lower = A.y < B.y ? A : B
  const upper = A.y < B.y ? B : A
  const xs0 = Math.min(...segs.map((s) => Math.min(s.ax, s.bx)))
  const xs1 = Math.max(...segs.map((s) => Math.max(s.ax, s.bx)))
  if (biome === 'vent' || biome === 'volcano') {
    // 井底（下面那個點的地板）有熱泉往上沖。往上開的話噴得很高，把潛水艇一路往上推（推到天花板）；
    // 往下開的話只噴井底一小段：在上面等它停，趁空檔衝下去（噴滿整口井的話永遠下不去）
    const sh = segs.find((s) => s.ax === s.bx)
    const xv = sh ? sh.ax : lower.x
    const pts: [number, number, number][] = []
    const nv = 1 + Math.floor(b.rnd() * 3)
    for (let k = 0; k < nv; k++) pts.push([xv + b.range(-12, 12), lower.y - ED - 3.2, 1.5])
    pts.sort((p, q) => p[0] - q[0])
    // 三個的話中間那個靠向一邊（隨便擺偶爾會剛好等距，看起來像排好的）
    if (pts.length === 3) pts[1][0] = pts[0][0] + (pts[2][0] - pts[0][0]) * (b.chance(0.5) ? b.range(0.2, 0.36) : b.range(0.64, 0.8))
    const up = B.y > A.y
    for (const v of b.chain(pts, 0.6, 1.1)) v.h = up ? Math.max(v.h, (upper.y - lower.y) * b.range(0.6, 0.95)) : Math.min(v.h, b.range(10, 16))
    b.zone(segs, { fog: 0.12, smoke: biome === 'volcano' ? b.range(0.12, 0.25) : 0, style: biome === 'vent' ? STYLE.CRUST : STYLE.VOLCANIC })
  } else if (ice) {
    // 上面那個點的天花板垂下冷泉
    b.brine(upper.x + b.range(-8, 8), upper.y + EU + 3.2 + 4, upper.y + EU + 3.2 - b.range(1, 2))
    b.zone(segs, { cold: b.range(0.3, 0.6), fog: 0.05, style: STYLE.ICE })
  } else if (biome === 'murk') {
    const calm = b.murkStrong(A.x, A.y, B.x, B.y) ? 1 : MURK_CALM
    b.zone(segs, { fog: b.range(0.5, 0.9), fy: (b.chance(0.5) ? 1 : -1) * b.range(1.8, 4) * calm, gust: 0.6, style: STYLE.SILT })
    floe(b, (xs0 + xs1) / 2, (A.y + B.y) / 2, (A.y + B.y) / 2, b.range(-0.5, 0.5), xs0, xs1)
  }
  return { act, leanA, leanB }
}

// ── 超大的洞窟 ──────────────────────────────────────────────────
/**
 * 大廳左右切成幾截，每一截的地板、天花板不一樣高（最多往裡縮 HALL_IN 成）：看起來是好幾個大洞窟連在一起，
 * 不是一個長方形。flat：地板要平的（中間要放火山）
 */
const HALL_IN = 0.28
function hallSlabs(b: Builder, box: Box, flat: boolean): Box[] {
  const { x0, x1, y0, y1 } = box
  const n = Math.max(1, Math.round((x1 - x0) / b.range(110, 170)))
  const H = y1 - y0
  const out: Box[] = []
  for (let k = 0; k < n; k++) {
    const u = (x1 - x0) / n
    out.push({
      // 兩截疊 48 公尺：圓角接起來才不會夾出一道窄縫
      x0: k > 0 ? x0 + u * k - 24 : x0, x1: k < n - 1 ? x0 + u * (k + 1) + 24 : x1,
      y0: y0 + (flat ? 0 : H * b.range(0, HALL_IN)), y1: y1 - H * b.range(0, HALL_IN),
    })
  }
  // 至少有一截到頂、一截到底：整個洞窟還是這麼高
  out[Math.floor(b.rnd() * n)].y1 = y1
  out[Math.floor(b.rnd() * n)].y0 = y0
  return out
}

/** 點 (x, y) 離折線 pts（路線）多遠 */
function lineDist(pts: readonly Pt[], x: number, y: number): number {
  let best = Infinity
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]
    const ex = pts[k].x - a.x
    const ey = pts[k].y - a.y
    const t = clamp(((x - a.x) * ex + (y - a.y) * ey) / (ex * ex + ey * ey || 1), 0, 1)
    best = Math.min(best, Math.hypot(x - a.x - ex * t, y - a.y - ey * t))
  }
  return best
}

/**
 * 寬的大廳：佔好幾格（兩到五格寬，兩、三層高：兩百到六百多公尺寬，一、兩百公尺高），牆在聲納範圍外面；
 * 從一個角落進來、另一邊的角落出去。天花板垂下很大的鐘乳石、地板長出石筍、中間浮著岩塊（都離路線遠一點）。
 * 照環境：火山的話地板上一座很大的火山（路線從上面飛過），地熱、洞穴的話一片很高的間歇泉，冰層的話上面是冰、前面一整片冰牆，
 * 濁水的話很濁、濁流、有的海流很強（MURK_STRONG）。
 * many = false：新手關的（一整個長方形；亂數用法跟以前一樣，新手關的地形不會變）
 */
function vast(b: Builder, B: Pt, box: Box, biome: Biome, many: boolean): void {
  const { x0, x1, y0: yb, y1: yt } = box
  const A = { x: b.x, y: b.y }
  const len = x1 - x0
  const big = biome === 'volcano'
  const slabs = many ? hallSlabs(b, box, big) : [box]
  for (const s of slabs) b.room({ ...s, r: Math.min(34, (s.y1 - s.y0) / 2), rough: 8 })
  /** x 那裡的地板、天花板 */
  const floorAt = (x: number): number => Math.min(...slabs.filter((s) => x >= s.x0 && x <= s.x1).map((s) => s.y0))
  const ceilAt = (x: number): number => Math.max(...slabs.filter((s) => x >= s.x0 && x <= s.x1).map((s) => s.y1))
  b.band = { lo: yb, hi: yt }
  const xv = x0 + len * b.range(0.35, 0.65)
  let s = 0
  let h = 0
  // 只有兩格寬的話山腳不能佔滿整個地板
  const half = len < 300 ? len / 2 - 25 : Infinity
  if (big) {
    // 超級火山：一百多公尺寬、四、五十公尺高，噴發柱沖到天花板
    s = b.range(4.4, 5.4) * (len < 300 ? 0.8 : 1)
    h = 9 * s
  }
  const lo = yb + ED + 14
  const hi = yt - EU - 14
  // 中間經過的點：有大火山的話從火山上面飛過（噴發的時候會被沖到）
  const ym = big ? clamp(yb + h + ED + b.range(14, 30), lo, hi) : b.range(lo, hi)
  const mid = b.go(xv + b.range(-20, 20), ym, 'vast', 3, 4)
  const ex = b.go(B.x, B.y, 'vast', 3, 4)
  const routeY = (x: number): number => yOn(covers(mid, x) ? mid : ex, x)
  if (big) {
    const v = volcano(b, xv, yb + 2, s, h, ceilAt(xv), half)
    // 洞窟的地板上一群小火山（離超級火山的山腳遠一點，各噴各的）：噴發柱碰不到路線（PLUME_H 55 × 大小 × 最多 1.12），
    // 不然很寬的洞窟裡一直有東西在噴，沒有空檔過去
    for (let x = x0 + b.range(30, 50); x < x1 - 30; x += b.range(45, 80)) {
      if (x > xv - v.halfL - 12 && x < xv + v.halfR + 12) continue
      let ss = b.range(0.6, 1.6)
      const hs = Math.min(6.5 * ss + 1, routeY(x) - ED - 6 - yb)
      ss = Math.min(ss, (routeY(x) - ED - 6 - (yb + 2 + hs)) / (55 * 1.15))
      if (hs > 4 && ss >= 0.4) volcano(b, x, yb + 2, ss, hs, ceilAt(x), 40)
    }
  } else if (biome === 'vent' || biome === 'cave') {
    // 地板上一片熱泉：噴得很高，但路線（一定過得去的那條）在噴發柱上面 3 公尺以上；想抄近路貼著地板開的話會被沖到
    const n = biome === 'vent' ? 9 : 4
    for (let k = 0, x = x0 + b.range(40, 80); k < n && x < x1 - 40; k++, x += b.chance(0.35) ? b.range(8, 16) : b.range(25, 70)) {
      const v = b.vent(x, floorAt(x) + 3, 3, b.range(0.4, 1.1))
      v.h = Math.min(v.h * 1.5, routeY(x) - ED - 3 - v.y)
      if (v.h < 12) b.plan.vents.pop()
    }
  }
  // 鐘乳石、石筍：離路線 16 公尺以上
  for (let x = x0 + b.range(30, 60); x < x1 - 30; x += b.range(40, 80)) {
    const ry = routeY(x)
    if (big && Math.abs(x - xv) < h / 0.42 + 10) continue
    const top = ceilAt(x)
    if (top - (ry + EU + 16) > 12 && b.chance(0.65)) {
      b.plan.spikes.push({
        x, base: top + 8, tip: Math.max(ry + EU + 16, top - b.range(25, 70)), w: b.range(6, 13), bend: b.range(-6, 6), ice: biome === 'ice',
      })
    }
    const bot = floorAt(x)
    if (ry - ED - 16 - bot > 12 && b.chance(0.6)) {
      b.plan.spikes.push({ x: x + b.range(-15, 15), base: bot - 8, tip: Math.min(ry - ED - 16, bot + b.range(20, 60)), w: b.range(7, 14), bend: b.range(-6, 6), ice: false })
    }
  }
  // 浮著的岩塊
  for (let k = 0; k < 4; k++) {
    const x = x0 + len * b.range(0.12, 0.88)
    const ry = routeY(x)
    const rx = b.range(8, 18)
    const rr = b.range(5, 10)
    const y = b.chance(0.5) ? ry + EU + 16 + rr + b.range(0, 30) : ry - ED - 16 - rr - b.range(0, 30)
    if (y - rr > floorAt(x) + 10 && y + rr < ceilAt(x) - 10) b.plan.blobs.push({ x, y, rx, ry: rr, ice: false, free: true })
  }
  const fx = b.range(-3, 3)
  // 濁水的超大洞窟：強的話海流加倍，不然跟緩緩的濁水一樣小
  const murkK = biome === 'ice' ? ICE_CALM : biome !== 'murk' ? 1 : b.murkStrong(A.x, A.y, B.x, B.y) ? 2 : MURK_CALM * 2
  const z = b.zone([mid, ex], {
    fog: biome === 'murk' ? b.range(0.45, 0.7) : 0.03, smoke: big ? b.range(0.12, 0.2) : 0, fx: fx * murkK, fy: b.range(-0.4, 0.4), gust: b.range(0.6, 1.0),
    surge: biome === 'murk' ? b.range(20, 32) : 0, cold: biome === 'ice' ? 0.25 : 0,
  }, 0)
  z.x0 = x0
  z.x1 = x1
  z.y0 = yb
  z.y1 = yt
  if (biome === 'ice') {
    // 天花板是冰
    const zi = b.zone([mid], { ice: 1, top: yt - 30, cold: 0.3, fog: 0.04, style: STYLE.ICE }, 0)
    zi.x0 = x0
    zi.x1 = x1
    zi.y0 = yt - 40
    zi.y1 = yt + 8
    skipFloes(b, x0 + b.range(20, 50), x1, 40, 80)
  }
}

/** 井底、高洞底下的火山多大：不到超級火山（噴發柱兩百公尺以內），不然整口井都是噴發柱，下不去 */
const DEEP_VOLC = [2.2, 3.1] as const
/** 牆的大範圍凹凸（公尺）：比大廳的大，不然一截一截疊起來的牆看起來像方塊 */
const ABYSS_ROUGH = 18
/** 路線每一截往旁邊最多偏幾公尺：井很寬也不用左右跑好幾百公尺 */
const ABYSS_SWAY = 85
/** 大平台、垂下來的石頭、噴發柱離路線至少幾公尺 */
const ABYSS_GAP = 30
/** 平台轉角上的路標一圈多大：牆的凹凸很大，圈要大一點才照得到真的岩壁 */
const LEDGE_LUME = 13
/** 離路線這麼近（公尺）的轉角才放路標：畫面上看得到 */
const LEDGE_SEEN = 48

/** 高洞從上面往下數、一截一截的範圍（cut[k] 是第 k 截的頂）。doors：出入口在哪一截、x 在哪裡 */
function abyssSlabs(b: Builder, { x0, x1 }: Box, cut: readonly number[], doors: readonly [number, number][]): Box[] {
  const n = cut.length - 1
  const W = x1 - x0
  const out: Box[] = []
  let side = b.chance(0.5) ? -1 : 1
  for (let k = 0; k < n; k++) {
    const far = W * b.range(0.2, 0.42)
    const near = W * b.range(0, 0.1)
    let l = side < 0 ? far : near
    let r = side < 0 ? near : far
    if (b.chance(0.8)) side = -side
    // 出入口那一邊的牆不能縮進來，不然出入口變成一條長長的隧道
    for (const [at, x] of doors) {
      if (at !== k) continue
      if (x < (x0 + x1) / 2) l = 0
      else r = 0
    }
    // 上下兩截疊 52 公尺：圓角接起來才不會夾出一道窄縫
    out.push({ x0: x0 + l, x1: x1 - r, y0: cut[k + 1] - (k < n - 1 ? 26 : 0), y1: cut[k] + (k > 0 ? 26 : 0) })
  }
  return out
}

/** 高洞、井裡的佈置（abyss 用）：平台上的熱泉、石筍，頭上的鐘乳石，轉角的路標。每一樣都離路線 pts 夠遠 */
class Shaft {
  private readonly b: Builder
  private readonly pts: readonly Pt[]
  /** 冰洞：垂下來的是冰柱 */
  private readonly ice: boolean

  constructor(b: Builder, pts: readonly Pt[], ice: boolean) {
    this.b = b
    this.pts = pts
    this.ice = ice
  }

  /** 從 (x, ya) 到 (x, yc) 這一條離路線夠遠（船身、岩壁的起伏都算進去） */
  free(x: number, ya: number, yc: number, gap = ABYSS_GAP): boolean {
    const m = Math.max(1, Math.ceil(Math.abs(yc - ya) / 12))
    for (let k = 0; k <= m; k++) if (lineDist(this.pts, x, ya + ((yc - ya) * k) / m) < gap) return false
    return true
  }

  /** 從 base 長出來的尖石（d：1 往下垂、-1 往上長），離路線太近就短一點 */
  private spike(x: number, base: number, d: number, len: number, w: number, ice: boolean): void {
    for (let q = len; q >= 14; q *= 0.7) {
      if (!this.free(x, base, base - d * q)) continue
      this.b.plan.spikes.push({ x, base: base + d * 8, tip: base - d * q, w, bend: this.b.range(-5, 5), ice })
      return
    }
  }

  /** 一片地板（平台、井底）：熱泉、石筍 */
  ground(xa: number, xb: number, y: number, vents: number): void {
    const { b } = this
    const p: [number, number, number][] = []
    for (let x = xa + b.range(6, 20); x < xb - 6; x += b.range(14, 46)) {
      if (p.length < vents && b.chance(0.7)) p.push([x, y + 2, 3])
      else if (b.chance(0.6)) this.spike(x, y, -1, b.range(18, 52), b.range(6, 12), false)
    }
    for (const v of p.length > 0 ? b.chain(p, 0.5, 1.1) : []) {
      v.h *= 1.4
      while (v.h >= 12 && !this.free(v.x, v.floor, v.y + v.h, ABYSS_GAP - 6)) v.h *= 0.8
      if (v.h < 12) b.plan.vents.splice(b.plan.vents.indexOf(v), 1)
    }
  }

  /** 一片天花板（頭上的岩棚、井頂）：鐘乳石 */
  roof(xa: number, xb: number, y: number): void {
    const { b } = this
    for (let x = xa + b.range(8, 26); x < xb - 8; x += b.range(26, 64)) if (b.chance(0.7)) this.spike(x, y, 1, b.range(20, 62), b.range(6, 13), this.ice)
  }

  /** 轉角的路標：只放在從路線上看得到的地方（離路線很遠的平台也發光的話，會被騙過去） */
  corner(x: number, y: number): void {
    if (lineDist(this.pts, x, y) < LEDGE_SEEN) this.b.plan.lumes.push({ x, y, r: LEDGE_LUME })
  }
}

/**
 * 上下很高的超大洞窟：兩、三格寬的高洞（兩、三百公尺高），一直到超大的井（三到五格寬、上下一千公尺）。
 * 一截一截疊起來，每一截左右的邊不一樣（一邊縮進來兩、四成，左右輪流）：牆上自然有一階一階的大平台、懸在頭上的岩棚，
 * 不是一根直直的管子；一片空的，四面都看不到牆，聲納才掃得到。路線一截一截左右彎著下去（上去）。
 * 平台上有熱泉、石筍，岩棚下面垂著鐘乳石，牆上凸出很長的岩架，中間浮著岩塊；井裡有的地方有橫的水流（一層一層的，方向不一樣）
 */
function abyss(b: Builder, B: Pt, box: Box, biome: Biome): void {
  const { y0: yb, y1: yt } = box
  const A = { x: b.x, y: b.y }
  const H = yt - yb
  const ice = biome === 'ice'
  const big = biome === 'volcano'
  b.band = { lo: yb, hi: yt }
  // 從上面往下數第 0～n - 1 截，cut[k] 是第 k 截的頂
  const n = Math.max(2, Math.round(H / b.range(115, 155)))
  const cut: number[] = []
  for (let k = 0; k <= n; k++) cut.push(yt - (H * (k + (k > 0 && k < n ? b.range(-0.18, 0.18) : 0))) / n)
  const down = B.y < A.y
  const slabs = abyssSlabs(b, box, cut, [[down ? 0 : n - 1, A.x], [down ? n - 1 : 0, B.x]])
  for (const s of slabs) b.room({ ...s, r: 34, rough: ABYSS_ROUGH })

  // 井底的火山：離出口遠一點（只有兩格寬的洞離不開，最後才挪：asideVolcano）
  const foot = slabs[n - 1]
  const s = big ? b.range(DEEP_VOLC[0], DEEP_VOLC[1]) : 0
  const h = 8 * s
  const xv = clamp(foot.x0 + (foot.x1 - foot.x0) * b.range(0.4, 0.6), foot.x0 + 40, foot.x1 - 40)

  // 路線：每一截中間經過一次
  const pts: Pt[] = [A]
  const segs: Seg[] = []
  for (let i = 0; i < n; i++) {
    const k = down ? i : n - 1 - i
    const q = slabs[k]
    const px = pts[pts.length - 1].x
    const w = q.x1 - q.x0
    const x = clamp(clamp(q.x0 + w * b.range(0.34, 0.66), px - ABYSS_SWAY, px + ABYSS_SWAY), q.x0 + 34, q.x1 - 34)
    let y = (cut[k] + cut[k + 1]) / 2 + b.range(-12, 12)
    if (big && k === n - 1) y = Math.max(y, yb + h + ED + b.range(16, 30))
    segs.push(b.go(x, y, 'vast', 3, 4))
    pts.push({ x, y })
  }
  segs.push(b.go(B.x, B.y, 'vast', 3, 4))
  pts.push({ x: B.x, y: B.y })

  const shaft = new Shaft(b, pts, ice)
  const nv = biome === 'vent' ? 4 : biome === 'cave' ? 1 : 0
  shaft.roof(slabs[0].x0, slabs[0].x1, yt)
  for (let k = 0; k < n - 1; k++) {
    const u = slabs[k]
    const d = slabs[k + 1]
    // 下面那一截縮進來的地方是平台，上面那一截縮進來的地方是岩棚；路標放在轉角上（關了燈看得到下面還有路）
    for (const [xu, xd] of [[u.x0, d.x0], [u.x1, d.x1]]) {
      const lo = Math.min(xu, xd)
      const hi = Math.max(xu, xd)
      if (hi - lo < 24) continue
      const left = xu === u.x0
      if (left ? xd > xu : xd < xu) {
        shaft.ground(lo, hi, u.y0, b.chance(biome === 'vent' ? 0.9 : 0.5) ? nv : 0)
        shaft.corner(xd, u.y0)
      } else {
        shaft.roof(lo, hi, d.y1)
        shaft.corner(xu, d.y1)
      }
    }
  }
  if (big) volcano(b, xv, yb + 2, s, h, foot.y1 + 200, (foot.x1 - foot.x0) / 2 - 22)
  else shaft.ground(foot.x0, foot.x1, yb, nv * 2)
  // 牆上凸出來的岩架：很長、扁扁的一條，從路線對面的牆伸出來
  for (let k = 0; k < n; k++) {
    const q = slabs[k]
    if (q.y1 - q.y0 < 100 || !b.chance(0.6)) continue
    const y = (q.y0 + q.y1) / 2 + (q.y1 - q.y0) * b.range(-0.18, 0.18)
    const at = pts[down ? k + 1 : n - k].x
    const d = at < (q.x0 + q.x1) / 2 ? -1 : 1
    const wall = d < 0 ? q.x1 : q.x0
    const ry = b.range(7, 14)
    let rx = (q.x1 - q.x0) * b.range(0.2, 0.42)
    while (rx > 16 && !shaft.free(wall + d * rx, y - ry, y + ry)) rx *= 0.85
    if (rx > 16) b.plan.blobs.push({ x: wall - d * 6, y, rx: rx + 6, ry, ice })
  }
  // 浮著的岩塊
  for (let k = 0; k < Math.round(n * 0.8); k++) {
    const q = slabs[Math.floor(b.rnd() * n)]
    const x = b.range(q.x0 + 40, q.x1 - 40)
    const y = b.range(q.y0 + 40, q.y1 - 40)
    const rx = b.range(8, 20)
    const ry = b.range(5, 12)
    if (lineDist(pts, x, y) > rx + ABYSS_GAP - 6) b.plan.blobs.push({ x, y, rx, ry, ice: false, free: true })
  }
  abyssWater(b, box, segs, cut, biome, biome === 'murk' && b.murkStrong(A.x, A.y, B.x, B.y))
}

/** 高洞、井裡的水：整個洞窟一片，井裡再加一層一層橫的水流 */
function abyssWater(b: Builder, { x0, x1, y0: yb, y1: yt }: Box, segs: Seg[], cut: readonly number[], biome: Biome, strong: boolean): void {
  const n = cut.length - 1
  const murk = biome === 'murk'
  const ice = biome === 'ice'
  const big = biome === 'volcano'
  const whole = (o: Partial<Zone>, ya = yb, yc = yt): void => {
    Object.assign(b.zone(segs, o, 0), { x0, x1, y0: ya, y1: yc })
  }
  whole({
    fog: murk ? b.range(0.4, 0.6) : 0.03, smoke: big ? b.range(0.06, 0.12) : 0, fy: b.range(-0.5, 0.5), gust: b.range(0.5, 0.9),
    surge: murk ? b.range(20, 32) : 0, cold: ice ? 0.25 : 0,
    style: murk ? STYLE.SILT : biome === 'vent' ? STYLE.CRUST : big ? STYLE.VOLCANIC : STYLE.NONE,
  })
  if (ice) whole({ ice: 1, top: yt - 30, cold: 0.3, fog: 0.04, style: STYLE.ICE }, yt - 40, yt + 8)
  // 一層一層橫的水流：每一層方向不一樣（冰洞裡不放：iceAlone）
  let dir = b.chance(0.5) ? -1 : 1
  for (let k = 0; k < n && !ice; k++) {
    if (!b.chance(n >= 5 ? 0.45 : 0.25)) continue
    whole({ fx: dir * b.range(1.6, 3.4) * (strong ? 1.5 : 1), gust: b.range(0.4, 0.8) }, cut[k + 1] + 14, cut[k] - 14)
    dir = -dir
  }
}

// ── 路線：格子上走一條 ────────────────────────────────────────────
/** 格子上的一步：橫的、直的、穿過超大洞窟（block：洞窟佔的格子；tall：上下很高的，用 abyss 蓋） */
interface Step {
  kind: 'h' | 'v' | 'vast'
  a: number
  b: number
  block?: number[]
  tall?: boolean
}

/** 超大洞窟佔幾格寬、幾層高 */
type Size = readonly [number, number]
/** 寬的大廳、上下很高的洞（兩百到六百多公尺寬，一百多到四百公尺高） */
const HALLS: readonly [Size, number][] = [[[2, 2], 2], [[3, 2], 2.5], [[4, 2], 2], [[5, 2], 1.2], [[3, 3], 1.5], [[4, 3], 1.5], [[5, 3], 0.8]]
const TALLS: readonly [Size, number][] = [[[2, 3], 2], [[2, 4], 2], [[3, 4], 1.5], [[2, 5], 1.2], [[3, 5], 1]]
/** 超大的井：上下幾層（13 層 ≈ 一千公尺）、幾格寬（三到五格：350～650 公尺，大約 10～20 艘船身長）；多少關卡有一口 */
const WELL_ROWS = 13
const WELLS: readonly [Size, number][] = [[[3, WELL_ROWS], 1], [[4, WELL_ROWS], 1], [[5, WELL_ROWS], 0.7]]
const WELL_P = 0.5
/** 有井的關卡長這麼多（公尺）：井本身就要一千多公尺，別的路段才不會少太多 */
const WELL_MORE = 700
/** 兩個超大洞窟中間至少隔幾步普通的路：窄的、大的輪流，大的才顯得大 */
const VAST_REST = 2

/**
 * 路上要放一個超大洞窟：走到總長的 from～to 成之間開始；size 是有哪幾種大小可以挑。
 */
interface Want {
  from: number
  to: number
  size: readonly Size[]
  tall: boolean
  well: boolean
}

/**
 * 這一關有哪幾個超大洞窟（照先後）：兩到四個，分散在整條路上；寬的、高的各半，大小照權重抽；一半的關卡其中一個是井。
 * 以前一關只有一個、差不多大，每次看到的都一樣
 */
function vastPlan(b: Builder, def: LevelDef): Want[] {
  if (def.vasts === 'one') return [{ from: 0.2, to: 0.7, size: [[3, 2], [3, 3], [4, 2], [4, 3]], tall: false, well: false }]
  const well = b.chance(WELL_P)
  const n = b.pick(well ? [[2, 1], [3, 1.2]] : [[2, 0.8], [3, 1.4], [4, 0.8]])
  const at = well ? Math.floor(b.rnd() * n) : -1
  const out: Want[] = []
  for (let k = 0; k < n; k++) {
    const from = 0.06 + (0.8 * k) / n
    const tall = k === at || b.chance(0.45)
    const size = [b.pick([...(k === at ? WELLS : tall ? TALLS : HALLS)])]
    out.push({ from, to: from + 0.8 / n, size, tall, well: k === at })
  }
  return out
}

/** 格子上每一個點的位置 */
interface Grid {
  x: Float64Array
  y: Float64Array
}

const id = (c: number, r: number): number => c * LAYERS + r
const colOf = (k: number): number => Math.floor(k / LAYERS)
const rowOf = (k: number): number => k % LAYERS

function makeGrid(b: Builder, layers: number): Grid {
  const x = new Float64Array(COLS * LAYERS)
  const y = new Float64Array(COLS * LAYERS)
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < layers; r++) {
      const { lo, hi } = bandOf(r)
      x[id(c, r)] = c * CW + b.range(-JIT, JIT)
      y[id(c, r)] = b.range(lo + ED + 9, hi - EU - 9)
    }
  }
  return { x, y }
}

/**
 * 一步大概多長（公尺）：橫的彎來彎去多一點、直的前後還要接一段。照六十個種子實際蓋出來的長度調過
 * （新手關用以前的數字：改了的話排出來的路會變）
 */
function stepLen(G: Grid, s: Step, many: boolean): number {
  const dx = G.x[s.b] - G.x[s.a]
  const dy = G.y[s.b] - G.y[s.a]
  if (s.kind === 'h') return Math.abs(dx) * (many ? 1.08 : 0.99)
  if (s.kind === 'v') return Math.hypot(dx, dy) + (many ? 16 : 13)
  // 高的洞、井一截一截左右彎著走；大廳先到中間再出去
  return s.tall ? Math.abs(dy) * 1.25 + 45 : Math.hypot(dx, dy) * (many ? 1.03 : 1.06)
}

/** 路線在同一個超大洞窟前（後）最多離那裡幾層：不會為了湊長度一直往上、往下跑，路線擠在一起才會有繞一圈的岔路、隔壁的洞 */
const ROAM = 3

/**
 * 在格子上走一條路（深度優先，方向照權重亂排；走不下去就退回去換一條）：不走回已經走過的點，第一步、最後一步是橫的
 * （起點、終點的房間在旁邊），直直往同一邊最多三格，上下最多連兩格；中間照 wants 穿過超大洞窟；總長在 target 附近
 */
function walk(b: Builder, G: Grid, target: number, layers: number, wants: readonly Want[], many: boolean): Step[] {
  const N = COLS * LAYERS
  const wellAt = wants.findIndex((w) => w.well)
  for (let attempt = 0; attempt < 400; attempt++) {
    const used = new Uint8Array(N)
    const steps: Step[] = []
    let budget = 6000
    const c0 = Math.floor(b.rnd() * COLS)
    let r0 = Math.floor(b.rnd() * layers)
    // 有井的話從最上面幾層（或最下面幾層）開始，不然上下放不下一千公尺；大多是往下
    if (wellAt >= 0) r0 = b.chance(0.7) ? layers - 1 - (r0 % 4) : r0 % 4
    const start = id(c0, r0)
    used[start] = 1
    const lo = target - 220
    const hi = target + 260
    /** 走到 k（總長 len）；直直走了幾格、放好幾個超大洞窟（done）、上一個以後走了幾步（rest）、在哪一層附近（home） */
    const dfs = (k: number, len: number, hRun: number, vRun: number, done: number, rest: number, home: number): boolean => {
      if (--budget < 0) return false
      if (len >= lo && len <= hi && done === wants.length && steps.length >= 8 && steps[steps.length - 1].kind === 'h') return true
      if (len > hi) return false
      const want = done < wants.length ? wants[done] : null
      if (many && want && len > want.to * target) return false
      const c = colOf(k)
      const r = rowOf(k)
      const cand: { s: Step; key: number; hr: number; vr: number }[] = []
      const add = (s: Step, w: number, hr: number, vr: number): void => {
        if (w > 0) cand.push({ s, key: Math.pow(b.rnd(), 1 / w), hr, vr })
      }
      for (const dx of [-1, 1]) {
        const cc = c + dx
        if (cc < 0 || cc >= COLS || used[id(cc, r)]) continue
        const same = hRun * dx > 0
        const n = same ? Math.abs(hRun) : 0
        add({ kind: 'h', a: k, b: id(cc, r) }, n >= 3 ? 0 : n === 2 ? 0.35 : 1.25, same ? hRun + dx : dx, 0)
      }
      // 第一步也可以是直的（一開始就往上、往下），不只往左右
      {
        for (const dy of [-1, 1]) {
          const rr = r + dy
          if (rr < 0 || rr >= layers || used[id(c, rr)] || (many && Math.abs(rr - home) > ROAM)) continue
          const same = vRun * dy > 0
          add({ kind: 'v', a: k, b: id(c, rr) }, same && Math.abs(vRun) >= 2 ? 0 : same ? 0.4 : 0.9, 0, same ? vRun + dy : dy)
        }
      }
      if (want && steps.length > (many ? 1 : 2) && rest >= (many ? VAST_REST : 0) && len > want.from * target && len < want.to * target) {
        for (const [wc, hr] of want.size) {
          for (const dx of [-1, 1]) {
            for (const dy of [-1, 1]) {
              const c1 = c + (wc - 1) * dx
              const r1 = r + (hr - 1) * dy
              if (c1 < 0 || c1 >= COLS || r1 < 0 || r1 >= layers) continue
              const block: number[] = []
              let free = true
              for (let i = 0; i < wc && free; i++) {
                for (let j = 0; j < hr; j++) {
                  const q = id(c + i * dx, r + j * dy)
                  if (q !== k && used[q]) free = false
                  block.push(q)
                }
              }
              if (!free) continue
              add({ kind: 'vast', a: k, b: id(c1, r1), block, tall: want.tall }, 2.5, 0, 0)
              // 出口也可以在同一邊：大廳從同一層的另一頭出去，高的洞從正下方（正上方）出去
              if (many) add({ kind: 'vast', a: k, b: want.tall ? id(c, r1) : id(c1, r), block, tall: want.tall }, 1.2, 0, 0)
            }
          }
        }
      }
      cand.sort((p, q) => q.key - p.key)
      for (const { s, hr, vr } of cand) {
        const marks = s.block ?? [s.b]
        for (const q of marks) used[q] = 1
        steps.push(s)
        const v = s.kind === 'vast'
        if (dfs(s.b, len + stepLen(G, s, many), hr, vr, done + (v ? 1 : 0), v ? 0 : rest + 1, v ? rowOf(s.b) : home)) return true
        steps.pop()
        for (const q of marks) if (q !== k) used[q] = 0
        if (budget < 0) return false
      }
      return false
    }
    if (dfs(start, 0, 0, 0, 0, VAST_REST, r0)) return steps
  }
  throw new Error('walk: 找不到路線')
}

/** 打亂順序（雜湊的亂數） */
function shuffle<T>(b: Builder, a: T[]): T[] {
  for (let k = a.length - 1; k > 0; k--) {
    const j = Math.floor(b.rnd() * (k + 1))
    ;[a[k], a[j]] = [a[j], a[k]]
  }
  return a
}

/**
 * 每一步在哪個環境：大約一半的關卡一開始一小段平靜的洞穴，另一半一開始就是熱泉、火山、冰層或濁水
 * （每一關的開頭才不會都長得一樣）；之後每一段環境連著三到五步，每一種都輪到
 */
function assignBiomes(b: Builder, steps: Step[], def: LevelDef): Biome[] {
  const out: Biome[] = []
  const n0 = b.chance(0.45) ? 0 : 1
  for (let k = 0; k < n0 && out.length < steps.length; k++) out.push('cave')
  let pool: Biome[] = shuffle(b, def.biomes.filter((x) => x !== 'cave'))
  let prev: Biome = 'cave'
  while (out.length < steps.length) {
    if (pool.length === 0) pool = shuffle(b, [...def.biomes])
    let bio = pool.shift()!
    if (bio === prev && pool.length > 0) {
      pool.push(bio)
      bio = pool.shift()!
    }
    const len = 3 + Math.floor(b.rnd() * 3)
    for (let k = 0; k < len && out.length < steps.length; k++) out.push(bio)
    prev = bio
  }
  if (def.vasts === 'many') vastBiomes(b, steps, out)
  // 火山群至少三格（橫的格子；一格就有兩、三座火山）、冰層至少三步、地熱至少四步：不夠的話把旁邊的格子換過去
  const want: [Biome, number, boolean][] = [['volcano', 3, true], ['ice', 3, false], ['vent', 4, false]]
  for (const [bio, m, hOnly] of want) {
    if (!def.biomes.includes(bio)) continue
    const count = (): number => out.filter((x, k) => x === bio && (!hOnly || steps[k].kind === 'h')).length
    for (let guard = 0; count() < m && guard < 40; guard++) {
      const ks = out.map((_, k) => k).filter((k) => k >= n0 && out[k] !== bio && (!hOnly || steps[k].kind === 'h') &&
        (out[k - 1] === bio || out[k + 1] === bio || out[k] === 'cave'))
      if (ks.length === 0) break
      out[ks[Math.floor(b.rnd() * ks.length)]] = bio
    }
  }
  // 中途（離起點、終點兩步以上）一定有一段洞穴（連著兩步橫的）：窄縫、蛇行、很多窄口都在洞穴裡。
  // 換掉的兩步不能讓別的環境少於上面的下限
  const mid = out.some((x, k) => x === 'cave' && k >= n0 + 2 && k < out.length - 2 && steps[k].kind === 'h')
  if (!mid) {
    const cnt = (bio: Biome, hOnly: boolean): number => out.filter((x, k) => x === bio && (!hOnly || steps[k].kind === 'h')).length
    const ok: number[] = []
    for (let k = n0 + 2; k + 1 < out.length - 2; k++) {
      if (steps[k].kind !== 'h' || steps[k + 1].kind !== 'h') continue
      const save = [out[k], out[k + 1]]
      out[k] = out[k + 1] = 'cave'
      if (want.every(([bio, m, hOnly]) => !def.biomes.includes(bio) || cnt(bio, hOnly) >= m)) ok.push(k)
      out[k] = save[0]
      out[k + 1] = save[1]
    }
    if (ok.length > 0) {
      const k = ok[Math.floor(b.rnd() * ok.length)]
      out[k] = out[k + 1] = 'cave'
    }
  }
  return out
}

/** 前面這幾步（大約 400 公尺）沒有超級火山：剛出發還在熟悉操作 */
const CALM = 4
/**
 * 超大洞窟在哪個環境：最多一個是火山（以前七成都配最大的火山，每次看到的都一樣），其他的大多跟著前後的路段，
 * 有時候換一種。井不放冰（上下一千公尺的冰牆看不清楚，太難）
 */
function vastBiomes(b: Builder, steps: Step[], out: Biome[]): void {
  const ks = steps.map((_, k) => k).filter((k) => steps[k].kind === 'vast')
  const far = ks.filter((k) => k >= CALM)
  const hot = b.chance(0.5) && far.length > 0 ? far[Math.floor(b.rnd() * far.length)] : -1
  for (const k of ks) {
    const well = steps[k].block!.length >= 3 * WELL_ROWS
    if (k === hot) out[k] = 'volcano'
    else if (out[k] === 'volcano' || (well && out[k] === 'ice') || b.chance(0.2)) {
      out[k] = b.pick<Biome>([['cave', 1.3], ['vent', 1.1], ['murk', well ? 0.6 : 0.9], ['ice', well ? 0 : 0.9]])
    }
  }
}

/** 很深的豎井（往上 up、往下）有沒有：34 公尺以上 */
const deepShaft = (p: LevelPlan, up: boolean): boolean =>
  p.segs.some((s) => s.kind === 'shaft' && (up ? s.by - s.ay : s.ay - s.by) >= 34)

/**
 * 一關一定要有的東西（亂數剛好沒排到的話換一串亂數重產）：每一種環境、至少三格火山群、一條隱藏通道（很窄的豎井，
 * 井口有一條假路）、中途的窄縫或蛇行
 */
function complete(p: LevelPlan, def: LevelDef): boolean {
  if (!def.biomes.every((bio) => p.legs.some((l) => l.biome === bio))) return false
  if (def.biomes.includes('volcano') && p.legs.filter((l) => l.act === 'volcano').length < 3) return false
  // 冰層至少三步、地熱至少四步（assignBiomes 補過，但後面換成洞穴的那兩步可能又把它吃掉）
  if (def.biomes.includes('ice') && p.legs.filter((l) => l.biome === 'ice').length < 3) return false
  if (def.biomes.includes('vent') && p.legs.filter((l) => l.biome === 'vent').length < 4) return false
  const hidden = p.segs.some((sh) => sh.kind === 'shaft' && sh.padX <= 1.8 &&
    p.spurs.some((sp) => sp.kind === 'decoy' && Math.hypot(sp.segs[0].ax - sh.ax, sp.segs[0].ay - sh.ay) < 0.01))
  if (!hidden) return false
  if (def.vasts === 'many') {
    // 至少一條繞一圈的岔路、一塊帶電的礦石；冰洞的範圍裡不能有火山（路段轉彎的地方，隔壁的小火山有時候會伸進來）
    if (!p.spurs.some((s) => s.kind === 'loop') || p.charges.length === 0) return false
    const ice = iceBoxes(p)
    if (p.volcanoes.some((v) => ice.some((c) => v.x > c.x0 && v.x < c.x1 && v.y > c.y0 && v.y < c.y1))) return false
  }
  return p.legs.some((l, i) => i > 0 && i < p.legs.length - 1 && (l.act === 'squeeze' || l.act === 'slalom'))
}

/**
 * 產生一個關卡（同一個種子、同一個配方每次都一樣）。一定有的東西（complete）沒排到的話換一串亂數重產（最多 40 次）；
 * 一定有很深的豎井（往上、往下各一口 34 公尺以上）：沒有的話用同一串亂數再產一次，指定一格夠高的直格子做成豎井。
 * 海怪的窩最後才放、地盤裡的特殊地形清掉：沒有地方放，或清掉以後少了一定要有的東西，也換下一串（六十關大約一、兩關）。
 * lord：放不放井主（well.ts）
 */
export function planLevel(seed: number, def: LevelDef = LEVEL_1, lord = LORD_ON): LevelPlan {
  const first = finish(pick(seed, def), def, lord)
  let p = first
  for (let n = 0; n < 6 && !whole(p, def); n++) p = finish(pick(seed, def, p.salt + 1), def, lord)
  return whole(p, def) ? p : first
}

/** 千眼的地盤清完以後，牠和一定要有的東西（礦脈、帶電的礦石、濁水）都還在 */
const whole = (p: LevelPlan, def: LevelDef): boolean =>
  def.vasts !== 'many' || (p.lairs.length > 0 && p.ores.length > 0 && p.charges.length > 0 && p.zones.some(isMurk))

function finish(p: LevelPlan, def: LevelDef, lord: boolean): LevelPlan {
  // 終點附近沒有特殊地形（新手關只有洞穴和熱泉，教學的東西照順序排好了，不動）
  if (def.id === 'main') goalAlone(p)
  asideVolcano(p)
  digHome(p)
  // 地形定案了才整理（都不用亂數）：石頭、熱泉、冷泉接到真的挖出來的岩石上，再清掉濁水的邊、起點附近、冰洞裡不該有的
  settle(p)
  trimMurk(p)
  safeStart(p)
  iceAlone(p)
  // 最後才算火山的熱傳得到哪裡、把那裡的冰退掉（冷泉、冷水的範圍都定案了）
  meltIce(p)
  // 怪物住哪裡（新手關沒有）：異文先挑大廳，千眼住別的地方；地盤裡的特殊地形清掉
  if (def.vasts === 'many') {
    const bare = { ...p }
    const q = placeDen(p, (o) => whole(o, def) && placeMarks(o).length >= MARK_MIN)
    if (q) p = q
    else {
      p.lairs = placeLairs(p)
      lairAlone(p)
    }
    if (lord) p = placeWell(p, bare, (o) => whole(o, def)) ?? p
  }
  settleHome(p)
  // 新手關很短（五分鐘），不放紀錄點：教學的進度（coach.ts）從一半接不起來
  if (def.id === 'main') p.marks = placeMarks(p)
  return p
}

/** 高洞（abyss）窄到這樣（公尺）、高到這樣才要挪火山；挪到離牆幾公尺；火山口上面幾公尺以內不能有凸出來的石頭 */
const TIGHT_W = 300
const TALL_H = 180
const ASIDE = 50
const HEADROOM = 110
/**
 * 只有兩格寬的火山高洞：火山在正中間的話，洞底的出入口離火山口只有十幾公尺、差不多一樣高，一直過熱停機、開不過去
 * （第 6、35、91 關的自動駕駛停機兩到十二次）。把火山挪到出入口對面的牆邊：洞底整片挖開才有地方放，那裡橫的水流也拿掉。
 * 藍圖選好以後才挪、不用亂數：別的路段、別的關卡都不變
 */
function asideVolcano(plan: LevelPlan): void {
  const ice = iceBoxes(plan)
  for (const l of plan.legs) {
    const q = l.box
    if (l.biome !== 'volcano' || !q || q.x1 - q.x0 >= TIGHT_W || q.y1 - q.y0 < TALL_H) continue
    const v = plan.volcanoes.find((c) => c.x > q.x0 && c.x < q.x1 && Math.abs(c.floor - q.y0 - 2) < 0.5)
    const foot = plan.rooms.find((r) => r.x0 >= q.x0 - 1 && r.x1 <= q.x1 + 1 && Math.abs(r.y0 - q.y0) < 0.5)
    if (!v || !foot) continue
    const right = (l.ay < l.by ? l.ax : l.bx) > (q.x0 + q.x1) / 2
    // 不要挪進隔壁的冰洞
    let x = right ? q.x0 + ASIDE : q.x1 - ASIDE
    const d = right ? 5 : -5
    while (Math.abs(x - v.x) > 5 && ice.some((c) => x > c.x0 && x < c.x1 && v.y > c.y0 && v.y < c.y1)) x += d
    v.x = x
    // 火山口正上方的岩架、鐘乳石、浮著的石頭拿掉，不然噴發柱會穿過去
    const over = (ox: number, r: number, lo: number, hi: number): boolean => Math.abs(ox - x) < r + 14 && hi > v.y && lo < v.y + HEADROOM
    plan.blobs = plan.blobs.filter((o) => !over(o.x, o.rx, o.y - o.ry, o.y + o.ry))
    plan.spikes = plan.spikes.filter((o) => !over(o.x, o.w, Math.min(o.base, o.tip), Math.max(o.base, o.tip)))
    // 噴發柱、煙最高到真的洞頂（上面那一截縮進來的話，牆邊比較低；牆的凹凸、圓角也算進去）
    const mine = plan.rooms.filter((r) => r.x0 >= q.x0 - 1 && r.x1 <= q.x1 + 1 && r.y0 >= q.y0 - 1 && r.y1 <= q.y1 + 1).sort((a, b) => a.y0 - b.y0)
    let top = foot.y1
    for (const r of mine) if (r.x0 < x - 30 && r.x1 > x + 30 && r.y0 < top) top = Math.max(top, r.y1)
    v.top = Math.min(v.top, top)
    // 原本縮進來的那一階平台沒了，平台轉角上的路標也拿掉
    plan.lumes = plan.lumes.filter((o) => Math.abs(o.y - foot.y1 + 52) > 1 || Math.min(Math.abs(o.x - foot.x0), Math.abs(o.x - foot.x1)) > 1)
    plan.rooms.push({ ...foot, x0: q.x0, x1: q.x1 })
    plan.zones = plan.zones.filter((z) => z.fx === 0 || z.x0 < q.x0 - 1 || z.x1 > q.x1 + 1 || z.y0 < q.y0 || z.y0 > q.y0 + 40)
  }
}

/** 從第 from 串亂數開始，找第一張合格的藍圖 */
function pick(seed: number, def: LevelDef, from = 0): LevelPlan {
  let first: LevelPlan | null = null
  for (let salt = from; salt < from + 40; salt++) {
    let p = build(seed, def, salt, false, false)
    first ??= p
    if (!complete(p, def)) continue
    const up = !deepShaft(p, true)
    const down = !deepShaft(p, false)
    if (up || down) {
      p = build(seed, def, salt, up, down)
      if (!complete(p, def) || !deepShaft(p, true) || !deepShaft(p, false)) continue
    }
    return p
  }
  return first!
}

/** 格子一共幾個點 */
const NODES = COLS * LAYERS
const edgeKey = (p: number, q: number): number => Math.min(p, q) * NODES + Math.max(p, q)

/** 把一關鋪到格子上：build 照順序一步一步叫（亂數一個接一個用，換了順序整張藍圖都會不一樣） */
class Layout {
  readonly b: Builder
  readonly steps: Step[]
  private readonly plan: LevelPlan
  private readonly def: LevelDef
  private readonly many: boolean
  private readonly G: Grid
  private readonly bios: Biome[]
  /** 每個點：0 沒用到、1 路線、2 超大洞窟、3 被別的東西佔了（火山的盆地、支線的盡頭、假路） */
  private readonly use = new Uint8Array(NODES)
  /** 每個點往左、往右已經有東西了（路線的出口、斜的井、房間）：支線、井不能往這邊 */
  private readonly leanL = new Uint8Array(NODES)
  private readonly leanR = new Uint8Array(NODES)
  /** 路線上第幾個點（沒在路線上是 -1） */
  private readonly order = new Int32Array(NODES).fill(-1)
  /** 哪幾條邊用掉了 */
  private readonly edges = new Set<number>()
  /** 轉角直直往前的假路：路線上的哪一個點 → 假路往哪一個點；其中真正的路藏起來的（隱藏通道） */
  private readonly decoyAt = new Map<number, number>()
  private readonly hiddenAt = new Set<number>()
  /** 指定第幾步做什麼：窄縫或蛇行、很深的豎井、超級火山（-1 沒有） */
  private readonly forced = new Map<number, string>()
  private readonly shaftAt = new Set<number>()
  private superAt = -1

  constructor(seed: number, def: LevelDef, salt: number) {
    const b = (this.b = new Builder(seed, def.name, salt))
    this.plan = b.plan
    this.def = def
    this.many = def.vasts === 'many'
    this.G = makeGrid(b, def.layers)
    const wants = vastPlan(b, def)
    this.steps = walk(b, this.G, def.length + (wants.some((w) => w.well) ? WELL_MORE : 0), def.layers, wants, this.many)
    this.bios = assignBiomes(b, this.steps, def)
  }

  private at(k: number): Pt {
    return { x: this.G.x[k], y: this.G.y[k] }
  }
  private lean(k: number, s: number): void {
    if (s < 0) this.leanL[k] = 1
    if (s > 0) this.leanR[k] = 1
  }
  private dirOf(s: Step): number {
    return Math.sign(this.G.x[s.b] - this.G.x[s.a])
  }
  private inStep(q: number): boolean {
    return this.steps.some((t) => t.a === q || t.b === q || (t.block?.includes(q) ?? false))
  }

  /** 起點：一個房間，大小不一定。第一步是橫的話房間在往前的反方向，直的（一開始就往上、往下）的話左右對稱 */
  start(): void {
    const { b, plan, steps } = this
    const s0 = steps[0]
    const d0 = s0.kind === 'h' ? this.dirOf(s0) : 0
    const S = this.at(s0.a)
    b.x = S.x
    b.y = S.y
    plan.route.push({ x: S.x, y: S.y })
    plan.start = { x: S.x, y: S.y }
    const back = EL + b.range(10, 22)
    const fwd = b.range(22, 46)
    const sx0 = d0 !== 0 ? S.x - d0 * back : S.x - back
    const sx1 = d0 !== 0 ? S.x + d0 * fwd : S.x + back
    const sy = b.range(4, 12)
    b.room({ x0: Math.min(sx0, sx1), x1: Math.max(sx0, sx1), y0: S.y - ED - sy, y1: S.y + EU + sy, r: 7, rough: 0 })
    if (d0 !== 0) this.lean(s0.a, -d0)
    else {
      this.lean(s0.a, -1)
      this.lean(s0.a, 1)
    }
  }

  /** 先決定哪裡有假路、隱藏通道（真的挖是最後 decoys） */
  corners(): void {
    const { b, steps, decoyAt, hiddenAt } = this
    // 轉角直直往前的假路：橫著進來、直的出去、直直往前那一格沒人用 → 那一格留給假路（出去的井要直的，在轉角上）
    steps.forEach((s, i) => {
      if (i === 0 || s.kind !== 'v' || steps[i - 1].kind !== 'h') return
      const k = s.a
      const c = colOf(k) + this.dirOf(steps[i - 1])
      if (c < 0 || c >= COLS) return
      const q = id(c, rowOf(k))
      if (this.inStep(q) || [...decoyAt.values()].includes(q)) return
      if (b.chance(0.6)) decoyAt.set(k, q)
    })
    // 至少一個隱藏通道（假路那邊很寬、真正的路是很窄的井）
    const dks = [...decoyAt.keys()]
    if (dks.length > 0) {
      hiddenAt.add(dks[Math.floor(b.rnd() * dks.length)])
      for (const k of dks) if (b.chance(0.3)) hiddenAt.add(k)
    }
    for (const q of decoyAt.values()) this.use[q] = 3
  }

  /** 先指定哪幾步一定要做什麼 */
  assign(forceUp: boolean, forceDown: boolean): void {
    const { b, G, steps, bios, decoyAt, hiddenAt, shaftAt, forced } = this
    // 中途的洞穴裡一定有一步是窄縫或蛇行（使用者最喜歡的地方，不要每一關都靠運氣）
    const caveMid = steps.map((_, i) => i).filter((i) => i > 0 && i < steps.length - 1 && steps[i].kind === 'h' && bios[i] === 'cave')
    if (caveMid.length > 0) forced.set(caveMid[Math.floor(b.rnd() * caveMid.length)], b.chance(0.6) ? 'squeeze' : 'slalom')

    // 指定做成豎井的直格子（planLevel：照常產生的關卡沒有很深的豎井才指定）
    for (const up of [true, false]) {
      if (up ? !forceUp : !forceDown) continue
      const ks = steps.map((_, i) => i).filter((i) => {
        const st = steps[i]
        const dy = G.y[st.b] - G.y[st.a]
        return st.kind === 'v' && !hiddenAt.has(st.a) && !decoyAt.has(st.a) && (up ? dy >= 36 : dy <= -36)
      })
      if (ks.length > 0) shaftAt.add(ks[Math.floor(b.rnd() * ks.length)])
    }
    // 每一關至少一座超級火山：超大洞窟不是火山的話，挑一格火山群（不是第一步、最後一步）讓主火山長成超級火山
    if (!steps.some((st, i) => st.kind === 'vast' && !st.tall && bios[i] === 'volcano')) {
      const all = steps.map((_, i) => i).filter((i) => i > 0 && i < steps.length - 1 && steps[i].kind === 'h' && bios[i] === 'volcano')
      // 不要在起點旁邊（一開場就被噴穿）：前面幾步的火山群維持一般大小
      const far = this.many ? all.filter((i) => i >= CALM) : all
      const ks = far.length > 0 ? far : all
      if (ks.length > 0) this.superAt = ks[Math.floor(b.rnd() * ks.length)]
    }
  }

  /** 鋪第 i 步 */
  lay(s: Step, i: number): void {
    const { b, plan, steps, bios } = this
    b.diff = steps.length > 1 ? i / (steps.length - 1) : 0
    const A = this.at(s.a)
    const B = this.at(s.b)
    const bio = bios[i]
    this.edges.add(edgeKey(s.a, s.b))
    b.x = A.x
    b.y = A.y
    const seg0 = plan.segs.length
    const o: { act: string; deep?: boolean; box?: Box } = s.kind === 'h' ? this.flat(s, i, B) : s.kind === 'v' ? this.steep(s, i, B) : this.vast(s, B, bio)
    // 最後一定剛好接到 B（浮點誤差也不要）
    const last = plan.route[plan.route.length - 1]
    last.x = B.x
    last.y = B.y
    const ls = plan.segs[plan.segs.length - 1]
    ls.bx = B.x
    ls.by = B.y
    b.x = B.x
    b.y = B.y
    this.use[s.a] = Math.max(this.use[s.a], 1)
    this.use[s.b] = Math.max(this.use[s.b], 1)
    this.order[s.a] = i
    this.order[s.b] = i + 1
    plan.acts.push(o.act)
    plan.legs.push({ kind: s.kind, biome: bio, act: o.act, ax: A.x, ay: A.y, bx: B.x, by: B.y, seg0, seg1: plan.segs.length, deep: o.deep === true, ...(o.box && { box: o.box }) })
  }

  /** 橫的一步 */
  private flat(s: Step, i: number, B: Pt): { act: string; deep: boolean } {
    const { b, steps, use } = this
    const bio = this.bios[i]
    let deep = false
    b.d = this.dirOf(s)
    const band = bandOf(rowOf(s.a))
    b.band = { lo: band.lo, hi: band.hi }
    // 火山：下面那一層的兩個點都沒人用的話，盆地可以往下挖到那一層（火山可以很大；前面幾步不挖，見 CALM）
    if (bio === 'volcano' && rowOf(s.a) > 0 && (!this.many || i >= CALM)) {
      const qa = id(colOf(s.a), rowOf(s.a) - 1)
      const qb = id(colOf(s.b), rowOf(s.a) - 1)
      if (!use[qa] && !use[qb] && !this.inStep(qa) && !this.inStep(qb) && b.chance(0.75)) {
        b.band.lo = bandOf(rowOf(s.a) - 1).lo + 4
        use[qa] = use[qb] = 3
        deep = true
      }
    }
    let act = this.forced.get(i) ?? (bio === 'volcano' ? 'volcano' : b.pick(ACTS_H[bio]))
    // 第一步、最後一步不要太難（起點、終點旁邊）
    if ((i === 0 || i === steps.length - 1) && (act === 'squeeze' || act === 'slalom')) act = 'tunnel'
    if (act === 'volcano') volcanoCave(b, B, deep, i === this.superAt)
    else H_FN[act](b, B)
    this.lean(s.a, b.d)
    this.lean(s.b, -b.d)
    return { act, deep }
  }

  /** 直的一步 */
  private steep(s: Step, i: number, B: Pt): { act: string } {
    const { b, steps } = this
    const ra = bandOf(rowOf(s.a))
    const rb = bandOf(rowOf(s.b))
    b.band = { lo: Math.min(ra.lo, rb.lo), hi: Math.max(ra.hi, rb.hi) }
    b.d = 1
    const next = steps[i + 1]
    const banB = next && next.kind !== 'v' ? [this.dirOf(next)] : []
    const mode = this.hiddenAt.has(s.a) ? 'hidden' : this.decoyAt.has(s.a) ? 'straight' : this.shaftAt.has(i) ? 'shaft' : 'any'
    const v = vertical(b, B, this.bios[i], mode, [this.leanL[s.a] ? -1 : 0, this.leanR[s.a] ? 1 : 0].filter((v) => v !== 0), banB)
    this.lean(s.a, v.leanA)
    this.lean(s.b, v.leanB)
    return { act: v.act }
  }

  /** 超大洞窟、井 */
  private vast(s: Step, B: Pt, bio: Biome): { act: string; box: Box } {
    const { b } = this
    const cs = s.block!.map(colOf)
    const rs = s.block!.map(rowOf)
    const box = {
      x0: Math.min(...cs) * CW - 24, x1: Math.max(...cs) * CW + 24,
      y0: bandOf(Math.min(...rs)).lo + 6, y1: bandOf(Math.max(...rs)).hi - 6,
    }
    b.d = this.dirOf(s) || 1
    if (s.tall) abyss(b, B, box, bio)
    else vast(b, B, box, bio, this.many)
    for (const q of s.block!) this.use[q] = 2
    // 從洞窟的入口、出口岔出去的支線會跟洞窟疊在一起
    for (const k of [s.a, s.b]) for (const side of [1, -1]) this.lean(k, side)
    return { act: 'vast', box }
  }

  /** 終點：海底據點前面的房間（在往前的方向）；最後才照真的岩壁多挖一點、放據點（marks.ts） */
  finish(): void {
    const { b, plan, G, steps } = this
    const sl = steps[steps.length - 1]
    const dl = this.dirOf(sl)
    const gx = G.x[sl.b]
    const gy = G.y[sl.b]
    plan.goal = { x: gx, y: gy }
    const floor = gy - ED - 7
    const gx0 = gx - dl * 34
    const gx1 = gx + dl * (ER + 20)
    b.room({ x0: Math.min(gx0, gx1), x1: Math.max(gx0, gx1), y0: floor, y1: gy + EU + 7, r: 7, rough: 0 })
    plan.home = { x: gx + dl * (ER + 7), y: floor, dir: dl, s: 1 }
    this.lean(sl.b, dl)
  }

  // ── 支線 ──
  private inIce(x: number, y: number): boolean {
    return this.plan.zones.some((z) => z.ice > 0 && x > z.x0 && x < z.x1 && y > z.y0 && y < z.y1)
  }

  /** 從 k 沿著格子往 q 做一條死路（盡頭是小房間）；frac：走到多遠 */
  private deadEnd(kind: SpurKind, k: number, q: number, pad: number, frac: number): void {
    const { b } = this
    const A = this.at(k)
    const Q = this.at(q)
    if (rowOf(k) === rowOf(q)) {
      const bd = bandOf(rowOf(k))
      b.band = { lo: bd.lo, hi: bd.hi }
      const d = Math.sign(Q.x - A.x)
      const ex = A.x + (Q.x - A.x) * frac
      const ey = A.y + (Q.y - A.y) * frac
      // 彎一下：中間一點
      const mx = A.x + (ex - A.x) * b.range(0.35, 0.65)
      const [lo, hi] = b.yr(pad)
      const ra = MAX_SLOPE * Math.abs(mx - A.x)
      const re = MAX_SLOPE * Math.abs(ex - mx)
      const my = clamp(clamp((A.y + ey) / 2 + b.range(-6, 6), Math.max(lo, A.y - ra), Math.min(hi, A.y + ra)), ey - re, ey + re)
      const sp = b.spur(kind, A.x, A.y, [[mx, my, pad, 4], [ex, ey, pad, 3]])
      for (const s of sp.segs) b.decorate(s, 10, this.inIce(s.ax, s.ay))
      b.pocket(ex, ey, b.chance(0.7), this.inIce(ex, ey), d)
    } else {
      const ra = bandOf(rowOf(k))
      const rb = bandOf(rowOf(q))
      const ey = A.y + (Q.y - A.y) * Math.max(frac, 0.75)
      b.band = { lo: Math.min(ra.lo, rb.lo), hi: Math.max(ra.hi, rb.hi) }
      const sp = b.spur(kind, A.x, A.y, [[A.x, ey, b.range(1.8, 3), b.range(1.6, 2.6), 'shaft']])
      b.wallKey(A.x, (A.y + ey) / 2, sp.segs[0].padX, this.inIce(A.x, A.y))
      // 盡頭的小房間在 q 那一層
      b.band = { lo: rb.lo, hi: rb.hi }
      b.pocket(A.x, ey, b.chance(0.7), this.inIce(A.x, ey), 0)
      if (ey > A.y) b.nook(A.x, ey, EL + sp.segs[0].padX)
    }
    this.use[q] = 3
    this.edges.add(edgeKey(k, q))
  }

  /** k 在格子上的鄰居：第幾個點、在左邊（-1）還是右邊（1；上下是 0） */
  private nbrs(k: number): [number, number][] {
    const c = colOf(k)
    const r = rowOf(k)
    const out: [number, number][] = []
    if (c > 0) out.push([id(c - 1, r), -1])
    if (c < COLS - 1) out.push([id(c + 1, r), 1])
    if (r > 0) out.push([id(c, r - 1), 0])
    if (r < this.def.layers - 1) out.push([id(c, r + 1), 0])
    return out
  }

  /** k 往上（下）有沒有路線的井、斜的通道 */
  private vertUsed(k: number, q: number): boolean {
    const { y } = this.G
    return this.steps.some((s) => s.kind === 'v' && (s.a === k || s.b === k) && Math.sign(y[s.a === k ? s.b : s.a] - y[k]) === Math.sign(y[q] - y[k]))
  }

  private routeNodes(): number[] {
    return [...this.order.keys()].filter((k) => this.order[k] >= 0)
  }

  /** 繞一小圈：路線上相鄰（格子上）、但路線上隔了三到十二步的兩個點，中間多一條路（要先做：假路、死路會佔掉點旁邊的方向） */
  loops(): void {
    const { use, order, edges } = this
    let loops = 0
    for (const k of shuffle(this.b, this.routeNodes())) {
      if (loops >= 2) break
      if (use[k] === 2) continue
      for (const [q, side] of this.nbrs(k)) {
        if (order[q] < 0 || use[q] === 2 || edges.has(edgeKey(k, q))) continue
        const gap = order[q] - order[k]
        if (gap < 3 || gap > 12) continue
        if (side !== 0) this.flatLoop(k, q, side)
        else if (!this.steepLoop(k, q)) continue
        edges.add(edgeKey(k, q))
        loops++
        break
      }
    }
  }

  private flatLoop(k: number, q: number, side: number): void {
    const { b } = this
    const A = this.at(k)
    const Q = this.at(q)
    const bd = bandOf(rowOf(k))
    b.band = { lo: bd.lo, hi: bd.hi }
    const mx = (A.x + Q.x) / 2 + b.range(-15, 15)
    const [lo, hi] = b.yr(3.5)
    const my = clamp((A.y + Q.y) / 2 + b.range(-5, 5), lo, hi)
    const sp = b.spur('loop', A.x, A.y, [[mx, my, b.range(3, 4.5), 4], [Q.x, Q.y, b.range(3, 4.5), 4]])
    for (const s of sp.segs) b.decorate(s, 12)
    this.lean(k, side)
    this.lean(q, -side)
  }

  /** 直的：先橫的再直的（井在兩個點中間）；兩個點上下那個方向都沒有路線的井。放不下是 false */
  private steepLoop(k: number, q: number): boolean {
    const { b, G, decoyAt } = this
    const A = this.at(k)
    const Q = this.at(q)
    // 繞一圈的路兩頭本來就接在路線上：跟兩個點旁邊的路（斜的井、房間）疊在一起也沒關係，只要不碰到假路
    // （假路要是死的）。橫的一定不會同一邊（假路往沒人用的格子，這裡往路線上的點），直的要看
    const dk = decoyAt.has(k) ? Math.sign(G.x[decoyAt.get(k)!] - A.x) : 0
    const dq = decoyAt.has(q) ? Math.sign(G.x[decoyAt.get(q)!] - Q.x) : 0
    if (this.vertUsed(k, q) || this.vertUsed(q, k)) return false
    // 井在兩個點中間；往那邊會碰到假路的話，井放在那個點的正上方（正下方）
    const opts = [A.x + (Q.x - A.x) * b.range(0.3, 0.7), A.x, Q.x]
    const xs = opts.find((x) => (dk === 0 || sgn(x - A.x) !== dk) && (dq === 0 || sgn(x - Q.x) !== dq))
    if (xs === undefined) return false
    const ra = bandOf(rowOf(k))
    const rb = bandOf(rowOf(q))
    b.band = { lo: Math.min(ra.lo, rb.lo), hi: Math.max(ra.hi, rb.hi) }
    const pts: [number, number, number, number, SegKind?][] = []
    if (xs !== A.x) pts.push([xs, A.y, 3.5, 4])
    pts.push([xs, Q.y, b.range(2, 3), b.range(2, 3), 'shaft'])
    if (Q.x !== xs) pts.push([Q.x, Q.y, 3.5, 4])
    b.spur('loop', A.x, A.y, pts)
    this.lean(k, sgn(xs - A.x))
    this.lean(q, sgn(xs - Q.x))
    return true
  }

  /**
   * 發光的路標（Lume）：在 (x, y) 這一段通道兩邊的岩壁上各放一圈（vert：豎的通道，岩壁在左右；橫的在上下）。pad：這一段的寬（Seg.padX、padY）。
   * 岩壁大概在核心（EL、ER、ED、EU）再往外 pad 的地方；看得到的洞穴比核心寬一點，所以圈要有 LUME_R 那麼大。
   * 不用亂數（位置照路線算）：前面的地形、危險、之後的礦脈區、斷崖都不會因此改變
   */
  private lume(x: number, y: number, vert: boolean, pad: number): void {
    const { plan } = this
    if (vert) plan.lumes.push({ x: x - EL - pad, y, r: LUME_R }, { x: x + ER + pad, y, r: LUME_R })
    else plan.lumes.push({ x, y: y + EU + pad, r: LUME_R }, { x, y: y - ED - pad, r: LUME_R })
  }

  /** 轉角直直往前的假路（跟進來的那一段一樣寬，看起來路還沒完）；隱藏通道：井口兩邊尖石夾著、一團泥沙遮著 */
  decoys(): void {
    const { b, plan, G, steps, order, decoyAt, hiddenAt } = this
    for (const [k, q] of decoyAt) {
      const inSeg = plan.segs.find((s) => Math.abs(s.bx - G.x[k]) < 0.01 && Math.abs(s.by - G.y[k]) < 0.01 && s.ax !== s.bx)
      const pad = clamp(inSeg?.padY ?? 4, 3.5, 6)
      this.deadEnd('decoy', k, q, pad, b.range(0.55, 0.85))
      this.lean(k, Math.sign(G.x[q] - G.x[k]))
      // 真正的路（轉角正上方、正下方那口井）的井口往裡 6、16 公尺：關了燈看得到「路往這邊轉」（假路那邊沒有）
      const st = steps[order[k]]
      const dir = Math.sign(G.y[st.b] - G.y[st.a])
      const sh = plan.segs.find((s) => s.kind === 'shaft' && Math.abs(s.ax - G.x[k]) < 0.01 && Math.abs(s.ay - G.y[k]) < 0.01)
      const wall = dir > 0 ? G.y[k] + EU + pad : G.y[k] - ED - pad
      for (const d of [6, 16]) this.lume(G.x[k], wall + dir * d, true, sh?.padX ?? 2)
      if (hiddenAt.has(k)) {
        for (const side of [-1, 1]) {
          const x = G.x[k] + (side < 0 ? -EL : ER) + side * ((sh?.padX ?? 1.5) + b.range(0.5, 2.5))
          const reach = Math.min(pad + 0.8, b.range(3, 6))
          plan.spikes.push({ x, base: wall + dir * 5, tip: wall - dir * reach, w: b.range(2, 3.5), bend: 0, ice: false })
        }
        plan.veils.push({ x: G.x[k], y: wall - dir * 2, rx: b.range(10, 15), ry: b.range(6, 9), d: b.range(1.0, 1.4) })
      }
    }
  }

  /**
   * 超大洞窟的出口：牆在聲納範圍外面、出口在不一樣的高度，要發聲納找。下一段路線離洞窟的終點 20、32、44 公尺的地方
   * （洞窟的牆大約在終點外面二十幾公尺）各放一對路標：關了燈，遠遠看得到出口那一圈岩壁在發光
   */
  exits(): void {
    const { plan } = this
    plan.legs.forEach((lg, i) => {
      const nx = plan.legs[i + 1]
      if (lg.kind !== 'vast' || !nx) return
      const at = [20, 32, 44]
      let run = 0
      let n = 0
      for (let si = nx.seg0; si < nx.seg1 && n < at.length; si++) {
        const s = plan.segs[si]
        const len = Math.hypot(s.bx - s.ax, s.by - s.ay)
        const vert = Math.abs(s.by - s.ay) > Math.abs(s.bx - s.ax)
        for (; n < at.length && run + len >= at[n]; n++) {
          const f = len > 0 ? (at[n] - run) / len : 0
          this.lume(s.ax + (s.bx - s.ax) * f, s.ay + (s.by - s.ay) * f, vert, vert ? s.padX : s.padY)
        }
        run += len
      }
    })
  }

  /** 旁邊的死路：路線上的點往沒人用的格子岔出去（那個方向沒有別的東西） */
  deadEnds(): void {
    const { b, use, leanL, leanR } = this
    const want = 4 + Math.floor(b.rnd() * 4)
    let got = 0
    for (const k of shuffle(b, this.routeNodes())) {
      if (got >= want) break
      if (use[k] === 2) continue
      for (const [q, side] of shuffle(b, this.nbrs(k))) {
        if (use[q] !== 0 || this.edges.has(edgeKey(k, q))) continue
        if ((side < 0 && leanL[k]) || (side > 0 && leanR[k])) continue
        if (side === 0 && this.vertUsed(k, q)) continue
        this.deadEnd('dead', k, q, b.range(2.5, 4), b.range(0.6, 0.95))
        this.lean(k, side)
        got++
        break
      }
    }
  }

  /** 零星的熱泉、窄口：哪一種環境都可能有（危險不會只在固定的段落） */
  sprinkle(): void {
    const { b, plan } = this
    for (const s of plan.segs) {
      if (s.kind !== 'run' || Math.abs(s.bx - s.ax) < 30 || Math.abs(s.by - s.ay) > Math.abs(s.bx - s.ax) * 0.3) continue
      if (b.chance(0.1)) {
        const x = s.ax + (s.bx - s.ax) * b.range(0.3, 0.7)
        if (!plan.vents.some((v) => Math.abs(v.x - x) < 25 && Math.abs(v.y - yOn(s, x)) < 40)) {
          b.vent(x, b.floor(s, x), Math.max(0.5, s.padY - 1.5), b.range(0.2, 0.7))
        }
      } else if (b.chance(0.08)) b.keyhole(s, s.ax + (s.bx - s.ax) * b.range(0.3, 0.7))
    }
  }
}

function build(seed: number, def: LevelDef, salt: number, forceUp: boolean, forceDown: boolean): LevelPlan {
  const l = new Layout(seed, def, salt)
  l.start()
  l.corners()
  l.assign(forceUp, forceDown)
  l.steps.forEach((s, i) => l.lay(s, i))
  l.finish()
  l.loops()
  l.decoys()
  l.exits()
  l.deadEnds()
  l.sprinkle()
  combos(l.b)
  return l.b.plan
}

/**
 * 濁水的範圍再少一點：每一片濁水（一段一段的區域接起來的一整片）朝外的兩頭各往內縮 MURK_TRIM 公尺
 * （橫的往左右縮、直的往上下縮；跟別段濁水接著的那一頭不縮，中間不會斷開），進濁水之前、出來以後多一段清的水。
 * 照路線量（種子 1～8）：濁水從路線的 21% 降到 16% 左右。不用亂數：地形、危險的位置都不變
 */
const MURK_TRIM = 45
export const isMurk = (z: Zone): boolean => z.fog >= 0.4 && z.style !== STYLE.ICE
function trimMurk(plan: LevelPlan): void {
  const murk = plan.zones.filter(isMurk)
  // 先看每一頭有沒有接著別段濁水（全部看完再縮：縮了一段不影響旁邊那段的判斷）
  const cut = murk.map((z) => {
    const wide = z.x1 - z.x0 >= z.y1 - z.y0
    const touch = (lo: number, hi: number, side: 'x0' | 'x1' | 'y0' | 'y1'): boolean => murk.some((o) => o !== z &&
      (wide ? o.y0 < z.y1 && o.y1 > z.y0 : o.x0 < z.x1 && o.x1 > z.x0) &&
      (side === 'x0' || side === 'x1' ? o.x0 < hi && o.x1 > lo : o.y0 < hi && o.y1 > lo))
    const len = wide ? z.x1 - z.x0 : z.y1 - z.y0
    // 縮完至少留 40 公尺
    const t = Math.max(0, Math.min(MURK_TRIM, (len - 40) / 2))
    return wide
      ? [touch(z.x0 - 20, z.x0 + 20, 'x0') ? 0 : t, touch(z.x1 - 20, z.x1 + 20, 'x1') ? 0 : t, 0, 0]
      : [0, 0, touch(z.y0 - 20, z.y0 + 20, 'y0') ? 0 : t, touch(z.y1 - 20, z.y1 + 20, 'y1') ? 0 : t]
  })
  murk.forEach((z, k) => {
    z.x0 += cut[k][0]
    z.x1 -= cut[k][1]
    z.y0 += cut[k][2]
    z.y1 -= cut[k][3]
  })
}

/**
 * 起點是安全的地方（剛開始、R 重來的時候不會一出來就被沖走、被噴到）：起點附近 SAFE 公尺以內的熱泉拿掉，
 * 有海流、濁流、很冷的水域把靠起點的那一邊往外縮（一開始就是濁水、冰層的話，開一小段才進去）
 */
const SAFE = 30
function safeStart(plan: LevelPlan): void {
  const { x, y } = plan.start
  plan.vents = plan.vents.filter((v) => Math.hypot(v.x - x, v.y - y) > SAFE)
  for (const z of plan.zones) {
    if (z.fx === 0 && z.fy === 0 && z.surge <= 0 && z.cold <= 0) continue
    // zoneW：左右 15、上下 10 公尺慢慢變；起點在權重 0 的地方
    if (x < z.x0 - 15 || x > z.x1 + 15 || y < z.y0 - 10 || y > z.y1 + 10) continue
    const cands = [
      { d: x - (z.x0 - 15), f: (): void => void (z.x0 = x + SAFE) },
      { d: z.x1 + 15 - x, f: (): void => void (z.x1 = x - SAFE) },
      { d: y - (z.y0 - 10), f: (): void => void (z.y0 = y + SAFE) },
      { d: z.y1 + 10 - y, f: (): void => void (z.y1 = y - SAFE) },
    ]
    // 往最近的那一邊縮（縮完範圍還在的話）
    cands.sort((a, b) => a.d - b.d)
    cands[0].f()
  }
  plan.zones = plan.zones.filter((z) => z.x1 > z.x0 && z.y1 > z.y0)
  plan.cliffs = plan.cliffs.filter((c) => x < c.x0 - SAFE || x > c.x1 + SAFE || y < c.yb - SAFE || y > c.yt + SAFE)
}

export interface Box {
  x0: number
  x1: number
  y0: number
  y1: number
}
/** 這幾段路佔的範圍（看得到的洞穴） */
export function boxOf(ss: Seg[]): Box {
  const o = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }
  for (const s of ss) {
    o.x0 = Math.min(o.x0, Math.min(s.ax, s.bx) - EL - s.padX)
    o.x1 = Math.max(o.x1, Math.max(s.ax, s.bx) + ER + s.padX)
    o.y0 = Math.min(o.y0, Math.min(s.ay, s.by) - ED - s.padY)
    o.y1 = Math.max(o.y1, Math.max(s.ay, s.by) + EU + s.padY)
  }
  return o
}
/** 這種環境的每一格路段佔的範圍 */
const legBoxes = (plan: LevelPlan, bio: Biome): Box[] => plan.legs.filter((l) => l.biome === bio).map((l) => boxOf(plan.segs.slice(l.seg0, l.seg1)))
const iceBoxes = (plan: LevelPlan): Box[] => legBoxes(plan, 'ice')
const iceMemo = new WeakMap<LevelPlan, readonly Box[]>()
/** 同上，給畫面用（每一格都要問，所以記著；藍圖做好以後才能用） */
export function iceAreas(plan: LevelPlan): readonly Box[] {
  let a = iceMemo.get(plan)
  if (!a) iceMemo.set(plan, (a = iceBoxes(plan)))
  return a
}

/**
 * 範圍 z 退到離 boxes（冰、地熱的路段，火山、熱泉推得到的地方）左右 gx、上下 gy 公尺以外（往剩下最多的那個方向縮，
 * 縮完至少要剩 minW 寬、minH 高）。沒有方向可以縮的話回傳 false
 */
export function leave(z: Box, boxes: Box[], gx: number, gy: number, minW = 0, minH = 0): boolean {
  for (const c of boxes) {
    if (z.x0 >= c.x1 + gx || z.x1 <= c.x0 - gx || z.y0 >= c.y1 + gy || z.y1 <= c.y0 - gy) continue
    const w = z.x1 - z.x0
    const h = z.y1 - z.y0
    // 往左、右、上、下縮各剩多長
    const left = [z.x1 - c.x1 - gx, c.x0 - gx - z.x0, z.y1 - c.y1 - gy, c.y0 - gy - z.y0]
    const keep = left.map((v, i) => (v < (i < 2 ? minW : minH) ? 0 : v / (i < 2 ? w : h)))
    const k = keep.indexOf(Math.max(...keep))
    if (keep[k] <= 0) return false
    if (k === 0) z.x0 = c.x1 + gx
    else if (k === 1) z.x1 = c.x0 - gx
    else if (k === 2) z.y0 = c.y1 + gy
    else z.y1 = c.y0 - gy
  }
  return true
}

/**
 * 火山會把船推去撞岩壁的範圍（船的原點在裡面就會）：左右 THROW_R0 + THROW_R1 × 大小^0.6 公尺（小的寄生火山 30、普通的 50 左右、
 * 超級火山 80），上下從山腳到噴發柱的頂端（THROW_H × 大小：env.ts 的 PLUME_H × 最強的時候 1.12 倍）或洞頂。
 * 用真的船量的：停在路線上不動、只留火山，12 關一千多個位置，被噴到會撞上岩壁的 99% 都在這個範圍裡
 */
const THROW_R0 = 10
const THROW_R1 = 30
const THROW_H = 62
/**
 * 熱泉會把船推去撞岩壁的範圍：左右 VENT_R 公尺，上下從煙囪的根到噴得到的高度。
 * 也是用真的船量的（停在路線上不動被噴）：橫著差 20 公尺偶爾還會撞到，24 公尺以外完全推不動；
 * 再加上熱泉接到真的地板上的時候最多往旁邊挪 7 公尺（settle.ts，比這裡晚做）
 */
const VENT_R = 30
/** 路線、支線在火山、熱泉推得到的範圍裡的每一截：那裡的船碰得到的岩壁 */
export function throwBoxes(plan: LevelPlan): Box[] {
  const zones: Box[] = plan.volcanoes.map((v) => {
    const r = THROW_R0 + THROW_R1 * v.s ** 0.6
    return { x0: v.x - r, x1: v.x + r, y0: v.floor, y1: Math.min(v.top, v.y + THROW_H * v.s) }
  })
  for (const v of plan.vents) if (v.dir > 0) zones.push({ x0: v.x - VENT_R, x1: v.x + VENT_R, y0: v.floor - 6, y1: v.y + v.h })
  const out: Box[] = []
  const segs = allSegs(plan)
  for (const z of zones) {
    for (const s of segs) {
      const c = cutSeg(s, z)
      if (c) out.push(boxOf([c]))
    }
  }
  return out
}
/** 路線的一段 s 在長方形 z 裡的那一截（整段都在外面是 null） */
function cutSeg(s: Seg, z: Box): Seg | null {
  const dx = s.bx - s.ax
  const dy = s.by - s.ay
  let k0 = 0
  let k1 = 1
  for (const [p, d, lo, hi] of [[s.ax, dx, z.x0, z.x1], [s.ay, dy, z.y0, z.y1]]) {
    if (d === 0) {
      if (p < lo || p > hi) return null
      continue
    }
    k0 = Math.max(k0, Math.min((lo - p) / d, (hi - p) / d))
    k1 = Math.min(k1, Math.max((lo - p) / d, (hi - p) / d))
  }
  return k0 > k1 ? null : { ...s, ax: s.ax + k0 * dx, ay: s.ay + k0 * dy, bx: s.ax + k1 * dx, by: s.ay + k1 * dy }
}

/** 礦脈、帶電礦石離冰的路段至少幾公尺；帶電礦石離地熱的路段、火山和熱泉推得到的地方也是（邊上 CHG_EDGE 公尺慢慢變少，所以那裡一叢都沒有） */
export const ORE_GAP = 12
/** 超大的冰洞裡海流只留這麼多（跟一般的冰洞一樣緩） */
const ICE_CALM = 0.3
/**
 * 冰洞裡只有冷泉：前景的冰牆（icewall.ts）已經擋掉大半的視線，再疊上別的危險太難（以前冰洞裡會有一整段帶電礦石）。
 * 礦脈、斷崖、帶電礦石放的時候就避開冰的路段（ores、cliffs、charges）；這裡清掉剩下的：零星的熱泉、
 * 泥沙團；隔壁水域伸進來的濃煙、濁水、海流退到外面（水域的邊上左右 15、上下 10 公尺慢慢變，見 env.ts 的 zoneW）。
 * 不用亂數：地形、別的路段的危險都不變
 */
function iceAlone(plan: LevelPlan): void {
  const ice = iceBoxes(plan)
  const near = (x: number, y: number, r: number): boolean => ice.some((c) => x > c.x0 - r && x < c.x1 + r && y > c.y0 - r && y < c.y1 + r)
  // 根、噴口只要有一個在冰洞裡就不行：貼到真的地板以後（settle.ts），根可能在冰洞的範圍外面、噴口還在裡面
  plan.vents = plan.vents.filter((v) => v.dir < 0 || !(near(v.x, v.floor, 0) || near(v.x, v.y, 0)))
  plan.veils = plan.veils.filter((v) => !near(v.x, v.y, 0))
  plan.zones = plan.zones.filter((z) => {
    const harsh = z.smoke > 0 || z.fog >= 0.3 || z.surge > 0 || Math.hypot(z.fx, z.fy) > 1
    return !harsh || leave(z, ice, 15, 10)
  })
}

/**
 * 以前這裡沿著 s 每隔一段放一團會纏住螺旋槳的東西（濁水的漂流網，濁水、洞穴的纏絲水母），都拿掉了：太容易纏到，
 * 一直停下來修很煩；而且這裡是外星球的深海，不會有水母。類似的生物等以後做怪物系統再一起加。
 * 現在只把那時候用掉的亂數照樣用掉（一團 5 個）：後面的熱泉、礦脈、斷崖、帶電礦石才不會全部換位置
 */
function skipSnags(b: Builder, s: Seg, chance: number, gap0: number, gap1: number): void {
  const end = Math.max(s.ax, s.bx) - 6
  for (let x = Math.min(s.ax, s.bx) + b.range(8, gap0); x < end; x += b.range(gap0, gap1)) {
    if (b.chance(chance)) for (let k = 0; k < 5; k++) b.rnd()
  }
}

/**
 * 加上去的海流只在這一段的中間：兩端各縮 COMBO_TRIM 公尺（海流的邊緣還有 15 公尺慢慢變），不會蓋到接著的豎井、轉角
 * （在豎井裡被橫的海流推著很難對準）。縮完太短就不要了
 */
const COMBO_TRIM = 25
function inner(b: Builder, z: Zone): void {
  z.x0 += COMBO_TRIM
  z.x1 -= COMBO_TRIM
  if (z.x1 - z.x0 < 30) b.plan.zones.splice(b.plan.zones.indexOf(z), 1)
}

/**
 * 危險的組合（整個關卡排好以後最後才加，前面的地形、危險不會因為這裡多用了亂數而改變）：
 * - 濁水不加：看不清楚，加上本來就有的海流，已經夠難
 * - 火山 + 強烈的海流（快一半的火山盆地；豎井、轉角不放）：被沖向噴發柱，或要頂著海流抓噴發的空檔
 * - 冰洞不加：前景的冰牆已經擋掉大半的視線，只留冷泉（iceAlone）
 * - 地熱 + 側流（四成的橫的地熱段）：一邊被熱水柱往上推、一邊被海流推向下一根
 * - 窄縫、蛇行裡的熱泉（四成）：很窄的地方還被往上推
 * 都避開起點（safeStart），也不會放進核心的岩石裡（危險是水裡的東西，核心一定是水）
 */
function combos(b: Builder): void {
  const plan = b.plan
  for (const leg of plan.legs) {
    const segs = plan.segs.slice(leg.seg0, leg.seg1 + 1).filter((s) => s.ax !== s.bx)
    if (segs.length === 0) continue
    const flat = segs.filter((s) => s.kind !== 'shaft' && Math.abs(s.bx - s.ax) >= 20)
    if (leg.biome === 'murk') {
      for (const s of flat) skipSnags(b, s, 0.5, 34, 66)
    } else if (leg.biome === 'volcano') {
      // 只放在橫的火山盆地（豎井、轉角被海流沖著很難對準）
      if (leg.act === 'volcano' && leg.kind !== 'v' && flat.length > 0 && b.chance(0.45)) {
        const fx = (b.chance(0.5) ? 1 : -1) * b.range(3, 6.5)
        inner(b, b.zone(flat, { fx, fy: b.range(-0.8, 0.8), gust: b.range(0.5, 0.9) }, 2))
      }
    } else if (leg.biome === 'ice') {
      // 冰洞裡只有冷泉（iceAlone）。以前這裡會加濃霧、水母：亂數照樣用掉，後面別的路段的危險才不會跟著換位置
      if (b.chance(0.5)) for (let k = 0; k < 3; k++) b.rnd()
      if (b.chance(0.35)) for (const s of flat) skipSnags(b, s, 0.35, 40, 70)
    } else if (leg.biome === 'vent') {
      if (leg.kind === 'h' && flat.length > 0 && b.chance(0.4)) {
        inner(b, b.zone(flat, { fx: (b.chance(0.5) ? 1 : -1) * b.range(2.5, 4.5), gust: b.range(0.4, 0.8) }, 2))
      }
    } else if (leg.act === 'squeeze' || leg.act === 'slalom') {
      if (b.chance(0.4)) {
        const sq = segs.filter((s) => s.kind === 'squeeze')
        for (let k = 0; k < 1 + (b.chance(0.4) ? 1 : 0) && sq.length > 0; k++) {
          const s = sq[Math.floor(b.rnd() * sq.length)]
          const x = s.ax + (s.bx - s.ax) * b.range(0.25, 0.75)
          if (!plan.vents.some((v) => Math.abs(v.x - x) < 18 && Math.abs(v.y - yOn(s, x)) < 30)) b.vent(x, b.floor(s, x), 0.4, b.range(0.15, 0.4), CHATTER)
        }
      }
    } else if (leg.biome === 'cave' && b.chance(0.15)) {
      for (const s of flat) skipSnags(b, s, 0.25, 40, 80)
    }
  }
  ores(b)
  cliffs(b)
  charges(b)
}

/** 一條通道：接在一起的幾段路，在哪種環境 */
interface Passage {
  ss: Seg[]
  biome: Biome
}
/** 橫的路段切成一條一條的通道：豎井、窄縫的地方斷開（窄縫前面、後面各算一條） */
function passages(segs: Seg[], biome: Biome): Passage[] {
  const out: Passage[] = [{ ss: [], biome }]
  for (const s of segs) {
    if (s.kind === 'shaft' || s.kind === 'squeeze') out.push({ ss: [], biome })
    else out[out.length - 1].ss.push(s)
  }
  return out.filter((p) => p.ss.length > 0)
}
/** 這幾段路最左邊、最右邊在哪裡 */
const endsOf = (ss: Seg[]): [number, number] => [Math.min(...ss.map((s) => Math.min(s.ax, s.bx))), Math.max(...ss.map((s) => Math.max(s.ax, s.bx)))]
/** 這幾段路在 x0～x1 之間：路線最低、最高在哪裡（一段是直的，看兩頭就好），上下最寬多少，蓋到幾公尺 */
function spanOf(ss: Seg[], x0: number, x1: number): { lo: number; hi: number; pad: number; cover: number } {
  const o = { lo: Infinity, hi: -Infinity, pad: 0, cover: 0 }
  for (const s of ss) {
    const a = Math.max(x0, Math.min(s.ax, s.bx))
    const b = Math.min(x1, Math.max(s.ax, s.bx))
    if (a > b) continue
    o.lo = Math.min(o.lo, yOn(s, a), yOn(s, b))
    o.hi = Math.max(o.hi, yOn(s, a), yOn(s, b))
    o.pad = Math.max(o.pad, s.padY)
    o.cover += b - a
  }
  return o
}

/**
 * 帶電的礦石區：每一格路線（不放第一格、超大洞窟）照它是橫的還是豎井擲一次；橫的、豎井各補到 CHG_WANT 塊（有地方放的話），
 * 各最多 CHG_MAX_EACH 塊、一條通道最多一塊。礦脈區（吸收聲波的礦石）那幾格不放：兩種礦石疊在一起分不出來。
 * 有 CHG_WHOLE 的機會整條隧道（橫的那一整串、整根豎井）都是；不然橫的佔一段（CHG_W0～CHG_W1 公尺），豎井佔一段高度。
 * 整條都是也躲得掉：窄縫、很窄的豎井（隱藏通道）不放（只比船寬一點點，擠過去一定碰到），其他的通道小心開不會碰到岩壁。
 * 火山推得到的地方也不放（使用者要求：火山在窄的地方不要搭配帶電的礦石）：小心開也沒用，一噴就被推去撞。
 * 以前 40 關裡這種位置停著被噴，四、五個就有一個會觸電。
 * 地熱的路段、零星的熱泉旁邊也不放，同樣的道理（使用者要求）。
 * 最後才用亂數，前面的地形、危險、礦脈、斷崖都不會變
 */
const CHG_P = { h: 0.3, v: 0.4 } as const
export const CHG_MAX_EACH = 3
/**
 * 橫的、豎井各補到幾塊：冰洞、地熱、火山旁邊都不能放，只剩洞穴和濁水，光靠擲骰子的話常常一關只有一塊。
 * 補到這麼多，經過洞穴、濁水的時候遇到的機會跟以前（地熱也放的時候）差不多，不會因為少了地方就擠在一起
 */
const CHG_WANT = 2
/**
 * 補的時候避開海流比這個強的地方（公尺／秒；緩流大約 1 以下，強海流 2 以上）：
 * 放著不動幾秒就被沖去撞帶電的岩壁，跟熱泉是一樣的問題
 */
const CHG_FLOW = 1.5
const CHG_WHOLE = 0.35
export const CHG_W0 = 60
export const CHG_W1 = 150
/** 豎井的寬（padX）小於這個不放 */
const CHG_NARROW = 2.2
/** 退到冰洞、地熱、火山外面以後至少要剩這麼長（公尺，含往外多的一圈） */
export const CHG_MIN = 40
/**
 * 這條通道裡帶電的是哪一塊：橫的佔左右一段、豎井佔一段高度，有時候整條都是。
 * 太短、冰洞和地熱裡的不放（null；亂數照樣用掉）
 */
function chargeIn(b: Builder, { ss, biome }: Passage, kind: 'h' | 'v'): Charge | null {
  const seed = Math.floor(b.rnd() * 1000)
  const len = b.range(CHG_W0, CHG_W1)
  const at = b.rnd()
  const whole = b.chance(CHG_WHOLE)
  if (biome === 'ice' || biome === 'vent') return null
  let { x0, x1, y0, y1 } = boxOf(ss)
  if (kind === 'h') {
    const [xa, xb] = endsOf(ss)
    if (xb - xa < CHG_W0) return null
    const w = whole ? xb - xa : Math.min(len, xb - xa)
    x0 = xa + (xb - xa - w) * at
    x1 = x0 + w
    const { lo, hi, pad } = spanOf(ss, x0, x1)
    if (!(lo <= hi)) return null
    y0 = lo - ED - pad
    y1 = hi + EU + pad
  } else if (!whole && y1 - y0 > CHG_W1 + 20) {
    // 很長的豎井（不是整根都是的話）只佔一段高度
    const hgt = Math.min(len, y1 - y0)
    y0 = y0 + (y1 - y0 - hgt) * at
    y1 = y0 + hgt
  }
  return { x0, x1, y0, y1, seed, kind }
}

function charges(b: Builder): void {
  const { plan } = b
  const ice = iceBoxes(plan)
  const hot = [...legBoxes(plan, 'vent'), ...throwBoxes(plan)]
  // 能放的通道：橫的（不含窄縫、豎井）、豎井整格（不含很窄的）
  const hs: Passage[] = []
  const vs: Passage[] = []
  plan.legs.forEach((leg, k) => {
    if (k === 0 || leg.kind === 'vast') return
    const segs = plan.segs.slice(leg.seg0, leg.seg1)
    if (leg.kind === 'h') hs.push(...passages(segs, leg.biome))
    else if (segs.length > 0 && !segs.some((s) => s.kind === 'squeeze' || (s.kind === 'shaft' && s.padX < CHG_NARROW))) vs.push({ ss: segs, biome: leg.biome })
  })
  // 往外多一圈：岩壁的起伏、旁邊的鐘乳石也算進去
  const pad = 10
  const put = (p: Passage, kind: 'h' | 'v', calm: boolean): boolean => {
    const c = chargeIn(b, p, kind)
    if (!c) return false
    // 旁邊就是冰洞、熱泉、火山的話往外退一點；退完太短就不放。只沿著通道縮（橫的縮左右、豎井縮上下），
    // 另一個方向最多縮掉外面多的那一圈：不然會剩洞頂上薄薄的一條，碰不到也看不到
    const minW = kind === 'h' ? CHG_MIN : c.x1 - c.x0
    const minH = kind === 'h' ? c.y1 - c.y0 : CHG_MIN
    c.x0 -= pad
    c.x1 += pad
    c.y0 -= pad
    c.y1 += pad
    if (![ice, hot].every((bs) => leave(c, bs, ORE_GAP, ORE_GAP, minW, minH))) return false
    const hit = (o: Box): boolean => o.x0 < c.x1 && o.x1 > c.x0 && o.y0 < c.y1 && o.y1 > c.y0
    if (plan.ores.some(hit) || (calm && plan.zones.some((z) => Math.hypot(z.fx, z.fy) > CHG_FLOW && hit(z)))) return false
    plan.charges.push(c)
    return true
  }
  for (const [list, kind] of [[hs, 'h'], [vs, 'v']] as const) {
    let n = 0
    /** 還可以放的通道（一條最多放一塊；冰洞、地熱裡的不放） */
    let rest = list.filter((p) => p.biome !== 'ice' && p.biome !== 'vent')
    const tryPut = (p: Passage, calm = false): void => {
      if (!put(p, kind, calm)) return
      n++
      rest = rest.filter((o) => o !== p)
    }
    for (const p of list) if (n < CHG_MAX_EACH && b.chance(CHG_P[kind])) tryPut(p)
    /** 不到 want 塊的話從 ok 的通道裡再挑幾次（都不行就算了） */
    const fill = (want: number, ok: (p: Passage) => boolean): void => {
      for (let k = 0; k < 24 && n < want; k++) {
        const from = rest.filter(ok)
        if (from.length > 0) tryPut(from[Math.floor(b.rnd() * from.length)], true)
      }
    }
    // 先挑洞穴；濁水本來就看不清楚、又有海流，一塊都沒有的時候才再往那裡放
    fill(CHG_WANT, (p) => p.biome !== 'murk')
    fill(1, () => true)
  }
}

/**
 * 海中斷崖：每個橫的路段（不放第一格、火山的盆地、熱泉旁邊、太斜的地方）擲一次，一關一到 CLIFF_MAX 個。
 * 寬 30～70 公尺；下緣大部分在通道的底下（一路掉到海底），有時候在通道裡（掉到一半停住，聲納看得到那條起伏的線）。
 * 濁水區的路段又長又平，不管的話大部分斷崖都放在濁水裡、還常常有很強的海流：一開進去分不出是被海流推、
 * 還是在往下掉，而且看不到別的地方的斷崖。所以濁水區的路段機率小一點（CLIFF_MURK），
 * 放的地方又濁、海流又強的話再小一點（CLIFF_BUSY）：還是會同時出現，只是少見。
 * 最後才用亂數，前面的地形、危險都不會變
 */
const CLIFF_P = 0.25
export const CLIFF_MAX = 2
/** 寬多少（公尺）；一段路線裡最高、最低差超過寬的 CLIFF_SLOPE 倍就不放（太斜：斷崖是一團水，路線要大致平的穿過去） */
export const CLIFF_W0 = 30
export const CLIFF_W1 = 70
const CLIFF_SLOPE = 0.3
/**
 * 濁水區的路段：機率乘這個（不管的話一半多的斷崖在濁水區，這樣大約剩三成）。以前濁水都有強海流、CLIFF_BUSY 擋掉一大半，
 * 乘 0.7 就夠；現在大部分的濁水是緩流（MURK_STRONG），冰洞裡又不放斷崖（剩洞穴、濁水可以放），要乘小很多
 */
const CLIFF_MURK = 0.3
/**
 * 放的地方霧超過 BUSY_FOG、海流超過 BUSY_FLOW（公尺／秒）：只有這個機率放得下去。
 * 濁水區大約三成有很強的海流（MURK_STRONG），那幾片的斷崖要過這一關
 */
const CLIFF_BUSY = 0.4
export const BUSY_FOG = 0.5
export const BUSY_FLOW = 3
function cliffs(b: Builder): void {
  const plan = b.plan
  const cold = iceBoxes(plan)
  // 一段路線很短（30～45 公尺），橫的路段裡連在一起的幾段接起來看；豎井、窄縫不放（窄縫一掉就撞上去，躲不了）
  const cand: Passage[] = []
  plan.legs.forEach((leg, k) => {
    if (k > 0 && leg.kind === 'h' && leg.biome !== 'volcano') cand.push(...passages(plan.segs.slice(leg.seg0, leg.seg1 + 1), leg.biome))
  })
  /** 在這個路段裡找一塊放（隨便挑位置；冰洞裡、太斜、旁邊有熱泉、又濁又有強海流（沒抽中）就不放） */
  const put = ({ ss, biome }: Passage): void => {
    const [xa, xb] = endsOf(ss)
    const lo = xa + 12
    const hi = xb - 12
    if (hi - lo < CLIFF_W0) return
    const w = b.range(CLIFF_W0, Math.min(CLIFF_W1, hi - lo))
    const x0 = lo + (hi - lo - w) * b.rnd()
    const x1 = x0 + w
    const yb0 = b.range(-0.3, 1.5)
    const k = b.range(0.8, 1)
    const ph = b.range(0, 2 * Math.PI)
    const busyRoll = b.rnd()
    if (biome === 'ice') return
    const { lo: ylo, hi: yhi, pad, cover } = spanOf(ss, x0, x1)
    // 保險：這一塊要幾乎都在路段上（不然量不到高低）
    if (cover < 0.9 * w || !(yhi - ylo <= CLIFF_SLOPE * w)) return
    if (plan.vents.some((v) => v.x > x0 - 15 && v.x < x1 + 15 && v.y > ylo - 40 && v.y < yhi + 40)) return
    // 又濁、海流又強：大部分不放
    let fog = 0
    let flow = 0
    for (const z of plan.zones) {
      if (z.x1 < x0 || z.x0 > x1 || z.y1 < ylo - ED || z.y0 > yhi + EU) continue
      fog = Math.max(fog, z.fog)
      flow = Math.max(flow, Math.hypot(z.fx, z.fy))
    }
    if (fog > BUSY_FOG && flow > BUSY_FLOW && busyRoll >= CLIFF_BUSY) return
    // 下緣大部分在通道底下（一路掉到海底），有時候在通道裡（掉到一半停住）；上緣在天花板的岩石裡
    const yb = ylo - ED - 2 - pad * yb0
    const yt = yhi + EU + pad + 20
    // 接著的豎井、上面那一層是冰洞：不要碰到
    if (cold.some((c) => x0 < c.x1 && x1 > c.x0 && yb < c.y1 && yt > c.y0)) return
    plan.cliffs.push({ x0, x1, yb, yt, k, ph })
  }
  for (const c of cand) {
    if (plan.cliffs.length >= CLIFF_MAX) break
    if (b.chance(CLIFF_P * (c.biome === 'murk' ? CLIFF_MURK : 1))) put(c)
  }
  // 一關至少一個（挑幾次，都不行就算了；又濁又有強海流的一樣只有 CLIFF_BUSY 的機率，濁水區的路段也只有 CLIFF_MURK：
  // 濁水區的路段又長又多，以前靠強海流擋掉大部分，濁水大多是緩流以後挑中的一半在濁水裡）
  for (let n = 0; n < 64 && plan.cliffs.length === 0 && cand.length > 0; n++) {
    const c = cand[Math.floor(b.rnd() * cand.length)]
    if (c.biome !== 'murk' || b.rnd() < CLIFF_MURK) put(c)
  }
}

/**
 * 礦脈區：每一格路線照它是哪一種（橫的、豎井、超大洞窟）擲一次。一關大約有十五格橫的、十格豎井、一個超大洞窟，
 * 所以超大洞窟的機率高很多：三種差不多一樣常見，一關平均兩塊（至少一塊、最多 ORE_MAX 塊），路線大約一成在礦脈裡。
 * 第一格不放：先看過一般岩壁的回波，進了礦脈才看得出暗了一半。
 * 橫的只佔一段（60～140 公尺），豎井整根，超大洞窟佔一大片（寬的五成五到全部）。
 * 礦石只是岩石換一種（回波弱一半），不會擋路，所以可以放在核心旁邊；最後才用亂數，前面的地形、危險都不會變
 */
const ORE_P = { h: 0.05, v: 0.08, vast: 0.45 } as const
const ORE_MAX = 3
function ores(b: Builder): void {
  const plan = b.plan
  const ice = iceBoxes(plan)
  const pick: number[] = []
  plan.legs.forEach((leg, k) => {
    if (b.chance(ORE_P[leg.kind]) && k > 0 && leg.biome !== 'ice') pick.push(k)
  })
  if (pick.length === 0 && plan.legs.length > 1) {
    // 剛好挑到冰洞的話換下一格
    let k = Math.floor(b.rnd() * (plan.legs.length - 1))
    for (let n = 0; n < plan.legs.length && plan.legs[k + 1].biome === 'ice'; n++) k = (k + 1) % (plan.legs.length - 1)
    pick.push(k + 1)
  }
  while (pick.length > ORE_MAX) pick.splice(Math.floor(b.rnd() * pick.length), 1)
  for (const k of pick) {
    const leg = plan.legs[k]
    const segs = plan.segs.slice(leg.seg0, leg.seg1)
    if (segs.length === 0) continue
    // 先用這一格的通道（看得到的洞穴）圍一個框
    let { x0, x1, y0, y1 } = boxOf(segs)
    const seed = Math.floor(b.rnd() * 1000)
    if (leg.kind === 'vast') {
      // 超大洞窟：整個洞窟（牆在聲納範圍外面），左右佔一大片。碰到的房間裡最大的那個（旁邊可能還有死路盡頭的小房間）
      let r: Room | null = null
      for (const q of plan.rooms) {
        if (q.x0 < x1 && q.x1 > x0 && q.y0 < y1 && q.y1 > y0 && (!r || (q.x1 - q.x0) * (q.y1 - q.y0) > (r.x1 - r.x0) * (r.y1 - r.y0))) r = q
      }
      if (r) {
        const w = (r.x1 - r.x0) * b.range(0.55, 1)
        const c = r.x0 + (r.x1 - r.x0 - w) * b.rnd()
        x0 = c
        x1 = c + w
        y0 = r.y0
        y1 = r.y1
      }
    } else if (leg.kind === 'h' && x1 - x0 > 160) {
      const w = b.range(60, 140)
      const c = x0 + (x1 - x0 - w) * b.rnd()
      x0 = c
      x1 = c + w
    }
    // 往外多一圈：岩壁的起伏、旁邊的鐘乳石也算進去
    const pad = 14
    const o: Ore = { x0: x0 - pad, x1: x1 + pad, y0: y0 - pad, y1: y1 + pad, seed, kind: leg.kind }
    if (leave(o, ice, ORE_GAP, ORE_GAP)) plan.ores.push(o)
  }
}

/** 路線全長（公尺） */
export function routeLength(plan: LevelPlan): number {
  let L = 0
  for (const s of plan.segs) L += Math.hypot(s.bx - s.ax, s.by - s.ay)
  return L
}

/** 全部的段落（路線 + 支線）：地形照這些挖 */
export function allSegs(plan: LevelPlan): Seg[] {
  const out = [...plan.segs]
  for (const sp of plan.spurs) out.push(...sp.segs)
  return out
}
