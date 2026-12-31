/**
 * 千眼（core/level/eyes.ts）的行為。規則只有一句：聲納是你的眼睛，也是牠的耳朵。
 *   吵兩次才會追、游去聲音發出來的地方，比船快、逃不掉；咬完留一隻小眼睛跟著船，停下來、關聲納、關燈才甩得掉；咬滿三口船壞掉。
 *   眼睛張開著就看得到探照燈（閉著眼睛睡著才沒反應）；同一時間只會醒一隻。
 *   隔著岩石聲音變小（只有牠的小孩的叫聲例外）；耳朵是慢慢變尖的，圖標上的線不會突然跳。
 * 大部分在一大片水裡測（pond：一隻睡在 (0, 0)，船停在旁邊），只看規則；真的關卡裡的在 eyes-level.test.ts，一隻開到底的在 drive.test.ts
 */
import { describe, expect, it } from 'vitest'
import { newVentNow, ventNow } from '../../src/core/level/env'
import { BITES, EYE, type Eyes, LOUD_V, NBUB, NOISE_R, noiseOf, seenV } from '../../src/core/level/eyes'
import type { Lair } from '../../src/core/level/lair'
import { BODY_MID, type Box, type LevelPlan, planLevel, type Vent } from '../../src/core/level/plan'
import { Blips } from '../../src/core/ocean'
import { type Ping, RANGE } from '../../src/core/sonar'
import { BITE_DENT, PING_CHARGE, World } from '../../src/core/world'
import { run, until } from './util'

const WIDE: Box = { x0: -4000, x1: 4000, y0: -900, y1: 900 }
/** 窩在 (x, 0)：上面 30 公尺有一條橫的水路（頭朝上睡） */
const nest = (x: number, box = WIDE): Lair => ({
  x, y: 0, s0: 0, s1: 400, turf: [box], hall: box, seed: 5, home: 3, nook: { x, y: -15 },
  nodes: [{ x: x - 200, y: 30 }, { x, y: 30 }, { x: x + 200, y: 30 }, { x, y: 0 }], links: [[1], [0, 2, 3], [1], [1]],
})

const BASE = planLevel(1)
/** 一大片水，一隻千眼睡在 (0, 0)，船關著燈停在 (x, y) */
function pond(x: number, y: number, o: Partial<LevelPlan> = {}): { w: World; e: Eyes } {
  const w = new World(1, 0, { ...BASE, vents: [], volcanoes: [], floes: [], veils: [], zones: [], charges: [], cliffs: [], caches: [], lairs: [nest(0)], ...o })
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

  it('聲納掃得到牠，牠才聽得到（範圍以外、躲在岩石後面都不算），掃到的那一下你也看得到牠（回波）', () => {
    const far = pond(RANGE + 25, 0)
    far.w.ping()
    run(far.w, 3)
    expect(far.e.state).toBe(EYE.SLEEP)
    const { e } = pond(60, 0)
    const blips = new Blips()
    const p = (shade: number): Ping => ({ ox: 60, oy: 0, t0: 0, shade: () => shade }) as unknown as Ping
    e.pinged(p(0.2), 0, RANGE, blips)
    expect(e.state).toBe(EYE.SLEEP)
    expect(blips.n).toBe(0)
    e.pinged(p(1), 0, RANGE, blips)
    expect(e.state).toBe(EYE.STIR)
    expect(blips.n).toBeGreaterThan(3)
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
  it('咬一口：船殼少三成、整艘被撞開，身體撞散，留下一隻小眼睛', () => {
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

  it('一直跑甩不掉：全速開牠也跟得上，身體一顆一顆長回來，長滿再撞；咬滿三口船壞掉，牠飽了，不再出來', () => {
    const { w, e } = pond(60, 0)
    bite(w, e)
    let far = 0
    const go = ahead(w)
    expect(until(w, 40, () => e.bites === 2, () => {
      go()
      if (e.state === EYE.TAIL && w.t - e.since > 5) far = Math.max(far, Math.hypot(e.x - w.sub.x, e.y - w.sub.y))
    })).toBe(true)
    expect(far).toBeLessThan(45)
    expect(w.dent).toBeCloseTo(2 * BITE_DENT, 2)
    expect(w.wrecks).toBe(0)
    expect(until(w, 40, () => e.bites === BITES, go)).toBe(true)
    expect(w.mauls).toBe(1)
    expect(w.wrecked).toBe(true)
    expect(w.blackout).toBe(true)
    run(w, 60)
    expect(e.state).toBe(EYE.AWAY)
    expect(e.here).toBe(false)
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

  it('船壞著的時候不咬（動不了的船不欺負），走開', () => {
    const { w, e } = pond(60, 0)
    w.debugFault('jam')
    wake(w)
    let hunted = false
    run(w, 25, () => {
      if (e.state === EYE.HUNT) hunted = true
    })
    expect(hunted).toBe(true)
    expect(e.bites).toBe(0)
    expect(w.dent).toBe(0)
  })

  it('怕燙：追過來的路上碰到正在噴的熱泉會散掉，過一陣子才在窩裡聚起來；沒有咬到', () => {
    const o = newVentNow()
    // 噴得夠久的熱泉、它開始噴的時間
    let at = NaN
    const v: Vent = BASE.vents.find((q) => {
      if (q.dir < 0) return false
      for (let t = 5; t < 200; t += 0.25) {
        if (ventNow(q, t, o).a > 0.8 && ventNow(q, t + 2.5, o).a > 0.8) {
          at = t
          return true
        }
      }
      return false
    })!
    // 先看沒有熱泉的時候，發兩聲聲納以後幾秒衝到那裡
    const dry = pond(95, 0)
    wake(dry.w)
    expect(until(dry.w, 12, () => dry.e.state === EYE.HUNT && dry.e.x > 52)).toBe(true)
    const { w, e } = pond(95, 0, { vents: [{ ...v, x: 60, y: -30, floor: -34, h: 90 }] })
    w.t = at + 0.5 - dry.w.t
    wake(w)
    expect(until(w, 12, () => e.state === EYE.BURST)).toBe(true)
    expect(e.bites).toBe(0)
    expect(e.pin).toBe(false)
    run(w, 3)
    expect(e.here).toBe(false)
    expect(until(w, 60, () => e.state === EYE.SLEEP)).toBe(true)
    expect(Math.hypot(e.x, e.y)).toBeLessThan(25)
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
