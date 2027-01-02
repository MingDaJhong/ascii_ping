/** 存檔（platform/save.ts）：存得回來；看不懂的（別的版本、被改壞的、瀏覽器不給用）當成沒有，不能壞在載入 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Progress } from '../src/core/level/progress'
import { dropSave, loadSave, putSave } from '../src/platform/save'

const P: Progress = {
  k: 1, x: 900, y: -120, t: 321.5, dent: 0.4, belly: 0.2, wear: 0.1, taken: [0], found: [0, 2], plates: 1, total: 3, repaired: 2,
  seen: [0, 1, 0, 0, 2, 0, 0], blackouts: 1, shutdowns: 0, wrecks: 0, mauls: 0, shocks: 0, bites: [1], light: false, autoPing: true,
}

describe('存檔', () => {
  const box = new Map<string, string>()
  beforeEach(() => {
    box.clear()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => box.get(k) ?? null,
      setItem: (k: string, v: string) => void box.set(k, v),
      removeItem: (k: string) => void box.delete(k),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('存了讀得回來，一樣的東西；丟掉就沒有了', () => {
    expect(loadSave()).toBeNull()
    putSave({ seed: 7, p: P })
    expect(loadSave()).toEqual({ seed: 7, p: P })
    dropSave()
    expect(loadSave()).toBeNull()
  })

  it('少一格、型別不對、壞掉的 JSON：都當成沒有', () => {
    putSave({ seed: 7, p: P })
    const key = [...box.keys()][0]
    const put = (v: unknown): void => void box.set(key, JSON.stringify(v))
    // 每一格都要檢查：少了哪一格都不能讀進來
    for (const f of Object.keys(P)) {
      const p: Record<string, unknown> = { ...P }
      delete p[f]
      put({ seed: 7, p })
      expect(loadSave(), `少了 ${f}`).toBeNull()
      put({ seed: 7, p: { ...P, [f]: 'x' } })
      expect(loadSave(), `${f} 是字串`).toBeNull()
    }
    for (const v of [null, 3, [], {}, { seed: 7 }, { p: P }, { seed: 0, p: P }]) {
      put(v)
      expect(loadSave(), JSON.stringify(v)).toBeNull()
    }
    box.set(key, '{"seed":7,')
    expect(loadSave()).toBeNull()
  })

  it('千眼誰吃飽了、誰被消滅了：舊的存檔沒有這兩項，照樣讀得回來；有就要是號碼', () => {
    for (const f of ['full', 'dead']) {
      putSave({ seed: 7, p: { ...P, [f]: [0, 1] } })
      expect(loadSave()!.p).toEqual({ ...P, [f]: [0, 1] })
      for (const v of ['x', 3, ['x'], [null]]) {
        putSave({ seed: 7, p: { ...P, [f]: v } as Progress })
        expect(loadSave(), `${f} 是 ${JSON.stringify(v)}`).toBeNull()
      }
    }
  })

  it('井主那一項（有牠的關卡才有）：有就要完整，壞掉的整份當成沒有', () => {
    // 撞中幾次、項鍊缺的眼睛（6：媽媽趕走井主，回到牠身邊了）：舊的存檔沒有
    const old = { san: 0.4, grudge: 1, over: false }
    const lord = { ...old, hits: 1, gem: 6 }
    for (const v of [old, lord]) {
      putSave({ seed: 2, p: { ...P, lord: v } })
      expect(loadSave()!.p.lord).toEqual(v)
    }
    // 以前有「項鍊變成的千眼睡在哪裡」、還有多少酒：多出來的不管，一樣讀得進來
    putSave({ seed: 2, p: { ...P, lord: { ...lord, nest: [310, -420], booze: 1 } as typeof lord } })
    expect(loadSave()!.p.lord!.gem).toBe(6)
    putSave({ seed: 2, p: { ...P, lord: { ...lord, gem: 9 } } })
    expect(loadSave()).toBeNull()
    for (const f of Object.keys(lord)) {
      putSave({ seed: 2, p: { ...P, lord: { ...lord, [f]: 'x' } } })
      expect(loadSave(), `${f} 是字串`).toBeNull()
    }
  })

  it('瀏覽器不給用（私密瀏覽、滿了）：不會丟出錯誤', () => {
    const no = (): never => {
      throw new Error('不能用')
    }
    vi.stubGlobal('localStorage', { getItem: no, setItem: no, removeItem: no })
    expect(() => putSave({ seed: 7, p: P })).not.toThrow()
    expect(loadSave()).toBeNull()
    expect(() => dropSave()).not.toThrow()
  })
})
