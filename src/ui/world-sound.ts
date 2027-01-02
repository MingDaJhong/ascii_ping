/**
 * 關卡裡的聲音什麼時候響（怎麼合成在 platform/audio.ts；ping、回波、千眼在 sonar-scene.ts）。
 *
 * 每一格看世界的狀態跟上一格哪裡不一樣：撞到了、噴了、壞了、修好了、撿到了……響一次；
 * 火山、熱泉、進水、抽水機是一直響著的底，大小照離船多遠。聽得出來的事就不用一直盯著看：
 * 火山快噴的時候地面先隆隆響，噴了才是一聲巨響；熱泉嘶嘶聲變大就是噴著，安靜了可以過。
 *
 * 自己的馬達照螺旋槳轉多快；基地的無線電偶爾響一下，越靠近據點越清楚。
 * 聲音關著的時候狀態照樣往前記，打開的時候不會補響以前的；暫停（選單、海圖、說明）的時候底要停。
 * 每一格都跑：不配置記憶體
 */
import { FAULT, NFAULT, WHEEL_N } from '../core/fault'
import { newVentNow, newVolcNow, ventNow, volcNow } from '../core/level/env'
import type { Eyes } from '../core/level/eyes'
import { FEUD } from '../core/level/feud'
import { FLEE } from '../core/level/flee'
import { BODY_MID } from '../core/level/plan'
import { LORD, type Lord, SMASH } from '../core/level/lord'
import { GRIP, RATE } from '../core/level/maul'
import { YW, type Yiwen } from '../core/level/yiwen'
import type { World } from '../core/world'
import { BED, NBED, type Sound } from '../platform/audio'

/** 火山、熱泉多遠以內聽得到（公尺）；兩倍遠大約剩幾成（指數的距離） */
const VOLC_FAR = 260
const VOLC_K = 75
const VENT_FAR = 90
const VENT_K = 24
/** 撞擊：損傷 HIT_FULL 以上算最重的一下；擦到岩壁不扣損傷的時候，撞進去的速度（m/s）多少才有聲音；兩下至少隔幾秒 */
const HIT_FULL = 0.22
const TOUCH_V = 0.9
const HIT_GAP = 0.28
/** 螺旋槳轉多快（弧度／秒，world.ts 的 propSpeed）算全速 */
const PROP_FULL = 12
/** 基地的無線電、遠遠的悶響平均隔幾秒一次 */
const RADIO_EVERY = 45
const FAR_EVERY = 41
/** 進水的水壓：幾公尺深以上開始變大、到幾公尺最大（最小的時候也已經很猛：使用者要的） */
const PRESS_D0 = 400
const PRESS_D1 = 1700
/** 船底被燙一直一點一點扣：聲音至少隔幾秒 */
const GROAN_GAP = 1.1
/** 被異文的念力拖慢多少（Yiwen.slow）開始有聲音、至少隔幾秒 */
const DRAG_K = 0.2
const DRAG_GAP = 5

/** 井主把船砸碎：觸手揮過來的聲音早幾秒響，抽下來那一下剛好是砸中船的時候（lord.ts 的 SMASH） */
const SLAM_LEAD = 0.28

/** 過關以後不響的底 */
const DANGER_BEDS = [BED.RUMBLE, BED.HISS, BED.LEAK, BED.PUMP] as const

export class WorldSound {
  private readonly sound: Sound
  private readonly vn = newVentNow()
  private readonly cn = newVolcNow()
  /** 每一座火山上一格是不是正在噴 */
  private erupting = new Uint8Array(0)
  private readonly sev = new Uint8Array(NFAULT)
  private hitT = 0
  private groanT = 0
  private dentT = 0
  private bellyT = 0
  private zapT = 0
  private fbT = 0
  /** 水密門的手輪鎖上幾根門栓了 */
  private bolts = 0
  private gotT = 0
  private usedT = 0
  private markT = 0
  private repaired = 0
  private flood = 0
  private blackout = false
  private off = false
  private done = false
  private gateDir = 0
  // 異文：嗡了幾聲、拿起遺物、收到、甩船、開砲（對話、抓船的聲音在 talk-scene.ts）
  private calls = 0
  private relicT = 0
  private giveT = 0
  private tossed = 0
  private fireT = 0
  private gripT = 0
  private crushT = 0
  private dragT = 0
  private charging = false
  // 井主：現在在做什麼、硬灌、答對、答錯；下一次心跳
  private lordS = 0
  /** 怪物的事聽到什麼時候了：上一格、這一格（fresh） */
  private from = 0
  private now = 0
  private lordBeat = 0
  /** 下一次無線電、悶響是什麼時候（世界時間） */
  private radioAt = 0
  private farAt = 0

  constructor(sound: Sound) {
    this.sound = sound
  }

  /** 換了世界（打開、重來）：照現在的狀態記起來，已經發生過的不響 */
  reset(w: World): void {
    const n = w.level?.plan.volcanoes.length ?? 0
    if (this.erupting.length !== n) this.erupting = new Uint8Array(n)
    this.erupting.fill(1)
    this.hitT = this.groanT = this.dentT = this.bellyT = this.zapT = this.fbT = this.gotT = this.usedT = this.markT = w.t
    this.note(w)
    this.bolts = w.faults.bolts
    this.done = w.level?.done ?? false
    this.gateDir = w.level?.gateDir ?? 0
    const Y = w.level?.yiwen
    this.calls = Y?.calls ?? 0
    this.tossed = Y?.tossed ?? 0
    this.relicT = this.giveT = this.fireT = this.gripT = this.crushT = this.dragT = w.t
    this.lordS = w.level?.lord?.state ?? 0
    this.from = this.now = w.t
    this.lordBeat = w.level?.lord?.beats ?? 0
    this.radioAt = w.t + 9
    this.farAt = w.t + 20
    this.quiet()
  }

  /** 記下這一格的狀態（下一格比） */
  private note(w: World): void {
    this.sev.set(w.faults.sev)
    this.repaired = w.faults.repaired
    this.flood = w.flood
    this.blackout = w.blackout
    this.off = w.off
  }

  /** 一直響著的底全部收掉 */
  private quiet(): void {
    for (let k = 0; k < NBED; k++) this.sound.bed(k, 0)
    this.hold(0)
  }

  /** 異文蓄力的嗡聲：k 是 0 的時候只停一次（跟對頻同一個音，不要把別人的關掉） */
  private hold(k: number): void {
    if (k > 0 || this.charging) this.sound.charge(k)
    this.charging = k > 0
  }

  /** 每一格；live：世界在走（沒暫停）；near：路線走了幾成（0～1，開放海域沒有據點：0）；depth：畫面上的深度（公尺） */
  update(w: World, live: boolean, near: number, depth: number): void {
    const lv = w.level
    if (!live) {
      this.quiet()
      if (lv) this.note(w)
      return
    }
    this.ship(w, near)
    if (!lv) return
    if (!lv.done) this.beds(w, depth)
    else for (const k of DANGER_BEDS) this.sound.bed(k, 0)
    this.sound.bed(BED.GATE, lv.gateDir !== 0 ? 1 : 0)
    this.events(w)
    this.note(w)
  }

  /** 自己的馬達；基地的無線電、遠遠的悶響（隔多久是隨機的：太規律就不可怕了，也不影響遊戲） */
  private ship(w: World, near: number): void {
    const S = this.sound
    S.engine(w.blackout || w.off ? 0 : Math.abs(w.sub.propSpeed) / PROP_FULL)
    if (w.t > this.radioAt) {
      this.radioAt = w.t + RADIO_EVERY * (0.5 + Math.random())
      // 沒電、進港以後不響
      if (!w.blackout && !w.off && !w.level?.done) S.radio(near)
    }
    if (w.t > this.farAt) {
      this.farAt = w.t + FAR_EVERY * (0.5 + Math.random())
      S.distant()
    }
  }

  private beds(w: World, depth: number): void {
    const S = this.sound
    const { plan, lord } = w.level!
    const { x } = w.sub
    const y = w.sub.y + BODY_MID
    // 火山：在噴的隆隆聲最大，快要噴的地震小一點，平常一直冒煙的只有很近才聽得到。只留最大聲的那一座（一群一起噴不會爆音）
    let loud = 0
    let far = VOLC_FAR
    for (let i = 0; i < plan.volcanoes.length; i++) {
      const c = plan.volcanoes[i]
      const d = Math.hypot(c.x - x, c.y - y)
      if (d > VOLC_FAR) {
        this.erupting[i] = 1
        continue
      }
      const n = volcNow(c, w.t, this.cn)
      const on = n.erupt > 0.05
      if (on && this.erupting[i] === 0) S.blast(d, c.s)
      this.erupting[i] = on ? 1 : 0
      const g = Math.min(1, 0.55 + 0.2 * c.s) * Math.min(1, Math.max(n.erupt, 0.5 * n.warn, 0.12 * n.fume)) * Math.exp(-d / VOLC_K)
      if (g > loud) {
        loud = g
        far = d
      }
    }
    // 被火山灰、水擋住的震動：畫面在晃就聽得到。井主划水的那種晃不算（送船、被打跑；不是震動，是船被頂出去）
    const qx = w.shake.x + (lord?.tugX ?? 0)
    const qy = w.shake.y + (lord?.tugY ?? 0)
    S.bed(BED.RUMBLE, Math.max(loud, 0.35 * Math.min(1, qx * qx + qy * qy)), 110 + 420 * Math.exp(-far / 60))
    let steam = 0
    far = VENT_FAR
    for (let i = 0; i < plan.vents.length; i++) {
      const v = plan.vents[i]
      const dx = Math.abs(v.x - x)
      if (dx > VENT_FAR) continue
      const d = Math.hypot(dx, v.y - y)
      if (d > VENT_FAR) continue
      const n = ventNow(v, w.t, this.vn)
      const g = Math.min(1, Math.max(n.a, 0.22 * n.pre)) * (v.dir > 0 ? 1 : 0.4) * Math.exp(-d / VENT_K)
      if (g > steam) {
        steam = g
        far = d
      }
    }
    S.bed(BED.HISS, steam, 900 + 4600 * Math.exp(-far / 26))
    // 進水：漏得越多越大聲；船越深水壓越大、噴得越急。補好了在抽水的時候換成抽水機
    const leak = w.faults.has(FAULT.BREACH) ? w.faults.leak : 0
    const press = Math.min(1, Math.max(0, (depth - PRESS_D0) / (PRESS_D1 - PRESS_D0)))
    S.leak(leak > 0 ? 0.35 + 0.65 * leak * (w.faults.low ? 0.5 : 1) : 0, press, w.flood)
    S.bed(BED.PUMP, leak === 0 && w.flood > 0 && w.flood < this.flood ? 1 : 0)
  }

  private events(w: World): void {
    const S = this.sound
    const F = w.faults
    const lv = w.level!
    this.from = this.now
    this.now = w.t
    // 撞擊：扣了損傷的照扣多少，沒扣的（輕輕擦到）小小一聲
    if (w.dentT > this.dentT) {
      this.dentT = w.dentT
      if (w.t - this.hitT > HIT_GAP) {
        this.hitT = w.t
        S.thump(0.3 + (0.7 * w.dentHit) / HIT_FULL)
      }
    } else if (w.knock > TOUCH_V && w.t - this.hitT > HIT_GAP) {
      this.hitT = w.t
      S.thump(Math.min(0.28, 0.08 * w.knock))
    }
    if (w.bellyT > this.bellyT) {
      this.bellyT = w.bellyT
      if (w.t - this.groanT > GROAN_GAP) {
        this.groanT = w.t
        S.groan(w.bellyHit / HIT_FULL)
      }
    }
    if (w.zapT > this.zapT) {
      this.zapT = w.zapT
      S.zap(false)
    }
    // 壞了：每一種不一樣的聲音（當機、斷電聽起來都是「沒電」，破洞是裂開，冰是喀啦聲）
    const was = this.sev
    if (F.has(FAULT.BREACH) && was[FAULT.BREACH] === 0) S.crack(F.low)
    if (F.has(FAULT.SHOCK) && was[FAULT.SHOCK] === 0) S.zap(true)
    if (F.has(FAULT.FREEZE) && was[FAULT.FREEZE] === 0) S.ice(false)
    if (F.has(FAULT.JAM) && was[FAULT.JAM] === 0) S.clank(1)
    if (F.has(FAULT.PROP) && was[FAULT.PROP] === 0) S.clank(3)
    if (F.has(FAULT.TANGLE) && was[FAULT.TANGLE] === 0) S.clank(2)
    if (F.has(FAULT.POWER) && was[FAULT.POWER] === 0) S.glitch()
    if (w.blackout && !this.blackout) S.powerDown()
    if (w.off && !this.off) S.overheat()
    // 電回來了：點火、重新啟動、過載以後開機
    const back = (this.blackout && !w.blackout) || (this.off && !w.off) || (was[FAULT.SHOCK] > 0 && !F.has(FAULT.SHOCK))
    if (back) S.powerUp()
    // 修對、修錯、整個修好（電回來的那一聲就是修好了，不用再響一次）
    if (F.repaired > this.repaired) {
      this.fbT = Math.max(this.fbT, F.fbT)
      if (was[FAULT.FREEZE] > 0 && !F.has(FAULT.FREEZE)) S.ice(true)
      if (!back) S.fixed()
    } else if (F.fbT > this.fbT) {
      this.fbT = F.fbT
      if (!F.fbOk) {
        S.bad()
        if (F.bolts < this.bolts) S.unlatch()
      } else if (F.bolts > this.bolts) S.latch(F.bolts >= WHEEL_N)
      else S.good()
    }
    this.bolts = F.bolts
    if (lv.salvage.gotT > this.gotT) {
      this.gotT = lv.salvage.gotT
      S.pick()
    }
    if (lv.salvage.usedT > this.usedT) {
      this.usedT = lv.salvage.usedT
      S.plate()
    }
    if (lv.markT > this.markT) {
      this.markT = lv.markT
      S.mark()
    }
    if (lv.yiwen) this.alien(w, lv.yiwen)
    if (lv.lord) this.lord(w, lv.lord)
    for (const e of lv.eyes) if (e.grip > GRIP.NONE) this.maul(e)
    // 終點：基地應答、閘門開關、鎖上
    if (lv.done && !this.done) S.mark()
    this.done = lv.done
    if (lv.gateDir !== this.gateDir) {
      if (lv.gateDir !== 0) S.gate(lv.gateDir > 0)
      else S.slam(lv.gate < 0.5, lv.berthed)
      this.gateDir = lv.gateDir
    }
  }

  /** 井主：越瘋心跳越快越大聲；盯上船、撲過來、撲空、抓到、被打跑；拖進夢裡、按對按錯、拍碎、送船（大多先借用別人的聲音，之後重做音效的時候再換） */
  private lord(w: World, L: Lord): void {
    const S = this.sound
    const was = this.lordS
    if (L.state !== was) {
      this.lordS = L.state
      if (L.state === LORD.STALK && was === LORD.AWAY) S.distant()
      else if (L.state === LORD.DREAM || L.state === LORD.GRAB) S.seize()
      else if (L.state === LORD.CARRY || (was === LORD.DREAM && L.state !== LORD.CRUSH && L.state !== LORD.CURSE)) S.heed()
    }
    // 解夢的結束接著畫面走。解開：先吸緊，衝過瞳孔的時候剛好炸開；沒解開：四條觸手一起掄下來（揮過來、砸中），船當場碎掉
    if (this.fresh(L.fullT)) S.fling()
    if (L.state === LORD.CRUSH && this.fresh(L.since + SMASH - SLAM_LEAD)) S.lash()
    if (this.fresh(L.crushT)) S.smash()
    // 夢沒有醒：假的地形燒起來、燒穿了。還在井裡的時候只有遠遠的一陣（會待很久，一直響很煩）
    const C = L.curse
    if (C.on && this.fresh(C.since) && (C.fake || !C.mild)) S.flare(C.fake, C.mild && C.n > 0 ? 0.3 : 1)
    // 項鍊缺的眼睛：從千眼的窩裡拿走、裝回墜子
    if (L.gem) {
      if (this.fresh(L.gem.takeT)) S.pluck()
      if (this.fresh(L.gem.cryT)) S.whine()
      if (this.fresh(L.gem.backT)) S.mend()
    }
    // 千眼的媽媽趕走牠（core/level/feud.ts）：炸開、圍著咬、項鍊斷掉、牠逃走、一顆一顆吸進去。媽媽的尖叫、最後那一聲吼在 sonar-scene.ts
    if (L.foe) {
      if (this.fresh(L.feudT + FEUD.FLY - 0.5)) S.fling()
      for (let k = 0; k < 3; k++) if (this.fresh(L.feudT + FEUD.RING + 0.45 + 0.85 * k)) S.lash()
      if (this.fresh(L.dropT)) S.beads()
      if (this.fresh(L.dropT + 0.4)) S.distant()
      for (let k = 0; k < 4; k++) if (this.fresh(L.feudT + FEUD.GULP + 0.55 + 0.38 * k)) S.pluck()
    }
    const near = Math.hypot(L.x - w.sub.x, L.y - w.sub.y)
    if (this.fresh(L.aimT)) S.stir(near)
    if (this.fresh(L.shootT)) S.lash()
    if (this.fresh(L.missT)) S.distant()
    // 被打跑：仰頭大叫、觸手一划（都是原本就有的聲音）
    if (this.fresh(L.beatT + FLEE.HOWL)) S.cry(near)
    if (this.fresh(L.beatT + FLEE.DASH)) S.lash()
    if (this.fresh(L.okT)) S.good()
    if (this.fresh(L.wrongT)) S.bad()
    // 跟畫面四周的暗角同一下（ui/lord-mark.ts 的 MadView）
    if (L.beats !== this.lordBeat) {
      this.lordBeat = L.beats
      if (L.san > 0) S.beat(0.3 + 0.7 * L.pulse)
    }
  }

  /**
   * 千眼處決船（core/level/maul.ts）：炸開、圍著咬，跟圍攻井主同樣的聲音。咬穿的那一下、牠的尖叫在 sonar-scene.ts，
   * 船殼裂開、斷電、小孩叫跟平常一樣
   */
  private maul(e: Eyes): void {
    const S = this.sound
    if (this.fresh(e.since + (FEUD.FLY - 0.5) / RATE)) S.fling()
    for (let k = 0; k < 3; k++) if (this.fresh(e.since + (FEUD.RING + 0.45 + 0.85 * k) / RATE)) S.lash()
  }

  /**
   * 怪物的事是不是這一格發生的。按鍵是在兩格之間進來的，記的時間跟上一格最後一刻一模一樣，所以從上一格那一刻算起
   * （以前要比它晚才算，按對、按錯從來沒響過）；剛好是現在這一刻的留到下一格，才不會響兩次
   */
  private fresh(t: number): boolean {
    return t >= this.from && t < this.now
  }

  /** 異文：等人的時候叫、遺物、甩船、蓄力和開砲 */
  private alien(w: World, Y: Yiwen): void {
    const S = this.sound
    if (Y.calls !== this.calls) {
      this.calls = Y.calls
      S.hum(Y.callLen, Math.hypot(Y.home.x - w.sub.x, Y.home.y - w.sub.y))
    }
    if (Y.pickT > this.relicT) {
      this.relicT = Y.pickT
      S.relic()
    }
    if (Y.giveT > this.giveT) {
      this.giveT = Y.giveT
      S.give(Y.given)
    }
    if (Y.tossed !== this.tossed) {
      this.tossed = Y.tossed
      this.dragT = w.t
      S.fling()
    } else if (Y.slow > DRAG_K && w.t - this.dragT > DRAG_GAP) {
      this.dragT = w.t
      S.seize()
    }
    // 抓住千眼、捏爆：跟抓船、甩船同一個聲音（先吸緊、半秒後炸開，剛好是捏到底、爆掉）；出力的時候跟開砲蓄力同一個嗡聲
    if (Y.gripT > this.gripT) {
      this.gripT = Y.gripT
      S.seize()
    }
    if (Y.crushT > this.crushT) {
      this.crushT = Y.crushT
      S.fling()
    }
    this.hold(Math.max(Y.state === YW.CHARGE ? Y.charge : 0, !Y.talk && Y.strain > 0.03 ? Y.strain : 0))
    if (Y.fireT > this.fireT) {
      this.fireT = Y.fireT
      S.beam()
    }
  }
}
