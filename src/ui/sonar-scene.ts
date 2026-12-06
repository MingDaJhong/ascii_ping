/**
 * 潛水艇聲納的畫面：ASCII 畫面 + 疊在上面的儀表（深度、航速、聲納、小聲納螢幕 scope.ts）+ 下面的控制列。
 *
 *   鍵盤  空白鍵 發聲納（ping）、方向鍵 駕駛（放開 8 秒回到自動駕駛）、P 自動聲納 開／關、L 探照燈 開／關、
 *         M 聲音 開／關（預設關，platform/audio.ts）、
 *         Q 畫質（原本／精緻模式的幾種字，core/hifi.ts）、D 密度（格子多密）、C G V 畫面設定（顏色、光暈、CRT）
 *   觸控  下面的按鈕（方向按住不放）
 *
 * 畫質、密度跟 ../ascii_baseball 一樣：
 *   畫質  原本 = 16 個亮度字 + 描邊的字（core/classic.ts）；其他是精緻模式（core/hifi.ts，要 WebGL）：
 *         ASCII 70 階、擴充字元、點字、方塊，每格 2 × 4 個取樣點挑形狀最像的字
 *   密度  格子的欄數、列數乘 1、1.5、2、2.5 倍：看到的範圍一樣，字變小、取樣點變小，
 *         所以波前、岩壁的輪廓變細，潛水艇的污漬、鉚釘畫得出來（core/render.ts、core/sub.ts 照取樣點大小決定畫多細）
 *
 * 網址參數（除錯、截圖用）：?hi=ascii 畫質（orig ascii ext braille octant）、?dens=2 密度、?cols=100 最多幾欄、
 * ?seed=3 地形、?x=500 從哪裡出發、?t=12 先跑幾秒、?pause 暫停、?noping 不自動發聲納、?dark 關探照燈、?debug 顯示每格花多久
 */
import { Classic } from '../core/classic'
import { EDGE_GLYPHS } from '../core/edge'
import { CHARS, Grid } from '../core/grid'
import { HiFrame, HiStyle, PRESETS, presetByKey, type HiKey } from '../core/hifi'
import { Renderer } from '../core/render'
import { echoNotes, RANGE, SPEED } from '../core/sonar'
import { World } from '../core/world'
import { Sound } from '../platform/audio'
import { glyphCovers } from '../platform/hifi-atlas'
import { bindButton, inputMode, onInputMode } from '../platform/input'
import { cycleLook, display, LOOK_NAME, onDisplay, toggleCrt, toggleGlow } from '../platform/settings'
import { getWebGL } from '../platform/webgl'
import { Scope } from './scope'
import { h, setText, Stage } from './stage'

const GLYPHS = CHARS + "()/\\_|'`,<>o.·" + EDGE_GLYPHS
/** 密度：格子的欄數、列數乘幾倍（字跟著變小） */
const DENSITIES = [1, 1.5, 2, 2.5]
type Quality = 'orig' | HiKey
const QUALITIES: Quality[] = ['orig', ...PRESETS.map((p) => p.key)]
const QUALITY_NAME = (q: Quality): string => (q === 'orig' ? '原本' : presetByKey(q)!.name)
/** 畫面上的深度 = 這個減掉世界座標的 y（地形在 y = 0 附近上下起伏） */
const DEPTH0 = 420
const STEER: Record<string, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] }

export class SonarScene {
  readonly root: HTMLElement
  private maxCols = 220
  private density = 0 // DENSITIES 的第幾個
  private stage = new Stage(GLYPHS, () => {
    const d = DENSITIES[this.density]
    return { maxCols: Math.round(this.maxCols * d), maxRows: Math.round(90 * d), minCell: 5 / d }
  }, { ramp: CHARS })
  private quality: Quality = 'orig'
  private styles = new Map<HiKey, HiStyle>()
  private classic: Classic | null = null
  private world: World
  private renderer = new Renderer()
  // 畫好的格子兩個輪流用：WebGL 看「是不是同一個」決定要不要重傳，同一個就不傳了
  private grids: (Grid | null)[] = [null, null]
  private frames: (HiFrame | null)[] = [null, null]
  private turn = 0
  private last: number | null = null
  private playing = true
  private held = new Set<string>()
  private sound = new Sound()
  /** 聲音處理到第幾個 ping 了（新的 ping 響一聲、排好它的回波） */
  private heard = 0
  /** 等著響的回波（at = 世界時間） */
  private notes: { at: number; gain: number; r: number }[] = []
  private scope = new Scope()
  private debug: boolean
  private ms = 0
  private msRender = 0
  private msPaint = 0
  private msStep = 0
  // HUD
  private depth = h('span', { class: 'v' })
  private speed = h('span', { class: 'v' })
  private helm = h('span', { class: 'v' })
  private sonarMode = h('span', { class: 'v' })
  private pingNo = h('span', { class: 'v' })
  private front = h('span', { class: 'v' })
  private pingLamp = h('div', { class: 'ping-lamp' }, 'PING')
  private hint = h('div', { class: 'hint' })
  private perf = h('div', { class: 'perf' })
  private pingBtn = h('button', { class: 'btn ping', title: '空白鍵：發聲納' }, 'PING')
  private autoBtn = h('button', { class: 'btn small', title: 'P：自動聲納' })
  private lightBtn = h('button', { class: 'btn small', title: 'L：探照燈' })
  private soundBtn = h('button', { class: 'btn small', title: 'M：聲音' })
  private qualityBtn = h('button', { class: 'btn small', title: 'Q：畫質' })
  private densityBtn = h('button', { class: 'btn small', title: 'D：密度（格子多密）' })
  private lookBtn = h('button', { class: 'btn small', title: 'C：顏色' })
  private glowBtn = h('button', { class: 'btn small', title: 'G：光暈' })
  private crtBtn = h('button', { class: 'btn small', title: 'V：CRT 濾鏡' })
  private offDisplay: () => void
  private offInput: () => void

  constructor() {
    const q = new URLSearchParams(location.search)
    this.debug = q.has('debug')
    if (q.has('cols')) this.maxCols = Math.max(40, Number(q.get('cols')) || 220)
    const hq = q.get('hi') as Quality | null
    if (hq && QUALITIES.includes(hq)) this.quality = hq
    if (q.has('dens')) {
      const k = DENSITIES.indexOf(Number(q.get('dens')))
      if (k >= 0) this.density = k
    }
    this.world = new World(Number(q.get('seed')) || 1, Number(q.get('x')) || 0)
    if (q.has('noping')) this.world.autoPing = false
    if (q.has('dark')) this.world.sub.light = false
    if (q.has('pause')) this.playing = false
    const warm = Math.min(120, Number(q.get('t')) || 0)
    if (warm > 0) {
      // 先跑一段（鏡頭往前看多少要知道畫面多寬：先當成 16 : 9）
      this.world.viewW = 104
      while (this.world.t < warm - 1e-9) this.world.step(Math.min(1 / 60, warm - this.world.t))
    }
    this.heard = this.world.pingCount

    // 控制列
    const pad = h('div', { class: 'group pad' })
    for (const [name, label, aria] of [['left', '◀', '後退'], ['up', '▲', '上浮'], ['down', '▼', '下潛'], ['right', '▶', '前進']] as const) {
      const b = h('button', { class: 'btn icon', 'aria-label': aria }, label)
      this.bindHold(b, name)
      pad.append(b)
    }
    const controls = h('div', { class: 'controls' },
      h('div', { class: 'row' },
        h('div', { class: 'group' }, pad, this.pingBtn, this.autoBtn, this.lightBtn, this.soundBtn),
        h('div', { class: 'group display' }, this.qualityBtn, this.densityBtn, this.lookBtn, this.glowBtn, this.crtBtn)))
    const row = (label: string, v: HTMLElement): HTMLElement => h('div', { class: 'gauge' }, h('span', { class: 'k' }, label), v)
    const hud = h('div', { class: 'hud' },
      h('div', { class: 'top' },
        h('div', { class: 'panel nav' }, row('深度', this.depth), row('航速', this.speed), row('駕駛', this.helm)),
        h('div', { class: 'panel sonar' }, h('div', { class: 'title' }, '主動聲納', this.pingLamp),
          row('模式', this.sonarMode), row('ping', this.pingNo), row('波前', this.front), this.scope.el)),
      this.hint, this.perf)
    this.root = h('div', { class: 'scene' }, h('div', { class: 'view' }, this.stage.el, hud), controls)

    bindButton(this.pingBtn, () => this.world.ping())
    bindButton(this.autoBtn, () => this.toggleAuto())
    bindButton(this.lightBtn, () => this.toggleLight())
    bindButton(this.soundBtn, () => this.toggleSound())
    bindButton(this.qualityBtn, () => this.cycleQuality())
    bindButton(this.densityBtn, () => this.cycleDensity())
    bindButton(this.lookBtn, () => cycleLook())
    bindButton(this.glowBtn, () => toggleGlow())
    bindButton(this.crtBtn, () => toggleCrt())
    if (!getWebGL()) {
      this.crtBtn.remove()
      this.qualityBtn.remove() // 精緻模式只能用 WebGL 畫
      this.quality = 'orig'
    }
    this.offDisplay = onDisplay(() => this.syncButtons())
    this.offInput = onInputMode(() => this.syncHint())
    this.syncButtons()
    this.syncHint()
  }

  /** 方向按鈕：按住的時候算有按著那個方向鍵 */
  private bindHold(btn: HTMLElement, name: string): void {
    const up = (): void => {
      btn.classList.remove('pressed')
      this.keyUp(name)
    }
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      btn.setPointerCapture(e.pointerId)
      btn.classList.add('pressed')
      this.held.add(name)
      this.steer()
    })
    btn.addEventListener('pointerup', up)
    btn.addEventListener('pointercancel', up)
    btn.addEventListener('lostpointercapture', up)
    btn.tabIndex = -1
    btn.addEventListener('click', (e) => e.preventDefault())
  }

  private steer(): void {
    let x = 0
    let y = 0
    for (const k of this.held) {
      const d = STEER[k]
      if (d) {
        x += d[0]
        y += d[1]
      }
    }
    this.world.input.x = Math.max(-1, Math.min(1, x))
    this.world.input.y = Math.max(-1, Math.min(1, y))
  }

  private syncButtons(): void {
    const w = this.world
    setText(this.autoBtn, w.autoPing ? `自動聲納 ${w.autoEvery} 秒` : '自動聲納 關')
    setText(this.lightBtn, w.sub.light ? '探照燈 開' : '探照燈 關')
    setText(this.soundBtn, this.sound.on ? '聲音 開' : '聲音 關')
    setText(this.qualityBtn, `畫質 ${QUALITY_NAME(this.quality)}`)
    setText(this.densityBtn, `密度 ${DENSITIES[this.density]}×`)
    setText(this.lookBtn, LOOK_NAME[display.look])
    setText(this.glowBtn, display.glow ? '光暈 開' : '光暈 關')
    setText(this.crtBtn, display.crt ? 'CRT 開' : 'CRT 關')
  }

  private syncHint(): void {
    setText(this.hint, inputMode() === 'keyboard'
      ? '空白鍵 發聲納　方向鍵 駕駛　P 自動聲納　L 探照燈　M 聲音　Q 畫質　D 密度'
      : null)
  }

  private toggleAuto(): void {
    const w = this.world
    w.autoPing = !w.autoPing
    w.nextPing = w.t + 1
    this.syncButtons()
  }

  private toggleLight(): void {
    this.world.sub.light = !this.world.sub.light
    this.syncButtons()
  }

  /** 聲音開／關（要在按鍵、按鈕裡呼叫：瀏覽器要使用者操作過才讓網頁出聲） */
  private toggleSound(): void {
    if (this.sound.on) this.sound.disable()
    else this.sound.enable()
    this.notes.length = 0
    this.syncButtons()
  }

  /** 聲音：新的 ping 響一聲、排好它的回波；回波的時間到了就響（照世界的時間，暫停的時候也會停） */
  private listen(): void {
    const w = this.world
    if (w.pingCount !== this.heard) {
      this.heard = w.pingCount
      const p = w.pings[w.pings.length - 1]
      if (this.sound.on && p) {
        this.sound.ping()
        for (const n of echoNotes(p)) this.notes.push({ at: p.t0 + n.t, gain: n.gain, r: n.r })
      }
    }
    for (let k = 0; k < this.notes.length; k++) {
      const n = this.notes[k]
      if (w.t < n.at) continue
      this.notes.splice(k--, 1)
      // 晚太多就不響了（例如分頁在背景的時候）；越遠越悶
      if (w.t - n.at < 0.25) this.sound.echo(n.gain, 650 + 5200 * Math.exp(-n.r / 35))
    }
  }

  /** 換畫質：原本 → 精緻模式的幾種字（core/hifi.ts） */
  private cycleQuality(): void {
    if (!getWebGL()) return
    this.quality = QUALITIES[(QUALITIES.indexOf(this.quality) + 1) % QUALITIES.length]
    this.syncButtons()
  }

  /** 換密度：格子的欄數、列數乘幾倍 */
  private cycleDensity(): void {
    this.density = (this.density + 1) % DENSITIES.length
    this.stage.markDirty()
    this.syncButtons()
  }

  /** 精緻模式的一種字（第一次用到才量字的形狀、建表） */
  private styleOf(key: HiKey): HiStyle {
    let st = this.styles.get(key)
    if (!st) {
      st = new HiStyle(presetByKey(key)!, glyphCovers())
      this.styles.set(key, st)
    }
    return st
  }

  /** 原本的畫質：描邊的字的形狀照瀏覽器的字型量（第一次用到才量） */
  private classicOf(): Classic {
    this.classic ??= new Classic(getWebGL() ? glyphCovers() : null)
    return this.classic
  }

  key(name: string): boolean {
    if (name in STEER) {
      this.held.add(name)
      this.steer()
    } else if (name === 'space') this.world.ping()
    else if (name === 'p') this.toggleAuto()
    else if (name === 'l') this.toggleLight()
    else if (name === 'm') this.toggleSound()
    else if (name === 'q') this.cycleQuality()
    else if (name === 'd') this.cycleDensity()
    else if (name === 'c') cycleLook()
    else if (name === 'g') toggleGlow()
    else if (name === 'v' && getWebGL()) toggleCrt()
    else if (name === 'enter' && this.debug) this.playing = !this.playing
    else return false
    return true
  }

  keyUp(name: string): void {
    if (!this.held.delete(name)) return
    this.steer()
  }

  /** 視窗失去焦點：放開所有方向（不然 keyup 收不到，潛水艇會一直往那邊開） */
  releaseAll(): void {
    this.held.clear()
    this.steer()
  }

  frame(now: number): void {
    const w = this.world
    const t0 = performance.now()
    if (this.playing && this.last !== null) {
      let dt = Math.min(0.1, now - this.last)
      // 一步最多 1/30 秒（卡一下的時候分幾步走，碰撞才準）
      while (dt > 1e-6) {
        const s = Math.min(dt, 1 / 30)
        w.step(s)
        dt -= s
      }
    }
    this.last = now
    this.listen()
    const t1 = performance.now()
    this.stage.update()
    const { cols, rows } = this.stage.screen
    if (cols === 0 || rows === 0) return
    const f = this.renderer.render(w, cols, rows, DENSITIES[this.density])
    const t2 = performance.now()
    this.turn ^= 1
    const k = this.turn
    if (this.quality !== 'orig') {
      let hf = this.frames[k]
      if (!hf || hf.W !== cols || hf.H !== rows) hf = this.frames[k] = new HiFrame(cols, rows)
      this.styleOf(this.quality).paint(f, this.stage.screen.palette, display.look, hf)
      this.stage.drawHi(hf)
    } else {
      const tone = display.look !== 'mono'
      let g = this.grids[k]
      if (!g || g.W !== cols || g.H !== rows || (g.tone !== null) !== tone) g = this.grids[k] = new Grid(cols, rows, tone)
      this.classicOf().toGrid(f, tone, g)
      this.stage.draw(g)
    }
    const t3 = performance.now()
    const a = 0.1
    this.msStep += (t1 - t0 - this.msStep) * a
    this.msRender += (t2 - t1 - this.msRender) * a
    this.msPaint += (t3 - t2 - this.msPaint) * a
    this.ms += (t3 - t0 - this.ms) * a
    this.hud(cols, rows)
    this.scope.update(w)
  }

  private hud(cols: number, rows: number): void {
    const w = this.world
    const s = w.sub
    setText(this.depth, `${(DEPTH0 - s.y).toFixed(1)} m`)
    setText(this.speed, `${(s.vx * 1.944).toFixed(1)} 節`)
    setText(this.helm, w.autopilot ? '自動駕駛' : '手動')
    setText(this.sonarMode, w.autoPing ? `自動 ${Math.max(0, w.nextPing - w.t).toFixed(1)} 秒` : '手動')
    setText(this.pingNo, `#${w.pingCount}`)
    const p = w.pings[w.pings.length - 1]
    const R = p ? p.radius(w.t) : Infinity
    setText(this.front, R <= RANGE ? `${R.toFixed(0)} / ${RANGE} m` : '—')
    this.pingLamp.classList.toggle('on', w.t - w.lastPing < 0.35)
    setText(this.perf, this.debug
      ? `${cols}×${rows}  ${this.ms.toFixed(1)} ms（模擬 ${this.msStep.toFixed(1)} + 畫 ${this.msRender.toFixed(1)} + 挑字 ${this.msPaint.toFixed(1)}）` +
        `\nt=${w.t.toFixed(2)} 寬 ${w.viewW.toFixed(0)} m  取樣點 ${(this.renderer.mps * 100).toFixed(1)} cm  ping ${w.pings.length}  地形塊 ${w.terrain.size}` +
        `  聲速 ${SPEED} m/s`
      : null)
  }

  destroy(): void {
    this.stage.destroy()
    this.scope.destroy()
    this.sound.disable()
    this.offDisplay()
    this.offInput()
  }
}
