import { describe, expect, it } from 'vitest'
import { squeezeShaders } from '../scripts/shader-min'
import glsl from '../src/platform/gpu/glsl.ts?raw'
import webgl from '../src/platform/webgl.ts?raw'

describe('打包的時候把著色器的註解、縮排拿掉（scripts/shader-min.ts）', () => {
  it('只動樣板字串裡面的字：註解、縮排、空行不見，換行留著', () => {
    const src = ['const A = `#version 300 es', '#define N 3 // 三個', '', '/** 說明', ' * 第二行 */', 'void main() {', '  float a = 1.0 / 2.0; /* 一半 */ a *= 2.0;', '}`'].join('\n')
    expect(squeezeShaders(src)).toBe(['const A = `#version 300 es', '#define N 3', 'void main() {', 'float a = 1.0 / 2.0; a *= 2.0;', '}`'].join('\n'))
  })

  it('外面的程式碼、引號字串、${…} 裡面的程式碼照抄（裡面的樣板字串一樣處理）', () => {
    const code = "// 註解 `不是` 樣板\nconst u = 'https://a.b/c' // 網址\nconst q = \"it's `x`\"\n"
    expect(squeezeShaders(code)).toBe(code)
    expect(squeezeShaders("const B = `a ${ { k: '//' }.k } b`")).toBe("const B = `a ${ { k: '//' }.k } b`")
    expect(squeezeShaders('const C = `x\n  ${ok ? `  y // 裡面\n  z` : ``}\n  w`')).toBe('const C = `x\n${ok ? `  y\nz` : ``}\nw`')
  })

  it('真的著色器：變小很多，再做一次結果一樣，每一段還是從 #version 開始', () => {
    for (const [f, src] of [['glsl.ts', glsl], ['webgl.ts', webgl]]) {
      const out = squeezeShaders(src)
      expect(out.length, f).toBeLessThan(src.length)
      expect(squeezeShaders(out), f).toBe(out)
      expect(out.match(/`#version 300 es\n/g)?.length, f).toBe(src.match(/`#version 300 es\n/g)?.length)
    }
  })
})
