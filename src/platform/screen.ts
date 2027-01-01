/**
 * 把字元畫面（Grid）畫到 <canvas> 上，取代終端機。
 *
 * 能用 WebGL2 的話，實際上是 platform/webgl.ts 用 shader 畫的：這裡只準備字元圖集、每格要畫哪個字（pack()）。
 * 下面的 Canvas 2D 畫法（draw()）是沒有 WebGL2 時的備用，兩種畫出來一樣。
 *
 * - 每一格是 1 : 2 的長方形（跟終端機的字一樣瘦長，ASPECT = 2），格子大小對齊實體像素，字才不會糊。
 * - 字先畫進一張「字元圖集」（每個字 × 每種灰階各一格），之後每一格只要從圖集複製一塊（drawImage），
 *   比每格 fillText 快很多。
 * - 灰階用終端機 256 色裡的灰階（232~255），跟終端機版看起來一樣。
 *
 * 網頁版多的三件事（顏色、光暈可以關掉，關掉就跟終端機版一樣）：
 * - 顏色：core/classic.ts 會說每一格畫的是什麼（Grid.mat），照 PALETTE 上色。字還是照灰階畫，再把一張
 *   「每格一個像素」的顏色圖放大、用 multiply 疊上去：黑底乘什麼都還是黑的，字就變成那個顏色。
 *   每格只要寫一個像素，整張畫面只多一次 drawImage。
 * - 光暈：每一格發出多少光（字的墨水量 × 亮度，只算比 GLOW.threshold 亮的部分）算成另一張每格一個像素的圖，
 *   模糊之後放大、用 lighter 加上去。用格子算、不拿畫好的像素去模糊：很便宜，細細的筆畫也不會因為縮小取樣而一閃一閃。
 * - 字型校正：每次重建圖集都量一次每個字實際的墨水量（字型、格子大小不同，墨水量就不同）。
 *   亮度字元照量到的墨水量重新排序（fitRamp）；灰階模式再補每個字的亮度，讓「墨水量 × 灰階」等於
 *   core/grid.ts 照 Menlo 算好的亮度，換了字型也不會忽明忽暗。描邊字元、泡泡、魚照字面畫，不換。
 */
import { ASPECT, GRAY_CODES, LITERAL, MAT, MAT_COUNT, type Grid } from '../core/grid'
import { boxBlur, fitRamp, type RampFit } from './calibrate'

export const BG = '#000000' // 背景色（終端機的黑底）
const DEFAULT_GRAY = 229 // 「預設顏色」的字（單色模式）多亮
export const FONT_FAMILY = 'Menlo, "SF Mono", Monaco, Consolas, "DejaVu Sans Mono", "Liberation Mono", "Roboto Mono", monospace'

export type RGB = readonly [number, number, number]

/**
 * 每種東西的顏色（乘在灰階的字上，所以 255 = 不變暗）。
 * 海裡很暗，顏色分兩組：聲納看到的（波前、回波、目標）是螢幕的青綠色、琥珀色，岩壁的回波一律是綠色；
 * 眼睛看到的（探照燈照到的岩石、海雪、潛水艇）是自然的顏色，燈是暖的。
 * 同一片岩壁聲納、探照燈都照到的話用探照燈的顏色（render.ts 的 base()）：綠的 = 聲納記得的，彩色的 = 現在看得到的。
 * 疊在畫面上的儀表（ui/ascii-panel.ts）也用這一份：鐵件跟船殼要是同一種鐵
 */
export const PALETTE: Record<keyof typeof MAT, RGB> = {
  NONE: [255, 255, 255],
  WATER: [60, 130, 170],
  SNOW: [150, 185, 210],
  SNOW_LIT: [255, 232, 185],
  BIO: [90, 255, 230],
  BEAM: [255, 226, 160],
  RING: [100, 255, 215],
  WAKE: [40, 190, 175],
  ECHO: [125, 255, 150],
  ECHO_HOT: [215, 255, 225],
  ROCK: [182, 164, 138],
  ROCK_LAYER: [204, 128, 98],
  HULL: [165, 182, 200],
  HULL_RUST: [196, 120, 90],
  PORT: [255, 196, 100],
  GLASS: [170, 225, 255],
  PROP: [226, 178, 96],
  NAV_G: [80, 255, 120],
  NAV_R: [255, 70, 60],
  STROBE: [255, 255, 255],
  DOME: [120, 215, 255],
  LAMP: [255, 244, 210],
  BUBBLE: [195, 235, 255],
  FISH: [205, 220, 230],
  BLIP: [255, 200, 80],
  TEXT: [255, 255, 255],
  // 關卡：冰是冷的淡藍、熔岩是橘紅、火山灰是灰的、混濁的水偏黃綠；信標用整個畫面都沒有的洋紅色，一眼就找得到
  // 冰：朝光的切面是帶藍的白、背光的是冰川那種深藍（真的冰山就是這兩種顏色）
  ICE: [196, 234, 255],
  ICE_FG: [84, 156, 226],
  // 前景的冰牆（照冰洞的照片）：最前面是飽和的深藍，後面透著光的是青藍色
  ICE_DEEP: [30, 112, 208],
  ICE_SEA: [66, 206, 232],
  LAVA: [255, 118, 40],
  LAVA_LIT: [222, 104, 70],
  EMBER: [255, 162, 64],
  // 火山彈：冷掉的殼是玄武岩的暗灰褐色，裂縫裡最燙的岩漿是金黃色（比煙裡透出來的橘光黃，才不會混在一起；越冷越橘、越紅）
  BASALT: [148, 130, 122],
  MAGMA: [255, 198, 94],
  // 結冰的岩石：冷的灰藍色（一般岩石是暖的米色，放在冰旁邊看起來像沒結冰）
  ROCK_ICED: [116, 140, 170],
  ASH: [128, 118, 112],
  SILT: [140, 150, 112],
  STEAM: [240, 226, 205],
  SHAFT: [172, 230, 255],
  BEACON: [255, 96, 214],
  BRINE: [215, 245, 255],
  DEBRIS: [120, 104, 80],
  // 礦石：偏紫的鐵灰色（跟一般岩石的米色、冰的淡藍分得出來），反光的顆粒是金色的
  ORE: [136, 128, 166],
  ORE_GLINT: [255, 220, 140],
  // 海中斷崖的邊界：偏藍的回波（岩壁的回波是綠的：一看就知道是水裡的一層，不是岩石）
  CLIFF: [130, 185, 255],
  // 帶電的礦石：飽和的藍紫色（比斷崖的回波、冰都藍、都紫）；電是白裡帶藍（比閃光燈的純白冷）
  CHARGE: [132, 152, 255],
  ZAP: [214, 228, 255],
  // 電漿：比礦脈偏紫（像電漿球的光絲）
  PLASMA: [168, 130, 255],
  // 發光的路標：深海生物冷光的青藍色（比回波的綠藍、比斷崖的回波和帶電礦石青；整個畫面只有它是這種顏色）
  LUME: [64, 224, 255],
  // 黑煙：很暗、帶一點暖的灰。字很濃（實心的煙團）、顏色很暗，才像不透光的黑煙；顏色亮的話就變成白色的蒸氣
  SMOKE: [100, 92, 90],
  // 海怪：皮是灰裡帶紫的肉色（岩石是暖的米色、船是冷的灰藍，都不像），光是病懨懨的綠（回波的綠偏青、比較亮）
  BEAST: [172, 148, 168],
  BEAST_GLOW: [126, 236, 92],
  BEAST_EYE: [236, 222, 96],
  BEAST_IRIS: [255, 74, 58],
  // 井主：祭袍的配色。白布、金邊最莊嚴；金色接眼球的火，陰影和觸手的紫接項鍊外圈的紫，整隻才是一套。
  // 陰影的紫跟白布差不多亮：暗是靠字畫得少，這裡也變暗的話，交界會像貼了一塊補丁
  CLOAK: [232, 212, 174],
  MIRE: [140, 107, 192],
  GILT: [250, 200, 100],
  CLOAK_FOLD: [192, 162, 218],
  // 打撈箱：純黃（比熔岩、舷窗的橘黃更黃），遠遠一閃一閃就知道是可以撿的東西
  LOOT: [255, 232, 74],
}

/** 光暈：比 threshold 亮的部分才發光；模糊的半徑以格為單位（格子是 1 : 2，直的半徑一半，看起來才是圓的） */
export const GLOW = { threshold: 0.32, gain: 0.7, rx: 2, ry: 1, passes: 2 }

/** 這一格要怎麼畫（每一格都會讀，由畫面依設定給） */
export interface Look {
  color: boolean
  glow: boolean
}

/** 格子大小怎麼決定 */
export interface FitOptions {
  maxCols: number // 大約最多幾欄、幾列（越多越細緻，也越慢；為了鋪滿可能再多一點，見 SPARE）
  maxRows: number
  minCell: number // 一格最窄幾個 CSS 像素（太小字會糊成一片）
  fixed?: { cols: number; rows: number } // 固定的格數（例如波紋固定 60 × 20），只縮放
}

/**
 * 格子要是整數個實體像素（不然字會糊），往下取整數就要多幾欄才鋪得滿：最多比 maxCols、maxRows 多兩成，
 * 再多會變慢，改成格子大一個像素
 */
export const SPARE = 1.2

/** 幾欄、幾列，一格多寬、多高（實體像素） */
export interface GridFit {
  cols: number
  rows: number
  cw: number
  ch: number
}

/**
 * 可用的空間（CSS 像素）、一個 CSS 像素是幾個實體像素 → 格數和格子大小（不碰 DOM，測試在 Node 跑）。
 * 一定鋪滿整個空間：除不盡的多畫一格，超出去的切掉（.stage 的 overflow）。以前欄數卡死在 maxCols，電腦上兩邊幾乎都有黑邊
 * （1276 寬、兩倍像素：一格想要 4.64 像素、取成 4，550 欄只有 2200 像素，螢幕有 2552）
 */
export function fitGrid(areaW: number, areaH: number, dpr: number, opt: FitOptions): GridFit {
  let cell: number
  if (opt.fixed) {
    cell = Math.min(areaW / opt.fixed.cols, areaH / (ASPECT * opt.fixed.rows))
  } else {
    cell = Math.max(opt.minCell, areaW / opt.maxCols, areaH / (ASPECT * opt.maxRows))
    cell = Math.min(cell, areaW / 20, areaH / (ASPECT * 10)) // 至少 20 × 10 格（跟終端機版一樣）
  }
  const want = cell * dpr
  let cw = Math.max(2, Math.floor(want))
  if (!opt.fixed && want > cw * SPARE) cw++
  const ch = Math.round(cw * ASPECT)
  const cols = opt.fixed ? opt.fixed.cols : Math.max(20, Math.ceil((areaW * dpr) / cw))
  const rows = opt.fixed ? opt.fixed.rows : Math.max(10, Math.ceil((areaH * dpr) / ch))
  return { cols, rows, cw, ch }
}

export interface ScreenOptions {
  /** 由暗到亮的亮度字元（第一個是空白）：字型校正會照實際的墨水量重新排序 */
  ramp?: string
  /** ramp 原本假設的墨水量（render.ts 的 INK）：灰階模式的亮度是照它算的，校正時補回來 */
  ink?: readonly number[]
  /** 沒說是什麼東西的格子（MAT.NONE，例如波紋）用什麼顏色 */
  tint?: RGB
}

// 色碼 → 圖集裡的第幾列：232~255 → 0~23、231（全白）→ 24、-1（預設顏色）→ 25
const TONE_ROW = new Int8Array(257).fill(25)
GRAY_CODES.forEach(([, code], k) => (TONE_ROW[code + 1] = k))
const GRAYS = [...GRAY_CODES.map(([g]) => g), DEFAULT_GRAY]
const ROWS = GRAYS.length
const DEFAULT_ROW = ROWS - 1
const gray = (g: number): string => `rgb(${g}, ${g}, ${g})`

export class AsciiScreen {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private atlas: HTMLCanvasElement
  private glyphs: string // 圖集前面的欄：每個字照字面畫
  private ramp: string
  private ink: readonly number[] | undefined
  // 字碼 → 圖集裡的第幾欄（-1 = 圖集裡沒有）。輪廓的字有 ASCII 以外的（core/edge.ts 的 ¯），所以整個 BMP 都查得到
  private colLit = new Int16Array(0x10000).fill(-1) // 照字面
  private colRamp = new Int16Array(0x10000).fill(-1) // 亮度字元（校正過的）
  private light = new Float32Array(0) // 圖集每一格發出多少光（墨水量 × 亮度，最濃的字全白 = 1）
  private pal = new Uint8Array(MAT_COUNT * 3) // 每種東西的顏色
  private fontCss = ''
  private baseline = 0 // 字的基線在格子裡的高度（實體像素）
  // 顏色、光暈用的「每格一個像素」的圖
  private tintCanvas: HTMLCanvasElement | null = null
  private tintImg: ImageData | null = null
  private glowCanvas: HTMLCanvasElement | null = null
  private glowImg: ImageData | null = null
  private glowRGB: Float32Array[] = []
  private glowTmp = new Float32Array(0)
  /** 最近一次字型校正的結果（除錯用：第 k 級亮度畫哪個字、墨水量、補了多少亮度） */
  calibration: RampFit | null = null
  /** 圖集重建一次就加 1（WebGL 看到變了才重新上傳） */
  atlasVersion = 0
  /** 顏色改一次就加 1（光暈的顏色跟著字，畫面沒變但顏色變了也要重畫） */
  paletteVersion = 0
  cols = 0
  rows = 0
  cw = 0 // 一格的寬、高（實體像素）
  ch = 0
  dpr = 1
  cssCellW = 0 // 一格的寬、高（CSS 像素）
  cssCellH = 0

  /** glyphs：會用到的字（預先畫進圖集）；其他字會慢慢用 fillText 畫 */
  constructor(canvas: HTMLCanvasElement, glyphs: string, opt: ScreenOptions = {}) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { alpha: false })!
    this.atlas = document.createElement('canvas')
    this.ramp = opt.ramp ?? ''
    this.ink = opt.ink
    this.glyphs = [...new Set((glyphs + this.ramp).replace(/ /g, ''))].join('')
    for (const [name, rgb] of Object.entries(PALETTE)) this.setColor(MAT[name as keyof typeof MAT], rgb)
    if (opt.tint) this.setColor(MAT.NONE, opt.tint)
  }

  /** 改某一種東西的顏色（例如球的顏色跟著球種變）。每一格都可以呼叫，顏色真的變了才算一次新版（paletteVersion） */
  setColor(m: number, [r, g, b]: RGB): void {
    const p = this.pal
    if (p[m * 3] === r && p[m * 3 + 1] === g && p[m * 3 + 2] === b) return
    p[m * 3] = r
    p[m * 3 + 1] = g
    p[m * 3 + 2] = b
    this.paletteVersion++
  }

  /** 依可用的空間（CSS 像素）決定格數和格子大小（fitGrid()）。格數或大小有變就回傳 true（要重建 Frame）。 */
  fit(areaW: number, areaH: number, opt: FitOptions): boolean {
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1))
    const { cols, rows, cw, ch } = fitGrid(areaW, areaH, dpr, opt)
    const changed = cols !== this.cols || rows !== this.rows || cw !== this.cw || dpr !== this.dpr
    if (!changed) return false
    Object.assign(this, { cols, rows, cw, ch, dpr })
    this.cssCellW = cw / dpr
    this.cssCellH = ch / dpr
    this.canvas.width = cols * cw
    this.canvas.height = rows * ch
    this.canvas.style.width = `${(cols * cw) / dpr}px`
    this.canvas.style.height = `${(rows * ch) / dpr}px`
    this.buildAtlas()
    return true
  }

  /** 量每個字的墨水量（格子裡被字蓋住的比例） */
  private measure(): Map<string, number> {
    const { cw, ch, glyphs } = this
    const probe = document.createElement('canvas')
    probe.width = Math.max(1, glyphs.length) * cw
    probe.height = ch
    const p = probe.getContext('2d', { willReadFrequently: true })!
    p.font = this.fontCss
    p.textAlign = 'center'
    p.textBaseline = 'alphabetic'
    p.fillStyle = '#fff'
    for (let k = 0; k < glyphs.length; k++) p.fillText(glyphs[k], k * cw + cw / 2, this.baseline)
    const data = p.getImageData(0, 0, probe.width, ch).data
    const out = new Map<string, number>()
    for (let k = 0; k < glyphs.length; k++) {
      let sum = 0
      for (let y = 0; y < ch; y++) {
        for (let x = k * cw, row = y * probe.width; x < (k + 1) * cw; x++) sum += data[4 * (row + x) + 3]
      }
      out.set(glyphs[k], sum / 255 / (cw * ch))
    }
    return out
  }

  /** 把每個字 × 每種灰階先畫好：前面是照字面的字，後面是校正過的亮度字元（第 k 欄是第 k 級亮度） */
  private buildAtlas(): void {
    const { cw, ch, glyphs, ramp } = this
    const probe = this.ctx
    probe.font = `100px ${FONT_FAMILY}`
    const m = probe.measureText('M')
    const size = (100 * cw) / (m.width || 60) // 讓字寬剛好等於格子寬
    this.fontCss = `${size}px ${FONT_FAMILY}`
    probe.font = this.fontCss
    const mm = probe.measureText('M')
    const asc = mm.fontBoundingBoxAscent ?? size * 0.8
    const desc = mm.fontBoundingBoxDescent ?? size * 0.2
    this.baseline = (ch - (asc + desc)) / 2 + asc // 一行字的上下置中（_ 在格子底部、- 在中間，跟終端機一樣）

    // 字型校正
    const cov = this.measure()
    const fit = ramp ? fitRamp(ramp, (c) => cov.get(c) ?? 0, this.ink) : null
    this.calibration = fit
    const top = (ramp ? Math.max(...Array.from(ramp, (c) => cov.get(c) ?? 0)) : Math.max(...cov.values())) || 1

    const G = glyphs.length
    const R = fit ? fit.shown.length : 0
    const atlas = this.atlas
    atlas.width = Math.max(1, G + R) * cw
    atlas.height = ROWS * ch
    const a = atlas.getContext('2d')!
    a.clearRect(0, 0, atlas.width, atlas.height)
    a.font = this.fontCss
    a.textAlign = 'center'
    a.textBaseline = 'alphabetic'
    this.light = new Float32Array((G + R) * ROWS)
    const draw = (col: number, c: string, row: number, g: number): void => {
      a.fillStyle = gray(g)
      a.fillText(c, col * cw + cw / 2, row * ch + this.baseline)
      this.light[col * ROWS + row] = ((cov.get(c) ?? 0) / top) * (g / 255)
    }
    for (let row = 0; row < ROWS; row++) {
      for (let k = 0; k < G; k++) draw(k, glyphs[k], row, GRAYS[row])
      for (let k = 1; k < R; k++) {
        // 灰階模式補亮度；單色模式（預設顏色那一列）不補，單色就是單色
        const g = row === DEFAULT_ROW ? GRAYS[row] : Math.min(255, Math.round(GRAYS[row] * fit!.gain[k]))
        draw(G + k, fit!.shown[k], row, g)
      }
    }
    this.colLit.fill(-1)
    for (let k = 0; k < G; k++) {
      const code = glyphs.charCodeAt(k)
      this.colLit[code] = k
    }
    this.colRamp.set(this.colLit)
    for (let k = 1; k < R; k++) {
      const code = ramp.charCodeAt(k)
      this.colRamp[code] = G + k
    }
    this.atlasVersion++
  }

  /** 字元圖集：每個字 × 每種灰階一格，大小是 (欄數 × cw) × (26 × ch)，透明底 */
  get atlasCanvas(): HTMLCanvasElement {
    return this.atlas
  }

  /** 每種東西的顏色（MAT 順序，每個 RGB 三個 byte） */
  get palette(): Uint8Array {
    return this.pal
  }

  /**
   * WebGL 用：每一格（RGBA 四個 byte）r = 畫圖集的第幾欄（255 = 不畫）、g = 第幾列（灰階）、b = 是什麼東西（MAT）。
   * glow 不是 null 的話，再算好模糊過的光暈（每格 RGBA）。字、灰階、光暈都跟 draw() 一樣算，畫出來才會一樣。
   */
  pack(grid: Grid, look: Look, cells: Uint8Array, glow: Uint8ClampedArray | null): void {
    const { colLit, colRamp, light } = this
    const { W, H, chars, tone, mat } = grid
    if (glow) this.planes(W * H)
    for (let idx = 0, n = W * H; idx < n; idx++) {
      const c = chars[idx]
      const m = mat[idx]
      const row = tone ? TONE_ROW[tone[idx] + 1] : DEFAULT_ROW
      const col = c !== 32 && c !== 0 ? (m & LITERAL ? colLit : colRamp)[c] : -1
      const q = 4 * idx
      cells[q] = col >= 0 ? col : 255
      cells[q + 1] = row
      cells[q + 2] = m & 0x7f
      if (glow) this.glowSource(idx, col >= 0 ? light[col * ROWS + row] : 0, m, look.color)
    }
    if (glow) this.blurGlow(W, H, glow)
  }

  /** 光暈的來源：這一格比 threshold 亮多少，顏色跟著字的顏色（灰階、單色就是白光） */
  private glowSource(idx: number, light: number, m: number, color: boolean): void {
    const [gr, gg, gb] = this.glowRGB
    const L = (light - GLOW.threshold) / (1 - GLOW.threshold)
    if (L <= 0) {
      gr[idx] = gg[idx] = gb[idx] = 0
    } else if (color) {
      const p = (m & 0x7f) * 3
      gr[idx] = (L * this.pal[p]) / 255
      gg[idx] = (L * this.pal[p + 1]) / 255
      gb[idx] = (L * this.pal[p + 2]) / 255
    } else gr[idx] = gg[idx] = gb[idx] = L
  }

  /** 光暈模糊之後寫進 out（每格 RGBA，A 不動） */
  private blurGlow(W: number, H: number, out: Uint8ClampedArray): void {
    const k = 255 * GLOW.gain
    this.glowRGB.forEach((plane, c) => {
      boxBlur(plane, this.glowTmp, W, H, GLOW.rx, GLOW.ry, GLOW.passes)
      for (let idx = 0; idx < W * H; idx++) out[4 * idx + c] = plane[idx] * k
    })
  }

  private planes(n: number): void {
    if (this.glowTmp.length === n) return
    this.glowRGB = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
    this.glowTmp = new Float32Array(n)
  }

  /** 顏色、光暈用的小圖（每格一個像素），格數變了才重建 */
  private buffers(W: number, H: number): void {
    if (this.tintImg && this.tintImg.width === W && this.tintImg.height === H) return
    const make = (): [HTMLCanvasElement, ImageData] => {
      const c = document.createElement('canvas')
      c.width = W
      c.height = H
      const img = new ImageData(W, H)
      for (let q = 3; q < img.data.length; q += 4) img.data[q] = 255
      return [c, img]
    }
    ;[this.tintCanvas, this.tintImg] = make()
    ;[this.glowCanvas, this.glowImg] = make()
    this.planes(W * H)
  }

  /** Canvas 2D 的畫法（沒有 WebGL2 時用）：每一格從圖集複製一塊，再疊上顏色、光暈 */
  draw(grid: Grid, look: Look = { color: false, glow: false }): void {
    const { ctx, cw, ch, atlas, colLit, colRamp, light, pal } = this
    const { W, H, chars, tone, mat } = grid
    ctx.fillStyle = BG
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    if (look.color || look.glow) this.buffers(W, H)
    const tint = look.color ? this.tintImg!.data : null
    const glow = look.glow
    let slow: [number, number, string, number][] | null = null
    for (let j = 0; j < H; j++) {
      const y = j * ch
      for (let i = 0, idx = j * W; i < W; i++, idx++) {
        const m = mat[idx]
        const p = (m & 0x7f) * 3
        if (tint) {
          tint[4 * idx] = pal[p]
          tint[4 * idx + 1] = pal[p + 1]
          tint[4 * idx + 2] = pal[p + 2]
        }
        const c = chars[idx]
        let L = 0
        if (c !== 32 && c !== 0) {
          const row = tone ? TONE_ROW[tone[idx] + 1] : DEFAULT_ROW
          const col = (m & LITERAL ? colLit : colRamp)[c]
          if (col >= 0) {
            ctx.drawImage(atlas, col * cw, row * ch, cw, ch, i * cw, y, cw, ch)
            L = light[col * ROWS + row]
          } else (slow ??= []).push([i, j, String.fromCharCode(c), row])
        }
        if (glow) this.glowSource(idx, L, m, tint !== null)
      }
    }
    if (slow) {
      // 圖集裡沒有的字（很少見）：直接畫
      ctx.font = this.fontCss
      ctx.textAlign = 'left'
      ctx.textBaseline = 'alphabetic'
      for (const [i, j, s, row] of slow) {
        ctx.fillStyle = gray(GRAYS[row])
        ctx.fillText(s, i * cw, j * ch + this.baseline)
      }
    }
    if (tint) {
      // 上色：每格一個像素的顏色圖放大（不要內插，格子邊界才不會糊）、乘上去
      this.tintCanvas!.getContext('2d')!.putImageData(this.tintImg!, 0, 0)
      ctx.globalCompositeOperation = 'multiply'
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(this.tintCanvas!, 0, 0, W, H, 0, 0, W * cw, H * ch)
      ctx.globalCompositeOperation = 'source-over'
    }
    if (glow) {
      // 光暈：模糊之後放大（要內插，才是柔和的一片）、加上去
      this.blurGlow(W, H, this.glowImg!.data)
      this.glowCanvas!.getContext('2d')!.putImageData(this.glowImg!, 0, 0)
      ctx.globalCompositeOperation = 'lighter'
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(this.glowCanvas!, 0, 0, W, H, 0, 0, W * cw, H * ch)
      ctx.globalCompositeOperation = 'source-over'
    }
  }
}
