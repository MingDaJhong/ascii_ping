/**
 * 用字元畫的儀表板：搶修的提示（gauges.ts）、水密門的手輪（wheel-dial.ts）、解夢的轉盤（dream-dial.ts，換成井主的配色）。
 *
 * 要跟背景的潛水艇像同一個世界的東西（使用者退回過：背景是真實的潛艇，儀表著色很滿，像卡通、像素風），所以畫法跟它一樣：
 *
 *   底是黑的  只有字在發光。以前字後面鋪一層實色，每一格都是滿的；背景的潛水艇一格只有三成有墨水
 *   打光      鐵件有斜面、圓角，照潛水艇的同一盞燈、同一條公式算每個取樣點多亮（shine），不是一塊一塊平塗
 *   挑字      一格 2 × 4 個取樣點，亮度字、描邊、字的亮度都是 core/hifi.ts 那一套，字一樣細、格子也差不多細（CELL）
 *   顏色      鋼、鐵鏽、銅、冰用畫面的調色盤（platform/screen.ts 的 PALETTE）
 *   光暈      亮的燈、指針照畫面的 GLOW 暈開，跟著 G 開關
 *
 * 只用符號、不用英文字母和數字：亮度字表裡的字母換成墨水差不多的符號（SYMBOLS），濃淡的階數跟畫面一樣多。
 * 要讀的字（空白鍵上的 SPACE）用好幾格拼成一個大的（glyph）。
 *
 * 畫圖的座標跟格子多細沒有關係（單位見 Panel），格子大小在 size() 照螢幕決定；跟世界的畫質、密度也沒有關係：這是操作的提示，一定要看得清楚
 * （第一版一格 6～7 像素寬，圖案只剩粗粗的輪廓，方向鍵分不出上下左右）。
 * 每一格只重畫動到的地方（mark），跟上一格比，變了的格子才碰 canvas，連在一起的一次清掉、一次墊黑；陣列都先配好，不配置記憶體
 */
import { CONTRAST, type Covers, edgeTone, HiStyle, type Preset, RAMP70, RES, VMAX } from '../core/hifi'
import { EDGE_REL, EDGE_T, SN } from '../core/field'
import { vnoise2 } from '../core/noise'
import { FLAT, lamp } from '../core/sub'
import { fontFor, glyphCovers } from '../platform/hifi-atlas'
import { GLOW, PALETTE, type RGB } from '../platform/screen'
import { display } from '../platform/settings'
import { LIFT } from '../platform/webgl'
import { h } from './stage'

export const TAU = Math.PI * 2

/** 朝這個方向的面多亮：跟潛水艇同一盞燈、同一條公式。x 往右、y 往下（畫布的座標）、z 朝鏡頭 */
export const shine = (x: number, y: number, z: number): number => lamp(x, -y, z)

/** 顏色的編號 */
export const INK = {
  NONE: 0, STEEL: 1, IRON: 2, RUST: 3, BRASS: 4, MARK: 5, RIM: 6, LIT: 7, NOW: 8, OK: 9, BAD: 10, OVER: 11, HAND: 12, TAIL: 13,
  ARC: 14, HEAT: 15, ICE: 16, DEEP: 17, WAVE: 18, TEXT: 19, GLEAM: 20,
} as const
/** 搶修的儀表：鐵件跟船殼同一種鐵，刻度是洗白的漆；有顏色、會發光的只有燈、指針、夜光漆那一段 */
const SEA_INK: Record<keyof typeof INK, RGB> = {
  NONE: [255, 255, 255],
  STEEL: PALETTE.HULL, // 磨過的鋼：錶圈、螺栓、手輪
  IRON: [134, 152, 168], // 外殼：上了灰漆的鑄鐵
  RUST: PALETTE.HULL_RUST,
  BRASS: PALETTE.PROP, // 螺旋槳：跟船尾那一片一樣
  MARK: PALETTE.FISH, // 刻度、還沒輪到的記號
  RIM: PALETTE.HULL, // 錶窗的框：按錯變紅、按對變綠
  LIT: PALETTE.RING, // 要按的那一段：夜光漆，跟聲納的波前同一種青綠
  NOW: [236, 255, 250], // 現在按！
  OK: [112, 240, 160], // 進度的燈：亮
  BAD: PALETTE.NAV_R, // 按錯
  OVER: [214, 84, 66], // 超轉
  HAND: [244, 250, 255], // 指針
  TAIL: PALETTE.WAKE, // 指針後面的餘光
  ARC: PALETTE.ZAP, // 電弧
  HEAT: PALETTE.LAVA, // 燒紅的鐵
  ICE: PALETTE.ICE,
  DEEP: PALETTE.ICE_FG, // 冰背光的那一面
  WAVE: PALETTE.ECHO, // 示波器的波形
  TEXT: [232, 242, 246],
  GLEAM: [125, 255, 192], // 按對的那一下，原地的餘光
}
/** 解夢的轉盤多的顏色（只有井主那一套有），接在 INK 後面 */
export const DREAM = { GILT: 21, MIRE: 22, FLAME: 23, BLAZE: 24, CORE: 25, EYE: 26 } as const
/**
 * 井主的配色（PALETTE 的斗篷、金邊、紫陰影、紅眼睛）。編號跟搶修的一樣，按鈕（gauges.ts 的 cap）不用另外寫一份
 */
const LORD_INK: Record<keyof typeof INK | keyof typeof DREAM, RGB> = {
  ...SEA_INK,
  STEEL: PALETTE.GILT, // 金色的尖刺、短刃的護手、按鈕的框
  IRON: PALETTE.CLOAK, // 奶油白：整 30 度的刻度、亮起來的符文
  MARK: PALETTE.CLOAK_FOLD, // 細刻度、還沒亮的符文、沒點的蠟燭
  RIM: PALETTE.GILT,
  LIT: [255, 214, 140], // 要按的那一段：燒成白熱的刻度
  NOW: [255, 250, 236], // 剛剛好的那一塊、現在按！
  HAND: [255, 240, 208], // 短刃的亮面
  TAIL: PALETTE.LAVA,
  TEXT: [255, 246, 226],
  GLEAM: [255, 216, 144],
  GILT: PALETTE.GILT,
  MIRE: PALETTE.MIRE, // 觸手的紫：短刃、尖刺的暗面
  FLAME: [255, 92, 38], // 火：外焰、內焰、焰心（跟轉盤後面那片火同一組）
  BLAZE: PALETTE.EMBER,
  CORE: [255, 226, 158],
  EYE: PALETTE.BEAST_IRIS,
}

/** 一套配色 */
interface Theme {
  readonly n: number
  readonly rgb: readonly RGB[]
  readonly css: readonly string[]
  /** 儀表後面墊的那一層：後面是亮的岩石、火山的光也看得清楚 */
  readonly back: string
  /** 字的圖：一種大小、一種顏色一張，用到才畫 */
  readonly atlases: Map<number, HTMLCanvasElement>
}
/** 整體提亮：跟畫面最後一步一樣（platform/webgl.ts 的 LIFT） */
const lift = (v: number): number => v ** LIFT.LARGE
const theme = (inks: readonly RGB[], back: string): Theme => {
  const rgb = inks.map(([r, g, b]): RGB => [255 * lift(r / 255), 255 * lift(g / 255), 255 * lift(b / 255)])
  return { n: inks.length, rgb: inks, css: rgb.map((c) => `rgb(${c.map(Math.round).join(', ')})`), back, atlases: new Map() }
}
/** 搶修的、井主的（兩個表都是照編號排的） */
export const SEA = theme(Object.values(SEA_INK), 'rgba(0, 3, 5, 0.88)')
export const LORDLY = theme(Object.values(LORD_INK), 'rgba(7, 1, 11, 0.86)')
/** 亮度分幾階（5 個位元） */
const TONES = 31
/** 第幾階 → 畫多濃 */
const ALPHA = Float32Array.from({ length: TONES + 1 }, (_, k) => lift(k / TONES))
/** 字型裡有的字（空白到 ~）：圖集一種顏色一列 */
const CHARS = 95

/** 亮度字表（core/hifi.ts 的 RAMP70）裡的字母、數字各換成哪個符號：墨水差不多的 */
const LETTER_AS: Record<string, string> = {
  I: '*', l: '=', i: ']', t: '[', f: '}', j: '}', r: '+', x: '}', n: '*', u: '*', v: '[', c: '?', z: '}', 1: '*', X: '%', Y: '{', U: '%', J: '{',
  C: '*', L: '[', Q: '#', 0: '@', O: '&', Z: '%', m: '$', w: '%', q: '$', p: '$', d: '$', b: '$', k: '%', h: '%', a: '%', o: '*', M: '@', W: '@',
  8: '#', B: '@',
}
const SYMBOLS: Preset = {
  key: 'ascii', name: '符號', kind: 'shape', fill: Array.from(RAMP70, (c) => LETTER_AS[c] ?? c), shape: Array.from('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'),
}
/** 挑字的表、每個字蓋住取樣點幾成：第一次要畫才量，之後都用這一份 */
let style: HiStyle | null = null
let covers: Covers = new Float32Array(0)

/** Panel.mark 的三個位元 */
const NOW = 1
const WAS = 2
const BASE = 4
/** 一格大約幾個 CSS 像素寬：跟遊戲畫面 2.5× 的一樣。太小的話字只剩一團（實體像素至少 CELL_MIN 個） */
const CELL = 2.5
const CELL_MIN = 4
/** 鏽：最下面比中間容易長多少（最上面反過來） */
const RUSTY = 0.14
/** 火：後面那一排比前面高幾倍 */
const BEHIND = 1.3
/** 火舌從中間（0）到邊上（1）剩幾成高：前面那一排、後面那一排。每個取樣點都要用，乘方很慢，先算成表 */
const TIP = 256
const tips = (sharp: number): Float32Array => Float32Array.from({ length: 1.25 * TIP + 1 }, (_, k) => Math.max(0.05, 1 - 0.9 * (k / TIP) ** sharp))
const TIP_FRONT = tips(1.3)
const TIP_BACK = tips(1.1)
/** sin 的表（火裡面的紋路用的，差一點點看不出來） */
const WAVES = Float32Array.from({ length: 1024 }, (_, k) => Math.sin((k * TAU) / 1024))
const wave = (x: number): number => WAVES[Math.round(x * (1024 / TAU)) & 1023]
/** 把對比拉開（CONTRAST 次方）的表：0～1 分 RES 階 */
const SHARP = Float32Array.from({ length: RES + 1 }, (_, k) => (k / RES) ** CONTRAST)
/** 大的字最多佔幾格寬、有哪幾個；算光暈的時候當成多濃 */
const BIG = 9
const LETTERS = 'SPACE'
const BIG_INK = 0.62

/**
 * 光暈：跟畫面的一樣是模糊兩次的方塊（GLOW 的 rx、ry），等於左右、上下各一個三角形的權重。
 * 一格的光變了，只把差多少加到旁邊那幾格：全部用整數加減，加了再減回來不會有誤差，不用整張重算
 */
const HALO = (r: number): number[] => Array.from({ length: 4 * r + 1 }, (_, k) => 2 * r + 1 - Math.abs(k - 2 * r))
const HALO_X = HALO(GLOW.rx)
const HALO_Y = HALO(GLOW.ry)
const GX = 2 * GLOW.rx
const GY = 2 * GLOW.ry
const HALO_K = GLOW.gain / ((2 * GLOW.rx + 1) ** 2 * (2 * GLOW.ry + 1) ** 2)

/**
 * 一種顏色的字：第幾欄就是哪個字，一格 cw × 2cw 像素；同樣大小、同一套配色的共用。
 * n > 1：大的字（n × n 格拼成一個），每一塊由上往下排成一欄。只畫用得到的那幾個，不然一張要畫幾千次
 */
function atlasOf({ css: colors, atlases }: Theme, cw: number, n: number, ink: number): HTMLCanvasElement {
  const id = (cw << 10) | (n << 6) | ink
  const had = atlases.get(id)
  if (had) return had
  const c = document.createElement('canvas')
  const ch = 2 * cw
  c.width = CHARS * cw
  c.height = n * n * ch
  const g = c.getContext('2d')!
  const { css, baseline } = fontFor(g, n * cw, n * ch)
  g.font = css
  g.textAlign = 'center'
  g.fillStyle = colors[ink]
  for (let k = 1; k < CHARS; k++) {
    const text = String.fromCharCode(32 + k)
    if (n > 1 && !LETTERS.includes(text)) continue
    for (let q = 0; q < n * n; q++) {
      g.save()
      g.beginPath()
      g.rect(k * cw, q * ch, cw, ch)
      g.clip()
      g.fillText(text, (k + n / 2 - (q % n)) * cw, (q - Math.trunc(q / n)) * ch + baseline)
      g.restore()
    }
  }
  // 視窗一直改大小的時候不要越積越多
  if (atlases.size > 160) atlases.clear()
  atlases.set(id, c)
  return c
}

/**
 * 一塊畫布。座標的單位：左上角 (0, 0)，兩個方向的 1 一樣長，一個單位幾像素由 size() 給（跟格子多細沒有關係）；
 * 角度是第幾圈（正上方是 0，順時針）。亮度 v 跟世界一樣：0 是黑的，1 左右最亮；鐵件的 k 是材質多亮，再乘打光。
 * draw：畫不動的部分。格子的大小變了、叫 redraw() 的時候才重畫，每一格從那個樣子開始疊
 */
export class Panel {
  /** 字的 canvas、上面一張光暈（一格一個像素，放大蓋上去） */
  private readonly page = h('canvas')
  private readonly halo = h('canvas', { class: 'halo' })
  readonly el = h('div', { class: 'apn' }, this.page, this.halo)
  /** 疊上去的時候只加亮、不蓋掉底下的（尾巴、光） */
  glow = false
  /** 畫實心的東西：後面墊黑，看不到後面的世界（只在畫不動的部分的時候用） */
  solid = false
  private readonly W: number
  private readonly H: number
  private readonly draw: () => void
  /** 幾欄、幾列；一個單位幾格、幾個取樣點 */
  private cols = 0
  private rows = 0
  private K = 1
  private S = 2
  private SW = 0
  private SH = 0
  /** 取樣點：多亮、什麼顏色；每一格指定的字（glyph：哪個字、幾格寬、是它的哪一塊）、它的顏色、多亮。後面兩組：不動的樣子、canvas 上的 */
  private sv = new Float32Array(0)
  private sm = new Uint8Array(0)
  private lit = new Uint32Array(0)
  private litK = new Uint8Array(0)
  private litV = new Uint8Array(0)
  private bv = this.sv
  private bm = this.sm
  private bl = this.lit
  private bk = this.litK
  private bt = this.litV
  private pv = this.sv
  private pm = this.sm
  private pl = this.lit
  private pk = this.litK
  private pt = this.litV
  /** 後面墊黑的格子 */
  private back = new Uint8Array(0)
  /**
   * 每一格：NOW 這一格動到的、WAS 上一格動到的、BASE 不動的樣子換過（要再比一次）。
   * marks 是同一塊記憶體四格一組看：大部分的格子沒動，一次跳過四格（整張十幾萬格，一格一格看就要一毫秒）
   */
  private mark = new Uint8Array(0)
  private marks = new Uint32Array(0)
  /** 現在畫第幾列到第幾列的取樣點（begin） */
  private top = 0
  private low = 0
  /** 這一列要換字的是第幾格 */
  private todo = new Uint16Array(0)
  /** canvas 上現在每一格畫著什麼（字、顏色、亮度、墊黑；大的字的哪一塊） */
  private drawnG = new Uint32Array(0)
  private drawnP = new Uint16Array(0)
  /** 光暈：每一格自己發多少光（紅綠藍）、旁邊的加起來多少（四周多留一圈，暈得出去） */
  private lamp = new Uint8Array(0)
  private sum = new Int32Array(0)
  private img: ImageData | null = null
  private hg: CanvasRenderingContext2D | null = null
  private shown = true
  private hx0 = Infinity
  private hx1 = -1
  private hy0 = Infinity
  private hy1 = -1
  private readonly look: Theme
  private readonly map: Uint8Array
  /** 上一格的 map：換了顏色的話整張都要比 */
  private readonly mapWas: Uint8Array
  private asked = 0
  private cw = 0
  private ch = 0
  private g: CanvasRenderingContext2D | null = null
  private readonly v = new Float32Array(SN)
  private readonly m = new Uint8Array(SN)
  private readonly t = new Float32Array(SN)
  private readonly pts = new Float32Array(64)
  private readonly cross = new Float32Array(32)
  /** 一列取樣點各蓋住幾成（poly） */
  private cov = new Float32Array(0)
  private readonly box4 = { x0: 0, x1: 0, y0: 0, y1: 0 }

  constructor(W: number, H: number, draw: () => void, look = SEA) {
    this.look = look
    this.map = Uint8Array.from({ length: look.n }, (_, k) => k)
    this.mapWas = this.map.slice()
    this.W = W
    this.H = H
    this.draw = draw
  }

  /**
   * 一個單位多寬（CSS 像素）；沒變就不動。格子挑最接近 CELL 的整數個實體像素（字才不會糊），一個單位剛好是半格的倍數
   * （上下左右對稱的東西才對稱）：所以實際的大小會差一點點，要對位置的話用 unit
   */
  size(want: number): void {
    const dpr = window.devicePixelRatio || 1
    const u = want * dpr
    if (u === this.asked) return
    this.asked = u
    const aim = Math.max(CELL_MIN, CELL * dpr)
    let best = Infinity
    let cw = CELL_MIN
    let K = 1
    for (let c = CELL_MIN; c <= 2 * aim; c++) {
      const k = Math.max(1, Math.round((2 * u) / c) / 2)
      const off = Math.abs((k * c) / u - 1) + 0.5 * Math.abs(c / aim - 1)
      if (off < best) {
        best = off
        cw = c
        K = k
      }
    }
    if (cw === this.cw && K === this.K) return
    this.cw = cw
    this.ch = 2 * cw
    this.K = K
    this.S = 2 * K
    const cols = (this.cols = Math.ceil(this.W * K))
    const rows = (this.rows = Math.ceil((this.H * K) / 2))
    this.SW = 2 * cols
    this.SH = 4 * rows
    this.cov = new Float32Array(this.SW)
    const n = cols * rows
    ;[this.sv, this.bv, this.pv] = [new Float32Array(n * SN), new Float32Array(n * SN), new Float32Array(n * SN)]
    ;[this.sm, this.bm, this.pm] = [new Uint8Array(n * SN), new Uint8Array(n * SN), new Uint8Array(n * SN)]
    ;[this.lit, this.bl, this.pl] = [new Uint32Array(n), new Uint32Array(n), new Uint32Array(n)]
    ;[this.litK, this.bk, this.pk] = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)]
    ;[this.litV, this.bt, this.pt] = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)]
    this.back = new Uint8Array(n)
    this.marks = new Uint32Array((n + 3) >> 2)
    this.mark = new Uint8Array(this.marks.buffer)
    this.todo = new Uint16Array(cols)
    this.drawnG = new Uint32Array(n)
    this.drawnP = new Uint16Array(n)
    const { page, halo, el, ch } = this
    page.width = cols * cw
    page.height = rows * ch
    el.style.width = page.style.width = `${(cols * cw) / dpr}px`
    el.style.height = page.style.height = `${(rows * ch) / dpr}px`
    this.g = page.getContext('2d')
    // 沒有 ImageData（測試在 Node 跑）就不畫光暈
    if (typeof ImageData !== 'undefined') {
      const [w, tall] = [cols + 2 * GX, rows + 2 * GY]
      halo.width = w
      halo.height = tall
      halo.style.width = `${(w * cw) / dpr}px`
      halo.style.height = `${(tall * ch) / dpr}px`
      halo.style.left = `${(-GX * cw) / dpr}px`
      halo.style.top = `${(-GY * ch) / dpr}px`
      this.lamp = new Uint8Array(3 * n)
      this.sum = new Int32Array(3 * w * tall)
      this.img = new ImageData(w, tall)
      this.hg = halo.getContext('2d')
    }
    this.redraw()
  }

  /** 一個單位實際多寬（CSS 像素） */
  get unit(): number {
    return (this.K * this.cw) / (window.devicePixelRatio || 1)
  }

  /** 這一格把顏色 a 換成 b（按錯整個變紅）；b = a 換回來 */
  swap(a: number, b: number): void {
    this.map[a] = b
  }

  /** 不動的部分重畫。turn：只是轉了一點（墊黑的地方沒變），跟 canvas 上的比、不一樣的格子才重挑 */
  redraw(turn = false): void {
    if (this.cols === 0) return
    this.sv.fill(0)
    this.lit.fill(0)
    this.back.fill(0)
    this.glow = this.solid = false
    this.top = 0
    this.low = this.SH
    this.draw()
    this.solid = false
    this.bv.set(this.sv)
    this.bm.set(this.sm)
    this.bl.set(this.lit)
    this.bk.set(this.litK)
    this.bt.set(this.litV)
    this.mark.fill(BASE)
    // NaN 跟什麼都不一樣：每一格都重挑
    if (!turn) this.pv.fill(NaN)
  }

  // ── 畫 ──────────────────────────────────────────────────────────
  /**
   * 從頭畫：上一格動過的地方回到不動的樣子。from～to：只畫這幾成的列，超出去的不算，end() 也只換這些列的字
   * （一大片一起變的時候分幾格做完，才不會卡一下；這樣用的時候不能用 swap）
   */
  begin(from = 0, to = 1): void {
    const { cols, rows, SW, mark, marks, sv, sm, bv, bm } = this
    const j0 = Math.round(from * rows)
    const j1 = Math.round(to * rows)
    this.top = 4 * j0
    this.low = 4 * j1
    for (let q = j0 * cols, end = j1 * cols; q < end; q++) {
      if ((q & 3) === 0 && marks[q >> 2] === 0) {
        q += 3
        continue
      }
      const was = mark[q]
      if (was === 0) continue
      if ((was & NOW) === 0) {
        mark[q] = was & BASE
        continue
      }
      mark[q] = WAS | (was & BASE)
      this.lit[q] = this.bl[q]
      this.litK[q] = this.bk[q]
      this.litV[q] = this.bt[q]
      const i = q % cols
      for (let s = 0, k = 4 * ((q - i) / cols) * SW + 2 * i; s < 4; s++, k += SW) {
        sv[k] = bv[k]
        sv[k + 1] = bv[k + 1]
        sm[k] = bm[k]
        sm[k + 1] = bm[k + 1]
      }
    }
  }

  /** 後面墊黑：格子的中心在 on 裡面的（只在畫不動的部分的時候用） */
  shade(on: (x: number, y: number) => boolean): void {
    for (let j = 0, q = 0; j < this.rows; j++) for (let i = 0; i < this.cols; i++, q++) if (on((i + 0.5) / this.K, (2 * j + 1) / this.K)) this.back[q] = 1
  }

  /** 長方形的一塊墊黑 */
  dark(x: number, y: number, w: number, tall: number): void {
    this.shade((a, b) => a > x && a < x + w && b > y && b < y + tall)
  }

  /** 要讀的字：左上角在 (x, y)、w 寬（高是兩倍），用好幾格拼成一個 */
  glyph(x: number, y: number, code: number, w: number, ink: number, v = 1): void {
    const n = Math.max(1, Math.min(BIG, Math.round(w * this.K)))
    const i0 = Math.round(x * this.K)
    const j0 = Math.round((y * this.K) / 2)
    for (let b = 0; b < n; b++) {
      for (let a = 0; a < n; a++) {
        const i = i0 + a
        const j = j0 + b
        if (i < 0 || i >= this.cols || 4 * j < this.top || 4 * j >= this.low) continue
        const q = j * this.cols + i
        this.lit[q] = code | (n << 7) | (a << 11) | (b << 15)
        this.litK[q] = ink
        this.litV[q] = Math.round(TONES * Math.min(1, v))
        this.mark[q] |= NOW
      }
    }
  }

  /** 一排字，step：一個字的左邊到下一個字的左邊 */
  text(x: number, y: number, s: string, w: number, step: number, ink: number, v = 1): void {
    for (let k = 0; k < s.length; k++) if (s.charCodeAt(k) !== 32) this.glyph(x + k * step, y, s.charCodeAt(k), w, ink, v)
  }

  /** 一個取樣點蓋住 c 成 */
  private dab(a: number, b: number, c: number, ink: number, v: number): void {
    const k = b * this.SW + a
    const q = (b >> 2) * this.cols + (a >> 1)
    const { sv } = this
    const was = sv[k]
    if (this.solid && c > 0.5) this.back[q] = 1
    if (this.glow) {
      if (v * c <= was) return
      sv[k] = v * c
      this.sm[k] = ink
      this.mark[q] |= NOW
      if (v * c > 0.12) this.lit[q] = 0
      return
    }
    this.mark[q] |= NOW
    sv[k] = was + (v - was) * c
    if (c > 0.5 || v * c > was * (1 - c)) this.sm[k] = ink
    if (c > 0.5) this.lit[q] = 0
  }

  /** 長方形；v0：左邊多亮（漸層，右邊是 v） */
  rect(x0: number, y0: number, x1: number, y1: number, ink: number, v = 1, v0 = v): void {
    const { S } = this
    const a0 = Math.max(0, Math.floor(S * x0))
    const a1 = Math.min(this.SW, Math.ceil(S * x1))
    const b0 = Math.max(this.top, Math.floor(S * y0))
    const b1 = Math.min(this.low, Math.ceil(S * y1))
    for (let b = b0; b < b1; b++) {
      const cy = Math.min(b + 1, S * y1) - Math.max(b, S * y0)
      for (let a = a0; a < a1; a++) {
        const c = cy * (Math.min(a + 1, S * x1) - Math.max(a, S * x0))
        if (c > 0) this.dab(a, b, c, ink, v0 === v ? v : v0 + (v - v0) * Math.max(0, Math.min(1, ((a + 0.5) / S - x0) / (x1 - x0))))
      }
    }
  }

  /**
   * 切角（四個角各切掉 c）的鐵板。外緣 w 寬是斜面，照它朝哪邊打光（w < 0：往裡面凹下去的）；中間是平的，
   * flat：平的地方剩幾成亮（0 = 挖空，看到黑的）；rough：表面多粗（鑄鐵的砂紋）；
   * bow：上下微微鼓起來多少（跟船身一樣上面受光、下面在暗處，不是平平的一片）
   */
  slab(x0: number, y0: number, x1: number, y1: number, c: number, w: number, ink: number, k = 1, flat = 1, rough = 0, bow = 0): void {
    const { S } = this
    const cx = (x0 + x1) / 2
    const cy = (y0 + y1) / 2
    const A1 = Math.min(this.SW, Math.ceil(S * x1) + 1)
    const B1 = Math.min(this.low, Math.ceil(S * y1) + 1)
    const z = Math.SQRT1_2
    const out = w < 0 ? -z : z
    const wide = Math.abs(w)
    for (let b = Math.max(this.top, Math.floor(S * y0) - 1); b < B1; b++) {
      const y = (b + 0.5) / S
      const qy = Math.abs(y - cy) - (y1 - y0) / 2
      const sy = y < cy ? -out : out
      const e = (bow * (y - cy)) / ((y1 - y0) / 2)
      const face = k * flat * (bow > 0 ? shine(0, e, Math.sqrt(1 - e * e)) : FLAT)
      for (let a = Math.max(0, Math.floor(S * x0) - 1); a < A1; a++) {
        const x = (a + 0.5) / S
        const qx = Math.abs(x - cx) - (x1 - x0) / 2
        const qd = (qx + qy + c) * z
        const d = Math.max(qx, qy, qd)
        const cov = 0.5 - S * d
        if (cov <= 0) continue
        let v = face
        if (d > -wide) {
          const sx = x < cx ? -out : out
          v = k * (d === qd ? shine(z * sx, z * sy, z) : d === qx ? shine(sx, 0, z) : shine(0, sy, z))
        }
        if (rough > 0) v *= 1 - rough + 2 * rough * vnoise2(1.5 * x, 2.1 * y, 7)
        this.dab(a, b, Math.min(1, cov), ink, v)
      }
    }
  }

  /** 長方形裡已經畫好的鐵長鏽：照雜訊一塊一塊換成鏽的顏色，越下面越多（跟潛水艇下半截的舊漆同一種紅） */
  rust(x0: number, y0: number, x1: number, y1: number): void {
    const { S, SW, sv, sm } = this
    const a0 = Math.max(0, Math.floor(S * x0))
    const a1 = Math.min(SW, Math.ceil(S * x1))
    const b1 = Math.min(this.low, Math.ceil(S * y1))
    for (let b = Math.max(this.top, Math.floor(S * y0)); b < b1; b++) {
      const y = (b + 0.5) / S
      const low = RUSTY * ((2 * (y - y0)) / (y1 - y0) - 1)
      for (let a = a0; a < a1; a++) {
        const k = b * SW + a
        const x = (a + 0.5) / S
        if (sv[k] === 0 || 0.65 * vnoise2(0.3 * x, 0.55 * y, 19) + 0.35 * vnoise2(1.1 * x, 1.9 * y, 23) + low < 0.62) continue
        sm[k] = INK.RUST
        sv[k] *= 0.85
      }
    }
  }

  /** 切角的一圈框線，w 寬（往裡面算） */
  frame(x0: number, y0: number, x1: number, y1: number, c: number, w: number, ink: number, v = 1): void {
    const { S } = this
    const cx = (x0 + x1) / 2
    const cy = (y0 + y1) / 2
    const A1 = Math.min(this.SW, Math.ceil(S * x1) + 1)
    const B1 = Math.min(this.low, Math.ceil(S * y1) + 1)
    for (let b = Math.max(this.top, Math.floor(S * y0) - 1); b < B1; b++) {
      const qy = Math.abs((b + 0.5) / S - cy) - (y1 - y0) / 2
      for (let a = Math.max(0, Math.floor(S * x0) - 1); a < A1; a++) {
        const qx = Math.abs((a + 0.5) / S - cx) - (x1 - x0) / 2
        const d = Math.max(qx, qy, (qx + qy + c) * Math.SQRT1_2)
        const cov = 0.5 - S * Math.max(d, -d - w)
        if (cov > 0) this.dab(a, b, Math.min(1, cov), ink, v)
      }
    }
  }

  /** 圓；ball：半球，照圓的打光（v 是材質多亮） */
  disc(cx: number, cy: number, r: number, ink: number, v = 1, ball = false): void {
    const { S } = this
    const A1 = Math.min(this.SW, Math.ceil(S * (cx + r)) + 1)
    const B1 = Math.min(this.low, Math.ceil(S * (cy + r)) + 1)
    for (let b = Math.max(this.top, Math.floor(S * (cy - r)) - 1); b < B1; b++) {
      const y = (b + 0.5) / S - cy
      for (let a = Math.max(0, Math.floor(S * (cx - r)) - 1); a < A1; a++) {
        const x = (a + 0.5) / S - cx
        const d = Math.sqrt(x * x + y * y)
        const c = 0.5 + S * (r - d)
        if (c <= 0) continue
        const q = 0.95 / Math.max(r, d)
        this.dab(a, b, Math.min(1, c), ink, ball ? v * shine(q * x, q * y, Math.sqrt(Math.max(0, 1 - q * q * d * d))) : v)
      }
    }
  }

  /** 一段圓環佔哪個長方形 */
  private span(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): { x0: number; x1: number; y0: number; y1: number } {
    const { box4: box } = this
    if (a1 - a0 >= 0.999) {
      box.x0 = cx - r1
      box.x1 = cx + r1
      box.y0 = cy - r1
      box.y1 = cy + r1
      return box
    }
    box.x0 = box.y0 = Infinity
    box.x1 = box.y1 = -Infinity
    // 兩頭的四個角，加上中間經過的正上、正右、正下、正左
    for (let k = Math.ceil(4 * a0) - 1; k <= Math.floor(4 * a1) + 1; k++) {
      const u = TAU * Math.max(a0, Math.min(a1, k / 4))
      for (let e = 0; e < 2; e++) {
        const r = e ? r1 : r0
        const x = cx + r * Math.sin(u)
        const y = cy - r * Math.cos(u)
        box.x0 = Math.min(box.x0, x)
        box.x1 = Math.max(box.x1, x)
        box.y0 = Math.min(box.y0, y)
        box.y1 = Math.max(box.y1, y)
      }
    }
    return box
  }

  /**
   * 從圈上（半徑 r0）第 a0～a1 圈往外燒的一排火（不到半圈）：tall 是前 n 條火舌各多高，平均分；後面再補一排比較高、比較淡的，從兩條中間冒出來。
   * 越往外越暗、換下一種顏色（inks 由裡到外三種）；lean：火尖往順時針歪多少；seed：火裡面的紋路（換一個就像在跳）。
   * 左右不會超出 a0～a1：燒到哪裡就是算到哪裡
   */
  fire(cx: number, cy: number, r0: number, a0: number, a1: number, tall: Float32Array, n: number, lean: number, seed: number, inks: readonly number[]): void {
    let top = 0
    for (let k = 0; k < n; k++) top = Math.max(top, tall[k])
    top *= BEHIND
    const { x0, x1, y0, y1 } = this.span(cx, cy, r0, r0 + top, a0, a1)
    const { S, SW, cols, sv, sm, lit, mark } = this
    const A0 = Math.max(0, Math.floor(S * x0) - 1)
    const A1 = Math.min(SW, Math.ceil(S * x1) + 1)
    const B1 = Math.min(this.low, Math.ceil(S * y1) + 1)
    // 兩頭是從中心出來的兩條直線（跟 ring 一樣）：框框裡大部分的點不在這一段，不用算到角度
    const [c0, s0] = [Math.cos(a0 * TAU), Math.sin(a0 * TAU)]
    const [c1, s1] = [Math.cos(a1 * TAU), Math.sin(a1 * TAU)]
    for (let b = Math.max(this.top, Math.floor(S * y0) - 1); b < B1; b++) {
      const y = (b + 0.5) / S - cy
      for (let a = A0; a < A1; a++) {
        const x = (a + 0.5) / S - cx
        if (x * c0 + y * s0 < 0 || x * c1 + y * s1 > 0) continue
        const r = Math.sqrt(x * x + y * y)
        const up = r - r0
        if (up < 0 || up > top) continue
        let u = Math.atan2(x, -y) / TAU - a0
        u -= Math.floor(u)
        if (u >= a1 - a0) continue
        // 火舌是彎的：越往上越歪，還左右扭一點
        const h = up / top
        const f = ((u - (lean * h * Math.sqrt(h) + 0.3 * wave(1.9 * up + seed + 9 * u)) / (TAU * r)) / (a1 - a0)) * n
        const k = Math.max(0, Math.min(n - 1, Math.floor(f)))
        let q = up / (tall[k] * TIP_FRONT[Math.min(TIP_FRONT.length - 1, Math.round(TIP * Math.abs(2 * (f - k) - 1)))])
        let far = 0
        if (q >= 1) {
          const m = Math.floor(f + 0.5)
          q = up / (BEHIND * tall[Math.max(0, Math.min(n - 1, m))] * TIP_BACK[Math.round(TIP * Math.abs(2 * (f + 0.5 - m) - 1))])
          if (q >= 1) continue
          far = 1
        }
        const w = 0.8 + 0.2 * wave(2.6 * up - 1.3 * seed) * wave(2.1 * u * TAU * r + seed)
        const i = b * SW + a
        const j = (b >> 2) * cols + (a >> 1)
        sv[i] = (far ? 0.72 : 1) * w * (1 - 0.55 * q * q)
        sm[i] = inks[far ? 2 : q < 0.4 ? 0 : q < 0.74 ? 1 : 2]
        lit[j] = 0
        mark[j] |= NOW
      }
    }
  }

  /**
   * 半徑 r0～r1、從第 a0 圈到第 a1 圈的一段圓環（一整圈：a1 - a0 = 1）；v0：a0 那一頭多亮（漸層，a1 那一頭是 v）。
   * lit：1 是圓鼓鼓的鋼圈、-1 是凹下去的溝，照圓的打光（v 是材質多亮）；0 是平塗
   */
  ring(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number, ink: number, v = 1, v0 = v, lit = 0): void {
    const { S } = this
    const all = a1 - a0 >= 0.999
    // 不到半圈的：兩頭是從中心出來的兩條直線，離它們多遠一乘一加就知道，每一列從哪裡到哪裡也直接算得出來
    // （一個點一個點算角度的話，解夢要按的那一段每一格就要一毫秒多）
    const wedge = a1 - a0 <= 0.5
    const [c0, s0] = [Math.cos(a0 * TAU), Math.sin(a0 * TAU)]
    const [c1, s1] = [Math.cos(a1 * TAU), Math.sin(a1 * TAU)]
    const near = 0.5 / S
    const { x0, x1, y0, y1 } = this.span(cx, cy, r0, r1, a0, a1)
    const mid = (a0 + a1) / 2
    const half = (a1 - a0) / 2
    const rm = (r0 + r1) / 2
    const rh = (r1 - r0) / 2
    const A0 = Math.max(0, Math.floor(S * x0) - 1)
    const A1 = Math.min(this.SW, Math.ceil(S * x1) + 1)
    const B1 = Math.min(this.low, Math.ceil(S * y1) + 1)
    for (let b = Math.max(this.top, Math.floor(S * y0) - 1); b < B1; b++) {
      const y = (b + 0.5) / S - cy
      const o = r1 + 0.3
      if (Math.abs(y) > o) continue
      let from = -Math.sqrt(o * o - y * y)
      let to = -from
      if (wedge) {
        // x * c0 + y * s0 > -near（過了開頭）、x * c1 + y * s1 < near（還沒到結尾）
        const p = -near - y * s0
        const q = near - y * s1
        if (c0 > 1e-6) from = Math.max(from, p / c0)
        else if (c0 < -1e-6) to = Math.min(to, p / c0)
        if (c1 > 1e-6) to = Math.min(to, q / c1)
        else if (c1 < -1e-6) from = Math.max(from, q / c1)
      }
      const n = r0 - 0.3
      const hole = Math.abs(y) < n ? Math.sqrt(n * n - y * y) : 0
      const end = Math.min(A1, Math.ceil(S * (cx + to)))
      const skip = Math.ceil(S * (cx + hole) - 0.5)
      for (let a = Math.max(A0, Math.floor(S * (cx + from))); a < end; a++) {
        const x = (a + 0.5) / S - cx
        if (Math.abs(x) < hole) {
          if (a >= skip - 1) continue
          a = skip - 1
          continue
        }
        const r = Math.sqrt(x * x + y * y)
        let d = Math.max(r0 - r, r - r1)
        let u = 0
        if (wedge) d = Math.max(d, -x * c0 - y * s0, x * c1 + y * s1)
        else if (!all) {
          u = Math.atan2(x, -y) / TAU - mid
          u -= Math.round(u)
          d = Math.max(d, (Math.abs(u) - half) * TAU * r)
        }
        const c = 0.5 - S * d
        if (c <= 0) continue
        let w = v
        if (v0 !== v) {
          if (wedge) {
            u = Math.atan2(x, -y) / TAU - mid
            u -= Math.round(u)
          }
          w = v0 + (v - v0) * Math.max(0, Math.min(1, (u + half) / (2 * half)))
        }
        if (lit !== 0) {
          const e = Math.max(-0.96, Math.min(0.96, (r - rm) / rh))
          w *= shine((lit * e * x) / r, (lit * e * y) / r, Math.sqrt(1 - e * e))
        }
        this.dab(a, b, Math.min(1, c), ink, w)
      }
    }
  }

  /** 一條線，w 寬；rod：圓的鐵條，照圓的打光（v 是材質多亮） */
  line(x0: number, y0: number, x1: number, y1: number, w: number, ink: number, v = 1, rod = false): void {
    const { S } = this
    const r = w / 2
    const dx = x1 - x0
    const dy = y1 - y0
    const L = dx * dx + dy * dy || 1
    const n = Math.sqrt(L)
    const A1 = Math.min(this.SW, Math.ceil(S * (Math.max(x0, x1) + r)) + 1)
    const B1 = Math.min(this.low, Math.ceil(S * (Math.max(y0, y1) + r)) + 1)
    for (let b = Math.max(this.top, Math.floor(S * (Math.min(y0, y1) - r)) - 1); b < B1; b++) {
      for (let a = Math.max(0, Math.floor(S * (Math.min(x0, x1) - r)) - 1); a < A1; a++) {
        const x = (a + 0.5) / S - x0
        const y = (b + 0.5) / S - y0
        const q = Math.max(0, Math.min(1, (x * dx + y * dy) / L))
        const c = 0.5 - S * (Math.sqrt((x - q * dx) ** 2 + (y - q * dy) ** 2) - r)
        if (c <= 0) continue
        let k = v
        if (rod) {
          const e = Math.max(-0.96, Math.min(0.96, (y * dx - x * dy) / (n * r)))
          k *= shine((-e * dy) / n, (e * dx) / n, Math.sqrt(1 - e * e))
        }
        this.dab(a, b, Math.min(1, c), ink, k)
      }
    }
  }

  /** 多邊形（x, y, x, y…，繞著 0, 0 畫的）：轉 a 圈、搬到 (cx, cy) */
  poly(p: ArrayLike<number>, cx: number, cy: number, a: number, ink: number, v = 1): void {
    const { pts, S } = this
    const n = p.length
    const c = Math.cos(a * TAU)
    const s = Math.sin(a * TAU)
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (let i = 0; i < n; i += 2) {
      const x = (pts[i] = cx + p[i] * c - p[i + 1] * s)
      const y = (pts[i + 1] = cy + p[i] * s + p[i + 1] * c)
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
    // 一列取樣點掃兩條線：跟每一條邊交在哪裡，中間的蓋住幾成（一點一點量離邊多遠的話，短刃一格就要兩三毫秒）
    const { cov, cross, SW } = this
    const A0 = Math.max(0, Math.floor(S * x0))
    const A1 = Math.min(SW, Math.ceil(S * x1))
    const B1 = Math.min(this.low, Math.ceil(S * y1))
    for (let b = Math.max(this.top, Math.floor(S * y0)); b < B1; b++) {
      for (let q = A0; q < A1; q++) cov[q] = 0
      for (let e = 0; e < 2; e++) {
        const y = (b + 0.25 + 0.5 * e) / S
        let m = 0
        for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
          if (pts[i + 1] > y === pts[j + 1] > y) continue
          // 照大小插進去
          const x = S * (pts[i] + ((pts[j] - pts[i]) * (y - pts[i + 1])) / (pts[j + 1] - pts[i + 1]))
          let k = m++
          while (k > 0 && cross[k - 1] > x) {
            cross[k] = cross[k - 1]
            k--
          }
          cross[k] = x
        }
        for (let k = 0; k + 1 < m; k += 2) {
          const to = Math.min(A1, Math.ceil(cross[k + 1]))
          for (let q = Math.max(A0, Math.floor(cross[k])); q < to; q++) cov[q] += 0.5 * (Math.min(q + 1, cross[k + 1]) - Math.max(q, cross[k]))
        }
      }
      for (let q = A0; q < A1; q++) if (cov[q] > 0.02) this.dab(q, b, Math.min(1, cov[q]), ink, v)
    }
  }

  /** 一筆一筆的小圖（每一筆是 x, y, x, y…，大小在 -1～1 裡面）：放大 r 倍、轉 a 圈、搬到 (cx, cy)，線 w 寬 */
  strokes(art: readonly (readonly number[])[], cx: number, cy: number, r: number, a: number, w: number, ink: number, v = 1): void {
    const c = r * Math.cos(a * TAU)
    const s = r * Math.sin(a * TAU)
    for (const p of art) {
      for (let i = 0; i + 3 < p.length; i += 2) {
        this.line(cx + p[i] * c - p[i + 1] * s, cy + p[i] * s + p[i + 1] * c, cx + p[i + 2] * c - p[i + 3] * s, cy + p[i + 2] * s + p[i + 3] * c, w, ink, v)
      }
    }
  }

  // ── 換成字 ───────────────────────────────────────────────────────
  /** 畫完了：動過的格子跟上一格比，不一樣的換成字，印到 canvas 上 */
  end(): void {
    if (!this.g) return
    const { cols, SW, sv, sm, lit, litK, litV, map, mapWas, mark, marks, pv, pm, pl, pk, pt, todo } = this
    let every = false
    for (let k = 0; k < map.length; k++) {
      if (map[k] === mapWas[k]) continue
      mapWas[k] = map[k]
      every = true
    }
    for (let j = this.top >> 2, to = this.low >> 2; j < to; j++) {
      let n = 0
      for (let i = 0, q = j * cols; i < cols; i++, q++) {
        if (!every && (q & 3) === 0 && marks[q >> 2] === 0) {
          i += 3
          q += 3
          continue
        }
        if (!every && mark[q] === 0) continue
        mark[q] &= ~BASE
        const b = 4 * j * SW + 2 * i
        if (lit[q] === pl[q] && (lit[q] === 0 || (map[litK[q]] === pk[q] && litV[q] === pt[q])) && this.same(b)) continue
        // 記著的是換過顏色以後的（按錯變紅的時候，只有用到那幾種顏色的格子重畫）
        pl[q] = lit[q]
        pk[q] = map[litK[q]]
        pt[q] = litV[q]
        for (let s = 0, k = b; s < 4; s++, k += SW) {
          pv[k] = sv[k]
          pv[k + 1] = sv[k + 1]
          pm[k] = map[sm[k]]
          pm[k + 1] = map[sm[k + 1]]
        }
        if (this.pick(i, j, q, b)) todo[n++] = i
      }
      if (n > 0) this.print(j, n)
    }
    this.bloom()
  }

  /** 這一格的 8 個取樣點跟上一格一不一樣（沒有亮的不用管是什麼顏色） */
  private same(b: number): boolean {
    const { SW, sv, sm, map, pv, pm } = this
    for (let s = 0, k = b; s < 4; s++, k += SW) {
      if (sv[k] !== pv[k] || sv[k + 1] !== pv[k + 1]) return false
      if ((sv[k] > 0 && map[sm[k]] !== pm[k]) || (sv[k + 1] > 0 && map[sm[k + 1]] !== pm[k + 1])) return false
    }
    return true
  }

  /** 第 q 格挑字（跟 core/hifi.ts 的 paint 一樣的規則），回傳跟 canvas 上的是不是不一樣（要印） */
  private pick(i: number, j: number, q: number, base: number): boolean {
    const { SW, sv, sm, map, v, m } = this
    let g = 0
    let ink = 0
    let tone = 0
    let part = 0
    let light = 0
    const c = this.lit[q]
    if (c > 0) {
      g = (c & 127) - 32
      ink = map[this.litK[q]]
      tone = this.litV[q]
      part = c >> 7
      light = (BIG_INK * tone) / TONES
    } else {
      let sum = 0
      let lo = Infinity
      let hi = -Infinity
      let best = 0
      for (let s = 0; s < SN; s++) {
        const k = base + (s >> 1) * SW + (s & 1)
        const x = (v[s] = sv[k])
        m[s] = map[sm[k]]
        sum += x
        if (x < lo) lo = x
        if (x > hi) {
          hi = x
          best = s
        }
      }
      if (hi > 0.01) {
        if (!style) {
          covers = glyphCovers()
          style = new HiStyle(SYMBOLS, covers)
        }
        let k = 0
        if (hi > 0.05 && hi - lo > Math.max(EDGE_T, EDGE_REL * hi)) {
          // 一格裡有亮有暗：挑形狀最像的字，先把對比拉開
          const { t } = this
          const { inkCurve } = style
          let M = 0
          for (let s = 0; s < SN; s++) {
            t[s] = inkCurve[Math.min(RES, Math.trunc((v[s] * RES) / VMAX))]
            M = Math.max(M, t[s])
          }
          for (let s = 0; s < SN; s++) t[s] = M * SHARP[Math.round((t[s] / M) * RES)]
          g = style.match(t)
          if (g > 0) {
            // 亮度照字的墨水落在哪幾個取樣點；顏色是墨水最多、最亮的那一個的
            let ws = 0
            let vs = 0
            let top = -1
            for (let s = 0; s < SN; s++) {
              const w = covers[g * SN + s] + 1e-3
              ws += w
              vs += w * v[s]
              if (w * v[s] > top) {
                top = w * v[s]
                best = s
              }
            }
            k = edgeTone(vs / ws)
          }
        } else {
          const n = Math.min(RES, Math.trunc((sum / SN / VMAX) * RES))
          g = style.rampG[n]
          k = style.rampB[n]
        }
        tone = Math.round(TONES * Math.min(1, k))
        ink = m[best]
        // 照分階以後的亮度算：同一個字、同一階就不重畫了，光也要一樣才不會跟上一格是什麼有關
        light = (style.inkOf[g] * tone) / TONES
      }
    }
    if (tone === 0) g = 0
    if (g === 0) ink = tone = part = light = 0
    const kg = (g | (ink << 7) | (tone << 13) | (this.back[q] << 18)) + 1
    if (kg === this.drawnG[q] && part === this.drawnP[q]) return false
    this.drawnG[q] = kg
    this.drawnP[q] = part
    this.shed(i, j, q, ink, light)
    return true
  }

  /** 第 j 列要換字的格子（todo 的前 n 個）印到 canvas 上。連在一起的一次清掉、一次墊黑：指令一個一個送給瀏覽器很慢 */
  private print(j: number, n: number): void {
    const { todo, cw, ch, back, drawnG, drawnP, look } = this
    const G = this.g!
    const row = j * this.cols
    const y = j * ch
    G.globalAlpha = 1
    G.fillStyle = look.back
    // from：這一段從第幾個開始；dark：要墊黑的從第幾個開始（-1 = 沒有）
    let from = 0
    let dark = -1
    for (let k = 0; k <= n; k++) {
      const cut = k === n || (k > 0 && todo[k] !== todo[k - 1] + 1)
      if (cut && k > from) {
        G.clearRect(todo[from] * cw, y, (k - from) * cw, ch)
        from = k
      }
    }
    for (let k = 0; k <= n; k++) {
      const on = k < n && back[row + todo[k]] > 0
      if (dark >= 0 && (!on || todo[k] !== todo[k - 1] + 1)) {
        G.fillRect(todo[dark] * cw, y, (k - dark) * cw, ch)
        dark = -1
      }
      if (on && dark < 0) dark = k
    }
    for (let k = 0; k < n; k++) {
      const q = row + todo[k]
      const kg = drawnG[q] - 1
      const g = kg & 127
      if (g === 0) continue
      const part = drawnP[q]
      const big = part > 0 ? part & 15 : 1
      G.globalAlpha = ALPHA[(kg >> 13) & TONES]
      G.drawImage(atlasOf(look, cw, big, (kg >> 7) & 63), g * cw, ((part >> 8) * big + ((part >> 4) & 15)) * ch, cw, ch, todo[k] * cw, y, cw, ch)
    }
  }

  /** 第 q 格現在發多少光：跟以前差多少，加到旁邊的格子上 */
  private shed(i: number, j: number, q: number, ink: number, light: number): void {
    const { img, lamp, sum } = this
    if (!img) return
    const L = Math.max(0, (light - GLOW.threshold) / (1 - GLOW.threshold))
    const rgb = this.look.rgb[ink]
    const r = Math.round(L * rgb[0]) - lamp[3 * q]
    const g = Math.round(L * rgb[1]) - lamp[3 * q + 1]
    const b = Math.round(L * rgb[2]) - lamp[3 * q + 2]
    if (r === 0 && g === 0 && b === 0) return
    lamp[3 * q] += r
    lamp[3 * q + 1] += g
    lamp[3 * q + 2] += b
    for (let y = 0; y < HALO_Y.length; y++) {
      let k = 3 * ((j + y) * img.width + i)
      for (let x = 0; x < HALO_X.length; x++, k += 3) {
        const w = HALO_Y[y] * HALO_X[x]
        sum[k] += w * r
        sum[k + 1] += w * g
        sum[k + 2] += w * b
      }
    }
    this.hx0 = Math.min(this.hx0, i)
    this.hx1 = Math.max(this.hx1, i + 2 * GX)
    this.hy0 = Math.min(this.hy0, j)
    this.hy1 = Math.max(this.hy1, j + 2 * GY)
  }

  /** 光暈有變的那一塊畫上去。顏色最亮的那一種當成不透明度：疊在黑底上跟加上去一樣，不用混色模式（很慢） */
  private bloom(): void {
    const { img, sum, hx0, hx1, hy0, hy1 } = this
    if (!img) return
    if (display.glow !== this.shown) {
      this.shown = display.glow
      this.halo.style.visibility = display.glow ? '' : 'hidden'
    }
    if (hx1 < 0) return
    const { data, width } = img
    for (let j = hy0; j <= hy1; j++) {
      for (let q = j * width + hx0, to = j * width + hx1; q <= to; q++) {
        const r = sum[3 * q] * HALO_K
        const g = sum[3 * q + 1] * HALO_K
        const b = sum[3 * q + 2] * HALO_K
        const a = Math.max(r, g, b)
        const k = a > 0 ? 255 / a : 0
        data[4 * q] = r * k
        data[4 * q + 1] = g * k
        data[4 * q + 2] = b * k
        data[4 * q + 3] = a
      }
    }
    this.hg!.putImageData(img, 0, 0, hx0, hy0, hx1 - hx0 + 1, hy1 - hy0 + 1)
    this.hx0 = this.hy0 = Infinity
    this.hx1 = this.hy1 = -1
  }
}
