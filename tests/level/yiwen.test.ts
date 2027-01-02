/**
 * 關卡裡的異文（core/level/yiwen.ts）、牠的大廳（den.ts）、激光打的洞（bore.ts）。守住幾件事：
 *   稀有（使用者決定的：一半的關卡或更少）；大廳裡只有牠；三件遺物船真的停得到、洞真的開得過去
 *   不理牠也一定過得了關：關燈溜得過去、不幫牠只甩一次就放行（不撞牆、不扣船殼）、抓住了不會卡死
 *   千眼追進大廳的話牠會抓住、捏爆（使用者要的：不要又要找遺物又要被攻擊），只管追進來的那一隻
 *   幫牠：遺物用對方法看到了牠就自己拿走（只拿畫面裡的、一件一件來）；用跟玩家一樣的操作從頭玩到尾，
 *   好處剛好一塊鋼板，加一條捷徑或一張海圖（密室），在牠的地方的時間不算進準時；玩到一半存起來接得回來
 * 怎麼對話、調波、打燈在 talk.test.ts，海圖上畫什麼在 guide.test.ts
 */
import { describe, expect, it } from 'vitest'
import { FAULT } from '../../src/core/fault'
import { OBJ } from '../../src/core/field'
import { MAT } from '../../src/core/grid'
import { CaveShape } from '../../src/core/level/cave'
import { BoreShape } from '../../src/core/level/bore'
import { type Den, RELIC, RELICS } from '../../src/core/level/den'
import { EYE, NBUB } from '../../src/core/level/eyes'
import { Level, RouteBot } from '../../src/core/level/level'
import { LOOT, LOOT_R } from '../../src/core/level/loot'
import { BODY_MID, type Box, type LevelPlan, planLevel, TRAIN_SEED, TRAINING } from '../../src/core/level/plan'
import { resume, snapshot } from '../../src/core/level/progress'
import { resultOf } from '../../src/core/level/score'
import { REL, TOSS_MAX, type Yiwen, YW } from '../../src/core/level/yiwen'
import { NV, yiwenIn } from '../../src/core/level/yiwenskin'
import { Renderer } from '../../src/core/render'
import { TALK } from '../../src/core/talk'
import type { World } from '../../src/core/world'
import { clearance, reuse } from './util'
import { Pilot, tuner } from './yiwen-hand'

const DT = 1 / 60
/** 打得通的（捷徑）、打不通的（密室） */
const CUTS = [3, 17]
const VAULTS = [7, 10]

const plans = new Map<number, LevelPlan>()
const planOf = (seed: number): LevelPlan => {
  if (!plans.has(seed)) plans.set(seed, planLevel(seed))
  return plans.get(seed)!
}
const N = 60
/** 前 N 個種子裡有異文的 */
const dens = (): [number, LevelPlan, Den][] => {
  const out: [number, LevelPlan, Den][] = []
  for (let seed = 1; seed <= N; seed++) if (planOf(seed).den) out.push([seed, planOf(seed), planOf(seed).den!])
  return out
}

interface Run { w: World; Y: Yiwen; den: Den; run: (until: () => boolean, max: number, each?: () => void) => number }
/** 開一關，船放在大廳的入口；run 走到條件成立（回傳走了幾秒，超過 max 秒是 Infinity） */
function open(seed: number): Run {
  const w = reuse(seed, planOf(seed))
  const lv = w.level!
  const den = lv.plan.den!
  const p = { x: 0, y: 0 }
  lv.pointAt(den.s0, p)
  w.teleport(p.x, p.y, lv.faceAt(den.s0), true)
  const run = (until: () => boolean, max: number, each?: () => void): number => {
    const t0 = w.t
    while (!until()) {
      if (w.t - t0 > max) return Infinity
      w.input.x = w.input.y = 0
      each?.()
      w.step(DT)
    }
    return w.t - t0
  }
  return { w, Y: lv.yiwen!, den, run }
}
/** 船直接放到牠面前 */
const face = ({ w, den }: Run): void => w.teleport(den.talk.ax, den.talk.ay, Math.sign(den.talk.x - den.talk.ax) || 1, true)
/** 牠抓住船、開始說話 */
const caught = (g: Run): void => {
  face(g)
  g.w.sub.light = true
  expect(g.run(() => g.Y.state === YW.TALK && g.Y.grab!.there, 8)).toBeLessThan(6)
}
/** 船沒有故障、牠抓得到的樣子 */
const hurt = (w: World): number => Math.max(w.dent, w.belly)

describe('異文的大廳：放在哪裡', () => {
  it('稀有：一成五到一半的關卡遇得到（使用者決定的，解謎不難又有好處）；同一個種子每次一樣，新手關沒有', () => {
    const n = dens().length
    expect(n / N).toBeGreaterThan(0.15)
    expect(n / N).toBeLessThan(0.5)
    expect(planLevel(7).den).toEqual(planOf(7).den)
    expect(planLevel(TRAIN_SEED, TRAINING).den).toBeNull()
  }, 60_000)

  it('大廳裡只有牠：沒有熱泉、火山、帶電的礦石、冰、濁水，千眼不在裡面；離起點、終點都有一段路', () => {
    // 第 66 關隔壁是冰洞：以前有一件遺物放在滲過來的冰水裡
    for (const [seed, p, den] of [...dens(), [66, planOf(66), planOf(66).den!] as const]) {
      const b = den.box
      const at = (x: number, y: number): boolean => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1
      const over = (a: Box): boolean => a.x0 < b.x1 - 20 && a.x1 > b.x0 + 20 && a.y0 < b.y1 - 20 && a.y1 > b.y0 + 20
      expect(p.vents.some((v) => at(v.x, v.y)), `種子 ${seed} 熱泉`).toBe(false)
      expect(p.volcanoes.some((v) => at(v.x, v.y)), `種子 ${seed} 火山`).toBe(false)
      expect(p.lairs.some((l) => at(l.x, l.y)), `種子 ${seed} 千眼`).toBe(false)
      expect(p.lairs.length, `種子 ${seed} 千眼還是有`).toBeGreaterThan(0)
      const stops = [den.talk, den.shot].map((q) => [q.ax, q.ay]).concat(den.relics.map((q) => [q.x, q.y]))
      for (const z of p.zones) {
        if (over(z)) expect([z.fog > 0.1, z.smoke > 0, z.surge > 0, Math.hypot(z.fx, z.fy) > 1], `種子 ${seed} 水域`).toEqual([false, false, false, false])
        // 隔壁冰洞的冰水會滲進角落：船要停下來的地方都避開
        if (z.cold > 0 || z.ice > 0) for (const [x, y] of stops) expect(x > z.x0 && x < z.x1 && y > z.y0 && y < z.y1, `種子 ${seed} 冰水`).toBe(false)
      }
      expect(p.charges.some((c) => over(c)), `種子 ${seed} 帶電`).toBe(false)
      const L = new Level(p)
      expect(den.s0, `種子 ${seed}`).toBeGreaterThan(200)
      expect(den.s1, `種子 ${seed}`).toBeLessThan(L.length - 200)
    }
  }, 60_000)

  it('三件遺物三種看法各一件，離牠、離路線、彼此都有一段路（照路線開過去不會一路就全部看到）；每一件船都開得到旁邊、從牠面前開得過去', () => {
    for (const [seed, , den] of dens().slice(0, 9)) {
      expect(den.relics.length).toBe(RELICS)
      expect(new Set(den.relics.map((r) => r.kind)).size, `種子 ${seed}`).toBe(RELICS)
      const g = open(seed)
      const { w } = g
      face(g)
      const pilot = new Pilot(w)
      const p = { x: 0, y: 0 }
      den.relics.forEach((r, i) => {
        const m = `種子 ${seed} 第 ${i} 件`
        for (let s = den.s0; s <= den.s1; s += 4) {
          w.level!.pointAt(s, p)
          expect(Math.hypot(r.x - p.x, r.y - p.y - BODY_MID), m).toBeGreaterThan(24)
        }
        expect(Math.hypot(r.x - den.talk.x, r.y - den.talk.y), m).toBeGreaterThan(45)
        for (const q of den.relics) if (q !== r) expect(Math.hypot(q.x - r.x, q.y - r.y), m).toBeGreaterThan(40)
        // 旁邊：碰撞框放得下（插在開不進去的縫裡的話看不到、也照不到）
        const [x, y] = pilot.spot(i)
        expect(w.fitsAt(x, y), m).toBe(true)
        expect(Math.hypot(r.x - (x - 1.6), r.y - (y + BODY_MID)), m).toBeLessThan(LOOT_R - 1)
        // 水路通得到
        expect(pilot.way({ x: den.talk.ax, y: den.talk.ay }, x, y), m).toBeLessThan(900)
      })
    }
  }, 60_000)

  it('遺物放在配得上它的地方：開燈的大多在地板上（探照燈照得到），關燈的大多倒掛在洞頂', () => {
    const up = (kind: number): number => dens().filter(([, , d]) => d.relics.find((r) => r.kind === kind)!.up === 1).length / dens().length
    expect(up(RELIC.LAMP)).toBeGreaterThan(0.8)
    expect(up(RELIC.DARK)).toBeLessThan(0.3)
  })

  it('激光打的洞：打以前是一整塊岩石，打開以後船整艘過得去；捷徑接到後面的路上（省一段），密室是封起來的、裡面有一箱鋼板', () => {
    const some = dens()
    const cuts = some.filter(([, , d]) => !d.bore.room)
    const vaults = some.filter(([, , d]) => d.bore.room)
    expect(cuts.length).toBeGreaterThan(0)
    expect(vaults.length).toBeGreaterThan(cuts.length)
    for (const [seed, plan, den] of [...cuts.slice(0, 3), ...vaults.slice(0, 3)]) {
      const g = open(seed)
      const { w } = g
      const b = den.bore
      const m = `種子 ${seed}`
      const h = new BoreShape(b)
      const L = Math.hypot(b.bx - b.ax, b.by - b.ay)
      const on = (t: number): [number, number] => [b.ax + ((b.bx - b.ax) * t) / L, b.ay + ((b.by - b.ay) * t) / L]
      let rock = 0
      for (let t = 0; t <= L; t += 2) if (w.terrain.sdf(on(t)[0], on(t)[1] + BODY_MID) < 0) rock += 2
      expect(rock, m).toBeGreaterThan(14)
      let n = 0
      while (!w.terrain.dig(h, Infinity, 4) && n < 200) n++
      expect(n, m).toBeLessThan(200)
      let least = Infinity
      for (let t = 0; t <= L; t += 1) for (const k of [1, -1]) least = Math.min(least, clearance(w, on(t)[0], on(t)[1], 0, k))
      expect(least, m).toBeGreaterThan(0.8)
      const salv = w.level!.salvage
      if (b.room) {
        expect(b.to).toBe(-1)
        const box = salv.items.filter((o) => o.bonus)
        expect(box.length, m).toBe(1)
        expect(box[0].kind, m).toBe(LOOT.PLATE)
        expect(Math.hypot(box[0].x - b.room.x, box[0].y - b.room.y), m).toBeLessThan(b.room.rx)
        // 沒打開以前撿不到，也不算在打撈的箱數裡（不然不幫牠的人永遠撿不滿）
        expect(salv.all, m).toBe(salv.items.length - 1)
      } else {
        const p = { x: 0, y: 0 }
        w.level!.pointAt(b.to, p)
        expect(Math.hypot(p.x - b.bx, p.y - b.by), m).toBeLessThan(6)
        expect(b.to - den.s1, m).toBeGreaterThan(150)
        expect(b.to, m).toBeLessThan(new Level(plan).length)
        expect(salv.items.some((o) => o.bonus), m).toBe(false)
      }
    }
  }, 90_000)
})

describe('密室在哪裡', () => {
  it('洞口大多在大廳的出口旁邊：拿完順路就走，不用再從大廳深處繞回來', () => {
    const p = { x: 0, y: 0 }
    const far = dens().filter(([, , d]) => d.bore.room).map(([, plan, { s1, bore }]) => {
      new Level(plan).pointAt(s1, p)
      return Math.hypot(bore.ax - p.x, bore.ay - p.y)
    }).sort((a, b) => a - b)
    expect(far.length).toBeGreaterThan(5)
    // 有的大廳出口四周沒有一整塊岩石，只好遠一點
    expect(far[far.length >> 1]).toBeLessThan(60)
  })
})

describe('千眼追進大廳', () => {
  /** 船停在牠面前，千眼從畫面外面衝過來（?yiwen=6） */
  const ambush = (seed: number, k = 0): Run => {
    const g = open(seed)
    // 一般 16:9 的畫面
    g.w.viewW = 107
    g.w.viewH = 60
    g.w.level!.eyes.push(...g.w.level!.eyes.splice(0, k))
    g.Y.debug(g.w, 6)
    return g
  }

  it.each([CUTS[0], VAULTS[0], 27])('種子 %i：抓住牠捏五秒爆掉，沒有咬到船、不再回來；念力整圈包住牠，三個都在畫面裡', (seed) => {
    const { w, Y, den, run } = ambush(seed)
    const e = w.level!.eyes[0]
    const L = Y.look
    w.sub.light = true
    /** 一路上：點亮幾成、出多少力、轉多快（每個頂點平均一秒幾公尺）、畫面抖多大 */
    const log: { u: number; power: number; strain: number; spin: number; shake: number }[] = []
    let t0 = NaN
    let outside = 0
    let shown = 0
    let n = 0
    const vx = new Float64Array(NV)
    const vy = new Float64Array(NV)
    let pan = [0, 0]
    expect(run(() => e.dead && e.state === EYE.DEAD, 20, () => {
      if (e.state !== EYE.HELD) return
      if (Number.isNaN(t0)) t0 = w.t
      const u = w.t - t0
      L.pose(w.t)
      let spin = 0
      for (let k = 0; k < NV; k++) {
        spin += Math.hypot(L.vx[k] - vx[k], L.vy[k] - vy[k]) / NV / DT
        vx[k] = L.vx[k]
        vy[k] = L.vy[k]
      }
      const at = [w.cam.x + w.shake.x, w.cam.y + w.shake.y]
      log.push({ u, power: L.power, strain: Y.strain, spin: u > 0 ? spin : 0, shake: Math.hypot(at[0] - pan[0], at[1] - pan[1]) })
      pan = at
      if (u < 1) return
      n++
      // 身體的每一顆泡泡都在圈的裡面
      for (let k = 0; k < NBUB; k++) {
        for (let a = 0; a < 6; a++) {
          const x = e.bx[k] + e.br[k] * Math.cos((a * Math.PI) / 3)
          const y = e.by[k] + e.br[k] * Math.sin((a * Math.PI) / 3)
          if (Math.hypot((x - L.gx) / L.gw, (y - L.gy) / L.gh) > 0.8) outside++
        }
      }
      const seen = (x: number, y: number): boolean => Math.abs(x - at[0]) < w.viewW / 2 && Math.abs(y - at[1]) < w.viewH / 2
      if (seen(e.ox, e.oy) && seen(L.x, L.y) && seen(w.sub.x, w.sub.y + BODY_MID)) shown++
    })).toBeLessThan(12)
    expect(log[log.length - 1].u).toBeCloseTo(5, 1)
    expect(outside).toBe(0)
    expect(shown / n).toBeGreaterThan(0.9)
    // 點全部亮起來，越轉越快、越來越抖
    const mean = (f: (q: (typeof log)[number]) => number, a: number, b: number): number => {
      const q = log.filter((v) => v.u > a && v.u < b)
      return q.reduce((sum, v) => sum + f(v), 0) / q.length
    }
    expect(mean((q) => q.power, 0, 0.5)).toBeLessThan(0.4)
    expect(mean((q) => q.power, 2.5, 5)).toBeGreaterThan(0.99)
    for (const f of [(q: (typeof log)[number]): number => q.strain, (q: (typeof log)[number]): number => q.spin, (q: (typeof log)[number]): number => q.shake]) {
      expect(mean(f, 3, 4)).toBeGreaterThan(mean(f, 2, 3))
      expect(mean(f, 4, 5)).toBeGreaterThan(mean(f, 3, 4))
    }
    expect(mean((q) => q.spin, 4.5, 5)).toBeGreaterThan(4 * mean((q) => q.spin, 0.5, 1))
    // 不再回來；異文閃回原來的地方，這時候才抓船、說話
    expect([e.bites, e.here, Y.grab]).toEqual([0, false, null])
    expect(run(() => Y.grab !== null, 10)).toBeLessThan(8)
    expect([L.x, L.y]).toEqual([den.talk.x, den.talk.y])
    expect(L.power).toBeLessThan(0.05)
    expect(e.state).toBe(EYE.DEAD)
  }, 30_000)

  it('只消滅追進來的那一隻：另一隻還在；船在大廳裡的時候牠吵不醒，幫完了、離開以後照樣會醒。存起來接著開，消滅的不會回來', () => {
    // 有異文、又有兩隻千眼的關
    const seed = 55
    const { w, Y, run } = ambush(seed)
    const L = w.level!
    const [a, b] = L.eyes
    expect(L.eyes.length).toBe(2)
    expect(run(() => a.state === EYE.DEAD, 20)).toBeLessThan(12)
    expect([b.dead, b.state]).toEqual([false, EYE.SLEEP])
    expect([Y.hosts(w), b.hush]).toEqual([true, true])
    L.mark = 0
    const s = JSON.parse(JSON.stringify(snapshot(w)!))
    const v = reuse(seed, planOf(seed))
    expect(resume(v, s)).toBe(true)
    expect(v.level!.eyes.map((e) => e.dead)).toEqual([true, false])
    expect(v.level!.eyes[0].here).toBe(false)
    // 舊的存檔沒有這一項
    delete s.dead
    const o = reuse(seed, planOf(seed))
    expect(resume(o, s)).toBe(true)
    expect(o.level!.eyes.map((e) => e.dead)).toEqual([false, false])
    // 離開大廳：吵得醒了
    w.teleport(b.ox + 60, b.oy, -1, true)
    run(() => false, 0.2)
    expect(b.hush).toBe(false)
  }, 30_000)
})

describe('不理牠也過得了關', () => {
  it('關著燈從牠面前溜過去：牠看不到；開著燈經過就被拉過去，鏡頭、聲納、燈都是牠的，放開以後還回來', () => {
    for (const seed of [CUTS[0], VAULTS[0]]) {
      const g = open(seed)
      const { w, Y, den, run } = g
      const bot = new RouteBot(w.level!)
      bot.s = den.s0
      // RouteBot 經過大廳會自己關燈
      expect(run(() => bot.s > den.s1 + 70, 150, () => bot.drive(w, DT)), `種子 ${seed}`).toBeLessThan(150)
      expect([Y.state, Y.tossed, Y.heldT], `種子 ${seed}`).toEqual([YW.WAIT, 0, 0])
      // 開著燈
      const h = open(seed)
      const b2 = new RouteBot(h.w.level!)
      b2.s = den.s0
      h.w.autoPing = true
      expect(h.run(() => h.Y.grab !== null, 60, () => {
        b2.drive(h.w, DT)
        h.w.sub.light = true
      }), `種子 ${seed}`).toBeLessThan(60)
      expect(h.w.autoPing).toBe(false)
      expect(h.Y.busy).toBe(true)
      h.Y.leave(h.w)
      expect([h.w.autoPing, h.w.sub.light]).toEqual([true, true])
    }
  }, 60_000)

  it('聽完了不幫牠、硬要從出口離開：先拖慢，再甩回大廳裡；只甩一次（使用者決定的），第二次就放行。不撞牆、不扣船殼，時間不算進準時', () => {
    for (const seed of [CUTS[0], VAULTS[1], 24]) {
      const g = open(seed)
      const { w, Y, den, run } = g
      const L = w.level!
      const m = `種子 ${seed}`
      Y.load(w, { lines: RELICS, given: [], found: [], tossed: 0, open: false, held: 0 })
      const bot = new RouteBot(L)
      bot.s = Math.max(den.s0 + 26, den.s1 - 60)
      const p = { x: 0, y: 0 }
      L.pointAt(bot.s, p)
      w.teleport(p.x, p.y, L.faceAt(bot.s), true)
      let was = false
      let slow = 0
      let deep = 0
      const back: number[] = []
      expect(run(() => bot.s > den.s1 + 100, 120, () => {
        bot.drive(w, DT)
        slow = Math.max(slow, Y.slow)
        if (Y.thrown) deep = Math.min(deep, clearance(w, w.sub.x, w.sub.y, 0, w.sub.k))
        if (was && !Y.thrown) back.push(L.progress(w.sub.x, w.sub.y))
        was = Y.thrown
      }), m).toBeLessThan(120)
      expect([TOSS_MAX, Y.tossed, back.length], m).toEqual([1, 1, 1])
      // 回到大廳裡、離入口還有一段：不會被甩出去
      for (const s of back) expect(s > den.s0 && s < den.s1 - 25, `${m} 甩到 ${s.toFixed(0)}（${den.s0.toFixed(0)}～${den.s1.toFixed(0)}）`).toBe(true)
      expect(slow, m).toBeGreaterThan(0.3)
      expect(deep, m).toBeGreaterThan(-0.15)
      expect(hurt(w), m).toBeLessThan(0.05)
      expect(Y.heldT, m).toBeGreaterThan(3)
      expect(resultOf(w).time).toBeCloseTo(w.t - Y.heldT, 5)
      expect(resultOf(w).stamp).toBe(-1)
    }
  }, 60_000)

  it('三件都還牠了、還沒開砲就想走：幫完了，不攔也不拖慢', () => {
    // 這一關開砲的地方離出口很遠（出口就在旁邊的話，路過會先被拉過去等著蓄力，不理牠三十幾秒也會放手）
    const g = open(CUTS[1])
    const { w, Y, den, run } = g
    const L = w.level!
    Y.load(w, { lines: RELICS, given: [0, 1, 2], found: [], tossed: 0, open: false, held: 0 })
    const bot = new RouteBot(L)
    bot.s = den.s1 - 30
    const p = { x: 0, y: 0 }
    L.pointAt(bot.s, p)
    w.teleport(p.x, p.y, L.faceAt(bot.s), true)
    let slow = 0
    expect(run(() => bot.s > den.s1 + 60, 40, () => {
      bot.drive(w, DT)
      slow = Math.max(slow, Y.slow)
    })).toBeLessThan(40)
    expect([Y.tossed, slow]).toEqual([0, 0])
  })

  it('抓著不會卡死：船壞了馬上放手讓人修；人走開了，晃三次船以後放手，隔一陣子才再抓，聽懂的句子還在', () => {
    const g = open(CUTS[0])
    const { w, Y, run } = g
    caught(g)
    w.faults.start(FAULT.JAM, 1, w.t)
    run(() => false, 0.05)
    expect([Y.grab, Y.talk, Y.state]).toEqual([null, null, YW.WAIT])
    // 壞著的時候一直不抓
    expect(run(() => Y.grab !== null, 3)).toBe(Infinity)

    const h = open(VAULTS[0])
    caught(h)
    h.Y.talk!.next(h.w.t)
    h.Y.lines = 1
    expect(h.run(() => h.Y.grab === null, 80)).toBeLessThan(60)
    expect(h.w.sub.light).toBe(true)
    expect(h.Y.lines).toBe(1)
    const rest = h.run(() => h.Y.grab !== null, 60)
    expect(rest).toBeGreaterThan(15)
    expect(rest).toBeLessThan(40)
    // 從第二句接著說
    expect(h.Y.talk!.line).toBe(1)
  }, 60_000)

})

describe('幫牠找東西', () => {
  /** 開闊的水裡（不用管岩石擋著），話都說完了；船在這一種遺物的左邊 off 公尺 */
  const pond = (kind: number, off = 46): Run & { i: number } => {
    const g = open(CUTS[0])
    g.w.terrain.sdf = () => 100
    const i = g.den.relics.findIndex((r) => r.kind === kind)
    const r = g.Y.relics[i]
    g.w.level!.eyes.length = 0
    g.Y.state = YW.SEEK
    g.Y.lines = RELICS
    g.w.teleport(r.hx - off, r.hy + 4, 1, true)
    return { ...g, i }
  }

  /** 每一種怎麼看才看得到、怎麼看都看不到 */
  const views: [string, number, (w: World) => void, (w: World) => void][] = [
    ['聲納', RELIC.SONAR, (w) => void w.ping(), (w) => void (w.sub.light = Math.floor(w.t) % 6 < 3)],
    ['關燈', RELIC.DARK, (w) => void (w.sub.light = false), (w) => {
      w.sub.light = true
      w.ping()
    }],
    ['開燈', RELIC.LAMP, (w) => void (w.sub.light = true), (w) => {
      w.sub.light = false
      w.ping()
    }],
  ]
  it.each(views)('%s才看得到的：用別的看法完全看不見、開到旁邊牠也不會來拿（寫要換哪一種看法），換對了牠馬上拿走', (_, kind, right, wrong) => {
    const g = pond(kind)
    const { w, Y, run, i } = g
    const r = Y.relics[i]
    const o = Y.look.relics[i]
    wrong(w)
    run(() => false, 6, () => wrong(w))
    expect([o.a, o.g, r.found]).toEqual([0, 0, false])
    // 就在旁邊
    w.teleport(r.hx + 1.6 - LOOT_R + 4, r.hy - BODY_MID, 1, true)
    run(() => false, 7, () => wrong(w))
    expect([r.st, o.a, o.g, Y.near]).toEqual([REL.HOME, 0, 0, i])
    expect(run(() => r.st === REL.CARRY, 8, () => right(w))).toBeLessThan(6)
    expect(Y.near).toBe(-1)
    // 說過在哪裡的才標在海圖上
    Y.lines = 1
    expect([Y.told(0), Y.told(1)]).toEqual([true, false])
  })

  it('看到就好（使用者決定的：不用開到旁邊撈、不用帶回去）：全速開過去也算。牠用念力抓住、拔起來，越飛越快拉到自己身上，缺的那一份亮起來', () => {
    const g = pond(RELIC.LAMP)
    const { w, Y, den, run, i } = g
    const r = Y.relics[i]
    const home = (): number => Math.hypot(r.x - den.talk.x, r.y - den.talk.y)
    w.sub.light = true
    const full = (): void => {
      w.sub.vx = 20
      w.sub.vy = 0
    }
    expect(run(() => r.st === REL.CARRY, 4, full)).toBeLessThan(1)
    // 離船還很遠
    expect(Math.hypot(r.hx - w.sub.x, r.hy - w.sub.y - BODY_MID)).toBeGreaterThan(LOOT_R + 8)
    expect([Y.carrying, Y.given]).toEqual([i, 0])
    // 拔起來：還在原來的地方附近，看得出來是牠拿的
    expect(run(() => r.st === REL.FLY, 2, full)).toBeLessThan(1)
    const up = den.relics[i].up
    expect((r.y - r.hy) * up).toBeGreaterThan(2)
    expect(Math.hypot(r.x - r.hx, r.y - r.hy)).toBeLessThan(5)
    const v: number[] = []
    let last = [r.x, r.y]
    const far = home()
    expect(run(() => r.st === REL.GIVEN, 4, () => {
      full()
      v.push(Math.hypot(r.x - last[0], r.y - last[1]) / DT)
      last = [r.x, r.y]
    })).toBeLessThan(3)
    expect(far).toBeGreaterThan(40)
    expect(home()).toBeLessThan(1)
    const third = Math.floor(v.length / 3)
    const mean = (q: number[]): number => q.reduce((a, b) => a + b, 0) / q.length
    expect(mean(v.slice(-third))).toBeGreaterThan(1.5 * mean(v.slice(1, third)))
    expect([Y.carrying, Y.given]).toEqual([-1, 1])
    run(() => false, 2)
    expect(Y.look.part[i]).toBeGreaterThan(0.9)
  })

  it('一件一件來：同時看到兩件，前一件到了才拿下一件', () => {
    const g = pond(RELIC.LAMP)
    const { w, Y, run, i } = g
    const a = Y.relics[i]
    const b = Y.relics[(i + 1) % RELICS]
    Object.assign(b, { kind: RELIC.LAMP, hx: a.hx - 12, x: a.hx - 12, hy: a.hy, y: a.hy })
    w.sub.light = true
    let both = 0
    let first = NaN
    expect(run(() => Y.given === 2, 12, () => {
      const on = Y.relics.filter((r) => r.st === REL.CARRY || r.st === REL.FLY).length
      if (on > 1) both++
      if (on === 1 && Y.given === 1 && Number.isNaN(first)) first = w.t - Y.giveT
    })).toBeLessThan(10)
    expect(both).toBe(0)
    expect(first).toBeGreaterThan(0.3)
  })

  it('畫面裡看得到的才拿：掃到了還在畫面外面的先不拿（不知道是牠拿的）；話還沒說完只記在海圖上，不拿、也不教換看法', () => {
    const g = pond(RELIC.SONAR, 80)
    const { w, Y, run, i } = g
    const r = Y.relics[i]
    w.sub.light = false
    w.ping()
    run(() => false, 5)
    expect(Math.abs(r.hx - w.cam.x)).toBeGreaterThan(w.viewW / 2)
    expect([r.found, r.st]).toEqual([true, REL.HOME])
    // 開過去：整個進了畫面才拿
    const go = (): void => {
      w.sub.vx = 10
      w.sub.vy = 0
    }
    expect(run(() => r.st === REL.CARRY, 8, go)).toBeLessThan(6)
    expect(Math.abs(r.hx - w.cam.x)).toBeLessThan(w.viewW / 2 - 4)

    const h = pond(RELIC.SONAR, 20)
    const q = h.Y.relics[h.i]
    h.Y.state = YW.WAIT
    h.w.sub.light = false
    h.w.ping()
    h.run(() => false, 5)
    expect([q.found, q.st, h.Y.near]).toEqual([true, REL.HOME, -1])
    h.Y.state = YW.SEEK
    expect(h.run(() => q.st === REL.CARRY, 2)).toBeLessThan(0.2)
  })

  it('在牠的地方的時間都不算進準時（以前只扣被抓著的，幫牠反而會少一顆星）：從牠第一次抓住船開始算，開出大廳就恢復計時', () => {
    const g = open(CUTS[0])
    const { w, Y, den, run } = g
    face(g)
    w.sub.light = false
    // 還沒遇到：只是路過
    run(() => false, 2)
    expect(Y.heldT).toBe(0)
    Y.load(w, { lines: RELICS, given: [], found: [], tossed: 0, open: false, held: 0 })
    run(() => false, 4)
    expect(Y.heldT).toBeCloseTo(4, 1)
    expect(resultOf(w).time).toBeCloseTo(2, 1)
    const p = { x: 0, y: 0 }
    w.level!.pointAt(den.s1 + 150, p)
    w.teleport(p.x, p.y, 1, true)
    run(() => false, 3)
    expect(Y.heldT).toBeCloseTo(4, 1)
  })
})

describe('從頭玩到尾', () => {
  /** 跟玩家一樣的操作：對話 → 把三件都看到 → 開砲 → 開過洞。met：牠什麼時候第一次抓住船 */
  const play = (seed: number): Run & { took: number; met: number; gave: number[]; plates: number } => {
    const g = open(seed)
    const { w, Y, den, run } = g
    const pilot = new Pilot(w)
    const hand = tuner(0.25, 0.1, 0.25)
    const gave: number[] = []
    let plates = -1
    let met = NaN
    const took = run(() => Y.state === YW.DONE, 420, () => {
      if (Number.isNaN(met) && Y.state !== YW.WAIT) met = w.t
      if (Y.given > gave.length) gave.push(w.t)
      if (Y.state === YW.WAIT) pilot.go(den.talk.ax, den.talk.ay, 1)
      else if (Y.state === YW.TALK) hand(Y.talk!, w, w.t, Y)
      else if (Y.state === YW.SEEK) {
        const i = Y.relics.findIndex((r) => r.st === REL.HOME)
        if (i >= 0) pilot.relic(i)
        else pilot.go(den.talk.ax, den.talk.ay, 1)
      } else if (Y.state === YW.CHARGE) {
        if (plates < 0) plates = w.level!.salvage.plates
        if (!Y.grab) pilot.go(den.shot.ax, den.shot.ay, 1)
        else if (Y.grab.there) {
          if (Y.charge < 1 && !Y.held) Y.lamp(true, w.t)
          else if (Y.charge >= 1 && Y.held) Y.lamp(false, w.t)
        }
      }
    })
    return { ...g, took, met, gave, plates }
  }

  it.each([[CUTS[0], '一條捷徑'], [VAULTS[0], '牠的海圖']])('種子 %i：幫完有好處，剛好一塊鋼板，加%s；洞打開了開得過去。在牠的地方的時間都不算進準時', (seed) => {
    const { w, Y, den, run, took, met, gave, plates } = play(seed)
    const S = w.level!.salvage
    // 會玩的人一分半左右，手慢的人也不會太久
    expect(took).toBeLessThan(150)
    expect(gave.length).toBe(RELICS)
    expect([Y.open, Y.given, Y.tossed, Y.grab, Y.guide]).toEqual([true, RELICS, 0, null, null])
    expect(hurt(w)).toBeLessThan(0.3)
    expect(w.t - met - Y.heldT).toBeLessThan(1)
    expect(resultOf(w).time).toBeCloseTo(w.t - Y.heldT, 5)
    expect(resultOf(w).stamp).toBe(Y.relics[0].rune)
    expect(plates).toBe(den.bore.room ? 0 : 1)
    // 照洞開過去
    const pilot = new Pilot(w)
    const b = den.bore
    const held = Y.heldT
    const t0 = w.t
    let leg = 0
    expect(run(() => leg === 2, 90, () => {
      if (leg === 0 ? pilot.go(b.ax, b.ay, 1.5) : pilot.go(b.bx, b.by, 1.5, 9)) leg++
    })).toBeLessThan(90)
    run(() => false, 5)
    expect(S.plates).toBe(1)
    if (b.room) {
      const box = S.items.find((o) => o.bonus)!
      expect(box.taken).toBe(true)
      expect(Y.guide).not.toBeNull()
      expect(Y.chartT).toBe(box.since)
      // 密室裡也是牠的地方
      expect(Y.heldT - held).toBeCloseTo(w.t - t0, 0)
    } else {
      expect(w.level!.progress(w.sub.x, w.sub.y, b.to)).toBeGreaterThan(den.s1 + 150)
      expect([Y.guide, Y.chartT]).toEqual([null, -Infinity])
      // 開過洞就是後面的路了：恢復計時
      expect(w.t - t0 - (Y.heldT - held)).toBeGreaterThan(5)
    }
    // 出口不再攔人
    expect(Y.slow).toBe(0)
  }, 60_000)

  /** 存起來、另外開一個世界接著開（存進去、讀出來是 JSON） */
  const again = (w: World): World => {
    const { seed } = w.level!.plan
    const v = reuse(seed, planOf(seed))
    expect(resume(v, JSON.parse(JSON.stringify(snapshot(w)!)))).toBe(true)
    return v
  }

  it('玩到一半存起來：聽懂的、還了的、甩過幾次都接得回來；正要拔起來的回原來的地方，已經飛過去的算還了；洞打開了就一直是開的', () => {
    const seed = CUTS[0]
    const next = (w: World): Yiwen => again(w).level!.yiwen!
    const { w, Y } = open(seed)
    w.level!.mark = 0
    // 還沒遇到
    expect(next(w)).toMatchObject({ state: YW.WAIT, lines: 0, given: 0, seen: false })
    // 說到第二句、甩過一次（先被抓住聽了一句，走掉了）
    Y.lines = 1
    Y.tossed = 1
    Y.heldT = 12.5
    expect(next(w)).toMatchObject({ state: YW.WAIT, lines: 1, tossed: 1, heldT: 12.5, seen: true })
    // 說完了，還了一件、正在拔一件、看到過一件
    Y.lines = RELICS
    Y.relics[0].st = REL.GIVEN
    Y.relics[1].st = REL.CARRY
    Y.relics[1].found = Y.relics[2].found = true
    const b = next(w)
    expect(b).toMatchObject({ state: YW.SEEK, given: 1 })
    expect(b.relics.map((r) => r.st)).toEqual([REL.GIVEN, REL.HOME, REL.HOME])
    expect(b.relics.map((r) => r.found)).toEqual([false, true, true])
    Y.relics[1].st = REL.FLY
    expect(next(w).relics.map((r) => r.st)).toEqual([REL.GIVEN, REL.GIVEN, REL.HOME])
    // 三件都還了、還沒開砲
    for (const r of Y.relics) r.st = REL.GIVEN
    expect(next(w)).toMatchObject({ state: YW.CHARGE, given: RELICS, open: false })
    // 洞打開了：接著開的時候地形一算好就是開著的
    Y.open = true
    const v = again(w)
    const c = v.level!.yiwen!
    expect(c).toMatchObject({ state: YW.DONE, open: true, gone: true })
    expect(c.look.on).toBe(0)
    expect(c.stamp).toBe(Y.relics[0].rune)
    const o = planOf(seed).den!.bore
    expect(v.terrain.sdf((o.ax + o.bx) / 2, (o.ay + o.by) / 2 + BODY_MID)).toBeGreaterThan(3)
  }, 30_000)

  it('牠的海圖不用另外存：密室那一箱撿了，接著開再算一次就有；還沒撿的沒有', () => {
    const { w, Y } = open(VAULTS[0])
    const S = w.level!.salvage
    w.level!.mark = 0
    Y.load(w, { lines: RELICS, given: [0, 1, 2], found: [], tossed: 0, open: true, held: 0 })
    const a = again(w)
    a.step(DT)
    expect([a.level!.yiwen!.guide, a.level!.yiwen!.chartT]).toEqual([null, -Infinity])
    // 還撿得到
    expect(a.level!.salvage.items[S.all].locked).toBe(false)
    S.items[S.all].taken = S.items[S.all].found = true
    const b = again(w)
    b.step(DT)
    expect(b.level!.yiwen!.guide!.traces.length).toBeGreaterThan(0)
    // 不是剛拿到的：不會再自己打開一次（sonar-scene.ts 的 unroll）
    expect(b.level!.yiwen!.chartT).toBe(0)
  })

  it('舊的存檔沒有異文這一項：照樣接得回來', () => {
    const seed = CUTS[0]
    const { w } = open(seed)
    w.level!.mark = 0
    const s = snapshot(w)!
    delete s.yiwen
    const v = reuse(seed, planOf(seed))
    expect(resume(v, s)).toBe(true)
    expect(v.level!.yiwen!.state).toBe(YW.WAIT)
  })

  it('開砲：按住探照燈蓄力，沒滿就放開會慢慢退掉，不會開砲；打開選單不算放開；一直按著牠自己會打', () => {
    const g = open(VAULTS[0])
    const { w, Y, den, run } = g
    Y.load(w, { lines: RELICS, given: [0, 1, 2], found: [], tossed: 0, open: false, held: 0 })
    w.teleport(den.shot.ax, den.shot.ay, Math.sign(den.shot.x - den.shot.ax) || 1, true)
    expect(run(() => !!Y.grab?.there, 10)).toBeLessThan(8)
    Y.lamp(true, w.t)
    run(() => Y.charge > 0.5, 3)
    Y.lamp(false, w.t)
    run(() => Y.charge === 0, 3)
    expect([Y.state, Y.charge]).toEqual([YW.CHARGE, 0])
    Y.lamp(true, w.t)
    run(() => Y.charge >= 1, 4)
    Y.drop()
    run(() => false, 0.5)
    expect(Y.state).toBe(YW.CHARGE)
    // 一直按著
    Y.lamp(true, w.t)
    expect(run(() => Y.state === YW.FIRE, 8)).toBeLessThan(6)
    expect(run(() => Y.state === YW.DONE, 12)).toBeLessThan(8)
    expect(Y.stamp).toBeGreaterThanOrEqual(0)
    expect(TALK.END).toBeGreaterThan(TALK.PULL)
  })

  it('往上、往下打的時候，能量球到岩壁不會太遠：一個畫面放得下（使用者回報過，球被畫面下緣切掉）', () => {
    for (const [seed, p, { shot, bore }] of dens()) {
      const cave = new CaveShape(p)
      const len = Math.hypot(bore.bx - bore.ax, bore.by - bore.ay)
      const [ux, uy] = [(bore.bx - bore.ax) / len, (bore.by - bore.ay) / len]
      let far = 0
      while (far < 200) {
        cave.column(shot.x + ux * far)
        if (cave.density(shot.x + ux * far, shot.y + uy * far) > 0) break
        far += 2
      }
      expect(Math.abs(uy) * (far - 10), `種子 ${seed}`).toBeLessThan(50)
    }
  }, 30_000)

  // 斜斜往上、往正上方、往下打的
  it.each([7, 27, 17])('種子 %i：蓄滿的時候一個頂點剛好對準，從那裡打出來；噴完光束馬上沒了、牠完全消失，只剩粉塵（密室裡浮著三個字）', (seed) => {
    const g = open(seed)
    const { w, Y, den, run } = g
    const L = Y.look
    const { bore, shot } = den
    Y.load(w, { lines: RELICS, given: [0, 1, 2], found: [], tossed: 0, open: false, held: 0 })
    w.teleport(shot.ax, shot.ay, Math.sign(shot.x - shot.ax) || 1, true)
    run(() => !!Y.grab?.there, 10)
    Y.lamp(true, w.t)
    run(() => Y.charge >= 1, 4)
    const b = L.beam
    const len = Math.hypot(bore.bx - bore.ax, bore.by - bore.ay)
    const at = [(b.x - shot.x) / Math.hypot(b.x - shot.x, b.y - shot.y), (b.y - shot.y) / Math.hypot(b.x - shot.x, b.y - shot.y)]
    expect(at[0]).toBeCloseTo((bore.bx - bore.ax) / len, 3)
    expect(at[1]).toBeCloseTo((bore.by - bore.ay) / len, 3)
    // 能量球真的在一個頂點上，不是身體中間
    expect(Math.min(...Array.from({ length: NV }, (_, k) => Math.hypot(L.x + L.vx[k] - b.x, L.y + L.vy[k] - b.y)))).toBeLessThan(0.01)
    expect(Math.hypot(b.x - shot.x, b.y - shot.y)).toBeGreaterThan(8)
    Y.lamp(false, w.t)
    run(() => Y.state === YW.FIRE, 1)
    const since = (): number => w.t - Y.fireT
    run(() => since() > 2.5, 4)
    expect(b.k).toBeGreaterThan(0.9)
    // 牠的能量球、被打穿的岩壁都在畫面裡
    for (const [x, y] of [[b.x, b.y], [L.dust.x, L.dust.y]]) {
      expect(Math.abs(x - w.cam.x - w.shake.x)).toBeLessThan(w.viewW / 2)
      expect(Math.abs(y - w.cam.y - w.shake.y)).toBeLessThan(w.viewH / 2)
    }
    run(() => since() > 2.9, 1)
    expect([b.k, b.ball]).toEqual([0, 0])
    expect(L.dust.k).toBeGreaterThan(0.9)
    expect(Y.gone).toBe(true)
    run(() => since() > 3.9, 2)
    expect([L.on, L.grip]).toEqual([0, 0])
    const f = new Renderer().render(w, 160, 45, 1)
    let alien = 0
    let dust = 0
    for (let k = 0; k < f.sv.length; k++) {
      if (f.so[k] === OBJ.ALIEN) alien++
      else if (f.so[k] === OBJ.WATER && (f.sm[k] === MAT.ROCK || f.sm[k] === MAT.DEBRIS)) dust++
    }
    expect(alien).toBe(0)
    expect(dust / f.sv.length).toBeGreaterThan(0.1)
    // 之後不會再出現，粉塵也散光；鏡頭回到船上
    run(() => Y.state === YW.DONE, 5)
    run(() => since() > 14, 14, () => expect(b.k + b.ball + L.on).toBe(0))
    expect([L.on, L.grip, L.dust.k]).toEqual([0, 0, 0])
    const { room } = bore
    // 捷徑的整關都沒有牠的東西了；密室裡浮著還給牠的那三個字（遠遠從洞口就看得到裡面有東西）
    if (!room) expect(yiwenIn(w, -1e6, 1e6, -1e6, 1e6)).toBeNull()
    else {
      expect(L.relics.map((r) => r.rune)).toEqual(Y.relics.map((r) => r.rune))
      for (const r of L.relics) {
        expect(Math.hypot((r.x - room.x) / room.rx, (r.y - room.y) / room.ry)).toBeLessThan(1)
        expect(w.terrain.sdf(r.x, r.y)).toBeGreaterThan(3)
        expect(r.g).toBeGreaterThan(0.4)
      }
    }
    expect(Math.hypot(w.shake.x, w.shake.y)).toBeLessThan(1)
  }, 30_000)
})
