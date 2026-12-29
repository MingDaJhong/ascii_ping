/**
 * 跟異文用燈對話（core/talk.ts）：三句話的長短、念力把船拉住、牠說話閃得不會太快、
 * 對頻（方向鍵調波、疊準才解開、手感不好也解得開、亂按過不了）、用探照燈回話、一直都有路可以往下走；牠的樣子畫進 Field。
 * 這裡用 ?talk 的練習場（Solo：只有對話）；關卡裡的異文在 level/yiwen.test.ts。提示、聲音在瀏覽器裡（ui/talk-scene.ts），這裡測不到
 */
import { describe, expect, it } from 'vitest'
import type { Field } from '../src/core/field'
import { MAT } from '../src/core/grid'
import { CHURN, LH, letterOf, LW, packRune, RUNE0, RUNE_N, RUNE_TEX } from '../src/core/level/yiwenskin'
import { Renderer } from '../src/core/render'
import { codeOf, DIT, LINES, linesOf, LOCK_T, Solo, type Talk, TALK } from '../src/core/talk'
import { World } from '../src/core/world'
import { type Hand, lamp, tuner } from './level/yiwen-hand'

const DT = 1 / 60
/** 跟 ?talk 同一個地方（ui/sonar-scene.ts 的 TALK_X）：峽谷最寬的一段 */
const AT = 738

/** 開一場；run 走到條件成立（回傳走了幾秒，超過 max 秒算沒走到） */
function open(): { w: World; S: Solo; T: Talk; run: (until: () => boolean, max: number, hand?: Hand) => number } {
  const w = new World(1, AT)
  const S = new Solo(w)
  w.alien = S
  const run = (until: () => boolean, max: number, hand?: Hand): number => {
    const t0 = w.t
    while (!until()) {
      if (w.t - t0 > max) return Infinity
      hand?.(S.talk, w, w.t)
      w.step(DT)
    }
    return w.t - t0
  }
  return { w, S, T: S.talk, run }
}
const at = (T: Talk, phase: number, line = 0) => (): boolean => T.phase === phase && T.line === line
/** 直接擺到第幾句的解碼 */
function decode(line: number): ReturnType<typeof open> {
  const g = open()
  expect(g.run(at(g.T, TALK.SAY), 15)).toBeLessThan(10)
  for (let k = 0; k < line; k++) g.S.skip(g.w.t)
  expect(g.run(at(g.T, TALK.DECODE, line), 10)).toBeLessThan(8)
  return g
}
/** 船離停的地方多遠 */
const off = (S: Solo, w: World): number => Math.hypot(w.sub.x - S.grab.stand.ax, w.sub.y - S.grab.stand.ay)

describe('跟異文對話：句子', () => {
  it('三句 2、3、3 個字，有短有長、越後面閃越多下；同一個種子每次一樣，不同的關不一樣', () => {
    const all = new Set<string>()
    for (let seed = 1; seed <= 200; seed++) {
      const L = linesOf(seed)
      expect(linesOf(seed)).toEqual(L)
      let n = 0
      LINES.forEach(([words, lo, hi], line) => {
        const { runes, blinks } = L[line]
        const code = blinks.map((b) => (b.long ? '-' : '.')).join('')
        expect(runes.length).toBe(words)
        // 閃法就是字上面的小東西：玩久了看得懂
        expect(runes.map(codeOf).join('')).toBe(code)
        expect(code.length).toBeGreaterThanOrEqual(Math.max(lo, n))
        expect(code.length).toBeLessThanOrEqual(hi)
        expect(code).toMatch(/\..*-|-.*\./)
        // 一句裡的字都不一樣，相鄰的兩個閃法也不一樣
        expect(new Set(runes).size).toBe(words)
        for (let i = 1; i < words; i++) expect(codeOf(runes[i])).not.toBe(codeOf(runes[i - 1]))
        for (const r of runes) expect(r >= RUNE0 && r < RUNE0 + RUNE_N).toBe(true)
        n = code.length
      })
      // 每一句最後一個字是一件遺物：三件要認得出來
      expect(new Set(L.map((l) => l.runes[l.runes.length - 1])).size).toBe(3)
      all.add(L.map((l) => l.runes.join()).join(' '))
    }
    expect(LINES.map(([n]) => n)).toEqual([2, 3, 3])
    expect(all.size).toBeGreaterThan(195)
  })

  it('牠說話：一下嗡一聲，長的是短的三倍；一秒閃不到三次（牠很大一隻，閃更快對光敏感的人會不舒服）', () => {
    const { w, S, T, run } = open()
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
      S.skip(w.t)
    }
    // 牠四周壞掉的畫面也一樣
    expect(CHURN).toBeLessThan(3)
  })
})

describe('跟異文對話：念力', () => {
  it('油門往後推到底一樣被拉到牠面前；說話的時候推得動幾公尺、走不掉，放開很久自動駕駛也不會把船開走', () => {
    const { w, S, T, run } = open()
    const back: Hand = (_T, v) => { v.input.x = -1 }
    expect(run(at(T, TALK.SAY), 20, back)).toBeLessThan(10)
    let far = 0
    run(() => T.phase !== TALK.SAY, 10, (_T, v) => {
      back(_T, v, 0)
      far = Math.max(far, off(S, v))
    })
    expect(far).toBeGreaterThan(1)
    expect(far).toBeLessThan(6)
    // 平常放開 8 秒就換自動駕駛
    run(() => false, 25, (_T, v) => { v.input.x = 0 })
    expect(off(S, w)).toBeLessThan(6)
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
    const { w, S, T, run } = decode(0)
    T.lamp(true, w.t)
    run(() => false, 0.1)
    expect(w.sub.light).toBe(true)
    T.drop()
    run(() => false, 0.2)
    expect(w.sub.light).toBe(false)
    // 按著的時候換了一句：放開的那一下不算進新的
    T.lamp(true, w.t)
    S.skip(w.t)
    T.lamp(false, w.t)
    expect(T.wrongs).toBe(0)
    expect(T.sent).toBe(0)
  })

  it('一直沒有動靜：晃一下船再說一次，解開的留著；說完三句按空白鍵再來一輪，換三句', () => {
    const g = decode(0)
    const { w, S, T, run } = g
    const { grabs } = S.grab
    expect(run(() => T.phase === TALK.SAY, 20)).toBeLessThan(13)
    expect(S.grab.grabs).toBe(grabs + 1)
    let far = 0
    run(() => T.phase === TALK.DECODE, 10, () => { far = Math.max(far, off(S, w)) })
    expect(far).toBeGreaterThan(1.5)
    expect(T.bored).toBe(false)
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
    S.press(w.t)
    expect(S.talk).not.toBe(T)
    expect([S.talk.phase, S.round, S.talk.line, S.talk.wrongs]).toEqual([TALK.SAY, 1, 0, 0])
    expect(S.talk.runes).not.toEqual(T.lines[0].runes)
  })

  it('不會卡死：同一句打錯六次牠就當你說對了；人走開了，晃三次船以後牠就膩了（關卡裡會放手）', () => {
    const g = decode(0)
    const { w, T, run } = g
    T.mine.f = T.its.f
    T.press(w.t)
    const bad = !T.blinks[0].long
    for (let k = 0; k < 6; k++) {
      expect(T.phase, `錯 ${k} 次`).toBe(TALK.REPLY)
      press(g, bad ? 0.4 : 0.1)
    }
    expect([T.wrongs, T.nods]).toEqual([6, 1])
    expect(run(at(T, TALK.DECODE, 1), 12)).toBeLessThan(10)
    // 之後都不動
    expect(run(() => T.bored, 70, (_T, v) => { v.input.x = v.input.y = 0 })).toBeLessThan(55)
    expect(run(() => T.bored, 1)).toBe(0)
  })

  it('對頻調很久了：容許的誤差慢慢放寬', () => {
    const { T, run } = decode(0)
    const d = 0.3
    T.mine.f = T.its.f + d
    expect(T.near).toBe(false)
    // 手一直壓著（沒有放開就不會自己吸過去），一直差這麼多
    const still: Hand = (_T, w) => {
      w.input.x = 1e-9
      T.mine.f = T.its.f + d
    }
    expect(run(() => T.near, 50, still)).toBeGreaterThan(20)
    expect(T.lineT).toBeLessThan(41)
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

  it('GPU 版的小圖：一格 2 位元、12 格一個 float，拆開來一模一樣', () => {
    const buf = new Float32Array(RUNE_TEX * 4)
    for (const n of [RUNE0, RUNE0 + 17, RUNE0 + RUNE_N - 1]) {
      packRune(n, buf)
      const m = letterOf(n)
      for (let q = 0; q < LW * LH; q++) if (((buf[Math.floor(q / 12)] >> (2 * (q % 12))) & 3) !== m[q]) throw new Error(`字 ${n} 的第 ${q} 格`)
    }
  })

  it('畫進 Field：說到的字浮在身體中間（粉紅色），身體跟著說話一亮一暗', () => {
    const { w, S, T, run } = open()
    run(at(T, TALK.SAY), 15)
    const r = new Renderer()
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
    run(() => false, DT)
    expect(pink).toBeGreaterThan(1.3 * sum(draw(w.t), MAT.BEACON))
    // 牠不在就什麼都不畫
    S.leave(w)
    w.alien = null
    expect(sum(draw(w.t), MAT.ZAP)).toBe(0)
  })
})
