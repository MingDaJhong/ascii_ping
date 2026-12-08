/**
 * 「加到主畫面」的說明（手機、平板；選單裡的「加到主畫面（全螢幕）」打開）。
 *
 * 為什麼要加到主畫面：iPhone 的 Safari 不讓網頁全螢幕（只有影片可以，見 platform/immersive.ts），網址列、工具列一直佔著；
 * 從主畫面的圖示打開的話，Safari 用網頁 App 的樣子開（index.html 的 apple-mobile-web-app-capable），沒有網址列、工具列。
 * Android 的 Chrome 雖然點一下就全螢幕，但每次打開都要再點、滑一下就跑出來；裝成 App 的話照 manifest.webmanifest
 * 一打開就是全螢幕、固定橫的。
 *
 * 步驟照瀏覽器分（每家的選單不一樣，照 2026 年的版本寫；舊版的名字寫在括號裡）：
 *   Safari（iPhone、iPad）  ⋯ → 分享 → 加入主畫面 → 打開為網頁 App → 加入
 *   Chrome（Android）       ⋮ → 安裝並建立捷徑（舊版叫「加到主畫面」）→ 安裝
 *   Chrome（iPhone、iPad）  分享 → 加入主畫面 → 新增
 * 只列這台裝置上會用到的（iPhone 不列 Android 的），現在用的那一個排第一個、標出來。
 * 已經是從主畫面打開的（isStandalone）就不用說明，選單裡的按鈕藏起來。
 */
import { bindTap } from '../platform/input'
import { h } from './stage'

export type Browser = 'safari' | 'chrome-ios' | 'chrome-android' | 'other-ios' | 'other-android' | 'other'

/**
 * 現在用的是哪一個瀏覽器（看 User-Agent；touchMac：Mac 的 UA 但是有觸控 = iPad 的 Safari 預設要桌機版網頁）。
 * iPhone 上的 Chrome 是 CriOS；Android 上 Edge、Samsung、Opera、Firefox 的 UA 也有「Chrome」，先排除
 */
export function browserOf(ua: string, touchMac = false): Browser {
  const ios = /iPhone|iPad|iPod/.test(ua) || (touchMac && /Macintosh/.test(ua))
  if (ios) {
    if (/CriOS/.test(ua)) return 'chrome-ios'
    if (/FxiOS|EdgiOS|OPiOS|GSA\//.test(ua)) return 'other-ios'
    return 'safari'
  }
  if (/Android/.test(ua)) {
    if (/Chrome\//.test(ua) && !/EdgA|SamsungBrowser|OPR|Firefox|; wv\)/.test(ua)) return 'chrome-android'
    return 'other-android'
  }
  return 'other'
}

/** 一個瀏覽器的步驟：標題、每一步（「」裡的是畫面上的按鈕，畫成亮的） */
interface Steps {
  key: Browser
  title: string
  steps: string[]
}

const SAFARI: Steps = {
  key: 'safari',
  title: 'Safari（iPhone、iPad）',
  steps: [
    '點網址列旁邊的「⋯」，再點「分享」（看得到「分享」按鈕的話直接點它）',
    '往下滑，點「加入主畫面」',
    '「打開為網頁 App」要開著，再點「加入」',
  ],
}
const CHROME_ANDROID: Steps = {
  key: 'chrome-android',
  title: 'Chrome（Android）',
  steps: ['點網址列右邊的「⋮」', '點「安裝並建立捷徑」（舊版叫「加到主畫面」）', '點「安裝」'],
}
const CHROME_IOS: Steps = {
  key: 'chrome-ios',
  title: 'Chrome（iPhone、iPad）',
  steps: ['點網址列右邊的「分享」', '點「加入主畫面」，再點「新增」'],
}

/** 這台裝置要列哪幾個（現在用的排第一個） */
function listFor(b: Browser): Steps[] {
  switch (b) {
    case 'safari':
    case 'other-ios':
      return [SAFARI, CHROME_IOS]
    case 'chrome-ios':
      return [CHROME_IOS, SAFARI]
    case 'chrome-android':
    case 'other-android':
      return [CHROME_ANDROID]
    default:
      return [SAFARI, CHROME_ANDROID, CHROME_IOS]
  }
}

/** 一步的字：「」裡的按鈕名字畫成亮的（<b>），其他照原樣 */
function stepEl(text: string): HTMLElement {
  const li = h('li')
  for (const part of text.split(/(「[^」]*」)/)) {
    if (!part) continue
    li.append(part.startsWith('「') ? h('b', {}, part.slice(1, -1)) : part)
  }
  return li
}

export class HomeGuide {
  readonly el: HTMLElement

  /** back：按「返回」（回到選單）；browser：現在用的瀏覽器（browserOf） */
  constructor(back: () => void, browser: Browser) {
    const backBtn = h('button', { class: 'mbtn main' }, '返回')
    bindTap(backBtn, back)
    const secs: HTMLElement[] = []
    for (const s of listFor(browser)) {
      const now = s.key === browser
      secs.push(
        h('div', { class: now ? 'hg-sec now' : 'hg-sec' },
          h('div', { class: 'hg-h' }, s.title, now ? h('span', { class: 'hg-now' }, '你現在用的') : ''),
          h('ol', {}, ...s.steps.map(stepEl))),
      )
    }
    if (browser === 'other-android' || browser === 'other-ios') {
      secs.push(h('div', { class: 'hg-note' }, '其他瀏覽器：在選單裡找「加到主畫面」或「安裝」；找不到的話換成上面的瀏覽器'))
    }
    this.el = h('div', { class: 'hguide' },
      h('div', { class: 'mtitle' }, '加到主畫面'),
      h('div', { class: 'hg-lead' }, '從主畫面的圖示打開就是全螢幕：沒有網址列、工具列，整個螢幕都是海底'),
      ...secs,
      h('div', { class: 'hg-note' }, '加好以後，從主畫面的「ASCII 聲納」圖示打開'),
      backBtn)
  }
}
