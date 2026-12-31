/**
 * 項鍊缺的眼睛＝千眼的小孩（core/level/gem.ts、lair.ts 的 inBurrow、eyes.ts 的 wrath、feud.ts）。使用者定案的規則：
 *   媽媽睡在井前面一條死路的最裡面，小孩在牠面前，整條死路是發綠光的育嬰房；路過撿不到，要潛進去
 *   關著燈慢慢開拿得走；過一陣子媽媽才發現，衝出來找遍整張地圖（以前只在窩附近找，太簡單）；停下來、關燈一樣躲得掉
 *   船撞到岩壁小孩會叫：媽媽在地圖的哪裡都聽得到，岩石擋不住；別隻千眼要在聲納範圍以內
 *   咬滿三口：媽媽把小孩搶回去
 *   追到井主那裡：媽媽把牠趕走、搶回整條項鍊、變大一圈，這一關不再理船。趕得到就一定是牠，離很遠才由井主送船（媽媽優先）
 * 追多快、找多久這些數字會調，不測。帶著小孩遇到井主、媽媽沒來的（直接互助、送船）在 lord.test.ts
 */
import { describe, expect, it } from 'vitest'
import { BITES, EYE } from '../../src/core/level/eyes'
import { BIG, FEUD } from '../../src/core/level/feud'
import { cryR, GEM } from '../../src/core/level/gem'
import { LORD } from '../../src/core/level/lord'
import { BODY_MID } from '../../src/core/level/plan'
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

  it('帶著牠被媽媽咬滿三口：小孩被搶回去，媽媽回到窩裡以後牠也在，要重偷一次', () => {
    const { w, L, G, e } = steal(22, false, 1)
    // 船在窩旁邊的話，小孩一回去又被吸過來
    w.level!.pointAt(L.well.s0 - 60, P)
    w.teleport(P.x, P.y, 1, true)
    e.bites = BITES
    run(w, 1 / 30)
    expect([G.state, e.bites]).toEqual([GEM.TAKEN, 0])
    // 這時候存檔：當成在窩裡
    expect(L.save().gem).toBeUndefined()
    run(w, 7)
    const { gem } = G.lair!
    expect(G.state).toBe(GEM.HOME)
    expect(Math.hypot(G.x - gem!.x, G.y - gem!.y)).toBeLessThan(3)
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
