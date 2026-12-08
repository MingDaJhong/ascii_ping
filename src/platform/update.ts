/**
 * 新版本：一部署就用到最新的。
 *
 * 為什麼要自己檢查：GitHub Pages 的 index.html 快取 10 分鐘（Cache-Control: max-age=600）；加到主畫面的網頁 App
 * 切到背景再回來是整頁留在記憶體裡（不會重新載入），刪掉重裝、重開也可能拿到快取的舊 index.html。結果部署了新版本，
 * 手機上一直是舊的（新加的按鈕沒出現）。
 *
 * 怎麼判斷：Vite 打包出來的程式檔名照內容加雜湊（assets/index-XXXX.js），新版本的檔名一定不一樣。
 * 打開的時候、從背景切回來的時候，不用快取地去拿一次最新的 index.html，裡面寫的程式檔名跟現在跑的不一樣就重新載入。
 * 開發的時候（vite dev，程式是 /src/main.ts）不檢查。
 * 重新載入之前先不用快取地重拿一次這一頁（把快取裡的舊 index.html 換掉），不然重新載入又拿到舊的；
 * 萬一還是舊的，同一個新版本只試一次（記在 sessionStorage），不會一直重新載入
 */

const BUNDLE = /assets\/index-[\w-]+\.js/
/** 從背景切回來最多多久檢查一次（毫秒）：一直切來切去不用每次都問 */
const RECHECK_MS = 60_000
const TRIED_KEY = 'ascii-ping:reloaded-for'

/** 現在跑的是哪一版（程式檔名；開發的時候是 null） */
function currentBuild(): string | null {
  for (const s of document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')) {
    const m = BUNDLE.exec(s.src)
    if (m) return m[0]
  }
  return null
}

/** 伺服器上最新的是哪一版（不用快取；拿不到、離線是 null） */
async function latestBuild(): Promise<string | null> {
  try {
    const r = await fetch(new URL('.', location.href), { cache: 'no-store' })
    if (!r.ok) return null
    return BUNDLE.exec(await r.text())?.[0] ?? null
  } catch {
    return null
  }
}

/** 重新整理（選單的按鈕、有新版本的時候）：先不用快取地重拿這一頁，再重新載入 */
export async function reloadFresh(): Promise<void> {
  try {
    await fetch(location.href, { cache: 'reload' })
  } catch {
    // 離線：照樣重新載入（拿快取的）
  }
  location.reload()
}

let checkedAt = -Infinity

/** 有新版本就重新載入（沒有、拿不到就什麼都不做） */
async function check(): Promise<void> {
  const cur = currentBuild()
  if (!cur) return
  checkedAt = performance.now()
  const latest = await latestBuild()
  if (!latest || latest === cur) return
  // 同一個新版本已經重新載入過一次了還是舊的（快取拿不掉）：不要一直重新載入
  try {
    if (sessionStorage.getItem(TRIED_KEY) === latest) return
    sessionStorage.setItem(TRIED_KEY, latest)
  } catch {
    // 不能用 sessionStorage（隱私模式）：照樣試一次
  }
  await reloadFresh()
}

/** 打開的時候檢查一次；之後每次從背景切回來（最多 RECHECK_MS 一次）再檢查 */
export function watchUpdates(): void {
  void check()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && performance.now() - checkedAt >= RECHECK_MS) void check()
  })
}
