import { describe, expect, it } from 'vitest'
import { MAT, MAT_COUNT } from '../src/core/grid'
import { ECHO_KEEP, ECHO_PINGS, LIFE } from '../src/core/sonar'
import { World } from '../src/core/world'
import * as GLSL from '../src/platform/gpu/glsl'

const run = (w: World, s: number): void => {
  const end = w.t + s
  while (w.t < end - 1e-9) w.step(1 / 60)
}

describe('GPU 版', () => {
  it('shader 的原始碼：常數都從 core/ 填進去了（沒有 undefined、NaN）', () => {
    for (const [name, src] of Object.entries(GLSL)) {
      if (typeof src !== 'string') continue
      expect(src.startsWith('#version 300 es'), name).toBe(true)
      expect(src, name).not.toMatch(/undefined|NaN|Infinity|\[object/)
    }
  })

  it('顏色表（u_pal）照 MAT 的種類數開：加了新的材質不會超過（以前寫死 40 種，超過了整個 WebGL 默默退回 Canvas 2D）', () => {
    const ids = Object.values(MAT)
    expect(new Set(ids).size).toBe(ids.length)
    expect(Math.max(...ids) + 1).toBe(MAT_COUNT)
    let n = 0
    for (const [name, src] of Object.entries(GLSL)) {
      if (typeof src !== 'string') continue
      for (const m of src.matchAll(/u_pal\[(\d+)\]/g)) {
        expect(Number(m[1]), name).toBe(MAT_COUNT)
        n++
      }
    }
    expect(n).toBeGreaterThan(0)
  })

  it('每一段 shader 用到的 uniform、貼圖不超過 WebGL2 保證的數量（224 個 vec4、16 張）：超過的話有些裝置編不過，整個默默退回 Canvas 2D', () => {
    for (const [name, src] of Object.entries(GLSL)) {
      if (typeof src !== 'string') continue
      const body = src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
      const size = new Map([...body.matchAll(/const int (\w+) = (\d+);/g)].map((m) => [m[1], Number(m[2])]))
      let vec = 0
      let tex = 0
      for (const [, type, list] of body.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g)) {
        for (const d of list.split(',')) {
          const [, id, len] = /(\w+)\s*(?:\[(\w+)\])?/.exec(d)!
          const n = len === undefined ? 1 : (size.get(len) ?? Number(len))
          expect(n, `${name} 的 ${d.trim()}`).toBeGreaterThan(0)
          // 宣告了沒用到的不佔位子（連結的時候會拿掉）
          if (body.match(new RegExp(`\\b${id}\\b`, 'g'))!.length < 2) continue
          if (type.includes('sampler')) tex += n
          else vec += n
        }
      }
      expect(vec, `${name} 的 uniform`).toBeLessThanOrEqual(224)
      expect(tex, `${name} 的貼圖`).toBeLessThanOrEqual(16)
    }
  })

  it('傳完的 ping 留在 pastPings（回波記憶要用），ECHO_KEEP 秒以後才丟掉', () => {
    const w = new World(1, 0)
    w.autoPing = false
    w.ping()
    const p = w.pings[0]
    run(w, LIFE + 0.1)
    expect(w.pings).not.toContain(p)
    expect(w.pastPings).toContain(p)
    run(w, ECHO_KEEP - LIFE)
    expect(w.pastPings).not.toContain(p)
  })

  it('一直狂按也只留最新的 ECHO_PINGS 個', () => {
    const w = new World(1, 0)
    w.autoPing = false
    for (let k = 0; k < ECHO_PINGS + 6; k++) {
      w.ping()
      run(w, 0.5)
    }
    run(w, LIFE)
    expect(w.pastPings.length).toBeLessThanOrEqual(ECHO_PINGS)
    expect(w.pastPings.length + w.pings.length).toBeLessThanOrEqual(GLSL.NP)
  })
})
