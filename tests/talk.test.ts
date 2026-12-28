/**
 * 跟異文用燈對話（core/talk.ts，?talk 的試玩）：三句話的長短、念力把船拉住、牠說話閃得不會太快、
 * 對頻（方向鍵調波、疊準才解開、手感不好也解得開、亂按過不了）、用探照燈回話、一直都有路可以往下走；牠的樣子畫進 Field。
 * 提示、聲音在瀏覽器裡（ui/talk-scene.ts），這裡測不到
 */
import { describe, expect, it } from 'vitest'
import { LH, letterOf, LW } from '../src/core/beast'
import type { Field } from '../src/core/field'
import { MAT } from '../src/core/grid'
import { Renderer } from '../src/core/render'
import { codeOf, DIT, LINES, LOCK_T, LONG, Talk, TALK, TalkShow } from '../src/core/talk'
import { World } from '../src/core/world'

const DT = 1 / 60
/** 跟 ?talk 同一個地方（ui/sonar-scene.ts 的 TALK_X）：峽谷最寬的一段 */
const AT = 738
type Hand = (T: Talk, w: World, t: number) => void

/** 開一場；run 走到條件成立（回傳走了幾秒，超過 max 秒算沒走到） */
function open(): { w: World; T: Talk; run: (until: () => boolean, max: number, hand?: Hand) => number } {
  const w = new World(1, AT)
  const T = new Talk(w)
  const run = (until: () => boolean, max: number, hand?: Hand): number => {
    const t0 = w.t
    while (!until()) {
      if (w.t - t0 > max) return Infinity
      hand?.(T, w, w.t)
      // 順序跟 ui/sonar-scene.ts 的 frame() 一樣
      T.drive(w)
      w.step(DT)
      T.step(w, DT)
    }
    return w.t - t0
  }
  return { w, T, run }
}
const at = (T: Talk, phase: number, line = 0) => (): boolean => T.phase === phase && T.line === line
/** 直接擺到第幾句的解碼 */
function decode(line: number): ReturnType<typeof open> {
  const g = open()
  expect(g.run(at(g.T, TALK.SAY), 15)).toBeLessThan(10)
  for (let k = 0; k < line; k++) g.T.skip(g.w.t)
  expect(g.run(at(g.T, TALK.DECODE, line), 10)).toBeLessThan(8)
  return g
}
const off = (T: Talk, w: World): number => Math.hypot(w.sub.x - T.ax, w.sub.y - T.ay)

/** 打燈的手：照這一句打 */
function lamp(): (T: Talk, t: number) => void {
  let down = -1
  let up = 0
  return (T, t) => {
    if (T.held) {
      if (t - down < (T.blinks[T.sent]?.long ? LONG + 0.09 : 0.12)) return
      T.lamp(false, t)
      up = t
    } else if (t - up > 0.22) {
      T.lamp(true, t)
      down = t
    }
  }
}
/** 調波的手：看到的是 lag 秒以前的樣子，一按至少 press 秒，按完停 rest 秒再看一次；差不多疊上了就不按 */
function tuner(lag: number, press: number, rest: number): Hand {
  const L = lamp()
  const seen: [number, number, number][] = []
  let end = 0
  let next = 0
  let sx = 0
  let sy = 0
  return (T, w, t) => {
    w.input.x = w.input.y = 0
    if (T.phase !== TALK.DECODE) {
      seen.length = end = next = 0
      if (T.phase === TALK.REPLY) L(T, t)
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

describe('跟異文對話：句子', () => {
  it('三句 2、3、3 個字，有短有長、越後面閃越多下；每次打開都一樣，再來一輪換別的', () => {
    const { w, T } = open()
    const same = open().T
    const all: string[] = []
    for (let round = 0; round < 12; round++) {
      let n = 0
      for (const [words, lo, hi] of LINES) {
        const code = T.blinks.map((b) => (b.long ? '-' : '.')).join('')
        expect(T.runes.length).toBe(words)
        // 閃法就是字上面的小東西：玩久了看得懂
        expect(T.runes.map(codeOf).join('')).toBe(code)
        expect(code.length).toBeGreaterThanOrEqual(Math.max(lo, n))
        expect(code.length).toBeLessThanOrEqual(hi)
        expect(code).toMatch(/\..*-|-.*\./)
        // 一句裡的字都不一樣，相鄰的兩個閃法也不一樣
        expect(new Set(T.runes).size).toBe(words)
        for (let i = 1; i < words; i++) expect(codeOf(T.runes[i])).not.toBe(codeOf(T.runes[i - 1]))
        expect(same.runes).toEqual(T.runes)
        n = code.length
        // 跟上一輪的同一句不一樣（隔很多輪可能碰巧一樣：第一句只有兩個字）
        expect(T.runes.join()).not.toBe(all[all.length - LINES.length])
        all.push(T.runes.join())
        // 還沒開始說的時候不能跳
        if (T.phase === TALK.PULL) T.phase = same.phase = TALK.SAY
        T.skip(w.t)
        same.skip(w.t)
      }
    }
    expect(LINES.map(([n]) => n)).toEqual([2, 3, 3])
  })

  it('牠說話：一下嗡一聲，長的是短的三倍；一秒閃不到三次（牠很大一隻，閃更快對光敏感的人會不舒服）', () => {
    const { w, T, run } = open()
    run(at(T, TALK.SAY), 15)
    for (let line = 0; line < 3; line++) {
      const hums = T.hums
      const rise: number[] = []
      const len: number[] = []
      let was = 0
      run(() => T.phase !== TALK.SAY, 10, (_T, _w, t) => {
        const g = T.glow(t)
        if (g >= 0.6 && was < 0.6) rise.push(t)
        if (g < 0.6 && was >= 0.6) len.push(t - rise[rise.length - 1])
        was = g
      })
      expect(T.hums - hums).toBe(T.blinks.length)
      expect(len.length).toBe(T.blinks.length)
      len.forEach((s, k) => expect(s).toBeCloseTo(T.blinks[k].long ? 3 * DIT : DIT, 1))
      for (let k = 1; k < rise.length; k++) expect(rise[k] - rise[k - 1]).toBeGreaterThan(1 / 3)
      T.skip(w.t)
    }
    // 牠四周壞掉的畫面也一樣
    expect(new TalkShow()['body'].churn).toBeLessThan(3)
  })
})

describe('跟異文對話：念力', () => {
  it('油門往後推到底一樣被拉到牠面前；說話的時候推得動幾公尺、走不掉，放開很久自動駕駛也不會把船開走', () => {
    const { w, T, run } = open()
    const back: Hand = (_T, v) => { v.input.x = -1 }
    expect(run(at(T, TALK.SAY), 20, back)).toBeLessThan(10)
    let far = 0
    run(() => T.phase !== TALK.SAY, 10, (_T, v) => {
      back(_T, v, 0)
      far = Math.max(far, off(T, v))
    })
    expect(far).toBeGreaterThan(1)
    expect(far).toBeLessThan(6)
    // 平常放開 8 秒就換自動駕駛
    run(() => false, 25, (_T, v) => { v.input.x = 0 })
    expect(off(T, w)).toBeLessThan(6)
    expect(Math.abs(w.sub.vx)).toBeLessThan(6)
    // 燈是牠的：說話的時候關著，按住才亮
    expect(w.sub.light).toBe(false)
  })
})

describe('跟異文對話：對頻', () => {
  it('方向鍵拿來調波，不推船；解開的那一刻手還按著也不推，放開再按才是開船', () => {
    const { w, T, run } = decode(0)
    run(() => false, 1)
    const x = w.sub.x
    const f = T.mine.f
    run(() => false, 0.4, (_T, v) => { v.input.x = 1 })
    // → 壓窄：波變多
    expect(T.mine.f).toBeGreaterThan(f + 0.3)
    expect(Math.abs(w.sub.x - x)).toBeLessThan(0.3)
    // 按了什麼還是記在 World 上（提示要看）
    expect(w.input.x).toBe(1)
    T.mine.f = T.its.f
    T.press(w.t)
    expect(T.phase).toBe(TALK.REPLY)
    const push: Hand = (_T, v) => { v.input.x = 1 }
    run(() => false, 1, push)
    expect(Math.abs(w.sub.x - x)).toBeLessThan(0.3)
    run(() => false, 0.1, (_T, v) => { v.input.x = 0 })
    run(() => false, 1, push)
    expect(w.sub.x - x).toBeGreaterThan(0.5)
  })

  it('疊準要停得住：掃過去不算；夠近的時候手放開自己吸過去，差太多不會', () => {
    const { w, T, run } = decode(0)
    // 從一頭按到另一頭：中間一定經過
    T.mine.f = T.its.f - 1.8
    let near = 0
    run(() => T.mine.f > T.its.f + 1, 5, (_T, v) => {
      v.input.x = 1
      if (T.near) near++
    })
    expect(near).toBeGreaterThan(0)
    expect(T.phase).toBe(TALK.DECODE)
    const still: Hand = (_T, v) => { v.input.x = v.input.y = 0 }
    // 差太多：放著不會自己好
    T.mine.f = T.its.f + 0.7
    run(() => false, 2, still)
    expect(T.mine.f - T.its.f).toBeCloseTo(0.7, 5)
    expect(T.phase).toBe(TALK.DECODE)
    // 夠近：吸過去，停滿就整句解開
    T.mine.f = T.its.f + 0.35
    const s = run(() => T.phase === TALK.REPLY, 3, still)
    expect(s).toBeGreaterThan(LOCK_T)
    expect(s).toBeLessThan(1.2)
    expect(T.solved).toBe(true)
    expect(w.sub.light).toBe(false)
  })

  it('越接近越清楚；第二句牠的波會飄、放著不管跟不上，第三句寬窄、高低都要對', () => {
    const a = decode(0)
    let was = -1
    for (const d of [2, 1.2, 0.8, 0.4, 0]) {
      a.T.mine.f = a.T.its.f + d
      expect(a.T.clear).toBeGreaterThanOrEqual(was)
      was = a.T.clear
    }
    expect(was).toBe(1)
    const b = decode(1)
    let lo = Infinity
    let hi = -Infinity
    b.run(() => false, 11, (T, w) => {
      w.input.x = 0
      lo = Math.min(lo, T.its.f)
      hi = Math.max(hi, T.its.f)
    })
    expect(hi - lo).toBeGreaterThan(1)
    const c = decode(2)
    // 只對寬窄：不算
    c.T.mine.f = c.T.its.f
    c.run(() => false, 2, (_T, w) => { w.input.x = w.input.y = 0 })
    expect(c.T.phase).toBe(TALK.DECODE)
    // ↑ 變高、↓ 變低
    const h = c.T.mine.a
    c.run(() => false, 0.3, (T, w) => { w.input.y = Math.sign(T.its.a - T.mine.a) })
    expect(Math.abs(c.T.its.a - c.T.mine.a)).toBeLessThan(Math.abs(c.T.its.a - h))
  })

  it('一點一點慢慢按的人、手感不好的人（反應慢、一按就按太久）都解得開，不會一句卡很久', () => {
    for (const hand of [tuner(0.2, 0.05, 0.2), tuner(0.45, 0.25, 0.45)]) {
      const { T, run } = open()
      let worst = 0
      expect(run(() => T.phase === TALK.END, 90, (_T, w, t) => {
        hand(_T, w, t)
        worst = Math.max(worst, T.lineT)
      })).toBeLessThan(60)
      expect(T.wrongs).toBe(0)
      expect(worst).toBeLessThan(6)
    }
  })

  it('不能亂按混過去：不動、一直按一邊、左右亂掃、狂按空白鍵', () => {
    const hands: Hand[] = [
      (_T, w) => { w.input.x = 0 },
      (_T, w) => { w.input.x = 1 },
      (_T, w, t) => { w.input.x = Math.floor(t / 0.7) % 2 ? 1 : -1 },
      (T, _w, t) => { if (Math.floor(t * 8) !== Math.floor((t - DT) * 8)) T.press(t) },
    ]
    for (const hand of hands) {
      const { T, run } = decode(0)
      expect(run(() => T.phase === TALK.REPLY, 20, hand)).toBe(Infinity)
    }
  })
})

describe('跟異文對話：用燈回話', () => {
  /** 按 s 秒 */
  const press = (g: ReturnType<typeof open>, s: number): void => {
    g.T.lamp(true, g.w.t)
    g.run(() => !g.T.held, s, (_T, w) => { w.input.x = 0 })
    g.T.lamp(false, g.w.t)
    g.run(() => false, 0.15)
  }

  it('短按是短、按久一點是長；打錯只重來這一句，該短的按太久馬上算錯', () => {
    const g = decode(0)
    const { w, T } = g
    T.mine.f = T.its.f
    T.press(w.t)
    const [a, b] = T.blinks.map((k) => k.long)
    const runes = [...T.runes]
    press(g, a ? 0.4 : 0.1)
    expect(T.sent).toBe(1)
    // 第二下故意打錯
    press(g, b ? 0.1 : 0.4)
    expect(T.sent).toBe(0)
    expect(T.wrongs).toBe(1)
    expect(T.runes).toEqual(runes)
    expect(T.solved).toBe(true)
    // 該短的按著不放：不用等放開
    if (a) press(g, 0.4)
    T.lamp(true, w.t)
    g.run(() => T.wrongs > 1, 1)
    expect(T.wrongs).toBe(2)
    expect(w.sub.light).toBe(true)
    T.lamp(false, w.t)
    for (const k of [a, b]) press(g, k ? 0.4 : 0.1)
    expect(T.nods).toBe(1)
    expect(g.run(at(T, TALK.SAY, 1), 3)).toBeLessThan(2)
  })

  it('看得懂的人不用解碼：牠說完直接用燈回；牠還在說的時候按的不算', () => {
    const { T, run } = open()
    run(at(T, TALK.SAY), 15)
    const L = lamp()
    let early = 0
    expect(run(() => T.phase === TALK.END, 60, (_T, w, t) => {
      w.input.x = 0
      if (T.phase === TALK.SAY) early = Math.max(early, T.sent)
      L(T, t)
    })).toBeLessThan(40)
    expect(early).toBe(0)
    expect(T.wrongs).toBe(0)
    expect(T.decodeT).toBeGreaterThan(0)
  })

  it('打開選單、切到別的視窗：燈放掉，不算打錯', () => {
    const { w, T, run } = decode(0)
    T.lamp(true, w.t)
    run(() => false, 0.1)
    expect(w.sub.light).toBe(true)
    T.drop()
    run(() => false, 0.2)
    expect(w.sub.light).toBe(false)
    // 按著的時候換了一句：放開的那一下不算進新的
    T.lamp(true, w.t)
    T.skip(w.t)
    T.lamp(false, w.t)
    expect(T.wrongs).toBe(0)
    expect(T.sent).toBe(0)
  })

  it('一直沒有動靜：晃一下船再說一次，解開的留著；說完三句按空白鍵再來一輪', () => {
    const g = decode(0)
    const { w, T, run } = g
    const grabs = T.grabs
    expect(run(() => T.phase === TALK.SAY, 20)).toBeLessThan(13)
    expect(T.grabs).toBe(grabs + 1)
    let far = 0
    run(() => T.phase === TALK.DECODE, 10, () => { far = Math.max(far, off(T, w)) })
    expect(far).toBeGreaterThan(1.5)
    T.mine.f = T.its.f
    T.press(w.t)
    run(() => T.phase === TALK.SAY, 20)
    // 已經解開了：說完直接等你回話
    expect(run(() => T.phase !== TALK.SAY, 10)).toBeLessThan(6)
    expect(T.phase).toBe(TALK.REPLY)
    const L = lamp()
    const hand = tuner(0.2, 0.05, 0.2)
    run(() => T.phase === TALK.END, 60, (_T, v, t) => (T.phase === TALK.REPLY ? L(T, t) : hand(T, v, t)))
    expect(T.phase).toBe(TALK.END)
    run(() => false, 1)
    T.press(w.t)
    expect([T.phase, T.round, T.line, T.wrongs]).toEqual([TALK.SAY, 1, 0, 0])
  })
})

describe('異文的樣子', () => {
  it('四十個字都不一樣、都畫得出來', () => {
    const seen = new Set<string>()
    for (let n = 10; n < 50; n++) {
      const m = letterOf(n)
      expect(m.length).toBe(LW * LH)
      const ink = m.reduce((s, v) => s + (v === 2 ? 1 : 0), 0)
      expect(ink).toBeGreaterThan(0.03 * m.length)
      expect(ink).toBeLessThan(0.6 * m.length)
      seen.add(m.join(''))
    }
    expect(seen.size).toBe(40)
  })

  it('畫進 Field：說到的字浮在身體中間（粉紅色），身體跟著說話一亮一暗', () => {
    const { w, T, run } = open()
    run(at(T, TALK.SAY), 15)
    const show = new TalkShow()
    show.talk = T
    const r = new Renderer()
    r.show = show
    const draw = (t: number): Field => {
      run(() => w.t >= t, 5)
      r.render(w, 170, 48, 1)
      return r.render(w, 170, 48, 1)
    }
    const sum = (f: Field, m: number): number => f.sm.reduce((s, v, k) => s + (v === m ? f.sv[k] : 0), 0)
    const t0 = T.since
    const [b0, b1] = T.blinks
    // 兩下中間是暗的
    const lit = draw(t0 + (b0.on + b0.off) / 2)
    const pink = sum(lit, MAT.BEACON)
    const body = sum(lit, MAT.ZAP)
    const dark = draw(t0 + b1.on - 0.02)
    expect(body).toBeGreaterThan(2 * sum(dark, MAT.ZAP))
    // 沒有浮出字的時候只剩身體的頂點是這個顏色
    T.phase = TALK.END
    expect(pink).toBeGreaterThan(1.3 * sum(draw(w.t), MAT.BEACON))
    // 沒有對話就什麼都不畫
    show.talk = null
    expect(sum(draw(w.t), MAT.ZAP)).toBe(0)
  })
})
