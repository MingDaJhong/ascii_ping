/** 世界：手感、聲納、自動駕駛、產生、地形先算好（撞岩壁、轉身、卡住在 world-drive.test.ts，兩個檔案同時跑） */
import { describe, expect, it } from 'vitest'
import { planLevel } from '../src/core/level/plan'
import { RANGE } from '../src/core/sonar'
import { CHUNK_HM, CHUNK_M, Y0 } from '../src/core/terrain'
import { PING_BUF, PING_CHARGE, TOP_LIFT, TOP_SPEED, World } from '../src/core/world'
import { clearance, run, runWith } from './world-util'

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
