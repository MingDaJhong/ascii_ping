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
 *      ◆◆◇◇              線的下面：抓準破綻撞中幾次（BEATEN 次牠就逃走），撞中的那一下多亮一個。使用者要的：次數變多，要看得出還差幾次。
 *                         被打跑的時候四個全亮，線一路退到空才一起收掉：安全了。帶著千眼的小孩（不用撞牠）、夢沒有醒的時候沒有這一排
 *
 *   MadView    瘋狂的時候畫面四周的暗角
 *
 * 解夢的轉盤在 dream-dial.ts，左上船況的「瘋狂」那一行在 sonar-scene.ts。跟別的儀表一樣是 DOM，值變了才碰
 */
import { BEAT, BEATEN, LORD } from '../core/level/lord'
import type { World } from '../core/world'
import { type Box, Pin, runs, SIDE } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

/** 量表幾格（跟船溫、千眼的圖標一樣） */
const BAR_N = 10
/** 撞開牠的那一下閃白多久（秒） */
const HIT_T = 0.35
/** 量表：瘋了的（粗線）、離滿還差的（細線，暗的）兩段 */
const FILL = runs('━', BAR_N)
const REST = runs('─', BAR_N)
/** 撞中幾次：亮的、還沒的 */
const DONE = runs('◆', BEATEN)
const TODO = runs('◇', BEATEN)
/** class：瘋到哪一段（最後一個是被抓著拖）× 是不是剛撞開牠（先排好，每一格不組字串） */
const LV = ['l1', 'l2', 'l3', 'over']
const CLS = [...LV, ...LV.map((l) => `${l} hit`)]

export class LordMark {
  private readonly fill = h('i')
  private readonly rest = h('i', { class: 'r' })
  private readonly done = h('i')
  private readonly todo = h('i', { class: 'r' })
  private readonly hits = h('u', {}, this.done, this.todo)
  private readonly body = h('b', {}, h('i', {}, 'Ψ'), this.fill, this.rest)
  readonly el = h('div', { class: 'san off', 'aria-hidden': 'true' }, this.body, this.hits)
  private readonly st = new State(this.el, 'san', 'off')
  private readonly pin = new Pin(this.el)
  private low = false
  private bare = false

  /** below：船溫的圖標現在有顯示（排到它下面） */
  update(w: World, box: Box, below: boolean): void {
    const L = w.level?.lord
    if (!L || w.level!.done || box.w <= 0 || !(L.curse.on || L.state === LORD.STALK || L.state === LORD.BACK || L.state === LORD.GRAB || L.state === LORD.FLEE)) {
      this.st.set('off')
      return
    }
    const { san } = L
    if (L.curse.on) this.st.set(L.curse.lying ? 'burn lie' : 'burn')
    else this.st.set(CLS[(w.t - L.ramT < HIT_T ? LV.length : 0) + (L.state === LORD.GRAB ? 3 : san >= 0.8 ? 2 : san >= 0.5 ? 1 : 0)])
    const q = Math.min(BAR_N, Math.round(san * BAR_N))
    setText(this.fill, FILL[q])
    setText(this.rest, REST[BAR_N - q])
    const n = Math.min(BEATEN, L.hits)
    setText(this.done, DONE[n])
    setText(this.todo, TODO[BEATEN - n])
    const bare = L.curse.on || L.has
    if (bare !== this.bare) {
      this.bare = bare
      this.hits.classList.toggle('off', bare)
    }
    if (below !== this.low) {
      this.low = below
      this.body.classList.toggle('low', below)
    }
    this.pin.beside(w, box, SIDE, 0)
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
