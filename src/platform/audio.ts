/**
 * 聲音：用 WebAudio 現場合成，不用音檔。預設關掉（瀏覽器要使用者按過按鈕、按鍵才能出聲），按 M 或按鈕打開。
 *
 * - ping：一個 1.2 kHz 左右的正弦波，很快響起、慢慢消失，音高往下滑一點；加一個高一點、很快消失的泛音（金屬的「叮」）。
 *   再送進一個合成的殘響（指數衰減的雜訊當脈衝響應）：水裡的大空間，尾巴很長
 * - 回波：波前碰到岩壁的那一刻（跟畫面上岩壁亮起來同時），同一個聲音但小聲、悶一點（低通），越遠越小聲、越悶
 * - 背景：很低的轟隆聲（濾過的棕色雜訊，濾波器的頻率慢慢飄），潛水艇在深海裡的那種壓迫感
 * - 千眼（core/level/eyes.ts）：睜開眼睛是一聲濕濕的咕嚕；聽到你、要追過來的時候是一串忽高忽低的笛音（好幾個音疊在一起、
 *   有一點走音，原形的修格斯就是這樣叫的）；追過來的時候一直有像心跳的脈動，越近越快越大聲：不看畫面也知道牠多近
 *
 * 手機上手指按下去（pointerdown）不算「使用者操作」，在那時候開聲音會被瀏覽器擋住（AudioContext 停在 suspended）：
 * 所以另外在手指放開、按鍵的時候再試一次
 */

export class Sound {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private verb: ConvolverNode | null = null
  /** 棕色雜訊：背景的轟隆聲、被咬到的那一下共用 */
  private brown: AudioBuffer | null = null
  on = false

  /** 打開（要在使用者的點擊、按鍵裡呼叫，瀏覽器才讓它出聲） */
  enable(): void {
    this.on = true
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AC) {
        this.on = false
        return
      }
      this.build(new AC())
    }
    const ctx = this.ctx!
    void ctx.resume()
    this.master!.gain.cancelScheduledValues(ctx.currentTime)
    this.master!.gain.setTargetAtTime(0.8, ctx.currentTime, 0.15)
  }

  disable(): void {
    this.on = false
    const ctx = this.ctx
    if (!ctx) return
    this.master!.gain.cancelScheduledValues(ctx.currentTime)
    this.master!.gain.setTargetAtTime(0, ctx.currentTime, 0.08)
    window.setTimeout(() => {
      if (!this.on) void ctx.suspend()
    }, 400)
  }

  /** 被擋住的話，下一次使用者操作的時候再試一次 */
  private unlock = (): void => {
    if (this.on && this.ctx && this.ctx.state !== 'running') void this.ctx.resume()
  }

  private build(ctx: AudioContext): void {
    this.ctx = ctx
    for (const type of ['pointerup', 'touchend', 'keydown']) addEventListener(type, this.unlock, { capture: true })
    const master = (this.master = ctx.createGain())
    master.gain.value = 0
    // 太大聲的時候壓一下（好幾個回波疊在一起）
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -14
    comp.ratio.value = 4
    master.connect(comp).connect(ctx.destination)
    // 殘響：3.5 秒、越後面越悶的雜訊（每個聲道各自亂數，聽起來比較寬）
    const verb = (this.verb = ctx.createConvolver())
    const len = Math.floor(ctx.sampleRate * 3.5)
    const ir = ctx.createBuffer(2, len, ctx.sampleRate)
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c)
      let lp = 0
      for (let i = 0; i < len; i++) {
        const t = i / ctx.sampleRate
        const k = 0.5 + 0.45 * Math.exp(-t / 0.6) // 越後面越悶（一階低通的係數越小）
        lp += k * (Math.random() * 2 - 1 - lp)
        d[i] = lp * Math.exp(-t / 0.9) * (t < 0.02 ? t / 0.02 : 1)
      }
    }
    verb.buffer = ir
    const wet = ctx.createGain()
    wet.gain.value = 0.55
    verb.connect(wet).connect(master)
    // 背景的轟隆聲：棕色雜訊（積分過的白雜訊）循環播放，過低通，頻率慢慢飄
    const nb = (this.brown = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate))
    const nd = nb.getChannelData(0)
    let b = 0
    for (let i = 0; i < nd.length; i++) {
      b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02
      nd[i] = b * 3.5
    }
    // 頭尾接起來不要喀一聲
    const fade = 2048
    for (let i = 0; i < fade; i++) {
      const k = i / fade
      nd[i] = nd[i] * k + nd[nd.length - fade + i] * (1 - k)
    }
    const src = ctx.createBufferSource()
    src.buffer = nb
    src.loop = true
    src.loopEnd = (nd.length - fade) / ctx.sampleRate
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 160
    lp.Q.value = 0.7
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 0.07
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 70
    lfo.connect(lfoGain).connect(lp.frequency)
    const g = ctx.createGain()
    g.gain.value = 0.22
    src.connect(lp).connect(g).connect(master)
    src.start()
    lfo.start()
  }

  /** 發 ping 的那一聲 */
  ping(): void {
    this.tone(1, 9000, 1.6)
  }

  /** 一個回波：gain = 多大聲（0～1）、cutoff = 低通的頻率（Hz，越遠越悶） */
  echo(gain: number, cutoff: number): void {
    this.tone(0.55 * gain, cutoff, 0.8)
  }

  /**
   * 一個聲音的出口：多大聲（gain）、先過低通（cutoff，越遠越悶），乾的直接出去 dry 成，另外一份送進殘響。
   * 現在出不了聲（關著、被瀏覽器擋住、太小聲）的話是 null
   */
  private voice(gain: number, cutoff: number, dry: number): { ctx: AudioContext; out: GainNode; t0: number } | null {
    const ctx = this.ctx
    if (!this.on || !ctx || !this.master || !this.verb || ctx.state !== 'running' || gain < 0.01) return null
    const out = ctx.createGain()
    out.gain.value = gain
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = cutoff
    out.connect(lp)
    const d = ctx.createGain()
    d.gain.value = dry
    lp.connect(d).connect(this.master)
    lp.connect(this.verb)
    return { ctx, out, t0: ctx.currentTime + 0.005 }
  }

  /** 千眼睜開眼睛（被吵到，還沒追）：一聲濕濕的咕嚕。near：牠離船幾公尺（越遠越小聲、越悶） */
  stir(near: number): void {
    const v = this.voice(0.32 * Math.exp(-Math.max(0, near) / 110), 900, 0.6)
    if (!v) return
    const { ctx, out, t0 } = v
    const T = 0.9
    const o = ctx.createOscillator()
    o.type = 'triangle'
    o.frequency.setValueAtTime(210, t0)
    o.frequency.exponentialRampToValueAtTime(84, t0 + T)
    // 泡泡一顆一顆冒：音高很快地上下抖，越來越慢
    const wob = ctx.createOscillator()
    wob.frequency.setValueAtTime(17, t0)
    wob.frequency.linearRampToValueAtTime(7, t0 + T)
    const deep = ctx.createGain()
    deep.gain.value = 46
    wob.connect(deep).connect(o.frequency)
    const e = ctx.createGain()
    e.gain.setValueAtTime(0.0001, t0)
    e.gain.exponentialRampToValueAtTime(1, t0 + 0.09)
    e.gain.exponentialRampToValueAtTime(0.0001, t0 + T)
    o.connect(e).connect(out)
    for (const s of [o, wob]) {
      s.start(t0)
      s.stop(t0 + T + 0.05)
    }
  }

  /** 千眼的叫聲（聽到你了，要追過來）：一串忽高忽低的笛音，最後往下滑很長；底下一層低沉的喉音 */
  cry(near: number): void {
    const d = Math.max(0, near)
    const v = this.voice(Math.exp(-d / 130), 700 + 3600 * Math.exp(-d / 60), 0.4)
    if (!v) return
    const { ctx, out, t0 } = v
    const f = 420 * (0.92 + 0.16 * Math.random())
    const NOTES = [1, 1.5, 0.84, 1.89, 1.19]
    const STEP = 0.15
    const slide = t0 + NOTES.length * STEP
    const end = slide + 1.1
    const pipe = ctx.createGain()
    pipe.gain.setValueAtTime(0.0001, t0)
    pipe.gain.exponentialRampToValueAtTime(0.19, t0 + 0.06)
    pipe.gain.setValueAtTime(0.19, slide)
    pipe.gain.exponentialRampToValueAtTime(0.0001, end)
    // 很快的顫音：聽起來像好幾張嘴一起叫
    const am = ctx.createGain()
    am.gain.value = 0.68
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 26
    const depth = ctx.createGain()
    depth.gain.value = 0.32
    lfo.connect(depth).connect(am.gain)
    am.connect(pipe).connect(out)
    lfo.start(t0)
    lfo.stop(end + 0.05)
    for (const det of [1, 1.018, 1.49]) {
      const o = ctx.createOscillator()
      o.type = 'triangle'
      o.frequency.setValueAtTime(f * det * NOTES[0], t0)
      for (let k = 1; k < NOTES.length; k++) o.frequency.setTargetAtTime(f * det * NOTES[k], t0 + k * STEP, 0.022)
      o.frequency.setTargetAtTime(f * det * 0.55, slide, 0.4)
      o.connect(am)
      o.start(t0)
      o.stop(end + 0.05)
    }
    const throat = ctx.createOscillator()
    throat.type = 'sawtooth'
    throat.frequency.setValueAtTime(64, t0)
    throat.frequency.exponentialRampToValueAtTime(41, end)
    const dull = ctx.createBiquadFilter()
    dull.type = 'lowpass'
    dull.frequency.value = 260
    const e = ctx.createGain()
    e.gain.setValueAtTime(0.0001, t0)
    e.gain.exponentialRampToValueAtTime(0.3, t0 + 0.2)
    e.gain.exponentialRampToValueAtTime(0.0001, end)
    throat.connect(dull).connect(e).connect(out)
    throat.start(t0)
    throat.stop(end + 0.05)
  }

  /** 千眼追過來的脈動（像心跳，兩下一組）：gain 0～1。低音小喇叭放不出來，所以加一層高一個八度的 */
  beat(gain: number): void {
    const v = this.voice(0.65 * gain, 420, 0.9)
    if (!v) return
    const { ctx, out, t0 } = v
    for (const [at, amp] of [[0, 1], [0.2, 0.65]]) {
      for (const [f, a] of [[52, 0.6], [104, 0.28]]) {
        const s = t0 + at
        const o = ctx.createOscillator()
        o.frequency.setValueAtTime(f * 1.3, s)
        o.frequency.exponentialRampToValueAtTime(f * 0.75, s + 0.18)
        const e = ctx.createGain()
        e.gain.setValueAtTime(0.0001, s)
        e.gain.exponentialRampToValueAtTime(a * amp, s + 0.012)
        e.gain.exponentialRampToValueAtTime(0.0001, s + 0.2)
        o.connect(e).connect(out)
        o.start(s)
        o.stop(s + 0.25)
      }
    }
  }

  /** 被千眼咬到：很重的一下，加上船殼被擠壓的沙沙聲 */
  bite(): void {
    const v = this.voice(0.6, 2400, 0.9)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    const o = ctx.createOscillator()
    o.frequency.setValueAtTime(120, t0)
    o.frequency.exponentialRampToValueAtTime(34, t0 + 0.4)
    const e = ctx.createGain()
    e.gain.setValueAtTime(0.0001, t0)
    e.gain.exponentialRampToValueAtTime(0.9, t0 + 0.01)
    e.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5)
    o.connect(e).connect(out)
    o.start(t0)
    o.stop(t0 + 0.55)
    const n = ctx.createBufferSource()
    n.buffer = this.brown
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = 1.1
    bp.frequency.setValueAtTime(900, t0)
    bp.frequency.exponentialRampToValueAtTime(240, t0 + 0.6)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.exponentialRampToValueAtTime(3, t0 + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.7)
    n.connect(bp).connect(g).connect(out)
    n.start(t0, Math.random() * 2)
    n.stop(t0 + 0.75)
  }

  /** 一個「叮」：基音 + 一個很快消失的泛音，乾的聲音直接出去，也送進殘響 */
  private tone(gain: number, cutoff: number, decay: number): void {
    const v = this.voice(gain, cutoff, 0.45)
    if (!v) return
    const { ctx, out, t0 } = v
    const f0 = 1210
    const partial = (freq: number, amp: number, len: number): void => {
      const o = ctx.createOscillator()
      o.type = 'sine'
      o.frequency.setValueAtTime(freq, t0)
      o.frequency.exponentialRampToValueAtTime(freq * 0.94, t0 + len)
      const e = ctx.createGain()
      e.gain.setValueAtTime(0.0001, t0)
      e.gain.exponentialRampToValueAtTime(amp, t0 + 0.006)
      e.gain.exponentialRampToValueAtTime(0.0001, t0 + len)
      o.connect(e).connect(out)
      o.start(t0)
      o.stop(t0 + len + 0.05)
    }
    partial(f0, 0.32, decay)
    partial(f0 * 2.76, 0.07, decay * 0.22)
  }
}
