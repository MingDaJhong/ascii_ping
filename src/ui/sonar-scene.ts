/**
 * 潛水艇聲納的畫面：整個畫面都給 ASCII 畫面，上面疊三小塊儀表：
 *   左上  選單鈕（≡）、船況（深度、馬達；關卡多船殼、船底、打撈，有事才出現。船溫、電壓標在船的兩邊：heat-mark.ts、volt-mark.ts）
 *   中間  終點的據點（關卡）：方向、照路線還有多遠，底下一條細細的進度（刻度是沿路的信標，記過的亮起來）
 *   右上  小地圖（小聲納螢幕 scope.ts）：點了（鍵盤 Tab）打開全螢幕的海圖（chart-view.ts）
 * 以前下面有一整排控制列、上面三大塊儀表（航速、駕駛、聲納的模式、第幾個 ping、波前到多遠…），太雜：眼睛一直被字拉走，
 * 畫面也被吃掉一截。不常用的（重來、換地形、選關、聲音）收進選單（打開的時候暫停，畫面中間），調好一次就很少再動的
 * （畫質、密度、顏色、光暈、CRT、全螢幕）再收進選單裡的「進階設定」。
 *
 * 三種模式（選單的「選關」，level-pick.ts）：
 *   自由探索  一直往右的峽谷，放著不管會自動駕駛
 *   新手關    （第一次打開就是這個，之後開上次玩的那一種）短的關卡，固定一個地形，邊開邊教（core/level/coach.ts）
 *   關卡      core/level/：照種子產生的洞穴，從起點開到海底據點。沿路的信標開進去就記住進度（platform/save.ts），
 *             重新整理、手機把網頁收掉以後從那裡接著開；切到別的分頁會先暫停。路上有熱泉、火山、冰層、混濁的水；
 *             上面中間多一行據點（方向、還有多遠、進度）。危險不寫警告：看畫面、船旁邊的圖標。R 重來、N 換一個地形。
 *             出故障（core/fault.ts）的時候船上壞掉的地方閃 /!\（marks.ts）、船的正上方出現按鍵提示（keys.ts），
 *             方向鍵、空白鍵剛按下去的那一下拿去修（World.press）。
 *             有的關卡有「異文」（core/level/yiwen.ts）：被牠抓著的時候空白鍵、L 拿去跟牠說話（talk-scene.ts）
 *
 *   鍵盤  空白鍵 發聲納（ping）、WASD 或方向鍵 駕駛（自由探索放開 8 秒回到自動駕駛）、P 自動聲納 開／關、L 探照燈 開／關、
 *         M 聲音 開／關（預設關，platform/audio.ts）、Tab 海圖、Esc 選單、H 說明（manual.ts：地形、修船，電腦和手機各一份）、
 *         Q 畫質（原本／精緻模式的幾種字，core/hifi.ts）、B 密度（格子多密）、C G V 畫面設定（顏色、光暈、CRT）；
 *         這五個選單的「進階設定」裡也都有按鈕（手機沒有鍵盤，靠它換；CRT 手機沒有）
 *   觸控  左手搖桿、右手 PING／燈／自動（touch-ui.ts），左上的 ≡ 選單、右上的小地圖
 *
 * 畫質、密度跟 ../ascii_baseball 一樣：
 *   畫質  原本 = 16 個亮度字 + 描邊的字（core/classic.ts）；其他是精緻模式（core/hifi.ts，要 WebGL）：
 *         ASCII 70 階、雙色字（字＋背景色）、擴充字元、點字、方塊，每格 2 × 4 個取樣點挑形狀最像的字。預設 ASCII 70 階（沒有 WebGL 就是原本的）
 *   密度  格子的欄數、列數乘 1、1.5、2、2.5 倍：看到的範圍一樣，字變小、取樣點變小，
 *         所以波前、岩壁的輪廓變細，潛水艇的污漬、鉚釘畫得出來（core/render.ts、core/sub.ts 照取樣點大小決定畫多細）。
 *         預設 2.5×；沒有 WebGL（Canvas 2D 一格一格畫，格子多會很卡）預設 1×
 *
 * 精緻模式能用 GPU 的話整個在 GPU 上算（platform/gpu/：光、回波、波前、潛水艇、海雪、挑字、光暈都是 shader），
 * CPU 只走世界、傳幾 KB 的資料；不能用（沒有 EXT_color_buffer_float、?gpu=0）就用 CPU 版（core/render.ts + core/hifi.ts）
 * 算好再上傳。原本的畫質一律是 CPU 版。
 *
 * 網址參數（除錯、截圖用；有這些參數就不看記住的畫質、密度、聲音、模式，沒寫 ?level 就是自由探索，見 TEST_PARAMS）：?hi=ascii 畫質（orig ascii duo ext braille octant；duo 是雙色字）、?dens=2 密度、?cols=100 最多幾欄、
 * ?seed=3 地形、?x=500 從哪裡出發、?t=12 先跑幾秒、?pause 暫停、?noping 不自動發聲納、?dark 關探照燈、?debug 顯示每格花多久、
 * ?gpu=0 精緻模式也用 CPU 算（比對、找問題用）。?debug 的時候按 K 把這一格 GPU、CPU 挑的字比一次（結果在畫面左下、console）。
 * ?help 一打開就是說明、?sounds 一排按鈕試聽每一種聲音。關卡：?train 新手關、?level 隨機抽一個地形、?level=7 地形 7、?at=400 直接放到路線上 400 公尺的地方、?bot 照路線自動開（看開不開得到終點）、
 * &save 有這些參數的時候也存進度（?level=3&at=900&save 開進信標，再開 ?level=3 看它接不接得起來）、
 * ?level=3&eyes=1 直接放到第 1 隻千眼的地盤前面（有兩、三隻的話 eyes=2、3 是第二、三隻；core/level/eyes.ts），&bites=2 牠已經咬過兩口，
 * ?level=3&yiwen=1 直接放到異文的大廳前面（這一關沒有的話不動）；yiwen=2 話說完了、3 三件遺物都帶在船上、4 都還牠了等著開砲、5 洞打開了，
 * ?level=2&lord=1 井主：還沒放進關卡，網址寫了才有，直接放到牠的井口（2、6、7、8、13、22、27、32 關有合適的井，別的關卡不動）；lord=2 牠已經在旁邊、3 快瘋了、4 直接解夢、5 帶著千眼的小孩遇到牠，送你一程、6 撞過牠兩次了、
 *   從夢的最後開始：7 沒解開，夢沒有醒（&curse=20 改成出井以後幾秒；13 是同一件事，可是船就在井的出口前面）、8 沒解開，船被拍碎（都還有兩秒，不要按）、9 解開了，放你走，
 *   ?level=22&lord=10 千眼的育嬰房的洞口（core/level/gem.ts；7、13、22、53、77、86 關才有，自動聲納先關掉）、11 帶著小孩在井口、
 *   12 帶著小孩遇到井主，媽媽正衝過來把牠趕走（core/level/feud.ts），
 * ?beast=1（1～4，&skin=1～5）海怪的造型預覽（試作，core/beast.ts；只有 CPU 版畫得出來），
 * ?talk 跟異文對話的練習場（自由探索的峽谷裡只有對話，說完了再來一輪；core/talk.ts 的 Solo），
 * ?fault=tangle,breach,ice=0.6（&sev=3）直接讓它故障（heat：過熱停機，看重新啟動以後的引擎餘熱；maul：被怪物打壞，焊完還要轉緊水密門，maul=2 直接從轉手輪開始）。?lite=1 簡化的地形（手機預設開；?lite=0 關）
 */
import { Classic } from '../core/classic'
import { EDGE_GLYPHS } from '../core/edge'
import { CHARS, Grid, MAT } from '../core/grid'
import { GLYPHS as HI_GLYPHS, HiFrame, HiStyle, PRESETS, presetByKey, type HiKey } from '../core/hifi'
import { Renderer } from '../core/render'
import { echoNotes, SPEED } from '../core/sonar'
import { World } from '../core/world'
import { FAULT, type FaultKey } from '../core/fault'
import { RouteBot } from '../core/level/level'
import { BODY_MID, LAYER_H, LEVEL_1, planLevel, TRAIN_SEED, TRAINING } from '../core/level/plan'
import { TIP } from '../core/level/coach'
import { CURSE_T } from '../core/level/curse'
import { BITES, EYE } from '../core/level/eyes'
import { GEM } from '../core/level/gem'
import { ACT, LORD, WINE_ON } from '../core/level/lord'
import { REL, YW } from '../core/level/yiwen'
import { Chart } from '../core/chart'
import { MID_U, MID_V } from '../core/camera'
import { HOME_MID } from '../core/level/home'
import { toWorld } from '../core/sub'
import { Solo } from '../core/talk'
import { Sound } from '../platform/audio'
import { getGpu, prepareGpu } from '../platform/gpu/renderer'
import { glyphCovers } from '../platform/hifi-atlas'
import { canFullscreen, isFullscreen, isHandheld, isStandalone, onFullscreen, toggleFullscreen } from '../platform/immersive'
import { bindTap, inputMode, onInputMode } from '../platform/input'
import { resume, snapshot } from '../core/level/progress'
import { dropSave, loadSave, putSave } from '../platform/save'
import { keepLevel, reloadFresh, takeLevel, updateReady } from '../platform/update'
import { bestOf, saveResult } from '../platform/records'
import { crtAllowed, cycleLook, display, LOOK_NAME, LOOKS, MODES, type Mode, onDisplay, prefs, savePrefs, toggleCrt, toggleGlow, type Prefs } from '../platform/settings'
import { farmInfo, farmTerrain } from '../platform/terrain-farm'
import { getWebGL } from '../platform/webgl'
import { ChartView, type ChartInfo } from './chart-view'
import { KeyPrompt } from './keys'
import { WheelDial } from './wheel-dial'
import { DREAM_OVER, DreamDial } from './dream-dial'
import { GesturePrompt } from './gesture-prompt'
import { browserOf, HomeGuide } from './home-guide'
import { COACH_KEYS, COACH_TOUCH, CURSE_LINE, DODGE_LINE, DREAM_LINE, eyesLine, FREE_LINE, GEM_LINE, LACK_LINE, packLine, PASS_LINE, POUR_KEYS, POUR_TOUCH, RAM_LINE, SEEK_KEYS, SEEK_TOUCH, STAY, TAIL_WAIT, tailLine, TOW_LINE, WINE_LINE } from './coach-text'
import { LevelPick, MODE_NAME } from './level-pick'
import { LootMark } from './loot-mark'
import { SwitchMark } from './switch-mark'
import { Manual } from './manual'
import { ResultCard } from './result-card'
import { FlowMark } from './flow-mark'
import { SinkMark } from './sink-mark'
import { VoltMark } from './volt-mark'
import { HeatMark } from './heat-mark'
import { EarMark } from './ear-mark'
import { HullMark } from './hull-mark'
import { FaultMarks } from './marks'
import { Scope } from './scope'
import { h, setText, Stage } from './stage'
import { TalkScene } from './talk-scene'
import { TouchControls } from './touch-ui'
import { WorldSound } from './world-sound'
import { LordMark, MadView } from './lord-mark'
import { RelicRow, YiwenMark } from './yiwen-mark'

/** 材質的名字（除錯用） */
const MAT_NAME: string[] = []
for (const [k, v] of Object.entries(MAT)) MAT_NAME[v] = k
const GLYPHS = CHARS + "()/\\_|'`,<>o.·" + EDGE_GLYPHS
/** 密度：格子的欄數、列數乘幾倍（字跟著變小） */
const DENSITIES = [1, 1.5, 2, 2.5]
/** 開場說明（手機、還沒加到主畫面）：要去哪裡，再加一行加到主畫面 */
const INTRO_HOME = '開到海底據點\n加到主畫面就能全螢幕：步驟在選單 ≡ 裡'
type Quality = 'orig' | HiKey
const QUALITIES: Quality[] = ['orig', ...PRESETS.map((p) => p.key)]
/** 畫面上的深度 = 這個減掉世界座標的 y（地形在 y = 0 附近上下起伏）。層數多的關卡往上蓋（plan.ts），最上面那一層也在水面下這麼深 */
const DEPTH0 = 420
const depth0 = (w: World): number => DEPTH0 + LAYER_H * Math.max(0, (w.level?.def.layers ?? 0) - 4)
/**
 * 儀表的文字多久更新一次（毫秒）：大約一秒 12 次，數字看起來一樣是即時的。
 * 船上的圖標、搶修提示（跟著船動的）照樣每一格更新
 */
const HUD_MS = 80
/** WASD 也可以開船：左手開船，右手空出來按 P、L（使用者要的）。跟方向鍵一樣，修船、捲說明、移海圖都通 */
const WASD: Readonly<Record<string, string>> = { w: 'up', a: 'left', s: 'down', d: 'right' }
const STEER: Record<string, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] }
/** 據點在哪個方向（右邊開始逆時針，每 45° 一個） */
const ARROWS = ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘']
/** 鍵盤的按鍵說明（選單裡；一開始的幾秒只提示「Esc 看按鍵」） */
const KEY_HELP = '空白鍵 聲納　WASD／方向鍵 駕駛　P 自動聲納　L 探照燈　M 聲音　Tab 海圖　H 說明　Esc 選單'
const HINT = 'Esc 看按鍵'
/** 開場說明寫幾秒（世界時間）、開了幾公尺就收起來 */
const INTRO_T = 5
const INTRO_R = 20
/** 這一關有兩、三隻千眼的話多一行：寫久一點，也不會一開船就收起來（要讀得完；從半路開始的不寫） */
const PACK_T = 8
/** 井主的教學、解完夢的那一句各寫幾秒 */
const MIND_T = 11
const RAM_T = 7
const TOLD_T = 5
const PACK_R = 200
/** 怎麼躲千眼的那一句寫幾秒（世界時間） */
const MEET_T = 9
/** 項鍊缺的眼睛是什麼的那一句寫幾秒 */
const GEM_T = 9
/** 小眼睛跟丟了、牠游回去離船這麼遠（公尺）：可以走了，不用再講 */
const FREE_R = 40
/** 怎麼幫異文找東西的那幾句最多寫幾秒（撿到第一件就收起來） */
const SEEK_T = 16
/** 千眼離船幾公尺以內聽得到牠的脈動 */
const BEAT_R = 90
/** 小孩不見的媽媽叫的時候，再遠都當成離這麼遠（公尺） */
const WAIL_R = 190
/**
 * 除錯、截圖用的網址參數：有其中一個的話不看、也不改記住的設定（畫質、密度、聲音、模式），
 * 不然同一個網址在不同的人、不同的時候打開會不一樣，沒辦法比
 */
const TEST_PARAMS = ['lord', 'seed', 'x', 't', 'at', 'eyes', 'bites', 'bot', 'fault', 'sev', 'yaw', 'pause', 'noping', 'dark', 'debug', 'gpu', 'cols', 'hi', 'dens', 'lite', 'beast', 'skin', 'talk', 'yiwen']
/** ?talk 從哪裡開始（公尺，種子 1）：前面是峽谷最寬的一段，船和異文四周都是空的 */
const TALK_X = 738
/** 閘門鎖好以後幾秒才出現結算的卡片 */
const CARD_WAIT = 0.9
/** 過關以後幾秒才可以按鍵跳過進港 */
const SKIP_WAIT = 1.2
/** 會丟掉這一關進度的事：重來、換地形、換模式、重新整理 */
type Drop = 'restart' | 'new' | 'reload' | Mode
/**
 * 關卡開超過幾秒，丟掉進度要再按一次確定（R、N 就在鍵盤上，選單的按鈕也很近，誤按一下十幾分鐘就沒了；
 * 剛開始的時候常常一直換地形挑，不用問）；幾毫秒內再按才算
 */
const CONFIRM_T = 60
const CONFIRM_MS = 3000
const AGAIN = '再按一次確定'
/** 會丟掉什麼：整關重來的、只回到上一座信標的（重新整理、換去別的模式：存過的還在） */
const LOSE_ALL = '這一關的進度會不見'
const LOSE_PART = '會回到上一座信標'
/** 關卡開超過幾秒就算玩到一半：有新版本先不換（platform/update.ts） */
const BUSY_T = 5
/** 一開始的提示顯示幾秒 */
const HINT_T = 5
/** 儀表的船殼量表多長（格） */
const DENT_N = 8
/**
 * 分段載入：每一格最多花幾毫秒（剩下的時間給瀏覽器畫進度條、收手指）。地形一塊在桌機上要算 60～130 毫秒，
 * 手機慢好幾倍：一次全部算完會整個卡住好幾秒（看起來像當掉），所以一格算一點（一塊算到一半會記著，下一格接著算）
 */
const LOAD_BUDGET = 14
/** 載入的進度條多長（格）、每一格的字串先排好 */
const LOAD_N = 24
const LOAD_BAR: string[] = []
for (let k = 0; k <= LOAD_N; k++) LOAD_BAR.push(`[${'█'.repeat(k)}${'·'.repeat(LOAD_N - k)}]`)
/** 第一次載入各段佔進度條的多少：量字型、編 GPU 的 shader、建挑字的表、算地形；之後換地形、重來只要算地形 */
const LOAD_W_FIRST = [0.08, 0.37, 0.05, 0.5]
const LOAD_W_AGAIN = [0, 0, 0, 1]
const LOAD_WHAT = ['量字型', '準備 GPU', '準備字', '算地形']
/**
 * 馬達表：中間是停，往右是往前（最右邊是全速）、往左是倒車，一邊 MOTOR_N 格。先排好每一種（MOTOR[k + MOTOR_N]，k = -N～N）
 */
const MOTOR_N = 5
const MOTOR: string[] = []
for (let k = -MOTOR_N; k <= MOTOR_N; k++) {
  const r = Math.max(0, -k)
  const f = Math.max(0, k)
  MOTOR.push('·'.repeat(MOTOR_N - r) + '█'.repeat(r) + '│' + '█'.repeat(f) + '·'.repeat(MOTOR_N - f))
}
/** 量表：████····（船殼） */
const meter = (p: number, n = DENT_N): string => {
  const k = Math.max(0, Math.min(n, Math.round(p * n)))
  return '█'.repeat(k) + '·'.repeat(n - k)
}

/**
 * 隨機的地形種子（1～99999）：每一局的地形不一樣。地形本身還是照種子決定性地產生（同一個種子每次都一樣），
 * 只有「這一局玩哪一個」是隨機的，所以放在畫面這一層（core 不用 Math.random）
 */
function randomSeed(): number {
  return 1 + Math.floor(Math.random() * 99999)
}

/** 左上船況的一行 */
const row = (label: string, v: HTMLElement): HTMLElement => h('div', { class: 'gauge' }, h('span', { class: 'k' }, label), v)

export class SonarScene {
  readonly root: HTMLElement
  private maxCols = 220
  /** DENSITIES 的第幾個：預設 2.5×（沒有 WebGL 的話建構的時候改成 1×） */
  private density = DENSITIES.indexOf(2.5)
  private stage = new Stage(GLYPHS, () => {
    const d = DENSITIES[this.density]
    return { maxCols: Math.round(this.maxCols * d), maxRows: Math.round(90 * d), minCell: 5 / d }
  }, { ramp: CHARS })
  /** 預設 ASCII 70 階（沒有 WebGL 的話建構的時候改成原本的） */
  private quality: Quality = 'ascii'
  /** 精緻模式可以用 GPU 算（?gpu=0 關掉） */
  private gpuOn = true
  /** 上一格是哪一種算的（儀表用） */
  private path: 'GPU' | 'CPU' = 'CPU'
  private mps = 1
  private cmp: string | null = null
  private styles = new Map<HiKey, HiStyle>()
  private classic: Classic | null = null
  private world: World
  /** 自由探索的地形、出發點（?seed、?x） */
  private seed = 1
  private startX = 0
  /** 現在玩哪一種（新手關、正式關卡、自由探索） */
  private mode: Mode = 'free'
  /** 正式關卡的地形（換去別的模式再回來是同一個）：一開始隨機抽一個，每一局的地形才不一樣 */
  private lastLevel = randomSeed()
  /** ?bot：照路線開的自動駕駛 */
  private botOn = false
  /** 簡化的地形（手機預設開；?lite=0 關、?lite=1 開）：一塊地形少算四成的點、快三成左右（見 Terrain 的 coarse） */
  private lite = false
  private bot: RouteBot | null = null
  /** 路線上走到哪裡了（公尺） */
  private prog = 0
  private renderer = new Renderer()
  // 畫好的格子兩個輪流用：WebGL 看「是不是同一個」決定要不要重傳，同一個就不傳了
  private grids: (Grid | null)[] = [null, null]
  private frames: (HiFrame | null)[] = [null, null]
  private turn = 0
  private last: number | null = null
  private playing = true
  /** 要不要看、要不要改記住的設定（網址有 TEST_PARAMS 的話不要） */
  private remember = true
  /** 要不要存這一關的進度（?save：除錯的網址也存） */
  private saving = true
  /** 這一局存到第幾座信標了、是不是從信標接著開的 */
  private savedMark = -1
  private resumed = false
  /** 按了一次、等著再按一次確定的事（sure()）；等到什麼時候（performance.now()） */
  private armed: Drop | null = null
  private armedUntil = 0
  /** 成績的卡片出現過的那一局 */
  private carded: World | null = null
  /** 按了鍵、點了畫面：不等閘門關好，結算的卡片馬上出現 */
  private skipDock = false
  /** 開始玩的時候世界時間是幾秒（?t= 先跑的那一段不算玩過） */
  private fromT = 0
  private held = new Set<string>()
  private sound = new Sound()
  /** 關卡裡的聲音什麼時候響：火山、撞擊、壞了、修好了…（world-sound.ts） */
  private noises = new WorldSound(this.sound)
  /** 聲音處理到第幾個 ping 了（新的 ping 響一聲、排好它的回波） */
  private heard = 0
  /** 等著響的回波（at = 世界時間） */
  private notes: { at: number; gain: number; r: number }[] = []
  private scope = new Scope()
  private debug: boolean
  private ms = 0
  private msRender = 0
  private msPaint = 0
  private msStep = 0
  /**
   * 實際的每秒格數、最近兩秒最慢的一格（毫秒）：手機上卡不卡看這兩個（上面那些只量 JavaScript 花的時間，
   * GPU 畫不完、瀏覽器在忙別的看不出來）
   */
  private fps = 60
  private worst = 0
  private worstNow = 0
  private worstT = 0
  private prevNow: number | null = null
  /** 儀表的文字上一次更新的時間（performance.now()；見 HUD_MS） */
  private hudAt = -Infinity
  // 左上的船況：深度；關卡多船殼；自由探索的自動駕駛
  private depth = h('span', { class: 'v' })
  private helm = h('span', { class: 'v' }, '自動')
  private helmRow = row('駕駛', this.helm)
  /** 船殼溫度（關卡：火山會讓船過熱停機）；自由探索的時候整行藏起來 */
  private hull = h('span', { class: 'v' })
  private belly = h('span', { class: 'v' })
  private hullRow = row('船殼', this.hull)
  private bellyRow = row('船底', this.belly)
  /** 馬達（推進器現在出多少力，倒車在左、往前在右；不是航速：有海流的時候船速跟馬達不一樣，海流看船下面的圖標） */
  private motor = h('span', { class: 'v' })
  private hint = h('div', { class: 'hint' })
  // 上面中間的據點（關卡）：方向、還有多遠，底下一條進度（一座信標一個刻度）
  private goalArrow = h('span', { class: 'arrow' })
  private lying = false
  private goalLeft = h('span', { class: 'gv' })
  private goalFill = h('i', {})
  private goalBar = h('div', { class: 'gbar' }, this.goalFill)
  /** 進度條上的刻度（沿路的信標在幾成的地方）、亮到第幾個 */
  private ticks: HTMLElement[] = []
  private ticksOn = -1
  /** 進度條現在畫到幾 %（沒變就不動 DOM） */
  private goalPct = -1
  private goalEl = h('div', { class: 'beacon' },
    h('div', { class: 'gl' }, this.goalArrow, h('span', { class: 'gk' }, '據點'), this.goalLeft), this.goalBar)
  /** 右上的小地圖（小聲納螢幕）：點了打開海圖；右下角一個小小的「放大」記號：看得出點得開，不用寫字 */
  private mapBtn = h('div', { class: 'minimap', role: 'button', 'aria-label': '打開海圖', title: '海圖（Tab）' }, this.scope.el,
    h('span', { class: 'cap', 'aria-hidden': 'true' }, '⤢'))
  /** 海圖：整關聲納掃過的岩壁、走過的路（core/chart.ts），全螢幕的畫在 chart-view.ts */
  private chart = new Chart()
  private chartView = new ChartView(this.chart, () => this.toggleChart(false))
  // 選單（左上的 ≡、鍵盤 Esc；打開的時候暫停）
  private menuBtn = h('button', { class: 'menu-btn', 'aria-label': '選單' }, '≡')
  private menuSub = h('div', { class: 'msub' })
  private menuKeys = h('div', { class: 'mkeys' })
  private resumeBtn = h('button', { class: 'mbtn main' }, '繼續')
  private restartBtn = h('button', { class: 'mbtn' }, '重來')
  private newBtn = h('button', { class: 'mbtn' }, '換地形')
  private pickBtn = h('button', { class: 'mbtn' }, '選關')
  private helpBtn = h('button', { class: 'mbtn' }, '說明：地形、修船')
  private soundBtn = h('button', { class: 'mbtn' })
  /**
   * 畫質（鍵盤 Q）：跟密度一樣按了選單不關，後面的畫面馬上換，看得到差多少。
   * 手機沒有鍵盤，只能靠這顆換；沒有 WebGL 的只有原本的畫質，沒有這顆
   */
  private qualBtn = h('button', { class: 'mbtn' })
  /** 密度（格子多密；鍵盤 B）：按了選單不關，後面的畫面馬上換，看得到差多少 */
  private densBtn = h('button', { class: 'mbtn' })
  /**
   * 顏色（鍵盤 C：彩色、灰階、單色輪流）、光暈（鍵盤 G）：一樣按了選單不關，後面的畫面馬上看得到。
   * 以前只有鍵盤切得到，手機沒有辦法換；哪一種裝置、有沒有 WebGL 都能用，所以每一台都有這兩顆
   */
  private lookBtn = h('button', { class: 'mbtn' })
  private glowBtn = h('button', { class: 'mbtn' })
  /** CRT 濾鏡（鍵盤 V）：一樣按了選單不關，後面的畫面馬上看得到。手機、平板、沒有 WebGL 的沒有這顆（settings.ts） */
  private crtBtn = h('button', { class: 'mbtn' })
  /** 重新整理（拿最新版本；加到主畫面的網頁 App 沒有瀏覽器的重新整理鈕） */
  private reloadBtn = h('button', { class: 'mbtn' }, '重新整理')
  private fullBtn = h('button', { class: 'mbtn' })
  /**
   * 加到主畫面的說明（手機、平板，還不是從主畫面打開的才有）：按了選單的框裡換成步驟（home-guide.ts）。
   * 開場的提示叫人來選單裡找這顆，所以不收進進階設定
   */
  private homeBtn = h('button', { class: 'mbtn' }, '加到主畫面（全螢幕）')
  /**
   * 進階設定：按了往下展開、再按收起來，每次打開選單都是收著的。以前全部攤在選單裡，十二顆太多了：
   * 外面只留玩的時候會按的，調好一次就很少再動的（畫質、密度、顏色、光暈、CRT、全螢幕、重新整理）收在這裡，以後新的設定也放這裡
   */
  private advBtn = h('button', { class: 'mbtn adv', 'aria-expanded': 'false' })
  private advEl = h('div', { class: 'mbtns more empty' }, this.qualBtn, this.densBtn, this.lookBtn, this.glowBtn,
    this.crtBtn, this.fullBtn, this.reloadBtn)
  private advOpen = false
  /** 要不要教加到主畫面（開場說明每一格都要看，先算好） */
  private addHome = false
  private pick = new LevelPick((m) => this.choose(m), () => this.showPick(false))
  /** 說明（鍵盤 H、?help）：地形、修船，整個蓋住畫面，打開的時候暫停 */
  private manual = new Manual(() => this.toggleManual(false))
  /** 過關的成績 */
  private card = new ResultCard({
    next: () => this.goNext(),
    again: () => this.restart(),
    // 直接打開選關那一頁
    pick: () => {
      this.toggleMenu(true)
      this.showPick(true)
    },
  })
  private lootMark = new LootMark()
  private switches = new SwitchMark(() => this.toggleAuto(), () => this.toggleLight())
  /** 打撈（關卡：發現過、撿過才出現）：撿了幾箱、船上有幾片鋼板 */
  private loot = h('span', { class: 'v' })
  private lootRow = row('打撈', this.loot)
  private guide = new HomeGuide(() => this.showGuide(false), browserOf(navigator.userAgent, navigator.maxTouchPoints > 1))
  /** 選單：畫面中間一個小框（以前收在下面一整排，又擋畫面又難找）；點框外面也是繼續 */
  private mbox = h('div', { class: 'mbox' },
    h('div', { class: 'mtitle' }, '暫停'), this.menuSub,
    h('div', { class: 'mbtns' }, this.resumeBtn, this.helpBtn, this.pickBtn, this.restartBtn, this.newBtn, this.soundBtn, this.homeBtn, this.advBtn),
    this.advEl, this.menuKeys, this.guide.el, this.pick.el)
  private menuEl = h('div', { class: 'menu-ov empty', role: 'dialog', 'aria-label': '選單' }, this.mbox)
  /**
   * 以前還有一行警告（船殼受損、過熱、結冰…）和下面的搶修面板（壞了什麼、多嚴重），拿掉了：
   * 狀態看左上的船況、船上的 /!\，字只在真的要修（QTE）的時候出現，寫在船正上方的提示裡（keys.ts、gesture-prompt.ts）
   */
  private keys = new KeyPrompt()
  /** 觸控：搖桿、右手的按鈕、觸控板的手勢（touch-ui.ts）；手勢提示畫在船的正上方（gesture-prompt.ts） */
  private touch = new TouchControls({
    world: () => this.world,
    live: () => this.live(),
    stick: (x, y) => {
      this.stickX = x
      this.stickY = y
      this.steer()
    },
    // 觸控的 PING 只發聲納：要抓時機的故障在觸控板上用手勢修（載入中不發：聲納會一下子把沒算的地形全算完）
    ping: () => {
      if (this.loading) return
      if (this.talk.on) this.talk.press()
      // 水密門的手輪：右手拇指本來就放在這顆鈕上，按它也算點一下
      else if (this.world.faults.wheel) this.world.press('space')
      else this.world.pingNow()
    },
    light: () => {
      if (!this.talk.on) this.toggleLight()
    },
    auto: () => {
      if (!this.talk.on) this.toggleAuto()
    },
    idle: () => this.toggleMenu(false),
    onSub: (x, y) => this.onSub(x, y),
    pour: (on) => this.world.level?.lord?.pour(on),
  })
  private gest = new GesturePrompt()
  /** 搖桿推多少（-1～1，y 往上是正的）：跟按著的方向鍵加起來 */
  private stickX = 0
  private stickY = 0
  /** 選單打開的時候暫停 */
  private menuOpen = false
  /** 選單開著的時候，畫面上那一格是照什麼畫的（still()）；shownOf 是哪個世界，null = 一定要重畫 */
  private readonly shown = new Float64Array(13)
  private shownOf: World | null = null
  /** 潛水艇在世界的哪裡（onSub() 用，先配好） */
  private subAt = { x: 0, y: 0 }
  /** 直的畫面：觸控的時候蓋一層「轉成橫的」，同時暫停 */
  private portrait = matchMedia('(orientation: portrait)')
  private marks = new FaultMarks()
  private flow = new FlowMark()
  private sink = new SinkMark()
  /** 電壓的圖標（船的左邊）：碰到帶電的礦石累積的電壓，滿了過載斷電 */
  private volt = new VoltMark()
  /** 船溫：船的右邊一個熱氣加一條量表（heat-mark.ts；以前是左上船況的一行，太遠了） */
  private heat = new HeatMark()
  /** 千眼在附近：牠現在怎樣（眼睛的顏色）、你多吵、牠聽不聽得到（ear-mark.ts；船溫的下面） */
  private ear = new EarMark()
  // 千眼的聲音：上一次響的是世界的什麼時候（睜開眼睛、叫、咬），脈動下一下是什麼時候
  private stirT = 0
  private cryT = 0
  private biteT = 0
  private beatT = 0
  /** 上一格破洞補到第幾輪：又裂開的那一下要響 */
  private cracks = 1
  /** 怎麼躲千眼教過了沒、這一局什麼時候開始教的（世界時間；NaN = 還沒） */
  private met = false
  private meetT = NaN
  /** 被咬了以後怎麼甩掉小眼睛教過了沒、這一局是不是正在教 */
  private tailed = false
  private tailing = false
  /** 怎麼幫異文找東西教過了沒、這一局什麼時候開始教的（世界時間；NaN = 還沒） */
  private helped = false
  private helpT = NaN
  /** 船殼：撞到的時候船的左邊（電壓的下面）一條血條；進水、抽水的時候變成水位表（hull-mark.ts） */
  private hullMark = new HullMark()
  /** 分段載入（startLoading()）：做到哪一段（0 字型、1 GPU、2 字的表、3 地形）、那一段做了幾成；null = 好了 */
  private loading: { first: boolean; stage: number; frac: number } | null = null
  private loadTitle = h('div', { class: 'ltitle' })
  private loadBar = h('div', { class: 'lbar' })
  private loadWhat = h('div', { class: 'lwhat' })
  /** 第一次載入的時候（手機、還不是從主畫面打開的）：一行提示可以加到主畫面全螢幕玩，步驟在選單裡 */
  private loadTip = h('div', { class: 'ltip empty' }, '加到主畫面就能全螢幕玩：步驟在左上的選單 ≡ 裡')
  private loadEl = h('div', { class: 'loading', 'aria-live': 'polite' },
    h('div', { class: 'lbox' }, this.loadTitle, this.loadBar, this.loadWhat, this.loadTip))
  /** 被異文抓著的時候：對話、開砲的提示和聲音；?talk 是練習場（solo） */
  private talk = new TalkScene(this.sound, () => this.toggleSound())
  private solo = false
  /** 異文的三件遺物：左上的一行；牠在畫面外面的時候指著牠 */
  private relics = new RelicRow()
  private yiwenMark = new YiwenMark()
  /** 井主：船旁邊的量表、解夢的那一行、左上的「瘋狂」「酒」 */
  private lordMark = new LordMark()
  private dial = new DreamDial()
  /** 被怪物打壞的船，後半段修的手輪 */
  private wheel = new WheelDial()
  private inDream = false
  private madView = new MadView()
  private san = h('span', { class: 'v' })
  private booze = h('span', { class: 'v' })
  private sanRow = row('瘋狂', this.san)
  private boozeRow = row('酒', this.booze)
  /** 網址寫了 ?lord=：這一關放井主（牠還沒放進關卡，core/level/well.ts 的 LORD_ON） */
  private lordIn = false
  /** 教過了（DODGE_LINE、RAM_LINE）；這一局什麼時候開始教的 */
  private lorded = false
  /** 第一次撿到項鍊缺的眼睛：什麼時候開始教的、教過了 */
  private gemT = NaN
  private gemmed = false
  /** 第一次夢沒有醒：正在教、教過了 */
  private cursing = false
  private cursed = false
  private mindT = NaN
  private ramTold = NaN
  private mind2T = NaN
  /** 解夢教過了；這一局正在教 */
  private dreamed = false
  private dreaming = false
  private banner = h('div', { class: 'banner' })
  private perf = h('div', { class: 'perf' })
  /** 收掉畫面的時候要取消的監聽 */
  private off: (() => void)[] = []

  constructor() {
    const q = new URLSearchParams(location.search)
    this.debug = q.has('debug')
    // 除錯時可以從 console 叫它（例如 __sonar.compare()）
    if (this.debug) (globalThis as unknown as { __sonar?: SonarScene }).__sonar = this
    this.readParams(q)
    this.world = this.newWorld()
    this.setScene(q)
    this.newEars()
    this.markTicks()
    this.root = this.layout(q)
    this.bindButtons()
    this.bindEvents()
    // 上次開著聲音：瀏覽器要等第一次按鍵、手指放開才真的出聲（audio.ts 的 unlock）
    if (this.remember && prefs.sound === true) this.sound.enable()
    this.syncButtons()
    this.startLoading(true)
    if (q.has('help')) this.toggleManual(true)
  }

  /** 一開始的設定：上次記住的、網址寫的 */
  private readParams(q: URLSearchParams): void {
    if (q.has('cols')) this.maxCols = Math.max(40, Number(q.get('cols')) || 220)
    this.remember = !TEST_PARAMS.some((k) => q.has(k))
    this.saving = this.remember || q.has('save')
    // 重新載入之前要開的地形（keepLevel）：不管用不用都先拿掉，不要留到下一次
    const kept = takeLevel()
    const pq = prefs.quality as Quality | undefined
    if (this.remember && pq && QUALITIES.includes(pq)) this.quality = pq
    const hq = q.get('hi') as Quality | null
    if (hq && QUALITIES.includes(hq)) this.quality = hq
    this.gpuOn = q.get('gpu') !== '0'
    // 海怪的造型預覽（preview()）：只有 CPU 版、精緻模式畫得出來
    if (q.has('beast')) {
      this.gpuOn = false
      if (this.quality === 'orig') this.quality = 'ascii'
      // CPU 畫 2.5× 只有十幾格，看不出動起來的樣子
      this.density = DENSITIES.indexOf(1.5)
    }
    // 手機、平板：2.5× 的格子太多（iPhone 12 Pro 也跑不順），先用 1.5×（還是可以自己調）
    if (isHandheld()) this.density = DENSITIES.indexOf(1.5)
    // 沒有 WebGL：精緻模式畫不出來；Canvas 2D 一格一格畫，2.5× 的格子數（6 倍多）會很卡，先用 1×（還是可以自己調）
    if (!getWebGL()) {
      this.quality = 'orig'
      this.density = 0
    }
    // 自己選過的蓋過上面的預設
    const pd = DENSITIES.indexOf(prefs.density ?? -1)
    if (this.remember && pd >= 0) this.density = pd
    if (q.has('dens')) {
      const k = DENSITIES.indexOf(Number(q.get('dens')))
      if (k >= 0) this.density = k
    }
    this.seed = Number(q.get('seed')) || 1
    this.startX = Number(q.get('x')) || (q.has('talk') ? TALK_X : 0)
    const lv = q.get('level')
    // ?level=7 玩地形 7（可以重玩同一個）；只有 ?level 的話隨機抽一個
    if (this.remember && kept) {
      this.mode = kept.mode
      if (kept.seed >= 1) this.lastLevel = kept.seed
    } else if (lv !== null) {
      this.mode = 'level'
      if (Math.floor(Number(lv)) >= 1) this.lastLevel = Math.floor(Number(lv))
    } else if (q.has('train')) this.mode = 'train'
    // 什麼都沒寫：上次玩的那一種；第一次打開是新手關（正式關卡第一次故障、第一座火山都沒人教，很容易玩不下去）
    else if (this.remember) this.mode = prefs.mode && MODES.includes(prefs.mode) ? prefs.mode : 'train'
    // 上次正式關卡玩到一半：開那一個地形（newWorld() 從記住的信標接著開）
    if (this.remember && !(kept && kept.seed >= 1) && !(Number(lv) >= 1)) this.lastLevel = loadSave()?.seed ?? this.lastLevel
    this.botOn = q.has('bot')
    this.solo = q.has('talk')
    this.lite = q.has('lite') ? q.get('lite') !== '0' : isHandheld()
    this.lordIn = q.has('lord')
    if (this.remember) {
      this.met = prefs.met === true
      this.tailed = prefs.tailed === true
      this.helped = prefs.helped === true
      this.lorded = prefs.lorded === true
      this.dreamed = prefs.dreamed === true
      this.gemmed = prefs.gemmed === true
      this.cursed = prefs.cursed === true
    }
  }

  /** 除錯、截圖：網址寫了的話，船先放到那裡、變成那個樣子、跑到第幾秒 */
  private setScene(q: URLSearchParams): void {
    const lvl = this.world.level
    // 這一關沒有千眼、異文、井主的話 eyesAt、yiwenAt、lordAt 是 NaN：當成沒寫
    const at = !lvl ? NaN : q.has('eyes') ? lvl.eyesAt((Number(q.get('eyes')) || 1) - 1) :
      q.has('yiwen') ? lvl.yiwenAt() : q.has('lord') ? lvl.lordAt(Number(q.get('lord')) || 1) : q.has('at') ? Math.max(0, Number(q.get('at')) || 0) : NaN
    if (lvl && !Number.isNaN(at)) {
      const p = { x: 0, y: 0 }
      lvl.pointAt(at, p)
      this.world.teleport(p.x, p.y, lvl.faceAt(at))
      this.prog = at
      if (this.bot) this.bot.s = at
    }
    // 除錯：?eyes=1&bites=2 千眼已經咬了兩口（再一口船就壞掉）
    if (lvl && q.has('yiwen')) lvl.yiwen?.debug(this.world, Number(q.get('yiwen')) || 1)
    if (lvl && q.has('lord')) lvl.lord?.debug(this.world, Number(q.get('lord')) || 1)
    if (lvl?.lord && q.has('curse')) lvl.lord.curse.T = Math.max(3, Math.min(120, Number(q.get('curse')) || CURSE_T))
    if (lvl && q.has('bites')) for (const e of lvl.eyes) e.bites = Math.max(0, Math.min(BITES - 1, Math.floor(Number(q.get('bites'))) || 0))
    if (q.has('noping') || q.get('lord') === '10') this.world.autoPing = false
    if (q.has('dark')) this.world.sub.light = false
    if (q.has('pause')) this.playing = false
    // 除錯：?fault=tangle,breach,ice=0.6（&sev=3）直接讓它故障，看樣子、比 GPU 和 CPU
    if (q.has('fault')) this.world.debugFault(q.get('fault') ?? '', Number(q.get('sev')) || 2)
    const warm = Math.min(120, Number(q.get('t')) || 0)
    if (warm > 0) {
      // 先跑一段（鏡頭往前看多少要知道畫面多寬：先當成 16 : 9）。這段是一口氣跑完的，背景執行緒算好的塊這時候傳不回來：
      // 地形照舊在這裡當場算（不然聲納的光線、回波記憶會少掉還沒算好的塊，截圖、比 GPU 和 CPU 的時候每次不一樣）
      const farm = this.world.terrain.farm
      this.world.terrain.farm = null
      this.world.viewW = 104
      while (this.world.t < warm - 1e-9) {
        this.bot?.drive(this.world)
        this.world.step(Math.min(1 / 60, warm - this.world.t))
      }
      this.world.terrain.farm = farm
    }
    // 除錯：把潛水艇轉到某個偏航角（度：0 朝右、90 船頭正對鏡頭、180 朝左、-90 船尾正對鏡頭）。配 ?pause 看轉身轉到一半的樣子、按 K 比 GPU 和 CPU
    if (q.has('yaw')) {
      const a = (Number(q.get('yaw')) * Math.PI) / 180
      this.world.sub.k = Math.cos(a)
      this.world.sub.kz = Math.sin(a)
    }
    this.heard = this.world.pingCount
    this.fromT = this.world.t
  }

  /** 整個畫面：畫好的格子上面疊儀表、圖標、觸控、選單 */
  private layout(q: URLSearchParams): HTMLElement {
    // 上面一排：左上選單鈕 + 船況、中間據點、右上小地圖。疊在觸控層上面（按鈕要按得到），按鈕以外的地方手指穿過去（搖桿、手勢照常）
    const motorRow = row('馬達', this.motor)
    motorRow.classList.add('motor')
    const top = h('div', { class: 'topbar' },
      h('div', { class: 'tl' }, this.menuBtn,
        h('div', { class: 'vitals' }, row('深度', this.depth), motorRow, this.helmRow, this.hullRow, this.bellyRow, this.lootRow,
          this.sanRow, this.boozeRow, this.relics.el), this.switches.el),
      this.goalEl, this.mapBtn)
    // 搶修的提示放不下船上面的時候往下移，不要疊在據點那一行上（手機橫拿很矮，電擊的卡片很高）
    this.keys.pin.avoid = this.gest.pin.avoid = this.talk.pin.avoid = this.goalEl
    const hud = h('div', { class: 'hud' },
      this.flow.el, this.sink.el, this.volt.el, this.heat.el, this.ear.el, this.lordMark.el, this.dial.el, this.wheel.el, this.hullMark.el, this.lootMark.el, this.yiwenMark.el, this.marks.el, this.gest.ring, this.keys.el, this.gest.el, this.talk.el, this.banner, this.hint, this.perf)
    // 直的手機：轉成橫的（鎖不了方向的瀏覽器，見 platform/immersive.ts）
    const rotate = h('div', { class: 'rotate', 'aria-live': 'polite' },
      h('pre', { 'aria-hidden': 'true' }, '┌────┐\n│░░░░│\n│░░░░│\n│░░░░│\n│░░░░│\n│ ── │\n└────┘'),
      h('div', {}, '橫著拿'))
    // 平常用不到，網址寫了才下載
    if (q.has('beast')) void import('../core/beast').then((m) => hud.append(this.preview(m, Number(q.get('beast')) || 1, Number(q.get('skin')) || 0)))
    if (this.solo) hud.append(this.talk.panel)
    this.talk.bindLamp(this.touch.lightBtn)
    this.talk.begin(this.world)
    if (q.has('sounds')) {
      void import('./sound-test').then((m) => this.root.append(m.soundTest(this.sound, () => this.toggleSound())))
    }
    return h('div', { class: 'scene' },
      h('div', { class: 'view' }, this.stage.el, this.madView.el, hud, this.touch.el, top, this.card.el, this.loadEl, this.menuEl, this.chartView.el, this.manual.el), rotate)
  }

  /** 選單、小地圖的按鈕 */
  private bindButtons(): void {
    // 選單、小地圖用 click（手指放開才算）：按下去就打開的話，放開的那一下會點到剛蓋上來的框外面，馬上又關掉
    bindTap(this.menuBtn, () => this.toggleMenu(true))
    bindTap(this.mapBtn, () => this.toggleChart(true))
    bindTap(this.resumeBtn, () => this.toggleMenu(false))
    bindTap(this.restartBtn, () => {
      if (!this.sure('restart')) return
      this.toggleMenu(false)
      this.restart()
    })
    bindTap(this.newBtn, () => {
      if (!this.sure('new')) return
      this.toggleMenu(false)
      this.nextLevel()
    })
    bindTap(this.pickBtn, () => this.showPick(true))
    bindTap(this.helpBtn, () => this.toggleManual(true))
    bindTap(this.soundBtn, () => this.toggleSound())
    bindTap(this.advBtn, () => this.toggleAdv())
    // 這台用不到的按鈕整顆拿掉：只加 .empty 的話，syncButtons() 的 setText() 寫字的時候會把它拿掉
    // （以前手機上一直看得到按了沒反應的 CRT、iPhone 還有全螢幕）
    bindTap(this.qualBtn, () => this.cycleQuality())
    if (!getWebGL()) this.qualBtn.remove()
    bindTap(this.densBtn, () => this.cycleDensity())
    bindTap(this.lookBtn, () => cycleLook())
    bindTap(this.glowBtn, () => toggleGlow())
    bindTap(this.crtBtn, () => toggleCrt())
    if (!crtAllowed() || !getWebGL()) this.crtBtn.remove()
    bindTap(this.reloadBtn, () => {
      if (!this.sure('reload')) return
      this.toggleMenu(false)
      this.reload()
    })
    // 全螢幕要在瀏覽器認的「使用者操作」裡叫（click 可以）；iPhone 的 Safari 不行，沒有這顆
    bindTap(this.fullBtn, () => toggleFullscreen())
    // 從主畫面打開的（Android 照 manifest 已經全螢幕）也不用這顆
    if (!canFullscreen() || isStandalone()) this.fullBtn.remove()
    bindTap(this.homeBtn, () => this.showGuide(true))
    // 手機、平板才教（桌機加了也沒用），而且還不是從主畫面打開的。?home 在桌機上也看得到（調文案用）
    this.addHome = (isHandheld() || new URLSearchParams(location.search).has('home')) && !isStandalone()
    if (!this.addHome) this.homeBtn.remove()
    this.menuEl.addEventListener('click', (e) => {
      if (e.target === this.menuEl) this.toggleMenu(false)
    })
  }

  /** 按鈕以外的：換分頁、點畫面、全螢幕、換設定、換成鍵盤或觸控 */
  private bindEvents(): void {
    document.addEventListener('visibilitychange', this.onHide)
    this.root.addEventListener('pointerdown', () => this.skip())
    // 解夢的時候按哪裡都算（選單鈕除外）：別的按鈕都收起來了，不用再找
    this.root.addEventListener('pointerdown', (e) => {
      const L = this.world.level?.lord
      if (!L?.dreaming || !this.live() || this.menuBtn.contains(e.target as Node)) return
      e.preventDefault()
      e.stopPropagation()
      L.tap(this.world)
    }, true)
    this.off.push(
      onFullscreen(() => this.syncButtons()),
      onDisplay(() => this.syncButtons()), // 按鈕、鍵盤 C G V 都會改到按鈕上的字
      onInputMode((m) => {
        this.syncButtons()
        // 換成鍵盤：搖桿、觸控板的手指全部放開
        if (m === 'keyboard') this.touch.releaseAll()
      }),
    )
  }

  /** 現在的地形種子（自由探索是 null：用 seed） */
  private get levelSeed(): number | null {
    return this.mode === 'free' ? null : this.mode === 'train' ? TRAIN_SEED : this.lastLevel
  }

  /**
   * 照現在的模式建一個新的世界（自由探索：?seed、?x；關卡：levelSeed）。附近的地形先不算：
   * 分段載入（loadStep()）每一格算一點，算好了才開始
   */
  private newWorld(): World {
    this.prog = 0
    this.savedMark = -1
    this.resumed = false
    // 地形交給背景執行緒算（terrain-farm.ts；開不了的話照舊在這裡每一格慢慢算）
    if (this.levelSeed === null) {
      this.bot = null
      const w = new World(this.seed, this.startX, undefined, true, this.lite)
      if (this.solo) w.alien = new Solo(w)
      farmTerrain(w.terrain, this.seed, null)
      return w
    }
    const plan = planLevel(this.levelSeed, this.mode === 'train' ? TRAINING : LEVEL_1, this.lordIn || undefined)
    const w = new World(this.levelSeed, 0, plan, true, this.lite)
    farmTerrain(w.terrain, this.levelSeed, plan)
    this.bot = this.botOn ? new RouteBot(w.level!) : null
    const sv = this.mode === 'level' && this.remember ? loadSave() : null
    if (sv && sv.seed === this.levelSeed && resume(w, sv.p)) {
      this.resumed = true
      this.savedMark = sv.p.k
      this.prog = plan.marks[sv.p.k].s
      if (this.bot) this.bot.s = this.prog
    }
    return w
  }

  /** 開進信標了：存起來（一座一次）；過關了就不用留 */
  private saveMark(): void {
    const w = this.world
    const lv = w.level
    if (!lv || !this.saving || this.mode !== 'level' || lv.mark <= this.savedMark) return
    this.savedMark = lv.mark
    const p = snapshot(w)
    if (p) putSave({ seed: lv.plan.seed, p })
  }

  /** 進度條上一座信標一個刻度（換了世界的時候重做） */
  private markTicks(): void {
    const lv = this.world.level
    for (const el of this.ticks) el.remove()
    this.ticks = lv ? lv.plan.marks.map((m) => h('b', { style: `left:${((100 * m.s) / lv.length).toFixed(1)}%` })) : []
    this.goalBar.append(...this.ticks)
    this.ticksOn = -1
  }

  /**
   * 重來：同一個模式、同一個地形從頭開始（自動聲納、探照燈照現在的設定）。
   * keep：換去別的模式再回來，記住的進度留著（newWorld() 從信標接著開）
   */
  private restart(keep = false): void {
    if (!keep && this.mode === 'level' && this.remember) dropSave()
    // 有新版本在等：反正要從頭開始了，這時候換（重新載入以後開 levelSeed 這個地形）
    if (updateReady()) {
      this.reload()
      return
    }
    const old = this.world
    old.alien?.leave(old)
    const w = this.newWorld()
    w.autoPing = old.autoPing
    w.sub.light = old.sub.light
    this.world = w
    this.fromT = w.t
    this.talk.begin(w)
    this.markTicks()
    this.heard = w.pingCount
    this.notes.length = 0
    this.newEars()
    this.scope.reset()
    this.chart.reset()
    this.card.hide()
    this.skipDock = false
    this.toggleChart(false)
    this.goalPct = -1
    this.steer()
    this.syncButtons()
    this.startLoading(false)
  }

  /**
   * 開始分段載入：第一次（量字型、編 GPU 的 shader、建挑字的表、算地形）整個畫面蓋住；
   * 之後（換模式、換地形、重來）只要算新的地形，上一格的畫面留著、蓋一層半透明的進度
   */
  private startLoading(first: boolean): void {
    this.loading = { first: first || this.loading?.first === true, stage: first ? 0 : 3, frac: 0 }
    this.loadEl.classList.toggle('first', this.loading.first)
    this.loadTip.classList.toggle('empty', !(this.loading.first && this.addHome))
    this.loadEl.classList.remove('empty')
    this.touch.releaseAll()
    this.showLoad()
  }

  /** 分段載入的一格：照順序做一點，最多 LOAD_BUDGET 毫秒；全好了就開始（下一格開始走、開始畫） */
  private loadStep(): void {
    const L = this.loading!
    const t0 = performance.now()
    const gl = getWebGL()
    while (L.stage < 4) {
      const left = LOAD_BUDGET - (performance.now() - t0)
      if (left <= 0) break
      if (L.stage === 0) {
        // 字的形狀照瀏覽器的字型量（精緻模式、原本的描邊字都要；沒有 WebGL 是 Canvas 2D，不用）
        if (gl) glyphCovers()
        L.stage++
      } else if (L.stage === 1) {
        // GPU 的 shader：能平行編的話丟出去以後每一格看好了沒（等的時候不佔時間），不能的話一格編一個
        L.frac = this.quality !== 'orig' && this.gpuOn && gl ? prepareGpu() : 1
        if (L.frac < 1) {
          // 等的時候地形先開始算
          this.world.warm(Math.max(1, LOAD_BUDGET - (performance.now() - t0)))
          break
        }
        L.stage++
        L.frac = 0
      } else if (L.stage === 2) {
        if (this.quality !== 'orig') this.styleOf(this.quality)
        else this.classicOf()
        L.stage++
      } else {
        L.frac = this.world.warm(Math.max(1, left))
        if (L.frac < 1) break
        L.stage++
      }
    }
    if (L.stage >= 4) {
      this.loading = null
      this.loadEl.classList.add('empty')
      this.last = null
      return
    }
    this.showLoad()
  }

  /** 載入的進度條、現在在做什麼 */
  private showLoad(): void {
    const L = this.loading
    if (!L) return
    const W = L.first ? LOAD_W_FIRST : LOAD_W_AGAIN
    let p = 0
    for (let k = 0; k < L.stage && k < 4; k++) p += W[k]
    if (L.stage < 4) p += W[L.stage] * L.frac
    setText(this.loadBar, LOAD_BAR[Math.round(Math.min(1, p) * LOAD_N)])
    setText(this.loadWhat, LOAD_WHAT[Math.min(3, L.stage)])
    setText(this.loadTitle, this.modeText() + (this.resumed ? `　從第 ${this.savedMark + 1} 座信標接著開` : ''))
  }

  /** 重新載入（選單的重新整理、換成新版本）：蓋住畫面等它，回來開同一個地形 */
  private reload(): void {
    if (this.remember) keepLevel({ mode: this.mode, seed: this.lastLevel })
    this.playing = false
    setText(this.loadTitle, updateReady() ? '更新到新版本' : '重新整理')
    setText(this.loadBar, null)
    setText(this.loadWhat, null)
    this.loadEl.classList.add('first')
    this.loadEl.classList.remove('empty')
    void reloadFresh()
  }

  /** 關卡玩到一半（抵達了也算：結果還在畫面上）：有新版本先不要重新載入 */
  get busy(): boolean {
    return this.world.level !== null && this.world.t - this.fromT > BUSY_T
  }

  /**
   * 要丟掉這一關的進度了（重來、換地形、換模式、重新整理）：開超過 CONFIRM_T 秒的話第一次按只問一聲（回傳 false），
   * CONFIRM_MS 內再按同一個才真的做。自由探索、已經抵達、剛開始（而且沒有記住的進度）不用問
   */
  private sure(what: Drop): boolean {
    const w = this.world
    if (!w.level || w.level.done || (w.t - this.fromT < CONFIRM_T && this.savedMark < 0)) return true
    const now = performance.now()
    const again = this.armed === what && now < this.armedUntil
    this.armed = again ? null : what
    this.armedUntil = now + CONFIRM_MS
    this.syncButtons()
    return again
  }

  /** 再按一次的話會不見什麼：重來、換地形、按現在玩的這一種 = 從頭開始；別的回得來，從上一座信標接著開 */
  private loseText(): string {
    const all = this.armed === 'restart' || this.armed === 'new' || this.armed === this.mode
    return all || this.savedMark < 0 ? LOSE_ALL : LOSE_PART
  }

  /** 記住玩家選的（除錯、截圖的網址不記） */
  private keep(p: Partial<Prefs>): void {
    if (this.remember) savePrefs(p)
  }

  /** 現在玩的是什麼（選單、載入畫面）：正式關卡寫地形幾號，才能再玩同一個 */
  private modeText(): string {
    const name = MODE_NAME[this.mode]
    return this.mode === 'train' ? name : `${name}　地形 #${this.levelSeed ?? this.seed}`
  }

  /** 選關：按現在玩的那一種 = 從頭開始 */
  private choose(m: Mode): void {
    if (!this.sure(m)) return
    this.toggleMenu(false)
    const back = m !== this.mode
    this.mode = m
    this.keep({ mode: m })
    if (back) this.toSaved()
    this.restart(back)
  }

  /** 從別的模式回到正式關卡：開記住進度的那個地形（選關那一頁寫的就是它） */
  private toSaved(): void {
    if (this.mode === 'level' && this.remember) this.lastLevel = loadSave()?.seed ?? this.lastLevel
  }

  /** 過關以後的下一關：新手關接正式關卡，正式關卡換一個地形 */
  private goNext(): void {
    if (this.mode === 'train') {
      this.mode = 'level'
      this.keep({ mode: 'level' })
      this.toSaved()
      this.restart(true)
    } else this.nextLevel()
  }

  /**
   * 關卡換一個地形：隨機抽一個種子（以前是種子 + 1，每一局的順序都一樣：連著幾個剛好都往左就一直往左）。
   * 畫面上看得到種子，?level=種子 可以再玩一次同一個
   */
  private nextLevel(): void {
    if (this.mode !== 'level') return
    let seed = randomSeed()
    while (seed === this.lastLevel) seed = randomSeed()
    this.lastLevel = seed
    this.restart()
  }

  /**
   * 畫面區的 (x, y)（CSS 像素）在潛水艇上嗎：觸控的手勢提示叫你「在潛水艇上畫圈」，可是船的後半段常常在搖桿的範圍裡
   * （鏡頭往船頭多看一點，船在畫面中間偏左），手指放上去會變成搖桿。所以要修的時候，從船上開始的手指算手勢（touch-ui.ts）。
   * 範圍寬鬆一點（船身前後、上下再多幾公尺）：手指比船身的線條粗
   */
  private onSub(x: number, y: number): boolean {
    const w = this.world
    const b = this.stage.box
    if (b.w <= 0 || b.h <= 0) return false
    const wx = w.cam.x + w.shake.x + ((x - b.x) / b.w - 0.5) * w.viewW
    const wy = w.cam.y + w.shake.y + (0.5 - (y - b.y) / b.h) * w.viewH
    toWorld(w.pose(), MID_U, MID_V, this.subAt)
    return Math.abs(wx - this.subAt.x) < 22 && Math.abs(wy - this.subAt.y) < 11
  }

  /** 方向鍵 + 搖桿 → 駕駛（兩個加起來，-1～1） */
  private steer(): void {
    let x = this.stickX
    let y = this.stickY
    for (const k of this.held) {
      const d = STEER[k]
      if (d) {
        x += d[0]
        y += d[1]
      }
    }
    this.world.input.x = Math.max(-1, Math.min(1, x))
    this.world.input.y = Math.max(-1, Math.min(1, y))
  }

  /** 按鈕上的字、跟著模式藏起來的東西（換模式、換輸入、開關聲音、全螢幕的時候） */
  private syncButtons(): void {
    const w = this.world
    this.touch.lightBtn.classList.toggle('on', w.sub.light)
    this.touch.autoBtn.classList.toggle('on', w.autoPing)
    // 暫停的時候儀表不更新，按了 P、L 也要馬上看得到
    this.switches.update(w)
    const lv = this.levelSeed !== null
    const kb = inputMode() === 'keyboard'
    setText(this.soundBtn, this.sound.on ? '聲音：開' : '聲音：關')
    setText(this.qualBtn, `畫質：${this.quality === 'orig' ? '原本' : presetByKey(this.quality)!.name}`)
    setText(this.densBtn, `密度 ${DENSITIES[this.density]}×`)
    setText(this.lookBtn, `顏色：${LOOK_NAME[display.look]}`)
    setText(this.glowBtn, display.glow ? '光暈：開' : '光暈：關')
    setText(this.crtBtn, display.crt ? 'CRT：開' : 'CRT：關')
    const again = (btn: HTMLElement, what: Drop, name: string): void => {
      setText(btn, this.armed === what ? AGAIN : name)
      btn.classList.toggle('sure', this.armed === what)
    }
    again(this.restartBtn, 'restart', '重來')
    again(this.newBtn, 'new', '換地形')
    again(this.reloadBtn, 'reload', updateReady() ? '重新整理（新版本）' : '重新整理')
    // 重新整理收在裡面：有新版本的話外面也要看得到，不然不會想到要打開
    setText(this.advBtn, updateReady() ? '進階設定（新版本）' : '進階設定')
    setText(this.fullBtn, isFullscreen() ? '離開全螢幕' : '全螢幕')
    const going = this.armed !== null && (MODES as readonly string[]).includes(this.armed) ? (this.armed as Mode) : null
    this.pick.sync(this.mode, going, AGAIN, this.loseText())
    this.card.label(this.mode === 'train', kb)
    // 新手關的地形是固定的，沒有得換
    this.newBtn.classList.toggle('empty', this.mode !== 'level')
    this.goalEl.classList.toggle('empty', !lv)
    this.menuSub.classList.toggle('sure', this.armed !== null)
    setText(this.menuSub, this.armed !== null ? this.loseText() : this.modeText())
    setText(this.menuKeys, kb ? KEY_HELP + (this.mode === 'level' ? '　R 重來　N 換地形' : '　R 重來') : null)
    if (!lv) setText(this.banner, null)
  }

  private toggleAuto(): void {
    const w = this.world
    w.autoPing = !w.autoPing
    w.nextPing = w.t + 1
    this.syncButtons()
  }

  private toggleLight(): void {
    this.world.sub.light = !this.world.sub.light
    this.syncButtons()
  }

  /** 聲音開／關（要在按鍵、按鈕裡呼叫：瀏覽器要使用者操作過才讓網頁出聲） */
  private toggleSound(): void {
    if (this.sound.on) this.sound.disable()
    else this.sound.enable()
    this.notes.length = 0
    this.keep({ sound: this.sound.on })
    this.syncButtons()
  }

  /** 聲音：新的 ping 響一聲、排好它的回波；回波的時間到了就響（照世界的時間，暫停的時候也會停） */
  private listen(): void {
    const w = this.world
    if (w.pingCount !== this.heard) {
      this.heard = w.pingCount
      const p = w.pings[w.pings.length - 1]
      if (this.sound.on && p) {
        this.sound.ping()
        for (const n of echoNotes(p)) this.notes.push({ at: p.t0 + n.t, gain: n.gain, r: n.r })
      }
    }
    for (let k = 0; k < this.notes.length; k++) {
      const n = this.notes[k]
      if (w.t < n.at) continue
      this.notes.splice(k--, 1)
      // 晚太多就不響了（例如分頁在背景的時候）；越遠越悶
      if (w.t - n.at < 0.25) this.sound.echo(n.gain, 650 + 5200 * Math.exp(-n.r / 35))
    }
  }

  /** 換了世界（打開、重來）：以前的千眼叫過、教過的不算 */
  private newEars(): void {
    this.stirT = this.cryT = this.biteT = this.beatT = this.world.t
    this.cracks = this.world.faults.round
    if (!Number.isNaN(this.meetT)) this.met = true
    this.meetT = NaN
    if (this.tailing) this.tailed = true
    this.tailing = false
    if (!Number.isNaN(this.helpT)) this.helped = true
    this.helpT = NaN
    if (!Number.isNaN(this.ramTold)) this.lorded = true
    this.mindT = this.ramTold = this.mind2T = NaN
    if (!Number.isNaN(this.gemT)) this.gemmed = true
    this.gemT = NaN
    if (this.cursing) this.cursed = true
    this.cursing = false
    if (this.dreaming) this.dreamed = true
    this.dreaming = false
    this.ear.reset()
    this.noises.reset(this.world)
  }

  /**
   * 千眼的聲音（platform/audio.ts）：睜開眼睛、叫、咬到的那一下各響一次；追過來、在找的時候一直有脈動，越近越快越大聲。
   * 只剩小眼睛跟著的時候脈動小聲一點，身體長得越滿越快（聽得出來還有多久會撞過來）；跟丟了就慢下來。
   * 聲音關著的時候時間照樣往前記，打開的時候不會補響以前的
   */
  private listenEyes(): void {
    const w = this.world
    const lv = w.level
    if (!lv || lv.eyes.length === 0) return
    for (let k = 0; k < lv.eyes.length; k++) {
      const e = lv.eyes[k]
      if (e.state === EYE.STIR && e.since > this.stirT) {
        this.stirT = e.since
        this.sound.stir(e.near)
      }
      if (e.cryT > this.cryT) {
        this.cryT = e.cryT
        // 小孩不見的媽媽再遠都聽得到一點（悶悶的）：小孩一叫，遠遠的地方有東西回答
        this.sound.cry(e.wrath ? Math.min(e.near, WAIL_R) : e.near)
      }
      if (e.biteT > this.biteT) {
        this.biteT = e.biteT
        this.sound.bite()
      }
    }
    // 被咬壞的補完一輪又裂開（Faults.round）：船殼裂開的聲音（千眼已經不在了，不是又被咬）
    if (w.faults.round > this.cracks) this.sound.crack(false)
    this.cracks = w.faults.round
    if (w.t < this.beatT) return
    const e = lv.nearEyes()
    if (!e || !e.hunting || e.near > BEAT_R) return
    const far = Math.max(0, e.near) / BEAT_R
    const loud = (1 - far) ** 1.4
    if (e.tailing) {
      const lost = e.state === EYE.ROAM
      this.sound.beat(loud * (lost ? 0.35 : 0.4 + 0.45 * e.form))
      this.beatT = w.t + (lost ? 1.8 : 1.5 - e.form)
      return
    }
    this.sound.beat(loud)
    this.beatT = w.t + 0.5 + 1.1 * far
  }

  /** 第一次被咬、剩一隻小眼睛跟著船：教怎麼甩掉，一直講到牠回去睡（或咬滿了）為止。現在不用講的話是 null */
  private tailTip(kb: boolean): string | null {
    if (this.tailed) return null
    const w = this.world
    const e = w.level!.nearEyes()
    if (!this.tailing) {
      if (!e || !e.tailing) return null
      this.tailing = true
      this.keep({ tailed: true })
      // 先讀完這一句再發下一次聲納
      w.nextPing = Math.max(w.nextPing, w.t + MEET_T)
    } else if (!e || e.state === EYE.SLEEP || (e.state >= EYE.BURST && !e.tailing) || (e.state === EYE.HOME && e.near > FREE_R)) {
      this.tailed = true
      this.tailing = false
      return null
    }
    if (e.state === EYE.TAIL || e.state === EYE.BURST) return tailLine(kb, w.autoPing, w.sub.light)
    // 正在撞過來的時候沒有話可以講
    return e.state === EYE.ROAM || e.state === EYE.SEARCH || e.state === EYE.HOME ? TAIL_WAIT : null
  }

  /** 正式關卡第一次吵到千眼：教怎麼躲（關掉自動聲納、慢慢開），只教一次。現在不用講的話是 null */
  private eyesTip(kb: boolean): string | null {
    const tail = this.tailTip(kb)
    if (tail !== null) return tail
    if (this.met || this.tailing) return null
    const w = this.world
    if (Number.isNaN(this.meetT)) {
      const e = w.level!.nearEyes()
      if (!e || !(e.state === EYE.STIR || e.hunting)) return null
      this.meetT = w.t
      this.keep({ met: true })
      // 自動聲納五秒一次、燈一直開著：第一次還不知道要關掉，讀完這一句以前先不要發、牠先看不到燈（不然馬上就追過來了）
      w.nextPing = Math.max(w.nextPing, w.t + MEET_T)
      for (const q of w.level!.eyes) q.blind = w.t + MEET_T
    } else if (w.t - this.meetT > MEET_T || !w.level!.eyes.some((e) => e.astir && e.state !== EYE.HELD)) {
      // 講完了，或千眼已經被異文抓住、消滅了：不用再躲
      this.met = true
      return null
    }
    return eyesLine(kb, w.autoPing, w.sub.light)
  }

  /** 第一次幫異文找東西：海圖上的位置、三種看法（只教一次）；被念力甩回來的時候說為什麼。現在不用講的話是 null */
  private relicTip(kb: boolean): string | null {
    const Y = this.world.level!.yiwen
    if (!Y) return null
    if (Y.thrown) return STAY
    if (this.helped) return null
    const { t } = this.world
    if (Number.isNaN(this.helpT)) {
      if (Y.state !== YW.SEEK) return null
      this.helpT = t
      this.keep({ helped: true })
    } else if (t - this.helpT > SEEK_T || Y.near >= 0 || Y.relics.some((r) => r.st !== REL.HOME)) {
      this.helped = true
      return null
    }
    return kb ? SEEK_KEYS : SEEK_TOUCH
  }

  /** 第一次撿到井主的項鍊缺的眼睛。現在不用講的話是 null */
  private gemTip(): string | null {
    const G = this.world.level!.lord?.gem
    if (this.gemmed || !G || G.state !== GEM.CARRY) return null
    const { t } = this.world
    if (Number.isNaN(this.gemT)) {
      this.gemT = t
      this.keep({ gemmed: true })
    } else if (t - this.gemT > GEM_T) {
      this.gemmed = true
      return null
    }
    return GEM_LINE
  }

  /** 井主：第一次遇到教兩件事，圈開了要變向、撲空了才撞（有酒的話快撐不住的時候教倒酒）；解夢成功說牠要做什麼。現在不用講的話是 null */
  private lordTip(kb: boolean): string | null {
    const L = this.world.level!.lord
    if (!L) return null
    const { t } = this.world
    if (L.curse.on) {
      if (this.cursed || t - L.curse.t0 > TOLD_T) return null
      if (!this.cursing) {
        this.cursing = true
        this.keep({ cursed: true })
      }
      return CURSE_LINE
    }
    if (L.over && t - L.since < TOLD_T) {
      if (L.state === LORD.CARRY) return TOW_LINE
      if (L.state === LORD.LEAVE && L.gem?.glad) return PASS_LINE
      // 眼睛沒帶來的話提一下：下次知道要找什麼
      if (L.state === LORD.LEAVE && L.prog >= 1) return L.gem?.state === GEM.HOME || L.gem?.state === GEM.TAKEN ? LACK_LINE : FREE_LINE
    }
    if (this.lorded || L.state !== LORD.STALK || L.show < 0.5) return null
    // 撲空了、有破綻了才教撞牠；還沒躲過以前一直教躲
    if (Number.isNaN(this.ramTold) && L.act === ACT.OPEN) {
      this.ramTold = t
      this.keep({ lorded: true })
    }
    if (t - this.ramTold < RAM_T) return RAM_LINE
    if (Number.isNaN(this.mindT)) this.mindT = t
    if (Number.isNaN(this.ramTold) && t - this.mindT < MIND_T) return DODGE_LINE
    if (!WINE_ON) return null
    if (Number.isNaN(this.mind2T) && L.san > 0.55 && L.canPour) this.mind2T = t
    return t - this.mind2T < MIND_T ? (kb ? POUR_KEYS : POUR_TOUCH) : null
  }

  /** 解夢的說明：只教第一次，寫在圈裡面、船的上面；按對兩三次就是會了，收掉 */
  private dreamTip(): string {
    const L = this.world.level?.lord
    if (this.dreamed || !L?.dreaming) return ''
    if (!this.dreaming) {
      this.dreaming = true
      this.keep({ dreamed: true })
    }
    if (L.prog * L.need > 2.9) this.dreamed = true
    return DREAM_LINE
  }

  /** 換畫質：原本 → 精緻模式的幾種字（core/hifi.ts） */
  private cycleQuality(): void {
    if (!getWebGL()) return
    this.quality = QUALITIES[(QUALITIES.indexOf(this.quality) + 1) % QUALITIES.length]
    this.keep({ quality: this.quality })
    this.syncButtons()
  }

  /** 換密度：格子的欄數、列數乘幾倍 */
  private cycleDensity(): void {
    this.density = (this.density + 1) % DENSITIES.length
    this.keep({ density: DENSITIES[this.density] })
    this.stage.markDirty()
    this.syncButtons()
  }

  /** 精緻模式的一種字（第一次用到才量字的形狀、建表） */
  private styleOf(key: HiKey): HiStyle {
    let st = this.styles.get(key)
    if (!st) {
      st = new HiStyle(presetByKey(key)!, glyphCovers())
      this.styles.set(key, st)
    }
    return st
  }

  /** 海怪的造型預覽（?beast=1～4、&skin=1～5；core/beast.ts，試作）。回傳小面板：點一下換下一隻、換下一種畫風、開關探照燈（看牠自己發的光） */
  private preview({ BEASTS, BeastShow, SKINS }: typeof import('../core/beast'), which: number, look: number): HTMLElement {
    const s = new BeastShow()
    s.pick(which - 1)
    if (look > 0) s.skin = SKINS[Math.min(SKINS.length, look) - 1].skin
    this.renderer.show = s
    const css = 'pointer-events:auto;padding:6px 12px;border:1px solid #5a6;background:#000c;color:#bfd;font:14px/1.4 inherit;cursor:pointer'
    const who = h('button', { type: 'button', style: css })
    const skin = h('button', { type: 'button', style: css })
    const lamp = h('button', { type: 'button', style: css })
    const text = (): void => {
      setText(who, `怪物 ${s.which + 1}／${BEASTS.length}：${BEASTS[s.which].name} ▸`)
      setText(skin, `畫風：${SKINS.find((k) => k.skin === s.skin)!.name} ▸`)
      setText(lamp, `探照燈：${this.world.sub.light ? '開' : '關'} ▸`)
    }
    const on = (el: HTMLElement, f: () => void): void => {
      bindTap(el, () => {
        f()
        text()
        // 焦點還給畫面：不然按空白鍵（聲納）會變成再點一次按鈕
        el.blur()
      })
    }
    on(who, () => s.pick(s.which + 1))
    on(skin, () => (s.skin = SKINS[(SKINS.findIndex((k) => k.skin === s.skin) + 1) % SKINS.length].skin))
    on(lamp, () => this.toggleLight())
    text()
    return h('div', { style: 'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);display:flex;gap:8px;flex-wrap:wrap;justify-content:center;z-index:5' }, who, skin, lamp)
  }

  /** 原本的畫質：描邊的字的形狀照瀏覽器的字型量（第一次用到才量） */
  private classicOf(): Classic {
    this.classic ??= new Classic(getWebGL() ? glyphCovers() : null)
    return this.classic
  }

  /** 進港的時候按了鍵、點了畫面：直接看結算（方向鍵、剛開進圈的那一下不算：手還在開船） */
  private skip(): void {
    const lv = this.world.level
    if (lv?.done && this.world.t > lv.doneAt + SKIP_WAIT && this.carded !== this.world && this.live()) this.skipDock = true
  }

  key(k: string): boolean {
    const name = WASD[k] ?? k
    if (!(name in STEER)) this.skip()
    // 說明開著：方向鍵、空白鍵拿去捲動；H、Esc 關掉
    if (this.manual.isOpen) {
      if (name === 'h' || name === 'esc') this.toggleManual(false)
      else this.manual.key(name)
      return true
    }
    // 海圖開著：方向鍵、+ − 拿去移動、縮放；Tab、Esc 關掉
    if (this.chartView.isOpen) {
      if (name === 'tab' || name === 'esc') this.toggleChart(false)
      else return this.chartView.key(name)
      return true
    }
    if (name === 'esc') this.toggleMenu()
    else if (name === 'h') this.toggleManual(true)
    else if (name === 'tab') this.toggleChart(true)
    // 選單開著（暫停）：開船、發聲納的鍵不算（擋掉捲動就好）
    else if (this.menuOpen && (name in STEER || name === 'space')) return true
    // 被異文抓著：空白鍵不發聲納、L 按住燈才亮、自動聲納開不了（停著的時候不算）
    else if (this.talk.on && (name === 'space' || name === 'l' || name === 'p')) {
      if (!this.live()) return true
      if (name === 'l') this.talk.lamp(true)
      else if (name === 'space') this.talk.press()
    }
    // 被井主拖進夢裡：空白鍵按轉盤；抓著船、送船的時候不能開船、發聲納、開關燈
    else if (this.world.muffled && (name in STEER || name === 'space' || name === 'l' || name === 'p')) {
      if (name === 'space' && this.live()) this.world.level!.lord!.tap(this.world)
    } else if (name === 'o' && this.world.level?.lord) {
      if (this.live()) this.world.level.lord.pour(true)
    } else if (name in STEER) {
      this.held.add(name)
      this.steer()
      // 剛按下去的那一下也拿去修故障（交替、連按、照順序按；按住不放的重複不算，main.ts 擋掉了）
      if (!this.loading) this.world.press(name as FaultKey)
    } else if (name === 'space') {
      // 載入中不發聲納：聲納會一下子把還沒算的地形全算完（又卡住）
      if (!this.loading) this.world.action()
    }
    else if (name === 'p') this.toggleAuto()
    else if (name === 'l') this.toggleLight()
    else if (name === 'm') this.toggleSound()
    else if (name === 'q') this.cycleQuality()
    else if (name === 'b') this.cycleDensity()
    else if (name === 'c') cycleLook()
    else if (name === 'g') toggleGlow()
    else if (name === 'v' && getWebGL()) toggleCrt()
    else if (name === 'r') {
      if (!this.sure('restart')) return true
      this.toggleMenu(false)
      this.restart()
    } else if (name === 'n' && (this.mode === 'level' || (this.mode === 'train' && this.world.level?.done))) {
      if (!this.sure('new')) return true
      this.toggleMenu(false)
      this.goNext()
    }
    else if (name === 'enter' && this.debug) this.playing = !this.playing
    else if (name === 'k' && this.debug) this.compare()
    else return false
    return true
  }

  keyUp(k: string): void {
    const name = WASD[k] ?? k
    this.manual.keyUp(name)
    // 螺旋槳試轉：放開空白鍵的那一下（轉速在綠色那一段的話校正一次）
    if (name === 'space') this.world.release('space')
    if (name === 'l' && this.talk.on) this.talk.lamp(false)
    if (name === 'o') this.world.level?.lord?.pour(false)
    if (!this.held.delete(name)) return
    this.steer()
  }

  /** 視窗失去焦點：放開所有方向（不然 keyup 收不到，潛水艇會一直往那邊開）、空白鍵、搖桿、觸控板的手指 */
  releaseAll(): void {
    // 螺旋槳試轉到一半：不是玩家放開的，不算（不然切出去一下就失敗）
    this.world.faults.spinStop()
    this.world.level?.lord?.pour(false)
    this.talk.drop()
    this.held.clear()
    this.touch.releaseAll()
    this.steer()
  }

  /**
   * 網頁切到背景、切回來（換分頁、手機切到別的 App、鎖螢幕）：背景的時候瀏覽器不畫了，聲音也要停；
   * 關卡玩到一半的話打開選單（暫停）：以前切回來船馬上繼續開，人還沒看清楚就撞上去了。
   * 自由探索不會壞、放著本來就會自己開，不用暫停
   */
  private onHide = (): void => {
    const away = document.visibilityState === 'hidden'
    this.sound.sleep(away)
    if (!away || !this.live() || !this.world.level || this.world.level.done || this.botOn) return
    this.releaseAll()
    this.toggleMenu(true)
  }

  /**
   * 遊戲在跑嗎：沒暫停（?debug 的 Enter）、選單和海圖沒開、不是直的拿著（觸控的時候蓋著「橫著拿」）。
   * 停著的時候世界不走，觸控板的手勢也不算
   */
  private live(): boolean {
    return this.playing && !this.loading && !this.menuOpen && !this.chartView.isOpen && !this.manual.isOpen && !this.blocked()
  }

  /** 觸控、直的拿著：蓋著「橫著拿」（CSS 照同一個條件顯示），不用畫 */
  private blocked(): boolean {
    return this.portrait.matches && inputMode() === 'touch'
  }

  /** 選單（重來、換地形、模式、聲音、全螢幕）：打開的時候暫停，搖桿、手指放開 */
  private toggleMenu(open = !this.menuOpen): void {
    if (open === this.menuOpen) return
    if (open) this.toggleChart(false)
    this.menuOpen = open
    this.armed = null
    this.menuEl.classList.toggle('empty', !open)
    // 每次打開都從選單開始（上次停在加到主畫面的步驟、選關也一樣），進階設定收著
    this.showGuide(false)
    this.showPick(false)
    this.toggleAdv(false)
    if (open) {
      this.mbox.scrollTop = 0
      this.touch.releaseAll()
      this.syncButtons()
    }
  }

  /**
   * 進階設定：展開或收起來。選單的框放在畫面正中間，長高的話整個往上跳，剛按的那顆從手指底下跑掉、換成別的按鈕：
   * 所以記住現在的上緣（--top），只往下長（style.css 的 .menu-ov.grow）
   */
  private toggleAdv(open = !this.advOpen): void {
    if (open === this.advOpen) return
    if (open) this.menuEl.style.setProperty('--top', `${this.mbox.offsetTop}px`)
    this.advOpen = open
    this.menuEl.classList.toggle('grow', open)
    this.advEl.classList.toggle('empty', !open)
    this.advBtn.setAttribute('aria-expanded', String(open))
    // 手機橫的放不下：展開的在最下面，捲過去才看得到
    if (open) this.mbox.scrollTop = this.mbox.scrollHeight
  }

  /** 選單的框裡換成加到主畫面的步驟（on），或換回選單 */
  private showGuide(on: boolean): void {
    this.mbox.classList.toggle('guide', on)
    if (on) this.mbox.scrollTop = 0
  }

  /** 選單的框裡換成選關（on），或換回選單 */
  private showPick(on: boolean): void {
    this.mbox.classList.toggle('pick', on)
    this.armed = null
    this.syncButtons()
    if (on) this.mbox.scrollTop = 0
  }

  /** 說明（地形、修船）：整個蓋住，打開的時候暫停；從選單打開的話關掉還是選單 */
  private toggleManual(open: boolean): void {
    if (open === this.manual.isOpen) return
    if (!open) {
      this.manual.close()
      return
    }
    // 按著的方向鍵放開：打開以後收到的放開是給說明的，回來船會一直往那邊開
    this.releaseAll()
    this.manual.open(inputMode() === 'touch')
  }

  /** 全螢幕的海圖：打開的時候暫停（整個蓋住遊戲畫面）；載入中不開（地形還沒好）；沒電、電壓太高叫不出來（World.mapDown） */
  private toggleChart(open = !this.chartView.isOpen): void {
    if (open === this.chartView.isOpen) return
    if (!open) {
      this.chartView.close()
      return
    }
    if (this.loading || this.world.mapDown) return
    this.toggleMenu(false)
    this.touch.releaseAll()
    this.chart.update(this.world)
    this.chartView.open(this.world, inputMode() !== 'keyboard', this.chartInfo())
  }

  /** 海圖上面的標題、下面那一行（打開的時候算一次就好：開著的時候世界停著） */
  private chartInfo(): ChartInfo {
    const w = this.world
    const lv = w.level
    if (!lv) return { title: '海圖', foot: '' }
    const b = lv.plan.home
    const line = Math.hypot(b.x - w.sub.x, b.y + HOME_MID * b.s - (w.sub.y + BODY_MID))
    return {
      title: '海圖',
      foot: lv.done ? '已經抵達據點' : `打撈 ${lv.salvage.taken}／${lv.salvage.all}　${lv.yiwen && lv.yiwen.lines > 0 ? `遺物 ${lv.yiwen.given}／${lv.yiwen.relics.length}　` : ''}據點還有 ${Math.max(0, lv.length - this.prog).toFixed(0)} m（直線 ${line.toFixed(0)} m）`,
    }
  }

  frame(now: number): void {
    if (this.prevNow !== null) {
      const gap = now - this.prevNow
      this.manual.update(gap)
      this.fps += (1 / Math.max(gap, 1e-3) - this.fps) * 0.05
      this.worstNow = Math.max(this.worstNow, gap)
      // 停了一陣子（切到別的分頁、手機鎖螢幕）：有些瀏覽器回來的時候 canvas 是空的，選單開著也重畫一次
      if (gap > 0.5) this.shownOf = null
      this.worstT += gap
      if (this.worstT > 2) {
        this.worst = this.worstNow
        this.worstNow = this.worstT = 0
      }
    }
    this.prevNow = now
    // 分段載入中：只做一點載入（直的拿著的時候也繼續載入，轉過來就好了）
    if (this.loading) {
      this.loadStep()
      return
    }
    const w = this.world
    const t0 = performance.now()
    const wt = w.t
    // 沒有再按一次：當成沒按過
    if (this.armed !== null && t0 >= this.armedUntil) {
      this.armed = null
      this.syncButtons()
    }
    if (this.live() && this.last !== null) {
      let dt = Math.min(0.1, now - this.last)
      // 一步最多 1/30 秒（卡一下的時候分幾步走，碰撞才準）
      while (dt > 1e-6) {
        const s = Math.min(dt, 1 / 30)
        this.bot?.drive(w)
        w.step(s)
        dt -= s
      }
    } else if (!this.live()) this.talk.drop()
    this.last = now
    this.saveMark()
    // 觸控的搶修：冰的裂痕癒合、按住重新開機充電（照世界走了多久：暫停的時候不動）；搖桿旁邊的提示、震動
    this.touch.repair.step(w, w.t - wt)
    this.touch.update(w)
    this.listen()
    this.listenEyes()
    this.noises.update(w, this.live(), w.level ? this.prog / w.level.length : 0, depth0(w) - w.sub.y)
    // 海圖：記下波前這一格掃過的岩壁、走過的路
    this.chart.update(w)
    // 海圖開著：整個蓋住遊戲畫面（世界停著），只畫海圖會閃的東西
    if (this.chartView.isOpen) {
      this.chartView.update(w, now)
      return
    }
    // 直的拿著：蓋著「橫著拿」；說明開著：不透明、整個蓋住。後面的畫面都看不到，不用畫（手機省電、比較不燙）
    if (this.blocked() || this.manual.isOpen) {
      this.shownOf = null
      return
    }
    const t1 = performance.now()
    this.stage.update()
    const { cols, rows } = this.stage.screen
    if (cols === 0 || rows === 0) return
    // 選單開著：世界停著，後面的畫面跟上一格一樣就留著，只更新儀表的文字
    if (!this.menuOpen) this.shownOf = null
    else if (this.still(cols, rows)) {
      this.hud(cols, rows)
      return
    }
    this.draw(cols, rows, t0, t1)
  }

  /** 畫一格（cols × rows 格）。t0、t1：這一格從什麼時候開始、什麼時候開始畫（量時間用） */
  private draw(cols: number, rows: number, t0: number, t1: number): void {
    const w = this.world
    const densK = DENSITIES[this.density]
    // 精緻模式：能用 GPU 就整個在 GPU 上算（這裡只送指令、傳一點資料），畫面直接拿 GPU 上的貼圖畫
    const hq = this.quality
    const gpu = hq !== 'orig' && this.gpuOn ? getGpu() : null
    if (gpu && hq !== 'orig') {
      gpu.measure = this.debug
      const pal = this.stage.screen.palette
      if (gpu.render(w, cols, rows, densK, this.styleOf(hq), pal, display.look, display.glow)) {
        const t2 = performance.now()
        // GPU 版的回波直接從 ping 算：不用記在地形上
        w.setEcho(false)
        this.stage.drawGpu(gpu.out)
        this.mps = gpu.mps
        this.path = 'GPU'
        this.timing(t0, t1, t2, performance.now(), cols, rows)
        return
      }
    }
    w.setEcho(true)
    this.renderer.lean = true
    const f = this.renderer.render(w, cols, rows, densK)
    this.mps = this.renderer.mps
    this.path = 'CPU'
    const t2 = performance.now()
    this.turn ^= 1
    const k = this.turn
    if (this.quality !== 'orig') {
      let hf = this.frames[k]
      if (!hf || hf.W !== cols || hf.H !== rows) hf = this.frames[k] = new HiFrame(cols, rows)
      this.styleOf(this.quality).paint(f, this.stage.screen.palette, display.look, hf)
      this.stage.drawHi(hf)
    } else {
      const tone = display.look !== 'mono'
      let g = this.grids[k]
      if (!g || g.W !== cols || g.H !== rows || (g.tone !== null) !== tone) g = this.grids[k] = new Grid(cols, rows, tone)
      this.classicOf().toGrid(f, tone, g)
      this.stage.draw(g)
    }
    this.timing(t0, t1, t2, performance.now(), cols, rows)
  }

  /**
   * 選單開著的時候：會影響畫面的東西跟上一次畫的時候都一樣（不用重畫）？順便記下這一次的。
   * 選單裡、鍵盤改得到的（畫質、密度、顏色、光暈、CRT、燈、自動聲納）、視窗大小、字型載好、背景執行緒剛算好的地形、WebGL 的 context
   * 掉了又還回來，都要重畫。CRT 的閃爍在選單後面停住（世界也停著，看不太出來）
   */
  private still(cols: number, rows: number): boolean {
    const w = this.world
    const { stage } = this
    const { screen } = stage
    const gl = getWebGL()
    let same = this.shownOf === w
    this.shownOf = w
    same = this.keepShown(0, w.t) && same
    same = this.keepShown(1, w.sub.light ? 1 : 0) && same
    same = this.keepShown(2, w.terrain.size) && same
    same = this.keepShown(3, stage.fits) && same
    same = this.keepShown(4, cols * 10000 + rows) && same
    same = this.keepShown(5, QUALITIES.indexOf(this.quality) * 10 + this.density) && same
    same = this.keepShown(6, LOOKS.indexOf(display.look)) && same
    same = this.keepShown(7, (display.glow ? 1 : 0) + (display.crt ? 2 : 0)) && same
    same = this.keepShown(8, screen.atlasVersion) && same
    same = this.keepShown(9, screen.paletteVersion) && same
    same = this.keepShown(10, gl ? (gl.isLost ? -1 : gl.generation) : 0) && same
    same = this.keepShown(11, screen.dpr) && same
    // 船身上的聲納燈
    same = this.keepShown(12, w.autoPing ? 1 : 0) && same
    return same
  }

  /** 記下第 k 個數字，回傳跟上一次是不是一樣 */
  private keepShown(k: number, v: number): boolean {
    const same = this.shown[k] === v
    this.shown[k] = v
    return same
  }

  /** 這一格各花多久（CPU 的時間：GPU 版的「畫」是送指令、傳資料的時間，GPU 實際算多久另外量） */
  private timing(t0: number, t1: number, t2: number, t3: number, cols: number, rows: number): void {
    const a = 0.1
    this.msStep += (t1 - t0 - this.msStep) * a
    this.msRender += (t2 - t1 - this.msRender) * a
    this.msPaint += (t3 - t2 - this.msPaint) * a
    this.ms += (t3 - t0 - this.ms) * a
    this.hud(cols, rows)
    this.scope.update(this.world)
  }

  /**
   * 除錯（?debug 按 K）：同一格用 GPU、CPU 各算一次，比每格挑的字一樣的有幾成。
   * 兩邊的公式一樣，但浮點數的精度、回波記憶的算法（GPU 從最近幾個 ping 直接算，CPU 是一格一格累積的）、
   * 形狀比對的快取（CPU 把形狀量化成 32 階記下來）不同，所以邊界上會有一點點不一樣
   */
  compare(): string {
    const hq = this.quality
    const gpu = hq !== 'orig' ? getGpu() : null
    const { cols, rows } = this.stage.screen
    if (!gpu || hq === 'orig' || cols === 0) return (this.cmp = '比對：要精緻模式、能用 GPU')
    const w = this.world
    const densK = DENSITIES[this.density]
    const st = this.styleOf(hq)
    const pal = this.stage.screen.palette
    // 比的時候兩邊都用算好的地形：平常背景執行緒還沒算好的塊 GPU 版先當成海水（不在主執行緒當場算），
    // CPU 版查距離的時候會當場算，兩邊就不一樣了（不是公式不一樣）
    const farm = w.terrain.farm
    w.terrain.farm = null
    const ok = gpu.render(w, cols, rows, densK, st, pal, display.look, display.glow)
    if (!ok) {
      w.terrain.farm = farm
      return (this.cmp = '比對：GPU 畫不了')
    }
    const g = new Uint16Array(cols * rows)
    gpu.readGlyphs(g)
    w.setEcho(true)
    this.renderer.lean = false
    const f = this.renderer.render(w, cols, rows, densK)
    w.terrain.farm = farm
    const hf = new HiFrame(cols, rows)
    st.paint(f, pal, display.look, hf)
    let same = 0
    let blank = 0
    const byMat = new Map<number, number>()
    const where: string[] = []
    for (let q = 0; q < g.length; q++) {
      if (g[q] === hf.glyph[q]) {
        same++
        continue
      }
      if (g[q] === 0 || hf.glyph[q] === 0) blank++
      byMat.set(f.mat[q], (byMat.get(f.mat[q]) ?? 0) + 1)
      if (where.length < 12) {
        where.push(`(${q % cols},${Math.floor(q / cols)}) GPU「${HI_GLYPHS[g[q]]?.ch}」CPU「${HI_GLYPHS[hf.glyph[q]].ch}」` +
          ` 亮度 ${f.val[q].toFixed(3)} ${f.edge[q] ? '細分' : ''}`)
      }
    }
    const n = g.length
    this.cmp = `GPU／CPU 挑的字 ${((100 * same) / n).toFixed(2)}% 一樣（${n - same} / ${n} 格不同，其中 ${blank} 格是一邊空白）`
    if (hf.bgOn) {
      // 雙色字：背景色差超過 2（8 位元）的格子（浮點數的精度會差 1）
      const bg = new Uint8Array(n * 3)
      gpu.readBg(bg)
      let off = 0
      for (let q = 0; q < n; q++) {
        if (Math.max(Math.abs(bg[3 * q] - hf.bg[3 * q]), Math.abs(bg[3 * q + 1] - hf.bg[3 * q + 1]), Math.abs(bg[3 * q + 2] - hf.bg[3 * q + 2])) > 2) off++
      }
      this.cmp += `；背景色 ${((100 * (n - off)) / n).toFixed(2)}% 一樣`
    }
    const mats = [...byMat].sort((a, b) => b[1] - a[1]).map(([m, c]) => `${MAT_NAME[m] ?? m} ${c}`).join('、')
    console.log(`${this.cmp}\n不同的格子（材質：格數）${mats}\n${where.join('\n')}`)
    this.stage.drawGpu(gpu.out)
    return this.cmp
  }

  private hud(cols: number, rows: number): void {
    const w = this.world
    const now = performance.now()
    if (now - this.hudAt >= HUD_MS) {
      this.hudAt = now
      this.hudText(cols, rows)
    }
    // 船上的警示圖標、搶修的提示（潛水艇的正上方；自由探索、抵達以後藏起來）：跟著船，每一格都要動。
    this.marks.update(w, this.stage.box)
    // 海流的圖標（船的正下方，往水流的方向跑的箭頭）
    this.flow.update(w, this.stage.box)
    this.sink.update(w, this.stage.box)
    this.volt.update(w, this.stage.box)
    this.heat.update(w, this.stage.box)
    this.ear.update(w, this.stage.box, this.heat.shown)
    this.hullMark.update(w, this.stage.box, this.volt.shown)
    this.lootMark.update(w, this.stage.box)
    // 鍵盤：要按的鍵、規則（keys.ts）；觸控：要做的手勢、在哪裡做（gesture-prompt.ts）。另一種的 CSS 藏起來
    this.wheel.update(w, this.stage.box, inputMode() === 'keyboard')
    if (inputMode() === 'keyboard') this.keys.update(w, this.stage.box)
    else this.gest.update(w, this.stage.box, this.touch.repair)
    this.talk.update(w, this.stage.box, this.live())
    this.yiwenMark.update(w, this.stage.box)
    this.lordMark.update(w, this.stage.box, this.heat.shown)
    this.dial.update(w, this.stage.box, inputMode() === 'keyboard', this.dreamTip())
    const inDream = (w.level?.lord?.veil ?? 0) > 0.3
    if (inDream !== this.inDream) {
      this.inDream = inDream
      this.root.classList.toggle('dreaming', inDream)
    }
    const gl = getWebGL()
    // 被拖進夢裡（san 一定是滿的）就收掉：夢是牠給你看的，要清清楚楚，也才看得到紅針
    const lord = w.level?.lord
    if (gl) {
      gl.haze = lord ? Math.max(0, (lord.eyes - 0.08) / 0.92) * (1 - lord.veil) : 0
      // 夢裡整個畫面慢慢晃，轉盤不晃
      gl.roll = lord ? lord.roll : 0
      gl.over = lord ? 1 + DREAM_OVER * lord.center * lord.veil : 1
    }
    this.madView.update(w)
  }

  /**
   * 船殼、船底的一行：壞了幾成（d）；leak 是漏水、抽水寫的字（沒有是空的）。七成以上變紅；滿了（破洞、等著破洞）、斷電了閃；
   * 剛被扣的那一下（at 秒扣了 took）閃白
   */
  private hurtRow(el: HTMLElement, text: HTMLElement, d: number, took: number, at: number, leak: string): void {
    const w = this.world
    const wet = leak !== ''
    setText(text, wet ? leak : `${meter(d)} ${Math.round(d * 100)}%`)
    el.classList.toggle('hidden', !w.level || (d < 0.01 && !wet))
    el.classList.toggle('hot', d >= 0.7 || (wet && (w.blackout || w.faults.has(FAULT.BREACH))))
    el.classList.toggle('off', d >= 1 || (wet && w.blackout))
    el.classList.toggle('hit', w.t - at < 0.35 && took > 0.01)
  }

  /**
   * 儀表的文字（深度、馬達、船殼、船底、打撈、據點、除錯的毫秒數）：每 HUD_MS 毫秒更新一次就好。
   * 每一格都改的話每一格都要重新排版（手機上每格多花一兩毫秒），還一直組新的字串（配置記憶體，累積到一定量就要停下來回收）
   */
  private hudText(cols: number, rows: number): void {
    const w = this.world
    const s = w.sub
    // 整數就好（小數點一直跳，眼睛會被拉過去）；航速、聲納的倒數、第幾個 ping、波前到多遠都拿掉了：畫面上看得到
    setText(this.depth, `${(depth0(w) - s.y).toFixed(0)} m`)
    // 馬達：油門（照船頭的方向，往前是正的）× 推力剩幾成（故障、結冰、進水、斷電會變小：按到底也到不了最右邊）
    const mk = Math.round(s.throttle * s.face * w.thrustK * MOTOR_N)
    setText(this.motor, MOTOR[Math.max(-MOTOR_N, Math.min(MOTOR_N, mk)) + MOTOR_N])
    // 自由探索放著不管會自動駕駛：那時候多一行，告訴你船不是自己亂跑
    this.helmRow.classList.toggle('hidden', !!w.level || !w.autopilot)
    // 船殼（撞岩壁、火山彈、被千眼咬）、船底（熱泉、火山從下面噴）的損傷各一行，壞了才出現，不會消退。
    // 漏水的那一邊改成寫進水幾 %（斷電了才補好的話寫點火），補好以後抽水的時候寫排水幾 %
    const F = w.faults
    const breach = F.has(FAULT.BREACH)
    const fl = Math.round(w.flood * 100)
    const leak = breach ? `${F.igniting ? '點火' : F.low ? '裂開' : '破洞'} 進水 ${fl}%` : fl > 0 ? `排水 ${fl}%` : ''
    this.hurtRow(this.hullRow, this.hull, w.dent, w.dentHit, w.dentT, F.low ? '' : leak)
    this.hurtRow(this.bellyRow, this.belly, w.belly, w.bellyHit, w.bellyT, F.low ? leak : '')
    // 打撈：發現過才出現（一開始就寫 0／5 的話不知道在講什麼）；船上有鋼板的話寫幾片
    const S = w.level?.salvage
    const seen = S !== undefined && (S.taken > 0 || S.found > 0)
    this.lootRow.classList.toggle('hidden', !seen)
    if (seen) setText(this.loot, `${S.taken}／${S.all}` + (S.plates > 0 ? `　鋼板 ${S.plates}` : ''))
    this.relics.update(w)
    // 井主：瘋了幾成、還有多少酒（沒有井主的關卡不出現；解完夢就用不到了；酒先拔掉了）
    const lord = w.level?.lord
    this.sanRow.classList.toggle('hidden', !lord || lord.san < 0.005)
    this.boozeRow.classList.toggle('hidden', !WINE_ON || !lord || lord.over)
    if (lord) {
      setText(this.san, `${meter(lord.san)} ${Math.round(lord.san * 100)}%`)
      setText(this.booze, `${meter(Math.min(1, lord.booze))} ${Math.round(lord.booze * 100)}%`)
      this.sanRow.classList.toggle('hot', lord.san >= 0.7)
      this.boozeRow.classList.toggle('hit', w.t - lord.gulpT < 0.5 || w.t - lord.pourT < 0.5)
    }
    // 當機、斷電、電壓太高：小地圖整個暗掉，海圖也叫不出來（World.mapDown；電壓退到 VOLT_NOMAP 以下先恢復，比 ping 早）
    this.mapBtn.classList.toggle('dead', w.mapDown)
    this.switches.update(w)
    // 觸控的燈按鈕：被異文抓住、放開的時候燈會自己關、自己開
    this.touch.lightBtn.classList.toggle('on', s.light)
    // 自由探索、鍵盤：一開始的幾秒左下角提示按鍵（關卡的開場說明裡有）
    setText(this.hint, inputMode() === 'keyboard' && !w.level && w.t < HINT_T ? HINT : null)
    this.levelHud()
    const gpu = this.path === 'GPU' ? getGpu() : null
    const gms = gpu && !Number.isNaN(gpu.gpuMs) ? `  GPU 算 ${gpu.gpuMs.toFixed(2)} ms` : ''
    setText(this.perf, this.debug
      ? (this.path === 'GPU'
        ? `${cols}×${rows}  GPU  CPU ${this.ms.toFixed(1)} ms（模擬 ${this.msStep.toFixed(1)} + 送指令 ${this.msRender.toFixed(1)} + 畫上去 ${this.msPaint.toFixed(1)}）${gms}`
        : `${cols}×${rows}  CPU  ${this.ms.toFixed(1)} ms（模擬 ${this.msStep.toFixed(1)} + 畫 ${this.msRender.toFixed(1)} + 挑字 ${this.msPaint.toFixed(1)}）`) +
        `\n${this.fps.toFixed(0)} fps  最慢一格 ${(this.worst * 1000).toFixed(0)} ms  當場算地形 ${w.terrain.syncBuilds} 次` +
        `\n${this.farmText()}` +
        `\nt=${w.t.toFixed(2)} 寬 ${w.viewW.toFixed(0)} m  取樣點 ${(this.mps * 100).toFixed(1)} cm  ping ${w.pings.length}  地形塊 ${w.terrain.size}` +
        `  聲速 ${SPEED} m/s` + (this.cmp ? `\n${this.cmp}` : '')
      : null)
  }

  /** 除錯：地形是誰算的、背景執行緒一塊算多久（手機上追不追得上；追不上的話「當場算地形」會一直變多） */
  private farmText(): string {
    const lite = this.lite ? '簡化' : '完整'
    const f = farmInfo()
    if (!this.world.terrain.farm) {
      return `地形（${lite}）主執行緒算：${f.workers === 0 ? '開不了背景執行緒' : f.dead ? '背景執行緒出錯了' : '沒有交給背景執行緒'}`
    }
    return `地形（${lite}）背景 ${f.workers} 條：${f.built} 塊 平均 ${f.avgMs.toFixed(0)} ms 最慢 ${f.maxMs.toFixed(0)} ms 在算 ${f.busy}`
  }

  /** 關卡的儀表：還有多遠、據點在哪個方向、開始和抵達的說明 */
  private levelHud(): void {
    const w = this.world
    const lv = w.level
    if (!lv) return
    const s = w.sub
    this.prog = lv.reached(s.x, s.y, this.prog)
    const b = lv.plan.home
    // 夢沒有醒：假的那幾秒箭頭也在燒，指著那條假的路
    const C = lv.lord?.curse
    const lie = C !== undefined && C.lying
    const a = lie ? Math.atan2(C.s, C.c) : Math.atan2(b.y + HOME_MID * b.s - (s.y + BODY_MID), b.x - s.x)
    if (lie !== this.lying) {
      this.lying = lie
      this.goalEl.classList.toggle('lie', lie)
    }
    // 到了就不用箭頭（進港的時候船在門前面，箭頭會一直轉）
    setText(this.goalArrow, lv.done ? '' : ARROWS[(((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8)])
    setText(this.goalLeft, lv.done ? '到了' : `${Math.max(0, lv.length - this.prog).toFixed(0)} m`)
    const pct = lv.done ? 100 : Math.min(100, Math.round((100 * this.prog) / lv.length))
    if (pct !== this.goalPct) {
      this.goalPct = pct
      this.goalFill.style.width = `${pct}%`
    }
    if (this.ticksOn !== lv.mark) {
      this.ticksOn = lv.mark
      this.ticks.forEach((el, k) => el.classList.toggle('on', k <= lv.mark))
    }
    const kb = inputMode() === 'keyboard'
    let tip: string | null
    // 選單沒開的時候按 R、N（選單開著的話寫在按鈕上）
    if (this.armed !== null && !this.menuOpen) {
      setText(this.banner, `再按一次 ${this.armed === 'new' ? 'N 換地形' : 'R 重來'}　${LOSE_ALL}`)
    } else if (lv.done) {
      setText(this.banner, null)
      this.showCard()
    } else if (lv.coach) {
      // 新手關：現在該講的那一句（按著選單、還沒輪到的時候是空的）
      setText(this.banner, lv.coach.tip === TIP.NONE ? null : (kb ? COACH_KEYS : COACH_TOUCH)[lv.coach.tip])
    } else if (lv.lord?.state === LORD.FRAY) {
      // 千眼的媽媽正在趕走井主（core/level/feud.ts）：這時候沒有要教的，字不要擋住畫面
      setText(this.banner, null)
    } else if ((tip = this.eyesTip(kb) ?? this.relicTip(kb) ?? this.gemTip() ?? this.lordTip(kb)) !== null) {
      setText(this.banner, tip)
    } else if (lv.eyes.length > 1 ? w.t < PACK_T && this.prog < PACK_R : w.t < INTRO_T && this.prog < INTRO_R) {
      // 開場只講要去哪裡，一行、開一下就收起來：按鍵在選單裡（鍵盤 Esc），危險、故障遇到的時候船上的圖標、按鍵提示（手勢）會教。
      // 這一關有兩、三隻千眼：多一行先講。手機還不是從主畫面打開的：多一行，加到主畫面就能全螢幕
      // （步驟在選單裡，只寫在選單的話沒人會去找）。兩個都有的話只講千眼：加到主畫面，載入的時候寫過了
      const go = kb ? '開到海底據點　Esc 看按鍵' : '開到海底據點'
      setText(this.banner, lv.eyes.length > 1 ? `${go}\n${packLine(lv.eyes.length)}` : lv.lord && WINE_ON ? `${go}\n${WINE_LINE}` : !kb && this.addHome ? INTRO_HOME : `${go}\n路過的粉紅色信標會記住進度`)
    } else setText(this.banner, null)
  }

  /** 抵達了：記下成績、出現卡片（這一局只做一次） */
  private showCard(): void {
    const w = this.world
    const lv = w.level
    const r = lv?.result
    if (!r || this.carded === w) return
    // 先看船開進船塢、門關上鎖好（world.ts 的 berth），再出現
    if (!this.skipDock && !(w.t > lv.lockT + CARD_WAIT)) return
    this.carded = w
    const best = bestOf(r.id)
    // 自動駕駛、除錯的網址（從半路開始…）不算紀錄
    const fresh = this.remember && !this.botOn ? saveResult(r) : { time: false, stars: false }
    // 新手關畢業了：下次打開直接是正式關卡
    if (this.mode === 'train') this.keep({ mode: 'level' })
    if (this.mode === 'level' && this.remember) dropSave()
    this.card.show(r, best, fresh, w.blackouts)
    this.syncButtons()
  }

  destroy(): void {
    this.stage.destroy()
    this.scope.destroy()
    this.chartView.destroy()
    this.sound.disable()
    document.removeEventListener('visibilitychange', this.onHide)
    for (const f of this.off) f()
    this.touch.destroy()
  }
}
