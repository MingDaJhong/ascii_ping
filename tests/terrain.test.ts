import { describe, expect, it } from 'vitest'
import { CaveShape } from '../src/core/level/cave'
import { planLevel } from '../src/core/level/plan'
import { fbm1, fbm2, hash2, vnoise2 } from '../src/core/noise'
import { type Fish, FISH_MAX, fishNear } from '../src/core/ocean'
import { CHUNK, CHUNK_H, CHUNK_HM, CHUNK_M, DMAX, FLAT, flatOf, STRIDE, Terrain, TUBE, VSTRIDE, Y0 } from '../src/core/terrain'

describe('雜訊', () => {
  it('同樣的輸入一定得到同樣的值（地形每次都一樣）', () => {
    expect(hash2(3, 7, 11)).toBe(hash2(3, 7, 11))
    expect(fbm2(1.3, -4.2, 4, 5)).toBe(fbm2(1.3, -4.2, 4, 5))
    expect(hash2(3, 7, 11)).not.toBe(hash2(3, 7, 12))
  })

  it('範圍：hash2、vnoise2 在 0～1，fbm1 在 -1～1', () => {
    for (let k = 0; k < 2000; k++) {
      const x = k * 0.37 - 300
      const y = k * 0.11 + 7
      const h = hash2(k, k * 3, 9)
      const v = vnoise2(x, y, 4)
      const f = fbm1(x, 3, 2)
      expect(h).toBeGreaterThanOrEqual(0)
      expect(h).toBeLessThan(1)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
      expect(Math.abs(f)).toBeLessThanOrEqual(1)
    }
  })
})

describe('地形', () => {
  it('同一個種子：不管先算哪一塊，距離都一樣', () => {
    const a = new Terrain(4)
    const b = new Terrain(4)
    b.chunk(5, 2) // 先算別的塊
    for (let x = -40; x < 200; x += 3.7) {
      for (let y = -40; y < 40; y += 2.9) expect(a.sdf(x, y)).toBe(b.sdf(x, y))
    }
  })

  it('慢慢算（prefetch 每次只算一小段，中間插隊馬上要別塊）跟一次算完的一模一樣', () => {
    const a = new Terrain(6)
    const b = new Terrain(6)
    let n = 0
    for (let k = 0; k < 9000 && a.size < 22; k++) {
      a.prefetch(0, 200, -90, 90, 0) // 每次只算一小段
      if (++n === 40) a.chunk(9, 2) // 慢慢算到一半，有別的塊要馬上用
      if (n === 300) a.chunk(3, 2) // 正好是慢慢算的那一塊（或已經算好）：直接算完
    }
    expect(a.size).toBe(22) // 7 欄 × 3 排，加上插隊的第 9 欄
    for (let x = 0; x < 320; x += 1.3) {
      for (let y = -50; y < 50; y += 1.7) expect(a.sdf(x, y)).toBe(b.sdf(x, y))
    }
  })

  it('一定過得去的通道：中線上下 TUBE - 1 公尺以內都是海水', () => {
    for (const seed of [1, 2, 3, 7]) {
      const t = new Terrain(seed)
      for (let x = -100; x < 1500; x += 1.5) {
        const p = t.pathY(x)
        for (const dy of [-(TUBE - 1), -5, 0, 5, TUBE - 1]) expect(t.sdf(x, p + dy)).toBeGreaterThan(0)
      }
    }
  })

  it('沒有看不見的牆：距離場不會在海水中間突然掉下去', () => {
    // 真的距離場斜率最多 1：隔 0.25 公尺的鄰居差不會超過 ~0.3。比兩邊都小很多的點是算錯的（像一道薄牆）
    let bad = 0
    let n = 0
    for (const seed of [1, 2, 3]) {
      const t = new Terrain(seed)
      for (let x = 0; x < 600; x += 0.25) {
        for (let y = -36; y <= 36; y += 1) {
          const b = t.sdf(x, y)
          if (b <= 0) continue
          n++
          if (b < Math.min(t.sdf(x - 0.25, y), t.sdf(x + 0.25, y)) - 1.2) bad++
        }
      }
    }
    expect(bad / n).toBeLessThan(1e-4)
  })

  it('法向量指向海水那邊、長度是 1', () => {
    const t = new Terrain(1)
    const n = { x: 0, y: 0 }
    let checked = 0
    let wrong = 0
    for (let x = 0; x < 300; x += 0.7) {
      for (let y = -40; y < 40; y += 0.31) {
        const d = t.sdf(x, y)
        if (Math.abs(d) > 0.2) continue
        t.normal(x, y, n)
        expect(Math.hypot(n.x, n.y)).toBeCloseTo(1, 3)
        // 往法向量走一點，離岩壁應該比較遠（很尖、很細的地方可能例外）
        if (t.sdf(x + n.x * 0.2, y + n.y * 0.2) <= d) wrong++
        checked++
      }
    }
    expect(checked).toBeGreaterThan(100)
    expect(wrong / checked).toBeLessThan(0.02)
  })

  it('march：往岩壁走會停在岩壁上，沒碰到回傳 Infinity', () => {
    const t = new Terrain(1)
    const p = t.pathY(50)
    const up = t.march(50, p, 0, 1, 200)
    expect(Number.isFinite(up)).toBe(true)
    expect(Math.abs(t.sdf(50, p + up))).toBeLessThan(0.3)
    expect(t.march(50, p, 0, 1, 2)).toBe(Infinity)
  })

  it('march：有背景執行緒在算的時候，還沒算好的塊當成海水（不在主執行緒當場整塊算）；算好的地方跟平常一樣', () => {
    const t = new Terrain(1)
    t.prefetch(0, 31, -90, 90, Infinity) // 只有第 0 欄
    t.farm = { room: () => 0, send: () => {} }
    const y = t.pathY(20)
    const n = t.syncBuilds
    // 往右走 155 公尺（聲納的光線）：經過的塊都還沒算。沒有背景執行緒的話會一路當場算到第 1 塊以後
    t.march(20, y, 1, 0, 155)
    expect(t.syncBuilds).toBe(n)
    expect(t.loadedAt(48, y)).toBe(false)
    const own = new Terrain(1)
    own.march(20, y, 1, 0, 155)
    expect(own.loadedAt(48, y)).toBe(true)
    // 都在第 0 塊裡的光線：跟沒有背景執行緒的一樣
    const ref = new Terrain(1)
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2
      expect(t.march(16, y, Math.cos(a), Math.sin(a), 11)).toBe(ref.march(16, y, Math.cos(a), Math.sin(a), 11))
    }
  })
})

describe('地形塊：左右、上下都切（關卡上下一千多公尺，以前一塊從頭到底）', () => {
  /** 有井的關卡 */
  const plan = planLevel(2)
  const well = plan.legs.find((l) => l.kind === 'vast' && l.box!.y1 - l.box!.y0 > 900)!.box!

  it('上下、左右的交界接得起來：兩塊共用的那一列、那一欄，各自算出來一模一樣（距離、岩石的種類）；簡化的地形也一樣', () => {
    for (const coarse of [false, true]) {
      const t = new Terrain(2, new CaveShape(plan), coarse)
      const k0 = Math.floor((well.x0 - 40) / CHUNK_M)
      const j0 = Math.floor((well.y0 - Y0) / CHUNK_HM) - 1
      let n = 0
      const same = (a: ReturnType<Terrain['chunk']>, i: number, b: ReturnType<Terrain['chunk']>, q: number): void => {
        if (a.sdf[i] !== b.sdf[q] || a.mat[i] !== b.mat[q]) throw new Error(`第 (${a.k}, ${a.j}) 塊和第 (${b.k}, ${b.j}) 塊接不起來：${a.sdf[i]}、${b.sdf[q]}`)
        if (Math.abs(a.sdf[i]) < DMAX) n++
      }
      for (let k = k0; k < k0 + 5; k++) {
        for (let j = j0; j < j0 + 5; j++) {
          const c = t.chunk(k, j)
          const up = t.chunk(k, j + 1)
          const right = t.chunk(k + 1, j)
          for (let i = 0; i < STRIDE; i++) same(c, CHUNK_H * STRIDE + i, up, i)
          for (let r = 0; r < VSTRIDE; r++) same(c, r * STRIDE + CHUNK, right, r * STRIDE)
        }
      }
      expect(n).toBeGreaterThan(1500)
    }
  })

  it('井中間整塊都是海水、岩石深處整塊都是岩石：不各存一份，共用同一份（回波的記憶還是各記各的）', () => {
    const t = new Terrain(2, new CaveShape(plan))
    const kinds = [0, 0, 0]
    const water: ReturnType<Terrain['chunk']>[] = []
    for (let k = Math.floor((well.x0 - 160) / CHUNK_M); k * CHUNK_M < well.x1; k += 2) {
      for (let j = Math.floor((well.y0 + 200 - Y0) / CHUNK_HM); Y0 + j * CHUNK_HM < well.y0 + 400; j++) {
        const ch = t.chunk(k, j)
        kinds[ch.flat]++
        if (ch.flat === FLAT.NO) continue
        expect(ch.sdf).toBe(flatOf(ch.flat).sdf)
        if (ch.flat === FLAT.WATER) water.push(ch)
        // 真的整塊都是：自己照密度看幾個點
        const wet = ch.flat === FLAT.WATER
        for (let a = 1; a < 6; a++) {
          const x = (k + a / 6) * CHUNK_M
          const deep = t.shape.column(x)
          for (let b = 1; b < 8; b++) {
            const y = Y0 + (j + b / 8) * CHUNK_HM
            expect(!deep && t.shape.density(x, y) < 0, `(${x.toFixed(0)}, ${y.toFixed(0)})`).toBe(wet)
            expect(t.sdf(x, y)).toBe(wet ? DMAX : -DMAX)
          }
        }
      }
    }
    expect(kinds[FLAT.WATER]).toBeGreaterThan(1)
    expect(kinds[FLAT.ROCK]).toBeGreaterThan(1)
    expect(kinds[FLAT.NO]).toBeGreaterThan(5)
    water[0].wakeEcho()
    water[0].echoA[5] = 1
    water[1].wakeEcho()
    expect(water[0].echoA.length).toBe(CHUNK * CHUNK_H)
    expect(water[1].echoA[5]).toBe(0)
  })

  it('別的執行緒算好的整塊海水、岩石：只傳是哪一種，收到以後跟自己算的一樣', () => {
    const t = new Terrain(2, new CaveShape(plan))
    t.adopt(3, 4, null, FLAT.WATER)
    expect(t.has(3, 4)).toBe(true)
    expect(t.chunk(3, 4).sdf).toBe(flatOf(FLAT.WATER).sdf)
  })

  it('魚：上下每一層的通道都有（以前離船遠的層沒有），都在水裡，不會超過貼圖留的數量', () => {
    const t = new Terrain(2, new CaveShape(plan))
    const out: Fish[] = []
    const rows = new Set<number>()
    for (let k = 0; k < plan.route.length; k += 5) {
      const { x, y } = plan.route[k]
      const n = fishNear(t, x - 75, x + 75, y - 75, y + 75, 30, out)
      expect(n).toBeLessThanOrEqual(FISH_MAX)
      for (let f = 0; f < n; f++) {
        rows.add(Math.floor(out[f].y / 80))
        expect(t.sdf(out[f].x, out[f].y), `(${out[f].x.toFixed(0)}, ${out[f].y.toFixed(0)})`).toBeGreaterThan(0)
      }
    }
    expect(rows.size).toBeGreaterThan(5)
  })

  it('離很遠的丟掉：上下也算（一路往下開，上面的不會一直留著），回來再算一樣', () => {
    const t = new Terrain(2, new CaveShape(plan))
    const x = well.x0 + 30
    const top = well.y1 - 60
    const j = (y: number): number => Math.floor((y - Y0) / CHUNK_HM)
    const k = Math.floor(x / CHUNK_M)
    const was = Array.from({ length: 40 }, (_, i) => t.sdf(x + 0.3 * i, top))
    t.sdf(x, top - 500)
    expect(t.has(k, j(top))).toBe(true)
    t.prune(x - 100, x + 100, top - 600, top - 400)
    expect(t.has(k, j(top))).toBe(false)
    expect(t.has(k, j(top - 500))).toBe(true)
    was.forEach((d, i) => expect(t.sdf(x + 0.3 * i, top)).toBe(d))
  })
})
