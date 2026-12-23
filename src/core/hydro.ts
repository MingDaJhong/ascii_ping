/**
 * 船身的流體力學：照真的物理算水讓船身轉（熱泉、噴發柱的水流，火山彈、衝擊波打在船身的一頭）。
 *
 * 細長體的切片理論（strip theory）：船身沿著長邊切成 NSTRIP 段，每一段像一截橫著被水沖的圓柱：
 * - 阻力 = ½ ρ Cd D Δu × v|v|（v：垂直船身的相對流速，D：這一段的直徑，Δu：這一段多長）
 * - 每一段的力 × 離重心多遠，加起來是讓船身轉的力矩；除以轉動慣量是角加速度
 * - 質量、重心、轉動慣量照船身真的形狀（sub.ts 的 hullHalf）積分：潛航的潛艇浮力剛好等於重量（質量 = ρ × 排水體積），
 *   在水裡橫著動、轉的時候還要帶著旁邊的水一起動（附加質量，細長的圓柱 Ca = 1）
 * - 扳回來的力：浮心在重心上面 BG 公尺，斜 θ 的時候力矩 m g BG sin θ（鐘擺）
 *
 * 船身上下、前後怎麼動還是 world.ts 原本的手感（THRUST、LIFT、VDRAG…；碰撞、推力照平的），
 * 這裡只管畫面上的俯仰（被噴斜）怎麼轉。指揮塔不算：水從下面往上沖的時候是沿著它的高度流過去，擋到的只有它的厚度
 */
import { BODY_MID } from './level/plan'
import { HULL_R, hullHalf, U_BOW, U_STERN } from './sub'

/** 海水的密度（kg/m³）、重力加速度 */
export const RHO = 1025
export const GRAV = 9.81
/**
 * 船身橫著被水沖的阻力係數。圓柱橫流在雷諾數 10⁶～10⁷（流速幾到二十幾 m/s、直徑 7 公尺）大約 0.6～1.2，
 * 潛艇操縱性的橫流阻力（crossflow drag）常用 0.8～1.2：取 1
 */
export const CD = 1
/** 附加質量係數：細長的圓柱橫著動、轉，要帶著跟自己一樣體積的水一起動（Ca = 1） */
export const CA = 1
/**
 * 浮心在重心上面多高（公尺）：潛航的時候船身像吊在浮心上的鐘擺。潛艇潛航時大約 0.3～0.5 公尺：取 0.4。
 * 很小（船身 32 公尺長），所以潛艇的俯仰很軟：自己擺一次要半分鐘以上，被水流推一頭很容易就翹起來
 */
export const BG = 0.4
/**
 * 船身順著長邊被水沖（從船頭、船尾那邊來的水）的阻力係數（照正面的圓面積算）：流線型的船身大約 0.1。
 * 橫著沖的阻力大很多（CD × 側面的面積）：船身平平的時候，旁邊亂流的水只擦過船頭，幾乎推不動
 */
export const CD_AX = 0.1
/**
 * 俯仰的阻尼跟開多快有關（水平舵、船身在往前開的時候擋住轉動）：潛艇操縱性的 M'q（無因次），
 * 光船身大約 0.007、加上指揮塔和舵大約 0.016：取 0.01。往前開 10 m/s 的時候每秒大約少掉四成的轉速
 */
export const MQ = 0.01
/**
 * 水平舵（船尾 + 指揮塔的兩對）：潛艇靠它保持水平（光靠 BG 的鐘擺太軟，被推斜了要十幾秒才回來，還會晃到另一邊）。
 * 扳回來的力矩 = ½ ρ U² × 面積 × 升力係數 × 離重心多遠：開得越快越有力，停著的時候沒有用（只剩鐘擺）。
 * 面積大約是船長 × 船寬的 2.6%（6 m²）、舵打到底的升力係數 1、裝在離重心 14 公尺的地方
 */
export const PLANE_A = 6
export const PLANE_CL = 1
export const PLANE_ARM = 14
/**
 * 船身斜太多的話水平舵失速：船是平平地往前開的（遊戲裡斜了也照平的開），斜 θ 的話水從斜 θ 的方向打在舵上，
 * 舵打到底（25° 左右）再加上失速前的 10° 也擋不回來：斜 PLANE_STALL（弧度，35°）以上就沒有用，
 * 往前開擋住轉動的阻尼（M'q，大部分是舵跟尾翼的）也跟著沒了。所以小的晃動開著船就扳回來，
 * 斜很多的水平舵救不了，要靠緊急吹除（blow）
 */
export const PLANE_STALL = 0.6
/** 舵手（自動駕駛）多快反應：照臨界阻尼把船身扳回來，大約一秒（舵的力不夠的時候就是打到底） */
export const PLANE_W = 1
/** 船身切成幾段（每段 4 公尺，中間在 -14、-10、…、14） */
export const NSTRIP = 8

const DU = (U_BOW - U_STERN) / NSTRIP
/** 每一段的中間（船身的座標 u，船頭是正的） */
export const STRIP_U = new Float64Array(NSTRIP)
/** 每一段橫著被沖的阻力：½ ρ Cd × 投影面積（N / (m/s)²） */
export const STRIP_C = new Float64Array(NSTRIP)
/** 每一段的阻力佔全部的幾成（水流平均起來多快照這個算） */
export const STRIP_W = new Float64Array(NSTRIP)
/** 每一段的阻力作用在哪裡、離重心多遠（公尺，船頭那邊是正的） */
export const STRIP_R = new Float64Array(NSTRIP)

// 照船身的形狀積分（每段切 200 片）：體積、重心（浮力的中心，潛艇配平的時候重心在它正下方）、轉動慣量
const FINE = 200
let vol = 0
let mom = 0
const area = new Float64Array(NSTRIP)
const arm = new Float64Array(NSTRIP)
for (let i = 0; i < NSTRIP; i++) {
  STRIP_U[i] = U_STERN + DU * (i + 0.5)
  for (let j = 0; j < FINE; j++) {
    const u = U_STERN + DU * (i + (j + 0.5) / FINE)
    const r = hullHalf(u)
    const du = DU / FINE
    vol += Math.PI * r * r * du
    mom += Math.PI * r * r * u * du
    area[i] += 2 * r * du
    arm[i] += 2 * r * u * du
  }
}
/** 重心在船身的哪裡（u，公尺） */
export const U_G = mom / vol
/** 質量（kg）：潛航的時候浮力等於重量 */
export const MASS = RHO * vol
let inertia = 0
for (let j = 0; j < NSTRIP * FINE; j++) {
  const u = U_STERN + (DU / FINE) * (j + 0.5)
  const r = hullHalf(u)
  const du = DU / FINE
  // 每一片：自己（帶著的水一起）繞重心轉 + 圓盤繞自己的直徑轉（只有船身自己，水不跟著）
  inertia += RHO * Math.PI * r * r * du * ((1 + CA) * (u - U_G) ** 2 + (r * r) / 4)
}
/** 俯仰的轉動慣量（kg·m²，含附加質量） */
export const I_PITCH = inertia
/** 上下動的質量（含附加質量）：火山彈、衝擊波的推力換成力用 */
export const M_HEAVE = (1 + CA) * MASS
let csum = 0
for (let i = 0; i < NSTRIP; i++) {
  STRIP_C[i] = 0.5 * RHO * CD * area[i]
  STRIP_R[i] = arm[i] / area[i] - U_G
  csum += STRIP_C[i]
}
for (let i = 0; i < NSTRIP; i++) STRIP_W[i] = STRIP_C[i] / csum
/** 斜 θ 的時候被扳回來的角加速度 = K_HS × sin θ（rad/s²）：m g BG / I */
export const K_HS = (MASS * GRAV * BG) / I_PITCH
/**
 * 「力 × 離重心多遠」換成角加速度：推船的加速度 a（m/s²，整艘一起算的那種）打在離重心 r 公尺的地方，
 * 船身轉的角加速度 = a × r × SPIN_K（= M_HEAVE / I_PITCH）
 */
export const SPIN_K = M_HEAVE / I_PITCH
/** 水平舵最多扳多大的角加速度（rad/s²）= PLANE_K × 開多快²：10 m/s 的時候跟鐘擺斜 90° 差不多，20 m/s 四倍 */
export const PLANE_K = (0.5 * RHO * PLANE_A * PLANE_CL * PLANE_ARM) / I_PITCH
/** 水平舵還有幾成力（0～1）：船身斜 ang 的時候（照船往前開的方向，也就是水平的） */
export const planeK = (ang: number): number => Math.max(0, 1 - Math.abs(ang) / PLANE_STALL)
/**
 * 水平舵這一下扳多少（rad/s²）：舵手照「離平衡的角度 err、角速度 om」打舵，最多 PLANE_K × u² × 還有幾成力（planeK）。
 * 平衡的角度是船裡的水決定的（進水的時候船尾往下垂）：舵只擋水流、撞擊這些外來的
 */
export function planes(err: number, om: number, u: number, k: number): number {
  const lim = PLANE_K * u * u * k
  const want = -(PLANE_W * PLANE_W * err + 2 * PLANE_W * om)
  return Math.max(-lim, Math.min(lim, want))
}
/**
 * 緊急吹除：斜太多的時候，用高壓空氣把低的那一頭的主壓艙水櫃的水吹掉，那一頭變輕、浮起來，把船扳平
 * （真的潛艇一頭栽下去的時候就是這樣救）。用的是氣瓶裡的高壓空氣，斷電、停機了一樣能吹；船員自己做，玩家不用按。
 * 沒有這個的話，被火山打在一頭、斜過 35°（水平舵失速）就只剩很軟的鐘擺，有時候整艘翻過去，二十幾秒才慢慢擺回來。
 * - 主壓艙水櫃大約是排水量的一成多，分前後兩組：一組 TANK_M，在離重心 TANK_ARM 公尺的地方（兩頭）
 * - 扳回來的力矩 = 吹掉的水有多重 × TANK_ARM × cos θ（浮力往上，船越直立力臂越短）
 * - 斜超過 BLOW_ON（弧度，30°：真的潛艇很少斜這麼多，再斜就是緊急狀況）才吹，扳到 BLOW_OFF 以內就停；
 *   閥打開到吹滿、關掉都要 BLOW_T 秒
 */
export const TANK_M = 0.06
export const TANK_ARM = 12
export const TANK_K = (TANK_M * MASS * GRAV * TANK_ARM) / I_PITCH
export const BLOW_ON = 0.52
export const BLOW_OFF = 0.05
export const BLOW_T = 1
/** 緊急吹除這一下扳多少（rad/s²）：跟水平舵一樣照臨界阻尼打，最多 TANK_K × |cos θ|（ang：船身斜多少、err：離平衡的角度、om：角速度） */
export function blow(ang: number, err: number, om: number): number {
  const lim = TANK_K * Math.abs(Math.cos(ang))
  const want = -(PLANE_W * PLANE_W * err + 2 * PLANE_W * om)
  return Math.max(-lim, Math.min(lim, want))
}
/** 往前開每 1 m/s，俯仰多多少阻尼（每秒）：M'q × ½ ρ L⁴ / I */
export const DAMP_U = (MQ * 0.5 * RHO * (U_BOW - U_STERN) ** 4) / I_PITCH
/**
 * 旁邊來的水（亂流）推船身：順著船身的阻力是橫著的幾成（CD_AX × 正面的面積 ÷ CD × 側面的面積）。
 * 船身斜 θ 的時候旁邊來的水有 sin θ 是橫著沖的：推的力 ∝ sin²θ + AXIAL × cos²θ
 */
const A_SIDE = (2 * csum) / (RHO * CD)
export const AXIAL = (CD_AX * Math.PI * HULL_R * HULL_R) / (CD * A_SIDE)

const v2 = (v: number): number => v * Math.abs(v)

/**
 * 第 i 段船身的中間（中心線上）在世界的哪裡：船在 (x, y)、畫面上斜 ang（繞 BODY_MID 轉，跟畫面一樣）、
 * 朝 kk（1 右、-1 左）
 */
export function stripAt(x: number, y: number, ang: number, kk: number, i: number, out: { x: number; y: number }): void {
  const u = kk * STRIP_U[i]
  const c = Math.cos(ang)
  const s = Math.sin(ang)
  out.x = x + u * c + BODY_MID * s
  out.y = y + BODY_MID + u * s - BODY_MID * c
}

/** 水流平均起來往上多快（m/s，照每一段的阻力加權）：船身上下照這個被帶著走（world.ts 的 VDRAG，跟海流一樣） */
export function meanFlow(wy: Float64Array): number {
  let w = 0
  for (let i = 0; i < NSTRIP; i++) w += STRIP_W[i] * wy[i]
  return w
}

/**
 * 水讓船身轉的角加速度（rad/s²，逆時針是正的 = 右邊那一頭往上）：每一段垂直船身的相對流速算阻力 × 離重心多遠。
 * 相對流速 = 這一段往上的水流 wy（垂直船身的那一份：× cos θ）− 船上下動 − 船身轉（離重心 r 的地方多了 ω r）。
 * 轉的那一份就是在靜水裡轉的阻力（轉得越快擋得越多，平方的）。
 * 減掉「整艘一樣的那一份」（平均的相對水流）的力矩：船頭船尾胖瘦不一樣，阻力的中心離重心 0.2 公尺，整艘一起被一樣快的水沖、
 * 一起上下動的時候會有一點點力矩，真的潛艇用水平舵、配平水櫃抵掉；遊戲裡的升降是直接上下平移（比真的潛艇快很多），
 * 不減的話一按 ↑ 就一直翹。所以整艘泡在一樣快的水流裡（噴發柱正中間）一點都不轉，只有船頭、船尾的水流不一樣才轉
 * vy：船往上多快（相對海流）；ang：船身斜多少；om：轉多快；kk：朝哪邊（1 右、-1 左，轉身的時候在中間）
 */
export function hullSpin(wy: Float64Array, vy: number, ang: number, om: number, kk: number): number {
  const c = Math.cos(ang)
  const bar = (meanFlow(wy) - vy) * c
  let tq = 0
  for (let i = 0; i < NSTRIP; i++) {
    const r = kk * STRIP_R[i]
    const dn = (wy[i] - vy) * c - om * r
    tq += r * STRIP_C[i] * (v2(dn) - v2(bar))
  }
  return tq / I_PITCH
}
