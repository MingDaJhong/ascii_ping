import { describe, expect, it } from 'vitest'
import { ASPECT } from '../src/core/grid'
import { fitGrid, SPARE, type FitOptions } from '../src/platform/screen'

/** 四種密度，跟 sonar-scene.ts 給 Stage 的設定一樣 */
const DENS = [1, 1.5, 2, 2.5]
const opt = (d: number): FitOptions => ({ maxCols: Math.round(220 * d), maxRows: Math.round(90 * d), minCell: 5 / d })

/** 常用的視窗：寬、高（CSS 像素）、一個 CSS 像素是幾個實體像素 */
const VIEWS: [name: string, w: number, h: number, dpr: number][] = [
  ['1080p', 1920, 1080, 1],
  ['1080p 的瀏覽器視窗', 1920, 945, 1],
  ['1080p、Windows 縮放 125%', 1536, 864, 1.25],
  ['1080p、Windows 縮放 150%', 1280, 720, 1.5],
  ['2K', 2560, 1440, 1],
  ['2K 的瀏覽器視窗', 2560, 1300, 1],
  ['2K、Windows 縮放 125%', 2048, 1152, 1.25],
  ['2K、網頁放大 110%', 2327, 1309, 1.1],
  ['4K', 3840, 2160, 1],
  ['4K、縮放 150%', 2560, 1440, 1.5],
  ['5K', 2560, 1440, 2],
  ['6K', 3008, 1692, 2],
  ['MacBook Air 的瀏覽器視窗', 1276, 815, 2],
  ['MacBook Pro 14', 1512, 982, 2],
  ['MacBook Pro 16', 1728, 1117, 2],
  ['1366 寬的筆電', 1366, 768, 1],
  ['1440 寬的筆電', 1440, 900, 1],
  ['1680 寬的筆電', 1680, 1050, 1],
  ['超寬', 3440, 1440, 1],
  ['兩個 2K 那麼寬', 5120, 1440, 1],
  ['直的 1080p', 1080, 1920, 1],
  ['小視窗', 800, 600, 1],
  ['iPhone SE', 667, 375, 2],
  ['iPhone', 844, 390, 3],
  ['Android', 915, 412, 2.625],
  ['iPad', 1180, 820, 2],
]

/** 每一種視窗 × 每一種密度 */
function each(f: (name: string, w: number, h: number, dpr: number, d: number) => void): void {
  for (const [name, w, h, dpr] of VIEWS) for (const d of DENS) f(`${name}（${w} × ${h} @${dpr}）、密度 ${d}×`, w, h, dpr, d)
}

describe('格子多大（fitGrid）', () => {
  it('常用的視窗都鋪滿、沒有黑邊，超出去的不到一格（以前欄數卡死在上限，電腦上兩邊幾乎都有黑邊）', () => {
    each((name, w, h, dpr, d) => {
      const g = fitGrid(w, h, dpr, opt(d))
      expect(g.cols * g.cw, `${name} 左右`).toBeGreaterThanOrEqual(w * dpr)
      expect(g.rows * g.ch, `${name} 上下`).toBeGreaterThanOrEqual(h * dpr)
      expect((g.cols - 1) * g.cw, `${name} 多畫了一欄`).toBeLessThan(w * dpr)
      expect((g.rows - 1) * g.ch, `${name} 多畫了一列`).toBeLessThan(h * dpr)
    })
  })

  it('格子是整數個實體像素、高是寬的兩倍（不然字會糊）；欄、列最多比上限多兩成（再多會變慢）', () => {
    each((name, w, h, dpr, d) => {
      const o = opt(d)
      const g = fitGrid(w, h, dpr, o)
      expect(Number.isInteger(g.cw), name).toBe(true)
      expect(g.ch, name).toBe(g.cw * ASPECT)
      expect(g.cols, name).toBeLessThanOrEqual(Math.ceil(o.maxCols * SPARE))
      expect(g.rows, name).toBeLessThanOrEqual(Math.ceil(o.maxRows * SPARE))
    })
  })

  it('密度調高：格子不會變少、字不會變大', () => {
    for (const [name, w, h, dpr] of VIEWS) {
      const g = DENS.map((d) => fitGrid(w, h, dpr, opt(d)))
      for (let k = 1; k < g.length; k++) {
        expect(g[k].cols, `${name} ${DENS[k]}×`).toBeGreaterThanOrEqual(g[k - 1].cols)
        expect(g[k].rows, `${name} ${DENS[k]}×`).toBeGreaterThanOrEqual(g[k - 1].rows)
        expect(g[k].cw, `${name} ${DENS[k]}×`).toBeLessThanOrEqual(g[k - 1].cw)
      }
    }
  })

  it('除不盡的多畫幾欄，字的大小不變；要多超過兩成才把格子放大一個像素', () => {
    // 以前是 550 欄，左右各空 176、180 個實體像素
    expect(fitGrid(1276, 815, 2, opt(2.5))).toEqual({ cols: 638, rows: 204, cw: 4, ch: 8 })
    expect(fitGrid(2560, 1440, 1, opt(2.5))).toEqual({ cols: 640, rows: 180, cw: 4, ch: 8 })
    // 一格想要 2.48 個像素：取 2 的話要 683 欄（多兩成四），所以取 3
    expect(fitGrid(1366, 768, 1, opt(2.5))).toEqual({ cols: 456, rows: 128, cw: 3, ch: 6 })
  })

  it('README 的密度表：2560 × 1289 的視窗，四種密度各幾格', () => {
    expect(DENS.map((d) => fitGrid(2560, 1289, 1, opt(d))).map((g) => `${g.cols} × ${g.rows}`))
      .toEqual(['233 × 59', '366 × 93', '512 × 129', '640 × 162'])
  })

  it('固定格數的（fixed）只縮放：不多畫，也不超出去', () => {
    for (const [w, h, dpr] of [[1276, 815, 2], [667, 375, 2], [200, 100, 1]]) {
      const g = fitGrid(w, h, dpr, { ...opt(1), fixed: { cols: 60, rows: 20 } })
      expect([g.cols, g.rows]).toEqual([60, 20])
      expect(g.cols * g.cw).toBeLessThanOrEqual(w * dpr)
      expect(g.rows * g.ch).toBeLessThanOrEqual(h * dpr)
    }
  })
})
