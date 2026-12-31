/**
 * 千眼的圖標：附近有千眼（core/level/eyes.ts）的時候，潛水艇的旁邊（畫面上船的右邊、船身中間的高度）出現一隻眼睛和一條細的量表：
 *
 *   ◎━━━━┃─────
 *
 *   眼睛    牠現在怎樣，顏色跟牠身上的眼睛一樣：◡ 綠 睡著、◎ 黃 被吵到（在找）、◉ 紅 聽到了正在過來
 *   ━━━    你現在多吵：開越快越長；發聲納的那一下整條滿（聲納最吵），撞到岩壁也會跳一下；
 *          聲納被岩石擋住、掃不到牠的話只跳到線的前面（以前一律整條滿，隔著地板也像被牠聽到了）
 *   ┃      牠聽得到的那條線：量表超過這條線牠就聽到了（變紅）；牠離你越近，這條線越靠左邊，中間隔著岩石就往右邊退；
 *          牠開始找船以後耳朵變尖，線兩三秒慢慢往左移（以前突然跳一半，來不及減速）
 *
 * 咬過一口以後：
 *
 *   ◑━┃──────── ▬◗ ✕··
 *
 *   ○◔◑◕●  小眼睛後面的身體長回來幾成：滿了就撞過來（紅：正在跟著你；黃：跟丟了，在附近遊蕩）
 *   ━━━    換成你動得多快（牠看得到船在動）；線幾乎貼著左邊：要停下來才不會超過
 *   ▬◗     牠看到你的探照燈了（醒著、中間沒有岩石擋住；咬之前也會出現）：量表再短也沒用，要關燈才會不見
 *   ✕··    咬了幾口：三口船就壞掉
 *
 * 不寫字：眼睛的顏色、量表有沒有超過線，看一眼就知道現在能不能開快。不告訴你牠在哪裡（要發聲納才看得到，發了牠也聽得到）。
 * 跟船溫（heat-mark.ts）放同一邊：船溫出現的時候排在它下面。一樣是疊在畫面上的 DOM（儀表，不屬於世界）；值變了才碰 DOM
 */
import { BITES, EYE, KNOCK_K, KNOCK_R, KNOCK_V, LOUD_V, NOISE_R, seenV } from '../core/level/eyes'
import { toWorld } from '../core/sub'
import { RANGE } from '../core/sonar'
import type { World } from '../core/world'
import { type Box, toScreen } from './marks'
import { h, setText } from './stage'

/** 量表幾格（牠聽得到的那條線另外佔一格） */
const BAR_N = 10
/** 標在船的原點往右幾公尺（跟船溫的圖標同一個地方） */
const SIDE = 19
/** 睡著的時候多近才出現、多遠藏起來（公尺，照聲音傳過去等於多遠算：Eyes.far；中間不變，在邊上開來開去不會一直閃） */
const SHOW = 120
const HIDE = 150
/** 醒著的時候這麼遠都看得到（再遠就藏起來：早就甩掉了） */
const FAR = 230
/** 發聲納、撞到的那一下：量表停多久、再幾秒掉下來 */
const HOLD_T = 0.35
const FALL_T = 0.45

/** 眼睛長什麼樣子、class：照 EYE 的順序（睡著、被吵到、醒過來、追、找、回家、小眼睛跟著、遊蕩；散掉了以後沒有） */
const ICON = ['◡', '◎', '◉', '◉', '◎', '◎']
const CLS = ['ear calm', 'ear wary', 'ear hot', 'ear hot', 'ear wary', 'ear wary', 'ear hot', 'ear wary']
/** 小眼睛的身體長回來幾成 */
const GROW = ['○', '◔', '◑', '◕', '●']
/** 咬了幾口（0～BITES） */
const BITTEN: string[] = ['']
for (let k = 1; k <= BITES; k++) BITTEN.push(` ${'✕'.repeat(k)}${'·'.repeat(BITES - k)}`)

/** 看到你的燈了：跟左上角探照燈的圖標（switch-mark.ts）同一個樣子 */
const LAMP = ' ▬◗'

/** 量表的粗線、細線（先排好，每一格不組字串） */
const FULL: string[] = []
const THIN: string[] = []
for (let k = 0; k <= BAR_N; k++) {
  FULL.push('━'.repeat(k))
  THIN.push('─'.repeat(k))
}

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

/** 那一下過了 dt 秒以後剩幾成：先停一下（眼睛才看得到），再掉下來 */
function fade(dt: number): number {
  return Math.max(0, Math.min(1, 1 - (dt - HOLD_T) / FALL_T))
}

export class EarMark {
  readonly el: HTMLElement
  private readonly body: HTMLElement
  private readonly icon = h('i', { class: 'eye' })
  // 量表：線的左邊（多吵、還差多少）、線、線的右邊（超過多少、剩下的）
  private readonly a = h('i', {})
  private readonly b = h('i', { class: 'r' })
  private readonly c = h('i', {})
  private readonly d = h('i', { class: 'r' })
  private readonly lamp = h('i', { class: 'lit' })
  private readonly bites = h('i', { class: 'bites' })
  // 上一次寫進 DOM 的
  private cls = 'ear off'
  private loud = false
  private low = false
  private shown = false
  private px = NaN
  private py = NaN
  /** 上一次撞到岩壁多吵、什麼時候 */
  private hit = 0
  private hitT = -Infinity
  /** 看過的最後一次聲納是什麼時候發的、掃不掃得到牠 */
  private pingT = -Infinity
  private caught = false

  constructor() {
    this.body = h('b', {}, this.icon, this.a, this.b, h('i', { class: 'm' }, '┃'), this.c, this.d, this.lamp, this.bites)
    this.el = h('div', { class: this.cls, 'aria-hidden': 'true' }, this.body)
  }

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
    this.shown = e !== null && (e.state < EYE.BURST || e.tailing) && (rush || (e.state === EYE.SLEEP ? e.far < (this.shown ? HIDE : SHOW) : e.near < FAR))
    if (!e || !this.shown) {
      this.setCls('ear off')
      return
    }
    const burst = e.state === EYE.BURST
    this.setCls(CLS[burst ? EYE.TAIL : e.state])
    setText(this.icon, e.tailing ? GROW[burst ? 0 : Math.min(GROW.length - 1, Math.floor(e.form * GROW.length))] : ICON[e.state])
    setText(this.lamp, e.lit ? LAMP : '')
    setText(this.bites, BITTEN[Math.min(BITES, e.bites)])
    // 平常是螺旋槳多吵；牠看得到船在動的時候是動得多快（線就是離這麼遠最多可以動多快）
    const at = Math.min(1, e.looks ? seenV(e.near, e.far) / LOUD_V : e.far / e.earR)
    if (w.lastPing !== this.pingT) {
      this.pingT = w.lastPing
      const p = w.pings.at(-1)
      this.caught = p !== undefined && e.catches(p)
    }
    const ping = fade(t - w.lastPing)
    // 小孩的叫聲（core/level/gem.ts）：媽媽再遠都聽得到，岩石也擋不住
    const kid = w.level!.lord?.gem
    const v = Math.max(e.looks ? Math.min(1, w.slip / LOUD_V) : w.noise, this.caught ? ping : Math.min(ping, at - 1 / BAR_N),
      this.hit * fade(t - this.hitT), kid && (e.wrath || e.near < RANGE) ? fade(t - kid.cryT) : 0)
    const m = Math.round(at * BAR_N)
    const q = Math.round(v * BAR_N)
    setText(this.a, FULL[Math.min(q, m)])
    setText(this.b, THIN[Math.max(0, m - q)])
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
    toWorld(w.pose(), 0, 0, tmp)
    toScreen(w, box, tmp.x + SIDE, tmp.y, scr)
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
