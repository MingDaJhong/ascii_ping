/**
 * 觸控的緊急搶修：手指在畫面上的動作 → 故障的修法（core/fault.ts 的 rockLR、jerk、nudge、hit；進度、修好、回饋跟鍵盤同一套）。
 *
 * 鍵盤是按鍵（交替、連按、照順序、抓時機）。手機上不是把鍵換成按鈕，而是照每一種故障「動手修」的樣子設計：
 *   翻覆    左手的搖桿左右快甩：前後輪流灌壓艙水，把船搖平（甩到另一邊 = rockLR 一下）
 *   纏住    在畫面上來回刷：把纏在螺旋槳上的網子、水母扯掉（每折返一次 = jerk 一下）
 *   舵卡死  照順序往那個方向快速滑一下：手動把舵扳回來（nudge；滑錯從頭來）
 *   冰封    連點：敲冰殼，點得夠快裂痕才裂得開，停下來會癒合（裂開一塊 = hit 一次）
 *   破洞    一直畫圈：沿著補丁的邊焊（畫滿 WELD_TURNS 圈 = 焊好一道；洞越大圈數越多）。全遊戲最難的：
 *           停下來焊道會冷掉（畫的圈慢慢退回去），畫成來回刷的話燒穿（Faults.burn：退半道、水衝進來）
 *   螺旋槳  按住試轉、轉速到綠色的時候放開（Faults.spinStart、spinEnd：跟鍵盤按住、放開空白鍵一樣）
 *   當機    按住：像按住電源鍵重新開機（按滿 HOLD_T 秒 = hit 一次）
 *   過載斷電  一筆畫出開機圖形：像手機重新開機以後畫解鎖圖形。橫 3 直 2 的點上的一條路（core 的開機碼，BOOT_N 步），
 *           手指不放、照著畫：每往上下左右畫一格（TRACE_K）= bootPress 一步；畫錯方向這一組重來（這一筆作廢，放開再畫），
 *           畫到一半放開也重來（解鎖圖形要一筆畫完）。兩組都畫對才開機。斷電了搖桿沒用：左半邊（搖桿那裡）也可以畫
 * 翻覆用搖桿，其他的用「觸控板」：畫面上沒有搖桿、按鈕的地方，手指在哪裡都可以（右手拇指附近就好，
 * 一邊開船一邊修，不用伸到畫面中間點在船上；要做什麼畫在船上）。觸控板一次修一種（PAD_ORDER：最要緊的先），
 * 兩種手勢才不會互相誤判（刷的第一下被當成滑錯方向）；翻覆用搖桿，可以同時修。
 *
 * 這裡不碰 DOM（座標、時間都是傳進來的數字）：手勢怎麼判斷可以在 Node 測。畫面在 touch-ui.ts、gesture-prompt.ts。
 * 每個手指的事件、每一格都不配置記憶體：手指的狀態先配好重複用
 */
import { BOOT_N, FAULT, SEQ_KEYS } from '../core/fault'
import type { World } from '../core/world'

/** 觸控板一次修一種：破洞最先（一直在進水），再來冰封（動不了）、舵卡死（拖久了更嚴重）、纏住，當機最後（會自己恢復） */
export const PAD_ORDER: readonly number[] = [FAULT.BREACH, FAULT.SHOCK, FAULT.FREEZE, FAULT.JAM, FAULT.PROP, FAULT.TANGLE, FAULT.POWER]

/** 冰封：點一下裂多少（4 下裂開一塊）、停下來的話每秒癒合多少（一秒點 4 下大約 1.7 秒裂開一塊；一秒 2 下幾乎裂不開） */
export const TAP_ADD = 0.25
export const TAP_HEAL = 0.4
/** 破洞：焊一道要畫幾圈（照嚴重程度：洞越大越多；危急的要焊 5 道、每道 2.5 圈，一直畫不停也要十幾秒） */
export const WELD_TURNS = [0, 1.5, 2, 2.5]
/** 破洞：手指停下來（或放開）多久以後焊道開始冷掉、每秒退多少（弧度：畫得慢的話一直被拉回去，要一口氣畫） */
const COOL_WAIT = 0.25
const COOL = 2.5
/** 畫圈：手指移動多少（像素）算一段、兩段之間轉超過多少（弧度）算折返（來回刷不是畫圈） */
const WELD_SEG = 6
const WELD_KINK = 2.1
/** 當機：按住多久（秒）重新開機一次；放開以後充的電每秒退多少 */
export const HOLD_T = 1.1
const HOLD_LEAK = 3
/** 舵卡死：滑多遠（畫面短邊的幾成，最少 28 像素）、多快（秒內）算滑一下 */
const FLICK_K = 0.07
const FLICK_PX = 28
const FLICK_T = 0.45
/** 纏住：一趟至少刷多遠、往回多少算折返（畫面短邊的幾成，最少幾像素） */
const SCRUB_K = 0.05
const SCRUB_PX = 22
const REV_K = 0.025
const REV_PX = 10
/** 翻覆：搖桿推過這麼多（-1～1）算甩到那一邊 */
export const SHAKE_IN = 0.55
/**
 * 過載斷電：開機圖形畫一格要多長（畫面短邊的幾成，最少 TRACE_PX 像素）。
 * 比提示卡片上兩點的間距短一點（style.css 的 .keys.gest .cap.boot：間距大約 14.4vmin），手指照著卡片描剛好一格；
 * 太短的話手一滑長一點就算成兩格（判錯重來），太長的話滑不夠就轉彎、下一筆被當成畫錯方向
 */
const TRACE_K = 0.13
const TRACE_PX = 40
/** 這一筆不算了（畫錯方向、這一組畫完了）：放開再畫 */
const PEN_DEAD = -2
/** 觸控板上最多同時算幾根手指 */
const MAX_FINGERS = 6

interface Finger {
  /** 哪一個 pointer（-1 = 沒在用） */
  id: number
  x: number
  y: number
  /** 這一下滑動從哪裡、什麼時候開始（舵卡死）；上一次滑的方向（SEQ_KEYS 的第幾個，-1 還沒有） */
  x0: number
  y0: number
  t0: number
  last: number
  /** 刷：這一趟的起點（ax, ay）、離起點最遠的那一點（fx, fy）和距離 */
  ax: number
  ay: number
  fx: number
  fy: number
  far: number
  /** 畫圈：上一個取樣點、上一段往哪個方向（NaN 還沒有） */
  lx: number
  ly: number
  th: number
}

const newFinger = (): Finger => ({
  id: -1, x: 0, y: 0, x0: 0, y0: 0, t0: 0, last: -1, ax: 0, ay: 0, fx: 0, fy: 0, far: 0, lx: 0, ly: 0, th: NaN,
})

export class TouchRepair {
  /** 觸控板現在修哪一種故障（FAULT 的種類；-1 沒有） */
  pad = -1
  /** 冰封：裂痕（0～1，滿了裂開一塊） */
  crack = 0
  /** 破洞：這一道畫了多少（弧度，有正負：順時針、逆時針都可以） */
  turn = 0
  /** 破洞：多久沒畫了（秒，世界的時間：暫停的時候不冷） */
  private idle = 0
  /** 當機：按住充電（0～1，滿了重新開機一次） */
  charge = 0
  /** 搖桿上一次甩到哪一邊（-1 左、1 右、0 還沒） */
  side = 0
  /** 觸控板上有幾根手指 */
  fingers = 0
  /** 過載斷電：正在畫開機圖形的是哪一根手指（-1 沒有；一次只算一根）、這一筆畫了幾步 */
  pen = -1
  steps = 0
  /** 纏住：下一趟算正轉還是反轉（每折返一次換一邊：交替才算一整下） */
  private dir = 1
  private unit = 400
  private pool: Finger[] = []

  constructor() {
    for (let i = 0; i < MAX_FINGERS; i++) this.pool.push(newFinger())
  }

  /** 照現在的故障決定觸控板修哪一種（每一格、每個手指的事件都先叫）；換一種的時候量表歸零，正在滑的手指從這裡重新算 */
  sync(w: World): number {
    const lv = w.level
    let k = -1
    if (lv && !lv.done) {
      for (const f of PAD_ORDER) {
        if (w.faults.sev[f] > 0) {
          k = f
          break
        }
      }
    }
    if (k !== this.pad) {
      this.pad = k
      this.crack = this.turn = this.charge = 0
      this.pen = -1
      this.steps = 0
      for (const f of this.pool) if (f.id >= 0) this.restart(f, f.t0)
    }
    return k
  }

  /** 手指放到觸控板上（x, y：CSS 像素；t：秒；unit：畫面的短邊，手勢多大照這個算）。冰封的話這就是敲一下 */
  start(w: World, id: number, x: number, y: number, t: number, unit: number): void {
    this.unit = Math.max(120, unit)
    let f = this.find(id)
    if (!f) {
      f = this.find(-1)
      if (!f) return
      this.fingers++
    }
    f.id = id
    f.x = x
    f.y = y
    f.last = -1
    this.restart(f, t)
    const k = this.sync(w)
    // 過載斷電：第一根手指開始畫（從放下去的地方開始，畫在哪裡都可以）
    if (k === FAULT.SHOCK && this.pen < 0) {
      this.pen = id
      this.steps = 0
    }
    if (k === FAULT.FREEZE) this.tap(w)
    // 螺旋槳：手指一放下去就開始試轉（已經在轉的話不變：第二根手指不算重來）
    else if (k === FAULT.PROP) w.faults.spinStart(w.t)
  }

  /** 手指在觸控板上移動 */
  move(w: World, id: number, x: number, y: number, t: number): void {
    const f = this.find(id)
    if (!f) return
    f.x = x
    f.y = y
    const k = this.sync(w)
    if (k === FAULT.BREACH) this.weld(w, f)
    else if (k === FAULT.SHOCK) this.trace(w, f)
    else if (k === FAULT.JAM) this.flick(w, f, t)
    else if (k === FAULT.TANGLE) this.scrub(w, f)
  }

  /** 手指離開（canceled：被取消、搶走，不是玩家放開的）。螺旋槳試轉的時候，最後一根手指離開 = 放開（看轉速對不對） */
  end(w: World, id: number, canceled = false): void {
    const f = this.find(id)
    if (!f) return
    f.id = -1
    this.fingers = Math.max(0, this.fingers - 1)
    if (id === this.pen) {
      // 開機圖形畫到一半放開：這一組重來（解鎖圖形要一筆畫完；被取消的不算玩家放開）
      this.pen = -1
      if (!canceled && f.last !== PEN_DEAD && this.steps > 0 && this.sync(w) === FAULT.SHOCK) w.faults.bootFail(w.t)
      this.steps = 0
    }
    if (this.fingers > 0 || this.sync(w) !== FAULT.PROP) return
    if (canceled) w.faults.spinStop()
    else w.faults.spinEnd(w.t)
  }

  /** 全部放開（選單打開、換成鍵盤、轉成直的）：螺旋槳試轉到一半的話不算（不是玩家放開的） */
  releaseAll(w: World): void {
    if (this.fingers > 0 && this.pad === FAULT.PROP) w.faults.spinStop()
    for (const f of this.pool) f.id = -1
    this.fingers = 0
    this.pen = -1
    this.steps = 0
  }

  /**
   * 搖桿的左右（-1～1）：翻覆的時候甩到另一邊算搖一下（core 那邊要交替才算，同一邊連甩不算）。
   * 甩到哪一邊照推過 SHAKE_IN 算，回到中間不用停：左右快甩就好
   */
  stick(w: World, x: number): void {
    const s = x >= SHAKE_IN ? 1 : x <= -SHAKE_IN ? -1 : 0
    if (s === 0 || s === this.side) return
    this.side = s
    const lv = w.level
    // 過載斷電的時候沒有電：壓艙水動不了，搖桿甩了也不算
    if (lv && !lv.done && !w.faults.has(FAULT.SHOCK)) w.faults.rockLR(s, w.t)
  }

  /** 每一格（dt：世界走了多久，暫停的時候是 0）：裂痕癒合、焊道冷掉、按住充電 */
  step(w: World, dt: number): void {
    const k = this.sync(w)
    if (dt <= 0) return
    if (this.crack > 0) this.crack = Math.max(0, this.crack - TAP_HEAL * dt)
    this.idle += dt
    if (this.turn !== 0 && this.idle > COOL_WAIT) {
      const d = COOL * dt
      this.turn = this.turn > 0 ? Math.max(0, this.turn - d) : Math.min(0, this.turn + d)
    }
    if (k === FAULT.POWER && this.fingers > 0) {
      this.charge += dt / HOLD_T
      if (this.charge >= 1) {
        this.charge = 0
        w.faults.hit(FAULT.POWER, w.t)
      }
    } else if (this.charge > 0) this.charge = Math.max(0, this.charge - HOLD_LEAK * dt)
  }

  /** 冰封：敲一下 */
  private tap(w: World): void {
    this.crack += TAP_ADD
    if (this.crack >= 1 - 1e-9) {
      this.crack = 0
      w.faults.hit(FAULT.FREEZE, w.t)
    }
  }

  /**
   * 破洞：畫圈。不看手指繞著哪一點轉（在哪裡畫都可以），只看前進的方向轉了多少：一段一段（WELD_SEG 像素）累加轉的角度，
   * 轉滿 WELD_TURNS 圈焊好一道。一下子轉很多（折返、來回刷）不是畫圈：燒穿（這一道重來、焊好的退半道、水衝進來）
   */
  private weld(w: World, f: Finger): void {
    const dx = f.x - f.lx
    const dy = f.y - f.ly
    if (dx * dx + dy * dy < WELD_SEG * WELD_SEG) return
    const th = Math.atan2(dy, dx)
    this.idle = 0
    if (!Number.isNaN(f.th)) {
      let d = th - f.th
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI))
      if (Math.abs(d) < WELD_KINK) this.turn += d
      else {
        this.turn = 0
        w.faults.burn(w.t)
      }
    }
    f.th = th
    f.lx = f.x
    f.ly = f.y
    if (Math.abs(this.turn) >= 2 * Math.PI * weldTurns(w)) {
      this.turn = 0
      w.faults.hit(FAULT.BREACH, w.t)
    }
  }

  /**
   * 舵卡死：快速滑一下（FLICK_T 秒內滑過 FLICK_K 的距離），照比較長的那一軸決定方向。
   * 慢慢拖不算（從現在的位置重新算）；斜的先等一下，滑遠一點還是斜的就照比較長的那一軸。
   * 一口氣滑過去：滑完從這裡重新算，換方向可以接著滑下一個（↑ 接 → 不用放開）；同一個方向一直滑只算一次
   */
  private flick(w: World, f: Finger, t: number): void {
    if (t - f.t0 > FLICK_T) {
      f.x0 = f.x
      f.y0 = f.y
      f.t0 = t
      return
    }
    const dx = f.x - f.x0
    const dy = f.y - f.y0
    const ax = Math.abs(dx)
    const ay = Math.abs(dy)
    const min = Math.max(FLICK_PX, FLICK_K * this.unit)
    const d = Math.hypot(dx, dy)
    if (d < min) return
    if (Math.max(ax, ay) < 1.4 * Math.min(ax, ay) && d < 1.8 * min) return
    // SEQ_KEYS：0 ←、1 →、2 ↑、3 ↓（畫面的 y 往下）
    const dir = ax >= ay ? (dx > 0 ? 1 : 0) : dy > 0 ? 3 : 2
    f.x0 = f.x
    f.y0 = f.y
    f.t0 = t
    if (dir === f.last) return
    f.last = dir
    w.faults.nudge(SEQ_KEYS[dir], w.t)
  }

  /**
   * 過載斷電：畫開機圖形。手指離錨點（上一個點）往上下左右哪一軸先超過一格（TRACE_K）就算往那邊畫一步，
   * 錨點往那邊移一格（另一軸跟著手指：畫歪一點沒關係）。畫錯方向這一組重來、這一筆作廢；這一組畫完這一筆也結束（下一組放開再畫）
   */
  private trace(w: World, f: Finger): void {
    if (f.id !== this.pen || f.last === PEN_DEAD) return
    const step = Math.max(TRACE_PX, TRACE_K * this.unit)
    const dx = f.x - f.x0
    const dy = f.y - f.y0
    const ax = Math.abs(dx)
    const ay = Math.abs(dy)
    if (Math.max(ax, ay) < step) return
    // SEQ_KEYS：0 ←、1 →、2 ↑、3 ↓（畫面的 y 往下）
    const dir = ax >= ay ? (dx > 0 ? 1 : 0) : dy > 0 ? 3 : 2
    if (dir < 2) {
      f.x0 += dx > 0 ? step : -step
      f.y0 = f.y
    } else {
      f.y0 += dy > 0 ? step : -step
      f.x0 = f.x
    }
    const F = w.faults
    const want = F.bootNext
    const r = F.bootR
    if (want < 0 || w.t < F.bootLock) return
    F.bootPress(SEQ_KEYS[dir], w.t)
    this.steps++
    if (dir !== want || F.bootR !== r || this.steps >= BOOT_N) {
      f.last = PEN_DEAD
      this.steps = 0
    }
  }

  /**
   * 纏住：來回刷。記著這一趟的起點和離起點最遠的那一點，從最遠的那一點往回超過 REV 就算折返（刷完一趟）。
   * 哪個方向刷都可以（上下、左右、斜的；畫圈也算在刷）
   */
  private scrub(w: World, f: Finger): void {
    const d = Math.hypot(f.x - f.ax, f.y - f.ay)
    if (d >= f.far) {
      f.far = d
      f.fx = f.x
      f.fy = f.y
      return
    }
    const min = Math.max(SCRUB_PX, SCRUB_K * this.unit)
    const rev = Math.max(REV_PX, REV_K * this.unit)
    if (f.far < min || Math.hypot(f.x - f.fx, f.y - f.fy) < rev) return
    f.ax = f.fx
    f.ay = f.fy
    f.fx = f.x
    f.fy = f.y
    f.far = Math.hypot(f.x - f.ax, f.y - f.ay)
    this.dir = -this.dir
    w.faults.jerk(this.dir, w.t)
  }

  /** 從現在的位置重新算（剛放下去、換了一種故障） */
  private restart(f: Finger, t: number): void {
    f.x0 = f.ax = f.fx = f.lx = f.x
    f.y0 = f.ay = f.fy = f.ly = f.y
    f.t0 = t
    f.far = 0
    f.th = NaN
  }

  private find(id: number): Finger | null {
    for (const f of this.pool) if (f.id === id) return f
    return null
  }
}

/** 破洞：現在焊一道要畫幾圈（照洞的嚴重程度） */
export function weldTurns(w: World): number {
  return WELD_TURNS[w.faults.sev[FAULT.BREACH]] || 1
}
