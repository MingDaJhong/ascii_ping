/**
 * 井主（core/level/lord.ts、well.ts、gem.ts，樣子在 lordcloth.ts、lordskin.ts、dreamskin.ts）。牠還沒放進關卡（well.ts 的 LORD_ON：
 * 使用者還要調很多），所以這裡只守住不會再變的幾件事；san 漲多快、牠多快、圈多大這些數字會一直調，不測：
 *   關卡裡沒有牠；叫得出來的時候，同一時間只有一個王
 *   不會卡死：san 滿了進解夢，解開、沒解開都放你走，這一關不再出手；照路線走一定過得去
 *   撞牠要付代價（使用者決定的：不然大家都用撞的）：睜著眼的時候撞就是自己送上門
 *   項鍊缺的眼睛（使用者挑的）：要潛進千眼的窩裡拿；帶著的時候千眼聽得兩倍遠；還給牠才會送船
 *   存起來接得回來
 *   轉身、往上往下衝的時候斗篷不會壞掉，觸手不會從布中間穿出來（使用者回報過）
 */
import { describe, expect, it } from 'vitest'
import { MAT } from '../../src/core/grid'
import { EYE, type Eyes } from '../../src/core/level/eyes'
import { GEM, Gem, KEEN } from '../../src/core/level/gem'
import { APART } from '../../src/core/level/lair'
import { RouteBot } from '../../src/core/level/level'
import { LOOT, Salvage } from '../../src/core/level/loot'
import { ACT, BEATEN, LORD, type Lord } from '../../src/core/level/lord'
import { CAM, FC, FR, HOOD0, NVERT } from '../../src/core/level/lordcloth'
import { LORD_TEX, LordPose, NBACK, NSEG, packLord } from '../../src/core/level/lordskin'
import { BODY_MID, LEVEL_1, type LevelPlan, planLevel, TRAIN_SEED, TRAINING } from '../../src/core/level/plan'
import { Renderer } from '../../src/core/render'
import type { World } from '../../src/core/world'
import { reuse, run, until } from './util'

/** 有合適的井的關卡（叫牠出來才有） */
const WELLS = [2, 6, 8, 22, 27, 32]
/** 井前面有一條夠深的死路，千眼睡在裡面守著項鍊缺的眼睛的關卡（22 直的、77 橫的） */
const GEMS = [7, 13, 22, 53, 77, 86]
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
  it('關卡裡沒有牠；叫牠出來的時候，沒有合適的井的關卡、新手關一個字都不變', () => {
    for (const seed of WELLS) expect(planLevel(seed).well, `第 ${seed} 關`).toBeNull()
    for (const seed of [1, 3]) expect(withLord(seed)).toEqual(planLevel(seed))
    expect(planLevel(TRAIN_SEED, TRAINING, true)).toEqual(planLevel(TRAIN_SEED, TRAINING))
  })

  it('叫牠出來的時候：井裡沒有火山、熱泉，離千眼的地盤、異文的大廳 400 公尺以上；酒先拔掉了，打撈不到', () => {
    for (const seed of new Set([...WELLS, ...GEMS])) {
      const p = withLord(seed)
      const W = p.well!
      expect(W, `第 ${seed} 關`).not.toBeNull()
      const inside = (x: number, y: number): boolean => x > W.box.x0 && x < W.box.x1 && y > W.box.y0 && y < W.box.y1
      expect(p.volcanoes.some((v) => inside(v.x, v.y)) || p.vents.some((v) => inside(v.x, v.y)), `第 ${seed} 關`).toBe(false)
      for (const o of [...p.lairs, ...(p.den ? [p.den] : [])]) expect(Math.max(o.s0 - W.s1, W.s0 - o.s1), `第 ${seed} 關`).toBeGreaterThanOrEqual(APART)
      expect(new Salvage(p).items.some((l) => l.kind === LOOT.WINE), `第 ${seed} 關`).toBe(false)
    }
  })
})

describe('井主的規則', () => {
  /** 解夢：指針在白格子裡就按 */
  const solve = (w: World, L: Lord): boolean => until(w, 45, () => !L.dreaming, () => L.past > 0.02 && L.past < L.wide - 0.01 && L.tap(w))
  /** 全速往牠那邊開 */
  const charge = (w: World, L: Lord): number => (w.input.x = Math.sign(L.x - w.sub.x))

  it('san 滿了進解夢；帶著項鍊缺的眼睛解開了：牠把眼睛裝回去，把船送到井的另一頭，這一關不再出手', () => {
    // 快滿了，還一直開著燈、發聲納
    const { w, L } = meet(2, 3)
    L.gem = new Gem(null)
    L.gem.give()
    w.sub.light = w.autoPing = true
    expect(until(w, 15, () => L.dreaming)).toBe(true)
    // 夢裡不聽玩家的，也發不出聲納
    expect(w.ping()).toBe(false)
    expect(solve(w, L)).toBe(true)
    expect([L.prog, L.state]).toEqual([1, LORD.CARRY])
    // 先裝回去才開始送
    const at = { x: w.sub.x, y: w.sub.y }
    expect(until(w, 5, () => L.gem!.state === GEM.BACK)).toBe(true)
    expect(Math.hypot(w.sub.x - at.x, w.sub.y - at.y)).toBeLessThan(3)
    expect(until(w, 60, () => L.state !== LORD.CARRY)).toBe(true)
    const end = { x: 0, y: 0 }
    w.level!.pointAt(L.well.s1, end)
    expect(Math.hypot(w.sub.x - end.x, w.sub.y - end.y)).toBeLessThan(5)
    expect([w.held, w.wrecked, w.muffled]).toEqual([false, false, false])
    run(w, 12)
    expect([L.state, L.show, L.over]).toEqual([LORD.DONE, 0, true])
  })

  it('沒帶眼睛、或是撞過牠：解開了只放你走，不送船；帶著的眼睛牠照樣收回去', () => {
    for (const grudge of [NaN, 1]) {
      const { w, L } = meet(2, 9)
      if (grudge) {
        L.gem = new Gem(null)
        L.gem.give()
        L.grudge = grudge
      } else L.gem = null
      const at = { x: w.sub.x, y: w.sub.y }
      expect(until(w, 8, () => !L.busy)).toBe(true)
      expect([L.state, L.over, w.held, w.wrecked]).toEqual([LORD.LEAVE, true, false, false])
      expect(until(w, 15, () => L.state === LORD.DONE)).toBe(true)
      expect(Math.hypot(w.sub.x - at.x, w.sub.y - at.y)).toBeLessThan(15)
      expect(L.gem?.state ?? GEM.BACK).toBe(GEM.BACK)
    }
  })

  it('沒解開有兩種，牠都轉身離開、這一關不再出手：船被拍碎；項鍊變成一隻千眼來追你，以後住在這口井裡', () => {
    const a = meet(2, 8)
    expect(until(a.w, 8, () => !a.L.busy)).toBe(true)
    expect([a.w.wrecked, a.w.held, a.L.over, a.L.pet]).toEqual([true, false, true, null])
    const b = meet(2, 7)
    const { eyes } = b.w.level!
    const n = eyes.length
    expect(until(b.w, 8, () => b.L.pet !== null)).toBe(true)
    expect([b.w.wrecked, b.w.held, b.L.over, eyes.length]).toEqual([false, false, true, n + 1])
    const { x, y } = b.L.pet!.lair
    const { box } = b.L.well
    expect(x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1).toBe(true)
    for (const { w, L } of [a, b]) expect(until(w, 15, () => L.state === LORD.DONE)).toBe(true)
    // 接著開：那隻千眼還在，牠不會再來
    const c = meet(2, 1)
    c.L.load(JSON.parse(JSON.stringify(b.L.save())))
    expect([c.L.state, c.w.level!.eyes.length, c.L.pet!.lair.x, c.L.pet!.lair.y]).toEqual([LORD.DONE, n + 1, x, y])
  })

  it('撞牠一定有代價：兜帽全黑才撞得動，san 退一截可是船殼會傷、牠會記仇；紅眼睛睜著的時候撞就是自己送上門', () => {
    const a = meet(27, 2)
    const { san } = a.L
    const { dent } = a.w
    expect(until(a.w, 14, () => a.L.grudge > 0, () => charge(a.w, a.L))).toBe(true)
    // 還沒出手就撞：不算撞中破綻
    expect([a.L.state, a.L.hits]).toEqual([LORD.BACK, 0])
    expect(a.w.dent).toBeGreaterThan(dent)
    expect(a.L.san).toBeLessThan(san)
    // 瘋到紅眼睛一直睜著
    const b = meet(27, 2)
    b.L.san = 0.7
    expect(until(b.w, 14, () => b.L.state === LORD.GRAB, () => charge(b.w, b.L))).toBe(true)
    expect(b.L.grudge).toBe(0)
    expect(b.L.san).toBeGreaterThan(0.7)
    expect(b.w.dent).toBeGreaterThan(0)
  })

  it('抓準撲空的破綻撞中 BEATEN 次：牠逃走，這一關不再來', () => {
    const { w, L } = meet(27, 6)
    expect(L.hits).toBe(BEATEN - 1)
    const push = (): void => {
      if (L.state === LORD.STALK && L.act !== ACT.OPEN) {
        L.act = ACT.OPEN
        L.actT = w.t
      }
      charge(w, L)
    }
    expect(until(w, 20, () => L.over, push)).toBe(true)
    expect([L.hits, w.held]).toEqual([BEATEN, false])
    w.input.x = 0
    expect(until(w, 15, () => L.state === LORD.DONE)).toBe(true)
  })

  it('san、撞過幾次、眼睛帶在船上存得起來；解過夢的接著開也不會再出現；舊的存檔沒有眼睛、還有酒也讀得進來', () => {
    const { L } = meet(22, 1)
    Object.assign(L, { san: 0.4, grudge: 2, hits: 1 })
    L.gem!.give()
    const b = meet(22, 1).L
    b.load(JSON.parse(JSON.stringify(L.save())))
    expect([b.san, b.grudge, b.hits, b.gem!.state, b.state]).toEqual([0.4, 2, 1, GEM.CARRY, LORD.AWAY])
    // 正在飛回墜子的時候存的：當作還了
    L.gem!.home(0, 1)
    b.load({ ...L.save(), over: true })
    expect([b.gem!.state, b.state]).toEqual([GEM.BACK, LORD.DONE])
    const c = meet(22, 1).L
    c.load({ san: 0.3, booze: 1.5, grudge: 1, over: false })
    expect([c.booze, c.grudge, c.hits, c.gem!.state]).toEqual([0, 1, 0, GEM.HOME])
  })

  it('關燈、關聲納照路線開，穿得過牠的井', () => {
    const { w, L } = meet(2, 1)
    const bot = new RouteBot(w.level!)
    bot.s = w.level!.lordAt(1)
    expect(until(w, 240, () => bot.s > L.well.s1 + 25, () => bot.drive(w, 1 / 30))).toBe(true)
    expect(w.wrecks + w.mauls).toBe(0)
  })
})

describe('項鍊缺的眼睛', () => {
  it('千眼睡在井前面一條死路的最裡面，眼睛在牠面前：路過撿不到，洞口有小眼珠帶路，那條死路不放打撈箱', () => {
    const p = { x: 0, y: 0 }
    for (const seed of GEMS) {
      const plan = withLord(seed)
      const l = plan.lairs.find((o) => o.gem)!
      expect(l, `第 ${seed} 關`).toBeDefined()
      expect(l.s1, `第 ${seed} 關`).toBeLessThan(plan.well!.s0)
      const w = reuse(seed, plan)
      const g = l.gem!
      expect(w.terrain.sdf(g.x, g.y), `第 ${seed} 關`).toBeGreaterThan(5)
      // 離路線一艘船以上：要特地開進去
      let near = Infinity
      for (let s = l.s0; s < l.s1; s += 2) {
        w.level!.pointAt(s, p)
        near = Math.min(near, Math.hypot(p.x - g.x, p.y + BODY_MID - g.y))
      }
      expect(near, `第 ${seed} 關`).toBeGreaterThan(20)
      expect(g.trail.length, `第 ${seed} 關`).toBeGreaterThan(0)
      const far = g.trail.map((q) => Math.hypot(q.x - g.x, q.y - g.y))
      expect(far, `第 ${seed} 關`).toEqual([...far].sort((a, b) => b - a))
      expect(plan.caches.some((c) => Math.hypot(c.x - l.x, c.y - l.y) < 40), `第 ${seed} 關`).toBe(false)
    }
  })

  /** 船在窩的前面、離眼睛 26 公尺，往眼睛慢慢開（快一點會擦到岩壁，那個聲音就會吵醒牠）；拿到以後往回退 sec 秒 */
  const steal = (seed: number, light: boolean, sec: number): { w: World; L: Lord; e: Eyes } => {
    const w = reuse(seed, withLord(seed))
    const L = w.level!.lord!
    const G = L.gem!
    const { lair } = G
    const [ux, uy] = [(G.x - lair!.x) / 32, (G.y - lair!.y) / 32]
    w.teleport(G.x + 26 * ux, G.y - BODY_MID + 26 * uy, ux > 0.5 ? -1 : 1, true)
    w.viewW = 104
    w.viewH = 58
    w.sub.light = light
    const go = (v: number) => (): void => {
      w.input.x = v * ux
      w.input.y = v * uy
    }
    expect(until(w, 20, () => G.state === GEM.CARRY, go(-0.22)), `第 ${seed} 關`).toBe(true)
    run(w, sec, go(0.22))
    return { w, L, e: w.level!.eyes.find((o) => o.lair === lair)! }
  }

  it('關著燈慢慢潛進去拿得走：牠半睜開眼睛瞄一下又睡回去，沒有追；帶著的時候每一隻千眼都聽得兩倍遠，沒有了就恢復', () => {
    for (const seed of [22, 77]) {
      const { w, L, e } = steal(seed, false, 5)
      expect([e.state, e.bites], `第 ${seed} 關`).toEqual([EYE.SLEEP, 0])
      expect(w.level!.eyes.map((o) => o.keen), `第 ${seed} 關`).toEqual(w.level!.eyes.map(() => KEEN))
      const far = e.earR
      L.gem!.drop(w.t)
      run(w, 0.1)
      expect(e.earR * KEEN, `第 ${seed} 關`).toBeCloseTo(far, 6)
    }
  })

  it('燈開著去拿：牠看到船，醒過來追', () => {
    const { w, e } = steal(22, true, 0)
    expect(until(w, 8, () => e.state === EYE.WAKE || e.state === EYE.HUNT)).toBe(true)
  })

  it('帶著它過了井都沒還：掉下去，不會一路帶到終點', () => {
    const { w, L } = meet(22, 11)
    const p = { x: 0, y: 0 }
    expect(L.gem!.state).toBe(GEM.CARRY)
    w.level!.pointAt(L.well.s1 + 80, p)
    w.teleport(p.x, p.y, 1, true)
    run(w, 0.2)
    expect(L.gem!.state).toBe(GEM.LOST)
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
