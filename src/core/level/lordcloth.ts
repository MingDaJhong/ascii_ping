/**
 * 井主的身體，立體的（怎麼上色、眼睛在 lordskin.ts，觸手怎麼動在 lordarm.ts）：一塊披在身上的斗篷，一頂兜帽。
 * 牠面向哪邊就整個人轉過去。以前是一張平面的圖，轉身是把它壓扁再翻面，布也只有花紋在動
 * （使用者回報過：平面的、轉身很怪、斗篷不會飄）。
 *
 * 斗篷分兩層：
 *   粗的布    NC × NR 個點，真的在水裡飄：領口、肩膀跟著身體，其他的被水流推、被上面的布拉著、慢慢回到原本的樣子。
 *             所以牠往上往下游的時候下襬會被水撐開、收起來，轉身的時候下襬慢半拍才甩過來（step，跟著世界一步一步走）
 *   細的網子  FC × FR 個點：把粗的布抹圓，再加上皺摺（weave，畫之前才算；CPU、GPU 兩個版本用同一份）
 * 兜帽照真的連帽披肩剪裁（使用者給的圖：比頭大很多、有尖、下面攤在肩膀上打折）：帽緣和頭頂跟著頭轉，頭比身體先轉；
 * 後面的帽尾慢半拍才甩過來；最下面幾排直接貼在斗篷上，所以怎麼動都不會跟斗篷分開、也不會被斗篷戳破（cowl）。
 *
 * 座標：身體的是（往前、往上、往牠的左手邊）；世界的是 x 往右、y 往上、z 往鏡頭。
 * yaw 繞著直的軸轉：0 朝右、π / 2 正對鏡頭、π 朝左。遠近是很弱的透視（CAM）：靠鏡頭的大一點。
 * 全部是決定性的，每一步、每一格都不配置記憶體
 */
import { clamp, mix, smoothstep, TAU, vnoise1 } from '../noise'
import { LordArms } from './lordarm'


/** 鏡頭離牠多遠（公尺）：越近，前後的大小差越多 */
export const CAM = 130
/** 平常不是整個側面，往鏡頭轉過來這麼多（弧度）：看得到兜帽裡面、項鍊（使用者給的參考圖也是這個角度） */
export const REST = 0.74
/** 頭再多轉過來這麼多：眼球才看得完整，不會被帽緣擋掉一半 */
const TURN = 0.26
/** 站在撞得到的範圍（lord.ts）的前半邊，長長的下襬拖在後面：在畫面邊上也看得到整個人；胸口比中間低一點，尖帽子和眼球才不會被畫面上緣切掉 */
const LEAD = 8
const DOWN = 6.5

// ── 粗的布 ──
/** 一圈幾個點、從領口到下襬幾排；前幾排黏在身上 */
const NC = 16
const NR = 10
const PIN = 2
/** 一排一排的樣子（公尺；從胸口算起）：多高、前面多遠、後面多遠、左右多寬。領口藏在兜帽裡，肩膀寬寬斜斜的（撐得起那頂大兜帽），下襬往後拖得很長 */
const SHAPE = [
  [10.6, 1.6, 3.4, 2.6],
  [9, 6.4, 5.8, 8.2],
  [5.8, 8, 7.2, 10],
  [2, 8, 8.2, 10],
  [-2, 7.6, 10, 9.2],
  [-6, 7.4, 12.4, 9.4],
  [-9.8, 8.4, 17, 10.8],
  [-13.2, 10.4, 23.5, 12.6],
  [-16.2, 13.5, 31.5, 14.4],
  [-18.8, 17.5, 41, 16.2],
] as const
/** 後面拖著的那一段浮起來：離身體超過幾公尺開始、每公尺抬多高 */
const TRAIL = [8, 0.3] as const
/** 每一排多想回到原本的樣子（越下面越隨便） */
const HOLD = [0, 0, 44, 24, 14, 9.5, 7.4, 6.2, 5.3, 4.6] as const
/** 水的阻力：點的速度多快變成水的速度（每秒）；快到每秒幾公尺以後不再變大多少（往下衝的時候布才不會整個翻上來） */
const DRAG = 5
const DRAG_V = 11
const SINK = 1.6
/** 往前彎的時候繞著多高的地方彎（公尺） */
const PIVOT = -20
/** 仰頭大叫（flee.ts）的時候頭抬多高、身體往後仰多少（弧度） */
const HOWL = [1, 0.16] as const
/** 送船（ride.ts）：往上、往下游的時候頭看著要去的地方抬多高；身體本來往前彎多少、往前游的時候多彎、往上游的時候往後仰、捲起來蓄力的時候縮回去多少（弧度） */
const SWIM = [0.42, 0.1, 0.14, 0.2, 0.16] as const
/** 送船的時候水最多往後沖多快（公尺／秒）：照真的速度沖的話，一下快一下慢，整件斗篷會甩到頭上，觸手也跟著從布裡穿出來 */
const STREAM = 14

const RF = new Float64Array(NC * NR)
const RY = new Float64Array(NC * NR)
const RL = new Float64Array(NC * NR)
/** 每個點往外的方向（身體的座標） */
const OF = new Float64Array(NC * NR)
const OY = new Float64Array(NC * NR)
const OL = new Float64Array(NC * NR)
/** 到上一排、到同一排下一個點原本多長 */
const LV = new Float64Array(NC * NR)
const LH = new Float64Array(NC * NR)
for (let j = 0; j < NR; j++) {
  const [y, front, back, wide] = SHAPE[j]
  for (let i = 0; i < NC; i++) {
    const a = (i / NC) * TAU + Math.PI // 第 0 欄在正後面：花紋的接縫看不到
    const k = j * NC + i
    RF[k] = 0.5 * (front - back) + 0.5 * (front + back) * Math.cos(a)
    RL[k] = wide * Math.sin(a)
    RY[k] = y + TRAIL[1] * Math.max(0, -RF[k] - TRAIL[0])
  }
}
for (let j = 0; j < NR; j++) {
  for (let i = 0; i < NC; i++) {
    const k = j * NC + i
    const e = j * NC + ((i + 1) % NC)
    const w = j * NC + ((i + NC - 1) % NC)
    const u = Math.max(0, j - 1) * NC + i
    const d = Math.min(NR - 1, j + 1) * NC + i
    LH[k] = Math.hypot(RF[e] - RF[k], RY[e] - RY[k], RL[e] - RL[k])
    if (j > 0) LV[k] = Math.hypot(RF[u] - RF[k], RY[u] - RY[k], RL[u] - RL[k])
    const [af, ay, al] = [RF[e] - RF[w], RY[e] - RY[w], RL[e] - RL[w]]
    const [bf, by, bl] = [RF[d] - RF[u], RY[d] - RY[u], RL[d] - RL[u]]
    const [nf, ny, nl] = [ay * bl - al * by, al * bf - af * bl, af * by - ay * bf]
    const q = Math.hypot(nf, ny, nl) || 1
    OF[k] = nf / q
    OY[k] = ny / q
    OL[k] = nl / q
  }
}
const COS_C = Float64Array.from({ length: NC }, (_, i) => Math.cos((i / NC) * TAU + Math.PI))
const SIN_C = Float64Array.from({ length: NC }, (_, i) => Math.sin((i / NC) * TAU + Math.PI))

// ── 細的網子 ──
/** 斗篷：一圈幾欄、幾排 */
export const FC = 96
export const FR = 30
/** 兜帽：一圈幾欄、幾排（從兜帽的最裡面，繞過帽緣、頭頂、帽尾，垂下來攤在肩膀上） */
export const HC = 72
export const HR = 38
/** 兜帽的點從第幾個開始、一共幾個點 */
export const HOOD0 = FC * FR
export const NVERT = HOOD0 + HC * HR
/** 第幾排是帽緣的邊（前面的是兜帽裡面，只有眼球的火照得到） */
export const LIP = 6
/** 皺摺：一圈幾道（大的、小的；再小的只畫明暗，lordskin.ts）、跟著扭多少 */
export const FOLD = [9, 17, 37] as const
export const WARP = [1, 1.6, 2.6] as const

/**
 * 斗篷底下的觸手各跟著哪一欄（從正前方算起，正的往牠的左手邊；一左一右成對）。一條觸手一直貼在同一欄布的裡面：
 * 布怎麼甩、怎麼掀，它都跟著，從下襬底下才鑽出來，不會從布中間穿過去（使用者回報過）。guide、guideN 是那幾欄布在哪裡、往外的方向
 */
const LIMB = [5, -5, 14, -14, 23, -23, 32, -32, 41, -41] as const
export const LIMBS = LIMB.length
const LIMB_C = LIMB.map((k) => (FC / 2 + k + FC) % FC)
/** 那一欄的下襬往外是哪個方向（身體的座標，弧度；0 = 正前方） */
const LIMB_A = LIMB.map((k) => {
  const [, front, back, wide] = SHAPE[NR - 1]
  const a = (k / FC) * TAU
  return Math.atan2(Math.sin(a) / wide, Math.cos(a) / (0.5 * (front + back)))
})
/** 觸手把布頂起來一點（公尺）：越靠近下襬越貼著布，看得出底下有東西 */
const BULGE = 1.2
const BUMP = Float64Array.from({ length: FC * FR }, (_, k) => {
  const q = Math.floor(k / FC) / (FR - 1)
  const near = Math.min(...LIMB_C.map((c) => Math.abs(((k % FC) - c + 1.5 * FC) % FC - FC / 2)))
  return Math.exp(-((near / (3.6 - 1.4 * q)) ** 2)) * smoothstep(0.45, 0.85, q)
})

/** 布披在觸手上（drape）：離觸手至少多遠（公尺）；分成一塊幾欄 × 幾排，先看整塊碰不碰得到 */
const DRAPE = 0.35
const BLOCK_C = 8
const BLOCK_R = 5
const NBLOCK = (FC / BLOCK_C) * (FR / BLOCK_R)

/** 每一欄的角度（0 在正後面） */
const FA = Float64Array.from({ length: FC }, (_, c) => (c / FC) * TAU)
/** 兩倍、三倍、四倍角的 sin、cos：皺摺扭來扭去、小波浪用（一欄算一次，不用每個點都算 sin） */
const [S2, C2, S3, C3, S4, C4] = [2, 3, 4].flatMap((n) => [FA.map((a) => Math.sin(n * a)), FA.map((a) => Math.cos(n * a))])
/** 下襬破破爛爛的：這一欄只到幾成長 */
const HEM = Float64Array.from({ length: FC }, (_, c) => {
  const n = 0.5 + 0.5 * vnoise1(c * 0.93 + 3.1, 641)
  const s = 0.5 + 0.5 * vnoise1(c * 0.31 + 7.7, 642)
  return 1 - 0.13 * n * n - 0.1 * smoothstep(0.62, 0.95, s)
})
/** B 樣條（三次）的四個權重 */
const spline = (t: number, out: Float64Array, o: number): void => {
  const t2 = t * t
  const t3 = t2 * t
  out[o] = (1 - 3 * t + 3 * t2 - t3) / 6
  out[o + 1] = (4 - 6 * t2 + 3 * t3) / 6
  out[o + 2] = (1 + 3 * t + 3 * t2 - 3 * t3) / 6
  out[o + 3] = t3 / 6
}
const CI = new Int32Array(FC)
const CW = new Float64Array(4 * FC)
for (let c = 0; c < FC; c++) {
  const u = (c * NC) / FC
  CI[c] = Math.floor(u)
  spline(u - CI[c], CW, 4 * c)
}
const RI = new Int32Array(FC * FR)
const RW = new Float64Array(4 * FC * FR)
for (let c = 0; c < FC; c++) {
  for (let m = 0; m < FR; m++) {
    const v = (NR - 1) * (m / (FR - 1)) * HEM[c]
    const k = m * FC + c
    RI[k] = Math.min(NR - 2, Math.floor(v))
    spline(v - RI[k], RW, 4 * k)
  }
}
/** 觸手的根部每一步都要算（hem），等不到畫之前的 weave：那一欄的下襬、往上三排的地方，各是粗的布每一排的幾成 */
const ROOT_W = new Float64Array(2 * LIMBS * NR)
for (let n = 0; n < LIMBS; n++) {
  for (let e = 0; e < 2; e++) {
    const k = (FR - 1 - 3 * e) * FC + LIMB_C[n]
    const o = (2 * n + e) * NR
    for (let q = 0; q < 4; q++) {
      const j = RI[k] + q - 1
      if (j < NR) ROOT_W[o + j] += RW[4 * k + q]
      else {
        // 最下面多出來的那一排是照最後兩排往外延長的（ends）
        ROOT_W[o + NR - 1] += 2 * RW[4 * k + q]
        ROOT_W[o + NR - 2] -= RW[4 * k + q]
      }
    }
  }
}
/** 觸手在斗篷裡面離布多遠（公尺，再加上自己的粗細） */
export const UNDER = 0.7

/** 皺摺多深（公尺）：領口淺、下襬深；繞著身體、往下襬跑的小波浪 */
const DEEP1 = Float64Array.from({ length: FR }, (_, m) => 0.12 + 1.5 * smoothstep(0.02, 0.9, m / (FR - 1)))
const DEEP2 = Float64Array.from({ length: FR }, (_, m) => 0.12 + 0.75 * smoothstep(0.1, 0.9, m / (FR - 1)))
const RIPPLE = Float64Array.from({ length: FR }, (_, m) => 1.1 * smoothstep(0.35, 1, m / (FR - 1)))

/**
 * 兜帽的剪裁（公尺；從頭的中間算起），一列是一圈，中間的排數照這幾圈抹順：
 *   第幾排｜頂端：往前、往上｜兩側：往前、往上、多寬｜胸口那一點：往前、往上｜上面、下面多尖（1 是圓的，越大越尖）
 * 以前是一圈一圈的橢圓收成一顆蛋，使用者說太圓。現在像一顆頭戴著帽子（使用者給的圖）：第 6 排是帽緣，上面罩出來蓋住眼球的頭頂，
 * 下面托住眼球（牠沒有脖子：空一截的話像浮在洞裡，使用者回報過）；第 4 排貼著眼球的邊，裡面一圈都沒有空隙；頂端往後拉出一個尖；
 * 胸口那一點降得比兩側快很多，摺就垂成一大片一大片的 U 字形；最下面攤開來披在肩膀上
 */
const HOOD = [
  [0, -5, 1.4, -5, 1.4, 0.2, -5, 1.2, 1, 1],
  [2, -3.4, 5.6, -3.4, 1.2, 4.4, -3.4, -3, 1, 1],
  [4, 0.9, 7.5, 0.9, 1.2, 6.1, 0.9, -4.7, 1, 1],
  [6, 8.6, 6.8, 4.6, -0.6, 7.6, 6.8, -4.3, 1.1, 0.95],
  [7, 9.2, 7.7, 4.6, -0.8, 8.4, 7.7, -4.9, 1.1, 0.95],
  [9.5, 7.8, 9.3, 2.8, -1.6, 9.1, 8.4, -6.4, 1.15, 1],
  [13, 3.4, 11, 0, -2.9, 9.4, 9, -8.6, 1.25, 1],
  [16.5, -2.4, 12, -2.2, -4.4, 9.6, 9.2, -11, 1.4, 1],
  [18.5, -5.2, 11.2, -3.2, -5.4, 9.9, 9.1, -12.4, 1.35, 1],
  [22, -8.8, 7, -4.3, -7.4, 10.7, 8.7, -14.7, 1.2, 0.98],
  [26, -10.8, 0.6, -4.4, -9.6, 12, 8.1, -17, 1.05, 0.95],
  [31, -12.2, -7.2, -3.8, -12.2, 13.2, 7.3, -19.4, 0.95, 0.9],
  [37, -13.8, -16.8, -3.4, -16, 13.8, 6.4, -22, 0.92, 0.88],
] as const
/** 頭的中間在身體的哪裡（往前、往上） */
export const HEAD = [3.8, 18] as const
/** 從第幾排開始慢慢貼到斗篷上、貼好；多高以下才貼（從身體算起：肩膀上面的布是懸空的，貼過去會被吸進領口）；離斗篷幾公尺 */
const ONTO = [23, 36] as const
const ONTO_Y = [10, 6.5] as const
const ONTO_OFF = [1.8, 0.9] as const
/** 兜帽大概攤到斗篷的幾成高：這下面是它的影子（lordskin.ts） */
export const HEM_S = 0.34

/** 剪裁的第 k 個數字，在第 m 排是多少（兩圈中間平順地接起來） */
const cut = (m: number, k: number): number => {
  let i = 0
  while (i < HOOD.length - 2 && HOOD[i + 1][0] <= m) i++
  const slope = (j: number): number => {
    const a = HOOD[Math.max(0, j - 1)]
    const b = HOOD[Math.min(HOOD.length - 1, j + 1)]
    return (b[k] - a[k]) / (b[0] - a[0])
  }
  const [a, b] = [HOOD[i], HOOD[i + 1]]
  const h = b[0] - a[0]
  const u = (m - a[0]) / h
  return a[k] * (1 + 2 * u) * (1 - u) ** 2 + slope(i) * h * u * (1 - u) ** 2 + b[k] * u * u * (3 - 2 * u) + slope(i + 1) * h * u * u * (u - 1)
}
/** 兜帽的每個點（頭的座標）、往外的方向 */
const BF = new Float64Array(HC * HR)
const BV = new Float64Array(HC * HR)
const BL = new Float64Array(HC * HR)
const NF = new Float64Array(HC * HR)
const NV = new Float64Array(HC * HR)
const NL = new Float64Array(HC * HR)
/** 每個點多跟著身體（不跟著頭）、多跟著帽尾、貼在斗篷上幾成 */
const TO_BODY = new Float64Array(HC * HR)
const TO_TAIL = new Float64Array(HC * HR)
const TO_CAPE = new Float64Array(HC * HR)
/** 貼在斗篷的幾成高：跟剪裁一樣高的地方，才會順順接下去 */
const CAPE_S = new Float64Array(HC * HR)
/**
 * 垂墜的摺：RING 順著帽緣一道一道（從頭頂兩邊垂下來，往胸口那一點收緊；帽子比頭大，多出來的布就是這樣垂的），
 * PLEAT 直的（攤在肩膀上往下掉）。各是第幾道（弧度）、多深（公尺）
 */
const RING = new Float64Array(HC * HR)
const RING_D = new Float64Array(HC * HR)
const PLEAT = new Float64Array(HC * HR)
const PLEAT_D = new Float64Array(HC * HR)
/** 一道摺隔幾排、一圈幾道 */
const RING_N = 5.6
const PLEAT_N = 12
for (let m = 0; m < HR; m++) {
  const [, ft, vt, fs, vs, wide, fb, vb, pt, pb] = HOOD[0].map((_, k) => cut(m, k))
  for (let c = 0; c < HC; c++) {
    const k = m * HC + c
    // 0 在胸口正中間（1/4 圈是牠的左邊、半圈是頭頂和背後）
    const a = (c / HC) * TAU - Math.PI / 2
    const s = Math.sin(a)
    const u = Math.cos(a)
    // 帽緣不是整整齊齊的一條線
    const rag = 0.55 * vnoise1(Math.abs(c - HC / 2) * 0.61 + 2.3, 644) * smoothstep(LIP - 2, LIP, m) * (1 - smoothstep(LIP, LIP + 3, m))
    BF[k] = fs + 0.5 * (ft - fb) * s + (0.5 * (ft + fb) - fs) * s * s + rag
    BV[k] = vs + 0.5 * (vt - vb) * s + (0.5 * (vt + vb) - vs) * s * s
    BL[k] = Math.sign(u) * wide * Math.abs(u) ** (s > 0 ? pt : pb)
    const chest = smoothstep(-0.15, -0.95, s)
    TO_BODY[k] = Math.max(smoothstep(19, 31, m), 0.75 * chest * smoothstep(3, 9, m))
    TO_TAIL[k] = smoothstep(12, 20, m) * (1 - smoothstep(25, 33, m)) * smoothstep(0.1, 0.95, s)
    const y = HEAD[1] + BV[k]
    let j = 0
    while (j < NR - 2 && SHAPE[j + 1][0] > y) j++
    const h = clamp((SHAPE[j][0] - y) / (SHAPE[j][0] - SHAPE[j + 1][0]), 0, 1)
    CAPE_S[k] = clamp((j + h) / (NR - 1), 0.03, 0.5)
    // 離斗篷的表面多遠（一圈當成橢圓）：太近、陷進去的也要貼上去，不然布會先縮進去再翻出來，變成一個口袋
    const [, front, back, side] = SHAPE[j].map((v, q) => v + (SHAPE[j + 1][q] - v) * h)
    const ef = (BF[k] + HEAD[0] - 0.5 * (front - back)) / (0.5 * (front + back))
    const el = BL[k] / side
    const e = Math.hypot(ef, el)
    const gap = (e - 1) * (Math.hypot(BF[k] + HEAD[0] - 0.5 * (front - back), BL[k]) / Math.max(e, 1e-6))
    TO_CAPE[k] = Math.max(smoothstep(ONTO[0], ONTO[1], m), m > LIP + 2 ? smoothstep(3, 1.2, gap) : 0) * smoothstep(ONTO_Y[0], ONTO_Y[1], y)
    RING[k] = (TAU * (m - LIP)) / RING_N + 1.1 * Math.sin(2 * a + 0.7) + 0.7 * Math.sin(3 * a + 2)
    RING_D[k] = 1.5 * smoothstep(LIP + 1, LIP + 5, m) * (1 - smoothstep(20, 31, m)) * smoothstep(0.86, 0.1, s) * (0.7 + 0.3 * smoothstep(-1.02, -0.6, s))
    PLEAT[k] = PLEAT_N * a + 0.9 * Math.sin(0.22 * m + 1) + 1.7 * Math.sin(2 * a + 1) + 1.2 * Math.sin(3 * a + 0.4)
    PLEAT_D[k] = 1.25 * smoothstep(17, 36, m) * (0.25 + 0.75 * smoothstep(-1, -0.5, s))
  }
}
for (let m = 0; m < HR; m++) {
  for (let c = 0; c < HC; c++) {
    const k = m * HC + c
    const e = m * HC + ((c + 1) % HC)
    const w = m * HC + ((c + HC - 1) % HC)
    const u = Math.max(0, m - 1) * HC + c
    const d = Math.min(HR - 1, m + 1) * HC + c
    const [af, av, al] = [BF[e] - BF[w], BV[e] - BV[w], BL[e] - BL[w]]
    const [bf, bv, bl] = [BF[d] - BF[u], BV[d] - BV[u], BL[d] - BL[u]]
    const [nf, nv, nl] = [av * bl - al * bv, al * bf - af * bl, af * bv - av * bf]
    const q = Math.hypot(nf, nv, nl) || 1
    NF[k] = nf / q
    NV[k] = nv / q
    NL[k] = nl / q
  }
}

export class LordCloth {
  /** 身體（胸口）在哪裡、面向哪邊；頭面向哪邊、抬多少；往前彎多少 */
  bx = 0
  by = 0
  yaw = Math.PI / 2
  head = Math.PI / 2
  nod = 0
  lean = 0
  /** 仰頭大叫幾成（lord.ts 被打跑的時候設） */
  howl = 0
  /** 送船：看著前面游幾成、往前（牠面向的那一邊）和往上各幾成、蓄力縮起來幾成（甩出去的時候是負的；lord.ts 送船的時候設） */
  swim = 0
  swimF = 0
  swimV = 0
  crouch = 0
  /** 被打跑、衝走的時候：布、觸手跟著身體一起搬（lord.ts 設；送船的時候一定是） */
  bolt = false
  private yawV = 0
  private headV = 0
  /** 帽尾面向哪邊（慢半拍、會甩過頭）；垂下來的布被水帶到哪裡（公尺） */
  private tail = Math.PI / 2
  private tailV = 0
  private readonly sway = new Float64Array(3)
  private readonly swayV = new Float64Array(3)
  private readonly yawL = new Float64Array(NR)
  /** 身體往上、往右多快（公尺／秒，平滑過） */
  rise = 0
  run = 0
  private on = false
  /** 斗篷底下的觸手（跟著布一起一步一步走） */
  readonly arms = new LordArms()
  /** 每一條觸手往畫面的左邊（-1）還是右邊（1）擺：正對鏡頭的話往前伸只看得到一根柱子。轉身經過正中間的時候慢慢甩過去 */
  readonly swing = new Float64Array(LIMBS)

  private readonly x = new Float64Array(NC * NR)
  private readonly y = new Float64Array(NC * NR)
  private readonly z = new Float64Array(NC * NR)
  private readonly vx = new Float64Array(NC * NR)
  private readonly vy = new Float64Array(NC * NR)
  private readonly vz = new Float64Array(NC * NR)
  private readonly ox = new Float64Array(NC * NR)
  private readonly oy = new Float64Array(NC * NR)
  private readonly oz = new Float64Array(NC * NR)

  /** 牠又出現了：布從原本的樣子開始 */
  reset(): void {
    this.on = false
  }
  get ready(): boolean {
    return this.on
  }

  /**
   * 走一步。(x, y) 牠在哪裡（撞得到的範圍的中間）、(tx, ty) 船在哪裡、mad 多瘋（越瘋彎得越低、越往船壓過來）、
   * reach 觸手伸向船幾成、hold 正在用觸手送船
   */
  step(t: number, dt: number, x: number, y: number, tx: number, ty: number, mad: number, reach = 0, hold = false): void {
    // 船在哪一邊就面向哪一邊；在正上方、正下方的時候正對鏡頭
    const turn = clamp((tx - x) / 26, -1, 1)
    const want = Math.PI / 2 - turn * (Math.PI / 2 - REST) + 0.1 * Math.sin(t * 0.37)
    const look = Math.PI / 2 - turn * (Math.PI / 2 - REST - TURN) + 0.12 * Math.sin(t * 0.53 + 1)
    const { howl, swim } = this
    const nod = mix(clamp(Math.atan2(ty - y + DOWN - HEAD[1], Math.max(18, Math.abs(tx - x))), -0.5, 0.35) * 0.55, SWIM[0] * this.swimV, swim) * (1 - howl) + HOWL[0] * howl + 0.04 * Math.sin(t * 0.61)
    const bow = SWIM[1] + SWIM[2] * this.swimF - SWIM[3] * this.swimV - SWIM[4] * this.crouch
    const lean = mix(0.05 + 0.13 * mad, bow, swim) * (1 - howl) - HOWL[1] * howl + 0.03 * Math.sin(t * 0.29)
    const n = Math.max(1, Math.ceil(dt * 60 - 1e-6))
    const h = dt / n
    if (!this.on) {
      this.yaw = want
      this.head = look
      this.nod = nod
      this.lean = lean
      this.yawV = this.headV = this.tailV = this.rise = this.run = 0
      this.tail = look
      this.sway.fill(0)
      this.swayV.fill(0)
      this.yawL.fill(want)
      for (let n = 0; n < LIMBS; n++) this.swing[n] = Math.cos(want + LIMB_A[n]) < 0 ? -1 : 1
    }
    const wx = x + (LEAD * Math.cos(this.yaw)) / Math.cos(REST) + 1.2 * Math.sin(t * 0.31)
    const wy = y - DOWN + Math.sin(t * 0.43)
    const dx = wx - this.bx
    const dy = wy - this.by
    // 一下子換到很遠的地方（從另一邊再出現、除錯）：整塊布跟著搬，不要被扯成一條線
    const jump = this.on && (Math.abs(dx) > 5 || Math.abs(dy) > 5)
    if (!this.on || jump) {
      for (let k = 0; k < this.x.length; k++) {
        this.x[k] += dx
        this.y[k] += dy
      }
      this.arms.move(dx, dy)
      this.bx = wx
      this.by = wy
      this.rise = this.run = 0
    }
    if (!this.on) {
      this.on = true
      for (let j = 0; j < NR; j++) for (let i = 0; i < NC; i++) this.rest(j, i, true)
      this.arms.step(this, t, 1, tx, ty, reach, hold, true)
    }
    if (!(dt > 0)) return
    const x0 = this.bx
    const y0 = this.by
    this.rise += ((wy - y0) / dt - this.rise) * Math.min(1, 6 * dt)
    this.run += ((wx - x0) / dt - this.run) * Math.min(1, 6 * dt)
    // 送船、衝走：布跟著牠一起搬，只留 STREAM 那麼快的水。一半照這一步真的走多快：只照慢慢跟上的算，每一下衝出去布都先被猛扯、再整片彈到頭上
    const v = (Math.sqrt(this.rise * this.rise + this.run * this.run) + Math.sqrt((wx - x0) ** 2 + (wy - y0) ** 2) / dt) / 2
    const along = hold || this.bolt ? 1 - STREAM / Math.max(STREAM, v) : 0
    for (let k = 1; k <= n; k++) {
      // 轉身：有慣性，會稍微轉過頭再回來；頭先轉
      this.yawV += (7 * (want - this.yaw) - 4.4 * this.yawV) * h
      this.yaw += this.yawV * h
      this.headV += (15 * (look - this.head) - 6.6 * this.headV) * h
      this.head += this.headV * h
      this.tailV += (24 * (this.head - this.tail) - 4 * this.tailV) * h
      this.tail += this.tailV * h
      this.hang(t - dt + k * h, h)
      // 平常慢慢點頭；大叫是一下子往後仰
      this.nod += (nod - this.nod) * Math.min(1, (2 + 7 * howl) * h)
      this.lean += (lean - this.lean) * Math.min(1, (2 + 5 * howl + 4 * swim) * h)
      this.bx = x0 + ((wx - x0) * k) / n
      this.by = y0 + ((wy - y0) * k) / n
      if (along > 0) {
        for (let i = 0; i < this.x.length; i++) {
          this.x[i] += (along * (wx - x0)) / n
          this.y[i] += (along * (wy - y0)) / n
        }
      }
      this.sub(t - dt + k * h, h)
      this.arms.step(this, t - dt + k * h, h, tx, ty, reach, hold, false)
    }
  }

  /** 第 n 條觸手（根部多粗）從哪裡鑽出來（還沒照透視）：out = 根部（在布的裡面）x y z、往哪個方向 x y z、下襬往外是哪邊 x z */
  hem(n: number, r: number, out: Float64Array): void {
    const { x, y, z } = this
    const c = LIMB_C[n]
    // 下襬、從上面三排到下襬、沿著下襬往下一欄
    let hx = 0
    let hy = 0
    let hz = 0
    let tx = 0
    let ty = 0
    let tz = 0
    let ex = 0
    let ey = 0
    let ez = 0
    for (let j = 0; j < NR; j++) {
      const a = ROOT_W[2 * n * NR + j]
      const b = ROOT_W[(2 * n + 1) * NR + j]
      if (a === 0 && b === 0) continue
      for (let p = 0; p < 4; p++) {
        const k = j * NC + ((CI[c] + p + NC - 1) % NC)
        const w = CW[4 * c + p]
        hx += a * w * x[k]
        hy += a * w * y[k]
        hz += a * w * z[k]
        tx += (a - b) * w * x[k]
        ty += (a - b) * w * y[k]
        tz += (a - b) * w * z[k]
      }
      const k = j * NC + CI[c]
      const e = j * NC + ((CI[c] + 1) % NC)
      ex += a * (x[e] - x[k])
      ey += a * (y[e] - y[k])
      ez += a * (z[e] - z[k])
    }
    const nx = ey * tz - ez * ty
    const ny = ez * tx - ex * tz
    const nz = ex * ty - ey * tx
    const q = (r + UNDER) / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1)
    const l = 1 / (Math.sqrt(tx * tx + ty * ty + tz * tz) || 1)
    const e = 1 / (Math.sqrt(ex * ex + ez * ez) || 1)
    out[0] = hx - nx * q
    out[1] = hy - ny * q
    out[2] = hz - nz * q
    out[3] = tx * l
    out[4] = ty * l
    out[5] = tz * l
    out[6] = ez * e
    out[7] = -ex * e
  }

  /** 兜帽多出來的布掛在頭上晃：牠往哪邊游，布就往反方向拖，停下來會晃過頭 */
  private hang(t: number, h: number): void {
    const { sway, swayV } = this
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? this.run : k === 1 ? this.rise : 0
      const to = clamp(-0.13 * v, -2.4, 2.4) + (k === 1 ? 0.35 : 0.6) * Math.sin(t * (0.57 + 0.13 * k) + 2 * k)
      swayV[k] += (20 * (to - sway[k]) - 3.4 * swayV[k]) * h
      sway[k] += swayV[k] * h
    }
  }

  private readonly to = new Float64Array(3)
  /** 第 j 排第 i 個點原本應該在哪裡（to）；put：直接放過去 */
  private rest(j: number, i: number, put: boolean): void {
    const k = j * NC + i
    const c = Math.cos(this.yawL[j])
    const s = Math.sin(this.yawL[j])
    const cl = Math.cos(this.lean)
    const sl = Math.sin(this.lean)
    const f = RF[k] * cl + (RY[k] - PIVOT) * sl
    const u = PIVOT + (RY[k] - PIVOT) * cl - RF[k] * sl
    const { to } = this
    to[0] = this.bx + c * f - s * RL[k]
    to[1] = this.by + u
    to[2] = s * f + c * RL[k]
    if (put) {
      this.x[k] = to[0]
      this.y[k] = to[1]
      this.z[k] = to[2]
      this.vx[k] = this.vy[k] = this.vz[k] = 0
    }
  }

  private sub(t: number, h: number): void {
    const { x, y, z, vx, vy, vz, ox, oy, oz, yawL, bx, by, rise } = this
    yawL[0] = yawL[1] = this.yaw
    // 越下面越慢跟上：轉身的時候布一層一層地捲過去
    for (let j = PIN; j < NR; j++) yawL[j] += (yawL[j - 1] - yawL[j]) * Math.min(1, 9 * h)
    for (let n = 0; n < LIMBS; n++) {
      const c = Math.cos(yawL[NR - 1] + LIMB_A[n])
      const to = Math.abs(c) > 0.12 ? Math.sign(c) : Math.sign(this.swing[n])
      this.swing[n] += (to - this.swing[n]) * Math.min(1, 2.5 * h)
    }
    const cl = Math.cos(this.lean)
    const sl = Math.sin(this.lean)
    // 水：慢慢換方向的流，加上一陣一陣從領口往下襬跑的波浪
    const ux = 1.7 * Math.sin(t * 0.23) + 0.9 * Math.sin(t * 0.61 + 2)
    const uy = 0.8 * Math.sin(t * 0.31 + 1)
    const uz = 1.6 * Math.sin(t * 0.19 + 4) + 0.8 * Math.sin(t * 0.47)
    const gust = 0.95 + 0.55 * vnoise1(t * 0.21, 643)
    // 往下沉的時候水從底下灌進來把斗篷撐開，往上的時候貼在身上
    const blow = clamp(-0.5 * rise, -3, 7)
    for (let j = 0; j < NR; j++) {
      const c = Math.cos(yawL[j])
      const s = Math.sin(yawL[j])
      const S = j / (NR - 1)
      const amp = gust * S ** 1.1
      for (let i = 0; i < NC; i++) {
        const k = j * NC + i
        const f = RF[k] * cl + (RY[k] - PIVOT) * sl
        const l = RL[k]
        const X = bx + c * f - s * l
        const Y = by + PIVOT + (RY[k] - PIVOT) * cl - RF[k] * sl
        const Z = s * f + c * l
        ox[k] = x[k]
        oy[k] = y[k]
        oz[k] = z[k]
        if (j < PIN) {
          x[k] = X
          y[k] = Y
          z[k] = Z
          continue
        }
        const push = amp * (6.4 * Math.sin(5.6 * S - 1.7 * t + 1.5 * SIN_C[i] + 0.8 * COS_C[i]) + 3.1 * Math.sin(10.5 * S - 3 * t + 2.2 * COS_C[i] - 1.7 * SIN_C[i])) + blow * S
        const nx = c * OF[k] - s * OL[k]
        const nz = s * OF[k] + c * OL[k]
        const side = 2.4 * S * Math.sin(3.4 * S - 0.9 * t + 2 * COS_C[i])
        const K = HOLD[j]
        let ax = vx[k] + K * (X - x[k]) * h
        let ay = vy[k] + (K * (Y - y[k]) - SINK) * h
        let az = vz[k] + K * (Z - z[k]) * h
        const wx = ux * S + nx * push - nz * side - ax
        const wy = uy * S + OY[k] * push - ay
        const wz = uz * S + nz * push + nx * side - az
        const q = 1 - Math.exp((-DRAG * h) / (1 + Math.sqrt(wx * wx + wy * wy + wz * wz) / DRAG_V))
        ax += wx * q
        ay += wy * q
        az += wz * q
        x[k] += ax * h
        y[k] += ay * h
        z[k] += az * h
      }
    }
    for (let it = 0; it < 3; it++) this.tie()
    this.keepOut()
    for (let k = PIN * NC; k < x.length; k++) {
      vx[k] = (x[k] - ox[k]) / h
      vy[k] = (y[k] - oy[k]) / h
      vz[k] = (z[k] - oz[k]) / h
    }
  }

  /** 布拉不長：相鄰的點超過原本的長度就拉回來，太擠也推開一點 */
  private tie(): void {
    for (let j = PIN; j < NR; j++) {
      // 跟上一排（上面的是固定的話只動下面的）
      const up = j > PIN ? 0.5 : 0
      for (let i = 0; i < NC; i++) {
        const b = j * NC + i
        this.pull(b - NC, b, LV[b] * 0.72, LV[b] * 1.05, up)
      }
      for (let i = 0; i < NC; i++) {
        const a = j * NC + i
        this.pull(a, i === NC - 1 ? a - NC + 1 : a + 1, LH[a] * 0.5, LH[a] * 1.16, 0.5)
      }
    }
  }

  private pull(a: number, b: number, lo: number, hi: number, ka: number): void {
    const { x, y, z } = this
    const dx = x[b] - x[a]
    const dy = y[b] - y[a]
    const dz = z[b] - z[a]
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 <= hi * hi && d2 >= lo * lo) return
    const d = Math.sqrt(d2) || 1e-6
    const q = (d - clamp(d, lo, hi)) / d
    x[a] += dx * q * ka
    y[a] += dy * q * ka
    z[a] += dz * q * ka
    x[b] -= dx * q * (1 - ka)
    y[b] -= dy * q * (1 - ka)
    z[b] -= dz * q * (1 - ka)
  }

  /** 布不會穿過裡面的身體（一根直的柱子） */
  private keepOut(): void {
    const { x, y, z, yawL } = this
    for (let j = PIN; j < NR; j++) {
      const c = Math.cos(yawL[j])
      const s = Math.sin(yawL[j])
      const mid = Math.max(-4, 0.5 * (SHAPE[j][1] - SHAPE[j][2]))
      const R = 0.7 * Math.min(SHAPE[j][1], SHAPE[j][3])
      for (let i = 0; i < NC; i++) {
        const k = j * NC + i
        const u = y[k] - this.by
        const f = mid * Math.cos(this.lean) + (u - PIVOT) * Math.sin(this.lean)
        const dx = x[k] - this.bx - c * f
        const dz = z[k] - s * f
        const d2 = dx * dx + dz * dz
        if (d2 >= R * R) continue
        const q = R / (Math.sqrt(d2) || 1e-6)
        x[k] = this.bx + c * f + dx * q
        z[k] = s * f + dz * q
      }
    }
  }

  // ── 畫之前 ───────────────────────────────────────────────────────
  /** 細的網子：在哪裡（已經照透視放大縮小；z 往鏡頭）、往外的方向、皺摺扭多少（弧度）。前 HOOD0 個是斗篷，後面的是兜帽 */
  readonly px = new Float64Array(NVERT)
  readonly py = new Float64Array(NVERT)
  readonly pz = new Float32Array(NVERT)
  readonly nx = new Float32Array(NVERT)
  readonly ny = new Float32Array(NVERT)
  readonly nz = new Float32Array(NVERT)
  readonly pw = new Float32Array(NVERT)
  private readonly mx = new Float64Array(FC * (NR + 2))
  private readonly my = new Float64Array(FC * (NR + 2))
  private readonly mz = new Float64Array(FC * (NR + 2))
  /** 觸手跟著的那幾欄：一條 FR 個點（從領口到下襬），還沒加皺摺、還沒照透視 */
  readonly guide = new Float64Array(3 * LIMBS * FR)
  readonly guideN = new Float64Array(3 * LIMBS * FR)
  /** 那幾欄的下襬往外的方向（x、z）：整件斗篷都在這條線的裡面 */
  readonly hemN = new Float64Array(2 * LIMBS)
  /** 每一圈的中間（FR 個點）：布被水壓到一邊的時候，裡面的東西也跟著靠過去 */
  readonly core = new Float64Array(3 * FR)
  /** 每一塊布的範圍（x0、x1、y0、y1、z0、z1） */
  private readonly box = new Float64Array(6 * NBLOCK)
  /** 算好的是哪一刻的（兩個版本比的時候同一格會叫兩次） */
  private woven = NaN

  /** 算細的網子。接著把觸手排好、布披上去（drape），最後 finish。t 沒變就不用再算（回傳 false） */
  weave(t: number): boolean {
    if (this.woven === t) return false
    this.woven = t
    const { x, y, z, mx, my, mz, px, py, pz, pw } = this
    // 一圈一圈抹圓（上下各多一排，照最後兩排往外延長）
    for (let j = 0; j < NR; j++) {
      for (let c = 0; c < FC; c++) {
        const i = CI[c]
        const a = j * NC + ((i + NC - 1) % NC)
        const b = j * NC + i
        const d = j * NC + ((i + 1) % NC)
        const e = j * NC + ((i + 2) % NC)
        const o = 4 * c
        const k = (j + 1) * FC + c
        mx[k] = CW[o] * x[a] + CW[o + 1] * x[b] + CW[o + 2] * x[d] + CW[o + 3] * x[e]
        my[k] = CW[o] * y[a] + CW[o + 1] * y[b] + CW[o + 2] * y[d] + CW[o + 3] * y[e]
        mz[k] = CW[o] * z[a] + CW[o + 1] * z[b] + CW[o + 2] * z[d] + CW[o + 3] * z[e]
      }
    }
    this.ends(mx)
    this.ends(my)
    this.ends(mz)
    for (let k = 0; k < HOOD0; k++) {
      const a = RI[k] * FC + (k % FC)
      const b = a + FC
      const d = b + FC
      const e = d + FC
      const o = 4 * k
      px[k] = RW[o] * mx[a] + RW[o + 1] * mx[b] + RW[o + 2] * mx[d] + RW[o + 3] * mx[e]
      py[k] = RW[o] * my[a] + RW[o + 1] * my[b] + RW[o + 2] * my[d] + RW[o + 3] * my[e]
      pz[k] = RW[o] * mz[a] + RW[o + 1] * mz[b] + RW[o + 2] * mz[d] + RW[o + 3] * mz[e]
    }
    this.normals(0, FC, FR)
    const { nx, ny, nz, guide, guideN, hemN, core, box } = this
    for (let n = 0, o = 0; n < LIMBS; n++) {
      for (let k = LIMB_C[n]; k < HOOD0; k += FC, o += 3) {
        guide[o] = px[k]
        guide[o + 1] = py[k]
        guide[o + 2] = pz[k]
        guideN[o] = nx[k]
        guideN[o + 1] = ny[k]
        guideN[o + 2] = nz[k]
      }
      // 下襬在這裡往哪邊是外面（水平的；看左右各 6 欄，不要被破爛的邊影響）
      const e = NR * FC + ((LIMB_C[n] + 6) % FC)
      const w = NR * FC + ((LIMB_C[n] + FC - 6) % FC)
      const hx = mz[e] - mz[w]
      const hz = mx[w] - mx[e]
      const h = Math.hypot(hx, hz) || 1
      hemN[2 * n] = hx / h
      hemN[2 * n + 1] = hz / h
    }
    core.fill(0)
    for (let o = 0; o < guide.length; o++) core[o % core.length] += guide[o] / LIMBS
    // 皺摺：往外、往裡推一點，再算一次方向
    for (let m = 0; m < FR; m++) {
      const q = m / (FR - 1)
      const b1 = 3.1 * q + 0.23 * t
      const b2 = 5.3 * q - 0.71 * t + 1
      const b3 = 9.5 * q - 2.3 * t
      const s1 = 1.15 * Math.sin(b1)
      const c1 = 1.15 * Math.cos(b1)
      const s2 = 0.75 * Math.sin(b2)
      const c2 = 0.75 * Math.cos(b2)
      const s3 = RIPPLE[m] * Math.sin(b3)
      const c3 = RIPPLE[m] * Math.cos(b3)
      for (let c = 0; c < FC; c++) {
        const k = m * FC + c
        const a = FA[c]
        const w = S2[c] * c1 + C2[c] * s1 + S3[c] * c2 - C3[c] * s2
        pw[k] = w
        const b = BUMP[k]
        const d = (DEEP1[m] * (Math.abs(Math.cos(0.5 * (FOLD[0] * a + WARP[0] * w))) - 0.62) +
          DEEP2[m] * (Math.abs(Math.cos(0.5 * (FOLD[1] * a + WARP[1] * w))) - 0.62) + S4[c] * c3 + C4[c] * s3) * (1 - 0.75 * b) + BULGE * b
        px[k] += nx[k] * d
        py[k] += ny[k] * d
        pz[k] += nz[k] * d
      }
    }
    for (let b = 0; b < box.length; b += 6) {
      box[b] = box[b + 2] = box[b + 4] = Infinity
      box[b + 1] = box[b + 3] = box[b + 5] = -Infinity
    }
    for (let k = 0; k < HOOD0; k++) {
      const b = 6 * (Math.floor(k / (FC * BLOCK_R)) * (FC / BLOCK_C) + Math.floor((k % FC) / BLOCK_C))
      if (px[k] < box[b]) box[b] = px[k]
      if (px[k] > box[b + 1]) box[b + 1] = px[k]
      if (py[k] < box[b + 2]) box[b + 2] = py[k]
      if (py[k] > box[b + 3]) box[b + 3] = py[k]
      if (pz[k] < box[b + 4]) box[b + 4] = pz[k]
      if (pz[k] > box[b + 5]) box[b + 5] = pz[k]
    }
    return true
  }

  /**
   * 布披在一截觸手上（頭 a、尾 b，還沒照透視）：陷進去的點沿著布的方向頂出來，看起來像底下有東西，不會被戳破。
   * inside：在斗篷裡面的一律往外頂；外面的看布在它的哪一邊
   */
  drape(ax: number, ay: number, az: number, ar: number, bx: number, by: number, bz: number, br: number, inside: boolean): void {
    const { px, py, pz, nx, ny, nz, box } = this
    const R = Math.max(ar, br) + DRAPE
    const x0 = Math.min(ax, bx) - R
    const x1 = Math.max(ax, bx) + R
    const y0 = Math.min(ay, by) - R
    const y1 = Math.max(ay, by) + R
    const z0 = Math.min(az, bz) - R
    const z1 = Math.max(az, bz) + R
    const dx = bx - ax
    const dy = by - ay
    const dz = bz - az
    const l2 = dx * dx + dy * dy + dz * dz || 1
    for (let b = 0; b < NBLOCK; b++) {
      const o = 6 * b
      if (box[o] > x1 || box[o + 1] < x0 || box[o + 2] > y1 || box[o + 3] < y0 || box[o + 4] > z1 || box[o + 5] < z0) continue
      const at = Math.floor(b / (FC / BLOCK_C)) * BLOCK_R * FC + (b % (FC / BLOCK_C)) * BLOCK_C
      for (let m = 0; m < BLOCK_R; m++) {
        for (let k = at + m * FC, e = k + BLOCK_C; k < e; k++) {
          const u = clamp(((px[k] - ax) * dx + (py[k] - ay) * dy + (pz[k] - az) * dz) / l2, 0, 1)
          const ex = px[k] - ax - dx * u
          const ey = py[k] - ay - dy * u
          const ez = pz[k] - az - dz * u
          const r = ar + (br - ar) * u + DRAPE
          const d = r * r - ex * ex - ey * ey - ez * ez
          if (d <= 0) continue
          // 沿著布往外的方向走多遠才離開觸手
          const h = ex * nx[k] + ey * ny[k] + ez * nz[k]
          const out = inside || h > 0 ? Math.sqrt(h * h + d) - h : -Math.sqrt(h * h + d) - h
          px[k] += nx[k] * out
          py[k] += ny[k] * out
          pz[k] += nz[k] * out
        }
      }
    }
  }

  /** 布的位置定了：算方向、兜帽，再照透視放大縮小 */
  finish(t: number): void {
    const { px, py, pz } = this
    this.normals(0, FC, FR)
    this.cowl(t)
    this.normals(HOOD0, HC, HR)
    for (let k = 0; k < NVERT; k++) {
      const s = CAM / (CAM - pz[k])
      px[k] = this.bx + (px[k] - this.bx) * s
      py[k] = this.by + (py[k] - this.by) * s
    }
  }

  /** 最上面、最下面多一排 */
  private ends(m: Float64Array): void {
    for (let c = 0; c < FC; c++) {
      m[c] = 2 * m[FC + c] - m[2 * FC + c]
      m[(NR + 1) * FC + c] = 2 * m[NR * FC + c] - m[(NR - 1) * FC + c]
    }
  }

  private readonly on3 = new Float64Array(3)
  /**
   * 兜帽：照剪裁（HOOD）加上垂墜的摺，帽緣跟著頭、帽尾慢半拍、下面跟著身體，最後幾排貼到斗篷上。
   * pw 在這裡是摺痕多深（0 凹進去、1 凸出來）：明暗用（lordskin.ts 的 hoodAt）
   */
  private cowl(t: number): void {
    const { px, py, pz, pw, on3, sway } = this
    const cl = Math.cos(this.lean)
    const sl = Math.sin(this.lean)
    // 脖子跟著身體彎，頭自己轉
    const hf = HEAD[0] * cl + (HEAD[1] - PIVOT) * sl
    const X = this.bx + Math.cos(this.yaw) * hf
    const Y = this.by + PIVOT + (HEAD[1] - PIVOT) * cl - HEAD[0] * sl
    const Z = Math.sin(this.yaw) * hf
    for (let m = 0; m < HR; m++) {
      const slow = 0.4 * Math.sin(t * 0.5 + 0.2 * m)
      const onto = clamp((m - ONTO[0]) / (HR - 1 - ONTO[0]), 0, 1)
      for (let c = 0; c < HC; c++) {
        const i = m * HC + c
        const k = HOOD0 + i
        const ring = Math.abs(Math.cos(0.5 * (RING[i] + slow)))
        const pleat = Math.abs(Math.cos(0.5 * PLEAT[i]))
        const d = RING_D[i] * (ring - 0.62) + PLEAT_D[i] * (pleat - 0.62)
        pw[k] = (1 - Math.min(1, 1.1 * RING_D[i]) * (1 - smoothstep(0.12, 0.9, ring))) * (1 - Math.min(1, 1.05 * PLEAT_D[i]) * (1 - smoothstep(0.12, 0.9, pleat)))
        const f = BF[i] + NF[i] * d
        const v = BV[i] + NV[i] * d
        const l = BL[i] + NL[i] * d
        const kb = TO_BODY[i]
        const kt = TO_TAIL[i]
        const nod = this.nod * (1 - kb) - this.lean
        const cn = Math.cos(nod)
        const sn = Math.sin(nod)
        const f1 = f * cn - v * sn
        const v1 = f * sn + v * cn
        const yaw = this.head + (this.yaw - this.head) * kb + (this.tail - this.head) * kt * (1 - kb)
        const cy = Math.cos(yaw)
        const sy = Math.sin(yaw)
        const w = kt + 0.22 * (1 - kb) * smoothstep(LIP - 2, LIP + 6, m)
        let x = X + cy * f1 - sy * l + sway[0] * w
        let y = Y + v1 + sway[1] * w
        let z = Z + sy * f1 + cy * l + sway[2] * w
        const q = TO_CAPE[i]
        if (q > 0) {
          this.onCloth((c / HC) * TAU, CAPE_S[i], ONTO_OFF[0] + (ONTO_OFF[1] - ONTO_OFF[0]) * onto + d, on3)
          x += (on3[0] - x) * q
          y += (on3[1] - y) * q
          z += (on3[2] - z) * q
        }
        px[k] = x
        py[k] = y
        pz[k] = z
      }
    }
  }

  /**
   * 露在外面的觸手離下襬那一圈至少 R 公尺（從底下過的不管）：太近、或伸到斗篷裡面、上面的話讓開（直接改 px、py、pz 的第 i 個，room 的第 i 個是 R）。
   * 本來就在布底下的往下讓，在外面的往外讓。看的是布現在真的在哪裡，所以下襬飄起來、甩過去的時候也碰不到
   */
  shove(px: Float64Array, py: Float64Array, pz: Float64Array, i: number, room: Float64Array): void {
    const { x: X, y: Y, z: Z } = this
    const x = px[i]
    const y = py[i]
    const z = pz[i]
    const R = room[i]
    let d2 = Infinity
    let qx = 0
    let qy = 0
    let qz = 0
    let inside = false
    for (let b = (NR - 1) * NC, a = b + NC - 1; b < NR * NC; a = b++) {
      const dx = X[b] - X[a]
      const dz = Z[b] - Z[a]
      const k = clamp(((x - X[a]) * dx + (z - Z[a]) * dz) / (dx * dx + dz * dz || 1), 0, 1)
      const ex = X[a] + dx * k
      const ez = Z[a] + dz * k
      const e2 = (x - ex) * (x - ex) + (z - ez) * (z - ez)
      if (e2 < d2) {
        d2 = e2
        qx = ex
        qz = ez
        qy = Y[a] + (Y[b] - Y[a]) * k
      }
      if (Z[a] > z !== Z[b] > z && x < X[a] + (dx * (z - Z[a])) / dz) inside = !inside
    }
    const under = qy - y
    if (under >= R) return
    const far = under > 0 ? Math.sqrt(R * R - under * under) : R
    const d = Math.sqrt(d2)
    if (!inside && d >= far) return
    if (inside && R - under < far + d) py[i] = qy - R
    else {
      const s = (inside ? -far : far) / Math.max(d, 1e-6)
      px[i] = qx + (x - qx) * s
      pz[i] = qz + (z - qz) * s
    }
  }

  /** 兜帽朝哪裡：在畫面上往右、往上幾成（正對鏡頭都是 0） */
  get faceX(): number {
    return Math.cos(this.head) * Math.cos(this.nod - this.lean)
  }
  get faceY(): number {
    return Math.sin(this.nod - this.lean)
  }

  /** 頭的座標 → 世界（還沒照透視），放在 to */
  headTo(f: number, v: number, l: number): Float64Array {
    const { to } = this
    const cn = Math.cos(this.nod - this.lean)
    const sn = Math.sin(this.nod - this.lean)
    const f1 = f * cn - v * sn
    const v1 = f * sn + v * cn
    const cl = Math.cos(this.lean)
    const sl = Math.sin(this.lean)
    // 脖子跟著身體彎，頭自己轉
    const hf = HEAD[0] * cl + (HEAD[1] - PIVOT) * sl
    const c = Math.cos(this.head)
    const s = Math.sin(this.head)
    to[0] = this.bx + Math.cos(this.yaw) * hf + c * f1 - s * l
    to[1] = this.by + PIVOT + (HEAD[1] - PIVOT) * cl - HEAD[0] * sl + v1
    to[2] = Math.sin(this.yaw) * hf + s * f1 + c * l
    return to
  }

  /** 斗篷上的一點（weave 以後）：離正前方幾弧度（正的往牠的左手邊）、從領口到下襬幾成，往外離開布幾公尺；out = 畫面上的位置、z */
  onCloth(a: number, s: number, off: number, out: Float64Array): void {
    const { px, py, pz, nx, ny, nz } = this
    const c = (((0.5 + a / TAU) % 1) + 1) % 1 * FC
    const m = clamp(s, 0, 1) * (FR - 1)
    const c0 = Math.floor(c) % FC
    const m0 = Math.min(FR - 2, Math.floor(m))
    const u = c - Math.floor(c)
    const v = m - m0
    const c1 = (c0 + 1) % FC
    out[0] = out[1] = out[2] = 0
    for (let q = 0; q < 4; q++) {
      const k = (m0 + (q >> 1)) * FC + (q & 1 ? c1 : c0)
      const w = (q & 1 ? u : 1 - u) * (q >> 1 ? v : 1 - v)
      out[0] += w * (px[k] + off * nx[k])
      out[1] += w * (py[k] + off * ny[k])
      out[2] += w * (pz[k] + off * nz[k])
    }
  }

  /** 兜帽上的一點（weave 以後）：第幾欄（0 是胸口，正的往牠的左手邊）、第幾排，往外離開布幾公尺；out = 畫面上的位置、z */
  onHood(c: number, m: number, off: number, out: Float64Array): void {
    const { px, py, pz, nx, ny, nz } = this
    const c0 = Math.floor(c)
    const m0 = Math.min(HR - 2, Math.floor(m))
    out[0] = out[1] = out[2] = 0
    for (let q = 0; q < 4; q++) {
      const k = HOOD0 + (m0 + (q >> 1)) * HC + ((((c0 + (q & 1)) % HC) + HC) % HC)
      const w = (q & 1 ? c - c0 : 1 - c + c0) * (q >> 1 ? m - m0 : 1 - m + m0)
      out[0] += w * (px[k] + off * nx[k])
      out[1] += w * (py[k] + off * ny[k])
      out[2] += w * (pz[k] + off * nz[k])
    }
  }

  /** 照透視放大縮小：out = 畫面上的位置、z；回傳放大幾倍 */
  see(x: number, y: number, z: number, out: Float64Array): number {
    const s = CAM / (CAM - z)
    out[0] = this.bx + (x - this.bx) * s
    out[1] = this.by + (y - this.by) * s
    out[2] = z
    return s
  }

  /** 一塊網子每個點往外的方向（一圈頭尾相接；每一欄往下是下一排） */
  private normals(at: number, C: number, R: number): void {
    const { px, py, pz, nx, ny, nz } = this
    for (let m = 0; m < R; m++) {
      const up = m > 0 ? C : 0
      const dn = m < R - 1 ? C : 0
      for (let c = 0; c < C; c++) {
        const k = at + m * C + c
        const e = c === C - 1 ? k - C + 1 : k + 1
        const w = c === 0 ? k + C - 1 : k - 1
        const ax = px[e] - px[w]
        const ay = py[e] - py[w]
        const az = pz[e] - pz[w]
        const bx = px[k + dn] - px[k - up]
        const by = py[k + dn] - py[k - up]
        const bz = pz[k + dn] - pz[k - up]
        const x = ay * bz - az * by
        const y = az * bx - ax * bz
        const z = ax * by - ay * bx
        const q = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
        nx[k] = x * q
        ny[k] = y * q
        nz[k] = z * q
      }
    }
  }
}
