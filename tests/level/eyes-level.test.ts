/** 千眼放在真的關卡裡：從死路裡擠出來追、一路吵著開到終點（一個一個規則的測試在 eyes.test.ts；拆開才會同時跑） */
import { describe, expect, it } from 'vitest'
import { EYE, NBUB } from '../../src/core/level/eyes'
import { RouteBot } from '../../src/core/level/level'
import { HITBOX } from '../../src/core/sub'
import { level, run, until } from './util'

describe('千眼：真的關卡裡', () => {
  it('從死路裡擠出來追、咬一口；停著、關著燈躲過去以後牠回窩裡睡，躺好的身體沒有擋在路線上', () => {
    const w = level(5)
    const L = w.level!
    const e = L.eyes[0]
    const p = { x: 0, y: 0 }
    const s0 = L.eyesAt(0)
    L.pointAt(s0, p)
    w.teleport(p.x, p.y, L.faceAt(s0))
    // 要停下來、關燈才甩得掉
    w.sub.light = false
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
