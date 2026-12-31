/**
 * 搶修的提示（ui/keys.ts、gauges.ts、wheel-dial.ts）：電腦版全部用字元畫在 canvas 上（ascii-panel.ts）。
 * 瀏覽器的東西用假的，只記著畫了哪些字。看三件事：
 *   每一種故障從壞掉到修好（中間還會按錯）都畫得出來，不會丟出錯誤
 *   挑出來的只有符號，沒有英文字母和數字（使用者要的 ASCII 風格；邊緣挑到 jgL、TQ 看起來像雜訊）；
 *   只有指定畫的那幾個例外：鍵帽上的 SPACE、箭頭的 v、螺絲 o、冰柱的尖 v V、超轉的 x
 *   沒有東西在動的時候不碰 canvas：手機、慢的電腦靠這個省時間
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FAULT, type FaultKey } from '../src/core/fault'
import { RouteBot } from '../src/core/level/level'
import { planLevel } from '../src/core/level/plan'
import { World } from '../src/core/world'

vi.mock('../src/platform/hifi-atlas', async (real) => ({
  ...(await real<typeof import('../src/platform/hifi-atlas')>()),
  // 沒有字型可以量：每個字隨便給一個形狀，挑得出字就好
  glyphCovers: () => Float32Array.from({ length: 8 * 4000 }, (_, k) => ((k * 7919) % 97) / 97),
  fontFor: () => ({ css: '10px x', baseline: 8 }),
}))

/** canvas 上畫了幾次、畫了哪些字 */
const drawn = { n: 0, chars: new Set<string>() }

class FakeEl {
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
    return {
      save: no, restore: no, beginPath: no, rect: no, clip: no, fillText: no, measureText: () => ({ width: 60 }),
      clearRect: () => void drawn.n++,
      fillRect: () => void drawn.n++,
      drawImage: (_a: unknown, sx: number, _sy: number, sw: number) => {
        drawn.n++
        const code = 32 + sx / sw
        expect(Number.isInteger(code) && code > 32 && code < 127).toBe(true)
        drawn.chars.add(String.fromCharCode(code))
      },
    }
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
      const odd = [...drawn.chars].filter((c) => /[a-z0-9]/i.test(c) && !'SPACEvVox'.includes(c))
      expect(odd).toEqual([])
    })
  }
})
