/**
 * 井主奮力划水：送船（core/level/ride.ts）、被打跑的那一划（flee.ts）。多快、震多大這些數字還會調，只守住使用者要的：
 *   送船看得出在動：大約五秒一下的大划，觸手捲起來蓄力、一下子甩直，船竄出去再慢慢滑；海裡的顆粒拉成線往後飛，畫面重重一震
 *   送船一定送得到、不會倒退，船停得很靠邊也不會穿過岩石
 *   打跑的那一划一樣有力（使用者要的：比第一版的八公尺強三倍，全速往牠開也推得回來），而且看得到：觸手先甩開，牠才衝走
 *   晃歸晃，隆隆聲不跟著響（使用者說音效先不動）
 * 斗篷有沒有被觸手穿過在 lord.test.ts
 */
import { describe, expect, it } from 'vitest'
import { FLEE } from '../../src/core/level/flee'
import { LORD, type Lord } from '../../src/core/level/lord'
import { ARMS, KNOTS } from '../../src/core/level/lordarm'
import { gone, RIDE, strokes } from '../../src/core/level/ride'
import type { World } from '../../src/core/world'
import { BED, type Sound } from '../../src/platform/audio'
import { WorldSound } from '../../src/ui/world-sound'
import { meet } from './lord-util'
import { clearance, until } from './util'

/** 划水的那八條觸手平均多直（頭尾的距離除以全長） */
function straight(L: Lord): number {
  const { x, y, z } = L.cloth.arms
  let s = 0
  for (let n = 2; n < ARMS.length; n++) {
    const a = n * KNOTS
    const b = a + KNOTS - 1
    s += Math.hypot(x[b] - x[a], y[b] - y[a], z[b] - z[a]) / ARMS[n][0]
  }
  return s / (ARMS.length - 2)
}
const speed = (w: World): number => Math.hypot(w.sub.vx, w.sub.vy)

/** 船交給牠了，一路送到放手（each：每一步） */
function carried(w: World, L: Lord, each?: () => void): void {
  expect(until(w, 20, () => L.state === LORD.CARRY)).toBe(true)
  expect(until(w, 60, () => L.state !== LORD.CARRY, each)).toBe(true)
}

describe('送船的時間表', () => {
  it('不管路多長：大約五秒一下，每一下先衝再慢慢滑，最後一路滑到停；不會倒退', () => {
    for (const L of [700, 790, 855, 1000, 1200, 1400]) {
      const { P, n } = strokes(L)
      expect(Math.abs(P - RIDE.BEAT), `${L} 公尺`).toBeLessThan(0.8)
      const T = n * P + RIDE.DOWN
      const at = (u: number): number => gone(u, P, n)
      const v = (u: number): number => (at(u + 0.01) - at(u)) / 0.01
      expect(at(0)).toBeCloseTo(0)
      for (let u = 0; u < T - 0.02; u += 0.02) expect(v(u), `${L} 公尺第 ${u.toFixed(2)} 秒`).toBeGreaterThanOrEqual(-1e-9)
      for (let k = 0; k <= n; k++) {
        const top = v(k * P + 0.4)
        // 下一下之前慢到一半以下；最後一下滑到停
        expect(v(k < n ? (k + 1) * P - 0.05 : T - 0.05), `${L} 公尺第 ${k} 下`).toBeLessThan((k < n ? 0.5 : 0.02) * top)
      }
    }
  })
})

describe('送船', () => {
  it('觸手捲起來蓄力、一下子甩直，船竄出去再慢下來；海裡的顆粒照船的方向拉成線，畫面跟著震；送完全部收乾淨', () => {
    // 2 往上、22 往下
    for (const seed of [2, 22]) {
      const { w, L } = meet(seed, 5)
      const { arms } = L.cloth
      const beats: { t: number; before: number; top: number; curled: number; taut: number; shook: number }[] = []
      // 上一步甩了幾成、從哪時候開始划；這一下以後船最慢多慢、觸手捲得最緊多緊
      let [was, t0, slow, tight] = [0, 0, 0, 1]
      carried(w, L, () => {
        slow = Math.min(slow, speed(w))
        tight = Math.min(tight, straight(L))
        if (was < 0.5 && arms.lash >= 0.5) {
          beats.push({ t: w.t, before: slow, top: 0, curled: tight, taut: 1, shook: 0 })
          slow = tight = Infinity
        }
        was = arms.lash
        const b = beats[beats.length - 1]
        if (!b) return
        t0 ||= w.t
        const p = w.t - b.t
        b.top = Math.max(b.top, speed(w))
        if (p < 0.4) b.shook = Math.max(b.shook, Math.hypot(w.shake.x, w.shake.y))
        if (p > 0.6 && p < 1.4) b.taut = Math.min(b.taut, straight(L))
        if (speed(w) < 60) return
        const rush = Math.hypot(w.rushX, w.rushY)
        expect(rush).toBeGreaterThan(3)
        // 轉彎的時候慢慢跟上，差一點點
        expect((w.rushX * w.sub.vx + w.rushY * w.sub.vy) / (rush * speed(w))).toBeGreaterThan(0.85)
      })
      expect(beats.length, `第 ${seed} 關`).toBeGreaterThanOrEqual(3)
      beats.forEach((b, k) => {
        const name = `第 ${seed} 關第 ${k} 下`
        if (k > 0) expect(Math.abs(b.t - beats[k - 1].t - RIDE.BEAT), name).toBeLessThan(0.8)
        expect(b.before, name).toBeLessThan(0.55 * b.top)
        expect(b.curled, name).toBeLessThan(0.45)
        // 橫著游的時候觸手從斗篷底下出來要先轉一個彎，沒有往上、往下的時候那麼直
        expect(b.taut, name).toBeGreaterThan(0.7)
        expect(b.shook, name).toBeGreaterThan(3)
      })
      // 比等速拖著走（每秒 50 公尺）快
      expect(w.t - t0).toBeLessThan((L.well.s1 - L.well.s0) / 50)
      expect([w.rushX, w.rushY, L.tugX, L.tugY]).toEqual([0, 0, 0, 0])
      expect(until(w, 15, () => L.state === LORD.DONE)).toBe(true)
      expect([L.lean, w.dent, w.belly]).toEqual([0, 0, 0])
    }
  })

  it('船停得很靠邊：趁蓄力先托到井中間才衝出去，不會從岩石裡穿過去', () => {
    const { w, L } = meet(53, 5)
    const { s0, s1 } = L.well
    const p = { x: 0, y: 0 }
    w.level!.pointAt(s0 + 0.55 * (s1 - s0), p)
    w.teleport(p.x - 24, p.y, 1, true)
    L.debug(w, 5)
    let near = Infinity
    carried(w, L, () => void (near = Math.min(near, clearance(w, w.sub.x, w.sub.y, 0, w.sub.k))))
    expect(near).toBeGreaterThan(0)
  })
})

describe('打跑的那一划', () => {
  /** 打跑了，走到划出去的前一刻 */
  const beaten = (seed: number, each?: (w: World, L: Lord) => void): { w: World; L: Lord; side: number } => {
    const { w, L } = meet(seed, 14)
    expect(until(w, 10, () => w.t - L.since > FLEE.DASH - 0.05, () => each?.(w, L))).toBe(true)
    return { w, L, side: Math.sign(L.x - w.sub.x) }
  }

  it('停著的船被轟開二十幾公尺，畫面重重一震，海裡的顆粒拉成線；演完全部收乾淨', () => {
    for (const seed of [2, 22]) {
      const { w, L, side } = beaten(seed)
      const { x } = w.sub
      let [shook, rush] = [0, 0]
      expect(until(w, 10, () => L.state === LORD.DONE, () => {
        shook = Math.max(shook, Math.hypot(w.shake.x, w.shake.y))
        rush = Math.max(rush, -side * w.rushX)
      })).toBe(true)
      const away = (x - w.sub.x) * side
      expect(away, `第 ${seed} 關`).toBeGreaterThan(18)
      expect(away, `第 ${seed} 關`).toBeLessThan(32)
      expect([shook > 8, rush > 3]).toEqual([true, true])
      expect([w.rushX, w.rushY, L.tugX, L.tugY, L.lean]).toEqual([0, 0, 0, 0, 0])
    }
  })

  it('全速往牠開也會被推回來', () => {
    const chase = (w: World, L: Lord): void => void (w.input.x = Math.sign(L.x - w.sub.x))
    const { w, side } = beaten(8, chase)
    const { x, vx } = w.sub
    expect(vx * side).toBeGreaterThan(15)
    let away = 0
    until(w, 1.2, () => false, () => {
      w.input.x = side
      away = Math.max(away, (x - w.sub.x) * side)
    })
    expect(away).toBeGreaterThan(3)
  })

  it('看得到那一划：觸手先甩直，這時候牠還在畫面裡；接著才衝出去', () => {
    for (const seed of [2, 22]) {
      const { w, L } = beaten(seed)
      const off = (): number => Math.abs(L.x - w.cam.x - w.shake.x) / (w.viewW / 2)
      expect(straight(L), `第 ${seed} 關`).toBeLessThan(0.5)
      expect(until(w, 1, () => straight(L) > 0.8), `第 ${seed} 關`).toBe(true)
      expect([w.t - L.since - FLEE.DASH < 0.3, off() < 0.5], `第 ${seed} 關`).toEqual([true, true])
      expect(until(w, 1, () => off() > 1.3), `第 ${seed} 關`).toBe(true)
    }
  })
})

describe('聲音', () => {
  it('划水的時候畫面在晃，隆隆聲不跟著響（使用者說音效先不動；地震、火山才會）', () => {
    for (const k of [5, 14]) {
      const { w, L } = meet(22, k)
      let hum = 0
      const sound = new Proxy({}, { get: (_, name) => (i: number, g: number) => void (name === 'bed' && i === BED.RUMBLE && (hum = g)) }) as Sound
      const S = new WorldSound(sound)
      S.reset(w)
      let [shook, loud] = [0, 0]
      until(w, 25, () => L.state === LORD.DONE, () => {
        S.update(w, true, 0, 500)
        const tug = Math.hypot(L.tugX, L.tugY)
        if (tug < 3) return
        shook = Math.max(shook, tug)
        loud = Math.max(loud, hum)
      })
      expect(shook).toBeGreaterThan(5)
      expect(loud).toBeLessThan(0.05)
    }
  })
})
