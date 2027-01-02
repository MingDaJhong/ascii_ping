/**
 * 把世界畫成一格畫面的中間結果（Field：每個取樣點多亮、是什麼東西），還沒挑字。
 *
 * 順序（後面的蓋前面的）：
 *   1. 每個字一格算的、變化很慢的光：探照燈的光柱（會被岩石擋住）、波前後面淡淡的餘光
 *   2. 海水、岩石：岩石的亮度 = 回波記憶（聲納掃過的地方）+ 探照燈照到的。離岩壁很遠的格子整格一樣，
 *      只有靠近岩壁的格子才一個取樣點一個取樣點算
 *   3. 聲納的波前、漣漪：只算波前附近那一圈（每一列算出圓跟這一列交在哪兩段），被岩石擋住的地方很暗
 *   4. 後面兩層海雪、魚的回波、魚（探照燈照到才看得見）
 *   5. 潛水艇（波前剛發出來掃過船身時，船身亮一圈）
 *   6. 氣泡、最前面一層海雪
 *   7. 關卡的環境（core/level/env.ts）：混濁的水、火山灰、冷霧、冰縫透下來的光、前面的碎屑和冰牆、四周暗一點，
 *      疊在所有東西上面（聲納看到的東西霧擋不太住）
 *   8. 每一格：平均亮度、材質、要不要細分挑字（field.ts 的 resolve）
 *
 * 關卡另外在 2 畫冰（岩石的種類是冰）、火山口的熔岩和被照紅的岩壁，3 之後畫熱水柱、火山的噴發柱、終點的據點、信標、海中斷崖的邊界（聲納掃到的回波），
 * 4 畫熔岩碎塊
 *
 * 畫面看到多大：寬 × 高大約 VIEW_AREA 平方公尺（照畫面比例分），所以直的手機、寬的螢幕看到的潛水艇差不多大。
 * 密度調高時看到的範圍不變，取樣點變小：同一個世界畫得更細
 *
 * 能用 WebGL2 的時候，精緻模式（ASCII 70 階、擴充字元、點字、方塊）是 GPU 畫的（platform/gpu/）：同樣的步驟、同樣的公式
 * 寫成 shader。這裡是原本的畫質、沒有 WebGL2 時用的 CPU 版，也是測試、pnpm frame、pnpm bench 量的版本。
 * 改這裡的公式（光、回波、波前、潛水艇會動的部分、海雪、魚、氣泡、關卡的環境）要一起改 platform/gpu/glsl.ts，兩邊才畫得一樣
 */
import { ASPECT, MAT } from './grid'
import { CHG_EDGE, GOAL_R } from './level/plan'
import { GATE_IN, gateLeaf, HOME, homeAt } from './level/home'
import { type Field, makeField, OBJ, resolve, SX, SY } from './field'
import { clamp, hashInt, smoothstep, VNoise, vnoise2 } from './noise'
import { eachSnow, SNOW_LAYERS, STREAK, streakK, streakN } from './ocean'
import { ATTEN, blipDecay, echoDecayFast, ORE_FADE, RANGE, RING_TAIL, ringAmp, ringProfile, SPEED, type Ping } from './sonar'
import { HIT, LAMP_U, LAMP_V, SubSprite, subBounds, toWorld } from './sub'
import { CHUNK, CHUNK_M, STRIDE, TEX, CHUNK_H, TMAT, Y0 } from './terrain'
import {
  ACOUSTIC, beaconAt, crateAt, CRATE_H, CRATE_LAMP, crateLit, CRATE_R, CRATE_SKIN, BOMBS, BURST, CLIFF_BAND, CLIFF_ECHO, CLIFF_FRONT, CLIFF_KEEP, CLIFF_WAVE,
  cliffDash, cliffXL, cliffXR, cliffYB, cliffYT, DOUBLE, EMBERS, emberAt, envCell, envCols, EnvFrame, floeAt, floeCell, FloeCells, frameEnv, JET_CORE, jetAt, lavaAt, MARK_R, MARK_T, NVENT, NVOLC, plumeHalfW, plumeSway,
  ventHalfW, ventSway, type Ember, type EnvCell, type FloeHit, type Lava, type Spot,
} from './level/env'
import { eachFrost, FROST_FLASH, FROST_GLARE, FROST_GLARE_R, FROST_LAMP, FROST_V, ICE_GLOW, ICE_Q, ICE_SKIN, ICE_TALL, ICED } from './level/ice'
import { wallCells, wallOver } from './level/icewall'
import { relief, RELIEF_M, RELIEF_N } from './level/relief'
import { newSmokeCell, smokeCover, smokeDim, smokeFill, smokeFrame, smokeOver, spreadAt } from './level/smoke'
import { newRock, type Puff, PUFF_BIG, puffAt, puffsFor, rockAt, type RockHit, rockOf } from './level/rock'
import { BODY_MID, type Lume } from './level/plan'
import { KIN_R } from './level/eyes'
import { EyeSkin } from './level/eyeskin'
import { cryR, type Gem } from './level/gem'
import { curseOf, CurseSkin } from './level/curseskin'
import { dreamOf, DreamSkin } from './level/dreamskin'
import { LordSkin } from './level/lordskin'
import { YiwenSkin } from './level/yiwenskin'
import type { World } from './world'

export const VIEW_AREA = 6400
export const VIEW_MIN = 44
export const VIEW_MAX = 132

/** 畫面 W × H 格看得到多寬（公尺） */
export function viewWidth(W: number, H: number): number {
  const aspect = W / (H * ASPECT)
  return clamp(Math.sqrt(VIEW_AREA * aspect), VIEW_MIN, VIEW_MAX)
}

/*
 * 探照燈：跟聲納分工。聲納四面八方、看得到 150 公尺，但只有綠色的輪廓，而且幾秒就褪掉（sonar.ts 的 echoDecay）；
 * 探照燈只照前面一個錐形，可是一直亮著，照到的岩石是本來的顏色（MAT.ROCK、ROCK_LAYER），看得到紋路、一層一層的岩層、
 * 哪一面朝著燈（凹凸），魚也只有照到才看得見。所以要夠亮、夠遠，前面的路看得清楚才有理由開
 */
export const BEAM_RAYS = 128
export const BEAM_HALF = 0.4 // 光錐的半角（弧度，約 23°）
export const BEAM_RANGE = 78 // 1× 的畫面，從船頭大約照到畫面右邊
export const BEAM_I = 0.95
const BEAM_TILT = -0.12 // 往下斜一點（地板比天花板重要），天花板也照得到一些
/**
 * 光照進岩石多深（公尺）：岩壁在畫面上那一片可以當成「往畫面裡面延伸的岩面」，所以光不只照亮一條邊，
 * 是一片看得到紋路的岩石（聲納的回波只有表面薄薄一層，兩種一眼就分得出來）。
 * 沿著光線最多 BEAM_PEN，照 BEAM_PEN_E 遞減；再照離表面多深（BEAM_DEPTH）遞減
 */
export const BEAM_PEN = 6
export const BEAM_PEN_E = 2.5
export const BEAM_DEPTH = 3
/** 照到的岩石多亮（乘在光的強度上） */
export const ROCK_LIT = 2.3
/** 水裡看得到的光柱多亮（乘在 haze 上）：淡淡的就好（光照亮的東西才是重點；太亮的話光束的紋路會像一排排的地形） */
export const HAZE = 0.14

/** 一列最多幾段要看的 x 區間（熱水柱、噴發柱各一段；信標那一列：桿子 1 + 燈 2 + 訊號圈 2 + 到了的圈 2） */
const MAX_SPANS = Math.max(NVENT + NVOLC, 8)
/** 波前剖面表最多幾格 */
const PROF_MAX = 4096

/** 回波從岩壁表面往裡面亮多深（公尺）：亮度照 (1 + 深度 / SKIN_FADE)² 遞減 */
export const SKIN_FADE = 2.2
/** 光照進冰多深（公尺）：冰是半透明的，照到的一片比岩石厚、亮 */
export const ICE_DEPTH = 7
/**
 * 礦石上反光的金屬顆粒：每個地形格（25 公分）擲一次雜湊（0～255），比這個小的是顆粒（大約 2%），朝著燈才反光。
 * 跟著地形格走，不是跟著取樣點：密度、畫質換了，顆粒還在岩壁的同一個地方（取樣點大的話只取到其中幾顆）。
 * 不能太多：一個字的顏色照最亮的取樣點（一個字 8 個取樣點），9% 的話一半的字都變金色
 */
export const ORE_GLINT = 6
/**
 * 帶電的礦石（關卡的帶電礦石區，TMAT.CHARGE）：自己發光，不用探照燈也看得到（只在表面 CHG_SKIN 公尺以內，跟熔岩一樣）。
 * 一條條礦脈（雜訊的等高線：每公尺 CHG_VEIN 格雜訊，寬 CHG_LINE，取樣點粗的話加粗，至少看得到）亮 CHG_V，礦脈之間的岩面淡淡地亮 CHG_BASE；
 * 一閃一閃地呼吸（CHG_PULSE 弧度／秒，每一處的相位照雜訊錯開，像電流在礦脈裡跑）。
 * 船越近越亮：離船身 CHG_NEAR 公尺以內慢慢亮到 1 + CHG_NEAR_K 倍（快碰到了的警告），火花也越多：
 * 每個地形格每 1 / CHG_HZ 秒擲一次雜湊（0～1023），小於 CHG_SPARK ×（1 + 4 × 近）的是火花（MAT.ZAP，很亮、一閃就沒）。
 * 跟著地形格走（跟礦石的金屬顆粒一樣）：密度、畫質換了，火花還在岩壁的同一個地方
 */
export const CHG_SKIN = 1.1
export const CHG_VEIN = 0.55
export const CHG_LINE = 0.06
export const CHG_V = 1.25
export const CHG_BASE = 0.32
export const CHG_PULSE = 3.2
export const CHG_NEAR = 6
export const CHG_NEAR_K = 1.8
export const CHG_HZ = 12
export const CHG_SPARK = 4
/** 量「離船身多遠」的船身：中線從 -CHG_HULL 到 CHG_HULL（公尺，局部座標），半徑 CHG_HULL_R（大概的圓柱，不用很準） */
export const CHG_HULL = 15
export const CHG_HULL_R = 3.6
/**
 * 電漿：帶電的礦石表面外面 PL_R 公尺以內的海水裡，一層會動的電漿（像電漿球裡的光絲），一看就知道這一叢帶電、不要靠近。
 * 光絲：兩個雜訊（每公尺 PL_K 格）一個往左滑、一個往上滑（每秒 PL_DRIFT 格），加起來的等高線（寬 PL_LINE，取樣點粗的話加 PL_FAT × 取樣點）：
 * 兩個雜訊一直相對滑動，光絲就一直扭、一直變形，不會只是整片平移。離岩壁越遠越淡（PL_R 公尺外沒有），
 * 貼著岩壁還有一層淡淡的光暈（PL_BASE，掉得比光絲快）。一閃一閃（PL_FLICK 弧度／秒，相位照雜訊錯開），
 * 船越近越亮（跟礦脈一樣乘 1 + CHG_NEAR_K × 近），亮到 PL_HOT 以上是白的（MAT.ZAP：快碰到了）。
 * 只在帶電的那幾叢外面：海水那一格的岩石種類也是 TMAT.CHARGE（cave.ts 的一叢一叢是雜訊，會延伸到水裡），所以跟著礦石走、不用另外算。
 * GPU 版（glsl.ts 的 main，海水那一段）照抄
 */
export const PL_R = 2.6
export const PL_K = 0.9
export const PL_DRIFT = 0.45
export const PL_LINE = 0.08
export const PL_FAT = 0.35
export const PL_V = 0.85
export const PL_BASE = 0.3
export const PL_FLICK = 7
export const PL_HOT = 0.85

/**
 * 帶電的礦石離船身多近（0～1：碰到是 1，CHG_NEAR 公尺外是 0）。dx、dy：取樣點 - 潛水艇的原點；c、s：俯仰角的 cos、sin。
 * GPU 版（glsl.ts 的 chgNear）照抄
 */
export function chgNear(dx: number, dy: number, c: number, s: number): number {
  const u = dx * c + dy * s
  const v = -dx * s + dy * c
  const du = u - clamp(u, -CHG_HULL, CHG_HULL)
  const d = Math.sqrt(du * du + v * v) - CHG_HULL_R
  const n = 1 - Math.max(0, d) / CHG_NEAR
  return n > 0 ? n * n : 0
}
/** 畫面四周暗多少（關卡；像從舷窗看出去）。手機的畫面小，四周暗太多整個畫面都像是暗的，淡淡的就好 */
export const VIGNETTE = 0.15
/** 聲納回波（岩壁的綠色）整體多亮：乘在回波的強度上（GPU 版也是） */
export const ECHO_GAIN = 1.35

export const CH_LT = 60 // '<'
export const CH_GT = 62 // '>'
export const CH_DOT = 46 // '.'
export const CH_O = 111 // 'o'

/** 畫面（左邊 x0、寬 viewW 公尺）附近有沒有帶電的礦石區（GPU 版用：沒有的話岩壁表面不用多查一次是哪一種岩石） */
export function chargeNear(w: World, x0: number, viewW: number): boolean {
  const lv = w.level
  if (!lv) return false
  const cs = lv.plan.charges
  for (let i = 0; i < cs.length; i++) if (cs[i].x1 + CHG_EDGE + 2 > x0 && cs[i].x0 - CHG_EDGE - 2 < x0 + viewW) return true
  return false
}

/** 畫面 W × H 格的鏡頭：左上角的世界座標、一個取樣點幾公尺（也告訴世界看得到多大，鏡頭照這個決定潛水艇放在畫面的哪裡） */
export interface View {
  x0: number
  y0: number
  mps: number
}

/** 這一格的關卡環境（CPU、GPU 版用同一份；自由探索的時候是空的）。混濁的水照離潛水艇（船身中間）多遠算看不看得到 */
export function envOf(w: World, v: View, W: number, H: number, out: EnvFrame): EnvFrame {
  const p = w.pose()
  const E = frameEnv(w.level?.plan ?? null, w.t, w.cam.x, w.cam.y, v.x0, v.x0 + W * SX * v.mps, v.y0 - H * SY * v.mps, v.y0, v.mps,
    p.x - 1.6, p.y + BODY_MID, out, w.drift, w.level?.salvage.items ?? null, w.level?.mark, w.level?.markT, w.level?.gateNow)
  // 濁水開燈的反光（env.ts 的 GLARE_V）：探照燈的燈頭亮著就算（轉身轉到一半、光錐畫不出來的時候泥沙一樣被照亮）
  E.glare = w.lampOn ? 1 : 0
  E.dark = w.dark
  smokeFrame(E, v.x0)
  return E
}

/**
 * 發光的路標（關卡的 plan.lumes：轉角真正的路、隱藏通道、超大洞窟的出口）：岩壁表面 LUME_SKIN 公尺以內，一叢一叢會發冷光的菌落。
 * 很淡：開著探照燈的時候眼睛適應了亮光，只剩 LUME_LIT 那麼一點點（仔細看才看得到，讓人想關燈看看）；
 * 關燈以後眼睛慢慢適應黑暗（World.dark，DARK_IN 秒左右）才整個亮起來（lumeK）。
 * 一叢一叢：雜訊（每公尺 LUME_K 格）大於 LUME_PATCH 的地方是菌落；菌落裡每個地形格（25 公分）照雜湊（0～1023）小於 LUME_DOT 的才亮，
 * 亮的程度也照雜湊（一點一點的，跟礦石的金屬顆粒一樣跟著地形格走：密度、畫質換了還在同一個地方）。
 * 慢慢地呼吸（LUME_PULSE 弧度／秒，相位照雜訊錯開）。圓的外面 LUME_EDGE 那一圈慢慢變少。GPU 版（glsl.ts 的 lumeAt）照抄
 */
export const LUME_SKIN = 1
export const LUME_V = 0.9
export const LUME_LIT = 0.08
export const LUME_K = 0.45
export const LUME_PATCH = 0.42
export const LUME_DOT = 700
export const LUME_PULSE = 1.1
export const LUME_EDGE = 0.4

/** 眼睛適應黑暗了 dark（0～1）的時候，發光的路標看得到幾成 */
export function lumeK(dark: number): number {
  return LUME_LIT + (1 - LUME_LIT) * smoothstep(0, 1, dark)
}

/**
 * 千眼的育嬰房（Lume.kin 是有多濃，越裡面越濃；放在哪裡見 level/lair.ts 的 GLOW）：一條螢光隧道。媽媽把整條死路抹上會發光的黏液，
 * 岩壁長滿一根一根的觸鬚，上面串著光珠，光一顆一顆往尖端流；光暈散到水裡，整條一起慢慢地呼吸。
 * 跟路標一樣關了燈才整個亮起來，可是是千眼的綠色：路標（青藍色）是「往這裡走」，這裡不是。
 *   LIT 開著燈還看得到幾成；V 多亮；BREATH 呼吸多快、多深
 *   岩壁：黏液比路標的菌落厚（SKIN 公尺）、密（雜訊大於 PATCH 的地方才有：洞口的、最裡面的；雜湊小於 DOT 的顆粒才亮）
 *   水裡：HALO 公尺以內有光暈，貼著岩壁的地方多亮（HALO_V）
 *   觸鬚：一格 1 / LUME_K 公尺兩根，最長幾公尺（LEN：洞頂垂下來的、地板長上來的、兩邊的牆；從離岩壁多遠推算離根部多遠，
 *     所以洞頂的要比通道的一半高短，過了一半最近的就變成地板了）、最短的是最長的幾成（SHORT）；法向量直的那一邊超過 FLAT 才算洞頂、地板；
 *     兩邊牆上的往下垂（DROOP）；LINE 多亮；光珠一顆多大（R）、隔多遠（STEP），尖端那顆大 TIP 倍；SWAY 擺多少
 * GPU 版（glsl.ts 的 lumeAt、kelpAt）照抄
 */
export const NEST = {
  LIT: 0.6, V: 1.15, BREATH: [0.8, 0.16], SKIN: 2.4, PATCH: [0.5, 0.2], DOT: 880, HALO: 9, HALO_V: 0.2,
  LEN: [6.4, 1.8, 4.2], SHORT: 0.25, FLAT: 0.55, DROOP: 0.07, LINE: 0.3, R: 0.17, STEP: 0.85, TIP: 1.7, SWAY: 0.05,
} as const
/** 育嬰房看得到幾成 = NEST_K[0] + NEST_K[1] × lumeK（開燈 LIT、眼睛適應黑暗以後 1）：GPU 版就不用多傳一個 */
export const NEST_K = [NEST.LIT - ((1 - NEST.LIT) * LUME_LIT) / (1 - LUME_LIT), (1 - NEST.LIT) / (1 - LUME_LIT)] as const

/**
 * 千眼的小孩叫了一聲（level/gem.ts 的 cry）：跟聲納一樣往外擴大的波，可是是綠色的、兩圈（隔 GAP 公尺，後面那圈剩 SECOND 成），
 * 而且岩石擋不住：岩石裡也看得到，暗一點（ROCK）。V：比聲納亮幾倍；傳到 OUT 公尺以外一定在畫面外面，不用畫。GPU 版（glsl.ts 的 cryAt）照抄
 */
export const CRY = { V: 1.15, GAP: 5, SECOND: 0.5, ROCK: 0.55, OUT: 400 } as const
/** 叫聲現在多亮（還沒叫、已經傳到畫面外面很遠 = 0）。會傳遍整張地圖：傳到畫面的邊上也看得到，不像聲納那樣越遠越淡 */
export function cryAmp(G: Gem, t: number): number {
  const r = cryR(t - G.cryT)
  return r > 0 && r < CRY.OUT ? CRY.V * (0.4 + 0.6 * ringAmp(r)) : 0
}

/**
 * 小孩把船的聲納傳出去（Ping.kin）：聲納圈的後面 GAP 公尺跟著一圈淡綠色，岩石也擋不住；聲納圈到 RANGE 就沒了，它傳到 KIN_R。
 * V：多亮；最後 FADE 公尺淡掉。GPU 版（glsl.ts 的 cryAt）照抄
 */
export const RELAY = { V: 0.5, GAP: 5, FADE: 40 } as const
function relayAmp(R: number): number {
  return R > RELAY.GAP && R < KIN_R ? RELAY.V * Math.min(1, (KIN_R - R) / RELAY.FADE) : 0
}

/** (x, y) 在第 n 圈裡面幾成（外面那一圈慢慢變少） */
function lumeIn(L: Lume, x: number, y: number): number {
  const dx = x - L.x
  const dy = y - L.y
  const q = dx * dx + dy * dy
  return q < L.r * L.r ? smoothstep(L.r, L.r * (1 - LUME_EDGE), Math.sqrt(q)) : 0
}

/**
 * 岩石表面 (x, y)（離表面 ds，負的；地形格 ca、cb）發光的路標多亮；負的是育嬰房的黏液（亮度是絕對值，顏色不一樣）。lk：lumeK(dark)
 */
function lumeAt(E: EnvFrame, x: number, y: number, ds: number, ca: number, cb: number, t: number, lk: number): number {
  let w = 0
  let kin = 0
  for (let n = 0; n < E.nLume; n++) {
    const L = E.lumes[n]
    const q = lumeIn(L, x, y)
    if (L.kin! > 0) kin = Math.max(kin, q * L.kin!)
    else w = Math.max(w, q)
  }
  if (ds <= -LUME_SKIN) w = 0
  if (w <= 0 && kin <= 0) return 0
  const h = hashInt(ca, cb, 37) >>> 22
  if (h >= NEST.DOT) return 0
  const pn = vnoise2(x * LUME_K, y * LUME_K, 93)
  const pulse = 0.7 + 0.3 * Math.sin(t * LUME_PULSE + pn * 13)
  let v = 0
  if (w > 0 && h < LUME_DOT) {
    v = LUME_V * lk * w * smoothstep(LUME_PATCH, LUME_PATCH + 0.15, pn) * (1 + ds / LUME_SKIN) * (0.45 + (0.55 * h) / LUME_DOT) * pulse
  }
  if (kin > 0) {
    const p = NEST.PATCH[0] + (NEST.PATCH[1] - NEST.PATCH[0]) * kin
    const g = nestK(t, lk) * (0.4 + 0.6 * kin) * smoothstep(p, p + 0.2, pn) * (1 + ds / NEST.SKIN) * (0.4 + (0.6 * h) / NEST.DOT)
    if (g > v) return -g
  }
  return v
}

/** 育嬰房整條一起呼吸：現在多亮（lk：lumeK(dark)） */
function nestK(t: number, lk: number): number {
  return NEST.V * (NEST_K[0] + NEST_K[1] * lk) * (1 - NEST.BREATH[1] + NEST.BREATH[1] * Math.sin(NEST.BREATH[0] * t))
}

/** 育嬰房的海水 (x, y) 多亮：光暈、岩壁上長出來的觸鬚。ds：離岩壁多遠；nx、ny：最近的岩壁朝哪裡；nk：nestK() */
function kelpAt(E: EnvFrame, x: number, y: number, ds: number, nx: number, ny: number, t: number, nk: number, mps: number): number {
  if (ds >= NEST.HALO) return 0
  let kin = 0
  for (let n = 0; n < E.nLume; n++) if (E.lumes[n].kin! > 0) kin = Math.max(kin, lumeIn(E.lumes[n], x, y) * E.lumes[n].kin!)
  if (kin <= 0) return 0
  const z = 1 - ds / NEST.HALO
  // 洞頂垂下來的（0）、地板長上來的（1）、兩邊牆上的（2）：離根部多遠、是第幾格
  const side = ny < -NEST.FLAT ? 0 : ny > NEST.FLAT ? 1 : 2
  const h = ds / (side === 2 ? Math.abs(nx) : Math.abs(ny))
  const a = (side === 2 ? y + NEST.DROOP * h * h : x) * LUME_K
  const c = Math.floor(a)
  const R = NEST.R + 0.3 * mps
  let v = 0
  for (let i = 0; i < 2; i++) {
    const H = hashInt(c, i, 43 + side + (nx > 0 ? 3 : 0))
    const r1 = ((H >>> 12) & 1023) / 1023
    const ph = ((H >>> 2) & 1023) / 1023
    const len = NEST.LEN[side] * kin * (NEST.SHORT + (1 - NEST.SHORT) * r1 * r1)
    if (h > len + NEST.TIP * R) continue
    const dx = Math.abs((a - c - 0.5 * i - 0.1 - (0.3 * (H >>> 22)) / 1023) / LUME_K - NEST.SWAY * h * Math.sin(0.7 * t + 6.283 * ph + 0.3 * h))
    if (dx > NEST.TIP * R) continue
    if (h < len && dx < 0.03 + 0.5 * mps) v = Math.max(v, NEST.LINE)
    // 光珠：光從根部一顆一顆往尖端流
    const p = h / NEST.STEP + ph
    const b = Math.floor(p)
    const dy = (p - b - 0.5) * NEST.STEP
    const d = (dx * dx + dy * dy) / (R * R)
    if (d < 1 && h < len) v = Math.max(v, (1 - d) * (0.5 + 0.45 * Math.sin(1.9 * t - 1.1 * b + 6.283 * ph)))
    // 尖端那一顆
    const e = (dx * dx + (h - len) * (h - len)) / (NEST.TIP * NEST.TIP * R * R)
    if (e < 1) v = Math.max(v, (1 - e) * (0.95 + 0.15 * Math.sin(1.3 * t + 6.283 * ph)))
  }
  return nk * (NEST.HALO_V * kin * z * z + (0.45 + 0.55 * kin) * v)
}


/**
 * 過載斷電的電波紋（World.emi：0～1）：整個畫面像被電磁波干擾的螢幕。照取樣點畫（畫質、密度跟著變），座標是畫面的比例（0～1，往下）：
 * - EMI_LINES 條橫過畫面的波浪線（emiLineY），一直往下捲、左右抖（越強條數越多、晃得越大）：線至少一個取樣點粗
 * - 一條往下捲的寬亮帶（淡淡的，像螢幕的干擾條）
 * - 雪花：每個取樣點每 1 / EMI_HZ 秒擲一次雜湊，越強越多
 * 線、雪花比原本亮的話換成 MAT.ZAP。Renderer.emi 畫；GPU 版（glsl.ts 的 emiAt）照抄
 */
export const EMI_LINES = 3
export const EMI_HZ = 20

/** 第 k 條波浪線在畫面比例 X 的高度（0～1，往下）。e：電波紋多強（晃得多大） */
function emiLineY(X: number, k: number, t: number, e: number): number {
  const yk = 0.17 + 0.37 * k + t * (0.09 + 0.04 * k)
  return yk - Math.floor(yk) + (0.012 + 0.025 * k) * (0.5 + e) * Math.sin(X * (14 + 9 * k) + t * (6 + 3 * k))
}

/** 畫面四周暗多少：每一格乘上這個（W × H 格） */
function vignette(W: number, H: number): Float32Array {
  const out = new Float32Array(W * H)
  for (let j = 0, q = 0; j < H; j++) {
    const ny = ((j + 0.5) / H) * 2 - 1
    for (let i = 0; i < W; i++, q++) {
      const nx = ((i + 0.5) / W) * 2 - 1
      const r2 = (nx * nx + ny * ny) * 0.5
      const t = Math.max(0, Math.min(1, (r2 - 0.35) / 0.65))
      out[q] = 1 - VIGNETTE * t * t * (3 - 2 * t)
    }
  }
  return out
}

export function viewOf(w: World, W: number, H: number, out: View): View {
  const SW = W * SX
  const SH = H * SY
  const viewW = viewWidth(W, H)
  w.viewW = viewW
  out.mps = viewW / SW
  w.viewH = SH * out.mps
  // 火山噴發的時候畫面晃（關卡；平常 shake 是 0）
  out.x0 = w.cam.x + w.shake.x - (SW / 2) * out.mps
  out.y0 = w.cam.y + w.shake.y + (SH / 2) * out.mps
  return out
}

/** 探照燈這一格往哪裡照：燈頭的位置、光錐中線的角度和方向，光錐裡 BEAM_RAYS 條光線各走多遠碰到岩石（Infinity = 沒碰到） */
export interface Aim {
  lx: number
  ly: number
  a: number
  dx: number
  dy: number
  /** 光錐的半角再多一點（邊緣淡出的範圍） */
  span: number
  readonly hit: Float32Array
}

export function makeAim(): Aim {
  return { lx: 0, ly: 0, a: 0, dx: 1, dy: 0, span: BEAM_HALF + 0.08, hit: new Float32Array(BEAM_RAYS) }
}

const aimTmp = { x: 0, y: 0 }

/** 對準探照燈（燈關著也算，只是不會畫）：CPU、GPU 兩個版本用同一份，光線一樣長 */
export function aimBeam(w: World, out: Aim): Aim {
  const pose = w.pose()
  toWorld(pose, LAMP_U + 0.15, LAMP_V, aimTmp)
  out.lx = aimTmp.x
  out.ly = aimTmp.y
  // 燈朝船頭往下斜：朝左的話整個左右翻過來（俯仰角是逆時針的，所以是 π + 俯仰 − 斜角）
  const tilt = BEAM_TILT + 0.035 * Math.sin(w.t * 0.4)
  out.a = pose.k < 0 ? Math.PI + pose.pitch - tilt : pose.pitch + tilt
  out.dx = Math.cos(out.a)
  out.dy = Math.sin(out.a)
  // 光被岩石擋住：光錐裡每個方向走到岩石為止
  const span = out.span
  for (let k = 0; k < BEAM_RAYS; k++) {
    const off = -span + (2 * span * k) / (BEAM_RAYS - 1)
    out.hit[k] = w.terrain.march(out.lx, out.ly, Math.cos(out.a + off), Math.sin(out.a + off), BEAM_RANGE + 3)
  }
  return out
}

/** 光錐蓋到哪幾格（第 i0～i1 欄、j0～j1 列；照燈的位置和最遠那一圈弧的外框），寫到 out */
function beamBox(aim: Aim, v: View, W: number, H: number, out: Float64Array): void {
  const { lx, ly, a, span } = aim
  let bx0 = lx
  let bx1 = lx
  let by0 = ly
  let by1 = ly
  for (let k = 0; k <= 8; k++) {
    const ang = a - span + (span * k) / 4
    const ex = lx + BEAM_RANGE * Math.cos(ang)
    const ey = ly + BEAM_RANGE * Math.sin(ang)
    bx0 = Math.min(bx0, ex)
    bx1 = Math.max(bx1, ex)
    by0 = Math.min(by0, ey)
    by1 = Math.max(by1, ey)
  }
  const { mps } = v
  out[0] = Math.max(0, Math.floor((bx0 - v.x0) / (SX * mps)))
  out[1] = Math.min(W - 1, Math.ceil((bx1 - v.x0) / (SX * mps)))
  out[2] = Math.max(0, Math.floor((v.y0 - by1) / (SY * mps)))
  out[3] = Math.min(H - 1, Math.ceil((v.y0 - by0) / (SY * mps)))
}

export class Renderer {
  field: Field = makeField(1, 1)
  /** 玩的時候打開：解夢背後的火省著算（level/dreamskin.ts），轉盤才跟得上。比對、量時間、終端機的圖都要算完整的，所以平常是關的 */
  lean = false
  /** 試作的怪物：造型預覽（?beast）。只有 CPU 版畫得出來 */
  show: { draw(f: Field, x0: number, y0: number, mps: number, beam: Float32Array, w: World): void } | null = null
  /** 千眼（level/eyeskin.ts） */
  private readonly eyes = new EyeSkin()
  private readonly yiwen = new YiwenSkin()
  private readonly lord = new LordSkin()
  private readonly dream = new DreamSkin()
  private readonly curse = new CurseSkin()
  /** 探照燈每一格的光：照在海水裡的東西（海雪、魚、氣泡）、照在岩石上（照得進去一點）、水裡看得到的光柱 */
  private beam = new Float32Array(1)
  private beamRock = new Float32Array(1)
  private haze = new Float32Array(1)
  /** 海中斷崖：每一欄的下緣、上緣（畫面變寬才重配） */
  private cliffB = new Float64Array(1)
  private cliffT = new Float64Array(1)
  private readonly aim = makeAim()
  /** beamBox、subBounds 的結果 */
  private readonly box = new Float64Array(4)
  /** 燈頭在哪裡（岩石哪一面朝著燈要用） */
  private lampX = 0
  private lampY = 0
  /** 畫面左上角的世界座標、一個取樣點幾公尺 */
  x0 = 0
  y0 = 0
  mps = 1
  private readonly view: View = { x0: 0, y0: 0, mps: 1 }
  private readonly sprite = new SubSprite()
  private readonly prof = new Float32Array(PROF_MAX)
  // 關卡的環境：這一格的狀態、每一格的霧
  readonly env = new EnvFrame()
  private envM = new Float32Array(1)
  private envA = new Float32Array(1)
  private envV = new Float32Array(1)
  private envMat = new Uint8Array(1)
  private envShaft = new Float32Array(1)
  /** 前景的冰牆：每一格離前層、後層的洞緣幾公尺 */
  private wallF = new Float32Array(1)
  private wallB = new Float32Array(1)
  /** 每一格從火山口散開來的黑煙蓋滿多少、在盆地上面的豎井裡多濃（跟霧一起算：雜訊、水域的權重共用） */
  private envSpread = new Float32Array(1)
  private envChim = new Float32Array(1)
  /** 四周的暗（vignette；畫面大小變了才重算） */
  private vig: Float32Array = new Float32Array(1)
  // overlay 一列格子用的：碎屑碰不碰得到、碎屑的狀況、聲納看得到的東西
  private cellFloe = new Uint8Array(1)
  private floeRow = new FloeCells(1)
  private acRow = new Uint8Array(1)
  /** 過載斷電的電波紋：每一欄每條波浪線的高度（emi 用；欄數變了才重配） */
  private emiY = new Float64Array(1)
  private readonly ec: EnvCell = { m: 0, v: 0, mat: 0, shaft: 0, a: 0 }
  private readonly spot: Spot = { v: 0, mat: 0 }
  private readonly lava: Lava = { g: 0, l: 0 }
  private readonly fh: FloeHit = { a: 0, v: 0 }
  private readonly sc = newSmokeCell()
  private readonly ember: Ember = { x: 0, y: 0, v: 0 }
  private readonly rock = newRock()
  private readonly rockHit: RockHit = { v: 0, m: 0 }
  private readonly puff: Puff = { x: 0, y: 0, v: 0, m: 0, big: false }

  /** densK：密度設定（1～2.5），海雪的數量跟著多一點 */
  render(w: World, W: number, H: number, densK = 1): Field {
    if (W !== this.field.W || H !== this.field.H) {
      this.field = makeField(W, H)
      this.beam = new Float32Array(W * H)
      this.beamRock = new Float32Array(W * H)
      this.haze = new Float32Array(W * H)
      this.envM = new Float32Array(W * H)
      this.envA = new Float32Array(W * H)
      this.envV = new Float32Array(W * H)
      this.envMat = new Uint8Array(W * H)
      this.envShaft = new Float32Array(W * H)
      this.wallF = new Float32Array(W * H)
      this.wallB = new Float32Array(W * H)
      this.envSpread = new Float32Array(W * H)
      this.envChim = new Float32Array(W * H)
      this.vig = vignette(W, H)
      this.cellFloe = new Uint8Array(W)
      this.floeRow = new FloeCells(W)
      this.acRow = new Uint8Array(W * SX)
    }
    const f = this.field
    const v = viewOf(w, W, H, this.view)
    f.mps = v.mps
    this.mps = v.mps
    this.x0 = v.x0
    this.y0 = v.y0
    const E = envOf(w, v, W, H, this.env)
    this.lapT = performance.now()
    const D = dreamOf(w, f.SW, H * SY, this.dream.frame)
    f.glyph.fill(0)
    f.solid.fill(0)
    f.sr.fill(0)
    // 先整片當成全黑的海水（整片填很快），之後只寫有東西的取樣點
    f.sv.fill(0)
    f.sm.fill(MAT.WATER)
    f.so.fill(OBJ.WATER)
    if (D.dark) {
      // 解夢：外面的世界全黑了，只剩船、氣泡、抓船的觸手，牠的眼睛在後面
      f.alt?.fill(0)
      this.lightBeam(w)
      this.sub(w)
      this.dream.draw(f, this.lean)
      this.bubbles(w)
      this.lord.draw(f, w, this.x0, this.y0, this.mps, this.beam, true)
      if (w.emi > 0) this.emi(w.emi, w.t)
      resolve(f)
      this.lap(5)
      return f
    }
    this.lightBeam(w)
    if (E.on) this.envCells()
    curseOf(w, this.x0, this.curse.u)
    this.lap(0)
    this.base(w)
    this.lap(1)
    for (const p of w.pings) this.ring(w, p)
    const kid = w.level?.lord?.gem
    if (kid) this.kinRing(kid.cx, kid.cy, cryR(w.t - kid.cryT), cryAmp(kid, w.t), CRY.SECOND)
    for (const p of w.pings) if (p.kin) this.kinRing(p.ox, p.oy, p.radius(w.t) - RELAY.GAP, relayAmp(p.radius(w.t)), 0)
    this.curse.draw(f, w, this.y0, this.mps)
    if (E.on) this.hazards()
    if (E.nCliff > 0) this.cliffs(w)
    this.lap(2)
    const snowK = 0.8 + 0.3 * densK
    this.snow(w, 0, snowK)
    this.snow(w, 1, snowK)
    this.blips(w)
    this.fish(w)
    if (E.on) this.embers()
    this.show?.draw(f, this.x0, this.y0, this.mps, this.beam, w)
    this.lap(3)
    this.sub(w)
    this.lap(4)
    this.bubbles(w)
    if (E.frosty) this.frost(snowK)
    this.snow(w, 2, snowK)
    // 千眼、井主、異文：蓋住所有的小東西（魚、氣泡、前面的海雪），船、岩石在牠前面
    if (!this.show) {
      const { x0, y0, mps, beam } = this
      const wiped = this.eyes.draw(f, w, x0, y0, mps, beam)
      this.lord.draw(f, w, x0, y0, mps, beam)
      this.eyes.front(w)
      this.eyes.dots()
      this.yiwen.draw(f, w, x0, y0, mps, beam, wiped)
    }
    if (E.smoky) this.smoke()
    if (E.on) this.overlay()
    if (E.walled) this.wall()
    if (D.on) this.dream.draw(f, this.lean)
    const em = w.emi
    if (em > 0) this.emi(em, w.t)
    resolve(f)
    this.lap(5)
    return f
  }

  /** 每個步驟花多久（毫秒，平滑過；除錯用）：光、底（海水岩石）、波前、海雪和魚、潛水艇、最後 */
  readonly times = new Float32Array(6)
  private lapT = 0

  /** 第 k 步做完了：記下從上一步到現在花多久 */
  private lap(k: number): void {
    const t = performance.now()
    this.times[k] = this.times[k] * 0.9 + (t - this.lapT) * 0.1
    this.lapT = t
  }

  static readonly TIME_NAMES = ['光', '底', '波前', '雪魚', '船', '收尾']

  /** 世界座標 → 取樣點（超出畫面回傳 -1） */
  private sampleOf(x: number, y: number): number {
    const i = Math.floor((x - this.x0) / this.mps)
    const j = Math.floor((this.y0 - y) / this.mps)
    const f = this.field
    if (i < 0 || j < 0 || i >= f.SW || j >= f.H * SY) return -1
    return j * f.SW + i
  }

  /** 取樣點 → 第幾格 */
  private cellOf(idx: number): number {
    const f = this.field
    const i = idx % f.SW
    const j = (idx - i) / f.SW
    return (j >> 2) * f.W + (i >> 1)
  }

  // ── 1. 探照燈 ───────────────────────────────────────────────────
  private lightBeam(w: World): void {
    const { field: f, beam, beamRock, haze } = this
    beam.fill(0)
    beamRock.fill(0)
    haze.fill(0)
    if (!w.lamp) return
    const aim = aimBeam(w, this.aim)
    const { lx, ly, dx, dy, span } = aim
    this.lampX = lx
    this.lampY = ly
    const { W, H } = f
    const mps = this.mps
    const t = w.t
    // 只看光錐的範圍（燈的位置 + 最遠的那一圈弧）
    const { box } = this
    beamBox(aim, this.view, W, H, box)
    const i0 = box[0]
    const i1 = box[1]
    const j0 = box[2]
    const j1 = box[3]
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 - (j * SY + SY / 2) * mps
      for (let i = i0; i <= i1; i++) {
        const q = j * W + i
        const x = this.x0 + (i * SX + SX / 2) * mps
        const ex = x - lx
        const ey = y - ly
        const along = ex * dx + ey * dy
        if (along <= 0) continue
        const r = Math.hypot(ex, ey)
        if (r > BEAM_RANGE) continue
        const off = Math.atan2(ex * dy - ey * dx, along)
        const ao = Math.abs(off)
        if (ao > span) continue
        const hit = aim.hit[Math.round(((off + span) / (2 * span)) * (BEAM_RAYS - 1))]
        // 被岩石擋住：海水裡的東西（光柱、海雪、魚）在岩石後面就沒有光了；岩石本身照得進去一點（見 BEAM_PEN）
        let occW = 1
        let occR = 1
        if (r > hit) {
          const dr = r - hit
          if (dr > BEAM_PEN) continue
          occR = Math.exp(-dr / BEAM_PEN_E)
          occW = dr < 0.6 ? 1 - dr / 0.6 : 0
        }
        const ang = smoothstep(BEAM_HALF + 0.06, BEAM_HALF - 0.1, ao) * (1 - 0.3 * (ao / BEAM_HALF) ** 2)
        // 越遠越暗，但比平方反比平緩很多（遊戲要看得到前面的路）：一半的距離還有四成多（以前不到兩成），最後一段才淡掉
        const fr = 1 - r / BEAM_RANGE
        const fall = (Math.sqrt(fr) * Math.sqrt(Math.sqrt(fr))) / (1 + 0.008 * r)
        // 一道一道的光束（水裡的顆粒反光），順著光的方向拉長、慢慢飄：照到的東西亮度跟著一點點起伏，
        // 水裡看得到的光（haze）起伏大很多
        const streak = vnoise2(off * 15 + t * 0.08, r * 0.06 - t * 0.03, 23)
        const base = BEAM_I * ang * fall
        const lit = base * (0.8 + 0.25 * streak)
        beam[q] = lit * occW
        beamRock[q] = lit * occR
        haze[q] = base * occW * (0.1 + 0.9 * streak * streak * streak)
      }
    }
  }

  /**
   * terrain.sdf(x, y) 拆成一欄、一列各算一次：每一欄取樣點在第幾塊（colK）、塊裡第幾格（colA）、離那一格多少（colT）、
   * 最近的是第幾格（colN，照 x 所在的那一塊）；一列格子的 4 排取樣點在第幾排的塊（rowJ）、塊裡第幾列（rowB：已經乘 STRIDE）、
   * 離多少（rowT）、最近的是第幾排的塊（rowNJ）、整個世界的第幾列（rowN）
   */
  private colK = new Int32Array(0)
  private colA = new Int32Array(0)
  private colN = new Int32Array(0)
  private colT = new Float64Array(0)
  private readonly rowJ = new Int32Array(SY)
  private readonly rowB = new Int32Array(SY)
  private readonly rowT = new Float64Array(SY)
  private readonly rowNJ = new Int32Array(SY)
  private readonly rowN = new Int32Array(SY)
  // 岩石、電漿的紋路：每一種雜訊一份快取（相鄰的取樣點大多在同一個雜訊格子裡，四個角的雜湊不用重算；結果跟 vnoise2 一樣）
  private readonly zPl1 = new VNoise()
  private readonly zPl2 = new VNoise()
  private readonly zIced = new VNoise()
  private readonly zLayer = new VNoise()
  private readonly zTex = new VNoise()
  private readonly zVein = new VNoise()

  private sdfCols(SW: number): void {
    if (this.colK.length !== SW) {
      this.colK = new Int32Array(SW)
      this.colA = new Int32Array(SW)
      this.colN = new Int32Array(SW)
      this.colT = new Float64Array(SW)
    }
    for (let c = 0; c < SW; c++) {
      const x = this.x0 + (c + 0.5) * this.mps
      let k = Math.floor(x / CHUNK_M)
      this.colN[c] = Math.min(CHUNK - 1, Math.floor((x - k * CHUNK_M) / TEX))
      let fx = (x - k * CHUNK_M) / TEX - 0.5
      if (fx < 0) {
        k--
        fx += CHUNK
      }
      const a = Math.min(CHUNK - 1, Math.floor(fx))
      this.colK[c] = k
      this.colA[c] = a
      this.colT[c] = fx - a
    }
  }

  /** 第 j 列格子的每一排取樣點一樣 */
  private sdfRows(j: number): void {
    const { rowJ, rowB, rowT, rowNJ, rowN } = this
    for (let sy = 0; sy < SY; sy++) {
      const y = this.y0 - (j * SY + sy + 0.5) * this.mps
      const fy = (y - Y0) / TEX - 0.5
      const g = Math.floor(fy)
      const gj = Math.floor(g / CHUNK_H)
      rowJ[sy] = gj
      rowB[sy] = (g - gj * CHUNK_H) * STRIDE
      rowT[sy] = fy - g
      const n = Math.floor((y - Y0) / TEX)
      rowNJ[sy] = Math.floor(n / CHUNK_H)
      rowN[sy] = n
    }
  }

  // ── 2. 海水、岩石 ────────────────────────────────────────────────
  private base(w: World): void {
    const { field: f, beamRock, haze, lampX, lampY, env: E, lava } = this
    const { W, H, SW, sv, sm, so } = f
    const { terrain } = w
    const mps = this.mps
    const t = w.t
    const hd = Math.sqrt(5) * mps // 格子中心到角落
    const cw = SX * mps // 一格多寬
    // 帶電的礦石：船在哪裡（越近越亮）、這一格的火花擲第幾次、礦脈多寬
    const sp = w.pose()
    const spc = Math.cos(sp.pitch)
    const sps = Math.sin(sp.pitch)
    const sparkStep = Math.floor(t * CHG_HZ)
    const veinW = CHG_LINE + 0.25 * mps
    // 電漿：畫面附近沒有帶電的礦石的話不用查（plR < 0：海水的 ds 一定比它大）；有的話岩壁外面 PL_R 公尺以內的海水也要一點一點算
    const plR = chargeNear(w, this.x0, w.viewW) ? PL_R : -1
    const plW = PL_LINE + PL_FAT * mps
    const plA = t * PL_DRIFT
    // 育嬰房的光暈散到離岩壁幾公尺的地方
    const glowR = Math.max(plR, E.nest ? NEST.HALO : -1)
    const clr = hd + 0.05 + Math.max(0, glowR)
    // 查每個取樣點離岩壁多遠（terrain.sdf）：第幾塊、第幾格，同一欄、同一列都一樣，先算好（平常一格畫面要查幾十萬次）
    this.sdfCols(SW)
    const { colK, colA, colN, colT, rowJ, rowB, rowT, rowNJ, rowN, zPl1, zPl2, zIced, zLayer, zTex, zVein } = this
    let sk = NaN
    let sj = NaN
    let sc: ReturnType<typeof terrain.chunk> | null = null
    // 發光的路標：畫面附近有才算；眼睛適應黑暗了多少
    const hasLume = E.nLume > 0
    const lk = lumeK(E.dark)
    const nk = nestK(t, lk)
    const RL = E.icy ? relief() : null // 冰的切面
    // 夢沒有醒：假的地形剛燒掉，真的岩壁自己亮一下（level/curse.ts）
    const bare = ECHO_GAIN * this.curse.u[10]
    const bareAge = this.curse.u[11] > 0 ? 0 : 1
    // 結冰的岩石：外面那圈霜、冰和岩石交界的暗線多寬（取樣點很大的話霜至少一點寬、暗線不畫）
    const rimW = Math.max(ICED.RIM, 0.9 * mps)
    const seamW = mps < ICED.SEAM ? ICED.SEAM : 0
    let ck = NaN
    let cj = NaN
    let ch: ReturnType<typeof terrain.chunk> | null = null
    let echo = false // 這一塊有回波記憶
    for (let j = 0; j < H; j++) {
      const yc = this.y0 - (j * SY + SY / 2) * mps
      // 整格都是海水的格子（有電漿的話還要離岩壁 PL_R 以上）：離岩壁 d 公尺的話，往右 0.8 d 公尺以內一定也是，直接跳過（不用每格查距離）
      let clearTo = -1
      this.sdfRows(j)
      for (let i = 0; i < W; i++) {
        const q = j * W + i
        const s0 = j * SY * SW + i * SX
        let d = Infinity
        if (i > clearTo) {
          const xc = this.x0 + (i * SX + SX / 2) * mps
          d = terrain.sdf(xc, yc)
          if (d > clr) clearTo = i + Math.floor((0.8 * d - clr) / cw)
        }
        const wv = haze[q] * HAZE
        const wm = wv > 0 ? MAT.BEAM : MAT.WATER
        if (i <= clearTo) {
          // 整格都是海水（預設就是全黑的海水，探照燈照到才要寫）
          if (wv > 0) {
            for (let sy = 0; sy < SY; sy++) {
              const k = s0 + sy * SW
              sv[k] = sv[k + 1] = wv
              sm[k] = sm[k + 1] = wm
            }
          }
          continue
        }
        const rq = beamRock[q]
        if (d < -(SKIN_FADE + hd) && rq < 0.004) {
          // 整格都在岩石深處，沒有回波、沒有光
          for (let sy = 0; sy < SY; sy++) {
            const k = s0 + sy * SW
            sm[k] = sm[k + 1] = MAT.ROCK
            so[k] = so[k + 1] = OBJ.ROCK
          }
          continue
        }
        for (let sy = 0; sy < SY; sy++) {
          const y = this.y0 - (j * SY + sy + 0.5) * mps
          for (let sx = 0; sx < SX; sx++) {
            const k = s0 + sy * SW + sx
            const c = i * SX + sx
            const x = this.x0 + (c + 0.5) * mps
            // 跟 terrain.sdf(x, y) 一模一樣
            if (colK[c] !== sk || rowJ[sy] !== sj || sc === null) sc = terrain.chunk((sk = colK[c]), (sj = rowJ[sy]))
            const s = sc.sdf
            const n = rowB[sy] + colA[c]
            const tx = colT[c]
            const top = s[n] + (s[n + 1] - s[n]) * tx
            const bot = s[n + STRIDE] + (s[n + STRIDE + 1] - s[n + STRIDE]) * tx
            const ds = top + (bot - top) * rowT[sy]
            if (ds >= 0) {
              sv[k] = wv
              sm[k] = wm
              if (ds >= glowR) continue
            }
            // 岩石的種類、回波記憶（最近的一格）在哪一塊
            const kk = Math.floor(x / CHUNK_M)
            const jj = rowNJ[sy]
            if (kk !== ck || jj !== cj) {
              ck = kk
              cj = jj
              ch = terrain.has(kk, jj) ? terrain.chunk(kk, jj) : null
              echo = ch !== null && ch.echoA.length > 0
            }
            if (ds >= 0) {
              // 海水：岩壁外面那圈光（育嬰房、帶電的礦石）
              if (!ch) continue
              const o = (rowN[sy] - jj * CHUNK_H) * STRIDE + colN[c]
              if (E.nest) {
                const g = kelpAt(E, x, y, ds, ch.nx[o], ch.ny[o], t, nk, mps)
                if (g > 0.01) {
                  sv[k] = wv + g
                  if (g > wv * 0.6) sm[k] = MAT.BEAST_GLOW
                  continue
                }
              }
              // 電漿（帶電的礦石外面 PL_R 公尺以內的海水，這一格的岩石種類也是帶電的）
              if (ds >= plR || ch.mat[o] !== TMAT.CHARGE) continue
              const z = 1 - ds / PL_R
              const n1 = zPl1.at(x * PL_K + plA, y * PL_K, 73)
              const n2 = zPl2.at(x * PL_K, y * PL_K - plA, 79)
              const dv = Math.abs(n1 + n2 - 1)
              const fl = 0.6 + 0.4 * Math.sin(t * PL_FLICK + n1 * 11)
              const near = chgNear(x - sp.x, y - sp.y, spc, sps)
              const pv = ((dv < plW ? PL_V * (1 - dv / plW) : 0) * z + PL_BASE * z * z * z) * fl * (1 + CHG_NEAR_K * near)
              if (pv > 0.03) {
                sv[k] = wv + pv
                if (pv > wv * 0.6) sm[k] = pv > PL_HOT ? MAT.ZAP : MAT.PLASMA
              }
              continue
            }
            let ev = 0
            let age = 1e9
            let face = 0.6 // 地形塊還沒算好、沒有法向量的時候
            let ice = false
            let ore = false
            let glint = false
            let chg = false
            let iced = false
            // 帶電礦石的火花照地形格擲（跟金屬顆粒一樣）：這一格的 x、y（地形格）
            let ca = 0
            let cb = 0
            lava.g = lava.l = 0
            let crate = 0 // 打撈箱的燈照到的（env.ts 的 crateLit）
            if (ch) {
              const a = colN[c]
              const b = rowN[sy] // 第幾個地形格（整個世界算，擲雜湊用）
              const bl = b - jj * CHUNK_H // 這一塊的第幾列
              const e = bl * CHUNK + a
              const o = bl * STRIDE + a
              const tm = ch.mat[o]
              ice = tm === TMAT.ICE
              ore = tm === TMAT.ORE
              chg = tm === TMAT.CHARGE
              iced = tm === TMAT.ICED
              ca = a + kk * CHUNK
              cb = b
              if (ore || iced) glint = hashInt(a + kk * CHUNK, b, 31) >>> 24 < (ore ? ORE_GLINT : ICED.GLINT)
              // 火山口的熔岩、被照紅的岩壁（只在表面：跟回波一樣 SKIN_FADE 以內）
              if (E.nVolc > 0 && ds > -SKIN_FADE) lavaAt(E, x, y, ds, ch.nx[o], ch.ny[o], lava)
              if (E.nCrate > 0 && ds > -CRATE_SKIN) crate = crateLit(E, x, y, ds, ch.nx[o], ch.ny[o], ca, cb)
              const A = echo ? ch.echoA[e] : 0
              if (A > 0) {
                // 礦石的回波消散得非常快：照 ORE_FADE 倍的時間褪（剛打到那一下的亮綠色也短很多）
                age = (t - ch.echoT[e]) * (ore ? ORE_FADE : 1)
                // 顆粒：每個地形格（25 公分）一個亂數，像聲納影像的斑點
                // 越往岩石裡越暗（表面最亮，SKIN_FADE 公尺深就沒了）
                if (age >= 0) {
                  const z = 1 + ds / SKIN_FADE
                  if (z > 0) ev = ECHO_GAIN * A * echoDecayFast(age) * z * z * (0.4 + 0.9 * (hashInt(a + kk * CHUNK, b, 29) >>> 22) / 1023)
                }
              }
              if (bare > 0 && ds > -SKIN_FADE) {
                const z = 1 + ds / SKIN_FADE
                const g = bare * z * z * (0.4 + 0.9 * (hashInt(a + kk * CHUNK, b, 29) >>> 22) / 1023)
                if (g > ev) {
                  ev = g
                  age = bareAge
                }
              }
              if (rq > 0.004) {
                // 這一面朝著燈多少（往外的法向量跟「往燈的方向」的夾角）：朝著燈的亮、斜斜照到的暗，看得出凹凸
                const ex = x - lampX
                const ey = y - lampY
                face = Math.max(0, -(ch.nx[o] * ex + ch.ny[o] * ey) / (Math.sqrt(ex * ex + ey * ey) || 1))
              }
            }
            // 探照燈照到的岩石：紋路、岩層、朝著燈的那一面比較亮；照進表面一點，越深越暗
            let lit = 0
            let layer = false
            // 冰自己透出來的藍光（只有表面）；冰一片一片平的切面多亮（level/ice.ts）
            let ig = 0
            let fc = 0
            if (ice && RL && (rq > 0.004 || ds > -ICE_SKIN)) {
              fc = RL[4 * ((Math.floor(y / (ICE_Q * ICE_TALL)) & RELIEF_M) * RELIEF_N + (Math.floor(x / ICE_Q) & RELIEF_M)) + 3] / 255
              if (ds > -ICE_SKIN) ig = ICE_GLOW * (0.2 + 0.8 * fc) * (1 + ds / ICE_SKIN)
            }
            // 結冰的岩石（level/ice.ts 的 ICED）：這一點在外面那層冰裡多深（正的在冰裡，負的是露出來的岩石）、是不是亮的那一面
            let crust = -1
            let white = false
            if (iced && (rq > 0.004 || (RL && ds > -ICE_SKIN))) {
              fc = RL ? RL[4 * ((Math.floor((ICED.FINE * y) / ICE_Q) & RELIEF_M) * RELIEF_N + (Math.floor((ICED.FINE * x) / ICE_Q) & RELIEF_M)) + 3] / 255 : 0.5
              crust = ds + ICED.T * (zIced.at(x * CHG_VEIN, y * CHG_VEIN, ICED.SEED) - ICED.BARE) + ICED.PLATE * (fc - 0.5)
              if (crust > 0 && ds > -ICE_SKIN) ig = ICED.GLOW * ICE_GLOW * (0.2 + 0.8 * fc) * (1 + ds / ICE_SKIN)
            }
            if (rq > 0.004) {
              if (ice) {
                // 冰：一片一片的切面，光照得進去比較深
                lit = rq * ROCK_LIT * (0.4 + 0.6 * face) * (0.3 + fc) * Math.exp(ds / ICE_DEPTH)
              } else if (crust > 0) {
                // 包在岩石外面的冰：最外面一圈霜、一片一片的切面、跟岩石交界的暗線
                const rim = ds > -rimW
                glint = glint && face > 0.4
                white = rim || glint || fc > ICED.DARK
                lit = rq * ROCK_LIT * (0.4 + 0.6 * face) * Math.exp(ds / ICED.DEPTH) *
                  (glint ? ICED.GLINT_V : rim ? ICED.RIM_V : (ICED.F0 + ICED.F1 * fc) * (crust < seamW ? ICED.SEAM_V : 1))
              } else {
                // 岩層：一層一層、微微起伏的帶子，顏色偏鏽紅（只有探照燈看得到，聲納只看得到形狀）
                const lv = y * 0.4 + 2.5 * zLayer.at(x * 0.035, y * 0.03, 57)
                layer = lv - Math.floor(lv) < 0.3
                const tex = zTex.at(x * 1.1, y * 1.1, 41)
                lit = rq * ROCK_LIT * (0.4 + 0.6 * face) * (0.5 + 0.65 * tex) * Math.exp(ds / BEAM_DEPTH)
                // 礦石：暗一點的金屬色（沒有岩層）；金屬顆粒朝著燈的那一面特別亮，燈掃過去的時候一閃一閃
                if (ore) {
                  glint = glint && face > 0.4
                  lit *= glint ? 0.9 + 1.4 * face * face : 0.8
                }
                // 帶電的礦石：探照燈下是暗一點的岩石（礦脈自己的光比較搶眼），沒有岩層
                else if (chg) {
                  lit *= 0.75
                  layer = false
                }
                // 冰沒蓋到的岩石：暗一點，岩層的縫裡結了一條一條的冰
                else if (iced) {
                  layer = lv - Math.floor(lv) < ICED.VEIN
                  lit *= layer ? ICED.VEIN_V : ICED.ROCK_V
                }
                else if (layer) lit *= 1.12
              }
            }
            lit += crate
            // 帶電的礦石自己發的光（表面 CHG_SKIN 以內）：礦脈、呼吸、船靠近更亮、火花
            let cg = 0
            let spark = false
            if (chg && ds > -CHG_SKIN) {
              const z = 1 + ds / CHG_SKIN
              const vn = zVein.at(x * CHG_VEIN, y * CHG_VEIN, 71)
              const dv = Math.abs(vn - 0.5)
              const near = chgNear(x - sp.x, y - sp.y, spc, sps)
              const pulse = 0.65 + 0.35 * Math.sin(t * CHG_PULSE + vn * 12)
              cg = ((dv < veinW ? CHG_V * (1 - dv / veinW) : 0) + CHG_BASE) * pulse * (1 + CHG_NEAR_K * near) * z * z
              if (hashInt(ca, cb, sparkStep + 7919) >>> 22 < CHG_SPARK * (1 + 4 * near)) {
                spark = true
                cg = Math.max(cg, 0.95 * z)
              }
            }
            // 發光的路標（關燈、眼睛適應黑暗才看得清楚）
            const lw = hasLume && ch && ds > -NEST.SKIN ? lumeAt(E, x, y, ds, ca, cb, t, lk) : 0
            const lg = Math.abs(lw)
            sv[k] = ev + lit + lava.g + lava.l + cg + lg + ig
            // 顏色：探照燈照到的是岩石本來的顏色（光有回波的一半亮就算照到），只有聲納看到的才是綠色；
            // 熔岩、被熔岩照紅的比較亮的話用熔岩的顏色；帶電礦石的光（火花）、發光的路標比回波、照到的岩石亮的話用它的顏色
            if (lava.g > 0.05 && lava.g >= lava.l && lava.g > ev && lava.g > lit) sm[k] = MAT.LAVA
            else if (lava.l > 0.04 && lava.l > ev && lava.l > lit) sm[k] = MAT.LAVA_LIT
            else if (cg > 0.04 && (spark || (cg > ev && cg > lit * 0.6))) sm[k] = spark ? MAT.ZAP : MAT.CHARGE
            else if (lg > 0.03 && lg > ev && lg > lit * 0.6) sm[k] = lw < 0 ? MAT.BEAST_GLOW : MAT.LUME
            else if (ig > 0.02 && ig > ev && ig > lit) sm[k] = MAT.ICE_FG
            else {
              sm[k] = lit * 2 >= ev
                ? ice ? MAT.ICE : iced ? (crust > 0 ? (white ? MAT.ICE : MAT.ICE_FG) : layer ? MAT.ICE : MAT.ROCK_ICED)
                  : ore ? (glint ? MAT.ORE_GLINT : MAT.ORE) : layer ? MAT.ROCK_LAYER : MAT.ROCK
                : age < 0.35 ? MAT.ECHO_HOT : MAT.ECHO
            }
            so[k] = OBJ.ROCK
          }
        }
      }
    }
  }

  // ── 3. 聲納的波前 ───────────────────────────────────────────────
  private ring(w: World, p: Ping): void {
    const f = this.field
    const { SW, sv, sm, so, sr } = f
    const SH = f.H * SY
    const mps = this.mps
    const R = p.radius(w.t)
    const A = ringAmp(R)
    if (A < 0.005 || R <= 0) return
    const wf = Math.max(0.2, 1.1 * mps) // 波前的厚度：大約一個取樣點（密度高的時候波前跟著變細）
    const rin = Math.max(0, R - RING_TAIL)
    const rout = R + 3 * wf
    // 剖面先算成一張表（每個取樣點查表，不用每個都算 exp）：u 從 -RING_TAIL 到 3 wf，每 mps / 4 一格
    const du = mps / 4
    const nP = Math.min(PROF_MAX, Math.ceil((RING_TAIL + 3 * wf) / du) + 2)
    const prof = this.prof
    for (let k = 0; k < nP; k++) prof[k] = A * ringProfile(-RING_TAIL + k * du, wf)
    const inv = 1 / du
    const rin2 = rin * rin
    const rout2 = rout * rout
    const bit = 1 << (p.id & 7)
    const { ox, oy } = p
    const j0 = Math.max(0, Math.floor((this.y0 - (oy + rout)) / mps))
    const j1 = Math.min(SH - 1, Math.ceil((this.y0 - (oy - rout)) / mps))
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 - (j + 0.5) * mps
      const dy = y - oy
      const dy2 = dy * dy
      if (dy2 >= rout2) continue
      const xo = Math.sqrt(rout2 - dy2)
      const xi = dy2 < rin2 ? Math.sqrt(rin2 - dy2) : 0
      const cx = (ox - this.x0) / mps - 0.5 // 圓心在第幾個取樣點（小數）
      const aL = Math.max(0, Math.ceil(cx - xo / mps))
      const bL = Math.min(SW - 1, Math.floor(cx - xi / mps))
      let aR = Math.max(0, Math.ceil(cx + xi / mps))
      const bR = Math.min(SW - 1, Math.floor(cx + xo / mps))
      if (aR <= bL) aR = bL + 1
      for (let side = 0; side < 2; side++) {
        const ia = side === 0 ? aL : aR
        const ib = side === 0 ? bL : bR
        for (let i = ia; i <= ib; i++) {
          const k = j * SW + i
          const dx = this.x0 + (i + 0.5) * mps - ox
          const r = Math.sqrt(dx * dx + dy2)
          if (r < R) sr[k] |= bit
          if (so[k] !== OBJ.WATER) continue
          const u = r - R
          const pk = ((u + RING_TAIL) * inv + 0.5) | 0
          if (pk < 0 || pk >= nP) continue
          let fv = prof[pk]
          if (fv < 0.004) continue
          fv *= p.shade(dx, dy, r)
          const before = sv[k]
          sv[k] = before + fv
          if (fv > 0.05 && fv > before * 0.6) sm[k] = u > -0.8 - wf ? MAT.RING : MAT.WAKE
        }
      }
    }
  }

  /** 千眼的小孩的聲音，海水、岩石都畫：撞到岩壁叫的（CRY，兩圈）、幫忙傳出去的聲納（RELAY，一圈）。ox, oy 圓心、R 傳到幾公尺、A 多亮、two 後面那圈剩幾成 */
  private kinRing(ox: number, oy: number, R: number, A: number, two: number): void {
    if (A < 0.005) return
    const f = this.field
    const { SW, sv, sm, so } = f
    const SH = f.H * SY
    const mps = this.mps
    const wf = Math.max(0.2, 1.1 * mps)
    const rin = Math.max(0, R - CRY.GAP - 3 * wf)
    const rout = R + 3 * wf
    const j0 = Math.max(0, Math.floor((this.y0 - (oy + rout)) / mps))
    const j1 = Math.min(SH - 1, Math.ceil((this.y0 - (oy - rout)) / mps))
    for (let j = j0; j <= j1; j++) {
      const dy = this.y0 - (j + 0.5) * mps - oy
      const dy2 = dy * dy
      if (dy2 >= rout * rout) continue
      const xo = Math.sqrt(rout * rout - dy2)
      const xi = dy2 < rin * rin ? Math.sqrt(rin * rin - dy2) : 0
      const cx = (ox - this.x0) / mps - 0.5
      const i1 = Math.min(SW - 1, Math.floor(cx + xo / mps))
      for (let i = Math.max(0, Math.ceil(cx - xo / mps)); i <= i1; i++) {
        const dx = this.x0 + (i + 0.5) * mps - ox
        // 圈的裡面整段跳過去
        if (dx < 0 && dx > -xi) {
          i = Math.max(i, Math.floor(cx + xi / mps) - 1)
          continue
        }
        const k = j * SW + i
        const rock = so[k] === OBJ.ROCK
        if (!rock && so[k] !== OBJ.WATER) continue
        const u = (Math.sqrt(dx * dx + dy2) - R) / wf
        const q = u + CRY.GAP / wf
        const fv = (rock ? CRY.ROCK : 1) * A * (Math.exp(-u * u) + two * Math.exp(-q * q))
        if (fv < 0.004) continue
        const before = sv[k]
        sv[k] = before + fv
        if (fv > 0.05 && fv > before * 0.6) sm[k] = MAT.BEAST_GLOW
      }
    }
  }

  // ── 3. 海中斷崖的邊界：聲納掃過去的時候散射一點回波 ─────────────────
  /**
   * 一團輕的水（env.ts 的 cliffS）的邊界在 bw 公尺以內的海水，照最近幾個 ping 掃過那裡多久（blipDecay：先亮一下，兩三秒褪掉）亮一點，
   * 在聲影裡（被岩石擋住）的不算。邊界的位置一列（斷崖面）、一欄（下緣、上緣）算一次。GPU 版在 glsl.ts 的 cliffEcho
   */
  private cliffs(w: World): void {
    const E = this.env
    const f = this.field
    const { SW, sv, sm, so } = f
    const SH = f.H * SY
    const mps = this.mps
    const t = w.t
    const bw = Math.max(CLIFF_BAND, 0.7 * mps)
    const pad = CLIFF_FRONT + CLIFF_WAVE + bw
    if (this.cliffB.length < SW) {
      this.cliffB = new Float64Array(SW)
      this.cliffT = new Float64Array(SW)
    }
    const { cliffB, cliffT } = this
    for (let ic = 0; ic < E.nCliff; ic++) {
      const c = E.cliffs[ic]
      const i0 = Math.max(0, Math.floor((c.x0 - pad - this.x0) / mps))
      const i1 = Math.min(SW - 1, Math.ceil((c.x1 + pad - this.x0) / mps))
      const j0 = Math.max(0, Math.floor((this.y0 - c.yt - pad) / mps))
      const j1 = Math.min(SH - 1, Math.ceil((this.y0 - c.yb + pad) / mps))
      if (i0 > i1 || j0 > j1) continue
      for (let i = i0; i <= i1; i++) {
        const u = this.x0 + (i + 0.5) * mps - c.x0
        cliffB[i] = cliffYB(c.yb, c.ph, u, t)
        cliffT[i] = cliffYT(c.yt, c.ph, u, t)
      }
      for (let j = j0; j <= j1; j++) {
        const y = this.y0 - (j + 0.5) * mps
        const xl = cliffXL(c.x0, c.ph, y - c.yb, t)
        const xr = cliffXR(c.x1, c.ph, y - c.yb, t)
        for (let i = i0; i <= i1; i++) {
          const k = j * SW + i
          if (so[k] !== OBJ.WATER) continue
          const x = this.x0 + (i + 0.5) * mps
          const d = Math.abs(Math.min(x - xl, xr - x, y - cliffB[i], cliffT[i] - y))
          if (d >= bw) continue
          const a = this.cliffPing(w.pings, x, y, t, this.cliffPing(w.pastPings, x, y, t, 0))
          if (a <= 0) continue
          const cv = CLIFF_ECHO * (1 - d / bw) * cliffDash(c.ph, x - c.x0, y) * a
          if (cv < 0.004) continue
          const before = sv[k]
          sv[k] = before + cv
          if (cv > 0.05 && cv > before * 0.6) sm[k] = MAT.CLIFF
        }
      }
    }
  }

  /** 這幾個 ping 掃過 (x, y) 以後最亮的回波還剩多少（best 起算；聲影裡的不算） */
  private cliffPing(pings: readonly Ping[], x: number, y: number, t: number, best: number): number {
    for (let n = 0; n < pings.length; n++) {
      const p = pings[n]
      const dx = x - p.ox
      const dy = y - p.oy
      const r2 = dx * dx + dy * dy
      if (r2 > RANGE * RANGE) continue
      const r = Math.sqrt(r2)
      const age = t - p.t0 - r / SPEED
      if (age < 0 || age > CLIFF_KEEP) continue
      const a = blipDecay(age) * Math.exp(-r / ATTEN)
      if (a <= best || p.shade(dx, dy, r) < 0.5) continue
      best = a
    }
    return best
  }

  // ── 4. 海雪 ─────────────────────────────────────────────────────
  private snow(w: World, layer: number, densK: number): void {
    const f = this.field
    const x1 = this.x0 + f.SW * this.mps
    const yb = this.y0 - f.H * SY * this.mps
    this.snowW = w
    const L = SNOW_LAYERS[layer]
    this.snowFront = L.front
    const rx = w.rushX * L.par
    const ry = w.rushY * L.par
    const n = streakN(rx, ry, this.mps)
    if (n === 1) {
      eachSnow(L, w.cam.x, w.cam.y, this.x0, yb, x1, this.y0, w.t, densK, this.flake)
      return
    }
    // 頭在畫面外面、尾巴還在畫面裡的也要畫
    this.tailN = n
    this.tailX = rx / n
    this.tailY = ry / n
    this.tailK = streakK(rx, ry)
    eachSnow(L, w.cam.x, w.cam.y, this.x0 - Math.max(0, rx), yb - Math.max(0, ry), x1 - Math.min(0, rx), this.y0 - Math.min(0, ry), w.t, densK, this.comet)
  }

  /** 拉成線的海雪：幾個取樣點、一個點隔多遠、頭多亮 */
  private tailN = 1
  private tailX = 0
  private tailY = 0
  private tailK = 1
  /** 畫一顆拉成線的海雪：從頭到尾一個點一個點畫，越後面越暗 */
  private readonly comet = (x: number, y: number, b: number, bio: number): void => {
    const { tailN: n, tailX, tailY, tailK } = this
    for (let j = 0; j < n; j++) {
      const k = 1 - (STREAK.FADE * j) / n
      this.flake(x + tailX * j, y + tailY * j, b * tailK * k, bio * k)
    }
  }

  /** flake 用：現在畫的是哪個世界、這一層是不是在潛水艇前面 */
  private snowW: World | null = null
  private snowFront = false

  /** 畫一顆海雪（給 eachSnow；一格畫面叫好幾次，所以只做一次重複用） */
  private readonly flake = (x: number, y: number, b: number, bio: number): void => {
    const { sv, sm, so } = this.field
    const k = this.sampleOf(x, y)
    if (k < 0) return
    if (!this.snowFront && so[k] !== OBJ.WATER) return
    const w = this.snowW!
    const lit = this.beam[this.cellOf(k)] * 2.6
    // 聲納的波前掃過：亮一下（水裡的小顆粒也會反射聲波）
    let flash = 0
    for (const p of w.pings) {
      const dx = x - p.ox
      const dy = y - p.oy
      const r = Math.sqrt(dx * dx + dy * dy)
      const age = w.t - p.t0 - r / SPEED
      if (age < 0 || age > 1.4 || r > RANGE) continue
      const fl = ringAmp(r) * 0.95 * Math.exp(-age / 0.28) * (p.shade(dx, dy, r) > 0.5 ? 1 : 0.15)
      if (fl > flash) flash = fl
    }
    const v = b + lit + flash + bio * 0.9
    if (v <= sv[k]) return
    sv[k] = v
    sm[k] = flash > lit && flash > b ? MAT.RING : lit > b ? MAT.SNOW_LIT : bio > 0.2 ? MAT.BIO : MAT.SNOW
  }

  // ── 4. 魚的回波、魚 ─────────────────────────────────────────────
  private blips(w: World): void {
    const f = this.field
    const { sv, sm, so } = f
    const { blips } = w
    const mps = this.mps
    const rad = Math.max(0.6, 1.2 * mps) // 回波的點至少半個字寬（太小的話看不出是魚群）
    const n = Math.ceil(rad / mps)
    for (let b = 0; b < blips.n; b++) {
      const v0 = blips.a[b] * blipDecay(w.t - blips.t[b]) * 1.6
      if (v0 < 0.02) continue
      const bx = blips.x[b]
      const by = blips.y[b]
      const ci = Math.floor((bx - this.x0) / mps)
      const cj = Math.floor((this.y0 - by) / mps)
      for (let dj = -n; dj <= n; dj++) {
        for (let di = -n; di <= n; di++) {
          const i = ci + di
          const j = cj + dj
          if (i < 0 || j < 0 || i >= f.SW || j >= f.H * SY) continue
          const x = this.x0 + (i + 0.5) * mps
          const y = this.y0 - (j + 0.5) * mps
          const d = Math.hypot(x - bx, y - by)
          if (d > rad + 0.5 * mps) continue
          const k = j * f.SW + i
          if (so[k] !== OBJ.WATER) continue
          const v = v0 * (d < rad ? 1 : 0.5)
          if (v > sv[k]) {
            sv[k] = v
            sm[k] = MAT.BLIP
          }
        }
      }
    }
  }

  private fish(w: World): void {
    const f = this.field
    const { sv, sm, so, glyph } = f
    for (let n = 0; n < w.fishN; n++) {
      const fi = w.fish[n]
      const k = this.sampleOf(fi.x, fi.y)
      if (k < 0 || so[k] !== OBJ.WATER) continue
      const q = this.cellOf(k)
      const lit = this.beam[q]
      if (lit < 0.03) continue // 只有探照燈照到才看得見
      const v = Math.min(1.1, 0.2 + lit * 3.2)
      if (v > sv[k]) {
        sv[k] = v
        sm[k] = MAT.FISH
      }
      glyph[q] = fi.dir > 0 ? CH_GT : CH_LT
    }
  }

  // ── 5. 潛水艇 ───────────────────────────────────────────────────
  private sub(w: World): void {
    const f = this.field
    const { SW, sv, sm, so, solid } = f
    const SH = f.H * SY
    const pose = w.pose()
    const mps = this.mps
    this.sprite.prepare(pose, mps)
    const { box, env: E } = this
    // 船進了船塢，關上的門板蓋住船（底下已經畫好了，不要蓋掉）
    const shut = E.home && E.hg >= GATE_IN
    subBounds(pose, box)
    const bx0 = box[0]
    const by0 = box[1]
    const bx1 = box[2]
    const by1 = box[3]
    const i0 = Math.max(0, Math.floor((bx0 - this.x0) / mps))
    const i1 = Math.min(SW - 1, Math.ceil((bx1 - this.x0) / mps))
    const j0 = Math.max(0, Math.floor((this.y0 - by1) / mps))
    const j1 = Math.min(SH - 1, Math.ceil((this.y0 - by0) / mps))
    const c = Math.cos(pose.pitch)
    const s = Math.sin(pose.pitch)
    // 剛發出去的波前掃過船身：船身亮一圈
    let near = false
    for (const p of w.pings) if (p.radius(w.t) < 45) near = true
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 - (j + 0.5) * mps
      const dy = y - pose.y
      for (let i = i0; i <= i1; i++) {
        const x = this.x0 + (i + 0.5) * mps
        const dx = x - pose.x
        if (shut && gateLeaf((x - E.hx) / E.hd, (y - E.hy) / Math.abs(E.hd), E.hg)) continue
        // 畫面座標（去掉俯仰角）：朝左、轉身由 shade 照偏航角算
        if (!this.sprite.shade(dx * c + dy * s, -dx * s + dy * c, pose, mps)) continue
        let val = HIT.v
        let m = HIT.m
        if (near) {
          for (const p of w.pings) {
            const R = p.radius(w.t)
            if (R >= 45) continue
            const z = (Math.hypot(x - p.ox, y - p.oy) - R) / 1.3
            const g = 0.55 * ringAmp(R) * Math.exp(-z * z)
            if (g > 0.01) {
              val += g
              if (g > 0.18) m = MAT.RING
            }
          }
        }
        const k = j * SW + i
        sv[k] = val
        sm[k] = m
        so[k] = OBJ.SUB
        solid[(j >> 2) * f.W + (i >> 1)] = 1
      }
    }
  }

  // ── 關卡：每一格的霧（core/level/env.ts 的 envCell） ─────────────────
  private envCells(): void {
    const { field: f, haze, env: E, ec } = this
    const { W, H } = f
    const mps = this.mps
    // 一列一列算：只跟高度有關的 envCell、spreadAt 一列算一次，只跟左右有關的（水域的權重）每一欄先算好
    envCols(E, W, this.x0, SX)
    for (let j = 0, q = 0; j < H; j++) {
      const y = this.y0 - (j * SY + SY / 2) * mps
      for (let i = 0; i < W; i++, q++) {
        const x = this.x0 + (i * SX + SX / 2) * mps
        envCell(E, x, y, haze[q], ec, i)
        this.envM[q] = ec.m
        this.envA[q] = ec.a
        this.envV[q] = ec.v
        this.envMat[q] = ec.mat
        this.envShaft[q] = ec.shaft
        this.envSpread[q] = E.cellSmoke > 0 ? spreadAt(E, x, y, E.cellSmoke, E.cellChim) : 0
        this.envChim[q] = E.cellChim
      }
    }
  }

  /**
   * 黑煙（level/smoke.ts）：每一格先看蓋滿多少，有煙的格子一個取樣點一個取樣點查煙團的圖樣。
   * 在潛水艇後面（船只蒙上一點點）；岩石擋得住煙，不畫在岩石上，只讓後面的岩壁暗一點
   */
  private smoke(): void {
    const { field: f, env: E, sc, beam, envSpread, envChim, mps, x0, y0 } = this
    const { W, H, SW, so } = f
    const cw = SX * mps
    const ch = SY * mps
    for (let j = 0, q = 0; j < H; j++) {
      const y = y0 - (j + 0.5) * ch
      for (let i = 0; i < W; i++, q++) {
        const x = x0 + (i + 0.5) * cw
        if (!smokeCover(E, x, y, envSpread[q], sc)) continue
        const k0 = j * SY * SW + i * SX
        let dry = true
        for (let n = 0; n < SY && dry; n++) dry = so[k0 + n * SW] === OBJ.ROCK && so[k0 + n * SW + 1] === OBJ.ROCK
        if (dry) {
          smokeDim(f, k0, sc)
          continue
        }
        smokeFill(E, x, y, envChim[q], sc)
        smokeOver(E, f, k0, x0 + i * cw, y0 - j * ch, mps, sc, beam[q])
      }
    }
  }

  /** 冰晶（level/ice.ts）：往上飄、轉到對著光的那一下閃一下；探照燈照到的一片亮晶晶 */
  private frost(densK: number): void {
    const f = this.field
    const x1 = this.x0 + f.SW * this.mps
    const yb = this.y0 - f.H * SY * this.mps
    eachFrost(this.env, this.x0, yb, x1, this.y0, densK, this.crystal)
  }

  /** 畫一顆冰晶（給 eachFrost；只做一次重複用） */
  private readonly crystal = (x: number, y: number, fl: number): void => {
    const { sv, sm, so } = this.field
    const { ex, ey, glare } = this.env
    const k = this.sampleOf(x, y)
    if (k < 0 || so[k] !== OBJ.WATER) return
    let lamp = this.beam[this.cellOf(k)]
    if (glare > 0) lamp += glare * FROST_GLARE * Math.exp(-Math.sqrt((x - ex) * (x - ex) + (y - ey) * (y - ey)) / FROST_GLARE_R)
    const v = FROST_V + FROST_FLASH * fl + lamp * (0.4 + FROST_LAMP * fl)
    if (v <= sv[k]) return
    sv[k] = v
    sm[k] = MAT.SHAFT
  }

  /** 熱水柱、火山的噴發柱、終點的據點、信標（海水上；在潛水艇後面） */
  private hazards(): void {
    this.jets()
    if (this.env.home) this.home()
    if (this.env.beacon) this.beacon()
    if (this.env.nCrate > 0) this.crates()
  }

  /**
   * 熱水柱、噴發柱底下燒紅的那一段：每一列只看噴到那一列的範圍（越高越寬），範圍裡的海水取樣點用 jetAt 一次加上全部的
   * （幾個噴口重疊的地方加起來，跟 GPU 版一樣）
   */
  private jets(): void {
    const { field: f, env: E, spot } = this
    const { SW, sv, sm, so } = f
    const SH = f.H * SY
    const mps = this.mps
    const x0 = this.x0
    let yLo = Infinity
    let yHi = -Infinity
    for (let k = 0; k < E.nVent; k++) {
      const v = E.vents[k]
      if (v.a <= 0 && v.pre <= 0) continue
      yLo = Math.min(yLo, v.dir > 0 ? v.y - 0.3 : v.y - v.h)
      yHi = Math.max(yHi, v.dir > 0 ? v.y + v.h : v.y + 0.3)
    }
    for (let k = 0; k < E.nVolc; k++) {
      const c = E.volcs[k]
      if (c.erupt <= 0) continue
      yLo = Math.min(yLo, c.y - 1)
      yHi = Math.max(yHi, c.y + Math.min(c.H, JET_CORE * c.s6))
    }
    if (!(yLo < yHi)) return
    const j0 = Math.max(0, Math.floor((this.y0 - yHi) / mps))
    const j1 = Math.min(SH - 1, Math.ceil((this.y0 - yLo) / mps))
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 - (j + 0.5) * mps
      // 這一列：每個噴口一段（越遠越寬，加上左右擺，跟 jetAt 一樣），重疊的併起來
      let n = 0
      for (let k = 0; k < E.nVent; k++) {
        const v = E.vents[k]
        const h = (y - v.y) * v.dir
        if ((v.a <= 0 && v.pre <= 0) || h < -0.3 || h > v.h) continue
        const hp = Math.max(h, 0)
        const sw = ventSway(v, hp, E.t)
        const hw = ventHalfW(v, hp) + mps
        n = this.span(n, v.x + sw - hw, v.x + sw + hw)
      }
      for (let k = 0; k < E.nVolc; k++) {
        const c = E.volcs[k]
        const h = y - c.y
        if (c.erupt <= 0 || h < -1 || h > c.H || h > JET_CORE * c.s6) continue
        const hp = Math.max(h, 0)
        const sw = plumeSway(c, hp, E.t)
        const hw = plumeHalfW(c, hp) + mps
        n = this.span(n, c.x + sw - hw, c.x + sw + hw)
      }
      n = this.mergeSpans(n)
      for (let p = 0; p < n; p++) {
        const i0 = Math.max(0, Math.floor((this.spans[2 * p] - x0) / mps))
        const i1 = Math.min(SW - 1, Math.ceil((this.spans[2 * p + 1] - x0) / mps))
        for (let i = i0, k = j * SW + i0; i <= i1; i++, k++) {
          if (so[k] !== OBJ.WATER) continue
          jetAt(E, x0 + (i + 0.5) * mps, y, spot)
          if (spot.v <= 0) continue
          const before = sv[k]
          sv[k] = before + spot.v
          if (spot.v > 0.05 && spot.v > before * 0.6) sm[k] = spot.mat
        }
      }
    }
  }

  /**
   * 這一列要看的 x 區間（公尺）：a0 b0 a1 b1 …。最多 MAX_SPANS 段：每個熱泉、火山一段都要放得下
   * （放不下的會被丟掉，CPU 版就少畫一根水柱，GPU 版每一個都畫）
   */
  private readonly spans = new Float64Array(2 * MAX_SPANS)

  /** 加一段（回傳現在幾段） */
  private span(n: number, a: number, b: number): number {
    if (n >= MAX_SPANS || !(a < b)) return n
    this.spans[2 * n] = a
    this.spans[2 * n + 1] = b
    return n + 1
  }

  /** 圓環（中心 cx, cy、半徑 R、半寬 w）在 y 這一列的部分：左右兩段（列在圓環最寬的地方是一段） */
  private ringSpan(n: number, cx: number, cy: number, R: number, w: number, y: number): number {
    const dy = Math.abs(y - cy)
    const ro = R + w
    if (dy >= ro) return n
    const xo = Math.sqrt(ro * ro - dy * dy)
    const ri = R - w
    const xi = ri > dy ? Math.sqrt(ri * ri - dy * dy) : 0
    if (xi <= 0) return this.span(n, cx - xo, cx + xo)
    return this.span(this.span(n, cx - xo, cx - xi), cx + xi, cx + xo)
  }

  /** 排好、重疊的併起來（回傳幾段） */
  private mergeSpans(n: number): number {
    const s = this.spans
    for (let i = 1; i < n; i++) {
      const a = s[2 * i]
      const b = s[2 * i + 1]
      let j = i - 1
      while (j >= 0 && s[2 * j] > a) {
        s[2 * j + 2] = s[2 * j]
        s[2 * j + 3] = s[2 * j + 1]
        j--
      }
      s[2 * j + 2] = a
      s[2 * j + 3] = b
    }
    let m = 0
    for (let i = 0; i < n; i++) {
      const a = s[2 * i]
      const b = s[2 * i + 1]
      if (m > 0 && a <= s[2 * m - 1]) {
        if (b > s[2 * m - 1]) s[2 * m - 1] = b
      } else {
        s[2 * m] = a
        s[2 * m + 1] = b
        m++
      }
    }
    return m
  }

  /** 打撈箱（env.ts 的 crateAt）：每一個只看它的框（箱子加上燈的光暈）裡的海水取樣點 */
  private crates(): void {
    const { field: f, env: E, spot } = this
    const { SW, sv, sm, so } = f
    const SH = f.H * SY
    const mps = this.mps
    const x0 = this.x0
    const hr = CRATE_R - CRATE_LAMP
    for (let k = 0; k < E.nCrate; k++) {
      const n = E.crates[k]
      const i0 = Math.max(0, Math.floor((n.x - hr - x0) / mps))
      const i1 = Math.min(SW - 1, Math.ceil((n.x + hr - x0) / mps))
      const j0 = Math.max(0, Math.floor((this.y0 - (n.y + CRATE_R)) / mps))
      const j1 = Math.min(SH - 1, Math.ceil((this.y0 - (n.y - CRATE_H)) / mps))
      for (let j = j0; j <= j1; j++) {
        const y = this.y0 - (j + 0.5) * mps
        for (let i = i0, q = j * SW + i0; i <= i1; i++, q++) {
          if (so[q] !== OBJ.WATER) continue
          crateAt(E, k, x0 + (i + 0.5) * mps, y, spot)
          if (spot.v > sv[q]) {
            sv[q] = spot.v
            sm[q] = spot.mat
          }
        }
      }
    }
  }

  /** 終點的閘門（level/home.ts）：只看它的框裡的海水取樣點 */
  private home(): void {
    const { field: f, env: E, spot } = this
    const { SW, sv, sm, so } = f
    const mps = this.mps
    const x0 = this.x0
    const s = Math.abs(E.hd)
    const i0 = Math.max(0, Math.floor((E.hx - s * HOME.RX - x0) / mps))
    const i1 = Math.min(SW - 1, Math.ceil((E.hx + s * HOME.RX - x0) / mps))
    const j0 = Math.max(0, Math.floor((this.y0 - E.hy - s * HOME.Y1) / mps))
    const j1 = Math.min(f.H * SY - 1, Math.ceil((this.y0 - E.hy - s * HOME.Y0) / mps))
    for (let j = j0; j <= j1; j++) {
      const v = (this.y0 - (j + 0.5) * mps - E.hy) / s
      for (let i = i0, k = j * SW + i0; i <= i1; i++, k++) {
        if (so[k] !== OBJ.WATER) continue
        homeAt((x0 + (i + 0.5) * mps - E.hx) / E.hd, v, E.t, mps / s, E.hg, spot)
        if (spot.v > sv[k]) {
          sv[k] = spot.v
          sm[k] = spot.mat
        }
      }
    }
  }

  /**
   * 信標：桿子、燈、往外的訊號圈、開進去就算到的那一圈。都是細細的線，所以每一列只看線經過的那幾段
   * （整個框都看的話，2.5× 的時候要看五十幾萬個取樣點）。寬度多留一個取樣點
   */
  private beacon(): void {
    const { field: f, env: E, spot } = this
    const { SW, sv, sm, so } = f
    const SH = f.H * SY
    const mps = this.mps
    const x0 = this.x0
    // 記過的（beaconAt）：往外衝的那一圈比較寬、比較遠；之後只剩桿子、燈
    const age = E.bAge
    const on = age < MARK_T
    const ph = age < 0 ? (((E.t / 2.8) % 1) + 1) % 1 : age / MARK_T
    const R = on ? 2 + (age < 0 ? 26 : MARK_R) * ph : 0
    const wR = (age < 0 ? 0.45 : 1) + 0.6 * mps + mps
    const wG = Math.max(0.12, 0.6 * mps) + mps
    const wP = Math.max(0.2, 0.55 * mps) + mps
    const yLo = Math.min(E.bFloor - 1, E.by - R - wR, E.gy - GOAL_R - wG)
    const yHi = Math.max(E.by + Math.max(R + wR, 3.2 + mps), E.gy + GOAL_R + wG)
    const j0 = Math.max(0, Math.floor((this.y0 - yHi) / mps))
    const j1 = Math.min(SH - 1, Math.ceil((this.y0 - yLo) / mps))
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 - (j + 0.5) * mps
      let n = 0
      if (y > E.bFloor - 1 - mps && y < E.by) n = this.span(n, E.bx - wP, E.bx + wP)
      n = this.ringSpan(n, E.bx, E.by, 0, 3.2 + mps, y) // 燈、光暈
      if (on) {
        n = this.ringSpan(n, E.bx, E.by, R, wR, y)
        n = this.ringSpan(n, E.gx, E.gy, GOAL_R, wG, y)
      }
      n = this.mergeSpans(n)
      for (let p = 0; p < n; p++) {
        const i0 = Math.max(0, Math.floor((this.spans[2 * p] - x0) / mps))
        const i1 = Math.min(SW - 1, Math.ceil((this.spans[2 * p + 1] - x0) / mps))
        for (let i = i0, k = j * SW + i0; i <= i1; i++, k++) {
          if (so[k] !== OBJ.WATER) continue
          beaconAt(E, x0 + (i + 0.5) * mps, y, spot)
          if (spot.v > sv[k]) {
            sv[k] = spot.v
            sm[k] = spot.mat
          }
        }
      }
    }
  }

  /**
   * 火山噴出來的熔岩碎塊（一個取樣點一顆，在海水上）、火山彈（level/rock.ts）：後面拖一串氣泡，石頭本身是實心的，
   * 再暗也蓋住後面的東西（so 記成 OBJ.BOMB，後面畫的海雪、氣泡就不會畫到它上面）；兩顆疊在一起的話後面那顆（號碼大的）在前面
   */
  private embers(): void {
    const { field: f, env: E, ember: o, rock, rockHit: hit, puff, beam } = this
    const { sv, sm, so } = f
    const mps = this.mps
    for (let n = 0; n < E.nVolc; n++) {
      const c = E.volcs[n]
      for (let e = 0; e < EMBERS; e++) {
        if (!emberAt(c, e, o)) continue
        const k = this.sampleOf(o.x, o.y)
        if (k < 0 || so[k] !== OBJ.WATER) continue
        if (o.v > sv[k]) {
          sv[k] = o.v
          sm[k] = MAT.EMBER
        }
      }
      if (c.type !== BURST && c.type !== DOUBLE) continue
      const np = puffsFor(mps)
      for (let e = 0; e < BOMBS; e++) {
        if (!rockOf(c, e, mps, rock)) continue
        for (let p = 0; p < np; p++) {
          if (!puffAt(rock, p, np, puff)) continue
          const k = this.sampleOf(puff.x, puff.y)
          if (k < 0) continue
          const n1 = puff.big && mps < PUFF_BIG && (k + 1) % f.SW !== 0 ? 2 : 1
          for (let q = 0; q < n1 * n1; q++) {
            const a = k + (q & 1) + (q >> 1) * f.SW
            if (a >= sv.length || so[a] !== OBJ.WATER || puff.v <= sv[a]) continue
            sv[a] = puff.v
            sm[a] = puff.m
          }
        }
        const nn = Math.ceil(rock.reach / mps)
        const ci = Math.floor((rock.x - this.x0) / mps)
        const cj = Math.floor((this.y0 - rock.y) / mps)
        const i1 = Math.min(f.SW - 1, ci + nn)
        const j1 = Math.min(f.H * SY - 1, cj + nn)
        for (let j = Math.max(0, cj - nn); j <= j1; j++) {
          const dy = this.y0 - (j + 0.5) * mps - rock.y
          for (let i = Math.max(0, ci - nn), k = j * f.SW + i; i <= i1; i++, k++) {
            if (so[k] === OBJ.ROCK || so[k] === OBJ.SUB) continue
            rockAt(rock, this.x0 + (i + 0.5) * mps - rock.x, dy, mps, beam[(j >> 2) * f.W + (i >> 1)], hit)
            if (hit.v < 0) continue
            sv[k] = hit.v
            sm[k] = hit.m
            so[k] = OBJ.BOMB
          }
        }
      }
    }
  }

  /**
   * 過載斷電的電波紋（見 EMI_LINES）：疊在所有東西上面（是螢幕被干擾，不是世界裡的東西）。
   * 波浪線的高度只跟欄有關：每一欄先算好（emiY），取樣點只比距離（每個取樣點算三次 sin 的話整格多 4～5 毫秒）
   */
  private emi(e: number, t: number): void {
    const { SW, H, sv, sm } = this.field
    const SH = H * SY
    if (this.emiY.length < EMI_LINES * SW) this.emiY = new Float64Array(EMI_LINES * SW)
    const ly = this.emiY
    // 第 k 條線電波紋多強才出現（第 0 條一直都有）
    let nl = 1
    while (nl < EMI_LINES && e >= 0.3 * nl) nl++
    for (let q = 0; q < nl; q++) for (let i = 0; i < SW; i++) ly[q * SW + i] = emiLineY((i + 0.5) / SW, q, t, e)
    const h = Math.max(0.006, 0.8 / SH)
    const amp = 0.4 + 0.7 * e
    const snowThr = 1024 * 0.012 * e
    const snowV = 0.35 + 0.4 * e
    const step = Math.floor(t * EMI_HZ)
    const yb = t * 0.23 - Math.floor(t * 0.23)
    for (let jj = 0, k = 0; jj < SH; jj++) {
      const Y = (jj + 0.5) / SH
      const dy = Math.abs(Y - yb)
      const db = Math.min(dy, 1 - dy)
      const band = db < 0.06 ? 0.12 * e * (1 - db / 0.06) : 0
      for (let i = 0; i < SW; i++, k++) {
        let a = 0
        for (let q = 0; q < nl; q++) {
          const d = Math.abs(Y - ly[q * SW + i])
          if (d < h) a = Math.max(a, (1 - d / h) * amp)
        }
        if (hashInt(i, jj, step) >>> 22 < snowThr) a = Math.max(a, snowV)
        const add = a + band
        if (add <= 0) continue
        if (a > 0.05 && add > sv[k] * 0.8) sm[k] = MAT.ZAP
        sv[k] += add
      }
    }
  }

  /**
   * 疊在所有東西上面：冰縫透下來的光（只加在海水上）、霧（聲納看到的東西擋得比較少）、前面的碎屑、四周暗一點。
   * GPU 版在挑字那一步（CELL_FRAG）對每個取樣點做一樣的事。
   * 一列格子一列格子做：先算每一格的（碎屑碰不碰得到、四周的暗），再照記憶體的順序走這一列的取樣點；
   * 碰得到碎屑的格子另外一個迴圈（floes）疊碎屑、乘四周的暗（碎屑的程式放在主迴圈裡會讓整個迴圈變慢）
   */
  private overlay(): void {
    const { field: f, env: E } = this
    const { W, H, SW, sv, sm, so } = f
    const { envM, envA, envV, envMat, envShaft, cellFloe, floeRow, acRow, vig } = this
    const mps = this.mps
    const cw = SX * mps
    const ch = SY * mps
    const half = 0.5 * Math.sqrt(cw * cw + ch * ch)
    const floes = E.nFloe > 0
    const WATER = OBJ.WATER
    const SHAFT = MAT.SHAFT
    for (let j = 0; j < H; j++) {
      const q0 = j * W
      const yc = this.y0 - (j + 0.5) * ch
      let any = false
      for (let i = 0; i < W; i++) {
        // 碎屑：每一格看一次（floeCell 記下這一格每塊碎屑的狀況）
        const on = floes && floeCell(E, this.x0 + (i + 0.5) * cw, yc, half, floeRow, i)
        cellFloe[i] = on ? 1 : 0
        if (on) any = true
      }
      for (let sy = 0; sy < SY; sy++) {
        const jj = j * SY + sy
        for (let i = 0, k = jj * SW; i < W; i++) {
          const q = q0 + i
          const m = envM[q]
          const fv = envV[q]
          const shaft = envShaft[q]
          const floe = cellFloe[i] === 1
          // 有碎屑的格子先不乘四周的暗（floes 疊完碎屑再乘）
          const vg = floe ? 1 : vig[q]
          if (m === 0 && fv === 0 && shaft === 0) {
            if (floe) {
              acRow[i * SX] = ACOUSTIC[sm[k]]
              acRow[i * SX + 1] = ACOUSTIC[sm[k + 1]]
            } else {
              sv[k] *= vg
              sv[k + 1] *= vg
            }
            k += SX
            continue
          }
          const fm = envMat[q]
          const sh = shaft * (1 - m)
          // 聲納看到的東西霧擋得比較少（envCell 的 a：平常 35%，濁水開燈的時候被反光蓋掉更多）
          const keepM = 1 - m
          const keepA = 1 - envA[q]
          for (let sx = 0; sx < SX; sx++, k++) {
            let v = sv[k]
            const mt = sm[k]
            const ac = ACOUSTIC[mt]
            if (floe) acRow[i * SX + sx] = ac
            if (sh > 0 && so[k] === WATER) {
              if (sh > 0.04 && sh > v * 0.7) sm[k] = SHAFT
              v += sh
            }
            v *= ac === 1 ? keepA : keepM
            if (fv > v) sm[k] = fm
            sv[k] = (v + fv) * vg
          }
        }
        if (any) this.floes(jj, q0)
      }
    }
  }

  /** 第 jj 列取樣點：碰得到碎屑的格子疊上碎屑（聲納看到的東西擋得比較少），再乘四周的暗 */
  private floes(jj: number, q0: number): void {
    const { field: f, env: E, fh, cellFloe, floeRow, acRow } = this
    const { W, SW, sv, sm } = f
    const mps = this.mps
    const y = this.y0 - (jj + 0.5) * mps
    for (let i = 0; i < W; i++) {
      if (cellFloe[i] !== 1) continue
      const vig = this.vig[q0 + i]
      for (let sx = 0; sx < SX; sx++) {
        const k = jj * SW + i * SX + sx
        let v = sv[k]
        floeAt(E, this.x0 + (i * SX + sx + 0.5) * mps, y, floeRow, i, fh)
        if (fh.a > 0) {
          const kf = 1 - fh.a * (acRow[i * SX + sx] === 1 ? 0.55 : 1)
          if (fh.v > v * kf) sm[k] = MAT.DEBRIS
          v = v * kf + fh.v
        }
        sv[k] = v * vig
      }
    }
  }

  /** 前景的冰牆（level/icewall.ts）：先算每一格離洞緣幾公尺，再一列一列疊上去 */
  private wall(): void {
    const { field: f, env: E, wallF, wallB, beam, vig, mps, y0 } = this
    const { W, H } = f
    wallCells(E, W, H, mps, y0, wallF, wallB)
    for (let j = 0; j < H; j++) wallOver(E, f, j, wallF, wallB, beam, vig)
  }

  // ── 6. 氣泡 ─────────────────────────────────────────────────────
  private bubbles(w: World): void {
    const f = this.field
    const { sv, sm, so, glyph } = f
    const b = w.bubbles
    const mps = this.mps
    const t = w.t
    for (let n = 0; n < b.n; n++) {
      const x = b.x[n]
      const y = b.y[n]
      const k = this.sampleOf(x, y)
      if (k < 0 || so[k] !== OBJ.WATER) continue // 剛冒出來、還在螺旋槳後面的不畫（不要蓋到潛水艇上）
      const q = this.cellOf(k)
      if (f.solid[q]) continue
      const fade = Math.min(1, (b.life[n] - b.age[n]) / 0.6)
      let flash = 0
      for (const p of w.pings) {
        const r = Math.hypot(x - p.ox, y - p.oy)
        const age = t - p.t0 - r / SPEED
        if (age >= 0 && age < 1) flash = Math.max(flash, ringAmp(r) * 0.8 * Math.exp(-age / 0.3))
      }
      const v = (0.42 + this.beam[q] * 2.2 + flash) * fade
      const rs = b.r[n] / mps // 半徑是幾個取樣點
      if (rs < 1.1) {
        if (v > sv[k]) {
          sv[k] = v
          sm[k] = MAT.BUBBLE
        }
        // 小氣泡畫成一個字（格子比氣泡大的時候，挑字挑不出圓的）
        if (!glyph[q] || glyph[q] === CH_DOT) glyph[q] = b.r[n] > 0.13 ? CH_O : CH_DOT
      } else {
        // 大氣泡（格子很密的時候）：畫一圈亮邊
        const n2 = Math.ceil(rs + 1)
        const ci = k % f.SW
        const cj = (k - ci) / f.SW
        for (let dj = -n2; dj <= n2; dj++) {
          for (let di = -n2; di <= n2; di++) {
            const i = ci + di
            const j = cj + dj
            if (i < 0 || j < 0 || i >= f.SW || j >= f.H * SY) continue
            const d = Math.hypot(this.x0 + (i + 0.5) * mps - x, this.y0 - (j + 0.5) * mps - y) / mps
            const rim = Math.exp(-((d - rs) ** 2) / 0.5)
            const vv = v * (rim + (d < rs ? 0.15 : 0))
            const kk = j * f.SW + i
            if (vv > 0.05 && vv > sv[kk]) {
              sv[kk] = vv
              sm[kk] = MAT.BUBBLE
            }
          }
        }
      }
    }
  }
}
