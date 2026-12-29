/**
 * 井主（core/level/lord.ts、well.ts，樣子在 lordcloth.ts、lordskin.ts）。牠還沒放進關卡（well.ts 的 LORD_ON：使用者還要調很多），
 * 所以這裡只守住不會再變的幾件事；san 漲多快、牠多快這些數字會一直調，不測：
 *   關卡裡沒有牠、也沒有酒；叫得出來的時候，同一時間只有一個王
 *   不會卡死：san 滿了又沒酒進解夢，解開、沒解開都放你走，這一關不再出手；照路線走一定過得去
 *   撞牠要付代價（使用者決定的：不然大家都用撞的）；存起來接得回來
 *   轉身、往上往下衝的時候斗篷不會壞掉，觸手不會從布中間穿出來（使用者回報過）
 */
import { describe, expect, it } from 'vitest'
import { MAT } from '../../src/core/grid'
import { APART } from '../../src/core/level/lair'
import { RouteBot } from '../../src/core/level/level'
import { LOOT, Salvage } from '../../src/core/level/loot'
import { LORD, type Lord } from '../../src/core/level/lord'
import { CAM, FC, FR, HOOD0, NVERT } from '../../src/core/level/lordcloth'
import { LORD_TEX, LordPose, NBACK, NSEG, packLord } from '../../src/core/level/lordskin'
import { LEVEL_1, type LevelPlan, planLevel, TRAIN_SEED, TRAINING } from '../../src/core/level/plan'
import { Renderer } from '../../src/core/render'
import type { World } from '../../src/core/world'
import { reuse, run, until } from './util'

/** 有合適的井的關卡（叫牠出來才有） */
const WELLS = [2, 6, 8, 22, 27, 32]
const plans = new Map<number, LevelPlan>()
const withLord = (seed: number): LevelPlan => {
  if (!plans.has(seed)) plans.set(seed, planLevel(seed, LEVEL_1, true))
  return plans.get(seed)!
}

/** 有井主的一關，船放在井裡；k 同 ?lord= */
function meet(seed: number, k: number): { w: World; L: Lord } {
  const w = reuse(seed, withLord(seed))
  const lv = w.level!
  const p = { x: 0, y: 0 }
  lv.pointAt(lv.lordAt(k), p)
  w.teleport(p.x, p.y, lv.faceAt(lv.lordAt(k)), true)
  w.viewW = 104
  w.viewH = 58
  w.sub.light = false
  lv.lord!.debug(w, k)
  return { w, L: lv.lord! }
}

describe('井主還沒放進關卡', () => {
  it('關卡裡沒有牠、也沒有酒；叫牠出來的時候，沒有合適的井的關卡、新手關一個字都不變', () => {
    for (const seed of WELLS) {
      const p = planLevel(seed)
      expect(p.well, `第 ${seed} 關`).toBeNull()
      expect(new Salvage(p).items.some((l) => l.kind === LOOT.WINE), `第 ${seed} 關`).toBe(false)
    }
    for (const seed of [1, 3]) expect(withLord(seed)).toEqual(planLevel(seed))
    expect(planLevel(TRAIN_SEED, TRAINING, true)).toEqual(planLevel(TRAIN_SEED, TRAINING))
  })

  it('叫牠出來的時候：井裡沒有火山、熱泉、海流，離千眼的地盤、異文的大廳 400 公尺以上；打撈得到酒', () => {
    for (const seed of WELLS) {
      const p = withLord(seed)
      const W = p.well!
      expect(W, `第 ${seed} 關`).not.toBeNull()
      const inside = (x: number, y: number): boolean => x > W.box.x0 && x < W.box.x1 && y > W.box.y0 && y < W.box.y1
      expect(p.volcanoes.some((v) => inside(v.x, v.y)) || p.vents.some((v) => inside(v.x, v.y)), `第 ${seed} 關`).toBe(false)
      for (const o of [...p.lairs, ...(p.den ? [p.den] : [])]) expect(Math.max(o.s0 - W.s1, W.s0 - o.s1), `第 ${seed} 關`).toBeGreaterThanOrEqual(APART)
      expect(new Salvage(p).items.some((l) => l.kind === LOOT.WINE), `第 ${seed} 關`).toBe(true)
    }
  })
})

describe('井主的規則', () => {
  it('san 滿了又沒酒：進解夢；選對了解開，牠把船送到井的另一頭，這一關不再出手', () => {
    // 快滿了、沒有酒，還一直開著燈、發聲納
    const { w, L } = meet(2, 3)
    w.sub.light = w.autoPing = true
    expect(until(w, 15, () => L.dreaming)).toBe(true)
    // 夢裡不聽玩家的，也發不出聲納
    expect(w.ping()).toBe(false)
    expect(until(w, 25, () => !L.dreaming, () => L.lids >= 1 && L.pick(w, L.answer))).toBe(true)
    expect(L.got).toBe(L.need)
    expect(L.state).toBe(LORD.CARRY)
    expect(until(w, 60, () => L.state !== LORD.CARRY)).toBe(true)
    const end = { x: 0, y: 0 }
    w.level!.pointAt(L.well.s1, end)
    expect(Math.hypot(w.sub.x - end.x, w.sub.y - end.y)).toBeLessThan(5)
    expect([w.held, w.wrecked, w.muffled]).toEqual([false, false, false])
    run(w, 12)
    expect([L.state, L.show, L.over]).toEqual([LORD.DONE, 0, true])
  })

  it('沒解開：船被拍碎，也放你走，不會一直來；倒酒給牠可以主動進去', () => {
    const { w, L } = meet(2, 2)
    L.pour(true)
    const had = L.booze
    expect(until(w, 3, () => L.dreaming)).toBe(true)
    expect(L.booze).toBeLessThan(had)
    expect(until(w, 40, () => !L.busy)).toBe(true)
    expect([w.wrecked, w.held, L.over]).toEqual([true, false, true])
    run(w, 6)
    expect(L.state).toBe(LORD.DONE)
  })

  it('全速撞牠：牠會退開，可是船殼會傷、san 會多一截，而且牠記得；撞到第三次直接被抓進夢裡', () => {
    const a = meet(27, 2)
    const { san } = a.L
    const { dent } = a.w
    expect(until(a.w, 14, () => a.L.grudge > 0, () => (a.w.input.x = Math.sign(a.L.x - a.w.sub.x)))).toBe(true)
    expect(a.L.state).toBe(LORD.BACK)
    expect(a.w.dent).toBeGreaterThan(dent)
    expect(a.L.san).toBeGreaterThan(san)
    const b = meet(27, 6)
    expect(until(b.w, 14, () => b.L.dreaming, () => (b.w.input.x = Math.sign(b.L.x - b.w.sub.x)))).toBe(true)
    // 每撞一次，夢就難一點
    expect(b.L.need).toBeGreaterThan(6)
  })

  it('san、酒、撞過幾次存得起來；解過夢的接著開也不會再出現', () => {
    const { L } = meet(6, 2)
    Object.assign(L, { san: 0.4, booze: 1.3, grudge: 1 })
    const b = meet(6, 1).L
    b.load(L.save())
    expect([b.san, b.booze, b.grudge, b.state]).toEqual([0.4, 1.3, 1, LORD.AWAY])
    b.load({ ...L.save(), over: true })
    expect(b.state).toBe(LORD.DONE)
  })

  it('關燈、關聲納照路線開，穿得過牠的井', () => {
    const { w, L } = meet(2, 1)
    const bot = new RouteBot(w.level!)
    bot.s = w.level!.lordAt(1)
    expect(until(w, 240, () => bot.s > L.well.s1 + 25, () => bot.drive(w, 1 / 30))).toBe(true)
    expect(w.wrecks + w.mauls).toBe(0)
  })
})

/** 觸手的中線穿過斗篷幾次（每一截跟每一個三角形求交點） */
function pierced(P: LordPose, L: Lord): number {
  const { px, py, pz } = L.cloth
  let n = 0
  for (let s = 0; s < NBACK; s++) {
    const [ax, ay, az] = [P.ax[s], P.ay[s], P.az[s]]
    const [dx, dy, dz] = [P.bx[s] - ax, P.by[s] - ay, P.bz[s] - az]
    for (let k = 0; k < HOOD0 - FC; k++) {
      const a = k
      const b = (k + 1) % FC === 0 ? k - FC + 1 : k + 1
      if (Math.min(px[a], px[b], px[a + FC], px[b + FC]) > Math.max(ax, ax + dx) || Math.max(px[a], px[b], px[a + FC], px[b + FC]) < Math.min(ax, ax + dx)) continue
      if (Math.min(py[a], py[b], py[a + FC], py[b + FC]) > Math.max(ay, ay + dy) || Math.max(py[a], py[b], py[a + FC], py[b + FC]) < Math.min(ay, ay + dy)) continue
      for (const [i, j, m] of [[a, b, a + FC], [b + FC, a + FC, b]]) {
        const [ux, uy, uz] = [px[j] - px[i], py[j] - py[i], pz[j] - pz[i]]
        const [vx, vy, vz] = [px[m] - px[i], py[m] - py[i], pz[m] - pz[i]]
        const [hx, hy, hz] = [dy * vz - dz * vy, dz * vx - dx * vz, dx * vy - dy * vx]
        const q = ux * hx + uy * hy + uz * hz
        if (Math.abs(q) < 1e-12) continue
        const [sx, sy, sz] = [ax - px[i], ay - py[i], az - pz[i]]
        const u = (sx * hx + sy * hy + sz * hz) / q
        const [gx, gy, gz] = [sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux]
        const v = (dx * gx + dy * gy + dz * gz) / q
        const t = (vx * gx + vy * gy + vz * gz) / q
        if (u >= 0 && v >= 0 && u + v <= 1 && t >= 0 && t <= 1) n++
      }
    }
  }
  return n
}

describe('井主的樣子', () => {
  /** 牠自己怎麼動：t 秒的時候離起點多遠、船在牠的右邊幾公尺 */
  const MOVES: Record<string, (t: number) => [number, number, number]> = {
    站著: () => [0, 0, 50],
    往下衝: (t) => [0, -15 * t, 50],
    往上衝: (t) => [0, 15 * t, 50],
    從船底下繞過去: (t) => [48 * Math.cos((t * Math.PI) / 4.5), -24 + 24 * Math.sin((t * Math.PI) / 4.5), -48 * Math.cos((t * Math.PI) / 4.5)],
  }

  it('怎麼動斗篷都不會壞掉，觸手跟著布走、不會從布中間穿出來；一下子換到很遠的地方也一樣', () => {
    const { w, L } = meet(6, 2)
    const C = L.cloth
    const P = new LordPose()
    for (const [name, f] of Object.entries(MOVES)) {
      C.reset()
      let hits = 0
      let frames = 0
      for (let i = 0; i < 9 * 60; i++) {
        const t = i / 60
        const [x, y, to] = f(t)
        L.x = x + (i > 480 ? 200 : 0)
        L.y = y
        w.t = 100 + t
        C.step(w.t, 1 / 60, L.x, L.y, L.x + to, L.y, 0.3)
        if (i < 120 || i % 30) continue
        P.update(L, w)
        frames++
        hits += pierced(P, L)
        for (let k = 0; k < NVERT; k++) {
          const d = Math.hypot(C.px[k] - C.bx, C.py[k] - C.by)
          if (!(d < 95) || !(Math.abs(C.pz[k]) < 0.6 * CAM)) throw new Error(`${name} ${t.toFixed(1)} 秒：布的第 ${k} 個點跑掉了（${d}）`)
        }
        expect(C.pz.subarray(0, FC * FR).some(Number.isNaN)).toBe(false)
      }
      // 以前每一格都有 4～7 次
      expect(hits / frames, name).toBeLessThan(0.4)
    }
  })

  it('畫進 Field：用跟潛水艇一樣的挑字、自己的材質；不在的時候什麼都不留。GPU 版的資料剛好 LORD_TEX 個像素', () => {
    const { w, L } = meet(6, 2)
    const r = new Renderer()
    const count = (): number => {
      const f = r.render(w, 160, 48, 1)
      return f.sm.reduce((n: number, m) => n + (m === MAT.CLOAK || m === MAT.MIRE ? 1 : 0), 0)
    }
    run(w, 0.5)
    expect(count()).toBeGreaterThan(1500)
    const P = new LordPose()
    P.update(L, w)
    const d = new Float32Array(4 * (LORD_TEX + 2)).fill(-777)
    packLord(P, w.cam.x, d, 1)
    expect(d.subarray(0, 4).every((v) => v === -777) && d.subarray(4 * (LORD_TEX + 1)).every((v) => v === -777)).toBe(true)
    expect(d.subarray(4, 4 * (LORD_TEX + 1)).every((v) => v !== -777 && Number.isFinite(v))).toBe(true)
    expect(P.fade.subarray(NBACK, NSEG).every((v) => v === 0 || v === 1)).toBe(true)
    L.show = L.san = L.grip = 0
    expect(count()).toBe(0)
  })
})
