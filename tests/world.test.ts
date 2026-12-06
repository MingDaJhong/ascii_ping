import { describe, expect, it } from 'vitest'
import { planLevel } from '../src/core/level/plan'
import { RANGE } from '../src/core/sonar'
import { HITBOX } from '../src/core/sub'
import { CHUNK_M } from '../src/core/terrain'
import { World } from '../src/core/world'

const run = (w: World, s: number): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) w.step(1 / 60)
}

/** 跑 s 秒，每一步先叫 each（操作、量東西） */
const runWith = (w: World, s: number, dt: number, each: () => void): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) {
    each()
    w.step(dt)
  }
}

/** 碰撞框（畫面上的姿勢，含俯仰）離岩石最近多遠；負的 = 陷進岩石 */
const clearance = (w: World): number => {
  const p = w.pose()
  const c = Math.cos(p.pitch)
  const sn = Math.sin(p.pitch)
  let m = Infinity
  for (const [u, v, r] of HITBOX) m = Math.min(m, w.terrain.sdf(p.x + u * c - v * sn, p.y + u * sn + v * c) - r)
  return m
}

/** 船身加指揮塔的上下中間（局部座標）：自動駕駛把它對準通道的中線 */
const BODY_MID = 3.9

describe('世界', () => {
  it('自動駕駛一直往前開（巡航大約 9 m/s），不會卡住', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const w = new World(seed, 0)
      run(w, 120)
      expect(w.sub.x).toBeGreaterThan(900)
      expect(w.terrain.sdf(w.sub.x, w.sub.y)).toBeGreaterThan(1)
    }
  })

  /**
   * 手感（world.ts 的 THRUST 16、LIFT 8.6）：全速大約 13 m/s，升降最快大約 7 m/s。
   * 很快就能衝起來，所以「放開以後多快停、滑多遠」最重要：要停得住、停在想要的地方
   */
  describe('手感：按下去很快有反應，放開很快停（不會黏黏的、一直飄）', () => {
    /** 只看推進器、壓艙水：把岩壁拿掉 */
    const open = (): World => {
      const w = new World(1, 0)
      w.terrain.sdf = () => 100
      return w
    }

    it('停著按 →：半秒超過 3 m/s，1 秒超過 6 m/s，全速大約 13 m/s', () => {
      const w = open()
      w.sub.vx = 0
      w.sub.throttle = 0
      w.input.x = 1
      run(w, 0.5)
      expect(w.sub.vx).toBeGreaterThan(3)
      run(w, 0.5)
      expect(w.sub.vx).toBeGreaterThan(6)
      run(w, 10)
      expect(w.sub.vx).toBeGreaterThan(12.5)
      expect(w.sub.vx).toBeLessThan(13.5)
    })

    it('巡航中按 ←：1 秒內開始倒退，倒車也能全速', () => {
      const w = open()
      run(w, 10)
      expect(w.sub.vx).toBeGreaterThan(8)
      w.input.x = -1
      run(w, 1)
      expect(w.sub.vx).toBeLessThan(0)
      run(w, 3)
      expect(w.sub.vx).toBeLessThan(-12)
    })

    it('全速（約 13 m/s）放開：4.5 秒內停下來（不到 0.25 m/s），滑不到 14 公尺', () => {
      const w = open()
      w.input.x = 1
      run(w, 10)
      w.input.x = 0
      const x0 = w.sub.x
      run(w, 4.5)
      expect(w.sub.vx).toBeLessThan(0.25)
      expect(w.sub.x - x0).toBeLessThan(14)
      run(w, 3) // 放開 7.5 秒（還沒到 MANUAL_HOLD，自動駕駛還沒接手）
      expect(Math.abs(w.sub.vx)).toBeLessThan(0.05) // 最後真的停住，不會一直慢慢滑
    })

    for (const dir of [1, -1]) {
      const name = dir > 0 ? '↑' : '↓'
      it(`按 ${name}：0.25 秒就超過 1 m/s，2 秒走 7 公尺以上；放開以後 2 秒內停，最多再飄 2.5 公尺`, () => {
        const w = open()
        w.input.x = 1e-4 // 手動，但不推進
        w.input.y = dir
        const y0 = w.sub.y
        run(w, 0.25)
        expect(w.sub.vy * dir).toBeGreaterThan(1)
        run(w, 1.75)
        expect((w.sub.y - y0) * dir).toBeGreaterThan(7)
        w.input.y = 0
        const y1 = w.sub.y
        let drift = 0
        for (let k = 0; k < 120; k++) {
          w.step(1 / 60)
          drift = Math.max(drift, (w.sub.y - y1) * dir)
        }
        expect(Math.abs(w.sub.vy)).toBeLessThan(0.1)
        expect(drift).toBeLessThan(2.5)
      })
    }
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

describe('世界：產生', () => {
  it('同一個種子、同樣的操作：每一步都一模一樣（潛水艇、鏡頭、ping、魚、氣泡）', () => {
    const play = (): World => {
      const w = new World(4, 0)
      for (let k = 0; k < 60 * 30; k++) {
        // 決定性的操作：一陣子手動、一陣子放開
        w.input.x = k % 600 < 120 ? -1 : 0
        w.input.y = k % 400 < 60 ? 1 : 0
        w.step(1 / 60)
      }
      return w
    }
    const a = play()
    const b = play()
    expect([a.sub.x, a.sub.y, a.sub.vx, a.sub.vy, a.sub.pitch]).toEqual([b.sub.x, b.sub.y, b.sub.vx, b.sub.vy, b.sub.pitch])
    expect([a.cam.x, a.cam.y]).toEqual([b.cam.x, b.cam.y])
    expect([a.pingCount, a.fishN, a.bubbles.n, a.blips.n]).toEqual([b.pingCount, b.fishN, b.bubbles.n, b.blips.n])
  })

  it('不同的種子，地形不一樣', () => {
    const a = new World(1, 0)
    const b = new World(2, 0)
    let diff = 0
    for (let x = 0; x < 300; x += 7) {
      for (let y = -40; y <= 40; y += 5) if (Math.abs(a.terrain.sdf(x, y) - b.terrain.sdf(x, y)) > 0.5) diff++
    }
    expect(diff).toBeGreaterThan(200)
  })

  it('自由探索：潛水艇從通道上出發（四周都有空間），往前巡航、自動駕駛、自動聲納開著', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const x0 of [0, 500, -300]) {
        const w = new World(seed, x0)
        expect(clearance(w), `種子 ${seed} x ${x0}`).toBeGreaterThan(1)
        expect(w.sub.x).toBe(x0)
        expect(w.sub.vx).toBeGreaterThan(0)
        expect(w.autopilot).toBe(true)
        expect(w.autoPing).toBe(true)
      }
    }
  })

  it('關卡：潛水艇停在起點（速度 0、沒有自動駕駛），不操作就一直停在那裡', () => {
    const plan = planLevel(3)
    const w = new World(3, 0, plan)
    expect([w.sub.x, w.sub.y]).toEqual([plan.start.x, plan.start.y])
    expect([w.sub.vx, w.sub.vy]).toEqual([0, 0])
    expect(w.autopilot).toBe(false)
    expect(clearance(w)).toBeGreaterThan(1)
    run(w, 10)
    expect(Math.hypot(w.sub.x - plan.start.x, w.sub.y - plan.start.y)).toBeLessThan(0.2)
  })

  it('關卡：按過方向鍵再放開很久，潛水艇還是停在原地（不會被自由探索的自動駕駛接手開走）', () => {
    const w = new World(1, 0, planLevel(1))
    w.terrain.sdf = () => 100
    w.input.x = 1
    run(w, 0.5)
    w.input.x = 0
    run(w, 6)
    const x = w.sub.x
    run(w, World.MANUAL_HOLD + 4)
    expect(w.autopilot).toBe(false)
    expect(Math.abs(w.sub.x - x)).toBeLessThan(0.5)
  })

  it('魚和螺旋槳的氣泡都在海水裡（不會長在岩石裡）', () => {
    for (const seed of [1, 2, 3]) {
      const w = new World(seed, 0)
      for (let k = 1; k <= 60 * 40; k++) {
        w.step(1 / 60)
        if (k % 30 !== 0) continue
        for (let f = 0; f < w.fishN; f++) expect(w.terrain.sdf(w.fish[f].x, w.fish[f].y)).toBeGreaterThan(0)
        for (let b = 0; b < w.bubbles.n; b++) expect(w.terrain.sdf(w.bubbles.x[b], w.bubbles.y[b])).toBeGreaterThan(-0.3)
      }
    }
  })
})

describe('世界：地形', () => {
  it('一直往前開：聲納範圍裡的地形都先算好了，後面太遠的丟掉（記憶體不會一直變大）', () => {
    const w = new World(1, 0)
    w.autoPing = false
    let most = 0
    runWith(w, 120, 1 / 60, () => {
      most = Math.max(most, w.terrain.size)
    })
    expect(w.sub.x).toBeGreaterThan(800)
    for (let k = Math.floor((w.sub.x - RANGE) / CHUNK_M); k <= Math.floor((w.sub.x + RANGE) / CHUNK_M); k++) {
      expect(w.terrain.has(k), `第 ${k} 塊`).toBe(true)
    }
    expect(w.terrain.has(0)).toBe(false) // 起點早就丟掉了
    expect(most).toBeLessThanOrEqual(26)
  })

  it('丟掉的地形再回去看，算出來跟原本的一樣', () => {
    const w = new World(2, 0)
    w.autoPing = false
    const before: number[] = []
    for (let y = -30; y <= 30; y += 3) before.push(w.terrain.sdf(10, y))
    run(w, 90)
    expect(w.terrain.has(0)).toBe(false)
    const after: number[] = []
    for (let y = -30; y <= 30; y += 3) after.push(w.terrain.sdf(10, y))
    expect(after).toEqual(before)
  })
})

describe('世界：碰撞', () => {
  for (const dt of [1 / 60, 1 / 30]) {
    it(`全速往下、往上、斜著撞岩壁（每秒 ${Math.round(1 / dt)} 格）：碰撞框最多陷進去一點點，船身不會穿過岩石`, () => {
      for (const seed of [1, 2, 3, 4]) {
        const w = new World(seed, 0)
        w.autoPing = false
        run(w, 1)
        let worst = Infinity
        let body = Infinity
        const ram = (ix: number, iy: number, s: number): void =>
          runWith(w, s, dt, () => {
            w.input.x = ix || 1e-4
            w.input.y = iy || 1e-4
            worst = Math.min(worst, clearance(w))
            body = Math.min(body, w.terrain.sdf(w.sub.x, w.sub.y + BODY_MID))
          })
        ram(0, -1, 5)
        ram(0, 1, 6)
        ram(1, -1, 4)
        ram(-1, 1, 4)
        ram(1, 1, 4)
        expect(worst, `種子 ${seed}`).toBeGreaterThan(-0.8)
        expect(body, `種子 ${seed}`).toBeGreaterThan(1)
      }
    })
  }

  it('撞到的時候 bump 變大（HUD、聲音用），離開岩壁以後一秒內歸零', () => {
    const w = new World(1, 0)
    w.autoPing = false
    run(w, 1)
    let most = 0
    runWith(w, 5, 1 / 60, () => {
      w.input.x = 1e-4
      w.input.y = -1
      most = Math.max(most, w.bump)
    })
    expect(most).toBeGreaterThan(0.5)
    // 放開、交回自動駕駛：回到通道中間
    w.input.x = 0
    w.input.y = 0
    run(w, World.MANUAL_HOLD + 6)
    expect(clearance(w)).toBeGreaterThan(0.5)
    expect(w.bump).toBe(0)
  })

  it('全速頂著岩壁推：往牆裡的速度去掉，船頭一直貼在牆邊（不會越推越進去、也不會彈開）', () => {
    const w = new World(1, 0)
    w.autoPing = false
    w.terrain.sdf = (x) => 60 - x // 右邊一面直的牆
    w.terrain.normal = (_x, _y, o) => {
      o.x = -1
      o.y = 0
    }
    let lo = Infinity
    let hi = -Infinity
    let v = 0
    let n = 0
    runWith(w, 10, 1 / 60, () => {
      w.input.x = 1
      w.input.y = 1e-4
      if (w.t < 5) return
      const nose = w.sub.x + 16.4
      lo = Math.min(lo, nose)
      hi = Math.max(hi, nose)
      v += w.sub.vx
      n++
    })
    expect(hi).toBeLessThan(60.8)
    expect(lo).toBeGreaterThan(59)
    expect(Math.abs(v / n)).toBeLessThan(0.1)
  })

  it('一步太長（卡一下）也只算 0.1 秒：不會一下子穿過岩壁', () => {
    const w = new World(1, 0)
    const t0 = w.t
    const x0 = w.sub.x
    w.step(5)
    expect(w.t - t0).toBeCloseTo(0.1, 9)
    expect(w.sub.x - x0).toBeLessThan(1.5)
    w.step(-1)
    expect(w.t - t0).toBeCloseTo(0.1, 9)
  })
})

describe('世界：駕駛', () => {
  it('自動駕駛照通道開：120 秒都不會碰到岩壁，船身中間離通道中線平均不到 1 公尺', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const w = new World(seed, 0)
      w.autoPing = false
      let worst = Infinity
      let err = 0
      let n = 0
      runWith(w, 120, 1 / 60, () => {
        worst = Math.min(worst, clearance(w))
        if (w.t > 3) {
          err += Math.abs(w.sub.y + BODY_MID - w.terrain.pathY(w.sub.x))
          n++
        }
      })
      expect(worst, `種子 ${seed}`).toBeGreaterThan(0.8)
      expect(err / n, `種子 ${seed}`).toBeLessThan(1)
    }
  })

  it('手動開到別的地方，放開以後自動駕駛把潛水艇開回通道、繼續往前', () => {
    const w = new World(3, 0)
    w.autoPing = false
    run(w, 2)
    w.input.x = -1
    w.input.y = -1
    run(w, 4)
    w.input.x = 0
    w.input.y = 0
    run(w, World.MANUAL_HOLD + 8)
    expect(w.autopilot).toBe(true)
    expect(w.sub.vx).toBeGreaterThan(3)
    expect(Math.abs(w.sub.y + BODY_MID - w.terrain.pathY(w.sub.x))).toBeLessThan(1.5)
  })

  it('自動駕駛被擋住（推不動超過 2.5 秒）：倒車一下再試，不會一直頂著牆，也不會穿過去', () => {
    const w = new World(1, 0)
    w.autoPing = false
    const wall = w.sub.x + 40
    w.terrain.sdf = (x) => wall - x
    w.terrain.normal = (_x, _y, o) => {
      o.x = -1
      o.y = 0
    }
    let backs = 0
    let backing = false
    let nose = -Infinity
    runWith(w, 30, 1 / 60, () => {
      const b = w.sub.vx < -0.5
      if (b && !backing) backs++
      backing = b
      nose = Math.max(nose, w.sub.x + 16.4)
    })
    expect(w.autopilot).toBe(true)
    expect(backs).toBeGreaterThanOrEqual(3)
    expect(nose).toBeLessThan(wall + 0.8)
  })

  it('升降的時候船頭跟著抬起、壓低，但最多 0.14 弧度（約 8°）', () => {
    const w = new World(1, 0)
    w.terrain.sdf = () => 100
    let up = 0
    let down = 0
    runWith(w, 3, 1 / 60, () => {
      w.input.x = 1e-4
      w.input.y = 1
      up = Math.max(up, w.sub.pitch)
    })
    runWith(w, 3, 1 / 60, () => {
      w.input.x = 1e-4
      w.input.y = -1
      down = Math.min(down, w.sub.pitch)
    })
    expect(up).toBeGreaterThan(0.1)
    expect(up).toBeLessThanOrEqual(0.14)
    expect(down).toBeLessThan(-0.1)
    expect(down).toBeGreaterThanOrEqual(-0.14)
  })

  it('畫面用的姿勢（pose）只是輕輕浮動，不會改到潛水艇真正的位置', () => {
    const w = new World(1, 0)
    w.terrain.sdf = () => 100
    w.input.x = 1e-4
    run(w, 1)
    for (let k = 0; k < 300; k++) {
      w.step(1 / 60)
      const y = w.sub.y
      const p = w.pose()
      expect(Math.abs(p.y - y)).toBeLessThan(0.23)
      expect(p.x).toBe(w.sub.x)
      expect(w.sub.y).toBe(y)
    }
  })
})
