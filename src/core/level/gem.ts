/**
 * 項鍊缺的眼睛：井主（lord.ts）的墜子正中間少了一顆。使用者挑的特殊道具（2026-12-30）：潛進千眼的窩裡拿，還給牠，牠才會幫忙。
 *
 * 規則：
 *   在哪裡   井前面的一條死路：千眼睡在最裡面，眼睛在牠面前（lair.ts 的 inBurrow）。路過撿不到，要一路潛進去。
 *            井前面沒有夠深的死路的關卡就沒有：那裡的項鍊是完整的，解開夢也只放你走
 *   小眼珠   鍊子上掉下來的，從洞口一顆一顆排進去，每一顆都看著下一顆：不用文字就知道裡面有東西
 *   拿走     船頭、船底快碰到就吸過來。千眼半睜開眼睛瞄一下（Eyes.rob）：燈還開著的話就看到你了
 *   帶著     浮在船頭上面，瞳孔一直看向井主在的地方。所有的千眼聽得 KEEN 倍遠
 *   還給牠   解開夢、又沒撞過牠：飛回墜子，整條項鍊跟著亮起來，牠把船送到井的另一頭。撞過牠的話牠照樣收走，只放你走；
 *            沒解開也是被牠拿走（變成千眼的話，就是那一隻的頭）
 *   掉了     打跑牠、一直沒被抓到就過了井：闔上眼睛沉下去。代價不會一直跟到終點
 */
import { hash1, smoothstep } from '../noise'
import type { World } from '../world'
import type { Lair } from './lair'
import type { Lord } from './lord'
import { BODY_MID } from './plan'

/** 在窩裡、在船上、飛回墜子、裝回去了、掉了 */
export const GEM = { HOME: 0, CARRY: 1, FLY: 2, BACK: 3, LOST: 4 } as const
/** 帶著的時候千眼聽得幾倍遠（全速 115 → 230 公尺）。圖標跟著提早出現（ui/ear-mark.ts） */
export const KEEN = 2
/** 船殼離眼睛幾公尺以內就吸過來；船殼當成一個扁扁的方塊（中間往左右、上下各幾公尺）。不照打撈箱的算法：從上面下來的話，還很遠就拿到了，不用靠近千眼 */
const REACH = 5
const HULL = [16, 4] as const
/** 浮在船的哪裡（中間往船頭、往上，公尺）；跟得多緊（剛吸過來的前面 PULL_T 秒慢一點，看得到它飛過來）；船開快、升降快的話往後、往下偏多少 */
const HANG = [8.5, 7.4] as const
const FOLLOW = [5, 10] as const
const PULL_T = 0.8
const LAG = [0.14, 0.12] as const
/** 船這麼近（公尺）的時候窩裡的眼睛睜大、看著船 */
const WATCH = 46
/** 瞳孔偏多少（眼睛的半徑的幾成）、轉過去多快 */
const GAZE = 0.5
const TURN = 4
/** 掉了以後幾秒沉到看不見 */
const SINK_T = 3

export class Gem {
  state: number = GEM.HOME
  since = 0
  /** 在哪裡、睜開幾成、瞳孔往哪邊偏、出現幾成；飛回墜子幾成 */
  x = 0
  y = 0
  open = 0.5
  gx = 0
  gy = 0
  fade = 1
  fly = 0
  /** 拿走、裝回墜子的時間；牠很高興（要送船）：整條項鍊跟著亮起來 */
  takeT = -Infinity
  backT = Infinity
  glad = false
  /** 守著它的那個窩（?lord=5 直接給的沒有） */
  readonly lair: Lair | null
  /** 離船的中間多遠；什麼時候開始飛、飛幾秒 */
  private ox = 0
  private oy = 0
  private flyT = 0
  private flyD = 1

  constructor(lair: Lair | null) {
    this.lair = lair
    if (!lair?.gem) return
    this.x = lair.gem.x
    this.y = lair.gem.y
  }

  /** 在船上（還沒還回去）：千眼聽得比較遠 */
  get on(): boolean {
    return this.state === GEM.CARRY || this.state === GEM.FLY
  }

  /** 直接帶在船上（接著開、除錯） */
  give(): void {
    this.state = GEM.CARRY
    this.ox = HANG[0]
    this.oy = HANG[1]
    this.fade = 1
    this.fly = 0
  }

  /** at 開始飛回墜子，飛 d 秒 */
  home(at: number, d: number, glad = false): void {
    this.state = GEM.FLY
    this.since = this.flyT = at
    this.flyD = d
    this.glad = glad
  }

  /** 沒有要還了：掉下去 */
  drop(t: number): void {
    this.state = GEM.LOST
    this.since = t
  }

  /** 接著開 */
  load(state: number): void {
    if (state === GEM.CARRY) this.give()
    else this.state = state
    if (state === GEM.BACK) this.backT = -Infinity
    if (state === GEM.LOST) this.fade = 0
  }

  step(w: World, dt: number, L: Lord): void {
    const { t } = w
    const s = w.sub
    const cx = s.x
    const cy = s.y + BODY_MID
    const el = t - this.since
    let open = 0.9
    switch (this.state) {
      case GEM.HOME: {
        const { gem } = this.lair!
        this.x = gem!.x + 0.5 * Math.sin(t * 0.6)
        this.y = gem!.y + 0.8 * Math.sin(t * 0.9 + 1)
        const dx = Math.abs(this.x - cx)
        const dy = Math.abs(this.y - cy)
        const near = dx < WATCH && dy < WATCH
        if (!near) open = 0.55
        this.look(near ? cx : NaN, cy, w, L, dt)
        if (Math.hypot(Math.max(0, dx - HULL[0]), Math.max(0, dy - HULL[1])) < REACH && !w.powerless && !w.level!.done) this.take(w)
        break
      }
      case GEM.CARRY:
      case GEM.FLY: {
        const q = 1 - Math.exp(-(t - this.takeT < PULL_T ? FOLLOW[0] : FOLLOW[1]) * dt)
        this.ox += (HANG[0] * s.k - LAG[0] * s.vx - this.ox) * q
        this.oy += (HANG[1] + 0.5 * Math.sin(t * 1.3) - LAG[1] * s.vy - this.oy) * q
        this.x = cx + this.ox
        this.y = cy + this.oy
        this.look(NaN, 0, w, L, dt)
        if (this.state !== GEM.FLY) break
        const u = Math.max(0, Math.min(1, (t - this.flyT) / this.flyD))
        this.fly = u * u * (3 - 2 * u)
        if (u < 1) break
        this.state = GEM.BACK
        this.since = this.backT = t
        break
      }
      case GEM.LOST:
        open = 0.04
        this.fade = 1 - smoothstep(0.3 * SINK_T, SINK_T, el)
        this.y -= Math.min(6, 2 + 3 * el) * dt
        break
    }
    this.open += (open - this.open) * Math.min(1, 5 * dt)
  }

  /** 吸到船上：旁邊的千眼會動一下 */
  private take(w: World): void {
    const { t } = w
    const s = w.sub
    this.state = GEM.CARRY
    this.since = this.takeT = t
    this.ox = this.x - s.x
    this.oy = this.y - s.y - BODY_MID
    this.open = 1
    for (let k = 0; k < 14; k++) w.bubbles.spawn(this.x + 4 * hash1(k, 6301) - 2, this.y + 4 * hash1(k, 6303) - 2, 0, 0.5, 0.08 + 0.16 * hash1(k, 6305), 2 + 2 * hash1(k, 6307))
    for (const e of w.level!.eyes) if (e.lair === this.lair) e.rob(t)
  }

  /** 瞳孔轉過去看 (x, y)；x 是 NaN 就看井主：還沒進井看著井的方向，在井裡牠還沒出現就到處找 */
  private look(x: number, y: number, w: World, L: Lord, dt: number): void {
    let px = x
    let py = y
    if (Number.isNaN(x)) {
      const b = L.well.box
      if (L.show > 0.3) {
        px = L.x
        py = L.y
      } else {
        px = Math.max(b.x0, Math.min(b.x1, this.x))
        py = Math.max(b.y0, Math.min(b.y1, this.y))
        if (px === this.x && py === this.y) {
          px += Math.cos(1.1 * w.t)
          py += Math.sin(0.7 * w.t)
        }
      }
    }
    const d = Math.hypot(px - this.x, py - this.y) || 1
    const q = Math.min(1, TURN * dt)
    this.gx += ((GAZE * (px - this.x)) / d - this.gx) * q
    this.gy += ((GAZE * (py - this.y)) / d - this.gy) * q
  }
}
