/**
 * 千眼：一大團擠在一起的泡泡，表面一直冒出眼睛又消失，塞得滿整條通道（原形是〈瘋狂山脈〉的修格斯，公版；換成外星球深海的樣子）。
 * 這裡是牠怎麼聽、怎麼游、身體每一顆泡泡和每一隻眼睛在哪裡；怎麼畫在 eyeskin.ts。窩放在哪裡見 lair.ts。
 *
 * 規則只有一句：聲納是你的眼睛，也是牠的耳朵。
 *   - 聲納的波前掃到牠的那一刻，你看到牠、牠也聽到你
 *   - 躲在岩石後面、波掃不到牠的話你看不到牠，可是牠隔著牆還是聽得到一點：警覺（alert）往上加，安靜的話慢慢退掉，滿了就跟掃到一樣。
 *     一牆之隔發一聲看地形沒事，不能一直發（使用者要的：以前躲在豎井裡怎麼發牠都不會醒，太弱）
 *   - 睡著的時候第一聲讓牠睜開眼睛（STIR，黃色）、游去聲音那裡找船：安靜、關燈的話牠找一陣子就回去睡；
 *     再吵一次、看到燈 LAMP_T 秒，牠才追過來咬
 *   - 螺旋槳：開越快越吵（noiseOf），慢慢開聽不到；升降是壓艙水，沒有聲音；撞到岩壁很大聲
 *   - 聲音會被岩石擋住（使用者要的：隔著地板的洞也被牠聽到，追上來咬）：聲納、螺旋槳、撞擊隔著岩石都變小聲（ROCK_K）
 *   - 只有牠的小孩的叫聲不管岩石（called）：船帶著小孩撞到岩壁，媽媽在地圖的哪裡都聽得到，別隻要在 RANGE 公尺以內
 *   - 牠游去「聲音發出來的地方」，不是你現在的地方：發一次聲納就離開，牠會撲空，在那裡找一陣子才回去睡
 *   - 只有閉著眼睛睡著才看不到燈；眼睛一張開就看得到探照燈（LAMP_R，中間沒有岩石擋住），要關燈才躲得掉
 *   - 追出地盤以後，只要還看得到船就繼續跟；看不到了才放棄
 *   - 眼睛看著牠以為你在的地方。顏色就是牠現在怎樣：綠 沒發現、黃 在找、紅 聽到了正在過來
 *   - 碰到就咬一口（船殼受損、整艘被撞開）。一關咬滿 BITES 口（不管哪一隻咬的都算、不會消）牠就抓著船不放，圍著咬到整艘壞掉為止（maul.ts），
 *     船上的小孩也搶走。船壞著、沒電的時候不咬
 *   - 怕燙：碰到正在噴的熱泉、火山，身體會燙散，剩一隻小眼睛（跟咬完一樣，見下面）。正在追船的話忍著繼續跟：可以引過去拖一下，
 *     可是還是要停下來躲才甩得掉；還在找船的話就逃回窩裡養傷（hurt）。以前不管怎樣都整團不見、回窩裡重新聚起來
 *     （使用者回報過：追到地熱區突然消失，第三口永遠咬不到）
 *   - 同一時間只會有一個王（使用者決定的）：有一隻醒著，或船在異文的大廳裡，別隻就吵不醒（hush，level.ts 的 hushed）。
 *     追進異文的大廳會被牠消滅（kill），不會再回來；別隻千眼不受影響，路上遇到了照樣會咬
 *
 * 咬完不是就沒事了（使用者要的：像 Boss 一樣甩不掉）：
 *   - 身體撞散，留下一隻小眼睛跟著船（TAIL），後面的身體一顆一顆長回來，長滿了就再撞一次。牠比船快，窄的通道也追得到
 *   - 停下來、關燈、不發聲納，LOSE_T 秒牠就跟丟了：小眼睛在附近遊蕩（ROAM）、身體重組、再巡邏一陣子（SEARCH），才回窩裡睡。
 *     這段時間牠也看得到船在動（seenV：動得越快越遠看得到），停著的話從旁邊游過去也不會發現
 *
 * 身體照牠游過的路擺（像一列車）：頭在前面，泡泡一顆一顆跟在後面，轉彎的時候跟著彎，才塞得進通道。
 *
 * 有小孩的那一隻（gem.ts）：小孩被帶走，先半睜開眼睛瞄一下又睡了（rob），MISS_T 秒以後才發現不見了，尖叫著衝出來找（miss）。
 * 小孩還在船上的時候牠不回窩裡睡，找遍整張地圖（TRIP，使用者決定的，2026-12-31），每一種速度都更快、更不容易跟丟（WRATH）；
 * 小孩還會幫忙把船的聲納傳出去：媽媽聽得到的比別隻遠（KIN_R），岩石也擋得少一點。
 * 躲的方法一樣：停下來、關燈、不發聲納。剛衝出來的時候牠在找小孩、還不知道有船（blank）：慢慢開從旁邊過去也不會被發現，
 * 聽到聲音（小孩叫、螺旋槳、聲納）、看到燈才開始找船。撞過船又被甩掉的話，牠走遠以後 SHY 秒什麼都不理（aloof）：躲好了才有時間趕路。
 * 追到井主那裡的話把牠趕走（feud.ts）：炸開成一堆眼睛圍著牠咬、搶回整條項鍊，變大一圈，這一關不再理船（sated）
 *
 * 決定性：只看世界的時間、雜湊。每一步不配置記憶體
 */
import { hash1, hash2, smoothstep, TAU } from '../noise'
import type { Blips } from '../ocean'
import { type Ping, RANGE, ringAmp, SPEED } from '../sonar'
import { HITBOX, toWorld } from '../sub'
import type { Terrain } from '../terrain'
import type { World } from '../world'
import { hazardAt, newHaz } from './env'
import { BIG, FEUD, growth, looseness, LORD_RING, orbitAt, type Ring, SHIP_RING } from './feud'
import { type Lair, MID } from './lair'
import { backing, GRIP, gnaw, leaving, LET_GO, RATE } from './maul'
import { BODY_MID, type LevelPlan } from './plan'

/**
 * 睡著、被吵到（睜開幾隻眼睛看過來）、醒過來、游過去撞、在附近找（巡邏）、游回窩、
 * 只剩一隻小眼睛跟著船、小眼睛跟丟了在附近遊蕩、散掉、不在、重新聚起來、被異文的念力抓著、被消滅了（不會再回來）、
 * 炸開成一堆眼睛圍著井主（feud.ts）、圍著船（maul.ts）
 */
export const EYE = { SLEEP: 0, STIR: 1, WAKE: 2, HUNT: 3, SEARCH: 4, HOME: 5, TAIL: 6, ROAM: 7, BURST: 8, AWAY: 9, BACK: 10, HELD: 11, DEAD: 12, SWARM: 13 } as const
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
/** 船壞著、沒電的話，離這麼近（公尺）就掉頭，這麼多秒不理船 */
const SPARE_R = 40
const SPARE_T = 8
/** 撲到了、煞不住的那幾秒，還比這個快（公尺／秒）的話碰到船照樣算撞到 */
const SLAM_T = 0.6
const SLAM_V = 20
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
/** 去聲音那裡最多幾秒（被地形卡住的保險）；媽媽從地圖的另一頭趕過來要更久 */
const HUNT_MAX = [40, 110] as const
/** 整團散掉以後幾秒才在窩裡聚起來（船修好了才開始算）；燙傷了逃回窩裡養傷，也是這麼久才理人 */
const REST = 28
/** 燙傷了、還在船旁邊的時候逃多快（公尺／秒）：要看得出來是逃走，不是不見了 */
const V_FLEE = 26
/**
 * 一關被千眼咬幾口就處決（maul.ts）。使用者決定的（2027-01-01）：跟井主一樣四次、不會消，滿了一定大修、小孩一定被搶走。
 * 以前是三口、一隻一隻分開算，小孩的媽媽每甩掉一次還會偷偷少一口：看起來像修船修掉的
 */
export const BITES = 4
/**
 * 小孩的媽媽撞過船、又被甩掉：走遠以後這麼多秒什麼都不理（眼睛、圖標變綠）。每撞一次有一次。
 * 牠追整張地圖，✕ 又不會消：沒有這一段的話，新手帶著小孩被處決的從兩成變六成
 */
const SHY = 30
/** 處決的時候撞上來多快停住（每秒）：撞進船身一點點就停。圍攻井主的時候從畫面外面滑進來，要滑得比較遠（GLIDE） */
const CLING = 12
const GLIDE = 3.2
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
 * 離船幾公尺以內才會被燙散（差不多是畫面看得到的地方）：在畫面外面散掉的話，玩的人只看到牠突然變小；
 * 身體長回來幾成以上才燙得到（小眼睛太小，鑽得過去）
 */
const HOT_R = 70
const HOT_FORM = 0.3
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
 * 小孩被帶走的媽媽（使用者要的：追得再久一點、速度都再快一點）：每一種速度快幾倍、在附近找你多久（幾倍）、多久沒看到才算跟丟（幾倍）；
 * 拿走以後幾秒才發現小孩不見了。
 *
 * 使用者試了三次都沒成功，調簡單一點（原本 1.25、1.8、1.5、7 秒）。六關各開幾次，小孩被搶回去的（那時候還是三口就搶回去）：
 * 每秒 10 公尺、撞兩次牆的從一半變兩成以下，會看圖標的量表的從三成變一成；沒撞牆的多半一口都沒被咬。一路全速衝到井的還是全部被搶回去
 */
const WRATH = { V: 1.12, SEEK: 1.25, LOSE: 1.2 } as const
export const MISS_T = 14
/**
 * 小孩被偷走的媽媽找遍整張地圖（使用者決定的：以前只在窩附近巡邏一下就回去睡，一碰到火山、冰洞就停，離遠了撞牆都沒事，太簡單）。
 * 牠不知道船在哪裡，可是一趟一趟都往船那一帶找過來：
 *   COME  沿著水路游過來，離船 STOP 公尺（從裡面挑一個）就停。船在冰洞、火山的路段，或船壞著的時候停遠一點（STOP_FAR）：那裡本來就夠忙了
 *   LOOK  停在那裡四處看 LOOK_T 秒。關著燈、不發聲納、不要開太快就不會被發現
 *   PART  沒找到：掉頭去離船 AWAY 公尺左右的地方找，再從 COME 開始。船一直往前開的話，隔一分鐘左右才會再遇到
 * 小孩一叫（called）、聽到船、看到燈：不管在做什麼、多遠，直接衝過去。
 * LAP_T：剛發現不見的時候在窩附近找幾秒、追過來撲空以後在附近找幾秒（比別隻短：牠還會再來，每一次都躲很久的話只是一直在等）
 */
const TRIP = { NONE: 0, COME: 1, LOOK: 2, PART: 3 } as const
const V_PROWL = 17
const STOP = [58, 120] as const
const STOP_FAR = 150
const LOOK_T = [4.5, 7] as const
const AWAY = [230, 430] as const
const LAP_T = [10, 12] as const
/**
 * 媽媽衝過來的時候，要去的地方（小孩叫的地方）離船幾公尺以上，船停著、沒聲音的話，牠從旁邊衝過去也不會發現：
 * 撞到牆就先離開那裡、再停下來躲。牠在這麼遠（公尺）以外聽到小孩叫，會先停下來尖叫一聲（WAKE）才衝：來得及離開
 */
const PASS_R = 24
const WAIL_D = 45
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
/**
 * 耳朵從 NOISE_R 變尖到 HUNT_R（和變回來）要幾秒。以前是一下子變的：牠游過來查看、到了開始找船的那一刻，圖標（ear-mark.ts）上的線
 * 突然往左跳一半，照著線開的人來不及減速就被聽到（使用者決定改成慢慢移）
 */
const EAR_T = 2.5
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
/**
 * 岩石擋聲音：船和牠中間每一公尺岩石，螺旋槳、撞擊聽起來就多遠幾公尺；多久重新量一次（秒）。
 * 量過 30 關：同一條通道裡（中間沒有岩石）完全不變；隔著地板、要繞兩倍遠以上才到的洞，全速開被聽到的位置從全部剩四分之一
 * （剩下的是大洞窟裡直接看得到牠的地方）。再大也沒有差別，再小的話隔著十幾公尺的地板還是聽得到
 */
const ROCK_K = 2
const ROCK_T = 0.12
/**
 * 掃不到牠的聲納：聽起來多遠（公尺；離多遠加上岩石 × ROCK_K）以內，警覺加多少。貼著牠的薄牆一聲就醒，再遠一點第二聲就滿，
 * 厚一點的第三、四聲；再厚就聽不到。滿的安靜幾秒才退光（使用者要的：降得很慢），所以發一聲以後要等十幾到三十秒才當作沒發生過。
 * 量過：停在牆後面 77 個地方每 5 秒發一聲，以前有 39 個怎麼發都不醒，這樣全部會醒，大多在第二、三聲；
 * 會看圖標、懂得忍住的人過一隻花的時間、被咬幾口都跟以前一樣。
 *
 * 想再敏感一點的話（2027-01-01 用三種假玩家量過，咬到船壞掉的比例：高手、普通、新手；那時候還是三口）：這樣 2%、2%、48%；每一段都調高一級 2%、0%、54%；
 * 更不容易甩掉 0%、0%、61%（只有新手更慘，會玩的人沒有差別）；停著也會被摸到 29%、32%、96%，帶著小孩幾乎一定被搶走。
 * 所以「停下來就安全」不要動：牠跟通道一樣寬，游過去一定會擦到船，沒有地方躲
 */
const MUFFLED = [[45, 1], [70, 2 / 3], [130, 1 / 2], [200, 1 / 3]] as const
const CALM_T = 45
/**
 * 帶著牠的小孩的時候，小孩把船的聲納傳到多遠（公尺；平常是 RANGE），牆也照同一個比例擋得少一點。
 * 試過 300：一直發聲納的人小孩被搶走的從兩成變四成，新手整趟多花快一分鐘；帶小孩本來就比自己跟井主打花時間，使用者選 200
 */
export const KIN_R = 200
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

/** 炸開圍著井主、圍著船的時候，每一顆泡泡剩幾成大 */
const MOB_R = 0.52

/** 還沒長出來的泡泡放在哪裡（公尺；聲納、碰撞、畫面都碰不到） */
export const GONE = 1e5


/** 開這麼快（相對水，公尺／秒）多吵：0～1 */
export function noiseOf(v: number): number {
  return Math.max(0, Math.min(1, (Math.abs(v) - QUIET_V) / (LOUD_V - QUIET_V))) ** NOISE_POW
}

/** 牠看得到船在動的時候（Eyes.looks），離牠 d 公尺（隔著岩石聽起來像 far 公尺）最多可以動多快（公尺／秒）不被發現：看得到、聽得到螺旋槳取小的 */
export function seenV(d: number, far = d): number {
  const hear = QUIET_V + (LOUD_V - QUIET_V) * Math.min(1, Math.max(0, far) / NOISE_R) ** (1 / NOISE_POW)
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
  /** 中間隔著幾公尺岩石 */
  rock = 0
  private rockT = -Infinity
  /** 咬了幾口、上一次什麼時候咬的、上一次叫（聽到聲音）是什麼時候 */
  bites = 0
  biteT = -Infinity
  cryT = -Infinity
  /** 上一次聽到聲音是什麼時候；正衝向井主、不是船（lure） */
  heardT = -Infinity
  private lureT = -Infinity
  /** 警覺幾成（上一次變的時候；現在剩多少見 alertAt）、那是什麼時候 */
  private alert = 0
  private alertT = -Infinity
  /** 哪一聲聲納讓警覺滿了（那一聲是什麼時候發的；圖標用） */
  fullT = -Infinity
  /** 隔著岩石聽到、警覺滿了的那一聲：波前什麼時候傳到牠那裡、從哪裡發出來的 */
  private dueT = Infinity
  private dueX = 0
  private dueY = 0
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
  /** 圍著井主、圍著船的時候，每顆泡泡、每隻眼睛在它前面（正的）還是後面；split：要分前後兩層畫（eyeskin.ts） */
  readonly bz = new Float32Array(NBUB)
  readonly ez = new Float32Array(NEYE)
  split = false
  /** 吸收了井主的項鍊：變大幾倍；小孩全部回來了，這一關不再理船 */
  big = 1
  sated = false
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
  /** 中間有石柱擋著的時候先繞去哪裡（around；NaN = 沒有在繞） */
  private viaX = NaN
  private viaY = 0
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
  /** 從什麼時候開始撲過去（NaN = 還沒）、上一次撲到是什麼時候 */
  private lungeT = NaN
  private slamT = -Infinity
  /** 鎖定了船、正在撞過去（長滿的時候還跟著船） */
  private ram = false
  /** 重組以後的巡邏（SEARCH 的一種）；遊蕩、巡邏繞著哪裡 */
  private patrol = false
  /** 這次巡邏幾秒 */
  private lapT = PATROL_T
  /** 全地圖找小孩：在做什麼（TRIP）、從什麼時候開始、第幾趟；每個點離船多遠（挑下一個地方用） */
  private trip: number = TRIP.NONE
  private tripT = 0
  private trips = 0
  private anew = false
  private readonly E: Float64Array
  private wx = 0
  private wy = 0
  private T: Terrain | null = null
  /** 身體現在擠得多窄（每一顆泡泡那裡的通道；1 = 不用擠） */
  private readonly thin = new Float64Array(NBUB).fill(1)
  /** 耳朵多尖：0 平常（NOISE_R）、1 在找船（HUNT_R） */
  private prick = 0
  private ear = 0
  private rest = 0
  private deaf = -Infinity
  /** 燙傷了，正逃回窩裡 */
  private hurt = false
  /** 撞過船、還沒離開過：走遠了就安靜一陣子（leave） */
  private owed = false
  /** 正在處決船（maul.ts 的 GRIP） */
  grip: number = GRIP.NONE
  /** 吵不醒：別的王醒著（Level 每一步更新） */
  hush = false
  /** 船上帶著的就是牠的小孩（Level 每一步更新）：WRATH */
  wrath = false
  /** 小孩剛被拿走：半睜開眼睛瞄一下，沒看到船就繼續睡；什麼時候會發現不見了 */
  private peek = false
  private missT = Infinity
  /** 出來找小孩，還沒聽到船的聲音：不知道有船 */
  private blank = false
  /** 被異文消滅了；正被捏得多扁（0～1） */
  dead = false
  squash = 0
  private roam = -1
  private hears = 0
  private knockT = -Infinity
  private hotT = -Infinity
  private stuckT = 0
  private readonly hz = newHaz()
  /** 圍著哪裡轉、開始幾秒了（負的 = 沒有在圍攻）；orbitAt 的結果 */
  private hx = 0
  private hy = 0
  private mob = -1
  private ring: Ring = LORD_RING
  private readonly orb = new Float64Array(4)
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
  /** gap() 的結果：最近的是哪一顆泡泡 */
  private nk = 0

  constructor(lair: Lair, plan: LevelPlan) {
    this.lair = lair
    this.plan = plan
    const n = lair.nodes.length
    this.D = new Float64Array(n)
    this.nx = new Int16Array(n)
    this.done = new Uint8Array(n)
    this.E = new Float64Array(lair.outer ? n : 0)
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
    return s === EYE.WAKE || s === EYE.HUNT || s === EYE.SEARCH || this.tailing
  }

  /** 只剩一隻小眼睛跟著船（剛撞散、還在散開的那一下也算）、跟丟了在附近遊蕩 */
  get tailing(): boolean {
    const s = this.state
    return s === EYE.TAIL || s === EYE.ROAM || (s === EYE.BURST && this.pin)
  }

  /** 醒著、在外面（連剛咬完正在散開、被抓著的也算）：同一時間只有一隻 */
  get astir(): boolean {
    return this.loose || this.tailing || this.state === EYE.HELD || this.state === EYE.SWARM
  }

  /** 看得到船在動（咬過一口以後，到牠放棄、游回窩為止）；平常只聽得到 */
  get looks(): boolean {
    const s = this.state
    return this.pin && (this.tailing || s === EYE.WAKE || s === EYE.HUNT || s === EYE.SEARCH)
  }

  /** 現在船做什麼牠都不理，碰到了也不咬：處決完、撞過船又被甩掉走遠了（SHY）、吃飽了。眼睛、圖標都是綠的 */
  aloof(t: number): boolean {
    return (this.sated || t < this.deaf) && !this.hurt && (this.state === EYE.HOME || this.state === EYE.SEARCH)
  }

  /** 眼睛張開著：看得到探照燈。只有睡著（和散掉、正在聚起來）的時候看不到 */
  private get wide(): boolean {
    return this.state !== EYE.SLEEP && this.state < EYE.BURST
  }

  /** 船動得比這個慢（公尺／秒），從旁邊過去牠不會發現。出來找小孩的媽媽還不知道有船：沒聽到聲音以前，慢慢開就好，不用停下來 */
  private get still(): number {
    return this.blank ? QUIET_V : STILL_V
  }

  /** 船的聲音傳到牠那裡，等於隔著水離多遠（公尺）：中間的岩石每公尺算 ROCK_K 公尺 */
  get far(): number {
    return Math.max(0, this.near) + ROCK_K * this.rock
  }

  /** 全速的船現在多遠聽得到（公尺，照 far 算）；這樣算，圖標上的線（far / earR）移得一樣快。咬過一口以後改用看的（seenV） */
  get earR(): number {
    return NOISE_R / (1 - (1 - NOISE_R / HUNT_R) * this.prick)
  }

  /** 世界時間 t 的時候多警覺：0 沒事、1 再一點聲音就有反應 */
  alertAt(t: number): number {
    return Math.max(0, this.alert - Math.max(0, t - this.alertT) / CALM_T)
  }

  /** 醒過來、在追、在找的時候耳朵慢慢變尖，不找了慢慢變回來 */
  private perk(dt: number): void {
    const s = this.state
    const up = s === EYE.WAKE || s === EYE.HUNT || s === EYE.SEARCH
    this.prick = this.pin ? 0 : Math.max(0, Math.min(1, this.prick + (up ? dt : -dt) / EAR_T))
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
  /** 在牠的大洞窟裡嗎（整個洞窟都是地盤，離水路多遠都算） */
  private inHall(x: number, y: number): boolean {
    const { hall } = this.lair
    return hall !== null && x > hall.x0 && x < hall.x1 && y > hall.y0 && y < hall.y1
  }

  /**
   * 聽到 (x, y) 有聲音（或看到船在那裡）。離地盤太遠的不管（回傳 false），除非眼睛張開著、直直看得到那裡，
   * 或是聲納直接掃到牠（hit）：掃到一定聽到，圖標的量表滿了卻不理會以為壞了
   */
  private hear(x: number, y: number, t: number, hit = false): boolean {
    if (this.state >= EYE.BURST || t < this.deaf || this.sated || (this.hush && this.state === EYE.SLEEP)) return false
    // 正衝向井主：不管船
    if (t - this.lureT < 0.3) return true
    this.blank = false
    if (!this.inHall(x, y)) {
      const d = this.snap(x, y, this.wrath)
      const nx = this.cx
      const ny = this.cy
      const open = (ax: number, ay: number): boolean => (this.wide || hit) && this.T !== null && this.clear(this.T, ax, ay, x, y)
      if (d > 14 && !open(this.x, this.y)) {
        // 小孩不見的媽媽，離路線很遠的地方也去
        if (d > OUT_R && !this.wrath && !hit) return false
        // 從水路上也看不到那裡：游到水路上最近的地方就好
        if (!open(nx, ny)) {
          x = nx
          y = ny
        }
      }
    }
    const moved = Math.hypot(x - this.gx, y - this.gy)
    this.gx = x
    this.gy = y
    this.heardT = this.alertT = t
    this.alert = 1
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

  /** 聽到了（同 hear）。在找小孩的媽媽離很遠的話，先停下來尖叫一聲才衝：船來得及離開那裡 */
  private alarm(x: number, y: number, t: number): void {
    const calm = this.state === EYE.SEARCH
    if (this.hear(x, y, t) && calm && this.wrath && Math.hypot(this.x - x, this.y - y) > WAIL_D) {
      this.cryT = t
      this.go(EYE.WAKE, t)
    }
  }

  /**
   * 剛發出來的這一聲讓牠多警覺：掃得到就是滿的，掃不到的話照隔著多少岩石往上加（MUFFLED）。
   * 圖標馬上跳（按下去就知道這一聲有多吵），可是牠要等波前傳到那裡才有反應：掃得到的見 pinged，隔著岩石的見 step 的 dueT
   */
  private startle(p: Ping): void {
    const T = this.T
    if (!T || this.state >= EYE.BURST || this.sated || p.t0 < this.deaf || (this.hush && this.state === EYE.SLEEP)) return
    const hit = this.catches(p)
    const k = this.wrath && p.kin ? KIN_R / RANGE : 1
    const near = Math.max(0, this.gap(p.ox, p.oy))
    let add = 1
    if (!hit) {
      // 離地盤太遠、又隔著岩石的牠不理（hear），量表也不要動
      if (!this.wrath && !this.inHall(p.sx, p.sy) && this.snap(p.sx, p.sy, false) > OUT_R) return
      const far = near > RANGE * k ? Infinity : (near + ROCK_K * this.wall(T, p.ox, p.oy)) / k
      let n = 0
      while (n < MUFFLED.length && far >= MUFFLED[n][0]) n++
      if (n === MUFFLED.length) return
      add = MUFFLED[n][1]
    }
    this.alert = Math.min(1, this.alertAt(p.t0) + add)
    this.alertT = p.t0
    if (this.alert < 0.999) return
    this.fullT = p.t0
    if (hit || this.dueT < Infinity) return
    this.dueT = p.t0 + near / SPEED
    this.dueX = p.sx
    this.dueY = p.sy
  }

  /**
   * 聲納的波前從 r0 掃到 r1：掃到身體的話留下回波，牠也聽到了。聲納的範圍（RANGE）以外你看不到回波。
   * 還沒長出來的泡泡放在很遠的地方（body()），掃不到
   */
  pinged(p: Ping, r0: number, r1: number, blips: Blips): void {
    if (this.g < 0.5) return
    if (r0 === 0) this.startle(p)
    let hit = false
    for (let k = 0; k < NBUB; k += 2) {
      const dx = this.bx[k] - p.ox
      const dy = this.by[k] - p.oy
      const r = Math.hypot(dx, dy)
      if (r < r0 || r >= r1 || r > RANGE || p.shade(dx, dy, r) <= 0.5) continue
      hit = true
      blips.add(this.bx[k], this.by[k], p.t0 + r / SPEED, ringAmp(r) + 0.3)
    }
    // 撲向船身，不是發出聲音的聲納罩：從船頭那一邊過來的話，頭一碰到船頭就當成撲空，整隻從船旁邊滑過去（使用者回報過）
    if (hit) this.hear(p.sx, p.sy, p.t0 + r1 / SPEED, true)
  }

  /**
   * 小孩的叫聲（gem.ts）從 (x, y) 傳出來，波前這一步從 r0 到 r1：跟聲納一樣掃到就聽到，可是穿得過岩石。
   * 牠的媽媽不管在地圖的哪裡都聽得到（使用者決定的），別隻只有 RANGE 公尺以內
   */
  called(x: number, y: number, r0: number, r1: number, t: number): void {
    const far = this.wrath ? Infinity : RANGE
    if (this.g < 0.5 || r0 > far) return
    for (let k = 0; k < NBUB; k += 2) {
      const r = Math.hypot(this.bx[k] - x, this.by[k] - y)
      if (r < r0 || r >= r1 || r > far) continue
      this.alarm(x, y, t)
      return
    }
  }

  /** 這一次聲納掃得到牠嗎（圖標用：發出去的那一刻就知道） */
  catches(p: Ping): boolean {
    if (this.g < 0.5) return false
    for (let k = 0; k < NBUB; k += 2) {
      const dx = this.bx[k] - p.ox
      const dy = this.by[k] - p.oy
      const r = Math.hypot(dx, dy)
      if (r <= RANGE && p.shade(dx, dy, r) > 0.5) return true
    }
    return false
  }

  /** (x, y) 離牠的身體幾公尺（在裡面的話是負的），記下最近的是哪一顆泡泡（nk） */
  private gap(x: number, y: number): number {
    let best = Infinity
    for (let k = 0; k < NBUB; k++) {
      const d = Math.hypot(this.bx[k] - x, this.by[k] - y) - this.br[k]
      if (d < best) {
        best = d
        this.nk = k
      }
    }
    return best
  }

  /** 船（中心）和牠身上最近的那顆泡泡中間有幾公尺岩石；地形還沒算好的地方當成水 */
  private wall(T: Terrain, x: number, y: number): number {
    this.gap(x, y)
    const dx = this.bx[this.nk] - x
    const dy = this.by[this.nk] - y
    const L = Math.hypot(dx, dy)
    let rock = 0
    for (let s = 0; s < L;) {
      const d = T.sdfLoaded(x + (dx * s) / L, y + (dy * s) / L)
      const m = Math.min(L - s, Math.max(0.5, Math.abs(d)))
      if (d < 0) rock += m
      s += m
    }
    return rock
  }

  /** 螺旋槳、撞岩壁、近到摸得到、探照燈；咬過一口以後也看得到船在動（跟著船的時候轉角擋住也不會跟丟） */
  private listen(w: World, dt: number): void {
    const s = w.sub
    const y = s.y + BODY_MID
    const moves = w.slip > this.still
    const lamp = w.lampOn && this.wide && !this.sated && this.near < LAMP_R && w.t > this.blind && w.t >= this.deaf
    const seen = moves && this.looks && this.near < Math.min(SEE_MAX, SEE_0 + SEE_K * w.slip)
    const open = (lamp || seen) && (this.state === EYE.TAIL || this.clear(w.terrain, this.x, this.y, s.x, y))
    this.lit = lamp && open
    if (w.t - this.rockT > ROCK_T) {
      this.rockT = w.t
      this.rock = this.near < HUNT_R ? this.wall(w.terrain, s.x, y) : 0
    }
    const loud = (w.noise > 0 && this.far < this.earR * w.noise) || (this.near < FEEL_R && moves) || open
    this.ear = loud ? this.ear + dt : Math.max(0, this.ear - dt)
    if (this.state === EYE.STIR && this.lit && Math.hypot(s.x - this.gx, y - this.gy) > 6) this.head(s.x, y)
    if (loud && this.ear > (this.state === EYE.SLEEP ? ROUSE_T : this.state === EYE.STIR ? (this.lit ? LAMP_T : ANGER_T) : 0)) this.hear(s.x, y, w.t)
    if (w.knock > KNOCK_V && this.far < KNOCK_R + KNOCK_K * w.knock) {
      const fresh = w.t - this.knockT > KNOCK_T
      this.knockT = w.t
      if (fresh || this.state > EYE.STIR) this.hear(s.x, y, w.t)
    }
  }

  // ── 找路 ────────────────────────────────────────────────────────
  /** 水路上離 (x, y) 最近的地方（cx, cy）、在哪兩個點中間（ea, eb）；回傳多遠。all：平常不去的地方也算 */
  private snap(x: number, y: number, all = true): number {
    const { nodes, links, outer } = this.lair
    let best = Infinity
    for (let a = 0; a < nodes.length; a++) {
      if (!all && outer && outer[a]) continue
      const L = links[a]
      for (let q = 0; q < L.length; q++) {
        const b = L[q]
        if (b < a || (!all && outer && outer[b])) continue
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

  /** 直直游得過去嗎：一路上離岩石 room 公尺以上（地形還沒算好的地方當成過不去：照水路的點走就不會穿牆） */
  private clear(T: Terrain, ax: number, ay: number, bx: number, by: number, room = 3.5): boolean {
    const dx = bx - ax
    const dy = by - ay
    const L = Math.hypot(dx, dy)
    for (let s = 0; s < L;) {
      const x = ax + (dx * s) / L
      const y = ay + (dy * s) / L
      if (!T.loadedAt(x, y)) return false
      const d = T.sdf(x, y)
      if (d < room) return false
      s += Math.max(2, d - 1)
    }
    return T.loadedAt(bx, by) && T.sdf(bx, by) > 0.5
  }

  /** 照水路算每個點離 (x, y) 多遠（D）、往那裡去的下一個點（nx，-1 = 直直過去）；回傳有沒有哪個點直直看得到那裡 */
  private flood(T: Terrain, x: number, y: number): boolean {
    const { D, nx, done } = this
    const { nodes, links } = this.lair
    const n = nodes.length
    let any = false
    for (let k = 0; k < n; k++) {
      done[k] = 0
      nx[k] = -1
      const p = nodes[k]
      const d = Math.hypot(p.x - x, p.y - y)
      const see = d < NEAR_NODE && this.clear(T, p.x, p.y, x, y)
      D[k] = see ? d : Infinity
      if (see) any = true
    }
    if (!any) {
      this.snap(x, y)
      for (let q = 0; q < 2; q++) {
        const k = q === 0 ? this.ea : this.eb
        D[k] = Math.hypot(nodes[k].x - x, nodes[k].y - y)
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
    return any
  }

  /**
   * 直直去的路上有東西擋著（大洞窟裡的石柱、倒掛的岩石）：從旁邊繞，挑一個兩邊都直直過得去的地方（viaX, viaY）。回傳這樣要游多遠（沒有 = Infinity）。
   * 大洞窟裡只有路線上有水路的點，船停在石柱後面的話沒有這個就只會往石柱撞，紅著眼睛來回四十秒都到不了（使用者回報過：衝過來不撞）
   */
  private around(T: Terrain): number {
    const dx = this.gx - this.x
    const dy = this.gy - this.y
    const L = Math.hypot(dx, dy)
    let best = Infinity
    this.viaX = NaN
    if (L > NEAR_NODE) return best
    for (let k = 1; k <= 8 && best === Infinity; k++) {
      for (let q = 0; q < 6; q++) {
        const f = 0.3 + 0.2 * (q >> 1)
        const o = ((q & 1 ? 7 : -7) * k) / L
        const x = this.x + dx * f - dy * o
        const y = this.y + dy * f + dx * o
        const d = Math.hypot(x - this.x, y - this.y) + Math.hypot(this.gx - x, this.gy - y)
        if (d >= best || !this.clear(T, this.x, this.y, x, y) || !this.clear(T, x, y, this.gx, this.gy)) continue
        best = d
        this.viaX = x
        this.viaY = y
      }
    }
    return best
  }

  /**
   * 挑現在該往哪個點游（去 goal）。anew：goal 換了。沒換的話，本來直直去的擦過岩角照樣去、正在繞的繞到底：
   * 每次都重挑的話，一下過得去、一下過不去，會在原地來回
   */
  private route(T: Terrain, anew: boolean): void {
    const turning = this.viaX === this.viaX
    if (this.clear(T, this.x, this.y, this.gx, this.gy, anew || turning || this.node >= 0 ? undefined : 0)) {
      this.node = -1
      this.viaX = NaN
      return
    }
    if (turning && !anew && this.clear(T, this.x, this.y, this.viaX, this.viaY, 0) && this.clear(T, this.viaX, this.viaY, this.gx, this.gy)) return
    const seen = this.flood(T, this.gx, this.gy)
    const { D } = this
    const { nodes } = this.lair
    let best = Infinity
    this.node = -1
    for (let k = 0; k < nodes.length; k++) {
      const p = nodes[k]
      const e = Math.hypot(p.x - this.x, p.y - this.y)
      const d = D[k] + e
      if (d < best && e < NEAR_NODE && this.clear(T, this.x, this.y, p.x, p.y)) {
        best = d
        this.node = k
      }
    }
    const d = this.around(T)
    if (d < best || (d < Infinity && !seen)) this.node = -1
    else this.viaX = NaN
    if (this.node < 0 && this.viaX !== this.viaX) {
      this.snap(this.x, this.y)
      const a = this.ea
      const b = this.eb
      this.node = D[a] + Math.hypot(nodes[a].x - this.x, nodes[a].y - this.y) < D[b] + Math.hypot(nodes[b].x - this.x, nodes[b].y - this.y) ? a : b
    }
  }

  /** 沿著水路離 goal 還有幾公尺 */
  private get way(): number {
    if (this.node < 0) {
      const { viaX, viaY } = this
      if (viaX !== viaX) return Math.hypot(this.gx - this.x, this.gy - this.y)
      return Math.hypot(viaX - this.x, viaY - this.y) + Math.hypot(this.gx - viaX, this.gy - viaY)
    }
    const p = this.lair.nodes[this.node]
    return this.D[this.node] + Math.hypot(p.x - this.x, p.y - this.y)
  }

  // ── 每一步 ──────────────────────────────────────────────────────
  /** 追船（el 秒了）：這一步游多快。鎖定了直接撞過去，還沒的話衝向聽到聲音的地方；撲空、追太久就換別的狀態 */
  private charge(s: World['sub'], t: number, el: number): number {
    if (this.ram) {
      // 鎖定了船：這時候才停下來已經來不及
      const v = Math.min(V_RAM, Math.hypot(s.vx, s.vy) + RAM_0 * Math.exp(RAM_K * el))
      if (!this.hear(s.x, s.y + BODY_MID, t) || el > RAM_T) this.guard(t)
      return v
    }
    const dx = this.gx - this.x
    const dy = this.gy - this.y
    const d = Math.hypot(dx, dy)
    if (d >= LUNGE_R || t - this.heardT >= 1.5) this.lungeT = NaN
    else if (Number.isNaN(this.lungeT)) this.lungeT = t
    // 衝向井主的時候拚了命：跟長滿了那一撞一樣快
    let v = Math.min(t - this.lureT < 0.3 ? V_RAM : V_HUNT, DASH_0 * Math.exp(DASH_K * el))
    if (!Number.isNaN(this.lungeT)) v = Math.min(V_LUNGE, v * Math.exp(LUNGE_K * (t - this.lungeT)))
    // 頭要真的游到那裡才停：太早停的話身體剛好擦過停著的船，撞不到。衝太快、從旁邊過頭了也算到了（不然會一直繞圈）
    const there = d < 3 || (d < 16 && this.viaX !== this.viaX && dx * this.vx + dy * this.vy < 0)
    if (there && t - this.heardT > 0.5) {
      this.slamT = t
      this.seek(t)
    } else if (el > HUNT_MAX[this.wrath ? 1 : 0]) this.seek(t)
    return v
  }

  /** 散掉 el 秒了：慢慢不見，然後留一隻小眼睛跟著船、去旁邊重組；真的死了是 true */
  private fade(t: number, el: number, dt: number): boolean {
    this.g = Math.max(0, 1 - el / (this.dead ? KILL_T : BURST_T))
    if (this.dead) {
      // 被捏爆：從捏扁的樣子直接炸開（不會先彈回原來的大小），眼睛一下子全部滅掉
      this.awake *= Math.exp(-14 * dt)
      if (el > KILL_T) this.bury()
      return el > KILL_T
    }
    if (el > BURST_T) {
      if (this.pin) {
        // 咬完、燙散了：小眼睛留下來跟著船；還沒找到船就燙散的逃回窩裡
        this.g = 1
        this.form = 0
        if (this.hurt) this.flee(t)
        else this.go(EYE.TAIL, t)
      } else {
        this.g = 0
        this.rest = 0
        this.go(EYE.AWAY, t)
      }
    }
    return false
  }

  /** 炸開圍著井主、圍著船咬，時間表（feud.ts）上的第 u 秒 */
  private swarm(T: Terrain, t: number, u: number, du: number): void {
    const ship = this.grip > GRIP.NONE
    // 只剩一隻小眼睛跟著船的時候：身體一下子全部冒出來
    this.form = Math.min(1, this.form + du / 0.6)
    this.g = Math.min(1, this.g + du / 0.5)
    if (u < FEUD.FLY) this.brake(T, du, ship ? CLING : GLIDE)
    else this.pin = false
    if (u > FEUD.GULP && !ship) this.big = growth(u)
    this.split = u > FEUD.FLY && u < FEUD.WHOLE
    // 又是一整隻了：吼一聲
    if (u >= FEUD.WHOLE && u - du < FEUD.WHOLE) this.cryT = t
    if (u <= FEUD.END) return
    if (ship) {
      this.grip = GRIP.NONE
      this.ignore(t)
    } else this.feed()
    this.home(t)
  }

  step(w: World, dt: number): void {
    if (this.state === EYE.DEAD) return
    const t = w.t
    const s = w.sub
    const T = w.terrain
    this.T = T
    // 船離牠很遠：睡著的、散掉的都看不到，只算休息的時間；還在半路上的直接回窩裡（那裡的地形也收掉了，游不回去）。
    // 小孩不見的媽媽再遠都照樣游：地形沒算好的地方，照水路的點走
    const far = !this.wrath && Math.hypot(s.x - this.x, s.y - this.y) > 420
    if (far) {
      this.near = Infinity
      this.lit = false
      if (this.state === EYE.AWAY) this.rested(w, dt)
      else if (this.state !== EYE.SLEEP && this.state < EYE.BURST) this.nap(t)
      if (this.state === EYE.SLEEP || this.state === EYE.AWAY) return
    }
    this.perk(dt)
    if (this.state < EYE.BURST) this.listen(w, dt)
    else this.lit = this.tailing && w.lampOn
    if (t >= this.dueT) {
      this.dueT = Infinity
      this.alarm(this.dueX, this.dueY, t)
    }
    // 聽完才算：聽到聲音剛換的狀態要從 0 開始（不然睡很久的牠被撞岩壁的聲音吵到，馬上又睡回去）
    const el = t - this.since
    const mad = this.wrath ? WRATH.V : 1
    const seek = this.wrath ? WRATH.SEEK : 1
    // 處決船的時候時間表走得比較快
    const pace = this.grip > GRIP.NONE ? RATE : 1
    let v = 0
    let mood: number = this.aloof(t) ? MOOD.CALM : MOOD.WARY
    let awake = 1
    switch (this.state) {
      case EYE.SLEEP:
        mood = MOOD.CALM
        awake = 0
        if (this.awake < 0.03) this.pin = false
        this.grow(dt, 1)
        // 小孩不在身邊（剛被偷走、散掉又聚起來、接著開的時候）：過一下子就會發現
        if (!this.wrath) this.missT = Infinity
        else if (this.missT === Infinity) this.missT = t + MISS_T
        else if (t > this.missT && !this.hush) this.miss(t)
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
        v = el < STIR_LOOK ? 0 : V_STIR * mad
        if (el > STIR_T || (el > STIR_LOOK && !this.lit && Math.hypot(this.gx - this.x, this.gy - this.y) < 6)) this.seek(t)
        break
      case EYE.WAKE:
        mood = MOOD.HOT
        // 長滿了：叫一聲、往後縮，再撞過去
        if (this.ram) v = this.trail(w, this.near, WIND_D)
        if (this.ram ? el > WIND_MAX || (el > RAM_WAKE && this.near > WIND_D - 6) : el > WAKE_T) {
          if (this.blank) this.guard(t)
          else this.go(EYE.HUNT, t)
        }
        break
      case EYE.HUNT:
        mood = MOOD.HOT
        // 還沒撲過去就先決定：衝到船邊才放過的話，看起來像沒撞到（使用者回報過）
        if (this.near < SPARE_R && t - this.lureT >= 0.3 && this.helpless(w)) this.spare(t)
        else v = mad * this.charge(s, t, el)
        break
      case EYE.SEARCH:
        if (this.trip !== TRIP.NONE) {
          // 小孩掉了、還給井主了：不找了
          if (this.wrath) v = this.prowl(w) * mad
          else this.home(t)
          break
        }
        // 在聲音的附近東看西看；重組以後的巡邏比較久、繞得比較遠
        v = (this.patrol ? V_PATROL : V_SEARCH) * mad
        if (this.patrol) this.wander(T, el, 3.2 / mad, PATROL_R)
        else this.look(T, el)
        if (el > (this.patrol ? this.lapT : SEARCH_T) * seek) this.home(t)
        break
      case EYE.TAIL:
        mood = MOOD.HOT
        v = this.trail(w, Math.hypot(s.x - this.x, s.y + BODY_MID - this.y), TAIL_D)
        this.grow(dt, w.faults.active > 0 || w.powerless || w.flood > 0.02 ? FORM_WAIT : 1)
        if (t - this.heardT > LOSE_T * (this.wrath ? WRATH.LOSE : 1)) {
          this.go(EYE.ROAM, t)
          this.settle()
        } else if (this.form >= 1) {
          this.ram = true
          this.cryT = t
          this.go(EYE.WAKE, t)
        }
        break
      case EYE.ROAM:
        v = V_ROAM * mad
        this.grow(dt * ROAM_GROW, 1)
        this.wander(T, el, 2.2 / mad, ROAM_R)
        if (this.form >= 1 && el > ROAM_MIN * seek) this.guard(t)
        break
      case EYE.HOME:
        // 船不在附近的話游快一點（追出去很遠的時候）；燙傷了的先逃開，身體在路上慢慢長回來
        v = (this.near > 90 ? V_BACK : this.hurt ? V_FLEE : V_HOME) * mad
        awake = this.hurt ? 1 : 0.45
        this.grow(dt, 1)
        if (Math.hypot(this.lair.nook.x - this.x, this.lair.nook.y - this.y) < 4) {
          this.go(EYE.SLEEP, t)
          this.hurt = false
          // 小孩還在船上：養好傷就繼續找
          if (this.wrath) this.missT = Math.max(t + 1, this.deaf)
        }
        break
      case EYE.BURST:
        awake = 0
        if (this.dead) mood = MOOD.HOT
        if (this.fade(t, el, dt)) return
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
      case EYE.SWARM:
        mood = el < FEUD.GULP + 1 || pace > 1 ? MOOD.HOT : MOOD.CALM
        if (pace > 1) this.maul(w, el * pace, dt * pace)
        this.swarm(T, t, el * pace, dt * pace)
        break
      case EYE.BACK:
        mood = MOOD.CALM
        awake = 0.1
        this.g = smoothstep(0, BACK_T, el)
        if (el > BACK_T) {
          this.g = 1
          this.go(EYE.SLEEP, t)
          // 小孩還在船上：一聚起來就繼續找
          if (this.wrath) this.missT = t + 1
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
    this.mob = this.state === EYE.SWARM ? el * pace : -1
    this.gaze(w, dt)
    this.body(T, dt)
    this.reach(w)
    if (this.loose && !this.hurt && this.near < HOT_R && this.form > HOT_FORM) this.scald(t)
  }

  /** 全地圖找小孩（TRIP）：回傳游多快 */
  private prowl(w: World): number {
    const { t } = w
    const s = w.sub
    const u = t - this.tripT
    const h = hash1(this.trips, this.lair.seed + 61)
    if (this.trip === TRIP.LOOK) {
      if (u > LOOK_T[0] + (LOOK_T[1] - LOOK_T[0]) * h) this.turn(TRIP.PART, t)
      return 0
    }
    if (this.trip === TRIP.PART) {
      if (this.anew) this.depart(w)
      // 甩掉了、離船很遠：不再看著船
      if (this.near > LAMP_R) {
        this.pin = false
        this.leave(t)
      }
      if (this.way < 12 || u > 45) {
        // 繞到隔壁的洞，直直算還不到 110 公尺也算走了
        this.leave(t)
        this.turn(TRIP.COME, t)
      }
      return V_PROWL
    }
    // 船一直在動：跟著改目標（swim 每半秒重算一次路）
    if (t - this.planT > 0.5) {
      this.gx = s.x
      this.gy = s.y + BODY_MID
    }
    if (u > 1 && this.way < (this.rough(w) ? STOP_FAR : STOP[0] + (STOP[1] - STOP[0]) * h)) this.turn(TRIP.LOOK, t)
    return V_PROWL
  }

  /** 撞過船又被甩掉、走遠了：安靜一陣子，船趁這時候趕路（SHY）。一般的千眼不用：開出牠的地盤就沒事了 */
  private leave(t: number): void {
    if (!this.owed) return
    this.owed = false
    this.ignore(t)
  }

  /** 接下來 SHY 秒什麼都不理（aloof），警覺也放掉 */
  private ignore(t: number): void {
    this.deaf = Math.max(this.deaf, t + SHY)
    this.alert = 0
  }

  private turn(trip: number, t: number): void {
    this.trip = trip
    this.anew = true
    this.tripT = t
    this.planT = -Infinity
    if (trip === TRIP.COME) this.trips++
  }

  /** 船壞著、沒電：不要欺負動不了的船。修好了、還在抽水的不算：船開得動，照樣咬 */
  private helpless(w: World): boolean {
    return w.powerless || w.faults.active > 0
  }

  /** 放過船，掉頭走開 */
  private spare(t: number): void {
    this.home(t)
    this.deaf = Math.max(this.deaf, t + SPARE_T)
  }

  /** 船在冰洞、火山的路段，或船壞著、還在抽水（開得慢）：牠不靠近 */
  private rough(w: World): boolean {
    if (this.helpless(w) || w.flood > 0.02) return true
    const { rough } = this.lair
    if (!rough) return false
    const at = w.level!.progress(w.sub.x, w.sub.y)
    for (let k = 0; k < rough.length; k++) if (at > rough[k][0] && at < rough[k][1]) return true
    return false
  }

  /**
   * 沒找到，掉頭去別的地方：挑離船 AWAY 公尺左右、不用從船旁邊擠過去的點。
   * 牠那一邊是死路、最遠也離船不到 170 公尺的話就擠過去（船停著、沒聲音的話不會發現）：
   * 不然牠會在死路裡一直打轉，船只要不動就等不到牠走
   */
  private depart(w: World): void {
    this.anew = false
    const { D, E } = this
    const { nodes, seed, home } = this.lair
    this.flood(w.terrain, w.sub.x, w.sub.y + BODY_MID)
    E.set(D)
    this.snap(this.x, this.y)
    const from = (k: number): number => E[k] + Math.hypot(nodes[k].x - this.x, nodes[k].y - this.y)
    const way = Math.min(from(this.ea), from(this.eb))
    this.flood(w.terrain, this.x, this.y)
    let best = home
    let top = -Infinity
    for (let k = 0; k < nodes.length; k++) {
      const past = D[k] > E[k] + way - 25 ? 1 : 0
      const q = hash2(this.trips, k, seed + 9) - Math.max(0, AWAY[0] - E[k], E[k] - AWAY[1]) / 60 - past
      if (q <= top) continue
      top = q
      best = k
    }
    this.head(nodes[best].x, nodes[best].y)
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
    return d > 0 ? Math.min(V_TAIL * (this.wrath ? WRATH.V : 1), 1.2 * d + Math.hypot(s.vx, s.vy)) : d < -4 ? -5 : 0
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

  /** 到了聲音發出來的地方：在附近找船（小孩不見的媽媽找得比較遠：巡邏） */
  private seek(t: number): void {
    if (this.wrath) {
      this.guard(t)
      return
    }
    this.go(EYE.SEARCH, t)
    this.patrol = false
    this.trip = TRIP.NONE
    this.roam = -1
  }

  /** 重組好了：在附近巡邏一陣子才回去睡 */
  private guard(t: number): void {
    if (this.state !== EYE.ROAM) this.settle()
    this.roam = -1
    this.ram = false
    this.patrol = true
    this.trip = TRIP.NONE
    this.lapT = this.wrath ? LAP_T[this.blank ? 0 : 1] : PATROL_T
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

  /** 小孩被拿走了（gem.ts）：睡著的話動一下，眼睛半睜開看看前面；過一下子（被引出去的話，回到窩裡）才發現不見了 */
  rob(t: number): void {
    this.missT = t + MISS_T
    if (this.state !== EYE.SLEEP) return
    this.peek = true
    this.ear = 0
    this.gx = this.x + 40 * this.ux
    this.gy = this.y + 40 * this.uy
    this.go(EYE.STIR, t)
  }

  /** 發現小孩不見了：尖叫、眼睛一下子全部張開，衝到外面找。不知道船在哪裡：從牠旁邊擠過去也不會發現停著的船 */
  private miss(t: number): void {
    this.missT = Infinity
    if (!this.wrath) return
    this.blank = true
    this.cryT = t
    this.hears++
    this.gx = this.lair.gem!.x
    this.gy = this.lair.gem!.y
    this.planT = -Infinity
    this.go(EYE.WAKE, t)
  }

  /** 直接在窩裡睡好 */
  private nap(t: number): void {
    this.peek = this.blank = false
    this.lay()
    this.g = this.form = 1
    this.awake = this.prick = 0
    this.pin = this.ram = this.hurt = false
    this.go(EYE.SLEEP, t)
  }

  /** 整團散掉、不留小眼睛（游不回家）：過一陣子才在窩裡聚起來。要留的話（咬完、燙散）散了以後再把 pin 設回來 */
  private melt(t: number): void {
    this.pin = this.ram = this.hurt = false
    this.go(EYE.BURST, t)
  }

  // ── 趕走井主（feud.ts；什麼時候開始、圍著哪裡是 lord.ts 的 fray 決定的）、處決船（maul.ts）──────
  /** 看到井主脖子上那一整串小孩、撞滿四次抓住船：尖叫，然後炸開撲過去 */
  rage(x: number, y: number, t: number, ring = LORD_RING): void {
    this.ring = ring
    this.ram = this.peek = this.blank = this.patrol = this.hurt = false
    this.trip = TRIP.NONE
    this.cryT = t
    this.hears++
    this.go(EYE.SWARM, t)
    this.mobbing(x, y)
  }

  /** 正衝過來的時候看到井主：改衝向牠（小孩在船上，可是抓著一整串小孩的是牠），不咬船 */
  lure(x: number, y: number, t: number): void {
    if (this.state !== EYE.HUNT || this.ram) return
    this.lureT = this.heardT = t
    if (Math.hypot(x - this.gx, y - this.gy) > 8) this.head(x, y)
  }

  /** 正衝過來的話，再幾秒會到（不是的話是無限大） */
  get eta(): number {
    return this.state === EYE.HUNT ? this.way / (V_BEND * WRATH.V) : this.state === EYE.WAKE ? WAKE_T : Infinity
  }

  /** 圍著哪裡轉、瞪著哪裡 */
  mobbing(x: number, y: number): void {
    // 吸收完了，已經要回窩裡：不要改牠要去哪裡
    if (this.state !== EYE.SWARM) return
    this.hx = this.gx = x
    this.hy = this.gy = y
  }

  /** 全部的眼睛都在外面繞的時候，把身體擺到 (x, y)（項鍊掉下去的地方）、朝著 dir 那一邊：等一下在這裡聚起來 */
  regroup(x: number, y: number, dir: number): void {
    this.ux = dir
    this.uy = 0
    this.x = x + dir * MID
    this.y = y
    this.vx = this.vy = 0
    this.qn = 0
    this.run = 60
    for (let k = 60; k >= 0; k--) this.mark(this.x - dir * k, y, 60 - k)
    this.thin.fill(1)
  }

  /** 項鍊吸收完了（接著開的時候也用） */
  feed(): void {
    this.big = BIG
    this.sated = true
    this.split = false
  }

  /** 處決船，時間表上的第 u 秒：圍著咬，咬穿了沿著剛剛衝過來的路退開（那裡一定是水，窄的井裡也不會聚在岩石裡） */
  private maul(w: World, u: number, du: number): void {
    const s = w.sub
    const y = s.y + BODY_MID
    w.jolt = Math.max(w.jolt, gnaw(u, du))
    if (u < FEUD.SNAP) {
      this.mobbing(s.x, y)
      return
    }
    if (this.grip === GRIP.HELD) this.tear(w)
    this.rewind(backing(u) - backing(u - du))
    if (u > LET_GO) this.grip = GRIP.FREE
    const e = leaving(u)
    this.spine(MID)
    this.mobbing(s.x + (this.sx - s.x) * e, y + (this.sy - y) * e)
  }

  /** 一起咬下去：船裂開，小孩被扯走，✕ 從頭算。小孩還在的媽媽會再來；別隻吃飽了，這一關不再理船 */
  private tear(w: World): void {
    const L = w.level!
    this.grip = GRIP.TORN
    this.biteT = w.t
    for (let k = 0; k < L.eyes.length; k++) L.eyes[k].bites = 0
    const kid = L.lord?.gem
    kid?.snatch(this, w.t)
    if (!kid?.awaits(this.lair)) this.sated = true
    w.mauled()
  }

  /** 煞住：滑一小段停下來，k 是每秒慢多少 */
  private brake(T: Terrain, dt: number, rate: number): void {
    const k = Math.exp(-rate * dt)
    this.vx *= k
    this.vy *= k
    const m = Math.hypot(this.vx, this.vy) * dt
    if (m < 1e-3 || T.sdfLoaded(this.x + 2 * this.vx * dt, this.y + 2 * this.vy * dt) < 4) return
    this.x += this.vx * dt
    this.y += this.vy * dt
    this.run += m
    if (this.run - this.qs[(this.qn - 1) % TRAIL] >= 1) this.mark(this.x, this.y, this.run)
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

  /** 往後縮，像拉弓：長滿了要撞過來 */
  private get coil(): boolean {
    return this.state === EYE.WAKE && this.ram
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

  /** 已經沒了（接著開的時候也用） */
  bury(): void {
    this.state = EYE.DEAD
    this.dead = true
    this.pin = this.ram = this.lit = false
    this.g = this.awake = this.squash = 0
    this.near = Infinity
  }

  /** 在找船的時候燙傷了：小眼睛逃回窩裡養傷，這段時間什麼都不理 */
  private flee(t: number): void {
    this.deaf = t + REST
    this.trip = TRIP.NONE
    this.home(t)
  }

  /** 散掉以後：船修好了才開始算時間，時間到了、船不在窩旁邊就回去聚起來 */
  private rested(w: World, dt: number): void {
    if (w.faults.active === 0 && !w.powerless) this.rest += dt
    if (this.rest < REST || Math.hypot(w.sub.x - this.lair.x, w.sub.y + BODY_MID - this.lair.y) < NEST_CLEAR) return
    this.lay()
    this.form = 1
    this.go(EYE.BACK, w.t)
  }

  /**
   * 游回窩裡：頭要游到窩的裡面，跟在後面的身體才會剛好躺在窩裡（不會有一截拖在路線上）。
   * 小孩不見的媽媽不回家（燙傷了除外）：聽到過船的話先去別的地方找，剛從窩裡出來的直接往船那一帶找過去（TRIP）
   */
  private home(t: number): void {
    if (this.wrath && !this.hurt) {
      this.go(EYE.SEARCH, t)
      this.ram = this.patrol = false
      this.turn(this.blank ? TRIP.COME : TRIP.PART, t)
      this.blank = true
      return
    }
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
      const back = WIND_D - this.near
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
        const anew = this.planT === -Infinity
        this.planT = t
        this.route(T, anew)
      }
      const nodes = this.lair.nodes
      if (this.node >= 0) {
        const p = nodes[this.node]
        if (Math.hypot(p.x - this.x, p.y - this.y) < 7) this.node = this.nx[this.node]
      } else if (Math.hypot(this.viaX - this.x, this.viaY - this.y) < 4) this.viaX = NaN
      const via = this.node < 0 && this.viaX === this.viaX
      const px = via ? this.viaX : this.node >= 0 ? nodes[this.node].x : this.gx
      const py = via ? this.viaY : this.node >= 0 ? nodes[this.node].y : this.gy
      const dx = px - this.x
      const dy = py - this.y
      const d = Math.hypot(dx, dy)
      const v = via || this.node >= 0 ? Math.min(speed, V_BEND * (this.wrath ? WRATH.V : 1)) :
        !chase && this.state !== EYE.HUNT ? speed * Math.min(1, d / 10) : speed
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
    // 卡住了：在去的路上的話就在這裡找，回家的話散掉重來，全地圖找的時候換一個地方
    if (speed > 0 && v < 1 && (this.state !== EYE.SEARCH || this.trip !== TRIP.NONE)) {
      if (t - this.stuckT > 3) {
        if (this.state === EYE.HOME) this.melt(t)
        else if (this.state === EYE.SEARCH) {
          this.turn(TRIP.PART, t)
          this.stuckT = t
        }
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
    if (this.state === EYE.TAIL || (this.pin && this.state === EYE.BURST)) {
      x = w.sub.x
      y = w.sub.y + BODY_MID
    } else if (this.state === EYE.SEARCH || this.state === EYE.ROAM) {
      x = this.x + 40 * Math.cos(t * 1.7 + this.hears)
      y = this.y + 18 * Math.sin(t * 1.1)
    } else if (this.mob > FEUD.WHOLE - 0.4) {
      // 吸收完了：看船一眼
      x = w.sub.x
      y = w.sub.y + BODY_MID
    } else if (this.state === EYE.SLEEP || (this.state >= EYE.BURST && this.state !== EYE.HELD && this.state !== EYE.SWARM)) {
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
    const { ph, g, bx, by, br, bz, thin, form, big, mob, orb } = this
    const loose = mob > FEUD.FLY
    const sd = this.lair.seed
    const surge = 2.5 * this.awake
    const kt = Math.min(1, dt * 2.5)
    // 身體多長、多寬（幾成）；第 0 顆（小眼睛在裡面）：0 在頭上、1 在身體裡原本的位置
    const len = form < 1 ? form ** 0.7 : 1
    // 衝得越快拉得越長；撞過來以前往後縮的時候縮成一團
    const rush = this.state === EYE.HELD || this.coil || (mob >= 0 && !loose) ? -0.7 : this.state === EYE.HUNT ? smoothstep(FAST[0], FAST[1], Math.hypot(this.vx, this.vy)) : 0
    this.fast += (rush - this.fast) * Math.min(1, dt * 9)
    const long = (1 + FAST_LEN * this.fast) * (1 - SQUASH[0] * this.squash)
    const slim = (1 - FAST_WID * this.fast) * (1 - SQUASH[1] * this.squash)
    const pinch = 1 - SQUASH[2] * this.squash
    const melt = this.pin ? Math.min(g, smoothstep(0, 0.85, form)) : 1
    this.spine(MID * len)
    // 炸開的時候身體的中間是牠們圍著的地方（皮的顏色跟著這裡走，慢慢移過去才不會忽然變色）
    const apart = loose ? looseness(0, mob) : 0
    this.ox = this.sx + (this.hx - this.sx) * apart
    this.oy = this.sy + (this.hy - this.sy) * apart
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
      const p = Math.cos(a) * rho * LEN * long * big + surge * Math.sin(ph * 0.8 + a)
      const q = Math.sin(a) * rho * WID * slim * big + 1.1 * Math.cos(ph * 0.47 + 2 * k)
      this.spine((MID - p) * len)
      // 通道窄的地方往中間擠
      const room = T.sdfLoaded(this.sx, this.sy)
      thin[k] += (Math.max(0.45, Math.min(1, (room + 4) / 14)) - thin[k]) * kt
      const off = q * thin[k] * len
      let x = this.sx - this.ty * off + 0.8 * Math.sin(ph * 0.55 + k)
      let y = this.sy + this.tx * off
      let r = (3.4 + 4.8 * hash1(k, 504)) * (1 + 0.08 * Math.sin(ph * 1.15 + k * 1.7)) * size * pinch * big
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
      bz[k] = 0
      if (loose) {
        // 圍著井主、圍著船：每一顆縮小、離開身體，繞著它轉
        const o = looseness(k, mob)
        if (o > 0) {
          orbitAt(k, mob - FEUD.FLY, this.hx, this.hy, this.ring, orb)
          x += (orb[0] - x) * o
          y += (orb[1] - y) * o
          bz[k] = orb[2] * o
          r *= 1 + (MOB_R * orb[3] - 1) * o
        }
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
    this.lids(loose, melt)
  }

  /** 每一隻眼睛長在哪一顆泡泡上、張開幾成。loose：炸開來圍著井主、圍著船；melt：小眼睛長回來幾成 */
  private lids(loose: boolean, melt: number): void {
    const { ph, g, bx, by, br, bz, big, mob, eo, slit, ez } = this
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
      const o = loose ? looseness(n, mob) : 0
      if (o > 0.5) {
        this.stray(n, o)
        continue
      }
      ez[n] = 0
      const u0 = ph / (4.5 + 6 * hash1(n, 511)) + hash1(n, 512)
      const c = Math.floor(u0)
      const u = u0 - c
      // 睡著的時候只有幾隻瞇著，醒過來一隻接一隻全部張開
      const h1 = hash1(n, 517)
      const wake = smoothstep(0.8 * h1, 0.8 * h1 + 0.2, this.awake)
      const lid = (n % 9 === 4 ? Math.max(wake, 0.38) : wake) * (1 - smoothstep(0.15, 0.5, o))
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
      ez[n] = bz[k]
      this.pupil(n, bx[k] + Math.cos(a) * ro, by[k] + Math.sin(a) * ro, (n === 0 ? 2.7 : 0.55 + 1.35 * h * h) * Math.min(1, br[k] / 3) * (0.5 + 0.5 * big))
    }
  }

  /** 圍著井主、圍著船的時候第 n 隻眼睛：前面幾隻騎在泡泡上（一顆一隻大的），剩下的自己飄 */
  private stray(n: number, o: number): void {
    const { bx, by, br, bz, ez, eo, slit, orb } = this
    const h = hash1(n, 5213)
    let r = 0
    if (n < NBUB) {
      orb[0] = bx[n]
      orb[1] = by[n]
      r = 0.66 * br[n]
      ez[n] = bz[n]
    } else {
      orbitAt(n, this.mob - FEUD.FLY, this.hx, this.hy, this.ring, orb)
      r = (1.1 + 1.3 * h * h) * orb[3]
      ez[n] = orb[2]
    }
    // 偶爾眨一下
    const b = this.ph / (2.2 + 2 * h) + h * 7
    eo[n] = smoothstep(0.5, 0.75, o) * smoothstep(0, 0.03, Math.abs(b - Math.floor(b) - 0.5))
    if (eo[n] < 0.05) eo[n] = 0
    slit[n] = h > 0.35 ? 1 : 0
    this.pupil(n, orb[0], orb[1], r)
    // 自己飄的可能在所有泡泡的外面
    this.x0 = Math.min(this.x0, orb[0] - r)
    this.x1 = Math.max(this.x1, orb[0] + r)
    this.y0 = Math.min(this.y0, orb[1] - r)
    this.y1 = Math.max(this.y1, orb[1] + r)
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
    const near = this.near = this.gap(s.x, y)
    // 小眼睛不會咬（燙傷了正在逃的也是）；要撞過來以前叫的那一下也不咬
    if (near > 20 || this.state >= EYE.TAIL || this.g < 1 || this.coil || this.hurt) return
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
    // 小孩全部回來了、吃飽了、剛被甩掉正在離開：碰到船也不咬
    if (best > 0 || this.sated || this.aloof(w.t) || w.t - this.lureT < 0.3) return
    // 不知道船在這裡（在睡、在找、要回家，或媽媽正要衝去別的地方）：船停著、沒有聲音的話從旁邊滑過去，不會發現。
    // 可是剛撲到、還煞不住的那一下照樣咬：看得到牠整隻撞上來，一定要有結果（使用者回報過：衝過來不撞）
    const past = this.wrath && !this.ram && Math.hypot(this.gx - s.x, this.gy - y) > PASS_R
    const slam = w.t - this.slamT < SLAM_T && Math.hypot(this.vx, this.vy) > SLAM_V
    const knows = slam || (!past && (this.state === EYE.WAKE || this.state === EYE.HUNT))
    if (!knows && w.slip < this.still && w.noise <= 0 && w.t - w.lastPing > 1) return
    // 船壞著：不咬，走開；井主正抓著船送走的時候也不咬
    if (this.helpless(w) || w.muffled || w.t - this.biteT < 3) {
      if (this.state === EYE.HUNT || this.state === EYE.SEARCH) this.spare(w.t)
      return
    }
    const dx = s.x - bx[bk]
    const dy = y - by[bk]
    const d = Math.hypot(dx, dy) || 1
    this.bites++
    this.biteT = w.t
    // 咬到了當然知道船在哪裡：散開的那一下也算
    this.heardT = w.t + BURST_T
    const last = w.level!.bites >= BITES
    w.bitten(dx / d, dy / d, last, Math.hypot(this.vx, this.vy))
    // 一關咬滿了：抓著船不放，處決；還沒滿的話身體撞散，留下一隻小眼睛
    if (last) {
      this.grip = GRIP.HELD
      this.rage(s.x, y, w.t, SHIP_RING)
      return
    }
    this.owed = true
    this.melt(w.t)
    this.pin = true
  }

  /**
   * 碰到正在噴的熱泉、火山：身體燙散，剩一隻小眼睛。知道船在哪裡就忍著繼續跟，還在找的話逃回窩裡。
   * 長滿了撞過來的時候停不下來，熱泉擋不住；火山的噴發柱比熱泉厲害得多，不管牠在做什麼都燙得散
   */
  private scald(t: number): void {
    if (t - this.hotT < 0.2) return
    this.hotT = t
    for (let q = 0; q < 2; q++) {
      this.spine(q * MID * this.form)
      const H = hazardAt(this.plan, this.sx, this.sy - BODY_MID, 0, 0, t, this.hz, this.ram)
      // 濁流只是推，不燙
      if (H.heat > 0.28 && H.turb > 0.4) {
        this.melt(t)
        this.pin = true
        this.hurt = this.mood !== MOOD.HOT
        return
      }
    }
  }
}
