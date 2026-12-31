/**
 * 海流的圖標：潛水艇在海流裡的時候，船的正下方出現一串往水流方向跑的箭頭（≈›››）。
 * 手機的畫面小，海雪、泥沙往哪邊飄看不太出來，被沖走了還以為是自己沒開好；看圖標就知道水往哪邊流、多強：
 *   箭頭的方向  水往哪邊流（船會被往哪邊推）
 *   幾個箭頭    多強：1 = 慢慢漂、2 = 要頂著開、3 = 很強（放開馬上被沖走，琥珀色）；越強跑得越快
 * 濁流沖過來的時候也算在裡面（一下子變成 3 個）。
 *
 * 跟船上的警示圖標（marks.ts）一樣是疊在畫面上的 DOM（儀表，不屬於世界，畫質、密度不影響）；
 * 位置照船的中間往下（世界的方向，不跟著船翹），每一格換算成畫面的位置。值變了才碰 DOM
 */
import { toWorld } from '../core/sub'
import type { World } from '../core/world'
import { type Box, toScreen } from './marks'
import { h } from './stage'

/** 海流多快（公尺／秒）才出現、慢到多少才消失（中間不變：海流一陣一陣的，不會一直閃） */
const SHOW = 1.2
const HIDE = 0.7
/** 超過 LV[0] 兩個箭頭、超過 LV[1] 三個；上下各差 LV_PAD 才換（不會在邊界跳來跳去） */
const LV = [3, 6]
const LV_PAD = 0.4
/** 水流平滑多久（秒）：圖標不要跟著一陣一陣的海流抖 */
const TAU = 0.6
/** 標在船中間往下幾公尺（龍骨底下，避開破洞的 /!\） */
const BELOW = 10
/** 方向轉了幾度以上才改（少碰 DOM） */
const DEG_STEP = 4

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class FlowMark {
  readonly el: HTMLElement
  private arrow: HTMLElement
  // 平滑過的水流（公尺／秒）、上一次的時間（世界的秒）
  private fx = 0
  private fy = 0
  private lastT = -1
  // 上一次寫進 DOM 的
  private lv = 0
  private cls = ''
  private deg = NaN
  private px = NaN
  private py = NaN

  constructor() {
    this.arrow = h('b', {}, h('i', {}, '≈'), h('i', {}, '›'), h('i', {}, '›'), h('i', {}, '›'))
    this.el = h('div', { class: 'flow off', 'aria-hidden': 'true' }, this.arrow)
    this.cls = 'flow off'
  }

  update(w: World, box: Box): void {
    const lv0 = w.level
    // 在轉水密門的手輪：船沒有電、開不了，圖標又剛好疊在手輪的鍵帽上，先收起來
    const on = !!lv0 && !lv0.done && box.w > 0 && !w.faults.wheelShown(w.t)
    if (!on) {
      this.lastT = -1
      this.fx = this.fy = 0
      this.lv = 0
      this.setCls('flow off')
      return
    }
    // 平滑：時間倒回去（重來）就從頭算；暫停的時候 dt = 0，不變
    const H = w.haz
    if (this.lastT < 0 || w.t < this.lastT) {
      this.fx = H.ux
      this.fy = H.uy
    } else {
      const a = 1 - Math.exp(-Math.min(0.25, w.t - this.lastT) / TAU)
      this.fx += (H.ux - this.fx) * a
      this.fy += (H.uy - this.fy) * a
    }
    this.lastT = w.t
    const s = Math.hypot(this.fx, this.fy)
    let lv = this.lv
    if (lv === 0) {
      if (s >= SHOW) lv = 1
    } else if (s < HIDE) lv = 0
    if (lv > 0) {
      // 照速度往上、往下換（各留一點空檔）
      while (lv < 3 && s > LV[lv - 1] + LV_PAD) lv++
      while (lv > 1 && s < LV[lv - 2] - LV_PAD) lv--
    }
    this.lv = lv
    this.setCls(lv === 0 ? 'flow off' : `flow l${lv}`)
    if (lv === 0) return
    // 方向：畫面的 y 往下，所以 y 反過來
    const deg = Math.round((Math.atan2(-this.fy, this.fx) * 180) / Math.PI / DEG_STEP) * DEG_STEP
    if (deg !== this.deg) {
      this.deg = deg
      this.arrow.style.transform = `translate(-50%, -50%) rotate(${deg}deg)`
    }
    toWorld(w.pose(), 0, 0, tmp)
    toScreen(w, box, tmp.x, tmp.y - BELOW, scr)
    if (scr.x === this.px && scr.y === this.py) return
    this.px = scr.x
    this.py = scr.y
    this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
  }

  private setCls(c: string): void {
    if (c === this.cls) return
    this.cls = c
    this.el.className = c
  }
}
