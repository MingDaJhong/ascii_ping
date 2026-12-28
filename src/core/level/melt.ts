/**
 * 火山的熱傳得到哪裡，還有那裡的冰退掉（藍圖整張排好以後做一次）。
 *
 * 為什麼要做（使用者回報過：在冰洞裡一邊冰封、一邊過熱停機）：以前火山灰的熱只看直線離火山多遠，
 * 隔著幾十公尺厚的岩石照樣把隔壁冰洞裡的船燙到停機，看不到火山、也看不到煙。
 * 現在熱沿著水路傳（路線走過去幾公尺），岩石擋得住；水路傳得到的那一段冰洞，冰、冰牆、冷水、冷泉都退掉，變成普通的岩石。
 * 所以有冰的地方火山一定不會熱，會熱的地方一定沒有冰。
 *
 * 只換岩石的種類、縮水的範圍：岩壁的形狀、路線、別的危險的位置都不變，也不用亂數
 */
import { type Box, boxOf, leave, type LevelPlan, type Seg, STYLE, type Volcano } from './plan'

/** 大小 1 的火山，熱沿著水路傳幾公尺（跟火山灰散得最開的時候一樣大：env.ts 的 ashR），越大的火山越遠（× 大小^0.6） */
const REACH = 42
/** 熱到不了的地方再過去幾公尺才開始有冰：中間是一段普通的岩石，看得出來是兩種地形 */
const GAP = 25
/** 熱的範圍邊上幾公尺慢慢變沒有（不會一步之差突然變燙） */
const FADE = 8

/** 火山 c 的熱傳到 (x, y) 剩幾成（0～1）：1 是水路傳得到，0 是隔著岩石。沒有算過範圍的（測試自己做的火山）一律傳得到 */
export function heatOpen(c: Volcano, x: number, y: number): number {
  const R = c.reach
  if (!R) return 1
  let best = 0
  for (let i = 0; i < R.length; i++) {
    const b = R[i]
    const dx = Math.max(b.x0 - x, x - b.x1, 0)
    const dy = Math.max(b.y0 - y, y - b.y1, 0)
    if (dx >= FADE || dy >= FADE) continue
    best = Math.max(best, 1 - Math.sqrt(dx * dx + dy * dy) / FADE)
    if (best >= 1) return 1
  }
  return best
}

/** (x, y) 在冰退掉的地方外面幾公尺（裡面是 0） */
export function meltDist(plan: LevelPlan, x: number, y: number): number {
  let best = Infinity
  for (const b of plan.melts) {
    const dx = Math.max(b.x0 - x, x - b.x1, 0)
    const dy = Math.max(b.y0 - y, y - b.y1, 0)
    best = Math.min(best, Math.sqrt(dx * dx + dy * dy))
  }
  return best
}

/** 路線的一段：從起點走幾公尺到這裡（s0）、多長、第幾個路段（plan.legs）、是不是冰洞、火山的路段 */
interface Part {
  seg: Seg
  s0: number
  len: number
  leg: number
  ice: boolean
  volc: boolean
}

const lenOf = (s: Seg): number => Math.hypot(s.bx - s.ax, s.by - s.ay)

/** 一段路 p 的第 k0～k1 成那一截（沒有的話是 null） */
function part(p: Part, k0: number, k1: number): Seg | null {
  k0 = Math.max(0, k0)
  k1 = Math.min(1, k1)
  if (!(k0 < k1)) return null
  const { seg: s } = p
  const dx = s.bx - s.ax
  const dy = s.by - s.ay
  return { ...s, ax: s.ax + k0 * dx, ay: s.ay + k0 * dy, bx: s.ax + k1 * dx, by: s.ay + k1 * dy }
}

/** 一段路 p 裡，從起點走 a～b 公尺的那一截 */
const cut = (p: Part, a: number, b: number): Seg | null => part(p, (a - p.s0) / p.len, (b - p.s0) / p.len)

/** 一段路 p 裡，離火山 c 直線 r 公尺以內的那一截 */
function disc(p: Part, c: Volcano, r: number): Seg | null {
  const { seg: s, len } = p
  const ux = (s.bx - s.ax) / len
  const uy = (s.by - s.ay) / len
  const m = (c.x - s.ax) * ux + (c.y - s.ay) * uy
  const q = r * r - (c.x - s.ax - m * ux) ** 2 - (c.y - s.ay - m * uy) ** 2
  if (q <= 0) return null
  const w = Math.sqrt(q)
  return part(p, (m - w) / len, (m + w) / len)
}

export function meltIce(plan: LevelPlan): void {
  const main: Part[] = []
  /** 每個路段從起點走幾公尺開始、結束 */
  const from: number[] = []
  const to: number[] = []
  let at = 0
  plan.legs.forEach((l, leg) => {
    from.push(at)
    for (const seg of plan.segs.slice(l.seg0, l.seg1)) {
      const len = lenOf(seg)
      if (len < 1e-6) continue
      main.push({ seg, s0: at, len, leg, ice: l.biome === 'ice', volc: l.biome === 'volcano' })
      at += len
    }
    to.push(at)
  })
  const volc = main.filter((p) => p.volc)
  const melts: Box[] = []
  const warm: Box[] = []
  for (const c of plan.volcanoes) {
    // 火山在哪個路段：先找火山的路段，而且要在山腳上面：熱水、煙都往上，正下方隔著岩石的那一層不算
    const home = near(volc, c.x, c.y + 6, c.floor - 2) ?? near(main, c.x, c.y + 6)
    if (!home) continue
    const L = home.p.leg
    const { ax, ay, bx, by } = plan.legs[L]
    // 同一個路段是一整個洞，熱直直傳過去（大火山的盆地很深，路線先潛下去再爬上來，沿著路線量會遠好幾倍）；
    // 出了這個路段才沿著路線量
    const dA = Math.hypot(ax - c.x, ay - c.y)
    const dB = Math.hypot(bx - c.x, by - c.y)
    /** 路段 p 裡熱傳 r 公尺到得了的那一截 */
    const within = (p: Part, r: number): Seg | null =>
      p.leg === L ? disc(p, c, r) : p.leg > L ? cut(p, to[L], to[L] + r - dB) : cut(p, from[L] - r + dA, from[L])
    const far = REACH * c.s ** 0.6
    const half = Math.max(c.halfL, c.halfR) + 12
    c.reach = []
    /** 這座火山的熱到不了、冰還在的地方 */
    const icy: Box[] = []
    for (const p of main) {
      const rest = !p.ice ? null : p.leg > L ? cut(p, to[L] + far + GAP - dB, Infinity) : cut(p, -Infinity, from[L] - far - GAP + dA)
      if (rest) icy.push(boxOf([rest]))
      const hot = within(p, far)
      if (hot) c.reach.push(boxOf([hot]))
      const bare = p.ice ? within(p, far + GAP) : null
      if (bare) melts.push(boxOf([bare]))
    }
    // 支線：先傳到岔出去的地方，剩下的再往裡面傳
    for (const sp of plan.spurs) {
      const root = sp.segs.length > 0 ? near(main, sp.segs[0].ax, sp.segs[0].ay) : null
      if (!root) continue
      const g = sp.segs[0]
      const R = root.p.leg
      let d = R === L ? Math.hypot(g.ax - c.x, g.ay - c.y) : R > L ? dB + root.s - to[L] : dA + from[L] - root.s
      for (const seg of sp.segs) {
        const len = lenOf(seg)
        if (len < 1e-6) continue
        const p: Part = { ...root.p, seg, s0: d, len }
        const hot = cut(p, d, far)
        if (hot) c.reach.push(boxOf([hot]))
        const bare = p.ice ? cut(p, d, far + GAP) : null
        if (bare) melts.push(boxOf([bare]))
        d += len
      }
    }
    // 盆地、大洞窟整個都熱得到；冰洞接在大洞窟邊上的話，框會蓋到冰洞裡面，退開
    const open: Box[] = [{ x0: c.x - half, x1: c.x + half, y0: c.floor - 4, y1: c.top + 4 }]
    for (const { x0, x1, y0, y1 } of plan.rooms) if (c.x > x0 && c.x < x1 && c.y > y0 && c.y < y1) open.push({ x0, x1, y0, y1 })
    for (const b of open) if (leave(b, icy, FADE, FADE)) c.reach.push(b)
    warm.push(...c.reach)
  }
  // 終點在冰洞裡的話，基地的熱把門前面的冰化掉：不然整扇門都被前景的冰牆擋住
  const { goal, home } = plan
  if (main.length > 0 && main[main.length - 1].ice) {
    // 框要蓋到終點再往外一點：冰牆是照路線上每一點有沒有冰長的（icewall.ts），只蓋住門的話冰還是會從終點長過來
    const a = goal.x - 14 * home.dir
    const b = home.x + 15 * home.s * home.dir
    melts.push({ x0: Math.min(a, b), x1: Math.max(a, b), y0: goal.y - 16, y1: goal.y - 16 + 26 * home.s })
  }
  plan.melts = melts
  // 冰洞的水域會伸進隔壁的路段十幾公尺：伸到火山熱得到的地方的也要退
  const dry = [...melts, ...warm]
  const inside = (x: number, y: number): boolean => meltDist(plan, x, y) < 8
  plan.vents = plan.vents.filter((v) => v.dir > 0 || !(inside(v.x, v.y) || inside(v.x, v.floor)))
  const zones: LevelPlan['zones'] = []
  for (const z of plan.zones) {
    const icy = z.ice > 0 || z.cold > 0
    if (!icy || !dry.some((m) => m.x0 < z.x1 + 15 && m.x1 > z.x0 - 15 && m.y0 < z.y1 + 10 && m.y1 > z.y0 - 10)) {
      zones.push(z)
      continue
    }
    // 岩壁的樣子留著（形狀才不會變）；冷水、冰層、冰晶退到冰退掉的地方外面（水域的邊上左右 15、上下 10 公尺慢慢變）
    if (z.style) zones.push({ ...z, fog: 0, smoke: 0, ice: 0, cold: 0, fx: 0, fy: 0, gust: 0, surge: 0 })
    if (leave(z, dry, 15, 10)) zones.push({ ...z, style: z.style === STYLE.ICE ? STYLE.ICE : STYLE.NONE })
  }
  plan.zones = zones
}

/** ps 裡離 (x, y) 最近的一點：在哪一段、從起點走幾公尺（只看高度 lo 以上的） */
function near(ps: Part[], x: number, y: number, lo = -Infinity): { p: Part; s: number } | null {
  let best = Infinity
  let out: { p: Part; s: number } | null = null
  for (const p of ps) {
    const { seg: s, len } = p
    const ex = s.bx - s.ax
    const ey = s.by - s.ay
    const t = Math.max(0, Math.min(1, ((x - s.ax) * ex + (y - s.ay) * ey) / (len * len)))
    const qy = s.ay + ey * t
    if (qy < lo) continue
    const d = Math.hypot(x - s.ax - ex * t, y - qy)
    if (d < best) {
      best = d
      out = { p, s: p.s0 + t * len }
    }
  }
  return out
}
