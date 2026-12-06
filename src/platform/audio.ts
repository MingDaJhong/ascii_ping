/**
 * 聲音：用 WebAudio 現場合成，不用音檔。預設關掉（瀏覽器要使用者按過按鈕、按鍵才能出聲），按 M 或按鈕打開。
 *
 * - ping：一個 1.2 kHz 左右的正弦波，很快響起、慢慢消失，音高往下滑一點；加一個高一點、很快消失的泛音（金屬的「叮」）。
 *   再送進一個合成的殘響（指數衰減的雜訊當脈衝響應）：水裡的大空間，尾巴很長
 * - 回波：波前碰到岩壁的那一刻（跟畫面上岩壁亮起來同時），同一個聲音但小聲、悶一點（低通），越遠越小聲、越悶
 * - 背景：很低的轟隆聲（濾過的棕色雜訊，濾波器的頻率慢慢飄），潛水艇在深海裡的那種壓迫感
 *
 * 手機上手指按下去（pointerdown）不算「使用者操作」，在那時候開聲音會被瀏覽器擋住（AudioContext 停在 suspended）：
 * 所以另外在手指放開、按鍵的時候再試一次
 */

export class Sound {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private verb: ConvolverNode | null = null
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
    const nb = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate)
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

  /** 一個「叮」：基音 + 一個很快消失的泛音，乾的聲音直接出去，也送進殘響 */
  private tone(gain: number, cutoff: number, decay: number): void {
    const ctx = this.ctx
    if (!this.on || !ctx || !this.master || !this.verb || ctx.state !== 'running' || gain < 0.01) return
    const t0 = ctx.currentTime + 0.005
    const f0 = 1210
    const out = ctx.createGain()
    out.gain.value = 1
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = cutoff
    out.connect(lp)
    const dry = ctx.createGain()
    dry.gain.value = 0.45
    lp.connect(dry).connect(this.master)
    lp.connect(this.verb)
    const partial = (freq: number, amp: number, len: number): void => {
      const o = ctx.createOscillator()
      o.type = 'sine'
      o.frequency.setValueAtTime(freq, t0)
      o.frequency.exponentialRampToValueAtTime(freq * 0.94, t0 + len)
      const e = ctx.createGain()
      e.gain.setValueAtTime(0.0001, t0)
      e.gain.exponentialRampToValueAtTime(amp * gain, t0 + 0.006)
      e.gain.exponentialRampToValueAtTime(0.0001, t0 + len)
      o.connect(e).connect(out)
      o.start(t0)
      o.stop(t0 + len + 0.05)
    }
    partial(f0, 0.32, decay)
    partial(f0 * 2.76, 0.07, decay * 0.22)
  }
}
