/**
 * 用 WebGL2 畫字元畫面（能用的話），再加上 CRT 濾鏡。
 *
 * 為什麼不用 Canvas 2D：Canvas 2D 每一格都要呼叫一次 drawImage 從字元圖集複製一個字，手機上幾千格光是這些呼叫
 * 就要十幾、二十毫秒；上色、光暈各要再疊一次整張畫面，CRT 濾鏡還要把整張 canvas（3 倍螢幕的手機約 300 萬像素）
 * 每一格上傳成貼圖。改用 shader 以後，每一格只上傳「每格畫哪個字、哪種灰階、是什麼東西」（每格 4 byte，
 * 手機上約 26 KB）和光暈（一樣大），字元圖集只在格子大小改變時上傳一次；剩下的都是 GPU 在算：
 *
 *   第 1 步（ASCII）  每個像素找出在哪一格、那一格畫哪個字，從圖集讀出那個像素，乘上顏色、加上光暈
 *                     （光暈在 JS 算好、模糊好，這裡放大時內插）。跟 Canvas 2D 一樣一個像素對一個像素，畫出來一樣
 *   第 2 步（CRT）    開了 CRT 濾鏡的話，第 1 步先畫到一張貼圖上，再用 shader 加上螢幕弧度、掃描線、暗角、色差、
 *                     輕微閃爍畫到畫面上；沒開的話第 1 步直接畫到畫面上
 *
 * - 整個網頁只開一個 WebGL canvas（getWebGL()），換畫面時搬到新的畫面區裡。每個畫面各開一個 context 的話，
 *   切換幾次就會超過瀏覽器的上限，最舊的會被收掉
 * - CRT 輸出最多 2 倍解析度：3 倍的手機要算的像素少一半以上，CRT 本來就有點糊，看不出差別
 * - 螢幕弧度照畫面大小調（crtCurve()）：弧度是照畫面的比例彎的，手機上同樣的比例看起來彎太多、像變形，
 *   直式畫面上下兩邊尤其明顯，所以小螢幕彎得少一點
 * - 掃描線對齊字元的列（每一列字固定幾條），才不會跟字的列互相干擾出條紋
 * - 沒有做螢光點（RGB 直條）：字的筆畫只有一兩個像素寬，每一筆會整個變成紅、綠或藍，看起來像彩色雜訊；
 *   色差也只偏不到一個像素，偏多了細細的字會分成紅藍兩條
 * - 沒有 WebGL2、或瀏覽器只能用軟體算圖（failIfMajorPerformanceCaveat）就回到 Canvas 2D（沒有 CRT 濾鏡）；
 *   context 掉了也是。系統設定「減少動態效果」時 CRT 不閃爍
 * - 精緻模式能整個在 GPU 上算的話（platform/gpu/），每格的字、顏色、光暈本來就在 GPU 的貼圖上，
 *   drawHiTex() 直接拿來畫，連每格的資料都不用上傳
 */
import { MAT_COUNT, type Grid } from '../core/grid'
import type { HiFrame } from '../core/hifi'
import { ATLAS_COLS, type HiAtlas } from './hifi-atlas'
import type { AsciiScreen, Look } from './screen'

/** 一個蓋住整個畫面的大三角形，不用頂點資料；v_uv 的 y 往下（貼圖的第 0 列是畫面最上面） */
const VERT = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

/** 第 1 步：字元。一個像素對一個像素（輸出的大小 = 格數 × 格子大小） */
const ASCII = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_atlas; // 字元圖集（預乘 alpha）
uniform sampler2D u_cells; // 每格一個像素：r = 圖集第幾欄（255 = 不畫）、g = 第幾列、b = 是什麼東西
uniform sampler2D u_glow;  // 光暈（每格一個像素，已經模糊過）
uniform ivec2 u_cell;      // 一格幾個像素
uniform ivec2 u_size;      // 整張多少像素
uniform bool u_flip;       // 直接畫到畫面上（y 要倒過來）；畫到貼圖上不用
uniform bool u_color;
uniform bool u_glowOn;
uniform vec3 u_pal[${MAT_COUNT}];    // 每種東西的顏色（MAT 的種類數）
uniform float u_lift;      // 整體提亮（見 LIFT）
out vec4 o;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (u_flip) p.y = u_size.y - 1 - p.y;
  ivec2 cell = p / u_cell;
  vec4 c = texelFetch(u_cells, cell, 0);
  int col = int(c.r * 255.0 + 0.5);
  vec3 rgb = vec3(0.0);
  if (col < 255) {
    int row = int(c.g * 255.0 + 0.5);
    rgb = texelFetch(u_atlas, ivec2(col, row) * u_cell + (p - cell * u_cell), 0).rgb;
    if (u_color) rgb *= u_pal[int(c.b * 255.0 + 0.5)];
    rgb = pow(rgb, vec3(u_lift));
  }
  if (u_glowOn) rgb += texture(u_glow, (vec2(p) + 0.5) / vec2(u_size)).rgb;
  o = vec4(rgb, 1.0);
}`

/**
 * 第 1 步（精緻模式，core/hifi.ts）：每格畫哪個字（字的編號 16 位元，圖集一列 u_acols 個）、什麼顏色（已經乘上亮度）。
 * 圖集是白色的字，只用墨水量（alpha）。雙色字多一張背景色：沒有墨水的地方是背景、墨水的地方照墨水量混到字的顏色
 */
const HIFI = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_atlas; // 白色的字（alpha = 墨水量）
uniform sampler2D u_cells; // 每格一個像素：r、g = 字的編號（低、高 8 位元）
uniform sampler2D u_rgb;   // 每格一個像素：顏色
uniform sampler2D u_glow;
uniform sampler2D u_bg;    // 雙色字：每格的背景色
uniform bool u_bgOn;
uniform ivec2 u_cell;
uniform ivec2 u_size;
uniform int u_acols;
uniform bool u_flip;
uniform bool u_glowOn;
uniform float u_lift;
out vec4 o;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (u_flip) p.y = u_size.y - 1 - p.y;
  ivec2 cell = p / u_cell;
  vec4 c = texelFetch(u_cells, cell, 0);
  int g = int(c.r * 255.0 + 0.5) + 256 * int(c.g * 255.0 + 0.5);
  // 提亮只乘在這格的顏色上（字的形狀、邊緣的抗鋸齒不變）；背景也提亮，跟字的亮度對得上
  vec3 rgb = u_bgOn ? pow(texelFetch(u_bg, cell, 0).rgb, vec3(u_lift)) : vec3(0.0);
  if (g > 0) {
    ivec2 at = ivec2(g % u_acols, g / u_acols) * u_cell + (p - cell * u_cell);
    rgb = mix(rgb, pow(texelFetch(u_rgb, cell, 0).rgb, vec3(u_lift)), texelFetch(u_atlas, at, 0).a);
  }
  if (u_glowOn) rgb += texture(u_glow, (vec2(p) + 0.5) / vec2(u_size)).rgb;
  o = vec4(rgb, 1.0);
}`

/** 第 2 步：CRT 濾鏡 */
const CRT = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_texel;   // 貼圖一個像素是多少（1 / 大小）
uniform vec2 u_out;     // 輸出的大小（像素）
uniform float u_lines;  // 整個畫面有幾條掃描線
uniform float u_time;   // 秒
uniform float u_motion; // 1 = 會閃爍、有捲動的亮帶；0 = 不要（減少動態效果）
uniform float u_curve;  // 螢幕弧度（見 crtCurve()）
uniform float u_tube;   // 1 = 有螢幕的樣子（掃描線、暗角、閃爍）；0 = 只要瘋狂的扭曲、疊影
uniform float u_haze;   // 0～1：井主的瘋狂值：畫面慢慢扭、看東西有疊影、顏色變髒
uniform vec3 u_roll;    // 井主的夢裡整個畫面左右斜：cos、sin、放大幾倍（斜了以後四個角才不會露出來）
in vec2 v_uv;
out vec4 o;

const float SCAN = 0.16;     // 掃描線之間暗多少（手機上太暗，調淡）
const float ABERR = 0.7;     // 色差：畫面邊緣紅、藍各偏幾個像素
const float VIGNETTE = 0.2;  // 暗角
const float GAIN = 1.1;      // 掃描線、暗角讓整體變暗，補回來

float hash(float n) { return fract(sin(n) * 43758.5453); }

void main() {
  // 弧度：越外圍往外推越多；除以 (1 + u_curve) 讓四邊的中點剛好在邊上，只有四個角被切圓
  vec2 c = v_uv * 2.0 - 1.0;
  c *= (1.0 + u_curve * dot(c, c)) / (1.0 + u_curve);
  vec2 uv = c * 0.5 + 0.5;
  vec2 dEdge = min(uv, 1.0 - uv) * u_out; // 離螢幕邊緣幾個像素
  float edge = clamp(min(dEdge.x, dEdge.y), 0.0, 1.0); // 邊緣抗鋸齒
  if (edge <= 0.0) {
    o = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  // 夢裡：整個畫面慢慢左右斜。轉盤是網頁的元件，疊在這張畫布上面，不會跟著晃（使用者要的）
  if (u_roll.z > 1.0) {
    vec2 q = (uv - 0.5) * u_out / u_roll.z;
    uv = vec2(u_roll.x * q.x - u_roll.y * q.y, u_roll.y * q.x + u_roll.x * q.y) / u_out + 0.5;
  }
  // 瘋狂：整個畫面像泡在水裡慢慢扭（一次好幾秒，不會閃）；減少動態效果的話停住不動
  float mt = u_time * u_motion;
  uv += u_haze * u_haze * vec2(0.011 * sin(uv.y * 9.0 + mt * 1.1), 0.009 * sin(uv.x * 7.0 - mt * 0.9));
  // 色差：紅、藍往外、往內各偏一點，越靠邊越明顯
  vec2 ab = u_tube * c * ABERR * u_texel + u_haze * vec2(0.0035, 0.0012);
  vec3 col = vec3(texture(u_tex, uv + ab).r, texture(u_tex, uv).g, texture(u_tex, uv - ab).b);
  if (u_haze > 0.0) {
    // 疊影：兩份比較暗的，慢慢繞著原本的轉，越瘋離得越遠
    vec2 g = u_haze * vec2(0.02 * cos(mt * 0.55), 0.016 * sin(mt * 0.7));
    vec3 a = texture(u_tex, uv + g).rgb;
    vec3 b = texture(u_tex, uv - 0.7 * g).rgb;
    col = max(col, u_haze * max(a * vec3(0.75, 0.5, 0.35), b * vec3(0.4, 0.6, 0.35)));
    float gray = dot(col, vec3(0.3, 0.59, 0.11));
    col = mix(col, gray * vec3(1.15, 0.95, 0.6), 0.45 * u_haze);
  }
  if (u_tube < 0.5) {
    o = vec4(col, 1.0);
    return;
  }
  // 掃描線（跟著螢幕弧度彎）；亮的地方電子束比較粗，掃描線比較淡
  float s = 0.5 + 0.5 * cos(6.2831853 * uv.y * u_lines);
  float lum = max(col.r, max(col.g, col.b));
  col *= mix(1.0 - SCAN * (1.0 - 0.5 * lum), 1.0, s);
  // 暗角
  vec2 v = uv * (1.0 - uv);
  col *= mix(1.0, pow(16.0 * v.x * v.y, 0.3), VIGNETTE);
  // 輕微閃爍、一條慢慢往下捲的亮帶
  float flicker = 1.0 - 0.018 * u_motion * hash(floor(u_time * 60.0));
  float band = 1.0 + 0.04 * u_motion * pow(0.5 + 0.5 * sin(6.2831853 * (uv.y - u_time * 0.09)), 12.0);
  o = vec4(col * (GAIN * flicker * band * edge), 1.0);
}`

const OUT_DPR = 2 // CRT 輸出最多幾倍解析度

/**
 * CRT 的螢幕弧度：畫面短邊（CSS 像素）LARGE 以上（電腦、平板）用 MAX；SMALL 以下（手機，直的、橫的都是）用 MIN，
 * 中間照短邊的長度內插。弧度是照畫面的比例彎的，同樣的比例在小螢幕上看起來彎太多。
 */
export const CURVE = { MAX: 0.05, MIN: 0.018, SMALL: 420, LARGE: 600 }

export function crtCurve(shortSide: number): number {
  const f = Math.min(1, Math.max(0, (shortSide - CURVE.SMALL) / (CURVE.LARGE - CURVE.SMALL)))
  return CURVE.MIN + (CURVE.MAX - CURVE.MIN) * f
}
/**
 * 整體提亮：第 1 步每格的顏色取這個次方（< 1：暗的提得多、最亮的不變，黑的還是黑的）。
 * 手機的字小、筆畫細，同樣的亮度看起來暗很多，提得多一點：畫面短邊 CURVE.SMALL 以下用 SMALL、CURVE.LARGE 以上用 LARGE，中間內插。
 * 只動最後畫到螢幕上的顏色，挑字、GPU 跟 CPU 比對的結果都不變
 */
export const LIFT = { SMALL: 0.68, LARGE: 0.82 }

export function liftOf(shortSide: number): number {
  const f = Math.min(1, Math.max(0, (shortSide - CURVE.SMALL) / (CURVE.LARGE - CURVE.SMALL)))
  return LIFT.SMALL + (LIFT.LARGE - LIFT.SMALL) * f
}
/**
 * u_pal 的大小：照 MAT 的種類數（以前寫死 40，加到 41 種的時候超過了，整個 WebGL 默默退回 Canvas 2D、CRT 濾鏡不見）
 */
const MAX_MATS = MAT_COUNT

interface Program {
  prog: WebGLProgram
  u: Record<string, WebGLUniformLocation | null>
}

export class WebGLScreen {
  readonly canvas: HTMLCanvasElement
  readonly gl: WebGL2RenderingContext
  /** context 重建一次加 1（GPU 的畫面看到變了就重建自己的貼圖、shader） */
  generation = 0
  private ascii: Program | null = null
  private hifi: Program | null = null
  private crt: Program | null = null
  // 精緻模式（drawHi()）的圖集、每格的字、顏色、光暈
  private hiAtlasTex: WebGLTexture | null = null
  private hiCellTex: WebGLTexture | null = null
  private hiRgbTex: WebGLTexture | null = null
  private hiGlowTex: WebGLTexture | null = null
  private hiBgTex: WebGLTexture | null = null
  private hiAtlasOf: HiAtlas | null = null
  private hiAtlasVer = -1
  private hiCells = new Uint8Array(0)
  private hiW = 0
  private hiH = 0
  private hiPacked: { frame: HiFrame; glow: Uint8ClampedArray | null } | null = null
  /** 畫面上現在是哪一種畫的（換了就一定要重畫） */
  private shownMode: 'ascii' | 'hi' | 'gpu' | null = null
  private atlasTex: WebGLTexture | null = null
  private cellTex: WebGLTexture | null = null
  private glowTex: WebGLTexture | null = null
  private fboTex: WebGLTexture | null = null
  private fbo: WebGLFramebuffer | null = null
  private atlasOf: AsciiScreen | null = null // 現在的圖集是哪個畫面的、第幾版
  private atlasVer = -1
  // 上一次 pack() 的是哪一格、用什麼設定：都一樣的話（畫面靜止時）不用再算、再上傳
  private packed: { grid: Grid; color: boolean; glow: boolean; atlas: number; pal: number } | null = null
  private shownCrt: boolean | null = null // 畫面上現在是不是 CRT 畫的（null = 還沒畫過）
  private cells = new Uint8Array(0)
  private glow = new Uint8ClampedArray(0)
  private gridW = 0 // 每格資料的貼圖大小
  private gridH = 0
  private fboW = 0
  private fboH = 0
  private pal = new Float32Array(MAX_MATS * 3)
  private maxTex = 0
  private lost = false
  private start = performance.now()
  private motion = matchMedia('(prefers-reduced-motion: reduce)')

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas
    this.gl = gl
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault() // 讓瀏覽器之後可以還回來
      this.lost = true
    })
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = !this.init()
    })
    this.lost = !this.init()
  }

  /** 沒有 WebGL2（或只能軟體算圖、shader 編不過）就回傳 null */
  static create(): WebGLScreen | null {
    const canvas = document.createElement('canvas')
    canvas.className = 'gl'
    canvas.setAttribute('aria-hidden', 'true')
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: false,
      failIfMajorPerformanceCaveat: true, powerPreference: 'low-power',
    })
    if (!gl) return null
    const w = new WebGLScreen(canvas, gl)
    return w.lost ? null : w
  }

  /** 編譯、連結一組 shader（編不過的話在 console 印出原因，回傳 null） */
  compile(vert: string, frag: string): WebGLProgram | null {
    const gl = this.gl
    const shader = (type: number, src: string): WebGLShader | null => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s
      console.warn('WebGL shader：', gl.getShaderInfoLog(s))
      return null
    }
    const vs = shader(gl.VERTEX_SHADER, vert)
    const fs = shader(gl.FRAGMENT_SHADER, frag)
    if (!vs || !fs) return null
    const prog = gl.createProgram()!
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('WebGL shader：', gl.getProgramInfoLog(prog))
      return null
    }
    return prog
  }

  /** context 掉了（還沒還回來） */
  get isLost(): boolean {
    return this.lost
  }

  private program(frag: string, names: string[]): Program | null {
    const gl = this.gl
    const prog = this.compile(VERT, frag)
    if (!prog) return null
    const u: Program['u'] = {}
    for (const name of names) u[name] = gl.getUniformLocation(prog, name)
    return { prog, u }
  }

  private texture(filter: number): WebGLTexture {
    const gl = this.gl
    const t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }

  private init(): boolean {
    const gl = this.gl
    this.ascii = this.program(ASCII, ['u_atlas', 'u_cells', 'u_glow', 'u_cell', 'u_size', 'u_flip', 'u_color', 'u_glowOn', 'u_pal', 'u_lift'])
    this.crt = this.program(CRT, ['u_tex', 'u_texel', 'u_out', 'u_lines', 'u_time', 'u_motion', 'u_curve', 'u_haze', 'u_roll', 'u_tube'])
    if (!this.ascii || !this.crt) return false
    // 精緻模式編不過也沒關係（只是不能用精緻模式）
    this.hifi = this.program(HIFI, ['u_atlas', 'u_cells', 'u_rgb', 'u_glow', 'u_bg', 'u_bgOn', 'u_cell', 'u_size', 'u_acols', 'u_flip', 'u_glowOn', 'u_lift'])
    gl.bindVertexArray(gl.createVertexArray()) // 沒有頂點資料，但有些瀏覽器要綁一個 VAO 才肯畫
    this.atlasTex = this.texture(gl.NEAREST)
    this.cellTex = this.texture(gl.NEAREST)
    this.glowTex = this.texture(gl.LINEAR)
    this.fboTex = this.texture(gl.LINEAR)
    this.hiAtlasTex = this.texture(gl.NEAREST)
    this.hiCellTex = this.texture(gl.NEAREST)
    this.hiRgbTex = this.texture(gl.NEAREST)
    this.hiGlowTex = this.texture(gl.LINEAR)
    this.hiBgTex = this.texture(gl.NEAREST)
    this.fbo = gl.createFramebuffer()
    this.atlasOf = null
    this.packed = null
    this.hiAtlasOf = null
    this.hiPacked = null
    this.hiW = this.hiH = 0
    this.shownCrt = null
    this.shownMode = null
    this.gridW = this.gridH = this.fboW = this.fboH = 0
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    this.generation++
    return true
  }

  /**
   * 畫一格：screen 是這個畫面的字元圖集、格子大小（Canvas 2D 那一層），crt = 要不要加 CRT 濾鏡。
   * 畫面的大小、位置跟 screen.canvas 一樣（CSS）。畫不出來（context 掉了、畫面太大）回傳 false，這時改用 Canvas 2D 畫。
   * 畫面靜止時傳同一個 Grid 進來就好：每格的資料不重算、不重傳，沒開 CRT 的話連畫都不用畫。
   */
  draw(screen: AsciiScreen, grid: Grid, look: Look, crt: boolean): boolean {
    if (this.lost || !this.ascii || !this.crt) return false
    crt = this.post(crt)
    const gl = this.gl
    const { cw, ch } = screen
    const { W, H } = grid
    const sw = W * cw // 第 1 步的大小：一個像素對一個像素
    const sh = H * ch
    const atlas = screen.atlasCanvas
    if (W === 0 || H === 0 || sw > this.maxTex || sh > this.maxTex || atlas.width > this.maxTex || atlas.height > this.maxTex) return false
    if (screen.palette.length / 3 > MAX_MATS) return false

    // 字元圖集：換了畫面、或格子大小變了（圖集重建）才上傳
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex)
    if (this.atlasOf !== screen || this.atlasVer !== screen.atlasVersion) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true) // 疊在黑底上：顏色 × 墨水量
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      this.atlasOf = screen
      this.atlasVer = screen.atlasVersion
    }

    // 每格的資料、光暈：跟上一次是同一格、設定也一樣（畫面靜止時，畫面會傳同一個 Grid 進來）就不用重算、重傳
    if (W !== this.gridW || H !== this.gridH) {
      this.cells = new Uint8Array(W * H * 4)
      this.glow = new Uint8ClampedArray(W * H * 4)
      // 各自綁在自己的單元上（綁在第 0 個的話會換掉字元圖集，那一格就畫錯了）
      for (const [unit, t] of [[gl.TEXTURE1, this.cellTex], [gl.TEXTURE2, this.glowTex]] as const) {
        gl.activeTexture(unit)
        gl.bindTexture(gl.TEXTURE_2D, t)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      }
      this.gridW = W
      this.gridH = H
      this.packed = null
    }
    const p = this.packed
    const same = p !== null && p.grid === grid && p.color === look.color && p.glow === look.glow
      && p.atlas === screen.atlasVersion && p.pal === screen.paletteVersion && this.atlasOf === screen
    if (!same) {
      screen.pack(grid, look, this.cells, look.glow ? this.glow : null)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, this.cellTex)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, this.cells)
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, this.glowTex)
      if (look.glow) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, this.glow)
      this.packed = { grid, color: look.color, glow: look.glow, atlas: screen.atlasVersion, pal: screen.paletteVersion }
    }

    return this.present(screen, W, H, crt, same, 'ascii', () => {
      const a = this.ascii!
      gl.useProgram(a.prog)
      gl.uniform1i(a.u.u_atlas, 0)
      gl.uniform1i(a.u.u_cells, 1)
      gl.uniform1i(a.u.u_glow, 2)
      gl.uniform2i(a.u.u_cell, cw, ch)
      gl.uniform2i(a.u.u_size, sw, sh)
      gl.uniform1i(a.u.u_flip, crt ? 0 : 1)
      gl.uniform1i(a.u.u_color, look.color ? 1 : 0)
      gl.uniform1i(a.u.u_glowOn, look.glow ? 1 : 0)
      gl.uniform1f(a.u.u_lift, liftOf(Math.min(sw, sh) / screen.dpr))
      if (look.color) {
        const p = screen.palette
        for (let k = 0; k < p.length; k++) this.pal[k] = p[k] / 255
        gl.uniform3fv(a.u.u_pal, this.pal)
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    })
  }

  /**
   * 精緻模式（core/hifi.ts）：每格畫哪個字、什麼顏色已經算好了（HiFrame），glow 是模糊好的光暈（null = 不要光暈）。
   * 格子大小、畫面位置跟 screen 一樣（同一個畫面區）。同一個 HiFrame、同一個光暈陣列再傳進來就不重傳
   */
  drawHi(screen: AsciiScreen, atlas: HiAtlas, frame: HiFrame, glow: Uint8ClampedArray | null, crt: boolean): boolean {
    if (this.lost || !this.hifi || !this.crt) return false
    crt = this.post(crt)
    const gl = this.gl
    const { cw, ch } = screen
    const { W, H } = frame
    const sw = W * cw
    const sh = H * ch
    if (W === 0 || H === 0 || sw > this.maxTex || sh > this.maxTex) return false
    atlas.ensure(cw, ch)
    if (atlas.canvas.width > this.maxTex || atlas.canvas.height > this.maxTex) return false

    this.bindHiAtlas(atlas)
    if (W !== this.hiW || H !== this.hiH) {
      this.hiCells = new Uint8Array(W * H * 4)
      for (const [unit, t] of [[gl.TEXTURE5, this.hiCellTex], [gl.TEXTURE6, this.hiRgbTex], [gl.TEXTURE7, this.hiGlowTex]] as const) {
        gl.activeTexture(unit)
        gl.bindTexture(gl.TEXTURE_2D, t)
        gl.texImage2D(gl.TEXTURE_2D, 0, unit === gl.TEXTURE6 ? gl.RGB8 : gl.RGBA8, W, H, 0, unit === gl.TEXTURE6 ? gl.RGB : gl.RGBA, gl.UNSIGNED_BYTE, null)
      }
      // 雙色字的背景色：畫的時候綁在第 3 個單元（CRT 的貼圖在第 1 步不用，見 hiStep1）
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(gl.TEXTURE_2D, this.hiBgTex)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, W, H, 0, gl.RGB, gl.UNSIGNED_BYTE, null)
      this.hiW = W
      this.hiH = H
      this.hiPacked = null
    }
    const p = this.hiPacked
    const same = p !== null && p.frame === frame && p.glow === glow
    if (!same) {
      const cells = this.hiCells
      const g = frame.glyph
      for (let q = 0, n = W * H; q < n; q++) {
        cells[4 * q] = g[q] & 255
        cells[4 * q + 1] = g[q] >> 8
      }
      gl.activeTexture(gl.TEXTURE5)
      gl.bindTexture(gl.TEXTURE_2D, this.hiCellTex)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, cells)
      gl.activeTexture(gl.TEXTURE6)
      gl.bindTexture(gl.TEXTURE_2D, this.hiRgbTex)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGB, gl.UNSIGNED_BYTE, frame.rgb)
      if (glow) {
        gl.activeTexture(gl.TEXTURE7)
        gl.bindTexture(gl.TEXTURE_2D, this.hiGlowTex)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, glow)
      }
      if (frame.bgOn) {
        gl.activeTexture(gl.TEXTURE3)
        gl.bindTexture(gl.TEXTURE_2D, this.hiBgTex)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGB, gl.UNSIGNED_BYTE, frame.bg)
      }
      this.hiPacked = { frame, glow }
    }
    const bg = frame.bgOn ? this.hiBgTex : null
    return this.present(screen, W, H, crt, same, 'hi', () => this.hiStep1(cw, ch, sw, sh, crt, glow !== null, screen.dpr, bg))
  }

  /** 精緻模式的圖集（第 4 個單元）：換了圖集、或圖集重畫了才上傳 */
  private bindHiAtlas(atlas: HiAtlas): void {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE4)
    gl.bindTexture(gl.TEXTURE_2D, this.hiAtlasTex)
    if (this.hiAtlasOf !== atlas || this.hiAtlasVer !== atlas.version) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas)
      this.hiAtlasOf = atlas
      this.hiAtlasVer = atlas.version
      this.hiPacked = null
    }
  }

  /**
   * 精緻模式的第 1 步：字在第 4 個單元，每格的字、顏色、光暈在第 5、6、7 個。
   * 雙色字的背景色（bg）綁在第 3 個：那是 CRT 第 2 步讀的貼圖，第 1 步正在畫進它，本來就不能綁著（present() 先解開了），
   * 第 2 步會再綁回去
   */
  private hiStep1(cw: number, ch: number, sw: number, sh: number, crt: boolean, glow: boolean, dpr: number, bg: WebGLTexture | null): void {
    const gl = this.gl
    const a = this.hifi!
    gl.useProgram(a.prog)
    gl.uniform1i(a.u.u_atlas, 4)
    gl.uniform1i(a.u.u_cells, 5)
    gl.uniform1i(a.u.u_rgb, 6)
    gl.uniform1i(a.u.u_glow, 7)
    if (bg) {
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(gl.TEXTURE_2D, bg)
    }
    gl.uniform1i(a.u.u_bg, 3)
    gl.uniform1i(a.u.u_bgOn, bg ? 1 : 0)
    gl.uniform2i(a.u.u_cell, cw, ch)
    gl.uniform2i(a.u.u_size, sw, sh)
    gl.uniform1i(a.u.u_acols, ATLAS_COLS)
    gl.uniform1i(a.u.u_flip, crt ? 0 : 1)
    gl.uniform1i(a.u.u_glowOn, glow ? 1 : 0)
    gl.uniform1f(a.u.u_lift, liftOf(Math.min(sw, sh) / dpr))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /**
   * 精緻模式，每格的資料已經在 GPU 上了（platform/gpu/ 算好的貼圖：字的編號、顏色、模糊好的光暈），直接拿來畫。
   * W × H 是格數；glow = null 是不要光暈；bg = null 是背景黑的（雙色字以外的畫質）
   */
  drawHiTex(screen: AsciiScreen, atlas: HiAtlas, W: number, H: number,
    cells: WebGLTexture, rgb: WebGLTexture, glow: WebGLTexture | null, bg: WebGLTexture | null, crt: boolean): boolean {
    if (this.lost || !this.hifi || !this.crt) return false
    crt = this.post(crt)
    const gl = this.gl
    const { cw, ch } = screen
    const sw = W * cw
    const sh = H * ch
    if (W === 0 || H === 0 || sw > this.maxTex || sh > this.maxTex) return false
    atlas.ensure(cw, ch)
    if (atlas.canvas.width > this.maxTex || atlas.canvas.height > this.maxTex) return false
    this.bindHiAtlas(atlas)
    gl.activeTexture(gl.TEXTURE5)
    gl.bindTexture(gl.TEXTURE_2D, cells)
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, rgb)
    gl.activeTexture(gl.TEXTURE7)
    gl.bindTexture(gl.TEXTURE_2D, glow)
    // 第 5～7 個單元換成別的貼圖了：之後回到 CPU 挑字的話，那邊要重新綁、重新上傳
    this.hiPacked = null
    this.hiW = this.hiH = 0
    return this.present(screen, W, H, crt, false, 'gpu', () => this.hiStep1(cw, ch, sw, sh, crt, glow !== null, screen.dpr, bg))
  }

  /**
   * 第 1 步（step1：設好 program、uniform 再畫）畫到畫面、或開了 CRT 的話先畫到貼圖上，再做第 2 步 CRT。
   * same = 每格的資料跟上一次一樣（畫面靜止）
   */
  private present(screen: AsciiScreen, W: number, H: number, crt: boolean, same: boolean, mode: 'ascii' | 'hi' | 'gpu', step1: () => void): boolean {
    const gl = this.gl
    const { cw, ch, dpr } = screen
    const sw = W * cw
    const sh = H * ch
    if (this.shownMode !== mode) same = false // 剛換了畫法：畫面上是另一種畫的
    this.shownMode = mode
    // 輸出的大小、位置跟字元 canvas 一樣（CSS）；開了 CRT 的話解析度最多 2 倍
    const scale = this.tube ? Math.min(dpr, OUT_DPR) / dpr : 1
    const ow = Math.max(1, Math.round(sw * scale))
    const oh = Math.max(1, Math.round(sh * scale))
    const cs = this.canvas
    let resized = false
    if (cs.width !== ow || cs.height !== oh) {
      cs.width = ow // 改大小會清掉畫面，一定要重畫
      cs.height = oh
      resized = true
    }
    const ss = screen.canvas.style
    const st = cs.style
    if (st.left !== ss.left) st.left = ss.left
    if (st.top !== ss.top) st.top = ss.top
    if (st.width !== ss.width) st.width = ss.width
    if (st.height !== ss.height) st.height = ss.height

    // 畫面沒變、也沒開 CRT（CRT 會閃爍、捲動，每一格都要畫）：上一格還留在畫面上，什麼都不用畫。
    // 沒有呼叫任何畫圖指令的話，瀏覽器就繼續顯示上一次畫好的畫面（preserveDrawingBuffer 是 false 也一樣）
    if (same && !crt && this.shownCrt === false && !resized) return true
    // 開著 CRT、畫面沒變的話，第 1 步上一格畫好的貼圖還在，只要重畫第 2 步（閃爍、捲動）
    const fboReady = crt && same && this.shownCrt === true && sw === this.fboW && sh === this.fboH
    this.shownCrt = crt

    // 第 1 步：字元
    if (!fboReady) {
      if (crt) {
        gl.activeTexture(gl.TEXTURE3)
        gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
        if (sw !== this.fboW || sh !== this.fboH) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, sw, sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0)
          this.fboW = sw
          this.fboH = sh
        }
        gl.bindTexture(gl.TEXTURE_2D, null) // 畫進這張貼圖的時候不能同時拿它來讀
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      }
      gl.viewport(0, 0, sw, sh)
      step1()
    }

    // 第 2 步：CRT 濾鏡
    if (crt) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, ow, oh)
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
      const c = this.crt!
      gl.useProgram(c.prog)
      gl.uniform1i(c.u.u_tex, 3)
      gl.uniform2f(c.u.u_texel, 1 / sw, 1 / sh)
      gl.uniform2f(c.u.u_out, ow, oh)
      // 每列字幾條掃描線：大約每 3 個輸出像素一條，至少 2 條
      gl.uniform1f(c.u.u_lines, H * Math.max(2, Math.round(oh / H / 3)))
      gl.uniform1f(c.u.u_time, (performance.now() - this.start) / 1000)
      gl.uniform1f(c.u.u_motion, this.motion.matches ? 0 : 1)
      gl.uniform1f(c.u.u_haze, this.haze)
      const a = this.motion.matches ? 0 : this.roll
      // 至少放大到四個角都蓋得住
      const wide = Math.max(ow / oh, oh / ow)
      gl.uniform3f(c.u.u_roll, Math.cos(a), Math.sin(a), Math.max(this.over, Math.cos(a) + wide * Math.abs(Math.sin(a))))
      gl.uniform1f(c.u.u_tube, this.tube ? 1 : 0)
      gl.uniform1f(c.u.u_curve, this.tube ? crtCurve(Math.min(sw, sh) / dpr) : 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    return true
  }

  /** 井主的瘋狂值（0～1）：畫面扭曲、疊影 */
  haze = 0
  /** 井主的夢裡：整個畫面斜幾弧度、平常先放大幾倍（固定的一點點：照角度縮放的話，字會一下子清楚、一下子糊） */
  roll = 0
  over = 1
  /** 第 2 步要不要螢幕的樣子（掃描線、弧度、暗角）；沒開 CRT 但是在發瘋的話，第 2 步只做扭曲和疊影 */
  private tube = false

  /** 要不要做第 2 步：開了 CRT，或在發瘋、在夢裡（CRT 預設是關的，只做在 CRT 裡的話大部分的人看不到） */
  private post(crt: boolean): boolean {
    this.tube = crt
    return crt || this.haze > 0.01 || this.over > 1
  }

  /** 換畫面：畫布搬到新的畫面區，下一格一定要畫 */
  moved(): void {
    this.shownCrt = null
  }
}

let shared: WebGLScreen | null | undefined

/** 整個網頁共用的 WebGL 畫面（第一次用到才建立）；不能用的話是 null（改用 Canvas 2D，沒有 CRT 濾鏡） */
export function getWebGL(): WebGLScreen | null {
  if (shared === undefined) shared = WebGLScreen.create()
  return shared
}
