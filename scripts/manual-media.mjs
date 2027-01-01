/**
 * 說明頁（src/ui/manual.ts）的圖片、修船影片：開無頭 Chrome 跑真的遊戲，擺好場面拍下來，存到 src/assets/manual/。
 *
 * 為什麼用拍的：圖就是玩家會看到的畫面，不用另外畫；修船的影片用真的按鍵、手勢去修，規則、提示改了重拍一次就對得上。
 * 遊戲的畫面、修法、提示改了就重跑（只有 macOS：影片用系統的編碼器，manual-encode.swift）：
 *   pnpm manual            全部
 *   pnpm manual pics       只拍圖片（pnpm manual pics ice murk 只拍這幾張）
 *   pnpm manual clips      只錄影片（pnpm manual clips jam-kb）
 *
 * 時間是一格一格自己走的（不照真的時間）：拍得慢也不會掉格，每次拍出來都一樣
 */
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLIPS, PAGE, PICS } from './manual-scenes.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = process.env.OUT ?? path.join(ROOT, 'src/assets/manual')
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
/** 影片每秒幾格、同時開幾個 Chrome */
const FPS = 24
const JOBS = Number(process.env.JOBS ?? 4)
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-'))

/** 一個無頭 Chrome（除錯協定直接用 WebSocket 講，不用裝套件） */
async function browser(name) {
  const child = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(TMP, name)}`,
    '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const url = await new Promise((ok, no) => {
    let b = ''
    child.stderr.on('data', (d) => {
      b += d
      const m = /ws:\/\/\S+/.exec(b)
      if (m) ok(m[0])
    })
    setTimeout(() => no(new Error(`Chrome 開不起來：${b}`)), 20000).unref()
  })
  const pages = await (await fetch(`http://127.0.0.1:${new URL(url).port}/json`)).json()
  const ws = new WebSocket(pages.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((ok) => (ws.onopen = ok))
  let id = 0
  const wait = new Map()
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id) wait.get(m.id)?.(m)
    wait.delete(m.id)
  }
  const cdp = (method, params = {}) => new Promise((ok, no) => {
    wait.set(++id, (m) => (m.error ? no(new Error(`${method} ${m.error.message}`)) : ok(m.result)))
    ws.send(JSON.stringify({ id, method, params }))
  })
  const ev = async (x) => {
    const r = await cdp('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  await cdp('Page.enable')
  return { cdp, ev, close: () => { ws.close(); child.kill() } }
}

/** 打開遊戲、等載入好、裝上場面用的小工具（PAGE） */
async function open(b, base, query, size, css) {
  await b.cdp('Emulation.setDeviceMetricsOverride', { ...size, mobile: false })
  await b.cdp('Page.navigate', { url: `${base}?${query}&debug&pause&noping&hi=ascii&dens=2.5` })
  for (let k = 0; ; k++) {
    await new Promise((ok) => setTimeout(ok, 100))
    if (await b.ev(`!!globalThis.__sonar && !!document.querySelector('.loading')?.classList.contains('empty')`)) break
    if (k > 300) throw new Error('載入太久')
  }
  await b.ev(`(()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(css)};document.head.append(s)})()`)
  await b.ev(PAGE)
}

/** 拍 [左, 上, 寬] 那一塊（CSS 像素，高 = 寬 × ratio），存成 cssW × 螢幕倍率 那麼寬 */
async function shot(b, [x, y, width], ratio, cssW, format, quality) {
  const r = await b.cdp('Page.captureScreenshot', { format, quality, clip: { x, y, width, height: width * ratio, scale: cssW / width } })
  return Buffer.from(r.data, 'base64')
}

/** 拍的畫面開大一點：格子最小 2 像素，畫面越大一公尺分到越多格，縮小以後越細緻 */
const PIC = { width: 960, height: 540, deviceScaleFactor: 2 }
/** 存成多寬（像素） */
const PIC_W = 960
/** 圖片：儀表都藏起來（show 指定的圖標、轉盤留著），整個打亮一點（說明頁上是小圖，照遊戲的亮度看不清楚） */
const picCss = (p) => `.topbar,.hud>*,.touch,.result{visibility:hidden!important}*{animation:none!important}.stage canvas{filter:brightness(${p.lum ?? 1.7})}` +
  (p.show ? `.hud>${p.show}{visibility:visible!important;font-size:${p.mark ?? 1.6}em}.hud>${p.show} canvas{filter:brightness(1.7)}` : '')

async function pic(b, base, id) {
  const p = PICS[id]
  const size = p.size ? { ...PIC, width: p.size, height: (p.size * 9) / 16 } : PIC
  await open(b, base, p.q, size, picCss(p))
  const crop = await b.ev(`H.pic(${p.go.toString()}, ${9 / 16})`)
  fs.writeFileSync(path.join(OUT, `pic-${id}.webp`), await shot(b, crop, 9 / 16, PIC_W / PIC.deviceScaleFactor, 'webp', 80))
}

const CLIP = { width: 432, height: 243 }
/** 影片只留中間這一塊 [左, 上, 寬]：說明頁上很小，船、提示要大才看得清楚（manual-clip.css 的 --x、--y、--b 跟著改） */
const NEAR = [46, 11, 340]
const CLIP_W = 960
/**
 * 電腦的影片畫面開大幾倍（鍵帽、說明的字跟著放大，manual-clip.css 的 --z）：儀表一格的大小是固定的（ui/ascii-panel.ts 的 CELL），
 * 432 像素寬的畫面上比遊戲裡粗三倍，糊成一團、分不出方向鍵是上下左右
 */
const KB_ZOOM = 3

async function clip(b, base, id) {
  const c = CLIPS[id]
  const touch = id.endsWith('-touch')
  const z = touch ? 1 : KB_ZOOM
  const size = { width: CLIP.width * z, height: CLIP.height * z, deviceScaleFactor: CLIP_W / NEAR[2] / z }
  await open(b, base, c.q, size, `:root { --z: ${z}; }\n${fs.readFileSync(path.join(ROOT, 'scripts/manual-clip.css'), 'utf8')}`)
  await b.ev(`void H.clip(${c.go.toString()}, ${touch}, ${JSON.stringify(c.opt ?? {})})`)
  const dir = path.join(TMP, id)
  fs.mkdirSync(dir)
  let n = 0
  while (await b.ev(`H.next(${1 / FPS})`)) {
    fs.writeFileSync(path.join(dir, `${String(n++).padStart(4, '0')}.jpg`), await shot(b, NEAR.map((v) => v * z), CLIP.height / CLIP.width, NEAR[2] * z, 'jpeg', 92))
    if (n > FPS * 40) throw new Error(`${id}：超過 40 秒還沒修好`)
  }
  const poster = Math.floor(n * (c.poster ?? 0.3))
  execFileSync(path.join(TMP, 'encode'), [dir, `${dir}.mp4`, String(FPS), String(c.kbps ?? 600), String(poster), path.join(OUT, `clip-${id}.jpg`)], { stdio: 'inherit' })
  // 先編在暫存的資料夾再搬過去：編碼器會在旁邊留下暫存檔
  fs.copyFileSync(`${dir}.mp4`, path.join(OUT, `clip-${id}.mp4`))
  return n / FPS
}

const [kind = 'all', ...only] = process.argv.slice(2)
const pick = (all) => Object.keys(all).filter((k) => only.length === 0 || only.some((o) => k === o || k.startsWith(`${o}-`)))
const todo = [
  ...(kind === 'clips' ? [] : pick(PICS).map((id) => [pic, id])),
  ...(kind === 'pics' ? [] : pick(CLIPS).map((id) => [clip, id])),
]
todo.reverse() // 最長的（破洞的影片）先錄，最後才不會只剩它一個在跑
fs.mkdirSync(OUT, { recursive: true })
if (todo.some(([fn]) => fn === clip)) execFileSync('swiftc', ['-O', path.join(ROOT, 'scripts/manual-encode.swift'), '-o', path.join(TMP, 'encode')], { stdio: 'inherit' })
const site = path.join(TMP, 'site')
execFileSync('pnpm', ['exec', 'vite', 'build', '--outDir', site, '--logLevel', 'error'], { cwd: ROOT, stdio: 'inherit' })
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }
const srv = http.createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname
  const f = path.join(site, path.normalize(p === '/' ? '/index.html' : p))
  if (!fs.existsSync(f)) return r.writeHead(404).end()
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f))
}).listen(0, '127.0.0.1')
await new Promise((ok) => srv.once('listening', ok))
const base = `http://127.0.0.1:${srv.address().port}/`
let bad = 0
await Promise.all(Array.from({ length: Math.min(JOBS, todo.length) }, async (_, i) => {
  const b = await browser(`chrome${i}`)
  for (let job; (job = todo.shift());) {
    const [fn, id] = job
    try {
      const sec = await fn(b, base, id)
      console.log(`${fn.name} ${id}${sec ? ` ${sec.toFixed(1)} 秒` : ''}`)
    } catch (e) {
      bad++
      console.error(`${fn.name} ${id} 失敗：${e.message}`)
    }
  }
  b.close()
}))
srv.close()
srv.closeAllConnections() // Chrome 的連線還掛著，不關的話程式不會結束
await new Promise((ok) => setTimeout(ok, 500)) // 等 Chrome 關好才刪得掉它的資料夾
fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
process.exit(bad > 0 ? 1 : 0)
