/**
 * 搶修的提示（ui/keys.ts、gauges.ts、wheel-dial.ts）、解夢的轉盤（dream-dial.ts）：全部用字元畫在 canvas 上（ascii-panel.ts）。
 * 瀏覽器的東西用假的，只記著畫了哪些字。看這幾件事：
 *   每一種故障從壞掉到修好（中間還會按錯）、解夢從頭到尾都畫得出來，不會丟出錯誤
 *   挑出來的只有符號，沒有英文字母和數字（使用者要的 ASCII 風格；邊緣挑到 jgL、TQ 看起來像雜訊），只有鍵帽上的 SPACE 例外
 *   底是黑的、只有字在發光（使用者退回過：每一格都塗滿顏色，像像素風、卡通）
 *   沒有東西在動的時候不碰 canvas：慢的電腦靠這個省時間
 * 井主的圖標（lord-mark.ts）是 DOM 的字，借同一套假的瀏覽器一起測
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FAULT, type FaultKey } from '../src/core/fault'
import { RouteBot } from '../src/core/level/level'
import { BEATEN, LORD } from '../src/core/level/lord'
import { planLevel } from '../src/core/level/plan'
import { World } from '../src/core/world'
import { meet } from './level/lord-util'
import { until } from './level/util'

vi.mock('../src/platform/hifi-atlas', async (real) => ({
  ...(await real<typeof import('../src/platform/hifi-atlas')>()),
  // 沒有字型可以量：每個字隨便給一個形狀，挑得出字就好
  glyphCovers: () => Float32Array.from({ length: 8 * 4000 }, (_, k) => ((k * 7919) % 97) / 97),
  fontFor: () => ({ css: '10px x', baseline: 8 }),
}))

/** canvas 上畫了幾次、畫了哪些字、墊了哪些底色 */
const drawn = { n: 0, chars: new Set<string>(), fills: new Set<string>() }
/** 只能有符號：回傳不該出現的字 */
const odd = (): string[] => [...drawn.chars].filter((c) => /[a-z0-9]/i.test(c) && !'SPACE'.includes(c))
/** 每一種底色最亮的那個顏色有多亮（0～255） */
const paint = (): number => Math.max(...[...drawn.fills].map((c) => Math.max(...c.match(/[\d.]+/g)!.slice(0, 3).map(Number))))

class FakeEl {
  /** 畫過哪幾列（像素） */
  readonly rows = new Set<number>()
  readonly style: Record<string, string> = {}
  readonly classList = { toggle: () => {}, add: () => {} }
  readonly offsetHeight = 60
  readonly offsetParent = null
  textContent = ''
  width = 0
  height = 0
  setAttribute(): void {}
  append(): void {}
  getContext(): unknown {
    const no = (): void => {}
    const { rows } = this
    const g = {
      save: no, restore: no, beginPath: no, rect: no, clip: no, fillText: no, putImageData: no, measureText: () => ({ width: 60 }),
      fillStyle: '',
      clearRect: (_x: number, y: number) => {
        drawn.n++
        rows.add(y)
      },
      fillRect: () => {
        drawn.n++
        drawn.fills.add(g.fillStyle)
      },
      drawImage: (_a: unknown, sx: number, _sy: number, sw: number) => {
        drawn.n++
        const code = 32 + sx / sw
        expect(Number.isInteger(code) && code > 32 && code < 127).toBe(true)
        drawn.chars.add(String.fromCharCode(code))
      },
    }
    return g
  }
}

beforeAll(() => {
  vi.stubGlobal('document', { createElement: () => new FakeEl() })
  vi.stubGlobal('window', { devicePixelRatio: 1 })
  vi.stubGlobal('getComputedStyle', () => ({ fontSize: '18px' }))
})
afterAll(() => vi.unstubAllGlobals())

const BOX = { x: 0, y: 0, w: 1440, h: 810 }

describe('搶修的提示（字元畫的）', () => {
  // 網址 ?fault= 的寫法；belly 是船底裂開、wreck 被火山噴穿（要點火）、maul 被怪物打壞（焊完還要轉手輪）
  for (const how of ['tangle', 'jam', 'freeze', 'power', 'prop', 'shock', 'breach', 'belly', 'wreck', 'maul']) {
    it(`${how}：從壞掉到修好都畫得出來，只用符號，沒在動就不碰 canvas`, async () => {
      const { KeyPrompt } = await import('../src/ui/keys')
      const { WheelDial } = await import('../src/ui/wheel-dial')
      const w = new World(1, 0, { ...planLevel(1), volcanoes: [], lairs: [], vents: [], floes: [], zones: [] })
      w.autoPing = false
      w.viewW = 104
      w.viewH = 58
      const [keys, wheel, bot] = [new KeyPrompt(), new WheelDial(), new RouteBot(w.level!)]
      const show = (): boolean => {
        const a = keys.update(w, BOX)
        const b = wheel.update(w, BOX, true)
        // 一次只演一種
        expect(a && b).toBe(false)
        return a || b
      }
      drawn.chars.clear()
      drawn.fills.clear()
      w.debugFault(how)
      let [frames, dials, still] = [0, 0, 0]
      for (let n = 0; w.faults.focus >= 0 && n < 150 * 30; n++) {
        // 偶爾按錯：按錯的樣子也要畫得出來
        if (n % 97 === 50) w.press((['up', 'left', 'space'] as FaultKey[])[(n / 97) % 3 | 0])
        bot.drive(w, 1 / 30)
        w.step(1 / 30)
        if (show()) frames++
        if (w.faults.wheel) dials++
        // 時間沒走：第二次什麼都不畫
        const was = drawn.n
        show()
        still += drawn.n - was
      }
      // 自動駕駛修舵很快，不到一秒就好了
      expect([w.faults.focus, frames > 8, still]).toEqual([-1, true, 0])
      expect(dials > 0).toBe(how === 'maul')
      expect(w.faults.has(FAULT.BREACH)).toBe(false)
      expect(odd()).toEqual([])
      expect(paint()).toBeLessThan(12)
    })
  }
})

describe('解夢的轉盤（字元畫的）', () => {
  /** 看得到裡面的那兩張：火一張、其他的一張 */
  type Inside = { fire: { page: FakeEl }; p: { page: FakeEl } }

  it('從進去到解開都畫得出來，只用符號、底是黑的；畫面怎麼晃，轉盤都在正中間', async () => {
    const { DreamDial } = await import('../src/ui/dream-dial')
    const { w, L } = meet(2, 4)
    const dial = new DreamDial()
    const el = dial.el as unknown as FakeEl
    drawn.chars.clear()
    drawn.fills.clear()
    let [frames, shaken, wrong] = [0, 0, 0]
    expect(until(w, 60, () => frames > 0 && !L.dreaming, () => {
      // 按對的時候也按錯兩次：整圈變紅也要畫得出來
      if (L.dreaming && L.past > 0.02 && L.past < L.wide - 0.01) L.tap(w)
      else if (L.dreaming && wrong < 2 && L.prog > 0.15 * (wrong + 1) && L.past > 0.3) {
        L.tap(w)
        wrong++
      }
      dial.update(w, BOX, true, '')
      if (!L.dreaming || L.veil < 0.8) return
      frames++
      shaken = Math.max(shaken, Math.hypot(w.shake.x, w.shake.y), Math.abs(L.roll))
      expect([el.style.left, el.style.top]).toEqual(['720px', '405px'])
    })).toBe(true)
    expect([frames > 100, shaken > 0, wrong, L.prog]).toEqual([true, true, 2, 1])
    expect(odd()).toEqual([])
    expect(paint()).toBeLessThan(12)
  })

  it('時間停住就不碰 canvas；火一格只換一截，電腦慢的時候上中下還是都換得到', async () => {
    const { DreamDial } = await import('../src/ui/dream-dial')
    const { w, L } = meet(2, 4)
    const dial = new DreamDial()
    const { fire, p } = dial as unknown as Inside
    const show = (): void => dial.update(w, BOX, true, '')
    expect(until(w, 12, () => L.dreaming && L.veil >= 1, show)).toBe(true)
    // 剛停住的時候火還有兩截沒換完
    for (let k = 0; k < 4; k++) show()
    const was = drawn.n
    for (let k = 0; k < 4; k++) show()
    expect(drawn.n).toBe(was)
    // 一秒只畫得到五格：火每一格都已經跳到下一種樣子了，不能永遠只換得到最上面那一截
    fire.page.rows.clear()
    p.page.rows.clear()
    for (let k = 0; k < 3; k++) {
      until(w, 0.2, () => false)
      show()
    }
    const third = fire.page.height / 3
    expect([...new Set([...fire.page.rows].map((y) => Math.floor(y / third)))].sort()).toEqual([0, 1, 2])
  })
})

describe('井主的圖標（lord-mark.ts）', () => {
  /** 瘋了幾成的線、亮著的菱形、還沒亮的、現在的樣子（off = 收起來） */
  const show = async (w: World): Promise<() => [fill: string, done: string, todo: string, look: string]> => {
    const { LordMark } = await import('../src/ui/lord-mark')
    const M = new LordMark()
    const in_ = M as unknown as Record<'fill' | 'done' | 'todo', FakeEl> & { st: { was: string } }
    return () => {
      M.update(w, BOX, false)
      return [in_.fill.textContent, in_.done.textContent, in_.todo.textContent, in_.st.was]
    }
  }

  it('線的下面，撞中幾次就亮幾個菱形', async () => {
    const { w, L } = meet(27, 6)
    const look = await show(w)
    for (let k = 0; k <= BEATEN; k++) {
      L.hits = k
      expect(look().slice(1, 3)).toEqual(['◆'.repeat(k), '◇'.repeat(BEATEN - k)])
    }
  })

  it('打跑牠以後不會馬上不見：線一路退到空，停一下才收起來', async () => {
    const { w, L } = meet(22, 14)
    const look = await show(w)
    let [last, empty] = [look()[0].length, 0]
    expect(last).toBeGreaterThan(3)
    expect(until(w, 10, () => L.state === LORD.DONE, () => {
      const [fill, done, , is] = look()
      expect([fill.length <= last, done.length, is === 'off']).toEqual([true, BEATEN, false])
      last = fill.length
      if (last === 0) empty++
    })).toBe(true)
    expect(empty).toBeGreaterThan(15)
    expect(look()[3]).toBe('off')
  })
})

describe('字元畫的儀表板（ascii-panel.ts）', () => {
  it('光暈是一格一格加上去、減回來的：東西轉了一大圈以後，跟從頭畫的一樣（不會越疊越亮、留下影子）', async () => {
    const { INK, Panel } = await import('../src/ui/ascii-panel')
    vi.stubGlobal('ImageData', class {
      readonly data: Uint8ClampedArray
      readonly width: number
      constructor(width: number, height: number) {
        this.width = width
        this.data = new Uint8ClampedArray(4 * width * height)
      }
    })
    const make = (): InstanceType<typeof Panel> => {
      const p: InstanceType<typeof Panel> = new Panel(40, 24, () => p.ring(20, 12, 8, 10, 0, 1, INK.STEEL, 1, 1, 1))
      p.size(6)
      return p
    }
    /** 一顆燈、一根指針轉到第 u 圈；按錯的時候整個變紅 */
    const turn = (p: InstanceType<typeof Panel>, u: number, bad: boolean): void => {
      const [x, y] = [20 + 9 * Math.sin(u * 2 * Math.PI), 12 - 9 * Math.cos(u * 2 * Math.PI)]
      p.swap(INK.STEEL, bad ? INK.BAD : INK.STEEL)
      p.begin()
      p.line(20, 12, x, y, 0.8, INK.HAND, 1.1)
      p.disc(x, y, 1.6, INK.OK, 1.2)
      p.end()
    }
    const light = (p: InstanceType<typeof Panel>): Uint8ClampedArray => (p as unknown as { img: { data: Uint8ClampedArray } }).img.data
    const a = make()
    for (let k = 0; k <= 80; k++) turn(a, k / 80, k % 20 > 15)
    const b = make()
    turn(b, 0, false)
    vi.stubGlobal('ImageData', undefined)
    expect(light(b).some((v) => v > 20)).toBe(true)
    expect(light(a)).toEqual(light(b))
  })
})
