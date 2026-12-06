/**
 * 讓 Node 直接跑 scripts/ 裡的 TS 腳本（用法見 package.json 的 "carry"）。
 *
 * src/ 裡的 import 沒寫副檔名（"./physics"，給 Vite 用的寫法），Node 找不到檔案，
 * 這裡在找不到時補上 .ts 再試一次。型別由 Node 的 --experimental-transform-types 拿掉。
 */
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (err) {
      if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) return nextResolve(`${specifier}.ts`, context)
      throw err
    }
  },
})
