import { describe, expect, it } from 'vitest'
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
