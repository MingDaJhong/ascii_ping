/**
 * 在終端機印出某一格（不用開瀏覽器，可以精準看構圖）：
 *   pnpm frame [秒] [寬] [高]
 * 環境變數：SEED=地形的種子、X=潛水艇從哪裡出發、DENS=密度（海雪多寡）、
 *   SHOW=mat 印材質（每種東西一個字母）、SHOW=obj 印海水／岩石／潛水艇／火山彈 o／千眼 @／異文 %／井主 &、NOPING=1 不發聲納、NOLIGHT=1 關探照燈
 *   LEVEL=7 關卡（種子 7）：照路線開的自動駕駛（RouteBot）開到第幾秒；AT=400 直接放到路線上 400 公尺的地方；HOLD=1 停在原地
 *   EYES=1 直接放到第 1 隻千眼的地盤前面（同一關有兩隻的話 EYES=2 是第二隻）
 *   YIWEN=1 直接放到異文的大廳前面；2 話說完了、3 三件遺物都帶在船上、4 都還牠了等著開砲、5 洞打開了（船放在牠面前）、6 千眼追進來被牠消滅
 *   LORD=1 井主（還沒放進關卡，寫了才有；2、6、7、8、13、22、27、32 關有合適的井）：直接放到牠的井口；2 牠已經在旁邊、3 快瘋了、4 解夢、5 帶著千眼的小孩遇到牠，送船、
 *     7 沒解開，夢沒有醒、8 沒解開，船被拍碎、9 解開了，放你走、10 千眼的育嬰房的洞口、11 帶著小孩到井口、12 千眼的媽媽趕走牠、13 夢沒有醒，在井的出口前面（10、12 只有 7、13、22、53、77、86 關有）
 *   FACE=-1 船頭朝左（配 HOLD=1：停在原地看朝左的樣子）
 *   YAW=60 把潛水艇轉到某個偏航角（度：0 朝右、90 船頭正對鏡頭、180 朝左、-90 船尾正對鏡頭），看轉身轉到一半的樣子
 *   FAULT=tangle,ice=0.6 最後讓它故障（關卡；shock 過載斷電、volt=0.9 電壓先設好）、SEV=3 嚴重程度
 *   NOORE=1 拿掉關卡的礦脈區（同一個畫面跟有礦石的比回波）
 *   LITE=1 簡化的地形（手機用）
 */
import { Classic } from '../src/core/classic'
import { Grid, MAT } from '../src/core/grid'
import { OBJ, SX, SY } from '../src/core/field'
import { Renderer } from '../src/core/render'
import { World } from '../src/core/world'
import { RouteBot } from '../src/core/level/level'
import { LEVEL_1, type LevelPlan, planLevel } from '../src/core/level/plan'

const t = Number(process.argv[2] ?? 2)
const W = Number(process.argv[3] ?? 160)
const H = Number(process.argv[4] ?? 48)
const lv = process.env.LEVEL ? Number(process.env.LEVEL) : NaN
const plan = (): LevelPlan => planLevel(lv, LEVEL_1, !!process.env.LORD || undefined)
const world = Number.isNaN(lv)
  ? new World(Number(process.env.SEED ?? 1), Number(process.env.X ?? 0), undefined, false, process.env.LITE === '1')
  : new World(lv, 0, process.env.NOORE ? { ...plan(), ores: [] } : plan(), false, process.env.LITE === '1')
const bot = world.level ? new RouteBot(world.level) : null
const at = process.env.EYES ? (world.level?.eyesAt(Number(process.env.EYES) - 1) ?? NaN) :
  process.env.YIWEN ? (world.level?.yiwenAt() ?? NaN) : process.env.LORD ? (world.level?.lordAt(Number(process.env.LORD)) ?? NaN) : Number(process.env.AT || NaN)
if (world.level && !Number.isNaN(at)) {
  const p = { x: 0, y: 0 }
  world.level.pointAt(at, p)
  world.teleport(p.x, p.y, world.level.faceAt(at))
  bot!.s = at
}
if (process.env.YIWEN) world.level?.yiwen?.debug(world, Number(process.env.YIWEN))
if (process.env.LORD) world.level?.lord?.debug(world, Number(process.env.LORD))
if (process.env.FACE) world.teleport(world.sub.x, world.sub.y, Number(process.env.FACE))
if (process.env.NOPING) world.autoPing = false
if (process.env.NOLIGHT) world.sub.light = false
const r = new Renderer()
r.render(world, W, H) // 先算一次：世界要知道畫面看得到多寬（鏡頭往前看多少）
const dt = 1 / 60
const s0 = performance.now()
while (world.t < t - 1e-9) {
  if (!process.env.HOLD) bot?.drive(world)
  world.step(Math.min(dt, t - world.t))
}
if (process.env.YAW) {
  const a = (Number(process.env.YAW) * Math.PI) / 180
  world.sub.k = Math.cos(a)
  world.sub.kz = Math.sin(a)
}
if (process.env.FAULT) world.debugFault(process.env.FAULT, Number(process.env.SEV ?? 2))
const s1 = performance.now()
const f = r.render(world, W, H, Number(process.env.DENS ?? 1))
const s2 = performance.now()

if (process.env.SHOW === 'mat' || process.env.SHOW === 'obj') {
  const names = Object.keys(MAT)
  const LETTERS = ' wsSiBRWEeKkHhPGpngrDLuF*TIfVvxaztlObd5o$cqZQyCM1234&%@+YjAU'
  const lines: string[] = []
  for (let j = 0; j < H; j++) {
    let line = ''
    for (let i = 0; i < W; i++) {
      const q = j * W + i
      if (process.env.SHOW === 'obj') {
        const k = j * SY * f.SW + i * SX
        line += f.so[k] === OBJ.SUB ? '#' : f.so[k] === OBJ.ROCK ? ':' : f.so[k] === OBJ.BOMB ? 'o' : f.so[k] === OBJ.BEAST ? '@' : f.so[k] === OBJ.ALIEN ? '%' : f.so[k] === OBJ.LORD ? '&' : ' '
      } else line += f.val[q] < 0.03 ? ' ' : LETTERS[f.mat[q]] ?? '?'
    }
    lines.push(line)
  }
  console.log(lines.join('\n'))
  if (process.env.SHOW === 'mat') console.log(names.map((n, k) => `${LETTERS[k]}=${n}`).join(' '))
} else {
  const grid = new Grid(W, H, false)
  new Classic(null).toGrid(f, false, grid)
  console.log(grid.lines().join('\n'))
}
const s = world.sub
console.log(
  `t=${world.t.toFixed(2)} ${W}x${H} view ${world.viewW.toFixed(0)} m  模擬 ${(s1 - s0).toFixed(0)} ms  畫 ${(s2 - s1).toFixed(1)} ms` +
  `  pings=${world.pings.length} 潛水艇=(${s.x.toFixed(1)}, ${s.y.toFixed(1)}) v=${s.vx.toFixed(2)} 地形塊=${world.terrain.size}`,
)
