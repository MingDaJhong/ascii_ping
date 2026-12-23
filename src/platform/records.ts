/**
 * 最佳紀錄（localStorage）：每一種關卡（LevelDef.id）各記最快幾秒、最多幾顆星、過關幾次。
 * 地形每一局不一樣，但是同一種關卡一樣長、危險差不多，時間還是比得出來。
 * 最快、最多星分開記：趕時間的那一次通常沒有去打撈
 */
import type { Result } from '../core/level/score'
import { starCount } from '../core/level/score'

export interface Best {
  time: number
  stars: number
  runs: number
}

const KEY = 'ascii-ping.records'

function load(): Record<string, Best> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return v !== null && typeof v === 'object' ? (v as Record<string, Best>) : {}
  } catch {
    // 私密瀏覽、被封鎖：當成沒有紀錄
    return {}
  }
}

const all = load()

/** 這一種關卡的最佳紀錄（沒過關過、記壞了是 null） */
export function bestOf(id: string): Best | null {
  const b = all[id]
  return b && Number.isFinite(b.time) && Number.isFinite(b.stars) ? b : null
}

/** 記下這一次；回傳是不是破了自己的時間、星數紀錄（第一次過關不算破紀錄） */
export function saveResult(r: Result): { time: boolean; stars: boolean } {
  const old = bestOf(r.id)
  const n = starCount(r)
  all[r.id] = {
    time: old ? Math.min(old.time, r.time) : r.time,
    stars: old ? Math.max(old.stars, n) : n,
    runs: (old?.runs ?? 0) + 1,
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // 寫不進去就算了，只是下次看不到
  }
  return { time: old !== null && r.time < old.time, stars: old !== null && n > old.stars }
}
