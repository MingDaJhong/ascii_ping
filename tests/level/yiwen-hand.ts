/**
 * 測試用的「手」：跟玩家一樣用方向鍵、探照燈跟異文玩（talk.test.ts、yiwen.test.ts 共用）。
 * 調波的手有反應時間、按了才停；開船的手照水路繞過岩石，靠近了慢下來
 */
import { CaveShape } from '../../src/core/level/cave'
import { Cells, RELIC } from '../../src/core/level/den'
import { BODY_MID } from '../../src/core/level/plan'
import { LONG, type Talk, TALK } from '../../src/core/talk'
import type { World } from '../../src/core/world'

export type Hand = (T: Talk, w: World, t: number) => void
interface Lamp { lamp(on: boolean, t: number): void }

/** 打燈的手：照這一句打；on 是真正接燈的（關卡裡是 Yiwen，練習是 Talk 自己） */
export function lamp(): (T: Talk, t: number, on?: Lamp) => void {
  let down = -1
  let up = 0
  return (T, t, on = T) => {
    if (T.held) {
      if (t - down < (T.blinks[T.sent]?.long ? LONG + 0.09 : 0.12)) return
      on.lamp(false, t)
      up = t
    } else if (t - up > 0.22) {
      on.lamp(true, t)
      down = t
    }
  }
}

/** 調波的手：看到的是 lag 秒以前的樣子，一按至少 press 秒，按完停 rest 秒再看一次；差不多疊上了就不按 */
export function tuner(lag: number, press: number, rest: number): (T: Talk, w: World, t: number, on?: Lamp) => void {
  const L = lamp()
  const seen: [number, number, number][] = []
  let end = 0
  let next = 0
  let sx = 0
  let sy = 0
  return (T, w, t, on = T) => {
    w.input.x = w.input.y = 0
    if (T.phase !== TALK.DECODE) {
      seen.length = end = next = 0
      if (T.phase === TALK.REPLY) L(T, t, on)
      return
    }
    seen.push([t, T.its.f - T.mine.f, T.its.a - T.mine.a])
    while (seen.length > 1 && seen[1][0] < t - lag) seen.shift()
    if (t < end) {
      w.input.x = sx
      w.input.y = sy
      return
    }
    if (t < next || t - T.since < 2 * lag) return
    const [, df, da] = seen[0]
    if (Math.abs(df) < 0.12 && Math.abs(da) < 0.08) return
    const high = Math.abs(df) < 0.3 && Math.abs(da) > 0.08
    sx = high ? 0 : Math.sign(df)
    sy = high ? Math.sign(da) : 0
    end = t + press + 0.2 * Math.min(2, Math.abs(high ? da / 0.4 : df))
    next = end + rest
  }
}

/** 開船的手：大廳裡繞過岩石開到 (x, y)（船的原點） */
export class Pilot {
  private readonly C: Cells
  private D: Float32Array | null = null
  private tx = NaN
  private ty = NaN
  private readonly w: World

  constructor(w: World) {
    this.w = w
    const p = w.level!.plan
    const b = p.den!.box
    this.C = new Cells(new CaveShape(p), { x0: b.x0 - 240, x1: b.x1 + 240, y0: b.y0 - 240, y1: b.y1 + 240 })
  }

  /** 到了沒（r 公尺以內）；還沒的話這一步往那裡開，最快 v 公尺／秒 */
  go(x: number, y: number, r: number, v = 12): boolean {
    const { w, C } = this
    const s = w.sub
    if (x !== this.tx || y !== this.ty) {
      this.tx = x
      this.ty = y
      this.D = C.flood({ x, y })
    }
    const d = Math.hypot(x - s.x, y - s.y)
    let gx = x
    let gy = y
    // 直直開得過去就直直開，不然照水路：一格一格往近的走，挑看得到的最遠那一格
    if (d > 14 && !w.clearTo(x, y)) {
      const D = this.D!
      let k = -1
      let best = 26
      for (let q = 0; q < C.free.length; q++) {
        if (D[q] === Infinity) continue
        const e = Math.hypot(C.x0 + ((q % C.nx) + 0.5) * 8 - s.x, C.y0 + (Math.floor(q / C.nx) + 0.5) * 8 - s.y)
        if (e < best) {
          best = e
          k = q
        }
      }
      for (let n = 0; k >= 0 && n < 14; n++) {
        const px = C.x0 + ((k % C.nx) + 0.5) * 8
        const py = C.y0 + (Math.floor(k / C.nx) + 0.5) * 8
        if (n > 0 && !w.clearTo(px, py)) break
        gx = px
        gy = py
        let m = k
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (D[k + b * C.nx + a] < D[m]) m = k + b * C.nx + a
        if (m === k) break
        k = m
      }
    }
    const ex = gx - s.x
    const ey = gy - s.y
    const L = Math.hypot(ex, ey) || 1
    const sp = Math.min(v, 0.5 * L + 0.3)
    const vx = (ex / L) * sp
    const vy = (ey / L) * sp
    w.input.x = Math.max(-1, Math.min(1, (vx - s.vx) * 0.9 + vx * 0.145)) || 1e-4
    w.input.y = Math.max(-1, Math.min(1, (vy - s.vy) * 1.2 + vy * 0.14)) || 1e-4
    return d < r
  }

  /** 第 i 件遺物的旁邊，停在哪裡：它的上面（倒掛的停在下面），地板凹凸不平放不下就再離遠一點 */
  spot(i: number): [number, number] {
    const { w } = this
    const r = w.level!.yiwen!.relics[i]
    const up = w.level!.plan.den!.relics[i].up
    const x = r.hx + 1.6
    let y = r.hy + up * 7 - BODY_MID
    for (let k = 0; k < 12 && !w.fitsAt(x, y); k++) y += up * 0.4
    return [x, y]
  }
  /** 往那裡開：照那一件的看法開燈、關燈、發聲納（用錯了看不見，牠也不會拿）；一看到就被牠拿走了，通常不用開到旁邊 */
  relic(i: number): void {
    const [x, y] = this.spot(i)
    const r = this.w.level!.yiwen!.relics[i]
    this.w.sub.light = r.kind !== RELIC.DARK
    if (r.kind === RELIC.SONAR && !r.found) this.w.ping()
    this.go(x, y, 1)
  }

  /** 從 p 照水路開到 (x, y) 大約幾公尺（到不了是 Infinity；停的地方很窄的話算到旁邊的格子） */
  way(p: { x: number; y: number }, x: number, y: number): number {
    const { C } = this
    const D = C.flood(p)
    const k = C.cell(x, y)
    let m = Infinity
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) m = Math.min(m, D[k + b * C.nx + a])
    return m
  }
}
