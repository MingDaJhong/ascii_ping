/**
 * 千眼（core/level/eyes.ts）的行為。規則只有一句：聲納是你的眼睛，也是牠的耳朵。
 *   吵兩次才會追、游去聲音發出來的地方，比船快、逃不掉；咬完留一隻小眼睛跟著船，停下來、關聲納、關燈才甩得掉。
 *   一關咬滿四次（哪一隻咬的都算、修船不會消）就處決：抓著船咬穿、要大修，那一隻吃飽了不再理船（maul.ts）。
 *   眼睛張開著就看得到探照燈（閉著眼睛睡著才沒反應）；同一時間只會醒一隻。
 *   隔著岩石聲音變小（只有牠的小孩的叫聲例外），聲納掃不到牠的話只是讓牠慢慢警覺起來；耳朵是慢慢變尖的，圖標上的線不會突然跳。
 *   怕燙：身體燙散，正在追的忍著繼續跟，還在找的逃回窩裡養傷。不會突然不見（使用者回報過）。
 * 大部分在一大片水裡測（pond：一隻睡在 (0, 0)，船停在旁邊），只看規則；真的關卡裡的在 eyes-level.test.ts，一隻開到底的在 drive.test.ts，
 * 有小孩的在 gem.test.ts，被處決以後怎麼修在 fault.test.ts
 */
import { describe, expect, it } from 'vitest'
import { newVentNow, ventNow } from '../../src/core/level/env'
import { BITES, EYE, type Eyes, KIN_R, LOUD_V, MOOD, NBUB, NOISE_R, noiseOf, seenV } from '../../src/core/level/eyes'
import type { Lair } from '../../src/core/level/lair'
import { GRIP } from '../../src/core/level/maul'
import { BODY_MID, type Box, type LevelPlan, planLevel, type Vent } from '../../src/core/level/plan'
import { resume, snapshot } from '../../src/core/level/progress'
import { Blips } from '../../src/core/ocean'
import { type Ping, RANGE, SPEED } from '../../src/core/sonar'
import { BITE_DENT, PING_CHARGE, World } from '../../src/core/world'
import { run, until } from './util'

const WIDE: Box = { x0: -4000, x1: 4000, y0: -900, y1: 900 }
/** 窩在 (x, 0)：上面 30 公尺有一條橫的水路（頭朝上睡）。hall：整個都是地盤的大洞窟 */
const nest = (x: number, box = WIDE, hall: Box | null = box): Lair => ({
  x, y: 0, s0: 0, s1: 400, turf: [box], hall, seed: 5, home: 3, nook: { x, y: -15 },
  nodes: [{ x: x - 200, y: 30 }, { x, y: 30 }, { x: x + 200, y: 30 }, { x, y: 0 }], links: [[1], [0, 2, 3], [1], [1]],
})

const BASE = planLevel(1)
/** 一大片水，一隻千眼睡在 (0, 0)，船關著燈停在 (x, y) */
function pond(x: number, y: number, o: Partial<LevelPlan> = {}): { w: World; e: Eyes } {
  const w = new World(1, 0, { ...BASE, vents: [], volcanoes: [], floes: [], veils: [], zones: [], charges: [], cliffs: [], caches: [], lairs: [nest(0)], ...o }, true)
  const T = w.terrain
  T.sdf = T.sdfLoaded = () => 100
  T.loadedAt = () => true
  T.prefetch = () => {}
  T.normal = (_x, _y, n) => {
    n.x = 0
    n.y = 1
  }
  w.autoPing = false
  w.sub.light = false
  w.teleport(x, y)
  return { w, e: w.level!.eyes[0] }
}

/** 一道直的牆，從 x = a 到 b */
function slab(w: World, a: number, b: number): void {
  w.terrain.sdf = w.terrain.sdfLoaded = (x) => Math.max(a - x, x - b)
}

/** 放開方向鍵、發兩次聲納（充電要 3 秒）：把牠叫醒 */
function wake(w: World): void {
  expect(w.ping()).toBe(true)
  run(w, PING_CHARGE + 0.1)
  expect(w.ping()).toBe(true)
}

/** 叫醒牠、停著讓牠咬一口 */
function bite(w: World, e: Eyes): void {
  wake(w)
  expect(until(w, 15, () => e.bites === 1)).toBe(true)
}
const ahead = (w: World) => (): void => void (w.input.x = 1)

describe('千眼：聽', () => {
  it('第一聲聲納只睜開幾隻眼睛，慢慢游去那裡找；船已經走了、沒有再吵牠就回去睡。再一聲才整團醒過來追', () => {
    const { w, e } = pond(60, 0)
    run(w, 1)
    expect(e.state).toBe(EYE.SLEEP)
    w.ping()
    run(w, 2.2)
    expect(e.state).toBe(EYE.STIR)
    expect(e.awake).toBeGreaterThan(0.1)
    expect(e.awake).toBeLessThan(0.5)
    w.teleport(-120, -80)
    let near = Infinity
    let top = 0
    expect(until(w, 60, () => e.state === EYE.SLEEP, () => {
      near = Math.min(near, Math.hypot(e.x - 60, e.y - BODY_MID))
      if (e.state === EYE.HUNT) top++
    })).toBe(true)
    expect(near).toBeLessThan(8)
    expect([top, e.bites]).toEqual([0, 0])
    w.teleport(60, 0)
    wake(w)
    expect(until(w, 3, () => e.state === EYE.HUNT)).toBe(true)
    expect(e.awake).toBeGreaterThan(0.8)
  })

  it('聲納掃到牠的那一下：牠聽到你，你也看得到牠（回波）；範圍以外的兩邊都不知道', () => {
    const far = pond(RANGE + 25, 0)
    far.w.ping()
    run(far.w, 3)
    expect([far.e.state, far.e.alertAt(far.w.t)]).toEqual([EYE.SLEEP, 0])
    const { e } = pond(60, 0)
    const blips = new Blips()
    const p = (shade: number): Ping => ({ ox: 60, oy: 0, sx: 60, sy: 0, t0: 0, shade: () => shade }) as unknown as Ping
    // 躲在岩石後面：沒有回波，也還吵不醒（隔著岩石聽得到多少是下一條）
    e.pinged(p(0.2), 0, RANGE, blips)
    expect([e.state, blips.n]).toEqual([EYE.SLEEP, 0])
    e.pinged(p(1), 0, RANGE, blips)
    expect(e.state).toBe(EYE.STIR)
    expect(blips.n).toBeGreaterThan(3)
  })

  it('隔著岩石、聲納掃不到牠：牠還是聽得到一點（使用者要的：一牆之隔看一次地形沒事，不能一直發）。牆越厚、離越遠，要越多聲才醒；再厚就完全聽不到', () => {
    /** 船在 x，中間一道 a～b 的牆，三秒發一聲：第幾聲牠才有反應（九聲都沒有 = 0） */
    const wakes = (x: number, a: number, b: number): number => {
      const { w, e } = pond(x, 0)
      slab(w, a, b)
      run(w, 0.5)
      for (let n = 1; n <= 9; n++) {
        w.ping()
        run(w, PING_CHARGE + 0.1)
        if (e.state !== EYE.SLEEP) return n
      }
      return 0
    }
    const n = [wakes(32, 16, 18), wakes(45, 22, 28), wakes(60, 20, 36), wakes(100, 20, 50), wakes(140, 20, 80)]
    expect(n).toEqual([1, 2, 3, 4, 0])
  })

  it('警覺退得很慢：停二、三十秒再發就跟沒發過一樣，一直發就會滿。圖標按下去馬上跳，可是牠要等聲音傳到那裡才有反應', () => {
    const { w, e } = pond(70, 0)
    slab(w, 20, 40)
    run(w, 0.5)
    for (let k = 0; k < 4; k++) {
      w.ping()
      run(w, 1 / 30)
      expect(e.alertAt(w.t)).toBeCloseTo(0.5, 1)
      const was = e.alertAt(w.t)
      run(w, 10)
      // 十秒只退一點點
      expect(was - e.alertAt(w.t)).toBeLessThan(0.3)
      expect(was - e.alertAt(w.t)).toBeGreaterThan(0.15)
      run(w, 20)
      expect([e.alertAt(w.t), e.state]).toEqual([0, EYE.SLEEP])
    }
    // 一直發
    while (e.fullT < 0) {
      expect(w.t).toBeLessThan(160)
      w.ping()
      run(w, 1 / 30)
      if (e.fullT < 0) run(w, PING_CHARGE + 0.1)
    }
    expect([e.fullT, e.alertAt(w.t) > 0.99, e.state]).toEqual([w.lastPing, true, EYE.SLEEP])
    const t0 = w.t
    expect(until(w, 4, () => e.state !== EYE.SLEEP)).toBe(true)
    expect(w.t - t0).toBeGreaterThan(0.7 * (e.near / SPEED))
  })

  it('離牠的地盤很遠：聲納直接掃到牠的話一定會來（量表滿了卻不理會，看起來像壞掉）；又隔著岩石的話牠不管，量表也不動', () => {
    const small: Box = { x0: -160, x1: 160, y0: -120, y1: 120 }
    /** 船在牠的水路上面 up 公尺；wall：中間有一層岩石。回傳第一聲讓牠多警覺、發三聲以後牠有沒有反應 */
    const call = (up: number, wall: boolean): { alert: number; woke: boolean } => {
      const { w, e } = pond(0, 30 + up, { lairs: [nest(0, small, null)] })
      if (wall) w.terrain.sdf = w.terrain.sdfLoaded = (_x, y) => Math.abs(y - 55) - 4
      run(w, 0.3)
      w.ping()
      run(w, 1 / 30)
      const alert = e.alertAt(w.t)
      let woke = false
      for (let k = 0; k < 3; k++) {
        run(w, PING_CHARGE + 0.1, () => void (woke ||= e.state !== EYE.SLEEP))
        w.ping()
      }
      return { alert, woke }
    }
    const seen = call(80, false)
    expect(seen.alert).toBeGreaterThan(0.99)
    expect(seen.woke).toBe(true)
    expect(call(80, true)).toEqual({ alert: 0, woke: false })
    // 近一點：隔著岩石一樣算
    const near = call(45, true)
    expect(near.alert).toBeGreaterThan(0.3)
    expect(near.woke).toBe(true)
    // 直接往船這裡找過來，不是只在牠的水路上晃（畫面很卡、波前一格就整個掃過去也一樣）
    const { w, e } = pond(0, 110, { lairs: [nest(0, small, null)] })
    run(w, 0.1)
    e.pinged({ ox: 0, oy: 110, sx: 0, sy: 110, t0: w.t, shade: () => 1 } as unknown as Ping, 0, RANGE, new Blips())
    let top = -Infinity
    run(w, 14, () => void (top = Math.max(top, e.y)))
    expect(top).toBeGreaterThan(80)
  })

  it('帶著牠的小孩的時候，小孩會把船的聲納傳得更遠：媽媽在 KIN_R 公尺以內都聽得到一點；別隻、沒帶著的時候照舊', () => {
    /** 波掃不到牠（太遠），離牠的身體 d 公尺 */
    const hears = (d: number, kin: boolean, mom: boolean): number => {
      const { w, e } = pond(60, 0)
      run(w, 0.1)
      e.wrath = mom
      const x = d + Math.max(...Array.from(e.bx, (q, k) => q + e.br[k]))
      e.pinged({ ox: x, oy: 0, sx: x, sy: 0, t0: w.t, kin, shade: () => 1 } as unknown as Ping, 0, 1, new Blips())
      return e.alertAt(w.t)
    }
    expect(KIN_R).toBeGreaterThan(RANGE)
    expect(hears(KIN_R - 10, true, true)).toBeGreaterThan(0.2)
    expect(hears(KIN_R - 10, true, true)).toBeLessThan(0.99)
    expect([hears(KIN_R - 10, true, false), hears(KIN_R - 10, false, true), hears(KIN_R + 10, true, true)]).toEqual([0, 0, 0])
  })

  it('螺旋槳開越快越吵：慢慢開（5 公尺／秒以下）完全聽不到，全速一百多公尺外聽得到，還是比聲納近', () => {
    expect(noiseOf(5)).toBe(0)
    expect(noiseOf(LOUD_V)).toBe(1)
    expect(NOISE_R).toBeLessThan(RANGE)
    let last = 0
    for (let v = 5; v <= LOUD_V; v += 0.5) {
      expect(noiseOf(v)).toBeGreaterThanOrEqual(last)
      last = noiseOf(v)
    }
    // 開一半快（9.5）：二十幾公尺以內才聽得到
    expect(NOISE_R * noiseOf(9.5)).toBeLessThan(25)
    /** 從牠上面 30 公尺開過去，速度維持在 v；回傳牠最後怎樣 */
    const pass = (v: number): { w: World; e: Eyes; top: number } => {
      const { w, e } = pond(-110, 30)
      let top: number = EYE.SLEEP
      until(w, 60, () => w.sub.x > 110, () => {
        w.input.x = w.sub.vx < v ? 1 : 1e-4
        top = Math.max(top, e.state)
      })
      return { w, e, top }
    }
    expect(pass(4.5).top).toBe(EYE.SLEEP)
    expect(pass(30).top).toBeGreaterThanOrEqual(EYE.WAKE)
  })

  it('被海流帶著走不算在動：放開方向鍵就是安靜的', () => {
    const { w } = pond(60, 0, { zones: [{ x0: -900, x1: 900, y0: -500, y1: 500, fog: 0, smoke: 0, ice: 0, top: 0, cold: 0, fx: 12, fy: 0, gust: 0, surge: 0, seed: 1 }] })
    run(w, 4)
    expect(Math.abs(w.sub.vx)).toBeGreaterThan(5)
    expect(w.slip).toBeLessThan(0.1)
    expect(w.noise).toBe(0)
  })

  it('撞岩壁很大聲：睡很久了也聽得到（刮著岩壁一直響算同一聲），再撞一次才醒過來', () => {
    const { w, e } = pond(100, 0)
    const steps = (sec: number, knock: number): void => {
      for (let k = 0; k < sec * 30; k++) {
        w.t += 1 / 30
        w.knock = knock
        e.step(w, 1 / 30)
      }
    }
    steps(20, 0)
    steps(1, 3)
    expect(e.state).toBe(EYE.STIR)
    steps(3, 0)
    steps(0.5, 3)
    // 醒過來那一秒：眼睛一隻一隻張開，還沒開始追
    expect(e.state).toBe(EYE.WAKE)
    steps(1, 0)
    expect(e.state).toBe(EYE.HUNT)
  })

  it('隔著岩石聲音變小：全速開、撞牆，中間沒有東西的話吵得醒，隔著四十公尺的地板就吵不醒（使用者回報過：隔著地板的洞也被牠追上來咬）', () => {
    /** 牠睡在 (0, 0)，船在底下 95 公尺；floor：中間有一層岩石。回傳吵不吵得醒 */
    const under = (floor: boolean, how: 'run' | 'knock'): { e: Eyes; woke: boolean } => {
      const { w, e } = pond(how === 'run' ? -90 : 0, -95)
      if (floor) w.terrain.sdf = w.terrain.sdfLoaded = (_x, y) => Math.abs(y + 55) - 20
      let woke = false
      if (how === 'run') until(w, 30, () => w.sub.x > 90, () => {
        w.input.x = 1
        woke ||= e.state !== EYE.SLEEP
      })
      else {
        run(w, 0.5)
        w.knock = 3
        e.step(w, 1 / 30)
        woke = e.state !== EYE.SLEEP
      }
      return { e, woke }
    }
    expect([under(false, 'run').woke, under(false, 'knock').woke]).toEqual([true, true])
    expect(under(true, 'run').woke).toBe(false)
    const { e, woke } = under(true, 'knock')
    expect(woke).toBe(false)
    expect(e.rock).toBeGreaterThan(35)
    expect(e.rock).toBeLessThan(45)
    expect(e.far).toBeGreaterThan(e.near + e.rock)
  })

  it('小孩的叫聲不管岩石：媽媽多遠都聽得到，別隻只有聲納範圍以內的聽得到', () => {
    const { e } = pond(60, 0)
    const hears = (d: number, mom: boolean): boolean => {
      e.state = EYE.SLEEP
      e.wrath = mom
      // 只看波前掃到的距離，不問中間有沒有岩石（聲納要問 shade）
      e.called(d, 0, 0, d + 40, 1)
      return e.state !== EYE.SLEEP
    }
    expect([hears(RANGE - 30, false), hears(RANGE + 60, false)]).toEqual([true, false])
    expect([hears(RANGE - 30, true), hears(RANGE + 60, true), hears(1500, true)]).toEqual([true, true, true])
  })

  it('吵醒以後耳朵變尖是慢慢變的（圖標上的線照它移）：不會一下子跳一半，照著線開的人來得及減速', () => {
    const { w, e } = pond(60, 0)
    expect(e.earR).toBe(NOISE_R)
    // 圖標上的線在 far / earR：一步最多移多少、從醒過來到變尖要幾秒
    let [step, last, woke, sharp] = [0, 1 / e.earR, NaN, NaN]
    const watch = (): void => {
      if (e.pin) return
      step = Math.max(step, Math.abs(1 / e.earR - last) * NOISE_R)
      last = 1 / e.earR
      if (Number.isNaN(woke) && e.state === EYE.WAKE) woke = w.t
      if (Number.isNaN(sharp) && e.earR > 1.5 * NOISE_R) sharp = w.t
    }
    w.ping()
    run(w, PING_CHARGE + 0.1, watch)
    w.ping()
    // 船離得遠一點，牠游過來要好幾秒
    w.teleport(-170, -60)
    run(w, 6, watch)
    expect(sharp - woke).toBeGreaterThan(1)
    expect(step).toBeLessThan(0.33 / 30)
  })

  it('游去聲音發出來的地方，不是船現在的地方：發完就離開的話牠會撲空，在那裡找一陣子，回窩裡睡', () => {
    const { w, e } = pond(70, 20)
    wake(w)
    run(w, 1)
    w.teleport(-120, -80)
    let near = Infinity
    const states = new Set<number>()
    expect(until(w, 60, () => e.state === EYE.SLEEP, () => {
      near = Math.min(near, Math.hypot(e.x - 70, e.y - 20 - BODY_MID))
      states.add(e.state)
    })).toBe(true)
    expect(near).toBeLessThan(10)
    expect([...states]).toEqual(expect.arrayContaining([EYE.HUNT, EYE.SEARCH, EYE.HOME]))
    expect(e.bites).toBe(0)
    // 身體躺回窩裡（頭朝裡面），沒有一截拖在水路上
    for (let k = 0; k < NBUB; k++) expect(Math.hypot(e.bx[k], e.by[k])).toBeLessThan(28)
  })
})

describe('千眼：看得到燈', () => {
  it('閉著眼睛睡著的時候看不到：開著燈停在旁邊，牠一直睡', () => {
    const { w, e } = pond(45, 0)
    w.sub.light = true
    run(w, 25)
    expect(e.state).toBe(EYE.SLEEP)
  })

  it('一睜開眼睛就開始找船：朝著燈游過來，連續看到快兩秒就追（船停著、不出聲也一樣）；馬上關燈就來得及', () => {
    const go = (off: number): { e: Eyes; top: number } => {
      const { w, e } = pond(90, 0)
      w.sub.light = true
      w.ping()
      expect(until(w, 5, () => e.lit)).toBe(true)
      expect(e.state).toBe(EYE.STIR)
      let top = 0
      const t0 = w.t
      run(w, 14, () => {
        if (w.t - t0 > off) w.sub.light = false
        if (e.state === EYE.WAKE || e.state === EYE.HUNT) top = Math.max(top, e.state)
      })
      return { e, top }
    }
    const lit = go(Infinity)
    expect(lit.top).toBe(EYE.HUNT)
    expect(lit.e.bites).toBeGreaterThan(0)
    const dark = go(0.8)
    expect(dark.top).toBe(0)
    expect(dark.e.bites).toBe(0)
  })
})

describe('千眼：追', () => {
  it('全速直直開走也追得上：醒過來以後逃不掉，只能躲（使用者要的）', () => {
    const { w, e } = pond(70, 0)
    wake(w)
    expect(until(w, 25, () => e.bites === 1, ahead(w))).toBe(true)
  })

  it('撲向船身：船頭朝哪一邊、牠從哪一邊過來，停著的船都撞得到，不會整隻從旁邊滑過去（使用者回報過：衝過來不撞）', () => {
    for (const k of [1, -1]) {
      for (const [x, y] of [[60, 0], [-60, 0], [0, 70], [-50, 50], [70, -40]]) {
        const { w, e } = pond(x, y)
        w.teleport(x, y, k)
        wake(w)
        let lost = false
        expect(until(w, 15, () => e.bites === 1, () => void (lost ||= e.state === EYE.SEARCH)), `船在 (${x}, ${y})、朝 ${k}`).toBe(true)
        expect(lost, `船在 (${x}, ${y})、朝 ${k}`).toBe(false)
      }
    }
  })

  it('船停在石柱後面：直直過不去就從旁邊繞，不會一直往石柱撞（以前紅著眼睛來回四十秒都到不了）', () => {
    for (const [x, y, r] of [[90, 0, 14], [110, -30, 20], [-90, -40, 16]]) {
      const { w, e } = pond(x, y)
      w.terrain.sdf = w.terrain.sdfLoaded = (a, b) => Math.hypot(a - x / 2, b - y / 2) - r
      e.stage(0, 0, x, y + BODY_MID, w.t)
      let deep = Infinity
      expect(until(w, 10, () => e.bites === 1, () => void (deep = Math.min(deep, w.terrain.sdf(e.x, e.y)))), `船在 (${x}, ${y})`).toBe(true)
      // 繞過去的，不是穿過去
      expect(deep, `船在 (${x}, ${y})`).toBeGreaterThan(0)
    }
  })

  it('追出地盤：看得到船就繼續跟；看不到就不追出去', () => {
    const small: Box = { x0: -160, x1: 160, y0: -120, y1: 120 }
    for (const open of [true, false]) {
      const { w, e } = pond(70, 0, { lairs: [nest(0, small)] })
      // 地盤外面隔著岩石
      if (!open) w.terrain.sdf = w.terrain.sdfLoaded = (x) => 260 - x
      wake(w)
      if (!open) w.teleport(400, 0)
      let far = 0
      run(w, 25, () => {
        w.input.x = 1
        far = Math.max(far, e.x)
      })
      if (open) {
        expect(e.bites).toBeGreaterThan(0)
        expect(far).toBeGreaterThan(300)
      } else {
        expect(e.bites).toBe(0)
        expect(far).toBeLessThan(230)
      }
    }
  })

  it('撞過來是一路越來越快（指數）：先往後縮，後半段加的速度比前半段多很多；撞到的時候畫面晃一下就停', () => {
    const { w, e } = pond(60, 0)
    bite(w, e)
    const go = ahead(w)
    expect(until(w, 30, () => e.state === EYE.WAKE, go)).toBe(true)
    // 往後縮，離船更遠
    expect(until(w, 4, () => e.state === EYE.HUNT, go)).toBe(true)
    expect(e.near).toBeGreaterThan(25)
    const v: number[] = []
    expect(until(w, 8, () => e.bites === 2, () => {
      go()
      v.push(Math.hypot(e.vx, e.vy))
    })).toBe(true)
    const top = Math.max(...v)
    const end = v.indexOf(top)
    expect(top).toBeGreaterThan(45)
    expect(top - v[end >> 1]).toBeGreaterThan(1.3 * (v[end >> 1] - v[0]))
    let shake = 0
    run(w, 0.3, () => { shake = Math.max(shake, Math.hypot(w.shake.x, w.shake.y)) })
    expect(shake).toBeGreaterThan(0.5)
    expect(shake).toBeLessThan(5)
    run(w, 1.5)
    expect(Math.hypot(w.shake.x, w.shake.y)).toBeLessThan(0.1)
  })

  it('同一時間只會醒一隻：一隻醒著的時候，聲納掃到另一隻也吵不醒；第一隻睡了、被消滅了才輪到牠', () => {
    const { w } = pond(60, 0, { lairs: [nest(0), nest(130)] })
    const [a, b] = w.level!.eyes
    let two = 0
    const each = (): void => {
      if (a.astir && b.astir) two++
    }
    w.ping()
    run(w, 3.2, each)
    w.ping()
    run(w, 3, each)
    expect([a.astir, b.astir].filter(Boolean).length).toBe(1)
    const [up, down] = a.astir ? [a, b] : [b, a]
    expect(until(w, 90, () => up.state === EYE.SLEEP, each)).toBe(true)
    expect(down.state).toBe(EYE.SLEEP)
    expect(two).toBe(0)
    up.bury()
    expect([up.dead, up.here]).toEqual([true, false])
    w.ping()
    expect(until(w, 4, () => down.astir)).toBe(true)
  })
})

describe('千眼：咬、跟著、甩掉', () => {
  it('咬一口：船殼少兩成、整艘被撞開，身體撞散，留下一隻小眼睛', () => {
    const { w, e } = pond(60, 0)
    bite(w, e)
    expect(w.dent).toBeCloseTo(BITE_DENT, 2)
    expect(Math.hypot(w.sub.vx, w.sub.vy)).toBeGreaterThan(5)
    expect(w.wrecks).toBe(0)
    run(w, 2)
    expect(e.state).toBe(EYE.TAIL)
    expect(e.pin).toBe(true)
    expect(e.form).toBeLessThan(0.2)
    // 只剩一顆：別的泡泡都還沒長出來
    expect(e.br.filter((r) => r > 0).length).toBeLessThanOrEqual(2)
  })

  it('一直跑甩不掉：全速開牠也跟得上，身體一顆一顆長回來，長滿再撞；撞滿四次以前船不會壞', () => {
    const { w, e } = pond(60, 0)
    bite(w, e)
    let far = 0
    for (let n = 2; n < BITES; n++) {
      expect(until(w, 40, () => e.bites === n, () => {
        ahead(w)()
        if (e.state === EYE.TAIL && w.t - e.since > 5) far = Math.max(far, Math.hypot(e.x - w.sub.x, e.y - w.sub.y))
      })).toBe(true)
      expect(w.dent).toBeCloseTo(n * BITE_DENT, 2)
    }
    expect(far).toBeLessThan(45)
    expect([BITES, w.wrecks, w.faults.active]).toEqual([4, 0, 0])
  })

  it('停下來、不發聲納、關燈：幾秒就跟丟；牠在附近遊蕩、重組、巡邏，再回去睡，從旁邊游過去也不會再咬', () => {
    for (const [x, y] of [[60, 0], [10, 65], [75, -40], [30, -60]]) {
      const { w, e } = pond(x, y)
      const m = `船在 (${x}, ${y})`
      bite(w, e)
      const t0 = w.t
      expect(until(w, 12, () => e.state === EYE.ROAM), m).toBe(true)
      expect(until(w, 20, () => e.state === EYE.SEARCH), m).toBe(true)
      expect(e.form, m).toBe(1)
      expect(until(w, 60, () => e.state === EYE.SLEEP), m).toBe(true)
      expect(e.bites, m).toBe(1)
      // 睡著以後小眼睛也閉起來
      run(w, 3)
      expect(e.pin, m).toBe(false)
      expect(w.t - t0, m).toBeLessThan(60)
    }
  })

  it('被咬一次一定要停下來、關燈：慢慢溜走也看得到，停著可是開著燈也看得到，一直跟到長滿再咬', () => {
    for (const each of [(w: World): void => void (w.input.x = w.sub.vx < 4.5 ? 1 : 1e-4), (w: World): void => void (w.sub.light = true)]) {
      const { w, e } = pond(60, 0)
      bite(w, e)
      expect(until(w, 40, () => e.bites === 2, () => each(w))).toBe(true)
    }
  })

  it('躲著的時候發聲納、開船、開燈，又被牠發現', () => {
    const light = (w: World): void => void (w.sub.light = true)
    for (const loud of [(w: World): void => void w.ping(), ahead, light]) {
      const { w, e } = pond(60, 0)
      bite(w, e)
      expect(until(w, 12, () => e.state === EYE.ROAM)).toBe(true)
      const each = loud(w)
      expect(until(w, 6, () => e.state === EYE.TAIL, each ?? undefined)).toBe(true)
    }
  })

  it('牠在附近的時候：離得越遠、動得越慢越不會被發現（自動駕駛照這個開）', () => {
    let last = 0
    for (let d = 0; d <= 60; d += 3) {
      const v = seenV(d)
      expect(v).toBeGreaterThanOrEqual(last - 1e-9)
      last = v
    }
    expect(seenV(5)).toBeLessThan(2)
    expect(seenV(NOISE_R)).toBeCloseTo(LOUD_V, 5)
  })

  it('船壞著的時候不咬（動不了的船不欺負）：離很遠就掉頭走開，不會衝到船邊才放過（看起來像沒撞到）', () => {
    const { w, e } = pond(60, 0)
    w.debugFault('prop')
    wake(w)
    let hunted = false
    let near = Infinity
    run(w, 25, () => {
      if (e.state === EYE.HUNT) hunted = true
      near = Math.min(near, e.near)
    })
    expect(hunted).toBe(true)
    expect(near).toBeGreaterThan(15)
    expect([e.bites, w.dent]).toEqual([0, 0])
  })

  it('修好了、還在抽水：船開得動了，照樣咬（使用者回報過：壞掉修好以後衝過來不撞）', () => {
    const { w, e } = pond(60, 0)
    wake(w)
    w.flood = 0.6
    expect(until(w, 12, () => e.bites === 1)).toBe(true)
    expect(w.flood).toBeGreaterThan(0.1)
  })

  it('同樣的操作，牠每一步都一模一樣', () => {
    const go = (): number[] => {
      const { w, e } = pond(60, 0)
      bite(w, e)
      run(w, 20, ahead(w))
      return [e.x, e.y, e.state, e.form, ...e.bx, ...e.by, ...e.eo]
    }
    expect(go()).toEqual(go())
  })
})

describe('千眼：怕燙', () => {
  // 噴得夠久的熱泉、它開始噴的時間
  const o = newVentNow()
  let at = NaN
  const V: Vent = BASE.vents.find((q) => {
    if (q.dir < 0) return false
    for (let t = 5; t < 200; t += 0.25) {
      if (ventNow(q, t, o).a > 0.8 && ventNow(q, t + 2.5, o).a > 0.8) {
        at = t
        return true
      }
    }
    return false
  })!
  const spring = (x: number): Partial<LevelPlan> => ({ vents: [{ ...V, x, y: -30, floor: -34, h: 90 }] })

  it('正在追船的時候碰到熱泉：身體燙散，剩一隻小眼睛忍著繼續跟，船一直跑的話長回來照樣撞；牠一直都在，不會突然不見', () => {
    // 先看沒有熱泉的時候，發兩聲聲納以後幾秒衝到那裡
    const dry = pond(95, 0)
    wake(dry.w)
    expect(until(dry.w, 12, () => dry.e.state === EYE.HUNT && dry.e.x > 52)).toBe(true)
    const { w, e } = pond(95, 0, spring(60))
    w.t = at + 0.5 - dry.w.t
    wake(w)
    expect(until(w, 12, () => e.state === EYE.BURST)).toBe(true)
    expect([e.bites, e.mood]).toEqual([0, MOOD.HOT])
    const go = (): void => {
      w.input.x = 1
      expect(e.here).toBe(true)
    }
    expect(until(w, 3, () => e.state === EYE.TAIL, go)).toBe(true)
    expect(e.form).toBeLessThan(0.1)
    expect(until(w, 40, () => e.bites === 1, go)).toBe(true)
  })

  it('還在找船的時候碰到：小眼睛一路逃回窩裡養傷（看得到牠往哪裡跑），這段時間怎麼吵都不理；傷好了又聽得到', () => {
    const { w, e } = pond(50, 0, spring(30))
    w.t = at - 2
    w.ping()
    const here = (): void => expect(e.here).toBe(true)
    expect(until(w, 12, () => e.state === EYE.BURST, here)).toBe(true)
    expect(e.mood).not.toBe(MOOD.HOT)
    expect(until(w, 3, () => e.state === EYE.HOME, here)).toBe(true)
    // 還看得到牠在逃：不是綠的（綠的是不理船、趁現在趕路）
    expect([e.pin, e.aloof(w.t), e.mood]).toEqual([true, false, MOOD.WARY])
    w.level!.plan.vents.length = 0
    let top: number = EYE.SLEEP
    run(w, 24, () => {
      here()
      w.ping()
      if (e.state !== EYE.HOME) top = Math.max(top, e.state)
    })
    expect([top, e.bites, e.form]).toEqual([EYE.SLEEP, 0, 1])
    expect(until(w, 12, () => e.state === EYE.HUNT, () => void w.ping())).toBe(true)
  })

  it('長滿了撞過來的時候停不下來，熱泉擋不住', () => {
    const { w, e } = pond(60, 0)
    bite(w, e)
    // 鎖定了船：往後縮的那一下，船跟牠中間冒出一排正在噴的熱泉
    expect(until(w, 40, () => e.state === EYE.WAKE, ahead(w))).toBe(true)
    const phase = V.phase + at + 0.5 - w.t
    w.level!.plan.vents.push(...[-30, -15, 0, 15, 30].map((d) => ({ ...V, phase, x: (e.x + w.sub.x) / 2 + d, y: w.sub.y - 30, floor: w.sub.y - 34, h: 90 })))
    let burnt = false
    expect(until(w, 12, () => e.bites === 2, () => {
      ahead(w)()
      if (e.state === EYE.BURST) burnt = true
    })).toBe(true)
    expect(burnt).toBe(false)
  })
})

describe('千眼：一關撞滿四次就處決（使用者決定的：跟井主一樣四次、不會消，滿了一定大修）', () => {
  /** 船已經被撞了三次，叫醒牠、停著讓牠撞第四次 */
  const last = (o: Partial<LevelPlan> = {}): { w: World; e: Eyes } => {
    const { w, e } = pond(60, 0, o)
    w.level!.eyes[w.level!.eyes.length - 1].bites = BITES - 1
    wake(w)
    expect(until(w, 15, () => e.grip === GRIP.HELD)).toBe(true)
    return { w, e }
  }

  it('抓住船不放：圍著咬，越咬越大力，船開不動、聲納發不出去；咬穿了船大壞（鋼板擋不住）、水灌滿，牠退開了才輪到玩家修；牠吃飽了回窩裡，不再理船', () => {
    const { w, e } = last()
    w.level!.salvage.plates = 1
    const { x, y } = w.sub
    const n = w.pingCount
    const jolts: number[] = []
    let far = 0
    const fight = (): void => {
      w.input.x = w.input.y = 1
      w.ping()
      w.press('space')
      far = Math.max(far, Math.hypot(w.sub.x - x, w.sub.y - y))
      if (w.jolt > (jolts[jolts.length - 1] ?? 0) - 0.02 && e.state === EYE.SWARM) jolts.push(w.jolt)
      expect([w.mauling, w.faults.focus]).toEqual([true, -1])
    }
    const t0 = w.t
    expect([e.state, w.wrecked]).toEqual([EYE.SWARM, false])
    expect(until(w, 8, () => e.grip === GRIP.TORN, fight)).toBe(true)
    // 炸開成一堆眼睛，圍著船轉
    expect(e.split).toBe(true)
    expect([w.wrecked, w.blackout, w.mauls, w.level!.salvage.plates]).toEqual([true, true, 1, 1])
    expect(until(w, 4, () => e.grip === GRIP.FREE, fight)).toBe(true)
    // 不能拖：五秒左右就輪到玩家
    expect(w.t - t0).toBeLessThan(6)
    expect(far).toBeLessThan(3.5)
    expect([w.pingCount, w.flood]).toEqual([n, 1])
    expect(Math.max(...jolts)).toBeGreaterThan(2)
    run(w, 1 / 30)
    expect([w.mauling, w.muffled, w.faults.focus >= 0]).toEqual([false, false, true])
    // 看得到牠聚回一整隻、轉身離開，怎麼吵都不理
    expect(until(w, 5, () => e.state === EYE.HOME)).toBe(true)
    expect([e.form, e.split, e.sated, w.level!.bites]).toEqual([1, false, true, 0])
    w.sub.light = true
    let top: number = EYE.SLEEP
    expect(until(w, 60, () => e.state === EYE.SLEEP)).toBe(true)
    run(w, 20, () => {
      w.ping()
      top = Math.max(top, e.state)
    })
    expect([top, e.bites]).toEqual([EYE.SLEEP, 0])
  })

  it('哪一隻撞的都算：另一隻撞過三次，這一隻撞一次就滿；處決完從頭算，只有動手的那一隻吃飽', () => {
    const { w } = last({ lairs: [nest(0), nest(1600)] })
    const [a, b] = w.level!.eyes
    expect([a.bites, b.bites, w.level!.bites]).toEqual([1, BITES - 1, BITES])
    expect(until(w, 12, () => a.grip === GRIP.NONE)).toBe(true)
    expect([w.mauls, w.level!.bites, a.sated, b.sated]).toEqual([1, 0, true, false])
  })

  it('在終點被抓住：先咬完才算到（過關以後怪物就不動了，會停在半空中）', () => {
    const goal = { x: 1e4, y: 0 }
    const { w, e } = last({ goal })
    expect(until(w, 12, () => e.grip === GRIP.NONE, () => {
      Object.assign(goal, { x: w.sub.x, y: w.sub.y })
      expect(w.level!.done).toBe(false)
    })).toBe(true)
    run(w, 0.1)
    expect([w.level!.done, w.mauls]).toEqual([true, 1])
  })

  it('存起來接著開：撞過幾次、誰吃飽了都記得；正要處決的時候存的，接著開最多還剩一次機會。舊的存檔沒有「吃飽」那一項，照樣接得回來', () => {
    const two = { lairs: [nest(0), nest(1600)] }
    const { w } = pond(60, 0, two)
    const L = w.level!
    L.mark = 0
    const again = (old = false): { n: number[]; full: boolean[] } => {
      const p = JSON.parse(JSON.stringify(snapshot(w)!))
      if (old) delete p.full
      const v = pond(60, 0, two).w
      expect(resume(v, p)).toBe(true)
      return { n: v.level!.eyes.map((e) => e.bites), full: v.level!.eyes.map((e) => e.sated) }
    }
    L.eyes[0].bites = 1
    L.eyes[1].bites = 1
    L.eyes[1].sated = true
    expect(again()).toEqual({ n: [1, 1], full: [false, true] })
    expect(again(true)).toEqual({ n: [1, 1], full: [false, false] })
    L.eyes[0].bites = 3
    expect(again().n.reduce((a, b) => a + b, 0)).toBe(BITES - 1)
  })
})
