/**
 * 搶修的提示（電腦）：出故障的時候浮在潛水艇的正上方，看著船就知道要按什麼、什麼時候按。
 * 以前寫在畫面下方紅色的搶修面板裡，眼睛要一直在船和面板之間來回（尤其抓時機的游標）。
 * 最上面一行短短的說明（壞了什麼、規則是什麼），只有真的要修的時候才出現：
 * 看圖看得出按哪一顆，看不出「照順序」「抓時機」這種規則，第一次遇到的人不知道怎麼玩。
 *
 * 說明下面是儀表（gauges.ts），一種故障一個樣子：
 *   破洞  兩塊鋼板中間的裂縫，上面有好幾個焊點，每個都要按到：焊上的變成一顆焊珠（一直記著，不用同一趟）
 *   冰封、當機  一段亮的，指針掃進去變白的時候按：結了冰的軌道、示波器
 *   螺旋槳、點火最後一步  按住試轉的轉速表，到亮的那一段放開
 *   舵卡死、過載斷電的開機碼、點火碼  一排方向鍵照順序按：按過的變綠、現在要按的亮起來
 *   水密門的手輪另外畫（wheel-dial.ts：圍著整艘船）
 * 一開始用框線字元畫（┌───┐│ SPACE │、[·····▒▒◆▒·······]），使用者覺得手輪畫得很漂亮，要其他的也精美一點，改成線條畫的；
 * 樣子喜歡了，又要多一點 ASCII 的風格：現在是同樣的構圖，用遊戲的挑字換成字元（ascii-panel.ts）。
 * 手機的還是用字畫的卡片（gesture-prompt.ts；使用者決定的：顧慮效能）。壞了哪裡：船上壞掉的地方有閃爍的 /!\（marks.ts）。
 *
 * 這是疊在畫面上的 DOM（跟儀表一樣），不是畫進 Field 的東西：它是操作提示，不屬於世界，畫質、密度不用影響它。
 * 一次只演一種（Faults.focus：按鍵也只算這一種），修好了才換下一種。儀表第一次用到才建（手機上永遠不會建）
 */
import { BOOT_ROUNDS, FAULT, type Faults, HOLE_PASS, SPOTS } from '../core/fault'
import { BODY_MID } from '../core/level/plan'
import { BU0, BU1, BV1, toWorld } from '../core/sub'
import type { World } from '../core/world'
import { type Gauge, KeyRow, Rail, Tach } from './gauges'
import { toScreen, type Box } from './marks'
import { State } from './rune'
import { h, setText } from './stage'

/** 提示的中心對著指揮塔（局部座標 u，大約在指揮塔頂的中間） */
const SAIL_C = 1.3
/** 提示的底離天線頂多高（公尺）：剛好在船的上面，不會蓋住指揮塔 */
const LIFT = 1.2
/** 船身從中間到最遠的那一頭、到天線頂（公尺）：翹起來的時候提示照這個往上移，不會蓋住翹起來的船頭（船尾） */
const HALF_L = Math.max(-BU0, BU1)
const HALF_H = BV1 - BODY_MID
/** 每一種故障的修法（鍵盤）：一行，規則講清楚（交替、照順序、抓時機） */
export const HOW_KEYS: Record<number, string> = {
  [FAULT.BREACH]: '破洞：電弧掃到亮的焊點就按空白鍵，全部焊上就補好這一處；按在別的地方會燒穿進水',
  [FAULT.PROP]: '螺旋槳損壞：按住空白鍵試轉，轉速到亮的那一段時放開',
  [FAULT.FREEZE]: '冰封：指針掃進亮的那一段時按空白鍵，震裂冰殼',
  [FAULT.POWER]: '當機：指針掃進亮的那一段時按空白鍵重新開機',
  [FAULT.TANGLE]: '纏住：↑ ↓ 交替連按，甩掉纏住的東西',
  [FAULT.JAM]: '舵卡死：照順序按方向鍵（按錯從頭來）',
}
/**
 * 破洞的說明：補第幾處（洞要焊好幾道：寫第幾道；裂縫一道）、斷電了才補好的話最後點火。
 * 被怪物打壞的焊完還要轉水密門的手輪（wheel-dial.ts 自己有說明）：進度的後面多六格，看得出來還沒完
 */
const HOLE_N = HOLE_PASS[HOLE_PASS.length - 1]
/** 裂縫：[第幾處] */
const SPOT_HOW: string[] = []
for (let i = 1; i <= SPOTS; i++) SPOT_HOW.push(`裂縫 ${i}／${SPOTS}：電弧掃到亮的焊點就按空白鍵，全部焊上就補好這一處；按在別的地方會燒穿進水`)
/** 洞（第一處）：[要焊幾道][焊到第幾道] */
const HOLE_HOW: string[][] = []
for (let n = 0; n <= HOLE_N; n++) {
  const a: string[] = []
  for (let k = 0; k < Math.max(1, n); k++) {
    a.push(`破洞 1／${SPOTS}・第 ${k + 1}／${n} 道：電弧掃到亮的焊點就按空白鍵，全部焊上算一道；按在別的地方會燒穿進水`)
  }
  HOLE_HOW.push(a)
}
function ignHow(F: Faults, r: number): string {
  const z = F.sev[FAULT.SHOCK] > 0
  return F.ignBoot ? (z ? IGN_BOOT_HOW_Z : IGN_BOOT_HOW)[r] : z ? IGNITE_HOW_Z : IGNITE_HOW
}
/** 船底裂開（Faults.low）：三處都是裂縫 */
const LOW_HOW: string[] = []
for (let i = 1; i <= SPOTS; i++) LOW_HOW.push(`船底裂縫 ${i}／${SPOTS}：電弧掃到亮的焊點就按空白鍵，全部焊上就補好這一條；按在別的地方會燒穿進水`)
function spotHow(F: Faults): string {
  const i = Math.min(SPOTS - 1, F.spotK)
  if (F.low) return LOW_HOW[i]
  if (i > 0) return SPOT_HOW[i]
  const a = HOLE_HOW[Math.min(HOLE_N, F.passN)]
  return a[Math.min(a.length - 1, F.passK)]
}
/** 點火：先兩組點火碼（跟開機碼一樣照順序按方向鍵），最後按住發動 */
const IGN_BOOT_HOW: string[] = []
for (let r = 0; r < BOOT_ROUNDS; r++) IGN_BOOT_HOW.push(`點火 ${r + 1}／${BOOT_ROUNDS + 1}：照順序按方向鍵輸入點火碼（按錯這一組重來）`)
const IGNITE_HOW = `點火 ${BOOT_ROUNDS + 1}／${BOOT_ROUNDS + 1}：按住空白鍵發動，轉速到亮的那一段時放開`
/** 過載斷電也在的時候：點火一起重新開機（不用另外輸入開機碼） */
const IGN_BOOT_HOW_Z = IGN_BOOT_HOW.map((s) => s.replace('點火', '點火＋開機'))
const IGNITE_HOW_Z = IGNITE_HOW.replace('點火', '點火＋開機')
/** 過載斷電的說明：寫現在輸入第幾組（重新開機的感覺：一組一組輸入開機碼） */
const BOOT_HOW: string[] = []
for (let r = 0; r < BOOT_ROUNDS; r++) BOOT_HOW.push(`過載斷電：照順序按方向鍵輸入開機碼 ${r + 1}／${BOOT_ROUNDS}（按錯這一組重來）`)

const tmp = { x: 0, y: 0 }
const scr = { x: 0, y: 0 }

/**
 * 潛水艇正上方的那一點（畫面區裡的 CSS 像素，寫到 out）：對著指揮塔，在天線頂再高一點。高度照船身的中間算（不照天線頂轉）：
 * 平常的俯仰、搖晃不會讓提示上上下下；翹起來（被噴斜）的時候照翹了多少往上移（翹到垂直的時候在翹起來的那一頭上面）。
 * 鍵盤的按鍵提示、觸控的手勢提示（gesture-prompt.ts）都放在這裡
 */
export function anchorAbove(w: World, box: Box, out: { x: number; y: number }): void {
  toWorld(w.pose(), SAIL_C, BODY_MID, tmp)
  const a = w.tilt
  const ay = tmp.y + HALF_L * Math.abs(Math.sin(a)) + HALF_H * Math.abs(Math.cos(a)) + LIFT
  toScreen(w, box, tmp.x, ay, out)
}

/**
 * 提示不能蓋到的東西（上面中間的信標那一行）的下緣，換成提示的座標（提示的 offsetParent 左上角是 0，跟 box 一樣）。
 * 沒有、藏起來的話是 -Infinity。會強制排版：只在提示的大小、畫面的大小變了的時候量
 */
export function belowOf(el: HTMLElement | null, prompt: HTMLElement): number {
  if (!el || el.offsetParent === null) return -Infinity
  const host = prompt.offsetParent
  return el.getBoundingClientRect().bottom - (host ? host.getBoundingClientRect().top : 0)
}

/** 用哪一個儀表：抓時機、試轉照故障分，照順序按的加 10、破洞的點火加 20 */
const ROW = 10
const FIRE = 20
/** 儀表的一格多寬：.qte 的字級的幾分之一（1440 × 810 的畫面剛好 6 像素） */
const PER_EM = 3

export class KeyPrompt {
  readonly el: HTMLElement
  private readonly st: State
  private readonly how = h('div', { class: 'khow' })
  private readonly inner = h('div', { class: 'in' }, this.how)
  private readonly gauges = new Map<number, Gauge>()
  private cur: Gauge | null = null
  private px = NaN
  private py = NaN
  /** 整組多高（像素；換儀表、畫面大小變了才重量）：放不下的時候往下移，不要超出畫面的上緣 */
  private hPx = 0
  private bh = 0
  /** 不能蓋到的東西（信標那一行，sonar-scene.ts 設定）、它的下緣（跟 hPx 一起量） */
  avoid: HTMLElement | null = null
  private topPx = -Infinity

  constructor() {
    this.el = h('div', { class: 'qte off', 'aria-hidden': 'true' }, this.inner)
    this.st = new State(this.el, 'qte')
    this.st.set('off')
  }

  /**
   * 每一格：現在修哪一種、下一下按哪一顆、抓時機的指針在哪裡；整組放在潛水艇的正上方。
   * box：畫面（canvas）在畫面區裡的位置、大小（CSS 像素）。回傳有沒有顯示
   */
  update(w: World, box: Box): boolean {
    const F = w.faults
    const { t } = w
    const k = F.focus
    // 水密門的手輪自己有說明、鍵帽（wheel-dial.ts）
    if (!w.level || w.level.done || box.w <= 0 || k < 0 || (k === FAULT.BREACH && F.wheelShown(t))) {
      this.st.set('off')
      return false
    }
    // 破洞剛全部焊好：焊好的樣子先留一下才換成點火碼
    const done = k === FAULT.BREACH && F.justWelded(t)
    const code = k === F.bootFor && !done
    const g = this.gauge(code ? k + ROW : k === F.spinFor ? k + FIRE : k)
    const br = Math.min(BOOT_ROUNDS - 1, F.bootR)
    setText(this.how, k === FAULT.SHOCK ? BOOT_HOW[br] : k === FAULT.BREACH ? (!F.igniting || done ? spotHow(F) : ignHow(F, br)) : HOW_KEYS[k])
    this.st.set('')
    if (g !== this.cur || box.h !== this.bh) {
      if (this.cur) this.cur.el.style.display = 'none'
      g.el.style.display = ''
      g.size(parseFloat(getComputedStyle(this.el).fontSize) / PER_EM)
      this.cur = g
      this.bh = box.h
      this.hPx = this.inner.offsetHeight
      this.topPx = belowOf(this.avoid, this.el)
    }
    g.update(F, t)
    this.place(w, box)
    return true
  }

  /** 第一次用到才建 */
  private gauge(id: number): Gauge {
    let g = this.gauges.get(id)
    if (!g) {
      const k = id % ROW
      g = id >= FIRE ? new Tach(k === FAULT.BREACH) : id >= ROW || k === FAULT.JAM || k === FAULT.TANGLE ? new KeyRow(k) : new Rail(k)
      g.el.style.display = 'none'
      this.inner.append(g.el)
      this.gauges.set(id, g)
    }
    return g
  }

  /**
   * 放在潛水艇的正上方：對著指揮塔，底在天線頂再高一點。高度照船身的中間算（不照天線頂轉）：
   * 平常的俯仰、搖晃不會讓提示上上下下；翹起來（被噴斜）的時候照翹了多少往上移（翹到垂直的時候在翹起來的那一頭上面）
   */
  private place(w: World, box: Box): void {
    anchorAbove(w, box, scr)
    // 矮的畫面、船翹起來的時候船上面放不下：往下移，貼著畫面的上緣、信標那一行的下面（不要跑出去、不要疊在一起）
    scr.y = Math.max(scr.y, Math.max(box.y, this.topPx) + this.hPx + 4)
    if (scr.x === this.px && scr.y === this.py) return
    this.px = scr.x
    this.py = scr.y
    this.el.style.transform = `translate(${scr.x}px, ${scr.y}px)`
  }
}
