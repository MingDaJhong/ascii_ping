import { describe, expect, it } from 'vitest'
import { approxCovers, Classic } from '../src/core/classic'
import { makeField, OBJ, resolve, SN, SX, SY } from '../src/core/field'
import { CHARS, Grid, MAT } from '../src/core/grid'
import { GLYPHS, HiFrame, HiStyle, PRESETS, procCover } from '../src/core/hifi'
import { Renderer, viewWidth, VIEW_MAX, VIEW_MIN } from '../src/core/render'
import { HIT, HULL_R, shadeSub, SubSprite, type SubPose } from '../src/core/sub'
import { World } from '../src/core/world'

const POSE: SubPose = { x: 0, y: 0, pitch: 0, k: 1, prop: 0.3, propSpeed: 4, t: 1, light: true, pingAge: Infinity }

/** 自己畫的字（點字、方塊）算形狀；字型的字在 Node 裡量不到，描邊的字用近似的形狀 */
function covers(): Float32Array {
  const out = approxCovers()
  GLYPHS.forEach((g, k) => {
    if (g.proc) out.set(procCover(g.proc), k * SN)
  })
  return out
}

const run = (w: World, s: number): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) w.step(1 / 60)
}

describe('Field', () => {
  it('resolve：平均亮度、最亮的取樣點的材質、差很多才細分', () => {
    const f = makeField(2, 1)
    // 第 0 格：一樣亮；第 1 格：只有一個取樣點亮
    for (let s = 0; s < SN; s++) {
      const k = ((s / SX) | 0) * f.SW + (s % SX)
      f.sv[k] = 0.5
      f.sm[k] = MAT.HULL
      f.sv[k + SX] = s === 3 ? 0.9 : 0
      f.sm[k + SX] = s === 3 ? MAT.RING : MAT.WATER
    }
    resolve(f)
    expect(f.val[0]).toBeCloseTo(0.5)
    expect(f.edge[0]).toBe(0)
    expect(f.val[1]).toBeCloseTo(0.9 / SN)
    expect(f.mat[1]).toBe(MAT.RING)
    expect(f.edge[1]).toBe(1)
  })
})

describe('潛水艇', () => {
  it('船身、指揮塔是潛水艇，旁邊的海水不是', () => {
    expect(shadeSub(0, 0, POSE, 0.2)).toBe(true)
    expect(shadeSub(1, HULL_R + 2, POSE, 0.2)).toBe(true) // 指揮塔
    expect(shadeSub(0, HULL_R + 9, POSE, 0.2)).toBe(false)
    expect(shadeSub(-8, -HULL_R - 1, POSE, 0.2)).toBe(false)
    expect(shadeSub(20, 0, POSE, 0.2)).toBe(false)
  })

  it('上面比下面亮（光從上面來）', () => {
    shadeSub(-3, HULL_R * 0.6, POSE, 0.2)
    const top = HIT.v
    shadeSub(-3, -HULL_R * 0.8, POSE, 0.2)
    expect(top).toBeGreaterThan(HIT.v)
  })

  it('查表（SubSprite）跟每格現算的結果差不多', () => {
    const sp = new SubSprite()
    const mps = 0.15
    let same = 0
    let n = 0
    for (let u = -19; u < 16.5; u += 0.173) {
      for (let v = -4.5; v < 12.4; v += 0.131) {
        const a = shadeSub(u, v, POSE, mps)
        const av = HIT.v
        const am = HIT.m
        const b = sp.shade(u, v, POSE, mps)
        n++
        if (a === b && (!a || (Math.abs(av - HIT.v) < 0.1 && am === HIT.m))) same++
      }
    }
    expect(same / n).toBeGreaterThan(0.97)
  })
})

describe('畫面', () => {
  it('看到的範圍照畫面比例，限制在 VIEW_MIN～VIEW_MAX', () => {
    expect(viewWidth(220, 56)).toBeGreaterThan(VIEW_MIN)
    expect(viewWidth(220, 56)).toBeLessThan(VIEW_MAX)
    expect(viewWidth(40, 200)).toBe(VIEW_MIN)
    expect(viewWidth(2000, 20)).toBe(VIEW_MAX)
    // 密度加倍（欄、列都加倍）看到的範圍一樣
    expect(viewWidth(440, 112)).toBeCloseTo(viewWidth(220, 56))
  })

  it('潛水艇在畫面中間附近，波前在剛發完 ping 的時候看得到', () => {
    const w = new World(1, 0)
    const r = new Renderer()
    r.render(w, 160, 48)
    run(w, 1.6) // 0.8 秒第一個 ping，現在波前半徑大約 24 公尺
    const f = r.render(w, 160, 48)
    let sub = 0
    let ring = 0
    let cx = 0
    for (let j = 0; j < f.H * SY; j++) {
      for (let i = 0; i < f.SW; i++) {
        const k = j * f.SW + i
        if (f.so[k] === OBJ.SUB) {
          sub++
          cx += i
        }
        if (f.sm[k] === MAT.RING) ring++
      }
    }
    expect(sub).toBeGreaterThan(500)
    cx /= sub
    expect(cx / f.SW).toBeGreaterThan(0.25)
    expect(cx / f.SW).toBeLessThan(0.75)
    expect(ring).toBeGreaterThan(100)
  })

  it('畫面很窄（手機直拿）的時候，整艘潛水艇都在畫面裡', () => {
    const w = new World(1, 0)
    const r = new Renderer()
    for (let k = 0; k < 3; k++) {
      r.render(w, 40, 80)
      run(w, 4)
    }
    const f = r.render(w, 40, 80)
    expect(w.viewW).toBe(VIEW_MIN)
    let left = Infinity
    let right = -Infinity
    for (let j = 0; j < f.H * SY; j++) {
      for (let i = 0; i < f.SW; i++) {
        if (f.so[j * f.SW + i] !== OBJ.SUB) continue
        left = Math.min(left, i)
        right = Math.max(right, i)
      }
    }
    expect(left).toBeGreaterThan(0)
    expect(right).toBeLessThan(f.SW - 1)
  })

  it('原本的畫質：只用亮度字、描邊字和指定的字', () => {
    const w = new World(1, 0)
    const r = new Renderer()
    r.render(w, 120, 40)
    run(w, 2)
    const f = r.render(w, 120, 40)
    const ok = new Set([...CHARS, ..."'-._|/\\,`<>o"])
    for (const tone of [true, false]) {
      const g = new Grid(120, 40, tone)
      new Classic(null).toGrid(f, tone, g)
      const text = g.lines().join('')
      for (const ch of text) expect(ok.has(ch)).toBe(true)
      expect(text.replace(/ /g, '').length).toBeGreaterThan(300)
      if (tone) expect(Array.from(g.tone!).every((c) => c === -1 || (c >= 231 && c <= 255))).toBe(true)
    }
  })

  it('精緻模式：每一種畫質都畫得出來，字都在字表裡', () => {
    const w = new World(3, 0)
    const r = new Renderer()
    r.render(w, 100, 32, 2)
    run(w, 2)
    const f = r.render(w, 100, 32, 2)
    const cov = covers()
    const pal = new Uint8Array(256 * 3).fill(180)
    for (const p of PRESETS) {
      const out = new HiFrame(100, 32)
      new HiStyle(p, cov).paint(f, pal, 'color', out)
      let ink = 0
      for (let q = 0; q < out.glyph.length; q++) {
        expect(out.glyph[q]).toBeLessThan(GLYPHS.length)
        if (out.glyph[q] !== 0) ink++
      }
      expect(ink).toBeGreaterThan(200)
    }
  })

  it('密度越高，同一個世界的取樣點越小（畫得越細）', () => {
    const w = new World(1, 0)
    const a = new Renderer()
    const b = new Renderer()
    a.render(w, 110, 30)
    b.render(w, 275, 75, 2.5)
    expect(b.mps).toBeLessThan(a.mps / 2)
  })
})
