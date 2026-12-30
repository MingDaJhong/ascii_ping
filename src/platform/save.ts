/**
 * 關卡玩到一半的進度（localStorage）：開進沿路的信標就存一次，下次打開（重新整理、手機把背景的網頁收掉）從那裡接著開。
 * 為什麼要有：一關十幾分鐘，手機切出去回個訊息，回來網頁常常已經重新載入，以前整關就不見了。
 * 只記一份：正式關卡最近的那一局（新手關很短，沒有信標；自由探索沒有進度）。
 * 過關、從頭開始、換地形就丟掉
 */
import type { Progress } from '../core/level/progress'

export interface Saved {
  /** 地形 */
  seed: number
  p: Progress
}

const KEY = 'ascii-ping.save'

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const nums = (v: unknown): v is number[] => Array.isArray(v) && v.every(num)

/** 異文幫到哪裡（這一關沒有牠、舊的存檔沒有這一項也算對） */
function validYiwen(v: unknown): boolean {
  if (v === undefined) return true
  const y = v as Partial<NonNullable<Progress['yiwen']>> | null
  return !!y && [y.lines, y.tossed, y.held].every(num) && [y.given, y.found].every(nums) && typeof y.open === 'boolean'
}

/** 井主（跟上面一樣，沒有也算對） */
function validLord(v: unknown): boolean {
  if (v === undefined) return true
  const y = v as Partial<NonNullable<Progress['lord']>> | null
  return !!y && [y.san, y.booze, y.grudge, y.hits ?? 0].every(num) && typeof y.over === 'boolean' &&
    (y.gem === undefined || (num(y.gem) && y.gem >= 1 && y.gem <= 4)) && (y.nest === undefined || (nums(y.nest) && y.nest.length === 2))
}

/** 存的東西看得懂嗎（別的版本、被改壞的都當成沒有） */
function valid(v: unknown): v is Saved {
  const s = v as Partial<Saved> | null
  const p = s?.p as Partial<Progress> | undefined
  return !!s && !!p && num(s.seed) && s.seed >= 1 &&
    [p.k, p.x, p.y, p.t, p.dent, p.belly, p.wear, p.plates, p.total, p.repaired, p.blackouts, p.shutdowns, p.wrecks, p.mauls, p.shocks].every(num) &&
    [p.taken, p.found, p.seen, p.bites, p.dead ?? []].every(nums) && typeof p.light === 'boolean' && typeof p.autoPing === 'boolean' && validYiwen(p.yiwen) && validLord(p.lord)
}

/** 上次的進度（沒有、看不懂是 null） */
export function loadSave(): Saved | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return valid(v) ? v : null
  } catch {
    // 私密瀏覽、被封鎖：當成沒有
    return null
  }
}

export function putSave(s: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // 寫不進去就算了，只是下次要從頭開始
  }
}

export function dropSave(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // 不能用：本來就沒有
  }
}
