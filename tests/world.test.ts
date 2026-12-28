import { describe, expect, it } from 'vitest'
import { planLevel } from '../src/core/level/plan'
import { RANGE } from '../src/core/sonar'
import { Camera } from '../src/core/camera'
import { HITBOX, toWorld } from '../src/core/sub'
import { CHUNK_HM, CHUNK_M, Y0 } from '../src/core/terrain'
import { PING_BUF, PING_CHARGE, TOP_LIFT, TOP_SPEED, TURN_HOLD, TURN_T, TURN_V, World } from '../src/core/world'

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

/** 碰撞框（畫面上的姿勢，含俯仰、朝左朝右）離岩石最近多遠；負的 = 陷進岩石 */
const clearance = (w: World): number => {
  const p = w.pose()
  const at = { x: 0, y: 0 }
  let m = Infinity
  for (const [u, v, r] of HITBOX) {
    toWorld(p, u, v, at)
    m = Math.min(m, w.terrain.sdf(at.x, at.y) - r)
  }
  return m
}

/** 關卡模式、四周都是水（沒有危險）：測轉身用 */
const openLevel = (): World => {
  const plan = planLevel(1)
  plan.vents = []
  plan.volcanoes = []
  plan.zones = []
  // 帶電的礦石區也拿掉：測試換掉了地形的形狀，岩石的種類還是照第 1 關（剛好在帶電礦石區裡的話一碰到牆就跳電）
  plan.charges = []
  const w = new World(1, 0, plan)
  w.autoPing = false
  w.terrain.sdf = () => 100
  w.terrain.normal = (_x, _y, o) => {
    o.x = 0
    o.y = 1
  }
  w.teleport(0, 0, 1)
  return w
}

/** 用函數當地形（正的是水）：法向量照數值微分算 */
const mockTerrain = (w: World, sdf: (x: number, y: number) => number): void => {
  w.terrain.sdf = sdf
  w.terrain.normal = (x, y, o) => {
    const e = 0.05
    const gx = sdf(x + e, y) - sdf(x - e, y)
    const gy = sdf(x, y + e) - sdf(x, y - e)
    const n = Math.hypot(gx, gy) || 1
    o.x = gx / n
    o.y = gy / n
  }
}

/** 船身加指揮塔的上下中間（局部座標）：自動駕駛把它對準通道的中線 */
const BODY_MID = 3.9

describe('世界', () => {
  it('自動駕駛一直往前開（巡航大約 10 m/s），不會卡住', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const w = new World(seed, 0)
      run(w, 120)
      expect(w.sub.x).toBeGreaterThan(1000)
      expect(w.terrain.sdf(w.sub.x, w.sub.y)).toBeGreaterThan(1)
    }
    // 五個種子各開 120 秒，沿路要算一公里多的地形：單獨跑 10 秒，整套測試一起跑、電腦忙的時候會超過 20 秒
  }, 60_000)

  /**
   * 手感（world.ts 的 THRUST、LIFT）：全速大約 21 m/s（TOP_SPEED），升降最快大約 11 m/s（TOP_LIFT）。
   * 很快就能衝起來，所以「放開以後多快停、滑多遠」最重要：要停得住、停在想要的地方
   */
  describe('手感：按下去很快有反應，放開很快停（不會黏黏的、一直飄）', () => {
    /** 只看推進器、壓艙水：把岩壁拿掉 */
    const open = (): World => {
      const w = new World(1, 0)
      w.terrain.sdf = () => 100
      return w
    }

    it('停著按 →：半秒超過全速的四成，1 秒超過八成，全速大約 21 m/s', () => {
      expect(TOP_SPEED).toBeGreaterThan(19)
      expect(TOP_LIFT).toBeGreaterThan(10)
      const w = open()
      w.sub.vx = 0
      w.sub.throttle = 0
      w.input.x = 1
      run(w, 0.5)
      expect(w.sub.vx).toBeGreaterThan(0.4 * TOP_SPEED)
      run(w, 0.5)
      expect(w.sub.vx).toBeGreaterThan(0.8 * TOP_SPEED)
      run(w, 10)
      expect(w.sub.vx).toBeGreaterThan(TOP_SPEED - 0.5)
      expect(w.sub.vx).toBeLessThan(TOP_SPEED + 0.5)
    })

    it('巡航中按 ←：1 秒內開始倒退，倒車也能全速', () => {
      const w = open()
      run(w, 10)
      expect(w.sub.vx).toBeGreaterThan(9)
      w.input.x = -1
      run(w, 1)
      expect(w.sub.vx).toBeLessThan(0)
      run(w, 3)
      expect(w.sub.vx).toBeLessThan(-0.9 * TOP_SPEED)
    })

    it('全速（約 21 m/s）放開：4.5 秒內停下來（不到 0.25 m/s），滑不到 14 公尺', () => {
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
      it(`按 ${name}：0.25 秒就超過 2.5 m/s，2 秒走 12 公尺以上；放開以後 2 秒內停，最多再飄 2.6 公尺`, () => {
        const w = open()
        w.input.x = 1e-4 // 手動，但不推進
        w.input.y = dir
        const y0 = w.sub.y
        run(w, 0.25)
        expect(w.sub.vy * dir).toBeGreaterThan(2.5)
        run(w, 1.75)
        expect((w.sub.y - y0) * dir).toBeGreaterThan(12)
        w.input.y = 0
        const y1 = w.sub.y
        let drift = 0
        for (let k = 0; k < 120; k++) {
          w.step(1 / 60)
          drift = Math.max(drift, (w.sub.y - y1) * dir)
        }
        expect(Math.abs(w.sub.vy)).toBeLessThan(0.1)
        expect(drift).toBeLessThan(2.6)
      })
    }
  })

  it('自動聲納每 autoEvery 秒一次；發完要充 PING_CHARGE 秒才能再發（聲納罩暗下來慢慢亮回來），快充好的時候按會等充好自動發', () => {
    expect([PING_CHARGE, PING_BUF]).toEqual([3, 0.4]) // 下面的時間照這兩個排
    const w = new World(1, 0)
    run(w, 11)
    expect(w.pingCount).toBe(3) // 0.8、5.8、10.8 秒
    expect(w.ping()).toBe(false) // 剛發過，還在充
    expect(w.pose().sonar).toBeLessThan(0.15) // 聲納罩暗下來
    run(w, 2.3) // 13.3 秒：還差 0.5 秒（比 PING_BUF 多）
    expect(w.pose().sonar).toBeGreaterThan(0.8)
    expect(w.ping()).toBe(false) // 不記
    run(w, 0.6)
    expect(w.pingCount).toBe(3) // 充好了也不會自己發
    expect(w.pose().sonar).toBe(1)
    expect(w.ping()).toBe(true) // 13.9 秒
    run(w, 2.8) // 16.7 秒：還差 0.2 秒
    expect(w.ping()).toBe(false) // 先記著
    expect(w.pingCount).toBe(4)
    run(w, 0.3)
    expect(w.pingCount).toBe(5) // 充好馬上發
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
      for (let j = Math.floor((w.sub.y - RANGE - Y0) / CHUNK_HM); j <= Math.floor((w.sub.y + RANGE - Y0) / CHUNK_HM); j++) {
        expect(w.terrain.has(k, j), `第 ${k} 欄第 ${j} 排`).toBe(true)
      }
    }
    // 起點早就丟掉了
    for (let j = -2; j < 8; j++) expect(w.terrain.has(0, j)).toBe(false)
    expect(most).toBeLessThanOrEqual(26 * 7)
  })

  it('有背景執行緒在算地形的時候，開得快就往前多要幾塊（背景執行緒有更多時間算，開到的時候已經好了）', () => {
    const asked = (vx: number): { max: number; x: number } => {
      const w = new World(1, 0)
      const sent: number[] = []
      w.terrain.farm = { room: () => 99, send: (k) => void sent.push(k) }
      w.sub.vx = vx
      w.step(1 / 60)
      return { max: Math.max(...sent), x: w.sub.x }
    }
    const slow = asked(0)
    const fast = asked(20)
    // 停著：只要到聲納範圍前面 60 公尺；一秒 20 公尺：再往前多 100 公尺左右
    expect(slow.max).toBeLessThanOrEqual(Math.floor((slow.x + RANGE + 61) / CHUNK_M))
    expect(fast.max).toBeGreaterThanOrEqual(Math.floor((fast.x + RANGE + 60 + 90) / CHUNK_M))
  })

  it('丟掉的地形再回去看，算出來跟原本的一樣', () => {
    const w = new World(2, 0)
    w.autoPing = false
    const before: number[] = []
    for (let y = -30; y <= 30; y += 3) before.push(w.terrain.sdf(10, y))
    run(w, 90)
    expect(w.terrain.loadedAt(10, 0)).toBe(false)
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
