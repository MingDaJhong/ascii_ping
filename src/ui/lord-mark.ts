/**
 * 井主（core/level/lord.ts）的儀表：
 *
 *   LordMark   船的右邊（跟千眼的圖標同一個地方，兩個不會同時出現）：
 *
 *     Ψ━━━━──────        瘋了幾成（滿了就被拖進夢裡）。跟船溫、電壓同一個樣子、同一套閃法：五成以下暗的象牙金、
 *                         五成以上亮一點慢慢閃、八成以上快閃、被抓著拖的時候紅色；撞開牠、降一截的那一下閃白。
 *                         以前寫幾成、這一次漲多少、漲得多快、降了多少，下面還有一條粗的方塊條：使用者覺得資訊太多、
 *                         跟別的量表差太遠。漲還是退看線變長變短就知道，要看幾成左上的船況有。
 *                         夢沒有醒的時候（core/level/curse.ts）換成火的橘色：在井裡是滿的，出了井一路變短，線燒完就醒了
 *                         有酒的話（lord.ts 的 WINE_ON，現在拔掉了）後面寫在喝、倒了幾成
 *
 *   MadView    瘋狂的時候畫面四周的暗角
 *
 *   DreamDial  解夢的轉盤：一圈火苗圍著船，聖劍的指針、一排燒得最旺的火（要按的那一段）、一朵一朵點起來的進度
 *
 * 左上船況的「瘋狂」「酒」兩行在 sonar-scene.ts。跟別的儀表一樣是 DOM，值變了才碰
 */
import { BEAT, GREAT, LORD, NOTCH } from '../core/level/lord'
import { hash2 } from '../core/noise'
import { toWorld } from '../core/sub'
import type { World } from '../core/world'
import { type Box, toScreen } from './marks'
import { State } from './rune'
import { h, setText } from './stage'
import { at, layer, svg, TAU } from './svg'

/** 量表幾格、標在船的原點往右幾公尺（都跟船溫、千眼的圖標一樣） */
const BAR_N = 10
const SIDE = 19
/** 撞開牠的那一下閃白多久（秒） */
const HIT_T = 0.35
/** 量表：瘋了的（粗線）、離滿還差的（細線，暗的）兩段 */
const FILL = Array.from({ length: BAR_N + 1 }, (_, k) => '━'.repeat(k))
const REST = Array.from({ length: BAR_N + 1 }, (_, k) => '─'.repeat(BAR_N - k))
/** class：瘋到哪一段（最後一個是被抓著拖）× 是不是剛撞開牠（先排好，每一格不組字串） */
const LV = ['l1', 'l2', 'l3', 'over']
const CLS = [...LV, ...LV.map((l) => `${l} hit`)]
const POUR = Array.from({ length: 6 }, (_, k) => ` 倒酒${'▮'.repeat(k)}${'▯'.repeat(5 - k)}`)

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

export class LordMark {
  readonly el: HTMLElement
  private readonly body: HTMLElement
  private readonly st: State
  private readonly fill = h('i')
  private readonly rest = h('i', { class: 'r' })
  private readonly wine = h('i')
  private low = false
  private px = NaN
  private py = NaN

  constructor() {
    this.body = h('b', {}, h('i', {}, 'Ψ'), this.fill, this.rest, this.wine)
    this.el = h('div', { class: 'san off', 'aria-hidden': 'true' }, this.body)
    this.st = new State(this.el, 'san')
    this.st.set('off')
  }

  /** below：船溫的圖標現在有顯示（排到它下面） */
  update(w: World, box: Box, below: boolean): void {
    const L = w.level?.lord
    if (!L || w.level!.done || box.w <= 0 || !(L.curse.on || L.state === LORD.STALK || L.state === LORD.BACK || L.state === LORD.GRAB)) {
      this.st.set('off')
      return
    }
    const { san } = L
    if (L.curse.on) this.st.set(L.curse.lying ? 'burn lie' : 'burn')
    else this.st.set(CLS[(w.t - L.ramT < HIT_T ? LV.length : 0) + (L.state === LORD.GRAB ? 3 : san >= 0.8 ? 2 : san >= 0.5 ? 1 : 0)])
    const q = Math.min(BAR_N, Math.round(san * BAR_N))
    setText(this.fill, FILL[q])
    setText(this.rest, REST[q])
    setText(this.wine, L.pouring > 0 ? POUR[Math.min(5, Math.floor(L.pouring * 6))] : L.drinking ? ' 酒' : '')
    if (below !== this.low) {
      this.low = below
      this.body.classList.toggle('low', below)
    }
    toWorld(w.pose(), 0, 0, tmp)
    toScreen(w, box, tmp.x + SIDE, tmp.y, scr)
    if (scr.x === this.px && scr.y === this.py) return
    this.px = scr.x
    this.py = scr.y
    this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
  }
}

/**
 * 瘋狂的時候畫面四周暗下來、往中間收，跟心跳同一下縮一下（一秒最多 1.3 下）。用 CSS 蓋一層：
 * 手機沒有 CRT 濾鏡（platform/webgl.ts 的 u_haze 在那裡沒有作用），這一層每一種畫質都有
 */
export class MadView {
  readonly el = h('div', { class: 'madv off', 'aria-hidden': 'true' })
  private a = 0
  private z = 0

  update(w: World): void {
    const L = w.level?.lord
    // 夢蓋上來就收掉：大眼睛自己有亮有暗
    const san = L ? L.eyes * (1 - L.veil) : 0
    // 心跳那一下縮進來，再慢慢放開
    const beat = L && san > BEAT ? Math.exp(-4 * L.beat) * Math.min(1, 25 * L.beat) : 0
    const a = san < 0.01 ? 0 : Math.round(100 * Math.min(1, 1.15 * san ** 0.7) * (0.8 + 0.2 * beat)) / 100
    const z = Math.round(500 * (1.75 - 0.72 * san - 0.07 * san * beat)) / 500
    if (a !== this.a) {
      // 沒在發瘋的時候整層拿掉：蓋滿畫面的透明層也要佔顯示卡的記憶體（手機）
      if (a > 0 !== this.a > 0) this.el.classList.toggle('off', a === 0)
      this.a = a
      this.el.style.opacity = String(a)
    }
    if (z !== this.z && a > 0) {
      this.z = z
      this.el.style.transform = `scale(${z})`
    }
  }
}

/** 夢裡的畫面先放大幾成（platform/webgl.ts 的 over）：左右斜的時候四個角才不會露出來 */
export const DREAM_OVER = 0.055
/** 轉盤的圈離船的中間幾公尺：剛好圍著整艘船（半艘 17 公尺，在夢裡再放大一點）；CSS 裡圈的半徑是 10em */
const DIAL_M = 21
const DIAL_R = 10
/**
 * 轉盤上除了聖劍都是火（使用者要的：跟背後的火眼睛一套）。火都往上燒：在轉盤的哪一邊，就往上面那一邊歪。
 * 刻度是一圈還沒燒起來的小火苗（em：底離中間多遠、半邊多寬、多高；一般的、整 30 度的），串在一圈引信上
 */
const WICK = { DIM: [9.74, 0.1, 0.4], MAIN: [9.68, 0.17, 0.82] } as const
const FUSE = 9.7
/**
 * 要按的那一段：一排燒得最旺的火舌。底在哪裡、多高（em；一般的、剛剛好的那一叢大火），一條大約幾圈寬；
 * 從外到裡三層火各幾成高（底連成一片，越上面才分開）。底邊剛好蓋住算的那一段，火尖也不會歪出去：看到的就是算的
 */
const HEARTH = 9.05
const TALL = [1.75, 2.75] as const
const PANE = 1 / 72
const CORE = [1, 0.74, 0.47] as const
/** 火尖一秒跳幾次、幾種樣子輪流（底邊不動：轉盤不能晃） */
const LICK_HZ = 9
const LICKS = 3
/** 指針掃過去，後面幾朵火苗還燒著 */
const TRAIL_N = 20
/** 進度：一排火苗，按對一次點起一朵；一排多寬、一朵多高（em） */
const ROW_W = 9.6
const ROW_H = 0.92
/** 沒解開的話轉盤幾秒收掉（ui 的動畫一樣長：style.css 的 dial-lost） */
const LOST_T = 0.25

/** 一圈圓點（都順時針畫，跟別的形狀疊在同一條路徑裡才不會挖出洞） */
const dot = (x: number, y: number, r: number): string => `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`
/** 劍刃：一半多寬、劍尖和根在哪裡（正上方是負的） */
const blade = (w: number, tip: number, root: number): string => `M0 ${tip}C${0.2 * w} ${tip + 0.75} ${w} ${tip + 1.25} ${w} ${tip + 1.95}` +
  `C${w} ${tip + 2.6} ${0.42 * w} ${root - 0.55} ${0.34 * w} ${root}H${-0.34 * w}C${-0.42 * w} ${root - 0.55} ${-w} ${tip + 2.6} ${-w} ${tip + 1.95}C${-w} ${tip + 1.25} ${-0.2 * w} ${tip + 0.75} 0 ${tip}Z`
/** 四葉飾：四片各離中間多遠、多大 */
const foil = (y: number, o: number, r: number): string => dot(0, y - o, r) + dot(0, y + o, r) + dot(-o, y, r) + dot(o, y, r)
/** 把火苗自己的座標（em：往右、往上）放到畫面上：轉盤上是往順時針、往外 */
type Put = (x: number, y: number) => string
const round = (u: number, r: number): Put => (x, y) => at(u + x / (TAU * DIAL_R), r + y)
/** 火往上燒：轉盤的第 u 圈，火尖往順時針歪多少（1 = 整個往順時針） */
const rise = (u: number): number => -Math.sin(u * TAU)
/** 一條火舌：底是平的（半邊寬 w）、高 h、火尖歪 s。背著歪的那一邊鼓、另一邊凹；都順時針畫，疊在同一條路徑裡才不會挖出洞 */
const tongue = (p: Put, w: number, h: number, s: number): string => {
  const [l1, l2, r1, r2] = s >= 0 ? [0.42, 0.35, 0.74, 0.52] : [0.52, 0.15, 0.72, 0.42]
  const [lk, rk] = s >= 0 ? [0.1, 0.25] : [0.25, 0.1]
  return `M${p(-w, 0)}C${p(-w, l1 * h)} ${p(-l2 * w + lk * s, (s >= 0 ? 0.72 : 0.74) * h)} ${p(s, h)}` +
    `C${p((s >= 0 ? 0.15 : 0.35) * w + rk * s, r1 * h)} ${p(w, r2 * h)} ${p(w, 0)}Z`
}
/** 一朵火苗：底是圓的（燭火那種），其他跟火舌一樣 */
const flame = (p: Put, w: number, h: number, s: number): string => {
  const [a, b] = s >= 0 ? [1.35, 1.6] : [1.6, 1.35]
  const [c, d] = s >= 0 ? [0.5, 0.34] : [0.34, 0.5]
  return `M${p(0, 0)}C${p(-a * w, 0.02 * h)} ${p(-1.1 * w + 0.2 * s, c * h)} ${p(s, h)}C${p(1.1 * w + 0.2 * s, d * h)} ${p(b * w, 0.02 * h)} ${p(0, 0)}Z`
}
/**
 * 指針：一把聖劍（使用者要的：神聖、歌德風；以前一條紅線加三角形太機械）。一塊一塊平塗，像彩繪玻璃：
 * 金色的框、紅寶石的刃、三葉十字的劍格、四葉飾的劍柄；刃的中間一條亮線：拿它對準燒得最旺的那一段
 */
const HILT = -8.97
const POMMEL = -8.32
const SWORD = [
  ['hg', blade(0.46, -12.45, -9) + `M-0.88 ${HILT - 0.1}H0.88V${HILT + 0.1}H-0.88Z` +
    [-1, 1].map((q) => dot(1.04 * q, HILT, 0.14) + dot(0.9 * q, HILT - 0.17, 0.14) + dot(0.9 * q, HILT + 0.17, 0.14)).join('') + foil(POMMEL, 0.23, 0.29)],
  ['hd', blade(0.37, -12.15, -9.06) + foil(POMMEL, 0.23, 0.19)],
  ['hr', blade(0.23, -11.85, -9.1) + dot(0, POMMEL, 0.19)],
  ['hl', `M-0.04 -12H0.04V-9.12H-0.04Z` + dot(0, POMMEL, 0.08)],
] as const

/**
 * 解夢的轉盤：一圈火苗圍著船，一把聖劍順時針一直掃、掃過的火苗燒起來再慢慢熄掉；要按的那一段是一排燒得最旺的火
 * （開頭最高、全白的那一叢是剛剛好，加比較多）。要按哪個鍵、進度（按對一次點起一朵）寫在船底下。
 * 玩法是 DBD 那種，樣子不要像（使用者說太像了）：不要細白圈、空心的白框、中間一個鍵帽。
 * 畫面在搖，轉盤不搖（使用者要的）：它是網頁的元件，永遠在畫面正中間；船的鏡頭會對準那裡（lord.ts 的 center）。
 * 火只有火尖會跳，底邊、位置都不動
 */
export class DreamDial {
  readonly el: HTMLElement
  private readonly st: State
  /** 要按的那一段，幾種樣子各一層（輪流出現，火尖才會跳）：外面一圈暗邊、從外焰到全白四種顏色 */
  private readonly licks = Array.from({ length: LICKS }, () => {
    const edge = svg('path', { class: 'fe' })
    const fire = ['fo', 'fm', 'fc', 'fw'].map((cls) => svg('path', { class: cls }))
    return { el: layer('dzone', edge, ...fire), edge, fire }
  })
  /** 剛按中的那一段：往外散開（一按中，火馬上換到別的地方燒，看不出按到了） */
  private readonly echo = svg('path', { class: 'fm' })
  private readonly pop = layer('dpop', this.echo)
  private readonly trail: HTMLElement
  private readonly hand: HTMLElement
  private readonly key = h('kbd')
  /** 進度：還沒點的、點著的（幾種樣子輪流）、剛點著或剛被吹熄的那幾朵（閃一下） */
  private readonly wicks = svg('path', { class: 'dw' })
  private readonly lit = Array.from({ length: LICKS }, () => {
    const fire = ['fo', 'fm', 'fc'].map((cls) => svg('path', { class: cls }))
    const el = svg('g', { class: 'dlit' })
    el.append(...fire)
    return { el, fire }
  })
  private readonly blink = svg('path', { class: 'dblink' })
  private readonly tip = h('span', { class: 'dt' })
  private z0 = NaN
  private wide = NaN
  private prog = NaN
  private need = NaN
  private okT = NaN
  private step = NaN
  private lick = NaN
  private px = NaN
  private py = NaN
  private r = NaN

  constructor() {
    let dim = ''
    let main = ''
    let core = ''
    for (let k = 0; k < NOTCH; k++) {
      const u = k / NOTCH
      const big = k % 6 === 0
      const [r, w, tall] = big ? WICK.MAIN : WICK.DIM
      const wick = (q: number): string => flame(round(u, r), w * q, tall * q, 0.42 * tall * q * rise(u))
      if (big) {
        main += wick(1)
        core += wick(0.6)
      } else dim += wick(1)
    }
    const burning = Array.from({ length: TRAIL_N }, (_, k) => {
      // 剛掃到的那一朵才點起來（不要跟劍刃疊在一起），後面越來越小、越來越暗；被劍帶起來的風往後吹
      const q = 1 - k / TRAIL_N
      const big = (0.6 + 1.1 * q) * (k === 0 ? 0.55 : 1)
      const wide = 0.16 + 0.12 * q
      const el = svg('g', { opacity: (q ** 1.4 * (k === 0 ? 0.6 : 1)).toFixed(3) })
      const p = round(-k / NOTCH, WICK.DIM[0] - 0.12)
      el.append(...CORE.map((q, c) => svg('path', { class: ['fo', 'fm', 'fc'][c], d: flame(p, wide * (1 - 0.32 * c), big * q, -0.32 * big * q) })))
      return el
    })
    this.trail = layer('dtr', ...burning)
    this.hand = layer('dh', ...SWORD.map(([cls, d]) => svg('path', { class: cls, d })))
    const row = svg('svg', { viewBox: `0 ${-ROW_H - 0.3} ${ROW_W} ${ROW_H + 0.5}` })
    row.append(svg('path', { class: 'df', d: `M0 0.02H${ROW_W}` }), this.wicks, ...this.lit.map((l) => l.el), this.blink)
    this.el = h('div', { class: 'dial off', 'aria-hidden': 'true' },
      h('div', { class: 'dl dchar' }),
      layer('dface', svg('circle', { class: 'df', r: String(FUSE) }), svg('path', { class: 'dd', d: dim }), svg('path', { class: 'dd dm', d: main }), svg('path', { class: 'dd dcore', d: core })),
      this.trail, ...this.licks.map((l) => l.el), this.pop, this.hand,
      h('div', { class: 'du' }, this.key, h('div', { class: 'drow' }, row as unknown as HTMLElement)), h('div', { class: 'du dn' }, this.tip))
    this.st = new State(this.el, 'dial')
    this.st.set('off')
  }

  /** 從第 z 圈開始、wide 圈寬的一排火：最前面一叢大火剛好蓋住「剛剛好」的那一塊，後面的平均分，頭尾就是算的頭尾 */
  private kindle(z: number, wide: number): void {
    const z1 = z + GREAT
    const end = z + wide
    const n = Math.max(1, Math.round((wide - GREAT) / PANE))
    const u = (wide - GREAT) / n
    const em = TAU * DIAL_R
    this.licks.forEach((L, f) => {
      const d = ['', '', '', '']
      let edge = ''
      /** 第 k 條：底從第 a 圈到 b 圈，高 tall；cores 層顏色，up 是顏色往上跳幾級；火尖不能歪出 lo～hi 圈 */
      const add = (k: number, a: number, b: number, tall: number, cores: number, up: number, lo: number, hi: number): void => {
        const mid = (a + b) / 2
        const high = tall * (0.78 + 0.3 * hash2(k, 9, 77) + 0.2 * hash2(k, f, 77))
        const lean = high * (0.34 * rise(mid) + 0.2 * (hash2(k, 9, 78) - 0.5) + 0.16 * (hash2(k, f, 78) - 0.5))
        for (let c = 0; c < cores; c++) {
          const s = Math.min((hi - mid) * em, Math.max((lo - mid) * em, lean * CORE[c]))
          const path = tongue(round(mid, HEARTH), ((b - a) / 2) * em, high * CORE[c], s)
          d[c + up] += path
          if (c === 0) edge += path
        }
      }
      // 後面一排比較高、比較細，從前面兩條中間冒出來
      for (let k = 0; k < n; k++) add(40 + k, z1 + (k + 0.3) * u, Math.min(end, z1 + (k + 1.1) * u), 1.2 * TALL[0], 1, 0, z1, end)
      for (let k = 0; k < n; k++) add(k, z1 + k * u, z1 + (k + 1) * u, TALL[0], 3, 0, z1, end)
      add(90, z, z + 0.55 * GREAT, 0.62 * TALL[1], 3, 1, z, z1)
      add(91, z + 0.4 * GREAT, z1, 0.72 * TALL[1], 3, 1, z, z1)
      add(92, z + 0.12 * GREAT, z1 - 0.18 * GREAT, TALL[1], 3, 1, z, z1)
      L.edge.setAttribute('d', edge)
      L.fire.forEach((el, c) => el.setAttribute('d', d[c]))
    })
  }

  /** 進度那一排：一共 n 朵，點著 on 朵（最後一朵可能只燒起來一點），was 是剛剛點著幾朵 */
  private light(n: number, on: number, was: number): void {
    const gap = ROW_W / n
    const row = (from: number, to: number, f: number, c: number): string => {
      let d = ''
      for (let k = Math.floor(from); k < Math.min(n, to); k++) {
        const q = Math.min(1, to - k)
        const tall = ROW_H * (0.4 + 0.6 * q) * (0.86 + 0.28 * hash2(k, f, 79)) * CORE[c]
        const cx = (k + 0.5) * gap
        d += flame((x, y) => `${(cx + x).toFixed(3)} ${(-y).toFixed(3)}`, gap * 0.36 * (0.6 + 0.4 * q) * (1 - 0.3 * c), tall, gap * (hash2(k, f, 80) - 0.5))
      }
      return d
    }
    this.lit.forEach((l, f) => l.fire.forEach((el, c) => el.setAttribute('d', row(0, on, f, c))))
    this.blink.setAttribute('d', Number.isNaN(was) || on === was ? '' : row(Math.min(on, was), Math.max(on, was), 0, 0))
    this.blink.setAttribute('class', 'dblink')
    void this.el.offsetWidth
    this.blink.setAttribute('class', on > was ? 'dblink up' : 'dblink down')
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
      this.prog = NaN
      return
    }
    this.st.set(lost ? 'lost' : L.prog >= 1 ? 'full' : t - L.wrongT < 0.3 ? 'bad' : t - L.greatT < 0.3 ? 'good great' : t - L.okT < 0.3 ? 'good' : '')
    const px = box.x + box.w / 2
    const py = box.y + box.h / 2
    // 很窄的畫面（手機直拿）放得下多大就多大
    const r = Math.min((DIAL_M * box.w) / w.viewW, 0.4 * box.w, 0.4 * box.h)
    if (px !== this.px || py !== this.py || r !== this.r) {
      this.px = px
      this.py = py
      this.r = r
      this.el.style.left = `${px}px`
      this.el.style.top = `${py}px`
      this.el.style.fontSize = `${(r / DIAL_R).toFixed(3)}px`
    }
    if (L.okT !== this.okT) {
      // 按中了：舊的那一段留在原地散開
      if (t - L.okT < 0.2 && !Number.isNaN(this.z0)) {
        this.echo.setAttribute('d', this.licks[0].edge.getAttribute('d') ?? '')
        this.pop.classList.remove('on')
        void this.pop.offsetWidth
        this.pop.classList.add('on')
      }
      this.okT = L.okT
    }
    if (L.zone !== this.z0 || L.wide !== this.wide) {
      this.z0 = L.zone
      this.wide = L.wide
      this.kindle(L.zone, L.wide)
    }
    // 照遊戲裡的時間跳：暫停的時候火也停住
    const lick = Math.floor(t * LICK_HZ) % LICKS
    if (lick !== this.lick) {
      this.lick = lick
      for (let k = 0; k < LICKS; k++) {
        this.licks[k].el.classList.toggle('on', k === lick)
        this.lit[k].el.classList.toggle('on', k === lick)
      }
    }
    this.hand.style.transform = `rotate(${(L.needle * 360).toFixed(2)}deg)`
    // 燒著的火苗一格一格跟著走：跟底下的火苗對齊，看起來是一朵一朵點起來
    const step = Math.floor(L.needle * NOTCH)
    if (step !== this.step) {
      this.step = step
      this.trail.style.transform = `rotate(${(step * 360) / NOTCH}deg)`
    }
    // 要按對幾次有小數（撞過牠會多一次半）：一排畫整數朵
    const n = Math.round(L.need)
    if (n !== this.need) {
      this.need = n
      this.prog = NaN
      let d = ''
      for (let k = 0; k < n; k++) d += flame((x, y) => `${(((k + 0.5) * ROW_W) / n + x).toFixed(3)} ${(-y).toFixed(3)}`, (0.2 * ROW_W) / n, 0.42 * ROW_H, 0)
      this.wicks.setAttribute('d', d)
    }
    if (L.prog !== this.prog) {
      this.light(n, L.prog * n, this.prog * n)
      this.prog = L.prog
    }
    setText(this.key, kb ? '空白鍵' : '點一下')
    setText(this.tip, tip)
  }
}
