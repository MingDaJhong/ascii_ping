/**
 * 故障與緊急搶修（core/fault.ts、World）：每一種都修得好、修法要真的照規則按、惡化、公平（同時最多兩種、修好隔一陣子才會再來）、
 * 冰封、撞擊的嚴重程度分佈、海流扳舵、被大火山噴穿（直接進水斷電，只剩修洞）、被怪物打壞（焊完還要轉緊水密門的手輪）、
 * 撞岩壁的損傷（不會消退、滿了破洞）、破洞三處（焊點、進度）、進水往下沉、兩成半斷電沉到底以後一樣修得好（點火碼、發動）、
 * 船底跟船殼分開（熱泉、火山從下面噴的扣船底，滿了裂開三條縫，比船殼的好修、進水慢）、
 * 一次只修一種、帶電的礦石充電壓（滿了過載斷電、輸入開機碼、開機以後聲納重新啟動；剛好破洞斷電的話跟點火合併）。
 */
import { describe, expect, it } from 'vitest'
import {
  BOOT_H, BOOT_LOCK, BOOT_N, BOOT_ROUNDS, BOOT_W, breachSev, CRACK_PASS, DONE_SHOW, FAULT, Faults, FLOOD_T, HOLE_PASS, IGN_T, impactFault, JAM_WORSEN, KEY_ORDER, LOW_LEAK,
  MAUL_ROUNDS, MAX_ACTIVE, NEED_ICE, NEED_TANGLE, POWER_T, QTE_T, NEED_PROP, PROP_K, REARM, SEQ_KEYS, SEQ_N, SPIN_OVER, SPIN_T, SPIN_W, SPOT_LEAK, SPOTS, TANGLE_WORSEN,
  WELD_EARLY, WELD_LATE, WELD_MAX, WELD_MIN, WELD_SURGE, WELD_T, WELD_W, WHEEL_N, WHEEL_SLIDE, WHEEL_V, WHEEL_W, type FaultKey,
} from '../src/core/fault'
import { hazardAt, newHaz, newVolcNow, volcNow } from '../src/core/level/env'
import { BITES } from '../src/core/level/eyes'
import { RouteBot } from '../src/core/level/level'
import { PLATE_LEFT } from '../src/core/level/loot'
import { planLevel, SUPER, type LevelPlan, type Volcano, type Zone } from '../src/core/level/plan'
import { TMAT } from '../src/core/terrain'
import {
  BITE_DENT, DENT_V, DRAIN, FLOOD_OFF, HULL_COLD, PATCH_LEFT, SCALD, SCALD_TICK, SONAR_REBOOT, VOLT_DECAY, VOLT_GRACE, VOLT_HIT, VOLT_HOLD, VOLT_KEEP, VOLT_NOMAP, VOLT_NOPING, World, WRECK_JET,
} from '../src/core/world'

const step = (F: Faults, t0: number, s: number, throttle = 0): number => {
  let t = t0
  for (; t < t0 + s - 1e-9; t += 1 / 30) F.step(1 / 30, t, throttle)
  return t
}

/** 等游標掃到亮的那一格再按空白鍵（最多等 3 趟）；回傳按的時間 */
const hitQte = (F: Faults, t0: number): number => {
  let t = t0
  while (!F.qteIn(t) && t < t0 + 3 * QTE_T * 2) {
    F.step(1 / 60, t, 0)
    t += 1 / 60
  }
  expect(F.press('space', t)).toBe(true)
  return t
}

/** 破洞：鍵盤一共要焊幾道（洞 HOLE_PASS、兩條裂縫各 CRACK_PASS） */
const passAll = (sev: number): number => HOLE_PASS[sev] + (SPOTS - 1) * CRACK_PASS

/** 點火碼照順序按完（方向鍵），再按住空白鍵、轉速到綠色那一段的時候放開（World 一步一步走） */
const ignite = (w: World): void => {
  const F = w.faults
  const end = w.t + 20
  while (F.ignBoot && w.t < end) {
    w.press(SEQ_KEYS[F.bootNext])
    w.step(0.15)
  }
  expect(F.spinFor).toBe(FAULT.BREACH)
  w.press('space')
  while (!F.spinIn(w.t) && w.t < end) w.step(1 / 60)
  w.release('space')
}

describe('故障：修法', () => {
  it('纏住：↑ ↓ 連按甩掉（交替比較快）；纏著還全速硬推會變嚴重', () => {
    const F = new Faults(2)
    F.start(FAULT.TANGLE, 1, 0)
    expect(F.thrustK).toBeLessThan(0.6)
    let n = 0
    while (F.has(FAULT.TANGLE) && n < 50) F.press(n++ % 2 ? 'up' : 'down', 0.1)
    expect(n).toBe(NEED_TANGLE[1])
    // 同一個鍵連按：要兩倍
    F.start(FAULT.TANGLE, 1, REARM + 1)
    n = 0
    while (F.has(FAULT.TANGLE) && n < 50) {
      F.press('up', REARM + 1.1)
      n++
    }
    expect(n).toBe(2 * NEED_TANGLE[1])
    // 硬推
    F.start(FAULT.TANGLE, 1, 2 * REARM + 2)
    step(F, 2 * REARM + 2, TANGLE_WORSEN + 0.5, 1)
    expect(F.sev[FAULT.TANGLE]).toBe(2)
    expect(F.thrustK).toBeLessThan(0.35)
  })

  it('舵卡死：照順序按就修好；按錯從頭來；拖太久變嚴重、順序變長', () => {
    const F = new Faults(3)
    F.start(FAULT.JAM, 1, 0)
    expect(F.seqN).toBe(SEQ_N[1])
    expect(Math.abs(F.jamY)).toBeGreaterThan(0.3)
    // 按對兩個，再按錯一個：從頭來
    F.press(SEQ_KEYS[F.seq[0]], 0.1)
    F.press(SEQ_KEYS[F.seq[1]], 0.2)
    expect(F.seqK).toBe(2)
    const wrong = SEQ_KEYS.find((k) => k !== SEQ_KEYS[F.seq[2]])!
    F.press(wrong, 0.3)
    expect(F.seqK).toBe(0)
    // 拖太久：變嚴重
    step(F, 0.3, JAM_WORSEN + 0.2)
    expect(F.sev[FAULT.JAM]).toBe(2)
    expect(F.seqN).toBe(SEQ_N[2])
    for (let i = 0; i < F.seqN && F.has(FAULT.JAM); ) F.press(SEQ_KEYS[F.seq[i++]], 20)
    expect(F.has(FAULT.JAM)).toBe(false)
    expect(F.jamY).toBe(0)
  })

  it('過載斷電：兩組開機碼，每組是橫 3 直 2 的點上一筆畫五步（不出格子、不走回頭）；按錯這一組重來、一下子不能按；兩組都對才開機', () => {
    const dx = [-1, 1, 0, 0]
    const dy = [0, 0, -1, 1]
    for (let seed = 1; seed <= 30; seed++) {
      const F = new Faults(seed)
      F.start(FAULT.SHOCK, 2, 0)
      for (let r = 0; r < BOOT_ROUNDS; r++) {
        let x = F.bootAt[r] % BOOT_W
        let y = Math.floor(F.bootAt[r] / BOOT_W)
        let last = -1
        for (let i = 0; i < BOOT_N; i++) {
          const d = F.boot[r * BOOT_N + i]
          expect(d ^ 1).not.toBe(last)
          x += dx[d]
          y += dy[d]
          expect(x >= 0 && y >= 0 && x < BOOT_W && y < BOOT_H).toBe(true)
          last = d
        }
      }
    }
    const F = new Faults(3)
    F.start(FAULT.SHOCK, 2, 0)
    const right = (): FaultKey => SEQ_KEYS[F.bootNext]
    const wrong = (): FaultKey => SEQ_KEYS.find((k) => k !== right())!
    // 按對兩個再按錯：這一組從頭來，BOOT_LOCK 秒內按什麼都不算；空白鍵不是開機碼
    let t = 0.1
    F.press(right(), t)
    F.press(right(), (t += 0.1))
    expect(F.bootK).toBe(2)
    F.press(wrong(), (t += 0.1))
    expect([F.bootR, F.bootK]).toEqual([0, 0])
    F.press(right(), t + BOOT_LOCK * 0.5)
    expect(F.bootK).toBe(0)
    t += BOOT_LOCK + 0.05
    expect(F.press('space', t)).toBe(false)
    // 第一組按完換第二組；第二組按錯只重來第二組
    for (let i = 0; i < BOOT_N; i++) F.press(right(), (t += 0.1))
    expect([F.bootR, F.bootK]).toEqual([1, 0])
    F.press(right(), (t += 0.1))
    F.press(wrong(), (t += 0.1))
    expect([F.bootR, F.bootK]).toEqual([1, 0])
    t += BOOT_LOCK + 0.05
    for (let i = 0; i < BOOT_N - 1; i++) F.press(right(), (t += 0.1))
    expect(F.has(FAULT.SHOCK)).toBe(true)
    expect(F.prog[FAULT.SHOCK]).toBeCloseTo((BOOT_ROUNDS * BOOT_N - 1) / (BOOT_ROUNDS * BOOT_N), 6)
    F.press(right(), (t += 0.1))
    expect(F.has(FAULT.SHOCK)).toBe(false)
    expect(F.bootNext).toBe(-1)
  })

  it('冰封：空白鍵抓時機（游標在亮的那一格才算，按錯冰結回去一點、一下子不能按）', () => {
    const F = new Faults(4)
    F.start(FAULT.FREEZE, 2, 0)
    expect(F.thrustK).toBe(0)
    // 不在亮的那一格裡按：算錯
    let t = 0
    while (F.qteIn(t) || Math.abs(F.qtePos(t) - F.qteAt) < F.qteW) t += 0.01
    expect(F.press('space', t)).toBe(true)
    expect(F.fbOk).toBe(false)
    expect(F.prog[FAULT.FREEZE]).toBe(0)
    // 剛按錯：游標到了也不算
    expect(F.qteIn(t + 0.1)).toBe(false)
    t += 0.5
    for (let k = 0; k < NEED_ICE[2]; k++) t = hitQte(F, t + 0.05)
    expect(F.has(FAULT.FREEZE)).toBe(false)
  })

  it('系統當機：過幾秒自己恢復；抓時機重新開機比較快', () => {
    const F = new Faults(5)
    F.start(FAULT.POWER, 3, 0)
    step(F, 0, POWER_T[3] - 0.5)
    expect(F.has(FAULT.POWER)).toBe(true)
    step(F, POWER_T[3] - 0.5, 1)
    expect(F.has(FAULT.POWER)).toBe(false)
    // 抓時機
    F.start(FAULT.POWER, 3, 100)
    let t = 100
    for (let k = 0; k < 3 && F.has(FAULT.POWER); k++) t = hitQte(F, t + 0.05)
    expect(t - 100).toBeLessThan(POWER_T[3])
    // 沒有要抓時機的故障：空白鍵沒用掉（照常發聲納）
    const G = new Faults(6)
    expect(G.press('space', 0)).toBe(false)
  })

  it('破洞：游標經過焊點的時候按空白鍵焊上（一直記著，不用同一趟），每個都焊上焊好一道；按錯只進水、焊上的不掉（比冰封先修：一直在進水）', () => {
    const F = new Faults(8)
    F.start(FAULT.FREEZE, 1, 0)
    F.start(FAULT.BREACH, 3, 0)
    expect(F.focus).toBe(FAULT.BREACH)
    expect(F.qteFor).toBe(FAULT.BREACH)
    // 游標比冰封快、焊點比冰封的亮格窄、一道 WELD_MIN～WELD_MAX 個
    expect(F.qteT).toBeCloseTo(WELD_T[3], 6)
    expect(WELD_T[3]).toBeLessThan(QTE_T)
    expect(F.qteW).toBeCloseTo(WELD_W[3], 6)
    expect(F.weldN).toBeGreaterThanOrEqual(WELD_MIN)
    expect(F.weldN).toBeLessThanOrEqual(WELD_MAX)
    const all = passAll(3)
    expect(F.passAll).toBe(all)
    // 下面的判定把焊點固定成 3 個、在 0.25、0.5、0.75（游標在第偶數趟往右：t = (趟 + 位置) × T）
    const T = F.qteT
    const hw = F.qteW / 2
    const put = (): void => {
      F.weldN = 3
      F.weldAt[0] = 0.25
      F.weldAt[1] = 0.5
      F.weldAt[2] = 0.75
    }
    put()
    // 第一趟只焊上第一個：還不算一道；游標折返、再掃回來，焊上的還在
    F.press('space', 0.25 * T)
    expect(F.weldHit).toBe(0b1)
    expect(F.fbOk).toBe(true)
    expect(F.prog[FAULT.BREACH]).toBe(0)
    F.qteIn(1.5 * T)
    expect(F.weldHit).toBe(0b1)
    // 晚按：游標已經離開焊點（畫面上不亮了），但 WELD_LATE 秒內按都算（畫面晚一兩格、手指要反應）
    const late = (2 + 0.5 + hw) * T + WELD_LATE * 0.75
    expect(F.qteIn(late)).toBe(false)
    F.press('space', late)
    expect(F.weldHit).toBe(0b11)
    // 早一點點按（WELD_EARLY 秒內）也算：最後一個焊上，焊好一道（進度每一道一樣長），換下一道的焊點
    F.press('space', (2 + 0.75 - hw) * T - WELD_EARLY * 0.6)
    expect(F.passK).toBe(1)
    expect(F.prog[FAULT.BREACH]).toBeCloseTo(1 / all, 6)
    expect(F.weldHit).toBe(0)
    expect(F.prog[FAULT.FREEZE]).toBe(0)
    // 洞焊好一道，進水少一點（洞佔 SPOT_LEAK[0]）
    expect(F.leak).toBeCloseTo(1 - SPOT_LEAK[0] / HOLE_PASS[3], 6)
    // 按錯（沒有焊點的地方）：燒穿——水一下子衝進來一點、一下子不能再按；焊上的、焊好的都不掉
    put()
    F.press('space', (4 + 0.25) * T)
    expect(F.weldHit).toBe(0b1)
    let t = (4 + 0.95) * T
    const surge0 = F.surge
    F.press('space', t)
    expect(F.fbOk).toBe(false)
    expect(F.weldHit).toBe(0b1)
    expect(F.prog[FAULT.BREACH]).toBeCloseTo(1 / all, 6)
    expect(F.surge).toBeCloseTo(surge0 + WELD_SURGE, 6)
    expect(F.press('space', t + 0.1)).toBe(true)
    expect(F.weldHit).toBe(0b1)
    // 按在焊好的那一點上（綠的）：沒事，不算燒穿
    const lock = F.qteLock
    F.press('space', (6 + 0.25) * T)
    expect(F.weldHit).toBe(0b1)
    expect(F.surge).toBeCloseTo(surge0 + WELD_SURGE, 6)
    expect(F.qteLock).toBe(lock)
    // 水已經進滿了（斷電、沉到底）：按錯不再多進水
    F.full = true
    t = (6 + 0.95) * T
    F.press('space', t)
    expect(F.fbOk).toBe(false)
    expect(F.surge).toBeCloseTo(surge0 + WELD_SURGE, 6)
    F.full = false
    // 觸控來回刷燒穿（touch-repair.ts）：一樣只進水，焊好的道數、鍵盤焊上的焊點都不掉
    t += 1
    F.burn(t)
    expect(F.surge).toBeCloseTo(surge0 + 2 * WELD_SURGE, 6)
    expect(F.prog[FAULT.BREACH]).toBeCloseTo(1 / all, 6)
    expect(F.weldHit).toBe(0b1)
    // 一直抓準按：三處都補好（沒斷電不用點火），補好了才換冰封
    t += 0.5
    for (let k = 0; k < 300 && F.has(FAULT.BREACH); k++) t = hitQte(F, t + 0.05)
    expect(F.has(FAULT.BREACH)).toBe(false)
    expect(F.igniting).toBe(false)
    expect(F.focus).toBe(FAULT.FREEZE)
    expect(F.qteFor).toBe(FAULT.FREEZE)
  })

  it('破洞要補三處（洞最先：進水最多）；鍵盤洞焊 HOLE_PASS 道、裂縫各 CRACK_PASS 道，最少 5 道；每一道 2～4 個焊點（每一輪 2、3、4 各一次）；進度每一道一樣長', () => {
    expect(SPOT_LEAK.length).toBe(SPOTS)
    expect(SPOT_LEAK.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9)
    for (let i = 1; i < SPOTS; i++) expect(SPOT_LEAK[0]).toBeGreaterThan(SPOT_LEAK[i])
    for (let s = 1; s <= 3; s++) expect(passAll(s)).toBeGreaterThanOrEqual(5)
    const R = WELD_MAX - WELD_MIN + 1
    const round = Array.from({ length: R }, (_, i) => WELD_MIN + i)
    for (let seed = 1; seed <= 12; seed++) {
      const sev = 1 + (seed % 3)
      const F = new Faults(seed)
      F.start(FAULT.BREACH, sev, 0)
      const all = passAll(sev)
      expect(F.passAll).toBe(all)
      // 三處在船身中段切成的三段裡（不疊在一起）；洞在舷窗那一排，裂縫在它的上面或下面
      const third = 20 / SPOTS
      const bins = new Set<number>()
      for (let i = 0; i < SPOTS; i++) bins.add(Math.floor((F.spotU[i] + 11) / third))
      expect(bins.size, `種子 ${seed}`).toBe(SPOTS)
      expect(Math.abs(F.spotV[0])).toBeLessThan(1.5)
      for (let i = 1; i < SPOTS; i++) expect(Math.abs(F.spotV[i])).toBeGreaterThan(1.25)
      expect(F.leak).toBeCloseTo(1, 9)
      const ns = [F.weldN]
      const progs: number[] = []
      let leak = F.leak
      let done = 0
      let t = 0.1
      while (F.has(FAULT.BREACH) && t < 300) {
        // 焊點不擠在一起（最少隔一個焊點寬）、不在最邊邊
        for (let i = 0; i < F.weldN; i++) {
          expect(F.weldAt[i]).toBeGreaterThan(0.1)
          expect(F.weldAt[i]).toBeLessThan(0.9)
          if (i > 0) expect(F.weldAt[i] - F.weldAt[i - 1]).toBeGreaterThanOrEqual(WELD_W[sev] - 1e-9)
        }
        t = hitQte(F, t + 0.05)
        if (F.passDone === done) continue
        done = F.passDone
        progs.push(F.prog[FAULT.BREACH])
        // 洞補完了才換裂縫；每焊好一道進水少一點
        expect(F.spotK).toBe(done < HOLE_PASS[sev] ? 0 : 1 + Math.floor((done - HOLE_PASS[sev]) / CRACK_PASS))
        expect(F.leak).toBeLessThan(leak)
        leak = F.leak
        if (F.has(FAULT.BREACH)) ns.push(F.weldN)
      }
      expect(F.has(FAULT.BREACH), `種子 ${seed}`).toBe(false)
      // 進度每一道一樣長（最後一道焊完就修好、歸零）
      expect(progs.length).toBe(all)
      for (let j = 0; j < all - 1; j++) expect(progs[j]).toBeCloseTo((j + 1) / all, 9)
      // 焊點的個數：每一輪 2、3、4 各一次（順序照雜湊），不會連著兩道一樣多
      expect(ns.length).toBe(all)
      for (let i = 1; i < ns.length; i++) expect(ns[i], `種子 ${seed}`).not.toBe(ns[i - 1])
      for (let r = 0; r + R <= ns.length; r += R) expect([...ns.slice(r, r + R)].sort()).toEqual(round)
    }
  })

  it('船底裂開比船殼破洞好修：只有三條裂縫、沒有大洞，一條焊一道、焊點 2、3、4 個；多嚴重游標都照輕微的；進水也慢很多（使用者要的）', () => {
    for (const sev of [1, 2, 3]) {
      const F = new Faults(7)
      step(F, 0, 0.1)
      expect(F.start(FAULT.BREACH, sev, 0.1, true)).toBe(true)
      expect(F.low).toBe(true)
      // 三條都貼著船身的下緣，從船尾排到船頭
      for (let i = 0; i < SPOTS; i++) {
        expect(F.spotV[i]).toBeLessThan(-1.8)
        if (i > 0) expect(F.spotU[i]).toBeGreaterThan(F.spotU[i - 1])
      }
      // 就算都不修，斷電也比同樣嚴重的船殼破洞晚兩倍以上
      expect(F.leak).toBeCloseTo(LOW_LEAK, 9)
      expect(LOW_LEAK).toBeLessThan(0.5)
      const ns: number[] = []
      let t = 1
      for (let i = 0; i < SPOTS; i++) {
        expect(F.spotK).toBe(i)
        expect(F.onHole).toBe(false)
        expect(F.leak).toBeCloseTo((LOW_LEAK * (SPOTS - i)) / SPOTS, 9)
        expect(F.prog[FAULT.BREACH]).toBeCloseTo(i / SPOTS, 9)
        expect(F.qteT).toBe(WELD_T[1])
        expect(F.qteW).toBe(WELD_W[1])
        ns.push(F.weldN)
        for (let k = F.weldN; k > 0; k--) t = hitQte(F, t + 0.05)
      }
      expect(ns).toEqual([2, 3, 4])
      expect(F.has(FAULT.BREACH)).toBe(false)
      // 下一次是船殼的話，一樣有大洞
      step(F, t, REARM + 1)
      expect(F.start(FAULT.BREACH, sev, t + REARM + 1)).toBe(true)
      expect(F.low).toBe(false)
      expect(F.onHole).toBe(true)
      expect(F.leak).toBeCloseTo(1, 9)
    }
    // 觸控一條一次補好
    const F = new Faults(7)
    F.start(FAULT.BREACH, 2, 0, true)
    for (let i = 0; i < SPOTS; i++) F.hit(FAULT.BREACH, 1 + i)
    expect(F.has(FAULT.BREACH)).toBe(false)
  })

  it('斷電了才補好要點火：先兩組點火碼（跟開機碼同一套），再按住發動、轉速到綠色放開；點火碼沒輸完空白鍵沒用（不會燒穿）；焊完那一下演 DONE_SHOW 秒', () => {
    const F = new Faults(5)
    F.start(FAULT.BREACH, 2, 0)
    F.dark = true
    let t = 0.1
    for (let i = 0; i < SPOTS; i++) F.hit(FAULT.BREACH, (t += 0.1))
    expect(F.has(FAULT.BREACH)).toBe(true)
    expect(F.igniting).toBe(true)
    expect(F.ignBoot).toBe(true)
    expect(F.prog[FAULT.BREACH]).toBe(1)
    expect(F.leak).toBe(0)
    expect(F.justWelded(t)).toBe(true)
    expect(F.justWelded(t + DONE_SHOW + 0.01)).toBe(false)
    // 點火碼：方向鍵輸入（抓時機、試轉都還沒輪到）
    expect(F.bootFor).toBe(FAULT.BREACH)
    expect(F.bootNext).toBeGreaterThanOrEqual(0)
    expect(F.qteFor).toBe(-1)
    expect(F.spinFor).toBe(-1)
    // 空白鍵沒用：不燒穿、不進水；觸控來回刷也不燒穿；再補一次也沒事
    const s0 = F.surge
    expect(F.press('space', (t += 0.1))).toBe(true)
    F.burn((t += 0.1))
    F.hit(FAULT.BREACH, (t += 0.1))
    expect(F.surge).toBe(s0)
    expect(F.igniting).toBe(true)
    // 按錯這一組重來、一下子不能按
    const right = (): FaultKey => SEQ_KEYS[F.bootNext]
    const wrong = (): FaultKey => SEQ_KEYS.find((k) => k !== right())!
    F.press(right(), (t += 0.1))
    expect(F.bootK).toBe(1)
    F.press(wrong(), (t += 0.1))
    expect([F.bootR, F.bootK]).toEqual([0, 0])
    t += BOOT_LOCK + 0.05
    for (let i = 0; i < BOOT_ROUNDS * BOOT_N; i++) F.press(right(), (t += 0.1))
    expect(F.ignBoot).toBe(false)
    expect(F.bootFor).toBe(-1)
    expect(F.spinFor).toBe(FAULT.BREACH)
    expect(F.has(FAULT.BREACH)).toBe(true)
    // 太早放開：嗆到（不退，再試一次）
    t += 0.1
    expect(F.press('space', t)).toBe(true)
    expect(F.spinning).toBe(true)
    F.release('space', (t += 0.05))
    expect(F.fbOk).toBe(false)
    expect(F.has(FAULT.BREACH)).toBe(true)
    // 轉速到綠色那一段放開：點著了，修好
    t += 1
    F.press('space', t)
    F.release('space', t + F.spinAt * IGN_T)
    expect(F.has(FAULT.BREACH)).toBe(false)
    expect(F.igniting).toBe(false)
  })

  it('一次只修一種（KEY_ORDER 排前面的先）：別種的按鍵不算、空白鍵不搶（照常發聲納）；修好了才換下一種', () => {
    expect(KEY_ORDER.length).toBe(new Set(KEY_ORDER).size)
    expect(KEY_ORDER[0]).toBe(FAULT.BREACH)
    // 舵卡死 + 當機：空白鍵不是給當機的（不抓時機，回傳 false：畫面照常發聲納）
    const G = new Faults(3)
    G.start(FAULT.POWER, 1, 0)
    G.start(FAULT.JAM, 1, 0)
    expect(G.focus).toBe(FAULT.JAM)
    expect(G.qteFor).toBe(-1)
    expect(G.press('space', 0.5)).toBe(false)
    // 舵卡死 + 纏住：↑ ↓ 拿去照順序扳舵，不算甩
    const J = new Faults(4)
    J.start(FAULT.TANGLE, 1, 0)
    J.start(FAULT.JAM, 1, 0)
    expect(J.focus).toBe(FAULT.JAM)
    let t = 0.1
    while (J.has(FAULT.JAM) && t < 10) J.press(SEQ_KEYS[J.seq[J.seqK]], (t += 0.1))
    expect(J.has(FAULT.JAM)).toBe(false)
    expect(J.prog[FAULT.TANGLE]).toBe(0)
    expect(J.focus).toBe(FAULT.TANGLE)
  })

  it('螺旋槳損壞：按住空白鍵試轉，轉速到綠色那一段放開才算；太早、太晚放開、按著超轉都算失敗；不是玩家放開的不算', () => {
    const F = new Faults(9)
    F.start(FAULT.PROP, 3, 0)
    // 空白鍵輪到螺旋槳，但不是游標那一種
    expect(F.spaceFor).toBe(FAULT.PROP)
    expect(F.qteFor).toBe(-1)
    expect(F.spinW).toBeCloseTo(SPIN_W[3], 6)
    // 綠色那一段不會太低（要按住一陣子）、也不貼著最快
    expect(F.spinAt).toBeGreaterThan(0.4)
    expect(F.spinAt + F.spinW / 2).toBeLessThan(1)
    let t = 0.5
    /** 按住，等 at(t) 成立就放開 */
    const spin = (at: (t: number) => boolean): void => {
      expect(F.press('space', t)).toBe(true)
      expect(F.spinning).toBe(true)
      while (!at(t) && t < 100) {
        F.step(1 / 120, t, 0)
        t += 1 / 120
      }
      if (F.spinning) expect(F.release('space', t)).toBe(true)
      t += 0.5
    }
    // 轉速從 0 一直升：SPIN_T 秒到頂
    expect(F.press('space', t)).toBe(true)
    expect(F.spinOf(t + SPIN_T[3] / 2)).toBeCloseTo(0.5, 6)
    F.spinStop()
    // 不是玩家放開的（選單打開、手指被取消）：不算失敗
    expect(F.spinning).toBe(false)
    expect(F.fbT).toBe(-Infinity)
    t += 0.1
    // 抓準：校正一次
    spin((u) => F.spinIn(u))
    expect(F.fbOk).toBe(true)
    expect(F.prog[FAULT.PROP]).toBeCloseTo(1 / NEED_PROP[3], 6)
    // 太早放開：退半次
    spin((u) => F.spinOf(u) > 0.1)
    expect(F.fbOk).toBe(false)
    expect(F.prog[FAULT.PROP]).toBeCloseTo(0.5 / NEED_PROP[3], 6)
    // 按著不放：超轉（自己算失敗、自己停下來）
    spin(() => !F.spinning)
    expect(F.fbOk).toBe(false)
    expect(F.prog[FAULT.PROP]).toBe(0)
    expect(t).toBeGreaterThan(SPIN_T[3] * (1 + SPIN_OVER))
    // 沒在試轉的時候放開：沒用掉
    expect(F.release('space', t)).toBe(false)
    // 每一次都抓準：NEED_PROP 次修好
    for (let k = 0; k < NEED_PROP[3]; k++) spin((u) => F.spinIn(u))
    expect(F.has(FAULT.PROP)).toBe(false)
  })

  it('破洞多嚴重：撞得越猛越嚴重；大部分輕微，全速正面撞上去常常危急', () => {
    const stats = (v: number): number[] => {
      const sev = [0, 0, 0, 0]
      for (let n = 1; n <= 2000; n++) sev[breachSev(n, 11, v)]++
      return sev
    }
    const soft = stats(6)
    const hard = stats(21)
    expect(soft[1]).toBeGreaterThan(soft[2] + soft[3])
    expect(soft[3]).toBeLessThan(200)
    expect(hard[3]).toBeGreaterThan(soft[3] * 4)
    expect(breachSev(5, 3, 10)).toBe(breachSev(5, 3, 10))
  })

  it('公平：同時最多兩種；修好以後同一種隔 REARM 秒才會再來；已經有的話只會變更嚴重', () => {
    const F = new Faults(7)
    expect(F.start(FAULT.POWER, 1, 0)).toBe(true)
    expect(F.start(FAULT.JAM, 1, 0)).toBe(true)
    expect(F.active).toBe(MAX_ACTIVE)
    expect(F.start(FAULT.TANGLE, 3, 0)).toBe(false)
    expect(F.start(FAULT.POWER, 1, 0)).toBe(false)
    expect(F.start(FAULT.POWER, 2, 0)).toBe(true)
    expect(F.sev[FAULT.POWER]).toBe(2)
    for (let i = 0; i < F.seqN && F.has(FAULT.JAM); ) F.press(SEQ_KEYS[F.seq[i++]], 1)
    expect(F.start(FAULT.JAM, 1, 2)).toBe(false)
    expect(F.start(FAULT.JAM, 1, 1 + REARM + 0.1)).toBe(true)
  })

  it('撞擊：越猛越容易出事、越嚴重；大部分輕微，猛的才會危急', () => {
    const stats = (st: number): { any: number; sev: number[] } => {
      const sev = [0, 0, 0, 0]
      let any = 0
      for (let n = 1; n <= 2000; n++) {
        const f = impactFault(n, 11, st)
        if (f < 0) continue
        any++
        sev[Math.floor(f / 10)]++
      }
      return { any, sev }
    }
    const weak = stats(0.4)
    const hard = stats(1.6)
    expect(weak.any).toBeLessThan(hard.any)
    expect(weak.sev[3]).toBe(0)
    expect(weak.sev[1]).toBeGreaterThan(weak.sev[2] * 2)
    expect(hard.sev[3]).toBeGreaterThan(hard.any * 0.1)
    expect(hard.sev[1] + hard.sev[2]).toBeGreaterThan(hard.sev[3])
    // 決定性
    expect(impactFault(5, 3, 1)).toBe(impactFault(5, 3, 1))
  })
})

/** 一片沒有岩石、沒有熱泉的海（只有一個環境區域 o、火山 volcanoes） */
function sea(o: Partial<Zone>, volcanoes: Volcano[] = []): World {
  const p = planLevel(1)
  const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog: 0, smoke: 0, ice: 0, top: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0, seed: 1, ...o }
  // 帶電的礦石區也拿掉：測試換掉了地形的形狀，岩石的種類還是照第 1 關（剛好在帶電礦石區裡的話一碰到牆就跳電）
  const plan: LevelPlan = { ...p, vents: [], volcanoes, floes: [], veils: [], zones: [zone], charges: [] }
  const w = new World(1, 0, plan)
  w.terrain.sdf = () => 100
  w.autoPing = false
  w.teleport(0, 0, 1)
  return w
}

const run = (w: World, s: number, each?: () => void): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) {
    each?.()
    w.step(1 / 30)
  }
}

describe('故障：在世界裡', () => {
  it('很冷的水（冷泉的鹵水）裡待太久整艘冰封：推不動、往上浮；抓時機修好以後冰剩一點，離開冷水慢慢化', () => {
    const w = sea({ cold: 1 })
    let t = 0
    run(w, 30, () => {
      w.input.x = 1
      if (!w.faults.has(FAULT.FREEZE)) t = w.t
    })
    expect(w.faults.has(FAULT.FREEZE)).toBe(true)
    // 結冰要一段時間（不是一進冷水就凍住）
    expect(t).toBeGreaterThan(6)
    expect(w.thrustK).toBe(0)
    expect(w.sub.vy).toBeGreaterThan(0.5)
    // 修：游標到了就按
    let n = 0
    const end = w.t + 20
    while (w.faults.has(FAULT.FREEZE) && w.t < end) {
      if (w.faults.qteIn(w.t) && w.press('space')) n++
      w.step(1 / 30)
    }
    expect(w.faults.has(FAULT.FREEZE)).toBe(false)
    expect(n).toBeLessThanOrEqual(NEED_ICE[3])
    expect(w.hullIce).toBeLessThan(0.5)
    // 修好以後幾秒內不會馬上又凍住
    run(w, 4, () => {
      w.input.x = 1
    })
    expect(w.faults.has(FAULT.FREEZE)).toBe(false)
    // 有點冷的水不會讓船殼結冰（只有很冷的地方）
    const mild = sea({ cold: HULL_COLD * 0.9 })
    run(mild, 40, () => {
      mild.input.x = 1
    })
    expect(mild.hullIce).toBe(0)
  })

  it('螺旋槳纏住（路上已經沒有會纏住的東西，只剩 debugFault）：看得到纏著的東西、推不動；↑ ↓ 連按甩掉', () => {
    const w = sea({})
    w.debugFault('tangle', 2)
    expect(w.faults.sev[FAULT.TANGLE]).toBe(2)
    expect(w.pose().snag).toBeGreaterThan(0)
    expect(w.thrustK).toBeLessThan(0.6)
    let n = 0
    while (w.faults.has(FAULT.TANGLE) && n < 40) {
      w.press(n++ % 2 ? 'up' : 'down')
      w.step(1 / 30)
    }
    expect(w.faults.has(FAULT.TANGLE)).toBe(false)
    expect(w.pose().snag).toBe(0)
  })

  it('系統當機：發不出聲納、燈全暗；空白鍵拿去重新開機，不會發聲納', () => {
    const w = sea({})
    w.debugFault('power')
    expect(w.ping()).toBe(false)
    expect(w.lampOn).toBe(false)
    expect(w.pose().power).toBe(false)
    const c = w.pingCount
    w.action()
    expect(w.pingCount).toBe(c)
  })

  it('海流很強還全速頂著開：舵有機會被扳到卡住（不頂著開不會）', () => {
    const w = sea({ fx: -9 })
    let jams = 0
    run(w, 90, () => {
      w.input.x = 1
      if (w.faults.has(FAULT.JAM)) {
        jams++
        // 修好
        const k: FaultKey = SEQ_KEYS[w.faults.seq[w.faults.seqK]]
        w.press(k)
      }
    })
    expect(jams).toBeGreaterThan(0)
    const calm = sea({ fx: -9 })
    run(calm, 60, () => {
      calm.input.x = 1e-4
    })
    expect(calm.faults.total).toBe(0)
  })
})

/** 一片平的海底（y = floor 以下是岩石）：碰撞照這個算 */
function seabed(floor = -20): World {
  const w = sea({})
  w.terrain.sdf = (_x: number, y: number) => y - floor
  w.terrain.normal = (_x: number, _y: number, o: { x: number; y: number }) => {
    o.x = 0
    o.y = 1
  }
  return w
}

describe('螺旋槳損壞（在世界裡）', () => {
  it('螺旋槳頂著岩壁還在轉：磨幾秒就打壞（慢慢轉不算）；壞了推力剩一點，修好恢復、磨損歸零', () => {
    /** 船尾後面一道牆，很強的海流一直把船往牆上推（比油門推得動的快）：螺旋槳頂著岩壁 */
    const make = (): World => {
      const w = sea({ fx: -14 })
      w.terrain.sdf = (x: number) => x + 17.5
      w.terrain.normal = (_x: number, _y: number, o: { x: number; y: number }) => {
        o.x = 1
        o.y = 0
      }
      w.faults.rearm.fill(0)
      return w
    }
    // 慢慢轉（油門在 PROP_IDLE 以下）：頂著也不會壞
    const slow = make()
    run(slow, 8, () => {
      slow.input.x = 0.15
    })
    expect(slow.faults.has(FAULT.PROP)).toBe(false)
    expect(slow.propWear).toBe(0)
    // 催油門頂著：幾秒就打壞
    const w = make()
    let at = -1
    run(w, 8, () => {
      w.input.x = 0.4
      if (at < 0 && w.faults.has(FAULT.PROP)) at = w.t
    })
    expect(at).toBeGreaterThan(0.5)
    expect(at).toBeLessThan(8)
    const sev = w.faults.sev[FAULT.PROP]
    expect(w.thrustK).toBeCloseTo(PROP_K[sev], 6)
    // 修好：推力恢復
    w.faults.clear()
    expect(w.thrustK).toBe(1)
  })
})

describe('撞岩壁的損傷、破洞、進水', () => {
  it('撞得越猛損傷越多（輕輕碰到、貼著滑不算）；損傷不會自己消退', () => {
    // 慢慢降到海底（碰到了，但是很慢）：不算
    const w = seabed()
    w.teleport(0, -12, 1)
    let touched = 0
    run(w, 8, () => {
      w.input.x = 1e-4
      w.input.y = -0.2
      touched = Math.max(touched, w.bump)
    })
    expect(touched).toBeGreaterThan(0)
    expect(w.dent).toBe(0)
    // 全速往下衝：撞出損傷
    const fast = seabed(-60)
    run(fast, 8, () => {
      fast.input.x = 1e-4
      fast.input.y = -1
    })
    expect(fast.dent).toBeGreaterThan(0.02)
    expect(fast.dent).toBeLessThan(0.5)
    const d = fast.dent
    // 再撞一次更多（越撞越多），停在原地很久也不會退
    run(fast, 4, () => {
      fast.input.y = 1
    })
    run(fast, 6, () => {
      fast.input.y = -1
    })
    expect(fast.dent).toBeGreaterThan(d)
    const d2 = fast.dent
    run(fast, 30)
    expect(fast.dent).toBe(d2)
    // 門檻以下的速度撞上去不算
    expect(DENT_V).toBeGreaterThan(2)
  })

  it('量表滿了破洞：越進水越重、往下沉；水到兩成半斷電（燈、聲納、推力全沒）沉到底；斷電了一樣補得好，補好要點火，點著了才抽水', () => {
    const w = seabed(-60)
    const F = w.faults
    w.dent = 0.995
    const end = w.t + 6
    while (!F.has(FAULT.BREACH) && w.t < end) {
      w.input.x = 1e-4
      w.input.y = -1
      w.step(1 / 30)
    }
    expect(F.has(FAULT.BREACH)).toBe(true)
    const tb = w.t
    expect(w.dent).toBe(1)
    expect(w.pose().hole).toBeGreaterThan(0)
    const sev = F.sev[FAULT.BREACH]
    // 還沒進太多水的時候 ↑ 撐得住，但推力已經變小
    run(w, 1, () => {
      w.input.y = 1
    })
    expect(w.flood).toBeGreaterThan(0)
    expect(w.thrustK).toBeLessThan(1)
    expect(w.sub.vy).toBeGreaterThan(1)
    // 一處都沒補：照 FLOOD_T 進水（有水壓，很快），水到 FLOOD_OFF 就斷電
    while (!w.blackout && w.t < tb + 30) w.step(1 / 30)
    expect(w.blackout).toBe(true)
    expect(w.t - tb).toBeCloseTo(FLOOD_OFF * FLOOD_T[sev], 0)
    expect(w.flood).toBeLessThan(FLOOD_OFF + 0.02)
    expect(w.lampOn).toBe(false)
    expect(w.ping()).toBe(false)
    expect(w.pose().power).toBe(false)
    expect(w.thrustK).toBe(0)
    // 水繼續進到滿，沉到底：停在海底（按 ↑ 也沒用）
    run(w, FLOOD_T[sev] + 30, () => {
      w.input.y = 1
    })
    expect(w.flood).toBe(1)
    expect(w.sub.y).toBeLessThan(-50)
    expect(Math.abs(w.sub.vy)).toBeLessThan(0.5)
    // 斷電了一樣補得好：空白鍵（不會發聲納）；每一道焊 2～4 個點，三處一共 passAll 道
    const pings = w.pingCount
    let n = 0
    const end2 = w.t + 60
    while (!F.igniting && w.t < end2) {
      if (F.qteIn(w.t)) {
        w.action()
        n++
      }
      w.step(1 / 30)
    }
    expect(F.igniting).toBe(true)
    expect(n).toBeGreaterThanOrEqual(WELD_MIN * passAll(sev))
    expect(n).toBeLessThanOrEqual(WELD_MAX * passAll(sev))
    expect(w.pingCount).toBe(pings)
    // 補好了還沒點火：還是斷電、不抽水
    run(w, 1)
    expect(w.blackout).toBe(true)
    expect(w.flood).toBe(1)
    // 點火：點火碼、發動；點著了就有電，抽水機開始抽
    ignite(w)
    run(w, 0.1)
    expect(F.has(FAULT.BREACH)).toBe(false)
    expect(w.blackout).toBe(false)
    expect(w.lampOn).toBe(true)
    expect(w.dent).toBe(PATCH_LEFT)
    expect(w.blackouts).toBe(1)
    const y0 = w.sub.y
    const f0 = w.flood
    run(w, 10, () => {
      w.input.y = 1
    })
    expect(w.flood).toBeCloseTo(f0 - 10 * DRAIN, 2)
    expect(w.sub.y).toBeGreaterThan(y0 + 2)
  })

  it('同時已經有兩種故障：量表停在滿的，一有空檔就破洞', () => {
    const w = seabed(-60)
    w.debugFault('power,jam', 1)
    w.dent = 1
    run(w, 2)
    expect(w.dent).toBe(1)
    expect(w.faults.has(FAULT.BREACH)).toBe(false)
    // 舵修好：空出一個位置
    while (w.faults.has(FAULT.JAM)) w.press(SEQ_KEYS[w.faults.seq[w.faults.seqK]])
    run(w, 0.2)
    expect(w.faults.has(FAULT.BREACH)).toBe(true)
  })
})

describe('船底：熱泉、火山從下面噴的（跟船殼分開算、分開破、分開修，使用者要的）', () => {
  /** 一直停在第 1 關最粗的那個熱泉上面（四周沒有岩石、沒有別的危險） */
  const onVent = (): { w: World; hold: () => void } => {
    const plan = planLevel(1)
    const v = plan.vents.filter((q) => q.dir > 0).reduce((a, b) => (b.w > a.w ? b : a))
    const w = new World(1, 0, { ...plan, vents: [v], volcanoes: [], floes: [], veils: [], zones: [], charges: [], cliffs: [] })
    w.terrain.sdf = () => 100
    w.autoPing = false
    w.teleport(v.x, v.y + 4, 1)
    const hold = (): void => {
      w.sub.x = v.x
      w.sub.y = v.y + 4
      w.sub.vx = w.sub.vy = 0
    }
    return { w, hold }
  }

  it('一直被熱泉噴：一格一格扣船底，船殼沒事；噴滿 1 / SCALD 秒扣光，從船底裂開；船不會被掀翻', () => {
    const { w, hold } = onVent()
    let full = 0
    let tilt = 0
    let last = 0
    while (!w.faults.has(FAULT.BREACH) && w.t < 400) {
      hold()
      w.step(1 / 30)
      full += w.haz.scald / 30
      tilt = Math.max(tilt, Math.abs(w.tilt))
      if (w.belly === last) continue
      // 滿一格才扣一次：船旁邊的船底那一條一下一下掉，看得到正在扣
      expect(w.belly - last).toBeCloseTo(Math.min(SCALD_TICK, 1 - last), 6)
      expect(w.t - w.bellyT).toBeLessThan(0.04)
      last = w.belly
    }
    expect(w.belly).toBe(1)
    expect(w.dent).toBe(0)
    expect(full).toBeGreaterThan(1 / SCALD - 0.5)
    expect(full).toBeLessThan(1 / SCALD + 1.5)
    expect(w.faults.low).toBe(true)
    expect(tilt).toBeLessThan(1.2)
  })

  it('哪一邊滿了就破哪一邊，修好也只補那一邊；船底的只有三條裂縫、馬上修不會斷電，船殼的有大洞', () => {
    const w = new World(1, 0, { ...planLevel(1), charges: [] })
    w.autoPing = false
    const F = w.faults
    const bot = new RouteBot(w.level!)
    const fix = (): void => {
      const end = w.t + 60
      while (F.has(FAULT.BREACH) && w.t < end) run(w, 0.2, () => bot.drive(w))
      expect(F.has(FAULT.BREACH)).toBe(false)
    }
    w.dent = 0.7
    w.belly = 1
    run(w, 0.1)
    expect(F.has(FAULT.BREACH)).toBe(true)
    expect(F.low).toBe(true)
    let p = w.pose()
    expect(p.hole).toBe(0)
    for (let i = 0; i < SPOTS; i++) expect(p.crack![4 * i + 2]).toBeGreaterThan(0)
    fix()
    expect(w.blackouts).toBe(0)
    expect(w.belly).toBe(PATCH_LEFT)
    expect(w.dent).toBeCloseTo(0.7, 9)
    run(w, REARM + 1)
    w.dent = 1
    run(w, 0.1)
    expect(F.has(FAULT.BREACH)).toBe(true)
    expect(F.low).toBe(false)
    p = w.pose()
    expect(p.hole).toBeGreaterThan(0)
    // 第 0 處是洞，不是裂縫
    expect(p.crack![2]).toBe(0)
    for (let i = 1; i < SPOTS; i++) expect(p.crack![4 * i + 2]).toBeGreaterThan(0)
    fix()
    expect(w.dent).toBe(PATCH_LEFT)
    expect(w.belly).toBe(PATCH_LEFT)
  })

  it('正在漏水的時候兩邊都不再扣：不會剛焊好這邊，那邊馬上又破', () => {
    const { w, hold } = onVent()
    w.belly = 0.5
    w.debugFault('breach', 1)
    let full = 0
    run(w, 40, () => {
      hold()
      full += w.haz.scald / 30
    })
    expect(full).toBeGreaterThan(3)
    expect(w.faults.has(FAULT.BREACH)).toBe(true)
    expect(w.belly).toBe(0.5)
    const v = onVent().w
    v.debugFault('belly', 1)
    v.bitten(1, 0, false)
    expect(v.dent).toBe(0)
  })
})

describe('帶電的礦石、電壓、過載斷電（在世界裡）', () => {
  /** 船頭前面一道帶電的牆（x = 20）：往右開就撞上去 */
  const charged = (): World => {
    const w = sea({})
    w.terrain.sdf = (x: number) => 20 - x
    w.terrain.normal = (_x: number, _y: number, o: { x: number; y: number }) => {
      o.x = -1
      o.y = 0
    }
    w.terrain.matAt = () => TMAT.CHARGE
    w.faults.rearm.fill(0)
    return w
  }
  /** 往牆開，碰到的那一下（zapT 變了）馬上倒退 1.5 秒離開 */
  const bump = (w: World): void => {
    const z0 = w.zapT
    const end = w.t + 8
    let back = 0
    while (w.t < end && back < 1.5) {
      const hit = w.zapT !== z0
      w.input.x = hit ? -1 : 1
      if (hit) back += 1 / 30
      w.step(1 / 30)
    }
    expect(w.zapT).not.toBe(z0)
    w.input.x = 0
  }

  it('碰到帶電的礦石：一下跳一半；離開 VOLT_HOLD 秒以後才慢慢放掉（每秒 VOLT_DECAY）；VOLT_NOPING 以上發不出 ping', () => {
    const w = charged()
    expect(w.ping()).toBe(true)
    bump(w)
    expect(w.volt).toBeGreaterThanOrEqual(VOLT_HIT)
    expect(w.volt).toBeLessThan(VOLT_HIT + 0.1)
    expect(w.faults.has(FAULT.SHOCK)).toBe(false)
    expect(w.jammed).toBe(true)
    expect(w.ping()).toBe(false)
    expect(w.pose().sonar).toBe(0)
    // 離開以後先停著不動，VOLT_HOLD 秒才開始放
    const v1 = w.volt
    while (w.volt === v1 && w.t - w.zapT < 10) w.step(1 / 30)
    expect(w.t - w.zapT).toBeGreaterThan(VOLT_HOLD - 0.05)
    expect(w.t - w.zapT).toBeLessThan(VOLT_HOLD + 0.5)
    const v2 = w.volt
    run(w, 4)
    expect(v2 - w.volt).toBeCloseTo(VOLT_DECAY * 4, 2)
    // 放到 VOLT_NOPING 以下才發得出 ping
    while (w.volt >= VOLT_NOPING) {
      expect(w.ping()).toBe(false)
      run(w, 0.5)
    }
    expect(w.pose().sonar).toBe(1)
    expect(w.ping()).toBe(true)
  })

  it('一直貼著磨也會充滿；滿了過載斷電：推進、燈、聲納全沒，畫面的電波紋、船殼的電弧；方向鍵只拿來輸入開機碼', () => {
    const w = charged()
    run(w, 12, () => {
      w.input.x = 1
    })
    expect(w.faults.has(FAULT.SHOCK)).toBe(true)
    expect(w.shocks).toBe(1)
    expect(w.volt).toBe(1)
    expect(w.thrustK).toBe(0)
    expect(w.pose().power).toBe(false)
    expect(w.ping()).toBe(false)
    expect(w.emi).toBeGreaterThan(0)
    expect(w.zap).toBeGreaterThan(0)
    // 方向鍵：按對的往下一個（不是拿去修別的、也不會動）
    const F = w.faults
    expect(w.press(SEQ_KEYS[F.bootNext])).toBe(true)
    expect(F.bootK).toBe(1)
  })

  it('開機以後：電壓歸零，VOLT_GRACE 秒內碰到不充；聲納 SONAR_REBOOT 秒才重新啟動（這段時間船殼帶電、聲納罩暗）', () => {
    const w = charged()
    w.debugFault('shock', 2)
    const F = w.faults
    expect(w.volt).toBe(1)
    while (F.has(FAULT.SHOCK)) {
      w.press(SEQ_KEYS[F.bootNext])
      run(w, 0.15)
    }
    expect(w.volt).toBe(0)
    expect(w.emi).toBeGreaterThan(0) // 開機的那一下閃一次
    expect(w.sonarWait).toBeGreaterThan(SONAR_REBOOT - 0.3)
    expect(w.ping()).toBe(false)
    expect(w.zap).toBeGreaterThan(0)
    expect(w.pose().sonar).toBeLessThan(0.1)
    // 一開機就頂著帶電的牆：VOLT_GRACE 秒內不充，之後照樣充
    const z0 = w.zapT
    run(w, VOLT_GRACE - 0.5, () => {
      w.input.x = 1
    })
    // 真的頂到牆了（船頭離原點大約 17.5 公尺，牆在 20）
    expect(w.sub.x).toBeGreaterThan(1.5)
    expect(w.zapT).toBe(z0)
    expect(w.volt).toBe(0)
    // 倒退離開，等聲納重新啟動：慢慢亮回來，好了以後才發得出去、船殼不再帶電
    run(w, 1.5, () => {
      w.input.x = -1
    })
    w.input.x = 0
    const mid = w.pose().sonar!
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(1)
    expect(w.ping()).toBe(false)
    while (w.sonarWait > 0) run(w, 0.25)
    expect(w.pose().sonar).toBe(1)
    expect(w.ping()).toBe(true)
    expect(w.zap).toBe(0)
    // 過了 VOLT_GRACE 再碰：照樣充
    bump(w)
    expect(w.volt).toBeGreaterThanOrEqual(VOLT_HIT)
  })

  it('破洞進水斷電又剛好過載斷電：只演一組（先補破洞，開機碼不跳出來）；點火碼、發動一次做完一起開機；電壓留在 VOLT_KEEP 慢慢退，退到 VOLT_NOPING 以下才發得出 ping', () => {
    const w = sea({})
    const F = w.faults
    w.debugFault('breach,flood=0.3', 2)
    run(w, 0.1)
    expect(w.blackout).toBe(true)
    w.debugFault('shock', 2)
    expect(F.has(FAULT.SHOCK)).toBe(true)
    expect(w.volt).toBe(1)
    // 先補破洞：開機碼不跳出來，方向鍵沒用
    expect(F.focus).toBe(FAULT.BREACH)
    expect(F.bootFor).toBe(-1)
    expect(F.bootNext).toBe(-1)
    expect(F.press('left', w.t)).toBe(false)
    const end = w.t + 60
    while (!F.igniting && w.t < end) {
      if (F.qteIn(w.t)) w.action()
      w.step(1 / 30)
    }
    expect(F.igniting).toBe(true)
    expect(F.has(FAULT.SHOCK)).toBe(true)
    // 只有一組點火碼（點火＋開機）：兩輪按完就換發動
    expect(F.bootFor).toBe(FAULT.BREACH)
    let keys = 0
    while (F.ignBoot && w.t < end) {
      w.press(SEQ_KEYS[F.bootNext])
      keys++
      run(w, 0.15)
    }
    expect(keys).toBe(BOOT_ROUNDS * BOOT_N)
    ignite(w)
    run(w, 0.1)
    expect(F.has(FAULT.BREACH)).toBe(false)
    expect(F.has(FAULT.SHOCK)).toBe(false)
    expect(w.blackout).toBe(false)
    // 只開機，電沒放掉：聲納不用重新啟動，但電壓太高一樣發不出 ping
    expect(w.volt).toBeCloseTo(VOLT_KEEP, 3)
    expect(w.sonarWait).toBe(0)
    expect(w.jammed).toBe(true)
    expect(w.ping()).toBe(false)
    // 慢慢退：退到 VOLT_NOPING 以下才發得出 ping；不會又跳電
    const t0 = w.t
    while (w.volt >= VOLT_NOPING && w.t < t0 + 60) run(w, 0.25)
    expect(w.t - t0).toBeGreaterThan(VOLT_HOLD + (VOLT_KEEP - VOLT_NOPING) / VOLT_DECAY - 1)
    expect(w.ping()).toBe(true)
    expect(F.has(FAULT.SHOCK)).toBe(false)
  })

  it('海圖：電壓 VOLT_NOMAP 以上叫不出來（比發不出 ping 的門檻高：放電的時候海圖先恢復）；碰一下不會；過載斷電、進水斷電、當機也叫不出來', () => {
    expect(VOLT_NOMAP).toBeGreaterThan(VOLT_NOPING)
    expect(VOLT_NOMAP).toBeGreaterThan(VOLT_HIT)
    const w = sea({})
    w.volt = VOLT_NOMAP + 0.01
    expect([w.mapDown, w.jammed]).toEqual([true, true])
    w.volt = (VOLT_NOMAP + VOLT_NOPING) / 2
    expect([w.mapDown, w.jammed]).toEqual([false, true])
    w.volt = VOLT_NOPING - 0.01
    expect([w.mapDown, w.jammed]).toEqual([false, false])
    w.volt = 0
    for (const f of ['shock', 'power', 'breach,flood=0.3']) {
      const v = sea({})
      v.debugFault(f, 2)
      run(v, 0.1)
      expect(v.mapDown, f).toBe(true)
    }
  })

  it('自動駕駛（RouteBot）也會補破洞、點火（剛好又過載斷電的話一起開機）', () => {
    for (const names of ['breach,flood=0.3', 'breach,flood=0.3,shock']) {
      const w = new World(1, 0, { ...planLevel(1), charges: [] })
      w.autoPing = false
      const bot = new RouteBot(w.level!)
      w.debugFault(names, 2)
      run(w, 0.1)
      expect(w.blackout, names).toBe(true)
      const end = w.t + 60
      while ((w.faults.has(FAULT.BREACH) || w.faults.has(FAULT.SHOCK)) && w.t < end) run(w, 0.5, () => bot.drive(w))
      expect(w.faults.has(FAULT.BREACH), names).toBe(false)
      expect(w.faults.has(FAULT.SHOCK), names).toBe(false)
      expect(w.blackout, names).toBe(false)
    }
  })

  it('自動駕駛（RouteBot）也會輸入開機碼', () => {
    const w = new World(1, 0, { ...planLevel(1), charges: [] })
    w.autoPing = false
    const bot = new RouteBot(w.level!)
    w.debugFault('shock', 2)
    expect(w.faults.has(FAULT.SHOCK)).toBe(true)
    run(w, 3, () => bot.drive(w))
    expect(w.faults.has(FAULT.SHOCK)).toBe(false)
  })
})

describe('故障：被大火山噴穿（直接進水 100%，只剩修洞一件事）', () => {
  /** 火山口在 (0, 0)、大小 s 的火山 */
  const volcano = (s: number): Volcano => ({
    x: 0, y: 0, floor: -12, h: 12, halfL: 20, halfR: 20, crater: 2, s, period: 22, phase: 0, seed: 77,
    flowL: 0, flowR: 0, fume: 0.5, degas: 0, clock: 77, quiet: 0, lag: 0, lagMax: 0, top: 300,
  })
  const BIG = volcano(SUPER + 0.5)
  const SMALL = volcano(1.5)
  /** 火山 c 第 20 秒以後第一次猛噴是第幾秒 */
  const first = (c: Volcano): number => {
    const o = newVolcNow()
    let t = 20
    while (t < 600 && volcNow(c, t, o).erupt < 0.9) t += 0.05
    return t
  }
  /** 船停在火山 c 旁邊 (x, 25)，從它猛噴的前一秒開始 */
  const beside = (c: Volcano, x: number): World => {
    const w = sea({}, [c])
    w.t = first(c) - 1
    w.teleport(x, 25, 1)
    return w
  }
  const others = (w: World): number => w.faults.sev.reduce((a, s, k) => a + (k !== FAULT.BREACH && s > 0 ? 1 : 0), 0)

  it('超級火山正面噴到：直接一個最大的破洞、一秒左右灌滿水、斷電；本來的故障都不用修了；正在修的時候再被噴到不會重來', () => {
    const w = beside(BIG, 0)
    w.debugFault('jam,power')
    expect(others(w)).toBe(2)
    run(w, 3, () => {
      if (w.wrecks === 0) expect(w.faults.has(FAULT.BREACH)).toBe(false)
    })
    expect(w.wrecks).toBe(1)
    expect(w.faults.sev[FAULT.BREACH]).toBe(3)
    expect(others(w)).toBe(0)
    expect(w.flood).toBe(1)
    expect(w.blackout).toBe(true)
    // 一直不修、繼續被噴
    run(w, 30)
    expect(w.wrecks).toBe(1)
    expect(w.faults.sev[FAULT.BREACH]).toBe(3)
    expect(others(w)).toBe(0)
  })

  it('擦到邊、小的火山只會慢慢扣船底；被火山噴到倒過來（多小的都算）也會噴穿；沒有火山自己倒過來不算', () => {
    // 找一個擦得到邊的地方（噴發柱碰得到、但不是整艘在裡面）
    const edge = beside(BIG, 0)
    const H = newHaz()
    const jet = (x: number): number => {
      let m = 0
      for (let t = edge.t; t < edge.t + 12; t += 0.1) m = Math.max(m, hazardAt(edge.level!.plan, x, 25, 0, 0, t, H).jet)
      return m
    }
    let x = 20
    while (x < 80 && jet(x) >= WRECK_JET * 0.9) x += 2
    expect(jet(x)).toBeGreaterThan(0.1)
    edge.teleport(x, 25, 1)
    run(edge, 12, () => {
      // 停在原地（不然會被水流沖進去、沖走）
      edge.sub.x = x
      edge.sub.y = 25
    })
    expect(edge.wrecks).toBe(0)
    const small = beside(SMALL, 0)
    run(small, 12)
    expect(small.wrecks).toBe(0)
    expect(small.belly).toBeGreaterThan(0.1)
    const flipped = beside(SMALL, 0)
    flipped.debugFault('tilt=100')
    run(flipped, 3)
    expect(flipped.wrecks).toBe(1)
    const alone = sea({})
    alone.debugFault('tilt=170')
    run(alone, 6)
    expect(alone.wrecks).toBe(0)
  })

  it('倒過來被噴穿：幾秒內就擺正（倒著看不懂要修哪裡），之後一直是正的', () => {
    const w = sea({})
    w.debugFault('tilt=170,wreck')
    run(w, 4)
    expect(Math.abs(w.tilt)).toBeLessThan(0.3)
    run(w, 10, () => expect(Math.abs(w.tilt)).toBeLessThan(0.3))
  })

  it('修得好：補好、點著火以後，水抽完以前火山打不壞船（來得及開走）；抽完了還待著才會再被噴穿', () => {
    const w = beside(BIG, 0)
    const bot = new RouteBot(w.level!)
    let safe = 0
    run(w, 90, () => {
      if (w.wrecks === 1 && w.flood >= 1) bot.drive(w, 1 / 30)
      // 一直留在火山口上面
      w.input.x = w.input.y = 0
      w.sub.x = 0
      if (w.wrecks !== 1 || w.wrecked) return
      if (w.flood > 0) {
        safe += 1 / 30
        expect(w.faults.has(FAULT.BREACH)).toBe(false)
        expect(w.dent).toBe(PATCH_LEFT)
      }
    })
    expect(safe).toBeGreaterThan(15)
    expect(w.wrecks).toBeGreaterThan(1)
  })

  it('船底本來就裂著又被噴穿：換成整個船殼的大洞（不會用船底的簡單修法混過去）；大修好了船底也一起補，不會馬上又裂', () => {
    const w = beside(BIG, 0)
    const F = w.faults
    w.debugFault('belly', 1)
    expect(F.low).toBe(true)
    run(w, 3)
    expect(w.wrecks).toBe(1)
    expect(F.low).toBe(false)
    expect(F.onHole).toBe(true)
    expect(F.sev[FAULT.BREACH]).toBe(3)
    expect(w.pose().hole).toBeGreaterThan(0)
    const bot = new RouteBot(w.level!)
    const end = w.t + 90
    while (F.has(FAULT.BREACH) && w.t < end) run(w, 0.2, () => bot.drive(w))
    expect(F.has(FAULT.BREACH)).toBe(false)
    expect(w.dent).toBe(PATCH_LEFT)
    expect(w.belly).toBe(PATCH_LEFT)
  })

  it('撿到的鋼板擋得下來：不噴穿，量表退到 PLATE_LEFT，那一次噴發都打不壞船', () => {
    const w = beside(BIG, 0)
    w.level!.salvage.plates = 1
    run(w, 14)
    expect(w.level!.salvage.plates).toBe(0)
    expect(w.wrecks).toBe(0)
    expect(w.faults.has(FAULT.BREACH)).toBe(false)
    expect(w.dent).toBe(PLATE_LEFT)
  })
})

describe('故障：被怪物打壞（千眼處決、井主拍碎：跟噴穿一樣灌滿水、斷電，可是焊完還要轉手輪。修更久才像打輸了 Boss，使用者要的）', () => {
  /** 一直補（抓時機抓準；後半段的手輪也是空白鍵），補到第 n 處為止 */
  const weld = (w: World, n: number): void => {
    const F = w.faults
    const end = w.t + 200
    while (F.spotNo < n && !F.igniting && w.t < end) {
      if (F.qteIn(w.t)) w.press('space')
      w.step(1 / 60)
    }
  }

  it('千眼撞一次：船殼少兩成、整艘被撞開，撞滿以前不會壞；處決直接最大的破洞、斷電；別的故障都不用修了', () => {
    const w = sea({})
    for (let n = 1; n < BITES; n++) {
      w.sub.vx = 0
      w.bitten(1, 0, false)
      expect(w.sub.vx).toBeGreaterThan(5)
      expect(w.dent).toBeCloseTo(n * BITE_DENT, 5)
    }
    // 撞滿的那一下只是被抓住：還在咬的時候不會先破一個小洞
    w.bitten(1, 0, true)
    expect(w.dent).toBeCloseTo((BITES - 1) * BITE_DENT, 5)
    expect(w.faults.active).toBe(0)
    w.debugFault('jam')
    w.mauled()
    run(w, 3)
    expect(w.mauls).toBe(1)
    expect(w.faults.sev[FAULT.BREACH]).toBe(3)
    expect(w.faults.has(FAULT.JAM)).toBe(false)
    expect(w.flood).toBe(1)
    expect(w.blackout).toBe(true)
  })

  it('焊完三處，別的艙又裂開：不再焊，改成把水密門的手輪轉緊、鎖上六根門栓（一樣的事不做兩次，使用者要的）；進度接著算、不會退回去，都鎖好才點火', () => {
    const w = sea({})
    const F = w.faults
    w.mauled()
    run(w, 1)
    expect(F.rounds).toBe(MAUL_ROUNDS)
    let last = 0
    const at: string[] = []
    for (let n = 0; n < MAUL_ROUNDS * SPOTS; n++) {
      expect(F.spotNo).toBe(n)
      expect(F.prog[FAULT.BREACH]).toBeGreaterThanOrEqual(last)
      last = F.prog[FAULT.BREACH]
      at.push(`${F.spotU[n % SPOTS].toFixed(2)},${F.spotV[n % SPOTS].toFixed(2)}`)
      expect([F.igniting, F.wheel]).toEqual([false, n >= SPOTS])
      weld(w, n + 1)
    }
    // 第二輪的洞在別的地方
    expect(new Set(at).size).toBe(MAUL_ROUNDS * SPOTS)
    expect([F.igniting, F.wheel, F.bolts]).toEqual([true, false, WHEEL_N])
    ignite(w)
    run(w, 1)
    expect(F.has(FAULT.BREACH)).toBe(false)
    expect(w.blackout).toBe(false)
    // 下一次一般的破洞還是一輪
    run(w, REARM + 1)
    w.debugFault('breach')
    expect(F.has(FAULT.BREACH)).toBe(true)
    expect(F.rounds).toBe(1)
  })

  /** 只有手輪：前半段當成焊完了 */
  const dial = (seed: number): Faults => {
    const F = new Faults(seed)
    F.wreck(10, MAUL_ROUNDS)
    F.dark = true
    for (let k = 0; k < SPOTS; k++) F.hit(FAULT.BREACH, 10)
    expect([F.wheel, F.bolts]).toEqual([true, 0])
    return F
  }
  /** 等指針掃進亮的那一段，回傳那時候 */
  const sweep = (F: Faults, t0: number): number => {
    let t = t0
    while (!F.qteIn(t) && t < t0 + 6) t += 1 / 120
    expect(F.qteIn(t)).toBe(true)
    return t
  }

  it('手輪：指針掃進亮的那一段就按，鎖上一根換另一邊轉、更快、亮的那一段更窄，最後兩根那一段自己還會滑；全部鎖好就等點火', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const F = dial(seed)
      let t = 10
      let [dir, v, wide] = [-1, 0, 1]
      for (let n = 0; n < WHEEL_N; n++) {
        expect([F.bolts, Math.sign(F.wheelV)]).toEqual([n, -dir])
        dir = -dir
        expect(Math.abs(F.wheelV)).toBeGreaterThan(v)
        expect(F.wheelW).toBeLessThan(wide)
        v = Math.abs(F.wheelV)
        wide = F.wheelW
        // 滑過來，不是滑走
        if (n >= WHEEL_SLIDE[0]) expect(F.wheelD * dir).toBeLessThan(0)
        else expect(Math.abs(F.wheelD)).toBe(0)
        // 換了方向，要來得及看：過一下子才掃到
        const at = sweep(F, t)
        expect(at - t).toBeGreaterThan(n === 0 ? 1 : 0.4)
        t = at + 0.02
        expect(F.press('space', t)).toBe(true)
      }
      expect(v).toBeCloseTo(WHEEL_V[1], 5)
      expect(wide).toBeCloseTo(WHEEL_W[1], 5)
      expect([F.wheel, F.igniting, F.bolts]).toEqual([false, true, WHEEL_N])
    }
  })

  it('手輪按錯：彈開一根、一下子不能按，退回那一根的樣子；第一根都還沒鎖的話沒得彈，不會退回去焊；水不會灌得更快', () => {
    const F = dial(3)
    // 還沒掃到就按
    F.press('space', 10.1)
    expect([F.bolts, F.round, F.wheel]).toEqual([0, MAUL_ROUNDS, true])
    expect(F.qteLock).toBeGreaterThan(10.3)
    let t = 10.1
    for (let n = 0; n < 3; n++) F.press('space', (t = sweep(F, t) + 0.02))
    expect(F.bolts).toBe(3)
    const [p, dir, v] = [F.prog[FAULT.BREACH], Math.sign(F.wheelV), Math.abs(F.wheelV)]
    F.press('space', t + 0.1)
    expect(F.bolts).toBe(2)
    expect(F.prog[FAULT.BREACH]).toBeLessThan(p)
    expect(Math.sign(F.wheelV)).toBe(dir)
    expect(Math.abs(F.wheelV)).toBeLessThan(v)
    expect(F.surge).toBe(0)
    // 鎖住的時候按的不算
    F.press('space', t + 0.2)
    expect(F.bolts).toBe(2)
  })

  it('手輪：手感不好的人也修得完（按錯越多次越寬、越慢），手感好的人快很多', () => {
    /** 看準亮的那一段的中間按，手會早晚 err 秒；回傳鎖好六根要幾秒 */
    const turn = (seed: number, err: number): number => {
      const F = dial(seed)
      let sd = 1000 + 7919 * seed
      const rnd = (): number => (sd = (sd * 48271) % 2147483647) / 2147483647
      let [t, ready, due] = [10, 10.45, Infinity]
      while (F.wheel && t < 200) {
        t += 1 / 60
        if (due === Infinity && t >= ready && t >= F.qteLock) {
          const left = ((((F.wheelW / 2 - F.wheelPast(t)) % 1) + 1) % 1) / Math.abs(F.wheelV - F.wheelD)
          // 不到 0.2 秒就掃到的來不及反應，等下一圈
          if (left > 0.2) due = t + left + err * Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd())
          else ready = t + left + 0.1
        }
        if (t < due) continue
        const n = F.bolts
        F.press('space', t)
        due = Infinity
        ready = t + (F.bolts > n ? 0.22 : 0.5)
      }
      return t - 10
    }
    const all = (err: number): number[] => Array.from({ length: 60 }, (_, k) => turn(k + 1, err)).sort((a, b) => a - b)
    const [good, bad] = [all(0.03), all(0.11)]
    expect(good[30]).toBeLessThan(10)
    expect(bad[30]).toBeGreaterThan(1.3 * good[30])
    // 最慢的一次也不會卡在這裡
    expect(bad[59]).toBeLessThan(60)
  })

  it('被大火山噴穿的只要焊，沒有手輪', () => {
    const w = sea({})
    w.debugFault('wreck')
    run(w, 1)
    expect(w.faults.rounds).toBe(1)
    let wheel = false
    const end = w.t + 60
    while (!w.faults.igniting && w.t < end) {
      if (w.faults.qteIn(w.t)) w.press('space')
      w.step(1 / 60)
      wheel ||= w.faults.wheel
    }
    expect([w.faults.igniting, wheel]).toEqual([true, false])
  })

  it('修好一半的時候被大火山噴到：不會少一輪，也不會重來', () => {
    const w = sea({})
    w.mauled()
    run(w, 1)
    weld(w, 2)
    const p = w.faults.prog[FAULT.BREACH]
    expect(p).toBeGreaterThan(0.2)
    w.debugFault('wreck')
    expect(w.faults.rounds).toBe(MAUL_ROUNDS)
    expect(w.faults.spotNo).toBe(2)
    expect(w.faults.prog[FAULT.BREACH]).toBeCloseTo(p, 5)
  })

  it('鋼板：井主拍碎的擋得下來，船不壞；千眼的處決擋不住（撞滿四次一定要大修，使用者決定的），鋼板留著', () => {
    const w = sea({})
    w.level!.salvage.plates = 1
    w.crushed()
    run(w, 1)
    expect([w.level!.salvage.plates, w.faults.has(FAULT.BREACH), w.dent]).toEqual([0, false, PLATE_LEFT])
    const v = sea({})
    v.level!.salvage.plates = 1
    v.mauled()
    run(v, 1)
    expect([v.level!.salvage.plates, v.faults.has(FAULT.BREACH), v.mauls]).toEqual([1, true, 1])
  })

  it('千眼還圍著船的時候先不能修（看不清楚要修哪裡）：按了不算、也不算按錯；退開了就修得了', () => {
    const F = new Faults(3)
    F.wreck(10, MAUL_ROUNDS)
    F.blocked = true
    expect(F.focus).toBe(-1)
    expect([F.press('space', 11), F.qteLock > 11, F.surge]).toEqual([false, false, 0])
    F.blocked = false
    expect(F.focus).toBe(FAULT.BREACH)
    const t = hitQte(F, 11)
    expect(F.qteLock).toBeLessThanOrEqual(t)
  })

  it('自動駕駛（RouteBot）也會焊、轉手輪、點火；比被火山噴穿久，但不會修不好', () => {
    const fix = (how: string): number => {
      const w = new World(1, 0, { ...planLevel(1), volcanoes: [], lairs: [] })
      w.autoPing = false
      const bot = new RouteBot(w.level!)
      w.debugFault(how)
      const t0 = w.t
      while (w.faults.has(FAULT.BREACH) && w.t < t0 + 150) {
        bot.drive(w, 1 / 30)
        w.step(1 / 30)
      }
      return w.t - t0
    }
    const one = fix('wreck')
    const two = fix('maul')
    expect(two).toBeGreaterThan(one * 1.4)
    expect(two).toBeLessThan(120)
  })
})
