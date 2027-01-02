/**
 * 千眼的圖標：附近有千眼（core/level/eyes.ts）的時候，潛水艇的旁邊（畫面上船的右邊、船身中間的高度）出現一隻眼睛和一條細的量表：
 *
 *   ◎━━━━┃─────      ◡━━░░░──┃─   （░ 是半亮的 ━）
 *
 *   眼睛    牠現在怎樣，顏色跟牠身上的眼睛一樣：◡ 綠 睡著、◎ 黃 被吵到（在找）、◉ 紅 聽到了正在過來
 *   ━━━    你現在多吵：開越快越長；聲納掃到牠的那一下整條滿（聲納最吵），撞到岩壁也會跳一下。
 *   ░░░    牠多警覺（Eyes.alertAt）：聲納被岩石擋住、掃不到牠的時候往線那邊跳一截，安靜的話四十幾秒慢慢退掉，碰到線就是被聽到了。
 *          一格都沒跳＝隔太遠、牆太厚，牠聽不到。跟現在多吵分開畫（半亮的）：停下來的時候亮的那一段要馬上退，才知道停對了
 *   ┃      牠聽得到的那條線：量表超過這條線牠就聽到了（變紅）；牠離你越近，這條線越靠左邊，中間隔著岩石就往右邊退；
 *          牠開始找船以後耳朵變尖，線兩三秒慢慢往左移（以前突然跳一半，來不及減速）
 *
 * 咬過一口以後：
 *
 *   ◑━┃──────── ▬◗ ✕···
 *
 *   ○◔◑◕●  小眼睛後面的身體長回來幾成：滿了就撞過來（紅：正在跟著你；黃：跟丟了，在附近遊蕩）
 *   ━━━    換成你動得多快（牠看得到船在動）；線幾乎貼著左邊：要停下來才不會超過
 *   ▬◗     牠看到你的探照燈了（醒著、中間沒有岩石擋住；咬之前也會出現）：量表再短也沒用，要關燈才會不見
 *   ✕···   這一關被撞幾次（Level.bites：不管哪一隻、不會消，使用者決定的）：四個全亮就是處決（maul.ts），這時候圖標留著，看得到是滿了。
 *          剩最後一次機會的時候變紅，牠追過來就一閃一閃
 *   ◡────  綠的，沒有 ┃、也沒有量表：這一陣子什麼都不理（Eyes.aloof；撞過船又被甩掉、走遠了），趁現在趕路
 *
 * 不寫字：眼睛的顏色、量表有沒有超過線，看一眼就知道現在能不能開快。不告訴你牠在哪裡（要發聲納才看得到，發了牠也聽得到）。
 * 跟船溫（heat-mark.ts）放同一邊：船溫出現的時候排在它下面。一樣是疊在畫面上的 DOM（儀表，不屬於世界）；值變了才碰 DOM
 */
import { BITES, EYE, KNOCK_K, KNOCK_R, KNOCK_V, LOUD_V, NOISE_R, seenV } from '../core/level/eyes'
import { GRIP } from '../core/level/maul'
import { RANGE } from '../core/sonar'
import type { World } from '../core/world'
import { type Box, Pin, runs, SIDE } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

/** 量表幾格（牠聽得到的那條線另外佔一格） */
const BAR_N = 10
/**
 * 睡著的時候多近才出現、多遠藏起來（公尺，照聲音傳過去等於多遠算：Eyes.far；中間不變，在邊上開來開去不會一直閃）。
 * 隔著牆聽到聲納的話再遠也要出現，不然被吵醒了都不知道為什麼：警覺剩這麼多就藏起來
 */
const SHOW = 120
const HIDE = 150
const WARY = 0.03
/** 醒著的時候這麼遠都看得到（再遠就藏起來：早就甩掉了） */
const FAR = 230
/** 發聲納、撞到的那一下：量表停多久、再幾秒掉下來 */
const HOLD_T = 0.35
const FALL_T = 0.45

/** 眼睛長什麼樣子、class：照 EYE 的順序（睡著、被吵到、醒過來、追、找、回家、小眼睛跟著、遊蕩；散掉了以後沒有） */
const ICON = ['◡', '◎', '◉', '◉', '◎', '◎']
const CLS = ['calm', 'wary', 'hot', 'hot', 'wary', 'wary', 'hot', 'wary']
/** 小眼睛的身體長回來幾成 */
const GROW = ['○', '◔', '◑', '◕', '●']
/** 被撞幾次（0～BITES；前面空一格）、還剩幾次 */
const BITTEN = Array.from({ length: BITES + 1 }, (_, k) => ` ${'✕'.repeat(k)}`)
const LEFT = Array.from({ length: BITES + 1 }, (_, k) => '·'.repeat(k))

/** 看到你的燈了：跟左上角探照燈的圖標（switch-mark.ts）同一個樣子 */
const LAMP = ' ▬◗'

/** 量表的粗線、細線（先排好，每一格不組字串） */
const FULL = runs('━', BAR_N)
const THIN = runs('─', BAR_N)

/** 那一下過了 dt 秒以後剩幾成：先停一下（眼睛才看得到），再掉下來 */
function fade(dt: number): number {
  return Math.max(0, Math.min(1, 1 - (dt - HOLD_T) / FALL_T))
}

export class EarMark {
  private readonly icon = h('i', { class: 'eye' })
  // 量表：線的左邊（多吵、多警覺、還差多少）、線、線的右邊（超過多少、剩下的）
  private readonly a = h('i', {})
  private readonly w = h('i', { class: 'w' })
  private readonly b = h('i', { class: 'r' })
  private readonly c = h('i', {})
  private readonly d = h('i', { class: 'r' })
  private readonly lamp = h('i', { class: 'lit' })
  // 被撞幾次、還剩幾次
  private readonly bites = h('i', { class: 'bites' })
  private readonly left = h('i', { class: 'bites' })
  private readonly body = h('b', {}, this.icon, this.a, this.w, this.b, h('i', { class: 'm' }, '┃'), this.c, this.d, this.lamp, this.bites, this.left)
  readonly el = h('div', { class: 'ear off', 'aria-hidden': 'true' }, this.body)
  private readonly st = new State(this.el, 'ear', 'off')
  private readonly pin = new Pin(this.el)
  // 上一次寫進 DOM 的
  private loud = false
  private low = false
  private last = false
  private aloof = false
  private shown = false
  /** 上一次撞到岩壁多吵、什麼時候 */
  private hit = 0
  private hitT = -Infinity

  /** 換了世界（重來）：以前撞到的不算 */
  reset(): void {
    this.hitT = -Infinity
    this.shown = false
  }

  /** below：船溫的圖標現在有顯示（排到它下面） */
  update(w: World, box: Box, below: boolean): void {
    const t = w.t
    if (w.knock > KNOCK_V) {
      this.hit = Math.min(1, (KNOCK_R + KNOCK_K * w.knock) / NOISE_R)
      this.hitT = t
    }
    const e = w.level && !w.level.done && box.w > 0 ? w.level.nearEyes() : null
    // 剛撞散、還在散開的那一下就當成小眼睛（tailing）：圖標不會消失一下又出現
    // 媽媽聽到小孩叫、正從很遠的地方衝過來：再遠也要看得到（紅色的眼睛，線在最右邊一路往左靠）
    const rush = e !== null && e.wrath && (e.state === EYE.WAKE || e.state === EYE.HUNT)
    const wary = e === null ? 0 : e.alertAt(t)
    // 處決：四個 ✕ 亮到船裂開為止
    const maul = e !== null && e.grip === GRIP.HELD
    this.shown = e !== null && (e.state < EYE.BURST || e.tailing || maul) && (rush || maul || (e.near < FAR && (e.state !== EYE.SLEEP || wary > WARY || e.far < (this.shown ? HIDE : SHOW))))
    if (!e || !this.shown) {
      this.st.set('off')
      return
    }
    const burst = e.state === EYE.BURST
    const aloof = e.aloof(t)
    const like = burst ? EYE.TAIL : maul ? EYE.HUNT : aloof ? EYE.SLEEP : e.state
    this.st.set(CLS[like])
    // 燙傷了逃回窩裡的也還是一隻小眼睛（黃色的），身體在路上長回來
    setText(this.icon, like === EYE.SLEEP ? ICON[like] : e.tailing || e.form < 1 ? GROW[burst ? 0 : Math.min(GROW.length - 1, Math.floor(e.form * GROW.length))] : ICON[like])
    setText(this.lamp, e.lit ? LAMP : '')
    const n = Math.min(BITES, w.level!.bites)
    setText(this.bites, n > 0 ? BITTEN[n] : '')
    setText(this.left, n > 0 ? LEFT[BITES - n] : '')
    const last = n >= BITES - 1
    if (last !== this.last) {
      this.last = last
      this.body.classList.toggle('last', last)
    }
    if (aloof !== this.aloof) {
      this.aloof = aloof
      this.body.classList.toggle('aloof', aloof)
    }
    // 平常是螺旋槳多吵；牠看得到船在動的時候是動得多快（線就是離這麼遠最多可以動多快）
    const at = aloof ? 0 : Math.min(1, e.looks ? seenV(e.near, e.far) / LOUD_V : e.far / e.earR)
    // 這一聲讓警覺滿了（直接掃到，或隔著牆累積到滿）：整條滿一下
    const ping = e.fullT === w.lastPing ? fade(t - w.lastPing) : 0
    // 小孩的叫聲（core/level/gem.ts）：媽媽再遠都聽得到，岩石也擋不住
    const kid = w.level!.lord?.gem
    const v = aloof ? 0 : Math.max(e.looks ? Math.min(1, w.slip / LOUD_V) : w.noise, ping,
      this.hit * fade(t - this.hitT), kid && (e.wrath || e.near < RANGE) ? fade(t - kid.cryT) : 0)
    const m = Math.round(at * BAR_N)
    const q = Math.round(v * BAR_N)
    const a = Math.min(q, m)
    // 警覺：滿了才碰到線（四捨五入的話線很近的時候還沒滿就碰到了）
    const g = Math.max(a, Math.min(wary < 1 ? m - 1 : m, Math.ceil(wary * m)))
    setText(this.a, FULL[a])
    setText(this.w, FULL[g - a])
    setText(this.b, THIN[m - g])
    setText(this.c, FULL[Math.max(0, q - m)])
    setText(this.d, THIN[BAR_N - Math.max(q, m)])
    const loud = v > at
    if (loud !== this.loud) {
      this.loud = loud
      this.body.classList.toggle('loud', loud)
    }
    if (below !== this.low) {
      this.low = below
      this.body.classList.toggle('low', below)
    }
    this.pin.beside(w, box, SIDE, 0)
  }
}
