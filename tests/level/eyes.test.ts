/**
 * 千眼（core/level/eyes.ts）的行為。規則只有一句：聲納是你的眼睛，也是牠的耳朵。
 *   吵兩次才會追、游去聲音發出來的地方；咬完留一隻小眼睛跟著船，停下來、關聲納才甩得掉；咬滿三口船壞掉。
 * 大部分在一大片水裡測（pond：一隻睡在 (0, 0)，船停在旁邊），只看規則；真的關卡裡一隻開到底的在 drive.test.ts
 */
import { describe, expect, it } from 'vitest'
import { newVentNow, ventNow } from '../../src/core/level/env'
import { BITES, EYE, type Eyes, LOUD_V, NBUB, NOISE_R, noiseOf, seenV } from '../../src/core/level/eyes'
import type { Lair } from '../../src/core/level/lair'
import { BODY_MID, type LevelPlan, planLevel, type Vent } from '../../src/core/level/plan'
import { RouteBot } from '../../src/core/level/level'
import { Blips } from '../../src/core/ocean'
import { type Ping, RANGE } from '../../src/core/sonar'
import { HITBOX } from '../../src/core/sub'
import { BITE_DENT, PING_CHARGE, World } from '../../src/core/world'
import { level, run } from './util'

/** 一大片水，窩在 (0, 0)：上面 30 公尺有一條橫的水路（頭朝上睡），船停在 (x, y) */
function pond(x: number, y: number, o: Partial<LevelPlan> = {}): { w: World; e: Eyes } {
  const box = { x0: -4000, x1: 4000, y0: -900, y1: 900 }
  const lair: Lair = {
    x: 0, y: 0, s0: 0, s1: 400, turf: [box], hall: box, seed: 5, home: 3, nook: { x: 0, y: -15 },
    nodes: [{ x: -200, y: 30 }, { x: 0, y: 30 }, { x: 200, y: 30 }, { x: 0, y: 0 }], links: [[1], [0, 2, 3], [1], [1]],
  }
  const w = new World(1, 0, { ...planLevel(1), vents: [], volcanoes: [], floes: [], veils: [], zones: [], charges: [], cliffs: [], caches: [], lairs: [lair], ...o })
  const T = w.terrain
  T.sdf = T.sdfLoaded = () => 100
  T.loadedAt = () => true
  T.prefetch = () => {}
  T.normal = (_x, _y, n) => {
    n.x = 0
    n.y = 1
  }
  w.autoPing = false
  w.teleport(x, y)
  return { w, e: w.level!.eyes[0] }
}

/** 放開方向鍵、發兩次聲納（充電要 3 秒）：把牠叫醒 */
function wake(w: World): void {
  expect(w.ping()).toBe(true)
  run(w, PING_CHARGE + 0.1)
  expect(w.ping()).toBe(true)
}
/** 一直跑到 f() 成立（最多 sec 秒） */
function until(w: World, sec: number, f: () => boolean, each?: () => void): boolean {
  const end = w.t + sec
  while (w.t < end && !f()) run(w, 1 / 30, each)
  return f()
}
/** 叫醒牠、停著讓牠咬一口 */
function bite(w: World, e: Eyes): void {
  wake(w)
  expect(until(w, 15, () => e.bites === 1)).toBe(true)
}
const ahead = (w: World) => (): void => void (w.input.x = 1)

describe('千眼：聽', () => {
  it('第一聲聲納只睜開幾隻眼睛看過來，安靜十幾秒就睡回去；再一聲才醒過來追', () => {
    const { w, e } = pond(60, 0)
    run(w, 1)
    expect(e.state).toBe(EYE.SLEEP)
    w.ping()
    run(w, 2.5)
    expect(e.state).toBe(EYE.STIR)
    expect(e.awake).toBeGreaterThan(0.2)
    run(w, 14)
    expect(e.state).toBe(EYE.SLEEP)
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

  it('螺旋槳開越快越吵：慢慢開（7 公尺／秒以下）完全聽不到，全速六十幾公尺外聽得到，還是比聲納近', () => {
    expect(noiseOf(7)).toBe(0)
    expect(noiseOf(LOUD_V)).toBe(1)
    expect(NOISE_R).toBeLessThan(RANGE)
    let last = 0
    for (let v = 7; v <= LOUD_V; v += 0.5) {
      expect(noiseOf(v)).toBeGreaterThanOrEqual(last)
      last = noiseOf(v)
    }
    // 開一半快（9.5）：十公尺以內才聽得到
    expect(NOISE_R * noiseOf(9.5)).toBeLessThan(10)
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
    expect(pass(6.5).top).toBe(EYE.SLEEP)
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
    const { w, e } = pond(60, 0)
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

  it('停下來、不發聲納：幾秒就跟丟；牠在附近遊蕩、重組、巡邏，再回去睡，從旁邊游過去也不會再咬', () => {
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

  it('躲著的時候發聲納、開船，又被牠發現', () => {
    for (const loud of [(w: World): void => void w.ping(), ahead]) {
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
    const v: Vent = planLevel(1).vents.find((q) => {
      if (q.dir < 0) return false
      for (let t = 5; t < 200; t += 0.25) {
        if (ventNow(q, t, o).a > 0.8 && ventNow(q, t + 2.5, o).a > 0.8) {
          at = t
          return true
        }
      }
      return false
    })!
    const { w, e } = pond(75, 0, { vents: [{ ...v, x: 35, y: -30, floor: -34, h: 90 }] })
    // 兩聲聲納、醒過來、游到熱泉那裡大約 8 秒
    w.t = at - 8.2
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

describe('千眼：真的關卡裡', () => {
  it('從死路裡擠出來追、咬一口；停著躲過去以後牠回窩裡睡，躺好的身體沒有擋在路線上', () => {
    const w = level(5)
    const L = w.level!
    const e = L.eyes[0]
    const p = { x: 0, y: 0 }
    const s0 = L.eyesAt(0)
    L.pointAt(s0, p)
    w.teleport(p.x, p.y, L.faceAt(s0))
    // 開到掃得到牠的地方，發聲納叫醒牠
    expect(until(w, 40, () => e.state >= EYE.WAKE, () => {
      const q = { x: 0, y: 0 }
      L.pointAt(L.progress(w.sub.x, w.sub.y, s0) + 6, q)
      w.input.x = Math.max(-0.4, Math.min(0.4, (q.x - w.sub.x) / 6)) || 1e-4
      w.input.y = Math.max(-1, Math.min(1, (q.y - w.sub.y) / 2)) || 1e-4
      if (w.t % 4 < 1 / 30) w.ping()
    })).toBe(true)
    w.input.x = w.input.y = 0
    let deep = Infinity
    expect(until(w, 30, () => e.bites === 1, () => {
      if (e.state === EYE.HUNT) deep = Math.min(deep, w.terrain.sdf(e.x, e.y))
    })).toBe(true)
    // 頭一路都在水裡
    expect(deep).toBeGreaterThan(0)
    expect(until(w, 90, () => e.state === EYE.SLEEP)).toBe(true)
    expect(e.bites).toBe(1)
    run(w, 3)
    let near = Infinity
    const l = L.plan.lairs[0]
    for (let s = l.s0; s <= l.s1; s += 2) {
      L.pointAt(s, p)
      for (const [u, v, r] of HITBOX) for (let k = 0; k < NBUB; k++) near = Math.min(near, Math.hypot(e.bx[k] - p.x - u, e.by[k] - p.y - v) - e.br[k] - r)
    }
    expect(near).toBeGreaterThan(3)
  }, 60_000)

  it('有兩隻千眼、一口上千公尺的井（種子 13），一路開著自動聲納（最吵的開法）：會被追、被咬，還是開得到終點，井也下得去、上得來', () => {
    const w = level(13)
    const L = w.level!
    expect(L.eyes.length).toBe(2)
    const well = L.plan.legs.find((l) => l.kind === 'vast' && l.box!.y1 - l.box!.y0 > 900)!.box!
    w.autoPing = true
    const bot = new RouteBot(L)
    let lo = Infinity
    let hi = -Infinity
    let chased = 0
    while (!L.done && w.t < 2000) {
      bot.drive(w, 1 / 30)
      w.step(1 / 30)
      if (L.eyes.some((e) => e.hunting)) chased++
      const { x, y } = w.sub
      if (x > well.x0 && x < well.x1 && y > well.y0 && y < well.y1) {
        lo = Math.min(lo, y)
        hi = Math.max(hi, y)
      }
    }
    expect(L.done).toBe(true)
    expect(chased).toBeGreaterThan(30)
    expect(L.eyes.some((e) => e.bites > 0)).toBe(true)
    // 井從一頭開到另一頭
    expect(hi - lo).toBeGreaterThan(700)
  }, 120_000)
})
