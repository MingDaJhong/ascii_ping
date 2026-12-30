/**
 * 打撈箱（core/level/loot.ts）、過關的評分（score.ts）、新手關的教學（coach.ts）、最佳紀錄（platform/records.ts）：
 * 箱子撈得起來（夠近就撈，不用停；沒電的時候不行）、每一箱都坐在岩石上（往上的死路在井頂的凹室裡）、
 * 聲納掃到就標出來、鋼板擋掉一次破洞；三顆星各看一件事；
 * 新手關從頭開到終點，該教的都教到、三次演習都修好而且不算進成績；紀錄只留最好的。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FAULT } from '../src/core/fault'
import { TIP } from '../src/core/level/coach'
import { RouteBot } from '../src/core/level/level'
import { LOOT, LOOT_R, type Loot, PLATE_LEFT, Salvage } from '../src/core/level/loot'
import { BODY_MID, LEVEL_1, planLevel, TRAIN_SEED, TRAINING, type LevelPlan } from '../src/core/level/plan'
import { type Result, resultOf, starCount } from '../src/core/level/score'
import { World } from '../src/core/world'
import { reuse } from './level/util'

/** 地板在 y = -10 的一片海，只有指定的箱子（房間的中心），沒有別的危險 */
function sea(caches: LevelPlan['caches']): World {
  const plan: LevelPlan = { ...planLevel(1), vents: [], volcanoes: [], floes: [], veils: [], zones: [], charges: [], cliffs: [], caches }
  const w = new World(1, 0, plan)
  w.terrain.sdf = (_x, y) => y + 10
  w.autoPing = false
  w.teleport(0, 0, 1)
  return w
}

const run = (w: World, s: number, each?: () => void): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) {
    // 很小的一點：不要讓自動駕駛接手
    w.input.x = w.input.y = 1e-4
    each?.()
    w.step(1 / 30)
  }
}

describe('打撈箱', () => {
  it('死路的盡頭一間一箱，同一個種子每次一樣，有箱子的關卡至少一片鋼板', () => {
    let boxes = 0
    for (let seed = 1; seed <= 12; seed++) {
      const p = planLevel(seed, LEVEL_1)
      const a = new Salvage(p)
      const b = new Salvage(planLevel(seed, LEVEL_1))
      // 異文的密室裡另外有一箱（level/yiwen.test.ts），不算在這裡
      const own = a.items.filter((l) => !l.bonus)
      expect(own.length).toBe(p.caches.length)
      expect(b.items.map((l) => l.kind)).toEqual(a.items.map((l) => l.kind))
      if (own.length > 0) expect(own.some((l) => l.kind === LOOT.PLATE), `種子 ${seed}`).toBe(true)
      boxes += own.length
    }
    expect(boxes).toBeGreaterThan(12)
    expect(new Salvage(planLevel(TRAIN_SEED, TRAINING)).items.length).toBeGreaterThan(0)
  })

  it('夠靠近就撈起來（使用者要的：不用慢下來、不用停），箱子吸到船上；差一點點還撈不到，箱子沉在地板上', () => {
    const w = sea([{ x: LOOT_R + 1, y: 0 }])
    const S = w.level!.salvage
    const [box] = S.items
    run(w, 1)
    expect(S.taken).toBe(0)
    expect(box.by).toBeGreaterThan(-10)
    expect(box.by).toBeLessThan(-8)
    const [x, y] = [box.bx, box.by]
    // 全速從上面開過去
    w.teleport(-40, 0, 1)
    let near = Infinity
    run(w, 6, () => {
      w.sub.vx = 21
      if (box.taken && near === Infinity) near = Math.hypot(box.x - w.sub.x, box.y - w.sub.y - BODY_MID)
      if (box.taken && !box.out) expect(Math.hypot(box.bx - x, box.by - y)).toBeGreaterThanOrEqual(0)
    })
    expect([S.taken, S.plates, box.taken, box.out]).toEqual([1, 1, true, true])
    expect(near).toBeGreaterThan(LOOT_R - 2)
    // 真的移到船那邊去了，不是在原地消失
    expect(Math.hypot(box.bx - x, box.by - y)).toBeGreaterThan(3)
  })

  it('斷電的時候打撈臂不能動：停在上面也撈不起來，修好了才撈', () => {
    const w = sea([{ x: 5, y: 0 }])
    const S = w.level!.salvage
    w.debugFault('shock')
    w.step(1 / 60)
    expect(w.powerless).toBe(true)
    run(w, 3)
    expect(S.taken).toBe(0)
  })

  // 使用者回報過：往上的死路（直直的井）盡頭底下是空的水，箱子浮在井中間，撿得到的地方還在箱子上面 31 公尺
  it('每一箱都坐在岩石上，左右兩個下角都踩得到；畫的位置離撈得到的中心不超過 LOOT_R', () => {
    let up = 0
    // 後面幾個是井壁在凹室那裡剛好彎出去、凸出來的（以前掉到下面、卡進岩石裡過）；1～120 都查過一次
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 25, 44, 51, 62, 91, 107, 112]) {
      const p = planLevel(seed)
      const w = reuse(seed, p)
      const S = w.level!.salvage
      const T = w.terrain
      p.caches.forEach((c, i) => {
        const l = S.items[i]
        ;(S as unknown as { settle(w: World, l: Loot): void }).settle(w, l)
        const at = `種子 ${seed} 第 ${i} 箱 (${l.bx.toFixed(0)}, ${l.by.toFixed(0)})`
        expect(Math.hypot(l.bx - l.x, l.by - l.y), at).toBeLessThanOrEqual(LOOT_R)
        // 箱子底下（中心下面 1.2 公尺）一定是岩石；凹室裡的地板是平的，兩個下角底下最多空一公尺多
        expect(T.sdf(l.bx, l.by - 1.2), at).toBeLessThan(0.2)
        if (!c.nook) return
        up++
        for (const u of [-1.2, 1.2]) expect(T.sdf(l.bx + u, l.by - 2.4), at).toBeLessThan(0.2)
        // 真的在凹室裡（沒有掉到井底），上面、往井那邊都是水
        expect(Math.abs(l.by - c.nook.y), at).toBeLessThan(5)
        for (let u = 0; u <= 1; u += 0.1) expect(T.sdf(c.x + (l.bx - c.x) * u, l.by + 3), at).toBeGreaterThan(1)
      })
    }
    // 往上的死路很多（一關兩、三條），這個測試才有意義
    expect(up).toBeGreaterThan(36)
  })

  it('凹室裡的箱子：船在那口井裡、快到井頂就撈，離箱子大約 25 公尺；隔壁洞再近也不會隔著岩石撈走', () => {
    const w = sea([{ x: 0, y: 40, nook: { x: 23.5, y: 40 } }])
    const box = w.level!.salvage.items[0]
    // 隔壁的洞：一樣高、離箱子一樣遠，可是在井的外面
    w.teleport(47, 40 - BODY_MID, 1)
    run(w, 1)
    expect(box.taken).toBe(false)
    w.teleport(0, 10, 1)
    let near = NaN
    run(w, 6, () => {
      w.sub.vy = 8
      if (!box.taken) near = Math.hypot(box.x - w.sub.x, box.y - 3 - w.sub.y - BODY_MID)
    })
    expect(box.taken).toBe(true)
    expect(near).toBeGreaterThan(22)
    expect(near).toBeLessThan(28)
  })

  it('地板特別低的房間：箱子沉在很下面，開到箱子旁邊一樣撈得到', () => {
    const w = sea([{ x: 10, y: 15 }])
    const box = w.level!.salvage.items[0]
    w.teleport(0, -6, 1)
    run(w, 0.5)
    expect(box.taken).toBe(true)
  })

  it('遠的箱子還沒標在海圖上，聲納掃到就標，留下回波', () => {
    const w = sea([{ x: 60, y: 0 }])
    const S = w.level!.salvage
    run(w, 1)
    expect(S.found).toBe(0)
    w.ping()
    run(w, 3)
    expect(S.found).toBe(1)
    expect(S.items[0].taken).toBe(false)
  })

  it('船殼撐不住的那一下用掉一片鋼板：不破洞，損傷退到 PLATE_LEFT；沒有鋼板就破洞', () => {
    const w = sea([])
    const hit = (d: number): void => (w as unknown as { damage(d: number, v: number): void }).damage(d, 10)
    w.level!.salvage.plates = 1
    w.dent = 0.95
    hit(0.2)
    expect(w.dent).toBe(PLATE_LEFT)
    expect(w.level!.salvage.plates).toBe(0)
    run(w, 0.5)
    expect(w.faults.has(FAULT.BREACH)).toBe(false)
    w.dent = 0.95
    hit(0.2)
    run(w, 0.5)
    expect(w.faults.has(FAULT.BREACH)).toBe(true)
  })

  it('船底撐不住的那一下也擋得下來（船底、船殼是分開的兩條量表，另一條不變）', () => {
    const w = sea([])
    w.level!.salvage.plates = 1
    w.dent = 0.3
    w.belly = 0.95
    ;(w as unknown as { damage(d: number, v: number, low: boolean): void }).damage(0.2, 10, true)
    expect(w.belly).toBe(PLATE_LEFT)
    expect(w.dent).toBe(0.3)
    expect(w.level!.salvage.plates).toBe(0)
    run(w, 0.5)
    expect(w.faults.has(FAULT.BREACH)).toBe(false)
  })
})

describe('評分', () => {
  it('三顆星各看一件事：準時、沒破洞、撿到一半以上', () => {
    const w = sea([{ x: 500, y: 0 }, { x: 540, y: 0 }, { x: 580, y: 0 }])
    const L = w.level!
    const par = L.length / L.def.pace
    w.t = par
    L.salvage.taken = 2
    expect(resultOf(w).stars).toEqual([true, true, true])
    w.t = par + 1
    expect(resultOf(w).stars).toEqual([false, true, true])
    L.salvage.taken = 1
    expect(resultOf(w).stars).toEqual([false, true, false])
    w.faults.seen[FAULT.BREACH] = 1
    expect(starCount(resultOf(w))).toBe(0)
  })
})

describe('新手關', () => {
  it('從頭開到終點：開船、聲納先教，路上演習三次（輕微、都修好、不算進成績），快到了講終點', () => {
    const w = new World(TRAIN_SEED, 0, planLevel(TRAIN_SEED, TRAINING))
    const L = w.level!
    const C = L.coach!
    expect(L.def.id).toBe('train')
    const bot = new RouteBot(L)
    const said: number[] = []
    let last: number = TIP.NONE
    while (!L.done && w.t < 900) {
      bot.drive(w, 1 / 30)
      // 照著教的按一次聲納
      if (C.tip === TIP.PING) w.pingNow()
      w.step(1 / 30)
      if (C.tip !== last && C.tip !== TIP.NONE) said.push(C.tip)
      last = C.tip
      for (let k = 0; k < w.faults.sev.length; k++) expect(w.faults.sev[k]).toBeLessThanOrEqual(2)
    }
    expect(L.done).toBe(true)
    expect(said.slice(0, 3)).toEqual([TIP.MOVE, TIP.PING, TIP.BEACON])
    expect(said.filter((t) => t === TIP.DRILL).length).toBe(3)
    expect(said).toContain(TIP.DRILLED)
    expect(said).toContain(TIP.VENT)
    expect(said).toContain(TIP.GOAL)
    expect(w.faults.active).toBe(0)
    expect(C.drills).toBe(3)
    const r = L.result!
    expect(r.id).toBe('train')
    expect(r.faults).toBe(w.faults.total - 3)
  }, 60_000)

  it('正式關卡沒有教學', () => {
    expect(new World(1, 0, planLevel(1)).level!.coach).toBe(null)
  })
})

describe('最佳紀錄', () => {
  const store = new Map<string, string>()
  const result = (time: number, stars: [boolean, boolean, boolean]): Result => ({
    id: 'main', seed: 1, time, par: 700, faults: 0, breaches: 0, loot: 0, lootAll: 4, lootNeed: 2, stars, stamp: -1,
  })

  beforeEach(() => {
    store.clear()
    vi.resetModules()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
  })

  it('最快、最多星分開記；第一次過關不算破紀錄；重新打開還在', async () => {
    const R = await import('../src/platform/records')
    expect(R.bestOf('main')).toBe(null)
    expect(R.saveResult(result(800, [false, true, true]))).toEqual({ time: false, stars: false })
    expect(R.saveResult(result(600, [true, false, false]))).toEqual({ time: true, stars: false })
    expect(R.saveResult(result(900, [true, true, true]))).toEqual({ time: false, stars: true })
    vi.resetModules()
    const again = await import('../src/platform/records')
    expect(again.bestOf('main')).toEqual({ time: 600, stars: 3, runs: 3 })
    expect(again.bestOf('train')).toBe(null)
  })

  it('存的東西壞了、不能存：當成沒有紀錄，不會出錯', async () => {
    store.set('ascii-ping.records', '{壞掉')
    const R = await import('../src/platform/records')
    expect(R.bestOf('main')).toBe(null)
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('滿了') } })
    expect(() => R.saveResult(result(800, [false, false, false]))).not.toThrow()
  })
})
