import { describe, expect, it } from 'vitest'
import { BINS, binOf, cast, echoDecay, echoDecayFast, echoNotes, LIFE, Ping, RANGE, ringAmp, ringProfile, SHADOW, SPEED, updateEcho } from '../src/core/sonar'
import { CHUNK, CHUNK_H, CHUNK_HM, CHUNK_M, Terrain, TEX, Y0 } from '../src/core/terrain'
import { World } from '../src/core/world'

describe('聲納', () => {
  it('波前：半徑照速度往外推', () => {
    const p = new Ping(1, 0, 0, 10)
    expect(p.radius(10)).toBe(0)
    expect(p.radius(12)).toBeCloseTo(2 * SPEED)
    expect(LIFE).toBeGreaterThan(RANGE / SPEED)
  })

  it('binOf：方向 → 0～BINS - 1，對面的方向差半圈', () => {
    const a = binOf(1, 0)
    const b = binOf(-1, 0)
    expect(a).toBeGreaterThanOrEqual(0)
    expect(a).toBeLessThan(BINS)
    expect(Math.abs(a - b)).toBeCloseTo(BINS / 2, -1)
  })

  it('聲影：撞到岩石以前是 1，岩石後面只剩 SHADOW', () => {
    const t = new Terrain(1)
    const x = 40
    const y = t.pathY(x)
    const p = new Ping(1, x, y, 0)
    cast(p, t)
    const up = p.hit[binOf(0, 1)]
    expect(Number.isFinite(up)).toBe(true)
    expect(p.shade(0, up * 0.5, up * 0.5)).toBe(1)
    expect(p.shade(0, up + 5, up + 5)).toBeCloseTo(SHADOW)
  })

  it('剖面：前緣最亮（= 1），前面很快變暗、後面拖一段尾巴', () => {
    const w = 0.3
    expect(ringProfile(0, w)).toBeCloseTo(1)
    expect(ringProfile(3 * w + 0.01, w)).toBe(0)
    expect(ringProfile(-2, w)).toBeGreaterThan(0)
    expect(ringProfile(-2, w)).toBeLessThan(0.5)
    expect(ringAmp(10)).toBeGreaterThan(ringAmp(100))
    expect(ringAmp(RANGE)).toBeLessThan(0.02)
  })

  it('回波：先閃一下再褪，查表版跟原本的差不多', () => {
    expect(echoDecay(-1)).toBe(0)
    let prev = echoDecay(0)
    for (let a = 0.05; a < 40; a += 0.05) {
      const v = echoDecay(a)
      expect(v).toBeLessThanOrEqual(prev)
      expect(Math.abs(echoDecayFast(a) - v)).toBeLessThan(0.02)
      prev = v
    }
    expect(echoDecay(0.5)).toBeLessThan(echoDecay(0) * 0.6)
    expect(echoDecay(1.5)).toBeGreaterThan(0.2) // 掃過以後一兩秒還看得清楚
    expect(echoDecay(5)).toBeLessThan(0.1) // 到下一次自動 ping（5 秒）只剩一點點
    expect(echoDecay(10)).toBeLessThan(0.03) // 10 秒就看不到了：要知道附近長怎樣得再發 ping
  })

  it('聲音的回波：一面牆響一聲，照時間排，時間跟波前掃到那面牆最近的地方一樣', () => {
    // 假的洞穴：上面 10 公尺是天花板、下面 12 公尺是地板，前面 80 公尺有一面牆（只有正前方幾度看得到）
    const p = new Ping(1, 0, 0, 0)
    for (let b = 0; b < BINS; b++) {
      const a = ((b + 0.5) / BINS) * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      let r = Infinity
      if (s > 0) r = Math.min(r, 10 / s)
      if (s < 0) r = Math.min(r, 12 / -s)
      if (c > 0) r = Math.min(r, 80 / c)
      p.hit[b] = r
    }
    const notes = echoNotes(p, 4)
    expect(notes.length).toBeGreaterThanOrEqual(2)
    expect(notes[0].r).toBeCloseTo(10, 0)
    expect(notes[0].t).toBeCloseTo(10 / SPEED, 2)
    expect(notes.some((n) => Math.abs(n.r - 80) < 1)).toBe(true)
    for (let k = 0; k < notes.length; k++) {
      expect(notes[k].gain).toBeGreaterThan(0)
      expect(notes[k].gain).toBeLessThanOrEqual(1)
      if (k > 0) expect(notes[k].t).toBeGreaterThan(notes[k - 1].t)
    }
    // 近的、大片的比遠的、小片的大聲
    expect(notes[0].gain).toBeGreaterThan(notes.find((n) => Math.abs(n.r - 80) < 1)!.gain)
    expect(echoNotes(p, 1).length).toBe(1)
  })

  it('聲音的回波：礦石的牆比一般的岩石小聲（方向只算半個）', () => {
    // 前面 40 公尺一面不大的牆（一成的方向），其他方向都沒有岩石
    const p = new Ping(1, 0, 0, 0)
    p.hit.fill(Infinity)
    for (let b = 0; b < BINS * 0.1; b++) p.hit[(b - Math.floor(BINS * 0.05) + BINS) % BINS] = 40
    const rock = echoNotes(p, 1)[0].gain
    p.ore.fill(1)
    const ore = echoNotes(p, 1)[0].gain
    expect(ore).toBeLessThan(rock * 0.8)
    expect(ore).toBeGreaterThan(0)
  })

  it('四周都沒有岩石：沒有回波的聲音', () => {
    const p = new Ping(1, 0, 0, 0)
    p.hit.fill(Infinity)
    expect(echoNotes(p)).toEqual([])
  })

  it('波前掃過的岩壁會記下回波；聲影裡的不會', () => {
    const t = new Terrain(1)
    const x = 40
    const y = t.pathY(x)
    const p = new Ping(1, x, y, 0)
    cast(p, t)
    t.prefetch(0, x + 80, y - 80, y + 80, Infinity)
    for (let s = 0.1; s <= 3; s += 0.1) updateEcho(t, p, s)
    // 正上方的岩壁：被打到了
    const up = p.hit[binOf(0, 1)]
    const k = Math.floor(x / CHUNK_M)
    const a = Math.floor((x - k * CHUNK_M) / TEX)
    let found = false
    for (let d = up - 0.5; d < up + 1.5; d += TEX) {
      const b = Math.floor((y + d - Y0) / TEX)
      const j = Math.floor(b / CHUNK_H)
      if (t.chunk(k, j).echoA[(b - j * CHUNK_H) * CHUNK + a] > 0) found = true
    }
    expect(found).toBe(true)
  })

  it('回波記憶關掉（GPU 版在畫）的時候不佔記憶體，切回 CPU 版的時候補算，跟一直記著的看起來一樣', () => {
    const on = new World(3)
    const off = new World(3)
    off.setEcho(false)
    for (let i = 0; i < 12 * 60; i++) {
      on.step(1 / 60)
      off.step(1 / 60)
    }
    const k0 = Math.floor(on.sub.x / CHUNK_M)
    const j0 = Math.floor((on.sub.y - Y0) / CHUNK_HM)
    const near: [number, number][] = []
    for (let k = k0 - 1; k <= k0 + 1; k++) for (let j = j0 - 1; j <= j0 + 1; j++) near.push([k, j])
    expect(on.pingCount).toBeGreaterThan(1)
    for (const [k, j] of near) expect(off.terrain.chunk(k, j).echoA.length).toBe(0)
    off.setEcho(true)
    /** 第 k 欄第 j 排那一塊的第 i 點現在看起來多亮（暗到看不見的當成 0） */
    const seen = (w: World, k: number, j: number, i: number): number => {
      const ch = w.terrain.chunk(k, j)
      const v = ch.echoA.length > 0 && ch.echoA[i] > 0 ? ch.echoA[i] * echoDecay(w.t - ch.echoT[i]) : 0
      return v < 0.02 ? 0 : v
    }
    let lit = 0
    let bad = 0
    for (const [k, j] of near) {
      for (let i = 0; i < on.terrain.chunk(k, j).echoA.length; i++) {
        const a = seen(on, k, j, i)
        const b = seen(off, k, j, i)
        if (a > 0 || b > 0) lit++
        if (Math.abs(a - b) > 0.05) bad++
      }
    }
    expect(lit).toBeGreaterThan(300)
    expect(bad / lit).toBeLessThan(0.02)
  })
})
