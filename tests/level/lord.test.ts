/**
 * 井主（core/level/lord.ts、well.ts，樣子在 lordcloth.ts、lordskin.ts、dreamskin.ts）。只守住使用者定案的規則；
 * san 漲多快、牠多快、圈多大這些數字會一直調，不測：
 *   少見（大約五關一關），新手關沒有；同一時間只有一個王
 *   一來就抓，抓完不走；破綻沒被撞的話下一輪多抓一下（使用者：光靠閃躲就過得去，沒有理由撞牠）
 *   不會卡死：san 滿了進解夢，解開、沒解開都放你走，這一關不再出手；照路線走一定過得去
 *   撞牠要付代價（不然大家都用撞的）：睜著眼的時候撞就是自己送上門；可是要比硬闖划算：抓準破綻撞中的不記仇、船傷得輕、夢短一點
 *   打跑要有交代：仰頭大叫、轉身、一划把船推開、瘋狂值一路退到空；要走了眼睛就不再盯著船（每一種離開都一樣）
 *   解夢：時間越少、越接近解開都越激烈；沒解開是四條觸手一起砸下來，不是一條一條打；沒走 GPU 的時候轉盤優先，背後的火省著算
 *   帶著千眼的小孩遇到牠：直接互助、送船，不用解夢（媽媽趕來的在 gem.test.ts；沒解開、夢沒有醒的在 curse.test.ts）
 *   存起來接得回來
 *   轉身、往上往下衝、奮力划水的時候斗篷不會壞掉，觸手不會從布中間穿出來（使用者回報過）
 * 送船、打跑的那一划怎麼游在 ride.test.ts
 */
import { describe, expect, it } from 'vitest'
import { MAUL_ROUNDS } from '../../src/core/fault'
import { MAT } from '../../src/core/grid'
import { GEM } from '../../src/core/level/gem'
import { APART } from '../../src/core/level/lair'
import { RouteBot } from '../../src/core/level/level'
import { FLEE } from '../../src/core/level/flee'
import { ACT, BEATEN, DREAM_T, LORD, type Lord, SMASH } from '../../src/core/level/lord'
import { CAM, FC, FR, HOOD0, NVERT } from '../../src/core/level/lordcloth'
import { LORD_TEX, LordPose, NBACK, NLOOK, NSEG, packLord } from '../../src/core/level/lordskin'
import { BODY_MID, planLevel, TRAIN_SEED, TRAINING } from '../../src/core/level/plan'
import { Renderer } from '../../src/core/render'
import type { World } from '../../src/core/world'
import { GEMS, meet, WELLS, withLord } from './lord-util'
import { clearance, run, until } from './util'

describe('有井主的關卡', () => {
  it('不是每一關都有（大約五關一關），項鍊缺一顆眼睛的更少；新手關沒有', () => {
    const plans = Array.from({ length: 60 }, (_, i) => withLord(i + 1))
    const has = plans.filter((p) => p.well)
    expect(has.length).toBeGreaterThanOrEqual(7)
    expect(has.length).toBeLessThanOrEqual(20)
    const kid = has.filter((p) => p.lairs.some((l) => l.gem)).length
    expect(kid).toBeGreaterThan(0)
    expect(kid).toBeLessThan(has.length / 2)
    // 小孩只有井主要：沒有牠的關卡不會有
    for (const p of plans) if (!p.well) expect(p.lairs.some((l) => l.gem)).toBe(false)
    expect(planLevel(TRAIN_SEED, TRAINING).well).toBeNull()
  })

  it('井裡沒有火山、熱泉，離千眼的地盤、異文的大廳 400 公尺以上', () => {
    for (const seed of new Set([...WELLS, ...GEMS])) {
      const p = withLord(seed)
      const W = p.well!
      expect(W, `第 ${seed} 關`).not.toBeNull()
      const inside = (x: number, y: number): boolean => x > W.box.x0 && x < W.box.x1 && y > W.box.y0 && y < W.box.y1
      expect(p.volcanoes.some((v) => inside(v.x, v.y)) || p.vents.some((v) => inside(v.x, v.y)), `第 ${seed} 關`).toBe(false)
      for (const o of [...p.lairs, ...(p.den ? [p.den] : [])]) expect(Math.max(o.s0 - W.s1, W.s0 - o.s1), `第 ${seed} 關`).toBeGreaterThanOrEqual(APART)
    }
  })
})

describe('井主的規則', () => {
  /** 解夢：指針在亮著的窗裡就按 */
  const solve = (w: World, L: Lord): boolean => until(w, 45, () => !L.dreaming, () => L.past > 0.02 && L.past < L.wide - 0.01 && L.tap(w))
  /** 全速往牠那邊開 */
  const charge = (w: World, L: Lord): number => (w.input.x = Math.sign(L.x - w.sub.x))

  it('一來就抓，不用先撞牠：停著一定被抓到，san 大漲、船殼受傷、沿著路線往回拖一段；抓完不走，馬上再來', () => {
    const { w, L } = meet(27, 2)
    const at = (): number => w.level!.progress(w.sub.x, w.sub.y)
    let [san, from] = [0, 0]
    const note = (): void => void ([san, from] = [L.san, at()])
    expect(until(w, 10, () => L.state === LORD.GRAB, note)).toBe(true)
    expect([L.grudge, w.held]).toEqual([0, true])
    expect(L.san).toBeGreaterThan(san + 0.15)
    expect(w.dent).toBeGreaterThan(0)
    expect(until(w, 6, () => L.state !== LORD.GRAB)).toBe(true)
    expect([L.state, w.held]).toEqual([LORD.STALK, false])
    expect(from - at()).toBeGreaterThan(40)
    expect(until(w, 12, () => L.state === LORD.GRAB || L.dreaming)).toBe(true)
  })

  it('躲開以後破綻沒被撞：牠不走，爬起來再抓一輪，而且多抓一下（光靠閃躲過不去）', () => {
    const { w, L } = meet(27, 2)
    const rounds: number[] = []
    let [n, aimed, limp] = [0, -Infinity, false]
    run(w, 30, () => {
      L.san = 0.1
      // 每一下都躲掉（圈搬到旁邊，跟會不會開船沒有關係）
      if (L.act === ACT.AIM || L.act === ACT.SHOOT) L.aimX = L.tx + 90
      if (L.aimT !== aimed) n++
      aimed = L.aimT
      if (L.act === ACT.OPEN && !limp) {
        rounds.push(n)
        n = 0
      }
      limp = L.act === ACT.OPEN
    })
    expect([L.state, L.grudge, L.hits]).toEqual([LORD.STALK, 0, 0])
    expect(rounds.slice(0, 3)).toEqual([1, 2, 3])
  })

  it('san 滿了進解夢；解開了只放你走，不送船（不然故意被抓就是過井最快的辦法），這一關不再出手', () => {
    // 快滿了，還一直開著燈、發聲納
    const { w, L } = meet(2, 3)
    w.sub.light = w.autoPing = true
    expect(until(w, 15, () => L.dreaming)).toBe(true)
    // 夢裡不聽玩家的，也發不出聲納
    expect(w.ping()).toBe(false)
    const at = { x: w.sub.x, y: w.sub.y }
    expect(solve(w, L)).toBe(true)
    expect([L.prog, L.state, L.over, w.held, w.wrecked, L.curse.on]).toEqual([1, LORD.LEAVE, true, false, false, false])
    expect(until(w, 15, () => L.state === LORD.DONE)).toBe(true)
    expect(Math.hypot(w.sub.x - at.x, w.sub.y - at.y)).toBeLessThan(25)
    run(w, 12)
    expect([L.state, L.show]).toEqual([LORD.DONE, 0])
  })

  it('帶著千眼的小孩遇到牠：不出手、san 不漲、不用解夢（撞過牠也一樣），小孩飛回墜子以後才開始送，送到井的另一頭', () => {
    const { w, L } = meet(2, 5)
    L.grudge = 1
    let [act, san] = [0, 0]
    expect(until(w, 20, () => L.state === LORD.CARRY, () => {
      act = Math.max(act, L.act)
      san = Math.max(san, L.san)
    })).toBe(true)
    expect([act, san, L.over]).toEqual([ACT.NONE, 0, true])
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
    expect([L.state, L.show]).toEqual([LORD.DONE, 0])
  })

  it('沒解開：船當場被拍碎（跟千眼咬滿三口一樣，焊完還要轉手輪），或是夢沒有醒；項鍊都不會留下來，牠轉身離開、這一關不再出手', () => {
    for (const k of [8, 7]) {
      const { w, L } = meet(2, k)
      const n = w.level!.eyes.length
      expect(until(w, 8, () => !L.busy)).toBe(true)
      expect([w.wrecked, L.curse.on, w.held, L.over]).toEqual([k === 8, k === 7, false, true])
      if (k === 8) expect(w.faults.rounds).toBe(MAUL_ROUNDS)
      expect(until(w, 15, () => L.state === LORD.DONE)).toBe(true)
      // 以前是項鍊斷掉變成一隻千眼：牠要船幫牠找齊項鍊，不應該留下來（使用者決定的）
      expect(w.level!.eyes.length).toBe(n)
    }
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

  /** 牠撲空了（破綻），全速撞過去 */
  const punish = (w: World, L: Lord) => (): void => {
    if (L.state === LORD.STALK && L.act !== ACT.OPEN) {
      L.act = ACT.OPEN
      L.actT = w.t
    }
    charge(w, L)
  }

  it('抓準破綻撞中的不記仇，船傷得比亂撞輕；撞中過幾次，夢就短一點', () => {
    const a = meet(27, 2)
    expect(until(a.w, 14, () => a.L.hits > 0, punish(a.w, a.L))).toBe(true)
    expect(a.L.grudge).toBe(0)
    const b = meet(27, 2)
    expect(until(b.w, 14, () => b.L.grudge > 0, () => charge(b.w, b.L))).toBe(true)
    expect(a.w.dent).toBeLessThan(0.7 * b.w.dent)
    /** 撞中過 hits 次、亂撞過 grudge 次以後進夢，要按對幾次 */
    const need = (hits: number, grudge: number): number => {
      const { w, L } = meet(2, 1)
      Object.assign(L, { hits, grudge })
      L.debug(w, 4)
      return L.need
    }
    const fresh = need(0, 0)
    for (let k = 1; k < BEATEN; k++) expect(need(k, 0)).toBeLessThan(need(k - 1, 0))
    expect(need(0, 1)).toBeGreaterThan(fresh)
  })

  it('抓準撲空的破綻撞中 BEATEN 次：牠逃走，這一關不再來', () => {
    const { w, L } = meet(27, 6)
    expect(L.hits).toBe(BEATEN - 1)
    expect(until(w, 20, () => L.over, punish(w, L))).toBe(true)
    expect([L.hits, L.state, w.held]).toEqual([BEATEN, LORD.FLEE, false])
    w.input.x = 0
    expect(until(w, 15, () => L.state === LORD.DONE)).toBe(true)
  })

  /** 眼珠往船那邊偏多少（負的 = 看另一邊）、往上偏多少 */
  const gaze = (P: LordPose, w: World, L: Lord): [number, number] => {
    P.update(L, w)
    return [Math.sign(w.sub.x - L.x) * P.gx[NLOOK - 1], P.gy[NLOOK - 1]]
  }

  it('打跑有交代：仰頭大叫（看上面、畫面在震）、轉身（不看船了）、一划把船推開，瘋狂值一路退到空；船一直可以開', () => {
    const { w, L } = meet(22, 14)
    const P = new LordPose()
    const at = (u: number): boolean => until(w, 10, () => w.t - L.since > u)
    expect(at(0.5 * (FLEE.HOWL + FLEE.TURN))).toBe(true)
    expect(gaze(P, w, L)[1]).toBeGreaterThan(0.6)
    expect([w.jolt > 0.5, L.busy, L.san > 0.1]).toEqual([true, false, true])
    expect(at(FLEE.DASH - 0.1)).toBe(true)
    expect(gaze(P, w, L)[0]).toBeLessThan(-0.1)
    const x = w.sub.x
    const side = Math.sign(L.x - x)
    let { san } = L
    expect(until(w, 10, () => L.state === LORD.DONE, () => {
      expect(L.san).toBeLessThanOrEqual(san)
      san = L.san
    })).toBe(true)
    expect((x - w.sub.x) * side).toBeGreaterThan(3)
    expect([L.san < 0.01, L.show, w.washX, w.washY, w.dent]).toEqual([true, 0, 0, 0, 0])
  })

  it('被那一划推去撞到岩壁不受傷：打贏了還扣血很冤枉', () => {
    const { w, L } = meet(22, 14)
    expect(until(w, 10, () => w.t - L.since > FLEE.DASH - 0.1)).toBe(true)
    // 背後兩公尺就是岩壁
    const s = w.sub
    const from = s.x
    const back = Math.sign(s.x - L.x)
    while (clearance(w, s.x, s.y, 0, s.k) > 0) s.x += 0.25 * back
    s.x -= 2 * back
    L.x += s.x - from
    const { dent } = w
    let bump = 0
    expect(until(w, 10, () => L.state === LORD.DONE, () => void (bump = Math.max(bump, w.bump)))).toBe(true)
    expect(bump).toBeGreaterThan(0.5)
    expect(w.dent).toBe(dent)
  })

  it('解開夢放你走的時候也一樣：一轉身眼睛就不看船了', () => {
    const { w, L } = meet(2, 9)
    const P = new LordPose()
    expect(until(w, 15, () => L.state === LORD.LEAVE && L.show > 0.5 && L.aloof > 0.95)).toBe(true)
    expect(gaze(P, w, L)[0]).toBeLessThan(-0.1)
  })

  it('san、撞過幾次、眼睛帶在船上存得起來；解過夢的接著開也不會再出現；舊的存檔沒有眼睛也讀得進來', () => {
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
    c.load({ san: 0.3, grudge: 1, over: false })
    expect([c.san, c.grudge, c.hits, c.gem!.state]).toEqual([0.3, 1, 0, GEM.HOME])
    // 夢還沒醒的時候存的：接著開就醒了
    const d = meet(2, 7)
    expect(until(d.w, 8, () => d.L.curse.on)).toBe(true)
    const e = meet(2, 1).L
    e.load(d.L.save())
    expect([e.curse.on, e.state]).toEqual([false, LORD.DONE])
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

  it('奮力划水的時候（被打跑 14、送船 5：捲起來、甩直、衝出去）也一樣', () => {
    // 2 往上送、22 往下送
    for (const [seed, k] of [[2, 14], [22, 14], [2, 5], [22, 5]]) {
      const { w, L } = meet(seed, k)
      const C = L.cloth
      const P = new LordPose()
      let [hits, frames, n] = [0, 0, 0]
      expect(until(w, 40, () => L.state === LORD.DONE, () => {
        // 求交點很慢：送船二十秒，隔久一點看一次（每一下都落在不一樣的地方）
        if (n++ % (k === 5 ? 15 : 6) || L.show < 0.05) return
        P.update(L, w)
        frames++
        hits += pierced(P, L)
        for (let i = 0; i < NVERT; i++) if (!(Math.hypot(C.px[i] - C.bx, C.py[i] - C.by) < 95)) throw new Error(`第 ${seed} 關 lord=${k}：布的第 ${i} 個點跑掉了`)
      })).toBe(true)
      expect(frames).toBeGreaterThan(20)
      expect(hits / frames, `第 ${seed} 關 lord=${k}`).toBeLessThan(0.4)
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

describe('解夢', () => {
  /** 眼皮剛張開的那一刻 */
  const dream = (seed: number): { w: World; L: Lord } => {
    const m = meet(seed, 4)
    expect(until(m.w, 12, () => m.L.dreaming && m.L.veil >= 1)).toBe(true)
    return m
  }

  it('越來越激烈（火多大、觸手多躁動都照 blaze）：什麼都不按，時間越少越激烈；一直按對，時間還很多也一樣激烈', () => {
    const idle = dream(6)
    run(idle.w, 2)
    const calm = idle.L.blaze
    expect(calm).toBeLessThan(0.2)
    run(idle.w, 0.8 * DREAM_T)
    expect([idle.L.dreaming, idle.L.prog]).toEqual([true, 0])
    expect(idle.L.blaze).toBeGreaterThan(0.6)
    const { w, L } = dream(6)
    const t0 = w.t
    expect(until(w, DREAM_T, () => L.prog > 0.7, () => L.past > 0.004 && L.past < L.wide - 0.01 && L.tap(w))).toBe(true)
    expect(w.t - t0).toBeLessThan(0.7 * DREAM_T)
    expect(L.blaze).toBeGreaterThan(0.6)
  })

  it('沒解開、拍碎：四條觸手先一起舉得遠遠的，再同一下砸在船上；打到的那一刻船才碎，整個畫面重重一震', () => {
    const { w, L } = meet(2, 8)
    const P = new LordPose()
    const per = (NSEG - NBACK) / 4
    /** 每一條觸手離船殼最近幾公尺（負的 = 壓在船上） */
    const gaps = (): number[] => {
      P.update(L, w)
      const p = w.pose()
      return [0, 1, 2, 3].map((n) => {
        let m = Infinity
        for (let k = NBACK + n * per; k < NBACK + (n + 1) * per; k++) m = Math.min(m, Math.hypot(Math.max(0, Math.abs(P.bx[k] - p.x) - 13), P.by[k] - p.y - BODY_MID) - 4 - P.br[k])
        return m
      })
    }
    expect(until(w, 8, () => L.state === LORD.CRUSH)).toBe(true)
    run(w, SMASH - 0.2)
    expect(w.wrecked).toBe(false)
    expect(Math.min(...gaps())).toBeGreaterThan(3)
    let jolt = 0
    run(w, 0.27, () => void (jolt = Math.max(jolt, w.jolt)))
    expect(w.wrecked).toBe(true)
    expect(Math.max(...gaps())).toBeLessThan(0)
    expect(jolt).toBeGreaterThan(2)
  })

  it('CPU 版玩的時候火省著算（一格只換一截）：剛張開的那一格是完整的，時間停住幾格以後也一樣；不說的話（量時間、跟 GPU 比）都是完整的', () => {
    const { w } = dream(6)
    const [full, lean] = [new Renderer(), new Renderer()]
    expect(full.lean).toBe(false)
    lean.lean = true
    /** 跟完整的比：幾成的取樣點不一樣、平均差多少亮度 */
    const off = (W: number, H: number, dens: number): [number, number] => {
      const [a, b] = [full.render(w, W, H, dens), lean.render(w, W, H, dens)]
      let [n, sum] = [0, 0]
      for (let k = 0; k < a.sv.length; k++) {
        if (a.sv[k] !== b.sv[k] || a.sm[k] !== b.sm[k]) n++
        sum += Math.abs(a.sv[k] - b.sv[k])
      }
      return [n / a.sv.length, sum / a.sv.length]
    }
    expect(off(160, 45, 1)).toEqual([0, 0])
    run(w, 0.5, () => void lean.render(w, 160, 45, 1))
    const [some, far] = off(160, 45, 1)
    // 有一截是上一格的，可是差得很少
    expect(some).toBeGreaterThan(0.05)
    expect(far).toBeLessThan(0.03)
    for (let k = 0; k < 4; k++) lean.render(w, 160, 45, 1)
    expect(off(160, 45, 1)).toEqual([0, 0])
    // 格子很細的時候隔一個算一個：停住也不會一模一樣，可是看不出來
    for (let k = 0; k < 10; k++) lean.render(w, 400, 112, 2)
    expect(off(400, 112, 2)[1]).toBeLessThan(0.01)
  })
})
