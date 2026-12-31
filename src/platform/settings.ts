/**
 * 畫面設定：彩色／灰階／單色、光暈、CRT 濾鏡。記在 localStorage（讀不到、寫不進去就用預設值）。
 * 做法跟 ../ascii_baseball 一樣（鍵盤 C、G、V；選單的「進階設定」裡也各有一顆）。
 *
 * 灰階、單色就是終端機的兩種模式（Grid 的 tone）；彩色是灰階再依東西上色。
 * CRT 濾鏡預設關掉，想要的人自己打開（選單、鍵盤 V）：它要先把整個畫面畫到一張全螢幕的貼圖、再整張重畫一次，很吃 GPU。
 * 手機、平板（沒有滑鼠的觸控裝置）一律不開，選單也沒有這顆：螢幕小，掃描線、弧度看不出來，只是多耗電、變卡。
 *
 * 另外一份（prefs）是玩家選過的畫質、密度、聲音、模式：以前每次打開都還原，手機上每次都要重選一次。
 * 跟上面分開記：沒選過的要照這台裝置的預設（手機的密度比較低），不能把預設值存進去。
 */
import { isHandheld } from './immersive'

export type Look = 'color' | 'gray' | 'mono'
export const LOOKS: readonly Look[] = ['color', 'gray', 'mono']
export const LOOK_NAME: Record<Look, string> = { color: '彩色', gray: '灰階', mono: '單色' }

interface Display {
  look: Look
  glow: boolean
  crt: boolean
}

const KEY = 'ascii-ping.display'
export const display: Display = { look: 'color', glow: true, crt: false }
const listeners = new Set<() => void>()

/** 這台能不能開 CRT：手機、平板不行（見最上面） */
export function crtAllowed(): boolean {
  return !isHandheld()
}

function load(): void {
  let s: Partial<Display> = {}
  try {
    s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Display>
  } catch {
    // 私密瀏覽、被封鎖：用預設值
  }
  if (s.look && LOOKS.includes(s.look)) display.look = s.look
  if (typeof s.glow === 'boolean') display.glow = s.glow
  // 以前記下來「開」的、在電腦上還是開；沒記過的照預設（關）
  display.crt = s.crt === true && crtAllowed()
}

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(display))
  } catch {
    // 寫不進去就算了，只是下次要重選
  }
}

function changed(): void {
  save()
  for (const fn of listeners) fn()
}

/** 設定改了就呼叫 fn（例如更新按鈕上的字）；回傳取消的函式 */
export function onDisplay(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function cycleLook(): void {
  display.look = LOOKS[(LOOKS.indexOf(display.look) + 1) % LOOKS.length]
  changed()
}

export function toggleGlow(): void {
  display.glow = !display.glow
  changed()
}

export function toggleCrt(): void {
  if (!crtAllowed()) return
  display.crt = !display.crt
  changed()
}

load()

// ── 玩家選過的東西 ─────────────────────────────────────────────────
/** 玩哪一種：新手關、正式關卡、自由探索 */
export type Mode = 'train' | 'level' | 'free'
export const MODES: readonly Mode[] = ['train', 'level', 'free']

export interface Prefs {
  /** 畫質（ui/sonar-scene.ts 的 Quality；認不得的就當成沒選過） */
  quality: string
  /** 密度乘幾倍（記倍數，不記第幾個：以後多一種密度也不會跑掉） */
  density: number
  sound: boolean
  mode: Mode
  /** 遇過千眼了：怎麼躲只教第一次（ui/coach-text.ts 的 eyesLine） */
  met: boolean
  /** 被千眼咬過了：小眼睛怎麼甩掉也只教第一次（ui/coach-text.ts 的 tailLine） */
  tailed: boolean
  /** 幫過異文了：怎麼找牠弄丟的東西也只教第一次（ui/coach-text.ts 的 SEEK_KEYS） */
  helped: boolean
  /** 遇過井主了：怎麼躲、什麼時候撞也只教第一次（ui/coach-text.ts 的 DODGE_LINE、RAM_LINE） */
  lorded: boolean
  /** 解過夢了：轉盤怎麼按也只教第一次（ui/coach-text.ts 的 DREAM_LINE） */
  dreamed: boolean
  /** 撿過項鍊缺的眼睛了：它是誰的、帶著會怎樣也只教第一次（ui/coach-text.ts 的 GEM_LINE） */
  gemmed: boolean
  /** 夢沒有醒過了：燒起來的都是假的也只教第一次（ui/coach-text.ts 的 CURSE_LINE） */
  cursed: boolean
}

const PREFS_KEY = 'ascii-ping.prefs'

function loadPrefs(): Partial<Prefs> {
  try {
    const p: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')
    return p !== null && typeof p === 'object' ? (p as Partial<Prefs>) : {}
  } catch {
    return {}
  }
}

/** 選過的（沒選過的是 undefined） */
export const prefs: Readonly<Partial<Prefs>> = loadPrefs()

export function savePrefs(p: Partial<Prefs>): void {
  Object.assign(prefs, p)
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // 寫不進去就算了，只是下次要重選
  }
}
