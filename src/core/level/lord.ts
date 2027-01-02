/**
 * 井主：住在很深的井裡（well.ts），靠「讀心」找船。船上的人越瘋（san，0～1，越高越糟），牠越找得到船、靠得越近。
 *
 * 規則（使用者決定的）：
 *   追         進井幾秒就從黑暗裡衝出來，一來就抓。船跑的話牠越追越快（CHASE_V），全速開也甩不掉；抓完一輪不會自己走
 *              （以前撲空就退開，光靠閃躲就過得去，沒有理由撞牠）
 *   出手抓     兜帽裡的紅眼睛睜開，船要去的地方開一圈小紅眼睛（圈）→ 觸手撲過去。人還在圈裡就被抓住（GRAB）：
 *              san 大漲、船殼受傷、往回拖一段。看到圈就變向的話撲空：眼睛全部閉上，有兩三秒破綻（ACT.OPEN）。
 *              跟千眼相反：對千眼要停下來，對牠停著就會被抓。越瘋前兆越短、一次連抓兩三下；破綻沒被撞的話下一輪再多抓一下
 *   撞牠       兜帽裡全黑的時候才撞得到：第一次來還沒出手、撲空以後的破綻。眼睛睜著的時候衝過去就是自己送上去給牠抓。
 *              san 降一截、牠退開幾秒：只有這幾秒有得休息。代價：船殼受傷，以後牠一來就睜著眼。還沒出手就亂撞的話牠還會記仇
 *              （grudge）：san 漲得更快、下次撞降得更少，夢更難。以前隨時都撞得到，大家只要一直撞，這個王就沒意思了
 *   打跑       抓準破綻撞中 BEATEN 次，牠仰頭大叫、轉身、捲起觸手一划，逃進黑暗裡（FLEE，flee.ts），這一關不再來。水壓把船推開幾公尺，san 一路退到 0。
 *              撞中的不記仇、船也傷得輕；沒撞滿也不白撞：每撞中一次，夢少按 EASED 次
 *              （以前撞中也記仇，躲不掉連抓的人撞到一半還是進夢，比不理牠直接硬闖還慘，就沒有理由去撞了）
 *   san 會漲   被抓到漲一大截；牠在畫面裡也一直漲，越久漲得越快；整隻在畫面外面、被岩石擋住就不漲
 *   san 會退   看不到牠就自己慢慢退；退到 0 牠就跟丟了，要一陣子才會再來
 *   燈、聲納   不會直接讓 san 漲，可是牠靠這些找船：開著的話一次多抓一下、來得更勤
 *   san 滿了   被拖進解夢（DREAM，30 秒，見下面）
 *   解夢       船擺到畫面正中間，一顆燒著的大眼睛在船後面張開（dreamskin.ts），一圈金色的羅盤和符文圍著船（ui/dream-dial.ts）：
 *              指針（一把祭祀短刃）順時針一直轉，轉到燒得最旺的那一段按空白鍵加進度，按錯倒扣一大截；越後面轉越快、那一段越窄。時間越少瞳孔縮得越小、
 *              畫面晃得越大（轉盤不晃）；時間越少、越接近解開，火都越大，觸手越躁動、離船越近（blaze）。DREAM_T 秒以內加滿就贏。結束的時候船還在原地，直接接下去：
 *                贏了：船衝過瞳孔，四周亮回來，牠看你一眼就轉身沉下去（只放你走：解開就送船的話，故意被抓變成過井最快的辦法）
 *                輸了（使用者要的兩種，各一半）：
 *                  四條觸手一起掄起來，當著牠的面把船砸碎（CRUSH、SMASH），眼睛才在船後面闔上
 *                  觸手鬆開了，可是夢沒有醒（CURSE，curse.ts）：眼睛闔上，牠帶著項鍊走了，夢裡的火燒到外面來，
 *                  一下是燒著的假地形、一下是真的。在井裡火只燒到畫面邊上，出了井才整片燒，再 40 秒才醒。以前是項鍊斷掉變成千眼：牠要船幫牠找齊項鍊，不應該留下來（使用者決定的）
 *              不管哪一種，牠都轉身離開，這一關不再出手（不會卡死）
 *   互助       船上帶著項鍊缺的眼睛（千眼的小孩，gem.ts）：牠一來就認出來，不抓你、不用解夢，san 也不漲。眼睛飛回墜子、整條項鍊亮起來，
 *              牠用觸手把船送到井的另一頭（CARRY，一下一下奮力地划：ride.ts）。以前要先解夢、又沒撞過牠才送，使用者改成直接互助
 *   媽媽來了   帶著小孩、牠的媽媽又追在附近的話不送船：小孩嚇得叫媽媽，井主站在那裡等，媽媽一到就把牠趕走（FRAY，feud.ts）：
 *              炸開成一堆眼睛圍著牠咬，項鍊斷掉，牠逃走，這一關不再來（使用者決定的：這樣去偷小孩才合理）
 *
 * san 高的時候會看到假的東西：聲納多出假的回波（pinged）、黑暗裡睜開假的眼睛（lie），不是只有畫面變糊。
 *
 * 牠在岩石後面游（不算碰撞，岩石擋住牠：lordskin.ts 只畫在水裡），所以不會卡住；整隻被岩石擋住就等於不在畫面裡。
 * 全部決定性（雜湊），每一步不配置記憶體
 */
import { clamp, hash1, hash2, mix, smoothstep } from '../noise'
import type { Blips } from '../ocean'
import { type Ping, ringAmp, SPEED } from '../sonar'
import type { World } from '../world'
import { Curse } from './curse'
import type { Eyes } from './eyes'
import { expo, FEUD, FEUD_NEAR, FEUD_R, FEUD_WAIT, fallX, fallY } from './feud'
import { coiling, draining, FLEE, howling, lashing, turning, WASH } from './flee'
import { GEM, Gem } from './gem'
import type { Level } from './level'
import { KNOTS } from './lordarm'
import { LordCloth } from './lordcloth'
import { BODY_MID } from './plan'
import { bracing, curling, gone, rattle, RIDE, shove, strokes, whipping } from './ride'
import type { Well } from './well'

/** 不在、跟著船、被撞退、解夢、拍下來、送船、離開、這一關不再出現、抓到船往回拖、鬆開船可是夢沒有醒、被千眼的媽媽圍攻、被船打跑 */
export const LORD = { AWAY: 0, STALK: 1, BACK: 2, DREAM: 3, CRUSH: 4, CARRY: 5, LEAVE: 6, DONE: 7, GRAB: 8, CURSE: 9, FRAY: 10, FLEE: 11 } as const
/** 跟著船的時候出手抓到哪一段：還沒、盯著（圈開了）、觸手射出去了、撲空（破綻） */
export const ACT = { NONE: 0, AIM: 1, SHOOT: 2, OPEN: 3 } as const

// ── san（1 = 100%，每秒）──
/**
 * 牠在畫面裡的時候一秒漲多少（還要乘下面的 RAMP）。使用者嫌慢過四次：漲得慢的話躲一躲就過去了，沒有理由冒險去撞牠。
 * 現在都不撞的話，躲得再好也是二十秒左右就滿；撞開牠的那幾秒才退得下來。
 * 不能再快了：量過 0.06，不理牠直接硬闖的人少被抓一次就進夢，更早脫身，反而比去撞牠划算
 */
const SEEN = 0.052
/**
 * 越漲越快：一開始是上面的幾倍，連續 RAMP_T 秒以後再加多少倍；看不到牠、撞開牠以後 RAMP_OFF 秒歸零。
 * 整段一樣快的話，快到有感覺就來不及反應；這樣馬上撞開牠只漲一點，拖著不撞才會衝上去
 */
const RAMP = [0.5, 1] as const
const RAMP_T = 4
const RAMP_OFF = 1.5
/**
 * 牠身上的幾個點（往船的方向、往上，公尺）：有一個露在畫面裡就算看得到牠。照量到的輪廓往裡面縮幾公尺
 * （帽子往船那邊 -2～27、底下的袍子 -20～26），只露出一條邊的時候不算（玩家還沒注意到）
 */
const SPOTS = [[20, 14], [8, 17], [18, 0], [5, 3], [18, -14], [2, -12], [18, -26], [-10, -16]] as const
/** san 停了幾秒開始退；在井裡、離開井以後每秒自己退多少 */
const CALM_WAIT = 1.2
const EASE_IN = 0.03
const EASE_OUT = 0.05

// ── 牠怎麼動 ──
/** 進井幾秒以後才出現；帶著小孩、被媽媽追進來的話馬上出來 */
const RISE_T = 3
const RISE_NOW = 0.7
/**
 * 退開的時候（被撞開、剛抓到放手、一直沒機會出手）在畫面的邊外面幾公尺（斗篷往船這邊伸 27 公尺）；
 * 靠過來的時候離船幾公尺（還沒瘋、瘋到 STAY 以上）：兜帽一定要在畫面裡，眼睛有沒有睜開是玩家要看的東西
 */
const OUT = 33
const CLOSE = [41, 35] as const
/** 靠過來這麼久都沒機會出手（中間一直有岩石）就先走，換個地方再來；隔多久（最短幾秒、再加多少；瘋滿的時候隔得短幾成） */
const PEEK_T = 5
const PEEK_GAP = [3, 2]
const GAP_K = 0.5
/** 燈關著、DARK_PING 秒沒發過聲納：牠找不太到船，一次少抓一下 */
const DARK_PING = 4
/** 瘋到這麼多以上，牠把船看得一清二楚：貼得最近，抓到放手以後馬上再來 */
const STAY = 0.8
/** 退開的時候游多快（公尺／秒）：要快，不然牠都轉身要走了，san 還一直漲 */
const AWAY_V = 30
/** 靠過來的頭 DASH_T 秒從黑暗裡衝出來（公尺／秒），衝到旁邊自己會慢下來 */
const DASH_V = 40
const DASH_T = 1.8
/**
 * 船跑掉的時候牠越追越快（公尺／秒：一開始、CHASE_T 秒以後）；離想要的距離 LAG 公尺以上算跑掉了。船全速 20.8：
 * 一開始拉得開一點，接著牠就衝上來。以前最快 16，全速往反方向開就再也追不上（量過：有一口井從頭到尾一次都沒被抓）
 */
const CHASE_V = [14, 40] as const
const CHASE_T = 1.5
const LAG = 4
/** 挑哪一邊出現的時候往旁邊看幾公尺：中間有岩石的話，看得到牠卻撞不到 */
const ROOM = 60
/** 讀不到了（san 退到 0）：退開多久不來看 */
const REST_T = 8
/** 這一輪瘋到幾成以上，退下來才算甩掉牠（不然只瞄到牠一眼、退完就換到十幾秒的安全） */
const READ = 0.4
/** 聽到一聲聲納，提早幾秒靠過來 */
const LURE = 3

// ── 出手抓 ──
/**
 * 紅眼睛睜開、圈開出來以後幾秒抓下來（還沒瘋、瘋滿）；連抓的時候一下比一下短，最短幾秒。
 * 量過：看到圈 0.35 秒以後才變向，2.1 秒哪個方向都躲得掉，1.7 秒停著的話要斜斜開才躲得掉，再短的話停著一定被抓、全速往前的也來不及煞車
 */
const LEAD = [2.1, 1.75] as const
const COMBO = 0.95
const LEAD_MIN = 1.7
/** 最後這幾秒觸手才射出去（前面在斗篷底下繃緊） */
export const SHOOT = 0.3
/** 圈一半多大（前後、上下，公尺）：差不多是船的大小再多一點，船的中間還在裡面就被抓 */
export const GRASP = [21, 9.5] as const
/** 圈不會開在離船這麼遠以外（畫面一半寬、一半高再少幾公尺）：看不到的圈躲不了 */
const GRASP_IN = [15, 7] as const
/** 船全速、升降大約多快（world.ts 的 TOP_SPEED、TOP_LIFT）：瘋了以後牠讀得到你按著哪個方向，不只看船現在怎麼動 */
const SHIP_V = [20.8, 10.8] as const
/**
 * 圈開在前面幾成的地方（1 = 照現在的速度、抓下來的時候剛好到）：一直往同一邊開的話第一個數字，剛調過頭的話第二個（多半還會再調）；
 * 跟 STEADY_T 秒以前的速度差幾成算剛調過頭（開始算、整個算）
 */
const AHEAD = [0.85, 0.45] as const
const STEADY_T = 1.2
const TURNED = [0.4, 1] as const
/**
 * 牠記得你最近怎麼開（每秒記 MEMO_HZ 次，記 MEMO 次 = 30 秒）：跟現在很像的那幾刻，接下來走去哪裡，平均起來就是這次猜的地方。
 * 只照速度猜的話，不看圈、一直左右晃或繞圈圈就躲得掉（量過：晃有三到六成躲掉、繞圈圈全部躲掉；這樣猜八九成抓得到，
 * 晃得快慢不一也一樣）。直直開的時候兩種猜法一樣；看到圈才變向的人每次的樣子都不一樣，找不到像的就照速度猜
 */
const MEMO_HZ = 12
const MEMO = 360
/** 差多少算 1（超過就不像了）：離最近這幾秒的中間（左右、上下，公尺）、速度（左右、上下，公尺／秒）；「中間」看最近幾秒 */
const ALIKE = [9, 5, 6, 3.5] as const
const MID_T = 2
/** 一筆幾個數字：在哪裡、離中間多遠、多快、是第幾段（被拖走過就不連著了，不能接起來看） */
const MEMO_N = 7
/** 靠到旁邊以後幾秒出手；第一次來從衝出來算起至少幾秒（以前盯著看三秒多才出手，看起來像「不撞牠，牠就不抓人」） */
const READY = 0.35
const FIRST = 1.7
/** 一次最多連抓幾下 */
const COMBO_MAX = 3
/**
 * 撲空以後幾秒動不了（破綻）；眼睛幾秒閉上（這是「現在撞」的訊號，要快）。破綻過了沒被撞，牠不走，爬起來再抓一輪。
 * 船一直往反方向跑的話提早爬起來：至少 RUN_T 秒（要回頭撞的人來得及回頭）、還跑得比 RUN_V 快（公尺／秒）
 */
const OPEN_T = 2.8
const SHUT_T = 0.22
const RUN_T = 1.3
const RUN_V = 10
/** 抓準破綻撞中幾次，牠就逃走（使用者要的，以前 3 次）。次數變多，船就要傷得輕（world.ts 的 RAM_DENT）、san 漲得快（SEEN），不然又變成硬闖划算 */
export const BEATEN = 4
/** 被抓到：san 漲多少、往回拖幾公尺、拖多快（公尺／秒）、頭尾各幾秒慢下來 */
const GRAB_SAN = 0.24
const DRAG = 70
const DRAG_V = 45
const DRAG_R = 0.55

// ── 撞牠 ──
/**
 * 撞上去至少多快（公尺／秒）；san 降現在的幾成，記仇的話一次比一次少（只剩前一次的幾成）。
 * 照「現在的幾成」算：固定降多少的話，一看到牠就撞（san 還很低）每次都歸零，變成最划算的打法
 */
const RAM_V = 14
const RAM_EASE = 0.35
const RAM_FADE = 0.9
/** 牠記仇：每亂撞一次 san 漲得多快幾成（沒有上限）；退開幾秒，一次比一次短；燈、聲納開著的話牠找回來快幾倍 */
const GRUDGE = 0.15
const BACK_T = [8, 7, 6, 5]
const NOISY = 2
/** 靠過來的時候，船慢慢開過去牠會往後讓（最快跟到每秒幾公尺）：要全速衝過去才算撞，照路線慢慢開不會不小心撞到 */
const YIELD = 13
/**
 * 兜帽全黑的時候全速衝過去，牠不躲，還用這個速度迎上來（公尺／秒）：是破綻就要撞得到。
 * 只是站著等的話，四十公尺外船要開兩秒半才碰得到，破綻早就過了
 */
const MEET = 18

/**
 * 被打跑（flee.ts）。站的地方：撞到以後退到離船 FAR 公尺（太近的話斗篷壓在船頭上；畫面窄、水不夠寬的時候近一點，最近 NEAR，整段都看得到牠），
 * 轉過去的時候往回補 TURN 公尺（面向哪邊，身體就往哪邊偏：補回來才像在原地轉），背對著船以後最多用 V 公尺／秒跟著船（倒退著追很怪）。
 * 再來是：大叫的時候畫面震多大、鏡頭往牠那邊移幾公尺；一划以後衝多快（公尺／秒）、幾秒衝到最快；
 * 一秒冒幾顆氣泡：大叫的時候從帽口、一划的時候往船那邊噴
 */
const STAND = { FAR: 44, NEAR: 30, TURN: 20, V: 14 } as const
const ROAR = 1.5
const PEEK = 8
const BOLT_V = 180
const BOLT_T = 0.4
const SPRAY = [45, 900] as const
/**
 * 一划的那一下（跟送船一樣的做法，更重）。LURCH：鏡頭跟不上，船在畫面上被轟開幾公尺（畫面窄的時候最多 WIDE 成）；THUD：重重震幾公尺；
 * HUM：捲到底繃著的時候微微抖幾公尺；SMEAR：船被轟開的時候，海裡的顆粒拉成幾秒的路那麼長的線
 */
const BLAST = { LURCH: 14, WIDE: 0.14, THUD: 3, HUM: 0.5, SMEAR: 0.2 } as const

// ── 解夢 ──
/** 幾秒以內要加滿（使用者要的：20 秒太短，再久一點） */
export const DREAM_T = 30
/** 轉盤一圈幾朵火苗；要按的那一段的頭對齊火苗、尾對齊半朵：看到的就是算的 */
export const NOTCH = 72
/**
 * 轉盤（玩法照使用者要的 DBD 那種）。一圈 = 1，從正上方順時針算：指針一秒轉幾圈（一開始、快滿的時候，中間越來越快）、
 * 要按的那一段多寬、開頭全白的那一小塊多寬（按得剛剛好，加比較多）
 */
const SPIN = [0.68, 1.1] as const
const ZONE = [0.14, 0.095] as const
export const GREAT = 0.03
/**
 * 按對幾次才滿；每撞中一次破綻少幾次；每亂撞一次多幾次、最多算幾次；剛剛好的抵幾次、按錯倒扣幾次。
 * 使用者要難一點、扣重一點（以前 18 次、扣 0.8）。量過：手感一般的人（差 45 毫秒）八成多解得開、差 65 毫秒的一成多，亂按一定解不開
 */
const NEED = 20
const EASED = 5
const SPITE = 1.5
const HARDER = 3
const GREAT_K = 1.6
const MISS = 2.5
/** 按對以後，下一格開在指針前面多遠（最近、最遠）：太近來不及看（轉盤圍著整艘船，眼睛要移動很遠） */
const NEXT = [0.4, 0.78] as const
/** 早一點點、晚一點點也算：螢幕、鍵盤都會慢幾毫秒 */
const SLACK = [0.006, 0.014] as const
/** 夢的眼皮幾秒張開、幾秒闔上；進到夢裡幾秒以後指針才開始轉、才開始算時間；船擺到正中間、放回去各幾秒 */
const OPEN_UP = 1.1
const SHUT = 0.35
const LEAD_IN = 1.3
const CENTER_T = [0.9, 1.3] as const
/** 夢蓋住幾成的時候外面的世界全黑（veil）：亮回來的時候從這裡開始 */
export const DARK = 1 / 3
/** 瞳孔多大（一開始、時間到的時候；1 = 29 公尺，dreamskin.ts 的 EYE_M）：一開始整艘船和轉盤都在裡面，最後咬到船頭船尾 */
export const PUPIL = [0.84, 0.5] as const
/**
 * 夢有多激烈（Lord.blaze）：時間越少、越接近解開都越激烈（使用者要的），兩個有一個到底就是 1。火燒多大、觸手多躁動、離船多近都照它。
 * 次方：時間、進度前面漲得慢一點；一秒追上幾成（按錯倒扣一大截的時候不會一下子跳掉）
 */
const BLAZE = [1.3, 1.2, 2.2] as const
/** 觸手一直往船伸，最激烈的時候離船殼幾成（1 = 碰到，Lord.press）；按錯往前撲多少、按對縮回去多少 */
const PRESS = 0.86
const LUNGE = [0.24, 0.12] as const
/** 觸手甩得多快：平常 1，最激烈的時候、按錯的那一下各再加多少 */
const WRITHE = [2.2, 2.5] as const
/** 滿了：幾秒衝過瞳孔（整顆眼睛放大到幾倍，越來越快）、四周再幾秒亮回來 */
const WAKE_UP = 0.75
export const ZOOM = 4
const FADE_IN = 0.5
/**
 * 沒解開：四條觸手一起掄起來，一下重重砸在船上，船當場碎掉（使用者要的 smash；一條一條輪流打的、拿尖端戳的都被退回過）。
 * 重是靠節奏：先往後仰、舉得高高的（WIND 秒），繃著再往後拉一點，然後一下子砸下去（SWING 秒，第 SMASH 秒打到），打到以後壓住不動
 */
const WIND = 0.55
const SWING = 0.16
export const SMASH = 1.1
/** 打完壓著船幾秒眼睛才闔上；瞳孔縮到多小；船被打沉幾公尺、整顆眼睛往外震幾成；整個畫面跟著震，比按錯的時候大幾倍 */
const SQUEEZE = 0.75
const BITE = 0.32
const SINK_M = 5
const PUNCH = 0.14
const QUAKE = 2.4
/** 沒解開的時候多常是夢沒有醒（不然是拍碎）；一開始跟拍碎一模一樣，觸手往後縮，可是沒有合起來：盯著船幾秒，眼睛就闔上了 */
const CURSE_P = 0.5
const SPARE = 1.05
/** 夢沒有醒的時候，畫面裡發瘋的樣子（站不穩、暗角、疊影）只有 san 的幾成：假的地形已經夠亂了 */
const HAZY = 0.45
/** 還在井裡的時候再乘這個（心跳也是）：在井裡要輕，而且會待很久 */
const FAINT = 0.4
/** 出了井以後，要鑽回井裡這麼深（公尺）才算回去：不會在井口一直切換 */
const BACK_IN = 20
/** 夢結束以後牠站在離船幾公尺的地方，看你一眼就走；眼皮快闔上了才看得到牠（第幾秒開始、整隻出現） */
const NOD = 44
const SHOWN = [0.2, 0.5] as const
/**
 * 夢裡的搖晃（弧度；轉盤是網頁的元件，不跟著晃）：整個畫面左右斜（一開始、時間到的時候）、船一頭高一頭低，
 * 按錯、被拍中的那一下多晃多少
 */
const ROLL = [0.014, 0.03] as const
const HEAVE = [0.03, 0.065] as const
const KNOCK = [0.02, 0.09] as const

/**
 * 兜帽裡平常是黑的：出手抓、瘋到第一個數字以上、或撞了牠以後，紅眼睛才睜開；降到第二個數字以下才閉上（在邊緣才不會一直開開關關）。
 * 撞到以後至少瞪幾秒；睜開、閉上各幾秒
 */
const WAKE = [0.55, 0.4] as const
const GLARE_T = 5
const WAKE_T = [0.3, 1.6] as const

/** san 多少以上聽得到心跳 */
export const BEAT = 0.08

/**
 * 送船（ride.ts 是時間表）。海裡的顆粒拉成幾秒的路那麼長的線；每划一下船往前頂出去幾公尺（蓄力的時候先往回縮幾公尺）、牠自己多往前竄幾公尺；
 * 畫面：划出去那一下震幾公尺，衝得快的時候、捲到底繃著的時候微微抖幾公尺；鏡頭往牠那邊移幾公尺（看得到整隻在游）；
 * 一秒冒幾顆氣泡：觸手甩出去的時候從觸手上、平常從船身旁邊刮過去
 */
const SMEAR = 0.09
const LURCH = [7, 1.8] as const
const SPRINT = 5
const THUD = 2
const HUM = [0.1, 0.32] as const
const ASIDE = 11
const WAKE_N = [330, 34] as const
/**
 * 觸手甩出去的時候往後甩、往外散開各多少：往左右游、往上游、往下游。根部在斗篷底下，往下游的時候要整條翻上去，
 * 直直往上甩的話一半的長度都花在轉彎：往外多一點，像傘撐開一樣
 */
const SPREAD = [[1, 0.35], [1, 0.55], [0.5, 1]] as const
/** 送之前先把眼睛裝回去：牠靠過來幾秒、眼睛飛幾秒、項鍊亮起來幾秒 */
const GIVE = [1.4, 0.9, 1.3] as const
/** 快到井底了（剩不到 NIGH 公尺）不用送：幾秒開始飛、飛幾秒，牠多站幾秒才走 */
const NIGH = 60
const TAKE = [0.55, 0.6, 1.6] as const
/** 帶著眼睛、沒遇到牠就過了井：離開井底幾公尺算過了（到這麼遠為止都算） */
const PAST = [50, 400] as const
/**
 * 被媽媽圍攻（feud.ts）：被咬得左右、上下晃幾公尺；觸手往四面八方亂揮（一秒換幾個方向、伸多長，公尺）；
 * 逃走的時候往旁邊、往下多快（公尺／秒，越來越快），幾秒以後隱進黑暗；鏡頭往牠那邊移幾公尺（整隻都看得到）
 */
const TOSS = [2.4, 1.5] as const
const FLAIL = [2.6, 27] as const
const ROUT = [8, 52] as const
const ROUT_T = 1.25
const LEAN = 21
/** 項鍊的墜子在牠身上的哪裡（往船的方向、往上，公尺；照 lordskin.ts 的 jewel 量的）：斷掉的時候從這裡掉下去 */
const CHARM = [17, -11] as const
/** 項鍊、媽媽最後移到哪裡：離斷掉的地方往外、往上幾公尺；直拿的手機左右很窄，移到船的下面（往船那邊、往下） */
const REGROUP = [20, 7, -11, -19] as const

/** 假的眼睛最多幾隻；出手抓的時候前幾隻去圍成圈 */
export const LIES = 34
export const RING_N = 12
/** 瘋到幾成開始看到牠身邊的紅眼睛（到 1 的時候全部睜開） */
const LIE_FROM = 0.5

export interface LordSave {
  san: number
  grudge: number
  over: boolean
  /** 抓準破綻撞中幾次（舊的存檔沒有） */
  hits?: number
  /** 項鍊缺的眼睛怎麼了（GEM；還在窩裡、舊的存檔就沒有） */
  gem?: number
}

export class Lord {
  readonly well: Well
  state: number = LORD.AWAY
  since = 0
  /** 瘋狂值 */
  san = 0
  /** 牠還沒出手就亂撞過幾次（記仇）；抓準破綻撞中過幾次；這一關牠不會再來了（解過夢、被打跑） */
  grudge = 0
  hits = 0
  over = false
  /** 項鍊缺的眼睛：帶著它牠就幫忙（使用者要的：互助要撿到特殊道具才會觸發）。這一關沒有的話是 null，項鍊是完整的 */
  gem: Gem | null
  /** 夢沒有醒：假的地形（跟牠在哪裡、在做什麼沒有關係，牠走了還會繼續） */
  readonly curse: Curse
  /** 上一次撞牠、按對、按得剛剛好、按錯的時間（聲音、圖標） */
  ramT = -Infinity
  okT = -Infinity
  greatT = -Infinity
  wrongT = -Infinity
  /** 解夢花掉的時間（評分不算） */
  heldT = 0

  // ── 出手抓 ──
  /** 到哪一段（ACT）、從什麼時候開始；圈的中間；這一下幾秒以後抓下來 */
  act: number = ACT.NONE
  actT = 0
  aimX = 0
  aimY = 0
  lead = 0
  /** 上一次盯上船、觸手射出去、抓到、撲空、被打跑的時間（聲音、畫面） */
  aimT = -Infinity
  shootT = -Infinity
  grabT = -Infinity
  missT = -Infinity
  beatT = -Infinity
  /** 觸手伸出去幾成（1 = 到圈的中間；瞄準的時候往回縮一點）；撲空以後整隻沒力幾成（眼睛、項鍊都閉上） */
  arm = 0
  lull = 0
  /** 圈睜開幾成；兜帽裡的眼睛看著哪裡（出手的時候盯著圈，平常盯著船） */
  ring = 0
  lookX = 0
  lookY = 0
  /** 船最近怎麼開：一筆 MEMO_N 個數字；記到第幾筆（一共幾筆）、現在第幾段、上一次是什麼時候記的；最近這幾秒的中間 */
  private readonly memo = new Float64Array(MEMO_N * MEMO)
  private memoN = 0
  private memoSeg = 0
  private memoK = -1
  private midX = 0
  private midY = 0
  /** 這一輪還要抓幾下、這是第幾下；連續幾次破綻沒被撞（越來越大膽，一輪多抓幾下）；第一次來看過船了 */
  private combo = 0
  private nth = 0
  private bold = 0
  private met = false

  // ── 樣子（lordskin.ts）──
  /** 眼睛的中間在哪裡、出現了幾成、觸手伸向船幾成、看著哪裡 */
  x = 0
  y = 0
  show = 0
  reach = 0
  tx = 0
  ty = 0
  /** 夢有多激烈（BLAZE）；夢裡的觸手：伸進畫面幾成、離船多近（1 = 碰到船殼）、甩到哪裡（越激烈走得越快） */
  blaze = 0
  grip = 0
  press = 0
  writhe = 0
  /**
   * 沒解開的時候：觸手舉起來幾成（超過 1 是最後那一下舉得更高）、每一條砸下去幾成（1 = 打在船上）；上一下是什麼時候、多重；
   * 船被打得往下多少公尺（world.ts 的 pose）；被拍碎的時間
   */
  rear = 0
  slam = 0
  dip = 0
  crushT = -Infinity
  /** 解夢加滿的時間（還沒滿是無限大） */
  fullT = Infinity
  /** 解夢的轉盤（一圈 = 1，從正上方順時針）：指針在哪裡、要按的那一段從哪裡開始、多寬；加了幾成、要按對幾次、什麼時候結束 */
  needle = 0
  zone = 0
  wide: number = ZONE[0]
  prog = 0
  need = NEED
  end = 0
  /** 夢蓋住畫面幾成；火往外燒了多遠、瞳孔多大、多激動（越來越紅）、整顆眼睛放大幾倍（衝過瞳孔的時候） */
  veil = 0
  flow = 0
  pupil: number = PUPIL[0]
  rage = 0
  zoom = 1
  /** 媽媽撲過來了：是哪一隻、什麼時候開始的；項鍊什麼時候斷、斷的時候墜子在哪裡；帶著小孩等媽媽從什麼時候開始 */
  foe: Eyes | null = null
  feudT = Infinity
  dropT = Infinity
  dropX = 0
  dropY = 0
  /** 接著移到哪裡（離 dropX、dropY 幾公尺） */
  goX = 0
  goY = 0
  private waitT = NaN
  /** 紅眼睛看著哪裡（平常是船）；不看船了、跟著兜帽看幾成（仰頭大叫、轉身離開的時候）；鏡頭往旁邊移幾公尺（camera.ts） */
  private seeX = 0
  private seeY = 0
  aloof = 0
  lean = 0
  /** 被圍攻的時候站在哪裡（不算晃）、項鍊斷掉的那一刻眼睛圍著哪裡 */
  private fx = 0
  private fy = 0
  private mobX = 0
  private mobY = 0
  /** 船擺到畫面正中間幾成（camera.ts）；整個畫面斜多少（platform/webgl.ts）、船一頭高一頭低多少（world.ts 的 pose） */
  center = 0
  roll = 0
  heave = 0
  /** 假的眼睛：在哪裡、多大、睜開幾成 */
  readonly lx = new Float32Array(LIES)
  readonly ly = new Float32Array(LIES)
  readonly lr = new Float32Array(LIES)
  readonly lo = new Float32Array(LIES)
  private readonly ox = new Float32Array(LIES)
  private readonly oy = new Float32Array(LIES)
  /** 露出多少眼睛（跟著 san，但是慢慢變：撞開牠的時候 san 一下子掉下來） */
  eyes = 0
  /** 兜帽裡的紅眼睛睜開幾成（0 = 兜帽裡全黑） */
  wake = 0
  private woke = false
  /** 身體：面向哪邊、斗篷飄到哪裡（只影響畫面） */
  readonly cloth = new LordCloth()
  /** 心跳：第幾下、這一下過了幾成 */
  beats = 0
  beat = 0
  private readonly lk = new Int32Array(LIES).fill(-1)

  private vx = 0
  private vy = 0
  private side = 1
  private lastUp = -Infinity
  /** 上一次聽到的是哪一聲：牠往後退的時候，同一圈波會掃到牠兩次 */
  private heardId = -1
  /** 牠露在畫面裡（shown()，一秒算八次）；連續看了多久（0～1，RAMP_T 秒到 1）：越久漲得越快 */
  private seen = false
  private hold = 0
  /** 現在靠過來了；船跑掉、牠追了多久（0～1，越追越快）；兜帽全黑、船正全速衝過來幾成（牠迎上來，先不出手）；被撞開多久了 */
  private near = false
  private rush = 0
  private charge = 0
  private backT = 0
  private restT = -Infinity
  /** 這一輪（從 0 開始漲）最瘋到多少 */
  private top = 0
  private peekT = Infinity
  private peeks = 0
  private outT = 0
  private turnT = 0
  /** 要走之前多站幾秒（把眼睛收回去）；被打跑的那一下瘋狂值是多少（從這裡一路退到 0）、退到離船幾公尺的地方大叫 */
  private stay = 0
  private had = 0
  private stand = 0
  /** 夢裡的時間用掉幾成；擺到正中間走到哪裡（0～1，等速；center 是抹圓的）；開始合起來的時候 press 是多少 */
  private used = 0
  private mid = 0
  private from = 0
  private round = 0
  /** 沒解開的時候一定要哪一種結局（除錯用；0 = 看雜湊） */
  private fate = 0
  /** 沿著路線從 s0 搬到 s1：t 開始、一共 T 秒；ox、oy 是船本來離路線多遠。送船：beat 幾秒划一下、第 n 下是最後一下（t 是第一下，之前在蓄力）；往回拖：beat 是 0，等速拖 */
  private tow: { t: number; T: number; beat: number; n: number; s0: number; s1: number; ox: number; oy: number } | null = null
  /** 送船：往哪邊走（單位向量，慢慢轉）、多快（公尺／秒）；鏡頭被甩在後面幾公尺（world.ts） */
  private wayX = 0
  private wayY = 0
  private pace = 0
  private dashed = 0
  /** 被打跑的那一划：水往哪裡沖、多強（0～1） */
  private blastX = 0
  private blastY = 0
  tugX = 0
  tugY = 0
  /** 互助：眼睛裝回去、項鍊亮起來以後，什麼時候開始送 */
  private towT = Infinity
  private readonly pt = { x: 0, y: 0 }
  private readonly level: Level

  constructor(well: Well, level: Level) {
    this.well = well
    this.level = level
    const l = level.plan.lairs.find((o) => o.gem)
    this.gem = l ? new Gem(l) : null
    this.curse = new Curse(well.seed)
  }

  private rnd(n: number, salt: number): number {
    return hash2(n, salt, this.well.seed)
  }

  /** 解夢、送船、被抓著拖的時候：方向鍵、聲納、燈都不聽玩家的 */
  get busy(): boolean {
    return this.state === LORD.DREAM || this.state === LORD.CRUSH || this.state === LORD.CURSE || this.state === LORD.CARRY || this.state === LORD.GRAB
  }
  /** 兜帽裡是黑的：撞得到牠。看到的就是規則，所以照畫面上的眼睛算 */
  get bare(): boolean {
    return this.wake < 0.5
  }
  get dreaming(): boolean {
    return this.state === LORD.DREAM
  }
  /** 心跳多快多重：跟著 san，夢沒有醒、船還在井裡的時候輕一點 */
  get pulse(): number {
    return this.san * (this.curse.on && this.curse.mild ? FAINT : 1)
  }
  /** 船在井裡，牠也還會出手：這裡的王是牠，千眼吵不醒（level.ts 的 hushed） */
  hosts(w: World): boolean {
    return !this.over && this.inside(w, 0)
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

  /** 用觸手搬船（送到井底、抓到以後往回拖）：沿著路線搬（路線四周一定是空的） */
  carry(w: World, dt: number): boolean {
    const q = this.tow
    if (!q) return false
    const s = w.sub
    const u = w.t - q.t
    const { beat, n } = q
    const v = (q.s1 - q.s0) / (q.T - DRAG_R)
    const left = q.T - u
    // 送船一下一下地划（ride.ts）；往回拖的時候等速，頭尾各 DRAG_R 秒加速、慢下來
    const S = u >= q.T ? q.s1
      : beat > 0 ? q.s0 + ((q.s1 - q.s0) * gone(Math.max(0, u), beat, n)) / gone(q.T, beat, n)
      : u < DRAG_R ? q.s0 + (v * u * u) / (2 * DRAG_R) : left < DRAG_R ? q.s1 - (v * left * left) / (2 * DRAG_R) : q.s0 + v * (u - DRAG_R / 2)
    // 轉角抹圓；送船很快，抹得細一點，不然看得出一折一折地轉
    const r = Math.min(26, Math.abs(S - q.s0), Math.abs(q.s1 - S))
    const m = beat > 0 ? 5 : 2
    let x = 0
    let y = 0
    for (let k = -m; k <= m; k++) {
      this.level.pointAt(S + (k * r) / m, this.pt)
      x += this.pt.x / (2 * m + 1)
      y += this.pt.y / (2 * m + 1)
    }
    // 船不在路線上：送船的時候趁蓄力先托到路線上（衝出去以後才靠過去的話，旁邊有凸出來的岩石就穿過去了），往回拖的時候一路慢慢靠過去
    const k = 1 - (beat > 0 ? smoothstep(-RIDE.WIND, -0.1, u) : smoothstep(0, q.T, u))
    x += q.ox * k
    y += q.oy * k
    s.vx = dt > 0 ? (x - s.x) / dt : 0
    s.vy = dt > 0 ? (y - s.y) / dt : 0
    s.x = x
    s.y = y
    if (u >= q.T) {
      s.vx = s.vy = 0
      this.tow = null
      if (this.state === LORD.GRAB) this.release(w)
      else this.go(LORD.LEAVE, w.t)
    }
    return true
  }

  /** 還沒出來：等船進井裡一陣子 */
  private lurk(w: World, dt: number, cx: number, cy: number): void {
    const { sub: s } = w
    this.san = Math.max(0, this.san - EASE_OUT * dt)
    this.show = Math.max(0, this.show - dt)
    // 進來一陣子才出現；千眼還醒著（追進來的）、船壞著的話等一下。帶著眼睛的話不用等千眼；媽媽就追在後面的話馬上出來
    if (this.inside(w, -10) && !this.broken(w) && (this.has || !this.level.eyes.some((e) => e.astir))) this.outT += dt
    else this.outT = 0
    if (this.outT > (this.has && this.mom(w) ? RISE_NOW : RISE_T)) this.rise(w, cx, cy)
    // 過了井都沒遇到牠
    if (this.has && !this.inside(w, 0) && this.level.within(s.x, s.y, this.well.s1 + PAST[0], this.well.s1 + PAST[1], 45) > 0) this.gem!.drop(w.t)
  }

  /** 沒解開、拍碎船 */
  private smash(w: World, dt: number): void {
    const { t } = w
    // 眼睛還睜著，船當著牠的面被砸碎：打到的那一下眼睛跟著震、瞳孔一縮；接著眼睛才在船後面闔上
    const u = t - this.since
    this.rear = smoothstep(0, WIND, u) + 0.3 * smoothstep(WIND, SMASH - SWING, u)
    this.press = this.from * (1 - smoothstep(0, WIND, u))
    this.slam = clamp((u - SMASH + SWING) / SWING, 0, 1)
    if (u >= SMASH && this.crushT < this.since) {
      this.crushT = t
      w.crushed()
    }
    const hit = Math.exp(-7 * (t - this.crushT))
    this.zoom = 1 + PUNCH * hit
    this.pupil += ((u < SMASH ? PUPIL[1] + 0.07 : BITE) - this.pupil) * Math.min(1, 14 * dt)
    this.rage = Math.min(1, this.rage + 2 * dt)
    this.flow += (1.3 + 6 * hit) * dt
    if (u > SMASH + SQUEEZE) {
      w.held = false
      this.zoom = 1
      this.nod(w)
    }
  }

  /** 沒解開、夢沒有醒 */
  private spare(w: World, dt: number): void {
    const { t } = w
    // 跟拍碎一樣舉得高高的，可是沒有砸下來：瞳孔放大，盯著船，然後慢慢放下。眼睛闔上，夢裡的火留在外面
    const u = t - this.since
    this.rear = smoothstep(0, WIND, u) * (1 - smoothstep(WIND + 0.12, SPARE + 0.1, u))
    this.press = this.from * (1 - smoothstep(0, WIND, u))
    this.pupil = PUPIL[1] + (PUPIL[0] - PUPIL[1]) * smoothstep(0.3, SPARE, u)
    this.rage *= Math.exp(-5 * dt)
    this.flow += 0.5 * dt
    if (u > SPARE) {
      w.held = false
      w.jolt = Math.max(w.jolt, 0.5)
      this.nod(w)
      this.curse.start(w, this.x, this.y)
    }
  }

  /** 走了 */
  private leave(t: number, dt: number): void {
    const u = t - this.since - this.stay
    // 先站著看你一眼，再轉身沉下去。剛從夢裡出來的話，眼皮闔上了才看得到牠
    this.y -= 26 * smoothstep(0.6, 2.6, u) * dt
    if (u > 1) this.show = Math.max(0, this.show - dt / 2)
    else this.show = Math.max(this.show, smoothstep(SHOWN[0], SHOWN[1], t - this.since))
    this.san = Math.max(0, this.san - 0.3 * dt)
    if (u > 3) {
      this.show = this.lean = 0
      this.go(LORD.DONE, t)
    }
  }

  /** 最後一下撞中了：這一關不再來 */
  private beaten(w: World): void {
    this.over = true
    this.beatT = w.t
    this.had = this.san
    // 井很窄的話退太遠會卡進岩壁，大叫就被岩石擋住了
    let d = Math.min(STAND.FAR, Math.max(STAND.NEAR, w.viewW / 2 - 8))
    while (d > STAND.NEAR && w.terrain.sdfLoaded(this.tx + this.side * d, this.ty + 2) < 8) d -= 2
    this.stand = d
    this.go(LORD.FLEE, w.t)
  }

  /** 被船打跑：仰頭大叫、轉身、捲起觸手一划，衝進黑暗裡（時間表在 flee.ts） */
  private flee(w: World, dt: number): void {
    const { side, cloth } = this
    const u = w.t - this.since
    cloth.howl = howling(u)
    const { arms } = cloth
    arms.coil = coiling(u)
    arms.lash = lashing(u)
    arms.trail = arms.lash * smoothstep(FLEE.DASH + 0.03, FLEE.DASH + 0.15, u)
    arms.lashX = -side
    arms.lashY = -0.15
    arms.fan = 0.35
    cloth.bolt = u > FLEE.DASH
    this.san = this.had * draining(u)
    w.jolt = Math.max(w.jolt, ROAR * cloth.howl)
    this.lean = side * PEEK * smoothstep(0, 0.8, u) * (1 - smoothstep(FLEE.DASH + 0.4, FLEE.END, u))
    const dash = u - FLEE.DASH
    if (dash < 0) {
      // 撞到的那一下往後退；船開過來就讓、開走就跟一點：整段都在畫面裡
      const d = this.stand - STAND.TURN * turning(u)
      const gap = (this.x - this.tx) * side
      const go = (clamp(gap, d - 3, d + 3) - gap) * Math.min(1, 6 * dt)
      this.x += side * (u > FLEE.TURN ? Math.max(go, -STAND.V * dt) : go)
      this.y += (this.ty + 2 - this.y) * Math.min(1, 1.5 * dt)
      this.show = Math.min(1, this.show + 3 * dt)
      this.vx = 0
      // 水是在這裡被推開的：划出去以後牠衝得再遠，沖到船這邊的水也不會變弱
      const dx = this.tx - this.x
      const dy = this.ty - this.y
      const far = Math.hypot(dx, dy) || 1
      const k = (1 - smoothstep(WASH.NEAR, WASH.FAR, far)) / far
      this.blastX = k * dx
      this.blastY = 0.5 * k * dy
    } else {
      // 觸手先甩開，牠才被自己推開的水衝出去：一開始就最快的話，那一划還沒看到就出畫面了
      this.vx = side * BOLT_V * smoothstep(0, BOLT_T, dash)
      this.x += this.vx * dt
      this.y += 6 * dt
      if (dash > 0.4) this.show = Math.max(0, this.show - dt / 0.7)
    }
    this.blast(w, dash)
    this.spray(w, u, dt)
    if (u < FLEE.END) return
    cloth.howl = arms.coil = arms.lash = arms.trail = 0
    cloth.bolt = false
    this.lean = this.show = w.washX = w.washY = this.tugX = this.tugY = w.rushX = w.rushY = 0
    this.go(LORD.DONE, w.t)
  }

  /** 一划的水壓（p 秒以前划出去的；負的 = 還在蓄力）：船旁邊的水往反方向沖一下（world.ts 照船的阻力推），船被轟開、畫面重重一震 */
  private blast(w: World, p: number): void {
    const { blastX, blastY } = this
    const on = p >= 0
    const v = on && p < WASH.T ? WASH.V : 0
    w.washX = v * blastX
    w.washY = v * blastY
    if (on) w.safeT = Math.max(w.safeT, this.since + FLEE.DASH + WASH.SAFE)
    const fade = 1 - smoothstep(0.9, FLEE.END - FLEE.DASH, p)
    const hit = on ? Math.min(BLAST.LURCH, BLAST.WIDE * w.viewW) * shove(p) * fade : 0
    const k = Math.hypot(blastX, 2 * blastY)
    this.quake(w.t, Math.max(0, p), k * BLAST.THUD, on ? 0 : k * BLAST.HUM * smoothstep(-0.7, 0, p), hit * blastX, hit * blastY)
    const smear = on ? BLAST.SMEAR * smoothstep(0, 0.1, p) * (1 - smoothstep(0.6, 1.3, p)) : 0
    w.rushX = smear * w.sub.vx
    w.rushY = smear * w.sub.vy
  }

  /** 鏡頭：p 秒以前划出去的那一下重重地震 thud 公尺，還微微抖 hum 公尺；跟不上船，船在畫面上頂出去 (x, y) 公尺 */
  private quake(t: number, p: number, thud: number, hum: number, x: number, y: number): void {
    const a = thud * rattle(p)
    this.tugX = x + a * Math.sin(27 * p) + hum * Math.sin(43 * t)
    this.tugY = y + 0.8 * (a * Math.sin(23 * p + 1) + hum * Math.sin(37 * t + 1))
  }

  /** 氣泡：大叫的時候從帽口噴出來，一划的時候順著水壓往船那邊沖 */
  private spray(w: World, u: number, dt: number): void {
    const { side, cloth: C } = this
    const push = u >= FLEE.DASH && u < FLEE.DASH + WASH.T
    if (!push && C.howl < 0.5) return
    const rate = SPRAY[push ? 1 : 0]
    for (let k = Math.floor((u - dt) * rate) + 1; k <= u * rate; k++) {
      const a = this.rnd(k, 61)
      const b = this.rnd(k, 62)
      const r = 0.12 + 0.35 * this.rnd(k, 63)
      if (push) {
        w.bubbles.spawn(this.x - side * (8 + 20 * a), this.y - 20 + 28 * b, -side * (36 + 44 * this.rnd(k, 64)), 12 * (b - 0.5), r, 1.1 + 1.2 * b)
        continue
      }
      const p = C.headTo(7, 5 * (a - 0.5), 9 * (b - 0.5))
      w.bubbles.spawn(p[0], p[1], 9 * C.faceX + 5 * (a - 0.5), 9 * C.faceY + 4 * b, r, 1.2 + 1.4 * b)
    }
  }

  /** 眼睛睜不睜開 */
  private waken(t: number, dt: number): void {
    // 撞過牠、快瘋了：一來就睜著眼。出手的時候、等媽媽趕來的時候一定睜開，撲空了一定閉上
    const limp = this.state === LORD.STALK && this.act === ACT.OPEN
    this.woke = !limp && (t - this.ramT < GLARE_T || this.act !== ACT.NONE || this.state === LORD.GRAB || this.state === LORD.FRAY || this.state === LORD.FLEE || this.waiting(t) || (this.state === LORD.STALK && this.grudge + this.hits > 0) || this.san > WAKE[this.woke ? 1 : 0])
    this.wake = this.woke ? Math.min(1, this.wake + dt / WAKE_T[0]) : Math.max(0, this.wake - dt / (limp ? SHUT_T : WAKE_T[1]))
    this.lull = limp ? Math.min(1, this.lull + dt / SHUT_T) : Math.max(0, this.lull - 2 * dt)
  }

  step(w: World, dt: number): void {
    const { t } = w
    this.gem?.step(w, dt, this)
    const { curse } = this
    curse.step(w, dt, this.inside(w, curse.mild ? 0 : -BACK_IN))
    if (this.state === LORD.DONE) {
      this.san = Math.max(0, this.san - EASE_OUT * dt)
      // 牠不會再來了（被打跑、早就解過夢）：沒有人要還
      if (this.has) this.gem!.drop(t)
      // 牠走了，夢還沒醒的話心跳、站不穩照樣算
      if (!curse.on && this.eyes < 0.01) return
    }
    const s = w.sub
    const cx = s.x - 1.6 * s.k
    const cy = s.y + BODY_MID
    this.tx = this.seeX = cx
    this.ty = this.seeY = cy
    switch (this.state) {
      case LORD.AWAY:
        this.lurk(w, dt, cx, cy)
        break
      case LORD.STALK:
      case LORD.BACK:
        this.stalk(w, dt, cx, cy)
        break
      case LORD.DREAM:
        this.dream(w, dt)
        break
      case LORD.CRUSH:
        this.smash(w, dt)
        break
      case LORD.CURSE:
        this.spare(w, dt)
        break
      case LORD.CARRY:
        this.san = Math.max(0, this.san - 0.5 * dt)
        // 眼睛還沒裝回去：船自己慢慢停下來等
        if (this.towT < Infinity) {
          s.vx *= Math.exp(-2.5 * dt)
          s.vy *= Math.exp(-2.5 * dt)
          if (t > this.towT - RIDE.WIND) this.haul(w)
        }
        this.escort(w, dt, cx, cy)
        this.stroke(w, dt)
        break
      case LORD.GRAB:
        this.escort(w, dt, cx, cy)
        // 抓到的那一下 san 滿了：拖一小段，直接拖進夢裡
        if (this.san >= 1 && t - this.since > 1) {
          this.tow = null
          this.sleep(w)
        }
        break
      case LORD.FRAY:
        this.fray(w, dt)
        break
      case LORD.LEAVE:
        this.leave(t, dt)
        this.settle(w, dt)
        break
      case LORD.FLEE:
        this.flee(w, dt)
        break
    }
    const held = this.state === LORD.DREAM || this.state === LORD.CRUSH || this.state === LORD.CURSE
    if (!held) {
      // 觸手先鬆開，再縮回畫面外面
      this.press = Math.max(0, this.press - 3.5 * dt)
      this.grip = Math.max(0, this.grip - 1.4 * dt)
      if (this.grip === 0) {
        this.rear = this.slam = 0
      }
      // 沒解開的話眼皮闔上；衝過瞳孔的話四周慢慢亮回來
      this.veil = Math.max(0, this.veil - (this.zoom > 1 ? DARK / FADE_IN : 1 / SHUT) * dt)
      if (this.veil === 0) this.zoom = 1
    }
    this.mid = held ? Math.min(1, this.mid + dt / CENTER_T[0]) : Math.max(0, this.mid - dt / CENTER_T[1])
    this.center = smoothstep(0, 1, this.mid)
    this.sway(t)
    this.flex(t, dt)
    const aiming = this.act === ACT.AIM || this.act === ACT.SHOOT
    const lq = Math.min(1, 9 * dt)
    this.lookX += ((aiming ? this.aimX : this.seeX) - this.lookX) * lq
    this.lookY += ((aiming ? this.aimY : this.seeY) - this.lookY) * lq
    this.ring = aiming ? 1 : Math.max(0, this.ring - dt / 0.18)
    if (this.state !== LORD.CARRY && this.state !== LORD.GRAB) this.reach += ((this.state === LORD.STALK && this.near && this.act === ACT.NONE ? smoothstep(0.15, 0.95, this.san) : 0) - this.reach) * Math.min(1, 1.5 * dt)
    this.lie(w)
    if (curse.on) this.san = curse.left
    this.eyes += (this.pulse * (curse.on ? HAZY : 1) - this.eyes) * Math.min(1, 3 * dt)
    this.waken(t, dt)
    // 要走了：轉身背對著船。眼睛也不看船了，跟著兜帽轉；被打跑的從仰頭大叫就開始
    const u = t - this.since
    const back = (this.state === LORD.LEAVE && u > this.stay) || (this.state === LORD.FRAY && t > this.dropT + 0.15) || (this.state === LORD.FLEE && u > FLEE.TURN)
    this.aloof += ((back || (this.state === LORD.FLEE && u > FLEE.HOWL) ? 1 : 0) - this.aloof) * Math.min(1, 9 * dt)
    if (this.show > 0.02) this.cloth.step(t, dt, this.x, this.y, back ? this.x + 60 * this.side : cx, cy, this.eyes, this.reach, this.state === LORD.CARRY)
    else this.cloth.reset()
    if (this.san > BEAT) {
      this.beat += dt / (1.8 - 1.05 * this.pulse)
      if (this.beat >= 1) {
        this.beat = 0
        this.beats++
      }
    } else this.beat = 1
  }

  /** 陪在旁邊一起走：先加上船的速度，再慢慢靠到旁邊（一開始就衝過來再煞車的話，斗篷和觸手會整個往上翻） */
  private escort(w: World, dt: number, cx: number, cy: number): void {
    const s = w.sub
    const q = Math.min(1, 2 * smoothstep(0, 1.6, w.t - this.since) * dt)
    this.x += s.vx * dt + (cx + this.side * 34 - this.x) * q
    this.y += s.vy * dt + (cy + 2 - this.y) * q
    this.show += (1 - this.show) * q
    this.reach += (1 - this.reach) * q
  }

  /** 送船：一下一下地划（時間表在 ride.ts）。船往哪裡走、走多快已經在 carry 算好了，這裡是牠怎麼游、海裡的顆粒、氣泡、鏡頭 */
  private stroke(w: World, dt: number): void {
    const { tow: q, side, cloth: C } = this
    const s = w.sub
    const { arms } = C
    // 第一下之前 u 是負的：先捲起來蓄力。最後一下划完一路滑到停，不再捲
    const u = w.t - (q ? q.t : this.towT)
    const on = q !== null && u > 0
    const P = on ? q.beat : RIDE.BEAT
    const n = on ? Math.min(Math.floor(u / P), q.n) : 0
    const p = u - n * P
    const more = on && n < q.n
    arms.coil = !on ? smoothstep(-RIDE.WIND, -0.2, u) : more ? curling(p, P) : 1 - smoothstep(0, 0.08, p)
    arms.lash = whipping(p)
    arms.trail = arms.lash * smoothstep(0.2, 0.45, p)
    const brace = !on ? smoothstep(-0.9, 0, u) : more ? bracing(p, P) : 0
    const v = on ? Math.sqrt(s.vx * s.vx + s.vy * s.vy) : 0
    const k = 1 - Math.exp(-10 * dt)
    if (v > 1) {
      this.wayX += (s.vx / v - this.wayX) * k
      this.wayY += (s.vy / v - this.wayY) * k
    }
    this.pace += (v - this.pace) * k
    const { wayX, wayY } = this
    const go = this.pace / RIDE.V
    const [back, out] = SPREAD[wayY < 0 ? 2 : 1]
    arms.lashX = -wayX
    arms.lashY = -wayY * back
    arms.fan = mix(SPREAD[0][1], out, Math.abs(wayY))
    // 身體：看著要去的地方，捲的時候縮起來、甩出去的時候整個人往前竄
    C.swim += ((q || arms.coil > 0 ? 1 : 0) - C.swim) * (1 - Math.exp(-3 * dt))
    C.swimF = -side * wayX
    C.swimV = wayY
    const hit = on ? shove(p) * smoothstep(0, 0.25, go) : 0
    C.crouch = arms.coil - 1.4 * hit
    const dash = SPRINT * (hit - 0.5 * arms.coil)
    this.x += wayX * (dash - this.dashed)
    this.y += wayY * (dash - this.dashed)
    this.dashed = dash
    this.lean += (side * ASIDE - this.lean) * (1 - Math.exp(-1.1 * dt))
    // 鏡頭：蓄力的時候船往回縮一點，划出去就跟不上、被甩在後面一大截；那一下重重地震，繃著的時候、衝得快的時候微微地抖
    const push = LURCH[0] * hit - LURCH[1] * arms.coil
    this.quake(w.t, p, THUD, HUM[0] * go * go + HUM[1] * brace, wayX * push, wayY * push)
    w.rushX = wayX * this.pace * SMEAR
    w.rushY = wayY * this.pace * SMEAR
    if (on) this.churn(w, u, p, dt)
  }

  /** 送船的氣泡：甩出去的那一下從划水的觸手上噴出來，平常從船身旁邊刮過去（馬上就被丟在後面） */
  private churn(w: World, u: number, p: number, dt: number): void {
    const { wayX, wayY, cloth } = this
    const { arms } = cloth
    const s = w.sub
    for (let e = 0; e < 2; e++) {
      if (e === 0 && p > 0.5) continue
      const rate = e === 0 ? WAKE_N[0] : WAKE_N[1] * Math.min(1, this.pace / RIDE.V)
      for (let k = Math.floor((u - dt) * rate) + 1; k <= u * rate; k++) {
        const a = this.rnd(k, 65 + 4 * e)
        const b = this.rnd(k, 66 + 4 * e)
        const c = this.rnd(k, 67 + 4 * e)
        const d = this.rnd(k, 68 + 4 * e)
        const r = 0.1 + 0.5 * d * d
        if (e === 0) {
          // 第 2～9 條的後半段；被觸手往後推，所以比船慢很多，一大串留在後面
          const i = KNOTS * (2 + Math.floor(8 * a)) + 3 + Math.floor((KNOTS - 3) * b)
          w.bubbles.spawn(arms.x[i], arms.y[i], 0.4 * s.vx + 14 * (c - 0.5) - 14 * wayX, 0.4 * s.vy + 14 * (b - 0.5) - 14 * wayY, r, 0.9 + 0.9 * c)
        } else {
          const q = 38 * (a - 0.5)
          const h = BODY_MID + (wayY > 0.5 ? 6 : wayY < -0.5 ? -6 : 12 * (b - 0.5))
          w.bubbles.spawn(s.x + (Math.abs(wayX) > 0.7 ? 19 * Math.sign(wayX) : q), s.y + h, 0.35 * s.vx + 3 * (b - 0.5), 0.35 * s.vy + 3 * (c - 0.5), 0.7 * r, 0.9 + 0.6 * c)
        }
      }
    }
  }

  /** 送完了、換別的：鏡頭慢慢移回來，顆粒不再拉成線 */
  private settle(w: World, dt: number): void {
    const { cloth: C } = this
    C.swim *= Math.exp(-3 * dt)
    C.crouch *= Math.exp(-5 * dt)
    this.lean *= Math.exp(-1.6 * dt)
    this.pace = this.dashed = this.tugX = this.tugY = 0
    w.rushX = w.rushY = 0
  }

  /** 觸手伸出去幾成：瞄準的時候伸出來一截、慢慢往回繃，最後 SHOOT 秒越衝越快射到圈的中間；撲空了軟軟地縮回去 */
  private flex(t: number, dt: number): void {
    const u = t - this.actT
    if (this.state === LORD.GRAB) this.arm = 1
    else if (this.state === LORD.FRAY) {
      // 被一堆眼睛圍著：觸手亂揮，一下往這邊、一下往那邊
      const v = t - this.feudT
      const c = FLAIL[0] * v
      const a = this.rnd(Math.floor(c), 51) * 2 * Math.PI
      this.aimX = this.x + FLAIL[1] * Math.cos(a)
      this.aimY = this.y - 4 + 0.75 * FLAIL[1] * Math.sin(a)
      this.arm = Math.abs(Math.sin(Math.PI * c)) * smoothstep(FEUD.RING - 0.5, FEUD.RING, v) * (1 - smoothstep(FEUD.SNAP, FEUD.SNAP + 0.4, v))
    }
    else if (this.state === LORD.STALK && this.act === ACT.AIM) {
      const to = 0.22 - 0.1 * smoothstep(0.45, 1, u / (this.lead - SHOOT))
      this.arm += (to - this.arm) * Math.min(1, 7 * dt)
    } else if (this.state === LORD.STALK && this.act === ACT.SHOOT) {
      const k = Math.min(1, (u - this.lead + SHOOT) / SHOOT)
      this.arm = Math.max(this.arm, 0.12 + 0.88 * expo(4, k))
    } else this.arm = Math.max(0, this.arm - (this.act === ACT.OPEN ? 0.32 : this.state === LORD.DREAM ? 3 : 1.6) * dt)
  }

  /** 夢裡的搖晃：慢慢晃，時間越少晃得越大；按錯、被拍中的那一下再多晃一陣（一下子就停） */
  private sway(t: number): void {
    if (this.mid === 0) {
      this.roll = this.heave = this.dip = 0
      return
    }
    const q = this.used * this.used
    const a = Math.min(9, t - this.wrongT)
    const b = Math.min(9, t - this.crushT)
    const knock = Math.exp(-4.5 * a) * Math.sin(15 * a) + QUAKE * Math.exp(-3 * b) * Math.sin(19 * b)
    // 被砸中：整艘往下沉一截，再慢慢浮回來
    this.dip = -this.center * SINK_M * (1 - Math.exp(-38 * b)) * Math.exp(-3 * b)
    this.roll = this.center * smoothstep(0, 1, this.veil) * ((ROLL[0] + (ROLL[1] - ROLL[0]) * q) * Math.sin(0.93 * t) + KNOCK[0] * knock)
    this.heave = this.center * ((HEAVE[0] + (HEAVE[1] - HEAVE[0]) * q) * Math.sin(1.37 * t + 0.8) - KNOCK[1] * knock)
  }

  /** 從船底下的黑暗裡浮上來 */
  private rise(w: World, cx: number, cy: number): void {
    this.outT = 0
    this.act = ACT.NONE
    this.lookX = cx
    this.lookY = cy
    this.side = w.sub.k < 0 ? -1 : 1
    this.x = cx + this.side * (w.viewW / 2 + OUT)
    this.y = cy - 40
    this.vx = this.vy = this.rush = this.bold = 0
    this.peekT = w.t + 1
    this.go(LORD.STALK, w.t)
  }

  // ── 跟著船 ───────────────────────────────────────────────────────
  private stalk(w: World, dt: number, cx: number, cy: number): void {
    const { t } = w
    if (this.inside(w, 25)) this.outT = 0
    else if ((this.outT += dt) > 1.5) {
      this.outT = 0
      this.act = ACT.NONE
      this.go(LORD.AWAY, t)
      return
    }
    const back = this.state === LORD.BACK
    if (back) {
      this.backT += (this.dark(w) ? 1 : NOISY) * dt
      if (this.backT > BACK_T[clamp(this.grudge - 1, 0, BACK_T.length - 1)]) {
        this.peekT = t + 0.5
        this.go(LORD.STALK, t)
        return
      }
    }
    this.feel(w, dt)
    if (this.state !== LORD.STALK && this.state !== LORD.BACK) return
    this.swim(w, dt, cx, cy, back)
    this.watch(w, dt, cx, cy)
    if (this.has) {
      // 牠認出船上那顆眼睛了：不出手（使用者決定的：帶著眼睛就直接互助，不用解夢）。媽媽就在附近的話先等牠過來
      this.act = ACT.NONE
      const m = this.mom(w)
      if (m && this.meets(w, m)) return this.brawl(w, m)
      if (!this.near || !this.beside(w, cx)) return
      if (m && Number.isNaN(this.waitT)) {
        this.waitT = t
        this.gem!.wail(t)
      }
      if (m && this.expects(m, t)) {
        // 紅眼睛睜開，看著媽媽要來的那一邊
        this.peekT = t - 1
        this.seeX = m.ox
        this.seeY = m.oy
        m.lure(this.x, this.y, t)
      } else if (!this.broken(w)) this.help(w)
      return
    }
    if (!back && !this.ram(w, cx, cy)) this.hunt(w, cx, cy)
  }

  /** 燈關著、好一陣子沒發聲納：牠找不太到船 */
  private dark(w: World): boolean {
    return !w.lampOn && w.t - w.lastPing > DARK_PING
  }

  /** 船壞著、沒電：牠不來（跟千眼一樣，要讓玩家好好修）；正被千眼圍著咬的時候也不插手 */
  private broken(w: World): boolean {
    return w.powerless || w.faults.active > 0 || w.flood > 0.02 || w.mauling
  }

  /** 船的這一邊有幾公尺是空的（船身開得過去，最多看到 ROOM） */
  private room(w: World, side: number): number {
    for (let u = 16; u < ROOM; ) {
      const v = w.terrain.sdfLoaded(this.tx + side * u, this.ty)
      if (v < 4) return u
      u += Math.max(2, v)
    }
    return ROOM
  }

  /** 衝到旁邊了，兩邊都看得到對方 */
  private beside(w: World, cx: number): boolean {
    return this.seen && this.show > 0.8 && Math.abs(this.x - cx) < this.gap(w, true) + 12
  }

  /** 牠想離船幾公尺：靠過來的時候越瘋越近，不然整隻退到畫面外面 */
  private gap(w: World, near: boolean): number {
    const half = w.viewW / 2
    if (!near) return half + OUT
    return Math.min(CLOSE[0] + (CLOSE[1] - CLOSE[0]) * smoothstep(0, STAY, this.san), Math.max(30, half - 10))
  }

  private swim(w: World, dt: number, cx: number, cy: number, back: boolean): void {
    const { t } = w
    const s = w.sub
    // 一直沒機會出手（中間有岩石）：先走，換個地方再來
    if (this.act === ACT.NONE && t > this.peekT + PEEK_T) this.part(t)
    this.near = !back && (this.has || !this.broken(w)) && t > this.peekT
    // 牠要你看到牠：從船頭那一邊來，船頭那邊有岩石擋著、另一邊比較空的話才從後面來。
    // 退到畫面外面、整隻隱進黑暗裡了才換邊（在眼前從船底下鑽過去的話，看得到卻撞不到）
    if (!this.near && this.show < 0.05 && Math.floor(t * 4) !== Math.floor((t - dt) * 4)) {
      const bow = s.k < 0 ? -1 : 1
      const free = this.room(w, bow)
      const side = free < ROOM && this.room(w, -bow) > free + 10 ? -bow : bow
      if (side !== this.side) {
        this.side = side
        this.x = cx + side * this.gap(w, false)
        this.vx = 0
      }
    }
    // 船從牠旁邊開過去了：牠就在那一邊
    if ((this.x - cx) * this.side < 0) this.side = -this.side
    const gx = cx + this.side * this.gap(w, this.near)
    const gy = cy + 3 * Math.sin(t * 0.23 + 2) + 1.5 * Math.sin(t * 0.61)
    const dash = this.near && t - this.peekT < DASH_T
    // 船跑掉了：越追越快；追上了自己慢慢鬆下來
    const fled = this.near && this.act !== ACT.OPEN && (this.x - gx) * this.side > LAG
    this.rush = fled ? Math.min(1, this.rush + dt / CHASE_T) : Math.max(0, this.rush - dt / CHASE_T)
    const k = expo(3, this.rush)
    const vm = back ? 34 : dash ? DASH_V : this.near ? CHASE_V[0] + (CHASE_V[1] - CHASE_V[0]) * k : AWAY_V
    // 兜帽全黑的時候：船慢慢靠過去牠會讓開；全速衝過去牠不躲、還迎上來（MEET）。帶著牠的眼睛就不用撞了。
    // 睜著眼、退到畫面外面以後：船開多快牠就退多快。圈常常開在牠的反方向，要回頭才躲得掉，不能一回頭就撞進牠懷裡
    const toward = s.vx * this.side
    const open = this.near || this.seen
    const charge = (this.charge = back || !open || !this.bare || this.has ? 0 : smoothstep(YIELD - 2, YIELD + 2, toward))
    const push = toward > 0 ? this.side * (this.near && this.bare ? Math.min(YIELD, toward) : toward) * (1 - charge) : 0
    // 追的時候先加上船逃走的速度：不然離得越近追得越慢，永遠差一截
    const chase = dash ? 1 : k
    const after = this.near && toward < 0 ? this.side * toward * chase : 0
    let wx = Math.max(-vm, Math.min(vm, (0.8 + chase) * (gx - this.x) + after)) + push
    // 撲空了沒力，順著撲出去的勁往船這邊栽
    if (this.act === ACT.OPEN) wx = -this.side * 5
    wx += (-this.side * MEET - wx) * charge
    // 上下一直跟著船（井裡都在往上往下開）
    const wy = s.vy + Math.max(-16, Math.min(16, 0.8 * (gy - this.y)))
    const q = Math.min(1, (back || charge > 0.5 || (toward > 4 && !this.bare) ? 5 : this.near && !dash ? 1.8 + 3 * k : 3) * dt)
    this.vx += (wx - this.vx) * q
    this.vy += (wy - this.vy) * q
    this.x += this.vx * dt
    this.y += this.vy * dt
    // 退到畫面外面就隱掉（身邊的紅眼睛也跟著收起來）；被撞退的時候在眼前慢慢淡掉
    this.show += (((back ? t - this.since > 0.6 : !open) ? 0 : 1) - this.show) * Math.min(1, (back ? 1.2 : 3) * dt)
  }

  /** san 漲跌；滿了就被拖進夢裡 */
  private feel(w: World, dt: number): void {
    const { t } = w
    if (Math.floor(t * 8) !== Math.floor((t - dt) * 8)) this.seen = this.shown(w)
    const up = this.state === LORD.STALK && this.show > 0.3 && this.seen && !this.has
    this.hold = up && this.near ? Math.min(1, this.hold + dt / RAMP_T) : Math.max(0, this.hold - dt / RAMP_OFF)
    if (up) {
      this.lastUp = t
      this.san = Math.min(1, this.san + SEEN * (1 + GRUDGE * this.grudge) * (RAMP[0] + RAMP[1] * this.hold * this.hold) * dt)
      this.top = Math.max(this.top, this.san)
    }
    // 船壞著、在修的時候停著不退：不然撞到船破反而是最好的休息
    if (t - this.lastUp > CALM_WAIT && this.san > 0 && !this.broken(w)) {
      this.san -= EASE_IN * dt
      // 退到 0：牠跟丟了（剛被撞開的時候不算，那一段本來就不會來）
      if (this.san <= 1e-6) {
        if (this.top > READ && this.state === LORD.STALK) this.lose(t)
        this.san = this.top = 0
      }
    }
    if (this.san >= 1) this.sleep(w)
  }

  /** 抓到放手了、一直沒機會出手：退到黑暗裡，過一下子再來；很瘋的時候不走，馬上再來一輪 */
  private part(t: number): void {
    this.act = ACT.NONE
    this.peekT = this.san >= STAY ? t : t + (PEEK_GAP[0] + PEEK_GAP[1] * this.rnd(++this.peeks, 1)) * (1 - GAP_K * this.san)
  }

  /** 讀不到船了：退開一陣子 */
  private lose(t: number): void {
    this.san = this.top = 0
    this.restT = t + REST_T
    this.peekT = this.restT + 3 * this.rnd(++this.peeks, 2)
  }

  /** 牠露在畫面裡：身上有一個點在鏡頭拍得到的範圍裡，也沒被岩石擋住 */
  private shown(w: World): boolean {
    const hw = w.viewW / 2
    const hh = w.viewH / 2
    const d = this.x > this.tx ? -1 : 1
    for (let i = 0; i < SPOTS.length; i++) {
      const x = this.x + d * SPOTS[i][0]
      const y = this.y + SPOTS[i][1]
      if (Math.abs(x - w.cam.x) < hw && Math.abs(y - w.cam.y) < hh && w.terrain.sdfLoaded(x, y) > 0.5) return true
    }
    return false
  }

  // ── 出手抓 ───────────────────────────────────────────────────────
  /** 眼睛睜開、圈開在船要去的地方 → 觸手撲過去 → 抓到，或撲空露出破綻 */
  private hunt(w: World, cx: number, cy: number): void {
    const { t } = w
    const u = t - this.actT
    if (this.act === ACT.OPEN) {
      // 沒被撞：不走，爬起來再衝過去抓一輪，而且更大膽。船一直跑的話提早爬起來
      if (u > OPEN_T || (u > RUN_T && -w.sub.vx * this.side > RUN_V)) {
        this.act = ACT.NONE
        this.actT = t
        this.peekT = t - 0.01
        this.bold++
      }
      return
    }
    // 船壞了、離開井了：收手
    if (!this.near) {
      this.act = ACT.NONE
      return
    }
    if (this.act === ACT.NONE) {
      // 衝到旁邊、看得到船才出手；兜帽還全黑、船已經衝過來了就迎上去（快撞到才睜開眼睛的話，看起來像騙人）
      const there = this.beside(w, cx) && this.charge < 0.5
      if (!there || t - this.peekT < (this.met ? 0 : FIRST) || t - this.actT < READY) {
        if (!there) this.actT = t
        return
      }
      this.met = true
      this.nth = 0
      this.combo = Math.min(COMBO_MAX, 1 + Math.min(1, this.hits) + this.bold + (this.san > 0.6 ? 1 : 0) + (this.dark(w) ? 0 : 1))
      this.aim(w, cx, cy)
      return
    }
    if (this.act === ACT.AIM && u > this.lead - SHOOT) {
      this.act = ACT.SHOOT
      this.shootT = t
    }
    if (u < this.lead) return
    const dx = (cx - this.aimX) / GRASP[0]
    const dy = (cy - this.aimY) / GRASP[1]
    if (dx * dx + dy * dy < 1) this.snatch(w)
    else if (++this.nth < this.combo) this.aim(w, cx, cy)
    else {
      this.act = ACT.OPEN
      this.actT = this.missT = t
      w.jolt = Math.max(w.jolt, 0.45)
    }
  }

  /** 記著船怎麼開 */
  private watch(w: World, dt: number, cx: number, cy: number): void {
    const { memo } = this
    const q = Math.min(1, dt / MID_T)
    this.midX += (cx - this.midX) * q
    this.midY += (cy - this.midY) * q
    const k = Math.floor(w.t * MEMO_HZ)
    if (k === this.memoK) return
    const was = MEMO_N * ((this.memoN - 1 + MEMO) % MEMO)
    if (k !== this.memoK + 1 || Math.abs(cx - memo[was]) + Math.abs(cy - memo[was + 1]) > 8) {
      this.memoSeg++
      this.midX = cx
      this.midY = cy
    }
    this.memoK = k
    const i = MEMO_N * (this.memoN++ % MEMO)
    memo[i] = cx
    memo[i + 1] = cy
    memo[i + 2] = cx - this.midX
    memo[i + 3] = cy - this.midY
    memo[i + 4] = w.sub.vx
    memo[i + 5] = w.sub.vy
    memo[i + 6] = this.memoSeg
  }

  /** 猜船 lead 秒以後離現在多遠（放在 this.pt）：先照速度猜，之前有很像的時候就照那時候 */
  private guess(w: World, cx: number, cy: number): void {
    const { memo, pt, lead } = this
    const s = w.sub
    const end = this.memoN
    // 剛調過頭
    const j = end - 1 - Math.round(STEADY_T * MEMO_HZ)
    const b = MEMO_N * (((j % MEMO) + MEMO) % MEMO)
    const turned = j < 0 || memo[b + 6] !== this.memoSeg ? 0 : smoothstep(TURNED[0], TURNED[1], Math.hypot((s.vx - memo[b + 4]) / SHIP_V[0], (s.vy - memo[b + 5]) / SHIP_V[1]))
    const far = (AHEAD[0] + (AHEAD[1] - AHEAD[0]) * turned) * lead
    // 清醒的時候只看船現在怎麼動；越瘋越讀得到你按著哪個方向
    const mind = 0.8 * smoothstep(0.3, 0.9, this.san)
    const x0 = (s.vx + (w.input.x * SHIP_V[0] - s.vx) * mind) * far
    const y0 = (s.vy + (w.input.y * SHIP_V[1] - s.vy) * mind) * far
    const n = Math.round(lead * MEMO_HZ)
    let sw = 0
    let sx = 0
    let sy = 0
    let sq = 0
    for (let k = Math.max(0, end - MEMO); k < end - n; k++) {
      const i = MEMO_N * (k % MEMO)
      const e = MEMO_N * ((k + n) % MEMO)
      if (memo[i + 6] !== memo[e + 6]) continue
      const d = ((memo[i + 2] - cx + this.midX) / ALIKE[0]) ** 2 + ((memo[i + 3] - cy + this.midY) / ALIKE[1]) ** 2 +
        ((memo[i + 4] - s.vx) / ALIKE[2]) ** 2 + ((memo[i + 5] - s.vy) / ALIKE[3]) ** 2
      if (d >= 1) continue
      const g = (1 - d) ** 2
      const x = memo[e] - memo[i]
      const y = memo[e + 1] - memo[i + 1]
      sw += g
      sx += g * x
      sy += g * y
      sq += g * ((x / GRASP[0]) ** 2 + (y / GRASP[1]) ** 2)
    }
    pt.x = x0
    pt.y = y0
    if (sw <= 0) return
    sx /= sw
    sy /= sw
    // 每次都走去不一樣的地方：不算數
    const spread = Math.sqrt(Math.max(0, sq / sw - (sx / GRASP[0]) ** 2 - (sy / GRASP[1]) ** 2))
    const c = Math.min(1, 2 * sw) * (1 - smoothstep(0.8, 1.6, spread))
    pt.x += (sx - x0) * c
    pt.y += (sy - y0) * c
  }

  /** 盯上船：圈開在船接下來會到的地方 */
  private aim(w: World, cx: number, cy: number): void {
    this.act = ACT.AIM
    this.actT = this.aimT = w.t
    // 越瘋、被撞中越多次越快
    this.lead = Math.max(LEAD_MIN, (LEAD[0] + (LEAD[1] - LEAD[0]) * Math.max(this.san, 0.35 * this.hits)) * COMBO ** this.nth)
    this.guess(w, cx, cy)
    const mx = Math.max(20, w.viewW / 2 - GRASP_IN[0])
    const my = Math.max(10, w.viewH / 2 - GRASP_IN[1])
    const dx = Math.max(-mx, Math.min(mx, this.pt.x))
    const dy = Math.max(-my, Math.min(my, this.pt.y))
    // 前面是岩石：船開不進去，圈往回收到有水的地方
    let k = 1
    while (k > 0 && w.terrain.sdfLoaded(cx + dx * k, cy + dy * k) < 5) k -= 0.125
    this.aimX = cx + dx * Math.max(0, k)
    this.aimY = cy + dy * Math.max(0, k)
  }

  /** 抓到了：san 大漲、船殼少一截、沿著路線往回拖 */
  private snatch(w: World): void {
    const { t } = w
    const s = w.sub
    const { s0, s1 } = this.well
    this.act = ACT.NONE
    this.actT = this.grabT = t
    this.san = Math.min(1, this.san + GRAB_SAN)
    this.lastUp = t
    this.top = Math.max(this.top, this.san)
    w.held = true
    w.seized()
    const at = this.level.within(s.x, s.y, s0, s1, Infinity)
    const to = Math.min(at, Math.max(s0 + 6, at - DRAG))
    this.level.pointAt(at, this.pt)
    this.tow = { t, T: 2 * DRAG_R + (at - to) / DRAG_V, beat: 0, n: 0, s0: at, s1: to, ox: s.x - this.pt.x, oy: s.y - this.pt.y }
    this.go(LORD.GRAB, t)
  }

  /** 拖完了放開：退回黑暗裡，過一陣子再來 */
  private release(w: World): void {
    w.held = false
    this.vx = this.vy = 0
    this.go(LORD.STALK, w.t)
    this.part(w.t)
    if (this.peekT < w.t + 1) this.peekT = w.t + 1
  }

  // ── 撞牠 ─────────────────────────────────────────────────────────
  /** 船衝到牠身上了：兜帽全黑的時候撞得開牠，睜著眼的時候是自己送上去給牠抓 */
  private ram(w: World, cx: number, cy: number): boolean {
    const s = w.sub
    if (this.show < 0.7 || !this.seen || w.t - this.ramT < 1) return false
    const n = Math.sign(this.x - cx) || 1
    // 船自己衝過去的才算（牠從船底下繞過去的時候也很快）
    const v = Math.min(s.vx * n, (s.vx - this.vx) * n)
    if (v < RAM_V) return false
    // 船身（中間到朝牠那一頭）最近的地方碰到牠的臉
    const ex = Math.max(0, (this.x - cx) * n - 17) / 17
    const ey = (cy - this.y) / 25
    if (ex * ex + ey * ey > 1) return false
    if (!this.bare) {
      this.aimX = cx
      this.aimY = cy
      this.snatch(w)
      return true
    }
    // 抓準破綻撞中的不記仇；牠還沒出手就亂撞才記
    const clean = this.act === ACT.OPEN
    const k = clean ? 0 : this.grudge
    if (clean) this.hits++
    else this.grudge++
    this.act = ACT.NONE
    this.ramT = w.t
    w.rammed(-n, v, clean)
    // 撞下去人就清醒一截，馬上開始退（不用等 CALM_WAIT）
    this.san -= this.san * RAM_EASE * RAM_FADE ** k
    this.hold = this.backT = this.rush = this.bold = 0
    this.lastUp = -Infinity
    this.vx = 30 * n
    this.met = true
    if (this.hits >= BEATEN) {
      this.side = n
      this.beaten(w)
    } else this.go(LORD.BACK, w.t)
    return true
  }

  // ── 解夢 ─────────────────────────────────────────────────────────
  /** 被拖進夢裡 */
  private sleep(w: World): void {
    this.act = ACT.NONE
    this.go(LORD.DREAM, w.t)
    this.need = NEED - EASED * this.hits + SPITE * Math.min(HARDER, this.grudge)
    this.turnT = w.t + LEAD_IN
    this.end = this.turnT + DREAM_T
    this.prog = this.needle = this.flow = this.rage = this.press = this.used = this.blaze = this.rear = this.slam = 0
    this.zoom = 1
    this.fullT = Infinity
    this.pupil = PUPIL[0]
    w.held = true
    w.jolt = Math.max(w.jolt, 1)
    this.place()
  }

  private dream(w: World, dt: number): void {
    const { t } = w
    const s = w.sub
    this.heldT += dt
    const k = Math.exp(-2.5 * dt)
    s.vx *= k
    s.vy *= k
    const won = this.prog >= 1
    // 牠的身體先隱進黑暗裡、抓船的觸手先放開，眼睛才在船後面張開（不然牠黑黑的影子擋在眼睛前面）
    this.show = Math.max(0, this.show - 2.6 * dt)
    this.veil = Math.min(1, this.veil + dt / OPEN_UP)
    // 滿了就放開船
    if (won) this.grip = Math.max(0, this.grip - 2.6 * dt)
    else if (this.show <= 0.02) this.grip = Math.min(1, this.grip + dt)
    // 越後面轉越快（照倍數加快，不是一直線）
    if (t > this.turnT && !won) this.needle = (this.needle + SPIN[0] * (SPIN[1] / SPIN[0]) ** this.prog * dt) % 1
    // 時間越少，瞳孔越小、火越紅；時間越少、越接近解開，火都越大越快，觸手越躁動、越近。
    // 按錯的那一下全部往船撲一下、整顆變紅，按對的那一下退開一點
    if (!won) this.used = Math.min(1, Math.max(0, (t - this.turnT) / (this.end - this.turnT)))
    const { used } = this
    const bad = Math.exp(-5 * (t - this.wrongT))
    const good = Math.exp(-6 * (t - this.okT))
    this.pupil = PUPIL[0] + (PUPIL[1] - PUPIL[0]) * used + 0.03 * good - 0.05 * bad
    this.blaze += (1 - (1 - used ** BLAZE[0]) * (1 - this.prog ** BLAZE[1]) - this.blaze) * Math.min(1, BLAZE[2] * dt)
    const { blaze } = this
    this.press = Math.max(0, PRESS * blaze + LUNGE[0] * bad - LUNGE[1] * good)
    this.writhe += (1 + WRITHE[0] * blaze * blaze + WRITHE[1] * bad) * dt
    this.rage = Math.min(1, 0.55 * used * used + 0.8 * bad)
    this.flow += (0.35 + 0.95 * blaze * blaze + 0.8 * good) * dt
    this.zoom = 1 + (ZOOM - 1) * expo(5, (t - this.fullT) / WAKE_UP)
    if (t > this.fullT + WAKE_UP) this.win(w)
    else if (t >= this.end && !won) {
      this.over = true
      this.san = 0
      this.from = this.press
      // 是第幾分之幾秒結束的，每次不一樣
      this.go(this.fate || (this.rnd(Math.floor(t * 60), 41) < CURSE_P ? LORD.CURSE : LORD.CRUSH), t)
    }
  }

  /**
   * 夢結束了，四周亮回來：牠已經站在離船 far 公尺的地方（船頭那一邊；那邊有岩石、另一邊比較空的話換邊）。
   * 手機直拿的畫面很窄：站近一點，不然整隻在畫面外面，不知道發生什麼事
   */
  private appear(w: World, far: number): void {
    const d = Math.min(far, Math.max(32, w.viewW / 2 + far - 52))
    const bow = w.sub.k < 0 ? -1 : 1
    const free = this.room(w, bow)
    this.side = free < Math.min(ROOM, d + 8) && this.room(w, -bow) > free + 10 ? -bow : bow
    this.x = this.tx + this.side * d
    this.y = this.ty + 3
    this.vx = this.vy = 0
    this.lookX = this.tx
    this.lookY = this.ty
    this.show = 0
    this.cloth.reset()
  }

  /** 換一格：開在指針前面，越後面越窄。頭尾都對齊刻度 */
  private place(): void {
    this.wide = Math.round((ZONE[0] + (ZONE[1] - ZONE[0]) * this.prog) * 2 * NOTCH) / (2 * NOTCH)
    this.zone = (Math.round((this.needle + NEXT[0] + (NEXT[1] - NEXT[0]) * this.rnd(++this.round, 11)) * NOTCH) / NOTCH) % 1
  }

  /** 指針過了格子的開頭多遠（-0.5～0.5 圈；0～wide 在格子裡） */
  get past(): number {
    const d = this.needle - this.zone
    return d - Math.round(d)
  }

  /** 解夢：按下去（空白鍵、點畫面） */
  tap(w: World): void {
    const { t } = w
    if (this.state !== LORD.DREAM || t < this.turnT || this.prog >= 1) return
    const u = this.past
    if (u > -SLACK[0] && u < this.wide + SLACK[1]) {
      const great = u < GREAT
      this.prog = Math.min(1, this.prog + (great ? GREAT_K : 1) / this.need)
      this.okT = t
      if (great) this.greatT = t
      if (this.prog >= 1 - 1e-6) {
        this.prog = 1
        this.fullT = t
      } else this.place()
    } else {
      this.prog = Math.max(0, this.prog - MISS / this.need)
      this.wrongT = t
      w.jolt = Math.max(w.jolt, 0.7)
    }
  }

  private win(w: World): void {
    this.over = true
    this.san = 0
    w.held = false
    // 已經衝過瞳孔，四周全黑、只剩船：從這裡慢慢亮回來
    this.zoom = ZOOM
    this.veil = DARK
    this.nod(w)
  }

  /** 夢結束了：牠看你一眼就走 */
  private nod(w: World): void {
    this.appear(w, NOD)
    this.stay = 0
    this.go(LORD.LEAVE, w.t)
  }

  // ── 互助 ─────────────────────────────────────────────────────────
  /** 船上帶著項鍊缺的眼睛（還沒開始還） */
  get has(): boolean {
    return this.gem !== null && this.gem.state === GEM.CARRY
  }

  // ── 媽媽來了（feud.ts）───────────────────────────────────────────
  /** 小孩的媽媽醒著，就在附近 */
  private mom(w: World): Eyes | null {
    const m = this.gem!.mother(w)
    return m && (m.loose || m.tailing) && m.near < FEUD_NEAR ? m : null
  }

  /** 正在等媽媽過來：不出手，紅眼睛睜著 */
  private waiting(t: number): boolean {
    return this.state === LORD.STALK && this.has && t - this.waitT < FEUD_WAIT.MAX
  }

  /** 媽媽趕得到嗎：才剛叫牠，還不知道；或牠正衝過來，照現在的速度來得及 */
  private expects(m: Eyes, t: number): boolean {
    const u = t - this.waitT
    return u < FEUD_WAIT.FIRST || (m.eta < FEUD_WAIT.ETA && u + m.eta < FEUD_WAIT.MAX)
  }

  /** 媽媽看到牠了：頭游進畫面裡（在外面就開打的話，看不到牠尖叫、炸開）或已經很近，中間沒有岩石 */
  private meets(w: World, m: Eyes): boolean {
    if (this.show < 0.6 || !this.seen) return false
    const dx = m.x - this.x
    const dy = m.y - this.y
    const d = Math.hypot(dx, dy)
    if (d > FEUD_R || (d > 45 && !(Math.abs(m.x - w.cam.x) < w.viewW / 2 - 6 && Math.abs(m.y - w.cam.y) < w.viewH / 2 - 4))) return false
    for (let s = 30; s < d; s += 6) if (w.terrain.sdfLoaded(this.x + (dx * s) / d, this.y + (dy * s) / d) < 0) return false
    return true
  }

  /** 媽媽撲過來了：這一關牠不會再來 */
  private brawl(w: World, m: Eyes): void {
    const { t } = w
    this.foe = m
    this.over = true
    this.feudT = t
    this.dropT = t + FEUD.SNAP
    this.dropX = NaN
    this.fx = this.x
    this.fy = this.y
    this.side = this.x < this.tx ? -1 : 1
    m.rage(this.x, this.y, t)
    w.jolt = Math.max(w.jolt, 0.5)
    this.go(LORD.FRAY, t)
  }

  /** 被圍攻：滑停、被咬得搖來晃去，項鍊斷掉就轉身逃走。媽媽在項鍊掉下去的地方聚起來，小孩飛過去 */
  private fray(w: World, dt: number): void {
    const u = w.t - this.feudT
    const m = this.foe!
    this.san = Math.max(0, this.san - 0.3 * dt)
    const k = Math.exp(-4 * dt)
    this.vx *= k
    this.vy *= k
    this.fx += this.vx * dt
    this.fy += this.vy * dt
    const f = u - FEUD.SNAP - 0.3
    if (f > 0 && this.show === 0) this.arm = 0
    else if (f > 0) {
      this.fx += this.side * (ROUT[0] + ROUT[1] * f * f) * dt
      this.fy -= (4 + 16 * f) * dt
      if (f > 0.5 * ROUT_T) this.show = Math.max(0, this.show - (2 * dt) / ROUT_T)
    } else this.show = Math.min(1, this.show + 2 * dt)
    const hurt = smoothstep(FEUD.RING - 0.4, FEUD.RING + 0.8, u) * (1 - smoothstep(FEUD.SNAP, FEUD.SNAP + 0.4, u))
    this.x = this.fx + TOSS[0] * hurt * (Math.sin(11 * u) + 0.5 * Math.sin(17 * u + 1))
    this.y = this.fy + TOSS[1] * hurt * (Math.sin(13 * u + 2) + 0.4 * Math.sin(7 * u))
    // 先瞪著媽媽，再追著繞來繞去的那一堆看
    const q = smoothstep(FEUD.FLY, FEUD.RING, u)
    this.seeX = u < FEUD.FLY ? m.x : this.x + 40 * Math.cos(4.2 * u) * q + (m.x - this.x) * (1 - q)
    this.seeY = u < FEUD.FLY ? m.y : this.y + 16 * Math.sin(2.9 * u) * q + (m.y - this.y) * (1 - q)
    if (hurt > 0.4 && Math.floor(2.4 * u) !== Math.floor(2.4 * (u - dt))) w.jolt = Math.max(w.jolt, 0.2 + 0.15 * hurt)
    // 圍著牠轉；項鍊斷掉就鬆開牠，全部繞到項鍊那裡
    let ox = this.fx - 4 * this.side
    let oy = this.fy - 3
    if (u >= FEUD.SNAP) {
      if (Number.isNaN(this.dropX)) {
        this.mobX = ox
        this.mobY = oy
        this.snap(w, m)
      }
      const v = u - FEUD.SNAP
      const e = smoothstep(0.1, 1.3, v)
      ox = this.mobX + (this.dropX + fallX(v, this.goX) - this.mobX) * e
      oy = this.mobY + (this.dropY + fallY(v, this.goY) - this.mobY) * e
    }
    m.mobbing(ox, oy)
    if (u > FEUD.GULP + 0.1 && this.gem!.state === GEM.CARRY) this.gem!.join(w.t)
    // 船自己開走了就不用再看
    this.lean = this.side * LEAN * smoothstep(0.1, 1.2, u) * (1 - smoothstep(FEUD.WHOLE + 0.8, FEUD.END, u)) * (1 - smoothstep(55, 110, Math.hypot(ox - this.tx, oy - this.ty)))
    if (u < FEUD.END) return
    this.foe = null
    this.lean = this.show = 0
    this.go(LORD.DONE, w.t)
  }

  /** 項鍊斷掉：在哪裡掉的、媽媽要在哪裡聚起來（離船遠一點，四周要夠空） */
  private snap(w: World, m: Eyes): void {
    this.dropX = this.x - this.side * CHARM[0]
    this.dropY = this.y + CHARM[1]
    const tall = w.viewH > w.viewW ? 2 : 0
    for (let k = 4; k >= 0; k--) {
      this.goX = (this.side * REGROUP[tall] * k) / 4
      this.goY = (REGROUP[tall + 1] * k) / 4
      if (w.terrain.sdfLoaded(this.dropX + this.goX, this.dropY + this.goY) > 15) break
    }
    m.regroup(this.dropX + this.goX, this.dropY + this.goY, -this.side)
    w.jolt = Math.max(w.jolt, 0.7)
  }

  /** 牠認出船上那顆眼睛：收下來，整條項鍊亮起來，再把船送到井的另一頭（快到井底的話收下就走） */
  private help(w: World): void {
    const { t } = w
    const { s0, s1 } = this.well
    this.over = true
    const at = this.level.within(w.sub.x, w.sub.y, s0, s1, Infinity)
    if (s1 - at > NIGH) {
      this.head(at)
      this.gem!.home(t + GIVE[0], GIVE[1], true)
      this.towT = t + GIVE[0] + GIVE[1] + GIVE[2]
      this.go(LORD.CARRY, t)
    } else {
      this.gem!.home(t + TAKE[0], TAKE[1], true)
      this.stay = TAKE[2]
      this.go(LORD.LEAVE, t)
    }
  }

  /** 開始送：從船現在停的地方。先蓄力，towT 的時候划第一下 */
  private haul(w: World): void {
    const s = w.sub
    const { s0, s1 } = this.well
    const at = this.level.within(s.x, s.y, s0, s1, Infinity)
    this.head(at)
    const { P, n } = strokes(s1 - at)
    this.tow = { t: this.towT, T: n * P + RIDE.DOWN, beat: P, n, s0: at, s1, ox: s.x - this.pt.x, oy: s.y - this.pt.y }
    this.towT = Infinity
  }

  /** 送船要往哪邊游（蓄力的時候身體先轉過去）；順便把路線上的那一點放在 pt */
  private head(at: number): void {
    const { pt, level } = this
    level.pointAt(at + 10, pt)
    const { x, y } = pt
    level.pointAt(at, pt)
    const d = Math.hypot(x - pt.x, y - pt.y) || 1
    this.wayX = (x - pt.x) / d
    this.wayY = (y - pt.y) / d
  }

  // ── 假的東西 ─────────────────────────────────────────────────────
  /** 快瘋的時候牠身邊睜開一堆紅眼睛（幻象）：跟著牠飄，一隻幾秒，越瘋越多 */
  private lie(w: World): void {
    const { t } = w
    // 解夢的時候收起來：那時候就是要分辨哪隻眼睛在看你，再混進假的不公平
    // 撲空沒力的時候也閉上
    const awake = (this.busy ? Math.max(0, 1 - 2 * (t - this.since)) : 1) * this.show * (1 - this.lull)
    for (let k = 0; k < LIES; k++) {
      if (k < RING_N && this.ring > 0) {
        this.ringed(t, k)
        continue
      }
      const P = 5 + 4 * this.rnd(k, 21)
      const c = Math.floor(t / P + this.rnd(k, 22))
      const u = t / P + this.rnd(k, 22) - c
      if (c !== this.lk[k]) {
        this.lk[k] = c
        // 在牠兩邊，不擋住兜帽；大部分在靠船的那一邊（另一邊常常在畫面外面）。高度照順序錯開，不會疊成一團
        const h = k * 0.618 + 0.16 * this.rnd(c * LIES + k, 23)
        const r = this.rnd(c * LIES + k, 24)
        const y = 54 * (h - Math.floor(h)) - 26
        // 兜帽那個高度的站遠一點：不擋住牠的眼球
        const hood = 12 * Math.exp(-(((y - 12) / 10) ** 2))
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

  /**
   * 圈的第 k 隻：一開始全部一起半睜開（一眼就看得出圈在哪裡、多大），再從正上方順時針一隻一隻全開，全開了就撲過來：不用文字也看得出還剩多久
   */
  private ringed(t: number, k: number): void {
    this.lk[k] = -1
    const u = t - this.aimT
    const a = Math.PI / 2 - (k / RING_N) * 2 * Math.PI
    const h = this.rnd(k, 26)
    const pull = Math.min(1, Math.max(0, (u - this.lead + SHOOT) / SHOOT))
    const r = 1 - 0.3 * pull * pull
    this.lx[k] = this.aimX + GRASP[0] * r * Math.cos(a) + 0.5 * Math.sin(t * 1.1 + 5 * h)
    this.ly[k] = this.aimY + GRASP[1] * r * Math.sin(a) + 0.4 * Math.sin(t * 1.3 + 9 * h)
    const full = smoothstep(0, 0.12, u - (k / RING_N) * (this.lead - SHOOT))
    this.lr[k] = 1.7 + 0.4 * h + 0.8 * full + 0.4 * pull
    this.lo[k] = smoothstep(0.012 * k, 0.012 * k + 0.14, u) * (0.42 + 0.58 * full) * this.ring * this.show
  }

  /** 聲納的波前從 r0 掃到 r1：掃到牠（牠聽到了，早一點靠過來）；瘋了以後多出假的回波（一團一團，像有東西在那裡） */
  pinged(p: Ping, r0: number, r1: number, blips: Blips): void {
    // 剛讀不到船、退開休息的時候不算：那一段是真的安全
    if (this.state === LORD.STALK && this.show > 0.5 && p.t0 > this.restT && p.id !== this.heardId) {
      const dx = this.x - p.ox
      const dy = this.y - p.oy
      const r = Math.hypot(dx, dy)
      if (r >= r0 && r < r1 && p.shade(dx, dy, r) > 0.5) {
        this.heardId = p.id
        // 波前到牠那裡的時間就是現在
        const now = p.t0 + r / SPEED
        if (this.peekT > now) this.peekT = Math.max(now, this.peekT - LURE)
      }
    }
    // 夢沒有醒的時候只有燒著的是假的，沒在燒的都是真的：不要再混進別的假的
    const n = this.curse.on ? 0 : Math.floor(9 * (this.san - 0.1))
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

  // ── 存檔、除錯 ───────────────────────────────────────────────────
  save(): LordSave {
    const G = this.gem?.state ?? GEM.HOME
    // 正飛回墜子、媽媽正在趕走牠：當成已經做完了
    const gem = this.state === LORD.FRAY ? GEM.KIN : G === GEM.FLY ? GEM.BACK : G === GEM.TAKEN ? GEM.HOME : G
    return {
      san: this.san, grudge: this.grudge, over: this.over, hits: this.hits,
      ...(gem !== GEM.HOME ? { gem } : {}),
    }
  }

  load(p: LordSave): void {
    this.san = Math.max(0, Math.min(0.9, p.san))
    this.grudge = p.grudge
    this.hits = p.hits ?? 0
    // 撞中破綻的不記仇，可是一樣見過了：不然接著開的時候牠會像第一次來，多看你一下才出手
    this.met = this.grudge + this.hits > 0
    this.over = p.over
    if (p.gem) this.gem?.load(p.gem)
    if (p.gem === GEM.KIN) for (const e of this.level.eyes) if (e.lair === this.gem?.lair) e.feed()
    this.state = p.over ? LORD.DONE : LORD.AWAY
  }

  /**
   * 除錯（?lord=）：1 井口，不動；2 牠已經在旁邊、san 三成；3 快滿了；4 直接解夢；5 帶著項鍊缺的眼睛遇到牠、送船；6 再撞中一次牠就逃走；
   * 直接從夢的最後開始：7 沒解開，夢沒有醒、8 沒解開，船被拍碎（7、8 還有兩秒，不要按）、9 解開了，放你走；
   * 10 千眼的育嬰房的洞口（有小孩的關卡才有）、11 帶著小孩在井口、12 帶著小孩遇到牠，媽媽正從後面衝過來（有小孩的關卡才有）、
   * 13 跟 7 一樣，在井的出口前面；14 剛撞中最後一下，看牠被打跑
   */
  debug(w: World, k: number): void {
    if (k === 5 || k === 11) (this.gem ??= new Gem(null)).give()
    if (k === 12) this.staged(w)
    if (!((k >= 2 && k < 10) || k >= 12)) return
    const s = w.sub
    // 還沒走第一步，先說船在哪裡：送船從船的旁邊開始（不然牠從三百多公尺外飛過來，斗篷整個翻掉）
    this.tx = s.x - 1.6 * s.k
    this.ty = s.y + BODY_MID
    this.rise(w, s.x, s.y + BODY_MID)
    // 從黑暗裡衝出來的時候才認出那顆眼睛
    if (k === 5 || k === 12) return
    this.y += 40
    this.san = k === 3 ? 0.92 : 0.3
    this.x = s.x + this.side * this.gap(w, true)
    this.peekT = w.t
    this.show = 1
    if (k === 6) this.hits = BEATEN - 1
    if (k === 4) this.sleep(w)
    if (k === 14) {
      this.hits = BEATEN
      this.x = this.tx + this.side * 32
      this.y = this.ty + 2
      this.san = 0.5
      this.ramT = w.t
      this.beaten(w)
      // 剛載入，等一秒才開始演，不然開頭來不及看
      this.since = this.beatT = w.t + 1
      return
    }
    if (!(k >= 7)) return
    this.sleep(w)
    this.show = 0
    this.veil = this.grip = this.mid = 1
    this.end = w.t + 2
    this.turnT = this.end - DREAM_T
    this.fate = k === 7 || k === 13 ? LORD.CURSE : LORD.CRUSH
    this.prog = 0.6
    this.blaze = 0.95
    this.place()
    if (k === 9) {
      this.prog = 1
      this.fullT = w.t + 0.3
    }
  }

  /** 媽媽已經追過來了，就在船後面的水路上 */
  private staged(w: World): void {
    const m = this.gem?.mother(w)
    if (!m) return
    this.gem!.give()
    const { pt } = this
    this.level.pointAt(this.level.within(w.sub.x, w.sub.y, this.well.s0, this.well.s1, Infinity) - 150, pt)
    m.stage(pt.x, pt.y + BODY_MID, w.sub.x, w.sub.y + BODY_MID, w.t)
  }
}
