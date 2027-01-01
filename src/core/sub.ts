/**
 * 潛水艇。不是畫好的 ASCII 圖，是一個 3D 的模型：每個取樣點往畫面裡面打一條光線，看最先碰到潛水艇的哪個零件、
 * 那裡朝哪邊（法向量）、多亮，再跟畫面其他東西一起挑字。所以密度、畫質調高，潛水艇也跟著變細（鉚釘、焊縫、窗框在密的時候才看得到）；
 * 轉身的時候是真的在水裡轉過去：船頭（或船尾）轉向鏡頭，看得到圓圓的船頭、聲納罩、探照燈，或船尾的十字舵和整片螺旋槳。
 *
 * 座標（單位公尺）：
 * - 局部座標：u 沿著船身往船頭、v 往上、w 往右舷，原點在船身軸線的中間
 * - 畫面座標：X 往右、V 往上（已經去掉俯仰角；V 就是 v）、z 往鏡頭。鏡頭在很遠的前面（平行投影），每個取樣點的光線沿著 -z 走
 * - 偏航角 θ：SubPose.k = cos θ、kz = sin θ，船頭在畫面上的方向是 (k, kz)：k = 1 朝右、-1 朝左；kz = 1 船頭正對鏡頭、-1 船尾正對鏡頭。
 *   船頭朝右的時候右舷（w）朝著鏡頭，朝左的時候看到的是左舷
 *   局部 → 畫面：X = k·u − kz·w、z = kz·u + k·w；畫面 → 局部：u = k·X + kz·z、w = −kz·X + k·z
 * - 俯仰角是畫面上的旋轉（轉身轉到一半的時候是平的），世界座標 = 轉俯仰角(X, V)
 *
 * 光線的高度 V 固定（鏡頭是水平的），所以每個零件在這個高度切一刀都是 (u, w) 平面上的一個形狀（圓、橢圓、長方形、多邊形），
 * 光線在這個平面上是一條直線：找直線最先碰到哪個形狀就好，大部分有公式解。
 *
 * - 船身：旋轉體（截面是圓）。船頭是鈍的橢圓、中段是圓柱、船尾收成錐形接到螺旋槳的轂。
 *   半徑的平方 r(u)² 在這個高度切開是「|w| ≤ √(r² − V²)」，用牛頓法從外面往裡面逼近（船身是凸的，所以不會跳過頭）
 * - 甲板上的平台、艙口；指揮塔（截面是橢圓）、上面一排窗、兩側的聲納燈（自動聲納綠、手動紅）、從指揮塔伸出去的水平舵（往後掠的翼）
 * - 指揮塔上面：潛望鏡、天線（頂上一盞會閃的紅燈）、呼吸管：直立的圓柱
 * - 船尾：上下兩片垂直舵（上面那片頂上有白色閃光燈）、左右兩片水平舵（側面看是一條細線，從後面看是十字）、
 *   五片葉的螺旋槳（每片是斜斜的平板，繞著軸轉；轉快了糊成淡淡的一片圓盤）
 * - 船身上：一排暖色的舷窗（兩邊都有，其中一個接觸不良會閃）、焊縫、下半部的舊漆和鏽痕
 * - 船頭：聲納罩（發出 ping 的時候亮一下）、下面一盞探照燈（燈頭朝前，船頭轉向鏡頭的時候整個燈面亮在眼前）
 *
 * 打光照畫面固定的方向（從上面、偏右、朝著鏡頭來），所以轉身的時候亮面、高光在船身上滑過去，看得出是圓的。
 * 平常（朝右、朝左，沒在轉）不會動的部分先算成表（SubSprite），轉身那一秒多每個取樣點都現算。
 */
import { vnoise2 } from './noise'
import { MAT } from './grid'

export const HULL_R = 3.6
export const U_BOW = 16
export const U_STERN = -16
/** 船頭從哪裡開始收（橢圓）、船尾從哪裡開始收（錐形） */
export const BOW0 = 8
export const STERN0 = -7
/** 船頭的形狀：半徑² = R²(1 − e^BOW_P)，比橢圓（2）鈍一點 */
export const BOW_P = 2.2
/** 船尾收到剩幾成的半徑（接螺旋槳的轂） */
export const STERN_K = 0.15

/** 潛水艇現在的樣子（世界座標、姿勢、會動的東西） */
export interface SubPose {
  x: number
  y: number
  /** 俯仰角（弧度，逆時針；朝右的時候正的是船頭往上，朝左的時候負的是船頭往上） */
  pitch: number
  /** 船頭在畫面上往右多少（cos 偏航角）：1 朝右、-1 朝左，轉身的時候從一邊慢慢變到另一邊 */
  k: number
  /** 船頭往鏡頭多少（sin 偏航角）：平常 0；轉身的時候船頭轉向鏡頭是正的、船尾轉向鏡頭是負的 */
  kz: number
  /** 螺旋槳轉到哪裡（弧度）、轉多快（弧度／秒） */
  prop: number
  propSpeed: number
  /** 世界的時間（燈閃爍用） */
  t: number
  /** 探照燈的燈頭亮不亮（轉身的時候也亮：光錐畫不畫是 World.lamp 另外決定） */
  light: boolean
  /** 有沒有電（過熱停機的時候沒有：舷窗、窗、聲納燈、閃光燈全暗，只剩天線頂的紅燈快閃求救） */
  power: boolean
  /** 最近一次 ping 過了多久（秒；聲納罩亮一下） */
  pingAge: number
  /**
   * 打光要轉回來多少（弧度，已經算在 pitch 裡；0 = 不轉）：船身翹起來（被噴發柱推斜）的時候打光照世界的方向
   * （光從上面來），不然翹到垂直的時候從旁邊打光。不是 0 的時候不查表（表是平的打光）
   */
  flip: number
  /** 船殼的冰（0～1：冰殼蓋住多少船身）、纏在螺旋槳上的東西（0～1：纏得多嚴重） */
  ice: number
  snag: number
  /** 船殼的破洞：多大（半徑，公尺；0 = 沒有）、在船身的哪裡（局部座標 u、v）、補好了沒（1 = 焊上一塊補丁；沒寫是 0） */
  hole: number
  holeU: number
  holeV: number
  holeFix?: number
  /**
   * 橫向的裂縫，CRACKS 條（每條 4 個數：u、v、半長（0 = 沒有）、焊好了沒（1 = 一條焊道）；沒寫是沒有）：
   * 船殼破洞的是第 1、2 條（第 0 處是洞），船底裂開的三條都是。GPU 照這個排成 CRACKS 個 vec4（u_subCrack）
   */
  crack?: Float32Array
  /** 船殼上的電弧（0～1：碰到帶電的礦石閃一下、過載斷電的時候一直亂竄；World.zap；沒寫是 0） */
  zap?: number
  /** 船殼、船底被弄得多爛（0～1，World.dent、World.belly，不會消退；沒寫是 0）：刮痕、凹痕、破得很慘的撕裂。船底的只畫在下緣 */
  wear?: number
  belly?: number
  /**
   * 聲納能不能發（World.sonarReady；沒寫是 1）：1 可以；0 發不出去（沒電、當機、電壓干擾），船頭的聲納罩暗掉；
   * 中間是過載斷電開機以後重新啟動到哪裡（聲納罩慢慢亮回來，好了的那一下跳回原本的亮度）
   */
  sonar?: number
  /** 自動聲納開著沒有（沒寫是開著）：指揮塔上的聲納燈自動綠、手動紅，不用看儀表就知道 */
  auto?: boolean
}

/** 船身半徑的平方（u 超出船頭是負的；船尾 U_STERN 是平的，接螺旋槳的轂） */
function hullR2(u: number): number {
  const R2 = HULL_R * HULL_R
  if (u > BOW0) {
    const e = (u - BOW0) / (U_BOW - BOW0)
    return R2 * (1 - e * Math.pow(e, BOW_P - 1))
  }
  if (u < STERN0) {
    if (u < U_STERN) return -1
    const r = HULL_R * (STERN_K + (1 - STERN_K) * Math.sin(((u - U_STERN) / (STERN0 - U_STERN)) * (Math.PI / 2)))
    return r * r
  }
  return R2
}

/** 船身半徑的平方對 u 的斜率 */
function hullDR2(u: number): number {
  if (u > BOW0) {
    const e = (u - BOW0) / (U_BOW - BOW0)
    return (-HULL_R * HULL_R * BOW_P * Math.pow(e, BOW_P - 1)) / (U_BOW - BOW0)
  }
  if (u < STERN0) {
    const c = Math.PI / 2 / (STERN0 - U_STERN)
    const x = (u - U_STERN) * c
    const r = HULL_R * (STERN_K + (1 - STERN_K) * Math.sin(x))
    return 2 * r * HULL_R * (1 - STERN_K) * Math.cos(x) * c
  }
  return 0
}

/** 船身半徑的平方和斜率一次算（牛頓法每一步都要兩個）：平方回傳，斜率寫到 DR2 */
let DR2 = 0
function hullR2D(u: number): number {
  const R2 = HULL_R * HULL_R
  if (u > BOW0) {
    const e = (u - BOW0) / (U_BOW - BOW0)
    const p = Math.pow(e, BOW_P - 1)
    DR2 = (-R2 * BOW_P * p) / (U_BOW - BOW0)
    return R2 * (1 - e * p)
  }
  if (u < STERN0) {
    const c = Math.PI / 2 / (STERN0 - U_STERN)
    const x = (u - U_STERN) * c
    const r = HULL_R * (STERN_K + (1 - STERN_K) * Math.sin(x))
    DR2 = 2 * r * HULL_R * (1 - STERN_K) * Math.cos(x) * c
    return u < U_STERN ? -1 : r * r
  }
  DR2 = 0
  return R2
}

/** 船身的半徑（截面圓的半徑） */
export function hullHalf(u: number): number {
  if (u >= U_BOW || u <= U_STERN) return 0
  return Math.sqrt(hullR2(u))
}

/** 船身半徑至少 a（a ≥ 0）的那一段 u：寫到 SA～SB（a ≥ HULL_R 的話 SA > SB，沒有） */
let SA = 0
let SB = 0
function span(a: number): void {
  if (a >= HULL_R) {
    SA = 1
    SB = 0
    return
  }
  const q = a / HULL_R
  SB = BOW0 + (U_BOW - BOW0) * Math.pow(1 - q * q, 1 / BOW_P)
  SA = q <= STERN_K ? U_STERN : U_STERN + (STERN0 - U_STERN) * (2 / Math.PI) * Math.asin((q - STERN_K) / (1 - STERN_K))
}

// 甲板上的平台：船身上面 DECK_H 高、左右各 DECK_W 寬
export const DECK_U0 = -11.5
export const DECK_U1 = 10.5
export const DECK_W = 1.0
export const DECK_H = 0.3
// 艙口（圓的）
export const HATCH_U = -6.6
export const HATCH_R = 0.6
export const HATCH_H = 0.72

// 指揮塔：側面是梯形（前緣圓、後緣往後斜），截面是橢圓（左右各 SAIL_B 寬）
export const SAIL_TOP = HULL_R + 4.4
export const SAIL_U0 = -3.4 // 後緣（底）
export const SAIL_U1 = 4.8 // 前緣（底）
export const SAIL_T0 = -1.4 // 後緣（頂）
export const SAIL_T1 = 4.0 // 前緣（頂）
export const SAIL_ROUND = 0.9
export const SAIL_B = 1.05
/** 指揮塔的水平舵：高度、厚度（一半）、根部的前緣和後緣、往後掠多少（每往外 1 公尺）、伸出去多遠 */
export const PLANE_V = HULL_R + 2.4
export const PLANE_T = 0.22
export const FAIR_LE = 6.1
export const FAIR_TE = 2.6
export const FAIR_SWL = 0.55
export const FAIR_SWT = 0.5
export const FAIR_S = 3.2
/** 聲納燈在指揮塔兩側的位置（小小一顆，自動綠、手動紅。試過一排三格、照離下一次 ping 多久一格一格亮，使用者要小小一顆就好） */
export const NAV_U = 3.75
export const NAV_V = HULL_R + 1.2

// 船尾：水平舵（根部前緣、往後掠、後緣、伸出去多遠、厚度），垂直舵（後緣、上下的尖、前緣從哪裡斜到哪裡、厚度）
export const STERNP_LE = -11.3
export const STERNP_SW = 0.3
export const STERNP_TE = -15.9
export const STERNP_S = 4.4
export const STERNP_T = 0.26
export const RUD_TE = -15.6
export const RUD_TOP = 4.0
export const RUD_BOT = -3.5
export const RUD_T = 0.17
/** 閃光燈（上面那片垂直舵的頂上） */
export const STROBE_U = -15.2
export const STROBE_V = 3.72

/** 舷窗的位置 */
export const PORTS = [-10.2, -7.0, -3.8, -0.6, 2.6, 5.8]
export const PORT_V = 0.55
export const PORT_R = 0.46
export const RIM_R = 0.7

/** 螺旋槳：在哪裡、多大、幾片、每片斜多少（弧度） */
export const PROP_U = -16.75
export const PROP_R = 2.6
export const BLADES = 5
export const BLADE_PITCH = 0.6
/** 轉快了糊成的圓盤前後多厚（一半） */
export const BLUR_D = 0.55
/** 轂：從船尾的半徑往後收成錐形，尾端是圓的 */
export const HUB_U = -17.5
export const HUB_R0 = HULL_R * STERN_K
export const HUB_R1 = 0.24

/** 探照燈在船頭下面的位置（局部座標）、燈座（圓柱，後面是半個橢球） */
export const LAMP_U = 12.55
export const LAMP_V = -hullHalf(11.5) - 0.12
export const POD_U0 = 11.0
export const POD_U1 = 12.6
export const POD_R = 0.52
export const POD_BACK = 0.55
/** 聲納從哪裡發出來；聲納罩從哪裡開始 */
export const DOME_U = 15.2
export const DOME_U0 = 13.2

// 打光：光從上方偏右、朝著鏡頭來（畫面固定的方向，船轉的時候光不跟著轉）
export const LX = 0.35
export const LY = 0.75
export const LZ = 0.56
export const LN = Math.hypot(LX, LY, LZ)
export const HX = LX / LN
export const HY = LY / LN
export const HZ0 = LZ / LN + 1
export const HN = Math.hypot(HX, HY, HZ0)

/** shadeSub() 的結果 */
export const HIT = { v: 0, m: 0 }

/** 局部座標（w = 0 的那一面：船身的軸線、桅杆）→ 世界座標（寫到 out） */
export function toWorld(p: SubPose, u: number, v: number, out: { x: number; y: number }): void {
  const c = Math.cos(p.pitch)
  const s = Math.sin(p.pitch)
  const ku = p.k * u
  out.x = p.x + ku * c - v * s
  out.y = p.y + ku * s + v * c
}

/** 局部的範圍：u（螺旋槳的轂尾 → 船頭）、v（龍骨 → 天線頂）、最寬的 w（船尾的水平舵） */
export const BU0 = HUB_U - HUB_R1
export const BU1 = 16.4
export const BV0 = -4.6
export const BV1 = 12.4
const BW = STERNP_S // GPU 版直接用 STERNP_S

/** 潛水艇在世界座標裡的範圍（畫的時候只看這個框裡的取樣點）：x0、y0、x1、y1 寫到 out（每一格都要算，不要每次配一個陣列） */
export function subBounds(p: SubPose, out: Float64Array): void {
  // 畫面座標的框：船身沿著 k 投影，再加上最寬的地方沿著 kz 投影
  const a = BU0 * p.k
  const b = BU1 * p.k
  const ww = BW * Math.abs(p.kz)
  const X0 = Math.min(a, b) - ww
  const X1 = Math.max(a, b) + ww
  const cu = (X0 + X1) / 2
  const cv = (BV0 + BV1) / 2
  const hu = (X1 - X0) / 2
  const hv = (BV1 - BV0) / 2
  const c = Math.cos(p.pitch)
  const s = Math.sin(p.pitch)
  const cx = p.x + cu * c - cv * s
  const cy = p.y + cu * s + cv * c
  const ex = hu * Math.abs(c) + hv * Math.abs(s)
  const ey = hu * Math.abs(s) + hv * Math.abs(c)
  out[0] = cx - ex
  out[1] = cy - ey
  out[2] = cx + ex
  out[3] = cy + ey
}

/** 建表的時候（SubSprite）：會閃的東西一律標上它的材質，查表時看到這些材質就改成每格現算 */
let building = false

/** 會動、會閃的材質：查表查到這些就現算（舷窗、探照燈、聲納燈、閃光燈、窗） */
export const LIVE = new Uint8Array(64)
for (const m of [MAT.PORT, MAT.LAMP, MAT.NAV_R, MAT.NAV_G, MAT.STROBE, MAT.GLASS]) LIVE[m] = 1
export const NOTHING = 255
const STILL_R: SubPose = {
  x: 0, y: 0, pitch: 0, k: 1, kz: 0, prop: 0, propSpeed: 0, t: 0, light: true, power: true, pingAge: Infinity, flip: 0, ice: 0, snag: 0,
  hole: 0, holeU: 0, holeV: 0, zap: 0,
}
const STILL_L: SubPose = { ...STILL_R, k: -1 }
const STILLS: SubPose[] = [STILL_R, STILL_L]

// 表的範圍（局部座標；船尾後面的螺旋槳會轉，不放進表裡）
export const TU0 = U_STERN + 0.05
const TU1 = BU1
export const TV0 = BV0
const TV1 = BV1

/**
 * 潛水艇的表：沒在轉身的時候（朝右、朝左）不會動的部分（船身打光、焊縫、鏽、指揮塔…）照取樣點大小先算好，每 mps / 2 公尺一格。
 * 朝右、朝左各一張（光從畫面固定的方向來，朝左不是朝右的鏡像：亮面在船尾那邊）。
 * 畫的時候查表就好，只有螺旋槳、燈、舷窗、剛發完 ping 的聲納罩每格現算；轉身的時候整艘每格現算（shadeSub）。
 * 細節照取樣點大小決定（焊縫多粗、要不要畫鉚釘、污漬），所以密度、視窗大小變了（mps 變了）才重算
 */
export class SubSprite {
  private mps = -1
  private res = 1
  private nu = 0
  private nv = 0
  private val = new Float32Array(0)
  private mat = new Uint8Array(0)
  /** 兩張表各算好幾列（朝右、朝左）：一張算一次要二、三十毫秒，所以只先算現在朝的那邊，另一邊轉身的時候分幾格慢慢算 */
  private readonly rows = [0, 0]

  /** 密度、視窗大小變了（mps 變了）：重新配表，兩邊都還沒算 */
  private alloc(mps: number): void {
    this.mps = mps
    const res = (this.res = mps / 2)
    const nu = (this.nu = Math.ceil((TU1 - TU0) / res))
    const nv = (this.nv = Math.ceil((TV1 - TV0) / res))
    if (this.val.length < 2 * nu * nv) {
      this.val = new Float32Array(2 * nu * nv)
      this.mat = new Uint8Array(2 * nu * nv)
    }
    this.rows.fill(0)
  }

  /** 第 side 張表（0 朝右、1 朝左）再算最多 n 列；算完的時候 version 加 1（GPU 版重傳） */
  private fill(side: number, n: number): void {
    let b = this.rows[side]
    const { nu, nv, res, mps } = this
    if (b >= nv) return
    const end = Math.min(nv, b + n)
    const p = STILLS[side]
    building = true
    for (let k = (side * nv + b) * nu; b < end; b++) {
      const v = TV0 + (b + 0.5) * res
      for (let a = 0; a < nu; a++, k++) {
        // 朝左的表也用局部的 u 排：畫面上的 X = -u
        const u = TU0 + (a + 0.5) * res
        if (shadeSub(side & 1 ? -u : u, v, p, mps)) {
          this.val[k] = HIT.v
          this.mat[k] = HIT.m
        } else this.mat[k] = NOTHING
      }
    }
    building = false
    this.rows[side] = b
    if (b >= nv) this.version++
  }

  /**
   * 每一格畫潛水艇之前叫一次：現在朝的那一邊的表要算好；轉身的時候（不查表）每格算一點兩邊的表，
   * 大約 12 格算完一張（2.5× 每格 2 毫秒左右），轉完就有得查。船身翹起來的時候（不查表）每格算一點這一邊平的表
   * （放平以後要查）
   */
  prepare(p: SubPose, mps: number): void {
    if (mps !== this.mps) this.alloc(mps)
    const n = Math.ceil(this.nv / 12)
    if (p.flip !== 0) this.fill(p.k < 0 ? 1 : 0, n)
    else if (p.kz > 1e-6 || p.kz < -1e-6) {
      this.fill(0, n)
      this.fill(1, n)
    } else this.fill(p.k < 0 ? 1 : 0, Infinity)
  }

  /**
   * 表本身（GPU 版上傳成貼圖，查一樣的表；先叫 prepare）：每張 nu × nv 格、每 res 公尺一格，從 (TU0, TV0) 開始，
   * 兩張疊在一起：朝右、朝左各 nv 列（還沒算好的不會被查到）；mat 是 NOTHING 的不是潛水艇。
   * version：算好一張就加 1
   */
  table(): Readonly<SubTable> {
    const t = this.tab
    t.nu = this.nu
    t.nv = this.nv
    t.res = this.res
    t.val = this.val
    t.mat = this.mat
    t.version = this.version
    return t
  }

  private version = 0
  private readonly tab: SubTable = { nu: 0, nv: 0, res: 1, val: new Float32Array(0), mat: new Uint8Array(0), version: 0 }

  /** 跟 shadeSub() 一樣（畫面座標 X、V）：是潛水艇的話回傳 true，亮度、材質在 HIT */
  shade(X: number, V: number, p: SubPose, mps: number): boolean {
    const hit = this.shadeBody(X, V, p, mps)
    if (p.ice <= 0 && p.snag <= 0 && p.hole <= 0 && !(p.zap! > 0) && !hasCrack(p) && !(p.wear! > WEAR_SCR) && !(p.belly! > WEAR_SCR)) return hit
    // 冰殼、纏住的東西、破洞、電弧疊在上面（照局部座標：轉身、翻到一半的時候用命中點的 u；正側面看的時候 u 就是 X × k）
    const u = hit && (p.kz > 1e-6 || p.kz < -1e-6) ? HU : X * p.k
    return overlay(hit, u, V, p, mps)
  }

  private shadeBody(X: number, V: number, p: SubPose, mps: number): boolean {
    if (mps !== this.mps) this.alloc(mps)
    // 轉身中、翹起來（打光要轉回來）：整艘現算
    if (p.kz > 1e-6 || p.kz < -1e-6 || p.flip !== 0) return shadeSub(X, V, p, mps)
    const left = p.k < 0
    const side = left ? 1 : 0
    if (this.rows[side] < this.nv) this.fill(side, Infinity)
    const u = left ? -X : X
    if (u < TU0) return shadeSub(X, V, p, mps)
    const a = Math.floor((u - TU0) / this.res)
    const b = Math.floor((V - TV0) / this.res)
    if (a < 0 || b < 0 || a >= this.nu || b >= this.nv) return false
    const k = (side * this.nv + b) * this.nu + a
    const m = this.mat[k]
    if (m === NOTHING) return false
    if (LIVE[m] || (m === MAT.DOME && (p.pingAge < 1.6 || (p.sonar ?? 1) < 1))) return shadeSub(X, V, p, mps)
    HIT.v = this.val[k]
    HIT.m = m
    return true
  }
}

/** 纏在螺旋槳上的東西從哪裡到哪裡（局部 u）、多高（|v|） */
export const SNAG_U0 = BU0 + 0.05
export const SNAG_U1 = -11
export const SNAG_V = 4.6
/** 破洞：撕開翻起來的那一圈鐵皮多寬（公尺）、裂縫最長到洞的幾倍、補好以後的補丁多大（方的，一半的邊長是洞的幾倍） */
export const HOLE_EDGE = 0.32
export const CRACK_R = 2.8
export const PATCH_K = 1.4
/** 船身上最多幾條裂縫（船底裂開：三條） */
export const CRACKS = 3
/**
 * 船殼被撞得多爛（wear = World.dent；下緣還要看船底 belly = World.belly，見 wearAt）：越撞越破。只往裡面壞（變暗、刮花、凹下去），不往外長：
 * 畫面上的船身跟碰撞框差不多大（tests/level/ 查），往外長的話看起來會陷進岩壁。
 *   WEAR_SCR 以上   刮痕：沿著船身的細線（刮過岩壁、漆刮掉露出亮的鋼板），越破範圍越大
 *   WEAR_DENT 以上  凹痕：一塊一塊暗的（凹下去照不到光），上緣一條亮邊（彎起來的鋼板邊），越破越多越大
 *   WEAR_TEAR 以上  凹痕裡破了幾個黑的小洞（撕開了，還沒漏：漏的是破洞那三處）
 * 位置照雜訊（局部座標 u、v），越撞範圍越大、一樣的地方一直在（不會每次撞都換）；補好破洞降到 PATCH_LEFT（四成）只剩刮痕、小凹痕。
 * 刮痕至少半個取樣點寬（密度低也看得到），密度低的時候主要靠凹痕的大塊明暗
 */
export const WEAR_SCR = 0.12
export const WEAR_DENT = 0.35
export const WEAR_TEAR = 0.75
/** 船底的損傷畫在哪裡：BELLY_V 以下（局部座標 v），往下 BELLY_FADE 公尺慢慢變到最多 */
export const BELLY_V = -0.6
export const BELLY_FADE = 1.2

/**
 * 船殼上的電弧（zap 0～1）：每秒換 ZAP_HZ 次形狀（雜湊的種子跟著換：一下在這裡、一下在那裡，像電在船殼上亂竄）；
 * 雜訊的等高線（細的線，越強越粗），再用一層粗的雜訊遮掉一部分（弱的時候只有零星幾條）
 */
export const ZAP_HZ = 14

/**
 * 疊在船身上的東西（HIT 是船身原本的命中；hit = 有沒有打到）：
 * - 船殼的冰（ice 0～1）：雜訊決定哪裡先結（一塊一塊長大，到 1 整艘蓋滿），冰是白藍色的（MAT.ICE），保留一點船身的明暗
 * - 纏在螺旋槳上的東西（snag 0～1）：船尾到螺旋槳後面一團亂絲（MAT.DEBRIS），纏得越嚴重越密，螺旋槳外面也看得到
 * - 船殼的破洞（hole：半徑）：洞口照方向起伏（撕開的形狀），洞裡是黑的（灌滿了水）；外面一圈翻起來的鐵皮（撕開的地方露出
 *   亮的鋼板，比船殼亮：下半部是鏽色的舊漆，用鏽色的話看不出來），再外面幾條放射狀的裂縫（照方向的雜訊：同一個方向一整條，
 *   越外面越細）。冰殼上也看得到（冰被撞破了）。補好了（holeFix）是一塊方的補丁（比船殼暗一點的平鋼板），四邊一圈亮的焊道
 * - 破洞、船底的橫向裂縫（crack）：彎彎曲曲的一條（照 u 的雜訊上下偏），中間粗、兩頭細；裂開的時候中間黑的、上緣一條亮的
 *   撕開的邊，焊好了變成一條比船殼亮的焊道（一節一節的紋路）
 * 回傳這個取樣點是不是潛水艇（GLSL 的 subOverlay 照抄）
 */
function overlay(hit: boolean, u: number, v: number, p: SubPose, mps: number): boolean {
  if (p.snag > 0 && u > SNAG_U0 && u < SNAG_U1 && v > -SNAG_V && v < SNAG_V) {
    // 越往船尾越密：亂絲是雜訊的等高線（細的線），纏得越嚴重線越粗、越多條
    const f = (SNAG_U1 - u) / (SNAG_U1 - SNAG_U0)
    const n1 = vnoise2(u * 1.1 + v * 0.4, v * 1.6, 41)
    const n2 = vnoise2(u * 2.3, v * 0.9 - u * 0.5, 43)
    const w = (0.035 + 0.05 * p.snag) * f + 0.25 * mps * f
    const hv = Math.min(1, Math.abs(v) / (1.2 + 3.4 * f))
    if (hv < 1 && (Math.abs(n1 - 0.5) < w || Math.abs(n2 - 0.5) < w * 0.7 * p.snag)) {
      HIT.v = 0.24 + 0.16 * n2
      HIT.m = MAT.DEBRIS
      return true
    }
  }
  if (!hit) return false
  if (HIT.m === MAT.HULL || HIT.m === MAT.HULL_RUST) {
    const w = wearAt(v, p)
    if (w > WEAR_SCR) wear(u, v, w, mps)
  }
  if (p.ice > 0) {
    const n = vnoise2(u * 0.45, v * 0.8, 31) * 0.75 + vnoise2(u * 1.7, v * 2.2, 33) * 0.25
    if (n < p.ice * 1.2 - 0.1) {
      // 冰的邊緣亮一點（一圈白邊），裡面保留船身的明暗
      const edge = p.ice * 1.2 - 0.1 - n < 0.04 ? 0.18 : 0
      HIT.v = 0.38 + 0.45 * Math.min(1.2, HIT.v) + edge
      HIT.m = MAT.ICE
    }
  }
  if (p.crack) for (let i = 0; i < CRACKS; i++) crack(u, v, p.crack, i, mps)
  if (p.hole > 0) hole(u, v, p, mps)
  if (p.zap! > 0) zap(u, v, p, mps)
  return true
}

/** 高度 v 的地方多爛：船殼的損傷整艘都有，船底的只在下緣（兩邊分開壞，看得出是哪一邊） */
function wearAt(v: number, p: SubPose): number {
  const w = p.wear ?? 0
  const b = p.belly ?? 0
  return b > w && v < BELLY_V ? Math.max(w, b * Math.min(1, (BELLY_V - v) / BELLY_FADE)) : w
}

/** 越撞越破（overlay 的一部分；只畫在船殼上：窗、燈、螺旋槳不畫）。大部分的取樣點只算一兩次雜訊 */
function wear(u: number, v: number, w: number, mps: number): void {
  const lit = Math.min(1.1, HIT.v)
  if (w > WEAR_DENT) {
    const thr = (w - WEAR_DENT) * 0.55
    const n = vnoise2(u * 0.6, v * 1.1, 65)
    if (n < thr) {
      // 凹下去：暗；破得很慘的話凹痕裡有撕開的黑洞
      HIT.v = w > WEAR_TEAR && vnoise2(u * 1.3, v * 2.1, 67) < (w - WEAR_TEAR) * 0.6 ? 0.04 : 0.02 + 0.5 * lit
      return
    }
    // 凹痕的邊：上緣亮（彎起來的鋼板邊對著光），下緣不畫（看起來像影子）
    if (n < thr + 0.035 + 0.12 * mps && vnoise2(u * 0.6, (v + 0.35) * 1.1, 65) >= thr) {
      HIT.v = 0.12 + 1.15 * lit
      HIT.m = MAT.HULL
      return
    }
  }
  // 刮痕：先看這一塊刮到了沒（粗的雜訊，越破範圍越大），刮到了再畫沿著船身的細線
  if (vnoise2(u * 0.22, v * 0.45, 63) >= (w - WEAR_SCR) * 1.4) return
  const n = vnoise2(u * 0.45, v * 3, 61)
  if (Math.abs(n - 0.5) < 0.02 + 0.25 * mps) {
    HIT.v = 0.15 + 1.15 * lit
    HIT.m = MAT.HULL
  }
}

/** 有沒有破洞的裂縫要畫 */
function hasCrack(p: SubPose): boolean {
  const c = p.crack
  return !!c && (c[2] > 0 || c[6] > 0 || c[10] > 0)
}

/** 第 i 條裂縫（overlay 的一部分；c：SubPose.crack）。先比方框：大部分的取樣點離裂縫很遠 */
function crack(u: number, v: number, c: Float32Array, i: number, mps: number): void {
  const hl = c[4 * i + 2]
  if (hl <= 0) return
  const du = u - c[4 * i]
  if (du >= hl || du <= -hl) return
  const dv0 = v - c[4 * i + 1]
  if (dv0 > 1 || dv0 < -1) return
  const e = du / hl
  const taper = 1 - e * e
  const dv = dv0 - 0.5 * (vnoise2(du * 1.4, i * 7.1, 57) - 0.5) - 0.14 * (vnoise2(du * 4.1, i * 7.1, 59) - 0.5)
  const a = dv < 0 ? -dv : dv
  const lit = Math.min(1.1, HIT.v)
  // 粗細：中間粗、兩頭細；取樣點粗的時候至少半個取樣點寬（密度低也看得到）
  if (c[4 * i + 3] < 0.5) {
    const w = (0.05 + 0.12 * taper) + 0.4 * mps * taper
    if (a < w) {
      HIT.v = 0.03
      HIT.m = MAT.HULL
    } else if (dv > 0 && a < w + 0.1 + 0.35 * mps) {
      HIT.v = 0.2 + 1.05 * lit
      HIT.m = MAT.HULL
    }
    return
  }
  const w = (0.08 + 0.1 * taper) + 0.4 * mps * taper
  if (a < w) {
    HIT.v = (0.35 + 0.6 * lit) * (0.85 + 0.15 * Math.cos(du * 9))
    HIT.m = MAT.HULL
  }
}

/** 電弧（overlay 的一部分；畫在最上面：冰、破洞上都會竄） */
function zap(u: number, v: number, p: SubPose, mps: number): void {
  const z = p.zap!
  const sd = 601 + (Math.floor(p.t * ZAP_HZ) & 63)
  const n = vnoise2(u * 0.8, v * 1.9, sd)
  if (Math.abs(n - 0.5) >= 0.018 + 0.03 * z + 0.12 * mps) return
  if (vnoise2(u * 0.3, v * 0.6, sd + 64) > 0.25 + 0.75 * z) return
  HIT.v = 0.9 + 0.5 * z
  HIT.m = MAT.ZAP
}

/** 破洞（overlay 的一部分；HIT 已經是船身、冰殼的命中） */
function hole(u: number, v: number, p: SubPose, mps: number): void {
  const R = p.hole
  const du = u - p.holeU
  const dv = v - p.holeV
  // 先比方框（大部分的取樣點離洞很遠，不用開根號）
  if (du > R * CRACK_R || du < -R * CRACK_R || dv > R * CRACK_R || dv < -R * CRACK_R) return
  if (p.holeFix! > 0.5) {
    // 補好了：一塊方的補丁，四邊一圈焊道（至少半個取樣點寬）
    const P = R * PATCH_K
    const m = Math.max(du < 0 ? -du : du, dv < 0 ? -dv : dv)
    if (m > P) return
    const lit = Math.min(1.1, HIT.v)
    HIT.v = m > P - 0.18 - 0.4 * mps ? 0.3 + 0.9 * lit : 0.06 + 0.8 * lit
    HIT.m = MAT.HULL
    return
  }
  const d = Math.sqrt(du * du + dv * dv)
  if (d > R * CRACK_R) return
  // 方向（單位向量）：洞口、裂縫都照方向的雜訊，轉身、翹起來的時候形狀不會變
  const id = 1 / (d + 1e-6)
  const ex = du * id
  const ey = dv * id
  const rr = R * (0.7 + 0.6 * vnoise2(ex * 1.6 + 5, ey * 1.6, 47))
  if (d < rr) {
    HIT.v = 0.02
    HIT.m = MAT.HULL
    return
  }
  const lit = Math.min(1.1, HIT.v)
  if (d < rr + HOLE_EDGE + 0.5 * mps) {
    HIT.v = 0.15 + 1.1 * lit * (0.75 + 0.5 * vnoise2(ex * 4.3, ey * 4.3, 53))
    HIT.m = MAT.HULL
    return
  }
  // 裂縫：粗細換算成方向上的寬度（越外面越細），取樣點太粗的時候至少半個取樣點寬
  const len = R * (1.2 + (CRACK_R - 1.2) * vnoise2(ex * 2.2 + 3, ey * 2.2, 51))
  if (d >= len) return
  const c = vnoise2(ex * 3.1 + 11, ey * 3.1, 49)
  if (Math.abs(c - 0.5) < (0.05 + 0.5 * mps) * id * (1 - d / len)) HIT.v = 0.25 * lit
}

/** SubSprite 的表（GPU 版上傳成貼圖） */
export interface SubTable {
  nu: number
  nv: number
  res: number
  val: Float32Array
  mat: Uint8Array
  version: number
}

/**
 * 碰撞用的圓（局部座標 u、v 和半徑）：照側面看的樣子擺（船身、指揮塔和上面的水平舵、桅杆、潛望鏡、船尾的舵、螺旋槳、
 * 船頭下面的探照燈）。每個圓都在輪廓裡面（最多凸出去 0.45 公尺），輪廓沒被圓蓋到的地方最多 0.45 公尺（舵的尖角），
 * 所以畫面上的潛水艇不會陷進岩壁，也不會被看不到的東西卡住。tests/level/ 會檢查這兩個數字。
 * 這些圓是程式量輪廓、挑圓蓋滿算出來的（每個圓 = 輪廓裡的一點 + 到輪廓邊的距離），再手動補細的桅杆、水平舵。
 * 轉身的時候圓心照 k 縮（側面看船身變短）：船身的圓本身就有船的半徑那麼寬，正對鏡頭的時候剛好蓋住圓圓的船頭
 */
export const HITBOX: readonly (readonly [number, number, number])[] = [
  // 螺旋槳、船尾的舵
  [-17.3, 2.3, 0.4], [-17.3, 0.8, 0.4], [-17.3, -2.2, 0.4], [-16.95, 1.65, 0.5], [-16.65, -0.15, 0.93],
  [-16.65, 1.65, 0.6], [-16.65, -1.95, 0.6], [-15.4, 3.6, 0.45], [-14.55, 2.55, 1.2], [-14.55, -2.55, 1.1],
  // 船身（後 → 前）
  [-13.05, 0.15, 2.75], [-11.25, 0.15, 2.52], [-7.95, 0.15, 3.77], [-7.05, 0.15, 3.89], [-3.75, 0.15, 3.9],
  [-3.15, -0.75, 3], [0.75, 1.35, 4.89], [4.65, 0.15, 3.9], [8.85, 0.15, 3.82], [11.2, 0.5, 2.95],
  [12.45, -0.15, 2.88], [13.05, -0.15, 2.62], [14.6, 0, 1.2], [11.25, -2.85, 1.19], [12.55, -3.55, 0.45],
  // 指揮塔、水平舵
  [1.05, 4.65, 3.5], [1.95, 5.55, 2.6], [-1.05, 7.35, 0.7], [4.35, 5.85, 0.3], [5.0, 6.0, 0.3], [5.6, 6.0, 0.3], [6.1, 6.0, 0.3],
  // 桅杆、潛望鏡
  [-0.75, 9.15, 0.4], [0.5, 8.9, 0.35], [0.5, 9.9, 0.35], [0.5, 10.9, 0.35], [0.5, 11.3, 0.3], [2.5, 9.0, 0.45], [2.55, 10.35, 0.34],
]

/** 俯仰最多幾度（弧度；world.ts 限制 ±0.14，加上畫面的微微晃動）、上下浮動最多多少（公尺） */
export const PITCH_MAX = 0.155
export const BOB_MAX = 0.23

/**
 * 碰撞圓在所有俯仰角、上下浮動、朝左朝右之下蓋到的範圍（相對潛水艇的原點，世界座標的方向）：[左, 右, 下, 上]。
 * 關卡的通道照這個挖（level/plan.ts）：潛水艇的原點沿著路線走，整個框都在水裡，所以一定過得去；
 * 潛水艇會轉身，所以左右一樣寬（船尾比船頭長的那一邊）。轉身的時候船身變短，只會更小
 */
export function hitEnvelope(): [number, number, number, number] {
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (let k = 0; k <= 16; k++) {
    const a = -PITCH_MAX + (2 * PITCH_MAX * k) / 16
    const c = Math.cos(a)
    const s = Math.sin(a)
    for (const [u0, v, r] of HITBOX) {
      for (const u of [u0, -u0]) {
        const x = u * c - v * s
        const y = u * s + v * c
        x0 = Math.min(x0, x - r)
        x1 = Math.max(x1, x + r)
        y0 = Math.min(y0, y - r - BOB_MAX)
        y1 = Math.max(y1, y + r + BOB_MAX)
      }
    }
  }
  return [x0, x1, y0, y1]
}

/** 閃光燈：period 秒閃一次，每次亮 on 秒（前後淡入淡出一點） */
export function blink(t: number, period: number, on: number, phase = 0): number {
  const x = (((t + phase) % period) + period) % period
  if (x > on + 0.12) return 0
  if (x < on) return 1
  return 1 - (x - on) / 0.12
}

/** 第 pu 個舷窗的燈：大致穩定，慢慢有一點起伏；u = -0.6 那個接觸不良，偶爾會閃 */
function portGlow(pu: number, t: number): number {
  const k = pu * 1.37
  const base = 0.9 + 0.07 * Math.sin(t * 0.9 + k) + 0.04 * Math.sin(t * 2.3 + k * 2.1)
  if (pu === -0.6) {
    // 接觸不良：一陣一陣地閃
    const burst = vnoise2(t * 0.6, 3.3, 99)
    if (burst > 0.62) return Math.sin(t * 47) > 0 ? base : 0.25
  }
  return base
}

// ── 光線 ─────────────────────────────────────────────────────────────
// 光線：高度 RV；z = 0 的時候在 (OU, OW)，z 每多 1 公尺 (u, w) 多 (DU, DW)（= (kz, k)，長度 1）。z 越大越靠近鏡頭
let RV = 0
let OU = 0
let OW = 0
let DU = 0
let DW = 1
// 最近的命中：z、哪個零件、局部的 u、w、法向量（局部座標，還沒除長度）、第幾片葉片
let HZ = -Infinity
let HP = 0
let HU = 0
let HW = 0
let NU = 0
let NV = 0
let NW = 0
// box()：離鏡頭最遠的那一端、從哪一面進去（0 = u 的面、1 = w 的面）
let ZL = 0
let FACE = 0

const P_HULL = 1
const P_DECK = 2
const P_HATCH = 3
const P_SAIL = 4
const P_FAIR = 5
const P_STERNP = 6
const P_RUD_U = 7
const P_RUD_L = 8
const P_STROBE = 9
const P_PERI = 10
const P_PHEAD = 11
const P_ANT = 12
const P_ANT_L = 13
const P_SNORK = 14
const P_SCAP = 15
const P_POD = 16
const P_HUB = 17
const P_BLADE = 18

function at(z: number, part: number): void {
  HZ = z
  HP = part
  HU = OU + z * DU
  HW = OW + z * DW
}

/** box() 進去的那一面的法向量（朝著鏡頭） */
function boxNormal(): void {
  NV = 0
  if (FACE === 0) {
    NU = DU > 0 ? 1 : -1
    NW = 0
  } else {
    NU = 0
    NW = DW > 0 ? 1 : -1
  }
}

/** (u, w) 平面上的長方形 u0～u1、w0～w1：從鏡頭那邊進去的 z（沒碰到是 -Infinity），出去的 z 在 ZL、進去的面在 FACE */
function box(u0: number, u1: number, w0: number, w1: number): number {
  let lo = -Infinity
  let hi = Infinity
  let face = 0
  if (DU > 1e-9 || DU < -1e-9) {
    const a = (u0 - OU) / DU
    const b = (u1 - OU) / DU
    lo = Math.min(a, b)
    hi = Math.max(a, b)
  } else if (OU < u0 || OU > u1) return -Infinity
  if (DW > 1e-9 || DW < -1e-9) {
    const a = (w0 - OW) / DW
    const b = (w1 - OW) / DW
    const l = Math.min(a, b)
    const h = Math.max(a, b)
    if (l > lo) lo = l
    if (h < hi) {
      hi = h
      face = 1
    }
  } else if (OW < w0 || OW > w1) return -Infinity
  if (lo > hi) return -Infinity
  ZL = lo
  FACE = face
  return hi
}

/** 圓（直立的圓柱在這個高度的截面）：中心 (cu, cw)、半徑 r */
function circle(cu: number, cw: number, r: number): number {
  const ou = OU - cu
  const ow = OW - cw
  const b = ou * DU + ow * DW
  const d = b * b - (ou * ou + ow * ow - r * r)
  return d < 0 ? -Infinity : -b + Math.sqrt(d)
}

/** 橢圓：中心 (cu, 0)、u 方向半軸 a、w 方向半軸 b */
function ellipse(cu: number, a: number, b: number): number {
  const ou = (OU - cu) / a
  const ow = OW / b
  const du = DU / a
  const dw = DW / b
  const A = du * du + dw * dw
  const B = ou * du + ow * dw
  const d = B * B - A * (ou * ou + ow * ow - 1)
  return d < 0 ? -Infinity : (-B + Math.sqrt(d)) / A
}

// 凸多邊形（幾個半平面 a·u + b·w ≤ c 的交集）：CL～CH 是光線在裡面的那一段，CA、CB 是進去的那一邊的法向量
let CL = -Infinity
let CH = Infinity
let CA = 0
let CB = 0
function half_(a: number, b: number, c: number): void {
  const f0 = a * OU + b * OW - c
  const s = a * DU + b * DW
  if (s > 1e-12) {
    const z = -f0 / s
    if (z < CH) {
      CH = z
      CA = a
      CB = b
    }
  } else if (s < -1e-12) {
    const z = -f0 / s
    if (z > CL) CL = z
  } else if (f0 > 0) CL = Infinity
}

/**
 * 往後掠的翼（水平舵）的一邊（side = 1 右舷、-1 左舷）：根部 w = 0，伸出去 S 公尺；前緣 le − swl·|w|、後緣 te − swt·|w|。
 * 根部在指揮塔或船身裡面，看不到
 */
function wing(part: number, side: number, le: number, swl: number, te: number, swt: number, S: number): void {
  CL = -Infinity
  CH = Infinity
  half_(1, side * swl, le)
  half_(-1, -side * swt, -te)
  half_(0, side, S)
  half_(0, -side, 0)
  if (CL > CH || CH <= HZ) return
  at(CH, part)
  NU = CA
  NV = 0
  NW = CB
}

/** 船身：從鏡頭那邊用牛頓法逼近「r(u)² − V² − w² = 0」（船身是凸的：從外面逼近不會跳過頭） */
function hull(): void {
  const V = RV
  if (V >= HULL_R || V <= -HULL_R) return
  if (DU < 1e-9 && DU > -1e-9) {
    // 正側面（沒在轉身、建表）：光線沿著 w 走，u 不變，直接算碰到哪裡
    const u = OU
    if (u <= U_STERN || u >= U_BOW) return
    const q = hullR2D(u) - V * V
    if (q < 0) return
    const w = DW > 0 ? Math.sqrt(q) : -Math.sqrt(q)
    const z = (w - OW) / DW
    if (z <= HZ) return
    at(z, P_HULL)
    NU = -0.5 * DR2
    NV = V
    NW = w
    return
  }
  span(Math.abs(V))
  const hm = Math.sqrt(HULL_R * HULL_R - V * V)
  let z = box(SA, SB, -hm, hm)
  if (z <= HZ) return
  const zl = ZL
  let ok = false
  for (let it = 0; it < 16; it++) {
    const u = OU + z * DU
    const w = OW + z * DW
    const q = hullR2D(u) - V * V - w * w
    if (q >= -1e-6) {
      ok = true
      break
    }
    const dq = DR2 * DU - 2 * w * DW
    if (dq >= 0) return
    const stp = q / dq
    z -= stp
    if (z < zl) return
    if (stp < 1e-4) {
      ok = true
      break
    }
  }
  if (!ok || z <= HZ) return
  at(z, P_HULL)
  if (HU < U_STERN + 1e-6) {
    // 船尾平的那一面（接轂的地方，大部分被轂擋住）
    NU = -1
    NV = 0
    NW = 0
  } else {
    NU = -0.5 * hullDR2(HU)
    NV = V
    NW = HW
  }
}

/** 甲板上的平台、艙口 */
function deck(): void {
  const V = RV
  if (V > 2.4 && V < HULL_R + DECK_H) {
    span(V - DECK_H)
    const u0 = Math.max(SA, DECK_U0)
    const u1 = Math.min(SB, DECK_U1)
    if (u0 < u1) {
      const z = box(u0, u1, -DECK_W, DECK_W)
      if (z > HZ) {
        at(z, P_DECK)
        boxNormal()
      }
    }
  }
  if (V > HULL_R - 0.3 && V < HULL_R + HATCH_H) {
    const z = circle(HATCH_U, 0, HATCH_R)
    if (z > HZ) {
      at(z, P_HATCH)
      NU = HU - HATCH_U
      NV = 0
      NW = HW
    }
  }
}

/** 指揮塔在高度 V 的前後（前緣上面是圓角） */
let SAIL_BACK = 0
let SAIL_FRONT = 0
function sailSpan(V: number): void {
  const s = Math.max(0, (V - HULL_R) / (SAIL_TOP - HULL_R))
  SAIL_BACK = SAIL_U0 + (SAIL_T0 - SAIL_U0) * s
  SAIL_FRONT = SAIL_U1 + (SAIL_T1 - SAIL_U1) * s
  const cv = SAIL_TOP - SAIL_ROUND
  if (V > cv) {
    const dv = V - cv
    SAIL_FRONT = Math.min(SAIL_FRONT, SAIL_T1 - SAIL_ROUND + Math.sqrt(Math.max(0, SAIL_ROUND * SAIL_ROUND - dv * dv)))
  }
}

/** 指揮塔（截面是橢圓）、從指揮塔伸出去的水平舵、上面的桅杆 */
function sail(): void {
  const V = RV
  if (V > HULL_R - 0.6 && V < SAIL_TOP) {
    sailSpan(V)
    const a = (SAIL_FRONT - SAIL_BACK) / 2
    const uc = (SAIL_FRONT + SAIL_BACK) / 2
    const z = ellipse(uc, a, SAIL_B)
    if (z > HZ) {
      at(z, P_SAIL)
      // 截面的法向量，加上前緣往後、後緣往前斜（往上收）造成的一點點上下
      const du = HU - uc
      NU = du / (a * a)
      NW = HW / (SAIL_B * SAIL_B)
      NV = (-du / (a * a)) * 0.136 + ((du * du) / (a * a * a)) * 0.318
    }
  }
  const dp = V - PLANE_V
  if (dp > -PLANE_T && dp < PLANE_T) {
    // 前緣是圓的：越靠上下越往後縮
    const le = FAIR_LE - (PLANE_T - Math.sqrt(PLANE_T * PLANE_T - dp * dp))
    wing(P_FAIR, 1, le, FAIR_SWL, FAIR_TE, FAIR_SWT, FAIR_S)
    wing(P_FAIR, -1, le, FAIR_SWL, FAIR_TE, FAIR_SWT, FAIR_S)
  }
  // 指揮塔上面：潛望鏡（頭朝前）、天線（頂上的紅燈）、呼吸管（上面有蓋子）
  const h = V - SAIL_TOP
  if (h < -0.2 || h > 3.7) return
  if (h < 2.5) mast(P_PERI, 2.46, 0.16)
  if (h > 2.15 && h < 2.7) {
    const z = box(2.3, 3.15, -0.2, 0.2)
    if (z > HZ) {
      at(z, P_PHEAD)
      boxNormal()
    }
  }
  if (h < 3.3) mast(P_ANT, 0.43, 0.1)
  const dl = h - 3.45
  if (dl > -0.22 && dl < 0.22) {
    const z = circle(0.43, 0, Math.sqrt(0.22 * 0.22 - dl * dl))
    if (z > HZ) {
      at(z, P_ANT_L)
      NU = HU - 0.43
      NV = dl
      NW = HW
    }
  }
  if (h < 1.5) mast(P_SNORK, -0.725, 0.225)
  else if (h < 1.72) mast(P_SCAP, -0.725, 0.325)
}

function mast(part: number, cu: number, r: number): void {
  const z = circle(cu, 0, r)
  if (z > HZ) {
    at(z, part)
    NU = HU - cu
    NV = 0
    NW = HW
  }
}

/** 船尾：上下的垂直舵（薄板，前緣往後斜）、閃光燈、左右的水平舵 */
function tail(): void {
  const V = RV
  if (V > 0 && V < RUD_TOP) {
    const s = Math.min(1, Math.max(0, (V - 2) / (RUD_TOP - 2)))
    const T = RUD_T - 0.07 * s
    const z = box(RUD_TE, -11.6 - 2.2 * s, -T, T)
    if (z > HZ) {
      at(z, P_RUD_U)
      boxNormal()
    }
  } else if (V < 0 && V > RUD_BOT) {
    const s = Math.min(1, Math.max(0, (-V - 2) / (-RUD_BOT - 2)))
    const T = RUD_T - 0.07 * s
    const z = box(RUD_TE, -11.9 - 2.0 * s, -T, T)
    if (z > HZ) {
      at(z, P_RUD_L)
      boxNormal()
    }
  }
  const ds = V - STROBE_V
  if (ds > -0.24 && ds < 0.24) {
    const z = circle(STROBE_U, 0, Math.sqrt(0.24 * 0.24 - ds * ds))
    if (z > HZ) {
      at(z, P_STROBE)
      NU = HU - STROBE_U
      NV = ds
      NW = HW
    }
  }
  if (V > -STERNP_T && V < STERNP_T) {
    const le = STERNP_LE - (STERNP_T - Math.sqrt(STERNP_T * STERNP_T - V * V))
    wing(P_STERNP, 1, le, STERNP_SW, STERNP_TE, 0, STERNP_S)
    wing(P_STERNP, -1, le, STERNP_SW, STERNP_TE, 0, STERNP_S)
  }
}

/** 探照燈的燈座：圓柱（前面是燈面），後面接半個橢球 */
function pod(): void {
  const dv = RV - LAMP_V
  if (dv >= POD_R || dv <= -POD_R) return
  const h = Math.sqrt(POD_R * POD_R - dv * dv)
  let z = box(POD_U0, POD_U1, -h, h)
  if (z > HZ) {
    at(z, P_POD)
    if (FACE === 0) {
      NU = DU > 0 ? 1 : -1
      NV = 0
      NW = 0
    } else {
      NU = 0
      NV = dv
      NW = HW
    }
  }
  z = ellipse(POD_U0, POD_BACK * (h / POD_R), h)
  if (z > HZ) {
    at(z, P_POD)
    NU = (HU - POD_U0) / (POD_BACK * POD_BACK)
    NV = dv / (POD_R * POD_R)
    NW = HW / (POD_R * POD_R)
  }
}

/** 螺旋槳：轂（錐形、尾端圓的）、五片葉（斜的平板） */
export const HUB_B = (HUB_R0 - HUB_R1) / (U_STERN - HUB_U)
export const HUB_A = HUB_R0 - HUB_B * U_STERN
export const BLADE_C = Math.cos(BLADE_PITCH)
export const BLADE_S = Math.sin(BLADE_PITCH)
/** 每片葉片朝哪裡（螺旋槳轉到 bladeAt 的時候；每個取樣點都要，同一格只算一次） */
const BCOS = new Float64Array(BLADES)
const BSIN = new Float64Array(BLADES)
let bladeAt = NaN
function prop(p: SubPose): void {
  const V = RV
  if (V <= -PROP_R || V >= PROP_R) return
  // 轂：V² + w² = (A + B·u)²，u 在 HUB_U～U_STERN
  if (V > -HUB_R0 && V < HUB_R0) {
    const A = DW * DW - HUB_B * HUB_B * DU * DU
    const a0 = HUB_A + HUB_B * OU
    const B = OW * DW - HUB_B * DU * a0
    const C = V * V + OW * OW - a0 * a0
    let z = -Infinity
    if (A > 1e-9 || A < -1e-9) {
      const d = B * B - A * C
      if (d >= 0) {
        const sq = Math.sqrt(d)
        const z1 = (-B + sq) / A
        const z2 = (-B - sq) / A
        const hi = Math.max(z1, z2)
        const lo = Math.min(z1, z2)
        const uh = OU + hi * DU
        if (uh >= HUB_U && uh <= U_STERN) z = hi
        else {
          const ul = OU + lo * DU
          if (ul >= HUB_U && ul <= U_STERN) z = lo
        }
      }
    } else if (B !== 0) {
      const z1 = -C / (2 * B)
      const u1 = OU + z1 * DU
      if (u1 >= HUB_U && u1 <= U_STERN) z = z1
    }
    if (z > HZ) {
      at(z, P_HUB)
      NU = -HUB_B * (HUB_A + HUB_B * HU)
      NV = V
      NW = HW
    }
    // 尾端的圓
    if (V > -HUB_R1 && V < HUB_R1) {
      const zs = circle(HUB_U, 0, Math.sqrt(HUB_R1 * HUB_R1 - V * V))
      if (zs > HZ) {
        at(zs, P_HUB)
        NU = HU - HUB_U
        NV = V
        NW = HW
      }
    }
  }
  // 葉片：第 k 片朝 (v, w) = (cos φ, sin φ)，葉面斜 BLADE_PITCH；在這個高度切開是一條線
  if (p.prop !== bladeAt) {
    bladeAt = p.prop
    for (let k = 0; k < BLADES; k++) {
      const ph = p.prop + (k * Math.PI * 2) / BLADES
      BCOS[k] = Math.cos(ph)
      BSIN[k] = Math.sin(ph)
    }
  }
  for (let k = 0; k < BLADES; k++) {
    const cr = BCOS[k]
    const sr = BSIN[k]
    const nu = BLADE_S
    const nv = sr * BLADE_C
    const nw = -cr * BLADE_C
    const den = nu * DU + nw * DW
    if (den < 1e-6 && den > -1e-6) continue // 側面對著鏡頭：薄到看不到
    const z = -(nu * (OU - PROP_U) + nv * V + nw * OW) / den
    if (z <= HZ) continue
    const u = OU + z * DU
    const w = OW + z * DW
    const sp = (V * cr + w * sr) / PROP_R
    if (!(sp > 0.15 && sp < 1)) continue
    const chord = (u - PROP_U) * BLADE_C + (w * cr - V * sr) * BLADE_S
    const hc = 0.36 * Math.sin(Math.PI * Math.min(1, Math.pow(sp, 0.8))) + 0.07
    if (Math.abs(chord - 0.08 * sp) > hc) continue
    at(z, P_BLADE)
    // 兩面都可以看到：法向量朝著鏡頭的那一面
    const f = nu * p.kz + nw * p.k < 0 ? -1 : 1
    NU = nu * f
    NV = nv * f
    NW = nw * f
  }
}

/** 糊成一片的螺旋槳（圓盤）：從哪裡進去 */
function blurDisc(): number {
  const V = RV
  if (V <= -PROP_R || V >= PROP_R) return -Infinity
  const h = Math.sqrt(PROP_R * PROP_R - V * V)
  return box(PROP_U - BLUR_D, PROP_U + BLUR_D, -h, h)
}

// ── 打光 ─────────────────────────────────────────────────────────────
let YK = 1
let YZ = 0
/** 打光轉回來多少（SubPose.flip：船身翹起來）的 cos、sin：打光照世界的方向 */
let FC = 1
let FS = 0

/**
 * 朝 (nx, ny, nz) 的面多亮（長度 1，x 往右、y 往上、z 朝鏡頭）：漫射、邊緣一圈輪廓光、頂上的金屬高光。
 * 搶修的儀表也用這一盞燈（ui/ascii-panel.ts 的 shine）：疊在船上面才像同一個世界的東西
 */
export function lamp(nx: number, ny: number, nz: number): number {
  const diff = Math.max(0, (nx * LX + ny * LY + nz * LZ) / LN)
  const r1 = 1 - nz
  // 高光：c^32（連乘五次平方，比 Math.pow 快很多）
  let c = Math.max(0, (nx * HX + ny * HY + nz * HZ0) / HN)
  c *= c
  c *= c
  c *= c
  c *= c
  c *= c
  return 0.13 + 0.48 * diff + 0.3 * r1 * r1 + 0.42 * c
}

/** 命中點的亮度：法向量轉到畫面座標，照固定的光算（lamp） */
function light(): number {
  const n = 1 / Math.sqrt(NU * NU + NV * NV + NW * NW)
  const nu = NU * n
  const nw = NW * n
  const sx = nu * YK - nw * YZ
  const sy = NV * n
  // 船身翹起來的時候畫面座標跟著船轉了：法向量轉回世界的方向再打光（光一直從上面來）
  const nx = sx * FC - sy * FS
  const ny = sx * FS + sy * FC
  return lamp(nx, ny, Math.min(1, Math.max(0, nu * YZ + nw * YK)))
}

/** 平的面正對鏡頭的亮度（lamp(0, 0, 1)）：板子的打光照這個比例 */
export const FLAT = lamp(0, 0, 1)

/**
 * 畫面座標 (X, V)（去掉俯仰角以後，相對潛水艇的原點）是潛水艇的哪裡：打到了回傳 true，亮度、材質在 HIT。
 * mps：一個取樣點多寬（公尺），細節（焊縫、鉚釘）照這個決定畫多細、要不要畫
 */
export function shadeSub(X: number, V: number, p: SubPose, mps: number): boolean {
  if (V < BV0 || V > BV1) return false
  YK = p.k
  YZ = p.kz
  FC = Math.cos(p.flip)
  FS = Math.sin(p.flip)
  RV = V
  OU = X * p.k
  OW = -X * p.kz
  DU = p.kz
  DW = p.k
  // 整艘的範圍（u、w 的長方形）都沒碰到就不用一個一個零件看
  if (box(BU0, BU1, -BW, BW) === -Infinity) return false
  HZ = -Infinity
  HP = 0
  // 只碰到糊成一片的螺旋槳（沒有命中點）的時候 HU 用光線起點的 u（疊冰殼、纏住的東西要用）
  HU = OU
  hull()
  deck()
  sail()
  tail()
  pod()
  // 建表的時候（正側面、表只有 TU0 前面）碰不到螺旋槳
  if (!building) prop(p)
  const blur = building ? 0 : Math.min(1, Math.max(0, (Math.abs(p.propSpeed) - 5) / 10))
  const zb = blur > 0.05 ? blurDisc() : -Infinity
  if (HP === 0) {
    if (zb === -Infinity) return false
    // 轉得很快：葉子掃過的範圍糊成淡淡的一片
    HIT.v = 0.12 * blur
    HIT.m = MAT.PROP
    return true
  }
  paint(p, mps)
  if (HP === P_BLADE) HIT.v = HIT.v * (1 - 0.55 * blur) + 0.08 * blur
  else if (zb > HZ && HP !== P_HUB) HIT.v = HIT.v * (1 - 0.3 * blur) + 0.12 * blur // 隔著轉動的螺旋槳看到後面
  return true
}

/** 最近的命中點多亮、什麼材質（寫到 HIT） */
function paint(p: SubPose, mps: number): void {
  const lineW = Math.max(0.07, 0.55 * mps) // 細線（焊縫、窗框）至少一個取樣點寬
  const u = HU
  const v = RV
  switch (HP) {
    case P_HULL:
      paintHull(p, mps, lineW)
      return
    case P_DECK: {
      const top = hullHalf(u) + DECK_H
      HIT.v = light() * 0.92 + (v > top - lineW ? 0.22 : 0)
      HIT.m = MAT.HULL
      return
    }
    case P_HATCH:
      HIT.v = light() * 0.8 + (v > HULL_R + HATCH_H - lineW ? 0.24 : 0)
      HIT.m = MAT.HULL
      return
    case P_SAIL:
      paintSail(p, mps, lineW)
      return
    case P_FAIR:
    case P_STERNP: {
      // 細的翼：照那一邊朝哪裡打光，邊是圓的：上面亮、下面暗（不加高光，細細一條太刺眼）
      const t = (v - (HP === P_FAIR ? PLANE_V : 0)) / (HP === P_FAIR ? PLANE_T : STERNP_T)
      HIT.v = light() * (1.05 + 0.47 * t)
      HIT.m = MAT.HULL
      return
    }
    case P_RUD_U:
    case P_RUD_L: {
      const up = HP === P_RUD_U
      // 板子：上面亮一點、靠近輪廓的地方有一圈亮邊
      const s = up ? (v - 2) / (RUD_TOP - 2) : (-v - 2) / (-RUD_BOT - 2)
      const sc = Math.min(1, Math.max(0, s))
      const le = up ? -11.6 - 2.2 * sc : -11.9 - 2.0 * sc
      const edge = Math.min(le - u, u - RUD_TE, up ? RUD_TOP - v : v - RUD_BOT)
      const rimW = Math.max(0.22, 1.2 * mps)
      const base = 0.3 + 0.14 * (up ? sc : 0.2 - 0.6 * sc) + (edge < rimW ? 0.2 * (1 - edge / rimW) : 0)
      HIT.v = (base * light()) / FLAT * (up ? 1 : 0.85)
      HIT.m = up ? MAT.HULL : MAT.HULL_RUST
      return
    }
    case P_STROBE: {
      const f = p.power ? Math.max(blink(p.t, 2.4, 0.07), blink(p.t, 2.4, 0.07, -0.22)) : 0
      HIT.v = 0.35 + 1.0 * f
      HIT.m = f > 0.05 || building ? MAT.STROBE : MAT.HULL
      return
    }
    case P_PERI:
      HIT.v = light() * 1.05
      HIT.m = MAT.HULL
      return
    case P_PHEAD:
      // 潛望鏡的頭：前面是暗暗的鏡片
      HIT.v = NU > 0.5 || u > 3.0 ? 0.15 : light() * 1.05 + (v > SAIL_TOP + 2.7 - lineW ? 0.18 : 0)
      HIT.m = MAT.HULL
      return
    case P_ANT:
      HIT.v = light() * 0.9
      HIT.m = MAT.HULL
      return
    case P_ANT_L:
      // 停機的時候靠電池快閃（求救）
      HIT.v = 0.3 + 0.95 * (p.power ? blink(p.t, 1.6, 0.18) : blink(p.t, 0.5, 0.12))
      HIT.m = MAT.NAV_R
      return
    case P_SNORK:
      HIT.v = light() * 0.9
      HIT.m = MAT.HULL
      return
    case P_SCAP:
      HIT.v = light() * 1.1 + 0.08
      HIT.m = MAT.HULL
      return
    case P_POD:
      if (u > LAMP_U - 0.3) {
        // 燈頭：燈面、前面一圈
        HIT.v = p.light ? 1.25 : 0.22
        HIT.m = MAT.LAMP
      } else {
        HIT.v = light() * 0.85 + (u > LAMP_U - 0.3 - lineW ? 0.15 : 0)
        HIT.m = MAT.HULL
      }
      return
    case P_HUB:
      HIT.v = light() * 1.05 + 0.05
      HIT.m = MAT.PROP
      return
    case P_BLADE:
      HIT.v = light() * 1.35
      HIT.m = MAT.PROP
      return
  }
}

function paintHull(p: SubPose, mps: number, lineW: number): void {
  const u = HU
  const v = RV
  let val = light()
  let m: number = MAT.HULL
  // 污漬、刮痕：很淡的紋理，只在密的時候畫（格子大的時候一點點明暗差就會換字，整片船身變得花花的）
  const grime = 0.1 * Math.min(1, Math.max(0, (0.2 - mps) / 0.1))
  if (grime > 0) val *= 1 - grime + 2 * grime * vnoise2(u * 1.4, v * 2.1, 7)
  if (u > DOME_U0) {
    m = MAT.DOME
    if (u < DOME_U0 + lineW) val *= 0.55 // 聲納罩的接縫
    // 發不出聲納：聲納罩暗掉（重新啟動的時候慢慢亮回來）
    const sr = p.sonar ?? 1
    if (sr < 1) val *= 0.06 + 0.3 * sr
    const f = Math.exp(-p.pingAge / 0.3)
    if (f > 0.01) val += 1.1 * f
    HIT.v = val
    HIT.m = m
    return
  }
  // 下半部的舊漆
  if (v < -1.7) {
    m = MAT.HULL_RUST
    val *= 0.82
    if (Math.abs(v + 1.7) < lineW) val *= 0.6 // 漆的交界
  }
  // 焊縫：一圈一圈的每 2.6 公尺一條、橫的一條
  const fu = u - 0.4
  const seam = fu - Math.round(fu / 2.6) * 2.6
  // 焊縫：格子大的時候淡一點（只是規律的一點點變化，不要像一道道裂縫）
  const seamK = mps > 0.18 ? 0.84 : 0.7
  if (Math.abs(seam) < lineW * 0.5 && u > -14.5 && u < 12.8) val *= seamK
  if (Math.abs(v + 1.25) < lineW * 0.5 && u > -13 && u < 12) val *= seamK + 0.02
  // 鉚釘：密度夠（取樣點小於 14 公分）才畫，沿著焊縫每 0.55 公尺一顆
  if (mps < 0.14 && Math.abs(seam) < 0.5 && Math.abs(seam) > 0.18) {
    const rv = v - Math.round(v / 0.55) * 0.55
    const ru = Math.abs(seam) - 0.32
    if (ru * ru + rv * rv < 0.07 * 0.07) val += 0.25
  }
  // 舷窗（兩邊都有）、下面的鏽痕
  const dv = v - PORT_V
  if (dv > -2.95 && dv < RIM_R) {
    for (const pu of PORTS) {
      const du = u - pu
      if (Math.abs(du) < 0.22 && v < PORT_V - RIM_R && v > -2.4) val *= 0.78 + 0.1 * vnoise2(u * 6, v * 2, 3)
      const d2 = du * du + dv * dv
      if (d2 < RIM_R * RIM_R) {
        if (d2 < PORT_R * PORT_R) {
          // 玻璃：艙裡的燈，比船身亮很多（光暈會把它暈開）；停機的時候暗掉
          HIT.v = p.power ? portGlow(pu, p.t) * (1.02 + 0.14 * (1 - Math.sqrt(d2) / PORT_R)) + (dv > 0.15 && du * YK < 0 ? 0.1 : 0) : 0.12
          HIT.m = MAT.PORT
        } else {
          // 銅框：比船身暗，亮的玻璃才跳得出來
          HIT.v = (0.3 + (dv > 0 ? 0.12 : 0)) * (0.6 + (0.4 * light()) / FLAT)
          HIT.m = MAT.PROP
        }
        return
      }
    }
  }
  HIT.v = val
  HIT.m = m
}

function paintSail(p: SubPose, mps: number, lineW: number): void {
  const u = HU
  const v = RV
  // 聲納燈：自動綠、手動紅
  const nd = Math.hypot(u - NAV_U, v - NAV_V)
  if (nd < 0.27) {
    HIT.v = p.power ? 1.1 : 0.2
    HIT.m = p.auto ?? true ? MAT.NAV_G : MAT.NAV_R
    return
  }
  // 窗：上面一排，三片，中間有窗框（兩邊都有）
  const wv0 = SAIL_TOP - 1.5
  const wv1 = SAIL_TOP - 0.8
  const wu0 = SAIL_T0 + 1.1
  const wu1 = SAIL_T1 - 0.45
  if (v > wv0 && v < wv1 && u > wu0 && u < wu1) {
    const pane = (u - wu0) / ((wu1 - wu0) / 3)
    const mull = Math.abs(pane - Math.round(pane)) * ((wu1 - wu0) / 3)
    if (mull < Math.max(0.09, 0.5 * mps) && pane > 0.5 && pane < 2.5) {
      HIT.v = 0.22
      HIT.m = MAT.HULL
    } else {
      HIT.v = p.power ? 0.82 + 0.12 * ((v - wv0) / (wv1 - wv0)) + 0.05 * Math.sin(p.t * 0.7 + pane) : 0.12
      HIT.m = MAT.GLASS
    }
    return
  }
  const s = Math.max(0, (v - HULL_R) / (SAIL_TOP - HULL_R))
  let val = light() * (0.82 + 0.3 * s)
  // 頂上一圈亮邊
  const rimW = Math.max(0.22, 1.2 * mps)
  if (SAIL_TOP - v < rimW) val += 0.2 * (1 - (SAIL_TOP - v) / rimW)
  if (v < HULL_R + 0.35) val *= 0.7 // 跟船身接的地方比較暗
  if (Math.abs(v - (SAIL_TOP - 2.2)) < lineW * 0.5) val *= 0.72 // 一條焊縫
  HIT.v = val * (0.92 + 0.16 * vnoise2(u * 1.2, v * 1.2, 11))
  HIT.m = MAT.HULL
}
