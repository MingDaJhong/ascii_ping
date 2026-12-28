/** 關卡的測試（整套在看什麼見 util.ts）：到了就過關、離信標還有多遠、畫面 */
import { describe, expect, it } from 'vitest'
import { MAT } from '../../src/core/grid'
import { newVentNow, newVolcNow, ventNow, volcNow } from '../../src/core/level/env'
import { GOAL_R, planLevel } from '../../src/core/level/plan'
import { LUME_LIT, lumeK, Renderer } from '../../src/core/render'
import { DARK_IN, DARK_OUT, World } from '../../src/core/world'
import { routeYAt, level, run } from './util'

describe('關卡：到了就過關、畫面', () => {
  it('發光的路標：每一關都有；很淡，關燈以後眼睛慢慢適應黑暗才整個亮起來，一開燈馬上看不到', () => {
    for (const seed of [1, 2, 3]) expect(planLevel(seed).lumes.length, `種子 ${seed}`).toBeGreaterThan(0)
    expect(lumeK(0)).toBeCloseTo(LUME_LIT, 9)
    expect(lumeK(1)).toBe(1)
    const w = level(1)
    const L = w.level!
    const lu = L.plan.lumes[0]
    // 船停在離路標最近的路線上
    const q = { x: 0, y: 0 }
    let best = 0
    let bd = Infinity
    for (let s = 0; s < L.length; s += 2) {
      L.pointAt(s, q)
      const d = Math.hypot(q.x - lu.x, q.y - lu.y)
      if (d < bd) {
        bd = d
        best = s
      }
    }
    L.pointAt(best, q)
    w.teleport(q.x, q.y, lu.x > q.x ? 1 : -1)
    const r = new Renderer()
    const glow = (): number => {
      const f = r.render(w, 160, 48)
      let sum = 0
      for (let i = 0; i < f.sm.length; i++) if (f.sm[i] === MAT.LUME) sum += f.sv[i]
      return sum
    }
    // 關燈：眼睛 DARK_IN 秒適應黑暗
    w.sub.light = false
    run(w, 0.4, () => (w.input.x = w.input.y = 1e-4))
    expect(w.dark).toBeGreaterThan(0)
    expect(w.dark).toBeLessThan(1)
    run(w, DARK_IN, () => (w.input.x = w.input.y = 1e-4))
    expect(w.dark).toBe(1)
    const dark = glow()
    expect(dark).toBeGreaterThan(5)
    // 開燈：DARK_OUT 秒就看不太到了
    w.sub.light = true
    run(w, DARK_OUT + 0.05, () => (w.input.x = w.input.y = 1e-4))
    expect(w.dark).toBe(0)
    expect(glow()).toBeLessThan(0.2 * dark)
  })

  it('離信標還有多遠：路線折回來的地方不會退回去；玩家不照著折、直接開過去也一直算得到（以前到了信標還寫四千多公尺）', () => {
    const q = { x: 0, y: 0 }
    const o = { x: 0, y: 0 }
    let jumps = 0
    // 105：折回來的兩段疊在一起（以前自動駕駛在這裡原地打轉，一直到不了終點）；5、19、1：直接開過去會少走一大段
    for (const seed of [105, 5, 19, 1]) {
      const L = level(seed, true).level!
      let s = 0
      for (let g = 0; g < L.length; g += 2) {
        L.pointAt(g, q)
        s = L.progress(q.x, q.y, s)
        expect(s, `種子 ${seed} 路線 ${g} 公尺`).toBeGreaterThan(g - 1)
      }
      let r = 0
      for (let g = 0; g < L.length; g += 2) {
        L.pointAt(g, q)
        // 路線後面（80 公尺以後）又回到這裡：玩家直接從這裡接著開
        for (let h = L.length; h > g + 80; h -= 2) {
          L.pointAt(h, o)
          if (Math.hypot(o.x - q.x, o.y - q.y) >= 1) continue
          g = h
          L.pointAt(g, q)
          jumps++
          break
        }
        r = L.reached(q.x, q.y, r)
        expect(r, `種子 ${seed} 路線 ${g} 公尺`).toBeGreaterThan(g - 1)
      }
      expect(L.length - r, `種子 ${seed}`).toBeLessThan(3)
    }
    expect(jumps).toBeGreaterThan(3)
  })

  it('潛水艇開進目的地那一圈就過關，時間停在那一刻', () => {
    const w = level(3)
    const L = w.level!
    run(w, 1)
    expect(L.done).toBe(false)
    const g = L.plan.goal
    w.teleport(g.x - GOAL_R + 2, g.y)
    run(w, 0.5)
    expect(L.done).toBe(true)
    const at = L.doneAt
    run(w, 1)
    expect(L.doneAt).toBe(at)
  })

  it('畫面：火山、冰層、熱泉的蒸氣、冷泉的鹵水、目的地都畫進 Field（有自己的材質），自由探索沒有', () => {
    const r = new Renderer()
    const mats = (w: World): Set<number> => new Set(r.render(w, 160, 48).mat)
    /** 潛水艇放在 (x, y) 附近、船頭朝右（探照燈照右邊），時間跳到 t（同一個世界重複用：地形算過的塊不用重算） */
    const worlds = new Map<number, World>()
    const at = (seed: number, x: number, y: number, t: number): World => {
      const w = worlds.get(seed) ?? level(seed)
      worlds.set(seed, w)
      w.teleport(x, y, 1)
      w.t = t
      r.render(w, 160, 48)
      run(w, 0.2)
      return w
    }
    const w = level(1)
    const plan = w.level!.plan
    // 火山（噴發的時候）
    const c = plan.volcanoes[0]
    const vo = newVolcNow()
    let tc = 0
    while (volcNow(c, tc, vo).erupt < 0.5) tc += 0.05
    expect(mats(at(1, c.x - 25, c.y + 8, tc)).has(MAT.LAVA)).toBe(true)
    // 熔岩流：山坡上一條條發亮的熔岩（拿掉熔岩流的話少很多）
    const cf = plan.volcanoes.find((v) => v.flowL > 15 || v.flowR > 15)!
    const side = cf.flowL > cf.flowR ? -1 : 1
    const fL = Math.max(cf.flowL, cf.flowR)
    const xf = cf.x + side * 0.5 * fL
    const yf = cf.floor + cf.h - (cf.h / (side < 0 ? cf.halfL : cf.halfR)) * 0.5 * fL + 14
    const lavaN = (flows: boolean): number => {
      const wa = at(1, xf, yf, 3)
      const cv = wa.level!.plan.volcanoes.find((v) => v.x === cf.x)!
      const [l0, r0] = [cv.flowL, cv.flowR]
      if (!flows) cv.flowL = cv.flowR = 0
      const f = r.render(wa, 160, 48)
      cv.flowL = l0
      cv.flowR = r0
      return f.sm.reduce((a, m) => a + (m === MAT.LAVA ? 1 : 0), 0)
    }
    expect(lavaN(true)).toBeGreaterThan(lavaN(false) + 20)
    // 冰層（冰牆、冰的岩石）
    // 路線從旁邊橫著開過去的那一片（超大的冰洞，洞頂的冰離路線很遠）
    const yi = (z: (typeof plan.zones)[number]): number => routeYAt(plan, (z.x0 + z.x1) / 2, z.top - 30, z.top)
    const ice = plan.zones.find((z) => z.ice > 0 && yi(z) > -Infinity)!
    const mi = mats(at(1, (ice.x0 + ice.x1) / 2, yi(ice), 3))
    expect(mi.has(MAT.ICE) || mi.has(MAT.ICE_FG)).toBe(true)
    // 熱泉的蒸氣、冷泉的鹵水（噴的時候；很濁的水裡看不到，不算）
    const vn = newVentNow()
    // 每種（熱泉、冷泉）各挑幾個看（全部看太久：每換一個地方地形要重算）
    const seen = [0, 0]
    for (const v of plan.vents) {
      // 很濁、霧很濃的水裡看不到（霧的邊緣還有左右 15、上下 10 公尺慢慢變淡）
      if (plan.zones.some((z) => z.fog > 0.3 && v.x > z.x0 - 15 && v.x < z.x1 + 15 && v.y > z.y0 - 10 && v.y < z.y1 + 10)) continue
      if (seen[v.dir > 0 ? 0 : 1]++ >= 6) continue
      let t = 0
      while (t < 200 && ventNow(v, t, vn).a < 0.7) t += 0.05
      if (t >= 200) continue
      const m = mats(at(1, v.x + 8, v.dir > 0 ? v.y + 4 : v.y - 12, t))
      expect(m.has(v.dir > 0 ? MAT.STEAM : MAT.BRINE), `熱泉 ${v.x.toFixed(0)}`).toBe(true)
    }
    // 目的地
    const L = w.level!
    const g = { x: 0, y: 0 }
    L.pointAt(L.length - 15, g)
    expect(mats(at(1, g.x, g.y, 2)).has(MAT.BEACON)).toBe(true)
    // 自由探索
    const free = new World(1, 0)
    for (const m of [MAT.LAVA, MAT.ICE, MAT.ICE_FG, MAT.BEACON, MAT.SILT, MAT.BRINE, MAT.DEBRIS]) expect(mats(free).has(m)).toBe(false)
  }, 150_000)
})
