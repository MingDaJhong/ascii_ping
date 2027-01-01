/**
 * 量每一格要畫多久（Node 裡，不含 WebGL）：
 *   pnpm bench [寬] [高] [格數]
 * 先跑 20 秒讓聲納掃過一輪，再連續畫幾格，印出每個步驟的平均時間。環境變數 SEED=地形、T=先跑幾秒、
 * LEVEL=1 關卡（種子 1）、AT=250 放到路線上 250 公尺的地方（停在那裡，例如火山旁邊）、
 * YAW=60 潛水艇一直轉在某個偏航角（度；轉身的時候整艘每個取樣點現算，比平常查表重）、
 * FAULT=tangle,ice=0.6 讓它故障（關卡）、SEV=2 嚴重程度（預設 3）、
 * LORD=2 放到井主的井裡，牠在旁邊（4 是解夢；2、6、7、8、13、22、27、32 關才有合適的井）、
 * LEAN=1 解夢背後的火跟玩的時候一樣省著算（不寫是整張算完）、
 * LITE=1 簡化的地形（手機用）
 */
import { Classic } from '../src/core/classic'
import { Grid } from '../src/core/grid'
import { HiFrame, HiStyle, PRESETS, procCover, GLYPHS } from '../src/core/hifi'
import { SN } from '../src/core/field'
import { Renderer } from '../src/core/render'
import { World } from '../src/core/world'
import { LEVEL_1, planLevel } from '../src/core/level/plan'

const W = Number(process.argv[2] ?? 220)
const H = Number(process.argv[3] ?? 56)
const N = Number(process.argv[4] ?? 120)
const dens = Number(process.env.DENS ?? Math.max(1, W / 220))
const lv = process.env.LEVEL ? Number(process.env.LEVEL) : NaN
const lite = process.env.LITE === '1'
const lord = Number(process.env.LORD ?? 0)
const world = Number.isNaN(lv) ? new World(Number(process.env.SEED ?? 1), 0, undefined, false, lite) : new World(lv, 0, planLevel(lv, LEVEL_1, lord > 0 || undefined), false, lite)
if (world.level && process.env.AT) {
  const p = { x: 0, y: 0 }
  world.level.pointAt(Number(process.env.AT), p)
  world.teleport(p.x, p.y, world.level.faceAt(Number(process.env.AT)))
}
if (lord > 0 && world.level?.lord) {
  const p = { x: 0, y: 0 }
  world.level.pointAt(world.level.lordAt(lord), p)
  world.teleport(p.x, p.y, world.level.faceAt(world.level.lordAt(lord)))
  world.level.lord.debug(world, lord)
}
const r = new Renderer()
r.lean = process.env.LEAN === '1'
r.render(world, W, H, dens)
const T = Number(process.env.T ?? 20)
while (world.t < T) world.step(1 / 60)
const sev = Number(process.env.SEV ?? 3)
if (process.env.FAULT) world.debugFault(process.env.FAULT, sev)
const grid = new Grid(W, H, true)
const classic = new Classic(null)
// 精緻模式：Node 量不到字型，只有自己畫的字（點字、方塊）有形狀；其他的字當成空的，只看花多久
const covers = new Float32Array(GLYPHS.length * SN)
GLYPHS.forEach((g, k) => { if (g.proc) covers.set(procCover(g.proc), k * SN) })
const styles = PRESETS.map((p) => new HiStyle(p, covers))
const hf = new HiFrame(W, H)
const pal = new Uint8Array(256 * 3).fill(200)
let tr = 0
let tc = 0
const th = new Float64Array(styles.length)
r.times.fill(0)
const yaw = process.env.YAW ? (Number(process.env.YAW) * Math.PI) / 180 : NaN
for (let k = 0; k < N; k++) {
  world.step(1 / 60)
  // 故障會被修好、會自己恢復：一直維持
  if (process.env.FAULT) world.debugFault(process.env.FAULT, sev)
  if (!Number.isNaN(yaw)) {
    world.sub.k = Math.cos(yaw)
    world.sub.kz = Math.sin(yaw)
  }
  const a = performance.now()
  const f = r.render(world, W, H, dens)
  const b = performance.now()
  classic.toGrid(f, true, grid)
  const c = performance.now()
  tr += b - a
  tc += c - b
  styles.forEach((st, i) => {
    const d = performance.now()
    st.paint(f, pal, 'color', hf)
    th[i] += performance.now() - d
  })
}
const ms = (x: number): string => (x / N).toFixed(2)
console.log(`${W}×${H}（密度 ${dens}）每格：畫 ${ms(tr)} ms、原本挑字 ${ms(tc)} ms、` + styles.map((st, i) => `${st.preset.key} ${ms(th[i])}`).join('、'))
console.log('畫的步驟（最後的平滑值）：' + Array.from(r.times, (t, i) => `${Renderer.TIME_NAMES[i]} ${t.toFixed(2)}`).join('、'))
