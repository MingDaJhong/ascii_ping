/**
 * 進入點：建立聲納的畫面，每一格（requestAnimationFrame）更新，把鍵盤交給它（觸控的搖桿、按鈕在 ui/touch-ui.ts）。
 */
import './style.css'
import { FrameWatch, drawEvery } from './platform/calibrate'
import { initImmersive } from './platform/immersive'
import { initInputMode, inputMode, keyName } from './platform/input'
import { watchUpdates } from './platform/update'
import { SonarScene } from './ui/sonar-scene'

const MAX_FPS = 60 // 120 Hz 以上的螢幕也只畫大約 60 格（見 drawEvery()）

const app = document.getElementById('app')!
initInputMode()
// 手機、平板：第一次手指放開進全螢幕、鎖成橫的（瀏覽器可以的話）、螢幕不要自己變暗、擋掉長按選單
initImmersive(() => inputMode() === 'touch')
// 部署了新版本就用新的（加到主畫面的網頁 App 很容易一直開到快取的舊版，見 platform/update.ts）
// 先開始檢查再建畫面：萬一部署了一版一打開就壞掉的，也還換得到修好的那一版
let made: SonarScene | null = null
watchUpdates(() => made?.busy ?? false)
const scene = new SonarScene()
made = scene
app.append(scene.root)

addEventListener('keydown', (e) => {
  const name = keyName(e)
  if (name === null) return
  // 方向鍵按住會一直送 keydown（repeat）：只算第一次，但還是要擋掉捲動
  if (e.repeat) {
    if (name === 'left' || name === 'right' || name === 'up' || name === 'down' || name === 'space') e.preventDefault()
    return
  }
  if (scene.key(name)) e.preventDefault()
})
addEventListener('keyup', (e) => {
  const name = keyName(e)
  if (name !== null) scene.keyUp(name)
})
addEventListener('blur', () => scene.releaseAll())

// iOS Safari：擋掉雙指縮放（touch-action 擋不到 Safari 自己的縮放手勢）
document.addEventListener('gesturestart', (e) => e.preventDefault())
document.addEventListener('gesturechange', (e) => e.preventDefault())

const gaps = new FrameWatch(30)
let every = 1
let tick = 0
let prev = 0
const loop = (ts: number): void => {
  requestAnimationFrame(loop)
  if (prev > 0) gaps.push(ts - prev)
  prev = ts
  if (++tick % 30 === 0) every = drawEvery(gaps.median(), MAX_FPS)
  if (tick % every !== 0) return
  scene.frame(performance.now() / 1000)
}
requestAnimationFrame(loop)
