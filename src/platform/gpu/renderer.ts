/**
 * 精緻模式（ASCII 70 階、擴充字元、點字、方塊）整個在 GPU 上算：從世界到每格畫哪個字、什麼顏色、光暈，
 * 全部是 shader（glsl.ts），最後交給 webgl.ts 的 drawHiTex() 畫出來（再加 CRT）。
 *
 * CPU 每一格還要做的：世界往前走（world.step）、探照燈的 128 條光線各走多遠（跟 CPU 版共用 aimBeam）、
 * 把一點點資料傳上去（ping 的位置、魚和氣泡的位置、光線的長度、關卡的熱泉和火山現在怎樣，加起來幾 KB）。
 * 不常變的東西變了才傳：地形塊（新的一塊進到畫面附近）、ping 的聲影（發 ping 的時候）、潛水艇的表（密度變了）、
 * 字的表（換畫質）。
 *
 * GPU 上每一格依序：
 *   1. echo    地形格的回波記憶（從最近幾個 ping 算，不用一格一格累積、上傳）
 *   2. light   每一格的探照燈、關卡的霧（第二張輸出）
 *   3. field   每個取樣點：海水、岩石、波前、潛水艇
 *   4. sprite  海雪（位置用雜湊在 shader 裡算）、魚的回波、魚、氣泡、熔岩碎塊疊上去（深度測試留下最亮的）
 *   5. codes   指定的字（魚、小氣泡）
 *   6. cell    疊上關卡的霧、黑煙、碎屑、冰牆、四周的暗，每格挑字、上色、發多少光（同時寫三張貼圖）
 *   7. blur    光暈模糊（橫、直各兩次）
 *
 * 要 WebGL2 + EXT_color_buffer_float（畫到 float 的貼圖上；現在的瀏覽器幾乎都有）。沒有的話 getGpu() 回傳 null，
 * 精緻模式改用 CPU 版（core/render.ts + core/hifi.ts）算好再上傳。原本的畫質一律是 CPU 版
 */
import { SX, SY } from '../../core/field'
import { MAT_COUNT } from '../../core/grid'
import { DOTS0, GLYPHS, glyphOfCode, type HiLook, type HiStyle } from '../../core/hifi'
import { aimBeam, BEAM_RAYS, chargeNear, CHG_HZ, CHG_VEIN, cryAmp, EMI_HZ, envOf, LUME_K, lumeK, makeAim, PL_DRIFT, PL_K, viewOf, type View } from '../../core/render'
import { BOMBS, EMBERS, EnvFrame, FOG_F, NCLIFF, NCRATE, NFLOE, NLUME, NVEIL, NVENT, NVOLC, NZONE, SHAFT_F, STREAK_F } from '../../core/level/env'
import { type Eyes, NEYE } from '../../core/level/eyes'
import { EYES_MAX, EYES_TEX, eyesIn, eyesLum, layerOf, packEyes } from '../../core/level/eyeskin'
import { cryR } from '../../core/level/gem'
import { puffsFor, SITES } from '../../core/level/rock'
import { FC, FR, HC, HR } from '../../core/level/lordcloth'
import { DreamFrame, dreamOf } from '../../core/level/dreamskin'
import { curseOf } from '../../core/level/curseskin'
import { LORD_TEX, LordPose, lordIn, NLOOK, NSEG, packLord } from '../../core/level/lordskin'
import { type Look, NE, NV, packRune, packYiwen, PARTS, RUNE0, RUNE_N, RUNE_ROW, RUNE_TEX, YW_TEX, yiwenIn, yiwenLum } from '../../core/level/yiwenskin'
import { FROST_N, FROST_TILE, ICE_Q } from '../../core/level/ice'
import { iceTable, SHEET_N, type WallMap } from '../../core/level/icewall'
import { relief, RELIEF_N } from '../../core/level/relief'
import { CLUMP_F } from '../../core/level/smoke'
import { blipDecay, BINS, type Ping } from '../../core/sonar'
import { FISH_MAX, SNOW_LAYERS, streakK, streakN, TILE, Blips, Bubbles } from '../../core/ocean'
import { CRACKS, SubSprite, ZAP_HZ } from '../../core/sub'
import { CHUNK, CHUNK_H, CHUNK_HM, CHUNK_M, type Chunk, FLAT, STRIDE, TEX, VSTRIDE, Y0 } from '../../core/terrain'
import { vnoise2 } from '../../core/noise'
import type { World } from '../../core/world'
import { GLOW } from '../screen'
import { getWebGL, type WebGLScreen } from '../webgl'
import {
  CELL_FRAG, CODES_FRAG, CODES_VERT, ECHO_FRAG, FIELD_FRAG, FULL_VERT, LIGHT_FRAG, BLUR_FRAG,
  NP, NSLOT, NSLOT_J, SPRITE_FRAG, SPRITE_VERT, ZONE_FRAG,
} from './glsl'

/** 沒有破洞的裂縫（SubPose.crack 沒寫的時候傳這個） */
const NO_CRACK = new Float32Array(4 * CRACKS)
/** u_data 一列幾個（魚的回波、魚、氣泡、千眼、異文、井主排在一起） */
const DATA_W = 1024
const DATA_N = Blips.MAX + FISH_MAX + Bubbles.MAX + EYES_MAX * EYES_TEX + YW_TEX
/** 每一格都要傳的有幾列；井主的資料（一整件斗篷）另外從下一列開始，畫面上有牠才傳 */
const DATA_H0 = Math.ceil(DATA_N / DATA_W)
const DATA_H1 = Math.ceil(LORD_TEX / DATA_W)
const DATA_H = DATA_H0 + DATA_H1
/** 同一張貼圖的最後幾列放外星字的小圖（異文身體中間的字、遺物；貼圖的位置用滿了，不能再多一張），用到哪個字才傳哪個 */
const RUNE_H = Math.ceil(RUNE_N / RUNE_ROW)
const AT_BLIP = 0
const AT_FISH = Blips.MAX
const AT_BUBBLE = Blips.MAX + FISH_MAX
const AT_EYES = AT_BUBBLE + Bubbles.MAX
const AT_ALIEN = AT_EYES + EYES_MAX * EYES_TEX
const AT_LORD = DATA_H0 * DATA_W
const MAX_PAL = MAT_COUNT // u_pal 的大小（跟 glsl.ts 一樣照 MAT 的種類數）
/**
 * 地形塊一次傳給 GPU 幾列（一段；一塊 257 列，兩段）。一塊是 0.5 MB 的浮點數貼圖，手機上畫面邊上好幾塊同一格一起傳會卡
 * （船開得快的時候一兩秒就有新的進畫面，一直一頓一頓的）。改成畫面外面的下一圈每一格先傳一段，進畫面的時候已經在 GPU 上了
 */
const BAND = 129

/** 一組 shader：uniform 的位置先查好 */
class Prog {
  readonly u = new Map<string, WebGLUniformLocation>()
  readonly gl: WebGL2RenderingContext
  readonly prog: WebGLProgram

  constructor(gl: WebGL2RenderingContext, prog: WebGLProgram) {
    this.gl = gl
    this.prog = prog
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number
    for (let k = 0; k < n; k++) {
      const info = gl.getActiveUniform(prog, k)!
      const name = info.name.replace(/\[0\]$/, '')
      const loc = gl.getUniformLocation(prog, name)
      if (loc) this.u.set(name, loc)
    }
  }
  use(): this {
    this.gl.useProgram(this.prog)
    return this
  }
  i(name: string, v: number): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform1i(l, v)
    return this
  }
  i2(name: string, a: number, b: number): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform2i(l, a, b)
    return this
  }
  iv(name: string, v: Int32Array): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform1iv(l, v)
    return this
  }
  iv4(name: string, v: Int32Array): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform4iv(l, v)
    return this
  }
  f(name: string, v: number): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform1f(l, v)
    return this
  }
  f2(name: string, a: number, b: number): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform2f(l, a, b)
    return this
  }
  /** 大的數字拆成整數、小數兩個傳（shader 的 float 才夠準） */
  cut(name: string, v: number): this {
    return this.f2(name, Math.floor(v), v - Math.floor(v))
  }
  f3(name: string, a: number, b: number, c: number): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform3f(l, a, b, c)
    return this
  }
  f4(name: string, a: number, b: number, c: number, d: number): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform4f(l, a, b, c, d)
    return this
  }
  v3(name: string, v: Float32Array): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform3fv(l, v)
    return this
  }
  v4(name: string, v: Float32Array): this {
    const l = this.u.get(name)
    if (l) this.gl.uniform4fv(l, v)
    return this
  }
}

/** 一張貼圖：固定綁在自己的單元上（不跟 webgl.ts 用的 0～7 搶），格式、大小 */
interface Tex {
  t: WebGLTexture
  unit: number
  w: number
  h: number
  fmt: number
  format: number
  type: number
  linear: boolean
}

/** 精緻模式的一格算完以後在哪幾張貼圖上（webgl.ts 的 drawHiTex() 直接拿來畫） */
export interface GpuFrame {
  W: number
  H: number
  cells: WebGLTexture
  rgb: WebGLTexture
  glow: WebGLTexture | null
  /** 雙色字的背景色（其他畫質是 null：背景黑的） */
  bg: WebGLTexture | null
}

/** 這一格每一步都要用的數字（render() 一開始填好） */
class Shot {
  t = 0
  /** 畫面幾格、幾個取樣點、幾公尺 */
  W = 0
  H = 0
  SW = 0
  SH = 0
  viewW = 0
  viewH = 0
  /** 畫面左邊那一欄、最下面那一排的地形塊再往外一塊是第幾塊；畫面左邊離它多遠 */
  kBase = 0
  jBase = 0
  xoff = 0
  /** 回波記憶那張貼圖幾格寬、高，左下角是第幾個地形格 */
  EW = 0
  EH = 0
  e0x = 0
  e0y = 0
  /** 幾個 ping、幾條魚、幾隻千眼；異文、井主在不在畫面上 */
  np = 0
  nFish = 0
  nEyes = 0
  alien: Look | null = null
  lord = false
  /** 解夢：外面的世界全黑了 */
  dark = false
  /** 海雪、冰晶多密（跟著字的密度） */
  snowK = 1
}

/** 第 k 組四個數字 */
function put4(a: Float32Array, k: number, x: number, y = 0, z = 0, w = 0): void {
  a[4 * k] = x
  a[4 * k + 1] = y
  a[4 * k + 2] = z
  a[4 * k + 3] = w
}

export class GpuRenderer {
  private gl: WebGL2RenderingContext
  private gen = -1
  private ok = false
  private p!: {
    echo: Prog
    zone: Prog
    light: Prog
    field: Prog
    sprite: Prog
    codes: Prog
    cell: Prog
    blur: Prog
  }
  private tex = new Map<string, Tex>()
  private fbo = new Map<string, WebGLFramebuffer>()
  /** 已經上傳的是哪一關的冰牆 */
  private wallUp: WallMap | null = null
  private depth: WebGLRenderbuffer | null = null
  private depthW = 0
  private depthH = 0
  private nextUnit = 8
  /** 每個單元現在是哪一張 */
  private onUnit: WebGLTexture[] = []
  // 地形塊：第幾格放的是哪一塊
  private slotChunk: (Chunk | null)[] = new Array<Chunk | null>(NSLOT * NSLOT_J).fill(null)
  /** 那一格的地形塊已經傳了幾列（VSTRIDE = 傳完了） */
  private slotRows = new Int32Array(NSLOT * NSLOT_J)
  /** 傳給 shader 的（glsl.ts 的 u_slot：四個一組，長度要是 4 的倍數） */
  private slotOf = new Int32Array(4 * Math.ceil((NSLOT * NSLOT_J) / 4))
  /** 第 jBase 排（畫面最下面那一排）的地形塊最下面有多高 */
  private yBase = 0
  /** 一段剛好這麼大：給 WebGL 的陣列比要傳的大的話，有的瀏覽器會整個陣列都送去 GPU 那邊 */
  private terrBuf = new Float32Array(STRIDE * BAND * 4)
  // ping：還在傳的 + 傳完、回波還看得到的（world.pastPings），舊的在前面
  private pings: Ping[] = []
  private hitsBuf = new Float32Array(BINS * NP)
  private pingU = new Float32Array(NP * 4)
  /** 有千眼的小孩幫忙傳出去的 ping */
  private kin = false
  // 探照燈
  private readonly aim = makeAim()
  private beamBuf = new Float32Array(BEAM_RAYS)
  // 魚的回波、魚、氣泡、千眼、異文
  private dataBuf = new Float32Array(DATA_W * DATA_H0 * 4)
  private readonly lordBuf = new Float32Array(DATA_W * DATA_H1 * 4)
  private readonly eyes: Eyes[] = []
  private readonly lordPose = new LordPose()
  private readonly dream = new DreamFrame()
  private readonly dr = new Float32Array(16)
  private readonly cu = new Float32Array(12)
  /** 哪幾個外星字的小圖傳過了 */
  private readonly runeUp = new Uint8Array(RUNE_N)
  private readonly runeBuf = new Float32Array(RUNE_TEX * 4)
  // 潛水艇的表
  private readonly sprite = new SubSprite()
  private tabVer = -1
  private tabBuf = new Float32Array(0)
  // 字的表
  private style: HiStyle | null = null
  private fixG = new Int32Array(5)
  private pal = new Float32Array(MAX_PAL * 3)
  private readonly view: View = { x0: 0, y0: 0, mps: 1 }
  private readonly shot = new Shot()
  // 關卡的環境（uniform 陣列，x 都換成離畫面左邊幾公尺）
  private readonly env = new EnvFrame()
  private readonly eu = {
    vent: new Float32Array(NVENT * 4), vent2: new Float32Array(NVENT * 4),
    volc: new Float32Array(NVOLC * 4), volc2: new Float32Array(NVOLC * 4), volc3: new Float32Array(NVOLC * 4),
    volc4: new Float32Array(NVOLC * 4), volc5: new Float32Array(NVOLC * 4), volc6: new Float32Array(NVOLC * 4), volc7: new Float32Array(NVOLC * 4),
    zone: new Float32Array(NZONE * 4), zone2: new Float32Array(NZONE * 4), zone3: new Float32Array(NZONE * 4),
    zoneF: new Float32Array(NZONE * 4),
    floe: new Float32Array(NFLOE * 4), floe2: new Float32Array(NFLOE * 4),
    smkN: new Float32Array(NVOLC * 4), smkP: new Float32Array(NVOLC * 4), smkL: new Float32Array(NVOLC * 4),
    wallG: new Float32Array(6),
    veil: new Float32Array(NVEIL * 4), veil2: new Float32Array(NVEIL * 4),
    crate: new Float32Array(NCRATE * 4),
    cliff: new Float32Array(NCLIFF * 4), cliff2: new Float32Array(NCLIFF * 4),
    lume: new Float32Array(NLUME * 4),
  }
  private maxTex = 0
  /** 一個取樣點幾公尺（儀表用） */
  mps = 1
  readonly out: GpuFrame = { W: 0, H: 0, cells: null!, rgb: null!, glow: null, bg: null }
  // GPU 實際花多久（EXT_disjoint_timer_query_webgl2；?debug 才量）
  private timer: { ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }; q: WebGLQuery[]; busy: boolean[]; k: number } | null = null
  /** 要不要量 GPU 花多久（?debug） */
  measure = false
  /** GPU 畫一格花幾毫秒（量不到是 NaN） */
  gpuMs = NaN
  private screen: WebGLScreen

  /**
   * staged = true：shader 先不編（分段載入：每一格叫 advance() 編一點，畫面上的進度條才會動；
   * 手機上一個大的 shader 要編好幾百毫秒，七個一起編會整個卡住好幾秒）
   */
  constructor(screen: WebGLScreen, staged = false) {
    this.screen = screen
    this.gl = screen.gl
    if (staged) this.begin()
    else this.init()
  }

  /** shader、貼圖都建好了（context 掉了、shader 編不過就是 false） */
  get ready(): boolean {
    if (this.screen.isLost) return false
    if (this.gen !== this.screen.generation) this.init()
    return this.ok
  }

  /** 一次全部編好（context 掉了又回來的時候） */
  private init(): void {
    this.begin()
    while (!this.advance()) {
      // 一直編到好
    }
  }

  /** 要編的 shader（照順序）；能平行編的話全部先丟出去 */
  private todo: [keyof GpuRenderer['p'], string, string][] = []
  private pend: { key: keyof GpuRenderer['p']; prog: WebGLProgram; vs: WebGLShader; fs: WebGLShader }[] = []
  private built: Partial<GpuRenderer['p']> = {}
  private par: { COMPLETION_STATUS_KHR: number } | null = null
  /** 編完了（成功或失敗） */
  settled = false

  /** 開始建：清掉舊的、看需要的功能有沒有、排好要編的 shader */
  private begin(): void {
    const gl = this.gl
    const sc = this.screen
    this.gen = sc.generation
    this.ok = false
    this.tex.clear()
    this.fbo.clear()
    this.depth = null
    this.depthW = this.depthH = 0
    this.nextUnit = 8
    this.onUnit.length = 0
    this.wallUp = null
    this.slotChunk.fill(null)
    this.slotRows.fill(0)
    this.pings.length = 0
    this.runeUp.fill(0)
    this.style = null
    this.tabVer = -1
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    this.settled = false
    this.built = {}
    this.pend.length = 0
    this.todo = []
    if (!gl.getExtension('EXT_color_buffer_float')) {
      console.warn('GPU 畫面：沒有 EXT_color_buffer_float，精緻模式改用 CPU 算')
      this.settled = true
      return
    }
    this.todo = [['field', FULL_VERT, FIELD_FRAG], ['light', FULL_VERT, LIGHT_FRAG], ['zone', FULL_VERT, ZONE_FRAG], ['echo', FULL_VERT, ECHO_FRAG],
      ['sprite', SPRITE_VERT, SPRITE_FRAG], ['codes', CODES_VERT, CODES_FRAG], ['cell', FULL_VERT, CELL_FRAG], ['blur', FULL_VERT, BLUR_FRAG]]
    // KHR_parallel_shader_compile：瀏覽器在別的執行緒編，問「好了沒」不會等（不問 COMPILE_STATUS 就不會卡住）
    this.par = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null
    if (this.par) for (const [key, v, f] of this.todo) this.pend.push({ key, ...this.startProg(v, f) })
  }

  /** 編幾成了（0～1；分段載入的進度條） */
  get progress(): number {
    if (this.settled) return 1
    return (this.par ? this.doneN : Object.keys(this.built).length) / (this.todo.length || 1)
  }

  /** 平行編的時候已經編好幾個（進度條用） */
  private doneN = 0
  /** 等 shader 的時候先算的表（ready2 要上傳的；一張要幾十毫秒） */
  private readonly tables = [relief, iceTable]

  /**
   * 再編一點：能平行編的話看全部好了沒，不能的話編下一個（一個一個編，每一格最多卡一個 shader 的時間）。
   * 全部好了（或失敗了）回傳 true
   */
  advance(): boolean {
    if (this.settled) return true
    const gl = this.gl
    if (this.par) {
      let n = 0
      for (const p of this.pend) if (gl.getProgramParameter(p.prog, this.par.COMPLETION_STATUS_KHR)) n++
      this.doneN = n
      if (n < this.pend.length) {
        // 等的時候主執行緒沒事：等一下要上傳的圖樣表先算好（算過的會記著），一次一張
        this.tables.shift()?.()
        return false
      }
      for (const p of this.pend) if (!this.finishProg(p)) return this.fail()
    } else {
      const next = this.todo.find(([key]) => !this.built[key])
      if (next) {
        const [key, v, f] = next
        if (!this.finishProg({ key, ...this.startProg(v, f) })) return this.fail()
        if (this.todo.some(([k]) => !this.built[k])) return false
      }
    }
    this.p = this.built as GpuRenderer['p']
    this.ready2()
    this.settled = true
    return true
  }

  private fail(): boolean {
    this.settled = true
    this.ok = false
    return true
  }

  /** 丟出去編（不問好了沒） */
  private startProg(vert: string, frag: string): { prog: WebGLProgram; vs: WebGLShader; fs: WebGLShader } {
    const gl = this.gl
    const sh = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      return s
    }
    const vs = sh(gl.VERTEX_SHADER, vert)
    const fs = sh(gl.FRAGMENT_SHADER, frag)
    const prog = gl.createProgram()!
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    return { prog, vs, fs }
  }

  /** 編好了：看有沒有成功（失敗的話把錯誤印出來） */
  private finishProg(p: { key: keyof GpuRenderer['p']; prog: WebGLProgram; vs: WebGLShader; fs: WebGLShader }): boolean {
    const gl = this.gl
    const ok = gl.getProgramParameter(p.prog, gl.LINK_STATUS) as boolean
    if (!ok) {
      for (const s of [p.vs, p.fs]) {
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn('WebGL shader：', gl.getShaderInfoLog(s))
      }
      console.warn('WebGL shader：', gl.getProgramInfoLog(p.prog))
    }
    gl.deleteShader(p.vs)
    gl.deleteShader(p.fs)
    if (!ok) return false
    this.built[p.key] = new Prog(gl, p.prog)
    return true
  }

  /** shader 都好了：建不常變的資料的貼圖 */
  private ready2(): void {
    const gl = this.gl
    // 不常變的資料
    this.makeTex('terr', NSLOT * STRIDE, NSLOT_J * VSTRIDE, gl.RGBA32F, gl.RGBA, gl.FLOAT)
    this.makeTex('hits', BINS, NP, gl.R32F, gl.RED, gl.FLOAT)
    this.makeTex('beam', BEAM_RAYS, 1, gl.R32F, gl.RED, gl.FLOAT)
    this.makeTex('data', DATA_W, DATA_H + RUNE_H, gl.RGBA32F, gl.RGBA, gl.FLOAT)
    // 煙團、冰的切面的圖樣（跟 CPU 版查同一張表）
    this.makeTex('relief', RELIEF_N, RELIEF_N, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE)
    this.upload('relief', 0, 0, RELIEF_N, RELIEF_N, relief())
    this.makeTex('iceTab', SHEET_N, SHEET_N, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE)
    this.upload('iceTab', 0, 0, SHEET_N, SHEET_N, iceTable())
    this.makeTex('wallM', 2, 2, gl.RG32F, gl.RG, gl.FLOAT)
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null
    this.timer = timer ? { ext: timer, q: [gl.createQuery()!, gl.createQuery()!, gl.createQuery()!], busy: [false, false, false], k: 0 } : null
    this.ok = true
  }

  /** 建一張貼圖（或改大小）：float 的不能內插，一律 NEAREST（shader 都用 texelFetch，光暈的輸出才要 LINEAR） */
  private makeTex(name: string, w: number, h: number, fmt: number, format: number, type: number, linear = false): Tex {
    const gl = this.gl
    let t = this.tex.get(name)
    if (!t) {
      const pal = SHARE[name] ? this.tex.get(SHARE[name]) : undefined
      t = { t: gl.createTexture()!, unit: pal ? pal.unit : this.nextUnit++, w: 0, h: 0, fmt, format, type, linear }
      this.tex.set(name, t)
    }
    if (t.w !== w || t.h !== h) {
      this.put(t)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR : gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, format, type, null)
      t.w = w
      t.h = h
    }
    return t
  }

  /** 第 name 張貼圖（一定已經建好） */
  private T(name: string): Tex {
    return this.tex.get(name)!
  }

  private upload(name: string, x: number, y: number, w: number, h: number, data: ArrayBufferView): void {
    const gl = this.gl
    const t = this.T(name)
    this.put(t)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, t.format, t.type, data)
  }

  /** 畫到這幾張貼圖上（第 0、1、2 個輸出） */
  private target(key: string, names: string[], withDepth = false): void {
    const gl = this.gl
    let fb = this.fbo.get(key)
    if (!fb) {
      fb = gl.createFramebuffer()!
      this.fbo.set(key, fb)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
    const first = this.T(names[0])
    for (let k = 0; k < names.length; k++) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, this.T(names[k]).t, 0)
    }
    if (withDepth) {
      if (!this.depth || this.depthW !== first.w || this.depthH !== first.h) {
        this.depth ??= gl.createRenderbuffer()!
        gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth)
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, first.w, first.h)
        this.depthW = first.w
        this.depthH = first.h
      }
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth)
    }
    gl.drawBuffers(DRAW_BUFS[names.length - 1])
    gl.viewport(0, 0, first.w, first.h)
  }

  /** 把貼圖放到它的單元上（傳資料之前） */
  private put(t: Tex): void {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + t.unit)
    gl.bindTexture(gl.TEXTURE_2D, t.t)
    this.onUnit[t.unit] = t.t
  }

  /** shader 的 sampler 指到那張貼圖的單元（跟別張共用單元的話，先換成這一張） */
  private bind(p: Prog, uniform: string, name: string): void {
    const t = this.T(name)
    if (this.onUnit[t.unit] !== t.t) this.put(t)
    p.i(uniform, t.unit)
  }

  // ── 不常變的資料 ────────────────────────────────────────────────
  /**
   * 畫面附近的地形塊：還沒算的現在算（跟 CPU 版查距離時一樣），還沒傳完的現在傳完。
   * 畫面外面的下一圈（已經算好的才傳，不會為了這個當場算地形）每一格先傳一段（BAND 列），潛水艇往哪邊開先傳哪邊
   */
  private syncTerrain(w: World, x0: number, x1: number, y0: number, y1: number, kBase: number, jBase: number): void {
    const { terrain } = w
    this.slotOf.fill(-1)
    const k0 = Math.floor((x0 - 2) / CHUNK_M)
    const k1 = Math.floor((x1 + 2) / CHUNK_M)
    const j0 = Math.floor((y0 - 2 - Y0) / CHUNK_HM)
    const j1 = Math.floor((y1 + 2 - Y0) / CHUNK_HM)
    for (let j = j0; j <= j1; j++) {
      const jr = j - jBase
      if (jr < 0 || jr >= NSLOT_J) continue
      for (let k = k0; k <= k1; k++) {
        const kr = k - kBase
        if (kr < 0 || kr >= NSLOT) continue
        // 背景執行緒還在算這一塊：這一格先當成海水（畫面邊上晚一點出來），不在這裡當場整塊算（手機上一卡就是零點幾秒）
        if (terrain.farm && !terrain.has(k, j)) continue
        const ch = terrain.chunk(k, j)
        // 整塊都一樣的不用傳：shader 看號碼就知道
        if (ch.flat !== FLAT.NO) {
          this.slotOf[jr * NSLOT + kr] = ch.flat === FLAT.ROCK ? -2 : -1
          continue
        }
        const slot = this.slotAt(k, j)
        this.feed(slot, ch, VSTRIDE)
        this.slotOf[jr * NSLOT + kr] = slot
      }
    }
    // 外面多一圈也要放得下（不會蓋掉畫面上的）才先傳
    const { vx, vy } = w.sub
    const dk = vx >= 0 ? 1 : -1
    const dj = vy >= 0 ? 1 : -1
    const wide = k1 - k0 + 3 <= NSLOT
    const tall = j1 - j0 + 3 <= NSLOT_J
    // 一格最多傳一段：上下、左右哪邊開得快先傳哪邊
    const upFirst = Math.abs(vy) > Math.abs(vx)
    for (let s = 0; s < 4; s++) {
      const across = upFirst ? s % 2 === 1 : s % 2 === 0
      const fwd = s < 2
      if (across ? !wide : !tall) continue
      if (across) {
        const k = (fwd ? dk : -dk) > 0 ? k1 + 1 : k0 - 1
        for (let j = j0; j <= j1; j++) if (this.ahead(terrain, k, j)) return
      } else {
        const j = (fwd ? dj : -dj) > 0 ? j1 + 1 : j0 - 1
        for (let k = k0; k <= k1; k++) if (this.ahead(terrain, k, j)) return
      }
    }
  }

  /** 第 k 欄第 j 排的塊放在貼圖的第幾格（一格一格輪流用，相鄰的塊一定不同格） */
  private slotAt(k: number, j: number): number {
    return (((j % NSLOT_J) + NSLOT_J) % NSLOT_J) * NSLOT + (((k % NSLOT) + NSLOT) % NSLOT)
  }

  /** 畫面外面的塊：算好了、還沒傳完的話先傳一段。有傳回傳 true（這一格傳夠了） */
  private ahead(terrain: World['terrain'], k: number, j: number): boolean {
    if (!terrain.has(k, j)) return false
    const ch = terrain.chunk(k, j)
    return ch.flat === FLAT.NO && this.feed(this.slotAt(k, j), ch, BAND) > 0
  }

  /** 第 slot 格放地形塊 ch：還沒傳的列最多再傳 max 列（一段一段，從上一次傳到的地方接著傳），回傳這次傳了幾列 */
  private feed(slot: number, ch: Chunk, max: number): number {
    if (this.slotChunk[slot] !== ch) {
      this.slotChunk[slot] = ch
      this.slotRows[slot] = 0
    }
    const buf = this.terrBuf
    const { sdf, nx, ny, mat } = ch
    let sent = 0
    while (sent < max && this.slotRows[slot] < VSTRIDE) {
      const r0 = this.slotRows[slot]
      const n = Math.min(BAND, VSTRIDE - r0)
      for (let o = r0 * STRIDE, e = (r0 + n) * STRIDE, i = 0; o < e; o++, i += 4) {
        buf[i] = sdf[o]
        buf[i + 1] = nx[o]
        buf[i + 2] = ny[o]
        buf[i + 3] = mat[o] // 岩石的種類（TMAT：冰 = 1、礦石 = 2）
      }
      this.upload('terr', (slot % NSLOT) * STRIDE, Math.floor(slot / NSLOT) * VSTRIDE + r0, STRIDE, n, buf)
      this.slotRows[slot] = r0 + n
      sent += n
    }
    return sent
  }

  /** 回波看得到的 ping（傳完的 + 還在傳的，最新的 NP 個）；變了才重傳聲影 */
  private syncPings(w: World): number {
    const list = this.pings
    const t = w.t
    const past = w.pastPings
    const total = past.length + w.pings.length
    let changed = false
    let k = 0
    for (let n = Math.max(0, total - NP); n < total; n++, k++) {
      const p = n < past.length ? past[n] : w.pings[n - past.length]
      if (list[k] !== p) {
        list[k] = p
        changed = true
      }
    }
    if (list.length !== k) {
      list.length = k
      changed = true
    }
    if (changed) {
      const buf = this.hitsBuf
      list.forEach((p, k) => {
        for (let b = 0; b < BINS; b++) {
          const h = p.hit[b]
          buf[k * BINS + b] = h < 1e9 ? h : 1e9 // Infinity 換成很遠（貼圖不一定存得了 Infinity）
        }
      })
      this.upload('hits', 0, 0, BINS, NP, buf)
    }
    const u = this.pingU
    const x0 = this.view.x0
    this.kin = false
    for (let k = 0; k < list.length; k++) {
      const p = list[k]
      const live = w.pings.includes(p)
      if (live && p.kin) this.kin = true
      u[4 * k] = p.ox - x0
      u[4 * k + 1] = p.oy
      u[4 * k + 2] = t - p.t0
      u[4 * k + 3] = live ? (p.kin ? 2 : 1) : 0
    }
    return list.length
  }

  /** 換了畫質（或第一次）：字的表上傳 */
  private syncStyle(st: HiStyle): void {
    if (this.style === st) return
    this.style = st
    const gl = this.gl
    const R = st.rampG.length
    this.makeTex('ramp', R, 1, gl.RGBA32F, gl.RGBA, gl.FLOAT)
    const ramp = new Float32Array(R * 4)
    for (let m = 0; m < R; m++) {
      ramp[4 * m] = st.rampG[m]
      ramp[4 * m + 1] = st.rampB[m]
      ramp[4 * m + 2] = st.inkCurve[m]
    }
    this.upload('ramp', 0, 0, R, 1, ramp)
    const nS = Math.max(1, st.shapeG.length)
    this.makeTex('shape', nS, 3, gl.RGBA32F, gl.RGBA, gl.FLOAT)
    const shape = new Float32Array(nS * 3 * 4)
    for (let k = 0; k < st.shapeG.length; k++) {
      for (let s = 0; s < 4; s++) {
        shape[4 * k + s] = st.shapeD[k * 8 + s]
        shape[4 * (nS + k) + s] = st.shapeD[k * 8 + 4 + s]
      }
      shape[4 * (2 * nS + k)] = st.shapeG[k]
    }
    this.upload('shape', 0, 0, nS, 3, shape)
    const N = GLYPHS.length
    this.makeTex('ink', N, 1, gl.R32F, gl.RED, gl.FLOAT)
    this.upload('ink', 0, 0, N, 1, st.inkOf)
    this.makeTex('pat', 256, 2, gl.R32F, gl.RED, gl.FLOAT)
    const pat = new Float32Array(512)
    if (st.pat) for (let p = 0; p < 256; p++) pat[p] = st.pat[p]
    pat.set(st.altRune, 256)
    this.upload('pat', 0, 0, 256, 2, pat)
    // 指定的字：1 = '.'、2 = 'o'、3 = '<'、4 = '>'
    this.fixG[1] = glyphOfCode(46)
    this.fixG[2] = glyphOfCode(111)
    this.fixG[3] = glyphOfCode(60)
    this.fixG[4] = glyphOfCode(62)
  }

  /** 外星字的小圖（字 n 是 hifi.ts 的第幾個，-1 = 沒有）：第一次用到才傳 */
  private syncRune(n: number): void {
    const k = n - RUNE0
    if (n < 0 || this.runeUp[k]) return
    this.runeUp[k] = 1
    packRune(n, this.runeBuf)
    this.upload('data', (k % RUNE_ROW) * RUNE_TEX, DATA_H + RUNE_H - 1 - Math.floor(k / RUNE_ROW), RUNE_TEX, 1, this.runeBuf)
  }

  /** 潛水艇的表（render() 先 prepare 過；密度、視窗大小變了、轉身的時候另一邊算好了才重傳） */
  private syncSub(): void {
    const tab = this.sprite.table()
    if (tab.version === this.tabVer) return
    this.tabVer = tab.version
    // 朝右、朝左、翻過去朝右、翻過去朝左四張表疊在一起（各 nv 列）
    const n = 2 * tab.nu * tab.nv
    if (this.tabBuf.length < n * 2) this.tabBuf = new Float32Array(n * 2)
    const buf = this.tabBuf
    for (let k = 0; k < n; k++) {
      buf[2 * k] = tab.val[k]
      buf[2 * k + 1] = tab.mat[k]
    }
    this.makeTex('tab', tab.nu, 2 * tab.nv, this.gl.RG32F, this.gl.RG, this.gl.FLOAT)
    this.upload('tab', 0, 0, tab.nu, 2 * tab.nv, buf.subarray(0, n * 2))
  }

  // ── 一格 ────────────────────────────────────────────────────────
  /**
   * 把世界畫成 W × H 格（精緻模式，st 是哪一種字）。算好的在 this.out（貼圖），畫不了回傳 false
   * （context 掉了、shader 編不過），這時改用 CPU 版
   */
  render(w: World, W: number, H: number, densK: number, st: HiStyle, pal: Uint8Array, look: HiLook, glow: boolean): boolean {
    if (!this.ready) return false
    const { gl, shot: S } = this
    const { x0, y0, mps } = viewOf(w, W, H, this.view)
    this.mps = mps
    S.W = W
    S.H = H
    S.SW = W * SX
    S.SH = H * SY
    // 取樣點那張圖、潛水艇的表比 GPU 最大的貼圖還大（?cols= 開很多欄）：這一格用 CPU 版
    this.sprite.prepare(w.pose(), mps)
    const tab = this.sprite.table()
    const mt = this.maxTex
    if (S.SW > mt || S.SH > mt || tab.nu > mt || 2 * tab.nv > mt) return false
    S.t = w.t
    S.viewW = S.SW * mps
    S.viewH = S.SH * mps
    S.snowK = 0.8 + 0.3 * densK
    S.kBase = Math.floor(x0 / CHUNK_M) - 1
    S.jBase = Math.floor((y0 - S.viewH - 2 - Y0) / CHUNK_HM)
    S.xoff = x0 - S.kBase * CHUNK_M
    this.yBase = Y0 + S.jBase * CHUNK_HM
    this.packEnv(w, W, H)
    this.timeBegin()

    this.syncTerrain(w, x0, x0 + S.viewW, y0 - S.viewH, y0, S.kBase, S.jBase)
    S.np = this.syncPings(w)
    this.syncStyle(st)
    this.syncSub()
    this.sendLight(w)
    this.sendThings(w)
    this.makeOuts()
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    // 解夢：外面的世界全黑了以後只剩船、氣泡、抓船的觸手，牠的眼睛在後面（passCell）
    S.dark = dreamOf(w, S.SW, S.SH, this.dream).dark
    this.passEcho()
    this.passLight(w.lamp)
    this.passField(w)
    this.passSprite(w)
    this.passCodes(w)
    this.passCell(w, st, pal, look)
    if (glow) this.passBlur()
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.timeEnd()

    const o = this.out
    o.W = W
    o.H = H
    o.cells = this.T('cells').t
    o.rgb = this.T('rgb').t
    o.glow = glow ? this.T('glow').t : null
    o.bg = st.preset.kind === 'duo' ? this.T('bg').t : null
    return true
  }

  // ── 傳資料 ──────────────────────────────────────────────────────
  /** 探照燈的光線（CPU 走，跟 CPU 版一樣長） */
  private sendLight(w: World): void {
    if (!w.lamp) return
    const { aim } = this
    aimBeam(w, aim)
    for (let k = 0; k < BEAM_RAYS; k++) this.beamBuf[k] = aim.hit[k] < 1e9 ? aim.hit[k] : 1e9
    this.upload('beam', 0, 0, BEAM_RAYS, 1, this.beamBuf)
  }

  /** 魚的回波（亮度先算好）、魚、氣泡、千眼、異文、井主 */
  private sendThings(w: World): void {
    const { shot: S, dataBuf: d } = this
    const { x0, y0, mps } = this.view
    const { t } = S
    const bl = w.blips
    for (let b = 0; b < bl.n; b++) put4(d, AT_BLIP + b, bl.x[b] - x0, bl.y[b], bl.a[b] * blipDecay(t - bl.t[b]) * 1.6)
    S.nFish = Math.min(FISH_MAX, w.fishN)
    for (let n = 0; n < S.nFish; n++) {
      const fi = w.fish[n]
      put4(d, AT_FISH + n, fi.x - x0, fi.y, fi.dir)
    }
    const bu = w.bubbles
    for (let n = 0; n < bu.n; n++) put4(d, AT_BUBBLE + n, bu.x[n] - x0, bu.y[n], bu.r[n], Math.min(1, (bu.life[n] - bu.age[n]) / 0.6))
    const x1 = x0 + S.viewW
    const yb = y0 - S.viewH
    S.nEyes = eyesIn(w, x0, x1, yb, y0, this.eyes)
    for (let n = 0; n < S.nEyes; n++) packEyes(this.eyes[n], eyesLum(w, this.eyes[n]), x0, d, AT_EYES + n * EYES_TEX, layerOf(this.eyes, n))
    S.alien = yiwenIn(w, x0, x1, yb, y0)
    const { alien } = S
    if (alien) {
      packYiwen(alien, yiwenLum(w), t, mps, x0, d, AT_ALIEN)
      this.syncRune(alien.rune)
      for (let k = 0; k < PARTS; k++) this.syncRune(alien.relics[k].rune)
    }
    S.lord = lordIn(w, this.lordPose, x0, x1, yb, y0)
    this.upload('data', 0, 0, DATA_W, DATA_H0, d)
    if (S.lord) {
      packLord(this.lordPose, x0, this.lordBuf, 0)
      this.upload('data', 0, DATA_H0, DATA_W, DATA_H1, this.lordBuf)
    }
  }

  /** 輸出的貼圖（大小跟著畫面），還有這一關的冰牆（換關的時候才上傳） */
  private makeOuts(): void {
    const { gl, shot: S, env: E } = this
    const { W, H, SW, SH } = S
    S.EW = Math.ceil(S.viewW / TEX) + 4
    S.EH = Math.ceil(S.viewH / TEX) + 4
    S.e0x = Math.floor(S.xoff / TEX) - 1
    S.e0y = Math.floor((this.view.y0 - S.viewH - this.yBase) / TEX) - 1
    this.makeTex('echo', S.EW, S.EH, gl.RG32F, gl.RG, gl.FLOAT)
    this.makeTex('light', W, H, gl.RGBA32F, gl.RGBA, gl.FLOAT)
    this.makeTex('env', W, H, gl.RGBA32F, gl.RGBA, gl.FLOAT)
    this.makeTex('smk', W, H, gl.RGBA32F, gl.RGBA, gl.FLOAT)
    this.makeTex('ice', W, H, gl.RG32F, gl.RG, gl.FLOAT)
    // 這一關的冰牆（換關的時候才上傳）
    if (E.wall && E.wall !== this.wallUp) {
      this.makeTex('wallM', E.wall.nx, E.wall.ny, gl.RG32F, gl.RG, gl.FLOAT)
      this.upload('wallM', 0, 0, E.wall.nx, E.wall.ny, E.wall.d)
      this.wallUp = E.wall
    }
    this.makeTex('field', SW, SH, gl.RG32F, gl.RG, gl.FLOAT)
    this.makeTex('over', SW, SH, gl.RG32F, gl.RG, gl.FLOAT)
    this.makeTex('codes', W, H, gl.R8, gl.RED, gl.UNSIGNED_BYTE)
    this.makeTex('cells', W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE)
    this.makeTex('rgb', W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE)
    this.makeTex('bg', W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE)
    this.makeTex('glowA', W, H, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT)
    this.makeTex('glowB', W, H, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT)
    this.makeTex('glow', W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, true)
  }

  // ── 一步一步畫 ──────────────────────────────────────────────────
  /** 1. 回波記憶 */
  private passEcho(): void {
    const { gl, shot: S } = this
    const pe = this.p.echo.use()
    this.target('echo', TG.echo)
    this.setTerrain(pe)
    this.setPings(pe)
    pe.i2('u_e0', S.e0x, S.e0y)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** 2. 探照燈；黑煙、前景的冰牆 */
  private passLight(on: boolean): void {
    const { gl, aim, env: E } = this
    const { x0, y0, mps } = this.view
    const pl = this.p.light.use()
    this.target('light', TG.light)
    pl.i('u_on', on ? 1 : 0)
    pl.f2('u_lamp', aim.lx - x0, aim.ly)
    pl.f2('u_dir', aim.dx, aim.dy)
    pl.f('u_span', aim.span)
    this.bind(pl, 'u_beamHit', 'beam')
    pl.f('u_mps', mps).f('u_y0', y0).f('u_t', this.shot.t)
    this.setEnv(pl)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (E.smoky || E.walled) {
      // 黑煙、前景的冰牆（畫面附近沒有就跳過）
      const pz = this.p.zone.use()
      this.target('zone', TG.zone)
      pz.f('u_mps', mps).f('u_y0', y0)
      this.bind(pz, 'u_wallM', 'wallM')
      this.eu.wallG.set(E.wallG)
      pz.v3('u_wallG', this.eu.wallG)
      this.setEnv(pz)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
  }

  /** 3. 每個取樣點 */
  private passField(w: World): void {
    const { gl, aim, env: E, shot: S } = this
    const { x0, y0, mps } = this.view
    const { t } = S
    const tab = this.sprite.table()
    const pf = this.p.field.use()
    pf.i('u_dark', S.dark ? 1 : 0)
    this.target('field', TG.field)
    this.setTerrain(pf)
    this.setPings(pf)
    this.bind(pf, 'u_light', 'light')
    this.bind(pf, 'u_echo', 'echo')
    pf.i2('u_e0', S.e0x, S.e0y).i2('u_eN', S.EW, S.EH)
    pf.i2('u_gBase', S.kBase * CHUNK, S.jBase * CHUNK_H)
    pf.f('u_mps', mps).f('u_y0', y0)
    pf.f2('u_lampP', aim.lx - x0, aim.ly)
    pf.cut('u_nb11', x0 * 1.1).cut('u_nb35', x0 * 0.035).cut('u_nbChg', x0 * CHG_VEIN)
    pf.i('u_chg', chargeNear(w, x0, S.viewW) ? 1 : 0).i('u_chgK', Math.floor(t * CHG_HZ))
    // 電漿的雜訊座標（render.ts 的 base：x × PL_K + t × PL_DRIFT、x × PL_K、y × PL_K - t × PL_DRIFT）
    const p1 = x0 * PL_K + t * PL_DRIFT
    const p2 = x0 * PL_K
    pf.f4('u_nbPl', Math.floor(p1), p1 - Math.floor(p1), Math.floor(p2), p2 - Math.floor(p2))
    pf.cut('u_plY', -t * PL_DRIFT)
    pf.f('u_wf', Math.max(0.2, 1.1 * mps))
    const kid = w.level?.lord?.gem
    if (kid) pf.f4('u_cry', kid.cx - x0, kid.cy, cryR(t - kid.cryT), cryAmp(kid, t))
    else pf.f4('u_cry', 0, 0, 0, 0)
    pf.i('u_kin', this.kin ? 1 : 0)
    pf.v4('u_cu', curseOf(w, x0, this.cu))
    // 發光的路標
    pf.i('u_nLume', E.nLume).i('u_nest', E.nest ? 1 : 0).v4('u_lume', this.eu.lume).f('u_lumeK', lumeK(E.dark)).cut('u_nbLume', x0 * LUME_K)
    const pose = w.pose()
    pf.f2('u_sub', pose.x - x0, pose.y)
    pf.f2('u_subCS', Math.cos(pose.pitch), Math.sin(pose.pitch))
    pf.f2('u_subK', pose.k, pose.kz)
    pf.f2('u_flipCS', Math.cos(pose.flip), Math.sin(pose.flip)).i('u_flipped', pose.flip !== 0 ? 1 : 0)
    pf.f('u_subIce', pose.ice).f('u_subSnag', pose.snag).f4('u_subHole', pose.hole, pose.holeU, pose.holeV, pose.holeFix ?? 0).f('u_subZap', pose.zap ?? 0).i('u_zapK', Math.floor(pose.t * ZAP_HZ))
    pf.v4('u_subCrack', pose.crack ?? NO_CRACK).f2('u_subWear', pose.wear ?? 0, pose.belly ?? 0)
    this.bind(pf, 'u_tab', 'tab')
    pf.i2('u_tabN', tab.nu, tab.nv).f('u_tabRes', tab.res)
    pf.f('u_subT', t).f('u_pingAge', Math.min(1e6, pose.pingAge)).f('u_sonar', pose.sonar ?? 1).i('u_auto', pose.auto ?? true ? 1 : 0).i('u_lightOn', pose.light ? 1 : 0).i('u_power', pose.power ? 1 : 0)
    pf.f('u_prop', ((pose.prop % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)).f('u_propSpeed', pose.propSpeed)
    pf.f('u_portBurst', vnoise2(t * 0.6, 3.3, 99) > 0.62 ? 1 : 0)
    this.bind(pf, 'u_relief', 'relief')
    pf.i('u_icy', E.icy ? 1 : 0).f('u_iceU', (((x0 / ICE_Q) % RELIEF_N) + RELIEF_N) % RELIEF_N)
    this.setEnv(pf)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** 4. 疊上去的小東西（越亮的留著） */
  private passSprite(w: World): void {
    const { gl, env: E, shot: S } = this
    const { dark } = S
    const ps = this.p.sprite.use()
    this.target('over', TG.over, true)
    gl.clearColor(-1, 0, 0, 0)
    gl.clearDepth(1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LESS)
    gl.depthMask(true)
    this.setSprites(ps)
    this.setEnv(ps)
    if (!dark) {
      this.snow(ps, w, 0)
      this.snow(ps, w, 1)
      ps.i('u_quads', 1).i('u_kind', 1).i('u_dataAt', AT_BLIP)
      if (w.blips.n > 0) gl.drawArrays(gl.TRIANGLES, 0, 6 * w.blips.n)
      ps.i('u_quads', 0).i('u_kind', 2).i('u_dataAt', AT_FISH)
      if (S.nFish > 0) gl.drawArrays(gl.POINTS, 0, S.nFish)
    }
    if (E.nVolc > 0 && !dark) {
      ps.i('u_quads', 0).i('u_kind', 4)
      gl.drawArrays(gl.POINTS, 0, E.nVolc * EMBERS)
      // 火山彈後面拖的氣泡、火山彈（一顆一個方塊，裡面切出石頭的形狀）
      const np = puffsFor(this.view.mps)
      ps.i('u_kind', 7).i('u_maxPer', np)
      gl.drawArrays(gl.POINTS, 0, E.nVolc * BOMBS * np)
      ps.i('u_quads', 1).i('u_kind', 5).v4('u_site', SITES)
      gl.drawArrays(gl.TRIANGLES, 0, 6 * E.nVolc * BOMBS)
    }
    ps.i('u_quads', 1).i('u_kind', 3).i('u_dataAt', AT_BUBBLE)
    if (w.bubbles.n > 0) gl.drawArrays(gl.TRIANGLES, 0, 6 * w.bubbles.n)
    if (!dark) {
      if (E.frosty) this.frost(ps)
      this.snow(ps, w, 2)
    }
    if (S.nEyes > 0 && !dark) {
      ps.i('u_quads', 1).i('u_kind', 8).i('u_dataAt', AT_EYES)
      gl.drawArrays(gl.TRIANGLES, 0, 6 * S.nEyes)
      this.quads(ps, 9, S.nEyes * NEYE)
    }
    if (S.alien && !dark) this.alien(ps, S.alien)
    if (S.lord) {
      ps.i('u_quads', 1).i('u_dataAt', AT_LORD)
      this.quads(ps, 20, HC * (HR - 1))
      this.quads(ps, 18, FC * (FR - 1))
      this.quads(ps, 17, NSEG)
      this.quads(ps, 19, NLOOK)
    }
    gl.disable(gl.DEPTH_TEST)
  }

  /** 5. 指定的字（魚、小氣泡）：每格留下最優先的 */
  private passCodes(w: World): void {
    const { gl, shot: S } = this
    const pc = this.p.codes.use()
    this.target('codes', TG.codes)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendEquation(gl.MAX)
    this.setSprites(pc)
    pc.i2('u_cN', S.W, S.H)
    pc.i('u_kind', 2).i('u_dataAt', AT_FISH)
    if (S.nFish > 0 && !S.dark) gl.drawArrays(gl.POINTS, 0, S.nFish)
    pc.i('u_kind', 3).i('u_dataAt', AT_BUBBLE)
    if (w.bubbles.n > 0) gl.drawArrays(gl.POINTS, 0, w.bubbles.n)
    gl.blendEquation(gl.FUNC_ADD)
    gl.disable(gl.BLEND)
  }

  /** 6. 每格挑字、上色 */
  private passCell(w: World, st: HiStyle, pal: Uint8Array, look: HiLook): void {
    const { gl, env: E, shot: S, dream: D, dr } = this
    const { y0, mps } = this.view
    const { t, dark } = S
    const pk = this.p.cell.use()
    this.target('cell', TG.cell)
    this.bind(pk, 'u_field', 'field')
    this.bind(pk, 'u_over', 'over')
    this.bind(pk, 'u_codes', 'codes')
    this.bind(pk, 'u_ramp', 'ramp')
    this.bind(pk, 'u_shape', 'shape')
    this.bind(pk, 'u_ink', 'ink')
    this.bind(pk, 'u_pat', 'pat')
    pk.i('u_nShape', st.shapeG.length).i('u_pattern', st.preset.kind === 'pattern' ? 1 : 0).i('u_duo', st.preset.kind === 'duo' ? 1 : 0).i('u_firstInk', st.firstInk)
    pk.iv('u_fixG', this.fixG)
    pk.i('u_look', look === 'color' ? 0 : look === 'gray' ? 1 : 2)
    for (let k = 0; k < this.pal.length; k++) this.pal[k] = k < pal.length ? pal[k] : 0
    pk.v3('u_pal', this.pal)
    this.bind(pk, 'u_env', 'env')
    this.bind(pk, 'u_smk', 'smk')
    this.bind(pk, 'u_ice', 'ice')
    this.bind(pk, 'u_iceTab', 'iceTab')
    pk.f4('u_wallT', E.wallT[0], E.wallT[1], E.wallT[2], E.wallT[3]).f3('u_wallX', E.wallX[0], E.wallX[1], E.wallX[2])
    this.bind(pk, 'u_light', 'light')
    this.bind(pk, 'u_relief', 'relief')
    pk.f('u_mps', mps).f('u_y0', y0).f('u_emi', w.emi).f('u_emiT', t).i2('u_emiN', S.SW, S.SH).i('u_emiK', Math.floor(t * EMI_HZ))
    pk.i('u_dots', S.nEyes > 0 && !dark ? DOTS0 : 0).i('u_runes', S.alien && !dark ? 1 : 0)
    put4(dr, 0, D.cx, D.cy, D.u, D.on ? 1 : 0)
    put4(dr, 1, D.lid, D.kx, D.dim, D.pupil)
    put4(dr, 2, D.flow, D.rage, D.char, dark ? 1 : 0)
    put4(dr, 3, D.zoom, D.size)
    pk.v4('u_dr', dr)
    this.setEnv(pk)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** 7. 光暈：橫的、直的模糊，最後一次乘上強度、存成 8 位元 */
  private passBlur(): void {
    const { gl, shot: S } = this
    const pb = this.p.blur.use()
    pb.i2('u_size', S.W, S.H)
    const steps = GLOW.passes * 2
    let src = 'glowA'
    for (let s = 0; s < steps; s++) {
      const last = s === steps - 1
      const dst = last ? 'glow' : src === 'glowA' ? 'glowB' : 'glowA'
      this.target(dst, TG[dst])
      this.bind(pb, 'u_src', src)
      const horiz = s % 2 === 0
      pb.i2('u_dir', horiz ? 1 : 0, horiz ? 0 : 1)
      pb.i('u_r', horiz ? GLOW.rx : GLOW.ry)
      pb.f('u_gain', last ? GLOW.gain : 1)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      src = dst
    }
  }

  /** 這一格的關卡環境（CPU 版用一樣的 envOf），排成 uniform 陣列 */
  private packEnv(w: World, W: number, H: number): void {
    const E = envOf(w, this.view, W, H, this.env)
    const { eu: u } = this
    const { x0 } = this.view
    for (let k = 0; k < E.nVent; k++) {
      const v = E.vents[k]
      put4(u.vent, k, v.x - x0, v.y, v.a, v.pre)
      put4(u.vent2, k, v.smoke, v.seed, v.h, v.dir * v.w)
    }
    for (let k = 0; k < E.nVolc; k++) {
      const c = E.volcs[k]
      put4(u.volc, k, c.x - x0, c.y, c.erupt, c.warn)
      put4(u.volc2, k, c.glow, c.te, c.cycle, c.seed)
      put4(u.volc3, k, c.ashD, c.ashR, c.rise, c.H)
      put4(u.volc4, k, c.s, c.I, c.D, c.type)
      put4(u.volc5, k, c.shR, c.sh, c.t2, c.room)
      put4(u.volc6, k, c.flowA, c.flowL, c.flowR, c.fume)
      put4(u.volc7, k, c.floor, c.h, c.halfL, c.halfR)
      put4(u.smkN, k, c.x - x0, c.y, c.s6, c.seed)
      for (let n = 4 * k; n < 4 * k + 4; n++) {
        u.smkP[n] = E.smkP[n]
        u.smkL[n] = E.smkL[n]
      }
    }
    for (let k = 0; k < E.nZone; k++) {
      const z = E.zones[k]
      put4(u.zone, k, z.x0 - x0, z.x1 - x0, z.fog, z.ice)
      put4(u.zone2, k, z.top, z.y0, z.y1, z.cold)
      put4(u.zone3, k, z.sx - x0, z.sw, z.sa, z.smoke)
      put4(u.zoneF, k, z.frz, z.dim, z.chim)
    }
    for (let k = 0; k < E.nFloe; k++) {
      const f = E.floes[k]
      put4(u.floe, k, f.x - x0, f.y, f.hx, f.hy)
      put4(u.floe2, k, f.seed, f.fa)
    }
    for (let k = 0; k < E.nVeil; k++) {
      const v = E.veils[k]
      put4(u.veil, k, v.x - x0, v.y, v.rx, v.ry)
      put4(u.veil2, k, v.d)
    }
    for (let k = 0; k < E.nCrate; k++) {
      const n = E.crates[k]
      put4(u.crate, k, n.x - x0, n.y, n.seed)
    }
    for (let k = 0; k < E.nCliff; k++) {
      const c = E.cliffs[k]
      put4(u.cliff, k, c.x0 - x0, c.x1 - x0, c.yb, c.yt)
      put4(u.cliff2, k, c.ph)
    }
    for (let k = 0; k < E.nLume; k++) {
      const L = E.lumes[k]
      put4(u.lume, k, L.x - x0, L.y, L.r, L.kin!)
    }
  }

  /** 關卡環境的 uniform（light、field、sprite、cell 都要；自由探索的時候 u_envOn = false，其他的不用管） */
  private setEnv(p: Prog): void {
    const E = this.env
    p.i('u_envOn', E.on ? 1 : 0)
    if (!E.on) {
      p.i('u_smoky', 0).i('u_icy', 0).i('u_walled', 0)
      p.i('u_nVent', 0).i('u_nVolc', 0).i('u_nZone', 0).i('u_nFloe', 0).i('u_nVeil', 0).i('u_nCrate', 0).i('u_nCliff', 0)
      return
    }
    const x0 = this.view.x0
    const u = this.eu
    p.f('u_et', E.t).f('u_emps', E.mps)
    p.i('u_nVent', E.nVent).v4('u_vent', u.vent).v4('u_vent2', u.vent2)
    p.i('u_nVolc', E.nVolc).v4('u_volc', u.volc).v4('u_volc2', u.volc2).v4('u_volc3', u.volc3).v4('u_volc4', u.volc4).v4('u_volc5', u.volc5)
    p.v4('u_volc6', u.volc6).v4('u_volc7', u.volc7)
    p.i('u_nZone', E.nZone).v4('u_zone', u.zone).v4('u_zone2', u.zone2).v4('u_zone3', u.zone3).v4('u_zoneF', u.zoneF)
    p.i('u_nFloe', E.nFloe).v4('u_floe', u.floe).v4('u_floe2', u.floe2)
    p.i('u_walled', E.walled ? 1 : 0)
    p.i('u_smoky', E.smoky ? 1 : 0).v4('u_smkN', u.smkN).v4('u_smkP', u.smkP).v4('u_smkL', u.smkL)
      .f4('u_flow', E.flow[0], E.flow[1], E.flow[2], E.flow[3]).f4('u_flow2', E.flow[4], E.flow[5], E.flow[6], E.flow[7])
    p.i('u_nVeil', E.nVeil).v4('u_veil', u.veil).v4('u_veil2', u.veil2)
    p.i('u_nCrate', E.nCrate).v4('u_crate', u.crate)
    p.i('u_nCliff', E.nCliff).v4('u_cliff', u.cliff).v4('u_cliff2', u.cliff2)
    p.f2('u_eye', E.ex - x0, E.ey)
    p.f('u_glare', E.glare)
    p.f4('u_beacon', E.bx - x0, E.by, E.bFloor, E.beacon ? 1 : 0)
    p.f3('u_goal', E.gx - x0, E.gy, E.bAge)
    p.f4('u_home', E.hx - x0, E.hy, E.home ? E.hd : 0, E.hg)
    // 霧、光束的雜訊座標
    p.cut('u_nbF', (x0 - E.drift) * FOG_F).cut('u_nbS', x0 * SHAFT_F).cut('u_nbT', (x0 - E.drift) * STREAK_F).cut('u_nbK', x0 * CLUMP_F)
  }

  private setTerrain(p: Prog): void {
    this.bind(p, 'u_terr', 'terr')
    p.iv4('u_slot', this.slotOf)
    p.f('u_xoff', this.shot.xoff).f('u_yBase', this.yBase)
  }

  private setPings(p: Prog): void {
    this.bind(p, 'u_hits', 'hits')
    p.v4('u_ping', this.pingU)
    p.i('u_np', this.shot.np)
  }

  private setSprites(p: Prog): void {
    const { shot: S, view: v } = this
    this.setPings(p)
    this.bind(p, 'u_field', 'field')
    this.bind(p, 'u_light', 'light')
    this.bind(p, 'u_data', 'data')
    p.i2('u_sN', S.SW, S.SH)
    p.f('u_mps', v.mps).f('u_y0', v.y0).f('u_t', S.t)
  }

  /** 一層海雪（ocean.ts 的 eachSnow）：每一塊、每一顆的位置在 shader 裡用雜湊算 */
  private snow(p: Prog, w: World, layer: number): void {
    const { x0, y0 } = this.view
    const { viewW, viewH, snowK } = this.shot
    const L = SNOW_LAYERS[layer]
    const sx = w.cam.x * (1 - L.par)
    const sy = w.cam.y * (1 - L.par)
    // 衝得很快的時候拉成線：頭在畫面外面、尾巴還在畫面裡的也要畫（跟 render.ts 的 snow 一樣）
    const rx = w.rushX * L.par
    const ry = w.rushY * L.par
    const tailN = streakN(rx, ry, this.view.mps)
    const tx0 = Math.floor((x0 - Math.max(0, rx) - sx) / TILE)
    const tx1 = Math.floor((x0 + viewW - Math.min(0, rx) - sx) / TILE)
    const ty0 = Math.floor((y0 - viewH - Math.max(0, ry) - sy) / TILE)
    const ty1 = Math.floor((y0 - Math.min(0, ry) - sy) / TILE)
    const per = L.dens * TILE * TILE * snowK
    const maxPer = Math.floor(per) + 1
    const ntx = tx1 - tx0 + 1
    const n = ntx * (ty1 - ty0 + 1) * maxPer * tailN
    p.i('u_quads', 0).i('u_kind', 0)
    p.i('u_tailN', tailN).f3('u_tail', rx / tailN, ry / tailN, tailN > 1 ? streakK(rx, ry) : 1)
    p.i2('u_tile0', tx0, ty0).i('u_ntx', ntx).i('u_maxPer', maxPer).f('u_per', per).i('u_seed', L.seed)
    p.f2('u_snowOff', tx0 * TILE + sx - x0, ty0 * TILE + sy)
    p.f('u_bright', L.bright).i('u_front', L.front ? 1 : 0)
    this.gl.drawArrays(this.gl.POINTS, 0, n)
  }

  /** 冰晶（level/ice.ts 的 eachFrost）：一塊一塊擺，哪些看得到、在哪裡、閃多亮在 shader 裡算 */
  private frost(p: Prog): void {
    const { x0, y0 } = this.view
    const { viewW, viewH, snowK } = this.shot
    const { drift } = this.env
    const T = FROST_TILE
    const tx0 = Math.floor(x0 / T)
    const ty0 = Math.floor((y0 - viewH) / T)
    const ntx = Math.floor((x0 + viewW) / T) - tx0 + 1
    const nty = Math.floor(y0 / T) - ty0 + 1
    const per = Math.floor(FROST_N * snowK)
    p.i('u_quads', 0).i('u_kind', 6)
    p.i2('u_tile0', tx0, ty0).i('u_ntx', ntx).i('u_maxPer', per).f('u_per', per)
    p.f2('u_snowOff', tx0 * T - x0, ty0 * T).f('u_bright', ((drift % T) + T) % T)
    this.gl.drawArrays(this.gl.POINTS, 0, ntx * nty * per)
  }

  /** 異文（level/yiwenskin.ts 的 draw）：粉塵、念力那一圈、壞掉的畫面、邊、頂點、字、激光，誰蓋住誰看深度（glsl.ts 的 ALIEN_QUAD） */
  private alien(p: Prog, L: Look): void {
    p.i('u_quads', 1).i('u_dataAt', AT_ALIEN)
    if (L.dust.k > 0.02) this.quads(p, 16, 1)
    if (L.grip > 0.02) this.quads(p, 10, 1)
    if (L.on > 0.02) {
      this.quads(p, 11, 1)
      this.quads(p, 12, NE)
      this.quads(p, 13, NV)
    }
    this.quads(p, 14, 1 + PARTS)
    if (L.beam.k > 0.02 || L.beam.ball > 0.02) this.quads(p, 15, 1)
  }
  private quads(p: Prog, kind: number, n: number): void {
    p.i('u_kind', kind)
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 6 * n)
  }

  // ── GPU 計時（?debug） ─────────────────────────────────────────
  private timeBegin(): void {
    const tm = this.timer
    if (!tm || !this.measure) return
    const gl = this.gl
    // 前幾格的結果好了就拿（GPU 是非同步的，晚一兩格才知道）
    tm.k = -1
    for (let k = 0; k < tm.q.length; k++) {
      if (tm.busy[k] && gl.getQueryParameter(tm.q[k], gl.QUERY_RESULT_AVAILABLE)) {
        tm.busy[k] = false
        if (!gl.getParameter(tm.ext.GPU_DISJOINT_EXT)) {
          const ms = (gl.getQueryParameter(tm.q[k], gl.QUERY_RESULT) as number) / 1e6
          this.gpuMs = Number.isNaN(this.gpuMs) ? ms : this.gpuMs * 0.9 + ms * 0.1
        }
      }
      if (!tm.busy[k] && tm.k < 0) tm.k = k
    }
    if (tm.k >= 0) gl.beginQuery(tm.ext.TIME_ELAPSED_EXT, tm.q[tm.k])
  }

  private timeEnd(): void {
    const tm = this.timer
    if (!tm || !this.measure || tm.k < 0) return
    this.gl.endQuery(tm.ext.TIME_ELAPSED_EXT)
    tm.busy[tm.k] = true
  }

  /** 讀回每格畫哪個字（除錯：跟 CPU 版比）。很慢（要等 GPU 畫完），只在除錯時用 */
  readGlyphs(out: Uint16Array): void {
    const gl = this.gl
    const { W, H } = this.out
    const buf = new Uint8Array(W * H * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo.get('cell')!)
    gl.readBuffer(gl.COLOR_ATTACHMENT0)
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    for (let q = 0; q < W * H; q++) out[q] = buf[4 * q] + 256 * buf[4 * q + 1]
  }

  /** 除錯（?debug 按 K）：雙色字這一格每格的背景色（RGB，跟 HiFrame.bg 一樣排） */
  readBg(out: Uint8Array): void {
    const gl = this.gl
    const { W, H } = this.out
    const buf = new Uint8Array(W * H * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo.get('cell')!)
    gl.readBuffer(gl.COLOR_ATTACHMENT3)
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    gl.readBuffer(gl.COLOR_ATTACHMENT0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    for (let q = 0; q < W * H; q++) {
      out[3 * q] = buf[4 * q]
      out[3 * q + 1] = buf[4 * q + 1]
      out[3 * q + 2] = buf[4 * q + 2]
    }
  }
}

/**
 * 共用單元的貼圖（後面那張一定先建好）：WebGL2 只保證 32 個單元，畫到畫面的那一步（platform/webgl.ts）用掉 8 個，
 * 一張一個不夠用。只能是不會在同一步一起用到的
 */
const SHARE: Record<string, string> = { wallM: 'beam', iceTab: 'hits' }

/** 每一步畫到哪幾張貼圖（先建好，每一格不用再配置） */
const TG = {
  echo: ['echo'], light: ['light', 'env'], zone: ['smk', 'ice'], field: ['field'], over: ['over'], codes: ['codes'],
  cell: ['cells', 'rgb', 'glowA', 'bg'], glowA: ['glowA'], glowB: ['glowB'], glow: ['glow'],
}

const DRAW_BUFS = [
  [WebGL2RenderingContext.COLOR_ATTACHMENT0],
  [WebGL2RenderingContext.COLOR_ATTACHMENT0, WebGL2RenderingContext.COLOR_ATTACHMENT1],
  [WebGL2RenderingContext.COLOR_ATTACHMENT0, WebGL2RenderingContext.COLOR_ATTACHMENT1, WebGL2RenderingContext.COLOR_ATTACHMENT2],
  [WebGL2RenderingContext.COLOR_ATTACHMENT0, WebGL2RenderingContext.COLOR_ATTACHMENT1, WebGL2RenderingContext.COLOR_ATTACHMENT2,
    WebGL2RenderingContext.COLOR_ATTACHMENT3],
]

let shared: GpuRenderer | null | undefined
/** 分段載入時正在編的那一個（編好了變成 shared） */
let staged: GpuRenderer | null = null

/** 精緻模式的 GPU 畫面（第一次用到才建；沒有 WebGL2、或少了需要的功能就是 null）。分段載入還沒編完的話現在一次編完 */
export function getGpu(): GpuRenderer | null {
  if (shared === undefined) {
    const gl = getWebGL()
    if (staged) {
      while (!staged.advance()) {
        // 編完
      }
      shared = staged
      staged = null
    } else shared = gl ? new GpuRenderer(gl) : null
    if (shared && !shared.ready) shared = null
  }
  return shared
}

/**
 * 分段載入：GPU 的 shader 編一點（能平行編的話全部丟出去、每一格看好了沒；不能的話一格編一個）。
 * 回傳編了幾成（0～1；1 = 好了，或者不能用 GPU：getGpu() 會是 null）
 */
export function prepareGpu(): number {
  if (shared !== undefined) return 1
  const gl = getWebGL()
  if (!gl) {
    shared = null
    return 1
  }
  staged ??= new GpuRenderer(gl, true)
  if (!staged.advance()) return staged.progress
  shared = staged.ready ? staged : null
  staged = null
  return 1
}
