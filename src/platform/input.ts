/**
 * 鍵盤和觸控 → 遊戲用的按鍵名稱（"left" "right" "space" "enter" "esc" "backspace" "tab" "c" "q" …）。
 *
 * 兩種輸入可以同時用（iPad 接鍵盤、觸控筆電）：最後用的是哪一種，畫面就顯示哪一種的說明和按鈕。
 * 不看 User-Agent 猜是不是手機，只看「最後一次是用手指點，還是按鍵盤」。
 */

export type InputMode = 'keyboard' | 'touch'

/** 不是字母、數字的鍵：實體的鍵（KeyboardEvent.code）→ 按鍵名稱 */
const CODES: Readonly<Record<string, string>> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
  Space: 'space', Enter: 'enter', NumpadEnter: 'enter', Escape: 'esc', Backspace: 'backspace', Tab: 'tab',
  Minus: '-', NumpadSubtract: '-', Equal: '=', NumpadAdd: '+',
}

/**
 * 鍵盤事件 → 按鍵名稱；不是遊戲會用到的鍵（或按著 Ctrl、⌘、Alt 的快捷鍵）回傳 null。
 *
 * 中文輸入法開著也要能玩：這時候打出來的字（key）是注音「ㄣ」、全形字，或只有 "Process"，看字的話每個鍵都沒反應。
 * 網頁沒辦法幫使用者切換輸入法，所以打出來的不是英文、符號的時候，改看按的是鍵盤上的哪一顆（code），效果跟切成英文一樣。
 * 是英文的話照字：別的鍵盤排列（法文、Dvorak）的 P 不在同一個位置
 */
export function keyName(e: KeyboardEvent): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  const named = CODES[e.key]
  if (named !== undefined) return named
  if (e.key === ' ' || e.key === 'Spacebar') return 'space'
  if (e.key === 'Esc') return 'esc'
  if (e.key.length === 1 && e.key > ' ' && e.key <= '~') return e.key.toLowerCase()
  const byCode = CODES[e.code]
  if (byCode !== undefined) return byCode
  if (/^Key[A-Z]$/.test(e.code)) return e.code[3].toLowerCase()
  if (/^(Digit|Numpad)\d$/.test(e.code)) return e.code[e.code.length - 1]
  return null
}

/**
 * 事件發生的時間（秒，跟 performance.now() / 1000 同一個時間軸）。
 * 力道照「按下去那一刻」算，不受畫面更新的節奏影響，跟終端機版記下按鍵時間的做法一樣。
 */
export function eventTime(e: Event): number {
  const now = performance.now()
  const t = e.timeStamp
  return (t > 0 && Math.abs(t - now) < 60_000 ? t : now) / 1000
}

const listeners = new Set<(mode: InputMode) => void>()
let mode: InputMode = 'keyboard'

export function inputMode(): InputMode {
  return mode
}

function setMode(next: InputMode): void {
  if (next === mode) return
  mode = next
  document.documentElement.dataset.input = mode
  listeners.forEach((fn) => fn(mode))
}

export function onInputMode(fn: (mode: InputMode) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 一開始：觸控螢幕（手指是主要的指標裝置）就先當成觸控，之後看實際用了什麼再換。 */
export function initInputMode(): void {
  mode = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard'
  document.documentElement.dataset.input = mode
  addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') setMode('touch')
  }, { capture: true, passive: true })
  addEventListener('keydown', (e) => {
    if (!e.repeat && keyName(e) !== null) setMode('keyboard')
  }, { capture: true })
}

/**
 * 按鈕：手指一碰到就觸發（不等放開，也沒有 click 的延遲；抓力道的時機才準）。
 * repeat = true 時，按住不放會一直重複，越按越快（像按住鍵盤的方向鍵）。
 */
export function bindButton(btn: HTMLElement, fire: (when: number) => void, repeat = false): void {
  let timer = 0
  let started = 0
  const stop = (): void => {
    clearTimeout(timer)
    timer = 0
    btn.classList.remove('pressed')
  }
  const tick = (): void => {
    fire(performance.now() / 1000)
    const held = performance.now() - started
    timer = window.setTimeout(tick, held > 1200 ? 40 : 80)
  }
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    btn.classList.add('pressed')
    fire(eventTime(e))
    if (repeat) {
      started = performance.now()
      btn.setPointerCapture(e.pointerId)
      timer = window.setTimeout(tick, 350)
    } else {
      window.setTimeout(() => btn.classList.remove('pressed'), 120)
    }
  })
  btn.addEventListener('pointerup', stop)
  btn.addEventListener('pointercancel', stop)
  btn.addEventListener('lostpointercapture', stop)
  addEventListener('blur', stop)
  // 鍵盤的空白鍵、Enter 不要去按到網頁上的按鈕（遊戲自己處理這些鍵）
  btn.tabIndex = -1
  btn.addEventListener('click', (e) => e.preventDefault())
}

/**
 * 會捲動的清單裡的按鈕（遊戲裡的選單）：手指放開才觸發（click），捲動的時候不會誤按；不用抓時機的地方才用。
 * 按鈕要配 CSS 的 touch-action: pan-y，從按鈕上開始滑也捲得動。
 */
export function bindTap(btn: HTMLElement, fire: () => void): void {
  btn.tabIndex = -1 // 跟 bindButton() 一樣：鍵盤的空白鍵、Enter 不要按到網頁上的按鈕
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    fire()
  })
}
