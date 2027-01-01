import { describe, expect, it } from 'vitest'
import { approxCovers, Classic } from '../src/core/classic'
import { makeField, OBJ, resolve, SN, SX, SY } from '../src/core/field'
import { CHARS, Grid, MAT } from '../src/core/grid'
import { GLYPHS, HiFrame, HiStyle, PRESETS, procCover } from '../src/core/hifi'
import { Renderer, viewWidth, VIEW_MAX, VIEW_MIN } from '../src/core/render'
import { BELLY_V, HIT, HULL_R, LAMP_V, NAV_U, NAV_V, shadeSub, SubSprite, type SubPose } from '../src/core/sub'
import { World } from '../src/core/world'

const POSE: SubPose = { x: 0, y: 0, pitch: 0, k: 1, kz: 0, prop: 0.3, propSpeed: 4, t: 1, light: true, power: true, pingAge: Infinity, flip: 0, ice: 0, snag: 0, hole: 0, holeU: 0, holeV: 0 }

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

  /** 轉到某個偏航角（度）的姿勢 */
  const yaw = (deg: number): SubPose => {
    const a = (deg * Math.PI) / 180
    return { ...POSE, k: Math.cos(a), kz: Math.sin(a) }
  }
  /** X0～X1 之間（高度 V）有沒有材質 m */
  const has = (p: SubPose, X0: number, X1: number, V: number, m: number): boolean => {
    for (let X = X0; X <= X1; X += 0.02) if (shadeSub(X, V, p, 0.1) && HIT.m === m) return true
    return false
  }

  it('立體的：船頭正對鏡頭看到圓圓的船頭（聲納罩、下面的探照燈），船身是圓的、寬度是船的直徑', () => {
    const p = yaw(90)
    expect(shadeSub(0, 0, p, 0.1)).toBe(true)
    expect(HIT.m).toBe(MAT.DOME)
    expect(shadeSub(0, LAMP_V, p, 0.1)).toBe(true)
    expect(HIT.m).toBe(MAT.LAMP)
    // 高度 1.5 的地方，圓的截面寬 2√(R² − 1.5²)
    const half = Math.sqrt(HULL_R ** 2 - 1.5 ** 2)
    expect(shadeSub(half - 0.1, 1.5, p, 0.1)).toBe(true)
    expect(shadeSub(-(half - 0.1), 1.5, p, 0.1)).toBe(true)
    expect(shadeSub(half + 0.1, 1.5, p, 0.1)).toBe(false)
    // 側面看是長長的，正對鏡頭的時候 10 公尺外已經不是船了
    expect(shadeSub(10, 1.5, POSE, 0.1)).toBe(true)
    expect(shadeSub(10, 1.5, p, 0.1)).toBe(false)
    // 指揮塔兩側各一顆聲納燈：船頭轉向鏡頭的時候左右都看得到
    expect(has(p, -1.5, 0, NAV_V, MAT.NAV_G)).toBe(true)
    expect(has(p, 0, 1.5, NAV_V, MAT.NAV_G)).toBe(true)
  })

  it('立體的：船尾正對鏡頭看到螺旋槳（中間的轂、葉片）在船身前面', () => {
    const p = yaw(-90)
    expect(shadeSub(0, 0, p, 0.1)).toBe(true)
    expect(HIT.m).toBe(MAT.PROP)
    // 五片葉：繞著軸一圈（半徑 1.5 公尺），一定有幾段是葉片
    let blade = 0
    for (let k = 0; k < 72; k++) {
      const a = (k / 72) * Math.PI * 2
      if (shadeSub(1.5 * Math.cos(a), 1.5 * Math.sin(a), p, 0.1) && HIT.m === MAT.PROP) blade++
    }
    expect(blade).toBeGreaterThan(10)
    expect(blade).toBeLessThan(62)
  })

  it('指揮塔上的聲納燈：自動聲納綠、手動紅，朝左朝右都一樣（看的是開關，不是左右舷）；沒電就暗掉', () => {
    for (const deg of [0, 180]) {
      const X = deg ? -NAV_U : NAV_U
      for (const [auto, on, off] of [[true, MAT.NAV_G, MAT.NAV_R], [false, MAT.NAV_R, MAT.NAV_G]] as const) {
        const p = { ...yaw(deg), auto }
        expect(has(p, X - 0.2, X + 0.2, NAV_V, on), `${deg} 度 ${auto ? '自動' : '手動'}`).toBe(true)
        expect(has(p, X - 0.6, X + 0.6, NAV_V, off), `${deg} 度 ${auto ? '自動' : '手動'}`).toBe(false)
        shadeSub(X, NAV_V, p, 0.1)
        const lit = HIT.v
        shadeSub(X, NAV_V, { ...p, power: false }, 0.1)
        expect(HIT.v).toBeLessThan(0.3 * lit)
      }
    }
  })

  it('船底的損傷只畫在下緣，船殼的整艘都有（兩邊分開壞，看得出是哪一邊）', () => {
    const sp = new SubSprite()
    /** 有損傷 o 跟沒有損傷，畫出來不一樣的取樣點：上面、下緣各幾個 */
    const worn = (o: Partial<SubPose>): [number, number] => {
      const p = { ...POSE, ...o }
      let up = 0
      let low = 0
      for (let u = -12; u < 12; u += 0.21) {
        for (let v = -3.5; v < 3.5; v += 0.17) {
          if (!sp.shade(u, v, POSE, 0.1)) continue
          const a = HIT.v
          sp.shade(u, v, p, 0.1)
          if (Math.abs(HIT.v - a) < 0.02) continue
          if (v < BELLY_V) low++
          else up++
        }
      }
      return [up, low]
    }
    const [bu, bl] = worn({ belly: 1 })
    expect(bu).toBe(0)
    expect(bl).toBeGreaterThan(100)
    const [hu, hl] = worn({ wear: 1 })
    expect(hu).toBeGreaterThan(100)
    expect(hl).toBeGreaterThan(100)
  })

  it('轉身的開頭、結尾跟平常（查表）接得起來：剛開始轉的那一格不會跳', () => {
    for (const [still, turning] of [[0, 0.1], [180, 179.9], [0, -0.1], [180, -179.9]]) {
      const sp = new SubSprite()
      const a = yaw(still)
      a.kz = 0
      a.k = Math.sign(a.k)
      const b = yaw(turning)
      let same = 0
      let n = 0
      for (let X = -17; X < 17; X += 0.173) {
        for (let V = -4.5; V < 12.4; V += 0.131) {
          const ha = sp.shade(X, V, a, 0.1)
          const va = HIT.v
          const ma = HIT.m
          const hb = sp.shade(X, V, b, 0.1)
          if (!ha && !hb) continue
          n++
          if (ha === hb && Math.abs(va - HIT.v) < 0.1 && ma === HIT.m) same++
        }
      }
      expect(same / n, `${still}° → ${turning}°`).toBeGreaterThan(0.97)
    }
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

  it('衝得很快的時候（井主送船）海雪拉成線，方向跟著船；停下來就是原本的一點一點', () => {
    const w = new World(3, 0)
    w.sub.light = false
    /** 海雪的取樣點有幾個；左右、上下隔壁也是海雪的各有幾成 */
    const look = (rx: number, ry: number): { n: number; h: number; v: number } => {
      w.rushX = rx
      w.rushY = ry
      const f = new Renderer().render(w, 150, 42, 1)
      const snow = (k: number): boolean => f.sm[k] === MAT.SNOW || f.sm[k] === MAT.BIO
      let [n, h, v] = [0, 0, 0]
      for (let k = 0; k < f.sm.length - f.SW; k++) {
        if (!snow(k)) continue
        n++
        if (snow(k + 1)) h++
        if (snow(k + f.SW)) v++
      }
      return { n, h: h / n, v: v / n }
    }
    const still = look(0, 0)
    const side = look(9, 0)
    const up = look(0, 9)
    expect(still.n).toBeGreaterThan(20)
    expect([side.n > 4 * still.n, up.n > 4 * still.n]).toEqual([true, true])
    expect([side.h > 0.7, side.v < 0.3, up.v > 0.7, up.h < 0.3]).toEqual([true, true, true, true])
    expect(look(0, 0)).toEqual(still)
  })
})
