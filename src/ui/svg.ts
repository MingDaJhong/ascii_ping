/** 解夢的轉盤（lord-mark.ts）用的 SVG 小工具。搶修的儀表是用字元畫的（ascii-panel.ts），只借這裡的 TAU */
import { h } from './stage'

const NS = 'http://www.w3.org/2000/svg'
export const TAU = Math.PI * 2

export const svg = (tag: string, attrs: Record<string, string>): SVGElement => {
  const el = document.createElementNS(NS, tag)
  for (const k in attrs) el.setAttribute(k, attrs[k])
  return el
}

/** 第 u 圈（正上方是 0，順時針）、離中間 r 的點 */
export const at = (u: number, r: number): string => `${(r * Math.sin(u * TAU)).toFixed(3)} ${(-r * Math.cos(u * TAU)).toFixed(3)}`

/** 轉盤的一層（1em = 圈的半徑的十分之一）：跟轉盤一樣大的正方形，中間在轉盤的正中間 */
export const layer = (cls: string, ...kids: SVGElement[]): HTMLElement => {
  const el = svg('svg', { viewBox: '-12 -12 24 24' })
  el.append(...kids)
  return h('div', { class: `dl ${cls}` }, el as unknown as HTMLElement)
}
