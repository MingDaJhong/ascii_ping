/**
 * 冰層的樣子：冰的岩壁上一片一片的切面、結冰的岩石、水裡一閃一閃的冰晶。最前面那一整片冰牆在 icewall.ts。
 *
 * 冰層下面的海水不混濁（以前畫了一層淡藍色的霧，跟濁水太像）：真的冰層底下（南極麥克默多灣）是數一數二清的水，看得很遠。
 * 「稠稠的」只有緊貼著冰底薄薄一層：海水過冷的時候長出來的小冰片（frazil）往上浮，聚在冰底下像冰沙。
 * 所以這裡用的都是「有邊界」的東西：一片一片平的切面、一顆一顆會反光的冰晶
 *
 * 改這裡的公式要一起改 platform/gpu/glsl.ts 的 iceSkin、sprite 的冰晶
 */
import { hash2 } from '../noise'
import type { EnvFrame } from './env'

// ── 冰的岩壁 ────────────────────────────────────────────────────────
/**
 * 冰的岩壁（冰層、冰脊、冰柱）的切面（relief.ts 的第 3 個 byte）：圖樣一格幾公尺、上下拉長成幾倍（一片一片直立的碎冰）。
 * 冰會透光：上面的光從冰裡面透出來，所以不用探照燈，冰的表面也隱隱約約發著藍光（ICE_GLOW，只有表面 ICE_SKIN 公尺），
 * 切面看得出來。岩石不會，所以一看就知道哪裡是冰。很淡：要看清楚遠方還是要靠聲納
 */
export const ICE_Q = 0.06
export const ICE_TALL = 1.9
export const ICE_GLOW = 0.17
export const ICE_SKIN = 2

// ── 結冰的岩石 ──────────────────────────────────────────────────────
/**
 * 冰區的地板、牆（terrain.ts 的 TMAT.ICED）。以前冰區只有洞頂是冰，下面是一般的岩石（暖的米色、鏽紅的岩層），
 * 燈一照就是沒結冰的石頭，跟旁邊的冰搭不起來。
 * 照南極海底的「錨冰」（anchor ice）畫：海水過冷的時候冰晶直接長在海底的岩石上，一片一片朝各種方向，
 * 一叢一叢把石頭包起來，最大可以長到 4 公尺。所以是「岩石外面包著一層冰」，不是整塊都是冰：
 * - 冰多厚：T ×（一塊一塊的雜訊 − BARE），再照每一片切面多突出去、縮進來一點（PLATE）：
 *   冰跟岩石的交界是一片一片直的邊，不是圓圓的一條線；雜訊比 BARE 小的地方沒有冰，露出石頭
 * - 冰的切面跟冰層用同一張圖樣，細 FINE 倍（一片 1 公尺左右；冰層的一片 3 公尺）：每一片亮 F0～F0 + F1，
 *   亮的白、暗的（DARK 以下，一半）是冰川那種深藍
 * - 最外面 RIM 公尺是亮的霜（RIM_V）；冰跟岩石交界 SEAM 公尺是暗的（SEAM_V）：看得出冰有厚度，不是塗上去的白漆
 * - 霜上一點一點的反光（GLINT：每個地形格擲一次雜湊，0～255 比這個小的是）
 * - 露出來的岩石（MAT.ROCK_ICED）：冷的灰藍色、暗一點（ROCK_V），岩層的縫裡也結了冰（VEIN：一層裡佔幾成；VEIN_V 多亮）
 * - 不用燈也有一點點藍光（冰會透光），比冰層淡（GLOW 倍）
 * 厚薄的雜訊跟帶電礦脈同一種大小（render.ts 的 CHG_VEIN，約 2 公尺一塊）：GPU 版可以共用同一組雜訊座標
 */
export const ICED = {
  SEED: 89, T: 5, BARE: 0.3, PLATE: 0.9, FINE: 3, F0: 0.4, F1: 0.85, DARK: 0.5, DEPTH: 5, RIM: 0.28, RIM_V: 1.3, SEAM: 0.22, SEAM_V: 0.4,
  GLINT: 5, GLINT_V: 1.5, ROCK_V: 0.8, VEIN: 0.1, VEIN_V: 1.25, GLOW: 0.55,
}

// ── 冰晶 ───────────────────────────────────────────────────────────
/**
 * 水裡的冰晶（frazil：過冷的海水裡長出來的小圓片）：比水輕，所以往上飄（海雪是往下沉的），一面轉一面反光，
 * 轉到剛好對著光的那一下閃一下，很快又暗掉。只有冰層、很冷的水裡有（frostW），越冷越多；
 * 冰層的「冰晶暴」（Zone.frz：過冷的水裡整片都是冰晶，真的潛水員在冰棚下面碰到的）多很多，遠的地方白茫茫一片看不到
 *
 * 跟海雪一樣一塊一塊照雜湊擺（FROST_TILE 公尺一塊，最多 FROST_N 顆 × 密度），每一顆有一個名次（0～1），那裡的濃度比名次高才看得到：
 * 濃度慢慢變的時候一顆一顆出現、不見，不會整片跳
 */
export const FROST_TILE = 10
export const FROST_N = 34
export const FROST_SEED = 53
/** 沒有轉到對著光的時候多亮、閃的時候再加多少；探照燈照到再加多少 */
export const FROST_V = 0.1
export const FROST_FLASH = 0.85
export const FROST_LAMP = 1.6
/** 開燈的時候船的四周 FROST_GLARE_R 公尺也亮起來多少（燈光被冰晶彈來彈去：像下大雪開遠光燈） */
export const FROST_GLARE = 0.3
export const FROST_GLARE_R = 16

/** (x, y) 那裡冰晶多濃（0～1）：冰層裡、冷的水裡稀稀疏疏，冰晶暴很多 */
export function frostW(E: EnvFrame, x: number, y: number): number {
  let ice = 0
  let frz = 0
  for (let k = 0; k < E.nZone; k++) {
    const z = E.zones[k]
    const c = Math.max(z.ice, Math.min(1, 1.5 * z.cold))
    if (c <= 0 && z.frz <= 0) continue
    if (x < z.x0 - 15 || x > z.x1 + 15 || y < z.y0 - 10 || y > z.y1 + 10) continue
    const w = edge(z.x0 - 15, z.x0 + 15, x) * edge(z.x1 + 15, z.x1 - 15, x) * edge(z.y0 - 10, z.y0 + 10, y) * edge(z.y1 + 10, z.y1 - 10, y)
    ice += w * c
    frz += w * z.frz
  }
  return Math.min(1, 0.2 * Math.min(1, ice) + 1.1 * frz)
}

function edge(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

const mod = (a: number, b: number): number => ((a % b) + b) % b

/** 畫面範圍（世界座標）裡的每一顆冰晶：cb(x, y, 閃多亮 0～1)。densK：密度乘幾倍（跟海雪一樣） */
export function eachFrost(
  E: EnvFrame, x0: number, y0: number, x1: number, y1: number, densK: number,
  cb: (x: number, y: number, fl: number) => void,
): void {
  const T = FROST_TILE
  const t = E.t
  const sd = FROST_SEED
  const n = Math.floor(FROST_N * densK)
  const dx = mod(E.drift, T)
  for (let ty = Math.floor(y0 / T); ty <= Math.floor(y1 / T); ty++) {
    for (let tx = Math.floor(x0 / T); tx <= Math.floor(x1 / T); tx++) {
      for (let k = 0; k < n; k++) {
        const a = tx * 64 + k
        const b = ty * 64
        const rise = (0.14 + 0.24 * hash2(a, b + 5, sd)) * t
        const x = tx * T + mod(hash2(a, b + 1, sd) * T + dx + 0.5 * Math.sin(t * 0.4 + hash2(a, b + 4, sd) * 6.28), T)
        const y = ty * T + mod(hash2(a, b + 2, sd) * T + rise, T)
        if (x < x0 || x > x1 || y < y0 || y > y1) continue
        // 名次：越後面的要越濃才看得到
        if ((k + hash2(a, b + 3, sd)) / n >= frostW(E, x, y)) continue
        const s = Math.max(0, Math.sin(t * (0.7 + 1.5 * hash2(a, b + 6, sd)) + hash2(a, b + 7, sd) * 6.28))
        const s2 = s * s
        const s4 = s2 * s2
        cb(x, y, s4 * s4)
      }
    }
  }
}
