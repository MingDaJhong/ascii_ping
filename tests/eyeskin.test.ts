/**
 * 千眼怎麼畫（core/level/eyeskin.ts）：畫進 Field（材質、OBJ.BEAST），那幾格換成圓點（Field.alt）；
 * 船在牠前面；散掉了什麼都不留。GPU 版吃的資料（packEyes）跟 CPU 版是同一份
 */
import { describe, expect, it } from 'vitest'
import { approxCovers, Classic } from '../src/core/classic'
import { type Field, OBJ, SKIN, SN, SX, SY } from '../src/core/field'
import { Grid, MAT } from '../src/core/grid'
import { DOTS, DOTS0, GLYPHS, HiFrame, HiStyle, PRESETS, procCover } from '../src/core/hifi'
import { EYE, type Eyes, MOOD, NBUB, NEYE } from '../src/core/level/eyes'
import { EYES_MAT, EYES_MAX, EYES_TEX, eyesIn, eyesLum, packEyes } from '../src/core/level/eyeskin'
import type { Lair } from '../src/core/level/lair'
import { planLevel } from '../src/core/level/plan'
import { Renderer } from '../src/core/render'
import { World } from '../src/core/world'

/** 一大片水，窩在 xs 這幾個地方（高度 0），船停在 (0, 0) */
function pond(xs: number[]): World {
  const box = { x0: -900, x1: 900, y0: -400, y1: 400 }
  const lairs: Lair[] = xs.map((x, k) => ({
    x, y: 0, s0: 0, s1: 100, turf: [box], hall: box, seed: 5 + k, home: 1, nook: { x, y: -15 }, nodes: [{ x, y: 30 }, { x, y: 0 }], links: [[1], [0]],
  }))
  const w = new World(1, 0, { ...planLevel(1), vents: [], volcanoes: [], floes: [], veils: [], zones: [], charges: [], cliffs: [], caches: [], lumes: [], lairs })
  const T = w.terrain
  T.sdf = T.sdfLoaded = () => 100
  T.loadedAt = () => true
  T.prefetch = () => {}
  w.autoPing = false
  w.teleport(0, 0)
  // 泡泡擺好
  for (let k = 0; k < 30; k++) w.step(1 / 30)
  return w
}
const count = (f: Field, ok: (k: number) => boolean): number => f.so.reduce((a, _, k) => a + (ok(k) ? 1 : 0), 0)

describe('千眼的畫法', () => {
  it('畫進 Field：自己的材質和 OBJ.BEAST；那幾格記成圓點，有船的格子照樣用字畫（船在牠前面）', () => {
    // 窩就在船旁邊：身體跟船身疊在一起
    const w = pond([12])
    const r = new Renderer()
    r.render(w, 120, 40, 2)
    const f = r.render(w, 120, 40, 2)
    expect(count(f, (k) => f.so[k] === OBJ.BEAST)).toBeGreaterThan(1500)
    // 船身沒有被蓋掉
    const bare = new Renderer().render(pond([500]), 120, 40, 2)
    const ship = (g: Field): number => count(g, (k) => g.so[k] === OBJ.SUB)
    expect(ship(f)).toBe(ship(bare))
    let dots = 0
    for (let j = 0; j < f.H; j++) {
      for (let i = 0; i < f.W; i++) {
        let sub = false
        let beast = false
        for (let b = 0; b < SY; b++) {
          for (let a = 0; a < SX; a++) {
            const o = f.so[(j * SY + b) * f.SW + i * SX + a]
            if (o === OBJ.SUB) sub = true
            if (o === OBJ.BEAST) beast = true
          }
        }
        const alt = f.alt![j * f.W + i]
        if (alt) {
          dots++
          expect(alt).toBe(SKIN.HALFTONE)
          expect(beast).toBe(true)
          expect(sub).toBe(false)
        }
      }
    }
    expect(dots).toBeGreaterThan(100)
  })

  it('睡著的時候暗暗的，醒過來整團亮起來，關燈看更亮；眼睛的顏色照心情（綠 沒發現、黃 在找、紅 正在過來）', () => {
    const w = pond([40])
    const e = w.level!.eyes[0]
    const lit = (): { v: number; m: Set<number> } => {
      const f = new Renderer().render(w, 120, 40, 2)
      let v = 0
      const m = new Set<number>()
      f.so.forEach((o, k) => {
        if (o !== OBJ.BEAST) return
        v += f.sv[k]
        m.add(f.sm[k])
      })
      return { v, m }
    }
    // 關著燈比：只看牠自己的光，不算探照燈照到的
    w.sub.light = false
    const asleep = lit()
    const [dx, dy] = [w.cam.x - e.ox, w.cam.y - e.oy]
    // 發兩次聲納吵醒牠：眼睛全部張開、還沒衝過來的那一刻
    while (e.state !== EYE.HUNT && w.t < 12) {
      w.ping()
      w.step(1 / 30)
    }
    expect(e.mood).toBe(MOOD.HOT)
    // 牠已經往上游了，有一截在畫面外面：鏡頭跟過去再比
    w.cam.x = e.ox + dx
    w.cam.y = e.oy + dy
    const awake = lit()
    w.sub.light = true
    expect(awake.v).toBeGreaterThan(1.5 * asleep.v)
    expect(asleep.m.has(MAT.BEAST_IRIS)).toBe(false)
    expect(awake.m.has(MAT.BEAST_IRIS)).toBe(true)
    expect(EYES_MAT[MOOD.CALM]).toBe(MAT.BEAST_GLOW)
    expect(EYES_MAT[MOOD.WARY]).toBe(MAT.BEAST_EYE)
    // 開著燈的時候眼睛適應了亮光，牠自己的光看起來比較暗
    const day = eyesLum(w, e)
    w.sub.light = false
    expect(eyesLum(w, e)).toBeGreaterThan(day * 1.2)
  })

  it('散掉了什麼都不留（圓點也清掉）；一個畫面最多 EYES_MAX 隻', () => {
    const w = pond([40])
    const r = new Renderer()
    r.render(w, 100, 32, 2)
    expect(r.render(w, 100, 32, 2).alt!.some((a) => a > 0)).toBe(true)
    const e = w.level!.eyes[0]
    e.g = 0
    expect(e.here).toBe(false)
    const f = r.render(w, 100, 32, 2)
    expect(count(f, (k) => f.so[k] === OBJ.BEAST)).toBe(0)
    expect(f.alt!.some((a) => a > 0)).toBe(false)
    const many = pond([-40, 0, 40])
    const out: Eyes[] = []
    expect(eyesIn(many, -60, 60, -30, 30, out)).toBe(EYES_MAX)
    expect(eyesIn(many, 300, 400, -30, 30, out)).toBe(0)
  })

  it('精緻模式那幾格用圓點，不是 ASCII 字；原本的畫質沒有圓點，一樣是字', () => {
    const w = pond([40])
    const r = new Renderer()
    r.render(w, 100, 32, 2)
    const f = r.render(w, 100, 32, 2)
    const cov = approxCovers()
    GLYPHS.forEach((g, k) => {
      if (g.proc) cov.set(procCover(g.proc), k * SN)
    })
    const pal = new Uint8Array(256 * 3).fill(180)
    // 上下兩個圓點，各 DOTS 種大小
    const dot = (g: number): boolean => g > DOTS0 && g < DOTS0 + DOTS * DOTS
    for (const p of PRESETS) {
      const out = new HiFrame(100, 32)
      new HiStyle(p, cov).paint(f, pal, 'color', out)
      let inside = 0
      out.glyph.forEach((g, q) => {
        if (f.alt![q]) {
          expect(g === 0 || dot(g), p.name).toBe(true)
          if (g) inside++
        }
      })
      expect(inside, p.name).toBeGreaterThan(50)
    }
    const g = new Grid(100, 32, true)
    new Classic(null).toGrid(f, true, g)
    expect(g.lines().join('').replace(/ /g, '').length).toBeGreaterThan(50)
  })

  it('GPU 版的資料：剛好 EYES_TEX 個像素，x 是離畫面左邊幾公尺，泡泡、眼睛照順序', () => {
    const w = pond([40])
    const e = w.level!.eyes[0]
    const at = 3
    const d = new Float32Array(4 * (at + EYES_TEX + 1)).fill(-777)
    packEyes(e, 0.5, 10, d, at)
    expect(EYES_TEX).toBe(2 + NBUB + 2 * NEYE)
    expect(d.subarray(0, 4 * at).every((v) => v === -777)).toBe(true)
    expect(d.subarray(4 * (at + EYES_TEX)).every((v) => v === -777)).toBe(true)
    expect(d.subarray(4 * at, 4 * (at + EYES_TEX)).every((v) => v !== -777 && Number.isFinite(v))).toBe(true)
    const px = (k: number): number[] => Array.from(d.subarray(4 * (at + k), 4 * (at + k) + 4))
    expect(px(0)[3]).toBe(e.mood)
    expect(px(1)[3]).toBeCloseTo(0.5, 5)
    expect(px(2 + 4)[0]).toBeCloseTo(e.bx[4] - 10, 3)
    expect(px(2 + 4)[2]).toBeCloseTo(e.br[4], 3)
    expect(px(2 + NBUB + 2 * 7)[0]).toBeCloseTo(e.ex[7] - 10, 3)
    expect(px(2 + NBUB + 2 * 7)[3]).toBeCloseTo(e.eo[7], 5)
  })
})
