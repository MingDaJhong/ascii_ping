import { describe, expect, it } from 'vitest'
import { fbm1, fbm2, hash2, vnoise2 } from '../src/core/noise'
import { Terrain, TUBE } from '../src/core/terrain'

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
    b.chunk(5) // 先算別的塊
    for (let x = -40; x < 200; x += 3.7) {
      for (let y = -40; y < 40; y += 2.9) expect(a.sdf(x, y)).toBe(b.sdf(x, y))
    }
  })

  it('慢慢算（prefetch 每次只算一小段，中間插隊馬上要別塊）跟一次算完的一模一樣', () => {
    const a = new Terrain(6)
    const b = new Terrain(6)
    let n = 0
    for (let k = 0; k < 4000 && a.size < 7; k++) {
      a.prefetch(0, 200, 0) // 每次只算一小段
      if (++n === 40) a.chunk(9) // 慢慢算到一半，有別的塊要馬上用
      if (n === 300) a.chunk(3) // 正好是慢慢算的那一塊（或已經算好）：直接算完
    }
    expect(a.size).toBeGreaterThanOrEqual(7)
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
    t.prefetch(0, 31, Infinity) // 只有第 0 塊
    t.farm = { room: () => 0, send: () => {} }
    const y = t.pathY(20)
    const n = t.syncBuilds
    // 往右走 155 公尺（聲納的光線）：經過的塊都還沒算。沒有背景執行緒的話會一路當場算到第 1 塊以後
    t.march(20, y, 1, 0, 155)
    expect(t.syncBuilds).toBe(n)
    expect(t.has(1)).toBe(false)
    const own = new Terrain(1)
    own.march(20, y, 1, 0, 155)
    expect(own.has(1)).toBe(true)
    // 都在第 0 塊裡的光線：跟沒有背景執行緒的一樣
    const ref = new Terrain(1)
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2
      expect(t.march(16, y, Math.cos(a), Math.sin(a), 11)).toBe(ref.march(16, y, Math.cos(a), Math.sin(a), 11))
    }
  })
})
