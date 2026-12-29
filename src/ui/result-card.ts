/**
 * 過關的成績（抵達據點的時候，畫面中間一張卡片）：三顆星各看一件事（core/level/score.ts），
 * 每一顆寫清楚差在哪裡，才知道下一次要改什麼；底下是最佳紀錄、接下來要做什麼。
 * 幫過異文的話多一個牠的字（不是第四顆星：沒遇到牠的關卡不會少一顆）。
 * 過關那一刻建一次，之後不動
 */
import { type Result, STAR_NAME, starCount } from '../core/level/score'
import type { Best } from '../platform/records'
import { bindTap } from '../platform/input'
import { RuneEl } from './rune'
import { h, setText } from './stage'

/** 秒 → 分:秒 */
export const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
export const starText = (n: number): string => '★'.repeat(n) + '☆'.repeat(3 - n)

export interface ResultActions {
  next: () => void
  again: () => void
  pick: () => void
}

export class ResultCard {
  readonly el: HTMLElement
  private readonly title = h('div', { class: 'mtitle' })
  private readonly stars = h('div', { class: 'rstars' })
  private readonly rows: { row: HTMLElement; star: HTMLElement; val: HTMLElement }[] = []
  private readonly rune = new RuneEl()
  private readonly stamp = h('div', { class: 'rstamp empty' }, this.rune.el, h('span', {}, '異文記得你'))
  private readonly foot = h('div', { class: 'rfoot' })
  private readonly nextBtn = h('button', { class: 'mbtn main' })
  private readonly againBtn = h('button', { class: 'mbtn' })
  private readonly pickBtn = h('button', { class: 'mbtn' }, '選關')

  constructor(act: ResultActions) {
    const list = h('div', { class: 'rlist' })
    for (const name of STAR_NAME) {
      const star = h('span', { class: 'rs' })
      const val = h('span', { class: 'rv' })
      const row = h('div', { class: 'rrow' }, star, h('span', { class: 'rk' }, name), val)
      list.append(row)
      this.rows.push({ row, star, val })
    }
    this.el = h('div', { class: 'result empty', 'aria-live': 'polite' },
      this.title, this.stars, list, this.stamp, this.foot, h('div', { class: 'mbtns' }, this.nextBtn, this.againBtn, this.pickBtn))
    bindTap(this.nextBtn, act.next)
    bindTap(this.againBtn, act.again)
    bindTap(this.pickBtn, act.pick)
  }

  /** best：記進這一次以前的最佳紀錄（null = 第一次過關）；fresh：這一次破了什麼紀錄 */
  show(r: Result, best: Best | null, fresh: { time: boolean; stars: boolean }, blackouts: number): void {
    const train = r.id === 'train'
    setText(this.title, train ? '新手關完成' : '抵達據點')
    setText(this.stars, starText(starCount(r)))
    const vals = [
      `${clock(r.time)}（${clock(r.par)} 以內）`,
      r.breaches === 0 ? '沒有破洞' : `破洞 ${r.breaches} 次${blackouts > 0 ? `，斷電 ${blackouts} 次` : ''}`,
      `${r.loot}／${r.lootAll} 箱（${r.lootNeed} 箱以上）`,
    ]
    this.rows.forEach((o, i) => {
      o.row.classList.toggle('on', r.stars[i])
      setText(o.star, r.stars[i] ? '★' : '☆')
      setText(o.val, vals[i])
    })
    this.stamp.classList.toggle('empty', r.stamp < 0)
    this.rune.set(r.stamp)
    const parts = [`故障 ${r.faults} 次`]
    if (fresh.time) parts.push('最快紀錄！')
    if (fresh.stars) parts.push('最多星紀錄！')
    if (best && !fresh.time) parts.push(`最快 ${clock(best.time)}`)
    if (best && !fresh.stars) parts.push(`最多 ${starText(best.stars)}`)
    setText(this.foot, parts.join('　'))
    this.el.classList.remove('empty')
  }

  /** 按鈕上的字：鍵盤的時候寫快捷鍵 */
  label(train: boolean, kb: boolean): void {
    setText(this.nextBtn, (train ? '開始正式關卡' : '下一個地形') + (kb ? '（N）' : ''))
    setText(this.againBtn, '再玩一次' + (kb ? '（R）' : ''))
  }

  hide(): void {
    this.el.classList.add('empty')
  }
}
