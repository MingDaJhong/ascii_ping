/**
 * 故障與緊急搶修（core/fault.ts、World）：每一種都修得好、修法要真的照規則按、惡化、公平（同時最多兩種、修好隔一陣子才會再來）、
 * 翻覆（船頭或船尾翹起來，碰撞照平的，狹窄的地方翹不起來）、冰封、撞擊的嚴重程度分佈、漂流網、海流扳舵、
 * 撞岩壁的損傷（不會消退、滿了破洞）、進水往下沉、斷電沉到底以後一樣修得好。
 */
import { describe, expect, it } from 'vitest'
import {
  breachSev, FAULT, Faults, FLIP_ANG, FLIP_T, FLOOD_T, impactFault, JAM_WORSEN, MAX_ACTIVE, NEED_FLIP, NEED_ICE, NEED_PATCH, NEED_TANGLE, POWER_T, QTE_T,
  NEED_PROP, PROP_K, REARM, SEQ_KEYS, SEQ_N, SPIN_OVER, SPIN_T, SPIN_W, TANGLE_WORSEN, WELD_EARLY, WELD_LATE, WELD_PTS, WELD_SURGE, WELD_T, WELD_W, type FaultKey,
} from '../src/core/fault'
import { planLevel, type LevelPlan, type Snag, type Zone } from '../src/core/level/plan'
import { flippedFull, HITBOX, toWorld } from '../src/core/sub'
import { DENT_V, HULL_COLD, PATCH_LEFT, POWER_BACK, World } from '../src/core/world'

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

describe('故障：修法', () => {
  it('翻覆：← → 交替才算（同一邊連按不算），按夠就扶正；不按的話進度慢慢退', () => {
    const F = new Faults(1)
    expect(F.start(FAULT.FLIP, 2, 0)).toBe(true)
    let t = step(F, 0, FLIP_T + 0.1)
    expect(F.flipE).toBeGreaterThan(0.95)
    for (let k = 0; k < 6; k++) F.press('right', t)
    expect(F.prog[FAULT.FLIP]).toBeCloseTo(1 / NEED_FLIP[2], 6)
    // 不按：慢慢退
    const p0 = F.prog[FAULT.FLIP]
    t = step(F, t, 1)
    expect(F.prog[FAULT.FLIP]).toBeLessThan(p0)
    for (let k = 0; k < 2 * NEED_FLIP[2] && F.has(FAULT.FLIP); k++) F.press(k % 2 ? 'right' : 'left', t)
    expect(F.has(FAULT.FLIP)).toBe(false)
    expect(F.repaired).toBe(1)
    // 修好以後翻回來
    step(F, t, FLIP_T + 0.1)
    expect(F.flipE).toBe(0)
  })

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
    expect(F.qteFor).toBe(FAULT.BREACH)
    // 游標比冰封快、焊點比冰封的亮格窄、一道好幾個
    expect(F.qteT).toBeCloseTo(WELD_T[3], 6)
    expect(WELD_T[3]).toBeLessThan(QTE_T)
    expect(F.qteW).toBeCloseTo(WELD_W[3], 6)
    expect(F.weldN).toBe(WELD_PTS[3])
    // 焊點不擠在一起、不在最邊邊
    for (let i = 0; i < F.weldN; i++) {
      expect(F.weldAt[i]).toBeGreaterThan(0.1)
      expect(F.weldAt[i]).toBeLessThan(0.9)
      if (i > 0) expect(F.weldAt[i] - F.weldAt[i - 1]).toBeGreaterThan(WELD_W[3])
    }
    // 下面的判定把焊點固定在 0.25、0.5、0.75（游標在第偶數趟往右：t = (趟 + 位置) × T）
    const T = F.qteT
    const hw = F.qteW / 2
    const put = (): void => {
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
    // 早一點點按（WELD_EARLY 秒內）也算：最後一個焊上，焊好一道，換下一道的焊點
    F.press('space', (2 + 0.75 - hw) * T - WELD_EARLY * 0.6)
    expect(F.prog[FAULT.BREACH]).toBeCloseTo(1 / NEED_PATCH[3], 6)
    expect(F.weldHit).toBe(0)
    expect(F.prog[FAULT.FREEZE]).toBe(0)
    // 按錯（沒有焊點的地方）：燒穿——水一下子衝進來一點、一下子不能再按；焊上的、焊好的都不掉
    put()
    F.press('space', (4 + 0.25) * T)
    expect(F.weldHit).toBe(0b1)
    let t = (4 + 0.95) * T
    const surge0 = F.surge
    F.press('space', t)
    expect(F.fbOk).toBe(false)
    expect(F.weldHit).toBe(0b1)
    expect(F.prog[FAULT.BREACH]).toBeCloseTo(1 / NEED_PATCH[3], 6)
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
    // 觸控來回刷燒穿（touch-repair.ts）還是退半道，但鍵盤焊上的焊點不掉
    t += 1
    F.burn(t)
    expect(F.prog[FAULT.BREACH]).toBeCloseTo(0.5 / NEED_PATCH[3], 6)
    expect(F.weldHit).toBe(0b1)
    // 一直抓準按：補得好
    t += 0.5
    for (let k = 0; k < 200 && F.has(FAULT.BREACH); k++) t = hitQte(F, t + 0.05)
    expect(F.has(FAULT.BREACH)).toBe(false)
    // 補好了換冰封
    expect(F.qteFor).toBe(FAULT.FREEZE)
    // 破洞的位置在船身中段的側面
    expect(F.holeU).toBeGreaterThan(-9.01)
    expect(F.holeU).toBeLessThan(8.01)
    expect(Math.abs(F.holeV)).toBeLessThan(2.3)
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

  it('撞擊：越猛越容易出事、越嚴重；大部分輕微，猛的才會翻覆、危急', () => {
    const stats = (st: number): { any: number; sev: number[]; flip: number } => {
      const sev = [0, 0, 0, 0]
      let any = 0
      let flip = 0
      for (let n = 1; n <= 2000; n++) {
        const f = impactFault(n, 11, st)
        if (f < 0) continue
        any++
        sev[Math.floor(f / 10)]++
        if (f % 10 === FAULT.FLIP) flip++
      }
      return { any, sev, flip }
    }
    const weak = stats(0.4)
    const hard = stats(1.6)
    expect(weak.any).toBeLessThan(hard.any)
    expect(weak.flip).toBe(0)
    expect(weak.sev[3]).toBe(0)
    expect(weak.sev[1]).toBeGreaterThan(weak.sev[2] * 2)
    expect(hard.flip).toBeGreaterThan(hard.any * 0.25)
    expect(hard.sev[3]).toBeGreaterThan(hard.any * 0.1)
    expect(hard.sev[1] + hard.sev[2]).toBeGreaterThan(hard.sev[3])
    // 決定性
    expect(impactFault(5, 3, 1)).toBe(impactFault(5, 3, 1))
  })
})

/** 一片沒有岩石、沒有火山熱泉的海（只有一個環境區域 o、漂流網 snags） */
function sea(o: Partial<Zone>, snags: Snag[] = []): World {
  const p = planLevel(1)
  const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog: 0, smoke: 0, ice: 0, top: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0, seed: 1, ...o }
  const plan: LevelPlan = { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [zone], snags }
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
  it('翻覆：船頭或船尾翹起來（畫面上的俯仰，不轉體），危急的整個翻過去；碰撞照平的；翹過垂直 ↑ 才變往下', () => {
    for (const sev of [1, 2, 3]) {
      const w = sea({})
      const pitch0 = w.hitPose().pitch
      w.debugFault('flip', sev)
      const p = w.pose()
      // 只有俯仰：船頭還是朝原來那邊、沒有轉向鏡頭
      expect(p.k).toBe(1)
      expect(p.kz).toBe(0)
      expect(Math.abs(w.tilt)).toBeCloseTo(FLIP_ANG[sev], 6)
      expect(Math.sign(w.tilt)).toBe(w.faults.flipDir)
      expect(p.pitch - pitch0).toBeCloseTo(w.tilt, 1)
      // 翹起來的時候打光轉回世界的方向；整個翻過去的時候剛好 ±π（查翻過去的表）
      expect(p.flip).toBeCloseTo(w.tilt, 6)
      if (sev === 3) expect(flippedFull(p)).toBe(true)
      // 碰撞一律照平的
      const hp = w.hitPose()
      expect(hp.flip).toBe(0)
      expect(hp.pitch).toBeCloseTo(pitch0, 1)
      expect(w.thrustK).toBeLessThan(0.5)
      run(w, 1, () => {
        w.input.x = 1e-4
        w.input.y = 1
      })
      // 翹過垂直（嚴重 95°、危急 180°）↑ 變往下；輕微的還是往上（比較弱）
      if (sev === 1) expect(w.sub.vy).toBeGreaterThan(0.5)
      else expect(w.sub.vy).toBeLessThan(-0.5)
    }
  })

  it('翻覆：狹窄的通道裡翹不起來（畫出來的船身不插進岩壁），也不會因為整個翻過去剛好放得下就一下子跳過去', () => {
    const w = sea({})
    // 上下各只留一點空間的水平通道（船身 v：龍骨 -4.6 到天線頂 12.4）
    w.terrain.sdf = (_x: number, y: number) => Math.min(y + 6.5, 14.5 - y)
    w.debugFault('flip', 3)
    w.faults.flipE = 0
    const o = { x: 0, y: 0 }
    let most = 0
    run(w, 2, () => {
      most = Math.max(most, Math.abs(w.tilt))
      const p = w.pose()
      for (const [u, v, r] of HITBOX) {
        toWorld(p, u, v, o)
        expect(w.terrain.sdf(o.x, o.y) - r).toBeGreaterThan(-0.35)
      }
    })
    expect(w.faults.flipE).toBe(1)
    expect(most).toBeGreaterThan(0.02)
    expect(most).toBeLessThan(0.5)
    // 修好以後像鐘擺一樣擺回平的（壓艙水流回來，晃一下就停）
    w.faults.clear()
    let back = 0
    run(w, 4, () => {
      back = Math.max(back, Math.abs(w.tilt))
    })
    expect(back).toBeLessThan(0.5)
    expect(Math.abs(w.tilt)).toBeLessThan(0.01)
  })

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

  it('漂流網、纏絲水母：碰到就纏住螺旋槳（大的纏得比較嚴重），推不動；甩掉以後一陣子不會再纏', () => {
    const net: Snag = { x: 40, y: 0, r: 2.5, amp: 0, sev: 2, kind: 0, seed: 3 }
    const w = sea({}, [net])
    run(w, 6, () => {
      w.input.x = 1
    })
    expect(w.faults.sev[FAULT.TANGLE]).toBe(2)
    expect(w.pose().snag).toBeGreaterThan(0)
    let n = 0
    while (w.faults.has(FAULT.TANGLE) && n < 40) {
      w.press(n++ % 2 ? 'up' : 'down')
      w.step(1 / 30)
    }
    expect(w.faults.has(FAULT.TANGLE)).toBe(false)
    // 還在網子裡：REARM 秒內不會再纏
    run(w, 1)
    expect(w.faults.has(FAULT.TANGLE)).toBe(false)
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

  it('量表滿了破洞：越進水越重、往下沉；進滿了斷電（燈、聲納、推力全沒）沉到底；斷電了一樣補得好，補好抽完水恢復電力', () => {
    const w = seabed(-60)
    w.dent = 0.995
    run(w, 6, () => {
      w.input.x = 1e-4
      w.input.y = -1
    })
    expect(w.faults.has(FAULT.BREACH)).toBe(true)
    expect(w.dent).toBe(1)
    expect(w.pose().hole).toBeGreaterThan(0)
    const sev = w.faults.sev[FAULT.BREACH]
    // 浮起來：還沒進太多水的時候 ↑ 撐得住，進水越多越沉（同樣按著 ↑ 浮得越慢）
    run(w, 3, () => {
      w.input.y = 1
    })
    expect(w.flood).toBeGreaterThan(0)
    const v0 = w.sub.vy
    expect(v0).toBeGreaterThan(5)
    expect(w.thrustK).toBeLessThan(1)
    // 不修：放開就往下沉，進滿了斷電
    let sank = 0
    run(w, FLOOD_T[sev] + 1, () => {
      w.input.y = w.flood > 0.85 && w.flood < 0.95 ? 1 : 0
      if (w.flood > 0.9 && w.flood < 0.95) sank = w.sub.vy
      if (w.flood > 0.5 && w.flood < 0.85 && w.sub.vy > -0.2) sank = NaN
    })
    expect(sank).toBeLessThan(v0 / 2)
    expect(w.flood).toBe(1)
    expect(w.blackout).toBe(true)
    expect(w.lampOn).toBe(false)
    expect(w.ping()).toBe(false)
    expect(w.pose().power).toBe(false)
    expect(w.thrustK).toBe(0)
    // 沉到底：停在海底（按 ↑ 也沒用）
    run(w, 30, () => {
      w.input.y = 1
    })
    expect(w.sub.y).toBeLessThan(-50)
    expect(Math.abs(w.sub.vy)).toBeLessThan(0.5)
    // 斷電了一樣補得好：空白鍵（不會發聲納）
    const pings = w.pingCount
    let n = 0
    const end = w.t + 30
    while (w.faults.has(FAULT.BREACH) && w.t < end) {
      if (w.faults.qteIn(w.t)) {
        w.action()
        n++
      }
      w.step(1 / 30)
    }
    expect(w.faults.has(FAULT.BREACH)).toBe(false)
    // 每一道要焊 WELD_PTS 個點（游標折返前沒焊完的那一趟重來，所以會多按幾下）
    expect(n).toBeGreaterThanOrEqual(NEED_PATCH[sev] * WELD_PTS[sev])
    expect(n).toBeLessThan(2 * NEED_PATCH[sev] * WELD_PTS[sev])
    expect(w.pingCount).toBe(pings)
    expect(w.pose().hole).toBe(0)
    // 補好了：量表剩一點；抽水抽到 POWER_BACK 以下恢復電力，浮得起來
    expect(w.dent).toBe(PATCH_LEFT)
    expect(w.blackout).toBe(true)
    run(w, 10, () => {
      w.input.y = 1
    })
    expect(w.flood).toBeLessThan(POWER_BACK)
    expect(w.blackout).toBe(false)
    expect(w.lampOn).toBe(true)
    expect(w.sub.y).toBeGreaterThan(-50)
    expect(w.blackouts).toBe(1)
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
