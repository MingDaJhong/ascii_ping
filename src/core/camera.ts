/**
 * 鏡頭：潛水艇固定在畫面中間附近，海底的環境在它四周移動（不是鏡頭去追潛水艇）。
 *
 * 跟的是潛水艇在世界裡的位置：每一步的目標 = 潛水艇的位置 + 固定的偏移（anchor：船身的中間放在畫面中間，
 * 左右稍微往船頭那邊一點，前面才看得比較遠）。偏移只跟畫面大小、船頭朝哪邊有關，跟速度無關：
 * 全速往前、全速倒車、再全速往前，潛水艇在畫面上的位置都不變；轉身的時候偏移跟著船身（k）慢慢換到另一邊。
 *
 * 只多做一件事：很緊的臨界阻尼彈簧（SMOOTH 秒）把「位置的小跳動」吃掉。
 *   - 碰到岩壁的時候，潛水艇是被一點一點推出來的（world.ts 的 collide，推出來的量不在速度裡），
 *     直接黏在潛水艇上的話，撞牆、沿著牆刮的時候整個畫面會跟著抖
 *   - 彈簧的「目標速度」用潛水艇的速度（前饋），所以潛水艇等速移動時鏡頭一點都不落後；
 *     加速、急煞、掉頭的時候落後 = 加速度 / ω²（ω = 2 / SMOOTH），全速掉頭也只有幾公分。
 *     轉身的時候偏移也在變：偏移變的速度也加進目標速度（只算船身左右比例 k 造成的，畫面大小變了不算：那個讓彈簧慢慢跟）
 *   - 臨界阻尼：不會晃過頭、不會來回修正
 *   - 每一步照公式精確地算（不是一小步一小步近似），所以畫面每秒幾格（dt 大小）都一樣穩
 *
 * 畫面很窄（手機直拿，潛水艇差不多跟畫面一樣寬）：偏移限制在整艘潛水艇都看得到的範圍。
 *
 * 不碰 DOM、不用 Math.random：同樣的操作，鏡頭每次都走一樣的路（測試、pnpm frame 才重現得了）。
 */

/** 彈簧多緊（秒）：越小越黏在潛水艇上；太大的話急加速、急煞時潛水艇會偏離中間 */
export const SMOOTH = 0.09
/** 左右往前多看多少（畫面寬的幾成，固定的，跟速度無關） */
export const FORWARD = 0.05
/** 潛水艇的範圍（局部座標：船尾 -19.6、船頭 16.4、龍骨 -4.6、桅杆頂 12.4，俯仰到最大上下再多 3 公尺）、畫面邊上要留的空間 */
const TAIL = -19.6
const NOSE = 16.4
const KEEL = -7.6
const MAST = 15.4
const EDGE = 1.5
/** 船身看起來的中間（局部座標）：放在畫面中間 */
export const MID_U = (TAIL + NOSE) / 2
export const MID_V = 3.9

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v)

/** 鏡頭要知道的潛水艇：原點、速度、船身左右的比例（1 朝右、-1 朝左） */
export interface CamSubject {
  x: number
  y: number
  vx: number
  vy: number
  k: number
}

export class Camera {
  /** 畫面中間的世界座標 */
  readonly pos = { x: 0, y: 0 }
  /** 鏡頭的速度（公尺／秒） */
  private vx = 0
  private vy = 0
  private ready = false
  private readonly goal = { x: 0, y: 0 }
  private readonly prev = { x: 0, y: 0 }
  /** 上一步的船身左右比例、船擺到正中間幾成 */
  private k = 1
  private mid = 0
  private lean = 0

  /** 下一步直接跳到目標（剛開始、潛水艇被搬走） */
  reset(): void {
    this.ready = false
  }

  /**
   * 還沒走第一步以前先放在潛水艇那裡（下一步照樣直接跳到目標）。不放的話鏡頭在 (0, 0)：
   * 載入完的第一格畫面會去要原點附近的地形（關卡的起點不在原點），還沒算的話只好當場算，整個畫面卡住
   */
  place(s: CamSubject, viewW: number, viewH: number): void {
    Camera.anchor(s.x, s.y, viewW, viewH, this.pos, s.k)
    this.ready = false
  }

  /**
   * 潛水艇原點在 (sx, sy)、船身左右比例 k 的時候，鏡頭（畫面中間）要在哪裡：寫進 out。
   * mid：不往前多看、把船擺到正中間幾成（井主的解夢：轉盤圍著船，level/lord.ts）；lean：往旁邊移幾公尺（看千眼趕走井主，船一樣整艘看得到）
   */
  static anchor(sx: number, sy: number, viewW: number, viewH: number, out: { x: number; y: number }, k = 1, mid = 0, lean = 0): void {
    const hw = viewW / 2
    const hh = viewH / 2
    // 整艘潛水艇在畫面裡的話，鏡頭可以在哪裡（畫面比潛水艇還小的時候對準中間）；朝左的話船頭、船尾對調
    const right = sx + Math.max(k * NOSE, k * TAIL)
    const left = sx + Math.min(k * NOSE, k * TAIL)
    let xlo = right + EDGE - hw
    let xhi = left - EDGE + hw
    let ylo = sy + MAST + EDGE - hh
    let yhi = sy + KEEL - EDGE + hh
    if (xlo > xhi) xlo = xhi = (xlo + xhi) / 2
    if (ylo > yhi) ylo = yhi = (ylo + yhi) / 2
    out.x = clamp(sx + k * (MID_U + FORWARD * (1 - mid) * viewW) + lean, xlo, xhi)
    out.y = clamp(sy + MID_V, ylo, yhi)
  }

  /** 走一步：s 是潛水艇（原點、速度），viewW × viewH 是畫面看得到多大（公尺），mid 是把船擺到正中間幾成、lean 是往旁邊移幾公尺 */
  update(dt: number, s: CamSubject, viewW: number, viewH: number, mid = 0, lean = 0): void {
    const g = this.goal
    Camera.anchor(s.x, s.y, viewW, viewH, g, s.k, mid, lean)
    if (!this.ready) {
      this.pos.x = g.x
      this.pos.y = g.y
      this.vx = s.vx
      this.vy = s.vy
      this.k = s.k
      this.mid = mid
      this.lean = lean
      this.ready = true
      return
    }
    if (dt <= 0) return
    // 轉身、擺到正中間：同樣的畫面大小，k、mid 從上一步變到這一步，偏移變了多少
    const p = this.prev
    Camera.anchor(s.x, s.y, viewW, viewH, p, this.k, this.mid, this.lean)
    this.k = s.k
    this.mid = mid
    this.lean = lean
    const tvx = s.vx + (g.x - p.x) / dt
    const tvy = s.vy + (g.y - p.y) / dt
    // 臨界阻尼的彈簧，照公式算這一步。誤差 e = 鏡頭 − 目標、de = 鏡頭的速度 − 潛水艇的速度：
    // e(t) = (e0 + (de0 + ω e0) t) e^(−ωt)，de(t) = (de0 − ω (de0 + ω e0) t) e^(−ωt)
    // e0 是這一步「開始」的時候的誤差：潛水艇這一步已經走了 速度 × dt，目標要退回去（不然每一步都少算一段，等速也會落後）；
    // 碰撞推出來的那一點不在速度裡，留在 e0 裡，由彈簧慢慢吃掉
    const w = 2 / SMOOTH
    const ex = Math.exp(-w * dt)
    let e = this.pos.x - (g.x - tvx * dt)
    let de = this.vx - tvx
    let k = de + w * e
    this.pos.x = g.x + (e + k * dt) * ex
    this.vx = tvx + (de - w * k * dt) * ex
    e = this.pos.y - (g.y - tvy * dt)
    de = this.vy - tvy
    k = de + w * e
    this.pos.y = g.y + (e + k * dt) * ex
    this.vy = tvy + (de - w * k * dt) * ex
  }
}
