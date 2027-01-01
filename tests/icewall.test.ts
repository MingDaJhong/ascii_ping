/**
 * 前景的冰牆（core/level/icewall.ts）：冰的水域整片都蓋著冰，沿著路線融出一個一個大洞。
 * 難度靠這幾件事守住：只有冰的水域有、照路線開一直看得到自己（連續被擋住的地方不會太長）、
 * 冰後面的岩壁看不到但聲納看得到、船永遠看得到影子。
 */
import { describe, expect, it } from 'vitest'
import { makeField, OBJ, SX, SY, type Field } from '../src/core/field'
import { MAT } from '../src/core/grid'
import { EnvFrame, frameEnv } from '../src/core/level/env'
import { WALL, WALL_CAP, wallAt, wallFrame, wallMap, wallOver, type WallMap } from '../src/core/level/icewall'
import { type LevelPlan, planLevel, TRAINING, TRAIN_SEED } from '../src/core/level/plan'

type Hole = WallMap['holes'][number]

/** 路線每 3 公尺一點（船身看起來的中間）：在哪一種環境、走了幾公尺 */
function* route(p: LevelPlan): Generator<{ x: number; y: number; ice: boolean; step: number }> {
  for (const l of p.legs) {
    for (const s of p.segs.slice(l.seg0, l.seg1)) {
      const len = Math.hypot(s.bx - s.ax, s.by - s.ay)
      const n = Math.max(1, Math.round(len / 3))
      for (let i = 0; i < n; i++) yield { x: s.ax + ((s.bx - s.ax) * i) / n, y: s.ay + ((s.by - s.ay) * i) / n + 1.5, ice: l.biome === 'ice', step: len / n }
    }
  }
}

const E = new EnvFrame()
/** 鏡頭對著 (x, y)：畫面中間往右 dx、往上 dy 公尺的地方被冰擋住嗎（鏡頭離冰比較近，所以跟鏡頭在哪裡有關） */
const camera = (p: LevelPlan, x: number, y: number): void => wallFrame(E, p, x, y, x - 53, x + 53, y - 30, y + 30)
const covered = (y: number, dx = 0, dy = 0): boolean => wallAt(E, 0, 53 + dx, y + dy) > 0 || wallAt(E, 1, 53 + dx, y + dy) > 0

/** 兩層的視差平均：世界的 1 公尺在畫面上的冰大約是這麼多公尺 */
const MID = 0.5 * (WALL.PF + WALL.PB)
/** 每一個開口是幾個洞連在一起（疊在一起的算同一個） */
function groups(holes: Hole[]): number[] {
  const g = holes.map((_, i) => i)
  const top = (i: number): number => (g[i] === i ? i : (g[i] = top(g[i])))
  holes.forEach((o, i) => {
    for (let j = 0; j < i; j++) {
      const q = holes[j]
      const dx = o.x - q.x
      const dy = o.y - q.y
      const d = Math.hypot(dx, dy) || 1
      const r = (h: Hole): number => 1 / Math.hypot(dx / d / h.a, dy / d / h.b)
      if (d * MID < r(o) + r(q)) g[top(i)] = top(j)
    }
  })
  const n = new Map<number, number>()
  holes.forEach((_, i) => n.set(top(i), (n.get(top(i)) ?? 0) + 1))
  return [...n.values()]
}

describe('冰牆：洞', () => {
  it('只有冰的水域有：沒有冰的關卡（新手關）沒有，別的環境的路段看得清清楚楚；排洞不會動到藍圖，每一次都一樣', () => {
    expect(wallMap(planLevel(TRAIN_SEED, TRAINING))).toBeNull()
    for (const seed of [1, 2, 7]) {
      const p = planLevel(seed)
      const before = JSON.stringify(p)
      const m = wallMap(p)!
      expect(JSON.stringify(p)).toBe(before)
      expect(wallMap(planLevel(seed))!.d).toEqual(m.d)
      let n = 0
      let bad = 0
      for (const q of route(p)) {
        if (q.ice) continue
        camera(p, q.x, q.y)
        n++
        if (covered(q.y)) bad++
      }
      // 剛好在交界的一兩點可能蓋到一點
      expect(bad / n, `種子 ${seed}`).toBeLessThan(0.01)
    }
  })

  it('沿著路線開一直看得到自己：四分之三以上的地方在洞裡，連續被擋住最多 20 公尺（偶爾一關到二十幾）；但畫面上大部分是冰', () => {
    let long = 0
    for (let seed = 1; seed <= 12; seed++) {
      const p = planLevel(seed)
      let n = 0
      let see = 0
      let run = 0
      let worst = 0
      let all = 0
      let ice = 0
      for (const q of route(p)) {
        if (!q.ice) {
          run = 0
          continue
        }
        camera(p, q.x, q.y)
        n++
        if (covered(q.y)) worst = Math.max(worst, (run += q.step))
        else {
          see++
          run = 0
        }
        for (let dx = -49; dx <= 49; dx += 14) {
          for (let dy = -28; dy <= 28; dy += 14) {
            all++
            if (covered(q.y, dx, dy)) ice++
          }
        }
      }
      expect(n, `種子 ${seed}`).toBeGreaterThan(50)
      expect(see / n, `種子 ${seed}`).toBeGreaterThan(0.75)
      // 一百多關裡大約二十五關有一關超過 20 公尺，最長 23
      expect(worst, `種子 ${seed}`).toBeLessThanOrEqual(24)
      if (worst > 20) long++
      expect(ice / all, `種子 ${seed}`).toBeGreaterThan(0.5)
    }
    expect(long).toBeLessThanOrEqual(1)
  })

  it('洞有大有小；單獨一個的、兩個連在一起的、三個以上連在一起的都有', () => {
    let one = 0
    let two = 0
    let more = 0
    for (const seed of [1, 3, 5, 7]) {
      const holes = wallMap(planLevel(seed))!.holes
      const a = holes.map((h) => h.a)
      expect(Math.min(...a), `種子 ${seed}`).toBeLessThan(12)
      expect(Math.max(...a), `種子 ${seed}`).toBeGreaterThan(20)
      for (const n of groups(holes)) {
        if (n === 1) one++
        else if (n === 2) two++
        else more++
      }
    }
    expect(one).toBeGreaterThan(5)
    expect(two).toBeGreaterThan(5)
    expect(more).toBeGreaterThan(2)
  })

  it('超大的冰洞：整個洞窟都蓋著冰，離路線很遠的地方（找出口會離開路線）一樣開著洞', () => {
    const p = planLevel(25)
    const leg = p.legs.find((l) => l.kind === 'vast' && l.biome === 'ice')!
    const s = p.segs[leg.seg0]
    const r = p.rooms.find((o) => o.x1 - o.x0 > 200 && s.bx > o.x0 && s.bx < o.x1 && s.by > o.y0 && s.by < o.y1)!
    const pts = [...route(p)]
    let far = 0
    let ice = 0
    for (let x = r.x0 + 10; x < r.x1 - 10; x += 6) {
      for (let y = r.y0 + 10; y < r.y1 - 10; y += 6) {
        if (pts.some((q) => Math.hypot(q.x - x, q.y - y) < 40)) continue
        camera(p, x, y)
        far++
        if (covered(y)) ice++
      }
    }
    expect(far).toBeGreaterThan(100)
    expect(ice / far).toBeGreaterThan(0.4)
    expect(ice / far).toBeLessThan(0.9)
  })
})

describe('冰牆：疊到畫面上', () => {
  const W = 60
  const H = 24
  const flat = new Float32Array(W * H)
  const vig = new Float32Array(W * H).fill(1)
  const p = planLevel(1)
  /** 整個畫面都是同一種東西 ob（材質 m、亮度 v），離洞緣都是 d 公尺：疊上冰以後 */
  const over = (ob: number, m: number, v: number, d = 8): Field => {
    frameEnv(p, 3, 0, 0, -30, 30, -20, 20, 0.24, 0, 0, E)
    const f = makeField(W, H)
    f.sv.fill(v)
    f.sm.fill(m)
    f.so.fill(ob)
    const D = new Float32Array(W * H).fill(d)
    for (let j = 0; j < H; j++) wallOver(E, f, j, D, D, flat, vig)
    return f
  }
  const mean = (f: Field): number => f.sv.reduce((a, v) => a + v, 0) / (W * SX * H * SY)
  /** 冰後面的東西還看得到幾成（亮的跟全黑的差多少） */
  const through = (ob: number, m: number): number => (mean(over(ob, m, 0.8)) - mean(over(ob, m, 0))) / 0.8

  it('洞裡（離洞緣夠遠）完全沒有變', () => {
    const f = over(OBJ.ROCK, MAT.ROCK, 0.8, -WALL_CAP)
    expect(f.sv.every((v) => v === Math.fround(0.8))).toBe(true)
    expect(f.sm.every((m) => m === MAT.ROCK)).toBe(true)
  })

  it('冰後面的岩壁剩不到三成；聲納看到的東西還有六成以上（聲波穿得過去）', () => {
    expect(through(OBJ.ROCK, MAT.ROCK)).toBeLessThan(0.3)
    expect(through(OBJ.ROCK, MAT.ECHO)).toBeGreaterThan(0.6)
  })

  it('船在冰後面剩一個影子：比旁邊的冰暗，比岩壁看得清楚，燈還是原來的顏色', () => {
    expect(mean(over(OBJ.SUB, MAT.HULL, 0))).toBeLessThan(0.7 * mean(over(OBJ.WATER, MAT.WATER, 0)))
    expect(through(OBJ.SUB, MAT.HULL)).toBeGreaterThan(1.3 * through(OBJ.ROCK, MAT.ROCK))
    const lamp = over(OBJ.SUB, MAT.STROBE, 0.8).sm
    expect(lamp.reduce((a, m) => a + (m === MAT.STROBE ? 1 : 0), 0) / lamp.length).toBeGreaterThan(0.9)
  })
})
