/**
 * 介面上的異文字（對話的提示、船況那一行、海圖、成績卡）：字型沒有，用 SVG 畫，線條跟畫面上的外星字是同一份（core/hifi.ts）
 */
import { GLYPH_INDEX, GLYPHS } from '../core/hifi'

/** 第幾個字 → SVG 的線條（寬 1、高 2） */
const paths = new Map<number, string>()
function pathOf(n: number): string {
  let d = paths.get(n)
  if (d !== undefined) return d
  d = ''
  const { polys = [], dots = [] } = GLYPHS[GLYPH_INDEX.get(`rune${n}`)!].proc!
  const f = (v: number): string => v.toFixed(3)
  for (const p of polys) {
    for (let k = 0; k < p.length; k += 2) d += `${k ? 'L' : 'M'}${f(p[k])} ${f(2 * p[k + 1])}`
    d += 'Z'
  }
  for (const [x, y, r] of dots) d += `M${f(x - r)} ${f(2 * y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
  paths.set(n, d)
  return d
}

const NS = 'http://www.w3.org/2000/svg'

/** 一個字；換字才碰 DOM */
export class RuneEl {
  readonly el = document.createElementNS(NS, 'svg')
  private readonly path = document.createElementNS(NS, 'path')
  private n = -1

  constructor() {
    this.el.setAttribute('viewBox', '0 0 1 2')
    this.el.append(this.path)
  }

  /** n < 0：不畫 */
  set(n: number): void {
    if (n === this.n) return
    this.n = n
    this.path.setAttribute('d', n < 0 ? '' : pathOf(n))
  }
}

/** 記著上一次寫的 class：沒變就不碰 DOM。was：el 一開始就帶著的樣子（一開始藏著的是 off） */
export class State {
  private was: string
  private readonly el: Element
  private readonly base: string

  constructor(el: Element, base: string, was = '') {
    this.el = el
    this.base = base
    this.was = was
  }

  set(s: string): void {
    if (s === this.was) return
    this.was = s
    this.el.setAttribute('class', s ? `${this.base} ${s}` : this.base)
  }
}
