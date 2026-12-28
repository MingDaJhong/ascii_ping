/** 關卡的測試（整套在看什麼見 util.ts）：危險怎麼影響開船：推、甩、熄火、結冰、被水沖走、看不到 */
import { describe, expect, it } from 'vitest'
import { hullSpin, NSTRIP, U_G } from '../../src/core/hydro'
import {
  bombAt, BOMBS, BURST, envCell, EnvFrame, frameEnv, hazardAt, newHaz, newVentNow, newVolcNow, SMOKE_MAX, surgeNow, VENT_FLOW, ventNow, volcNow, type EnvCell, type Haz,
  type SurgeNow,
} from '../../src/core/level/env'
import { smokeHeat } from '../../src/core/level/smoke'
import { BODY_MID, planLevel, SUPER, type LevelPlan, type Vent, type Volcano, type Zone } from '../../src/core/level/plan'
import { AFTER_T, COOL, GRACE, GRACE_MAX, HULL_LOSS, ICE_LOSS, RESTART, SCALD, SCALD_TICK, SHAKE_EVERY, SHUT_T, STALL_K, World } from '../../src/core/world'
import { run, sea } from './util'

/** 這座火山第一次「一下爆開」（衝擊波最強）的噴發是第幾秒開始 */
function firstBurst(c: Volcano): number {
  const o = newVolcNow()
  for (let t = 0; t < 600; t += 0.02) {
    const s = volcNow(c, t, o)
    if (s.erupt > 0 && s.type === BURST && s.te < 0.05) return t - s.te
  }
  return NaN
}

/** 一大片水、只有一座火山（火山口在 (0, 0)）：測過熱、氣泡、洞頂 */
function volcWorld(o: Partial<Volcano> = {}, seed?: number): { w: World; c: Volcano } {
  const p = planLevel(1)
  const c: Volcano = {
    x: 0, y: 0, floor: -12, h: 12, halfL: 20, halfR: 20, crater: 2, s: 1.5, period: 22, phase: 0, seed: 77,
    flowL: 0, flowR: 0, fume: 0.5, degas: 0, clock: 77, quiet: 0, lag: 0, lagMax: 0, top: 300, ...o,
  }
  // seed：撞擊照關卡的種子擲會不會故障（換一個種子換一種結果）
  const plan: LevelPlan = { ...p, vents: [], volcanoes: [c], floes: [], veils: [], zones: [], seed: seed ?? p.seed }
  const w = new World(1, 0, plan)
  w.autoPing = false
  w.terrain.sdf = () => 100
  w.terrain.normal = (_x, _y, n) => {
    n.x = 0
    n.y = 1
  }
  return { w, c }
}

/** 火山 c 第一次噴得很兇（erupt > 0.8）是第幾秒 */
function strong(c: Volcano): number {
  const o = newVolcNow()
  for (let t = 0; t < 600; t += 0.05) if (volcNow(c, t, o).erupt > 0.8) return t
  return NaN
}

/** 真的關卡裡第一座這麼大、會「一下爆開」的火山 */
function bigOne(size: number): Volcano {
  for (let seed = 1; seed <= 20; seed++) {
    const c = planLevel(seed).volcanoes.find((v) => v.s >= size && !Number.isNaN(firstBurst(v)))
    if (c) return c
  }
  throw new Error(`沒有大小 ${size} 的火山`)
}
/** 一大片水裡只有這一座（關卡裡旁邊的火山也會推、海流會沖，分不出是誰推的） */
function alone(c: Volcano): World {
  const w = new World(1, 0, { ...planLevel(1), vents: [], volcanoes: [c], floes: [], veils: [], zones: [], charges: [] })
  w.terrain.sdf = () => 100
  w.autoPing = false
  return w
}

describe('關卡：危險怎麼影響開船', () => {
  it('被噴發柱噴到：船殼一兩秒就過熱停機（推力、升降、所有的燈全關），離開以後冷下來（停夠久）才重新啟動', () => {
    const { w, c } = volcWorld()
    const t0 = strong(c)
    expect(t0).toBeGreaterThan(0)
    w.teleport(c.x, c.y + 8)
    w.t = t0
    let offAt = NaN
    run(w, 3, () => {
      w.input.x = w.input.y = 1e-4
      // 停在噴發柱裡（不要被推出去）
      w.sub.x = c.x
      w.sub.y = c.y + 8
      w.sub.vx = w.sub.vy = 0
      if (w.off && Number.isNaN(offAt)) offAt = w.t
    })
    expect(offAt - t0).toBeLessThan(2.5)
    expect(w.off).toBe(true)
    expect(w.thrustK).toBe(0)
    expect(w.lampOn).toBe(false)
    expect(w.pose().power).toBe(false)
    expect(w.level!.warning(w)).toContain('過熱停機')
    // 停機的時候按方向鍵沒用
    const vx0 = w.sub.vx
    w.teleport(c.x + 200, c.y + 8)
    w.off = true
    w.offT = SHUT_T
    w.heat = 1
    run(w, 1, () => (w.input.x = 1))
    expect(Math.abs(w.sub.vx - vx0)).toBeLessThan(0.5)
    // 離開噴發柱：冷下來、停夠 SHUT_T 秒才重新啟動
    let back = NaN
    run(w, SHUT_T + 4, () => {
      w.input.x = w.input.y = 1e-4
      if (!w.off && Number.isNaN(back)) back = w.t
    })
    expect(back - (w.t - SHUT_T - 4)).toBeGreaterThan(SHUT_T - 1.05)
    expect(w.off).toBe(false)
    expect(w.heat).toBeLessThan(RESTART)
    // 重新啟動以後緊急冷卻：馬上又在噴發柱裡也不會立刻再停機，有 GRACE 秒逃出去
    w.teleport(c.x, c.y + 8)
    w.off = false
    w.heat = 0.6
    w.grace = GRACE
    w.t = t0
    let hot = 0
    run(w, GRACE - 0.2, () => {
      w.input.x = w.input.y = 1e-4
      w.sub.x = c.x
      w.sub.y = c.y + 8
      w.sub.vx = w.sub.vy = 0
      hot = Math.max(hot, w.heat)
    })
    expect(w.off).toBe(false)
    expect(hot).toBeLessThanOrEqual(GRACE_MAX + 1e-9)
  })

  it('引擎餘熱：重新啟動以後 AFTER_T 秒推進會讓船溫往上爬，全速一直開幾秒又過熱停機、半速慢慢冷下來，過了就沒事', () => {
    const { w, c } = volcWorld()
    // 離火山很遠（環境不會熱），剛冷到可以重新啟動
    const restart = (): void => {
      w.teleport(c.x + 200, c.y + 8)
      w.off = true
      w.offT = 1e-3
      w.heat = RESTART - 0.01
      w.afterHeat = 0
      run(w, 1 / 30, () => (w.input.x = w.input.y = 1e-4))
      expect(w.off).toBe(false)
      expect(w.afterHeat).toBeGreaterThan(AFTER_T - 0.1)
    }
    const hold = (): void => {
      w.sub.x = c.x + 200
      w.sub.y = c.y + 8
      w.sub.vx = w.sub.vy = 0
    }
    // 全速一直開：緊急冷卻（GRACE）一過很快就又停機，在餘熱結束以前
    restart()
    const n0 = w.shutdowns
    let offAt = NaN
    const t0 = w.t
    run(w, AFTER_T, () => {
      w.input.x = 1
      w.input.y = 1e-4
      hold()
      if (w.off && Number.isNaN(offAt)) offAt = w.t - t0
    })
    expect(w.shutdowns).toBe(n0 + 1)
    expect(offAt).toBeGreaterThan(GRACE)
    expect(offAt).toBeLessThan(GRACE + 3)
    // 半速：不會停機，船溫一路往下
    restart()
    const h0 = w.heat
    let hot = 0
    run(w, AFTER_T - 0.5, () => {
      w.input.x = 0.5
      w.input.y = 1e-4
      hold()
      hot = Math.max(hot, w.heat)
    })
    expect(w.off).toBe(false)
    expect(hot).toBeLessThanOrEqual(h0 + 1e-9)
    expect(w.heat).toBeLessThan(h0 - 0.3)
    // 餘熱過了：全速開也不會熱
    run(w, 1, () => hold())
    expect(w.afterHeat).toBe(0)
    const h1 = w.heat
    run(w, 5, () => {
      w.input.x = 1
      w.input.y = 1e-4
      hold()
    })
    expect(w.heat).toBeLessThan(h1)
  })

  it('沒在噴的時候一直冒的煙：越靠近火山口越熱、火山越大熱得越遠、煙外面不熱、隔著岩石的不熱', () => {
    const o = newVolcNow()
    const H = newHaz()
    // 一輪很長：一開始都沒在噴。世界只做一次（做一個要一秒左右），換大小直接改火山
    const { w, c } = volcWorld({ period: 1e4 })
    /** 大小 s 的火山，火山口旁邊 dx、上面 h 公尺每秒熱多少 */
    const burn = (s: number, dx: number, h: number, reach?: Volcano['reach']): number => {
      c.s = s
      c.reach = reach
      expect(volcNow(c, 1, o).erupt).toBe(0)
      return hazardAt(w.level!.plan, dx, h, 0, 0, 1, H).burn
    }
    let last = Infinity
    for (const h of [5, 10, 15, 25]) {
      const b = burn(1.5, 0, h)
      expect(b, `${h} 公尺`).toBeLessThan(last)
      expect(b, `${h} 公尺`).toBeGreaterThan(0)
      last = b
      expect(burn(5, 0, h), `大的火山 ${h} 公尺`).toBeGreaterThan(b)
    }
    // 差很多才看得出來：貼著火山口船溫五成上下，上面 25 公尺兩成以下
    expect(burn(1.5, 0, 5) / COOL).toBeGreaterThan(0.4)
    expect(burn(1.5, 0, 25) / COOL).toBeLessThan(0.25)
    expect(burn(1.5, 80, 15)).toBeLessThan(0.002)
    expect(burn(1.5, 0, 10, [])).toBe(0)
    // 海流往右吹：煙歪到右邊，熱也跟著歪
    c.s = 1.5
    const n = volcNow(c, 1, o)
    expect(smokeHeat(n, 0, 1.5, 8, 20)).toBeGreaterThan(smokeHeat(n, 0, 1.5, -8, 20))
    expect(smokeHeat(n, 0, 0, 8, 20)).toBeCloseTo(smokeHeat(n, 0, 0, -8, 20))
  })

  it('停在一直冒的煙裡：船溫慢慢升上去、最多六成，光是煙不會停機；停機以後泡在煙裡也開得起來', () => {
    const { w, c } = volcWorld({ s: 4, fume: 0.85, period: 1e4 })
    const hold = (): void => {
      w.input.x = w.input.y = 1e-4
      w.sub.x = c.x
      w.sub.y = c.y + 5
      w.sub.vx = w.sub.vy = 0
    }
    w.teleport(c.x, c.y + 5)
    run(w, 1, hold)
    expect(w.heat).toBeGreaterThan(0.05)
    expect(w.heat).toBeLessThan(0.3)
    run(w, 14, hold)
    expect(w.heat).toBeGreaterThan(0.45)
    expect(w.heat).toBeLessThanOrEqual(SMOKE_MAX / COOL + 0.02)
    expect(w.shutdowns).toBe(0)
    w.debugFault('heat', 2)
    expect(w.off).toBe(true)
    run(w, SHUT_T + 2, hold)
    expect(w.off).toBe(false)
    // 離開煙：冷下來
    w.teleport(c.x + 200, c.y + 5)
    w.heat = 0.6
    run(w, 6, () => (w.input.x = w.input.y = 1e-4))
    expect(w.heat).toBeLessThan(0.15)
  })

  it('地熱再怎麼噴都不會過熱停機（船殼最熱一半以下）：火山的危險等級比地熱高很多', () => {
    const p = planLevel(1)
    const plan: LevelPlan = { ...p, volcanoes: [], zones: [] }
    const w = new World(1, 0, plan)
    w.autoPing = false
    w.terrain.sdf = () => 100
    // 一整串熱泉裡最兇的那一個，停在它的正上方 120 秒
    const v = plan.vents.filter((q) => q.dir > 0).reduce((a, q) => (q.power * q.w > a.power * a.w ? q : a))
    let hot = 0
    w.teleport(v.x, v.y + 6)
    run(w, 120, () => {
      w.input.x = w.input.y = 1e-4
      w.sub.x = v.x
      w.sub.y = v.y + 6
      w.sub.vx = w.sub.vy = 0
      hot = Math.max(hot, w.heat)
    })
    expect(hot).toBeGreaterThan(0.1)
    expect(hot).toBeLessThan(0.5)
    expect(w.shutdowns).toBe(0)
  })

  it('火山的氣泡柱（脫氣）：水變輕，潛水艇往下掉；按著 ↑ 還撐得住', () => {
    const { w, c } = volcWorld({ degas: 1 })
    const o = newVolcNow()
    // 沒在噴、也沒在地震的時候
    let t = 0
    while (volcNow(c, t, o).erupt > 0 || o.warn > 0 || o.degas < 0.6) t += 0.1
    w.teleport(c.x, c.y + 10)
    w.t = t
    expect(hazardAt(w.level!.plan, c.x, c.y + 10, 0, 0, t, newHaz()).sink).toBeGreaterThan(2)
    run(w, 1.5, () => (w.input.x = w.input.y = 1e-4))
    expect(w.sub.vy).toBeLessThan(-0.8)
    w.teleport(c.x, c.y + 10)
    w.t = t
    run(w, 1.5, () => {
      w.input.x = 1e-4
      w.input.y = 1
    })
    expect(w.sub.vy).toBeGreaterThan(0.5)
  })

  it('噴發柱、火山彈不會穿過洞頂（不會噴到隔著岩石的上一層）', () => {
    const { w, c } = volcWorld({ s: 3, top: 25 })
    const t0 = strong(c)
    const o = volcNow(c, t0, newVolcNow())
    expect(o.H).toBeLessThan(25)
    const plan = w.level!.plan
    expect(hazardAt(plan, c.x, c.y + 8, 0, 0, t0, newHaz()).burn).toBeGreaterThan(0.5)
    expect(hazardAt(plan, c.x, c.y + 40, 0, 0, t0, newHaz()).burn).toBe(0)
  })

  it('火山彈：一下爆開的時候一顆一顆噴出來，打到會很燙；超級火山的也只飛幾十公尺高', () => {
    const c: Volcano = {
      x: 0, y: 0, floor: -40, h: 40, halfL: 80, halfR: 80, crater: 5, s: 5, period: 50, phase: 0, seed: 3,
      flowL: 0, flowR: 0, fume: 0, degas: 0, clock: 3, quiet: 0, lag: 0, lagMax: 0, top: 1e3,
    }
    const o = newVolcNow()
    const b = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }
    let n = 0
    let top = 0
    for (let t = 0; t < 600; t += 0.05) {
      volcNow(c, t, o)
      for (let k = 0; k < BOMBS; k++) {
        if (!bombAt(o, k, b)) continue
        n++
        top = Math.max(top, b.y - c.y)
      }
    }
    expect(n).toBeGreaterThan(100)
    expect(top).toBeGreaterThan(20)
    expect(top).toBeLessThan(90)
  })


  it('熱泉往上推、冷泉只往下帶一點點（不推斜，主要是冷）；只噴到船的一頭那一頭被推起來；平平的船身不會被亂流左右甩；往上衝到上限就不再推', () => {
    const H = newHaz()
    const o = newVentNow()
    for (const seed of [1, 2, 3]) {
      const plan = planLevel(seed)
      for (const v of plan.vents) {
        let t = 0
        while (t < 200 && ventNow(v, t, o).a < 0.5) t += 0.05
        if (t >= 200) continue
        // 只看這一個（旁邊的熱泉、冷泉、火山不算：一串熱泉擠在一起，旁邊的也會推）；熱泉連海流也不算，冷泉留著冷水
        const p: LevelPlan = { ...plan, vents: [v], volcanoes: [], zones: v.dir > 0 ? [] : plan.zones }
        if (v.dir > 0) {
          // 細的熱水柱推得少（只噴到船身的一小段），粗的推很大力
          const up = hazardAt(p, v.x, v.y + 5, 0, 0, t, H).ay
          expect(up, `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(v.w >= 2 ? 2 : 0.3)
          expect(H.heat).toBeGreaterThan(0)
          // 往上衝得比每一個熱泉的上限都快：不再推
          expect(hazardAt(p, v.x, v.y + 5, 0, 20, t, H).ay).toBeCloseTo(0, 6)
          // 只噴到一頭：那一頭被推起來（每一段船身照它那裡的水流算阻力，hydro.ts 的 hullSpin；
          // 船在熱泉右邊的話左邊那一頭被推起來 = 順時針 = 負的），正對著噴的話兩頭差不多，轉得少很多
          const spin = (dx: number): number => hullSpin(hazardAt(p, v.x + dx, v.y + 5, 0, 0, t, H).wy, 0, 0, 0, 1)
          const sr = spin(10)
          const sl = spin(-10)
          expect(sr, `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeLessThan(0)
          expect(sl, `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(0)
          expect(Math.abs(spin(0)), `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeLessThan(0.5 * Math.max(-sr, sl))
          // 亂流：平平的船身只有船頭擋到旁邊來的水，幾乎推不動（不會被左右甩）；斜起來才被橫著沖
          // （只看還在用力噴的時候：一下一下的那種很快就停了）
          const side = (ang: number): number => {
            let m = 0
            for (let k = 0; k < 40; k++) {
              if (ventNow(v, t + k * 0.05, o).a < 0.4) continue
              m = Math.max(m, Math.abs(hazardAt(p, v.x, v.y + 5, 0, 0, t + k * 0.05, H, false, ang).ax))
            }
            return m
          }
          const flat = side(0)
          expect(flat, `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeLessThan(0.01 * up)
          if (flat > 1e-6) expect(side(1), `種子 ${seed} 熱泉 ${v.x.toFixed(0)}`).toBeGreaterThan(10 * flat)
        } else {
          // 冷泉：鹵水靠比較重慢慢往下沉，只往下帶一點點（BRINE_PUSH），主要是很冷（螺旋槳很快結冰）
          const ay = hazardAt(p, v.x, v.y - 8, 0, 0, t, H).ay
          expect(ay, `種子 ${seed} 冷泉 ${v.x.toFixed(0)}`).toBeLessThan(-0.1)
          expect(ay, `種子 ${seed} 冷泉 ${v.x.toFixed(0)}`).toBeGreaterThan(-1.5)
          // 最細的那幾道流到下面只剩 0.13 左右
          expect(H.cold, `種子 ${seed} 冷泉 ${v.x.toFixed(0)}`).toBeGreaterThan(0.12)
          // 不推斜：鹵水慢慢往下滴，只碰到船頭、船尾也不轉（不會被鹵水弄翻）
          for (const dx of [10, -10]) {
            hazardAt(p, v.x + dx, v.y - 8, 0, 0, t, H)
            expect(H.tq).toBe(0)
            expect(H.wy.every((q) => q === 0)).toBe(true)
          }
        }
      }
    }
  })

  it('噴發柱照真的物理推船身（每一段的阻力）：正中間整艘持平往上衝，偏一邊的話那一頭翹起來，偏越多越斜', () => {
    const { w, c } = volcWorld({ s: 5 })
    const t0 = strong(c)
    let up = 0
    const most = (dx: number): number => {
      w.teleport(c.x - dx, c.y + 10)
      // 只看推斜（撞擊不要造成故障；teleport 會清掉，所以放在後面）
      w.faults.rearm.fill(Infinity)
      w.t = t0 - 0.5
      let m = 0
      up = 0
      run(w, 3, () => {
        w.input.x = w.input.y = 1e-4
        if (Math.abs(w.tilt) > Math.abs(m)) m = w.tilt
        up = Math.max(up, w.sub.vy)
      })
      return m
    }
    // 噴發柱在船身正下方：兩頭的水流差不多，幾乎不轉，整艘往上衝
    expect(Math.abs(most(0))).toBeLessThan(0.1)
    expect(up).toBeGreaterThan(8)
    // 噴在右邊（船頭那邊）右邊那一頭翹起來、噴在左邊（船尾）左邊那一頭翹起來
    const r6 = most(6)
    expect(r6).toBeGreaterThan(0.35)
    expect(most(-6)).toBeLessThan(-0.35)
    expect(most(10)).toBeGreaterThan(r6)
  }, 60_000)

  it('火山彈照真的動量：幾噸重的石頭推不太動一千噸的潛水艇；打在船頭讓船身轉，打在重心不轉', () => {
    const c: Volcano = {
      x: 0, y: 0, floor: -40, h: 40, halfL: 80, halfR: 80, crater: 5, s: 5, period: 50, phase: 0, seed: 3,
      flowL: 0, flowR: 0, fume: 0, degas: 0, clock: 3, quiet: 0, lag: 0, lagMax: 0, top: 1e3,
    }
    const p: LevelPlan = { ...planLevel(1), vents: [], volcanoes: [c], zones: [], cliffs: [] }
    const o = newVolcNow()
    const b = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }
    const b2 = { ...b }
    const H = newHaz()
    let n = 0
    for (let t = 0; t < 600 && n < 5; t += 0.05) {
      // 只看一顆火山彈（衝擊波也會推、讓船身轉；附近沒有別顆；不在噴發柱裡）
      if (volcNow(c, t, o).sh > 0) continue
      for (let k = 0; k < BOMBS; k++) {
        if (!bombAt(o, k, b) || Math.abs(b.vy) < 3) continue
        let alone = true
        for (let j = 0; j < BOMBS; j++) if (j !== k && bombAt(o, j, b2) && Math.hypot(b2.x - b.x, b2.y - b.y) < 30) alone = false
        if (!alone) continue
        hazardAt(p, b.x - 10, b.y, 0, 0, t, H)
        if (!H.bomb || H.wy.some((q) => q !== 0)) continue
        n++
        // 打在右邊那一頭（船頭）：往上飛的話右邊那一頭被推起來（逆時針，正的），往下掉的話被推下去
        expect(Math.sign(H.tq)).toBe(Math.sign(b.vy))
        expect(Math.hypot(H.ax, H.ay)).toBeGreaterThan(0)
        expect(Math.hypot(H.ax, H.ay)).toBeLessThan(3)
        const end = Math.abs(H.tq)
        // 打在重心
        hazardAt(p, b.x - U_G, b.y, 0, 0, t, H)
        expect(H.bomb).toBe(1)
        expect(Math.abs(H.tq)).toBeLessThan(0.05 * end)
      }
    }
    expect(n).toBeGreaterThan(0)
  })

  it('大火山一下爆開：衝擊波把潛水艇推開好幾公尺、引擎熄火（推力剩三成）、探照燈一閃一閃', () => {
    const v = bigOne(2)
    const w = alone(v)
    const t0 = firstBurst(v)
    // 噴發柱、火山彈打不到（會過熱停機），衝擊波打得到的地方
    w.teleport(v.x + 30, v.y + 6 - BODY_MID)
    // 這裡只看衝擊波本身（撞擊引起的故障在 fault.test.ts 測；teleport 會清掉，所以放在後面）
    w.faults.rearm.fill(Infinity)
    w.t = t0 - 0.3
    const x0 = w.sub.x
    let stalled = false
    let dark = false
    let minK = 1
    run(w, 2.5, () => {
      w.input.x = 1e-4
      w.input.y = 1e-4
      if (w.stall > 0) stalled = true
      if (w.stall > 0 && !w.lamp) dark = true
      minK = Math.min(minK, w.thrustK)
    })
    expect(w.sub.x - x0).toBeGreaterThan(3)
    expect(stalled).toBe(true)
    expect(dark).toBe(true)
    expect(minK).toBeCloseTo(STALL_K, 5)
  })

  it('火山從下面噴（噴發柱、衝擊波）扣船底，火山彈扣船殼，儀表閃一下；熱泉只慢慢扣船底，比火山慢很多', () => {
    // 超級火山：火山彈飛得最遠
    const big = bigOne(SUPER)
    const hurt = (dx: number): World => {
      const w = alone(big)
      w.teleport(big.x + dx, big.y + 6 - BODY_MID)
      // 只看損傷（撞擊引起的故障在 fault.test.ts 測）
      w.faults.rearm.fill(Infinity)
      w.t = firstBurst(big) - 0.3
      run(w, 2.5, () => {
        w.input.x = 1e-4
        w.input.y = 1e-4
      })
      return w
    }
    // 衝擊波掃過（遠到 70 公尺都有）
    for (const dx of [30, 70]) {
      const w = hurt(dx)
      expect(w.belly, `${dx} 公尺`).toBeGreaterThan(0.02)
      expect(w.bellyHit).toBeGreaterThan(0.01)
      expect(w.dent).toBe(0)
    }
    // 火山彈：衝擊波過了以後，停在一顆飛過來的火山彈前面
    const c: Volcano = {
      x: 0, y: 0, floor: -40, h: 40, halfL: 80, halfR: 80, crater: 5, s: 5, period: 50, phase: 0, seed: 3,
      flowL: 0, flowR: 0, fume: 0, degas: 0, clock: 3, quiet: 0, lag: 0, lagMax: 0, top: 1e3,
    }
    const cn = newVolcNow()
    const b = { x: 0, y: 0, r: 0, v: 0, vx: 0, vy: 0 }
    const H = newHaz()
    const only: LevelPlan = { ...planLevel(1), vents: [], volcanoes: [c], floes: [], veils: [], zones: [], charges: [] }
    let bombs = 0
    for (let s = 0; s < 600 && bombs < 3; s += 0.05) {
      if (volcNow(c, s, cn).sh > 0) continue
      for (let k = 0; k < BOMBS && bombs < 3; k++) {
        if (!bombAt(cn, k, b)) continue
        hazardAt(only, b.x, b.y, 0, 0, s, H)
        // 噴發柱也碰得到的地方不算（那是從下面噴的）
        if (!H.bomb || H.wy.some((u) => u !== 0)) continue
        bombs++
        const q = alone(c)
        q.faults.rearm.fill(Infinity)
        q.t = s - 1 / 60
        q.teleport(b.x, b.y)
        q.step(1 / 60)
        expect(q.dent).toBeGreaterThan(0.02)
        expect(q.dentHit).toBeGreaterThan(0.01)
        expect(q.belly).toBe(0)
      }
    }
    expect(bombs).toBe(3)
    // 熱泉：停在上面 20 秒（噴一下停一下，不是一直噴），船殼沒事，船底一秒最多扣 SCALD
    const plan = planLevel(1)
    const v = plan.vents.filter((q) => q.dir > 0).reduce((x, y) => (y.w > x.w ? y : x))
    const w = new World(1, 0, { ...plan, vents: [v], volcanoes: [], floes: [], veils: [], zones: [], charges: [] })
    w.terrain.sdf = () => 100
    w.autoPing = false
    w.teleport(v.x, v.y + 4)
    run(w, 20, () => {
      w.sub.x = v.x
      w.sub.y = v.y + 4
      w.sub.vx = w.sub.vy = 0
    })
    expect(w.dent).toBe(0)
    expect(w.belly).toBeGreaterThan(0)
    expect(w.belly).toBeLessThanOrEqual(20 * SCALD + SCALD_TICK)
  })

  it('熱泉不會把船掀到倒過來（使用者要的）：疊在一起的水流照動量合、最快 VENT_FLOW；火山沒有這個上限', () => {
    const plan = planLevel(1)
    const o = newVentNow()
    const a = newHaz()
    const b = newHaz()
    let n = 0
    for (const v of plan.vents) {
      let t = 0
      while (t < 200 && ventNow(v, t, o).a < 0.5) t += 0.05
      if (v.dir < 0 || t >= 200) continue
      const at = (vents: Vent[], H: Haz): Haz => hazardAt({ ...plan, vents, volcanoes: [], zones: [] }, v.x + 6, v.y + 8, 0, 0, t, H)
      at([v], a)
      at([v, v], b)
      for (let i = 0; i < NSTRIP; i++) {
        expect(a.wy[i]).toBeLessThanOrEqual(VENT_FLOW)
        // 兩道一樣快的合起來推力是兩倍 = 水流 √2 倍（以前直接相加是兩倍快、四倍的力）
        expect(b.wy[i]).toBeCloseTo(Math.min(VENT_FLOW, Math.SQRT2 * a.wy[i]), 9)
        if (a.wy[i] > 0 && b.wy[i] < VENT_FLOW) n++
      }
    }
    expect(n).toBeGreaterThan(10)
    const big = bigOne(SUPER)
    const t = firstBurst(big)
    let fast = 0
    for (let s = 0; s < 3; s += 0.1) fast = Math.max(fast, ...hazardAt({ ...plan, vents: [], volcanoes: [big], zones: [] }, big.x, big.y + 6, 0, 0, t + s, a).wy)
    expect(fast).toBeGreaterThan(1.5 * VENT_FLOW)
    // 三個七十多公尺高的熱泉一起噴船尾的地方（以前停在這裡兩秒就被掀到 146°）：會斜，不會倒過來
    const w = new World(20, 0, planLevel(20))
    const p = { x: 0, y: 0 }
    w.autoPing = false
    w.level!.pointAt(940, p)
    w.teleport(p.x, p.y, w.level!.faceAt(940))
    let top = 0
    run(w, 60, () => (top = Math.max(top, Math.abs(w.tilt))))
    expect(top).toBeGreaterThan(0.3)
    expect(top).toBeLessThan(1.3)
    expect(w.wrecks).toBe(0)
  })

  it('冷的水裡螺旋槳結冰：越結越多、推力變小、開不快；全速前後切換震掉一些（3 秒一次）；離開冷水慢慢化掉', () => {
    const top = (w: World): number => {
      run(w, 20, () => {
        w.input.x = 1
        w.input.y = 1e-4
      })
      return w.sub.vx
    }
    const warm = top(sea({}))
    const w = sea({ cold: 1 })
    // 這裡只看螺旋槳的冰（很冷的水裡船殼也會結冰；冰封在 fault.test.ts 測）：不讓它凍住
    w.faults.rearm.fill(Infinity)
    const cold = top(w)
    expect(w.icing).toBeGreaterThan(0.8)
    expect(w.thrustK).toBeCloseTo((1 - ICE_LOSS * w.icing) * (1 - HULL_LOSS * w.hullIce), 6)
    expect(cold).toBeLessThan(0.75 * warm)
    // 有點冷的水只結一層薄冰
    const mild = sea({ cold: 0.3 })
    top(mild)
    expect(mild.icing).toBeGreaterThan(0.2)
    expect(mild.icing).toBeLessThan(0.45)
    // 震冰
    const swing = (): void => {
      run(w, 0.4, () => {
        w.input.x = 1
      })
      run(w, 0.5, () => {
        w.input.x = -1
      })
    }
    const before = w.icing
    swing()
    expect(before - w.icing).toBeGreaterThan(0.15)
    // 馬上再震一次：還不行
    const again = w.icing
    swing()
    expect(w.icing).toBeGreaterThan(again - 0.02)
    run(w, SHAKE_EVERY)
    const third = w.icing
    swing()
    expect(third - w.icing).toBeGreaterThan(0.1)
    // 離開冷水：慢慢化
    w.level!.plan.zones[0].cold = 0
    const melt0 = w.icing
    run(w, 10, () => {
      w.input.x = 1e-4
    })
    expect(melt0 - w.icing).toBeGreaterThan(0.3)
  })

  it('海流：放開會被水帶走；逆著海流開比較慢', () => {
    const drift = sea({ fx: 2.5 })
    run(drift, 12, () => {
      drift.input.x = 1e-4
      drift.input.y = 1e-4
    })
    expect(drift.sub.vx).toBeGreaterThan(2)
    expect(drift.sub.x - drift.level!.plan.start.x).toBeGreaterThan(15)
    const still = sea({})
    const against = sea({ fx: -3 })
    for (const w of [still, against]) {
      run(w, 15, () => {
        w.input.x = 1
        w.input.y = 1e-4
      })
    }
    expect(against.sub.vx).toBeLessThan(still.sub.vx - 2)
  })

  it('泥沙跟著潛水艇那裡的海流飄：World.drift 照海流累計（往右的海流往右飄，沒有海流不動）；畫面的泥沙整片移 drift 公尺', () => {
    const right = sea({ fx: 2.5, fog: 0.8 })
    const left = sea({ fx: -3, fog: 0.8 })
    const still = sea({ fog: 0.8 })
    for (const w of [right, left, still]) run(w, 4)
    expect(right.drift).toBeCloseTo(2.5 * 4, 1)
    expect(left.drift).toBeCloseTo(-3 * 4, 1)
    expect(still.drift).toBe(0)
    // drift = d、潛水艇在 d 的時候在 x + d 看到的，跟 drift = 0、潛水艇在 0 的時候在 x 看到的一樣（泥沙團、紋路一起移）
    const p = planLevel(1)
    const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog: 0.8, smoke: 0, ice: 0, top: 0, cold: 0, fx: 2.5, fy: 0, gust: 0, surge: 0, seed: 3 }
    const plan: LevelPlan = { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [zone], charges: [] }
    const c: EnvCell = { m: 0, v: 0, mat: 0, shaft: 0, a: 0 }
    const E0 = frameEnv(plan, 5, 0, 0, -100, 100, -60, 60, 1, 0, 0, new EnvFrame(), 0)
    const d = 7.3
    const E1 = frameEnv(plan, 5, d, 0, -100 + d, 100 + d, -60, 60, 1, d, 0, new EnvFrame(), d)
    const E2 = frameEnv(plan, 5, d, 0, -100 + d, 100 + d, -60, 60, 1, d, 0, new EnvFrame(), 0)
    let diff = 0
    let spread = 0
    for (let k = 0; k < 40; k++) {
      const x = -40 + k * 2.1
      const y = -12 + (k % 7) * 3.7
      const a = envCell(E0, x, y, 0.3, c).v
      diff = Math.max(diff, Math.abs(envCell(E1, x + d, y, 0.3, c).v - a))
      spread = Math.max(spread, Math.abs(envCell(E2, x + d, y, 0.3, c).v - a))
    }
    expect(diff).toBeLessThan(1e-9)
    // 潛水艇一樣在 d、但泥沙沒有跟著移（drift = 0）的話就不一樣：相等是因為泥沙跟著海流移了
    expect(spread).toBeGreaterThan(0.01)
  })

  it('濁流：一大團泥沙沿著通道沖過來，前緣的水流很急、推不動', () => {
    const H = newHaz()
    const s: SurgeNow = { x: 0, w: 20, a: 0, dir: 1 }
    let found = 0
    for (let seed = 1; seed <= 10; seed++) {
      const p = planLevel(seed)
      for (const z of p.zones) {
        if (z.surge <= 0) continue
        // 前緣（很濃的那一團）在水域中間的時候
        let t = 0
        while (t < 300 && (surgeNow(z, t, s).a < 0.6 || s.x < z.x0 + 20 || s.x > z.x1 - 20)) t += 0.1
        if (t >= 300) continue
        hazardAt(p, s.x, (z.y0 + z.y1) / 2 - BODY_MID, 0, 0, t, H)
        expect(Math.abs(H.ux), `種子 ${seed}`).toBeGreaterThan(3)
        expect(H.drag, `種子 ${seed}`).toBeGreaterThan(0.2)
        found++
      }
    }
    expect(found).toBeGreaterThan(3)
  })

  it('混濁的水：離潛水艇越遠越看不到（很濁的地方 30 公尺外暗掉一大半，但不會整片黑掉：MURK），清的水看得很遠', () => {
    const p = planLevel(1)
    const E = new EnvFrame()
    const c: EnvCell = { m: 0, v: 0, mat: 0, shaft: 0, a: 0 }
    const murk = (fog: number, d: number): number => {
      const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog, smoke: 0, ice: 0, top: 0, cold: fog > 0 ? 0 : 0.001, fx: 0, fy: 0, gust: 0, surge: 0, seed: 3 }
      const plan: LevelPlan = { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [zone], charges: [] }
      frameEnv(plan, 5, 0, 0, -100, 100, -60, 60, 1, 0, 0, E)
      let sum = 0
      for (let k = 0; k < 64; k++) {
        const a = (k / 64) * Math.PI * 2
        sum += envCell(E, d * Math.cos(a), d * Math.sin(a), 1, c).m
      }
      return sum / 64
    }
    expect(murk(1, 3)).toBeLessThan(0.3)
    expect(murk(1, 30)).toBeGreaterThan(0.55)
    expect(murk(1, 30)).toBeGreaterThan(murk(1, 3) + 0.4)
    // 濁水只是難開：再濁也看得到一點
    expect(murk(1.3, 30)).toBeGreaterThan(murk(1, 30))
    expect(murk(1.3, 30)).toBeLessThan(0.9)
    expect(murk(0.45, 30)).toBeLessThan(murk(1.3, 30))
    expect(murk(0, 30)).toBeLessThan(0.1)
  })

  it('濁水開燈的反光：泥沙被照亮，船的四周一團白茫茫，聲納看到的東西也被蓋掉（開燈反而看不遠）；關燈、清的水不會', () => {
    const p = planLevel(1)
    const E = new EnvFrame()
    const c: EnvCell = { m: 0, v: 0, mat: 0, shaft: 0, a: 0 }
    /** 離潛水艇 d 公尺那一圈平均：霧自己多亮（v）、聲納看到的被擋多少（a） */
    const ring = (fog: number, glare: number, d: number): { v: number; a: number } => {
      const zone: Zone = { x0: -1e4, x1: 1e4, y0: -1e3, y1: 1e3, fog, smoke: 0, ice: 0, top: 0, cold: fog > 0 ? 0 : 0.001, fx: 0, fy: 0, gust: 0, surge: 0, seed: 3 }
      const plan: LevelPlan = { ...p, vents: [], volcanoes: [], floes: [], veils: [], zones: [zone], charges: [] }
      frameEnv(plan, 5, 0, 0, -100, 100, -60, 60, 1, 0, 0, E)
      E.glare = glare
      let v = 0
      let a = 0
      for (let k = 0; k < 64; k++) {
        const q = (k / 64) * Math.PI * 2
        envCell(E, d * Math.cos(q), d * Math.sin(q), 1, c)
        v += c.v
        a += c.a
      }
      return { v: v / 64, a: a / 64 }
    }
    const off = ring(1, 0, 12)
    const on = ring(1, 1, 12)
    expect(on.v).toBeGreaterThan(off.v + 0.04)
    // 聲納：平常霧只擋三成多（聲波穿得過去），開燈的時候泥沙那一份被反光蓋掉，二十幾公尺外大部分看不到
    expect(off.a).toBeLessThan(0.35)
    expect(on.a).toBeGreaterThan(Math.max(off.a + 0.2, 2 * off.a))
    expect(ring(1, 1, 24).a).toBeGreaterThan(0.6)
    expect(on.a).toBeLessThanOrEqual(0.95)
    // 船身旁邊（1 公尺以內）不亮：看得到船；很遠的地方淡掉
    expect(ring(1, 1, 0.5).v - ring(1, 0, 0.5).v).toBeLessThan(0.02)
    expect(ring(1, 1, 90).v - ring(1, 0, 90).v).toBeLessThan(0.5 * (on.v - off.v))
    // 清的水開燈不會反光
    const c0 = ring(0, 0, 12)
    const c1 = ring(0, 1, 12)
    expect(c1.v).toBeCloseTo(c0.v, 6)
    expect(c1.a).toBeCloseTo(c0.a, 6)
  })
})
