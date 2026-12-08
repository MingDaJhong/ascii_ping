/**
 * 手機上盡量全螢幕、橫的、不被瀏覽器的手勢打斷。
 * 最穩的是加到主畫面（ui/home-guide.ts 教怎麼加）：有 manifest（全螢幕、橫的）、圖示，但不做離線（沒有 service worker：
 * 地形、程式都很小，每次從網路載就好，也不會卡在舊版）。
 *
 * 瀏覽器能做到的（照支援程度，做不到的不硬做）：
 * - 全螢幕（Fullscreen API）：Android 的 Chrome、iPad 的 Safari 可以；iPhone 的 Safari 只有 <video> 能全螢幕，
 *   網頁的元素不行（requestFullscreen 不存在），網址列、工具列藏不起來。要瀏覽器規定的「使用者操作」裡才能叫，
 *   而且觸控的 pointerdown 不算（可能是要捲動），要等手指放開（pointerup）：所以第一次手指放開的時候進全螢幕
 * - 鎖成橫的（screen.orientation.lock）：Android 的 Chrome 在全螢幕裡才可以；Safari（iPhone、iPad）都不行。
 *   鎖不了的時候直的畫面蓋一層「請轉成橫的」（CSS，sonar-scene.ts 同時暫停）
 * - 螢幕不要自己變暗（Screen Wake Lock）：iOS 16.4 以上、Android 的 Chrome 都可以；切到背景會被放掉，回來再要一次
 * - 縮放、捲動、下拉重新整理、長按選單：CSS（touch-action、overscroll-behavior、user-select）擋掉，
 *   iOS 的雙指縮放另外擋 gesturestart（main.ts）。系統的手勢（iPhone 從下面往上滑回主畫面、Safari 從左邊滑回上一頁）網頁擋不掉
 *
 * 只有手機、平板（主要的指標是手指，而且沒有滑鼠、觸控板）才自動進全螢幕：觸控筆電點一下螢幕就整個全螢幕會嚇一跳
 */

type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }
type FsDocument = Document & {
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
  webkitFullscreenEnabled?: boolean
}
type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void> }
type WakeLockSentinelLike = { released: boolean; release: () => Promise<void> }
type WakeLockNav = Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } }

const doc = document as FsDocument

/** 手機、平板：主要的指標是手指，而且沒有滑鼠、觸控板（iPad 接了巧控鍵盤的觸控板就不算） */
export function isHandheld(): boolean {
  return matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches
}

/** 這個瀏覽器能不能讓網頁全螢幕（iPhone 的 Safari 不行） */
export function canFullscreen(): boolean {
  const el = document.documentElement as FsElement
  return !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled) && !!(el.requestFullscreen || el.webkitRequestFullscreen)
}

/**
 * 是不是從主畫面的圖示打開的（Android 照 manifest 的全螢幕、iPhone 的網頁 App）：這樣就不用再教怎麼加到主畫面。
 * Chrome 用 Fullscreen API 全螢幕的時候 display-mode 也可能是 fullscreen，那個不算
 */
export function isStandalone(): boolean {
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true
  if (matchMedia('(display-mode: standalone)').matches) return true
  return matchMedia('(display-mode: fullscreen)').matches && !isFullscreen()
}

export function isFullscreen(): boolean {
  return !!(doc.fullscreenElement || doc.webkitFullscreenElement)
}

/** 進全螢幕，進去以後試著鎖成橫的（要在使用者操作裡叫）；失敗就算了（例如使用者剛按返回離開） */
export function enterFullscreen(): void {
  const el = document.documentElement as FsElement
  try {
    const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.()
    Promise.resolve(p).then(lockLandscape, () => {})
  } catch {
    // 舊的瀏覽器：不是 Promise、直接丟錯
  }
}

export function exitFullscreen(): void {
  try {
    const p = doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.()
    Promise.resolve(p).catch(() => {})
  } catch {
    // 本來就不在全螢幕
  }
}

export function toggleFullscreen(): void {
  if (isFullscreen()) exitFullscreen()
  else enterFullscreen()
}

/** 鎖成橫的（Android 的 Chrome 全螢幕的時候可以；不支援的會丟錯或回傳失敗的 Promise，忽略） */
function lockLandscape(): void {
  const o = screen.orientation as LockableOrientation | undefined
  try {
    o?.lock?.('landscape')?.catch(() => {})
  } catch {
    // Safari：沒有 lock，或一叫就丟錯
  }
}

const fsListeners = new Set<() => void>()
/** 進出全螢幕的時候通知（全螢幕按鈕的樣子） */
export function onFullscreen(fn: () => void): () => void {
  fsListeners.add(fn)
  return () => fsListeners.delete(fn)
}

let wake: WakeLockSentinelLike | null = null
/** 螢幕不要自己變暗（玩的時候手指常常只放在搖桿上，很久沒點畫面）；切到背景會被放掉，回來再要 */
function keepAwake(): void {
  const wl = (navigator as WakeLockNav).wakeLock
  if (!wl || document.visibilityState !== 'visible' || (wake && !wake.released)) return
  wl.request('screen').then((s) => (wake = s), () => {})
}

/**
 * 一開始叫一次：手機、平板的第一次手指放開進全螢幕（之後要進出用全螢幕按鈕；從背景回來、
 * 第一次手指放開再自動進一次：Android 切到別的 app 再回來會掉出全螢幕）；螢幕不要變暗；觸控的時候擋掉長按選單
 */
export function initImmersive(isTouch: () => boolean): void {
  let auto = isHandheld()
  const first = (e: PointerEvent): void => {
    keepAwake()
    if (!auto || e.pointerType === 'mouse') return
    auto = false
    if (canFullscreen() && !isFullscreen()) enterFullscreen()
  }
  addEventListener('pointerup', first, { capture: true, passive: true })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    auto = isHandheld()
    keepAwake()
  })
  const changed = (): void => {
    if (isFullscreen()) lockLandscape()
    fsListeners.forEach((fn) => fn())
  }
  document.addEventListener('fullscreenchange', changed)
  document.addEventListener('webkitfullscreenchange', changed)
  // 長按：Android 會跳出「存圖片」之類的選單、iOS 會放大鏡（CSS 的 -webkit-touch-callout 另外擋）
  addEventListener('contextmenu', (e) => {
    if (isTouch()) e.preventDefault()
  })
}
