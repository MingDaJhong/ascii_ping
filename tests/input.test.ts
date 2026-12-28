/** 鍵盤（platform/input.ts）：中文輸入法開著也按得到（使用者回報過：注音開著每個鍵都沒反應） */
import { describe, expect, it } from 'vitest'
import { keyName } from '../src/platform/input'

/** 按一個鍵：打出來的字 key、鍵盤上的哪一顆 code */
const press = (key: string, code: string, more: Partial<KeyboardEvent> = {}): string | null =>
  keyName({ key, code, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, ...more } as KeyboardEvent)

describe('鍵盤', () => {
  it('英文：照打出來的字；大小寫一樣', () => {
    expect(press('p', 'KeyP')).toBe('p')
    expect(press('P', 'KeyP')).toBe('p')
    expect(press('+', 'Equal')).toBe('+')
    expect(press('ArrowLeft', 'ArrowLeft')).toBe('left')
    expect(press(' ', 'Space')).toBe('space')
    expect(press('Escape', 'Escape')).toBe('esc')
  })

  it('別的鍵盤排列（Dvorak、法文）：照打出來的字，不照位置', () => {
    expect(press('p', 'KeyR')).toBe('p')
    expect(press('a', 'KeyQ')).toBe('a')
  })

  it('中文輸入法開著：注音、全形、組字中（Process）都照鍵盤上的那一顆，跟切成英文一樣', () => {
    for (const [zh, code, name] of [
      ['ㄣ', 'KeyP', 'p'], ['ㄠ', 'KeyL', 'l'], ['ㄊ', 'KeyW', 'w'], ['ㄇ', 'KeyA', 'a'], ['ㄋ', 'KeyS', 's'], ['ㄎ', 'KeyD', 'd'],
      ['Ｐ', 'KeyP', 'p'], ['　', 'Space', 'space'], ['ㄦ', 'Minus', '-'], ['ㄅ', 'Digit1', '1'],
    ] as const) expect(press(zh, code), zh).toBe(name)
    for (const [code, name] of [['KeyP', 'p'], ['Space', 'space'], ['ArrowUp', 'up'], ['Enter', 'enter'], ['Escape', 'esc'], ['Tab', 'tab']] as const) {
      expect(press('Process', code, { isComposing: true }), code).toBe(name)
    }
  })

  it('不是遊戲的鍵不攔：Ctrl、⌘、Alt 的快捷鍵、功能鍵、不知道是哪一顆的', () => {
    expect(press('c', 'KeyC', { metaKey: true })).toBeNull()
    expect(press('r', 'KeyR', { ctrlKey: true })).toBeNull()
    expect(press('ㄣ', 'KeyP', { altKey: true })).toBeNull()
    expect(press('F5', 'F5')).toBeNull()
    expect(press('Shift', 'ShiftLeft')).toBeNull()
    expect(press('Process', '')).toBeNull()
  })
})
