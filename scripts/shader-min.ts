/**
 * 打包的時候把著色器裡的註解、縮排拿掉（vite.config.ts 用；開發的時候不動，出錯的行數才對得上）。
 * 著色器寫在樣板字串裡，打包的壓縮只管程式碼、不碰字串，所以幾千行 GLSL 的中文註解會原封不動送到玩家那裡。
 * 只動樣板字串裡面的字：`${…}` 裡的程式碼照抄（裡面還有樣板字串的話一樣處理），換行留著（#version、#define 要自己一行）
 */
export function squeezeShaders(src: string): string {
  let i = 0
  let out = ''

  /** 引號字串：照抄 */
  const quoted = (): void => {
    const q = src[i]
    const from = i++
    while (src[i] !== q) i += src[i] === '\\' ? 2 : 1
    out += src.slice(from, ++i)
  }
  /** 註解（從 i 開始）的結尾在哪裡；一行的不含換行 */
  const past = (): number => {
    const end = src[i + 1] === '/' ? src.indexOf('\n', i) : src.indexOf('*/', i) + 2
    return end < i ? src.length : end
  }
  const isComment = (): boolean => src[i] === '/' && (src[i + 1] === '/' || src[i + 1] === '*')

  /** 程式碼，到檔案結尾，或（在 ${ 裡面）到對應的 } */
  const code = (inside: boolean): void => {
    let depth = 0
    while (i < src.length) {
      const c = src[i]
      if (isComment()) {
        const end = past()
        out += src.slice(i, end)
        i = end
      } else if (c === "'" || c === '"') quoted()
      else if (c === '`') template()
      else {
        if (c === '{') depth++
        if (c === '}' && depth-- === 0 && inside) return
        out += c
        i++
      }
    }
  }

  /** 樣板字串 */
  const template = (): void => {
    out += src[i++]
    // 這一行到現在為止只有空白：縮排不要；整行都空的，換行也不要
    let blank = false
    while (src[i] !== '`') {
      const c = src[i]
      if (isComment()) {
        // 註解裡的 ${…} 也一起丟掉
        i = past()
        out = out.replace(/[ \t]+$/, '')
      } else if (c === '\\') {
        out += src.slice(i, (i += 2))
        blank = false
      } else if (c === '$' && src[i + 1] === '{') {
        out += '${'
        i += 2
        code(true)
        out += src[i++]
        blank = false
      } else if (c === '\n') {
        if (!blank) out += c
        blank = true
        i++
      } else {
        if (!blank || (c !== ' ' && c !== '\t')) {
          out += c
          blank = false
        }
        i++
      }
    }
    out += src[i++]
  }

  code(false)
  return out
}
