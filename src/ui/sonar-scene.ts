/**
 * 潛水艇聲納的畫面：ASCII 畫面 + 疊在上面的儀表（深度、航速、聲納、小聲納螢幕 scope.ts）+ 下面的控制列。
 *
 * 兩種模式（控制列的「模式」按鈕）：
 *   自由探索  一直往右的峽谷，放著不管會自動駕駛
 *   關卡      core/level/：照種子產生的洞穴，從起點開到信標（目的地）。路上有熱泉、火山、冰層、混濁的水；
 *             儀表多一塊「目的地」（還有多遠、方向、時間），附近有危險的時候畫面上出現警告。R 重來、N 換一個地形。
 *             出故障（core/fault.ts）的時候船上壞掉的地方閃 /!\（marks.ts）、船的正上方出現按鍵提示（keys.ts），
 *             每一種故障這一關第一次出現的時候下面的搶修面板說明幾秒：方向鍵、空白鍵剛按下去的那一下拿去修（World.press）
 *
 *   鍵盤  空白鍵 發聲納（ping）、方向鍵 駕駛（自由探索放開 8 秒回到自動駕駛）、P 自動聲納 開／關、L 探照燈 開／關、
 *         M 聲音 開／關（預設關，platform/audio.ts）、
 *         Q 畫質（原本／精緻模式的幾種字，core/hifi.ts）、D 密度（格子多密）、C G V 畫面設定（顏色、光暈、CRT）
 *   觸控  下面的按鈕（方向按住不放）
 *
 * 畫質、密度跟 ../ascii_baseball 一樣：
 *   畫質  原本 = 16 個亮度字 + 描邊的字（core/classic.ts）；其他是精緻模式（core/hifi.ts，要 WebGL）：
 *         ASCII 70 階、擴充字元、點字、方塊，每格 2 × 4 個取樣點挑形狀最像的字。預設 ASCII 70 階（沒有 WebGL 就是原本的）
 *   密度  格子的欄數、列數乘 1、1.5、2、2.5 倍：看到的範圍一樣，字變小、取樣點變小，
 *         所以波前、岩壁的輪廓變細，潛水艇的污漬、鉚釘畫得出來（core/render.ts、core/sub.ts 照取樣點大小決定畫多細）。
 *         預設 2.5×；沒有 WebGL（Canvas 2D 一格一格畫，格子多會很卡）預設 1×
 *
 * 精緻模式能用 GPU 的話整個在 GPU 上算（platform/gpu/：光、回波、波前、潛水艇、海雪、挑字、光暈都是 shader），
 * CPU 只走世界、傳幾 KB 的資料；不能用（沒有 EXT_color_buffer_float、?gpu=0）就用 CPU 版（core/render.ts + core/hifi.ts）
 * 算好再上傳。原本的畫質一律是 CPU 版。
 *
 * 網址參數（除錯、截圖用）：?hi=ascii 畫質（orig ascii ext braille octant）、?dens=2 密度、?cols=100 最多幾欄、
 * ?seed=3 地形、?x=500 從哪裡出發、?t=12 先跑幾秒、?pause 暫停、?noping 不自動發聲納、?dark 關探照燈、?debug 顯示每格花多久、
 * ?gpu=0 精緻模式也用 CPU 算（比對、找問題用）。?debug 的時候按 K 把這一格 GPU、CPU 挑的字比一次（結果在畫面左下、console）。
 * 關卡：?level 隨機抽一個地形、?level=7 地形 7、?at=400 直接放到路線上 400 公尺的地方、?bot 照路線自動開（看開不開得到終點）、
 * ?fault=flip,tangle,ice=0.6（&sev=3）直接讓它故障。?lite=1 簡化的地形（手機預設開；?lite=0 關）
 */
import { Classic } from '../core/classic'
import { EDGE_GLYPHS } from '../core/edge'
import { CHARS, Grid, MAT } from '../core/grid'
import { GLYPHS as HI_GLYPHS, HiFrame, HiStyle, PRESETS, presetByKey, type HiKey } from '../core/hifi'
import { Renderer } from '../core/render'
import { echoNotes, RANGE, SPEED } from '../core/sonar'
import { World } from '../core/world'
import { FAULT, FAULT_NAME, SEV_NAME, type FaultKey } from '../core/fault'
import { RouteBot } from '../core/level/level'
import { BODY_MID, LEVEL_1, planLevel } from '../core/level/plan'
import { Sound } from '../platform/audio'
import { getGpu, prepareGpu } from '../platform/gpu/renderer'
import { glyphCovers } from '../platform/hifi-atlas'
import { isHandheld } from '../platform/immersive'
import { bindButton, inputMode, onInputMode } from '../platform/input'
import { cycleLook, display, LOOK_NAME, onDisplay, toggleCrt, toggleGlow } from '../platform/settings'
import { farmInfo, farmTerrain } from '../platform/terrain-farm'
import { getWebGL } from '../platform/webgl'
import { KeyPrompt } from './keys'
import { GesturePrompt } from './gesture-prompt'
import { FaultMarks } from './marks'
import { Scope } from './scope'
import { h, setText, Stage } from './stage'
import { TouchControls } from './touch-ui'

/** 材質的名字（除錯用） */
const MAT_NAME: string[] = []
for (const [k, v] of Object.entries(MAT)) MAT_NAME[v] = k
const GLYPHS = CHARS + "()/\\_|'`,<>o.·" + EDGE_GLYPHS
/** 密度：格子的欄數、列數乘幾倍（字跟著變小） */
const DENSITIES = [1, 1.5, 2, 2.5]
type Quality = 'orig' | HiKey
const QUALITIES: Quality[] = ['orig', ...PRESETS.map((p) => p.key)]
const QUALITY_NAME = (q: Quality): string => (q === 'orig' ? '原本' : presetByKey(q)!.name)
/** 畫面上的深度 = 這個減掉世界座標的 y（地形在 y = 0 附近上下起伏） */
const DEPTH0 = 420
/**
 * 儀表的文字多久更新一次（毫秒）：大約一秒 12 次，數字看起來一樣是即時的。
 * 船上的圖標、搶修提示（跟著船動的）照樣每一格更新
 */
const HUD_MS = 80
const STEER: Record<string, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] }
/** 信標在哪個方向（右邊開始逆時針，每 45° 一個） */
const ARROWS = ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘']
/** 秒 → 分:秒.十分之一秒 */
const clock = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`
/** 進度條多長（格） */
const BAR_N = 16
/** 搶修面板裡故障的順序（最要緊的先：破洞一直在進水） */
const FAULT_ORDER = [FAULT.BREACH, FAULT.FREEZE, FAULT.FLIP, FAULT.JAM, FAULT.TANGLE, FAULT.POWER]
/** 搶修面板的說明：每一種故障這一關第一次出現的時候顯示幾秒 */
const EXPLAIN_T = 7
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
/** 進度條：[████····] */
const bar = (p: number, n = BAR_N): string => {
  const k = Math.max(0, Math.min(n, Math.round(p * n)))
  return '[' + '█'.repeat(k) + '·'.repeat(n - k) + ']'
}

/**
 * 隨機的地形種子（1～99999）：每一局的地形不一樣。地形本身還是照種子決定性地產生（同一個種子每次都一樣），
 * 只有「這一局玩哪一個」是隨機的，所以放在畫面這一層（core 不用 Math.random）
 */
function randomSeed(): number {
  return 1 + Math.floor(Math.random() * 99999)
}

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
  /** 關卡模式的地形（null = 自由探索）；上一次玩的關卡（切回關卡模式用） */
  private levelSeed: number | null = null
  /** 上一次玩的地形（切回關卡模式用）：一開始隨機抽一個，每一局的地形才不一樣 */
  private lastLevel = randomSeed()
  /** ?bot：照路線開的自動駕駛 */
  private botOn = false
  /** 簡化的地形（手機預設開；?lite=0 關、?lite=1 開）：一塊地形少算四分之三（見 Terrain 的 coarse） */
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
  private held = new Set<string>()
  private sound = new Sound()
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
  // HUD
  private depth = h('span', { class: 'v' })
  private speed = h('span', { class: 'v' })
  private helm = h('span', { class: 'v' })
  /** 船殼溫度（關卡：火山會讓船過熱停機）；自由探索的時候整行藏起來 */
  private temp = h('span', { class: 'v' })
  private tempRow!: HTMLElement
  private hull = h('span', { class: 'v' })
  private hullRow!: HTMLElement
  private sonarMode = h('span', { class: 'v' })
  private pingNo = h('span', { class: 'v' })
  private front = h('span', { class: 'v' })
  private pingLamp = h('div', { class: 'ping-lamp' }, 'PING')
  private hint = h('div', { class: 'hint' })
  // 關卡
  private goalLeft = h('span', { class: 'v' })
  private goalArrow = h('span', { class: 'arrow' })
  private goalTime = h('span', { class: 'v' })
  private goalProg = h('span', { class: 'v' })
  private goalTitle = h('span', {})
  private goalPanel: HTMLElement
  private warnEl = h('div', { class: 'warn' })
  /** 這一格的警告（關卡；沒有是 null） */
  private warnText: string | null = null
  /** 觸控的警告只寫冒號前面的短句（手機橫拿畫面很矮，整句會蓋住畫面）；警告變了才重切 */
  private warnFull: string | null = null
  private warnShort: string | null = null
  /** 搶修面板（每一種故障這一關第一次出現的時候說明幾秒：壞了什麼、怎麼修；要按的鍵在船的正上方：keys.ts） */
  private repairEl = h('div', { class: 'repair' })
  private keys = new KeyPrompt()
  /** 觸控：搖桿、右手的按鈕、觸控板的手勢（touch-ui.ts）；手勢提示畫在船的正上方（gesture-prompt.ts） */
  private touch: TouchControls
  private gest = new GesturePrompt()
  /** 搖桿推多少（-1～1，y 往上是正的）：跟按著的方向鍵加起來 */
  private stickX = 0
  private stickY = 0
  /** 觸控的選單（畫面設定、模式、重來）打開的時候暫停 */
  private menuOpen = false
  /** 直的畫面：觸控的時候蓋一層「轉成橫的」，同時暫停 */
  private portrait = matchMedia('(orientation: portrait)')
  private marks = new FaultMarks()
  /** 分段載入（startLoading()）：做到哪一段（0 字型、1 GPU、2 字的表、3 地形）、那一段做了幾成；null = 好了 */
  private loading: { first: boolean; stage: number; frac: number } | null = null
  private loadTitle = h('div', { class: 'ltitle' })
  private loadBar = h('div', { class: 'lbar' })
  private loadWhat = h('div', { class: 'lwhat' })
  private loadEl = h('div', { class: 'loading', 'aria-live': 'polite' },
    h('div', { class: 'lbox' }, this.loadTitle, this.loadBar, this.loadWhat))
  private sonarPanel!: HTMLElement
  private banner = h('div', { class: 'banner' })
  private modeBtn = h('button', { class: 'btn small', title: '自由探索／關卡' })
  private restartBtn = h('button', { class: 'btn small', title: 'R：重來' }, '重來')
  private newBtn = h('button', { class: 'btn small', title: 'N：換一個地形' }, '換地形')
  private perf = h('div', { class: 'perf' })
  private pingBtn = h('button', { class: 'btn ping', title: '空白鍵：發聲納' }, 'PING')
  private autoBtn = h('button', { class: 'btn small auto', title: 'P：自動聲納' })
  private lightBtn = h('button', { class: 'btn small light', title: 'L：探照燈' })
  private soundBtn = h('button', { class: 'btn small', title: 'M：聲音' })
  private qualityBtn = h('button', { class: 'btn small', title: 'Q：畫質' })
  private densityBtn = h('button', { class: 'btn small', title: 'D：密度（格子多密）' })
  private lookBtn = h('button', { class: 'btn small', title: 'C：顏色' })
  private glowBtn = h('button', { class: 'btn small', title: 'G：光暈' })
  private crtBtn = h('button', { class: 'btn small', title: 'V：CRT 濾鏡' })
  private offDisplay: () => void
  private offInput: () => void

  constructor() {
    const q = new URLSearchParams(location.search)
    this.debug = q.has('debug')
    // 除錯時可以從 console 叫它（例如 __sonar.compare()）
    if (this.debug) (globalThis as unknown as { __sonar?: SonarScene }).__sonar = this
    if (q.has('cols')) this.maxCols = Math.max(40, Number(q.get('cols')) || 220)
    const hq = q.get('hi') as Quality | null
    if (hq && QUALITIES.includes(hq)) this.quality = hq
    this.gpuOn = q.get('gpu') !== '0'
    // 手機、平板：2.5× 的格子太多（iPhone 12 Pro 也跑不順），先用 1.5×（還是可以自己調）
    if (isHandheld()) this.density = DENSITIES.indexOf(1.5)
    // 沒有 WebGL：Canvas 2D 一格一格畫，2.5× 的格子數（6 倍多）會很卡，先用 1×（還是可以自己調）
    if (!getWebGL()) this.density = 0
    if (q.has('dens')) {
      const k = DENSITIES.indexOf(Number(q.get('dens')))
      if (k >= 0) this.density = k
    }
    this.seed = Number(q.get('seed')) || 1
    this.startX = Number(q.get('x')) || 0
    const lv = q.get('level')
    // ?level=7 玩地形 7（可以重玩同一個）；只有 ?level 的話隨機抽一個
    if (lv !== null) this.levelSeed = this.lastLevel = Math.floor(Number(lv)) >= 1 ? Math.floor(Number(lv)) : randomSeed()
    this.botOn = q.has('bot')
    this.lite = q.has('lite') ? q.get('lite') !== '0' : isHandheld()
    this.world = this.newWorld()
    if (this.world.level && q.has('at')) {
      const s = Math.max(0, Number(q.get('at')) || 0)
      const p = { x: 0, y: 0 }
      this.world.level.pointAt(s, p)
      this.world.teleport(p.x, p.y, this.world.level.faceAt(s))
      this.prog = s
      if (this.bot) this.bot.s = s
    }
    if (q.has('noping')) this.world.autoPing = false
    if (q.has('dark')) this.world.sub.light = false
    if (q.has('pause')) this.playing = false
    // 除錯：?fault=flip,tangle,ice=0.6（&sev=3）直接讓它故障，看樣子、比 GPU 和 CPU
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

    // 控制列
    const pad = h('div', { class: 'group pad' })
    for (const [name, label, aria] of [['left', '◀', '後退'], ['up', '▲', '上浮'], ['down', '▼', '下潛'], ['right', '▶', '前進']] as const) {
      const b = h('button', { class: 'btn icon', 'aria-label': aria }, label)
      this.bindHold(b, name)
      pad.append(b)
    }
    const controls = h('div', { class: 'controls' },
      h('div', { class: 'row' },
        h('div', { class: 'group' }, pad, this.pingBtn, this.autoBtn, this.lightBtn, this.soundBtn),
        h('div', { class: 'group' }, this.modeBtn, this.restartBtn, this.newBtn),
        h('div', { class: 'group display' }, this.qualityBtn, this.densityBtn, this.lookBtn, this.glowBtn, this.crtBtn)))
    const row = (label: string, v: HTMLElement): HTMLElement => h('div', { class: 'gauge' }, h('span', { class: 'k' }, label), v)
    this.goalPanel = h('div', { class: 'panel goal' }, h('div', { class: 'title' }, this.goalTitle, this.goalArrow),
      row('還有', this.goalLeft), row('進度', this.goalProg), row('時間', this.goalTime))
    const hud = h('div', { class: 'hud' },
      h('div', { class: 'top' },
        h('div', { class: 'panel nav' }, row('深度', this.depth), row('航速', this.speed), row('駕駛', this.helm),
          (this.tempRow = row('船溫', this.temp)), (this.hullRow = row('船殼', this.hull))),
        this.goalPanel,
        (this.sonarPanel = h('div', { class: 'panel sonar' }, h('div', { class: 'title' }, '主動聲納', this.pingLamp),
          row('模式', this.sonarMode), row('ping', this.pingNo), row('波前', this.front), this.scope.el))),
      this.marks.el, this.gest.ring, this.keys.el, this.gest.el, this.warnEl, this.repairEl, this.banner, this.hint, this.perf)
    this.touch = new TouchControls({
      world: () => this.world,
      live: () => this.live(),
      stick: (x, y) => {
        this.stickX = x
        this.stickY = y
        this.steer()
      },
      // 觸控的 PING 只發聲納：要抓時機的故障在觸控板上用手勢修（載入中不發：聲納會一下子把沒算的地形全算完）
      ping: () => {
        if (!this.loading) this.world.ping()
      },
      light: () => this.toggleLight(),
      auto: () => this.toggleAuto(),
      menu: () => this.toggleMenu(),
      idle: () => this.toggleMenu(false),
    })
    // 直的手機：轉成橫的（鎖不了方向的瀏覽器，見 platform/immersive.ts）
    const rotate = h('div', { class: 'rotate', 'aria-live': 'polite' },
      h('pre', { 'aria-hidden': 'true' }, '┌────┐\n│░░░░│\n│░░░░│\n│░░░░│\n│░░░░│\n│ ── │\n└────┘'),
      h('div', {}, '橫著拿'))
    this.root = h('div', { class: 'scene' },
      h('div', { class: 'view' }, this.stage.el, hud, this.touch.el, this.loadEl), controls, rotate)

    // PING 鈕跟空白鍵一樣：有要抓時機的故障就拿去修，不然發聲納
    bindButton(this.pingBtn, () => {
      if (!this.loading) this.world.action()
    })
    bindButton(this.autoBtn, () => this.toggleAuto())
    bindButton(this.lightBtn, () => this.toggleLight())
    bindButton(this.soundBtn, () => this.toggleSound())
    bindButton(this.qualityBtn, () => this.cycleQuality())
    bindButton(this.densityBtn, () => this.cycleDensity())
    bindButton(this.lookBtn, () => cycleLook())
    bindButton(this.glowBtn, () => toggleGlow())
    bindButton(this.crtBtn, () => toggleCrt())
    bindButton(this.modeBtn, () => this.toggleMode())
    bindButton(this.restartBtn, () => this.restart())
    bindButton(this.newBtn, () => this.nextLevel())
    if (!getWebGL()) {
      this.crtBtn.remove()
      this.qualityBtn.remove() // 精緻模式只能用 WebGL 畫
      this.quality = 'orig'
    }
    this.offDisplay = onDisplay(() => this.syncButtons())
    this.offInput = onInputMode((m) => {
      this.syncHint()
      // 換成鍵盤：搖桿、觸控板的手指全部放開，選單關掉（鍵盤的控制列回到下面）
      if (m === 'keyboard') {
        this.touch.releaseAll()
        this.toggleMenu(false)
      }
    })
    this.syncButtons()
    this.syncHint()
    this.startLoading(true)
  }

  /**
   * 照現在的模式建一個新的世界（自由探索：?seed、?x；關卡：levelSeed）。附近的地形先不算：
   * 分段載入（loadStep()）每一格算一點，算好了才開始
   */
  private newWorld(): World {
    this.prog = 0
    // 地形交給背景執行緒算（terrain-farm.ts；開不了的話照舊在這裡每一格慢慢算）
    if (this.levelSeed === null) {
      this.bot = null
      const w = new World(this.seed, this.startX, undefined, true, this.lite)
      farmTerrain(w.terrain, this.seed, null)
      return w
    }
    const plan = planLevel(this.levelSeed)
    const w = new World(this.levelSeed, 0, plan, true, this.lite)
    farmTerrain(w.terrain, this.levelSeed, plan)
    this.bot = this.botOn ? new RouteBot(w.level!) : null
    return w
  }

  /** 重來：同一個模式、同一個地形從頭開始（自動聲納、探照燈照現在的設定） */
  private restart(): void {
    const old = this.world
    const w = this.newWorld()
    w.autoPing = old.autoPing
    w.sub.light = old.sub.light
    this.world = w
    this.heard = w.pingCount
    this.notes.length = 0
    this.scope.reset()
    this.steer()
    this.syncButtons()
    this.syncHint()
    this.startLoading(false)
  }

  /**
   * 開始分段載入：第一次（量字型、編 GPU 的 shader、建挑字的表、算地形）整個畫面蓋住；
   * 之後（換模式、換地形、重來）只要算新的地形，上一格的畫面留著、蓋一層半透明的進度
   */
  private startLoading(first: boolean): void {
    this.loading = { first: first || this.loading?.first === true, stage: first ? 0 : 3, frac: 0 }
    this.loadEl.classList.toggle('first', this.loading.first)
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
        if (L.frac < 1) break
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
    setText(this.loadTitle, this.levelSeed === null ? '自由探索' : `關卡　地形 #${this.levelSeed}`)
  }

  /** 換模式：自由探索 ↔ 關卡（回到上一次玩的地形） */
  private toggleMode(): void {
    this.levelSeed = this.levelSeed === null ? this.lastLevel : null
    this.restart()
  }

  /**
   * 關卡換一個地形：隨機抽一個種子（以前是種子 + 1，每一局的順序都一樣：連著幾個剛好都往左就一直往左）。
   * 畫面上看得到種子，?level=種子 可以再玩一次同一個
   */
  private nextLevel(): void {
    if (this.levelSeed === null) return
    let seed = randomSeed()
    while (seed === this.levelSeed) seed = randomSeed()
    this.levelSeed = this.lastLevel = seed
    this.restart()
  }

  /** 方向按鈕：按住的時候算有按著那個方向鍵 */
  private bindHold(btn: HTMLElement, name: string): void {
    const up = (): void => {
      btn.classList.remove('pressed')
      this.keyUp(name)
    }
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      btn.setPointerCapture(e.pointerId)
      btn.classList.add('pressed')
      this.held.add(name)
      this.steer()
      if (!this.loading) this.world.press(name as FaultKey)
    })
    btn.addEventListener('pointerup', up)
    btn.addEventListener('pointercancel', up)
    btn.addEventListener('lostpointercapture', up)
    btn.tabIndex = -1
    btn.addEventListener('click', (e) => e.preventDefault())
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

  private syncButtons(): void {
    const w = this.world
    setText(this.autoBtn, w.autoPing ? `自動聲納 ${w.autoEvery} 秒` : '自動聲納 關')
    setText(this.lightBtn, w.sub.light ? '探照燈 開' : '探照燈 關')
    this.touch.lightBtn.classList.toggle('on', w.sub.light)
    this.touch.autoBtn.classList.toggle('on', w.autoPing)
    setText(this.soundBtn, this.sound.on ? '聲音 開' : '聲音 關')
    setText(this.qualityBtn, `畫質 ${QUALITY_NAME(this.quality)}`)
    setText(this.densityBtn, `密度 ${DENSITIES[this.density]}×`)
    setText(this.lookBtn, LOOK_NAME[display.look])
    setText(this.glowBtn, display.glow ? '光暈 開' : '光暈 關')
    setText(this.crtBtn, display.crt ? 'CRT 開' : 'CRT 關')
    const lv = this.levelSeed !== null
    setText(this.modeBtn, lv ? '模式 關卡' : '模式 自由探索')
    this.restartBtn.classList.toggle('empty', !lv)
    this.newBtn.classList.toggle('empty', !lv)
    this.goalPanel.classList.toggle('empty', !lv)
    setText(this.goalTitle, lv ? `信標　地形 #${this.levelSeed}` : null)
    if (!lv) {
      setText(this.warnEl, null)
      setText(this.banner, null)
    }
  }

  private syncHint(): void {
    setText(this.hint, inputMode() === 'keyboard'
      ? '空白鍵 發聲納　方向鍵 駕駛　P 自動聲納　L 探照燈　M 聲音　Q 畫質　D 密度' +
        (this.levelSeed !== null ? '　R 重來　N 換地形' : '')
      : null)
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

  /** 換畫質：原本 → 精緻模式的幾種字（core/hifi.ts） */
  private cycleQuality(): void {
    if (!getWebGL()) return
    this.quality = QUALITIES[(QUALITIES.indexOf(this.quality) + 1) % QUALITIES.length]
    this.syncButtons()
  }

  /** 換密度：格子的欄數、列數乘幾倍 */
  private cycleDensity(): void {
    this.density = (this.density + 1) % DENSITIES.length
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

  /** 原本的畫質：描邊的字的形狀照瀏覽器的字型量（第一次用到才量） */
  private classicOf(): Classic {
    this.classic ??= new Classic(getWebGL() ? glyphCovers() : null)
    return this.classic
  }

  key(name: string): boolean {
    if (name in STEER) {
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
    else if (name === 'd') this.cycleDensity()
    else if (name === 'c') cycleLook()
    else if (name === 'g') toggleGlow()
    else if (name === 'v' && getWebGL()) toggleCrt()
    else if (name === 'r') this.restart()
    else if (name === 'n' && this.levelSeed !== null) this.nextLevel()
    else if (name === 'enter' && this.debug) this.playing = !this.playing
    else if (name === 'k' && this.debug) this.compare()
    else return false
    return true
  }

  keyUp(name: string): void {
    if (!this.held.delete(name)) return
    this.steer()
  }

  /** 視窗失去焦點：放開所有方向（不然 keyup 收不到，潛水艇會一直往那邊開）、搖桿、觸控板的手指 */
  releaseAll(): void {
    this.held.clear()
    this.touch.releaseAll()
    this.steer()
  }

  /**
   * 遊戲在跑嗎：沒暫停（?debug 的 Enter）、觸控的選單沒開、不是直的拿著（觸控的時候蓋著「橫著拿」）。
   * 停著的時候世界不走，觸控板的手勢也不算
   */
  private live(): boolean {
    return this.playing && !this.loading && !this.menuOpen && !this.blocked()
  }

  /** 觸控、直的拿著：蓋著「橫著拿」（CSS 照同一個條件顯示），不用畫 */
  private blocked(): boolean {
    return this.portrait.matches && inputMode() === 'touch'
  }

  /** 觸控的選單（畫面設定、模式、重來；鍵盤的時候是下面那一排控制列）：打開的時候暫停，搖桿、手指放開 */
  private toggleMenu(open = !this.menuOpen): void {
    if (open === this.menuOpen) return
    this.menuOpen = open
    this.root.classList.toggle('menu', open)
    if (open) this.touch.releaseAll()
  }

  frame(now: number): void {
    if (this.prevNow !== null) {
      const gap = now - this.prevNow
      this.fps += (1 / Math.max(gap, 1e-3) - this.fps) * 0.05
      this.worstNow = Math.max(this.worstNow, gap)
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
    if (this.live() && this.last !== null) {
      let dt = Math.min(0.1, now - this.last)
      // 一步最多 1/30 秒（卡一下的時候分幾步走，碰撞才準）
      while (dt > 1e-6) {
        const s = Math.min(dt, 1 / 30)
        this.bot?.drive(w)
        w.step(s)
        dt -= s
      }
    }
    this.last = now
    // 觸控的搶修：冰的裂痕癒合、按住重新開機充電（照世界走了多久：暫停的時候不動）；搖桿旁邊的提示、震動
    this.touch.repair.step(w, w.t - wt)
    this.touch.update(w)
    this.listen()
    // 直的拿著：蓋著「橫著拿」，不用畫
    if (this.blocked()) return
    const t1 = performance.now()
    this.stage.update()
    const { cols, rows } = this.stage.screen
    if (cols === 0 || rows === 0) return
    const densK = DENSITIES[this.density]
    // 精緻模式：能用 GPU 就整個在 GPU 上算（這裡只送指令、傳一點資料），畫面直接拿 GPU 上的貼圖畫
    const hq = this.quality
    const gpu = hq !== 'orig' && this.gpuOn ? getGpu() : null
    if (gpu && hq !== 'orig') {
      gpu.measure = this.debug
      const pal = this.stage.screen.palette
      if (gpu.render(w, cols, rows, densK, this.styleOf(hq), pal, display.look, display.glow)) {
        const t2 = performance.now()
        this.stage.drawGpu(gpu.out)
        this.mps = gpu.mps
        this.path = 'GPU'
        this.timing(t0, t1, t2, performance.now(), cols, rows)
        return
      }
    }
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
    // 船上的警示圖標、搶修的按鍵提示（潛水艇的正上方；自由探索、抵達以後藏起來）：跟著船，每一格都要動。
    // 有按鍵提示的時候畫面上方的警告藏起來：會跟鍵帽疊在一起，壞了哪裡船上的圖標已經標出來了
    this.marks.update(w, this.stage.box)
    // 鍵盤：要按的鍵（keys.ts）；觸控：要做的手勢（gesture-prompt.ts）。另一種的 CSS 藏起來
    const keysOn = inputMode() === 'keyboard'
      ? this.keys.update(w, this.stage.box, false)
      : this.gest.update(w, this.stage.box, this.touch.repair)
    setText(this.warnEl, keysOn ? null : inputMode() === 'keyboard' ? this.warnText : this.shortWarn(this.warnText))
  }

  /**
   * 儀表的文字（深度、速度、關卡、警告、除錯的毫秒數）：每 HUD_MS 毫秒更新一次就好。
   * 每一格都改的話每一格都要重新排版（手機上每格多花一兩毫秒），還一直組新的字串（配置記憶體，累積到一定量就要停下來回收）
   */
  private hudText(cols: number, rows: number): void {
    const w = this.world
    const s = w.sub
    setText(this.depth, `${(DEPTH0 - s.y).toFixed(1)} m`)
    // 往船頭的速度（倒車是負的）
    setText(this.speed, `${(s.vx * s.face * 1.944).toFixed(1)} 節`)
    setText(this.helm, w.autopilot ? '自動駕駛' : '手動')
    // 船殼溫度：過熱（一半以上）變紅、停機的時候閃
    const pct = Math.round(w.heat * 100)
    setText(this.temp, w.off ? `停機 ${pct}%` : `${pct}%`)
    this.tempRow.classList.toggle('hidden', !w.level)
    this.tempRow.classList.toggle('hot', w.heat > 0.5 || w.off)
    this.tempRow.classList.toggle('off', w.off)
    // 船殼的損傷（撞岩壁、被火山打到累積，不會消退）：七成以上變紅；滿了（破洞、等著破洞）閃；剛撞出損傷的那一下閃白
    const breach = w.faults.has(FAULT.BREACH)
    setText(this.hull, breach ? `破洞 進水 ${Math.round(w.flood * 100)}%` : `${bar(w.dent, DENT_N)} ${Math.round(w.dent * 100)}%`)
    this.hullRow.classList.toggle('hidden', !w.level)
    this.hullRow.classList.toggle('hot', w.dent >= 0.7 || breach || w.blackout)
    this.hullRow.classList.toggle('off', w.dent >= 1 || w.blackout)
    this.hullRow.classList.toggle('hit', w.t - w.dentT < 0.35 && w.dentHit > 0.01)
    const dead = w.faults.has(FAULT.POWER) || w.blackout
    this.sonarPanel.classList.toggle('dead', dead)
    setText(this.sonarMode, dead ? '當機' : w.autoPing ? `自動 ${Math.max(0, w.nextPing - w.t).toFixed(1)} 秒` : '手動')
    setText(this.pingNo, `#${w.pingCount}`)
    const p = w.pings[w.pings.length - 1]
    const R = p ? p.radius(w.t) : Infinity
    setText(this.front, R <= RANGE ? `${R.toFixed(0)} / ${RANGE} m` : '—')
    this.pingLamp.classList.toggle('on', w.t - w.lastPing < 0.35)
    this.warnText = null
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

  /** 警告的短句：「水很混濁：看不到前面，發聲納看地形」→「水很混濁」（後面的說明開場、第一次故障的時候講過了） */
  private shortWarn(text: string | null): string | null {
    if (text !== this.warnFull) {
      this.warnFull = text
      const i = text === null ? -1 : text.indexOf('：')
      this.warnShort = text === null || i < 0 ? text : text.slice(0, i)
    }
    return this.warnShort
  }

  /** 關卡的儀表：還有多遠、信標在哪個方向、時間、警告、開始和抵達的說明 */
  private levelHud(): void {
    const w = this.world
    const lv = w.level
    if (!lv) return
    const s = w.sub
    this.prog = lv.progress(s.x, s.y, this.prog)
    const b = lv.plan.beacon
    const a = Math.atan2(b.y - (s.y + BODY_MID), b.x - s.x)
    setText(this.goalArrow, ARROWS[(((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8)])
    setText(this.goalLeft, lv.done ? '到了' : `${Math.max(0, lv.length - this.prog).toFixed(0)} m`)
    setText(this.goalProg, `${Math.min(100, (100 * this.prog) / lv.length).toFixed(0)}%`)
    setText(this.goalTime, clock(lv.done ? lv.doneAt : w.t))
    // 警告：有搶修的按鍵提示的時候寫在提示的最上面（hud() 決定寫在哪裡）
    this.warnText = lv.done ? null : lv.warning(w)
    this.repairHud()
    if (lv.done) {
      setText(this.banner, `抵達信標！\n用時 ${clock(lv.doneAt)}　地形 #${this.levelSeed}\n` +
        (inputMode() === 'keyboard' ? 'R 再玩一次　N 換一個地形' : '「重來」再玩一次　「換地形」換一個'))
    } else if (inputMode() !== 'keyboard') {
      // 觸控（手機橫拿，畫面很矮）：只講要去哪裡、開一下就收起來。危險、故障遇到的時候船上的圖標、手勢會教
      setText(this.banner, w.t < 6 && this.prog < 20 ? `${LEVEL_1.name}　地形 #${this.levelSeed}\n開到粉紅色的信標` : null)
    } else if (w.t < 10 && this.prog < 40) {
      setText(this.banner, `${LEVEL_1.name}　地形 #${this.levelSeed}\n` +
        '把潛水艇開到信標（粉紅色、一閃一閃的燈；右上的聲納螢幕指出方向）\n' +
        '熱泉、火山噴發會把船往上推　冰、混濁的水擋住視線的時候，發聲納看地形\n' +
        '火山、冰冷的水、漂流網會讓船故障：照船上方的按鍵提示修')
    } else setText(this.banner, null)
    this.banner.classList.toggle('done', lv.done)
  }

  /**
   * 搶修面板（畫面下方）：每一種故障這一關第一次出現的時候，說明 EXPLAIN_T 秒（名字、多嚴重、怎麼修），之後就不再出現。
   * 要按的鍵、抓時機的游標、進度在船的正上方（keys.ts），壞了哪裡船上有閃的 /!\（marks.ts），進水在儀表的「船殼」：
   * 一直顯示的文字太多，眼睛會離開船。危急的時候邊框閃
   */
  private repairHud(): void {
    const w = this.world
    const F = w.faults
    const lv = w.level
    const el = this.repairEl
    if (!lv || lv.done || F.active === 0) {
      setText(el, null)
      return
    }
    const touch = inputMode() !== 'keyboard'
    const out: string[] = []
    let worst = 0
    for (const k of FAULT_ORDER) {
      const sev = F.sev[k]
      if (sev === 0 || F.seen[k] > 1 || F.age[k] > EXPLAIN_T) continue
      worst = Math.max(worst, sev)
      out.push(`▲ ${FAULT_NAME[k]}　${SEV_NAME[sev]}`)
      out.push(touch ? this.touchHow(k) : k === FAULT.BREACH
        ? '進水：越來越重、往下沉，滿了斷電、沉到底。游標掃進亮的那一段的時候按空白鍵焊補丁'
        : k === FAULT.FLIP
          ? '壓艙水衝到一頭，船翹起來了：← → 交替快按把船搖平（推力剩一半；翹過垂直的話 ↑↓ 反了）'
          : k === FAULT.TANGLE
            ? '↑ ↓ 連按：甩掉纏住螺旋槳的東西（全速硬推會越纏越緊）'
            : k === FAULT.JAM
              ? `舵卡死、一直往${F.jamY > 0 ? '上' : '下'}偏：照順序按方向鍵校正（拖太久會更嚴重）`
              : k === FAULT.FREEZE
                ? '整艘凍住了，往上浮：游標掃進亮的那一段的時候按空白鍵，通電震裂冰殼'
                : '聲納、燈全暗，推進時有時無：過幾秒自己恢復（抓時機按空白鍵重新開機比較快）')
    }
    setText(el, out.length ? out.join('\n') : null)
    el.classList.toggle('sev3', worst >= 3)
  }

  /** 觸控的修法（第一次出現的時候說明；手勢在船上演：gesture-prompt.ts）。手勢在畫面空的地方做就好，不用點在船上 */
  private touchHow(k: number): string {
    const F = this.world.faults
    switch (k) {
      case FAULT.BREACH: return '進水：越來越重、往下沉，滿了斷電。在畫面空的地方畫圈，沿著補丁焊一圈'
      case FAULT.FLIP: return '壓艙水衝到一頭，船翹起來了：左邊的搖桿左右快甩，把船搖平'
      case FAULT.TANGLE: return '螺旋槳纏住了：在畫面空的地方來回刷，把網子扯掉（全速硬推會越纏越緊）'
      case FAULT.JAM: return `舵卡死、一直往${F.jamY > 0 ? '上' : '下'}偏：照順序往箭頭的方向快速滑（滑錯從頭來）`
      case FAULT.FREEZE: return '整艘凍住了，往上浮：在畫面空的地方連點，把冰殼敲裂（停下來會結回去）'
    }
    return '聲納、燈全暗，推進時有時無：過幾秒自己恢復（在畫面空的地方按住，重新開機比較快）'
  }

  destroy(): void {
    this.stage.destroy()
    this.scope.destroy()
    this.sound.disable()
    this.offDisplay()
    this.offInput()
    this.touch.destroy()
  }
}
