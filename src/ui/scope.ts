/**
 * 小聲納螢幕：儀表上一個圓形的聲納顯示（Barotrauma 的聲納就是這種圓形螢幕），用點字畫，每個字 2 × 4 個點。
 *
 * 中心是潛水艇的聲納罩（現在的位置），外圈是聲納最遠打得到的距離（RANGE），上面是世界的上面。
 * 主畫面只看得到附近一百多公尺寬，這裡看得到整個 RANGE：前面、上下還很遠的岩壁先在這裡出現。
 * 畫的東西都來自世界裡同一份資料，跟主畫面同步：
 * - 波前：一個往外擴大的圓
 * - 岩壁的回波：每個 ping 發出去的時候往四周量過「最先碰到岩石有多遠」（Ping.hit），波前掃過那個距離才出現，
 *   之後一點一點消失（點字只有亮、不亮兩種，所以每個點用亂數決定什麼時候消失，整體看起來是慢慢變淡）；
 *   礦石（Ping.ore）的回波消散得快很多（ORE_FADE 倍），波前掃過那一下才看得到
 * - 魚群的回波、中間一個小小的潛水艇、發現的打撈箱（黃色）
 * - 夢沒有醒（core/level/curse.ts）：假的那幾秒整個螢幕都在燒（橘色），看不到真的回波、據點的方向（還在井裡的時候只是零零落落的火，都還看得到）
 * - 千眼的小孩叫的那一圈（黃綠色）：一路衝出外圈，傳遍整張地圖
 * - 異文（紫色）：牠在哪裡、牠說過的遺物（一個小圈）
 * - 關卡：終點的據點（粉紅色的閘門，一閃一閃；在 RANGE 外面的話畫在外圈上、指出方向）、附近還沒記的信標（小十字）
 *
 * 點字一個字只有一種顏色：所以疊好幾層一樣大的 <pre>（外框、潛水艇、波前、回波、魚），每層一種顏色。
 * 點不是正方形（字型決定字的寬高、行高）：第一次顯示的時候量字的大小，橫的、直的半徑分開算，看起來才是圓的。
 * 用 ResizeObserver 量（不在每一格裡讀版面，不會逼瀏覽器重排）；藏起來的時候（手機直拿）不畫。
 * 一秒最多重畫 30 次（見 REDRAW）
 */
import { curseDeep, curseOf } from '../core/level/curseskin'
import { RELICS } from '../core/level/den'
import { cryR } from '../core/level/gem'
import { HOME_MID } from '../core/level/home'
import { BODY_MID } from '../core/level/plan'
import { REL } from '../core/level/yiwen'
import { hash2 } from '../core/noise'
import { BINS, ORE_FADE, RANGE, SPEED, type Ping } from '../core/sonar'
import { DOME_U, toWorld } from '../core/sub'
import type { World } from '../core/world'

const COLS = 25
const ROWS = 17
const DW = COLS * 2
const DH = ROWS * 4
const CX = DW / 2
const CY = DH / 2
/** 回波在螢幕上最多留多久（秒，從波前掃到那裡算起）：跟主畫面一樣褪得快（sonar.ts 的 echoDecay），要再發 ping 才看得到 */
const KEEP = 4.5
/**
 * 隔多久（秒）才重畫。每換一次字瀏覽器都要重新排版，每一格都換的話佔掉主執行緒四分之一的時間；螢幕只有幾十個點寬，一秒 30 次看不出差別。
 * 比 1/30 少一點：一秒 60 格的時候剛好每兩格畫一次，不會因為時間差一點點變成三格一次
 */
const REDRAW = 0.028
/** 據點的圖示：一扇閘門（切角的門框、中間的接縫；點字的點 x、y，y 往下是正的；海圖也用） */
export const GATE = [-1, -3, 0, -3, 1, -3, -2, -2, 2, -2, -3, -1, 3, -1, -3, 0, 3, 0, -3, 1, 3, 1, -3, 2, 3, 2, -3, 3, 3, 3, 0, -1, 0, 0, 1, 1, 0, 2, 0, 3]
/** 夢沒有醒：岩壁邊上幾公尺整片都亮、亮幾成，裡面零零落落亮幾成，一秒跳幾次 */
const FIRE = { SKIN: 8, EDGE: 0.9, DEEP: 0.2, HZ: 8 } as const
/** 每個 ping 畫幾個方向（BINS 太多了，螢幕只有幾十個點寬） */
const DIRS = 256
const STEP = BINS / DIRS

// 點字的點：第 py 列（0～3）、第 px 欄（0～1）是第幾個位元
const BIT = [
  [0, 3],
  [1, 4],
  [2, 5],
  [6, 7],
]

function plot(buf: Uint8Array, x: number, y: number): void {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  if (xi < 0 || yi < 0 || xi >= DW || yi >= DH) return
  buf[(yi >> 2) * COLS + (xi >> 1)] |= 1 << BIT[yi & 3][xi & 1]
}

/** 一層：一個 <pre>、一份點 */
class Layer {
  readonly el = document.createElement('pre')
  readonly dots = new Uint8Array(COLS * ROWS)
  /** 上一次寫進 DOM 的點（一樣就不用再組字串：每一格組四層字串會一直配置記憶體） */
  private readonly prev = new Uint8Array(COLS * ROWS).fill(255)

  constructor(cls: string) {
    this.el.className = cls
  }

  /** 點 → 點字，跟上次一樣就不動 DOM（codes 是共用的暫存，換行已經放好了） */
  flush(codes: number[]): void {
    const d = this.dots
    const prev = this.prev
    let same = true
    for (let q = 0; q < d.length; q++) {
      if (d[q] !== prev[q]) {
        same = false
        break
      }
    }
    if (same) return
    prev.set(d)
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < COLS; i++) codes[j * (COLS + 1) + i] = 0x2800 + d[j * COLS + i]
    }
    this.el.textContent = String.fromCharCode(...codes)
  }
}

export class Scope {
  readonly el = document.createElement('div')
  private readonly base = new Layer('base')
  private readonly sub = new Layer('sub')
  private readonly wave = new Layer('wave')
  private readonly kid = new Layer('kid')
  private readonly echo = new Layer('echo')
  private readonly fire = new Layer('fire')
  private readonly fish = new Layer('fish')
  private readonly loot = new Layer('loot')
  private readonly alien = new Layer('alien')
  private readonly goal = new Layer('goal')
  private readonly codes: number[] = new Array<number>(COLS * ROWS + ROWS - 1).fill(0x2800)
  /** 外圈的半徑（橫的、直的各幾個點）；0 = 還沒量到（還沒顯示、藏起來了） */
  private rx = 0
  private ry = 0
  /** 最近的幾個 ping（世界裡的 ping 傳完就丟了，這裡多留一下，讓遠的回波也能慢慢消失） */
  private readonly recent: Ping[] = []
  private readonly at = { x: 0, y: 0 }
  /** 夢沒有醒：這一段的數字、每個點在假的岩石裡多深、是哪一段算的（一段算一次） */
  private readonly curse = new Float32Array(12)
  private readonly deep = new Float32Array(DW * DH)
  private burnT = NaN
  private ro: ResizeObserver | null = null
  /** 上一次重畫的時候世界走到幾秒（-Infinity：下一格馬上重畫） */
  private drawn = -Infinity
  /** 迷你聲納上的潛水艇是照哪個左右比例畫的 */
  private subK = 1

  constructor() {
    this.el.className = 'scope'
    this.el.setAttribute('aria-hidden', 'true')
    for (let j = 0; j < ROWS - 1; j++) this.codes[j * (COLS + 1) + COLS] = 10
    // 先放空白的點字（量大小用；空白的點字跟其他點字一樣寬）
    for (const l of [this.base, this.sub, this.wave, this.kid, this.echo, this.fire, this.fish, this.loot, this.alien, this.goal]) {
      this.el.append(l.el)
      l.el.textContent = String.fromCharCode(...this.codes)
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.measure())
      this.ro.observe(this.base.el)
    }
  }

  private measure(): void {
    this.drawn = -Infinity
    const r = this.base.el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) {
      this.rx = this.ry = 0
      return
    }
    // 點的寬高比（高 ÷ 寬）：直的 ry 個點跟橫的 rx 個點一樣長
    const aspect = r.height / DH / (r.width / DW)
    this.ry = Math.min(CY - 1, (CX - 1) / aspect)
    this.rx = this.ry * aspect
    const f = this.base.dots
    f.fill(0)
    for (let k = 0; k < 240; k++) {
      const a = (k / 240) * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      plot(f, CX + c * this.rx, CY + s * this.ry)
      if (k % 6 === 0) plot(f, CX + c * this.rx * 0.5, CY + s * this.ry * 0.5)
    }
    for (let k = 1; k <= 3; k++) {
      // 上下左右的刻度（往圓心多畫幾點）
      const u = 1 - k * 0.045
      plot(f, CX + this.rx * u, CY)
      plot(f, CX - this.rx * u, CY)
      plot(f, CX, CY + this.ry * u)
      plot(f, CX, CY - this.ry * u)
    }
    this.base.flush(this.codes)
    this.drawSub(this.subK)
  }

  /** 中間的潛水艇（聲納罩在船頭，所以船身往船尾那邊畫）：船身一條線 + 指揮塔。k 是船身左右的比例（朝左是負的） */
  private drawSub(k: number): void {
    this.subK = k
    if (this.rx === 0) return
    const sb = this.sub.dots
    sb.fill(0)
    const kx = (this.rx / RANGE) * k
    const ky = this.ry / RANGE
    for (let u = -33; u <= 0; u += 2) plot(sb, CX + u * kx, CY)
    plot(sb, CX - 14 * kx, CY - 7 * ky)
    this.sub.flush(this.codes)
  }

  update(w: World): void {
    const t = w.t
    const rec = this.recent
    for (let k = 0; k < w.pings.length; k++) if (!rec.includes(w.pings[k])) rec.push(w.pings[k])
    while (rec.length > 0 && t - rec[0].t0 > RANGE / SPEED + KEEP) rec.shift()
    if (this.rx === 0 || Math.abs(t - this.drawn) < REDRAW) return
    this.drawn = t
    // 轉身：船身跟著變（差一點點就不重畫）
    const k = Math.round(w.sub.k * 10) / 10
    if (k !== this.subK) this.drawSub(k)
    const wave = this.wave.dots
    const echo = this.echo.dots
    const fish = this.fish.dots
    wave.fill(0)
    echo.fill(0)
    fish.fill(0)
    const kx = this.rx / RANGE
    const ky = this.ry / RANGE
    const at = this.at
    toWorld(w.pose(), DOME_U, 0, at)
    const lie = this.burn(w)
    for (let q = 0; q < rec.length; q++) {
      const p = rec[q]
      // 這個 ping 是在哪裡發的（潛水艇後來往前開了）
      const ox = p.ox - at.x
      const oy = p.oy - at.y
      const R = p.radius(t)
      if (R < RANGE) {
        const n = Math.max(16, Math.round(R * Math.max(kx, ky) * 7))
        for (let a = 0; a < n; a++) {
          const th = (a / n) * Math.PI * 2
          plot(wave, CX + (ox + Math.cos(th) * R) * kx, CY - (oy + Math.sin(th) * R) * ky)
        }
      }
      for (let a = 0; a < DIRS && !lie; a++) {
        const bin = a * STEP + (STEP >> 1)
        const r = p.hit[bin]
        if (!(r < RANGE) || r > R) continue
        const age = t - p.t0 - r / SPEED
        // 礦石的回波消散得非常快（跟主畫面一樣快 ORE_FADE 倍）：波前掃過那一下才看得到
        const ore = p.ore[bin] === 1
        if (age > (ore ? KEEP / ORE_FADE : KEEP) * (0.3 + 0.7 * hash2(a, p.id, 5))) continue
        // 跟 cast() 一樣的方向：第 b 格是 (b + 0.5) / BINS 圈
        const th = ((bin + 0.5) / BINS) * Math.PI * 2
        const x = CX + (ox + Math.cos(th) * r) * kx
        const y = CY - (oy + Math.sin(th) * r) * ky
        plot(echo, x, y)
        if (age < 0.35 && !ore) plot(echo, x + 1, y) // 剛打到的那一下粗一點（礦石不會）
      }
    }
    // 千眼的小孩叫了一聲（core/level/gem.ts）：綠色的一圈，一路衝出這個螢幕（傳遍整張地圖）
    const kid = this.kid.dots
    kid.fill(0)
    const G = w.level?.lord?.gem
    const Q = G ? cryR(t - G.cryT) : 0
    if (G && Q > 0 && Q < 2 * RANGE) {
      const n = Math.round(Math.max(16, Q * Math.max(kx, ky) * 7))
      for (let a = 0; a < n; a++) {
        const th = (a / n) * Math.PI * 2
        const x = G.cx - at.x + Math.cos(th) * Q
        const y = G.cy - at.y + Math.sin(th) * Q
        if (x * x + y * y < RANGE * RANGE) plot(kid, CX + x * kx, CY - y * ky)
      }
    }
    // 魚群的回波（世界座標）：剛被掃到的這幾秒
    const b = w.blips
    for (let i = 0; i < b.n; i++) {
      const age = t - b.t[i]
      if (age < 0 || age > 2.5) continue
      plot(fish, CX + (b.x[i] - at.x) * kx, CY - (b.y[i] - at.y) * ky)
    }
    // 發現的打撈箱（撿走就不見）：兩個點寬，跟回波的細點分得出來
    const lo = this.loot.dots
    lo.fill(0)
    const items = w.level?.salvage.items
    if (items) {
      for (let i = 0; i < items.length; i++) {
        const l = items[i]
        const dx = l.x - at.x
        const dy = l.y - at.y
        if (!l.found || l.taken || Math.hypot(dx, dy) > RANGE * 0.95) continue
        plot(lo, CX + dx * kx, CY - dy * ky)
        plot(lo, CX + dx * kx + 1, CY - dy * ky)
      }
    }
    // 異文說過的遺物、牠自己（一閃一閃的菱形）
    const al = this.alien.dots
    al.fill(0)
    const Y = w.level?.yiwen
    if (Y && !w.level!.done) {
      for (let i = 0; i < RELICS; i++) {
        const o = Y.relics[i]
        if (o.st !== REL.HOME || !(o.found || Y.told(i))) continue
        const dx = o.x - at.x
        const dy = o.y - at.y
        for (let a = 0; a < 20; a++) {
          const th = (a / 20) * Math.PI * 2
          const ex = dx + Math.cos(th) * 5
          const ey = dy + Math.sin(th) * 5
          if (Math.hypot(ex, ey) < RANGE * 0.95) plot(al, CX + ex * kx, CY - ey * ky)
        }
      }
      const { home } = Y
      const dx = home.x - at.x
      const dy = home.y - at.y
      if (Y.seen && !Y.gone && t % 1.2 < 0.85 && Math.hypot(dx, dy) < RANGE * 0.95) {
        const x = Math.floor(CX + dx * kx)
        const y = Math.floor(CY - dy * ky)
        for (let a = -2; a <= 2; a++) {
          plot(al, x + a, y + 2 - Math.abs(a))
          plot(al, x + a, y - 2 + Math.abs(a))
        }
      }
    }
    // 關卡的據點：近的畫一扇閘門，遠的畫在外圈上（指方向）；信標只畫附近的
    const g = this.goal.dots
    g.fill(0)
    const lv = w.level
    if (lv && !lie && t % 1.4 < 0.9) {
      const marks = lv.plan.marks
      for (let k = lv.mark + 1; k < marks.length; k++) {
        const mx = marks[k].x - at.x
        const my = marks[k].y + BODY_MID - at.y
        if (Math.hypot(mx, my) > RANGE * 0.92) continue
        for (let u = -1; u <= 1; u++) {
          plot(g, CX + mx * kx + u, CY - my * ky)
          plot(g, CX + mx * kx, CY - my * ky + u)
        }
      }
      const b = lv.plan.home
      const dx = b.x - at.x
      const dy = b.y + HOME_MID * b.s - at.y
      const r = Math.hypot(dx, dy)
      if (r < RANGE * 0.92) {
        const x = CX + dx * kx
        const y = CY - dy * ky
        for (let u = 0; u < GATE.length; u += 2) plot(g, x + GATE[u], y + GATE[u + 1])
      } else {
        const c = dx / r
        const s = dy / r
        for (let k = 0; k < 3; k++) {
          const u = 0.86 + 0.07 * k
          plot(g, CX + c * this.rx * u, CY - s * this.ry * u)
        }
      }
    }
    this.wave.flush(this.codes)
    this.kid.flush(this.codes)
    this.echo.flush(this.codes)
    this.fire.flush(this.codes)
    this.fish.flush(this.codes)
    this.loot.flush(this.codes)
    this.alien.flush(this.codes)
    this.goal.flush(this.codes)
  }

  /** 夢沒有醒：畫假的地形那片火。回傳現在是不是假的（真的回波、據點都不畫） */
  private burn(w: World): boolean {
    const f = this.fire.dots
    f.fill(0)
    const C = w.level?.lord?.curse
    if (!C || !C.on || C.cover === 0) return false
    const { deep, at } = this
    const kx = this.rx / RANGE
    const ky = this.ry / RANGE
    if (C.fake && C.since !== this.burnT) {
      this.burnT = C.since
      curseOf(w, 0, this.curse)
      for (let j = 0, k = 0; j < DH; j++) {
        for (let i = 0; i < DW; i++, k++) {
          const x = (i + 0.5 - CX) / kx
          const y = (CY - j - 0.5) / ky
          deep[k] = x * x + y * y < 0.94 * RANGE * RANGE ? curseDeep(this.curse, x + at.x - C.ax, y + at.y - C.ay) : -1
        }
      }
    }
    const n = Math.floor(w.t * FIRE.HZ)
    for (let j = 0, k = 0; j < DH; j++) {
      for (let i = 0; i < DW; i++, k++) {
        const d = deep[k]
        if (d > 0 && hash2(i, j, n) < C.cover * (d < FIRE.SKIN ? FIRE.EDGE : FIRE.DEEP)) plot(f, i, j)
      }
    }
    return C.lying
  }

  /** 換了一個世界（重來、換關卡）：舊世界的 ping 不要了 */
  reset(): void {
    this.recent.length = 0
    this.drawn = -Infinity
    this.burnT = NaN
  }

  destroy(): void {
    this.ro?.disconnect()
  }
}
