import { describe, expect, it } from 'vitest'
import { World } from '../src/core/world'

const run = (w: World, s: number): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) w.step(1 / 60)
}

describe('世界', () => {
  it('自動駕駛一直往前開（巡航大約 4.5 m/s），不會卡住', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const w = new World(seed, 0)
      run(w, 120)
      expect(w.sub.x).toBeGreaterThan(500)
      expect(w.terrain.sdf(w.sub.x, w.sub.y)).toBeGreaterThan(1)
    }
  })

  describe('手感：按下去很快有反應，放開很快停（不會黏黏的、一直飄）', () => {
    /** 只看推進器、壓艙水：把岩壁拿掉 */
    const open = (): World => {
      const w = new World(1, 0)
      w.terrain.sdf = () => 100
      return w
    }

    it('停著按 →：1 秒就超過 3 m/s，全速超過 6 m/s', () => {
      const w = open()
      w.sub.vx = 0
      w.sub.throttle = 0
      w.input.x = 1
      run(w, 1)
      expect(w.sub.vx).toBeGreaterThan(3)
      run(w, 10)
      expect(w.sub.vx).toBeGreaterThan(6)
    })

    it('巡航中按 ←：1 秒內開始倒退', () => {
      const w = open()
      run(w, 10)
      expect(w.sub.vx).toBeGreaterThan(4)
      w.input.x = -1
      run(w, 1)
      expect(w.sub.vx).toBeLessThan(0)
    })

    it('全速放開：4 秒內停下來，滑不到 10 公尺', () => {
      const w = open()
      w.input.x = 1
      run(w, 10)
      w.input.x = 0
      const x0 = w.sub.x
      run(w, 4)
      expect(w.sub.vx).toBeLessThan(0.25)
      expect(w.sub.x - x0).toBeLessThan(10)
    })

    it('按 ↑：半秒就往上，2 秒升 2 公尺以上；放開以後 1.5 秒內停，不會再飄 1 公尺', () => {
      const w = open()
      w.input.x = 1e-4 // 手動，但不推進
      w.input.y = 1
      const y0 = w.sub.y
      run(w, 0.5)
      expect(w.sub.vy).toBeGreaterThan(0.8)
      run(w, 1.5)
      expect(w.sub.y - y0).toBeGreaterThan(2)
      w.input.y = 0
      const y1 = w.sub.y
      run(w, 1.5)
      expect(Math.abs(w.sub.vy)).toBeLessThan(0.1)
      expect(w.sub.y - y1).toBeLessThan(1)
    })
  })

  it('自動聲納每 autoEvery 秒一次；手動發太密會被擋掉', () => {
    const w = new World(1, 0)
    run(w, 11)
    expect(w.pingCount).toBe(3) // 0.8、5.8、10.8 秒
    expect(w.ping()).toBe(false) // 剛發過
    run(w, 0.5)
    expect(w.ping()).toBe(true)
    expect(w.pingCount).toBe(4)
  })

  it('ping 太舊就丟掉', () => {
    const w = new World(1, 0)
    w.autoPing = false
    w.ping()
    run(w, 3)
    expect(w.pings.length).toBe(1)
    run(w, 6)
    expect(w.pings.length).toBe(0)
  })

  it('手動操作會蓋過自動駕駛，放開一陣子再交回去', () => {
    const w = new World(1, 0)
    run(w, 2)
    w.input.x = -1
    run(w, 6)
    expect(w.autopilot).toBe(false)
    expect(w.sub.vx).toBeLessThan(0)
    w.input.x = 0
    run(w, World.MANUAL_HOLD + 0.5)
    expect(w.autopilot).toBe(true)
  })

  it('撞到岩壁會被推出來，不會穿過去', () => {
    const w = new World(2, 0)
    run(w, 1)
    w.input.y = 1 // 一直往上
    let worst = Infinity
    for (let k = 0; k < 60 * 25; k++) {
      w.step(1 / 60)
      worst = Math.min(worst, w.terrain.sdf(w.sub.x, w.sub.y))
    }
    expect(worst).toBeGreaterThan(0.5)
  })
})
