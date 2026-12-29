/**
 * 關卡裡的異文（core/level/yiwen.ts）、牠的大廳（den.ts）、激光打的洞（bore.ts）。守住幾件事：
 *   稀有（使用者決定的：一半的關卡或更少）；大廳裡只有牠；三件遺物船真的停得到、洞真的開得過去
 *   不理牠也一定過得了關：關燈溜得過去、不幫牠甩兩次就放行（不撞牆、不扣船殼）、抓住了不會卡死
 *   幫牠：用跟玩家一樣的操作從頭玩到尾，好處剛好一塊鋼板、一條捷徑或一間密室；玩到一半存起來接得回來
 * 怎麼對話、調波、打燈在 talk.test.ts
 */
import { describe, expect, it } from 'vitest'
import { FAULT } from '../../src/core/fault'
import { OBJ } from '../../src/core/field'
import { MAT } from '../../src/core/grid'
import { BoreShape } from '../../src/core/level/bore'
import { type Den, RELIC, RELICS } from '../../src/core/level/den'
import { EYE } from '../../src/core/level/eyes'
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

  it('三件遺物三種找法各一件，離牠、彼此都有一段路；每一件船都停得到、從牠面前開得過去', () => {
    for (const [seed, , den] of dens().slice(0, 9)) {
      expect(den.relics.length).toBe(RELICS)
      expect(new Set(den.relics.map((r) => r.kind)).size, `種子 ${seed}`).toBe(RELICS)
      const g = open(seed)
      const { w } = g
      face(g)
      const pilot = new Pilot(w)
      den.relics.forEach((r, i) => {
        const m = `種子 ${seed} 第 ${i} 件`
        expect(Math.hypot(r.x - den.talk.x, r.y - den.talk.y), m).toBeGreaterThan(45)
        for (const q of den.relics) if (q !== r) expect(Math.hypot(q.x - r.x, q.y - r.y), m).toBeGreaterThan(40)
        // 停的地方：碰撞框放得下，離遺物撿得到
        const [x, y] = pilot.spot(i)
        expect(w.fitsAt(x, y), m).toBe(true)
        expect(Math.hypot(r.x - (x - 1.6), r.y - (y + BODY_MID)), m).toBeLessThan(LOOT_R - 1)
        // 水路通得到
        expect(pilot.way({ x: den.talk.ax, y: den.talk.ay }, x, y), m).toBeLessThan(900)
      })
    }
  }, 60_000)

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

  it('聽完了不幫牠、硬要從出口離開：先拖慢，再甩回大廳裡；甩兩次以後放行。不撞牆、不扣船殼，時間不算進準時', () => {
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
      expect(Y.tossed, m).toBe(TOSS_MAX)
      expect(back.length, m).toBe(TOSS_MAX)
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

  it('抓船的時候追過來的千眼也被趕走（整團散掉，之後回窩）：不會一邊被咬、一邊動不了；睡著的不理牠', () => {
    const g = open(CUTS[0])
    const { w } = g
    const [e] = w.level!.eyes
    let told = 0
    const { shoo } = e
    e.shoo = (t) => {
      told++
      shoo.call(e, t)
    }
    caught(g)
    expect(told).toBe(1)
    expect(e.state).toBe(EYE.SLEEP)
    e.state = EYE.HUNT
    e.shoo(w.t)
    expect(e.state).toBe(EYE.BURST)
    // 散掉的、已經在回家路上的不重來
    e.state = EYE.BACK
    e.shoo(w.t)
    expect(e.state).toBe(EYE.BACK)
  })
})

describe('幫牠找東西', () => {
  /** 開闊的水裡：不用管岩石擋著 */
  const pond = (kind: number): Run & { i: number } => {
    const g = open(CUTS[0])
    g.w.terrain.sdf = () => 100
    const i = g.den.relics.findIndex((r) => r.kind === kind)
    const r = g.Y.relics[i]
    g.w.level!.eyes.length = 0
    g.Y.state = YW.SEEK
    g.w.teleport(r.hx - 46, r.hy + 4, 1, true)
    return { ...g, i }
  }
  const still = 1.5

  it('三種找法：聲納掃得到、關燈看得到微光、開燈照得到；別的方法找不到，靠很近一定看得到一點光', () => {
    const lamp = (g: Run, on: boolean): void => { g.w.sub.light = on }
    const a = pond(RELIC.SONAR)
    lamp(a, true)
    a.run(() => false, still)
    lamp(a, false)
    a.run(() => false, 8)
    expect(a.Y.relics[a.i].found).toBe(false)
    a.w.ping()
    a.run(() => false, 3)
    expect(a.Y.relics[a.i].found).toBe(true)

    const b = pond(RELIC.DARK)
    lamp(b, true)
    b.w.ping()
    b.run(() => false, 3)
    expect(b.Y.relics[b.i].found).toBe(false)
    lamp(b, false)
    expect(b.run(() => b.Y.relics[b.i].found, 20)).toBeLessThan(15)

    const c = pond(RELIC.LAMP)
    lamp(c, false)
    c.w.ping()
    c.run(() => false, 8)
    expect(c.Y.relics[c.i].found).toBe(false)
    lamp(c, true)
    c.run(() => false, still)
    expect(c.Y.relics[c.i].found).toBe(true)

    // 圈的中間附近一定找得到：靠近了哪一種都有光
    const d = pond(RELIC.SONAR)
    lamp(d, true)
    const r = d.Y.relics[d.i]
    d.w.teleport(r.hx - 18, r.hy, 1, true)
    d.run(() => false, 0.2)
    expect(r.found).toBe(true)
    expect(d.Y.look.relics[d.i].g).toBeGreaterThan(0.2)
  })

  it('海圖上的圈只圈出大概：真正的地方一定在圈裡，可是不在正中間', () => {
    let off = 0
    for (const [seed] of dens().slice(0, 6)) {
      const { Y } = open(seed)
      for (const r of Y.relics) {
        const d = Math.hypot(r.cx - r.hx, r.cy - r.hy)
        expect(d, `種子 ${seed}`).toBeLessThan(20)
        off += d
      }
      expect(Y.told(0)).toBe(false)
      Y.lines = 1
      expect([Y.told(0), Y.told(1)]).toEqual([true, false])
    }
    expect(off / (6 * RELICS)).toBeGreaterThan(5)
  }, 30_000)

  it('撿起來：開太快不算；帶在船上，離開大廳很遠就自己回到原來的地方（撿的東西帶不出去）', () => {
    const g = pond(RELIC.SONAR)
    const { w, Y, den, run, i } = g
    const r = Y.relics[i]
    w.teleport(r.hx + 1.6, r.hy + 6 - BODY_MID, 1, true)
    w.sub.vx = 0
    expect(run(() => r.st === REL.CARRY, 6)).toBeLessThan(4)
    expect(Y.carrying).toBe(1)
    run(() => false, 1)
    // 跟著船飄
    expect(Math.hypot(r.x - w.sub.x, r.y - w.sub.y)).toBeLessThan(32)
    w.teleport(den.box.x1 + 200, den.box.y1, 1, true)
    run(() => false, 0.1)
    expect([r.st, r.x, r.y]).toEqual([REL.HOME, r.hx, r.hy])
  })
})

describe('從頭玩到尾', () => {
  /** 跟玩家一樣的操作：對話 → 找三件 → 還牠 → 開砲 → 開過洞 */
  const play = (seed: number): Run & { took: number; gave: number[]; plates: number } => {
    const g = open(seed)
    const { w, Y, den, run } = g
    const pilot = new Pilot(w)
    const hand = tuner(0.25, 0.1, 0.25)
    const gave: number[] = []
    let plates = -1
    const took = run(() => Y.state === YW.DONE, 420, () => {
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
    return { ...g, took, gave, plates }
  }

  for (const seed of [CUTS[0], VAULTS[0]]) {
    it(`種子 ${seed}：幫完有好處，剛好一塊鋼板，洞打開了開得過去`, () => {
      const { w, Y, den, run, took, gave, plates } = play(seed)
      const S = w.level!.salvage
      // 會玩的人兩分半以內，手慢的人也不會太久
      expect(took).toBeLessThan(260)
      expect(gave.length).toBe(RELICS)
      expect([Y.open, Y.given, Y.tossed, Y.grab]).toEqual([true, RELICS, 0, null])
      expect(hurt(w)).toBeLessThan(0.3)
      // 被抓著的時間不算進準時
      expect(Y.heldT).toBeGreaterThan(25)
      expect(resultOf(w).time).toBeCloseTo(w.t - Y.heldT, 5)
      expect(resultOf(w).stamp).toBe(Y.relics[0].rune)
      expect(plates).toBe(den.bore.room ? 0 : 1)
      // 照洞開過去
      const pilot = new Pilot(w)
      const b = den.bore
      let leg = 0
      expect(run(() => leg === 2, 90, () => {
        if (leg === 0 ? pilot.go(b.ax, b.ay, 1.5) : pilot.go(b.bx, b.by, 1.5, 9)) leg++
      })).toBeLessThan(90)
      run(() => false, 5)
      expect(S.plates).toBe(1)
      if (b.room) expect(S.items.find((o) => o.bonus)!.taken).toBe(true)
      else expect(w.level!.progress(w.sub.x, w.sub.y, b.to)).toBeGreaterThan(den.s1 + 150)
      // 出口不再攔人
      expect(Y.slow).toBe(0)
    }, 60_000)
  }

  it('玩到一半存起來：聽懂的、還了的、甩過幾次都接得回來；撿了還沒還的回原來的地方；洞打開了就一直是開的', () => {
    const seed = CUTS[0]
    const again = (w: World): Yiwen => {
      const v = reuse(seed, planOf(seed))
      // 存進去、讀出來是 JSON
      expect(resume(v, JSON.parse(JSON.stringify(snapshot(w)!)))).toBe(true)
      return v.level!.yiwen!
    }
    const { w, Y } = open(seed)
    w.level!.mark = 0
    // 還沒遇到
    expect(again(w)).toMatchObject({ state: YW.WAIT, lines: 0, given: 0, seen: false })
    // 說到第二句、甩過一次（先被抓住聽了一句，走掉了）
    Y.lines = 1
    Y.tossed = 1
    Y.heldT = 12.5
    const a = again(w)
    expect(a).toMatchObject({ state: YW.WAIT, lines: 1, tossed: 1, heldT: 12.5, seen: true })
    // 說完了，還了一件、帶著一件、看到過一件
    Y.lines = RELICS
    Y.relics[0].st = REL.GIVEN
    Y.relics[1].st = REL.CARRY
    Y.relics[1].found = Y.relics[2].found = true
    const b = again(w)
    expect(b).toMatchObject({ state: YW.SEEK, given: 1 })
    expect(b.relics.map((r) => r.st)).toEqual([REL.GIVEN, REL.HOME, REL.HOME])
    expect(b.relics.map((r) => r.found)).toEqual([false, true, true])
    // 三件都還了、還沒開砲
    for (const r of Y.relics) r.st = REL.GIVEN
    expect(again(w)).toMatchObject({ state: YW.CHARGE, given: RELICS, open: false })
    // 洞打開了：接著開的時候地形一算好就是開著的
    Y.open = true
    const c = again(w)
    expect(c).toMatchObject({ state: YW.DONE, open: true, gone: true })
    expect(c.look.on).toBe(0)
    expect(c.stamp).toBe(Y.relics[0].rune)
    const v = reuse(seed, planOf(seed))
    resume(v, snapshot(w)!)
    const o = planOf(seed).den!.bore
    expect(v.terrain.sdf((o.ax + o.bx) / 2, (o.ay + o.by) / 2 + BODY_MID)).toBeGreaterThan(3)
  }, 30_000)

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

  // 斜斜往上、往正上方、往下打的
  it.each([7, 27, 17])('種子 %i：蓄滿的時候一個頂點剛好對準，從那裡打出來；噴完光束馬上沒了、牠完全消失，只剩粉塵', (seed) => {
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
    expect(yiwenIn(w, -1e6, 1e6, -1e6, 1e6)).toBeNull()
    expect(Math.hypot(w.shake.x, w.shake.y)).toBeLessThan(1)
  }, 30_000)
})
