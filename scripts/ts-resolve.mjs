/**
 * 讓 Node 直接跑 scripts/ 裡的 TS 腳本（用法見 package.json 的 "frame"、"bench"）。
 *
 * src/ 裡的 import 沒寫副檔名（"./physics"，給 Vite 用的寫法），Node 找不到檔案，
 * 這裡在找不到時補上 .ts 再試一次。
 *
 * 型別由 Node 自己拿掉。它只會拿掉型別、不會改寫程式，所以 enum、建構子的參數前面寫 readonly／private 這類
 * 要改寫的語法不能用（tsconfig.json 的 erasableSyntaxOnly 會擋；以前靠 --experimental-transform-types，Node 26 沒有這個參數了）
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
