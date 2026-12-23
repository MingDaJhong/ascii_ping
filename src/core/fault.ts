/**
 * 故障與緊急搶修（關卡用；core 不碰 DOM，按鍵由畫面那一層轉成 press()）。
 *
 * 七種故障，每種有輕微、嚴重、危急三級（sev 1～3），各有自己的修法（都只用原本就有的鍵：方向鍵、空白鍵）：
 * - 翻覆（FLIP）：火山的衝擊波、噴發柱正面打到，壓艙水全衝到一頭：船頭（或船尾）整個翹起來，輕微的大約 70°、
 *   嚴重的超過垂直、危急的整個翻過去（上下顛倒）。推力剩一半不到；超過垂直的時候壓艙水反了（↑ 變往下），沒超過的話升降很弱。
 *   修法：← → 交替快按（前後輪流灌壓艙水，把船搖平）。不按的話進度慢慢退回去（水把船壓回去）
 * - 螺旋槳纏住（TANGLE）：混濁的水裡的漂流網、纏絲水母。推力剩五成～一成、阻力變大。
 *   修法：↑ ↓ 連按（螺旋槳一正一反地抖，把纏住的東西甩掉）。纏著還全速硬推的話會越纏越緊（變更嚴重）
 * - 船殼冰封（FREEZE）：在冰冷的鹵水、很冷的冰層裡待太久，冰結滿整艘船（World.hullIce 到 1）：推進、升降全部凍住，
 *   冰比水輕，整艘慢慢往上浮。修法：空白鍵抓時機（游標掃到亮的那一格的時候按，船殼通電加熱一下把冰震裂）
 * - 舵卡死（JAM）：被衝擊、強烈的海流硬扳，舵卡在某個角度：升降不聽使喚，一直往上（或往下）偏。
 *   修法：照畫面上的順序按方向鍵（手動校正）；按錯從頭來。拖太久（JAM_WORSEN 秒）沒修好會更嚴重、順序更長
 * - 系統當機（POWER）：火山的衝擊、火山彈打到，電力系統跳掉：聲納、燈全暗，推進器時有時無。
 *   過幾秒會自己恢復（暫時的）；空白鍵抓時機重新開機可以快一點
 * - 船殼破洞（BREACH）：撞岩壁、被火山打到、翻覆了還頂著岩壁開的損傷累積到滿（World.dent，不會自己消退）就裂開，
 *   船殼上 SPOTS 處要補：一個洞加兩條橫向的裂縫（spotU、spotV；洞最先補：進水最多）。開始進水：越來越重、往下沉，
 *   補好一處進水就慢一點（SPOT_LEAK）；水到 World 的 FLOOD_OFF（兩成半）整艘斷電、沉到底。
 *   鍵盤一處焊幾道（洞 HOLE_PASS 道、裂縫 CRACK_PASS 道，加起來最少 5 道）：每一道軌道上 WELD_MIN～WELD_MAX 個焊點
 *   （輪流：每一輪 2、3、4 個各一次，順序照雜湊；很窄），游標經過的時候按空白鍵焊上
 *   （變綠、一直記著，哪一趟焊的都算），每個都焊上就補好這一處。按在沒有焊點的地方會燒穿：水一下子衝進來一點（WELD_SURGE）、
 *   一下子不能按，但焊上的不會掉（以前漏掉一個、按錯一下就整道重來，覺得有按到卻一直重來，修不好）。游標也比冰封、當機快。
 *   觸控：洞畫圈、裂縫小範圍左右來回（ui/touch-repair.ts）。斷電、沉到底了也焊得了（補丁是手動焊的，不用電）；
 *   斷電了才補好的話最後還要點火（igniting）：先輸入兩組點火碼（跟過載斷電的開機碼同一套：鍵盤方向鍵、觸控一筆畫），
 *   再跟螺旋槳試轉一樣按住、轉速到綠色的時候放開；有電了抽水機才會抽水。點火是整艘重新開機：過載斷電、當機一起好
 *   （不用另外輸入開機碼；過載斷電的電壓不會放掉，World 照 shockKeep 留著慢慢退）
 * - 螺旋槳損壞（PROP）：螺旋槳轉著的時候打到、磨到岩石（倒車撞上去、翻覆了船尾頂著海底還催油門）：葉片打彎，推力剩一點、
 *   轉起來一頓一頓、整艘抖。修法：按住空白鍵試轉（轉速從 0 一直升），轉速到綠色那一段的時候放開（校正一次）；
 *   太早、太晚放開，或按著不放超轉，都算失敗。跟其他的都不一樣：要看著量表按住、抓放開的時機
 * - 過載斷電（SHOCK）：碰到帶電的礦石，船殼的電壓（World.volt）累積滿了，整艘跳電：推進、升降、燈、聲納全沒了，
 *   被水帶著走。修法：像重新開機一樣輸入兩組開機碼（BOOT_ROUNDS 組，每組 BOOT_N 個方向鍵，照順序按）：
 *   按錯這一組從頭來（同一組，看著再按一次），兩組都對才開機。斷電的時候方向鍵只拿來輸入開機碼
 *   （沒有電，壓艙水、螺旋槳都動不了：翻覆、纏住要等開機以後再修）。觸控是一筆畫出開機圖形（橫 3 直 2 的點，像手機的解鎖圖形）。
 *   沒有分輕重：每次都是兩組、每組五個（太簡單的話不像重新開機，太長的話斷電漂太久）
 *
 * 公平：同時最多 MAX_ACTIVE 種；修好以後同一種至少隔 REARM 秒才會再來；每一種都修得好（不會卡死在故障裡）。
 * 發生、惡化、亂數都照雜湊（第幾次）決定，同樣的操作每次都一樣（測試、pnpm frame 才能重現）
 */
import { hash1 } from './noise'

export const FAULT = { FLIP: 0, TANGLE: 1, FREEZE: 2, JAM: 3, POWER: 4, BREACH: 5, PROP: 6, SHOCK: 7 } as const
export const NFAULT = 8
export type FaultKey = 'left' | 'right' | 'up' | 'down' | 'space'
/** 舵卡死的順序：0 ←、1 →、2 ↑、3 ↓ */
export const SEQ_KEYS: readonly FaultKey[] = ['left', 'right', 'up', 'down']

export const FAULT_NAME = ['翻覆', '螺旋槳纏住', '船殼冰封', '舵卡死', '系統當機', '船殼破洞', '螺旋槳損壞', '過載斷電']
export const SEV_NAME = ['', '輕微', '嚴重', '危急']

/** 翻覆：← → 交替幾次才扶得正（照嚴重程度） */
export const NEED_FLIP = [0, 6, 9, 13]
/** 纏住：↑ ↓ 按幾下才甩得掉 */
export const NEED_TANGLE = [0, 8, 12, 16]
/** 冰封：空白鍵抓準幾次 */
export const NEED_ICE = [0, 2, 3, 4]
/**
 * 破洞：船殼上要補幾處（一個洞 + 兩條橫向的裂縫；第 0 處是洞，最先補）、每一處進水佔多少（補好一處，進水跟著慢下來）、
 * 裂縫多長（一半，公尺；照嚴重程度）
 */
export const SPOTS = 3
export const SPOT_LEAK = [0.5, 0.25, 0.25]
export const CRACK_HL = [0, 1.3, 1.7, 2.1]
/**
 * 破洞：游標掃一趟幾秒（比冰封、當機的 QTE_T 快）、每個焊點多寬（0～1 的比例）、每一處有幾個焊點（照雜湊，洞、裂縫一樣：
 * 使用者指定 2～4 個；外面有水壓，焊起來不輕鬆）。危急的一趟 0.9 秒、每個 0.1：游標在一個焊點上不到 0.1 秒
 */
export const WELD_T = [0, 1.2, 1.05, 0.9]
export const WELD_W = [0, 0.14, 0.12, 0.1]
export const WELD_MIN = 2
export const WELD_MAX = 4
/**
 * 破洞（鍵盤）：每一處要焊幾道。洞照嚴重程度（洞越大補丁越大片）、裂縫一道；加起來最少 5 道（使用者指定）。
 * 焊好一道，這一處就漏得少一點（觸控是一處一次補好：洞畫滿圈、裂縫來回滿趟）
 */
export const HOLE_PASS = [0, 3, 4, 5]
export const CRACK_PASS = 1
/**
 * 破洞全部焊好、斷電了要點火的時候：焊好的樣子（滿的進度條、全部焊上的軌道）先留幾秒才換成點火碼。
 * 不然最後一道一焊完提示馬上換掉，進度條還沒走到滿，看起來像沒焊完
 */
export const DONE_SHOW = 0.5
/**
 * 破洞：按空白鍵的判定比畫面上的焊點寬一點（秒）。眼睛看到游標在焊點上才按，畫面晚一兩格才顯示、手指還要反應，
 * 真的按下去的時候游標已經往前走了（危急的游標一秒走過整條軌道 1.1 倍，晚 0.05 秒就是半個焊點），
 * 照按下去那一刻算的話，明明看到有按到卻算燒穿。所以游標在按下去之前 WELD_LATE 秒到之後 WELD_EARLY 秒之間
 * 碰過焊點就算（早按一點點也算，但是比較少：大部分的人是晚）
 */
export const WELD_LATE = 0.09
export const WELD_EARLY = 0.03
/** 破洞：按錯一下（燒穿）水一下子多進多少（0～1，跟 World.flood 一樣） */
export const WELD_SURGE = 0.05
/**
 * 破洞：三處都還沒補的話幾秒進滿（外面有水壓，進得很快；World 的 FLOOD_OFF 兩成半就斷電：4.5／3.3／2.5 秒）。
 * 補好一處（鍵盤：焊好一道）進水慢一點（SPOT_LEAK），先補洞的話進水剩一半。大部分會斷電、要點火；手腳很快才補得完不斷電
 */
export const FLOOD_T = [0, 18, 13, 10]
/**
 * 點火（破洞斷電了才補好的話）：先輸入 BOOT_ROUNDS 組點火碼（跟過載斷電的開機碼同一套），最後按住發動：
 * 按住多久轉速到最快（秒）、綠色那一段多寬。只要一次、比螺旋槳的寬（失敗只是嗆到，一下子不能按，不會退）
 */
export const IGN_T = 1.1
export const IGN_W = 0.24
/** 螺旋槳損壞：試轉校正幾次才修好、按住多久轉速到最快（秒；越嚴重升得越快，越難抓）、綠色那一段多寬 */
export const NEED_PROP = [0, 2, 3, 4]
export const SPIN_T = [0, 1.1, 0.95, 0.8]
export const SPIN_W = [0, 0.22, 0.16, 0.12]
/** 螺旋槳損壞：按著超過最快（1）再多這麼多就是超轉（算失敗） */
export const SPIN_OVER = 0.08
/** 破洞的大小（半徑，公尺；畫面用） */
export const HOLE_R = [0, 0.55, 0.8, 1.05]
/**
 * 鍵盤一次修一種（focus）：照這個順序，前面的修好了才換下一種（提示一次只演一種，按鍵也只算這一種：看不到的那一種不會被按到）。
 * 破洞最先（一直在進水）；過載斷電整艘沒電，什麼都不能動；當機最後（會自己恢復）
 */
export const KEY_ORDER: readonly number[] = [FAULT.BREACH, FAULT.SHOCK, FAULT.FREEZE, FAULT.PROP, FAULT.FLIP, FAULT.JAM, FAULT.TANGLE, FAULT.POWER]
/** 舵卡死：照順序按幾個方向鍵 */
export const SEQ_N = [0, 3, 4, 5]
/**
 * 過載斷電：開機碼幾組、每組幾個方向鍵（使用者指定：兩組、每組五個）。
 * 每一組是橫 3 直 2 的點上走 5 步的路（BOOT_W × BOOT_H：不會走出格子、不會馬上走回頭），鍵盤照方向按，觸控照著一筆畫（像手機的解鎖圖形）。
 * 只有兩排：手機橫拿，圖形矮矮寬寬的，觸控的提示卡片才擠得進船的上面（3 × 3 的話卡片高快一倍，會蓋到船）
 */
export const BOOT_ROUNDS = 2
export const BOOT_N = 5
export const BOOT_W = 3
export const BOOT_H = 2
/** 過載斷電：按錯以後幾秒不能再按（看清楚再按） */
export const BOOT_LOCK = 0.35
/** 系統當機：自己恢復要幾秒（空白鍵每抓準一次少 POWER_HIT 的比例） */
export const POWER_T = [0, 4, 7, 10]
const POWER_HIT = 0.4
/** 翻覆、纏住：沒在修的時候進度每秒退多少 */
const DECAY = 0.05
/**
 * 抓時機（冰封、系統當機）：游標來回掃一趟幾秒、亮的那一格多寬（0～1 的比例，越嚴重越窄）、按錯以後幾秒不能再按。
 * 一趟 1.4 秒、最窄 0.15：游標在亮的那一格裡大約 0.2 秒，人來得及反應
 */
export const QTE_T = 1.4
export const QTE_W = [0, 0.26, 0.2, 0.15]
const QTE_LOCK = 0.35
/** 舵卡死：多久沒修好會更嚴重；纏住的時候全速硬推多久會纏得更緊 */
export const JAM_WORSEN = 9
export const TANGLE_WORSEN = 5
/** 修好以後同一種故障至少隔多久才會再發生 */
export const REARM = 8
/** 同時最多幾種故障 */
export const MAX_ACTIVE = 2
/** 壓艙水衝到一頭、抽回來要幾秒（船身照鐘擺跟著轉，照真的潛艇算，見 world.ts 的 K_HS：水流過去以後船身要幾秒才轉到） */
export const FLIP_T = 0.7
/**
 * 翻覆翹多高（弧度，照嚴重程度）：輕微 70°、嚴重 95°（超過垂直）、危急整個翻過去（180°，上下顛倒）。
 * 是在畫面上的俯仰（船頭或船尾往上翹），不是轉體：船頭一直朝原來那邊
 */
export const FLIP_ANG = [0, 1.22, 1.66, Math.PI]
/** 扶正的進度到滿的時候翹的角度剩幾成（每交替一次放低一點，修好才整個放平） */
const FLIP_DOWN = 0.6
/** 每種故障的推力剩幾成（照嚴重程度；冰封是 0） */
const TANGLE_K = [1, 0.55, 0.3, 0.12]
export const PROP_K = [1, 0.5, 0.3, 0.15]
export const FLIP_K = 0.45
/** 扶正的時候每抽一次水，船身往平的方向被推多快（弧度／秒）：一直快按的話船身會壓低一點，停手就慢慢回去 */
const FLIP_KICK = 0.3

/**
 * 第 n 次撞擊（火山：噴發柱正面、衝擊波、火山彈；猛的程度 st，HIT_MIN 以上）會造成什麼故障：
 * 回傳 FAULT 的種類 + 10 × 嚴重程度（沒事是 -1）。越猛越容易出事、越嚴重：大部分是輕微的，偶爾很慘；
 * 夠猛的（噴發柱正中間、大的衝擊波）才會翻覆，其他的是系統當機、舵卡死。照雜湊決定（同一次撞擊每次一樣）
 */
export function impactFault(n: number, seed: number, st: number): number {
  const r1 = hash1(n * 3, seed + 7001)
  const r2 = hash1(n * 3 + 1, seed + 7001)
  const r3 = hash1(n * 3 + 2, seed + 7001)
  if (r1 >= Math.min(0.9, 0.3 + 0.45 * st)) return -1
  const p3 = Math.max(0, Math.min(0.4, 0.35 * (st - 1)))
  const p2 = Math.max(0.1, Math.min(0.55, 0.2 + 0.35 * (st - 0.5)))
  const sev = r2 < p3 ? 3 : r2 < p3 + p2 ? 2 : 1
  const flipP = st > 0.75 ? Math.min(0.45, 0.2 + 0.3 * (st - 0.75)) : 0
  const k = r3 < flipP ? FAULT.FLIP : r3 < flipP + (1 - flipP) * 0.6 ? FAULT.POWER : FAULT.JAM
  return k + 10 * sev
}

/**
 * 第 n 次破洞多嚴重（1～3）：最後那一下撞得越猛（v：撞進岩壁的速度，m/s）洞越大。
 * 照雜湊決定：大部分是輕微的，偶爾很慘（全速正面撞上去的話常常是危急）
 */
export function breachSev(n: number, seed: number, v: number): number {
  const r = hash1(n, seed + 7043)
  const p3 = Math.max(0.05, Math.min(0.5, 0.03 * (v - 6)))
  const p2 = Math.max(0.2, Math.min(0.45, 0.2 + 0.03 * (v - 6)))
  return r < p3 ? 3 : r < p3 + p2 ? 2 : 1
}

/**
 * 第 n 次螺旋槳損壞多嚴重（1～3）：打到岩石的那一下越猛越嚴重（v：螺旋槳撞進岩壁的速度，m/s；一直磨壞的照 PROP_GRIND_V 算）。
 * 照雜湊決定：大部分是輕微的，偶爾很慘
 */
export function propSev(n: number, seed: number, v: number): number {
  const r = hash1(n, seed + 7057)
  const p3 = Math.max(0.05, Math.min(0.45, 0.03 * (v - 5)))
  const p2 = Math.max(0.2, Math.min(0.45, 0.2 + 0.03 * (v - 5)))
  return r < p3 ? 3 : r < p3 + p2 ? 2 : 1
}

/** 有幾個 1 的位元（四個方向能不能走） */
const popcount = (m: number): number => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1)

export class Faults {
  /** 每種故障的嚴重程度（0 = 沒有）、修到哪裡了（0～1）、發生多久了、什麼時候以後才會再來 */
  readonly sev = new Uint8Array(NFAULT)
  readonly prog = new Float64Array(NFAULT)
  readonly age = new Float64Array(NFAULT)
  readonly rearm = new Float64Array(NFAULT)
  /**
   * 壓艙水衝到一頭多少（0 平的、1 全在一頭）、往哪邊翹（1 逆時針、-1 順時針：每次照雜湊，
   * 朝右的時候逆時針是船頭往上）、水全在一頭的話船身平衡在幾度（弧度，含方向；修好以後照這個角度放回來）。
   * 船身不是直接擺到這個角度：World 照鐘擺慢慢轉過去（world.ts 的 tiltStep）。畫面用，碰撞一律照平的
   */
  flipE = 0
  flipDir = 1
  flipA = 0
  /**
   * 扶正的時候每抽一次水，船身往平的方向被推一下：要加在俯仰角速度上的（弧度／秒；World 拿去用完歸零）。
   * 以前是每交替一次往另一邊晃（直接加一個角度），看起來一直來回擺、而且角度會跳，不像一艘很重的船
   */
  kick = 0
  /** 上一次 step() 完的 flipE：不一樣的話是外面直接改的（除錯），World 把船身直接擺過去 */
  private flipE0 = 0
  /** 舵卡在哪裡（升降 -1～1） */
  jamY = 0
  /** 舵卡死：要照順序按的方向鍵（SEQ_KEYS 的第幾個）、按到第幾個 */
  readonly seq = new Uint8Array(8)
  seqN = 0
  seqK = 0
  /** 抓時機：亮的那一格的中心（0～1）、按錯以後什麼時候才能再按 */
  qteAt = 0.5
  qteLock = -Infinity
  /** 破洞：這一道的焊點在軌道的哪裡（0～1，由左到右）、幾個、焊上了哪幾個（位元；一直記著，焊好這一道才換新的） */
  readonly weldAt = new Float64Array(WELD_MAX)
  weldN = 0
  weldHit = 0
  /** 破洞（鍵盤）：這一處焊好幾道、要焊幾道；全部焊好幾道、全部要焊幾道（進度條照這個：每一道一樣多） */
  passK = 0
  passN = 0
  passDone = 0
  passAll = 0
  /** 破洞：什麼時候焊完開始點火的（DONE_SHOW） */
  ignT = -Infinity
  /** 破洞：焊點數的袋子（2、3、4 各一個，打亂了一個一個拿，拿完再裝：每一輪三種都會出現，不會一直都是 2 個） */
  private readonly weldBag = new Uint8Array(WELD_MAX - WELD_MIN + 1)
  private bagK = WELD_MAX - WELD_MIN + 1
  /** 破洞按錯燒穿了：水要一下子多進多少（World 拿去加在 flood 上，用完歸零） */
  surge = 0
  /** 破洞：船艙的水進滿了（World 每一步設；燒穿不再進水）、進水斷電了（World 每一步設；這時候補好要點火） */
  full = false
  dark = false
  /** 破洞：每一處在船身的哪裡（局部座標 u、v；第 0 處是洞）、補到第幾處（SPOTS = 都補好了）、都補好了在等點火 */
  readonly spotU = new Float64Array(SPOTS)
  readonly spotV = new Float64Array(SPOTS)
  spotK = 0
  igniting = false
  /** 點火：還在輸入點火碼（輸完才按住發動） */
  ignBoot = false
  /** 試轉（螺旋槳損壞、破洞的點火）：正在按著嗎、是哪一種（FAULT）、什麼時候開始按的、綠色那一段的中心（0～1） */
  spinning = false
  spinK = -1
  spinT0 = 0
  spinAt = 0.7
  /** 系統當機還要幾秒自己恢復 */
  powerLeft = 0
  /**
   * 過載斷電：開機碼（SEQ_KEYS 的第幾個，BOOT_ROUNDS 組 × BOOT_N 個）、每一組從哪一點開始畫（觸控的圖形用；x + BOOT_W × y）、
   * 現在第幾組、這一組按到第幾個、上一組什麼時候按完（畫面亮一下）、按錯以後什麼時候才能再按。
   * 破洞的點火也用這一套（bootOwn：這幾組碼是哪一種的；兩種一起來的話先開機，開完機點火碼重排）、排過幾次（畫面的快取用）
   */
  readonly boot = new Uint8Array(BOOT_ROUNDS * BOOT_N)
  bootOwn = -1
  bootGen = 0
  /** 過載斷電是跟著點火一起開機的（World 看到了：電壓不放掉，留著慢慢退；用完歸零） */
  shockKeep = false
  readonly bootAt = new Uint8Array(BOOT_ROUNDS)
  bootR = 0
  bootK = 0
  bootT = -Infinity
  bootLock = -Infinity
  /** 破洞的那個洞在船身的哪裡（局部座標 u 船頭方向、v 往上；每次照雜湊，在船身中段的側面；跟 spotU[0]、spotV[0] 一樣） */
  holeU = 0
  holeV = 0
  /** 上一下修的回饋（HUD 閃一下）：什麼時候、對還是錯 */
  fbT = -Infinity
  fbOk = true
  /** 總共發生過幾次、修好幾次、每一種發生過幾次（測試、HUD） */
  total = 0
  repaired = 0
  readonly seen = new Uint16Array(NFAULT)
  /** 交替：上一次按的是哪一邊（-1 ←、1 →；↑ 1、↓ -1） */
  private lastLR = 0
  private lastUD = 0
  /** 纏住的時候全速硬推了多久、舵卡死多久沒修好 */
  private strain = 0
  /** 雜湊用：第幾次 */
  private n = 0

  readonly seed: number

  constructor(seed: number) {
    this.seed = seed
  }

  private rnd(): number {
    return hash1(++this.n, this.seed * 131 + 977)
  }

  has(k: number): boolean {
    return this.sev[k] > 0
  }

  /** 現在有幾種故障 */
  get active(): number {
    let n = 0
    for (let k = 0; k < NFAULT; k++) if (this.sev[k] > 0) n++
    return n
  }

  /** 全部清掉（重來、搬位置） */
  clear(): void {
    this.sev.fill(0)
    this.prog.fill(0)
    this.age.fill(0)
    this.rearm.fill(0)
    this.flipE = 0
    this.flipE0 = 0
    this.flipA = 0
    this.kick = 0
    this.jamY = 0
    this.seqN = this.seqK = 0
    this.powerLeft = 0
    this.strain = 0
    this.weldN = this.weldHit = 0
    this.passK = this.passN = this.passDone = this.passAll = 0
    this.ignT = -Infinity
    this.bagK = this.weldBag.length
    this.surge = 0
    this.full = false
    this.dark = false
    this.spotK = 0
    this.igniting = this.ignBoot = false
    this.spinning = false
    this.spinK = -1
    this.bootR = this.bootK = 0
    this.bootT = this.bootLock = -Infinity
    this.bootOwn = -1
    this.shockKeep = false
  }

  /**
   * 發生故障 k（嚴重程度 sev）：已經有的話取比較嚴重的；剛修好還沒過 REARM 秒、同時已經有 MAX_ACTIVE 種的話不會發生。
   * dir：翻覆往哪邊翻（1 右邊那一頭翹起來、-1 左邊；火山打在一頭、那一頭翹過 30° 才翻，往翹起來的那邊翻，見 world.ts 的 FLIP_TRIG）；0 = 照亂數（除錯）。
   * 回傳有沒有真的發生（或變嚴重）
   */
  start(k: number, sev: number, t: number, dir = 0): boolean {
    sev = Math.max(1, Math.min(3, Math.round(sev)))
    if (this.sev[k] > 0) {
      if (sev <= this.sev[k]) return false
      this.worsen(k, sev)
      return true
    }
    if (t < this.rearm[k] || this.active >= MAX_ACTIVE) return false
    this.sev[k] = sev
    this.prog[k] = 0
    this.age[k] = 0
    this.total++
    this.seen[k]++
    if (k === FAULT.FLIP) {
      // 亂數照樣擲（有給方向也是）：後面的故障細節才不會因為有沒有給方向而變
      const r = this.rnd()
      this.flipDir = dir > 0 ? 1 : dir < 0 ? -1 : r < 0.5 ? 1 : -1
      this.flipA = FLIP_ANG[sev] * this.flipDir
    }
    if (k === FAULT.JAM) this.jam(sev)
    if (k === FAULT.POWER) this.powerLeft = POWER_T[sev]
    if (k === FAULT.BREACH) this.newSpots(sev)
    if (k === FAULT.FREEZE || k === FAULT.POWER) this.newWindow()
    if (k === FAULT.BREACH) this.newWeld()
    if (k === FAULT.PROP) this.newSpin()
    if (k === FAULT.SHOCK) {
      // 開機碼：有破洞的話等破洞修完再排（破洞斷電了的話點火一起開機，不用另外輸入）
      if (this.bootFor === FAULT.SHOCK) this.newBoot(FAULT.SHOCK)
      // 整艘跳電了：當機不用另外修（反正要整個重新開機）；螺旋槳試轉到一半的放掉（點火的不放：點火一起開機）
      this.clearPower()
      if (this.spinK !== FAULT.BREACH) this.spinning = false
    }
    this.strain = 0
    return true
  }

  /** 系統當機不用另外修了（過載斷電、點火：反正整艘重新開機） */
  private clearPower(): void {
    if (this.sev[FAULT.POWER] === 0) return
    this.sev[FAULT.POWER] = 0
    this.prog[FAULT.POWER] = 0
    this.powerLeft = 0
  }

  /** 鍵盤現在修哪一種（KEY_ORDER 裡第一個有的；沒有是 -1）。一次只修一種：提示只演這一種、按鍵只算這一種 */
  get focus(): number {
    for (const k of KEY_ORDER) if (this.sev[k] > 0) return k
    return -1
  }

  /** 變嚴重（舵卡死：順序重排、更長；系統當機：時間加長） */
  private worsen(k: number, sev: number): void {
    // 破洞變大：洞還沒補完的話多焊幾道（進度條的分母跟著加）
    if (k === FAULT.BREACH && this.spotK === 0) {
      const add = HOLE_PASS[sev] - HOLE_PASS[this.sev[k]]
      this.passN += add
      this.passAll += add
      this.prog[k] = this.passDone / this.passAll
    }
    this.sev[k] = sev
    if (k === FAULT.JAM) this.jam(sev)
    if (k === FAULT.POWER) this.powerLeft = Math.max(this.powerLeft, POWER_T[sev])
    if (k === FAULT.FREEZE) this.newWindow()
    if (k === FAULT.BREACH) this.newWeld()
    if (k === FAULT.PROP) {
      this.spinning = false
      this.newSpin()
    }
    this.age[k] = 0
    this.strain = 0
  }

  /** 舵卡死：卡在哪裡（越嚴重偏越多）、要按的順序（不會同一個鍵連三次） */
  private jam(sev: number): void {
    this.jamY = (this.rnd() < 0.5 ? 1 : -1) * (0.35 + 0.2 * sev)
    this.seqN = SEQ_N[sev]
    this.seqK = 0
    for (let i = 0; i < this.seqN; i++) {
      let a = Math.floor(this.rnd() * 4)
      if (i >= 2 && this.seq[i - 1] === a && this.seq[i - 2] === a) a = (a + 1 + Math.floor(this.rnd() * 3)) % 4
      this.seq[i] = a
    }
  }

  /** 抓時機：亮的那一格換一個地方（不會在最邊邊：游標在邊上折返，停留比較久，太好抓） */
  private newWindow(): void {
    this.qteAt = 0.2 + 0.6 * this.rnd()
  }

  /**
   * 破洞：下一道的焊點（WELD_MIN～WELD_MAX 個：從袋子裡拿，袋子空了裝 2、3、4 各一個再打亂；跟上一道一樣多的話換一個）。
   * 軌道切成幾段、每段裡放一個（不在段的邊上）：不會擠在一起（兩個之間最少隔一段的七成：4 個的時候 0.14，
   * 跟最寬的焊點一樣，不會黏成一塊）、不會在最邊邊（游標在邊上折返，停留比較久，太好抓）
   */
  private newWeld(): void {
    const B = this.weldBag
    if (this.bagK >= B.length) {
      for (let i = 0; i < B.length; i++) B[i] = WELD_MIN + i
      for (let i = B.length - 1; i > 0; i--) {
        const j = Math.floor(this.rnd() * (i + 1))
        const x = B[i]
        B[i] = B[j]
        B[j] = x
      }
      if (B[0] === this.weldN) {
        B[0] = B[1]
        B[1] = this.weldN
      }
      this.bagK = 0
    }
    const n = B[this.bagK++]
    const seg = 0.8 / n
    this.weldN = n
    this.weldHit = 0
    for (let i = 0; i < n; i++) this.weldAt[i] = 0.1 + seg * (i + 0.35 + 0.3 * this.rnd())
  }

  /**
   * 破洞：船殼上要補的幾處。船身中段（避開船頭的聲納罩、船尾收窄的地方）切成三段，洞在其中一段，兩條裂縫在另外兩段
   * （不會疊在一起）。洞不要太低（下半部的舊漆、龍骨附近看不清楚）；裂縫橫的，在舷窗那一排的上面或下面
   */
  private newSpots(sev: number): void {
    const U0 = -11
    const W = 20 / SPOTS
    const hb = Math.min(SPOTS - 1, Math.floor(this.rnd() * SPOTS))
    const hl = CRACK_HL[sev]
    let j = 1
    for (let b = 0; b < SPOTS; b++) {
      const c = U0 + W * (b + 0.5)
      if (b === hb) {
        this.spotU[0] = c + (W - 3) * (this.rnd() - 0.5)
        this.spotV[0] = -1.4 + 2.6 * this.rnd()
      } else {
        this.spotU[j] = c + Math.max(0, W / 2 - hl - 0.4) * 2 * (this.rnd() - 0.5)
        this.spotV[j] = this.rnd() < 0.5 ? -2.5 + 1.2 * this.rnd() : 1.6 + 0.9 * this.rnd()
        j++
      }
    }
    this.holeU = this.spotU[0]
    this.holeV = this.spotV[0]
    this.spotK = 0
    this.passK = 0
    this.passN = HOLE_PASS[sev]
    this.passDone = 0
    this.passAll = HOLE_PASS[sev] + (SPOTS - 1) * CRACK_PASS
    this.weldN = 0
    this.bagK = this.weldBag.length
    this.igniting = this.ignBoot = false
  }

  /** 破洞：這時候進水佔幾成（還沒補的那幾處加起來，正在補的那一處焊好幾道就少幾份；都補好了是 0） */
  get leak(): number {
    if (this.sev[FAULT.BREACH] === 0 || this.igniting) return 0
    let s = 0
    for (let i = this.spotK; i < SPOTS; i++) s += SPOT_LEAK[i]
    if (this.spotK < SPOTS && this.passN > 0) s -= (SPOT_LEAK[this.spotK] * this.passK) / this.passN
    return s
  }

  /** 螺旋槳：下一次試轉的綠色那一段（不會太低：要按住一陣子；也不會貼著最快：超轉的那一頭要留一點） */
  private newSpin(): void {
    this.spinAt = 0.45 + 0.4 * this.rnd()
  }

  /**
   * 過載斷電的開機碼、破洞的點火碼（owner：哪一種的），兩組。每一組是橫 3 直 2 的點上一筆畫 BOOT_N 步（每一點都至少有兩個鄰居，不走回頭也不會卡住）：從隨便一點開始，每一步往上下左右走一格，
   * 不走出格子、不馬上走回頭（觸控一筆畫的時候往回畫分不出是不是在修正；鍵盤看起來也比較像一組密碼）
   */
  private newBoot(owner: number): void {
    this.bootOwn = owner
    this.bootGen++
    this.bootR = this.bootK = 0
    this.bootLock = -Infinity
    const dx = [-1, 1, 0, 0]
    const dy = [0, 0, -1, 1] // SEQ_KEYS：0 ←、1 →、2 ↑（畫面往上：y 變小）、3 ↓
    for (let r = 0; r < BOOT_ROUNDS; r++) {
      let x = Math.floor(this.rnd() * BOOT_W)
      let y = Math.floor(this.rnd() * BOOT_H)
      this.bootAt[r] = x + BOOT_W * y
      let last = -1
      for (let i = 0; i < BOOT_N; i++) {
        // 能走的方向（不出格子、不走回頭：d ^ 1 是反方向）裡挑一個
        let can = 0
        for (let d = 0; d < 4; d++) {
          const nx = x + dx[d]
          const ny = y + dy[d]
          if (nx >= 0 && ny >= 0 && nx < BOOT_W && ny < BOOT_H && (d ^ 1) !== last) can |= 1 << d
        }
        let pick = Math.floor(this.rnd() * popcount(can))
        let d = 0
        for (; d < 4; d++) if (can & (1 << d) && pick-- === 0) break
        this.boot[r * BOOT_N + i] = d
        x += dx[d]
        y += dy[d]
        last = d
      }
    }
  }

  /**
   * 方向鍵現在拿來輸入哪一種的碼：過載斷電的開機碼（先：整艘跳電，什麼都不能動）、破洞點火的點火碼；都沒有是 -1
   */
  get bootFor(): number {
    if (this.igniting && this.ignBoot) return FAULT.BREACH
    // 過載斷電等破洞修完（一次修一種；破洞斷電了的話點火一起開機）
    return this.sev[FAULT.SHOCK] > 0 && this.sev[FAULT.BREACH] === 0 ? FAULT.SHOCK : -1
  }

  /** 開機碼、點火碼：現在要按的那一個方向鍵（SEQ_KEYS 的第幾個；沒有要輸入是 -1） */
  get bootNext(): number {
    const k = this.bootFor
    return k < 0 || this.bootOwn !== k ? -1 : this.boot[this.bootR * BOOT_N + this.bootK]
  }

  /**
   * 開機碼、點火碼：按了一個方向（鍵盤的方向鍵、觸控一筆畫裡的一步）。照順序的話往下一個，這一組按完換下一組，兩組都按完：
   * 過載斷電的話開機、點火的話換按住發動；按錯這一組從頭來（同一組），一下子不能再按。回傳有沒有用掉（要輸入的時候方向一律用掉）
   */
  bootPress(key: FaultKey, t: number): boolean {
    const k = this.bootFor
    if (k < 0 || key === 'space') return false
    if (this.bootOwn !== k) this.newBoot(k)
    if (t < this.bootLock) return true
    if (key === SEQ_KEYS[this.boot[this.bootR * BOOT_N + this.bootK]]) {
      this.bootK++
      this.feedback(true, t)
      if (this.bootK >= BOOT_N) {
        this.bootK = 0
        this.bootR++
        this.bootT = t
        if (this.bootR >= BOOT_ROUNDS) {
          if (k === FAULT.SHOCK) this.fixed(FAULT.SHOCK, t)
          else {
            // 點火碼輸完了：最後按住發動（點火碼留著給畫面演完最後一組）
            this.ignBoot = false
            this.newSpin()
          }
          return true
        }
      }
    } else this.bootFail(t)
    if (k === FAULT.SHOCK) this.prog[FAULT.SHOCK] = (this.bootR * BOOT_N + this.bootK) / (BOOT_ROUNDS * BOOT_N)
    return true
  }

  /** 開機碼、點火碼：這一組重來（按錯；觸控一筆畫到一半放開了） */
  bootFail(t: number): void {
    const k = this.bootFor
    if (k < 0) return
    this.bootK = 0
    if (k === FAULT.SHOCK) this.prog[FAULT.SHOCK] = this.bootR / BOOT_ROUNDS
    this.feedback(false, t)
    this.bootLock = t + BOOT_LOCK
  }

  /** 空白鍵現在修哪一種（破洞最先：一直在進水；再來冰封、螺旋槳；當機最後：會自己恢復；沒有 = -1） */
  get spaceFor(): number {
    if (this.sev[FAULT.BREACH] > 0) return FAULT.BREACH
    if (this.sev[FAULT.FREEZE] > 0) return FAULT.FREEZE
    if (this.sev[FAULT.PROP] > 0) return FAULT.PROP
    if (this.sev[FAULT.POWER] > 0) return FAULT.POWER
    return -1
  }

  /** 現在要抓時機（游標）的是哪一種：破洞、冰封、當機（輪到試轉：螺旋槳、破洞的點火，沒有的時候是 -1） */
  get qteFor(): number {
    const k = this.spaceFor
    if (k !== this.focus) return -1
    return k === FAULT.PROP || (k === FAULT.BREACH && this.igniting) ? -1 : k
  }

  /** 空白鍵（觸控：按住）現在是按住試轉的哪一種：螺旋槳、破洞的點火（-1 = 不是試轉） */
  get spinFor(): number {
    const k = this.spaceFor
    if (k !== this.focus) return -1
    return k === FAULT.PROP || (k === FAULT.BREACH && this.igniting && !this.ignBoot) ? k : -1
  }

  /** 游標掃一趟幾秒（破洞比較快） */
  get qteT(): number {
    return this.qteFor === FAULT.BREACH ? WELD_T[this.sev[FAULT.BREACH]] : QTE_T
  }

  /** 抓時機的游標在哪裡（0～1，來回掃） */
  qtePos(t: number): number {
    const p = (t / this.qteT) % 2
    return p < 1 ? p : 2 - p
  }

  /** 亮的那一格多寬（照要抓的那種故障的嚴重程度；破洞是每個焊點多寬） */
  get qteW(): number {
    const k = this.qteFor
    return k < 0 ? 0 : k === FAULT.BREACH ? WELD_W[this.sev[k]] : QTE_W[this.sev[k]]
  }

  /** 破洞：游標現在在哪一個還沒焊的焊點上（-1 = 沒有；畫面的提示、RouteBot 用，按下去的判定寬一點：weldNear） */
  weldOn(t: number): number {
    if (this.sev[FAULT.BREACH] === 0) return -1
    const p = this.qtePos(t)
    const hw = WELD_W[this.sev[FAULT.BREACH]] / 2
    for (let i = 0; i < this.weldN; i++) if (!(this.weldHit & (1 << i)) && Math.abs(p - this.weldAt[i]) <= hw) return i
    return -1
  }

  /**
   * 破洞：在 t 按下空白鍵碰到哪一個焊點（-1 = 都沒碰到）。游標從 WELD_LATE 秒前到 WELD_EARLY 秒後走過的那一段
   * 跟焊點有重疊就算（見 WELD_LATE）；碰到好幾個的話，還沒焊的優先，再來離游標現在的位置近的
   */
  private weldNear(t: number): number {
    const T = this.qteT
    const t0 = t - WELD_LATE
    const t1 = t + WELD_EARLY
    const a = this.qtePos(t0)
    const b = this.qtePos(t1)
    let lo = Math.min(a, b)
    let hi = Math.max(a, b)
    // 中間折返了：折返的那一頭也走過（第偶數趟往右走到 1、第奇數趟往左走到 0）
    const k = Math.floor(t1 / T)
    if (k > Math.floor(t0 / T)) {
      if (k % 2 === 1) hi = 1
      else lo = 0
    }
    const hw = WELD_W[this.sev[FAULT.BREACH]] / 2
    const p = this.qtePos(t)
    let best = -1
    let bestKey = Infinity
    for (let i = 0; i < this.weldN; i++) {
      const c = this.weldAt[i]
      if (c + hw < lo || c - hw > hi) continue
      const key = (this.weldHit & (1 << i) ? 2 : 0) + Math.abs(c - p)
      if (key < bestKey) {
        bestKey = key
        best = i
      }
    }
    return best
  }

  /** 試轉（螺旋槳、點火）：現在的轉速（0～1，超過 1 是超轉；沒在按是 0） */
  spinOf(t: number): number {
    if (!this.spinning) return 0
    return (t - this.spinT0) / (this.spinK === FAULT.BREACH ? IGN_T : SPIN_T[this.sev[FAULT.PROP]])
  }

  /** 試轉：綠色那一段多寬（點火比較寬） */
  get spinW(): number {
    return this.spinFor === FAULT.BREACH ? IGN_W : SPIN_W[this.sev[FAULT.PROP]]
  }

  /** 試轉：轉速現在在不在綠色那一段裡（RouteBot、提示用） */
  spinIn(t: number): boolean {
    return this.spinning && Math.abs(this.spinOf(t) - this.spinAt) <= this.spinW / 2
  }

  /** 翻覆：下一下要按哪一邊才算（-1 ←、1 →；交替，同一邊連按不算；還沒按過是 0：哪一邊都可以）。按鍵提示用 */
  get wantLR(): number {
    return -this.lastLR
  }

  /** 纏住：下一下按哪一個最快（1 ↑、-1 ↓；交替算一下、同一個連按只算半下；還沒按過是 0）。按鍵提示用 */
  get wantUD(): number {
    return -this.lastUD
  }

  /** 游標現在在不在亮的那一格裡（破洞：在不在還沒焊的焊點上；RouteBot、畫面的提示、測試用） */
  qteIn(t: number): boolean {
    const k = this.qteFor
    if (k < 0 || t < this.qteLock) return false
    return k === FAULT.BREACH ? this.weldOn(t) >= 0 : Math.abs(this.qtePos(t) - this.qteAt) <= this.qteW / 2
  }

  /** 修好了：清掉、記下什麼時候以後才會再來 */
  private fixed(k: number, t: number): void {
    this.sev[k] = 0
    this.prog[k] = 0
    this.rearm[k] = t + REARM
    this.repaired++
    if (k === FAULT.JAM) this.jamY = 0
    if (k === FAULT.POWER) this.powerLeft = 0
    if (k === this.spinK) this.spinning = false
    if (k === FAULT.BREACH) this.igniting = this.ignBoot = false
    if (k === this.bootOwn) {
      this.bootR = this.bootK = 0
      this.bootOwn = -1
      this.bootT = t
    }
  }

  private feedback(ok: boolean, t: number): void {
    this.fbT = t
    this.fbOk = ok
  }

  /**
   * 按了一個鍵（剛按下去的那一下；按住不放的重複不算）。修故障用掉的話回傳 true：
   * 空白鍵沒用掉的話畫面那一層照常發聲納；方向鍵不管有沒有用掉都照常駕駛。
   * 鍵盤用這個；觸控的手勢（ui/touch-repair.ts）直接叫下面每一種故障自己的動作（rockLR、jerk、nudge、hit），
   * 進度、修好、回饋都是同一套
   */
  press(key: FaultKey, t: number): boolean {
    let used = false
    // 過載斷電、點火：方向鍵只拿來輸入開機碼、點火碼（沒有電：壓艙水、螺旋槳、舵都動不了，翻覆、纏住、舵卡死等有電以後再修）
    if (key !== 'space' && this.bootFor >= 0) return this.bootPress(key, t)
    // 一次修一種（focus）：別的等著，按了不算
    const fk = this.focus
    // 翻覆：← → 交替（同一邊連按不算）
    if (fk === FAULT.FLIP && (key === 'left' || key === 'right')) used = this.rockLR(key === 'left' ? -1 : 1, t)
    // 纏住：↑ ↓ 連按（交替比較快：同一個鍵連按只算一半）
    if (fk === FAULT.TANGLE && (key === 'up' || key === 'down')) used = this.jerk(key === 'up' ? 1 : -1, t)
    // 舵卡死：照順序按（按錯了也不算錯）
    if (fk === FAULT.JAM && key !== 'space' && this.nudge(key, t)) used = true
    // 破洞（焊點）、冰封、系統當機：空白鍵抓時機；螺旋槳：按住試轉（放開在 release）
    if (key === 'space') {
      const k = this.spaceFor
      if (k < 0 || k !== fk) return used
      if (this.spinFor >= 0) return this.spinStart(t)
      // 點火碼還沒輸完：空白鍵沒有用（不算錯，焊好的洞不會燒穿）
      if (k === FAULT.BREACH && this.igniting) return true
      if (t < this.qteLock) return true
      if (k === FAULT.BREACH) this.weldPress(t)
      else if (this.qteIn(t)) this.hit(k, t)
      else {
        // 按錯：冰又結回去一點，一下子不能再按
        this.feedback(false, t)
        if (k === FAULT.FREEZE) this.prog[k] = Math.max(0, this.prog[k] - 0.5 / NEED_ICE[this.sev[k]])
        this.qteLock = t + QTE_LOCK
      }
      return true
    }
    return used
  }

  /** 放開一個鍵（鍵盤的 keyup）：螺旋槳試轉放開空白鍵的那一下。回傳有沒有用掉 */
  release(key: FaultKey, t: number): boolean {
    return key === 'space' ? this.spinEnd(t) : false
  }

  /**
   * 破洞：按了空白鍵（鍵盤）。碰到還沒焊的焊點（weldNear）：焊上這一點（變綠，一直記著），每一點都焊上了就焊好一道。
   * 按在焊好的那一點上：沒事（看得到是綠的，不算錯）。按在沒有焊點的地方：燒穿——水一下子衝進來一點、一下子不能再按，
   * 焊上的、焊好的都不會掉（按錯的懲罰是進水，不是重來）
   */
  private weldPress(t: number): void {
    const i = this.weldNear(t)
    if (i >= 0 && this.weldHit & (1 << i)) return
    if (i >= 0) {
      this.weldHit |= 1 << i
      this.feedback(true, t)
      if (this.weldHit === (1 << this.weldN) - 1) this.pass(t)
      return
    }
    this.feedback(false, t)
    this.qteLock = t + QTE_LOCK
    if (!this.full) this.surge += WELD_SURGE
  }

  /** 破洞（鍵盤）：焊好一道。這一處的道數都焊完了就補好這一處（hit），不然換下一道的焊點 */
  private pass(t: number): void {
    this.passK++
    this.passDone++
    if (this.passK >= this.passN) {
      this.hit(FAULT.BREACH, t)
      return
    }
    this.feedback(true, t)
    this.prog[FAULT.BREACH] = this.passDone / this.passAll
    this.newWeld()
  }

  /** 破洞：正在補的那一處還沒焊的道數佔全部的幾成（觸控一處一次補好：畫到一半的圈照這個算進度） */
  get spotLeft(): number {
    return this.passAll > 0 ? (this.passN - this.passK) / this.passAll : 0
  }

  /** 破洞剛全部焊好、要點火了：還在演焊好的樣子嗎（DONE_SHOW） */
  justWelded(t: number): boolean {
    return this.igniting && t - this.ignT < DONE_SHOW
  }

  /**
   * 破洞：觸控畫圈畫成來回刷，燒穿了：水一下子衝進來一點，一下子不能再按（正在焊的這一處重來：touch-repair.ts；
   * 補好的那幾處不會掉，跟鍵盤一樣）
   */
  burn(t: number): void {
    const s = this.sev[FAULT.BREACH]
    // 剛燒穿過（還鎖著）不再算：觸控來回刷的時候每折返一次都會叫
    if (s === 0 || this.igniting || t < this.qteLock) return
    this.feedback(false, t)
    this.qteLock = t + QTE_LOCK
    if (!this.full) this.surge += WELD_SURGE
  }

  /** 開始試轉（螺旋槳損壞、破洞的點火；鍵盤按下空白鍵、觸控按住）。回傳有沒有用掉 */
  spinStart(t: number): boolean {
    const k = this.spinFor
    if (k < 0) return false
    if (t < this.qteLock || this.spinning) return true
    this.spinning = true
    this.spinK = k
    this.spinT0 = t
    return true
  }

  /**
   * 試轉放開（鍵盤放開空白鍵、觸控手指離開）。轉速在綠色那一段的話：螺旋槳校正一次、點火的話點著了（破洞修好）；
   * 不然失敗。回傳有沒有用掉
   */
  spinEnd(t: number): boolean {
    if (!this.spinning) return false
    const g = this.spinOf(t)
    const w = this.spinW
    this.spinning = false
    const k = this.spinK
    const s = this.sev[k]
    if (s === 0) return true
    if (Math.abs(g - this.spinAt) > w / 2) {
      this.spinFail(t)
      return true
    }
    this.feedback(true, t)
    if (k === FAULT.BREACH) {
      this.fixed(k, t)
      // 點火是整艘重新開機：過載斷電、當機一起好了（電壓不放掉：World 照 shockKeep 留著慢慢退）
      if (this.sev[FAULT.SHOCK] > 0) {
        this.shockKeep = true
        this.fixed(FAULT.SHOCK, t)
      }
      this.clearPower()
      return true
    }
    this.prog[FAULT.PROP] += 1 / NEED_PROP[s]
    if (this.prog[FAULT.PROP] >= 1 - 1e-9) this.fixed(FAULT.PROP, t)
    else this.newSpin()
    return true
  }

  /** 螺旋槳試轉：不算數地停下來（視窗失去焦點、選單打開、手指被取消：不是玩家放開的，不算失敗） */
  spinStop(): void {
    this.spinning = false
  }

  /** 試轉失敗（太早、太晚放開、超轉）：螺旋槳退半次（點火只是嗆到，不退），一下子不能再按 */
  private spinFail(t: number): void {
    this.spinning = false
    this.feedback(false, t)
    if (this.spinK === FAULT.PROP) this.prog[FAULT.PROP] = Math.max(0, this.prog[FAULT.PROP] - 0.5 / NEED_PROP[this.sev[FAULT.PROP]])
    this.qteLock = t + QTE_LOCK
  }

  /**
   * 翻覆：往 d 那邊搖一下（-1 左、1 右；鍵盤的 ← →、觸控把搖桿左右甩）。要交替才算（同一邊連按不算），
   * 翹到底了才搖得動。回傳有沒有用掉
   */
  rockLR(d: number, t: number): boolean {
    if (this.sev[FAULT.FLIP] === 0 || this.flipE <= 0.8) return false
    if (d !== this.lastLR) {
      this.prog[FAULT.FLIP] += 1 / NEED_FLIP[this.sev[FAULT.FLIP]]
      // 一團水從低的那頭抽回高的那頭：重心移回來一點（翹的角度放低一點，step()），水衝過去的那一下把船往平的方向推
      this.kick -= FLIP_KICK * this.flipDir
      this.feedback(true, t)
      if (this.prog[FAULT.FLIP] >= 1 - 1e-9) this.fixed(FAULT.FLIP, t)
    }
    this.lastLR = d
    return true
  }

  /**
   * 纏住：螺旋槳往 d 抖一下（1 正轉、-1 反轉；鍵盤的 ↑ ↓、觸控在畫面上來回刷一下）。
   * 一正一反交替算一下，同一個方向連著只算半下。回傳有沒有用掉
   */
  jerk(d: number, t: number): boolean {
    if (this.sev[FAULT.TANGLE] === 0) return false
    this.prog[FAULT.TANGLE] += (d !== this.lastUD ? 1 : 0.5) / NEED_TANGLE[this.sev[FAULT.TANGLE]]
    this.lastUD = d
    this.feedback(true, t)
    if (this.prog[FAULT.TANGLE] >= 1 - 1e-9) this.fixed(FAULT.TANGLE, t)
    return true
  }

  /**
   * 舵卡死：往 key 那邊扳一下（鍵盤的方向鍵、觸控往那個方向滑一下）。照順序的話往下一個，錯了從頭來；
   * lenient = true（別的故障正在用這個鍵）的時候錯了不算。回傳有沒有用掉
   */
  nudge(key: FaultKey, t: number, lenient = false): boolean {
    if (this.sev[FAULT.JAM] === 0 || key === 'space') return false
    if (key === SEQ_KEYS[this.seq[this.seqK]]) {
      this.seqK++
      this.prog[FAULT.JAM] = this.seqK / this.seqN
      this.feedback(true, t)
      if (this.seqK >= this.seqN) this.fixed(FAULT.JAM, t)
    } else if (!lenient) {
      this.seqK = 0
      this.prog[FAULT.JAM] = 0
      this.feedback(false, t)
    }
    return true
  }

  /**
   * 破洞、冰封、系統當機：成功修了一下（鍵盤：抓時機抓準了；觸控：冰殼連點裂開一塊、補好一處、按住重新開機充滿一次）。
   * 冰封的進度加一格（NEED_ICE）；破洞補好一處（都補好了就修好，斷電了的話還要點火）；當機剩下的時間少 POWER_HIT
   */
  hit(k: number, t: number): void {
    if (this.sev[k] === 0 || (k !== FAULT.BREACH && k !== FAULT.FREEZE && k !== FAULT.POWER)) return
    if (k === FAULT.BREACH && this.igniting) return
    this.feedback(true, t)
    if (k === FAULT.BREACH) {
      // 觸控一處一次補好：這一處沒焊的道數一起算完
      this.passDone += this.passN - this.passK
      this.spotK++
      this.passK = 0
      this.passN = CRACK_PASS
      this.prog[k] = this.spotK >= SPOTS ? 1 : this.passDone / this.passAll
      if (this.spotK >= SPOTS) {
        if (!this.dark) {
          this.fixed(k, t)
          return
        }
        // 斷電了：先輸入點火碼、再按住發動（過載斷電還在的話先開機，點火碼等開完機再排）
        this.igniting = this.ignBoot = true
        this.ignT = t
        if (this.bootFor === FAULT.BREACH) this.newBoot(FAULT.BREACH)
        return
      }
    } else if (k === FAULT.FREEZE) {
      this.prog[k] += 1 / NEED_ICE[this.sev[k]]
      if (this.prog[k] >= 1 - 1e-9) this.fixed(k, t)
    } else {
      this.powerLeft *= 1 - POWER_HIT
      this.prog[k] = 1 - this.powerLeft / POWER_T[this.sev[k]]
      if (this.powerLeft < 0.6) this.fixed(k, t)
    }
    if (this.sev[k] > 0) {
      if (k === FAULT.BREACH) this.newWeld()
      else this.newWindow()
    }
  }

  /**
   * 每一步：翻轉的動畫、進度退回去、惡化（纏住還全速硬推、舵卡死拖太久）、系統當機自己恢復。
   * throttle：現在的油門（-1～1）
   */
  step(dt: number, t: number, throttle: number): void {
    for (let k = 0; k < NFAULT; k++) if (this.sev[k] > 0) this.age[k] += dt
    // 翹起來、放回來（扶正的時候每按一下搖一下：rock，翹的角度放低一點；修好才整個放平）
    const fl = this.sev[FAULT.FLIP] > 0
    const want = fl ? 1 : 0
    const r = dt / FLIP_T
    this.flipE = this.flipE < want ? Math.min(want, this.flipE + r) : Math.max(want, this.flipE - r)
    this.flipE0 = this.flipE
    if (fl && this.flipE > 0.8) this.prog[FAULT.FLIP] = Math.max(0, this.prog[FAULT.FLIP] - DECAY * dt)
    if (fl) {
      const a = FLIP_ANG[this.sev[FAULT.FLIP]] * this.flipDir * (1 - FLIP_DOWN * this.prog[FAULT.FLIP])
      this.flipA += (a - this.flipA) * Math.min(1, dt * 6)
    }
    if (this.sev[FAULT.TANGLE] > 0) {
      this.prog[FAULT.TANGLE] = Math.max(0, this.prog[FAULT.TANGLE] - DECAY * 0.5 * dt)
      this.strain = Math.abs(throttle) > 0.75 ? this.strain + dt : Math.max(0, this.strain - dt * 0.5)
      if (this.strain > TANGLE_WORSEN && this.sev[FAULT.TANGLE] < 3) this.worsen(FAULT.TANGLE, this.sev[FAULT.TANGLE] + 1)
    }
    if (this.sev[FAULT.JAM] > 0 && this.age[FAULT.JAM] > JAM_WORSEN && this.sev[FAULT.JAM] < 3) this.worsen(FAULT.JAM, this.sev[FAULT.JAM] + 1)
    // 開完機還在點火：點火碼重排（剛剛那幾組是開機碼）
    const bk = this.bootFor
    if (bk >= 0 && bk !== this.bootOwn) this.newBoot(bk)
    // 試轉：按著不放超轉了算失敗；輪不到它了（破洞、冰封插進來）就放掉
    if (this.spinning) {
      if (this.spinFor !== this.spinK) this.spinning = false
      else if (this.spinOf(t) > 1 + SPIN_OVER) this.spinFail(t)
    }
    if (this.sev[FAULT.POWER] > 0) {
      this.powerLeft -= dt
      this.prog[FAULT.POWER] = Math.max(this.prog[FAULT.POWER], 1 - this.powerLeft / POWER_T[this.sev[FAULT.POWER]])
      if (this.powerLeft <= 0) this.fixed(FAULT.POWER, t)
    }
  }

  /** flipE 是不是被外面直接改了（除錯：?fault=flip、console、pnpm frame 的 FLIPE） */
  get flipEdited(): boolean {
    return this.flipE !== this.flipE0
  }

  /** World 照改過的 flipE 把船身擺好了 */
  flipSeen(): void {
    this.flipE0 = this.flipE
  }

  /** 推力剩幾成（翻覆、纏住、冰封、過載斷電；系統當機是一陣一陣的，另外在 World 算） */
  get thrustK(): number {
    let k = TANGLE_K[this.sev[FAULT.TANGLE]]
    if (this.sev[FAULT.FLIP] > 0) k *= FLIP_K
    k *= PROP_K[this.sev[FAULT.PROP]]
    if (this.sev[FAULT.FREEZE] > 0 || this.sev[FAULT.SHOCK] > 0) k = 0
    return k
  }
}
