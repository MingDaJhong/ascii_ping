/**
 * 船身的流體力學（core/hydro.ts）：俯仰照真的潛艇算。質量、轉動慣量照船身的形狀積分，浮心在重心上面 BG，
 * 水流照每一段船身的阻力讓船身轉，水平舵開得越快越有力、斜太多失速，斜很多的時候緊急吹除壓艙水自己扶正
 */
import { describe, expect, it } from 'vitest'
import {
  BG, blow, BLOW_ON, GRAV, hullSpin, I_PITCH, K_HS, M_HEAVE, MASS, NSTRIP, PLANE_K, PLANE_STALL, planeK, planes, RHO, STRIP_R, STRIP_U, STRIP_W, TANK_K, U_G,
} from '../src/core/hydro'
import { planLevel } from '../src/core/level/plan'
import { U_BOW, U_STERN } from '../src/core/sub'
import { World } from '../src/core/world'

const L = U_BOW - U_STERN
const flow = (f: (i: number) => number): Float64Array => Float64Array.from({ length: NSTRIP }, (_, i) => f(i))

describe('船身的物理量', () => {
  it('跟真的小潛艇差不多：一千噸左右、重心在船身中間附近、迴轉半徑大約船長的四分之一，俯仰自己擺一次 30～40 秒', () => {
    expect(MASS / 1000).toBeGreaterThan(800)
    expect(MASS / 1000).toBeLessThan(1300)
    // 船身的體積 × 海水密度（潛航的時候浮力剛好等於重量）
    expect(MASS / RHO).toBeGreaterThan(0.6 * Math.PI * 3.6 ** 2 * L)
    expect(Math.abs(U_G)).toBeLessThan(2)
    expect(M_HEAVE).toBeCloseTo(2 * MASS, 6)
    const k = Math.sqrt(I_PITCH / M_HEAVE)
    expect(k / L).toBeGreaterThan(0.2)
    expect(k / L).toBeLessThan(0.3)
    // 鐘擺：K = m g BG / I
    expect(K_HS).toBeCloseTo((MASS * GRAV * BG) / I_PITCH, 9)
    const period = (2 * Math.PI) / Math.sqrt(K_HS)
    expect(period).toBeGreaterThan(30)
    expect(period).toBeLessThan(40)
  })

  it('船身切成一段一段：從船尾排到船頭，阻力的份量加起來是 1，船頭比船尾胖（份量比較多）', () => {
    let sum = 0
    for (let i = 0; i < NSTRIP; i++) {
      sum += STRIP_W[i]
      if (i > 0) {
        expect(STRIP_U[i]).toBeGreaterThan(STRIP_U[i - 1])
        expect(STRIP_R[i]).toBeGreaterThan(STRIP_R[i - 1])
      }
    }
    expect(sum).toBeCloseTo(1, 9)
    expect(STRIP_W[NSTRIP - 1]).toBeGreaterThan(STRIP_W[0])
  })
})

describe('水流讓船身轉（hullSpin）', () => {
  it('整艘泡在一樣快的水流裡不轉（不管船自己往上、往下多快）', () => {
    for (const vy of [0, 5, 12, -3]) expect(Math.abs(hullSpin(flow(() => 10), vy, 0, 0, 1))).toBeLessThan(1e-9)
  })

  it('只噴到一頭：那一頭被推起來（世界的那一頭：朝左的時候船頭在左邊）；噴得越快轉得越快（阻力是平方的）', () => {
    const bow = (w: number) => flow((i) => (i >= NSTRIP - 3 ? w : 0))
    // 朝右：船頭在右邊，右邊那一頭往上 = 逆時針 = 正的
    const a = hullSpin(bow(8), 0, 0, 0, 1)
    expect(a).toBeGreaterThan(0)
    // 朝左：同一段（船頭）在左邊，左邊那一頭往上 = 負的
    expect(hullSpin(bow(8), 0, 0, 0, -1)).toBeCloseTo(-a, 9)
    expect(hullSpin(bow(16), 0, 0, 0, 1) / a).toBeCloseTo(4, 1)
    // 噴在船尾：另一頭翹起來；船尾比較細，被推得少
    const b = hullSpin(flow((i) => (i < 3 ? 8 : 0)), 0, 0, 0, 1)
    expect(b).toBeLessThan(0)
    expect(-b).toBeLessThan(a)
  })

  it('斜起來以後水流只有 cos θ 是橫著沖的：推得越來越少，垂直的時候不推', () => {
    const w = flow((i) => (i >= NSTRIP - 3 ? 8 : 0))
    const a0 = hullSpin(w, 0, 0, 0, 1)
    expect(hullSpin(w, 0, Math.PI / 3, 0, 1)).toBeCloseTo(a0 / 4, 6)
    expect(Math.abs(hullSpin(w, 0, Math.PI / 2, 0, 1))).toBeLessThan(1e-9)
  })

  it('在靜水裡轉的話被水擋住（反方向、平方的）', () => {
    const still = flow(() => 0)
    const a = hullSpin(still, 0, 0, 0.2, 1)
    expect(a).toBeLessThan(0)
    expect(hullSpin(still, 0, 0, -0.2, 1)).toBeCloseTo(-a, 9)
    expect(hullSpin(still, 0, 0, 0.4, 1) / a).toBeCloseTo(4, 6)
  })
})

describe('水平舵', () => {
  it('停著沒有用；開得越快越有力（速度的平方）；斜超過 PLANE_STALL 失速', () => {
    expect(Math.abs(planes(0.3, 0, 0, 1))).toBe(0)
    // 打到底（舵手想扳很大力）的時候：照速度的平方
    const a10 = planes(0.3, 0, 10, 1)
    expect(a10).toBeCloseTo(-PLANE_K * 100, 9)
    expect(planes(0.3, 0, 20, 1) / a10).toBeCloseTo(4, 9)
    // 往回扳：斜正的就往負的扳；已經很快地轉回來的時候反過來煞住（不衝過頭）
    expect(planes(-0.3, 0, 10, 1)).toBeCloseTo(-a10, 9)
    expect(planes(0.05, 0, 40, 1)).toBeLessThan(0)
    expect(planes(0.05, -0.2, 40, 1)).toBeGreaterThan(0)
    // 失速
    expect(planeK(0)).toBe(1)
    expect(planeK(PLANE_STALL / 2)).toBeCloseTo(0.5, 9)
    expect(planeK(PLANE_STALL)).toBe(0)
    expect(planeK(-1.2)).toBe(0)
    expect(Math.abs(planes(0.3, 0, 20, planeK(PLANE_STALL + 0.1)))).toBe(0)
  })
})

describe('緊急吹除', () => {
  /** 停在沒有水流、離岩壁很遠的地方，船身斜 ang */
  const tilted = (ang: number): World => {
    const p = planLevel(1)
    const w = new World(1, 0, { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [], snags: [], charges: [], cliffs: [] })
    w.terrain.sdf = () => 100
    w.autoPing = false
    w.teleport(0, 0, 1)
    ;(w as unknown as { tiltJ: number }).tiltJ = ang
    return w
  }
  const run = (w: World, s: number, each: () => void): void => {
    const end = w.t + s
    while (w.t < end - 1e-9) {
      w.input.x = w.input.y = 1e-4
      w.step(1 / 30)
      each()
    }
  }

  it('往平的扳，力道不超過水櫃吹得出來的浮力，越直立力臂越短（垂直的時候沒有力）', () => {
    expect(blow(0.8, 0.8, 0)).toBeLessThan(0)
    expect(blow(-0.8, -0.8, 0)).toBeCloseTo(-blow(0.8, 0.8, 0), 12)
    for (const a of [0.6, 1.2, 2, 3]) expect(Math.abs(blow(a, a, 0))).toBeLessThanOrEqual(TANK_K * Math.abs(Math.cos(a)) + 1e-12)
    expect(Math.abs(blow(Math.PI / 2, Math.PI / 2, 0))).toBeLessThan(1e-9)
    // 已經很快地轉回來了：反過來煞住，不衝過頭
    expect(blow(0.1, 0.1, -1)).toBeGreaterThan(0)
    // 比鐘擺有力，但是沒有大到不像真的
    expect(TANK_K / K_HS).toBeGreaterThan(1)
    expect(TANK_K / K_HS).toBeLessThan(2.5)
  })

  it('停著、斜很多，不用按鍵也會自己扶正，之後只剩一點餘晃；連斷電都可以', () => {
    for (const dead of [false, true]) {
      const w = tilted(1)
      if (dead) w.debugFault('shock')
      // 十秒內扳到平的
      let at = Infinity
      run(w, 10, () => {
        if (w.tilt < 0.05) at = Math.min(at, w.t)
      })
      expect(at).toBeLessThan(10)
      // 之後只剩鐘擺的餘晃（十度出頭以內），不會衝過頭又斜很多
      let most = 0
      run(w, 25, () => (most = Math.max(most, Math.abs(w.tilt))))
      expect(most).toBeLessThan(0.2)
    }
  })

  it('小的晃動不吹（照鐘擺慢慢晃）', () => {
    const w = tilted(BLOW_ON * 0.8)
    let on = false
    run(w, 10, () => (on ||= (w as unknown as { blowing: boolean }).blowing))
    expect(on).toBe(false)
  })
})
