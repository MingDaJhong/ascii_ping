/**
 * 鏡頭（core/camera.ts）：潛水艇固定在畫面中間附近，跟著它在世界裡的位置（不是照速度猜）。
 * 不管多快、多突然地換方向，潛水艇在畫面上的位置都不變；撞牆的時候畫面不跟著抖、不會晃過頭
 */
import { describe, expect, it } from 'vitest'
import { Camera, FORWARD, MID_U, MID_V } from '../src/core/camera'
import { planLevel } from '../src/core/level/plan'
import { hash1 } from '../src/core/noise'
import { World } from '../src/core/world'

/** 關卡的世界，岩壁拿掉（只看鏡頭怎麼跟）；船頭朝右（關卡一開始朝哪邊照路線，不一定） */
const open = (vw = 101, vh = 63): World => {
  const w = new World(1, 0, planLevel(1))
  w.terrain.sdf = () => 100
  w.autoPing = false
  w.viewW = vw
  w.viewH = vh
  w.teleport(w.sub.x, w.sub.y, 1)
  return w
}

/** 自由探索（有岩壁，會撞到） */
const canyon = (vw = 101, vh = 63): World => {
  const w = new World(1, 0)
  w.autoPing = false
  w.viewW = vw
  w.viewH = vh
  return w
}

/** 全速往前、全速倒車、再全速往前…每 period 秒換一次（上下也一起換） */
const flip = (period: number) => (w: World): void => {
  const k = Math.floor(w.t / period)
  w.input.x = k % 3 === 1 ? -1 : 1
  w.input.y = Math.floor(w.t / (period * 1.7)) % 2 ? 1 : -1
}

/** 一直亂按的玩家（決定性的）：每 0.3～1.5 秒換一次方向鍵 */
function tapper(seed: number): (w: World) => void {
  let until = 0
  let n = 0
  let x = 0
  let y = 0
  return (w) => {
    if (w.t >= until) {
      n++
      until = w.t + 0.3 + 1.2 * hash1(n, seed)
      const r = hash1(n, seed + 1)
      x = r < 0.45 ? 1 : r < 0.6 ? -1 : r < 0.75 ? 0 : 1
      const q = hash1(n, seed + 2)
      y = q < 0.25 ? 1 : q < 0.5 ? -1 : 0
    }
    w.input.x = x || 1e-4
    w.input.y = y || 1e-4
  }
}

const goal = { x: 0, y: 0 }
/** 鏡頭離「潛水艇該在的固定位置」多遠（公尺） */
const offAnchor = (w: World): number => {
  Camera.anchor(w.sub.x, w.sub.y, w.viewW, w.viewH, goal, w.sub.k)
  return Math.hypot(w.cam.x - goal.x, w.cam.y - goal.y)
}

/** 整艘潛水艇（船尾 -19.6、船頭 16.4、龍骨 -4.6、桅杆頂 12.4，俯仰再上下 3 公尺；朝左、轉身照 k 翻過來）在畫面裡 */
const inView = (w: World): boolean => {
  const s = w.sub
  const hw = w.viewW / 2
  const hh = w.viewH / 2
  const l = s.x + Math.min(-19.6 * s.k, 16.4 * s.k)
  const r = s.x + Math.max(-19.6 * s.k, 16.4 * s.k)
  return l >= w.cam.x - hw && r <= w.cam.x + hw && s.y - 7.6 >= w.cam.y - hh && s.y + 15.4 <= w.cam.y + hh
}

/** 跑到第 secs 秒，回傳最遠、平均離固定位置多遠，跑出畫面幾步 */
function track(w: World, secs: number, drive: (w: World) => void, dt = 1 / 60): { max: number; mean: number; out: number } {
  let max = 0
  let sum = 0
  let n = 0
  let out = 0
  while (w.t < secs) {
    drive(w)
    w.step(dt)
    if (w.t < 0.5) continue
    const e = offAnchor(w)
    max = Math.max(max, e)
    sum += e
    n++
    if (!inView(w)) out++
  }
  return { max, mean: sum / n, out }
}

describe('鏡頭：潛水艇固定在畫面中間附近', () => {
  it('船身的中間在畫面中間（左右稍微往船頭那邊一點）', () => {
    const w = open()
    w.step(1 / 60)
    const sx = (w.sub.x + MID_U - w.cam.x) / w.viewW + 0.5
    const sy = 0.5 - (w.sub.y + MID_V - w.cam.y) / w.viewH
    expect(sx).toBeCloseTo(0.5 - FORWARD, 3)
    expect(sy).toBeCloseTo(0.5, 3)
  })

  it('全速往前、全速倒車、再全速往前快速切換（上下也是）：潛水艇在畫面上的位置幾乎不動（10 公分以內）', () => {
    for (const period of [0.6, 1.5, 3]) {
      const w = open()
      // 只看倒車（按著反方向久了會轉身，見下一個）
      w.input.face = 1
      const r = track(w, 60, flip(period))
      expect(r.max, `每 ${period} 秒換方向`).toBeLessThan(0.1)
      expect(r.out).toBe(0)
    }
  })

  it('一直轉身（按著反方向久了會轉過去）：潛水艇平順地滑到畫面的另一邊（離該在的位置最多 0.3 公尺），整艘一直在畫面裡', () => {
    for (const [vw, vh] of [[101, 63], [44, 176]]) {
      let turns = 0
      let face = 1
      // 每 2 秒換方向：先煞車、再按住 TURN_HOLD 秒才轉，間隔太短的話來不及轉
      const drive = flip(2)
      const r = track(open(vw, vh), 60, (w) => {
        drive(w)
        if (w.sub.face !== face) turns++
        face = w.sub.face
      })
      expect(turns, `${vw} × ${vh}`).toBeGreaterThanOrEqual(8)
      expect(r.max, `${vw} × ${vh}`).toBeLessThan(0.3)
      expect(r.out).toBe(0)
    }
  })

  it('自由探索一直往前開：潛水艇黏在固定位置（不會越開越偏）', () => {
    const w = canyon()
    let worst = 0
    while (w.t < 60) {
      w.step(1 / 60)
      if (w.t > 1) worst = Math.max(worst, offAnchor(w))
    }
    expect(worst).toBeLessThan(0.03)
  })

  it('一直亂按、撞牆：平常黏在固定位置；撞到的那一下畫面不跟著震（鏡頭的加速度比潛水艇小很多），最多偏 1.5 公尺', () => {
    const w = canyon()
    const drive = tapper(77)
    const dt = 1 / 60
    let px = NaN
    let py = NaN
    let pvx = NaN
    let pvy = NaN
    let sx = NaN
    let sy = NaN
    let svx = NaN
    let svy = NaN
    let cam2 = 0
    let sub2 = 0
    let max = 0
    let sum = 0
    let n = 0
    let out = 0
    while (w.t < 90) {
      drive(w)
      w.step(dt)
      const e = offAnchor(w)
      max = Math.max(max, e)
      sum += e
      n++
      if (!inView(w)) out++
      if (!Number.isNaN(px)) {
        const vx = (w.cam.x - px) / dt
        const vy = (w.cam.y - py) / dt
        const ux = (w.sub.x - sx) / dt
        const uy = (w.sub.y - sy) / dt
        if (!Number.isNaN(pvx)) {
          cam2 += ((vx - pvx) ** 2 + (vy - pvy) ** 2) / dt / dt
          sub2 += ((ux - svx) ** 2 + (uy - svy) ** 2) / dt / dt
        }
        pvx = vx
        pvy = vy
        svx = ux
        svy = uy
      }
      px = w.cam.x
      py = w.cam.y
      sx = w.sub.x
      sy = w.sub.y
    }
    expect(out).toBe(0)
    expect(max).toBeLessThan(1.5)
    expect(sum / n).toBeLessThan(0.1)
    expect(Math.sqrt(cam2 / sub2)).toBeLessThan(0.6)
  })

  it('全速放開停下來：鏡頭平順地停在固定位置，不會晃過頭再拉回來', () => {
    const w = open()
    w.input.x = 1
    while (w.t < 4) w.step(1 / 60)
    w.input.x = 1e-4
    w.input.y = 1e-4
    let flips = 0
    let sign = 0
    let max = 0
    while (w.t < 10) {
      w.step(1 / 60)
      Camera.anchor(w.sub.x, w.sub.y, w.viewW, w.viewH, goal, w.sub.k)
      const e = w.cam.x - goal.x
      max = Math.max(max, Math.abs(e))
      const g = Math.abs(e) < 0.001 ? 0 : Math.sign(e)
      if (g !== 0) {
        if (sign !== 0 && g !== sign) flips++
        sign = g
      }
    }
    expect(max).toBeLessThan(0.1)
    expect(flips).toBeLessThanOrEqual(1)
    expect(offAnchor(w)).toBeLessThan(0.001)
  })

  it('每秒幾格都一樣：dt = 1/30、1/60、1/144 走同樣的操作，鏡頭相對潛水艇的位置差不到 3 公分', () => {
    const at: [number, number][] = []
    for (const dt of [1 / 30, 1 / 60, 1 / 144]) {
      const w = open()
      const drive = flip(1.2)
      while (w.t < 20 - 1e-9) {
        drive(w)
        w.step(Math.min(dt, 20 - w.t))
      }
      at.push([w.cam.x - w.sub.x, w.cam.y - w.sub.y])
    }
    for (const [x, y] of at) {
      expect(Math.abs(x - at[1][0])).toBeLessThan(0.03)
      expect(Math.abs(y - at[1][1])).toBeLessThan(0.03)
    }
  })

  it('畫面很窄（手機直拿，44 公尺寬）：全速前後切換，整艘潛水艇也一直在畫面裡', () => {
    const w = open(44, 176)
    w.input.face = 1
    const r = track(w, 40, flip(1))
    expect(r.out).toBe(0)
    expect(r.max).toBeLessThan(0.1)
  })

  it('畫面大小變了（轉手機、換密度）：半秒內移到新的固定位置', () => {
    const w = open()
    while (w.t < 2) w.step(1 / 60)
    w.viewW = 44
    w.viewH = 176
    while (w.t < 2.6) w.step(1 / 60)
    expect(offAnchor(w)).toBeLessThan(0.05)
    expect(inView(w)).toBe(true)
  })

  it('teleport：鏡頭直接跳過去，不會從老遠慢慢滑過來', () => {
    const w = open()
    w.step(1 / 60)
    w.teleport(400, 10)
    w.step(1 / 60)
    expect(offAnchor(w)).toBeLessThan(0.01)
  })
})
