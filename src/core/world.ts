/**
 * 世界：時間、地形、潛水艇、鏡頭、聲納的 ping、氣泡、魚、回波。step(dt) 往前走一格；畫面（render.ts）只讀不改。
 *
 * 潛水艇刻意做得很簡單（之後做成遊戲再加）：
 * - 左右是推進器（油門 -1～1，有慣性、水的阻力），上下是壓艙水，船頭跟著升降的速度微微抬起、壓低。
 *   手感要跟手：按下去很快就有反應，放開就反推停下來（不會一直滑、一直飄），參數在下面的 THRUST、LIFT…
 * - 碰到岩壁就沿著法向量推出來，往牆裡的速度去掉（不會穿牆；關卡裡撞得太猛會累積損傷，見下面）
 * - 沒在操作的時候自動駕駛：往右巡航，照地形的通道（Terrain.pathY，一定過得去）升降
 * - 自動聲納：每 autoEvery 秒發一次 ping；手動發的話，自動的計時從那時候重新算
 *
 * 關卡（new World(seed, 0, plan)，core/level/）：地形換成照藍圖挖的洞穴，潛水艇停在起點、沒有自動駕駛（放開就停），
 * 開到終點的據點前面那一圈就過關（level.doneAt）。環境（level/env.ts 的 hazardAt）每一步：
 * - 熱泉、噴發柱往上推（冷泉只往下帶一點點、不推斜：鹵水是慢慢沉的，不是噴的），亂流左右甩；噴發的衝擊波一下把潛水艇推開，引擎熄火一兩秒（推力剩三成）、燈一閃一閃
 * - 海流、濁流：水在流，阻力照「相對水」的速度算，放開就被帶著走，要一直開才停得住
 * - 火山灰、濁流裡多出來的阻力（推不動、開不快）
 * - 冷的水裡螺旋槳慢慢結冰，越冷結得越厚（冷泉的鹵水結滿），冰越多推力越小；熱泉、噴發柱附近化得快，離開冷水慢慢化，
 *   全速前進突然換成全速倒車可以把冰震掉一些
 * - 船殼、船底各有一條損傷的量表，不會自己消退：撞岩壁扣船殼（dent），被熱泉、火山從下面噴扣船底（belly）；
 *   哪一條滿了就破在哪一邊，進水（fault.ts 的 BREACH），水到兩成半斷電、沉到底
 */
import { Camera } from './camera'
import { breachSev, CRACK_HL, FAULT, Faults, FLOOD_T, HOLE_R, impactFault, MAUL_ROUNDS, propSev, SPOTS, type FaultKey } from './fault'
import { blow, BLOW_OFF, BLOW_ON, BLOW_T, DAMP_U, hullSpin, K_HS, NSTRIP, planeK, planes, TANK_ARM } from './hydro'
import { hash1 } from './noise'
import { hazardAt, newHaz, newVentNow, newVolcNow, ventNow, volcNow, type Haz } from './level/env'
import { noiseOf } from './level/eyes'
import { HOME } from './level/home'
import { Level } from './level/level'
import { PLATE_LEFT } from './level/loot'
import { GRIP } from './level/maul'
import type { LevelPlan } from './level/plan'
import { Blips, Bubbles, fishNear, type Fish } from './ocean'
import { cast, ECHO_KEEP, ECHO_PINGS, LIFE, Ping, RANGE, replayEcho, ringAmp, SPEED, updateEcho } from './sonar'
import { CRACKS, DECK_H, DOME_U, HITBOX, hullHalf, SAIL_TOP, SAIL_U0, SAIL_U1, toWorld, type SubPose } from './sub'
import type { Alien } from './talk'
import { Terrain, TMAT } from './terrain'

export interface Sub {
  x: number
  y: number
  vx: number
  vy: number
  pitch: number
  prop: number
  propSpeed: number
  /** 油門（-1～1，正的往右：跟方向鍵一樣，不管船頭朝哪邊） */
  throttle: number
  light: boolean
  /** 船頭朝哪邊（1 右、-1 左；轉身的時候已經是要轉過去的那一邊） */
  face: number
  /** 畫面、碰撞用的船身左右比例（SubPose.k = cos 偏航角）：轉身的時候從一邊慢慢變到另一邊 */
  k: number
  /** 船頭往鏡頭多少（SubPose.kz = sin 偏航角）：平常 0，轉身的時候船頭（正的）或船尾（負的）轉向鏡頭 */
  kz: number
}

/**
 * 推進器：加速度 = 油門 × THRUST − 水的阻力（DRAG1 × 速度 + DRAG2 × 速度²）。
 * 這片海不在地球（外星的海洋，環境很極端），潛水艇也是外星的規格：全速大約 21 m/s（約 40 節），
 * 自動駕駛巡航（油門 CRUISE）大約 10 m/s（自由探索的峽谷有幾段很窄，再快會刮到）。最高速度一樣的話，推力、阻力都大一點，速度就比較快跟上油門：手感才不會黏黏的
 */
export const THRUST = 34
export const DRAG1 = 0.6
export const DRAG2 = 0.05
/** 自動駕駛的油門 */
export const CRUISE = 0.33
/** 油門多快跟上操作（每秒）：太慢的話，按下去要等一下才開始加速 */
const THROTTLE_RATE = 6
/** 壓艙水（升降）：按著最快 LIFT / VDRAG（約 11 m/s），不到 1 秒就追上 */
export const LIFT = 14
export const VDRAG = 1.25
/**
 * 手動的時候放開方向鍵：多出來的阻力（反推、排水），滑一下就停。
 * 沒有的話全速放開要滑幾十公尺、放開 ↑ 還會再往上飄，很難停在想要的地方
 */
const BRAKE_X = 0.8
const BRAKE_Y = 3
/** 全速、升降最快多快（公尺／秒；測試、RouteBot 用）：THRUST = DRAG1 × v + DRAG2 × v² 的解、LIFT / VDRAG */
export const TOP_SPEED = (-DRAG1 + Math.sqrt(DRAG1 * DRAG1 + 4 * DRAG2 * THRUST)) / (2 * DRAG2)
export const TOP_LIFT = LIFT / VDRAG
/**
 * 自動駕駛往前看多遠（公尺）：對準這麼遠的通道高度（巡航 10 m/s 大約 1.5 秒以後的地方）。升降反應快，
 * 看太遠的話下坡時會太早往下壓，船尾被後面比較高的地板刮到；看太近的話來不及升降（巡航 9 m/s 的時候 14 公尺剛好）
 */
const SIGHT = 15
/**
 * 轉身：按著反方向超過 TURN_HOLD 秒（而且往船頭的速度比 TURN_V 慢：開很快的時候先煞車）就轉過去，轉 TURN_T 秒。
 * 短短按一下反方向還是倒車（對準、震冰：全速前後切換不會轉身）。轉身是在水裡真的轉過去（偏航角轉半圈）：
 * 每次照雜湊決定船頭轉向鏡頭還是船尾轉向鏡頭（兩種都會出現）。碰撞框照側面看的長度縮（只會比朝左、朝右的時候小）。
 * TURN_HOLD：停著按住反方向，先倒退大約 4 公尺才轉（0.45 秒的時候只退 1 公尺，一按就轉，太敏感）
 */
export const TURN_HOLD = 0.9
export const TURN_V = 2.5
export const TURN_T = 1.3
/** 過關以後自動進港（berth）：滑多快（m/s）、多快跟上、離門多近（公尺）開始轉、轉多快（弧度／秒） */
const BERTH_V = 11
const BERTH_K = 1.8
const BERTH_TURN = 14
const BERTH_W = 1.5
/** 船身加指揮塔、桅杆的上下中間（局部座標 v；龍骨 -4.6，桅杆頂 12.4） */
const BODY_MID = 3.9
/** 地形往上、往下先算多遠（公尺）：聲納的範圍（RANGE）再多一點 */
const NEAR_Y = RANGE + 25
/** 記著的地形塊超過幾塊才去丟掉遠的（附近一圈大約 13 × 6 塊） */
const KEEP_CHUNKS = 130
/**
 * 船身的俯仰照真的潛艇算（數字在 hydro.ts）：潛在水裡的船，浮力的中心（浮心 B）在重心 G 上面 BG = 0.4 公尺，
 * 整艘船像吊在 B 上的鐘擺，斜了 θ 的話被扳回來的力矩 = 重量 × BG × sin θ（造船學叫 pendulum stability）。
 * 角加速度 = 水流的阻力讓船身轉（hullSpin：船身切成 8 段，每段照它那裡的水流、轉動算阻力 × 離重心多遠；
 *            熱泉、噴發柱只噴到一頭那一頭翹起來，整艘泡在一樣快的水裡不轉，轉得快的時候水擋住它）
 *          + 火山彈、衝擊波打在船頭船尾（Haz.tq）
 *          - K_HS × sin(θ - 平衡的角度)（鐘擺；船裡進水的時候積在船尾，平衡的角度跟著變，見 tiltStep）
 *          - DAMP_U × 往前開多快 × 角速度（往前開的時候水平舵、尾翼擋住轉動；斜太多失速就沒了，見 PLANE_STALL）
 *          + 水平舵（hydro.ts 的 planes：舵手把船身扳回平衡的角度，開得越快越有力，斜超過 35° 失速；沒電的時候不能動）
 *          + 緊急吹除（hydro.ts 的 blow：斜超過 30° 的時候吹掉低的那一頭的壓艙水，自動扶正，不用玩家按）。
 * 潛艇的 BG 很小（船身 32 公尺長），光靠鐘擺很軟：停著的時候被噴斜了要十秒左右才回來，還會晃到另一邊；
 * 開著船的話水平舵幾秒就扳平（真的潛艇也是這樣：停著的時候俯仰只能靠水櫃慢慢調）。
 * 被推斜只是畫面上的樣子，不是故障：以前火山會讓船「翻覆」（要 ← → 連按搖平），修了好幾次還是不好玩，拿掉了
 */
/** 俯仰每一小步最多算多久（秒）：一格很久（掉幀）的話切成好幾步算，鐘擺才不會算爆 */
const TILT_DT = 1 / 60
/** 離平衡的角度、角速度都小於這個就直接停在平衡的角度上（才停得下來，不會一直算） */
const TILT_REST = 1e-3
/**
 * 翹起來的船身不能插進岩壁：碰撞框轉過去以後，每個圓最多比平的時候再陷進去多少（公尺）；
 * 從現在的角度一小段一小段（弧度）轉過去試，中間卡住就停在那裡
 */
const TILT_PAD = 0.3
const TILT_STEP = 0.1
/** 現在的角度放不下的時候往平的找：一格多少（弧度，約半度）、最遠找多遠（約 10°；再遠就一大段一大段退） */
const TILT_NUDGE = 0.008
const TILT_NEAR = 0.18
/**
 * 現在的角度多陷進去這麼多（公尺）以內就不動：頂著岩壁的時候差一點點就去找別的角度的話，
 * 夾在兩點中間（往哪邊轉都會讓另一頭插進去）只能一下子退好幾度
 */
const TILT_SLACK = 0.06
/** 夾住了、附近都放不下的時候，陷進去這麼多（公尺）以內還是停在原地（字元畫面上看不太出來；一下子跳好幾度很明顯） */
const TILT_HARD = 0.35
/** 被岩壁扳動的時候最快每秒轉多少（弧度）：船很重，滑過海底的石頭也是幾格慢慢翹起來，不會一格跳好幾度 */
const TILT_SNAP = 2.5
/**
 * 打光：斜得少（跟平常的俯仰差不多）的時候光跟著船轉（查表，比較快）；斜得多才把光轉回世界的方向
 * （光一直從上面來，不然翹到垂直、翻過去的時候從旁邊、下面打光；整艘每個取樣點現算）。中間慢慢換過去
 */
const LIGHT_A0 = 0.22
const LIGHT_A1 = 0.6
/**
 * 結冰：冰會結到「冷度 × ICE_COLD」為止（有點冷的水結一層薄冰、冷泉的鹵水結滿），全速開的時候每秒補上差距的 ICE_RATE；
 * 冰滿的時候推力剩多少（1 - ICE_LOSS）；熱的地方每秒化多少（乘在熱度上）、離開冷水每秒化多少
 */
export const ICE_RATE = 0.12
export const ICE_COLD = 1.3
export const ICE_LOSS = 0.75
const MELT = 0.5
const THAW = 0.035
/** 緊急吹除每秒噴幾顆氣泡 */
const BLOW_N = 70
/** 碰撞最多陷進去多少（公尺） */
const MAX_PEN = 0.2
/**
 * 卡死的保險：按著方向鍵、碰著岩壁、WEDGE_T 秒都沒移動超過 WEDGE_D 公尺，而且往哪個方向動一點都只會陷得更深
 * （真的動不了，不是單純頂著牆），就搬到附近（3 公尺內）最空的地方
 */
const WEDGE_T = 1.2
const WEDGE_D = 0.5
const WEDGE_R = [0.75, 1.5, 3]
/** depenetrate 找位置：16 個方向、搬「多陷的那一段」的幾倍遠 */
const DEPEN_STEP = [1, 2, 4]
const DEPEN_DIR = new Float64Array(32)
for (let a = 0; a < 16; a++) {
  DEPEN_DIR[2 * a] = Math.cos((a / 16) * Math.PI * 2)
  DEPEN_DIR[2 * a + 1] = Math.sin((a / 16) * Math.PI * 2)
}
/** 引擎熄火的時候推力剩多少 */
export const STALL_K = 0.3
/**
 * 船殼溫度：每秒熱 Haz.burn（level/env.ts）、散熱 COOL × 溫度（越熱散得越快）。到 1 過熱停機：推力、升降、
 * 所有的燈（探照燈、艙裡的燈、聲納燈）全關，潛水艇被水帶著走。至少停 SHUT_T 秒，而且要冷卻到 RESTART 以下才重新啟動
 * （還在噴發柱裡的話一直停著，噴完才冷得下來）。熱泉最多熱到 0.4（env.ts 的 VENT_BURN），只有火山會讓船過熱停機
 */
export const COOL = 0.35
/** 冷的水裡散熱快幾倍（1 + COLD_COOL × 冷度）：冰洞裡引擎餘熱再怎麼全速也不會又過熱停機 */
export const COLD_COOL = 2.5
/** 船殼熱到這裡以上就不會結冰，已經冰封的話冰殼也會融開：不會一邊冰封、一邊過熱 */
export const ICE_HOT = 0.5
export const SHUT_T = 6
export const RESTART = 0.7
/**
 * 重新啟動以後 GRACE 秒緊急冷卻：船殼最熱 GRACE_MAX，不會馬上又停機。不然在噴發柱附近重新啟動、還來不及離開
 * 就又被下一次噴到，一直停機、重新啟動（被吹到超級火山上面的時候會這樣一直循環）
 */
export const GRACE = 4
export const GRACE_MAX = 0.9
/**
 * 引擎餘熱：過熱停機重新啟動以後 AFTER_T 秒，馬達還很燙，推進會讓船殼一直熱上去（每秒 AFTER_BURN × 油門²）：
 * 全速一直開大約 5 秒又過熱停機（緊急冷卻 GRACE 秒內最熱 GRACE_MAX，量表停在九成快閃，之後一下子就滿），
 * 半速只熱四分之一，散熱比較快，會慢慢冷下來。玩家自己決定慢慢開讓它冷，還是冒險全速衝出危險區。
 * 為什麼照油門的平方：輕輕開幾乎不熱，越用力熱得越快（只照油門的話半速也剛好停在七成，看不出在冷）
 */
export const AFTER_T = 15
export const AFTER_BURN = 0.43
/** 全速前後切換一次震掉多少冰、隔幾秒才能再震 */
export const SHAKE_ICE = 0.2
export const SHAKE_EVERY = 3
/**
 * 船殼結冰（hullIce 0～1，跟螺旋槳的冰不一樣：整艘船）：只有很冷的地方（冷度 > HULL_COLD：冷泉的鹵水、很冷的冰層）會結，
 * 每秒結 HULL_RATE ×（冷度 − HULL_COLD）。冰越厚推力、升降越小（最多少 HULL_LOSS）；結滿（1）整艘凍住 = 冰封（fault.ts）。
 * 離開很冷的地方每秒化 HULL_THAW（熱泉附近化得快）。冰封的時候冰比水輕，整艘往上浮 FREEZE_RISE（m/s²）
 */
export const HULL_COLD = 0.5
export const HULL_RATE = 0.12
export const HULL_LOSS = 0.45
const HULL_THAW = 0.05
export const FREEZE_RISE = 1.6
/** 冰封修好以後冰剩多少（冰殼震碎了，剩一點還要離開冷水慢慢化）、幾秒內不會再結 */
const HULL_AFTER = 0.15
const HULL_GRACE = 10
/**
 * 火山打到潛水艇（Haz.hit：噴發柱正面、衝擊波、火山彈）超過 HIT_MIN 才算一次撞擊，同一次至少隔 HIT_EVERY 秒才再算。
 * 每次撞擊照雜湊決定有沒有故障、哪一種、多嚴重：越強越容易出事、越嚴重（大部分是輕微的，偶爾很慘）。
 * 船也受損（噴發柱、衝擊波從下面來，扣船底 belly；火山彈扣船殼 dent）：每次加 HIT_DENT × 猛的程度^1.6（最多 HIT_DENT_MAX）：
 * 衝擊波、噴發柱的邊上 3% 左右，火山彈一下 13%，噴發柱正中間兩三成，超級火山特大爆發快一半；停機的時候被噴到也一樣。
 * 量表滿的那一下破洞多嚴重照撞得多猛（換算成撞岩壁的速度：HIT_V0 + HIT_V × 猛的程度）
 */
export const HIT_MIN = 0.3
const HIT_EVERY = 1.2
export const HIT_DENT = 0.16
const HIT_DENT_MAX = 0.5
const HIT_V0 = 4
const HIT_V = 8
/**
 * 熱泉一直噴在船底（Haz.scald）：噴出來的水三百多度、旁邊的海水很冰，鋼板忽冷忽熱會裂，船底慢慢扣（belly），
 * 扣光了從船底裂開（Faults.low），不焊就一直漏水。
 * 使用者的主意：熱泉不再把船掀翻，換成被噴到一定的量要焊船底；船底跟船殼分開算、分開修（撞到的不會害船底破）。
 * 噴滿的時候每秒扣 SCALD；滿 SCALD_TICK 才扣一次，船旁邊的船底那一條隔一下就閃，看得到正在扣、要趕快離開。
 * 比火山慢很多（噴發柱一下兩三成）：完整的船底要噴滿 25 秒才破，路過被噴一下只少一點。
 * 照自動駕駛開 18 關調的：每秒 3% 的話船底只破 2 次（幾乎不會發生），4% 是 6 次。裂多大照 SCALD_V 算（大部分輕微）
 */
export const SCALD = 0.04
export const SCALD_TICK = 0.03
const SCALD_V = 5
/**
 * 被大火山噴穿（wreck；使用者決定的：以前被超級火山正面噴到只是慢慢扣船殼，噴那麼大一下看起來沒什麼事）：
 * - 超級火山的噴發柱正面噴到（Haz.jet 到 WRECK_JET：整艘在柱子裡、正在猛噴；擦到邊是 0.2～0.8，不算）
 * - 被任何一座火山噴到倒過來（斜超過 90°；火山的水流停了 WRECK_HOLD 秒以內都算是它噴的。熱泉不算：熱泉噴不翻船，只會慢慢扣船底，見 SCALD）
 * 直接一個最大的破洞、WRECK_FILL 秒灌滿水、斷電沉到底，別的故障都不用修，只剩修洞一件事。
 * 小的火山、衝擊波慢慢扣船底，火山彈慢慢扣船殼（HIT_DENT）。
 * 不會一直重來：正在修的時候再被噴到不算；修好以後水抽完以前（25 秒）火山打不壞船——船剛好沉在火山口上，
 * 沒有這個的話還來不及開走就又被下一次噴穿。
 * 撿到的鋼板一樣擋得下來：擋住的那一次噴發（PLATE_HOLD 秒）火山都打不壞船
 */
export const WRECK_JET = 1
const WRECK_HOLD = 5
const WRECK_FILL = 1
const PLATE_HOLD = 15
/**
 * 噴穿以後船斜太多的話多快扳正（每秒，臨界阻尼：倒過來大約 3 秒扳回來）。這一段不照真的物理：真的船倒過來，
 * 吹掉壓艙水也要十幾秒才擺得正（直立的時候沒有力臂），那十幾秒要倒著修洞，焊點、提示都看不懂在哪裡
 */
const WRECK_W = 1.6
/** 海流很強（> CURRENT_JAM m/s）還全速頂著開：每 CURRENT_EVERY 秒有一次機會把舵扳到卡住 */
export const CURRENT_JAM = 5
const CURRENT_EVERY = 3
/**
 * 撞岩壁的損傷（船殼 dent 0～1，關卡才有；不會自己消退）：撞進岩壁的速度超過 DENT_V（m/s）才算——貼著岩壁滑、輕輕碰到、
 * 頂著岩壁推都不算。每一下加 DENT_K ×（速度 − DENT_V）²：慢慢碰幾乎沒事，半速撞上去 1 成多，
 * 全速正面撞上去一下就去掉一半。滿了就破洞（fault.ts 的 BREACH）；補好以後破的那一邊剩 PATCH_LEFT（補丁沒有原本的船殼硬）。
 * 已經破洞了還猛撞（一下超過 DENT_WORSE）的話洞變大
 */
export const DENT_V = 3.5
export const DENT_K = 0.0016
export const PATCH_LEFT = 0.4
const DENT_WORSE = 0.1
/**
 * 被千眼咬一口：船殼少兩成、整艘被撞開多快（公尺／秒）；本來就快破了、剛好咬破的話洞多大照 BITE_V 算（breachSev，大部分輕微）。
 * 以前三口、一口三成；改成四口以後照三成扣的話，還沒處決船就先破洞要修（跟井主改成撞四次一樣：次數變多，每一下就要輕一點）。
 * 咬滿四口（level/eyes.ts 的 BITES）是處決（level/maul.ts）：被抓住動不了（PIN_K：撞上來以後每秒慢多少），接著整艘壞掉，
 * 跟被大火山噴穿一樣灌滿水、斷電，可是焊完還要轉緊水密門（MAUL_ROUNDS）
 */
export const BITE_DENT = 0.2
const BITE_PUSH = 8
const PIN_K = 4
/**
 * 被千眼撞到的那一下，畫面往被撞的方向頂一下、彈兩三次就停（輕微就好，使用者要的）：最大幾公尺（撞上來的速度到 KICK_V 的時候）、
 * 每秒彈多少弧度、多快停。jolt 的那種細的震動照樣有
 */
const KICK_R = 2.6
const KICK_V = 56
const KICK_W = 20
const KICK_D = 4.5
/** 被井主砸碎、被千眼咬穿的時候震多大（其他的都在 1.5 以內） */
const SMASH_JOLT = 2.8
const BITE_V = 7
/** 用船身撞井主一次：船殼少多少（還沒出手就亂撞、抓準破綻撞中）、被彈開多快（公尺／秒）；被牠的觸手抓住一次船殼少多少 */
const RAM_DENT = [0.18, 0.08] as const
const RAM_BACK = 9
const SEIZE_DENT = 0.15
/**
 * 螺旋槳打到、磨到岩石（碰撞框船尾螺旋槳那幾個圓碰到岩壁的時候螺旋槳在轉）：磨損 propWear（0～1）滿了就壞（fault.ts 的 PROP）。
 * 一直磨：每秒 PROP_GRIND × 油門（全速大約 1 秒多就打壞）；油門 PROP_IDLE 以下（慢慢轉）不算。
 * 撞上去的那一下：撞進岩壁的速度超過 DENT_V 的部分 × PROP_STRIKE（倒車全速撞上去一下就壞）。修好以後換新的（歸零）
 */
const PROP_GRIND = 0.75
const PROP_IDLE = 0.25
const PROP_STRIKE = 0.15
/** 磨壞的螺旋槳多嚴重：當成撞進岩壁這麼快（propSev 的 v） */
const PROP_GRIND_V = 6
/** 碰撞框裡哪幾個圓是螺旋槳（船尾最後面那幾個：螺旋槳、轂、舵的下緣） */
const IS_PROP = HITBOX.map((h) => h[0] <= -16.5)
/**
 * 進水（flood 0～1）：破洞的時候每秒進 Faults.leak / FLOOD_T[嚴重程度]（fault.ts：還沒補的那幾處加起來，補好一處慢一點）。
 * 水到 FLOOD_OFF（兩成半）斷電（blackout：推進、升降、燈、聲納全沒了），水繼續進到滿、沉到底；斷電了才補好的話要點火（fault.ts）。
 * 都補好、有電了抽水機才抽：每秒 DRAIN（全滿 25 秒抽完）。船裡有水的時候照常開，但照水量（抽掉多少就恢復多少）：
 * 變重往下沉 FLOOD_SINK × flood（m/s²；滿水的時候按住 ↑ 升降還有 LIFT × (1 - FLOOD_LIFT) = 7，上得去）、
 * 升降、推力變小（最多少 FLOOD_LIFT、FLOOD_THRUST）、水積在船尾：船尾往下垂（畫面上的俯仰，滿水 TRIM_A；碰撞照平的）
 */
export const FLOOD_SINK = 5
const FLOOD_LIFT = 0.5
const FLOOD_THRUST = 0.4
export const FLOOD_OFF = 0.25
export const DRAIN = 0.04
const TRIM_A = 0.14
/** 抽水的時候排水口在哪裡（局部座標 u：指揮塔後面的甲板）、每秒噴幾顆氣泡（水少的時候少一點） */
const DRAIN_U = -6
const DRAIN_N = 14
/**
 * 帶電的礦石（關卡的帶電礦石區，terrain.ts 的 TMAT.CHARGE）：船殼的電壓 volt（0～1）。
 * 碰到的那一下跳 VOLT_HIT（一半：撞兩下就滿），一直貼著的話每秒再充 VOLT_RATE（沿著岩壁磨過去也會滿）；
 * 同一下彈開又碰到（ZAP_GAP 秒內）不算新的一下。離開 VOLT_HOLD 秒以後才慢慢放掉（每秒 VOLT_DECAY：一半要十七秒左右）。
 * 滿了過載斷電（fault.ts 的 SHOCK）；開機以後電壓歸零，VOLT_GRACE 秒內碰到不充（斷電的時候漂到礦石上，開機要有時間離開）。
 * 破洞斷電的點火一起開機的話（Faults.shockKeep）電沒放掉：留在 VOLT_KEEP 慢慢退，退到 VOLT_NOPING 以下才發得出 ping
 */
export const VOLT_HIT = 0.5
export const VOLT_RATE = 0.35
export const ZAP_GAP = 0.6
export const VOLT_HOLD = 3
export const VOLT_DECAY = 0.03
export const VOLT_GRACE = 3
/** 點火一起開機：電壓留在哪裡（差一點點滿：量表看起來是滿的，又不會一開機馬上再跳電） */
export const VOLT_KEEP = 0.999
/** 電壓到這麼高，船殼的電干擾聲納：發不出 ping（自動的也不會發），放電放到這以下才恢復（使用者指定 30%） */
export const VOLT_NOPING = 0.3
/**
 * 電壓到這麼高海圖叫不出來（小地圖也暗掉）：比 VOLT_NOPING 高，放電的時候海圖先恢復、ping 慢一點才恢復
 * （點火一起開機、留在 VOLT_KEEP 的話大約 16 秒看得到海圖、26 秒發得出 ping；碰一下 VOLT_HIT 不會叫不出來）
 */
export const VOLT_NOMAP = 0.6
/**
 * 眼睛適應黑暗（World.dark，0～1）：關燈以後大約 DARK_IN 秒慢慢看得到很淡的光（發光的路標，render.ts 的 LUME_*），
 * 一開燈 DARK_OUT 秒就看不到了（眼睛一下子適應亮光）。真的眼睛要好幾分鐘，遊戲等不了，只留「關燈要等一下」的感覺
 */
export const DARK_IN = 1.6
export const DARK_OUT = 0.25
/**
 * 聲納要充電：發完一次 ping 要 PING_CHARGE 秒才能再發（以前隔 0.45 秒就能再發，一直按等於四面八方一直看得到，
 * 探照燈就沒用了）。回波 3 秒左右就褪成模糊的輪廓，兩次 ping 之間「現在」前面長怎樣只有燈看得到；關燈的地方只剩每幾秒一張快照。
 * 充電的時候船頭的聲納罩暗下來、慢慢亮回來（跟過載斷電開機以後重新啟動一樣，見 sonarReady）。
 * 快充好的時候（剩 PING_BUF 秒以內）按下去先記著，充好了馬上發：不要讓人覺得按了沒反應、要一直按
 */
export const PING_CHARGE = 3
export const PING_BUF = 0.4
/** 過載斷電修好（開機）以後，聲納還要重新啟動這麼多秒才發得出 ping（使用者指定 15 秒：開機碼按完不能就沒事了） */
export const SONAR_REBOOT = 15
/** 碰到那一下船殼閃多久（秒，電弧）；過載的那一下畫面的電波紋多久退到斷電時的強度 */
const ZAP_FLASH = 0.45
const EMI_BURST = 1.6
/** 斷電的時候畫面一直留著一點電波紋（EMI_IDLE），每 EMI_EVERY 秒有六成的機會湧一次 */
const EMI_IDLE = 0.25
const EMI_EVERY = 1.7

/** 螺旋槳氣泡的亂數（k：第幾個泡泡，m：第幾個數）。放在外面：在迴圈裡建小函式的話每個泡泡都要配置一次記憶體 */
const propRnd = (k: number, m: number): number => ((Math.sin(k * 12.9898 + m * 78.233) * 43758.5453) % 1 + 1) % 1

export class World {
  t = 0
  /**
   * 潛水艇那裡的海流累計把水帶走了多遠（公尺，往右是正的；level/env.ts 的 Haz.flow 乘時間加起來）：
   * 泥沙一團一團、一條一條的紋路照這個飄。累計而不是「現在的海流 × 時間」：開進、開出有海流的地方的時候，
   * 紋路只是慢慢變快、變慢，不會一下子捲過去一大段；忽大忽小的時候也跟著推船的水一起快、一起慢
   */
  drift = 0
  readonly terrain: Terrain
  readonly sub: Sub
  /** 鏡頭（camera.ts）；cam 是畫面中間的世界座標 */
  readonly camera = new Camera()
  readonly cam = this.camera.pos
  readonly pings: Ping[] = []
  /**
   * 傳完的 ping（不在 pings 裡了）再留 ECHO_KEEP 秒：GPU 版的回波記憶是從最近幾個 ping 直接算的（platform/gpu/），
   * 要知道它們在哪裡發的、往每個方向碰到岩石多遠。舊的在前面
   */
  readonly pastPings: Ping[] = []
  /** 回波要不要記在地形上（setEcho） */
  private echoOn = true
  pingCount = 0
  lastPing = -Infinity
  /** 聲納快充好的時候按了 ping（PING_BUF）：充好了馬上發 */
  private pingQ = false
  autoPing = true
  autoEvery = 5
  nextPing = 0.8
  readonly bubbles = new Bubbles()
  readonly blips = new Blips()
  readonly fish: Fish[] = []
  fishN = 0
  /** 玩家的操作（-1～1，x 往右、y 往上）；放開超過 MANUAL_HOLD 秒就回到自動駕駛 */
  /** 方向鍵（-1～1）；face：要船頭朝哪邊（0 = 照方向鍵自動轉身，RouteBot 直接指定，倒車的時候不會轉身） */
  readonly input = { x: 0, y: 0, face: 0 }
  manualUntil = -Infinity
  /** 畫面看得到多寬、多高（公尺，render.ts 的 viewOf 每一格填）：鏡頭照這個決定潛水艇放在畫面的哪裡（整艘都看得到） */
  viewW = 110
  viewH = 56
  /** 剛剛有沒有撞到岩壁（畫面可以晃一下、HUD 顯示） */
  bump = 0
  /** 卡死被搬出來幾次（測試看的） */
  unstuck = 0
  /** 這一步有沒有碰到岩壁；卡住多久、從哪裡開始算 */
  private touching = false
  private wedgeT = 0
  private readonly wedgeAt = { x: 0, y: 0 }
  /** 關卡（自由探索是 null） */
  readonly level: Level | null
  /** 異文（關卡裡的 level/yiwen.ts、?talk 的練習 talk.ts 的 Solo；沒有是 null） */
  alien: Alien | null = null
  /** 被牠的念力抓著：拖過岩壁不算撞到（不扣船殼、不磨螺旋槳，不是玩家開的） */
  held = false
  /**
   * 井主逃走那一划，船旁邊的水往哪裡沖（公尺／秒；level/flee.ts）。跟海流分開：只有一下子，海流的圖標不用亮。
   * safeT：被牠推著走、被千眼抓著的時候撞到岩壁不受傷，到這個時間為止
   */
  washX = 0
  washY = 0
  safeT = -Infinity
  /** 井主送船、被牠那一划轟開：衝得太快，海裡的顆粒拉成一條一條的線，往哪邊、多長（公尺；level/ride.ts、ocean.ts 的 STREAK）。0 = 平常的一點一點 */
  rushX = 0
  rushY = 0
  /** 被井主拖進夢裡、用觸手送著走（level/lord.ts），或正被千眼處決：聲納發不出去、燈不亮，放開以後照玩家原來的設定 */
  get muffled(): boolean {
    return (this.level?.lord?.busy ?? false) || this.mauling
  }
  /** 正被千眼處決（level/maul.ts），牠還圍著船：按什麼都沒有用 */
  get mauling(): boolean {
    const g = this.level?.grip ?? GRIP.NONE
    return g === GRIP.HELD || g === GRIP.TORN
  }
  /** 畫面晃動（公尺，加在鏡頭上；火山噴發） */
  readonly shake = { x: 0, y: 0 }
  /** 這一步環境對潛水艇做了什麼（level/env.ts 的 hazardAt；儀表、測試看） */
  readonly haz = newHaz()
  /** 螺旋槳上的冰（0～1）、引擎還要熄火幾秒 */
  icing = 0
  stall = 0
  /** 船殼溫度（0～1）、是不是過熱停機中、停機至少還要幾秒、停機過幾次 */
  heat = 0
  off = false
  offT = 0
  shutdowns = 0
  /** 重新啟動以後還有幾秒緊急冷卻、引擎餘熱還有幾秒（AFTER_T） */
  grace = 0
  afterHeat = 0
  /** 這次停機是引擎餘熱自己燒的（不是火山）：重新啟動以後不再有餘熱，不然全速開會一直停機、重新啟動，永遠出不去 */
  private selfHot = false
  /** 故障（fault.ts；只有關卡會發生）、船殼的冰（0～1）、被猛烈撞擊的晃動（加在畫面晃動上，慢慢停） */
  readonly faults: Faults
  hullIce = 0
  jolt = 0
  /** 被撞到往哪邊頂（公尺）、什麼時候撞的（bitten） */
  private kickX = 0
  private kickY = 0
  private kickT = -Infinity
  /**
   * 損傷，兩邊分開算、分開破、分開修（0～1，滿了破洞）：船殼（撞岩壁、火山彈、被千眼咬）、船底（熱泉、火山從下面噴）。
   * 各自上一次被扣是什麼時候、那一下多少（HUD 閃一下）：dentT、dentHit、bellyT、bellyHit。
   * 船裡進了多少水（0～1）、是不是進水斷電中、斷電過幾次
   */
  dent = 0
  belly = 0
  /** 螺旋槳的磨損（0～1，滿了螺旋槳損壞；見 PROP_GRIND） */
  propWear = 0
  /** 這一步螺旋槳有沒有碰到岩壁、撞進去多快（collide 寫，faultsStep 用完歸零） */
  private propTouch = false
  private propV = 0
  /** 第幾次螺旋槳損壞（propSev 的雜湊） */
  private propN = 0
  dentT = -Infinity
  dentHit = 0
  bellyT = -Infinity
  bellyHit = 0
  /**
   * 千眼（level/eyes.ts）聽得到、看得到的：螺旋槳現在多吵（0～1）、這一步撞到岩壁多猛（公尺／秒；沒撞到 0）、
   * 船動多快（公尺／秒）。都只算「自己開出來的速度」（own：當成在靜止的水裡）：放開方向鍵就是停著、就是安靜，
   * 被海流帶著走、壓在岩壁上、被噴發柱推去撞到岩壁都不算，不然在有海流的地方怎麼躲都沒有用
   */
  noise = 0
  knock = 0
  slip = 0
  private ownX = 0
  private ownY = 0
  flood = 0
  blackout = false
  blackouts = 0
  /** 被大火山噴穿了（見 WRECK_JET；到補好、點著火為止）、噴穿過幾次 */
  wrecked = false
  wrecks = 0
  /** 被千眼處決過幾次 */
  mauls = 0
  /** 上一步破洞補到第幾輪（又裂開的那一下要震一下、水衝進來） */
  private wasRound = 1
  /** 噴穿的洞補好了、水還沒抽完；鋼板擋下來的那一次噴發到什麼時候：這兩段時間火山打不壞船（hullSafe） */
  private drying = false
  private plateHold = -Infinity
  /** 火山上一次推到船是什麼時候（船倒過來是不是它噴的） */
  private volcT = -Infinity
  /** 量表滿的那一下決定的破洞嚴重程度（同時已經有兩種故障的話先等著）、第幾次破洞（雜湊用） */
  private breachNext = 1
  private bellyNext = 1
  private breachN = 0
  private wasBreached = false
  private leakAcc = 0
  private drainAcc = 0
  /** 最近一次破洞多嚴重（補好以後補丁、焊道留在船上：畫面照這個畫多大；0 = 沒破過） */
  private patchSev = 0
  private hullGrace = 0
  private hitT = -Infinity
  private hitN = 0
  /** 熱泉燙船底，累積了還沒扣的（滿 SCALD_TICK 扣一次） */
  private scaldAcc = 0
  private currentT = 0
  private wasFrozen = false
  /**
   * 船殼的電壓（0～1，帶電的礦石充的；滿了過載斷電）、上一次碰到帶電礦石跳電壓的那一下是什麼時候（儀表閃一下、船殼的電弧）、
   * 過載跳電是什麼時候（畫面的電波紋）、跳電過幾次
   */
  volt = 0
  zapT = -Infinity
  shockT = -Infinity
  shocks = 0
  /** 這一步碰到帶電的礦石了嗎（collide 寫，faultsStep 用完歸零）、上一步有沒有碰到、最後一次碰到是什麼時候、開機以後還有幾秒碰到不充 */
  private chgTouch = false
  private chgWas = false
  private chgT = -Infinity
  private voltGrace = 0
  /** 過載斷電開機以後，聲納到這個時候才重新啟動好（SONAR_REBOOT） */
  private sonarT = -Infinity
  /** 眼睛適應黑暗了多少（見 DARK_IN） */
  dark = 0
  private wasShock = false
  private readonly hazBubble: Float64Array
  private readonly degasBubble: Float64Array
  private boilAcc = 0
  private bubbleSeq = 0
  private hardSign = 0
  private hardT = -Infinity
  private shookT = -Infinity
  private readonly vn = newVentNow()
  private readonly cn = newVolcNow()
  private stuck = 0
  private reverseUntil = -Infinity
  private bubbleAcc = 0
  private readonly tmp = { x: 0, y: 0 }
  private readonly nrm = { x: 0, y: 0 }
  /** 這一步碰到岩石的圓的法向量（collide 用；先配好，每一步不配置） */
  private readonly contact = new Float64Array(HITBOX.length * 2)
  private readonly contactPen = new Float64Array(HITBOX.length)
  /** 這一步碰到岩石的圓是不是螺旋槳（1 = 是） */
  private readonly contactProp = new Uint8Array(HITBOX.length)
  private readonly poseOut: SubPose = {
    x: 0, y: 0, pitch: 0, k: 1, kz: 0, prop: 0, propSpeed: 0, t: 0, light: true, power: true, pingAge: Infinity, flip: 0, ice: 0, snag: 0,
    hole: 0, holeU: 0, holeV: 0, holeFix: 0, crack: new Float32Array(4 * CRACKS), zap: 0,
  }
  private readonly hitOut: SubPose = { ...this.poseOut }
  private readonly fitOut: SubPose = { ...this.poseOut }
  /** 碰撞框每個圓在平的時候離岩壁多遠（減掉半徑；tiltFit 用，先配好） */
  private readonly fit0 = new Float64Array(HITBOX.length)
  /**
   * 船身斜了多少（弧度，逆時針）：鐘擺的角度 tiltJ、角速度 tiltW；
   * 畫面上的角度（tiltA：被岩壁擋住的話停在擋住的地方）和那時候算的角度（tiltRaw）
   */
  private tiltJ = 0
  private tiltW = 0
  private tiltA = 0
  private tiltRaw = 0
  /** 緊急吹除：正在吹嗎、閥開了多少（0～1）、氣泡累積到幾顆 */
  private blowing = false
  private blowK = 0
  private blowAcc = 0
  /** 轉身：從哪一邊轉過來、轉到哪裡了（0～1，1 = 沒在轉）、反方向按了多久；這次船頭轉向鏡頭（1）還是船尾（-1）、轉過幾次 */
  private turnFrom = 1
  private turnP = 1
  private holdOpp = 0
  private turnOut = 1
  private turns = 0

  /**
   * lazy = true：附近的地形先不算（畫面那一層分段載入：每一格叫 warm() 算一點，算好了才開始走、開始畫）；
   * false：建好的時候附近已經算好（測試、pnpm frame）。
   * coarse：簡化的地形（手機；見 Terrain 的 coarse）
   */
  constructor(seed = 1, x = 0, plan?: LevelPlan, lazy = false, coarse = false) {
    this.level = plan ? new Level(plan) : null
    this.alien = this.level?.yiwen ?? null
    this.faults = new Faults(plan ? plan.seed : seed)
    this.hazBubble = new Float64Array(plan ? plan.vents.length + plan.volcanoes.length : 0)
    this.degasBubble = new Float64Array(plan ? plan.volcanoes.length : 0)
    if (this.level) {
      this.terrain = new Terrain(seed, this.level.shape, coarse)
      const st = this.level.plan.start
      // 船頭朝路線一開始往的那一邊（一開始是直的話看更前面）
      const face = this.level.faceAt(0)
      this.sub = { x: st.x, y: st.y, vx: 0, vy: 0, pitch: 0, prop: 0, propSpeed: 1.2, throttle: 0, light: true, face, k: face, kz: 0 }
      this.turnFrom = face
      // 關卡沒有自動駕駛：放開就停在原地
      this.manualUntil = Infinity
      x = st.x
    } else {
      this.terrain = new Terrain(seed, undefined, coarse)
      const y = this.terrain.pathY(x) - BODY_MID
      this.sub = { x, y, vx: 4.5, vy: 0, pitch: 0, prop: 0, propSpeed: 7, throttle: CRUISE, light: true, face: 1, k: 1, kz: 0 }
    }
    this.camera.place(this.sub, this.viewW, this.viewH)
    if (!lazy) this.terrain.prefetch(x - 180, x + 200, this.sub.y - NEAR_Y, this.sub.y + NEAR_Y, Infinity)
  }

  /**
   * 分段載入：潛水艇附近（聲納看得到的範圍，跟 step() 先算的一樣）的地形算一點，最多花大約 budget 毫秒
   * （一塊算到一半會記著，下一次接著算；背景執行緒也同時在算）。回傳算好幾成了（1 = 全好了，可以開始）
   */
  warm(budget: number): number {
    const { x, y } = this.sub
    this.terrain.prefetch(x - RANGE - 40, x + RANGE + 60, y - NEAR_Y, y + NEAR_Y, budget, true)
    return this.terrain.readyFrac(x - RANGE - 40, x + RANGE + 60, y - NEAR_Y, y + NEAR_Y)
  }

  /**
   * 回波要不要記在地形上（Chunk.echoT、echoA）：只有 CPU 版的畫面會讀，GPU 版直接從最近幾個 ping 算，不用記
   * （省一塊 1.3 MB）。打開的時候從最近幾個 ping 重算，所以換畫質的那一格回波不會不見
   */
  setEcho(on: boolean): void {
    if (on === this.echoOn) return
    this.echoOn = on
    this.terrain.dropEcho()
    if (!on) return
    replayEcho(this.terrain, this.pastPings)
    replayEcho(this.terrain, this.pings)
  }

  static readonly MANUAL_HOLD = 8

  /**
   * 畫面用的姿勢：加上一點上下浮動、俯仰的晃動（不影響碰撞）。
   * 船身斜（熱泉、噴發柱噴到一頭）都是在畫面上的俯仰：船頭或船尾往上翹，
   * 繞著船身的中間轉（BODY_MID），不是繞原點；船頭一直朝原來那邊（不轉體）。翹起來的時候碰到岩壁就停在那裡（tiltFit）
   */
  pose(): SubPose {
    // 井主的夢裡船被觸手扯得一頭高一頭低：只是畫面，那時候船不會動
    const lord = this.level?.lord
    const p = this.poseInto(this.poseOut, this.tiltFor(this.tiltJ) + (lord?.heave ?? 0))
    // 被觸手砸中的時候往下沉一截（也只是畫面）
    if (lord) p.y += lord.dip
    return p
  }

  /**
   * 碰撞用的姿勢：一律是平的。翹起來（被推斜）只是畫面，碰撞照平的：
   * 不然翹到垂直的時候變得又高又窄，卡在通道裡（畫面上翹起來的角度另外被岩壁擋住，不會畫進岩石裡）
   */
  hitPose(): SubPose {
    return this.poseInto(this.hitOut, 0)
  }

  /**
   * 斜 raw 的話畫面上實際斜多少（被岩壁擋住的話少一點）：每一步算一次（tiltStep）；
   * 這一步算過一樣的角度就直接用（畫面一格叫好幾次 pose()）
   */
  private tiltFor(raw: number): number {
    if (raw === this.tiltRaw) return this.tiltA
    this.tiltRaw = raw
    this.tiltA = !this.level ? raw : this.tiltFit(this.tiltA, raw)
    return this.tiltA
  }

  /**
   * 從畫面上現在的角度 from 轉到 to，最多轉得到哪裡：碰撞框繞著船身中間轉，每個圓都不能比平的時候再陷進岩壁 TILT_PAD 以上。
   * 一小段一小段（TILT_STEP）往前試，卡住的那一段再二分法找。要一路轉得過去才算：狹窄的通道裡翹不起來，停在一個小角度，
   * 不會因為整個翻過去（180°）剛好放得下就一下子跳過去。現在的角度已經放不下（船開到比較窄的地方、頂著岩壁開）的話
   * 往平的找最近放得下的角度（tiltNear；不是跳回平的再轉上來：那樣船一邊開，角度一邊在兩個值之間跳，看起來一直抖）
   */
  private tiltFit(from: number, to: number): number {
    const q = this.poseInto(this.fitOut, 0)
    for (let i = 0; i < HITBOX.length; i++) {
      const h = HITBOX[i]
      const r = h[2]
      toWorld(q, h[0], h[1], this.tmp)
      this.fit0[i] = Math.min(0, this.terrain.sdf(this.tmp.x, this.tmp.y) - r) - TILT_PAD
    }
    let a = from
    if (a !== 0 && !this.tiltOk(a, TILT_SLACK)) a = this.tiltNear(a)
    while (a !== to) {
      const b = Math.abs(to - a) <= TILT_STEP ? to : a + Math.sign(to - a) * TILT_STEP
      if (this.tiltOk(b)) {
        a = b
        continue
      }
      let hi = b
      for (let k = 0; k < 5; k++) {
        const m = (a + hi) / 2
        if (this.tiltOk(m)) a = m
        else hi = m
      }
      return a
    }
    return a
  }

  /**
   * 斜 ang 放不下（tiltFit 量好了 fit0）：往平的一小格一小格（TILT_NUDGE）找最近放得下的角度。TILT_NEAR 以內都放不下的話，
   * 一段一段往平的退（平的一定放得下：fit0 就是照平的量的），找到放得下的那一段再二分法逼近。
   * 只往平的退，不往更斜的找：以前兩邊都找，在窄的豎井裡被海流甩來甩去的時候，岩壁把船一格一格越扳越斜，最後整艘倒過來
   */
  private tiltNear(ang: number): number {
    const sg = Math.sign(ang)
    for (let d = TILT_NUDGE; d <= TILT_NEAR + 1e-9; d += TILT_NUDGE) {
      const flat = ang - sg * d
      if (flat * sg > 0 && this.tiltOk(flat, TILT_SLACK)) return flat
    }
    // 夾住了（往哪邊轉都會讓另一頭插進去）：陷得不多就停在原地，不要一下子退好幾度
    if (this.tiltOk(ang, TILT_HARD)) return ang
    let bad = ang
    let a = Math.abs(ang) <= TILT_STEP ? 0 : ang - sg * TILT_STEP
    while (a !== 0 && !this.tiltOk(a)) {
      bad = a
      a = Math.abs(a) <= TILT_STEP ? 0 : a - sg * TILT_STEP
    }
    for (let k = 0; k < 5; k++) {
      const m = (a + bad) / 2
      if (this.tiltOk(m)) a = m
      else bad = m
    }
    return a
  }

  /** 斜 ang 的時候碰撞框有沒有比平的時候（fit0）陷進岩壁更多（多 slack 公尺以內還算放得下） */
  private tiltOk(ang: number, slack = 0): boolean {
    const q = this.poseInto(this.fitOut, ang)
    for (let i = 0; i < HITBOX.length; i++) {
      const h = HITBOX[i]
      const r = h[2]
      toWorld(q, h[0], h[1], this.tmp)
      if (this.terrain.sdf(this.tmp.x, this.tmp.y) - r < this.fit0[i] - slack) return false
    }
    return true
  }

  /**
   * 每一步：鐘擺（見 K_HS 上面的說明）往平衡的角度轉、算畫面上的角度（被岩壁擋住的話停在那裡，不會一直往牆裡轉）。
   * 斜太多的話緊急吹除自動扶正（hydro.ts 的 blow）
   */
  private tiltStep(dt: number): void {
    const H = this.haz
    const s = this.sub
    // 鐘擺平衡在幾度：平常是平的；船裡有水的時候水積在船尾，船尾往下垂
    // （照 k：朝右的時候船尾在左邊，往下垂是逆時針，轉身轉到一半的時候是 0）
    const eq = TRIM_A * this.flood * s.k
    if (Math.abs(this.tiltJ - eq) > BLOW_ON) this.blowing = true
    else if (Math.abs(this.tiltJ - eq) < BLOW_OFF) this.blowing = false
    this.blowK = Math.max(0, Math.min(1, this.blowK + (this.blowing ? dt : -dt) / BLOW_T))
    const bk = this.blowK
    // 往前開多快（相對海流）：水平舵擋住轉動、扳回來（沒電的時候舵不能動，只剩擋住轉動的那一點）
    const u = Math.abs(s.vx - H.ux)
    const pu = this.powerless || this.off ? 0 : u
    const vy = s.vy - H.uy
    let wet = H.tq !== 0
    for (let i = 0; i < NSTRIP && !wet; i++) wet = H.wy[i] !== 0
    const n = Math.max(1, Math.ceil(dt / TILT_DT - 1e-9))
    const h = dt / n
    for (let i = 0; i < n; i++) {
      const pk = planeK(this.tiltJ)
      const a = hullSpin(H.wy, vy, this.tiltJ, this.tiltW, s.k) + H.tq - K_HS * Math.sin(this.tiltJ - eq) - DAMP_U * u * pk * this.tiltW +
        planes(this.tiltJ - eq, this.tiltW, pu, pk) + (bk > 0 ? bk * (this.wrecked ? -WRECK_W * (WRECK_W * (this.tiltJ - eq) + 2 * this.tiltW) : blow(this.tiltJ, this.tiltJ - eq, this.tiltW)) : 0)
      this.tiltW += a * h
      this.tiltJ += this.tiltW * h
    }
    // 翻過頭（轉超過半圈）：角度換回 ±π 以內（畫面一樣），畫面上的角度一起換，岩壁才不會一整圈慢慢試
    if (Math.abs(this.tiltJ) > Math.PI + 1e-9) {
      const turn = Math.sign(this.tiltJ) * 2 * Math.PI
      this.tiltJ -= turn
      this.tiltA -= turn
    }
    // 差一點點就直接停在平衡的地方（沒在被推的時候）
    if (!wet && Math.abs(this.tiltJ - eq) < TILT_REST && Math.abs(this.tiltW) < TILT_REST) {
      this.tiltJ = eq
      this.tiltW = 0
    }
    // 船動了：一樣的角度也要重算（岩壁不一樣了）
    const prev = this.tiltA
    this.tiltRaw = NaN
    let got = this.tiltFor(this.tiltJ)
    // 被岩壁一下子扳很多（海底凹凸不平、船頭滑過一塊石頭）：最多每秒 TILT_SNAP，多的先陷進岩壁一點，下幾格再轉過去
    const lim = TILT_SNAP * dt
    if (got !== this.tiltJ && Math.abs(got - prev) > lim) {
      got = prev + Math.sign(got - prev) * lim
      this.tiltA = got
    }
    if (got !== this.tiltJ) {
      // 擋住了：停在擋住的地方（撞到岩壁就停，不彈回來）
      this.tiltJ = got
      this.tiltW = 0
      this.tiltRaw = got
    }
  }

  /** 畫面上船身斜了多少（弧度，逆時針；被推斜，被岩壁擋過）：HUD、測試用 */
  get tilt(): number {
    return this.tiltA
  }

  private poseInto(p: SubPose, ang: number): SubPose {
    const s = this.sub
    const t = this.t
    p.x = s.x + BODY_MID * Math.sin(ang)
    p.y = s.y + BODY_MID * (1 - Math.cos(ang)) + 0.16 * Math.sin(t * 0.8) + 0.06 * Math.sin(t * 1.9 + 1)
    p.pitch = s.pitch + 0.012 * Math.sin(t * 0.55) + ang
    // 打光：斜得少的時候光跟著船轉（查表），斜得多把光轉回世界的方向（見 LIGHT_A0）
    const lk = Math.max(0, Math.min(1, (Math.abs(ang) - LIGHT_A0) / (LIGHT_A1 - LIGHT_A0)))
    p.flip = lk > 0 ? ang * lk * lk * (3 - 2 * lk) : 0
    p.k = s.k
    p.kz = s.kz
    p.prop = s.prop
    p.propSpeed = s.propSpeed
    p.t = t
    p.light = this.lampOn
    p.power = !this.powerless && !this.faults.has(FAULT.POWER)
    p.pingAge = t - this.lastPing
    p.ice = this.hullIce
    p.snag = this.faults.sev[FAULT.TANGLE] / 3
    // 破洞：還在補的話照補到第幾處（補好的變成補丁、焊道）；補好了補丁、焊道一直留著（下一次破洞換掉）
    const F = this.faults
    const bs = F.sev[FAULT.BREACH]
    const ps = bs || this.patchSev
    // 船底裂開的只有裂縫，沒有洞（補丁）
    p.hole = F.low ? 0 : HOLE_R[ps]
    p.holeU = F.spotU[0]
    p.holeV = F.spotV[0]
    p.holeFix = bs > 0 && F.spotK < 1 ? 0 : 1
    const c = p.crack!
    for (let i = 0; i < SPOTS; i++) {
      c[4 * i] = F.spotU[i]
      c[4 * i + 1] = F.spotV[i]
      // 第 0 處：船殼的是上面那個洞，船底的也是裂縫
      c[4 * i + 2] = i > 0 || F.low ? CRACK_HL[ps] : 0
      c[4 * i + 3] = bs > 0 && F.spotK <= i ? 0 : 1
    }
    p.zap = this.zap
    p.wear = this.level ? this.dent : 0
    p.belly = this.level ? this.belly : 0
    p.sonar = this.sonarReady
    p.auto = this.autoPing
    return p
  }

  /** 把潛水艇搬到 (x, y)、停住，鏡頭直接跳過去（從信標接著開、除錯、pnpm frame 用）；lazy：附近的地形先不算（warm() 分段算） */
  teleport(x: number, y: number, face = this.sub.face, lazy = false): void {
    const s = this.sub
    s.x = x
    s.y = y
    s.vx = s.vy = 0
    s.throttle = 0
    s.face = s.k = this.turnFrom = face < 0 ? -1 : 1
    s.kz = 0
    this.turnP = 1
    this.holdOpp = 0
    this.wedgeT = 0
    this.icing = 0
    this.stall = 0
    this.heat = 0
    this.off = false
    this.offT = 0
    this.grace = 0
    this.afterHeat = 0
    this.selfHot = false
    this.faults.clear()
    this.tiltJ = this.tiltW = this.tiltA = this.tiltRaw = 0
    this.blowing = false
    this.blowK = this.blowAcc = 0
    this.hullIce = 0
    this.jolt = 0
    this.rushX = this.rushY = 0
    this.kickT = -Infinity
    this.dent = 0
    this.belly = 0
    this.scaldAcc = 0
    this.flood = 0
    this.propWear = 0
    this.propTouch = false
    this.propV = 0
    this.blackout = false
    this.wasBreached = false
    this.wrecked = this.drying = false
    this.volcT = this.plateHold = -Infinity
    this.leakAcc = this.drainAcc = 0
    this.patchSev = 0
    this.volt = 0
    this.zapT = this.shockT = this.chgT = -Infinity
    this.chgTouch = this.chgWas = this.wasShock = false
    this.voltGrace = 0
    this.sonarT = -Infinity
    this.ownX = this.ownY = 0
    this.noise = this.knock = this.slip = 0
    this.camera.place(this.sub, this.viewW, this.viewH)
    if (!lazy) this.terrain.prefetch(x - 180, x + 200, y - NEAR_Y, y + NEAR_Y, Infinity)
  }

  /**
   * 按了一個鍵（剛按下去的那一下）：有故障的話拿去修（fault.ts）。空白鍵用掉了回傳 true（就不發聲納）；
   * 方向鍵不管怎樣都照常駕駛（input 另外設）
   */
  press(key: FaultKey): boolean {
    return this.level ? this.faults.press(key, this.t) : false
  }

  /** 放開一個鍵（螺旋槳試轉：放開空白鍵的那一下） */
  release(key: FaultKey): boolean {
    return this.level ? this.faults.release(key, this.t) : false
  }

  /** 空白鍵：有要抓時機的故障就拿去修，不然發聲納 */
  action(): void {
    if (!this.press('space')) this.pingNow()
  }

  /**
   * 除錯（?fault=tangle、pnpm frame 的 FAULT=）：直接讓它故障（看樣子、比 GPU 和 CPU 用）。
   * names：tangle freeze jam power breach prop shock，ice=0.6 船殼的冰、dent=0.8 撞岩壁的損傷、belly=0.8 船底的損傷（只寫 belly 直接破）、
   * flood=0.5 進水、heat 過熱停機、wreck 被大火山噴穿（進水 100%）、maul 被怪物打壞（焊完還要轉手輪；maul=2 當成焊完了，直接轉手輪）、tilt=170 船身斜幾度；
   * 用逗號分開，例如 "jam,tangle"；sev 嚴重程度
   */
  debugFault(names: string, sev = 2): void {
    if (!this.level) return
    for (const nm of names.split(',')) {
      const [n, v] = nm.split('=')
      if (n === 'ice') {
        this.hullIce = Math.min(0.99, Number(v ?? 0.6) || 0.6)
        continue
      }
      if (n === 'dent') {
        this.dent = Math.min(0.99, Number(v ?? 0.8) || 0.8)
        continue
      }
      if (n === 'volt') {
        this.volt = Math.min(0.99, Number(v ?? 0.6) || 0.6)
        continue
      }
      if (n === 'flood') {
        this.flood = Math.min(1, Number(v ?? 0.5) || 0.5)
        continue
      }
      // 船溫：heat 直接過熱停機（停完重新啟動以後是引擎餘熱）；heat=0.6 熱到六成看量表
      if (n === 'heat') {
        this.heat = Math.min(1, Number(v ?? 1) || 1)
        if (this.heat >= 1) {
          this.off = true
          this.offT = SHUT_T
          this.shutdowns++
        }
        continue
      }
      // 被大火山噴穿；tilt=170 先把船轉到幾度（看它怎麼扳正）
      if (n === 'wreck') {
        this.wreck()
        continue
      }
      // 被怪物打壞（焊完還要轉手輪）；maul=2 前半段當成焊完了
      if (n === 'maul') {
        this.wreck(MAUL_ROUNDS)
        if (v === '2') for (let k = 0; k < SPOTS; k++) this.faults.hit(FAULT.BREACH, this.t)
        continue
      }
      // 船底的損傷；沒寫多少的話直接裂開
      if (n === 'belly') {
        this.belly = v ? Math.min(0.99, Number(v) || 0.8) : 1
        if (!v) this.faults.start(FAULT.BREACH, sev, this.t, true)
        continue
      }
      if (n === 'tilt') {
        this.tiltJ = this.tiltA = ((Number(v) || 0) * Math.PI) / 180
        continue
      }
      const k = ['tangle', 'freeze', 'jam', 'power', 'breach', 'prop', 'shock'].indexOf(n)
      if (k < 0) continue
      this.faults.start(k, sev, this.t)
      if (k === FAULT.FREEZE) this.hullIce = 1
      if (k === FAULT.BREACH) this.dent = 1
      if (k === FAULT.SHOCK && this.faults.has(FAULT.SHOCK)) {
        this.volt = 1
        this.shockT = this.t
      }
    }
  }

  /** 新手關的演習（level/coach.ts）：輕微地壞一次；回傳有沒有真的壞 */
  drill(k: number): boolean {
    if (!this.faults.start(k, 1, this.t)) return false
    if (k === FAULT.FREEZE) this.hullIce = 1
    return true
  }

  /** 玩家自己發聲納（空白鍵、PING 鈕）：新手關要知道會不會發了（自動的不算；快充好的時候按的先記著，也算） */
  pingNow(): void {
    if (this.ping() || this.pingQ) this.level?.coach?.didPing()
  }

  /** 發一個 ping（太密的話不發、系統當機、進水斷電的時候發不出去，回傳 false） */
  ping(): boolean {
    if (this.level?.done || this.faults.has(FAULT.POWER) || this.powerless || this.jammed || this.muffled) return false
    const wait = this.pingWait
    if (wait > 0) {
      if (wait <= PING_BUF) this.pingQ = true
      return false
    }
    this.pingQ = false
    toWorld(this.pose(), DOME_U, 0, this.tmp)
    const p = new Ping(++this.pingCount, this.tmp.x, this.tmp.y, this.t)
    p.sx = this.sub.x
    p.sy = this.sub.y + BODY_MID
    cast(p, this.terrain)
    p.kin = this.level?.lord?.gem?.on === true
    this.pings.push(p)
    this.lastPing = this.t
    this.nextPing = this.t + this.autoEvery
    return true
  }

  /** 探照燈的燈頭現在亮不亮：引擎熄火的時候電壓不穩，一閃一閃（船頭轉向鏡頭的時候燈面整個亮在眼前） */
  get lampOn(): boolean {
    if (!this.sub.light || this.powerless || this.faults.has(FAULT.POWER) || this.muffled) return false
    return this.stall <= 0 || hash1(Math.floor(this.t * 11), 977) > 0.45
  }

  /** 光錐畫不畫：燈亮著，而且不是轉身轉到一半（燈朝著鏡頭或背對鏡頭，平面上的光錐畫不出來） */
  get lamp(): boolean {
    return Math.abs(this.sub.k) >= 0.35 && this.lampOn
  }

  /**
   * 推力剩幾成（結冰、熄火、故障、進水；過熱停機、進水斷電是 0）。系統當機的時候推進器時有時無（一陣一陣：雜湊決定每 0.3 秒有沒有電）
   */
  get thrustK(): number {
    if (this.powerless) return 0
    const pw = this.faults.has(FAULT.POWER) && hash1(Math.floor(this.t / 0.3), 4421) < 0.55 ? 0.2 : 1
    return (1 - ICE_LOSS * this.icing) * (1 - HULL_LOSS * this.hullIce) * (this.stall > 0 ? STALL_K : 1) * this.faults.thrustK * pw *
      (1 - FLOOD_THRUST * this.flood)
  }

  /** 升降剩幾成（船殼的冰、熄火、進水） */
  get liftK(): number {
    return (1 - HULL_LOSS * this.hullIce) * (this.stall > 0 ? 0.6 : 1) * (1 - FLOOD_LIFT * this.flood)
  }

  /** 船殼的電壓太高（VOLT_NOPING 以上）干擾聲納、過載斷電開機以後聲納還在重新啟動（SONAR_REBOOT）：發不出 ping */
  get jammed(): boolean {
    return this.volt >= VOLT_NOPING || this.t < this.sonarT
  }

  /**
   * 海圖叫不出來（小地圖也照這個暗掉）：當機、進水斷電、過載斷電、電壓 VOLT_NOMAP 以上。
   * 聲納重新啟動、電壓在 VOLT_NOPING～VOLT_NOMAP 之間的時候發不出 ping，但看得到海圖（存下來的地圖）
   */
  get mapDown(): boolean {
    return this.blackout || this.faults.has(FAULT.POWER) || this.faults.has(FAULT.SHOCK) || this.volt >= VOLT_NOMAP
  }

  /**
   * 聲納能不能發（SubPose.sonar，船頭的聲納罩照這個暗）：1 可以；0 沒電、當機、電壓干擾；
   * 過載斷電開機以後重新啟動、發完 ping 在充電（PING_CHARGE）的時候從 0 慢慢升到 1
   */
  get sonarReady(): number {
    if (this.powerless || this.faults.has(FAULT.POWER) || this.overVolt) return 0
    const s = this.sonarWait
    if (s > 0) return 1 - s / SONAR_REBOOT
    const c = this.pingWait
    return c > 0 ? 1 - c / PING_CHARGE : 1
  }

  /** 聲納還要充幾秒電才發得出下一個 ping（0 = 充好了，PING_CHARGE） */
  get pingWait(): number {
    return Math.max(0, this.lastPing + PING_CHARGE - this.t)
  }

  /** 電壓高到干擾聲納（VOLT_NOPING 以上） */
  get overVolt(): boolean {
    return this.volt >= VOLT_NOPING
  }

  /** 過載斷電開機以後，聲納還要幾秒才重新啟動好（0 = 好了） */
  get sonarWait(): number {
    return Math.max(0, this.sonarT - this.t)
  }

  /** 整艘沒電（過熱停機、進水斷電、過載斷電）：推進、升降、燈、聲納全沒了，只能被水帶著走 */
  get powerless(): boolean {
    return this.off || this.blackout || this.faults.has(FAULT.SHOCK)
  }

  /**
   * 船殼上的電弧多強（0～1，SubPose.zap；sub.ts 的 overlay 畫）：碰到帶電礦石的那一下整艘閃一下；
   * 過載斷電的時候一直在船殼上亂竄（一陣強一陣弱）；電壓很高還沒滿的時候偶爾劈啪一下（快過載了）；
   * 開機以後聲納重新啟動的那 SONAR_REBOOT 秒一直帶著電（越接近好了越弱）
   */
  get zap(): number {
    if (!this.level) return 0
    const t = this.t
    let z = Math.max(0, 1 - (t - this.zapT) / ZAP_FLASH)
    if (this.faults.has(FAULT.SHOCK)) {
      z = Math.max(z, hash1(Math.floor(t / 0.11), 4507) < 0.55 ? 0.55 : 0.25, 1 - (t - this.shockT) / 1.2)
    } else if (this.volt > 0.6 && hash1(Math.floor(t / 0.09), 4517) < (this.volt - 0.6) * 0.6) z = Math.max(z, 0.35)
    // 開機以後聲納還在重新啟動：船殼一直帶著電（一陣強一陣弱，越接近好了越弱），一看就知道還沒恢復
    const s = this.sonarWait
    if (s > 0) {
      const k = s / SONAR_REBOOT
      z = Math.max(z, hash1(Math.floor(t / 0.13), 4529) < 0.5 ? 0.22 + 0.3 * k : 0.12 + 0.15 * k)
    }
    return Math.min(1, z)
  }

  /**
   * 畫面上的電波紋多強（0～1；render.ts 的 emi、glsl.ts 的 emiAt 畫）：過載跳電的那一下最強，EMI_BURST 秒退到 EMI_IDLE，
   * 斷電的時候一直留著一點、一陣一陣地湧；按對一組開機碼閃一下（電容充上來），開機的那一下最後再閃一次
   */
  get emi(): number {
    if (!this.level) return 0
    const t = this.t
    const F = this.faults
    const boot = Math.max(0, 1 - (t - F.bootT) / 0.5)
    if (!F.has(FAULT.SHOCK)) return 0.8 * boot
    let e = EMI_IDLE + (1 - EMI_IDLE) * Math.max(0, 1 - (t - this.shockT) / EMI_BURST)
    const k = Math.floor(t / EMI_EVERY)
    if (hash1(k, 4523) < 0.6) e = Math.max(e, 0.65 * Math.max(0, 1 - (t - k * EMI_EVERY) / 0.5))
    return Math.max(e, 0.75 * boot)
  }

  /** 是不是自動駕駛中 */
  get autopilot(): boolean {
    return this.t >= this.manualUntil
  }

  /** 開船這一步：操作（或自動駕駛）、故障、環境 → 速度、位置、碰撞、俯仰 */
  private sail(dt: number): void {
    const { input, sub: s, faults: F } = this
    let throttle: number
    let lift: number
    let brakeX = 0
    let brakeY = 0
    if (this.autopilot) [throttle, lift] = this.drive(dt)
    else {
      throttle = input.x
      lift = input.y
      if (throttle === 0) brakeX = BRAKE_X
      if (lift === 0) brakeY = BRAKE_Y
    }
    // 故障：舵卡死的時候升降卡在一個地方（不聽方向鍵）；
    // 冰封全部凍住
    if (F.has(FAULT.JAM)) {
      lift = F.jamY
      brakeY = 0
    }
    // 過熱停機、進水斷電：推進器、壓艙水都沒電（也不會反推煞車），只能被水帶著走
    if (this.powerless || F.has(FAULT.FREEZE)) {
      throttle = 0
      lift = 0
      brakeX = brakeY = 0
    }
    s.throttle += (throttle - s.throttle) * Math.min(1, dt * THROTTLE_RATE)
    this.steer(dt)
    const H = this.haz
    if (this.level) this.environment(dt)
    // 海中斷崖（輕的水）裡放開 ↑：壓艙水的反推（BRAKE_Y）是「停在原地」的那一點點，抵不過整艘變重，
    // 不然放開只是慢慢飄下去（1～2 m/s），感覺不到掉深；要撐住得自己按住 ↑（env.ts 的 CLIFF_ACC）
    brakeY *= 1 - H.cliff
    // 阻力照相對水的速度算（有海流的話放開就被帶著走）
    const rvx = s.vx - H.ux - this.washX
    const rvy = s.vy - H.uy - this.washY
    // 推力照平的推（船身被噴斜是一下子的，照斜的推的話每次經過熱泉都被自己的推力帶上帶下）
    const T = s.throttle * THRUST * this.thrustK
    const ax = T - rvx * (DRAG1 + brakeX + DRAG2 * Math.abs(rvx) + H.drag) + H.ax
    const ay = lift * LIFT * this.liftK - rvy * (VDRAG + brakeY + H.drag) + H.ay - H.sink + (F.has(FAULT.FREEZE) ? FREEZE_RISE : 0) -
      FLOOD_SINK * this.flood
    s.vx += ax * dt
    s.vy += ay * dt
    this.ownX += (T - this.ownX * (DRAG1 + brakeX + DRAG2 * Math.abs(this.ownX) + H.drag)) * dt
    this.ownY += (lift * LIFT * this.liftK - this.ownY * (VDRAG + brakeY + H.drag)) * dt
    s.x += s.vx * dt
    s.y += s.vy * dt
    this.collide(dt)
    this.unwedge(dt)
    this.tiltStep(dt)
    // 自己用壓艙水往上的時候船頭抬起來（朝左的話船頭在左邊：逆時針的俯仰角是負的；轉身轉到一半是平的）。
    // 只算「自己要升降多快」跟「真的在升降多快」同方向、比較小的那個：被噴發柱、海流推上推下的時候船身是平的（整艘一起被推，
    // 沒有力矩），按著 ↑ 頂在洞頂上動不了的時候也是平的（碰撞照這個角度，不能把船頭頂進岩石）。
    const own = lift * TOP_LIFT * this.liftK
    const climb = s.vy * own > 0 ? (Math.abs(s.vy) < Math.abs(own) ? s.vy : own) : 0
    const pitch = s.k * Math.max(-0.14, Math.min(0.14, climb * 0.06))
    s.pitch += (pitch - s.pitch) * Math.min(1, dt * 1.2)
  }

  /** 螺旋槳：轉多快、冒多少氣泡 */
  private propStep(dt: number): void {
    const { t, sub: s, faults: F } = this
    // 結冰、熄火的時候螺旋槳轉得慢（看得出來）；油門是往右的，朝左的時候往右 = 倒轉
    // 螺旋槳損壞：葉片打彎了，轉起來一頓一頓（雜湊決定每 0.12 秒卡不卡），油門越大整艘抖得越厲害
    const ps = F.sev[FAULT.PROP]
    const stutter = ps > 0 ? (hash1(Math.floor(t / 0.12), 4483) < 0.25 + 0.15 * ps ? 0.15 : 0.6) : 1
    if (ps > 0 && Math.abs(s.throttle) > 0.3) this.jolt = Math.max(this.jolt, 0.12 * ps * Math.abs(s.throttle))
    const spin = this.powerless || F.has(FAULT.FREEZE) ? 0
      : (1.2 + 11 * s.throttle * s.face) * (1 - 0.7 * this.icing) * (this.stall > 0 ? 0.35 : 1) * (1 - 0.25 * F.sev[FAULT.TANGLE]) * stutter
    s.propSpeed += (spin - s.propSpeed) * Math.min(1, dt * 3)
    s.prop += s.propSpeed * dt

    // 螺旋槳的氣泡：轉得越快冒越多
    const pose = this.pose()
    this.bubbleAcc += (1 + 9 * Math.abs(s.throttle)) * dt
    while (this.bubbleAcc >= 1) {
      this.bubbleAcc--
      const k = this.bubbles.n + this.pingCount * 7 + Math.floor(t * 1000)
      toWorld(pose, -16.9 + propRnd(k, 1) * 0.6, (propRnd(k, 2) - 0.5) * 4.6, this.tmp)
      const back = -Math.sign(s.throttle || 1) * (0.6 + 1.6 * Math.abs(s.throttle))
      this.bubbles.spawn(this.tmp.x, this.tmp.y, back + s.vx * 0.3 + (propRnd(k, 3) - 0.5), (propRnd(k, 4) - 0.3) * 0.6,
        0.06 + 0.12 * propRnd(k, 5) ** 2, 2.2 + 2.5 * propRnd(k, 6))
    }
  }

  /** 聲納：該不該發，還有每一聲的波前掃到哪裡、掃到什麼 */
  private sonarStep(): void {
    const { t, sub: s, terrain } = this
    // 過關了就不發了（使用者要的：船進了船塢還一直 ping 很怪）
    if (this.level?.done) this.pingQ = false
    else if ((this.autoPing && t >= this.nextPing) || (this.pingQ && this.pingWait <= 0)) {
      this.pingQ = false
      this.ping()
    }
    this.fishN = fishNear(terrain, s.x - RANGE, s.x + RANGE, s.y - RANGE, s.y + RANGE, t, this.fish)
    for (let k = 0; k < this.pings.length; k++) {
      const p = this.pings[k]
      if (t - p.t0 > LIFE) {
        this.pings.splice(k--, 1)
        this.pastPings.push(p)
        continue
      }
      // 魚：波前這一格掃過的，在牠現在的位置留下回波
      const r0 = p.lastR
      const r1 = Math.min(RANGE, p.radius(t))
      if (r1 > r0) {
        for (let f = 0; f < this.fishN; f++) {
          const fi = this.fish[f]
          const dx = fi.x - p.ox
          const dy = fi.y - p.oy
          const r = Math.hypot(dx, dy)
          if (r >= r0 && r < r1 && p.shade(dx, dy, r) > 0.5) this.blips.add(fi.x, fi.y, p.t0 + r / SPEED, ringAmp(r) * 0.9 + 0.2)
        }
        this.level?.pinged(p, r0, r1, this.blips)
      }
      if (this.echoOn) updateEcho(terrain, p, t)
      else if (r1 > r0) p.lastR = r1
    }
    this.blips.prune(t)
    const past = this.pastPings
    while (past.length > 0 && (t - past[0].t0 > ECHO_KEEP || past.length > ECHO_PINGS)) past.shift()
  }

  /** 整個畫面晃多少：撞擊、噴發、井主 */
  private shakeStep(dt: number): void {
    const { t, sub: s } = this
    if (this.level) {
      this.jolt = Math.max(0, this.jolt - dt * 1.5)
      const a = this.level.shake(s.x, s.y, t) + 0.6 * this.jolt
      this.shake.x = a * Math.sin(t * 37)
      this.shake.y = a * 0.7 * Math.sin(t * 29 + 1)
      const u = t - this.kickT
      if (u < 1.2) {
        // 鏡頭往反方向移，畫面上的東西才會往被撞的方向頂
        const k = Math.exp(-KICK_D * u) * Math.sin(KICK_W * u)
        this.shake.x -= this.kickX * k
        this.shake.y -= this.kickY * k
      }
    } else this.shake.x = this.shake.y = 0
    // 井主：越瘋畫面越站不穩，慢慢晃（好幾秒一趟，不是抖）。解夢的時候只晃一點點：船在轉盤中間，晃出去就撞到刻度了。
    // 用慢慢變的 eyes，不用 san：夢一結束 san 直接歸零，船會跳一下
    const lord = this.level?.lord
    if (lord) {
      // 井主送船每划一下、被打跑那一划把船轟開：船先頂出去，鏡頭慢半拍才跟上
      this.shake.x -= lord.tugX
      this.shake.y -= lord.tugY
    }
    if (lord && lord.eyes > 0.1) {
      const mad = lord.eyes * lord.eyes * (1 - 0.65 * lord.veil)
      this.shake.x += 2.6 * mad * Math.sin(t * 0.83)
      this.shake.y += 1.7 * mad * Math.sin(t * 1.21 + 1)
    }
  }

  /** 附近（含聲納的範圍）的地形先算好，太遠的丟掉 */
  private stream(): void {
    const { terrain, sub: s } = this
    // 一塊要算十幾毫秒，所以每一步只算一點（大約 1.5 毫秒）。
    // 有背景執行緒在算的話，開得快的時候往前多要幾塊（每秒幾公尺 × 5 秒，最多 120 公尺）：背景執行緒有更多時間算，
    // 不會開到了還沒好（還沒好的時候碰撞只好在主執行緒當場整塊算，畫面卡住）
    const ahead = terrain.farm ? Math.min(120, Math.abs(s.vx) * 5) : 0
    const px0 = s.x - RANGE - 40 - (s.vx < 0 ? ahead : 0)
    const px1 = s.x + RANGE + 60 + (s.vx > 0 ? ahead : 0)
    const rise = terrain.farm ? Math.min(60, Math.abs(s.vy) * 5) : 0
    const py0 = s.y - NEAR_Y - (s.vy < 0 ? rise : 0)
    const py1 = s.y + NEAR_Y + (s.vy > 0 ? rise : 0)
    terrain.prefetch(px0, px1, py0, py1, 1.5)
    if (terrain.size > KEEP_CHUNKS) terrain.prune(px0 - 80, px1 + 80, py0 - 40, py1 + 40)
  }

  step(dt: number): void {
    dt = Math.min(0.1, Math.max(0, dt))
    this.t += dt
    const { t, input, sub: s } = this
    // 關卡沒有自動駕駛（manualUntil 一直是 Infinity）：放開就停在原地，不會被自由探索的自動駕駛接手開走
    if ((input.x !== 0 || input.y !== 0) && !this.level) this.manualUntil = t + World.MANUAL_HOLD
    this.alien?.drive(this)
    this.level?.lord?.drive(this)
    // 被千眼圍著咬：船開不動；裂開了也要等牠退開才輪到修船
    const { mauling } = this
    if (mauling) input.x = input.y = 0
    this.faults.blocked = mauling
    // 過關了：自動進港（不再受海流、碰撞、故障影響）
    if (this.level?.done) this.berth(dt)
    else if (this.alien?.carry(this, dt) || this.level?.lord?.carry(this, dt)) this.adrift(dt)
    else if (this.level?.grip === GRIP.HELD) this.pinned(dt)
    else this.sail(dt)
    this.propStep(dt)
    // 千眼聽得到、看得到的（見 noise 的說明）；停機、斷電的時候螺旋槳沒有聲音，頂在岩壁上開不動的話看不到在動
    this.noise = this.powerless || this.faults.has(FAULT.FREEZE) ? 0 : noiseOf(this.ownX)
    this.slip = Math.min(Math.hypot(this.ownX, this.ownY), Math.hypot(s.vx, s.vy))
    // 眼睛適應黑暗：燈（舷窗以外的燈都算在探照燈）關掉以後慢慢看得到很淡的光，一開燈馬上看不到
    this.dark = this.lampOn ? Math.max(0, this.dark - dt / DARK_OUT) : Math.min(1, this.dark + dt / DARK_IN)
    if (this.level) {
      this.hazardBubbles(dt)
      this.leakBubbles(dt)
      this.blowBubbles(dt)
    }
    this.bubbles.step(dt, this.terrain)

    this.sonarStep()
    // 鏡頭：潛水艇固定在畫面中間附近，跟著它在世界裡的位置
    const lord = this.level?.lord
    this.camera.update(dt, s, this.viewW, this.viewH, lord?.center ?? 0, lord?.lean ?? 0)
    this.level?.update(this, dt)
    this.shakeStep(dt)
    this.alien?.step(this, dt)
    this.stream()
  }

  /**
   * 轉身：要朝哪邊（自由探索的自動駕駛往右；RouteBot 直接指定；玩家按著反方向一陣子就轉）。
   * 轉的時候偏航角轉半圈：k（cos）從一邊慢慢變到另一邊，kz（sin）是船頭或船尾轉向鏡頭多少
   */
  private steer(dt: number): void {
    const s = this.sub
    const input = this.input
    let want = 0
    if (this.autopilot) want = 1
    else if (input.face !== 0) want = Math.sign(input.face)
    else {
      if (input.x * s.face < -0.5 && s.vx * s.face < TURN_V) this.holdOpp += dt
      else this.holdOpp = 0
      if (this.holdOpp > TURN_HOLD) want = -s.face
    }
    if (want !== 0 && want !== s.face && this.turnP >= 1) {
      this.turnFrom = s.face
      s.face = want
      this.turnP = 0
      this.holdOpp = 0
      // 船頭轉向鏡頭還是船尾轉向鏡頭：每次照雜湊決定（同樣的操作每次一樣，測試、pnpm frame 才能重現）
      this.turnOut = hash1(++this.turns, 7717) < 0.5 ? 1 : -1
    }
    if (this.turnP < 1) {
      this.turnP = Math.min(1, this.turnP + dt / TURN_T)
      const e = this.turnP * this.turnP * (3 - 2 * this.turnP)
      s.k = this.turnFrom * Math.cos(Math.PI * e)
      s.kz = this.turnOut * Math.sin(Math.PI * e)
    } else {
      s.k = s.face
      s.kz = 0
    }
  }

  /**
   * 過關以後自動進港：滑到終點的閘門前面（home.ts），轉成船尾對著鏡頭（船頭朝門裡面），停好了門就關上（Level.stepGate）。
   * 不算碰撞、海流：房間是空的，停進去的時候也不能被推歪。螺旋槳、氣泡照油門走
   */
  private berth(dt: number): void {
    const s = this.sub
    const { home } = this.level!.plan
    const dx = home.x - s.x
    const dy = home.y + HOME.BERTH * home.s - s.y
    const d = Math.hypot(dx, dy)
    // 遠的時候照固定的速度，近了照比例慢下來
    const v = d > 1e-3 ? Math.min(BERTH_V, 0.9 * d) / d : 0
    const q = Math.min(1, dt * BERTH_K)
    s.vx += (dx * v - s.vx) * q
    s.vy += (dy * v - s.vy) * q
    s.x += s.vx * dt
    s.y += s.vy * dt
    s.throttle += (Math.max(-0.5, Math.min(0.5, s.vx / BERTH_V)) - s.throttle) * q
    s.pitch -= s.pitch * q
    this.tiltJ -= this.tiltJ * q
    this.tiltA -= this.tiltA * q
    this.tiltRaw = this.tiltA
    this.tiltW = 0
    this.knock = 0
    this.touching = false
    this.ownX = s.vx
    this.ownY = s.vy
    // 門開夠了、快到了才轉（橫著的時候比門洞長，要在門外面轉）：從現在的角度走近的那一邊轉到 -90 度
    if (Math.abs(dx) < BERTH_TURN && this.level!.gate > 0.6) {
      const a = Math.atan2(s.kz, s.k)
      let left = -Math.PI / 2 - a
      if (left < -Math.PI) left += 2 * Math.PI
      const step = Math.sign(left) * Math.min(Math.abs(left), (BERTH_W * dt) * Math.min(1, 0.15 + Math.abs(left)))
      s.k = Math.cos(a + step)
      s.kz = Math.sin(a + step)
      this.turnP = 1
      if (Math.abs(left) < 0.02 && d < 0.5) this.level!.berthed = true
    }
  }

  /** 被異文的念力甩著走的時候（位置牠搬好了）：推進器停著，船身扳平，不算碰到什麼 */
  private adrift(dt: number): void {
    const s = this.sub
    const q = Math.min(1, dt * BERTH_K)
    s.throttle -= s.throttle * q
    s.pitch -= s.pitch * q
    this.tiltJ -= this.tiltJ * q
    this.tiltA -= this.tiltA * q
    this.tiltRaw = this.tiltA
    this.tiltW = 0
    this.knock = this.ownX = this.ownY = 0
    this.touching = false
  }

  /** 被千眼抓住的時候：撞上來的那一下還滑一小段，碰到岩壁照樣擋住，然後停在那裡，船身扳平 */
  private pinned(dt: number): void {
    const s = this.sub
    const k = Math.exp(-PIN_K * dt)
    s.vx *= k
    s.vy *= k
    s.x += s.vx * dt
    s.y += s.vy * dt
    // 等一下整艘都要壞掉了：這時候磨到岩壁、螺旋槳刮到、碰到帶電的礦石都不算
    this.safeT = this.t
    this.collide(dt)
    this.adrift(dt)
    this.propTouch = this.chgTouch = false
    this.propV = 0
  }

  /** 是不是正在轉身 */
  get turning(): boolean {
    return this.turnP < 1
  }

  /**
   * 關卡的環境（level/env.ts 的 hazardAt）：外力、海流、阻力寫在 this.haz；
   * 螺旋槳結冰、化冰；被衝擊波打到的話引擎熄火
   */
  private environment(dt: number): void {
    const s = this.sub
    const t = this.t
    // 熱泉、噴發柱的水流照船身畫面上的位置量（斜起來的那一頭量它那裡的水）
    const H = hazardAt(this.level!.plan, s.x, s.y, s.vx, s.vy, t, this.haz, false, this.tiltA, s.k)
    this.drift += H.flow * dt
    // 冷的水裡越轉越多冰（停著也會慢慢結），結到跟水一樣冷為止；熱的地方化得快，離開冷水慢慢化
    const grow = ICE_RATE * (0.35 + 0.65 * Math.abs(s.throttle)) * Math.max(0, Math.min(1, H.cold * ICE_COLD) - this.icing)
    const melt = H.heat * MELT + (H.cold < 0.02 ? THAW : 0)
    this.icing = Math.max(0, Math.min(1, this.icing + (grow - melt) * dt))
    // 全速前進突然換成全速倒車（或反過來）：把冰震掉一些，碎冰往後噴（3 秒一次：一直狂按也不會整個震掉）
    const sg = s.throttle > 0.6 ? 1 : s.throttle < -0.6 ? -1 : 0
    if (sg !== 0) {
      if (sg === -this.hardSign && t - this.hardT < 0.8 && this.icing > 0.02 && t - this.shookT > SHAKE_EVERY) {
        this.icing = Math.max(0, this.icing - SHAKE_ICE)
        this.shookT = t
        const pose = this.pose()
        for (let k = 0; k < 10; k++) {
          toWorld(pose, -16.9 + this.seqRnd(1, 3301) * 1.5, (this.seqRnd(2, 3301) - 0.5) * 5, this.tmp)
          this.bubbles.spawn(this.tmp.x, this.tmp.y, (this.seqRnd(3, 3301) - 0.5) * 4 - sg * 2, (this.seqRnd(4, 3301) - 0.4) * 2,
            0.15 + 0.2 * this.seqRnd(5, 3301), 1.5 + 2 * this.seqRnd(6, 3301))
        }
      }
      this.hardSign = sg
      this.hardT = t
    }
    if (H.shock > 0.25) this.stall = Math.max(this.stall, 1.2 + 2 * H.shock)
    this.stall = Math.max(0, this.stall - dt)
    // 船殼溫度：熱到 1 過熱停機，冷下來（而且停夠久）才重新啟動。重新啟動以後的引擎餘熱：推進也會熱（沒電的時候馬達沒在轉，不熱）
    const th = this.afterHeat > 0 && !this.powerless ? this.sub.throttle : 0
    const burn = H.burn + AFTER_BURN * th * th
    // 噴穿了：整艘灌滿海水，不會再過熱停機（不然修好還要多等一次停機）
    this.heat = Math.max(0, Math.min(this.grace > 0 || this.wrecked ? GRACE_MAX : 1, this.heat + (burn - COOL * (1 + COLD_COOL * Math.min(1, H.cold)) * this.heat) * dt))
    this.grace = Math.max(0, this.grace - dt)
    this.afterHeat = Math.max(0, this.afterHeat - dt)
    if (!this.off && this.heat >= 1) {
      this.off = true
      this.offT = SHUT_T
      this.shutdowns++
      this.selfHot = this.afterHeat > 0 && H.burn < burn - H.burn
      this.afterHeat = 0
    }
    if (this.off) {
      this.offT -= dt
      if (this.offT <= 0 && this.heat < RESTART) {
        this.off = false
        this.grace = GRACE
        this.afterHeat = this.selfHot ? 0 : AFTER_T
        this.selfHot = false
      }
    }
    this.faultsStep(dt, H)
  }

  /** 船殼結冰、冰封、解凍 */
  private iceStep(dt: number, H: Haz): void {
    const { t, faults: F } = this
    // 船殼結冰：很冷的地方才結；結滿就冰封。冰封的時候每抓準一次冰裂開一些
    if (this.heat > ICE_HOT) F.thaw(t)
    if (!F.has(FAULT.FREEZE)) {
      this.hullGrace = Math.max(0, this.hullGrace - dt)
      const grow = this.hullGrace > 0 || this.heat > ICE_HOT ? 0 : HULL_RATE * Math.max(0, H.cold - HULL_COLD)
      const melt = (H.cold < HULL_COLD ? HULL_THAW : 0) + H.heat * MELT
      this.hullIce = Math.max(0, Math.min(1, this.hullIce + (grow - melt) * dt))
      if (this.hullIce >= 1) {
        // 越冷凍得越死（要抓準越多次、亮的那一格越窄）。已經有兩種故障的話先不凍住（冰停在快滿）
        if (F.start(FAULT.FREEZE, H.cold > 1.1 ? 3 : H.cold > 0.8 ? 2 : 1, t)) this.burst(12, 0)
        else this.hullIce = 0.97
      }
    } else this.hullIce = 1 - 0.45 * F.prog[FAULT.FREEZE]
    if (this.wasFrozen && !F.has(FAULT.FREEZE)) {
      // 冰封解開：冰殼裂開、碎冰噴出去；剩下的冰要離開冷水慢慢化，幾秒內不會再結
      this.hullIce = HULL_AFTER
      this.hullGrace = HULL_GRACE
      this.burst(18, 0)
    }
    this.wasFrozen = F.has(FAULT.FREEZE)
  }

  /** 火山撞擊、熱泉燙、強烈的海流：扣船殼、船底，可能故障 */
  private hitStep(dt: number, H: Haz): void {
    const { t, sub: s, faults: F } = this
    const { seed } = this.level!.plan
    // 被大火山噴穿（見 WRECK_JET）
    if (H.volc > 0) this.volcT = t
    if (!this.wrecked && !this.hullSafe && (H.jet >= WRECK_JET || (Math.abs(this.tiltA) > Math.PI / 2 && t - this.volcT < WRECK_HOLD))) {
      this.wreck()
      if (this.wrecked) this.wrecks++
    }
    const safe = this.hullSafe
    // 火山撞擊：船殼受損（停機的時候也會）；沒停機的話還可能故障，越強越容易出事、越嚴重
    if (H.hit > HIT_MIN && t - this.hitT > HIT_EVERY) {
      this.hitT = t
      // 噴發柱、衝擊波從下面來：扣船底；火山彈打在哪裡不一定，算船殼
      if (!safe) this.damage(Math.min(HIT_DENT_MAX, HIT_DENT * H.hit ** 1.6), HIT_V0 + HIT_V * H.hit, H.bomb === 0)
    }
    // 熱泉燙船底（SCALD）：已經破洞了、噴穿的水還沒抽完的時候不扣（還來不及開走）
    if (H.scald > 0 && !safe && !F.has(FAULT.BREACH)) this.scaldAcc += SCALD * H.scald * dt
    if (this.scaldAcc >= SCALD_TICK) {
      this.scaldAcc -= SCALD_TICK
      this.damage(SCALD_TICK, SCALD_V, true)
    }
    if (this.hitT === t && !this.off) {
      const n = ++this.hitN
      this.jolt = Math.min(1.5, this.jolt + 0.3 + 0.4 * H.hit)
      // 噴穿了只剩修洞一件事，不再加別的故障；剛修好、鋼板剛擋下來的時候也不會
      const f = safe || this.wrecked ? -1 : impactFault(n, seed, H.hit)
      const k = f % 10
      const sev = Math.floor(f / 10)
      if (f >= 0 && F.start(k, sev, t)) this.burst(10 + 6 * sev, 1)
    }
    // 強烈的海流：全速頂著開的話，舵有機會被扳到卡住
    const cur = Math.hypot(H.ux, H.uy)
    if (cur > CURRENT_JAM && Math.abs(s.throttle) > 0.7) {
      this.currentT += dt
      if (this.currentT > CURRENT_EVERY) {
        this.currentT = 0
        if (hash1(++this.hitN * 3, seed + 7013) < 0.3) F.start(FAULT.JAM, cur > 9 ? 2 : 1, t)
      }
    } else this.currentT = Math.max(0, this.currentT - dt)
  }

  /** 螺旋槳打到、磨到岩石：磨損滿了就壞（已經壞了的不再算；同時已經有兩種故障的話停在快滿，一有空檔就壞） */
  private propWearStep(dt: number): void {
    const { t, sub: s, faults: F } = this
    if (!F.has(FAULT.PROP)) {
      const spin = Math.abs(s.throttle)
      let v = 0
      if (this.propTouch && spin > PROP_IDLE) {
        this.propWear += PROP_GRIND * spin * dt
        v = PROP_GRIND_V
      }
      if (this.propV > DENT_V && spin > PROP_IDLE) {
        this.propWear += PROP_STRIKE * (this.propV - DENT_V)
        v = Math.max(v, this.propV)
      }
      if (this.propWear >= 1) {
        if (F.start(FAULT.PROP, propSev(++this.propN, this.level!.plan.seed, v), t)) {
          this.propWear = 0
          this.burst(12, 2)
          this.jolt = Math.min(1.5, this.jolt + 0.6)
        } else this.propWear = 0.97
      }
    }
    this.propTouch = false
    this.propV = 0
  }

  /** 進水、斷電、補好 */
  private floodStep(dt: number): void {
    const F = this.faults
    // 進水：還沒補的那幾處一直進水（補好一處慢一點），到 FLOOD_OFF 斷電；都補好（斷電了的話點著火）、有電了抽水機才抽。
    // 焊的時候燒穿了水一下子衝進來一點
    const bs = F.sev[FAULT.BREACH]
    const leak = bs > 0 ? F.leak / FLOOD_T[bs] : 0
    if (this.wrecked) this.flood = Math.min(1, this.flood + dt / WRECK_FILL)
    else if (leak > 0 || F.surge > 0) this.flood = Math.min(1, this.flood + leak * dt + F.surge)
    else if (bs === 0 && !this.blackout) this.flood = Math.max(0, this.flood - DRAIN * dt)
    if (F.surge > 0) this.burst(6, 3)
    F.surge = 0
    // 被千眼咬壞的：補完一輪，別的地方又裂開
    if (bs > 0 && F.round > this.wasRound) {
      this.jolt = 1
      this.burst(24, 3)
    }
    this.wasRound = F.round
    if (this.flood >= FLOOD_OFF && !this.blackout && bs > 0 && !F.igniting) {
      this.blackout = true
      this.blackouts++
    }
    // 修好了（斷電了才補好的話是點著火了）：有電了
    if (this.blackout && bs === 0) this.blackout = false
    F.full = this.flood >= 1
    F.dark = this.blackout
    if (bs > 0) this.patchSev = bs
    // 補好了：補的那一邊剩一點（補丁沒有原本的船殼硬），另一邊不變
    if (this.wasBreached && bs === 0) {
      if (F.low) this.belly = PATCH_LEFT
      else this.dent = PATCH_LEFT
    }
    this.wasBreached = bs > 0
    // 噴穿的洞補好、點著火了：跟過熱停機以後一樣緊急冷卻一下；水抽完以前火山打不壞船（來得及開走）
    if (this.wrecked && bs === 0) {
      this.wrecked = false
      // 整艘大修過，船底也一起補：不然剛修好大洞，船底馬上又裂開
      this.belly = Math.min(this.belly, PATCH_LEFT)
      this.drying = true
      this.grace = GRACE
    }
    if (this.flood <= 0) this.drying = false
  }

  /**
   * 故障（fault.ts）：船殼結冰到冰封、火山撞擊、強烈海流扳舵、螺旋槳打到岩石。
   * 會不會出事、哪一種、多嚴重都照雜湊（第幾次撞擊）決定：同樣的操作每次一樣
   */
  private faultsStep(dt: number, H: Haz): void {
    const { t, faults: F } = this
    F.step(dt, t, this.sub.throttle)
    this.iceStep(dt, H)
    this.hitStep(dt, H)
    // 船殼、船底的損傷滿了：破洞，破在滿的那一邊（同時已經有兩種故障的話先等著，量表停在滿的，一有空檔就破）
    if (!F.has(FAULT.BREACH) && (this.dent >= 1 || this.belly >= 1)) {
      const low = this.dent < 1
      const sev = low ? this.bellyNext : this.breachNext
      if (F.start(FAULT.BREACH, sev, t, low)) this.burst(10 + 5 * sev, 3)
    }
    this.propWearStep(dt)
    this.floodStep(dt)
    this.voltStep(dt)
  }

  /**
   * 帶電的礦石（見 VOLT_HIT）：碰到的那一下電壓跳一半，一直貼著繼續充，離開一陣子慢慢放掉；滿了過載斷電。
   * 同時已經有兩種故障的話停在滿的（不會放掉），一有空檔就跳電（跟破洞一樣）。斷電的時候電壓停在滿的；開機以後歸零
   */
  private voltStep(dt: number): void {
    const F = this.faults
    const t = this.t
    const touch = this.chgTouch
    this.chgTouch = false
    if (this.wasShock && !F.has(FAULT.SHOCK)) {
      if (F.shockKeep) {
        // 破洞的點火一起開機：只開機，電沒放掉（留著慢慢退；VOLT_NOPING 以上一樣發不出 ping），幾秒內碰到不充
        F.shockKeep = false
        this.volt = VOLT_KEEP
      } else {
        // 開機了：電都放掉了，聲納重新啟動，幾秒內碰到不充
        this.volt = 0
        this.sonarT = t + SONAR_REBOOT
      }
      this.voltGrace = VOLT_GRACE
    }
    this.wasShock = F.has(FAULT.SHOCK)
    if (this.wasShock) this.volt = 1
    else if (this.voltGrace > 0) this.voltGrace = Math.max(0, this.voltGrace - dt)
    else {
      if (touch) {
        if (!this.chgWas && t - this.zapT > ZAP_GAP) {
          this.volt += VOLT_HIT
          this.zapT = t
          this.jolt = Math.max(this.jolt, 0.5)
        } else this.volt += VOLT_RATE * dt
        this.chgT = t
      } else if (t - this.chgT > VOLT_HOLD && this.volt < 1) this.volt = Math.max(0, this.volt - VOLT_DECAY * dt)
      this.volt = Math.min(1, this.volt)
      if (this.volt >= 1 && F.start(FAULT.SHOCK, 2, t)) {
        this.shockT = t
        this.shocks++
        this.jolt = 1.2
        this.wasShock = true
      }
    }
    this.chgWas = touch
  }

  /**
   * 船受損 d：low 是從下面噴的（熱泉、火山），扣船底 belly；其他的（撞岩壁、火山彈、被千眼咬）扣船殼 dent。不會自己消退。
   * v：撞得多猛（撞岩壁的速度，m/s；火山的撞擊換算過），量表滿的那一下照雜湊和這個決定破洞多嚴重。
   * 正在漏水的時候兩邊都不再扣（不然剛焊好這邊、那邊馬上又破）；還猛撞（一下超過 DENT_WORSE）的話洞變大
   */
  private damage(d: number, v: number, low = false): void {
    if (d <= 0) return
    const F = this.faults
    if (low) {
      this.bellyT = this.t
      this.bellyHit = d
    } else {
      this.dentT = this.t
      this.dentHit = d
    }
    const bs = F.sev[FAULT.BREACH]
    if (bs > 0) {
      if (d > DENT_WORSE && bs < 3) F.start(FAULT.BREACH, bs + 1, this.t)
      return
    }
    const had = low ? this.belly : this.dent
    let now = Math.min(1, had + d)
    if (had < 1 && now >= 1) {
      // 撿到的鋼板：要破洞的那一下補上去（loot.ts）
      if (this.level!.salvage.usePlate(this.t)) {
        now = PLATE_LEFT
        this.burst(10, 3)
      } else if (low) this.bellyNext = breachSev(++this.breachN, this.level!.plan.seed, v)
      else this.breachNext = breachSev(++this.breachN, this.level!.plan.seed, v)
    }
    if (low) this.belly = now
    else this.dent = now
  }

  /**
   * 被千眼咬一口（level/eyes.ts）；(nx, ny) 是從牠往船的方向：整艘被撞開、船殼受損（累積滿了照樣破洞，有鋼板一樣擋得下來）。
   * 前三口不直接弄出要修的故障：牠是要玩家躲的，不是要玩家一直停下來修。last：最後一口，牠抓著船不放，等一下整艘壞掉（mauled），
   * 這時候不扣船殼（不然剛好扣滿的話，還在咬就先破一個小洞）；v：牠撞上來多快（公尺／秒；越快畫面晃得越大）
   */
  bitten(nx: number, ny: number, last: boolean, v = KICK_V): void {
    const s = this.sub
    const k = KICK_R * Math.max(0.5, Math.min(1.1, v / KICK_V))
    this.kickX = nx * k
    this.kickY = ny * k
    this.kickT = this.t
    s.vx += nx * BITE_PUSH
    s.vy += ny * BITE_PUSH
    this.jolt = 1.3
    this.burst(18, 1)
    if (!last) this.damage(BITE_DENT, BITE_V)
  }

  /** 千眼處決船（level/maul.ts），全部一起咬下去的那一下：整艘壞掉、要修很久（使用者決定的）。鋼板擋不住：撞滿四次一定要大修 */
  mauled(): void {
    this.wreck(MAUL_ROUNDS, false)
    this.mauls++
    this.burst(26, 1)
    this.jolt = SMASH_JOLT
  }

  /** 用船身撞井主（level/lord.ts）：被彈回來，船殼少一截。nx：往哪邊彈；v：撞得多快；clean：抓準破綻撞中的，傷得輕一點 */
  rammed(nx: number, v: number, clean: boolean): void {
    const s = this.sub
    this.kickX = nx * KICK_R * 0.8
    this.kickY = 0
    this.kickT = this.t
    s.vx = nx * RAM_BACK
    s.throttle = 0
    this.jolt = 1.3
    this.burst(16, 1)
    this.damage(RAM_DENT[clean ? 1 : 0], v)
  }

  /** 被井主的觸手抓住（level/lord.ts）：船殼少一截、整艘震一下，接下來就被往回拖（Lord.carry） */
  seized(): void {
    this.jolt = 1.4
    this.burst(18, 1)
    this.damage(SEIZE_DENT, BITE_V)
  }

  /**
   * 被井主的四條觸手一起砸碎（解夢失敗）：跟被千眼處決一樣，焊完還要轉緊水密門；有鋼板的話擋下來。
   * 不管擋不擋得住，整個畫面都往下重重一震（使用者要的 smash）
   */
  crushed(): void {
    this.wreck(MAUL_ROUNDS)
    this.burst(26, 1)
    this.jolt = SMASH_JOLT
    this.kickX = 0
    this.kickY = -1.6 * KICK_R
    this.kickT = this.t
  }

  /** 火山現在打不壞船嗎：噴穿的洞剛修好、水還沒抽完，或鋼板剛擋下來（見 WRECK_JET；撞岩壁照樣會壞） */
  private get hullSafe(): boolean {
    return this.drying || this.t < this.plateHold
  }

  /**
   * 整艘壞掉（被大火山噴穿，見 WRECK_JET；被怪物打壞）：有鋼板的話擋下來，不然直接一個最大的破洞、斷電，
   * 水 WRECK_FILL 秒灌滿。是整個船殼的大洞，不是船底的裂縫。rounds：破洞要補幾輪；plate：鋼板擋不擋得住
   */
  private wreck(rounds = 1, plate = true): void {
    const t = this.t
    this.jolt = 1.5
    // 已經進水斷電、正在修的話鋼板補不上了（焊好的不會掉，見 Faults.wreck）
    if (plate && !this.blackout && this.level!.salvage.usePlate(t)) {
      this.dent = PLATE_LEFT
      this.plateHold = t + PLATE_HOLD
      this.burst(10, 3)
      return
    }
    this.faults.wreck(t, rounds)
    this.wrecked = true
    this.dent = 1
    this.off = false
    if (!this.blackout) {
      this.blackout = true
      this.blackouts++
    }
    this.burst(40, 3)
  }

  /** 緊急吹除的時候，低的那一頭的水櫃從船底噴出一大團氣泡：看得出來是船自己在扶正 */
  private blowBubbles(dt: number): void {
    if (!this.blowing) {
      this.blowAcc = 0
      return
    }
    this.blowAcc += BLOW_N * this.blowK * dt
    if (this.blowAcc < 1) return
    const pose = this.pose()
    // 船頭（u 正的那一頭）朝哪邊跟著轉身變：看兩頭哪一頭在下面
    toWorld(pose, TANK_ARM, 0, this.tmp)
    const bow = this.tmp.y
    toWorld(pose, -TANK_ARM, 0, this.tmp)
    const end = bow < this.tmp.y ? TANK_ARM : -TANK_ARM
    const seed = this.level!.plan.seed + 3371
    while (this.blowAcc >= 1) {
      this.blowAcc--
      const n = this.bubbleSeq++ * 7
      const u = end + (hash1(n, seed) - 0.5) * 5
      toWorld(pose, u, -hullHalf(u) - 0.3, this.tmp)
      this.bubbles.spawn(this.tmp.x, this.tmp.y, (hash1(n + 1, seed) - 0.5) * 5, -1.5 * hash1(n + 2, seed), 0.1 + 0.28 * hash1(n + 3, seed) ** 2, 1.6 + 2 * hash1(n + 4, seed))
    }
  }

  /**
   * 破洞的時候空氣從洞口一直冒出去（進的水越多冒得越少；決定性：雜湊）。洞在朝鏡頭的那一面，空氣沿著船殼往上竄：
   * 從洞口正上方的船殼上緣（指揮塔那一段是塔頂；船身剛好倒過來的時候是朝上的龍骨那一邊）冒出來。
   * 直接從洞口冒的話畫不出來（氣泡蓋在潛水艇上的不畫），要浮過整片船身才看得到
   */
  private leakBubbles(dt: number): void {
    const F = this.faults
    const bs = F.sev[FAULT.BREACH]
    const leak = F.leak
    const draining = bs === 0 && !this.blackout && this.flood > 0
    if (leak <= 0) this.leakAcc = 0
    else this.leakAcc += (5 + 5 * bs) * leak * (1 - 0.75 * this.flood) * dt
    // 抽水：船殼上面的排水口一直往外噴（水越多噴越多），抽完就停：看得到船裡還有水、正在抽
    if (!draining) this.drainAcc = 0
    else this.drainAcc += DRAIN_N * Math.min(1, 0.3 + this.flood) * dt
    if (this.leakAcc < 1 && this.drainAcc < 1) return
    const pose = this.pose()
    const flipped = Math.abs(pose.flip) > Math.PI / 2
    const seed = this.level!.plan.seed + 3329
    const top = (u: number): number =>
      flipped ? -(hullHalf(u) + 0.4) : u > SAIL_U0 && u < SAIL_U1 ? SAIL_TOP + 0.3 : hullHalf(u) + DECK_H + 0.4
    while (this.leakAcc >= 1) {
      this.leakAcc--
      const n = this.bubbleSeq++ * 7
      // 從還沒補的哪一處冒（照每一處進水的比例）：洞口附近、裂縫的全長
      let r = hash1(n + 2, seed) * leak
      let i = F.spotK
      while (i < SPOTS - 1 && r > F.leakAt(i)) r -= F.leakAt(i++)
      const half = i === 0 && !F.low ? 0.8 * HOLE_R[bs] : CRACK_HL[bs]
      const u = F.spotU[i] + (hash1(n + 1, seed) - 0.5) * 2 * half
      toWorld(pose, u, top(u), this.tmp)
      this.bubbles.spawn(this.tmp.x, this.tmp.y, (hash1(n + 3, seed) - 0.5) * 1.5 + this.sub.vx * 0.5, 0.8 + 1.6 * hash1(n + 4, seed),
        0.06 + 0.16 * hash1(n + 5, seed), 1.5 + 2 * hash1(n + 6, seed))
    }
    while (this.drainAcc >= 1) {
      this.drainAcc--
      const n = this.bubbleSeq++ * 7
      const u = DRAIN_U + (hash1(n + 1, seed + 5) - 0.5) * 0.5
      toWorld(pose, u, top(u), this.tmp)
      this.bubbles.spawn(this.tmp.x, this.tmp.y, (hash1(n + 3, seed + 5) - 0.5) * 0.8 + this.sub.vx * 0.5, 2.5 + 2 * hash1(n + 4, seed + 5),
        0.05 + 0.1 * hash1(n + 5, seed + 5), 1 + 1.2 * hash1(n + 6, seed + 5))
    }
  }

  /** 出事的那一下：船身附近冒一陣氣泡（kind 0 冰封、1 撞擊、2 螺旋槳、3 破洞：冒的地方不一樣） */
  private burst(n: number, kind: number): void {
    const pose = this.pose()
    const seed = this.level ? this.level.plan.seed : 0
    const F = this.faults
    const sd = seed + 3313
    for (let k = 0; k < n; k++) {
      const r1 = this.seqRnd(1, sd)
      const u = kind === 2 ? -15 - 3 * r1 : kind === 3 ? F.holeU + (r1 - 0.5) * 3 : (r1 - 0.5) * 30
      const r2 = this.seqRnd(2, sd)
      toWorld(pose, u, kind === 3 ? F.holeV + (r2 - 0.5) * 2 : (r2 - 0.4) * 8, this.tmp)
      this.bubbles.spawn(this.tmp.x, this.tmp.y, (this.seqRnd(3, sd) - 0.5) * 5, (this.seqRnd(4, sd) - 0.2) * 4, 0.1 + 0.25 * this.seqRnd(5, sd), 1.2 + 2 * this.seqRnd(6, sd))
    }
  }

  /**
   * 自動駕駛：回傳 [油門, 升降]。照地形的通道（Terrain.pathY，一定過得去）開：船身加指揮塔的中間對準通道中線，
   * 往前看 SIGHT 公尺先升降。手動開到別的地方再交回來，可能會卡在岩壁上：推不動超過 2.5 秒就倒車 2 秒再試
   */
  private drive(dt: number): [number, number] {
    const s = this.sub
    const target = this.terrain.pathY(s.x + SIGHT) - BODY_MID
    // 差多少就升降多少，再減一點現在的升降速度（快到的時候不要衝過頭）。係數是照升降力 8.6 調的：
    // 升降力變大了，換算回一樣的加速度（不然會衝過頭、修過頭）；差很多的時候一樣全力
    const lift = Math.max(-1, Math.min(1, ((target - s.y) * 0.25 - s.vy * 0.15) * (8.6 / LIFT)))
    if (this.t < this.reverseUntil) return [-0.5, lift]
    if (s.throttle > 0.3 && s.vx < 0.25) this.stuck += dt
    else this.stuck = Math.max(0, this.stuck - dt * 2)
    if (this.stuck > 2.5) {
      this.stuck = 0
      this.reverseUntil = this.t + 2
    }
    return [CRUISE, lift]
  }

  /** 碰到岩壁：沿著法向量推出來、去掉往牆裡的速度 */
  private collide(dt: number): void {
    const s = this.sub
    const pose = this.hitPose()
    const cn = this.contact
    const cp = this.contactPen
    let px = 0
    let py = 0
    let n = 0
    let deep = 0
    for (let i = 0; i < HITBOX.length; i++) {
      const h = HITBOX[i]
      const r = h[2]
      toWorld(pose, h[0], h[1], this.tmp)
      const d = this.terrain.sdf(this.tmp.x, this.tmp.y)
      const pen = r - d
      if (pen <= 0) continue
      this.terrain.normal(this.tmp.x, this.tmp.y, this.nrm)
      px += this.nrm.x * pen
      py += this.nrm.y * pen
      cn[2 * n] = this.nrm.x
      cn[2 * n + 1] = this.nrm.y
      cp[n] = pen
      this.contactProp[n] = IS_PROP[i] ? 1 : 0
      if (IS_PROP[i] && !this.held) this.propTouch = true
      // 碰到的是不是帶電的礦石：往岩石裡一點點（表面那一格）看是哪一種岩石
      if (this.level && !this.chgTouch) {
        const dd = this.terrain.sdf(this.tmp.x, this.tmp.y) + 0.15
        if (this.terrain.matAt(this.tmp.x - this.nrm.x * dd, this.tmp.y - this.nrm.y * dd) === TMAT.CHARGE) this.chgTouch = true
      }
      n++
      deep = Math.max(deep, pen)
    }
    this.touching = n > 0
    this.knock = 0
    if (n === 0) {
      this.bump = Math.max(0, this.bump - dt * 2)
      return
    }
    // 推出來：方向是每個碰到的圓「陷多深 × 法向量」加起來，距離是順著這個方向陷最深的那個的一半（軟軟的，輕輕碰到不會彈）。
    // 不能把每個圓的推力直接加起來：整排圓貼著地板的時候會推好幾倍遠，彈開又撞回來；夾在窄縫裡上下來回彈
    const pl = Math.hypot(px, py)
    if (pl > 1e-9) {
      const dx = px / pl
      const dy = py / pl
      let a = 0
      for (let k = 0; k < n; k++) a = Math.max(a, cp[k] * (cn[2 * k] * dx + cn[2 * k + 1] * dy))
      s.x += dx * a * 0.5
      s.y += dy * a * 0.5
    }
    // 陷得很深（被熱泉、衝擊波壓在岩壁上，或擠進比船還窄的縫、兩面的牆從上下夾住）：
    // 不能照「法向量的平均」推——夾住的時候上下的法向量互相抵銷，平均出來的方向是亂的，每一步往亂的方向推、
    // 速度也往亂的方向擋，船就卡死在那裡。改成在附近找一個陷得最淺的位置搬過去
    if (deep > MAX_PEN) this.depenetrate()
    // 速度：每個碰到的地方各自擋掉往牆裡的那一部分（夾在兩面牆中間的時候，沿著縫的速度留著，退得出來）
    let hitV = 0
    for (let k = 0; k < n; k++) {
      const nx = cn[2 * k]
      const ny = cn[2 * k + 1]
      const vn = s.vx * nx + s.vy * ny
      if (vn < 0) {
        s.vx -= nx * vn * 1.15
        s.vy -= ny * vn * 1.15
        hitV = Math.max(hitV, -vn)
        if (this.contactProp[k]) this.propV = Math.max(this.propV, -vn)
      }
    }
    if (hitV > 0) this.bump = Math.min(1, this.bump + Math.min(1, hitV * 0.5))
    this.knock = Math.min(hitV, Math.hypot(this.ownX, this.ownY))
    // 撞進岩壁累積損傷（關卡才有）
    if (this.level && !this.held && hitV > DENT_V && this.t > this.safeT + 0.1) this.damage(DENT_K * (hitV - DENT_V) * (hitV - DENT_V), hitV)
  }

  /** 潛水艇原點在 (x, y)（俯仰、左右照現在的）的時候，碰撞框最多陷進岩石多深（負的 = 離岩石還有多遠） */
  private penAt(x: number, y: number): number {
    const p = this.hitPose()
    const c = Math.cos(p.pitch)
    const sn = Math.sin(p.pitch)
    const dy = p.y - this.sub.y
    let m = -Infinity
    for (let i = 0; i < HITBOX.length; i++) {
      const h = HITBOX[i]
      const u = p.k * h[0]
      const v = h[1]
      const pen = h[2] - this.terrain.sdf(x + u * c - v * sn, y + dy + u * sn + v * c)
      if (pen > m) m = pen
    }
    return m
  }

  /** 船（原點）放在 (x, y) 不會碰到岩壁 */
  fitsAt(x: number, y: number): boolean {
    return this.penAt(x, y) <= 0
  }

  /** 船直直開得到 (x, y) 嗎：一路上碰撞框都不碰到岩壁（異文的念力要拉過去以前先看） */
  clearTo(x: number, y: number): boolean {
    const { x: x0, y: y0 } = this.sub
    const n = Math.ceil(Math.hypot(x - x0, y - y0) / 3)
    for (let k = 1; k <= n; k++) if (this.penAt(x0 + ((x - x0) * k) / n, y0 + ((y - y0) * k) / n) > 0.1) return false
    return true
  }

  /** 卡死的保險（見 WEDGE_T） */
  private unwedge(dt: number): void {
    const s = this.sub
    const a = this.wedgeAt
    const held = this.input.x !== 0 || this.input.y !== 0
    if (this.autopilot || !held || !this.touching || Math.hypot(s.x - a.x, s.y - a.y) > WEDGE_D) {
      this.wedgeT = 0
      a.x = s.x
      a.y = s.y
      return
    }
    this.wedgeT += dt
    if (this.wedgeT < WEDGE_T) return
    this.wedgeT = 0
    // 往哪邊動一點會比較鬆（或一樣）：只是頂著牆，不用管
    const cur = Math.max(this.penAt(s.x, s.y), MAX_PEN) + 0.02
    for (let k = 0; k < 16; k++) {
      if (this.penAt(s.x + 0.5 * DEPEN_DIR[2 * k], s.y + 0.5 * DEPEN_DIR[2 * k + 1]) <= cur) return
    }
    // 找比現在鬆一點以上的地方（都沒有的話不動）
    let best = this.penAt(s.x, s.y) - 0.05
    let bx = s.x
    let by = s.y
    for (const r of WEDGE_R) {
      for (let k = 0; k < 16; k++) {
        const x = s.x + r * DEPEN_DIR[2 * k]
        const y = s.y + r * DEPEN_DIR[2 * k + 1]
        const p = this.penAt(x, y)
        if (p < best) {
          best = p
          bx = x
          by = y
        }
      }
    }
    if (bx === s.x && by === s.y) return
    s.x = bx
    s.y = by
    s.vx = s.vy = 0
    this.unstuck++
  }

  /**
   * 陷得太深：在附近（16 個方向 × 幾種距離）找一個陷得最淺的位置，搬過去（只搬到陷 MAX_PEN 為止那麼遠就好，
   * 找不到更好的就不動）。很少發生（平常輕輕碰到不會到這裡），所以多算幾次 sdf 沒關係
   */
  private depenetrate(): void {
    const s = this.sub
    let best = this.penAt(s.x, s.y)
    if (best <= MAX_PEN) return
    let bx = s.x
    let by = s.y
    for (const k of DEPEN_STEP) {
      const r = Math.min(4, (best - MAX_PEN + 0.05) * k)
      for (let a = 0; a < 16; a++) {
        const x = s.x + r * DEPEN_DIR[2 * a]
        const y = s.y + r * DEPEN_DIR[2 * a + 1]
        const p = this.penAt(x, y)
        if (p < best - 1e-3) {
          best = p
          bx = x
          by = y
        }
      }
      if (best <= MAX_PEN) break
    }
    s.x = bx
    s.y = by
  }

  /**
   * 泡泡用的亂數：第幾個泡泡（bubbleSeq，每次呼叫往後一個）的雜湊。寫成方法而不是在迴圈裡建一個小函式：
   * 每一步都建的話會一直配置記憶體，手機上累積到一定量就停下來回收（垃圾回收），那一格就卡一下
   */
  private nextRnd(seed: number): number {
    return hash1(this.bubbleSeq++, seed)
  }

  /** 同上，一個泡泡要好幾個數（m = 第幾個數） */
  private seqRnd(m: number, seed: number): number {
    return hash1(this.bubbleSeq++ * 7 + m, seed)
  }

  /**
   * 熱泉、火山冒的泡泡（畫面附近的才冒）：噴的時候一大串，快要噴的時候零零星星。
   * 亂數用雜湊（第幾個泡泡），同樣的操作每次都一樣
   */
  private hazardBubbles(dt: number): void {
    const plan = this.level!.plan
    const t = this.t
    const cx = this.cam.x
    const cy = this.cam.y
    // 上下也要挑：井很深，底下、頭上看不到的噴口不能把氣泡都用掉（最多 Bubbles.MAX 個）
    const dyV = this.viewH + 40
    const sd = plan.seed + 4049
    let k = 0
    const vents = plan.vents
    for (let j = 0; j < vents.length; j++) {
      const v = vents[j]
      const acc = k++
      if (Math.abs(v.x - cx) > this.viewW || Math.abs(v.y - cy) > dyV) continue
      const s = ventNow(v, t, this.vn)
      // 冷泉流的是鹵水，不冒泡
      this.hazBubble[acc] += v.dir > 0 ? (s.a * 24 * (v.w / 1.6) + s.pre * 6) * dt : 0
      while (this.hazBubble[acc] >= 1) {
        this.hazBubble[acc]--
        const r = this.nextRnd(sd)
        this.bubbles.spawn(v.x + (this.nextRnd(sd) - 0.5) * 1.4 * (v.w / 1.6), v.y + 0.3, (this.nextRnd(sd) - 0.5) * 0.8, 2 + 5 * s.a * r,
          0.07 + 0.2 * this.nextRnd(sd) ** 2, 2.5 + 3 * this.nextRnd(sd))
      }
    }
    const volcs = plan.volcanoes
    for (let j = 0; j < volcs.length; j++) {
      const c = volcs[j]
      const acc = k++
      if (Math.abs(c.x - cx) > this.viewW + 20 + 30 * c.s || Math.abs(c.y - cy) > dyV + 20 * c.s) continue
      const s = volcNow(c, t, this.cn)
      this.hazBubble[acc] += (s.erupt * 40 * Math.sqrt(c.s) + s.warn * 5 + s.sh * 60) * dt
      while (this.hazBubble[acc] >= 1) {
        this.hazBubble[acc]--
        this.bubbles.spawn(c.x + (this.nextRnd(sd) - 0.5) * 3 * c.s, c.y + 0.6, (this.nextRnd(sd) - 0.5) * 2.5 * c.s,
          3 + 6 * s.erupt * this.nextRnd(sd) * Math.sqrt(c.s), 0.1 + 0.3 * this.nextRnd(sd) ** 2, 3 + 3 * this.nextRnd(sd))
      }
      // 脫氣：火山口一直冒一柱細細密密的氣泡（水變輕，潛水艇經過會往下掉）
      const dk = acc - plan.vents.length
      this.degasBubble[dk] += s.degas * (16 + 8 * c.s) * dt
      while (this.degasBubble[dk] >= 1) {
        this.degasBubble[dk]--
        const r = this.nextRnd(sd)
        this.bubbles.spawn(c.x + (this.nextRnd(sd) - 0.5) * 2.4 * s.s6, c.y + 0.6, (this.nextRnd(sd) - 0.5) * 0.8, 3.5 + 2.5 * r,
          0.05 + 0.12 * this.nextRnd(sd) ** 2, 4 + 3 * this.nextRnd(sd))
      }
    }
    // 船殼很燙：整艘冒泡（水在船殼上滾）
    this.boilAcc += Math.max(0, this.heat - 0.45) * 60 * dt
    if (this.boilAcc >= 1) {
      const pose = this.pose()
      while (this.boilAcc >= 1) {
        this.boilAcc--
        toWorld(pose, (this.nextRnd(sd) - 0.5) * 30, (this.nextRnd(sd) - 0.4) * 7, this.tmp)
        this.bubbles.spawn(this.tmp.x, this.tmp.y, (this.nextRnd(sd) - 0.5) * 0.6, 1.5 + 2 * this.nextRnd(sd), 0.05 + 0.12 * this.nextRnd(sd) ** 2,
          1 + 1.5 * this.nextRnd(sd))
      }
    }
  }
}
