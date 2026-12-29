/**
 * 畫面用的純計算（不碰 DOM，測試在 Node 跑）：字型的墨水量校正、光暈的模糊。
 */

/** 墨水量差不到這麼多（@ = 1）就當成一樣，維持原本的順序；不然格子大小一變，幾乎一樣的兩個字就會換來換去 */
export const INK_TOL = 0.03

/** 校正一個亮度字元表的結果 */
export interface RampFit {
  /** 第 k 級亮度實際要畫的字（照這個字型量到的墨水量重新排過） */
  shown: string
  /** 第 k 級亮度的字，墨水量是多少（最濃的字 = 1） */
  ink: number[]
  /** 第 k 級亮度的字要乘上多少亮度，墨水量 × 亮度才會等於 ref 的墨水量（沒給 ref 就都是 1） */
  gain: number[]
}

/**
 * 依照這個字型實際的墨水量，把亮度字元表（由暗到亮）重新排序，並算出每一級要補多少亮度。
 *
 *   ramp  由暗到亮的字（第一個是空白）
 *   inkOf 量到的墨水量（格子裡被字蓋住的比例，0～1）
 *   ref   原本假設的墨水量（render.ts 的 INK，@ = 1）；灰階模式的亮度是照它算的
 *
 * 排序只交換墨水量差超過 INK_TOL 的相鄰兩個字，差不多的維持原本的順序。
 * 補的亮度限制在 0.5～2 倍之間，字型很怪的時候才不會整片過亮或全黑。
 */
export function fitRamp(ramp: string, inkOf: (ch: string) => number, ref?: readonly number[]): RampFit {
  const chars = Array.from(ramp)
  const raw = chars.map((c) => (c === ' ' ? 0 : inkOf(c)))
  const top = Math.max(...raw) || 1
  const norm = raw.map((v) => v / top)
  const order = chars.map((_, k) => k)
  // 泡沫排序，只換「明顯比較濃卻排在前面」的相鄰兩個；每換一次這種順序錯的組合就少一個，所以一定會停
  for (let swapped = true; swapped;) {
    swapped = false
    for (let k = 1; k + 1 < order.length; k++) {
      if (norm[order[k]] > norm[order[k + 1]] + INK_TOL) {
        ;[order[k], order[k + 1]] = [order[k + 1], order[k]]
        swapped = true
      }
    }
  }
  const shown = order.map((k) => chars[k]).join('')
  const ink = order.map((k) => norm[k])
  const gain = ink.map((v, k) => (ref && k > 0 && v > 0 ? Math.max(0.5, Math.min(2, ref[k] / v)) : 1))
  return { shown, ink, gain }
}

/**
 * 模糊一列（或一欄）：從第 o 個開始、每隔 d 個取一個，一共 n 個，半徑 r。讀 src、寫 dst 的同一個位置。
 * 中間那一長段左右都沒有超出邊界，自己一個迴圈（不用每一點都問有沒有超出去，快一倍多）
 */
function blurLine(src: Float32Array, dst: Float32Array, o: number, d: number, n: number, r: number): void {
  const k = 1 / (2 * r + 1)
  const end = o + n * d
  const rd = r * d
  /** 到這裡為止右邊還有東西要加、從這裡開始左邊有東西要減（很窄的話 add 會比 cut 前面） */
  const add = Math.max(o, end - rd)
  const cut = Math.min(end, o + rd)
  let sum = 0
  for (let q = o; q < cut; q += d) sum += src[q]
  let q = o
  for (const e = Math.min(add, cut); q < e; q += d) {
    sum += src[q + rd]
    dst[q] = sum * k
  }
  for (; q < cut; q += d) dst[q] = sum * k
  for (; q < add; q += d) {
    sum += src[q + rd]
    dst[q] = sum * k
    sum -= src[q - rd]
  }
  for (; q < end; q += d) {
    dst[q] = sum * k
    sum -= src[q - rd]
  }
}

/**
 * 原地做方框模糊（box blur）：先橫向半徑 rx、再直向半徑 ry，重複 passes 次（兩三次就很接近高斯模糊）。
 * 超出邊界的地方當成 0（光暈在畫面邊緣淡掉）。tmp 是同樣大小的暫存陣列：橫的寫進去、直的寫回來，不用整張複製
 */
export function boxBlur(a: Float32Array, tmp: Float32Array, W: number, H: number, rx: number, ry: number, passes: number): void {
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < H; j++) blurLine(a, tmp, j * W, 1, W, rx)
    for (let i = 0; i < W; i++) blurLine(tmp, a, i, W, H, ry)
  }
}

/**
 * 螢幕每更新幾次，畫一格（gap 是量到的更新間隔，毫秒；maxFps 是最多想畫幾格）。
 * 只有 120 Hz 以上的螢幕才隔幾次畫一格：120 Hz → 2（60 fps）、144 Hz → 2（72）、240 Hz → 4（60）；
 * 60～110 Hz 每次都畫（最差是剛超過 111 Hz 時隔一次畫一格，大約 55 fps）。不用「離上一格不到 1/60 秒就跳過」：那樣 90 Hz 的螢幕會變成隔一次畫一格，只剩 45 fps
 * （75 Hz 剩 37.5、144 Hz 剩 48），比不限還不順。
 */
export function drawEvery(gap: number, maxFps: number): number {
  if (!(gap > 0)) return 1
  return Math.max(1, Math.floor(1000 / gap / maxFps + 0.15))
}

/**
 * 記最近 n 格之間隔了多久（毫秒），看是不是一直很卡。
 * 用中位數：出手那一格要算整球的物理（幾十毫秒），偶爾卡一下不算；超過 250 ms 的（分頁切到背景、換畫面）不記。
 * 還沒記滿 n 格之前 median() 是 0。
 */
export class FrameWatch {
  private buf: Float64Array
  private n = 0
  private at = 0

  constructor(size: number) {
    this.buf = new Float64Array(size)
  }

  push(ms: number): void {
    if (!(ms > 0 && ms < 250)) return
    this.buf[this.at] = ms
    this.at = (this.at + 1) % this.buf.length
    this.n = Math.min(this.n + 1, this.buf.length)
  }

  median(): number {
    if (this.n < this.buf.length) return 0
    const s = this.buf.slice().sort()
    return s[s.length >> 1]
  }

  clear(): void {
    this.n = 0
    this.at = 0
  }
}
