/**
 * 鍵盤和觸控 → 遊戲用的按鍵名稱（"left" "right" "space" "enter" "esc" "backspace" "tab" "c" "q" …）。
 *
 * 兩種輸入可以同時用（iPad 接鍵盤、觸控筆電）：最後用的是哪一種，畫面就顯示哪一種的說明和按鈕。
 * 不看 User-Agent 猜是不是手機，只看「最後一次是用手指點，還是按鍵盤」。
 */

export type InputMode = 'keyboard' | 'touch'

/** 鍵盤事件 → 按鍵名稱；不是遊戲會用到的鍵（或按著 Ctrl、⌘、Alt 的快捷鍵）回傳 null。 */
export function keyName(e: KeyboardEvent): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null
  switch (e.key) {
    case 'ArrowLeft': return 'left'
    case 'ArrowRight': return 'right'
    case 'ArrowUp': return 'up'
    case 'ArrowDown': return 'down'
    case ' ':
    case 'Spacebar': return 'space'
    case 'Enter': return 'enter'
    case 'Escape':
    case 'Esc': return 'esc'
    case 'Backspace': return 'backspace'
    case 'Tab': return 'tab'
  }
  return e.key.length === 1 ? e.key.toLowerCase() : null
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

const TAP_SLOP = 10 // 手指移動不到這麼多像素就放開，算「點一下」；超過才開始算拖曳（這段也是死區，不會移動）
const TAP_TIME = 500 // 按住超過這麼久（毫秒）才放開，不算點一下（可能是想拖又反悔，不要當成確定）

// 拖得快的時候一步要的像素變少（像滑鼠的加速）：慢慢拖可以一格一格對準，快速一甩可以走很遠。
// 技術球的方向有 ±5°、100 步，不加速的話手機上要拖 1000 像素
const ACCEL_FROM = 0.4 // 手指移動比這個快（像素／毫秒）才開始加速；慢慢對準時大約 0.1～0.3
const ACCEL_K = 2 // 再快 1 像素／毫秒，一步要的像素就少這麼多倍
const ACCEL_MAX = 4 // 最多快幾倍

/** 手指移動的速度（像素／毫秒）→ 拖的距離要乘幾倍 */
export function dragGain(speed: number): number {
  return Math.min(ACCEL_MAX, 1 + ACCEL_K * Math.max(0, speed - ACCEL_FROM))
}

/**
 * 左右拖曳：每拖動 step() 個像素就觸發一次 left / right（拖得快的話一步的像素比較少，見 dragGain()）。用在站位、方向。
 *
 * 點一下（沒拖、很快就放開）會呼叫 tap()：
 *   active() 是 true（能拖的時候）  放開時才知道是不是點一下，所以在放開時呼叫
 *   active() 是 false              手指一碰到就呼叫（出手要抓時機，不能等放開）
 */
export function bindDrag(el: HTMLElement, opts: {
  active: () => boolean // 現在能不能拖
  step: () => number // 拖多少像素算一步
  fire: (key: 'left' | 'right', when: number) => void
  tap?: (when: number, e: PointerEvent) => void // 點一下
}): void {
  let id: number | null = null
  let dragging = false
  let acc = 0
  let lastX = 0
  let lastT = 0
  let speed = 0 // 手指最近的速度（像素／毫秒，平滑過的）
  let x0 = 0
  let y0 = 0
  let t0 = 0
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    if (opts.active()) {
      id = e.pointerId
      dragging = false
      acc = 0
      x0 = lastX = e.clientX
      y0 = e.clientY
      t0 = lastT = e.timeStamp
      speed = 0
      el.setPointerCapture(e.pointerId)
    } else {
      opts.tap?.(eventTime(e), e)
    }
  })
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return
    if (!dragging) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < TAP_SLOP) return
      dragging = true
      lastX = x0 + Math.max(-TAP_SLOP, Math.min(TAP_SLOP, e.clientX - x0)) // 只扣掉死區那一小段，超過的照算
    }
    const dx = e.clientX - lastX
    speed = 0.6 * speed + (0.4 * Math.abs(dx)) / Math.max(4, e.timeStamp - lastT)
    acc += dx * dragGain(speed)
    lastX = e.clientX
    lastT = e.timeStamp
    const step = Math.max(4, opts.step())
    while (Math.abs(acc) >= step) {
      const key = acc > 0 ? 'right' : 'left'
      acc -= acc > 0 ? step : -step
      opts.fire(key, eventTime(e))
    }
  })
  el.addEventListener('pointerup', (e) => {
    if (e.pointerId !== id) return
    id = null
    if (!dragging && e.timeStamp - t0 < TAP_TIME) opts.tap?.(eventTime(e), e)
  })
  el.addEventListener('pointercancel', (e) => {
    if (e.pointerId === id) id = null
  })
}
