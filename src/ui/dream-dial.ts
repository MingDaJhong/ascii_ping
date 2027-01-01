/**
 * 解夢的轉盤（規則在 core/level/lord.ts 的 DREAM）：圍著整艘船的一圈，由裡到外：
 *
 *   細刻度    一圈 NOTCH 格，整 30 度的長一點、奶油白
 *   符文      RUNES 個，一筆一筆刻的；短刃掃過去亮起來再熄掉
 *   尖刺      八根金屬的，中間夾著八朵火：夢越激烈燒得越高
 *   要按的    刻度燒成白熱、符文亮起來，外面一排火；開頭最亮、睜著紅眼睛的那一塊是剛剛好（加比較多）
 *   指針      一把祭祀用的短刃（使用者要的），順時針一直掃
 *   船底下    一排蠟燭是進度（按對一次點起一根）、按鈕
 *
 * 跟搶修的儀表一樣用字元畫（ascii-panel.ts）：底是黑的，金屬照同一盞燈打光。配色是井主的：奶油白、金邊、紫陰影、紅眼睛
 * （第一版是平滑的 SVG，使用者說太跳脫：要有 ASCII 的風格、跟井主一致；第二版一格 7 像素，背後的火焰那麼精緻，羅盤太潦草，
 * 所以格子要跟火焰差不多細；第三版一格一格鋪滿實色，像像素風）。
 * 玩法是 DBD 那種，樣子不要像（使用者說太像了）：不要細白圈、空心的白框。
 * 畫面在搖，轉盤不搖（使用者要的）：永遠在畫面正中間，船的鏡頭會對準那裡（lord.ts 的 center）；只有火尖會跳
 */
import { GREAT, LORD, NOTCH } from '../core/level/lord'
import { hash2 } from '../core/noise'
import { FLAT } from '../core/sub'
import type { World } from '../core/world'
import { DREAM, INK, LORDLY, Panel, shine, TAU } from './ascii-panel'
import { cap, socket, SPACE_W } from './gauges'
import type { Box } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

/** 夢裡的畫面先放大幾成（platform/webgl.ts 的 over）：左右斜的時候四個角才不會露出來 */
export const DREAM_OVER = 0.055
/** 圈的半徑：離船的中間幾公尺（半艘 17 公尺，在夢裡再放大一點）；很矮、很窄的畫面最多佔短邊幾成 */
const RADIUS_M = 21
const FIT = 0.4
/** 圈的半徑（畫布的單位）、CSS 裡是幾 em；整張圖多大、中心在哪裡 */
const R = 40
const EM = 10
const W = 112
const CX = W / 2
const CY = W / 2
/** 刻度那一圈、符文那一圈的內緣和外緣；框線：在哪裡、多粗 */
const TRACK = [R - 3.8, R - 0.9] as const
const RING = [R + 0.2, R + 4.6] as const
const LINES = [[TRACK[0] - 1.6, 0.35], [TRACK[0] - 0.7, 0.8], [R - 0.4, 0.9], [RING[1] + 0.5, 0.8], [RING[1] + 1.3, 0.35]] as const
/** 尖刺、火從哪裡長出來 */
const ROOT = RING[1] + 1.4
/** 尖刺：半邊寬、多長（上下左右四根長的、斜的四根短的） */
const SPIKE = [[2, 6.6], [1.5, 4]] as const

/**
 * 符文：一筆一筆的（x 往右、y 往下，大小在 -1～1 裡面）。照使用者給的法陣：水滴、眼睛、三叉、月牙、菱形、樹枝、沙漏、太陽…
 * 不用異文的字（core/hifi.ts 的 GLYPHS）：會以為是牠在說話
 */
const SIGILS: readonly (readonly (readonly number[])[])[] = [
  [[0, -1, 0.5, -0.15, 0.6, 0.4, 0.3, 0.85, 0, 0.95, -0.3, 0.85, -0.6, 0.4, -0.5, -0.15, 0, -1], [0, 0.2, 0, 0.45]],
  [[-1, 0, -0.5, -0.45, 0, -0.6, 0.5, -0.45, 1, 0, 0.5, 0.45, 0, 0.6, -0.5, 0.45, -1, 0], [0, -0.12, 0, 0.12]],
  [[0, -1, 0, 1], [-0.7, -0.85, -0.6, -0.25, 0, 0.1, 0.6, -0.25, 0.7, -0.85], [-0.4, 0.6, 0.4, 0.6]],
  [[0.5, -0.95, -0.15, -0.8, -0.6, 0, -0.15, 0.8, 0.5, 0.95, 0.1, 0.45, 0, 0, 0.1, -0.45, 0.5, -0.95]],
  [[0, -1, 0.65, 0, 0, 1, -0.65, 0, 0, -1], [0, -0.3, 0, 0.3]],
  [[-0.4, 1, -0.4, -0.45, 0, -0.95, 0.5, -0.5, 0.15, 0.05, -0.4, 0.05], [0.15, 0.05, 0.6, 0.95]],
  [[0, 1, 0, 0, -0.7, -0.9], [0, 0, 0.7, -0.9], [0, 0, 0, -0.6], [-0.45, 0.5, 0.45, 0.5]],
  [[-0.65, 0.95, -0.65, -0.3, 0, -0.95, 0.65, -0.3, 0.65, 0.95], [0, -0.25, 0, 0.95]],
  [[-0.6, -0.9, 0.6, -0.9, -0.6, 0.9, 0.6, 0.9, -0.6, -0.9], [-0.35, 0, 0.35, 0]],
  [[0, -1, 0, -0.45], [0, 0.45, 0, 1], [-1, 0, -0.45, 0], [0.45, 0, 1, 0], [0, -0.45, 0.45, 0, 0, 0.45, -0.45, 0, 0, -0.45]],
  [[-0.7, -0.6, 0, -0.95, 0.7, -0.6], [0, -0.95, 0, 0.95], [-0.5, 0.15, 0, -0.2, 0.5, 0.15], [-0.7, 0.95, 0.7, 0.95]],
]
const RUNES = 24
const RUNE_R = (RING[0] + RING[1]) / 2
/** 符文半個多高、筆畫多粗 */
const RUNE = [1.75, 0.5] as const
type Sigil = (typeof SIGILS)[number]
const sigil = (n: number, salt: number): Sigil => SIGILS[Math.floor(hash2(n, salt, 81) * SIGILS.length)]
/** 短刃掃過去以後，符文還亮著幾圈；短刃後面的餘燼幾圈長 */
const AFTER = 0.3
const TAIL = 0.13

/** 火多高：要按的那一段、剛剛好的那一塊、尖刺中間的小火；一條火舌大約多寬。前兩個再照夢多激烈放大（SWELL） */
const TALL = [3.6, 5.6] as const
const SWELL = [0.7, 1.7] as const
const SPARK = [1.6, 6.5] as const
const TONGUE = 2.6
const HEAT = [DREAM.CORE, DREAM.BLAZE, DREAM.FLAME] as const
const WHITE = [INK.NOW, DREAM.CORE, DREAM.BLAZE] as const
const DULL = [DREAM.BLAZE, DREAM.FLAME, DREAM.FLAME] as const
/** 火尖一秒跳幾次、幾種樣子輪流 */
const LICK_HZ = 9
const LICKS = 5
/** 火跳一次分幾格重畫完（一格畫一截，從上到下）：整圈一起畫會卡一下 */
const PARTS = 3

/** 短刃（尖端朝上，離圈的中心多遠）：波浪形的刀身，中間的稜線分成左右兩面；外面一圈暗邊、護手 */
const BLADE = [
  [0, -50.5, 0.4, -44.8, -0.4, -42, 0.6, -39, 0.2, -35.4, -1.8, -35.4, -2.3, -36.8, -1.2, -39.6, -2.4, -42.6, -1.4, -45.4, -1.5, -47.4],
  [0, -50.5, 1.5, -47.4, 2, -44.8, 1.2, -42, 2.4, -39, 1.8, -35.4, 0.2, -35.4, 0.6, -39, -0.4, -42, 0.4, -44.8],
]
const SHEATH = [0, -53, 2.8, -47.8, 3.2, -44.8, 2.6, -42, 3.7, -39, 3.2, -35.6, 5.6, -36.4, 4.2, -31.4, 1.6, -31, -1.6, -31, -4.2, -31.4, -5.6, -36.4, -3.2, -35.6, -3.6, -37, -2.6, -39.6, -3.7, -42.6, -2.7, -45.4, -2.8, -47.8]
const GUARD = [-4.8, -36, -3.2, -35.2, 0, -34.7, 3.2, -35.2, 4.8, -36, 4.2, -33.8, 2.2, -32.4, -2.2, -32.4, -4.2, -33.8]
/** 刀身中間的血槽、柄上纏的線 */
const FULLER = [0, -47.6, 0.5, -44.8, -0.1, -42, 0.7, -39, 0.1, -36.4]
/** 剛剛好的那一塊的眼睛（橫的） */
const LID = [-2.6, 0, -1.3, -1.2, 0, -1.6, 1.3, -1.2, 2.6, 0, 1.3, 1.2, 0, 1.6, -1.3, 1.2]
/** 柄頭的紅眼睛：離中心多遠、多大 */
const POMMEL = [29.6, 1.9] as const

/** 進度：一排蠟燭，火的底在哪裡（往上燒、往下是蠟燭）、隔多遠一根、火多寬多高；剛點著的閃多久、剛被吹熄的紅多久（秒） */
const CANDLE_Y = 76.6
const CANDLE_W = 2.1
const FLAME = [0.75, 3] as const
const LIT_T = 0.35
const OUT_T = 0.7
const KEY_Y = 80.4
/** 按中的那一段散開多久；沒解開的話轉盤幾秒收掉（style.css 的 dial-lost 一樣長） */
const POP = 0.4
const LOST_T = 0.25

export class DreamDial {
  readonly el: HTMLElement
  private readonly st: State
  private readonly p = new Panel(W, W, () => this.frame(), LORDLY)
  /** 火另外一張，墊在下面：短刃每一格都在動，火一秒只跳幾次，不用跟著重算 */
  private readonly fire = new Panel(W, W, () => {}, LORDLY)
  /** 火現在是第幾跳、燒在哪裡；還有幾截沒重畫、上一次畫的是第幾截 */
  private lick = NaN
  private at0 = NaN
  private left = 0
  private part = 0
  private readonly key = h('kbd', {}, '點一下')
  private readonly tip = h('span', { class: 'dt' })
  private readonly tall = new Float32Array(32)
  private readonly leaf = new Float32Array(10)
  /** 剛按中的那一段：往外散開（一按中，火馬上換到別的地方燒，看不出按到了） */
  private zone = NaN
  private wide = 0
  private popAt = 0
  private popW = 0
  private okT = NaN
  /** 進度：現在幾根、剛剛幾根、什麼時候變的 */
  private on = NaN
  private had = 0
  private hadT = -9
  private px = NaN
  private py = NaN
  private r = NaN
  /** 用鍵盤：下面有按鈕 */
  private kb = false

  constructor() {
    this.el = h('div', { class: 'dial off', 'aria-hidden': 'true' }, this.fire.el, this.p.el, h('div', { class: 'du' }, this.key), h('div', { class: 'du dn' }, this.tip))
    this.st = new State(this.el, 'dial', 'off')
  }

  /** 不動的部分：尖刺、刻度、還沒亮的符文、框線、按鈕的座子 */
  private frame(): void {
    const { p } = this
    p.shade((x, y) => {
      const r = Math.hypot(x - CX, y - CY)
      // 外緣不能蓋到火的根
      return r > LINES[0][0] - 0.8 && r < ROOT - 0.1
    })
    // 蠟燭的後面也墊暗：觸手會從這裡經過
    p.dark(CX - 24, CANDLE_Y - 4, 48, 7)
    for (let k = 0; k < 8; k++) {
      const [w, tall] = SPIKE[k % 2]
      const r = ROOT - 0.4
      p.poly([-w - 0.5, -r, 0, -r - tall - 1, w + 0.5, -r], CX, CY, k / 8, INK.IRON, 0)
      for (const e of [-1, 1]) this.facet([e * w, -r, 0, -r - tall, 0, -r], k / 8, e, DREAM.GILT, 1.6)
    }
    for (let k = 0; k < NOTCH; k++) {
      const u = k / NOTCH
      const big = k % 6 === 0
      const r0 = big ? TRACK[0] + 0.1 : TRACK[1] - (k % 3 === 0 ? 1.9 : 1.2)
      p.line(this.at(u, r0, 0), this.at(u, r0, 1), this.at(u, TRACK[1], 0), this.at(u, TRACK[1], 1), big ? 0.55 : 0.35, big ? INK.IRON : DREAM.GILT, big ? 1 : k % 3 === 0 ? 0.7 : 0.45)
    }
    for (let k = 0; k < RUNES; k++) {
      this.rune((k + 0.5) / RUNES, sigil(k, 3), INK.MARK, 0.72)
      // 符文中間隔一顆小釘子
      p.disc(this.at(k / RUNES, RUNE_R, 0), this.at(k / RUNES, RUNE_R, 1), 0.5, DREAM.GILT, 0.9, true)
    }
    LINES.forEach(([r, w], k) => p.ring(CX, CY, r - w / 2, r + w / 2, 0, 1, DREAM.GILT, k % 4 === 0 ? 0.5 : 1.35, undefined, k % 4 === 0 ? 0 : 1))
    if (this.kb) socket(p, (W - SPACE_W) / 2, KEY_Y, true)
  }

  /** 金屬的一面，斜的：e 是朝順時針（1）還是逆時針（-1）那一邊，轉到第 u 圈以後照燈光算多亮；背光的那一面是紫的 */
  private facet(art: ArrayLike<number>, u: number, e: number, ink: number, v: number): void {
    const lit = shine(0.7 * e * Math.cos(u * TAU), 0.7 * e * Math.sin(u * TAU), 0.714)
    this.p.poly(art, CX, CY, u, lit > FLAT ? ink : DREAM.MIRE, v * lit)
  }

  /** 圈上的第 u 圈、離中心 r 的點（c = 0 左右、1 上下） */
  private at(u: number, r: number, c: number): number {
    return c ? CY - r * Math.cos(u * TAU) : CX + r * Math.sin(u * TAU)
  }

  /** 一個符文，中間在圈上的第 u 圈，頭朝外 */
  private rune(u: number, art: Sigil, ink: number, v: number, w: number = RUNE[1]): void {
    this.p.strokes(art, this.at(u, RUNE_R, 0), this.at(u, RUNE_R, 1), RUNE[0], u, w, ink, v)
  }

  /** 第 a～b 圈燒一排火，big 是多高；k：第幾叢（每一叢長得不一樣），lick：火尖現在是哪一種樣子 */
  private burn(a: number, b: number, big: number, k: number, lick: number, inks: readonly number[]): void {
    const { tall } = this
    const r = ROOT
    const n = Math.max(1, Math.min(tall.length, Math.round(((b - a) * TAU * r) / TONGUE)))
    for (let i = 0; i < n; i++) tall[i] = big * (0.5 + 0.34 * hash2(k + i, 9, 77) + 0.26 * hash2(k + i, lick, 77))
    // 火往上燒：在左右兩邊的時候火尖往上歪
    const lean = -Math.sin(((a + b) / 2) * TAU) * 0.3 * big
    this.fire.fire(CX, CY, r, a, b, tall, n, lean, k + 2.4 * lick, inks)
  }

  /** 尖刺中間的小火、要按的那一段的火：跳一次、換地方燒才重畫，一格畫一截。輪流畫下去：電腦慢、還沒輪完又跳了，每一截還是都輪得到 */
  private flames(blaze: number, z: number, wide: number, play: boolean, step: number): void {
    const { fire } = this
    const at0 = play ? z : -1
    if (step !== this.lick || at0 !== this.at0) {
      this.lick = step
      this.at0 = at0
      this.left = PARTS
    }
    if (this.left === 0) return
    this.left--
    this.part = (this.part + 1) % PARTS
    const lick = step % LICKS
    const big = SWELL[0] + (SWELL[1] - SWELL[0]) * blaze
    fire.begin(this.part / PARTS, (this.part + 1) / PARTS)
    for (let k = 0; k < 8; k++) {
      const u = (k + 0.5) / 8
      this.burn(u - 0.012, u + 0.012, SPARK[0] + (SPARK[1] - SPARK[0]) * blaze, 40 + 9 * k, lick, DULL)
    }
    if (play) {
      this.burn(z + GREAT, z + wide, TALL[0] * big, Math.round(z * NOTCH), lick, HEAT)
      this.burn(z, z + GREAT, TALL[1] * big, Math.round(z * NOTCH) + 200, lick, WHITE)
    }
    fire.end()
  }

  /** 進度：n 根蠟燭，點著 on 根（按錯倒扣兩次半：最後一根可能只燒起來一點） */
  private candles(n: number, on: number, lick: number, t: number): void {
    const { p, had, leaf } = this
    const u = t - this.hadT
    for (let k = 0; k < n; k++) {
      const x = CX + (k - (n - 1) / 2) * CANDLE_W
      const q = Math.max(0, Math.min(1, on - k))
      const was = Math.max(0, Math.min(1, had - k))
      const lit = q > 0.05
      p.rect(x - 0.5, CANDLE_Y + 0.5, x + 0.5, CANDLE_Y + 2.8, lit ? INK.IRON : INK.MARK, lit ? 0.7 : 0.35)
      if (lit) {
        // 一片葉子的形狀，尖端左右跳
        const tall = FLAME[1] * (0.45 + 0.55 * q) * (0.85 + 0.3 * hash2(k, lick, 79))
        leaf[0] = 0.7 * (hash2(k, lick, 80) - 0.5)
        leaf[1] = -tall
        leaf[2] = FLAME[0]
        leaf[3] = -0.36 * tall
        leaf[4] = 0.35
        leaf[5] = 0.3
        leaf[6] = -0.35
        leaf[7] = 0.3
        leaf[8] = -FLAME[0]
        leaf[9] = -0.36 * tall
        p.poly(leaf, x, CANDLE_Y, 0, q > was && u < LIT_T ? INK.NOW : DREAM.BLAZE)
        p.disc(x, CANDLE_Y - 0.5, 0.42, INK.TEXT)
      } else if (was > q && u < OUT_T) p.disc(x, CANDLE_Y - 0.6 - (1.6 * u) / OUT_T, 0.7, INK.BAD, 1 - (0.8 * u) / OUT_T)
    }
  }

  /** tip：第一次才寫的說明（沒有是空的） */
  update(w: World, box: Box, kb: boolean, tip: string): void {
    const L = w.level?.lord
    const { t } = w
    const lost = (L?.state === LORD.CRUSH || L?.state === LORD.CURSE) && t - L.since < LOST_T
    // 眼皮差不多張開了才出現
    if (!L || !(L.dreaming || lost) || L.veil < 0.8 || box.w <= 0) {
      this.st.set('off')
      // 下一次進夢裡重新開始：進度不要當成被吹熄了一整排
      this.on = this.zone = NaN
      return
    }
    const full = L.prog >= 1
    this.st.set(lost ? 'lost' : full ? 'full' : '')
    this.place(w, box)
    const { p } = this
    const bad = lost || t - L.wrongT < 0.3
    const good = full || t - L.okT < 0.3
    if (kb !== this.kb) {
      this.kb = kb
      p.redraw()
    }
    p.swap(DREAM.GILT, bad ? INK.BAD : good ? INK.IRON : DREAM.GILT)
    p.swap(INK.MARK, bad ? INK.BAD : full ? INK.IRON : INK.MARK)
    p.swap(INK.HAND, bad ? INK.BAD : INK.HAND)
    p.swap(DREAM.MIRE, bad ? INK.BAD : DREAM.MIRE)
    p.begin()
    // 照遊戲裡的時間跳：暫停的時候火也停住
    const step = Math.floor(t * LICK_HZ)
    if (L.okT !== this.okT) {
      if (t - L.okT < 0.2 && !Number.isNaN(this.zone)) {
        this.popAt = this.zone
        this.popW = this.wide
      } else this.popW = 0
      this.okT = L.okT
    }
    this.zone = L.zone
    this.wide = L.wide
    const x = L.needle
    const play = !lost && !full
    this.flames(L.blaze, L.zone, L.wide, play, step)
    if (play) {
      p.glow = true
      p.ring(CX, CY, TRACK[0], TRACK[1], x - TAIL, x, INK.TAIL, 0.6, 0)
      p.glow = false
    }
    // 掃過去的符文亮起來再慢慢熄掉
    for (let k = 0; k < RUNES && play; k++) {
      const u = (k + 0.5) / RUNES
      const past = x - u
      const on = Math.round(6 * Math.max(0, 1 - (past - Math.floor(past)) / AFTER)) / 6
      if (on > 0) this.rune(u, sigil(k, 3), on > 0.5 ? INK.IRON : DREAM.GILT, 0.5 + 0.6 * on, RUNE[1] + 0.1 * on)
    }
    if (play) this.live(L.zone, L.wide)
    const u = (t - L.okT) / POP
    if (u < 1 && this.popW > 0) {
      p.glow = true
      p.ring(CX, CY, TRACK[0] - 2 * u, RING[1] + 1 + 6 * u, this.popAt - 0.02 * u, this.popAt + this.popW + 0.02 * u, INK.GLEAM, 0.7 * (1 - u))
      p.glow = false
    }
    if (play) this.dagger(x, x - L.zone - Math.floor(x - L.zone) < L.wide)
    // 要按對幾次：撞中過牠就少幾根，亂撞過會多一次半（有小數）：一排畫整數根
    const n = Math.round(L.need)
    const on = L.prog * n
    if (on !== this.on) {
      this.had = Number.isNaN(this.on) ? on : this.on
      this.hadT = t
      this.on = on
    }
    if (!lost) this.candles(n, on, step % LICKS, t)
    if (kb) {
      const past = x - L.zone
      cap(p, (W - SPACE_W) / 2, KEY_Y, 'space', bad ? 'lock' : full ? 'done' : past - Math.floor(past) < L.wide ? 'hot' : 'wait', bad)
    }
    p.end()
    this.key.style.visibility = kb || !play ? 'hidden' : ''
    setText(this.tip, tip)
  }

  /** 要按的那一段：從第 z 圈開始、wide 圈寬。開頭 GREAT 圈是剛剛好 */
  private live(z: number, wide: number): void {
    const { p } = this
    const z1 = z + GREAT
    const end = z + wide
    const edge = 0.45 / (TAU * R)
    p.ring(CX, CY, TRACK[0], TRACK[1], z1, end, INK.LIT, 0.38)
    p.ring(CX, CY, RING[0], RING[1], z1, end, DREAM.FLAME, 0.2)
    for (let k = Math.floor(z1 * NOTCH + 1.01); k < end * NOTCH - 0.01; k++) {
      const u = k / NOTCH
      p.line(this.at(u, TRACK[0] + 0.5, 0), this.at(u, TRACK[0] + 0.5, 1), this.at(u, TRACK[1], 0), this.at(u, TRACK[1], 1), 0.45, INK.NOW, 1)
    }
    // 符文平均分在燒紅的那一段，越窄字越少；每換一個地方就換一組字
    const m = Math.max(1, Math.round((wide - GREAT) * RUNES))
    for (let k = 0; k < m; k++) this.rune(z1 + ((k + 0.5) * (wide - GREAT)) / m, sigil(Math.round(z * NOTCH) + 7 * k, 5), INK.TEXT, 1.1, 0.6)
    p.ring(CX, CY, TRACK[0], RING[1], z, z1, INK.NOW, 0.4, 0.95)
    p.ring(CX, CY, TRACK[0], RING[1], z, z + edge, INK.NOW, 1.15)
    p.ring(CX, CY, TRACK[0], RING[1], z1 - edge, z1, INK.NOW, 1.15)
    p.ring(CX, CY, TRACK[0], RING[1], end - edge, end, INK.NOW, 1)
    // 剛剛好的那一塊睜著一顆紅眼睛
    const u = z + GREAT / 2
    const [x, y] = [this.at(u, RUNE_R, 0), this.at(u, RUNE_R, 1)]
    p.poly(LID, x, y, u, DREAM.EYE, 0)
    p.disc(x, y, 1.25, DREAM.EYE, 1.1)
    p.disc(x, y, 0.45, DREAM.EYE, 0)
  }

  /** 短刃：外面一圈暗邊，疊在火上面才看得清楚。刀身兩面照燈光打亮，掃進要按的那一段就燒成白的 */
  private dagger(x: number, hot: boolean): void {
    const { p } = this
    p.poly(SHEATH, CX, CY, x, INK.HAND, 0)
    this.facet(BLADE[0], x, -1, hot ? INK.NOW : INK.HAND, 2)
    this.facet(BLADE[1], x, 1, hot ? INK.NOW : INK.HAND, 2)
    const [c, s] = [Math.cos(x * TAU), Math.sin(x * TAU)]
    for (let k = 0; k + 3 < FULLER.length; k += 2) {
      p.line(CX + FULLER[k] * c - FULLER[k + 1] * s, CY + FULLER[k] * s + FULLER[k + 1] * c, CX + FULLER[k + 2] * c - FULLER[k + 3] * s, CY + FULLER[k + 2] * s + FULLER[k + 3] * c, 0.5, DREAM.EYE, 1)
    }
    p.poly(GUARD, CX, CY, x, DREAM.GILT, 1.8 * shine(0.7 * s, -0.7 * c, 0.714))
    p.line(this.at(x, 32.4, 0), this.at(x, 32.4, 1), this.at(x, POMMEL[0], 0), this.at(x, POMMEL[0], 1), 1.5, DREAM.MIRE, 1.2, true)
    const [px, py] = [this.at(x, POMMEL[0], 0), this.at(x, POMMEL[0], 1)]
    p.disc(px, py, POMMEL[1], DREAM.GILT, 1.4, true)
    p.disc(px, py, POMMEL[1] - 0.7, DREAM.EYE, 1.1)
    p.disc(px, py, 0.4, DREAM.EYE, 0)
  }

  private place(w: World, box: Box): void {
    const px = box.x + box.w / 2
    const py = box.y + box.h / 2
    // 很窄的畫面（手機直拿）放得下多大就多大
    const r = Math.min((RADIUS_M * box.w) / w.viewW, FIT * box.w, FIT * box.h)
    if (r !== this.r) {
      this.r = r
      this.p.size(r / R)
      this.fire.size(r / R)
      this.lick = NaN
      const { unit: cell } = this.p
      this.el.style.fontSize = `${((R * cell) / EM).toFixed(3)}px`
      for (const { el } of [this.fire, this.p]) {
        el.style.left = `${-CX * cell}px`
        el.style.top = `${-CY * cell}px`
      }
    }
    if (px === this.px && py === this.py) return
    this.px = px
    this.py = py
    this.el.style.left = `${px}px`
    this.el.style.top = `${py}px`
  }
}
