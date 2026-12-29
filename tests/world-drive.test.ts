/** 世界：碰撞、駕駛、轉身、卡住（其他的在 world.test.ts） */
import { describe, expect, it } from 'vitest'
import { Camera } from '../src/core/camera'
import { HITBOX, toWorld } from '../src/core/sub'
import { TURN_HOLD, TURN_T, TURN_V, World } from '../src/core/world'
import { BODY_MID, clearance, mockTerrain, openLevel, run, runWith } from './world-util'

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

describe('世界：轉身', () => {
  it(`停著按住 ←：${TURN_HOLD} 秒後開始轉，${TURN_T} 秒轉完；轉的時候船身變短再反過來，燈暫時看不到`, () => {
    const w = openLevel()
    let kMin = 1
    let lampOff = false
    let turnedAt = NaN
    runWith(w, TURN_HOLD + TURN_T + 0.5, 1 / 60, () => {
      w.input.x = -1
      w.input.y = 1e-4
      if (w.sub.face < 0 && Number.isNaN(turnedAt)) turnedAt = w.t
      kMin = Math.min(kMin, Math.abs(w.sub.k))
      if (!w.lamp) lampOff = true
    })
    expect(turnedAt).toBeGreaterThan(TURN_HOLD - 0.05)
    expect(turnedAt).toBeLessThan(TURN_HOLD + 0.2)
    expect(kMin).toBeLessThan(0.1)
    expect(lampOff).toBe(true)
    expect(w.sub.face).toBe(-1)
    expect(w.sub.k).toBe(-1)
    expect(w.lamp).toBe(true)
    // 船頭在原點的左邊、船尾在右邊
    const p = w.pose()
    const nose = { x: 0, y: 0 }
    const tail = { x: 0, y: 0 }
    toWorld(p, 14, 0, nose)
    toWorld(p, -16, 0, tail)
    expect(nose.x).toBeLessThan(p.x - 10)
    expect(tail.x).toBeGreaterThan(p.x + 10)
  })

  it('轉身是在水裡真的轉過去：船頭或船尾轉向鏡頭（兩種都會出現），轉完回到正側面', () => {
    const w = openLevel()
    const seen = new Set<number>()
    for (let n = 0; n < 6; n++) {
      // 每次往反方向按住到轉完
      const dir = w.sub.face > 0 ? -1 : 1
      let kzMax = 0
      runWith(w, TURN_HOLD + TURN_T + 0.4, 1 / 60, () => {
        w.input.x = dir
        w.input.y = 1e-4
        if (Math.abs(w.sub.kz) > Math.abs(kzMax)) kzMax = w.sub.kz
        // 偏航角：cos² + sin² = 1
        expect(w.sub.k ** 2 + w.sub.kz ** 2).toBeCloseTo(1, 6)
      })
      expect(w.sub.face).toBe(dir)
      expect(Math.abs(kzMax)).toBeGreaterThan(0.95)
      seen.add(Math.sign(kzMax))
      expect(w.sub.kz).toBe(0)
      expect(w.pose().kz).toBe(0)
      runWith(w, 1, 1 / 60, () => (w.input.x = w.input.y = 1e-4))
    }
    expect(seen.size).toBe(2)
  })

  it('短短按一下 ← 只是倒車（對準、震冰），不會轉身', () => {
    const w = openLevel()
    runWith(w, TURN_HOLD * 0.7, 1 / 60, () => {
      w.input.x = -1
      w.input.y = 1e-4
    })
    runWith(w, 2, 1 / 60, () => {
      w.input.x = 1e-4
      w.input.y = 1e-4
    })
    expect(w.sub.face).toBe(1)
    expect(w.sub.k).toBe(1)
    // 全速前後一直切換（震冰）也不會轉身
    for (let k = 0; k < 6; k++) {
      runWith(w, 0.35, 1 / 60, () => (w.input.x = 1))
      runWith(w, 0.4, 1 / 60, () => (w.input.x = -1))
    }
    expect(w.sub.face).toBe(1)
  })

  it(`全速往右的時候按住 ←：先煞車，慢到 ${TURN_V} m/s 以下才轉`, () => {
    const w = openLevel()
    runWith(w, 4, 1 / 60, () => {
      w.input.x = 1
      w.input.y = 1e-4
    })
    expect(w.sub.vx).toBeGreaterThan(10)
    let vAtTurn = NaN
    runWith(w, 5, 1 / 60, () => {
      w.input.x = -1
      if (w.sub.face < 0 && Number.isNaN(vAtTurn)) vAtTurn = w.sub.vx
    })
    expect(vAtTurn).toBeLessThan(TURN_V)
    expect(w.sub.face).toBe(-1)
  })

  it('朝左往左開：跟朝右一樣快；往上的時候船頭（左邊）抬起來；鏡頭往左邊多看一點', () => {
    const w = openLevel()
    w.teleport(0, 0, -1)
    runWith(w, 4, 1 / 60, () => {
      w.input.x = -1
      w.input.y = 1
    })
    expect(w.sub.face).toBe(-1)
    expect(w.sub.vx).toBeLessThan(-10)
    const p = w.pose()
    const nose = { x: 0, y: 0 }
    const tail = { x: 0, y: 0 }
    toWorld(p, 14, 0, nose)
    toWorld(p, -16, 0, tail)
    expect(nose.y).toBeGreaterThan(tail.y + 1)
    expect(w.cam.x).toBeLessThan(w.sub.x)
    // 鏡頭的偏移左右對稱
    const a = { x: 0, y: 0 }
    const b = { x: 0, y: 0 }
    Camera.anchor(0, 0, 200, 56, a, 1)
    Camera.anchor(0, 0, 200, 56, b, -1)
    expect(b.x).toBeCloseTo(-a.x, 6)
    expect(b.y).toBe(a.y)
  })

  it('碰撞框跟著翻過來：朝左的時候船尾在右邊，右邊 17.5 公尺的牆會碰到（朝右的時候碰不到）', () => {
    for (const face of [1, -1]) {
      const w = openLevel()
      mockTerrain(w, (x) => 17.5 - x)
      w.teleport(0, 0, face)
      runWith(w, 0.5, 1 / 60, () => {
        w.input.x = 1e-4
        w.input.y = 1e-4
      })
      if (face > 0) expect(Math.abs(w.sub.x)).toBeLessThan(0.05)
      else expect(w.sub.x).toBeLessThan(-0.1)
      expect(clearance(w)).toBeGreaterThan(-0.3)
    }
  })
})

describe('世界：卡住', () => {
  it('擠進比船還窄的楔形縫（上下兩面牆夾住）：不會亂跳，退得出來', () => {
    const w = openLevel()
    const top = (x: number): number => 14 - 0.35 * Math.max(0, x)
    const bot = (x: number): number => -6 + 0.35 * Math.max(0, x)
    mockTerrain(w, (x, y) => Math.min(top(x) - y, y - bot(x)) * 0.94)
    w.teleport(-30, 2, 1)
    let jump = 0
    const drive = (ix: number, iy: number, sec: number): void =>
      runWith(w, sec, 1 / 30, () => {
        const x = w.sub.x
        const y = w.sub.y
        w.input.x = ix || 1e-4
        w.input.y = iy || 1e-4
        jump = Math.max(jump, Math.hypot(w.sub.x - x, w.sub.y - y))
      })
    drive(1, 0, 8)
    drive(1, 1, 3)
    const x0 = w.sub.x
    drive(-1, 0, 3)
    expect(w.sub.x).toBeLessThan(x0 - 15)
    expect(jump).toBeLessThan(1)
  })

  it('真的動不了（往哪邊動一點都陷得更深）：按著方向鍵 1 秒多，搬到附近比較空的地方', () => {
    const w = openLevel()
    // 水：剛好船形的洞（比船小一點，陷 0.15 公尺：不到要直接推出來的深度）∪ 上面 2 公尺一個比船大的洞
    mockTerrain(w, (x, y) => {
      let m = -50
      for (const [u, v, r] of HITBOX) m = Math.max(m, r - 0.15 - Math.hypot(x - u, y - v), r + 0.5 - Math.hypot(x - u, y - 2 - v))
      return m
    })
    w.teleport(0, 0, 1)
    expect(w.unstuck).toBe(0)
    runWith(w, 2.5, 1 / 60, () => {
      w.input.x = 1
      w.input.y = 1e-4
    })
    expect(w.unstuck).toBeGreaterThanOrEqual(1)
    expect(w.sub.y).toBeGreaterThan(1)
    expect(clearance(w)).toBeGreaterThan(-0.2)
  })

  it('只是頂著牆推（往後退得開）：不會被搬走', () => {
    const w = openLevel()
    mockTerrain(w, (x) => 20 - x)
    runWith(w, 5, 1 / 60, () => {
      w.input.x = 1
      w.input.y = 1e-4
    })
    expect(w.unstuck).toBe(0)
    expect(w.sub.x).toBeGreaterThan(3)
  })
})
