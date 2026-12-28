/**
 * 字元畫面（Grid）和亮度 → 字元的對照。照抄 ../ascii_baseball 的 grid.ts，只換了 MAT（海裡的東西）：
 *
 * - 每一格是一個 ASCII 字元，亮度挑 CHARS 裡的字（照 Menlo 的墨水量由暗到亮排好）
 * - 灰階模式（tone）：字再用終端機 256 色的灰階調亮暗，字只有 16 種濃淡，灰階補中間的層次
 * - mat：每一格畫的是什麼東西（海水、聲納的波、回波、船殼…），platform/screen.ts 照 PALETTE 上色、決定光暈
 */

// 由暗到亮的字元。照等寬字型（Menlo）實際的墨水量排序，INK 是量到的墨水量（@ = 1）。
export const CHARS = ' .-:;+=cx*oXaO#@'
export const INK = [0.0, 0.17, 0.22, 0.28, 0.36, 0.41, 0.45, 0.49, 0.53, 0.54, 0.67, 0.73, 0.74, 0.88, 0.9, 1.0]
export const ASPECT = 2.0 // 字元的高寬比：一列的高度約等於兩個字元寬

/**
 * 每一格畫的是什麼東西（Grid.mat）。低 7 位元是種類；LITERAL 那一位表示這格的字是「照字面」的
 * （描邊字元、泡泡、魚），不是亮度字元，字型校正重排亮度字元時不能換掉它。
 * 新的東西要上色就加一種，再到 platform/screen.ts 的 PALETTE 加顏色（最多 64 種：render.ts、icewall.ts、smoke.ts 照種類查的表一樣大，一格的低 7 位元也放得下）。
 */
export const MAT = {
  NONE: 0,
  WATER: 1, // 海水本身（很淡的波紋）
  SNOW: 2, // 海雪（水裡漂的小顆粒）
  SNOW_LIT: 3, // 被探照燈照到的海雪
  BIO: 4, // 會發光的浮游生物
  BEAM: 5, // 探照燈的光柱
  RING: 6, // 聲納的波前
  WAKE: 7, // 波前後面的餘光、漣漪
  ECHO: 8, // 岩壁的回波（慢慢變暗）
  ECHO_HOT: 9, // 剛被波打到的回波
  ROCK: 10, // 被探照燈照到的岩石（本來的顏色）
  ROCK_LAYER: 11, // 被探照燈照到的岩層（偏鏽紅的那幾層）
  HULL: 12, // 船殼
  HULL_RUST: 13, // 船殼上的鏽、舊漆
  PORT: 14, // 舷窗（暖色的燈）
  GLASS: 15, // 指揮塔的窗（冷色）
  PROP: 16, // 螺旋槳（銅）
  NAV_G: 17, // 右舷的綠燈
  NAV_R: 18, // 桅杆頂的紅燈
  STROBE: 19, // 白色閃光燈
  DOME: 20, // 船頭的聲納罩
  LAMP: 21, // 探照燈的燈頭
  BUBBLE: 22, // 氣泡
  FISH: 23, // 魚（被探照燈照到）
  BLIP: 24, // 魚、生物的回波（聲納的目標）
  TEXT: 25, // 疊上去的文字
  // 關卡（core/level/）
  ICE: 26, // 被探照燈照到的冰（冰層、冰脊、冰柱）
  ICE_FG: 27, // 冰牆的洞緣和裂紋、冰的岩壁背光的切面和自己透出來的藍光（亮的藍；朝光的切面用 ICE、冰牆暗的地方用 ICE_DEEP）
  LAVA: 28, // 火山口的熔岩（自己發光）
  LAVA_LIT: 29, // 被熔岩照紅的岩石
  EMBER: 30, // 噴出來的熔岩碎塊、被熔岩照亮的火山灰
  ASH: 31, // 被探照燈照亮的黑煙、熱泉噴完留下的煙
  SILT: 32, // 混濁的水（揚起來的泥沙）
  STEAM: 33, // 熱泉噴出來的熱水
  SHAFT: 34, // 冰縫透下來的光、冰晶
  BEACON: 35, // 目的地的信標（燈、訊號、目的地那一圈）
  BRINE: 36, // 冷泉往下流的冷鹵水（白白冷冷的）
  DEBRIS: 37, // 混濁的水裡飄過去的一團團泥沙、碎屑（暗的土色）；纏在螺旋槳上的東西
  ROCK_ICED: 38, // 冰區的岩石，沒有被冰蓋住的地方（冷的灰藍色；外面那層冰用 ICE、ICE_FG）
  ORE: 39, // 被探照燈照到的礦石（礦脈區：暗暗的金屬色）
  ORE_GLINT: 40, // 礦石上一點一點反光的金屬顆粒
  CLIFF: 41, // 海中斷崖（一團輕的水）的邊界被聲納掃到的回波（偏藍：是水不是岩石）
  CHARGE: 42, // 帶電的礦石自己發的光（一條條礦脈，藍紫色；不用探照燈也看得到）
  ZAP: 43, // 電：礦石上的火花、船殼上亂竄的電弧、過載斷電時畫面上的電波紋（白藍色）
  PLASMA: 44, // 帶電的礦石外面海水裡的電漿（一條條扭動的光絲、貼著岩壁的光暈；比礦脈偏紫）
  LUME: 45, // 發光的路標：岩壁上一叢一叢的發光菌落（冷冷的青藍色；關了燈、眼睛適應黑暗才看得清楚）
  LOOT: 46, // 打撈箱：箱子的邊框、頂上一閃一閃的燈（黃色）
  SMOKE: 47, // 火山的黑煙（一球一球、不透光；很暗的灰色，字很濃）
  ICE_DEEP: 48, // 前景的冰牆：前層（最靠近鏡頭、最暗的深藍）
  ICE_SEA: 49, // 前景的冰牆：後層、洞緣（光從冰裡透出來的青藍色）
  BASALT: 50, // 火山彈冷掉的硬殼（很暗的灰褐色）
  MAGMA: 51, // 剛噴出來、最燙的岩漿（金黃色）：火山彈的裂縫
  // 海怪（core/beast.ts，試作）
  BEAST: 52, // 被探照燈照到的皮
  BEAST_GLOW: 53, // 自己發的光（病懨懨的綠）、小眼睛
  BEAST_EYE: 54, // 大眼睛、吸盤（黃）
  BEAST_IRIS: 55, // 紅色的虹膜
} as const
export const MAT_COUNT = 56
export const LITERAL = 0x80

/** 一格畫面：W × H 個字元，攤平成一維。 */
export class Grid {
  /** 每一格的字元（UTF-16 碼）；0 = 寬字元的右半格 */
  chars: Uint16Array
  /** 每一格的灰階色碼（終端機 256 色：232~255 是灰階、231 是全白）；-1 = 預設顏色。單色模式是 null */
  tone: Int16Array | null
  /** 每一格畫的是什麼東西（MAT） */
  mat: Uint8Array

  W: number
  H: number

  constructor(W: number, H: number, tone: boolean) {
    this.W = W
    this.H = H
    this.chars = new Uint16Array(W * H).fill(32)
    this.tone = tone ? new Int16Array(W * H).fill(-1) : null
    this.mat = new Uint8Array(W * H)
  }

  /** 每一列的文字（測試、除錯用） */
  lines(): string[] {
    const out: string[] = []
    for (let j = 0; j < this.H; j++) {
      let s = ''
      for (let i = 0; i < this.W; i++) {
        const c = this.chars[j * this.W + i]
        if (c) s += String.fromCharCode(c)
      }
      out.push(s)
    }
    return out
  }
}

// ── 亮度 → 字元、灰階 ────────────────────────────────────────────
// 終端機 256 色裡的灰階：232~255 是 8, 18, ..., 238；231 是全白
export const GRAY_CODES: [number, number][] = []
for (let k = 0; k < 24; k++) GRAY_CODES.push([8 + 10 * k, 232 + k])
GRAY_CODES.push([255, 231])
export const GRAY_OF = new Int16Array(256) // 0~255 → 最接近的灰階色碼
for (let g = 0; g < 256; g++) {
  let best = GRAY_CODES[0]
  for (const c of GRAY_CODES) if (Math.abs(c[0] - g) < Math.abs(best[0] - g)) best = c
  GRAY_OF[g] = best[1]
}
export const TONE_RES = 1024
export const TONE_MAX = 1.25

/**
 * 灰階模式下，亮度 v 該用哪個字、字要多亮。
 * 字照原本的方式挑（v 平均分到 16 個字），亮暗則讓「字的墨水量 × 灰階」隨 v 連續變化：
 * 在兩個字的中間也能分出深淺；再加一點對比，暗的退後、亮的跳出來。
 */
function toneCurve(v: number): [number, number] {
  const top = CHARS.length - 1
  const k = Math.min(top, Math.trunc(v * top + 0.5))
  const f = Math.min(top, Math.max(0.0, v * top))
  const i = Math.trunc(f)
  const ink = i >= top ? INK[i] : INK[i] + (INK[i + 1] - INK[i]) * (f - i)
  let want = ink * (0.42 + 0.58 * Math.min(1.0, v) ** 0.55)
  if (v > 1) want *= 1 + 0.6 * (v - 1) // 高光可以比 @ 本身更亮（灰階到全白）
  const t = INK[k] > 0 ? want / INK[k] : 0.0
  return [k, Math.max(0.18, Math.min(1.0, t))]
}

export const TONE_K = new Int8Array(TONE_RES + 1)
export const TONE_B = new Float64Array(TONE_RES + 1)
for (let n = 0; n <= TONE_RES; n++) {
  const [k, b] = toneCurve((n / TONE_RES) * TONE_MAX)
  TONE_K[n] = k
  TONE_B[n] = b
}

export const CHAR_CODES = Array.from(CHARS, (c) => c.charCodeAt(0))

/** 把 text 疊在第 j 列、第 i 格開始的地方（只放 ASCII；中文字都放在畫面外的 HTML） */
export function put(grid: Grid, j: number, i: number, text: string, m: number = MAT.TEXT, gray = -1): void {
  if (j < 0 || j >= grid.H) return
  const { W, chars, tone, mat } = grid
  m |= LITERAL
  for (let k = 0; k < text.length; k++, i++) {
    if (i < 0 || i >= W) continue
    const idx = j * W + i
    const c = text.charCodeAt(k)
    chars[idx] = c
    mat[idx] = m
    if (tone) tone[idx] = gray
  }
}
