/** 關卡的測試（整套在看什麼見 util.ts）：岩石該在的地方有、不該有的地方沒有：死路是死的、疊在一起的兩層不通、沒有看不見的牆、手機的簡化地形一樣過得去 */
import { describe, expect, it } from 'vitest'
import { BODY_MID, ED, EL, ER, EU, type LevelPlan, type Seg, type Spur } from '../../src/core/level/plan'
import { World } from '../../src/core/world'
import { segClearance, level } from './util'

/**
 * 沿著路線，岩壁旁邊（距離 2 公尺以內）左右相鄰兩格的距離最多差多少。密度在某一欄跳一下的話距離會跳 6～13 公尺，
 * 像一道看不見的薄牆；密度本身是連續的、只是有摺痕的地方（「密度 / 斜率」估得不準）最多跳 3 公尺多
 */
function worstJump(w: World): number {
  const L = w.level!
  const p = { x: 0, y: 0 }
  let worst = 0
  for (let s = 0; s < L.length; s += 6) {
    L.pointAt(s, p)
    if (s % 300 < 6) w.teleport(p.x, p.y)
    const x0 = Math.round(p.x / 0.25) * 0.25 + 0.125
    for (let dx = -3; dx <= 3; dx += 0.25) {
      for (let y = p.y - 10; y <= p.y + 18; y += 1) {
        const a = w.terrain.sdf(x0 + dx, y)
        const b = w.terrain.sdf(x0 + dx + 0.25, y)
        if (Math.min(a, b) < 2) worst = Math.max(worst, Math.abs(a - b))
      }
    }
  }
  return worst
}

/**
 * 死路是不是死的：岔出去的地方（接上去的那幾段路線的看得到的洞穴，再往外 8 公尺）堵起來，從盡頭沿著海水（每 1.5 公尺一格）
 * 往外灌，灌不到路線的其他地方、也灌不出支線旁邊 60 公尺的範圍
 */
function sealed(w: World, plan: LevelPlan, sp: Spur): boolean {
  const G = 1.5
  const ax = sp.segs[0].ax
  const ay = sp.segs[0].ay
  const inEnv = (s: Seg, x: number, y: number, m: number): boolean => {
    const x0 = Math.min(s.ax, s.bx) - EL - s.padX - m
    const x1 = Math.max(s.ax, s.bx) + ER + s.padX + m
    if (x < x0 || x > x1) return false
    // 斜的一段：照 x 算那裡的中心高度
    const dx = s.bx - s.ax
    const t = Math.abs(dx) < 1e-6 ? 0.5 : Math.max(0, Math.min(1, (x - s.ax) / dx))
    const cy = s.ay + (s.by - s.ay) * t
    const lo = Math.abs(dx) < 1e-6 ? Math.min(s.ay, s.by) : cy
    const hi = Math.abs(dx) < 1e-6 ? Math.max(s.ay, s.by) : cy
    return y > lo - ED - s.padY - m && y < hi + EU + s.padY + m
  }
  const own = plan.segs.filter((s) => inEnv(s, ax, ay, 2))
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (const s of sp.segs) {
    x0 = Math.min(x0, s.ax, s.bx)
    x1 = Math.max(x1, s.ax, s.bx)
    y0 = Math.min(y0, s.ay, s.by)
    y1 = Math.max(y1, s.ay, s.by)
  }
  x0 -= 60
  x1 += 60
  y0 -= 60
  y1 += 60
  const W = Math.ceil((x1 - x0) / G)
  const H = Math.ceil((y1 - y0) / G)
  const cx = (i: number): number => x0 + (i + 0.5) * G
  const cy = (j: number): number => y0 + (j + 0.5) * G
  const ok = new Int8Array(W * H).fill(-1)
  const open = (i: number, j: number): boolean => {
    const q = j * W + i
    if (ok[q] < 0) {
      const x = cx(i)
      const y = cy(j)
      ok[q] = !own.some((s) => inEnv(s, x, y, 8)) && w.terrain.sdf(x, y) > 0.8 ? 1 : 0
    }
    return ok[q] === 1
  }
  // 路線上其他的點（不在堵起來的地方）
  const target = new Uint8Array(W * H)
  for (let k = 1; k < plan.route.length; k++) {
    const a = plan.route[k - 1]
    const b = plan.route[k]
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2)
    for (let m = 0; m <= n; m++) {
      const x = a.x + ((b.x - a.x) * m) / n
      const y = a.y + BODY_MID + ((b.y - a.y) * m) / n
      const i = Math.floor((x - x0) / G)
      const j = Math.floor((y - y0) / G)
      if (i >= 0 && j >= 0 && i < W && j < H) target[j * W + i] = 1
    }
  }
  const i0 = Math.floor((sp.end.x - x0) / G)
  const j0 = Math.floor((sp.end.y + BODY_MID - y0) / G)
  if (!open(i0, j0)) return false
  const seen = new Uint8Array(W * H)
  const stack = [j0 * W + i0]
  seen[stack[0]] = 1
  while (stack.length) {
    const q = stack.pop()!
    const i = q % W
    const j = (q - i) / W
    if (target[q] || i === 0 || j === 0 || i === W - 1 || j === H - 1) return false
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di
      const nj = j + dj
      const nq = nj * W + ni
      if (seen[nq] || !open(ni, nj)) continue
      seen[nq] = 1
      stack.push(nq)
    }
  }
  return true
}

describe('關卡：開得過去', () => {
  it('死路真的是死路：堵住岔出去的地方，從盡頭灌水灌不到路線的其他地方', () => {
    for (const seed of [1, 2, 3]) {
      const w = level(seed)
      const p = w.level!.plan
      for (const sp of p.spurs) {
        if (sp.kind !== 'dead' && sp.kind !== 'decoy') continue
        w.teleport(sp.end.x, sp.end.y)
        expect(sealed(w, p, sp), `種子 ${seed} ${sp.kind} (${sp.segs[0].ax.toFixed(0)}, ${sp.segs[0].ay.toFixed(0)})`).toBe(true)
      }
    }
  }, 60_000)

  it('疊在一起的兩層通道（之字形、分岔、死路）中間有岩石：除了豎井、煙囪、房間，上下不會打通', () => {
    let total = 0
    // 疊得多的三關（上下散得很開，有的關沒有疊在一起的平路）
    for (const seed of [2, 9, 12]) {
      const w = level(seed)
      const p = w.level!.plan
      const segs = [...p.segs, ...p.spurs.flatMap((s) => s.segs)]
      const flat = segs.filter((s) => Math.abs(s.bx - s.ax) >= 30 && Math.abs(s.by - s.ay) < 0.2 * Math.abs(s.bx - s.ax))
      const steep = segs.filter((s) => !flat.includes(s))
      let checked = 0
      for (let i = 0; i < flat.length; i++) {
        for (let j = 0; j < flat.length; j++) {
          const a = flat[i]
          const b = flat[j]
          const lo = Math.max(Math.min(a.ax, a.bx), Math.min(b.ax, b.bx)) + 5
          const hi = Math.min(Math.max(a.ax, a.bx), Math.max(b.ax, b.bx)) - 5
          for (let x = lo; x < hi; x += 4) {
            const ya = a.ay + ((a.by - a.ay) * (x - a.ax)) / (a.bx - a.ax)
            const yb = b.ay + ((b.by - b.ay) * (x - b.ax)) / (b.bx - b.ax)
            const gap = yb - ya
            if (gap < 25 || gap > 150) continue
            // 中間有豎井、斜的路（跨過兩條的中間）、房間的話不算
            const mid = (ya + yb) / 2
            if (steep.some((s) => x > Math.min(s.ax, s.bx) - 45 && x < Math.max(s.ax, s.bx) + 45 && Math.max(s.ay, s.by) > mid && Math.min(s.ay, s.by) < mid)) continue
            if (p.rooms.some((r) => x > r.x0 - 30 && x < r.x1 + 30 && r.y1 > ya && r.y0 < yb)) continue
            w.teleport(x, ya)
            let rock = Infinity
            for (let y = ya + BODY_MID; y <= yb + BODY_MID; y += 0.5) rock = Math.min(rock, w.terrain.sdf(x, y))
            expect(rock, `種子 ${seed} x ${x.toFixed(0)}：${ya.toFixed(0)} 跟 ${yb.toFixed(0)} 中間`).toBeLessThan(-1.5)
            checked++
          }
        }
      }
      // 要真的檢查到夠多的地方
      expect(checked, `種子 ${seed}`).toBeGreaterThan(5)
      total += checked
    }
    expect(total).toBeGreaterThan(100)
  }, 60_000)

  it('沒有看不見的牆：路線附近岩壁旁邊的距離不會一格跳很多', () => {
    for (const seed of [1, 2, 3]) expect(worstJump(level(seed)), `種子 ${seed}`).toBeLessThan(4.5)
  }, 60_000)

  // 手機用簡化的地形（Terrain 的 coarse：岩石深處、離岩壁很遠的海水用旁邊的點內插，一塊少算四成）：
  // 核心一樣最後挖出來，所以一樣過得去；海水、岩壁附近都是真的算的，所以一樣沒有看不見的牆
  for (const seed of [1, 2]) {
    it(`種子 ${seed}：手機的簡化地形一樣過得去（碰撞框離岩石 0.8 公尺以上），也沒有看不見的牆`, () => {
      const w = level(seed, true)
      const p = w.level!.plan
      for (const s of p.segs) expect(segClearance(w, s), `路線 ${s.kind} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`).toBeGreaterThan(0.8)
      for (const sp of p.spurs) {
        for (const s of sp.segs) expect(segClearance(w, s), `支線 ${sp.kind} (${s.ax.toFixed(0)}, ${s.ay.toFixed(0)})`).toBeGreaterThan(0.8)
      }
      expect(worstJump(w)).toBeLessThan(4.5)
    }, 60_000)
  }
})
