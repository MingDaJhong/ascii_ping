/**
 * 選關（選單裡換一頁，跟加到主畫面的步驟一樣）：新手關、正式關卡、自由探索，各寫一行是什麼、最佳紀錄。
 * 現在玩的那一種標出來；玩到一半要換的話，那一顆要再按一次確定（sonar-scene.ts 的 sure()）
 */
import { LEVEL_1, TRAINING } from '../core/level/plan'
import { bindTap } from '../platform/input'
import { bestOf } from '../platform/records'
import { loadSave } from '../platform/save'
import type { Mode } from '../platform/settings'
import { clock, starText } from './result-card'
import { h, setText } from './stage'

export const MODE_NAME: Record<Mode, string> = { train: TRAINING.name, level: LEVEL_1.name, free: '自由探索' }
const LEAD: Record<Mode, string> = {
  train: '第一次玩從這裡開始：邊開邊教，五分鐘左右',
  level: '每次地形都不一樣：熱泉、火山、冰層、濁水，十幾分鐘',
  free: '沒有終點、不會壞，放著也會自己開',
}

interface Item {
  mode: Mode
  btn: HTMLElement
  name: HTMLElement
  best: HTMLElement
  lead: HTMLElement
}

export class LevelPick {
  readonly el: HTMLElement
  private readonly items: Item[] = []

  constructor(pick: (m: Mode) => void, back: () => void) {
    const list = h('div', { class: 'lp-list' })
    for (const mode of ['train', 'level', 'free'] as const) {
      const name = h('span', { class: 'lp-name' })
      const best = h('span', { class: 'lp-best' })
      const lead = h('span', { class: 'lp-lead' })
      const btn = h('button', { class: 'mbtn lp' }, h('span', { class: 'lp-top' }, name, best), lead)
      bindTap(btn, () => pick(mode))
      list.append(btn)
      this.items.push({ mode, btn, name, best, lead })
    }
    const backBtn = h('button', { class: 'mbtn main' }, '返回')
    bindTap(backBtn, back)
    this.el = h('div', { class: 'mpick' }, h('div', { class: 'mtitle' }, '選關'), list, backBtn)
  }

  /** now：現在玩的那一種；sure：按了一次、等著確定的那一種；again、drop：那時候按鈕上寫什麼、會不見什麼 */
  sync(now: Mode, sure: Mode | null, again: string, drop: string): void {
    const kept = now === 'level' ? null : loadSave()
    for (const o of this.items) {
      const b = o.mode === 'free' ? null : bestOf(o.mode === 'train' ? TRAINING.id : LEVEL_1.id)
      setText(o.name, sure === o.mode ? again : MODE_NAME[o.mode])
      setText(o.best, sure === o.mode ? drop : b ? `${starText(b.stars)} ${clock(b.time)}` : null)
      // 正式關卡玩到一半去玩別的：回來從記住的那座信標接著開
      setText(o.lead, o.mode === 'level' && kept ? `從第 ${kept.p.k + 1} 座信標接著開（地形 #${kept.seed}）` : LEAD[o.mode])
      o.btn.classList.toggle('sure', sure === o.mode)
      o.btn.classList.toggle('now', now === o.mode)
    }
  }
}
