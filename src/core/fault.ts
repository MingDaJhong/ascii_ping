/**
 * 故障與緊急搶修（關卡用；core 不碰 DOM，按鍵由畫面那一層轉成 press()）。
 *
 * 六種故障，每種有輕微、嚴重、危急三級（sev 1～3），各有自己的修法（都只用原本就有的鍵：方向鍵、空白鍵）：
 * - 翻覆（FLIP）：火山的衝擊波、噴發柱正面打到，壓艙水全衝到一頭：船頭（或船尾）整個翹起來，輕微的大約 70°、
 *   嚴重的超過垂直、危急的整個翻過去（上下顛倒）。推力剩一半不到；超過垂直的時候壓艙水反了（↑ 變往下），沒超過的話升降很弱。
 *   修法：← → 交替快按（前後輪流灌壓艙水，把船搖平）。不按的話進度慢慢退回去（水把船壓回去）
 * - 螺旋槳纏住（TANGLE）：混濁的水裡的漂流網、纏絲水母。推力剩五成～一成、阻力變大。
 *   修法：↑ ↓ 連按（螺旋槳一正一反地抖，把纏住的東西甩掉）。纏著還全速硬推的話會越纏越緊（變更嚴重）
 * - 船殼冰封（FREEZE）：在冰冷的鹵水、很冷的冰層裡待太久，冰結滿整艘船（World.hullIce 到 1）：推進、升降全部凍住，
 *   冰比水輕，整艘慢慢往上浮。修法：空白鍵抓時機（游標掃到亮的那一格的時候按，船殼通電加熱一下把冰震裂）
 * - 舵卡死（JAM）：被衝擊、強烈的海流硬扳，舵卡在某個角度：升降不聽使喚，一直往上（或往下）偏。
 *   修法：照畫面上的順序按方向鍵（手動校正）；按錯從頭來。拖太久（JAM_WORSEN 秒）沒修好會更嚴重、順序更長
 * - 系統當機（POWER）：火山的衝擊、火山彈打到，電力系統跳掉：聲納、燈全暗，推進器時有時無。
 *   過幾秒會自己恢復（暫時的）；空白鍵抓時機重新開機可以快一點
 * - 船殼破洞（BREACH）：撞岩壁、被火山打到的損傷累積到滿（World.dent，不會自己消退）就破一個洞，開始進水：越來越重、往下沉，
 *   水滿了整艘斷電、沉到底。修法：空白鍵抓時機（游標掃到亮的那一格的時候按，焊一片補丁）；補好以後抽水機把水抽掉，
 *   水位降下來才恢復電力。沉到底、斷電了也修得好（補丁是手動焊的，不用電）
 *
 * 公平：同時最多 MAX_ACTIVE 種；修好以後同一種至少隔 REARM 秒才會再來；每一種都修得好（不會卡死在故障裡）。
 * 發生、惡化、亂數都照雜湊（第幾次）決定，同樣的操作每次都一樣（測試、pnpm frame 才能重現）
 */
import { hash1 } from './noise'

export const FAULT = { FLIP: 0, TANGLE: 1, FREEZE: 2, JAM: 3, POWER: 4, BREACH: 5 } as const
export const NFAULT = 6
export type FaultKey = 'left' | 'right' | 'up' | 'down' | 'space'
/** 舵卡死的順序：0 ←、1 →、2 ↑、3 ↓ */
export const SEQ_KEYS: readonly FaultKey[] = ['left', 'right', 'up', 'down']

export const FAULT_NAME = ['翻覆', '螺旋槳纏住', '船殼冰封', '舵卡死', '系統當機', '船殼破洞']
export const SEV_NAME = ['', '輕微', '嚴重', '危急']

/** 翻覆：← → 交替幾次才扶得正（照嚴重程度） */
export const NEED_FLIP = [0, 6, 9, 13]
/** 纏住：↑ ↓ 按幾下才甩得掉 */
export const NEED_TANGLE = [0, 8, 12, 16]
/** 冰封：空白鍵抓準幾次 */
export const NEED_ICE = [0, 2, 3, 4]
/** 破洞：空白鍵抓準幾次才補得好（洞越大補丁越大片） */
export const NEED_PATCH = [0, 2, 3, 4]
/**
 * 破洞：幾秒進水進滿（滿了斷電、沉到底）。抓時機大約 1.4～2 秒抓準一次，危急的要抓準 4 次：
 * 14 秒來得及（按錯一兩次也還來得及），但是一邊開一邊修的話很緊
 */
export const FLOOD_T = [0, 30, 21, 14]
/** 破洞的大小（半徑，公尺；畫面用） */
export const HOLE_R = [0, 0.55, 0.8, 1.05]
/** 舵卡死：照順序按幾個方向鍵 */
export const SEQ_N = [0, 3, 4, 5]
/** 系統當機：自己恢復要幾秒（空白鍵每抓準一次少 POWER_HIT 的比例） */
export const POWER_T = [0, 4, 7, 10]
const POWER_HIT = 0.4
/** 翻覆、纏住：沒在修的時候進度每秒退多少 */
const DECAY = 0.05
/**
 * 抓時機（冰封、系統當機）：游標來回掃一趟幾秒、亮的那一格多寬（0～1 的比例，越嚴重越窄）、按錯以後幾秒不能再按。
 * 一趟 1.4 秒、最窄 0.15：游標在亮的那一格裡大約 0.2 秒，人來得及反應
 */
export const QTE_T = 1.4
export const QTE_W = [0, 0.26, 0.2, 0.15]
const QTE_LOCK = 0.35
/** 舵卡死：多久沒修好會更嚴重；纏住的時候全速硬推多久會纏得更緊 */
export const JAM_WORSEN = 9
export const TANGLE_WORSEN = 5
/** 修好以後同一種故障至少隔多久才會再發生 */
export const REARM = 8
/** 同時最多幾種故障 */
export const MAX_ACTIVE = 2
/** 翹起來、放回來要幾秒 */
export const FLIP_T = 0.7
/**
 * 翻覆翹多高（弧度，照嚴重程度）：輕微 70°、嚴重 95°（超過垂直）、危急整個翻過去（180°，上下顛倒）。
 * 是在畫面上的俯仰（船頭或船尾往上翹），不是轉體：船頭一直朝原來那邊
 */
export const FLIP_ANG = [0, 1.22, 1.66, Math.PI]
/** 扶正的進度到滿的時候翹的角度剩幾成（每交替一次放低一點，修好才整個放平） */
const FLIP_DOWN = 0.6
/** 每種故障的推力剩幾成（照嚴重程度；冰封是 0） */
const TANGLE_K = [1, 0.55, 0.3, 0.12]
export const FLIP_K = 0.45

/**
 * 第 n 次撞擊（火山：噴發柱正面、衝擊波、火山彈；猛的程度 st，HIT_MIN 以上）會造成什麼故障：
 * 回傳 FAULT 的種類 + 10 × 嚴重程度（沒事是 -1）。越猛越容易出事、越嚴重：大部分是輕微的，偶爾很慘；
 * 夠猛的（噴發柱正中間、大的衝擊波）才會翻覆，其他的是系統當機、舵卡死。照雜湊決定（同一次撞擊每次一樣）
 */
export function impactFault(n: number, seed: number, st: number): number {
  const r1 = hash1(n * 3, seed + 7001)
  const r2 = hash1(n * 3 + 1, seed + 7001)
  const r3 = hash1(n * 3 + 2, seed + 7001)
  if (r1 >= Math.min(0.9, 0.3 + 0.45 * st)) return -1
  const p3 = Math.max(0, Math.min(0.4, 0.35 * (st - 1)))
  const p2 = Math.max(0.1, Math.min(0.55, 0.2 + 0.35 * (st - 0.5)))
  const sev = r2 < p3 ? 3 : r2 < p3 + p2 ? 2 : 1
  const flipP = st > 0.75 ? Math.min(0.45, 0.2 + 0.3 * (st - 0.75)) : 0
  const k = r3 < flipP ? FAULT.FLIP : r3 < flipP + (1 - flipP) * 0.6 ? FAULT.POWER : FAULT.JAM
  return k + 10 * sev
}

/**
 * 第 n 次破洞多嚴重（1～3）：最後那一下撞得越猛（v：撞進岩壁的速度，m/s）洞越大。
 * 照雜湊決定：大部分是輕微的，偶爾很慘（全速正面撞上去的話常常是危急）
 */
export function breachSev(n: number, seed: number, v: number): number {
  const r = hash1(n, seed + 7043)
  const p3 = Math.max(0.05, Math.min(0.5, 0.03 * (v - 6)))
  const p2 = Math.max(0.2, Math.min(0.45, 0.2 + 0.03 * (v - 6)))
  return r < p3 ? 3 : r < p3 + p2 ? 2 : 1
}

export class Faults {
  /** 每種故障的嚴重程度（0 = 沒有）、修到哪裡了（0～1）、發生多久了、什麼時候以後才會再來 */
  readonly sev = new Uint8Array(NFAULT)
  readonly prog = new Float64Array(NFAULT)
  readonly age = new Float64Array(NFAULT)
  readonly rearm = new Float64Array(NFAULT)
  /**
   * 翹到哪裡了（0 平的、1 翹到底；畫面用，碰撞一律照平的）、往哪邊翹（1 逆時針、-1 順時針：每次照雜湊，
   * 朝右的時候逆時針是船頭往上）、翹到底是幾度（弧度，含方向；修好以後照這個角度放回來，不會一下子跳平）
   */
  flipE = 0
  flipDir = 1
  flipA = 0
  /** 扶正的時候搖一下（每交替一次往另一邊晃，慢慢回來；畫面用，弧度） */
  rock = 0
  private rockSign = 1
  /** 舵卡在哪裡（升降 -1～1） */
  jamY = 0
  /** 舵卡死：要照順序按的方向鍵（SEQ_KEYS 的第幾個）、按到第幾個 */
  readonly seq = new Uint8Array(8)
  seqN = 0
  seqK = 0
  /** 抓時機：亮的那一格的中心（0～1）、按錯以後什麼時候才能再按 */
  qteAt = 0.5
  qteLock = -Infinity
  /** 系統當機還要幾秒自己恢復 */
  powerLeft = 0
  /** 破洞在船身的哪裡（局部座標 u 船頭方向、v 往上；每次照雜湊，在船身中段的側面） */
  holeU = 0
  holeV = 0
  /** 上一下修的回饋（HUD 閃一下）：什麼時候、對還是錯 */
  fbT = -Infinity
  fbOk = true
  /** 總共發生過幾次、修好幾次、每一種發生過幾次（測試、HUD） */
  total = 0
  repaired = 0
  readonly seen = new Uint16Array(NFAULT)
  /** 交替：上一次按的是哪一邊（-1 ←、1 →；↑ 1、↓ -1） */
  private lastLR = 0
  private lastUD = 0
  /** 纏住的時候全速硬推了多久、舵卡死多久沒修好 */
  private strain = 0
  /** 雜湊用：第幾次 */
  private n = 0

  constructor(readonly seed: number) {}

  private rnd(): number {
    return hash1(++this.n, this.seed * 131 + 977)
  }

  has(k: number): boolean {
    return this.sev[k] > 0
  }

  /** 現在有幾種故障 */
  get active(): number {
    let n = 0
    for (let k = 0; k < NFAULT; k++) if (this.sev[k] > 0) n++
    return n
  }

  /** 全部清掉（重來、搬位置） */
  clear(): void {
    this.sev.fill(0)
    this.prog.fill(0)
    this.age.fill(0)
    this.rearm.fill(0)
    this.flipE = 0
    this.flipA = 0
    this.rock = 0
    this.jamY = 0
    this.seqN = this.seqK = 0
    this.powerLeft = 0
    this.strain = 0
  }

  /**
   * 發生故障 k（嚴重程度 sev）：已經有的話取比較嚴重的；剛修好還沒過 REARM 秒、同時已經有 MAX_ACTIVE 種的話不會發生。
   * 回傳有沒有真的發生（或變嚴重）
   */
  start(k: number, sev: number, t: number): boolean {
    sev = Math.max(1, Math.min(3, Math.round(sev)))
    if (this.sev[k] > 0) {
      if (sev <= this.sev[k]) return false
      this.worsen(k, sev)
      return true
    }
    if (t < this.rearm[k] || this.active >= MAX_ACTIVE) return false
    this.sev[k] = sev
    this.prog[k] = 0
    this.age[k] = 0
    this.total++
    this.seen[k]++
    if (k === FAULT.FLIP) {
      this.flipDir = this.rnd() < 0.5 ? 1 : -1
      this.flipA = FLIP_ANG[sev] * this.flipDir
    }
    if (k === FAULT.JAM) this.jam(sev)
    if (k === FAULT.POWER) this.powerLeft = POWER_T[sev]
    if (k === FAULT.BREACH) {
      // 船身中段的側面（避開船頭的聲納罩、船尾收窄的地方；不要太低：下半部的舊漆、龍骨附近看不清楚）
      this.holeU = -9 + 17 * this.rnd()
      this.holeV = -1.4 + 2.6 * this.rnd()
    }
    if (k === FAULT.FREEZE || k === FAULT.POWER || k === FAULT.BREACH) this.newWindow()
    this.strain = 0
    return true
  }

  /** 變嚴重（舵卡死：順序重排、更長；系統當機：時間加長） */
  private worsen(k: number, sev: number): void {
    this.sev[k] = sev
    if (k === FAULT.JAM) this.jam(sev)
    if (k === FAULT.POWER) this.powerLeft = Math.max(this.powerLeft, POWER_T[sev])
    if (k === FAULT.FREEZE || k === FAULT.BREACH) this.newWindow()
    this.age[k] = 0
    this.strain = 0
  }

  /** 舵卡死：卡在哪裡（越嚴重偏越多）、要按的順序（不會同一個鍵連三次） */
  private jam(sev: number): void {
    this.jamY = (this.rnd() < 0.5 ? 1 : -1) * (0.35 + 0.2 * sev)
    this.seqN = SEQ_N[sev]
    this.seqK = 0
    for (let i = 0; i < this.seqN; i++) {
      let a = Math.floor(this.rnd() * 4)
      if (i >= 2 && this.seq[i - 1] === a && this.seq[i - 2] === a) a = (a + 1 + Math.floor(this.rnd() * 3)) % 4
      this.seq[i] = a
    }
  }

  /** 抓時機：亮的那一格換一個地方（不會在最邊邊：游標在邊上折返，停留比較久，太好抓） */
  private newWindow(): void {
    this.qteAt = 0.2 + 0.6 * this.rnd()
  }

  /** 現在要抓時機的是哪一種故障（破洞最先：一直在進水；再來冰封；沒有 = -1） */
  get qteFor(): number {
    if (this.sev[FAULT.BREACH] > 0) return FAULT.BREACH
    if (this.sev[FAULT.FREEZE] > 0) return FAULT.FREEZE
    if (this.sev[FAULT.POWER] > 0) return FAULT.POWER
    return -1
  }

  /** 抓時機的游標在哪裡（0～1，來回掃） */
  qtePos(t: number): number {
    const p = (t / QTE_T) % 2
    return p < 1 ? p : 2 - p
  }

  /** 亮的那一格多寬（照要抓的那種故障的嚴重程度） */
  get qteW(): number {
    const k = this.qteFor
    return k < 0 ? 0 : QTE_W[this.sev[k]]
  }

  /** 翻覆：下一下要按哪一邊才算（-1 ←、1 →；交替，同一邊連按不算；還沒按過是 0：哪一邊都可以）。按鍵提示用 */
  get wantLR(): number {
    return -this.lastLR
  }

  /** 纏住：下一下按哪一個最快（1 ↑、-1 ↓；交替算一下、同一個連按只算半下；還沒按過是 0）。按鍵提示用 */
  get wantUD(): number {
    return -this.lastUD
  }

  /** 游標現在在不在亮的那一格裡（RouteBot、測試用） */
  qteIn(t: number): boolean {
    return this.qteFor >= 0 && Math.abs(this.qtePos(t) - this.qteAt) <= this.qteW / 2 && t >= this.qteLock
  }

  /** 修好了：清掉、記下什麼時候以後才會再來 */
  private fixed(k: number, t: number): void {
    this.sev[k] = 0
    this.prog[k] = 0
    this.rearm[k] = t + REARM
    this.repaired++
    if (k === FAULT.JAM) this.jamY = 0
    if (k === FAULT.POWER) this.powerLeft = 0
  }

  private feedback(ok: boolean, t: number): void {
    this.fbT = t
    this.fbOk = ok
  }

  /**
   * 按了一個鍵（剛按下去的那一下；按住不放的重複不算）。修故障用掉的話回傳 true：
   * 空白鍵沒用掉的話畫面那一層照常發聲納；方向鍵不管有沒有用掉都照常駕駛。
   * 鍵盤用這個；觸控的手勢（ui/touch-repair.ts）直接叫下面每一種故障自己的動作（rockLR、jerk、nudge、hit），
   * 進度、修好、回饋都是同一套
   */
  press(key: FaultKey, t: number): boolean {
    let used = false
    // 翻覆：← → 交替（同一邊連按不算）
    if (key === 'left' || key === 'right') used = this.rockLR(key === 'left' ? -1 : 1, t)
    // 纏住：↑ ↓ 連按（交替比較快：同一個鍵連按只算一半）
    if (key === 'up' || key === 'down') used = this.jerk(key === 'up' ? 1 : -1, t) || used
    // 舵卡死：照順序按（翻覆、纏住在用的鍵也照樣算：兩種一起來的時候不會卡死；按錯了也不算錯）
    if (key !== 'space' && this.nudge(key, t, used)) used = true
    // 破洞、冰封、系統當機：空白鍵抓時機
    if (key === 'space') {
      const k = this.qteFor
      if (k < 0) return used
      if (t < this.qteLock) return true
      if (this.qteIn(t)) this.hit(k, t)
      else {
        // 按錯：冰又結回去一點（補丁被水沖開一點），一下子不能再按
        this.feedback(false, t)
        if (k !== FAULT.POWER) {
          const need = k === FAULT.BREACH ? NEED_PATCH : NEED_ICE
          this.prog[k] = Math.max(0, this.prog[k] - 0.5 / need[this.sev[k]])
        }
        this.qteLock = t + QTE_LOCK
      }
      return true
    }
    return used
  }

  /**
   * 翻覆：往 d 那邊搖一下（-1 左、1 右；鍵盤的 ← →、觸控把搖桿左右甩）。要交替才算（同一邊連按不算），
   * 翹到底了才搖得動。回傳有沒有用掉
   */
  rockLR(d: number, t: number): boolean {
    if (this.sev[FAULT.FLIP] === 0 || this.flipE <= 0.8) return false
    if (d !== this.lastLR) {
      this.prog[FAULT.FLIP] += 1 / NEED_FLIP[this.sev[FAULT.FLIP]]
      this.rockSign = -this.rockSign
      this.rock = 0.3 * this.rockSign * (0.5 + this.prog[FAULT.FLIP])
      this.feedback(true, t)
      if (this.prog[FAULT.FLIP] >= 1 - 1e-9) this.fixed(FAULT.FLIP, t)
    }
    this.lastLR = d
    return true
  }

  /**
   * 纏住：螺旋槳往 d 抖一下（1 正轉、-1 反轉；鍵盤的 ↑ ↓、觸控在畫面上來回刷一下）。
   * 一正一反交替算一下，同一個方向連著只算半下。回傳有沒有用掉
   */
  jerk(d: number, t: number): boolean {
    if (this.sev[FAULT.TANGLE] === 0) return false
    this.prog[FAULT.TANGLE] += (d !== this.lastUD ? 1 : 0.5) / NEED_TANGLE[this.sev[FAULT.TANGLE]]
    this.lastUD = d
    this.feedback(true, t)
    if (this.prog[FAULT.TANGLE] >= 1 - 1e-9) this.fixed(FAULT.TANGLE, t)
    return true
  }

  /**
   * 舵卡死：往 key 那邊扳一下（鍵盤的方向鍵、觸控往那個方向滑一下）。照順序的話往下一個，錯了從頭來；
   * lenient = true（別的故障正在用這個鍵）的時候錯了不算。回傳有沒有用掉
   */
  nudge(key: FaultKey, t: number, lenient = false): boolean {
    if (this.sev[FAULT.JAM] === 0 || key === 'space') return false
    if (key === SEQ_KEYS[this.seq[this.seqK]]) {
      this.seqK++
      this.prog[FAULT.JAM] = this.seqK / this.seqN
      this.feedback(true, t)
      if (this.seqK >= this.seqN) this.fixed(FAULT.JAM, t)
    } else if (!lenient) {
      this.seqK = 0
      this.prog[FAULT.JAM] = 0
      this.feedback(false, t)
    }
    return true
  }

  /**
   * 破洞、冰封、系統當機：成功修了一下（鍵盤：抓時機抓準了；觸控：冰殼連點裂開一塊、補丁焊完一圈、按住重新開機充滿一次）。
   * 冰封、破洞的進度加一格（NEED_ICE、NEED_PATCH），當機剩下的時間少 POWER_HIT
   */
  hit(k: number, t: number): void {
    if (this.sev[k] === 0 || (k !== FAULT.BREACH && k !== FAULT.FREEZE && k !== FAULT.POWER)) return
    this.feedback(true, t)
    if (k !== FAULT.POWER) {
      const need = k === FAULT.BREACH ? NEED_PATCH : NEED_ICE
      this.prog[k] += 1 / need[this.sev[k]]
      if (this.prog[k] >= 1 - 1e-9) this.fixed(k, t)
    } else {
      this.powerLeft *= 1 - POWER_HIT
      this.prog[k] = 1 - this.powerLeft / POWER_T[this.sev[k]]
      if (this.powerLeft < 0.6) this.fixed(k, t)
    }
    if (this.sev[k] > 0) this.newWindow()
  }

  /**
   * 每一步：翻轉的動畫、進度退回去、惡化（纏住還全速硬推、舵卡死拖太久）、系統當機自己恢復。
   * throttle：現在的油門（-1～1）
   */
  step(dt: number, t: number, throttle: number): void {
    for (let k = 0; k < NFAULT; k++) if (this.sev[k] > 0) this.age[k] += dt
    // 翹起來、放回來（扶正的時候每按一下搖一下：rock，翹的角度放低一點；修好才整個放平）
    const fl = this.sev[FAULT.FLIP] > 0
    const want = fl ? 1 : 0
    const r = dt / FLIP_T
    this.flipE = this.flipE < want ? Math.min(want, this.flipE + r) : Math.max(want, this.flipE - r)
    this.rock *= Math.exp(-dt * 4)
    // 搖完了就是 0（一直剩一點點的話翻過去的時候永遠不是剛好 180°，查不到翻過去的表）
    if (Math.abs(this.rock) < 1e-3) this.rock = 0
    if (fl && this.flipE > 0.8) this.prog[FAULT.FLIP] = Math.max(0, this.prog[FAULT.FLIP] - DECAY * dt)
    if (fl) {
      const a = FLIP_ANG[this.sev[FAULT.FLIP]] * this.flipDir * (1 - FLIP_DOWN * this.prog[FAULT.FLIP])
      this.flipA += (a - this.flipA) * Math.min(1, dt * 6)
    }
    if (this.sev[FAULT.TANGLE] > 0) {
      this.prog[FAULT.TANGLE] = Math.max(0, this.prog[FAULT.TANGLE] - DECAY * 0.5 * dt)
      this.strain = Math.abs(throttle) > 0.75 ? this.strain + dt : Math.max(0, this.strain - dt * 0.5)
      if (this.strain > TANGLE_WORSEN && this.sev[FAULT.TANGLE] < 3) this.worsen(FAULT.TANGLE, this.sev[FAULT.TANGLE] + 1)
    }
    if (this.sev[FAULT.JAM] > 0 && this.age[FAULT.JAM] > JAM_WORSEN && this.sev[FAULT.JAM] < 3) this.worsen(FAULT.JAM, this.sev[FAULT.JAM] + 1)
    if (this.sev[FAULT.POWER] > 0) {
      this.powerLeft -= dt
      this.prog[FAULT.POWER] = Math.max(this.prog[FAULT.POWER], 1 - this.powerLeft / POWER_T[this.sev[FAULT.POWER]])
      if (this.powerLeft <= 0) this.fixed(FAULT.POWER, t)
    }
  }

  /** 推力剩幾成（翻覆、纏住、冰封；系統當機是一陣一陣的，另外在 World 算） */
  get thrustK(): number {
    let k = TANGLE_K[this.sev[FAULT.TANGLE]]
    if (this.sev[FAULT.FLIP] > 0) k *= FLIP_K
    if (this.sev[FAULT.FREEZE] > 0) k = 0
    return k
  }
}
