/**
 * 千眼的窩、地盤（core/level/lair.ts）。守住幾件事：
 *   一關通常一隻，有機會兩、三隻，隔得開；看得到牠，可是牠睡在那裡不會擋住路線；
 *   地盤裡沒有別的特殊地形（不能發聲納已經很難了，使用者要求的），岩石的形狀不變；牠走的水路不會穿牆
 */
import { describe, expect, it } from 'vitest'
import { CaveShape } from '../../src/core/level/cave'
import { hazardAt, newHaz, zoneW } from '../../src/core/level/env'
import { Eyes, NBUB } from '../../src/core/level/eyes'
import { type Lair, lairAlone } from '../../src/core/level/lair'
import { Level } from '../../src/core/level/level'
import { BODY_MID, type Box, iceAreas, isMurk, type LevelPlan, planLevel, STYLE, TRAIN_SEED, TRAINING, type Volcano, type Zone } from '../../src/core/level/plan'
import { RANGE } from '../../src/core/sonar'
import { HITBOX } from '../../src/core/sub'
import { packLine } from '../../src/ui/coach-text'

const inside = (b: Box, x: number, y: number): boolean => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1

/** 路線上（船身中間的高度）從 s0 到 s1，每 step 公尺一個點 */
function* along(L: Level, s0: number, s1: number, step: number): Generator<{ x: number; y: number }> {
  const p = { x: 0, y: 0 }
  for (let s = s0; s <= s1; s += step) {
    L.pointAt(s, p)
    yield { x: p.x, y: p.y + BODY_MID }
  }
}

/** 有兩、三隻的關卡 */
const PACKS = [5, 13, 35, 90]

describe('千眼的窩：放在哪裡', () => {
  it('一關通常一隻，有時候兩隻（使用者決定的）；每一關都有，新手關沒有；同一個種子每次一樣', () => {
    const n = [0, 0, 0, 0]
    for (let seed = 1; seed <= 60; seed++) n[planLevel(seed).lairs.length]++
    expect(n[0]).toBe(0)
    expect(n[1] / 60).toBeGreaterThan(0.65)
    expect(n[2] / 60).toBeGreaterThan(0.08)
    expect(planLevel(TRAIN_SEED, TRAINING).lairs).toEqual([])
    expect(planLevel(7).lairs).toEqual(planLevel(7).lairs)
  }, 60_000)

  it('兩、三隻的關卡：地盤在路線上隔四百公尺以上，在一隻的地盤裡發聲納掃不到另一隻（不會一次吵醒兩隻）；進關卡的提示講得出有幾隻', () => {
    expect(PACKS.map((s) => planLevel(s).lairs.length)).toEqual([2, 2, 2, 3])
    for (const seed of PACKS) {
      const p = planLevel(seed)
      const L = new Level(p)
      expect(packLine(p.lairs.length)).toContain(`${p.lairs.length} 隻`)
      for (const a of p.lairs) {
        for (const b of p.lairs) {
          if (a === b) continue
          expect(Math.max(b.s0 - a.s1, a.s0 - b.s1), `種子 ${seed}`).toBeGreaterThanOrEqual(400)
          for (const q of along(L, a.s0, a.s1, 8)) expect(Math.hypot(b.x - q.x, b.y - q.y), `種子 ${seed}`).toBeGreaterThan(RANGE)
        }
      }
    }
  })

  it('有異文的關卡：千眼的地盤離牠的大廳也隔四百公尺以上，窩也不會只隔一道牆（使用者決定的：不要又要找遺物又要被攻擊，開一段路再遇到才合理）', () => {
    let n = 0
    for (let seed = 1; seed <= 60; seed++) {
      const { den, lairs } = planLevel(seed)
      if (!den) continue
      n++
      const b = den.box
      for (const l of lairs) {
        const m = `種子 ${seed}（${l.x.toFixed(0)}, ${l.y.toFixed(0)}）`
        expect(Math.max(l.s0 - den.s1, den.s0 - l.s1), m).toBeGreaterThanOrEqual(400)
        expect(Math.hypot(Math.max(b.x0 - l.x, 0, l.x - b.x1), Math.max(b.y0 - l.y, 0, l.y - b.y1)), m).toBeGreaterThanOrEqual(150)
        // 捷徑一出去也不會馬上遇到
        if (den.bore.to >= 0 && l.s0 > den.bore.to) expect(l.s0 - den.bore.to, m).toBeGreaterThanOrEqual(250)
      }
    }
    expect(n).toBeGreaterThan(9)
  }, 60_000)

  it('不在冰洞、不在火山旁邊，不在開頭三百多公尺、不在終點前面；窩四周是水', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const p = planLevel(seed)
      const L = new Level(p)
      for (const l of p.lairs) {
        const m = `種子 ${seed}（${l.x.toFixed(0)}, ${l.y.toFixed(0)}）`
        expect(l.s0, m).toBeGreaterThan(300)
        expect(l.s1, m).toBeLessThan(L.length - 100)
        expect(iceAreas(p).some((c) => inside(c, l.x, l.y)), m).toBe(false)
        for (const v of p.volcanoes) {
          if (l.y > v.floor && l.y < v.top) expect(Math.abs(l.x - v.x), `${m} 火山 ${v.x.toFixed(0)}`).toBeGreaterThan(20 + 20 * v.s ** 0.6)
        }
        expect(L.shape.column(l.x), m).toBe(false)
        expect(-L.shape.density(l.x, l.y), m).toBeGreaterThan(3)
      }
    }
  })

  it('睡著的時候不擋路：照路線開過去，船身碰不到牠；大部分的窩經過的時候看得到（窩在轉角後面的偶爾看不到，聲納掃得到；守著小孩的那隻睡在死路裡，看得到的是綠光）', () => {
    let all = 0
    let shown = 0
    for (let seed = 1; seed <= 24; seed++) {
      const p = planLevel(seed)
      const L = new Level(p)
      p.lairs.forEach((l, k) => {
        const e = body(p, l)
        const m = `種子 ${seed} 第 ${k + 1} 隻`
        let near = Infinity
        let seen = 0
        for (const q of along(L, l.s0, l.s1, 2)) {
          for (const [u, v, r] of HITBOX) {
            for (let b = 0; b < NBUB; b++) near = Math.min(near, Math.hypot(e.bx[b] - q.x - u, e.by[b] - q.y + BODY_MID - v) - e.br[b] - r)
          }
          if (e.bx.some((x, b) => Math.abs(x - q.x) < 48 && Math.abs(e.by[b] - q.y) < 28)) seen += 2
        }
        expect(near, m).toBeGreaterThan(5)
        if (l.gem) return
        all++
        if (seen >= 20) shown++
      })
    }
    expect(shown / all).toBeGreaterThan(0.8)
  })

  it('?eyes= 直接放到牠旁邊：在地盤裡，離窩一百多公尺以內；沒有千眼的關卡（新手關）是 NaN', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const L = new Level(planLevel(seed))
      L.plan.lairs.forEach((l, k) => {
        const s = L.eyesAt(k)
        const p = { x: 0, y: 0 }
        L.pointAt(s, p)
        expect(s, `種子 ${seed}`).toBeGreaterThanOrEqual(l.s0)
        expect(s, `種子 ${seed}`).toBeLessThan(l.s1)
        expect(Math.hypot(p.x - l.x, p.y - l.y), `種子 ${seed}`).toBeLessThan(160)
      })
    }
    expect(new Level(planLevel(TRAIN_SEED, TRAINING)).eyesAt(0)).toBeNaN()
  })

  it('水路不會穿牆：每一段都在水裡，從窩走得到路線上', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const p = planLevel(seed)
      const cave = new CaveShape(p)
      for (const l of p.lairs) {
        const seen = new Set([l.home])
        const todo = [l.home]
        while (todo.length) for (const q of l.links[todo.pop()!]) if (!seen.has(q)) todo.push((seen.add(q), q))
        expect(seen.size, `種子 ${seed}`).toBe(l.nodes.length)
        l.links.forEach((to, a) => {
          for (const b of to) {
            if (b < a) continue
            const A = l.nodes[a]
            const B = l.nodes[b]
            const n = Math.ceil(Math.hypot(B.x - A.x, B.y - A.y) / 2)
            for (let i = 0; i <= n; i++) {
              const x = A.x + ((B.x - A.x) * i) / n
              const y = A.y + ((B.y - A.y) * i) / n
              expect(!cave.column(x) && cave.density(x, y) < 0, `種子 ${seed}（${x.toFixed(0)}, ${y.toFixed(0)}）`).toBe(true)
            }
          }
        })
      }
    }
  })
})

describe('千眼的地盤：裡面只有牠', () => {
  it('沒有濁水、煙、強海流、濁流、熱泉、帶電的礦石、礦脈、斷崖、泥沙團：沿著路線、整個大廳量實際的值', () => {
    const H = newHaz()
    for (let seed = 1; seed <= 24; seed++) {
      const p = planLevel(seed)
      const L = new Level(p)
      for (const l of p.lairs) {
        const pts = [...along(L, l.s0, l.s1, 8), { x: l.x, y: l.y }]
        if (l.hall) for (let x = l.hall.x0 + 10; x < l.hall.x1; x += 40) for (let y = l.hall.y0 + 10; y < l.hall.y1; y += 40) pts.push({ x, y })
        for (const { x, y } of pts) {
          const m = `種子 ${seed}（${x.toFixed(0)}, ${y.toFixed(0)}）`
          let fog = 0
          let push = 0
          for (const z of p.zones) {
            const k = zoneW(z, x, y)
            fog += k * (z.fog + z.smoke)
            push += k * (Math.hypot(z.fx, z.fy) + z.surge)
          }
          expect(fog, m).toBeLessThan(0.12)
          expect(push, m).toBeLessThan(1.2)
          for (const c of [...p.charges, ...p.ores]) expect(inside(c, x, y), `${m} 礦石`).toBe(false)
          for (const c of p.cliffs) expect(inside({ x0: c.x0, x1: c.x1, y0: c.yb, y1: c.yt }, x, y), `${m} 斷崖`).toBe(false)
          for (const v of p.veils) expect(Math.abs(x - v.x) < v.rx && Math.abs(y - v.y) < v.ry, `${m} 泥沙`).toBe(false)
          for (let t = 0; t < 40; t += 5) expect(hazardAt(p, x, y - BODY_MID, 0, 0, t, H).jet, `${m} 熱泉`).toBeLessThan(0.05)
        }
      }
    }
  }, 60_000)

  it('清地盤：伸進來的水域退到外面、退不了的拿掉，裡面的礦石、熱泉、斷崖、泥沙團拿掉；岩壁的樣子留著，岩石的形狀一模一樣', () => {
    const p = planLevel(12)
    const l = p.lairs[0]
    const t = l.turf[0]
    const mid = { x: (t.x0 + t.x1) / 2, y: (t.y0 + t.y1) / 2 }
    const zone = (o: Partial<Zone>): Zone => ({ x0: t.x0 - 5, x1: t.x1 + 5, y0: t.y0 - 5, y1: t.y1 + 5, fog: 0, smoke: 0, ice: 0, top: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0, seed: 1, ...o })
    const box = { x0: mid.x - 20, x1: mid.x + 20, y0: mid.y - 20, y1: mid.y + 20 }
    const dirty: LevelPlan = {
      ...p,
      zones: [
        ...p.zones,
        zone({ fog: 0.6, style: STYLE.SILT }),
        // 一大半在外面：只退到外面
        zone({ x0: t.x0 - 300, x1: t.x0 + 30, fx: 6 }),
      ],
      vents: [...p.vents, { ...p.vents.find((v) => v.dir > 0)!, x: mid.x, y: mid.y, floor: mid.y - 4 }],
      ores: [...p.ores, { ...box, kind: 'h', seed: 1 }],
      charges: [...p.charges, { ...box, kind: 'h', seed: 1 }],
      veils: [...p.veils, { ...planLevel(1).veils[0], ...mid }],
    }
    const before = new CaveShape({ ...dirty, vents: p.vents })
    lairAlone(dirty)
    // 只剩本來就在外面的
    expect(dirty.vents).toEqual(p.vents)
    expect(dirty.ores).toEqual(p.ores)
    expect(dirty.charges).toEqual(p.charges)
    expect(dirty.veils).toEqual(p.veils)
    expect(dirty.zones.some(isMurk)).toBe(p.zones.some(isMurk))
    const w = (f: (z: Zone) => number, x: number, y: number): number => dirty.zones.reduce((a, z) => a + zoneW(z, x, y) * f(z), 0)
    expect(w((z) => z.fog, mid.x, mid.y)).toBeLessThan(0.12)
    expect(w((z) => Math.abs(z.fx), t.x0 + 20, mid.y)).toBeLessThan(1)
    expect(w((z) => Math.abs(z.fx), t.x0 - 150, mid.y)).toBeGreaterThan(5)
    expect(dirty.zones.some((z) => z.style === STYLE.SILT && z.fog === 0 && inside(z, mid.x, mid.y))).toBe(true)
    const after = new CaveShape(dirty)
    for (let x = t.x0 - 20; x < t.x1 + 20; x += 7) {
      expect(after.column(x)).toBe(before.column(x))
      for (let y = t.y0 - 20; y < t.y1 + 20; y += 5) expect(after.density(x, y) > 0).toBe(before.density(x, y) > 0)
    }
  })

  it('清完以後每一關還是有礦脈、帶電的礦石、濁水（地盤挑在不會讓哪一種整關都不見的地方）', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = planLevel(seed)
      const m = `種子 ${seed}`
      expect(p.ores.length, m).toBeGreaterThan(0)
      expect(p.charges.length, m).toBeGreaterThan(0)
      expect(p.zones.some(isMurk), m).toBe(true)
    }
  })
})

describe('兩格寬的火山高洞', () => {
  it('火山不在正中間（洞底的出入口就在旁邊，一直過熱停機開不過去），挪到出入口對面的牆邊；火山口上面沒有石頭擋著噴發柱', () => {
    let n = 0
    for (let seed = 1; seed <= 60; seed++) {
      const p = planLevel(seed)
      for (const l of p.legs) {
        const q = l.box
        if (l.biome !== 'volcano' || !q || q.x1 - q.x0 > 300 || q.y1 - q.y0 < 180) continue
        const v: Volcano | undefined = p.volcanoes.find((c) => c.x > q.x0 && c.x < q.x1 && Math.abs(c.floor - q.y0 - 2) < 0.5)
        if (!v) continue
        n++
        const m = `種子 ${seed} 火山 ${v.x.toFixed(0)}`
        // 洞底的那個出入口
        const door = l.ay < l.by ? l.ax : l.bx
        expect(Math.abs(v.x - door), m).toBeGreaterThan(60)
        for (const o of p.blobs) if (Math.abs(o.x - v.x) < o.rx + 10) expect(o.y + o.ry < v.y || o.y - o.ry > v.y + 100, `${m} 石頭`).toBe(true)
        for (const o of p.spikes) if (Math.abs(o.x - v.x) < o.w + 10) expect(Math.max(o.base, o.tip) < v.y || Math.min(o.base, o.tip) > v.y + 100, `${m} 尖石`).toBe(true)
      }
    }
    expect(n).toBeGreaterThan(2)
  }, 60_000)
})

/** 睡在窩裡的千眼：身體每一顆泡泡在哪裡（走一步才會擺好） */
function body(p: LevelPlan, l: Lair): Eyes {
  const e = new Eyes(l, p)
  const cave = new CaveShape(p)
  const deep = (x: number, y: number): number => (cave.column(x) ? -1 : -cave.density(x, y))
  const w = {
    t: 0, sub: { x: l.x + 200, y: l.y, vx: 0, vy: 0 }, terrain: { sdf: deep, sdfLoaded: deep, loadedAt: () => true, normal: () => {} },
    noise: 0, slip: 0, knock: 0, lampOn: false,
  }
  // 通道窄的地方要擠一下子
  for (; w.t < 3; w.t += 1 / 30) e.step(w as never, 1 / 30)
  return e
}
