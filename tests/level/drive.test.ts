/** 關卡的測試（整套在看什麼見 util.ts）：RouteBot 用跟玩家一樣的操作從起點開到終點（危險照常），還有撞牆不會穿過去 */
import { describe, expect, it } from 'vitest'
import { FAULT, NFAULT } from '../../src/core/fault'
import { RouteBot } from '../../src/core/level/level'
import { ventVmax, newVentNow, ventNow } from '../../src/core/level/env'
import { BODY_MID } from '../../src/core/level/plan'
import { HITBOX, SubSprite, type SubPose } from '../../src/core/sub'
import { World } from '../../src/core/world'
import { clearance, routeYAt, level, run } from './util'

const now = (w: World): number => {
  // 碰撞用的姿勢（畫面上的船被推斜的時候，碰撞一樣照平的）
  const p = w.hitPose()
  return clearance(w, p.x, p.y, p.pitch, p.k)
}

/** 幾關照路線開下來每一種故障遇過幾次、震了幾次冰（照路線開的測試累計） */
const seenFaults = new Array<number>(NFAULT).fill(0)
let shakes = 0

describe('關卡：開得過去', () => {
  // 種子 5：窄的豎井裡被海流甩來甩去，岩壁以前會把船越扳越斜、最後整艘倒過來
  for (const seed of [1, 2, 3, 5]) {
    it(`種子 ${seed}：照路線開（跟玩家一樣用方向鍵）從起點開到終點，危險照常，會停下來等、會震冰，不會卡住、不會撞進岩石`, () => {
      const w = level(seed)
      const L = w.level!
      const bot = new RouteBot(L)
      const dt = 1 / 30
      let worst = Infinity
      let lastS = 0
      let lastT = 0
      let stuck = 0
      let ice = 0
      let steep = 0
      while (!L.done && w.t < 2000 && stuck < 40) {
        bot.drive(w, dt)
        w.step(dt)
        steep = Math.max(steep, Math.abs(w.tilt))
        worst = Math.min(worst, now(w))
        ice = Math.max(ice, w.icing)
        // 被井主抓著往回拖、拖進夢裡（種子 2 有牠）不算卡住
        if (bot.s > lastS + 2 || bot.waiting || w.held) {
          lastS = Math.max(lastS, bot.s)
          lastT = w.t
        }
        stuck = Math.max(stuck, w.t - lastT)
      }
      expect(L.done).toBe(true)
      // 濁流沖過來的時候會被推回去一陣子
      expect(stuck).toBeLessThan(30)
      // 被熱泉頂在天花板上的時候會陷進去一點點
      expect(worst).toBeGreaterThan(-0.3)
      // 被火山噴斜會自己扶正，不會倒過來（倒過來就噴穿了）
      expect(steep).toBeLessThan(Math.PI / 2)
      // 會停下來等噴發的空檔：很少被超級火山正面噴穿（噴穿了也修得好、開得到終點）
      expect(w.wrecks).toBeLessThanOrEqual(2)
      // 危險真的有影響：要停下來等、螺旋槳會結冰
      expect(bot.waited).toBeGreaterThan(10)
      expect(ice).toBeGreaterThan(0.3)
      shakes += bot.shakes
      // 路上出的故障，每一次都修好了才開得到終點（次數四關一起看：種子 1 比較簡單，有時候一次都沒有）
      for (let k = 0; k < seenFaults.length; k++) seenFaults[k] += w.faults.seen[k]
    }, 90_000)
  }

  it('這幾關開下來各種故障都遇過（冰封、舵卡死、當機、破洞…，至少四種，平均一關兩次以上）；路上沒有會纏住螺旋槳的東西', () => {
    expect(seenFaults.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(8)
    expect(seenFaults.filter((n) => n > 0).length).toBeGreaterThanOrEqual(4)
    expect(seenFaults[FAULT.TANGLE]).toBe(0)
    // 冰洞不是每一關都冷到要震冰（種子 2 開過去就融了）
    expect(shakes).toBeGreaterThanOrEqual(3)
  })
})

describe('關卡：碰撞', () => {
  it('在窄縫裡全速往上、往下、斜著撞牆：只會輕輕陷進去一點，不會穿過岩石，也不會卡住', () => {
    for (const seed of [1, 2, 3]) {
      const w = level(seed)
      const sq = w.level!.plan.segs.find((s) => s.kind === 'squeeze')!
      w.teleport((sq.ax + sq.bx) / 2, (sq.ay + sq.by) / 2)
      let worst = Infinity
      // 這裡只測碰撞：全速來回撞牆十幾秒船殼的損傷會滿（破洞、進水兩成半就斷電，最後開不動），損傷一直歸零
      const drive = (ix: number, iy: number, sec: number): void => run(w, sec, () => {
        w.input.x = ix || 1e-4
        w.input.y = iy || 1e-4
        w.dent = 0
        worst = Math.min(worst, now(w))
      })
      drive(0, 1, 4)
      drive(0, -1, 4)
      drive(1, 1, 5)
      drive(-1, -1, 5)
      expect(worst, `種子 ${seed}`).toBeGreaterThan(-0.6)
      // 還在洞裡（船身中間是海水）、還在路線附近
      expect(w.terrain.sdf(w.sub.x, w.sub.y + BODY_MID), `種子 ${seed}`).toBeGreaterThan(1)
      // 放開以後開得回路線上：往反方向開得動
      const x0 = w.sub.x
      drive(1, 0, 4)
      expect(w.sub.x - x0, `種子 ${seed}`).toBeGreaterThan(5)
    }
    // 單獨跑十幾秒；整套一起跑、機器比較慢的時候會超過平常的 20 秒
  }, 60_000)

  it('熱泉把潛水艇往上推：推得動，但有上限，撞到天花板也不會推進岩石裡', () => {
    for (const seed of [1, 2, 3]) {
      const w = level(seed)
      // 噴得到路線的熱泉：潛水艇停在路線上、熱泉正上方
      const p = w.level!.plan
      // 噴得到路線、200 秒內會用力噴一次的熱泉（很久才噴一次的間歇泉常常跳過好幾格）
      const vn = newVentNow()
      const first = (q: (typeof p.vents)[number]): number => {
        for (let t = 0; t < 200; t += 0.05) if (ventNow(q, t, vn).a > 0.5) return t
        return NaN
      }
      const v = p.vents.find((q) => q.dir > 0 && routeYAt(p, q.x, q.y, q.y + q.h - 4) > q.y + 4 && first(q) >= 0)!
      w.teleport(v.x, routeYAt(p, v.x, v.y, v.y + v.h - 4))
      w.t = Math.max(0, first(v) - 5)
      let worst = Infinity
      let up = 0
      run(w, 20, () => {
        w.input.x = 1e-4
        w.input.y = 1e-4
        worst = Math.min(worst, now(w))
        up = Math.max(up, w.sub.vy)
      })
      expect(up, `種子 ${seed}`).toBeGreaterThan(1)
      // 上限照最高的那一個（一串熱泉一起噴的話旁邊的也在推）
      const hMax = Math.max(...p.vents.filter((q) => q.dir > 0 && Math.abs(q.x - v.x) < 30).map((q) => q.h))
      expect(up, `種子 ${seed}`).toBeLessThan(ventVmax(hMax) + 0.3)
      // 地熱帶有時候加了側流（危險的組合）：頂在天花板上還被橫著推，會多擦進去一點點
      expect(worst, `種子 ${seed}`).toBeGreaterThan(-0.35)
    }
  })

  it('碰撞框蓋住畫出來的整艘潛水艇（差不到 0.5 公尺），也不會比船身大出 0.5 公尺以上', () => {
    const sp = new SubSprite()
    const pose: SubPose = { x: 0, y: 0, pitch: 0, k: 1, kz: 0, prop: 0, propSpeed: 15, t: 0.05, light: true, power: true, pingAge: Infinity, flip: 0, ice: 0, snag: 0, hole: 0, holeU: 0, holeV: 0 }
    const G = 0.1
    const U0 = -19
    const V0 = -6
    const NU = Math.round(36 / G)
    const NV = Math.round(19 / G)
    const solid = new Uint8Array(NU * NV)
    for (let b = 0; b < NV; b++) {
      for (let a = 0; a < NU; a++) {
        const u = U0 + (a + 0.5) * G
        const v = V0 + (b + 0.5) * G
        for (const prop of [0, 0.4, 0.8, 1.2]) {
          pose.prop = prop
          if (sp.shade(u, v, pose, 0.08)) {
            solid[b * NU + a] = 1
            break
          }
        }
      }
    }
    // 畫出來的每一點：離最近的圓多遠（在圓外面多遠）
    let uncovered = 0
    for (let b = 0; b < NV; b++) {
      for (let a = 0; a < NU; a++) {
        if (!solid[b * NU + a]) continue
        const u = U0 + (a + 0.5) * G
        const v = V0 + (b + 0.5) * G
        let d = Infinity
        for (const [cu, cv, r] of HITBOX) d = Math.min(d, Math.hypot(u - cu, v - cv) - r)
        uncovered = Math.max(uncovered, d)
      }
    }
    expect(uncovered).toBeLessThan(0.5)
    // 每個圓的邊：0.5 公尺內要有畫出來的點（不然碰撞框比船身大，看起來還沒碰到就撞到了）
    const near = (u: number, v: number, R: number): boolean => {
      const a0 = Math.floor((u - R - U0) / G)
      const b0 = Math.floor((v - R - V0) / G)
      const n = Math.ceil((2 * R) / G) + 1
      for (let b = b0; b <= b0 + n; b++) {
        for (let a = a0; a <= a0 + n; a++) {
          if (a < 0 || b < 0 || a >= NU || b >= NV || !solid[b * NU + a]) continue
          if (Math.hypot(U0 + (a + 0.5) * G - u, V0 + (b + 0.5) * G - v) <= R) return true
        }
      }
      return false
    }
    for (const [cu, cv, r] of HITBOX) {
      for (let k = 0; k < 32; k++) {
        const t = (k / 32) * Math.PI * 2
        expect(near(cu + r * Math.cos(t), cv + r * Math.sin(t), 0.55), `圓 (${cu}, ${cv}, ${r})`).toBe(true)
      }
    }
  })
})
