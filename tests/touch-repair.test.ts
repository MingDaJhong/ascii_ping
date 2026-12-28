/**
 * 觸控的修理手勢（ui/touch-repair.ts）：每一種故障都修得好、手勢做錯不算；跟鍵盤同一個順序修
 * （使用者回報過：同一時間壞兩種，手機跟電腦先修的不一樣）
 */
import { describe, expect, it } from 'vitest'
import { FAULT, Faults, KEY_ORDER, SEQ_KEYS } from '../src/core/fault'
import { World } from '../src/core/world'
import { planLevel } from '../src/core/level/plan'
import { crackRubs, holeTurns, TouchRepair } from '../src/ui/touch-repair'

const UNIT = 390
/** 建一個世界要算半秒的地形，手勢用不到：共用一個，每次換一組新的故障 */
const W = new World(1, 0, planLevel(1), true, true)
W.autoPing = false
const world = (): World => {
  Object.assign(W, { faults: new Faults(1) })
  W.level!.doneAt = NaN
  return W
}
const broken = (k: number, sev = 1, low = false): [World, TouchRepair] => {
  const w = world()
  expect(w.faults.start(k, sev, w.t, low)).toBe(true)
  const r = new TouchRepair()
  expect(r.sync(w)).toBe(k)
  return [w, r]
}

/** 畫一圈（從右邊開始，半徑 40 像素） */
const circle = (w: World, r: TouchRepair, id: number, n: number, dir = 1): void => {
  const steps = 40
  for (let i = 0; i <= n * steps; i++) {
    const a = (dir * i * 2 * Math.PI) / steps
    r.move(w, id, 200 + 40 * Math.cos(a), 200 + 40 * Math.sin(a), w.t)
  }
}
/** 左右來回刷 n 趟，一趟 len 像素 */
const rub = (w: World, r: TouchRepair, id: number, n: number, len: number): void => {
  for (let k = 0; k < n; k++) for (let i = 1; i <= 10; i++) r.move(w, id, 200 + (k % 2 ? len * (1 - i / 10) : (len * i) / 10), 200, w.t)
  // 再往回一點，最後一趟才算折返
  r.move(w, id, 200 + (n % 2 ? len * 0.6 : len * 0.4), 200, w.t)
}

describe('觸控的修理', () => {
  it('同時壞兩種：觸控跟鍵盤先修的是同一種（KEY_ORDER 排前面的）', () => {
    for (const a of KEY_ORDER) {
      for (const b of KEY_ORDER) {
        if (a === b) continue
        const w = world()
        w.faults.start(a, 1, w.t)
        w.faults.start(b, 1, w.t)
        const r = new TouchRepair()
        expect(r.sync(w)).toBe(w.faults.focus)
        expect(r.pad).toBe(KEY_ORDER.find((k) => k === a || k === b))
      }
    }
  })

  it('沒有故障、已經過關：沒有要修的', () => {
    const w = world()
    const r = new TouchRepair()
    expect(r.sync(w)).toBe(-1)
    w.faults.start(FAULT.JAM, 1, w.t)
    w.level!.doneAt = w.t
    expect(r.sync(w)).toBe(-1)
  })

  it('纏住：來回刷；只往一個方向拖不算', () => {
    const [w, r] = broken(FAULT.TANGLE)
    r.start(w, 1, 100, 200, 0, UNIT)
    for (let x = 100; x < 350; x += 10) r.move(w, 1, x, 200, 0)
    expect(w.faults.prog[FAULT.TANGLE]).toBe(0)
    r.end(w, 1)
    r.start(w, 1, 200, 200, 0, UNIT)
    rub(w, r, 1, 40, 80)
    expect(w.faults.has(FAULT.TANGLE)).toBe(false)
  })

  it('舵卡死：照順序往那個方向滑；滑錯從頭來', () => {
    const [w, r] = broken(FAULT.JAM)
    const F = w.faults
    const flick = (dir: number): void => {
      r.start(w, 1, 200, 200, 0, UNIT)
      r.move(w, 1, 200 + [-60, 60, 0, 0][dir], 200 + [0, 0, -60, 60][dir], 0.1)
      r.end(w, 1)
    }
    flick(F.seq[0])
    expect(F.seqK).toBe(1)
    flick([0, 1, 2, 3].find((d) => d !== F.seq[1])!)
    expect(F.seqK).toBe(0)
    for (let n = 0; n < 10 && F.has(FAULT.JAM); n++) flick(F.seq[F.seqK])
    expect(F.has(FAULT.JAM)).toBe(false)
  })

  it('冰封：連點才裂得開，點太慢會癒合', () => {
    const tap = (gap: number): boolean => {
      const [w, r] = broken(FAULT.FREEZE)
      for (let n = 0; n < 40 && w.faults.has(FAULT.FREEZE); n++) {
        r.start(w, 1, 200, 200, 0, UNIT)
        r.end(w, 1)
        r.step(w, gap)
      }
      return !w.faults.has(FAULT.FREEZE)
    }
    expect(tap(0.2)).toBe(true)
    expect(tap(0.8)).toBe(false)
  })

  it('當機：按住重新開機；放開就退回去', () => {
    const [w, r] = broken(FAULT.POWER)
    r.start(w, 1, 200, 200, 0, UNIT)
    r.step(w, 0.5)
    expect(r.charge).toBeGreaterThan(0.3)
    r.end(w, 1)
    r.step(w, 0.5)
    expect(r.charge).toBe(0)
    r.start(w, 1, 200, 200, 0, UNIT)
    for (let n = 0; n < 200 && w.faults.has(FAULT.POWER); n++) r.step(w, 0.05)
    expect(w.faults.has(FAULT.POWER)).toBe(false)
  })

  it('船殼的破洞：洞畫圈（順時針、逆時針都可以），裂縫左右來回；洞用刷的會燒穿、水衝進來', () => {
    for (const dir of [1, -1]) {
      const [w, r] = broken(FAULT.BREACH)
      const F = w.faults
      expect(F.onHole).toBe(true)
      r.start(w, 1, 240, 200, 0, UNIT)
      rub(w, r, 1, 3, 80)
      expect(F.surge).toBeGreaterThan(0)
      expect(F.spotK).toBe(0)
      for (let n = 0; n < 40 && F.onHole && F.spotK === 0; n++) circle(w, r, 1, holeTurns(w) + 0.2, dir)
      expect(F.spotK).toBe(1)
      // 裂縫：畫圈不算，刷太大不算
      circle(w, r, 1, 4, dir)
      rub(w, r, 1, 6, 0.7 * UNIT)
      expect(F.spotK).toBe(1)
      for (let n = 0; n < 12 && F.has(FAULT.BREACH); n++) rub(w, r, 1, crackRubs(w) + 1, 60)
      expect(F.has(FAULT.BREACH)).toBe(false)
    }
  })

  it('船底裂開：三處都是裂縫，全部用刷的', () => {
    const [w, r] = broken(FAULT.BREACH, 2, true)
    expect(w.faults.onHole).toBe(false)
    r.start(w, 1, 200, 200, 0, UNIT)
    for (let n = 0; n < 12 && w.faults.has(FAULT.BREACH); n++) rub(w, r, 1, crackRubs(w) + 1, 60)
    expect(w.faults.has(FAULT.BREACH)).toBe(false)
  })

  it('過載斷電：一筆畫出開機圖形，兩組；畫錯方向、畫到一半放開都重來', () => {
    const [w, r] = broken(FAULT.SHOCK)
    const F = w.faults
    /** 照著畫 n 步（wrong：最後一步畫錯） */
    const draw = (n: number, wrong = false): void => {
      let x = 200
      let y = 200
      r.start(w, 1, x, y, w.t, UNIT)
      for (let k = 0; k < n; k++) {
        const want = F.bootNext
        const d = wrong && k === n - 1 ? want ^ 1 : want
        x += [-55, 55, 0, 0][d]
        y += [0, 0, -55, 55][d]
        r.move(w, 1, x, y, w.t)
      }
      r.end(w, 1)
      for (let k = 0; k < 40; k++) w.step(1 / 30)
    }
    expect(SEQ_KEYS[F.bootNext]).toBeDefined()
    draw(2)
    expect(F.bootK).toBe(0)
    draw(3, true)
    expect(F.bootK).toBe(0)
    expect(F.bootR).toBe(0)
    draw(5)
    expect(F.bootR).toBe(1)
    draw(5)
    expect(F.has(FAULT.SHOCK)).toBe(false)
  })
})
