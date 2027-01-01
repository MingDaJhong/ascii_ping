/**
 * 井主的觸手怎麼在水裡動（粗細、花紋、顏色在 lordskin.ts；一條跟著斗篷的一欄布，lordcloth.ts 的 LIMB）。
 *
 * 以前照公式擺姿勢，末端一律捲成一圈，游得再快也一樣捲著。真的章魚游起來整條是直的、拖在後面，停下來才鬆開
 * （使用者給的照片），所以改成真的在水裡拖的繩子，跟著世界一步一步走：
 *   根部  第 0、1 個點跟著下襬走，從布的裡面鑽出來
 *   水    很黏，幾乎沒有慣性：點留在原地，被前後的點拉著走。所以牠一游，整條就順著水往後拉直，末端慢半拍才跟上
 *   肌肉  停著的時候每一條自己擺自己的（往外伸、長長的 S 形，末端有時候勾一下），力氣很小；
 *         游起來就把整條往後面收，稍微散開一點，不會十條疊成一條
 *   硬度  不會折成一個角，也不會繞成一圈：一段的頭尾不能靠得太近，游得越快越直
 *   布    碰到下襬就讓開，不會穿過斗篷
 *   奮力划  被打跑、送船的時候像章魚一樣捲起來蓄力，再一下子往後甩直（coil、lash；使用者要的，只有這兩個時候可以捲）
 * 全部是決定性的，每一步都不配置記憶體（開根號用 Math.sqrt：Math.hypot 每叫一次就配置一次）
 */
import { clamp, hash1, smoothstep, vnoise1 } from '../noise'
import type { LordCloth } from './lordcloth'

/** 一條觸手（一左一右一對一對的，轉到哪邊都好看）：露在外面多長、根部多粗（公尺）、平常往上斜多少（弧度）、會不會伸向船 */
export const ARMS = [
  [44, 2.7, 0.15, 1],
  [44, 2.7, 0.15, 1],
  [36, 2.8, -0.1, 0],
  [36, 2.8, -0.1, 0],
  [38, 2.6, 0.35, 0],
  [38, 2.6, 0.35, 0],
  [36, 2.8, 0, 0],
  [36, 2.8, 0, 0],
  [32, 2.4, 0.25, 0],
  [32, 2.4, 0.25, 0],
] as const
/** 一條幾個點，各在幾成長的地方（0 根部、1 末端；越靠近末端越密，才彎得起來） */
export const KNOTS = 13
const DENSE = 1.25
const U = Float64Array.from({ length: KNOTS }, (_, i) => 1 - (1 - i / (KNOTS - 1)) ** DENSE)
/** 幾成長的地方是第幾個點（中間的有小數） */
export const knotAt = (u: number): number => (KNOTS - 1) * (1 - (1 - u) ** (1 / DENSE))
/** 幾成長的地方多粗 */
export const girth = (w0: number, u: number): number => w0 * (1 - u) ** 0.75 + 0.14

/**
 * 水多黏：點自己的速度多快變成水的速度（每秒）；沒在動的時候每秒往下沉幾公尺；
 * 被拉著走的時候多快跟上那個速度（每秒，要比水小很多：太大的話末端像鞭子一樣亂甩，也拉不直）
 */
const DRAG = 4.5
const SINK = 0.25
const GLIDE = 1.2
/** 肌肉多有力（每秒把離想要的樣子差多少追回來幾成；根部、末端）；離船近的那兩條伸過去的時候再加多少 */
const FORCE = [5, 0.9] as const
const GRAB = 7
/** 伸過去搭在船的哪裡（離船的中間往前、往上幾公尺；往前 = 往牠的另一邊）：從上面、從底下；送船的時候托遠的那一頭、近的那一頭 */
const OVER = [-8, 6] as const
const BELOW = [-8, -7] as const
const HOLD = [10, -6.5] as const
const HELD = [-6, -6.5] as const
/**
 * 上下游的時候水最多沖多快（公尺／秒）：往下游（觸手往上飄；身體旁邊的、身體前面的）、往上游（觸手往下垂）。
 * 照真的速度沖的話，往下的時候十條全部豎在頭上、擋住項鍊，往上的時候全部垂到畫面外面
 */
const FLOW = [6, 1.5, 3] as const
/** 送船的時候水最多往後沖多快（公尺／秒）：照真的速度（一秒幾十公尺）沖的話，一慢下來觸手就往前甩到斗篷上 */
const STREAM = 6
/** 露在外面的離下襬至少多遠（公尺，再加上自己的粗細）：畫出來的線比這些點稍微切過彎的裡面，要多留一點 */
const CLEAR = 3
/** 從下襬鑽出來的時候往外撇多少（跟布的方向比）：直直往下的話一下子就掉出畫面 */
const SPLAY = 0.45
/** 相鄰兩截最多彎幾弧度（根部、末端）：不會折成一個角 */
const BEND = [0.55, 0.38] as const
/**
 * 前後的點互相拉幾次；游得快的時候後面的把前面的拉回去幾成。都不拉回去的話，彎的地方會像火車過彎一樣一路留到末端，游再快也拉不直；
 * 停著的時候不拉：肌肉沒什麼力氣，會被整條的重量拖住，縮成一團
 */
const PULLS = 6
const TAUT = 0.35
/**
 * 隔 3 個點、6 個點的頭尾直線距離至少是中間那一段長度的幾成（停著、游得快）：彎可以，繞成一圈不行。根部不管快慢都用鬆的：前面的要轉彎才拖得到後面去。
 * 慢慢撐開（每秒最多幾公尺）：一下子撐到底的話會跟水對打，整條像甩繩子一樣一直轉
 */
const OPEN = [
  [3, 0.93, 0.97],
  [6, 0.84, 0.94],
] as const
const OPEN_V = 5
/** 每一點跟前面第幾個點拉著：第一個剛好離那麼遠，其他的是不能比它近 */
const GAPS = [1, 2, OPEN[0][0], OPEN[1][0]]
/** 游起來十條往外散開多少（跟往後的比），一開一合多少、多快（每秒幾弧度） */
const FAN = [0.24, 0.12, 1.7] as const
/** 游起來的時候，還伸在前面的整條往下掃到後面去：每秒最多轉幾弧度、差多少以內就不管。只等水推的話，根部會追過末端，整條對折 */
const SWEEP = [1.1, 0.5] as const
/** 這一點到上一點、上上一點（彎到底的時候）多遠，除以全長 */
const LINK = Float64Array.from(U, (u, i) => (i > 0 ? u - U[i - 1] : 0))
const SPAN = Float64Array.from(U, (u, i) => (i > 1 ? Math.sqrt(LINK[i] ** 2 + LINK[i - 1] ** 2 + 2 * LINK[i] * LINK[i - 1] * Math.cos(BEND[0] + (BEND[1] - BEND[0]) * u)) : 0))

/**
 * 捲起來蓄力：根部到這幾成先往外伸、後面才一路捲（捲的地方離斗篷遠一點，不會撞到布）、一共捲幾弧度；
 * 這時候相鄰兩截可以彎得更多、一段的頭尾可以靠得更近（都是平常的幾成）；捲的時候肌肉再加多有力
 */
const COIL = [0.22, 1.05, 4.6] as const
const SOFT = [0.9, 0.28] as const
const HEAVE = 9
/**
 * 甩出去的時候肌肉再加多有力；往上甩的時候從下襬鑽出來往外撇多少（不然一半的長度都花在轉彎）；
 * 甩直以後水阻多多少（每秒），末端跟著水慢慢波動多大
 */
const STROKE = [28, 0.9, 55, 0.3] as const

/** 露在外面的每一點要離下襬多遠 */
const ROOM = Float64Array.from({ length: ARMS.length * KNOTS }, (_, k) => girth(ARMS[Math.floor(k / KNOTS)][1], U[k % KNOTS]) + CLEAR)

export class LordArms {
  /** 每一條 KNOTS 個點，現在在哪裡（還沒照透視）、多快 */
  readonly x = new Float64Array(ARMS.length * KNOTS)
  readonly y = new Float64Array(ARMS.length * KNOTS)
  readonly z = new Float64Array(ARMS.length * KNOTS)
  private readonly vx = new Float64Array(ARMS.length * KNOTS)
  private readonly vy = new Float64Array(ARMS.length * KNOTS)
  private readonly vz = new Float64Array(ARMS.length * KNOTS)
  /** 走這一步以前在哪裡 */
  private readonly ox = new Float64Array(KNOTS)
  private readonly oy = new Float64Array(KNOTS)
  private readonly oz = new Float64Array(KNOTS)
  private readonly root = new Float64Array(8)
  /** 每一點到 GAPS 的那幾個點多遠 */
  private readonly rest = new Float64Array(4 * KNOTS)
  /** 上一步身體在哪裡 */
  private bx = 0
  private by = 0
  /** 捲起來幾成；往 (lashX, lashY) 甩直幾成、十條往外散開多少（lord.ts 被打跑、送船的時候設） */
  coil = 0
  lash = 0
  lashX = 0
  lashY = 0
  fan = 0
  /** 送船：甩直以後穩穩地拖在後面幾成（甩出去的那一下是 0，才甩得像鞭子） */
  trail = 0

  /** 整隻一下子換到很遠的地方：跟著搬 */
  move(dx: number, dy: number): void {
    this.bx += dx
    this.by += dy
    for (let k = 0; k < this.x.length; k++) {
      this.x[k] += dx
      this.y[k] += dy
    }
  }

  /**
   * 走一步。(sx, sy) 船在哪裡、reach 伸向船幾成、hold 正在用觸手送船（前面兩條從底下托著，水不把它沖走；其他的在划水）；
   * put：直接擺成想要的樣子（剛出現的時候）
   */
  step(C: LordCloth, t: number, h: number, sx: number, sy: number, reach: number, hold: boolean, put: boolean): void {
    const { x, y, z, vx, vy, vz, ox: wasX, oy: wasY, oz: wasZ, root: R } = this
    // 送船、衝走的時候水跟著牠走（照這一步真的走多少，不照慢慢跟上的 run、rise），只留一點往後沖（STREAM）；其他時候水不動
    const swept = (hold || C.bolt) && !put
    const bodyX = swept ? (C.bx - this.bx) / h : 0
    const bodyY = swept ? (C.by - this.by) / h : 0
    this.bx = C.bx
    this.by = C.by
    const slow = hold || C.bolt ? STREAM / Math.max(STREAM, Math.sqrt(C.run * C.run + C.rise * C.rise)) : 1
    const fan = FAN[0] + FAN[1] * Math.sin(t * FAN[2])
    // 水自己也在慢慢流
    const flowX = 1.3 * Math.sin(t * 0.23) + 0.7 * Math.sin(t * 0.61 + 2)
    const flowZ = 1.2 * Math.sin(t * 0.19 + 4)
    const q1 = 1 - Math.exp(-GLIDE * h)
    for (let n = 0; n < ARMS.length; n++) {
      const [length, w0, el, far] = ARMS[n]
      C.hem(n, w0, R)
      // 托著船的不划、不跟著水飄
      const own = hold && far > 0
      const run = own ? 0 : C.run * slow
      const rise = own ? 0 : C.rise * slow
      const coil = own ? 0 : this.coil
      const lash = own ? 0 : this.lash
      const trail = own ? 0 : this.trail
      const q0 = 1 - Math.exp(-(DRAG + STROKE[2] * trail) * h)
      const wx = swept ? bodyX - run : 0
      const wy = swept ? bodyY - rise : 0
      const f1 = hash1(n, 531) * 6.283
      const f2 = hash1(n, 532) * 6.283
      // 往外的方向壓扁一點、往左右偏：正對鏡頭的話只看得到一根柱子
      const ox = R[6]
      const oz = R[7]
      const A = Math.atan2(0.5 * oz, ox + 0.8 * C.swing[n] * Math.abs(oz)) + 0.22 * vnoise1(t * 0.17 + 31 * n, 651)
      // 身體前面的、要從斗篷底下繞到後面去的，往下游的時候不往上飄：會橫在斗篷前面、擋住項鍊
      const front = Math.max(smoothstep(0.1, 0.5, Math.sin(A)), smoothstep(0, 0.4, (run * ox) / (Math.abs(run) + 3)))
      const up = clamp(rise, -(FLOW[0] + (FLOW[1] - FLOW[0]) * front), FLOW[2])
      const flowY = wy + 0.6 * Math.sin(t * 0.31 + 1) - SINK + rise - up
      // 游得越快，晃的、勾的越要收起來，整條往後面順
      const speed = Math.sqrt(run * run + up * up)
      const fast = smoothstep(1.5, 8, speed)
      const calm = 1 - 0.85 * fast
      const back = 1 / (speed || 1)
      // 每一條各自慢慢換姿勢：從下襬出來先垂多低、再抬多高、末端往上勾還是往下垂。
      // 不能一路往下垂：下襬離畫面的下緣只有大約 8 公尺，垂下去就看不到了
      const droop = 0.45 + 0.35 * vnoise1(t * 0.09 + 17 * n, 652)
      const lift = 0.55 + 0.35 * vnoise1(t * 0.07 + 13 * n, 654)
      const hook = 0.2 + 1 * vnoise1(t * 0.12 + 23 * n, 653)
      // 船在外面或旁邊才伸過去：在背後、頭頂上的話會穿過自己的斗篷
      const bx = sx - R[0]
      const by = Math.abs(sy - R[1])
      const flat = Math.sqrt(bx * bx + R[2] * R[2]) || 1
      const grab = far * reach * smoothstep(-0.35, 0.15, (bx * ox - R[2] * oz) / flat) * smoothstep(0.35, 0.8, flat / (by + 1))
      // 伸過去搭在哪裡：一條從上面、一條從底下，碰到以後沿著船身摸過去；送船的時候兩條都在船底下，一條托遠的那一頭、一條托近的
      const to = bx < 0 ? -1 : 1
      const on = hold ? (n === 0 ? HOLD : HELD) : n === 0 ? OVER : BELOW
      const gx = sx + to * on[0]
      const gy = sy + on[1]

      const at = n * KNOTS
      for (let i = 0; i < KNOTS; i++) {
        wasX[i] = x[at + i]
        wasY[i] = y[at + i]
        wasZ[i] = z[at + i]
      }
      x[at] = R[0]
      y[at] = R[1]
      z[at] = R[2]
      // 順著布鑽出來，稍微往外撇；游起來水把它往斗篷裡面壓的話就先轉過去（往外壓不動，外面是布）
      const turn = fast * smoothstep(0, 0.6, run * back * ox)
      const splay = SPLAY * (1 - turn) + STROKE[1] * lash * Math.max(0, this.lashY)
      const dx = R[3] - run * back * turn + ox * splay
      const dy = R[4] - up * back * turn
      const dz = R[5] + oz * splay
      const l1 = (length * LINK[1]) / Math.sqrt(dx * dx + dy * dy + dz * dz)
      x[at + 1] = R[0] + dx * l1
      y[at + 1] = R[1] + dy * l1
      z[at + 1] = R[2] + dz * l1
      if (fast > 0 && !put) this.sweep(at, h * fast, -run * back, -up * back - 0.5)
      // 甩直以後這一節該在哪裡
      let tx = x[at + 1]
      let ty = y[at + 1]
      let tz = z[at + 1]
      // ── 肌肉、水 ──
      for (let i = 2; i < KNOTS; i++) {
        const k = at + i
        const p = k - 1
        const u = U[i]
        const L = length * LINK[i]
        const E = el - droop * (1 - smoothstep(0.05, 0.3, u)) + lift * smoothstep(0.1, 0.4, u) + calm * (hook * smoothstep(0.55, 1, u) + 0.5 * u * Math.sin(t * 0.65 + f1 - 4 * u) + 0.15 * u * Math.sin(t * 1.3 + f2 - 8 * u))
        const B = A + calm * 0.4 * u * Math.sin(t * 0.57 + f2 - 3.5 * u)
        let ex = Math.cos(E) * Math.cos(B)
        let ey = Math.sin(E)
        let ez = Math.cos(E) * Math.sin(B)
        ex += (-run * back + fan * Math.cos(A) - ex) * fast
        ey += (-up * back - ey) * fast
        ez += (fan * Math.sin(A) - ez) * fast
        const g = grab * smoothstep(0.02, 0.2, u) * (1 - smoothstep(0.82, 1, u))
        if (g > 0) {
          const qx = gx - x[p]
          const qy = gy - y[p]
          const d = Math.sqrt(qx * qx + qy * qy + z[p] * z[p]) || 1
          // 碰到了就沿著船身摸過去
          const c = 1 - smoothstep(2, 9, d)
          ex += (qx / d + (to - qx / d) * c - ex) * g
          ey += ((qy / d) * (1 - c) - ey) * g
          ez += (-z[p] / d - ez) * g
        }
        if (coil > 0) {
          const q = 0.05 + 0.25 * Math.sin(f1) + COIL[2] * smoothstep(COIL[0], COIL[1], u)
          ex += (Math.cos(q) * Math.cos(A) - ex) * coil
          ey += (Math.sin(q) - ey) * coil
          ez += (Math.cos(q) * Math.sin(A) - ez) * coil
        }
        if (lash > 0) {
          ex += (this.lashX + this.fan * Math.cos(A) - ex) * lash
          ey += (0.12 * Math.sin(f1) + this.lashY - ey) * lash
          ez += (this.fan * Math.sin(A) - ez) * lash
        }
        // 跟上一截的方向折衷：整條才順
        const b = 0.5 / (length * LINK[i - 1])
        ex += b * (x[p] - x[p - 1])
        ey += b * (y[p] - y[p - 1])
        ez += b * (z[p] - z[p - 1])
        const e = L / (Math.sqrt(ex * ex + ey * ey + ez * ez) || 1)
        let px = x[p] + ex * e
        let py = y[p] + ey * e
        let pz = z[p] + ez * e
        if (trail > 0) {
          // 每一節各自靠到該在的地方，不跟著前一節走：跟著走的話一點點抖動一節一節放大，整條一直彈、皺成一團
          const qx = this.lashX + this.fan * Math.cos(A) + STROKE[3] * u * Math.sin(2.3 * t - 5 * u + f1)
          const qy = this.lashY + 0.12 * Math.sin(f1)
          const qz = this.fan * Math.sin(A) + STROKE[3] * u * Math.sin(1.9 * t - 4 * u + f2)
          const m = L / (Math.sqrt(qx * qx + qy * qy + qz * qz) || 1)
          tx += qx * m
          ty += qy * m
          tz += qz * m
          px += (tx - px) * trail
          py += (ty - py) * trail
          pz += (tz - pz) * trail
        }
        if (put) {
          x[k] = px
          y[k] = py
          z[k] = pz
          vx[k] = vy[k] = vz[k] = 0
          continue
        }
        const K = FORCE[0] + (FORCE[1] - FORCE[0]) * u + GRAB * g + HEAVE * coil + STROKE[0] * lash
        vx[k] += (wx + flowX * u + K * (px - wasX[i]) - vx[k]) * q0
        vy[k] += (flowY + K * (py - wasY[i]) - vy[k]) * q0
        vz[k] += (flowZ * u + K * (pz - wasZ[i]) - vz[k]) * q0
        x[k] = wasX[i] + vx[k] * h
        y[k] = wasY[i] + vy[k] * h
        z[k] = wasZ[i] + vz[k] * h
      }
      // 送船的時候水沖得不快，甩出去的那一下要自己拉直
      this.relax(C, at, length, Math.max(fast, lash), coil, (OPEN_V * h) / PULLS)
      if (put) continue
      for (let i = 2; i < KNOTS; i++) {
        const k = at + i
        vx[k] += (clamp((x[k] - wasX[i]) / h, -60, 60) - vx[k]) * q1
        vy[k] += (clamp((y[k] - wasY[i]) / h, -60, 60) - vy[k]) * q1
        vz[k] += (clamp((z[k] - wasZ[i]) / h, -60, 60) - vz[k]) * q1
      }
    }
  }

  /**
   * 第 at 個點開始的那一條（全長 length）：不會拉長，也不會折成一個角；碰到布就讓開。
   * fast：游得多快（0～1）；coil：捲起來幾成；wide：一次最多撐開幾公尺
   */
  private relax(C: LordCloth, at: number, length: number, fast: number, coil: number, wide: number): void {
    const { x, y, z, rest } = this
    const taut = TAUT * fast
    const bend = 1 - (1 - SOFT[0]) * coil
    const near = 1 - (1 - SOFT[1]) * coil
    for (let i = 2; i < KNOTS; i++) {
      rest[4 * i] = length * LINK[i]
      rest[4 * i + 1] = length * SPAN[i] * bend
      for (let e = 0; e < OPEN.length; e++) {
        const o = OPEN[e]
        const j = i - o[0]
        if (j >= 0) rest[4 * i + 2 + e] = length * (U[i] - U[j]) * (o[1] + (o[2] - o[1]) * fast * smoothstep(1, 4, j)) * near
      }
    }
    // 這一段一步要跑兩千多次，所以直接寫在這裡：拆成函式的話，每叫一次都要替傳進去的小數配置一次記憶體
    for (let it = 0; it <= PULLS; it++) {
      // 讓開布以後最後再走一次，只管長度
      const last = it === PULLS
      for (let i = 2; i < KNOTS; i++) {
        const b = at + i
        for (let e = 0; e < (last ? 1 : GAPS.length); e++) {
          const j = i - GAPS[e]
          if (j < 0) continue
          const a = at + j
          const L = rest[4 * i + e]
          const dx = x[b] - x[a]
          const dy = y[b] - y[a]
          const dz = z[b] - z[a]
          const d2 = dx * dx + dy * dy + dz * dz
          if (e > 0 && d2 >= L * L) continue
          const d = Math.sqrt(d2) || 1e-6
          const q = Math.max(e > 1 ? -wide : -1e9, d - L) / d
          // 前面的被拉回去幾成，後面的走剩下的
          const ka = last || j < 2 ? 0 : taut
          x[a] += dx * q * ka
          y[a] += dy * q * ka
          z[a] += dz * q * ka
          x[b] -= dx * q * (1 - ka)
          y[b] -= dy * q * (1 - ka)
          z[b] -= dz * q * (1 - ka)
        }
      }
      if (last || it < PULLS - 2) continue
      for (let k = at + 2; k < at + KNOTS; k++) C.shove(x, y, z, k, ROOM)
    }
  }

  /** 整條繞著根部往 (tx, ty) 那一邊轉一點（h 是這一步多久） */
  private sweep(at: number, h: number, tx: number, ty: number): void {
    const { x, y, z, ox: wasX, oy: wasY, oz: wasZ } = this
    const rx = x[at]
    const ry = y[at]
    const rz = z[at]
    // 從根部到三分之二的地方現在朝哪裡，跟該去的方向差多少
    const j = Math.round(0.67 * (KNOTS - 1))
    const cx = wasX[j] - rx
    const cy = wasY[j] - ry
    const cz = wasZ[j] - rz
    let ax = -cz * ty
    let ay = cz * tx
    let az = cx * ty - cy * tx
    const l = Math.sqrt(ax * ax + ay * ay + az * az)
    const a = Math.min(SWEEP[0] * h, Math.atan2(l, cx * tx + cy * ty) - SWEEP[1])
    if (a <= 0 || l < 1e-6) return
    ax /= l
    ay /= l
    az /= l
    const c = Math.cos(a)
    const s = Math.sin(a)
    for (let i = 2; i < KNOTS; i++) {
      const px = wasX[i] - rx
      const py = wasY[i] - ry
      const pz = wasZ[i] - rz
      const d = (ax * px + ay * py + az * pz) * (1 - c)
      wasX[i] = rx + px * c + (ay * pz - az * py) * s + ax * d
      wasY[i] = ry + py * c + (az * px - ax * pz) * s + ay * d
      wasZ[i] = rz + pz * c + (ax * py - ay * px) * s + az * d
    }
  }
}
