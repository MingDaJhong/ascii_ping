/**
 * 項鍊缺的眼睛＝千眼的小孩（core/level/gem.ts、lair.ts 的 inBurrow、eyes.ts 的 wrath、feud.ts）。使用者定案的規則：
 *   媽媽睡在井前面一條死路的最裡面，小孩在牠面前，整條死路是發綠光的育嬰房；路過撿不到，要潛進去
 *   關著燈慢慢開拿得走；過一陣子媽媽才發現，衝出來找遍整張地圖（以前只在窩附近找，太簡單）；停下來、關燈一樣躲得掉
 *   船撞到岩壁小孩會叫：媽媽在地圖的哪裡都聽得到，岩石擋不住；別隻千眼要在聲納範圍以內。船發聲納牠也跟著傳（傳多遠見 eyes.test.ts）
 *   撞過船、又被甩掉：媽媽走遠以後安靜一陣子，船趁這時候趕路
 *   一關撞滿四次：處決的時候把小孩扯走，帶回窩裡，要重偷一次
 *   追到井主那裡：媽媽把牠趕走、搶回整條項鍊、變大一圈，這一關不再理船。趕得到就一定是牠，離很遠才由井主送船（媽媽優先）
 * 追多快、找多久這些數字會調，不測。帶著小孩遇到井主、媽媽沒來的（直接互助、送船）在 lord.test.ts
 */
import { describe, expect, it } from 'vitest'
import { BITES, EYE, type Eyes, MOOD } from '../../src/core/level/eyes'
import { BIG, FEUD } from '../../src/core/level/feud'
import { cryR, GEM, type Gem } from '../../src/core/level/gem'
import { LORD, type Lord } from '../../src/core/level/lord'
import { GRIP } from '../../src/core/level/maul'
import { BODY_MID } from '../../src/core/level/plan'
import type { World } from '../../src/core/world'
import { GEMS, meet, mother, steal, withLord } from './lord-util'
import { reuse, run, until } from './util'

const P = { x: 0, y: 0 }

describe('小孩在哪裡', () => {
  it('媽媽睡在井前面一條死路的最裡面，小孩在牠面前：路過撿不到；整條死路發光，越裡面越濃；那條死路不放打撈箱', () => {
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
        w.level!.pointAt(s, P)
        near = Math.min(near, Math.hypot(P.x - g.x, P.y + BODY_MID - g.y))
      }
      expect(near, `第 ${seed} 關`).toBeGreaterThan(20)
      // 從最裡面排到洞口，越來越淡
      const kin = g.glow.map((q) => q.kin!)
      expect(kin, `第 ${seed} 關`).toEqual([...kin].sort((a, b) => b - a))
      expect(plan.lumes, `第 ${seed} 關`).toEqual(expect.arrayContaining(g.glow))
      expect(plan.caches.some((c) => Math.hypot(c.x - l.x, c.y - l.y) < 40), `第 ${seed} 關`).toBe(false)
    }
  })

  it('媽媽找小孩的水路從起點一直到井底：平常不去的地方記在 outer，沒有小孩的那幾隻沒有這一項', () => {
    for (const seed of GEMS) {
      const plan = withLord(seed)
      const lv = reuse(seed, plan).level!
      for (const l of plan.lairs) {
        if (!l.gem) {
          expect(l.outer, `第 ${seed} 關`).toBeUndefined()
          continue
        }
        const at = l.nodes.map((n) => lv.progress(n.x, n.y - BODY_MID))
        expect(Math.min(...at), `第 ${seed} 關`).toBeLessThan(5)
        expect(Math.max(...at), `第 ${seed} 關`).toBeGreaterThan(plan.well!.s1 - 5)
        expect(l.outer!.length, `第 ${seed} 關`).toBe(l.nodes.length)
        expect(l.outer!.includes(true) && l.outer!.includes(false), `第 ${seed} 關`).toBe(true)
      }
    }
  })
})

describe('偷小孩', () => {
  it('關著燈慢慢潛進去拿得走：媽媽半睜開眼睛瞄一下又睡回去；過一陣子才發現，尖叫著衝出來', () => {
    for (const seed of [22, 77]) {
      const { w, e } = steal(seed, false, 5)
      expect([e.state, e.bites], `第 ${seed} 關`).toEqual([EYE.SLEEP, 0])
      const cry = e.cryT
      expect(until(w, 15, () => e.loose), `第 ${seed} 關`).toBe(true)
      expect(e.cryT, `第 ${seed} 關`).toBeGreaterThan(cry)
    }
  })

  it('燈開著去拿：牠看到船，醒過來追', () => {
    const { w, e } = steal(22, true, 0)
    expect(until(w, 8, () => e.state === EYE.WAKE || e.state === EYE.HUNT)).toBe(true)
  })

  it('找遍整張地圖：船帶著小孩躲在幾百公尺外、不出聲，牠也會自己找過來；停著、關著燈從旁邊過去不會被發現，沒找到就走', () => {
    const { w, e, L } = steal(22, false, 1)
    // 放到井口前面（離窩兩百多公尺以上，以前牠不會來）
    w.level!.pointAt(L.well.s0 - 60, P)
    w.teleport(P.x, P.y, 1, true)
    const from = Math.hypot(e.x - w.sub.x, e.y - w.sub.y)
    expect(from).toBeGreaterThan(200)
    let near = Infinity
    expect(until(w, 90, () => near < 150 && e.near > near + 40, () => void (near = Math.min(near, e.near)))).toBe(true)
    expect([e.bites, L.gem!.state]).toEqual([0, GEM.CARRY])
  })

  it('船撞到岩壁小孩叫一聲，越傳越快、傳遍整張地圖：幾百公尺外的媽媽聽到了直接衝過來；輕輕擦到不叫', () => {
    const { w, L, G, e } = steal(22, false, 1)
    w.level!.pointAt(L.well.s0 - 60, P)
    w.teleport(P.x, P.y, 1, true)
    expect(G.cryT).toBe(-Infinity)
    w.knock = 1
    G.step(w, 1 / 30, L)
    expect(G.cryT).toBe(-Infinity)
    // 全速撞牆（往下是井口的地板、前面是岩壁，哪一邊都好）
    expect(until(w, 12, () => G.cryT > -Infinity, () => void (w.input.x = w.input.y = 1))).toBe(true)
    w.input.x = w.input.y = 0
    expect(e.near).toBeGreaterThan(150)
    expect(cryR(8)).toBeGreaterThan(2 * cryR(5))
    expect(until(w, 10, () => e.state === EYE.WAKE || e.state === EYE.HUNT)).toBe(true)
    expect(until(w, 60, () => e.near < 40)).toBe(true)
  })

  it('船上有小孩的時候，每一聲聲納牠都跟著傳出去（Ping.kin：聲納圈後面多一圈淡綠色）；沒帶著就沒有', () => {
    const { w } = steal(22, false, 0)
    const b = reuse(22, withLord(22))
    for (const [v, kin] of [[w, true], [b, false]] as const) {
      expect(v.ping()).toBe(true)
      run(v, 0.1)
      expect(v.pings[v.pings.length - 1].kin).toBe(kin)
    }
  })

  /** 偷到手，船放到井口前面（離窩兩百多公尺），媽媽從後面衝過來撞一次；bites：這一關在那以前撞過幾次 */
  const struck = (seed: number, bites: number): { w: World; L: Lord; G: Gem; e: Eyes } => {
    const o = steal(seed, false, 1)
    const { w, L, e } = o
    w.level!.pointAt(L.well.s0 - 60, P)
    w.teleport(P.x, P.y, 1, true)
    e.bites = bites
    w.level!.pointAt(L.well.s0 - 130, P)
    e.stage(P.x, P.y + BODY_MID, w.sub.x, w.sub.y + BODY_MID, w.t)
    expect(until(w, 5, () => e.bites === bites + 1), `第 ${seed} 關`).toBe(true)
    return o
  }

  it('撞滿四次：船被咬穿的那一下，小孩叫一聲、被扯走，包進媽媽身體裡；牠回窩裡睡了，小孩才又在窩裡，要重偷一次。牠沒有吃飽，還會再來', () => {
    const { w, L, G, e } = struck(22, BITES - 1)
    const cry = G.cryT
    expect([e.grip, G.state]).toEqual([GRIP.HELD, GEM.CARRY])
    expect(until(w, 6, () => e.grip === GRIP.TORN)).toBe(true)
    expect([G.state, w.wrecked, w.level!.bites]).toEqual([GEM.TAKEN, true, 0])
    expect(G.cryT).toBeGreaterThan(cry)
    // 這時候存檔：當成在窩裡
    expect(L.save().gem).toBeUndefined()
    expect(until(w, 8, () => e.state === EYE.HOME)).toBe(true)
    expect([G.fade, e.sated]).toEqual([0, false])
    expect(Math.hypot(G.x - e.ox, G.y - e.oy)).toBeLessThan(5)
    expect(until(w, 90, () => G.state === GEM.HOME)).toBe(true)
    expect(e.state).toBe(EYE.SLEEP)
    run(w, 3)
    const { gem } = G.lair!
    expect(Math.hypot(G.x - gem!.x, G.y - gem!.y)).toBeLessThan(3)
  })

  it('撞過船、又被甩掉：牠走遠以後大約三十秒什麼都不理（眼睛、圖標是綠的），船趁這時候趕路；之後還是在找小孩', () => {
    const { w, G, e } = struck(77, 0)
    // 停著、關著燈躲過去；牠走遠了才開始算
    expect(until(w, 80, () => e.aloof(w.t))).toBe(true)
    expect(e.near).toBeGreaterThan(90)
    const t0 = w.t
    run(w, 0.1)
    w.sub.light = true
    let chased = false
    expect(until(w, 50, () => !e.aloof(w.t), () => {
      w.ping()
      if (e.mood !== MOOD.CALM || e.state !== EYE.SEARCH) chased = true
    })).toBe(true)
    expect(w.t - t0).toBeGreaterThan(20)
    expect([chased, e.bites, G.state, e.wrath]).toEqual([false, 1, GEM.CARRY, true])
  })

  it('帶著它過了井都沒還：掉下去，不會一路帶到終點', () => {
    const { w, L } = meet(22, 11)
    expect(L.gem!.state).toBe(GEM.CARRY)
    w.level!.pointAt(L.well.s1 + 80, P)
    w.teleport(P.x, P.y, 1, true)
    run(w, 0.2)
    expect(L.gem!.state).toBe(GEM.LOST)
  })
})

describe('媽媽趕走井主', () => {
  it('媽媽正追過來：井主先不送船，等牠到。炸開圍住井主，井主丟下項鍊逃走；媽媽變大一圈、小孩回到牠身邊，這一關兩個都不再理船', () => {
    const { w, L } = meet(22, 12)
    const m = mother(w)
    const n = w.level!.eyes.length
    expect(until(w, 40, () => L.state === LORD.FRAY)).toBe(true)
    expect([m.state, L.over, L.gem!.state]).toEqual([EYE.SWARM, true, GEM.CARRY])
    // 這時候存檔：當成已經結束了
    const save = JSON.parse(JSON.stringify(L.save()))
    expect(save.gem).toBe(GEM.KIN)
    run(w, FEUD.END + 0.5)
    expect([L.state, L.show, L.lean, L.gem!.state]).toEqual([LORD.DONE, 0, 0, GEM.KIN])
    expect([m.sated, m.big, m.bites, w.wrecked, w.dent]).toEqual([true, BIG, 0, false, 0])
    expect(w.level!.eyes.length).toBe(n)
    // 吵牠也不理，自己回窩裡睡
    w.sub.light = w.autoPing = true
    expect(until(w, 120, () => m.state === EYE.SLEEP)).toBe(true)
    expect(m.bites).toBe(0)
    // 接著開：一樣大、一樣不理船，牠身邊的小孩不能再偷
    const b = meet(22, 1)
    b.L.load(save)
    expect([b.L.state, b.L.gem!.state, mother(b.w).sated, mother(b.w).big]).toEqual([LORD.DONE, GEM.KIN, true, BIG])
  })

  it('媽媽優先：船一直往前開，牠趕得到就還是牠來；還在睡、離很遠的話井主直接送船', () => {
    const a = meet(22, 12)
    const down = Math.sign(a.L.well.box.y0 - a.w.sub.y) || -1
    expect(until(a.w, 40, () => a.L.state === LORD.FRAY || a.L.state === LORD.CARRY, () => void (a.w.input.y = 0.4 * down))).toBe(true)
    expect(a.L.state).toBe(LORD.FRAY)
    const b = meet(22, 5)
    expect(until(b.w, 20, () => b.L.over)).toBe(true)
    expect([b.L.state, mother(b.w).sated]).toEqual([LORD.CARRY, false])
  })
})
