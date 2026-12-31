/**
 * 夢沒有醒（core/level/curse.ts、curseskin.ts）：解夢沒解開的第二種收場。使用者定案的規則：
 *   一下是燒著的假地形、一下是真的；假的一眼就看得出來，撞不到
 *   還在井裡的時候輕輕的（火只竄到畫面邊上、不倒數：井裡很安全，整片都燒也沒有影響），出了井才是整片的，再 CURSE_T 秒才醒
 *   不要太煩：真的那一段越來越久，每次看不到的時間都很短，不會一直閃
 */
import { describe, expect, it } from 'vitest'
import { MAT } from '../../src/core/grid'
import { Curse, CURSE_T } from '../../src/core/level/curse'
import { FIRE_HUE } from '../../src/core/level/dreamskin'
import { RouteBot } from '../../src/core/level/level'
import { LORD } from '../../src/core/level/lord'
import { Renderer } from '../../src/core/render'
import type { World } from '../../src/core/world'
import { meet } from './lord-util'
import { run, until } from './util'

const DT = 1 / 60

/** 只跑詛咒的時間表：船一直往右開，井主站在旁邊 */
function begin(seed: number): { C: Curse; go(sec: number, inside: boolean, each?: () => void): void } {
  const w = { t: 50, sub: { x: 0, y: 0, vx: 9, vy: 0, k: 1 } } as unknown as World
  const C = new Curse(seed)
  C.start(w, 44, 0)
  return {
    C,
    go(sec, inside, each) {
      for (let k = 0; k < sec / DT && C.on; k++) {
        w.t += DT
        w.sub.x += w.sub.vx * DT
        C.step(w, DT, inside)
        each?.()
      }
    },
  }
}

describe('夢沒有醒：什麼時候假、什麼時候真', () => {
  it('還在井裡：只有剛闔上的那一次整片都燒，之後火只竄到畫面邊上，小聲納、岩壁都還是真的；不倒數，待再久都一樣', () => {
    for (const seed of [1, 2, 3]) {
      const { C, go } = begin(seed)
      expect([C.cover, C.lying]).toEqual([1, true])
      go(4, true)
      let top = 0
      let lies = 0
      go(150, true, () => {
        top = Math.max(top, C.cover)
        if (C.lying) lies++
      })
      expect(top).toBeGreaterThan(0.2)
      expect(top).toBeLessThan(0.4)
      expect([lies, C.on, C.left, C.out]).toEqual([0, true, 1, 0])
    }
  })

  it('一出井火馬上整片撲過來，從這時候開始倒數；鑽回井裡就退到邊上、停止倒數；時間到了自己醒', () => {
    const { C, go } = begin(5)
    go(20, true)
    go(DT, false)
    expect([C.fake, C.lying]).toEqual([true, true])
    go(1, false)
    expect(C.cover).toBe(1)
    go(12, false)
    const { left, out } = C
    expect(out).toBeGreaterThan(12.9)
    expect(left).toBeCloseTo(1 - out / CURSE_T, 5)
    go(3, true)
    let top = 0
    go(40, true, () => void (top = Math.max(top, C.cover)))
    expect(top).toBeLessThan(0.4)
    expect(C.out).toBe(out)
    // 剩下的時間一次走完；最後一段火燒完才算醒（一秒以內）
    let sec = 0
    go(60, false, () => void (sec += DT))
    expect([C.on, C.left]).toEqual([false, 0])
    expect(sec).toBeGreaterThan(CURSE_T - out - 0.1)
    expect(sec).toBeLessThan(CURSE_T - out + 1)
  })

  it('不會太煩：假的、真的大約各半，每次最多三秒多看不到真的，每一段都超過一秒（不會閃）；真的那一段越來越久', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { C, go } = begin(seed)
      const seg: { fake: boolean; sec: number }[] = []
      let [dark, blind, worst, all] = [0, 0, 0, 0]
      go(60, false, () => {
        const last = seg[seg.length - 1]
        if (last?.fake === C.fake) last.sec += DT
        else seg.push({ fake: C.fake, sec: DT })
        all += DT
        // 蓋住一大半就當成看不到
        blind = C.cover > 0.6 ? blind + DT : 0
        if (blind > 0) dark += DT
        worst = Math.max(worst, blind)
      })
      expect(dark / all, `種子 ${seed}`).toBeGreaterThan(0.35)
      expect(dark / all, `種子 ${seed}`).toBeLessThan(0.6)
      expect(worst, `種子 ${seed}`).toBeLessThan(3.6)
      // 時間到了就醒：最後那一段假的會被切斷，不算
      expect(Math.min(...seg.slice(0, -2).map((s) => s.sec)), `種子 ${seed}`).toBeGreaterThan(1)
      const real = seg.filter((s) => !s.fake).map((s) => s.sec)
      expect(real[real.length - 2], `種子 ${seed}`).toBeGreaterThan(real[0])
    }
  })
})

describe('夢沒有醒：真的關卡裡', () => {
  it('從井底附近開出去：船沒壞、方向鍵和聲納照用，井主帶著項鍊走了，夢一路跟到出井以後才醒；san 就是還剩多久', () => {
    const { w, L } = meet(2, 13)
    const { curse: C } = L
    expect(until(w, 8, () => C.on)).toBe(true)
    expect([w.held, w.wrecked, w.dent]).toEqual([false, false, 0])
    expect(w.ping()).toBe(true)
    const bot = new RouteBot(w.level!)
    bot.s = w.level!.lordAt(13)
    const drive = (): void => bot.drive(w, 1 / 30)
    expect(until(w, 60, () => !C.mild, drive)).toBe(true)
    expect(C.out).toBeLessThan(0.1)
    const t0 = w.t
    // 醒之前開過去的都是假的岩壁：撞不到，路線上一樣開得過去
    expect(until(w, CURSE_T + 5, () => !C.on, () => {
      drive()
      if (C.on) expect(L.san).toBeCloseTo(C.left, 1)
    })).toBe(true)
    expect(w.t - t0).toBeGreaterThan(CURSE_T - 0.5)
    expect([w.wrecks + w.mauls, L.state]).toEqual([0, LORD.DONE])
    run(w, 3)
    expect(L.san).toBeLessThan(0.05)
  })

  it('畫進 Field：假的那幾秒整片都在燒，真的那幾秒什麼都不留；井裡只有邊上有火，船的四周是空的', () => {
    const { w, L } = meet(2, 13)
    const { curse: C } = L
    const r = new Renderer()
    // 白的不算：跟海雪同一種材質
    const FIRE = new Set<number>(FIRE_HUE.map(([, m]) => m).filter((m) => m !== MAT.SNOW_LIT))
    /** 火佔整個畫面、佔船的四周幾成 */
    const fire = (): [number, number] => {
      const f = r.render(w, 160, 48, 1)
      let [all, near, n] = [0, 0, 0]
      for (let k = 0; k < f.sm.length; k++) {
        expect(Number.isFinite(f.sv[k])).toBe(true)
        const hot = FIRE.has(f.sm[k])
        const i = (k % f.SW) / f.SW - 0.5
        const j = Math.floor(k / f.SW) / (f.sm.length / f.SW) - 0.5
        if (hot) all++
        if (Math.abs(i) > 0.17 || Math.abs(j) > 0.2) continue
        n++
        if (hot) near++
      }
      return [all / f.sm.length, near / n]
    }
    expect(until(w, 8, () => C.on)).toBe(true)
    run(w, 1.2)
    expect(C.cover).toBe(1)
    expect(fire()[0]).toBeGreaterThan(0.1)
    expect(until(w, 5, () => C.cover === 0)).toBe(true)
    const calm = fire()[0]
    expect(calm).toBeLessThan(0.01)
    expect(until(w, 12, () => C.fake && C.cover > 0.34)).toBe(true)
    const [all, near] = fire()
    expect(all).toBeGreaterThan(calm + 0.01)
    expect(near).toBeLessThan(0.02)
  })
})
