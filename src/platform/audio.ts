/**
 * 聲音：用 WebAudio 現場合成；只有撞擊、船殼和船底裂開用真的金屬錄音（METAL），進水用真的水聲（WATER），被千眼咬到用真的果凍砸爛的聲音（SPLAT），修好了、鋼板補上用真的電焊聲（WELD）。預設關掉（瀏覽器要使用者按過按鈕、按鍵才能出聲），按 M 或按鈕打開。
 *
 * - ping：一個 1.2 kHz 左右的正弦波，很快響起、慢慢消失，音高往下滑一點；加一個高一點、很快消失的泛音（金屬的「叮」）。
 *   再送進一個合成的殘響（指數衰減的雜訊當脈衝響應）：水裡的大空間，尾巴很長
 * - 回波：波前碰到岩壁的那一刻（跟畫面上岩壁亮起來同時），同一個聲音但小聲、悶一點（低通），越遠越小聲、越悶
 * - 背景：很低的轟隆聲（濾過的棕色雜訊，濾波器的頻率慢慢飄），潛水艇在深海裡的那種壓迫感
 * - 異文（core/talk.ts、core/level/yiwen.ts）：全部是大變壓器那種低低的嗡聲（說話、對頻、等人的時候遠遠地叫、蓄力），
 *   開砲是真的電焊放慢
 * - 千眼（core/level/eyes.ts）：睜開眼睛是一聲濕濕的咕嚕；聽到你、要追過來的時候是一串忽高忽低的笛音（好幾個音疊在一起、
 *   有一點走音，原形的修格斯就是這樣叫的）；追過來的時候一直有像心跳的脈動，越近越快越大聲：不看畫面也知道牠多近
 * - 整個的方向：關在鐵殼裡、外面全是水（使用者要的：參考 Barotrauma 那種工業、壓迫感重的聲音，不照抄，也不用它的音檔）。
 *   所以用機器、鋼板、繼電器、電焊、氣壓的聲音，不用亮亮的電子提示音
 * - 一直響著的底（BED，大小每一格照附近的東西改）：火山低沉的隆隆聲、熱泉的嘶嘶聲、水灌進來的聲音、抽水機、自己的馬達（engine）、船塢閘門的馬達
 * - 基地的無線電（radio，越靠近據點越清楚）、遠遠的悶響（distant）：隔一陣子一次，安靜的時候才有壓力
 * - 一下一下的：撞岩壁、火山噴發、船殼裂開、斷電和重新開機、過載跳電、結冰、舵和螺旋槳的金屬聲、修對了、修錯了、修好了、
 *   撿到箱子、進度記住了、抵達據點。什麼時候響在 ui/world-sound.ts；網址加 ?sounds 會有一排按鈕，一個一個試聽
 *
 * 手機上手指按下去（pointerdown）不算「使用者操作」，在那時候開聲音會被瀏覽器擋住（AudioContext 停在 suspended）：
 * 所以另外在手指放開、按鍵的時候再試一次
 */
import metalUrl from '../assets/sound/metal.m4a'
import splatUrl from '../assets/sound/splat.m4a'
import weldUrl from '../assets/sound/weld.m4a'
import waterUrl from '../assets/sound/water.m4a'

/** 一直響著的底：火山、熱泉、進水、抽水機、自己的馬達、閘門的馬達 */
export const BED = { RUMBLE: 0, HISS: 1, LEAK: 2, PUMP: 3, ENGINE: 4, GATE: 5 } as const
export const NBED = 6
/** 每一種底最大聲是多少。三種馬達（抽水機、自己的、閘門）在水裡幾乎聽不到，要比背景的轟隆聲小（使用者要的） */
const BED_MAX = [0.95, 0.3, 0.38, 0.05, 0.12, 0.2]

/** 真的金屬錄音（CC0，出處見 README；一個檔裡接了十段）：[從第幾秒開始, 幾秒] */
const METAL = [
  [0.05, 2.12], [2.27, 1.47], [3.84, 0.88], [4.82, 1.5], [6.425, 0.23],
  [6.755, 0.42], [7.275, 0.42], [7.795, 0.3], [8.195, 0.22], [8.515, 1.2],
] as const
/** METAL 的每一段：整疊鐵板砸下來、一堆廢鐵砸下來、大片鐵板互刮、鐵件一路裂開、鐵罐一下壓扁；
 * 從 HIT 開始 HITS 段都是敲在鐵板上的一下（輪流用，不然每次撞都一樣）；鐵門拖磨 */
const CLIP = { PLATES: 0, SCRAP: 1, SCRAPE: 2, CRACKLE: 3, CAN: 4, HIT: 5, DRAG: 9 } as const
const HITS = 4

/** 真的電焊（CC0，出處見 README；一個檔裡接了五段）：[從第幾秒開始, 幾秒] */
const WELD = [[0.05, 3.245], [3.395, 0.945], [4.44, 1.045], [5.585, 1.045], [6.73, 0.76]] as const
/** WELD 的每一段：一道焊完、火花越來越稀疏；從 BEAD 開始 BEADS 段是短短的一道；起弧的時候變壓器低低的嗡聲 */
const ARC = { SPARKS: 0, BEAD: 1, BUZZ: 4 } as const
const BEADS = 3

/** 軟爛的東西砸在船殼上（CC0，出處見 README；一個檔裡接了十三段）：[從第幾秒開始, 幾秒] */
const SPLAT = [
  [0.05, 1.05], [1.2, 0.465], [1.765, 0.465], [2.33, 0.365], [2.795, 0.505], [3.4, 0.225], [3.725, 0.225],
  [4.05, 1.295], [5.445, 0.765], [6.31, 1.4], [7.81, 1.23], [9.14, 1.7], [10.94, 1.67],
] as const
/**
 * SPLAT 的每一段：很重的一團肉砸下去、濕濕的撞擊；從 JELLY 開始 BITS 段是一小塊砸爛（三段果凍掉在盤子上、兩段西瓜）；
 * 黏液、擠爛（西瓜）、冒泡的爛泥兩段、一串小泡泡、大顆低沉的泡泡
 */
const WET = { FLESH: 0, SMACK: 1, JELLY: 2, SLIME: 7, SQUISH: 8, MUD: 9, BUBBLE: 11, GLUG: 12 } as const
const BITS = 5

/**
 * 進水的錄音（CC0，出處見 README），一個檔裡接了四段、各自頭尾接得起來：[從第幾秒循環, 到第幾秒]。
 * 水柱（一直很猛的高壓噴射）、噴濺（水柱打在硬的東西上四處飛濺）、射流（細細的一道，像小洞）、
 * 洪流（低沉、連續、強勁的一大道，像消防水柱：最大聲的在 60～350 Hz，越高越小聲，幾乎沒有起伏）
 */
const WATER = [[0.3, 4.5], [5.1, 11.1], [11.7, 16.7], [17.3, 25.3]] as const

/** 進水整體的音量：洪流的份量在低音，耳朵對低音比較鈍，要放大一點才跟水壓小的時候一樣大聲 */
const leakVol = (press: number): number => 0.64 + 0.36 * press

/** 無線電發的摩斯密碼（真的電碼）：CQ 呼叫、QRV 準備好了嗎、QTH 你在哪裡、QSL 收到、QRX 等一下 */
const MORSE = ['-.-. --.-', '--.- .-. ...-', '--.- - ....', '--.- ... .-..', '--.- .-. -..-'] as const
/** 一點多長（秒；一劃是三點、字母中間隔三點）、音高（Hz；低一點，不要刺耳） */
const DIT = 0.075
const MORSE_F = 540

/**
 * 跟異文對頻的音：比牠說話的「嗡」小聲一點（以前比牠還大聲，使用者說一直播很煩），
 * 而且這一句調得越久越小聲：一般人兩秒多就疊準，大部分都聽得到；手感不好、要調比較久的人，四秒以後只剩背景的聲音，
 * 不要一直被這個音追著
 */
const DUET_VOL = 0.06
const duetFade = (sec: number): number => 1 - 0.85 * Math.min(1, Math.max(0, (sec - 1.5) / 2.5))

export class Sound {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private verb: ConvolverNode | null = null
  /** 棕色雜訊：背景的轟隆聲、被咬到的那一下共用 */
  private brown: AudioBuffer | null = null
  /** 白雜訊：蒸氣、水、火花、碎冰 */
  private white: AudioBuffer | null = null
  /** 進水：錄音（和各自放多快、多大聲）、一陣一陣地猛衝、衝力、上一次的水壓（見 leak） */
  private readonly leakSrc: { s: AudioBufferSourceNode; g: GainNode; rate: number; v0: number; v1: number }[] = []
  private leakWas = -1
  private leakWet = 0
  /** 金屬錄音（METAL） */
  private metalBuf: AudioBuffer | null = null
  private splatBuf: AudioBuffer | null = null
  private spark: Float32Array<ArrayBuffer> | null = null
  private weldBuf: AudioBuffer | null = null
  /** 撞擊的回音（送進去就好）。只做一次重複用 */
  private echoIn: GainNode | null = null
  /** 無線電小喇叭的破音（做一次重複用） */
  private fuzz: Float32Array<ArrayBuffer> | null = null
  /** 一直響著的底：各自的音量、濾波器，上一次設成多大（差不多就不用再設） */
  private readonly bedGain: GainNode[] = []
  private readonly bedTone: BiquadFilterNode[] = []
  private readonly bedWas = new Float64Array(NBED)
  /** 自己的馬達：嗡嗡聲的音高、螺旋槳一片一片打水的快慢；上一次設成多少 */
  private engHum: OscillatorNode | null = null
  private engChop: OscillatorNode | null = null
  private engWas = -1
  /** 試聽（solo）：只讓第幾種底響、響到什麼時候（AudioContext 的時間） */
  private soloK = -1
  private soloV = 1
  /** 對頻的兩個音（用到才做，停了就拆掉） */
  private duo: { its: OscillatorNode[]; mine: OscillatorNode[]; a: GainNode; b: GainNode; g: GainNode } | null = null
  private soloEnd = 0
  /** 網頁切到背景了（sleep） */
  private asleep = false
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
    if (!this.asleep) void ctx.resume()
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

  /**
   * 網頁切到背景（on = true）：整個停掉，不然畫面停了、轟隆聲還一直在手機裡響；切回來再繼續。
   * 有些手機切回來要再碰一下才給出聲：unlock() 會補
   */
  sleep(on: boolean): void {
    this.asleep = on
    if (!this.ctx) return
    if (on) void this.ctx.suspend()
    else if (this.on) void this.ctx.resume()
  }

  /** 被擋住的話，下一次使用者操作的時候再試一次 */
  private unlock = (): void => {
    if (this.on && !this.asleep && this.ctx && this.ctx.state !== 'running') void this.ctx.resume()
  }

  private build(ctx: AudioContext): void {
    this.ctx = ctx
    // 開了聲音才下載（一百 KB）；載不到也不影響別的聲音
    fetch(metalUrl).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((b) => { this.metalBuf = b }).catch(() => {})
    fetch(splatUrl).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((b) => { this.splatBuf = b }).catch(() => {})
    fetch(weldUrl).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((b) => { this.weldBuf = b }).catch(() => {})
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
    // 空空的共鳴：同樣的雜訊過兩個很窄的帶通，慢慢地忽大忽小，像在很大的鐵殼、洞穴裡
    for (const [freq, q, amp, slow] of [[93, 14, 0.5, 0.043], [151, 18, 0.32, 0.061]]) {
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = freq
      bp.Q.value = q
      const swell = ctx.createGain()
      swell.gain.value = 0.5 * amp
      const o = ctx.createOscillator()
      o.frequency.value = slow
      const d = ctx.createGain()
      d.gain.value = 0.45 * amp
      o.connect(d).connect(swell.gain)
      src.connect(bp).connect(swell).connect(master)
      o.start()
    }
    const wb = (this.white = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate))
    const wd = wb.getChannelData(0)
    for (let i = 0; i < wd.length; i++) wd[i] = Math.random() * 2 - 1
    this.beds(ctx, master, (nd.length - fade) / ctx.sampleRate)
  }

  /** 一直響著的底：先全部接好、音量 0，之後只改音量和濾波器（bed()） */
  private beds(ctx: AudioContext, master: GainNode, brownEnd: number): void {
    const loop = (buf: AudioBuffer, end = 0): AudioBufferSourceNode => {
      const s = ctx.createBufferSource()
      s.buffer = buf
      s.loop = true
      if (end > 0) s.loopEnd = end
      s.start(0, Math.random())
      return s
    }
    const filter = (type: BiquadFilterType, freq: number, q: number): BiquadFilterNode => {
      const f = ctx.createBiquadFilter()
      f.type = type
      f.frequency.value = freq
      f.Q.value = q
      return f
    }
    const wobble = (to: AudioParam, freq: number, depth: number): void => {
      const o = ctx.createOscillator()
      o.frequency.value = freq
      const d = ctx.createGain()
      d.gain.value = depth
      o.connect(d).connect(to)
      o.start()
    }
    const out = (k: number, from: AudioNode, tone: BiquadFilterNode): void => {
      const g = ctx.createGain()
      g.gain.value = 0
      from.connect(tone).connect(g).connect(master)
      this.bedGain[k] = g
      this.bedTone[k] = tone
    }
    // 火山：棕色雜訊，大小慢慢地翻滾
    const roll = ctx.createGain()
    roll.gain.value = 0.8
    wobble(roll.gain, 2.3, 0.16)
    wobble(roll.gain, 0.61, 0.14)
    loop(this.brown!, brownEnd).connect(roll)
    out(BED.RUMBLE, roll, filter('lowpass', 200, 0.6))
    // 熱泉：蒸氣噴出來的嘶嘶聲（只留中高頻）
    const thin = filter('highpass', 700, 0.4)
    loop(this.white!).connect(thin)
    out(BED.HISS, thin, filter('lowpass', 3000, 0.5))
    // 進水：高壓的水柱從裂縫噴進來，打在鋼板上四處飛濺。錄音還沒載好先用雜訊頂著。
    // 要聽得出一顆一顆的水花、氣泡：全是平平的雜訊（嘶嘶聲）會像噴氣，固定的節奏晃會像機器在抖（使用者都回報過）
    const spray = loop(this.white!)
    const pour = ctx.createGain()
    spray.connect(filter('bandpass', 700, 0.7)).connect(pour)
    const jet = ctx.createGain()
    pour.connect(jet)
    // 一陣一陣地猛衝，不規則
    const surge = ctx.createGain()
    surge.gain.value = 36
    loop(this.white!).connect(filter('lowpass', 7, 0.5)).connect(surge).connect(pour.gain)
    // 最猛的時候超過喇叭的上限會爆音：1.1 以下照原樣，再大慢慢壓到 1.75 為止（聽起來更厚、更粗）
    const cap = ctx.createWaveShaper()
    const small = ctx.createGain()
    small.gain.value = 1 / 5
    cap.curve = Float32Array.from({ length: 2049 }, (_, i) => {
      const x = (5 * (i - 1024)) / 1024
      const a = Math.abs(x)
      return a < 1.1 ? x : Math.sign(x) * (1.1 + 0.65 * Math.tanh((a - 1.1) / 0.65))
    })
    jet.connect(small).connect(cap)
    out(BED.LEAK, cap, filter('lowpass', 15000, 0.5))
    fetch(waterUrl).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((b) => {
      /** 循環第 k 段，放 rate 倍快；v0、v1 水壓最小、最大的時候多大聲 */
      const play = (k: number, rate: number, at: number, to: AudioNode, v0: number, v1: number): void => {
        const s = ctx.createBufferSource()
        s.buffer = b
        s.loop = true
        ;[s.loopStart, s.loopEnd] = WATER[k]
        const g = ctx.createGain()
        g.gain.value = v0
        s.connect(g).connect(to)
        s.start(0, WATER[k][0] + at)
        this.leakSrc.push({ s, g, rate, v0, v1 })
      }
      spray.disconnect()
      // 水壓最小就是一個小洞細細地噴水進來，水壓越大洞越粗、噴得越兇。全部都是急的水：慢慢的水聲跟射流疊在一起很怪（使用者回報過）
      play(0, 1.32, 0, pour, 0.9, 0)
      // 噴濺疊兩份、快慢不一樣：更密更急，也聽不出在循環
      play(1, 1.36, 0, pour, 0.85, 0.1)
      play(1, 1.82, 2.7, pour, 0.8, 0.1)
      // 射流的音量不規則地快抖：水壓太大、從裂縫擠出來噗滋噗滋的
      const sharp = ctx.createGain()
      const spit = ctx.createGain()
      spit.gain.value = 22
      loop(this.white!).connect(filter('lowpass', 22, 0.5)).connect(spit).connect(sharp.gain)
      sharp.connect(jet)
      play(2, 1.12, 0, sharp, 1.15, 0)
      play(2, 1.47, 2.4, sharp, 0.75, 0)
      // 水壓大就換成洪流：連續且強勁（照使用者給的消防栓的參考）。兇靠低沉的轟鳴；一股一股、快抖、破音都試過，不對。
      // 疊兩份錯開，聽不出在循環
      play(3, 1, 0, jet, 0, 1.5)
      play(3, 0.89, 4.3, jet, 0, 1.2)
      this.leakWas = -1
    }).catch(() => {})
    // 抽水機：低低的馬達聲，一下一下的
    const motor = ctx.createOscillator()
    motor.type = 'sawtooth'
    motor.frequency.value = 38
    motor.start()
    const chug = ctx.createGain()
    chug.gain.value = 0.6
    wobble(chug.gain, 5, 0.4)
    motor.connect(chug)
    out(BED.PUMP, chug, filter('lowpass', 200, 0.9))
    // 自己的馬達：低沉的嗡嗡聲，加上螺旋槳一片一片打水（音高、快慢在 engine() 改）
    const mix = ctx.createGain()
    const hum = (this.engHum = ctx.createOscillator())
    hum.type = 'sawtooth'
    hum.frequency.value = 24
    const humG = ctx.createGain()
    humG.gain.value = 0.5
    hum.connect(humG).connect(mix)
    hum.start()
    const wash = ctx.createGain()
    wash.gain.value = 0.55
    const chop = (this.engChop = ctx.createOscillator())
    chop.frequency.value = 2
    const chopG = ctx.createGain()
    chopG.gain.value = 0.45
    chop.connect(chopG).connect(wash.gain)
    chop.start()
    loop(this.brown!, brownEnd).connect(wash).connect(mix)
    out(BED.ENGINE, mix, filter('lowpass', 120, 0.7))
    // 閘門的馬達：齒輪咬著很重的東西慢慢拖，鐵軌刮過去的聲音
    const drag = ctx.createGain()
    drag.gain.value = 0.7
    wobble(drag.gain, 5.5, 0.3)
    const gear = ctx.createOscillator()
    gear.type = 'sawtooth'
    gear.frequency.value = 21
    gear.start()
    const gearG = ctx.createGain()
    gearG.gain.value = 0.6
    gear.connect(gearG).connect(drag)
    loop(this.brown!, brownEnd).connect(drag)
    const scrape = filter('bandpass', 200, 5)
    wobble(scrape.frequency, 0.6, 40)
    const scrapeG = ctx.createGain()
    scrapeG.gain.value = 0.09
    loop(this.white!).connect(scrape).connect(scrapeG).connect(drag)
    out(BED.GATE, drag, filter('lowpass', 180, 0.7))
  }

  /**
   * 一直響著的底現在多大聲（0～1）、低通的頻率（越遠越悶；0 = 不改）。每一格都可以叫：差不多就什麼都不做
   */
  bed(k: number, gain: number, cutoff = 0): void {
    const ctx = this.ctx
    const g = this.bedGain[k]
    if (!ctx || !g) return
    if (ctx.currentTime < this.soloEnd) {
      gain = k === this.soloK ? this.soloV : 0
      cutoff = 0
    }
    const v = this.on ? Math.min(1, Math.max(0, gain)) : 0
    const was = this.bedWas[k]
    if (Math.abs(v - was) < 0.012 && (v > 0 || was === 0)) return
    this.bedWas[k] = v
    // 變大聲快一點（噴發是突然的），變小聲慢慢散掉
    g.gain.setTargetAtTime(v * BED_MAX[k], ctx.currentTime, v > was ? 0.09 : 0.3)
    if (cutoff > 0) this.bedTone[k].frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.15)
  }

  /**
   * 進水：gain 漏得多大、press 水壓 0～1（越深越大：水柱更粗更猛）、flood 艙裡淹到幾成（水淹過裂縫就越來越悶）。每一格都可以叫
   */
  leak(gain: number, press: number, flood: number): void {
    const ctx = this.ctx
    if (!ctx) return
    if (ctx.currentTime >= this.soloEnd) this.press(press, flood)
    this.bed(BED.LEAK, gain * leakVol(press))
  }

  /** 進水的水壓、淹到幾成（差不多就不用再設）。試聽也走這裡 */
  private press(k: number, flood = 0): void {
    const t = this.ctx!.currentTime
    if (Math.abs(k - this.leakWas) + Math.abs(flood - this.leakWet) < 0.03) return
    this.leakWas = k
    this.leakWet = flood
    for (const l of this.leakSrc) {
      l.s.playbackRate.setTargetAtTime(l.rate * (1 + 0.08 * k), t, 0.08)
      // 開根號：一邊退、一邊進的時候，中間不會變小聲
      l.g.gain.setTargetAtTime(l.v0 * Math.sqrt(1 - k) + l.v1 * Math.sqrt(k), t, 0.08)
    }
    this.bedTone[BED.LEAK].frequency.setTargetAtTime(15000 * (1 - 0.68 * flood), t, 0.08)
  }

  /** 自己的馬達現在轉多快（0～1）：越快越大聲、音高越高。每一格都可以叫 */
  engine(load: number): void {
    const ctx = this.ctx
    if (!ctx || !this.engHum) return
    if (ctx.currentTime < this.soloEnd) {
      this.bed(BED.ENGINE, 0)
      return
    }
    const k = Math.min(1, Math.max(0, load))
    this.bed(BED.ENGINE, k < 0.02 ? 0 : 0.25 + 0.75 * k, 90 + 110 * k)
    if (Math.abs(k - this.engWas) < 0.02) return
    this.engWas = k
    this.engHum.frequency.setTargetAtTime(22 + 20 * k, ctx.currentTime, 0.25)
    this.engChop!.frequency.setTargetAtTime(1.6 + 6.5 * k, ctx.currentTime, 0.25)
  }

  /** 試聽（ui/sound-test.ts）：這一種底最大聲響三秒，別的先停；馬達另外給轉多快 */
  solo(k: number, load = 1): void {
    this.soloEnd = 0
    if (k === BED.ENGINE) this.engine(load)
    if (k === BED.LEAK && this.ctx) this.press(load)
    this.soloV = k === BED.ENGINE ? 0.25 + 0.75 * load : k === BED.LEAK ? leakVol(load) : 1
    this.soloK = k
    this.soloEnd = (this.ctx?.currentTime ?? 0) + 3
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

  /**
   * 異文說話的一聲「嗡」（跟牠身體亮起來同一段時間，len 秒）：像大變壓器，五十幾赫茲的兩個音差一點點、疊在一起打架，
   * 再很快地抖。低沉、有壓迫感，不要亮亮的電子音（短的聽起來會像「嘟」）。near：離船幾公尺（牠等人的時候在遠遠的地方叫，越遠越悶）
   */
  hum(len: number, near = 0): void {
    // 變小聲得慢、變悶得快：一百公尺外還聽得出那裡有東西（量過：跟背景的轟隆聲差不多大）
    const v = this.voice(0.42 * Math.exp(-near / 170), 240 + 400 * Math.exp(-near / 110), 0.6 * Math.exp(-near / 170))
    if (!v) return
    const { ctx, out, t0 } = v
    const end = t0 + len
    const e = ctx.createGain()
    e.gain.setValueAtTime(0.0001, t0)
    e.gain.exponentialRampToValueAtTime(1, t0 + 0.03)
    e.gain.setValueAtTime(1, end)
    e.gain.exponentialRampToValueAtTime(0.0001, end + 0.14)
    const am = ctx.createGain()
    am.gain.value = 0.68
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 24
    const depth = ctx.createGain()
    depth.gain.value = 0.32
    lfo.connect(depth).connect(am.gain)
    am.connect(e).connect(out)
    lfo.start(t0)
    lfo.stop(end + 0.2)
    for (const [type, f, a] of [['sawtooth', 54, 0.5], ['sawtooth', 58, 0.42], ['square', 109, 0.13], ['triangle', 163, 0.16]] as const) {
      const o = ctx.createOscillator()
      o.type = type
      // 每一聲的尾巴往下沉一點
      o.frequency.setValueAtTime(f, t0)
      o.frequency.setValueAtTime(f, end)
      o.frequency.exponentialRampToValueAtTime(f * 0.86, end + 0.14)
      const g = ctx.createGain()
      g.gain.value = a
      o.connect(g).connect(am)
      o.start(t0)
      o.stop(end + 0.2)
    }
  }

  /**
   * 跟異文對頻：牠的音、你的音一起一直響，調波的時候每一格叫一次（its、mine 赫茲；a、b 各自多大聲 0～1）。
   * 兩個音差一點點的時候會一顫一顫，差幾赫茲就一秒顫幾下（拍音，真的物理）：越準顫得越慢，疊準了變成一個乾淨的音。
   * sec：這一句調幾秒了（照 duetFade 越來越小聲）。its 是 0 = 停
   */
  duet(its: number, mine = 0, a = 1, b = 1, sec = 0): void {
    this.drone(its, mine, a, b, DUET_VOL * duetFade(sec))
  }

  /** 異文開砲蓄了幾成（0～1，0 = 停）：跟對頻同一種嗡嗡聲，越滿越高、越大聲、兩個音打架打得越快。蓄力的時候每一格叫一次 */
  charge(k: number): void {
    const f = 41 + 52 * k
    this.drone(k > 0 ? f : 0, f + 0.8 + 6 * k, 0.8, 0.7, 0.03 + 0.12 * k)
  }

  /** 兩個音一起一直響（duet、charge 共用；its 是 0 = 停） */
  private drone(its: number, mine: number, a: number, b: number, vol: number): void {
    const ctx = this.ctx
    if (its <= 0 || !this.on || !ctx || !this.master) {
      const D = this.duo
      if (!D || !ctx) return
      this.duo = null
      D.g.gain.setTargetAtTime(0, ctx.currentTime, 0.09)
      for (const o of [...D.its, ...D.mine]) o.stop(ctx.currentTime + 0.6)
      return
    }
    const now = ctx.currentTime
    if (!this.duo) {
      const g = ctx.createGain()
      g.gain.value = 0
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 560
      lp.connect(g).connect(this.master)
      const one = (f: number): { o: OscillatorNode[]; v: GainNode } => {
        const v = ctx.createGain()
        v.connect(lp)
        // 鋸齒波：低沉、有變壓器的嗡嗡感；加一個兩倍頻的，小喇叭也聽得到在顫
        const o = [1, 2].map((k) => {
          const s = ctx.createOscillator()
          s.type = k === 1 ? 'sawtooth' : 'triangle'
          s.frequency.value = f * k
          s.connect(v)
          s.start(now)
          return s
        })
        return { o, v }
      }
      const p = one(its)
      const q = one(mine)
      this.duo = { its: p.o, mine: q.o, a: p.v, b: q.v, g }
    }
    const D = this.duo
    for (let k = 0; k < 2; k++) {
      D.its[k].frequency.setTargetAtTime(its * (k + 1), now, 0.02)
      D.mine[k].frequency.setTargetAtTime(mine * (k + 1), now, 0.02)
    }
    D.g.gain.setTargetAtTime(vol, now, 0.12)
    D.a.gain.setTargetAtTime(a, now, 0.03)
    D.b.gain.setTargetAtTime(b, now, 0.03)
  }

  /** 被異文的念力抓住：整艘船突然變重，一股很低的壓力壓過來（不要吱嘎聲） */
  seize(): void {
    const v = this.voice(0.9, 420, 0.5)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    this.note(ctx, out, 'sine', 92, 31, 0.7, t0, 1.7, 0.12)
    this.note(ctx, out, 'sawtooth', 61, 40, 0.12, t0, 1.3, 0.3)
    this.hush(ctx, out, this.brown, 90, 260, 0.8, 2.4, t0, 1.5, 0.5)
  }

  /** 異文聽懂了：一聲長的嗡，底下慢慢疊上高五度的音（滿意，不是警告） */
  heed(): void {
    const v = this.voice(0.4, 760, 0.55)
    if (!v) return
    const { ctx, out, t0 } = v
    for (const [f, a, at] of [[54, 0.5, 0], [54.7, 0.42, 0], [81, 0.34, 0.22], [108.6, 0.22, 0.44], [162, 0.12, 0.62]]) {
      this.note(ctx, out, 'sawtooth', f, f, a, t0 + at, 1.75 - at, 0.24)
    }
  }

  /** 撿到異文的遺物：很重的石頭從地上拔起來、卡進船底的鉤子，跟著牠的嗡聲醒過來 */
  relic(): void {
    const v = this.voice(0.55, 1500, 0.6)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    this.hush(ctx, out, this.brown, 260, 120, 0.8, 2.2, t0, 0.55, 0.04)
    this.metal(ctx, out, 104, 0.32, t0 + 0.38, 0.9)
    for (const [f, a] of [[54, 0.4], [54.8, 0.34], [108, 0.14]]) this.note(ctx, out, 'sawtooth', f, f, a, t0 + 0.42, 1.4, 0.3)
  }

  /** 還給牠第 n 件：身上多一份亮起來，和聲也多疊一層；三件齊了最厚 */
  give(n: number): void {
    const v = this.voice(0.42, 760, 0.55)
    if (!v) return
    const { ctx, out, t0 } = v
    ;[54, 81, 108.6, 162].forEach((f, k) => {
      if (k > n) return
      const at = 0.14 * k
      this.note(ctx, out, 'sawtooth', f, f, 0.46 - 0.1 * k, t0 + at, 1.2 + 0.3 * n - at, 0.18)
      this.note(ctx, out, 'sawtooth', f * 1.013, f * 1.013, 0.3 - 0.06 * k, t0 + at, 1.2 + 0.3 * n - at, 0.18)
    })
  }

  /** 被念力甩回去：壓力先吸緊，一甩出去水從船殼兩邊衝過去 */
  fling(): void {
    const v = this.voice(0.9, 900, 0.6)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    this.note(ctx, out, 'sine', 38, 84, 0.6, t0, 0.75, 0.4)
    this.note(ctx, out, 'sine', 90, 29, 0.8, t0 + 0.6, 1.9, 0.04)
    this.hush(ctx, out, this.brown, 170, 640, 0.6, 2.4, t0 + 0.55, 1.2, 0.5)
    this.hush(ctx, out, this.brown, 640, 130, 0.6, 2.4, t0 + 1.4, 2.2, 0.35)
  }

  /** 井主的觸手撲過來：水被很快地劃開，越來越快、越來越高，最後一下抽在前面 */
  lash(): void {
    const v = this.voice(1, 1500, 0.55)
    if (!v || !this.brown || !this.white) return
    const { ctx, out, t0 } = v
    this.hush(ctx, out, this.brown, 130, 900, 0.9, 2.6, t0, 0.42, 0.26)
    this.hush(ctx, out, this.white, 500, 1700, 1.2, 0.22, t0 + 0.1, 0.32, 0.18)
    this.note(ctx, out, 'sine', 48, 96, 0.55, t0, 0.32, 0.24)
    this.note(ctx, out, 'sine', 88, 30, 0.7, t0 + 0.28, 0.5, 0.01)
  }

  /** 夢沒有醒：假的地形燒起來（on）、燒穿了露出真的。悶悶的一陣風火，不要亮亮的 */
  flare(on: boolean, k = 1): void {
    const v = this.voice((on ? 0.75 : 0.5) * k, on ? 1100 : 620, 0.5)
    if (!v || !this.brown || !this.white) return
    const { ctx, out, t0 } = v
    if (on) {
      this.hush(ctx, out, this.brown, 110, 620, 0.6, 3, t0, 1.15, 0.34)
      this.hush(ctx, out, this.white, 380, 900, 0.9, 0.12, t0 + 0.08, 0.7, 0.22)
      this.note(ctx, out, 'sine', 41, 62, 0.5, t0, 0.8, 0.28)
    } else {
      this.hush(ctx, out, this.brown, 520, 90, 0.6, 2.4, t0, 0.9, 0.05)
      this.note(ctx, out, 'sine', 58, 33, 0.4, t0, 0.7, 0.02)
    }
  }

  /** 拿走井主的項鍊缺的眼睛：黏在千眼旁邊的東西被扯下來，濕濕悶悶的一聲，斷掉的鍊子拖過去輕輕碰一下 */
  pluck(): void {
    const v = this.voice(0.5, 2600, 0.7)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    this.splat(ctx, out, WET.JELLY, 0.9, 0.6, t0, 0.8)
    this.splat(ctx, out, WET.MUD, 0.5, 0.9, t0 + 0.17, 0.9)
    this.note(ctx, out, 'sine', 92, 41, 0.5, t0, 0.55, 0.02)
    this.metal(ctx, out, 112, 0.15, t0 + 0.34, 0.6)
  }

  /** 千眼的小孩叫了一聲（船撞到岩壁）：跟媽媽的叫聲（cry）同一種笛音，高一截、短、抖得厲害，只有兩下，最後往下掉；沒有媽媽那種喉音 */
  whine(): void {
    const v = this.voice(0.85, 2600, 0.5)
    if (!v) return
    const { ctx, out, t0 } = v
    const f = 690 * (0.95 + 0.1 * Math.random())
    const end = t0 + 0.95
    const pipe = ctx.createGain()
    pipe.gain.setValueAtTime(0.0001, t0)
    pipe.gain.exponentialRampToValueAtTime(0.22, t0 + 0.04)
    pipe.gain.exponentialRampToValueAtTime(0.05, t0 + 0.22)
    pipe.gain.exponentialRampToValueAtTime(0.2, t0 + 0.3)
    pipe.gain.exponentialRampToValueAtTime(0.0001, end)
    const am = ctx.createGain()
    am.gain.value = 0.6
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 33
    const depth = ctx.createGain()
    depth.gain.value = 0.4
    lfo.connect(depth).connect(am.gain)
    am.connect(pipe).connect(out)
    lfo.start(t0)
    lfo.stop(end + 0.05)
    for (const det of [1, 1.022, 1.5]) {
      const o = ctx.createOscillator()
      o.type = 'triangle'
      o.frequency.setValueAtTime(f * det * 0.8, t0)
      o.frequency.setTargetAtTime(f * det * 1.25, t0, 0.03)
      o.frequency.setTargetAtTime(f * det * 0.9, t0 + 0.12, 0.05)
      o.frequency.setTargetAtTime(f * det * 1.45, t0 + 0.25, 0.03)
      o.frequency.setTargetAtTime(f * det * 0.6, t0 + 0.42, 0.22)
      o.connect(am)
      o.start(t0)
      o.stop(end + 0.05)
    }
  }

  /** 眼睛裝回井主的項鍊：扣進去沉沉一聲，整條鍊子跟著醒過來（很低的和聲，跟著亮起來的眼珠一層一層疊上去） */
  mend(): void {
    const v = this.voice(0.5, 820, 0.8)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    this.note(ctx, out, 'sine', 74, 36, 0.55, t0, 0.7, 0.01)
    this.metal(ctx, out, 82, 0.3, t0, 1.1)
    this.hush(ctx, out, this.brown, 160, 420, 0.7, 1.6, t0 + 0.1, 0.9, 0.5)
    ;[49, 73.5, 98.4, 147].forEach((f, k) => {
      const at = 0.12 + 0.22 * k
      this.note(ctx, out, 'sawtooth', f, f, 0.42 - 0.09 * k, t0 + at, 2.5 - at, 0.24)
      this.note(ctx, out, 'sawtooth', f * 1.012, f * 1.012, 0.26 - 0.05 * k, t0 + at, 2.5 - at, 0.24)
    })
  }

  /** 井主的項鍊斷了：繃緊的鍊子一聲斷開，眼珠一顆一顆濕濕地滑下來、越掉越快，最後黏成一大坨 */
  beads(): void {
    const v = this.voice(0.5, 5200, 0.9)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    this.metal(ctx, out, 131, 0.3, t0, 0.5)
    this.note(ctx, out, 'sine', 84, 31, 0.6, t0, 1.1, 0.01)
    this.hush(ctx, out, this.brown, 300, 90, 0.8, 1.6, t0, 0.9, 0.02)
    let t = 0.14
    for (let i = 0; i < 13; i++) {
      const u = i / 13
      this.splat(ctx, out, WET.JELLY + Math.floor(BITS * Math.random()), 0.9 - 0.35 * u, 0.7 + 0.6 * u, t0 + t, 0.6)
      t += 0.2 * (1 - u) ** 1.3 + 0.05
    }
    this.splat(ctx, out, WET.SLIME, 0.6, 1.5, t0 + t - 0.1, 1.6)
    this.splat(ctx, out, WET.MUD, 0.55, 1.3, t0 + t, 1.6)
  }

  /** 異文開砲：蓄滿的電一口氣放出來，很粗的電弧燒穿岩石（真的電焊放慢一半），岩石在後面垮下去 */
  beam(): void {
    // 跟超級火山差不多大聲就好：再大聲的話壓縮器壓不住，會破音
    const v = this.voice(0.56, 5200, 1.1)
    if (!v || !this.brown || !this.white) return
    const { ctx, out, t0 } = v
    this.note(ctx, out, 'sine', 118, 25, 0.95, t0, 1.8, 0.01)
    this.note(ctx, out, 'sawtooth', 48, 36, 0.24, t0, 2.9, 0.02)
    this.note(ctx, out, 'sawtooth', 49.1, 37, 0.2, t0, 2.9, 0.02)
    this.hush(ctx, out, this.brown, 520, 130, 0.5, 3, t0, 3.1, 0.03)
    const arc = this.sizzle(ctx, out)
    this.weld(ctx, arc, ARC.SPARKS, 0.62, 0.8, t0, 3)
    this.weld(ctx, arc, ARC.BUZZ, 0.5, 0.3, t0, 1.5)
    this.weld(ctx, arc, ARC.BUZZ, 0.46, 0.3, t0 + 1.4, 1.5)
    this.hush(ctx, out, this.brown, 300, 70, 0.6, 2.2, t0 + 2.3, 2.6, 0.3)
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

  /** 回音：一聲一聲傳遠，每次更小聲、更悶（在很大的水裡撞到東西） */
  private hitEcho(ctx: AudioContext): GainNode {
    if (this.echoIn) return this.echoIn
    const inp = (this.echoIn = ctx.createGain())
    const d = ctx.createDelay(1)
    d.delayTime.value = 0.32
    const dull = ctx.createBiquadFilter()
    dull.type = 'lowpass'
    dull.frequency.value = 850
    const back = ctx.createGain()
    back.gain.value = 0.55
    inp.connect(d).connect(dull)
    dull.connect(back).connect(d)
    dull.connect(this.master!)
    dull.connect(this.verb!)
    return inp
  }

  /**
   * 被千眼咬到：牠整團撞上來，像布丁一樣砸爛散開（使用者要的：布丁砸碎加金屬撞擊，撞擊低沉、有回音，果凍很軟爛，有泡泡）。
   * 撞在鋼板上、一大團砸爛（放慢，聽起來是很大一坨）、碎塊一塊一塊打在船殼上（越後面越小塊、越小聲），最後泡泡冒上去
   */
  bite(): void {
    const v = this.voice(0.26, 8000, 1.3)
    if (!v || !this.white) return
    const { ctx, t0 } = v
    // 撞擊：鋼板的錄音放得很慢就會低沉。不要加低音的「咚」（像打鼓）
    const hit = ctx.createGain()
    hit.gain.value = 0.66
    hit.connect(v.out)
    const send = ctx.createGain()
    send.gain.value = 0.42
    hit.connect(send).connect(this.hitEcho(ctx))
    // 軟爛的部分：太低會悶，太高會脆（像咬西瓜），都收掉
    const goo = ctx.createBiquadFilter()
    goo.type = 'lowshelf'
    goo.frequency.value = 380
    goo.gain.value = -10
    const soft = ctx.createBiquadFilter()
    soft.type = 'lowpass'
    soft.frequency.value = 4200
    soft.Q.value = 0.5
    goo.connect(soft).connect(v.out)
    // 錄音還沒載好：至少有濕濕的一下
    if (!this.splatBuf) this.hush(ctx, goo, this.white, 900, 260, 0.8, 0.9, t0, 0.5, 0.002)
    const slow = 0.92 + 0.16 * Math.random()
    const bit = (): number => WET.JELLY + Math.floor(BITS * Math.random())
    this.clip(ctx, hit, CLIP.HIT + Math.floor(HITS * Math.random()), 0.38 * slow, 2, t0, 0.6)
    // 疊一層沒放那麼慢的：全部放很慢的話只剩悶響，聽不出是鐵
    this.clip(ctx, hit, CLIP.HIT + Math.floor(HITS * Math.random()), 0.62 * slow, 1.7, t0, 0.6)
    this.clip(ctx, hit, CLIP.SCRAPE, 0.55 * slow, 0.7, t0 + 0.03, 0.7)
    this.clip(ctx, hit, Math.random() < 0.5 ? CLIP.PLATES : CLIP.SCRAP, 0.46 * slow, 1.3, t0, 0.8)
    this.splat(ctx, goo, WET.FLESH, 0.85 * slow, 0.45, t0, 0.5)
    this.splat(ctx, goo, WET.SMACK, 0.74 * slow, 1.5, t0 + 0.02, 0.7)
    this.splat(ctx, goo, bit(), 0.55 * slow, 1.7, t0 + 0.06, 1)
    this.splat(ctx, goo, WET.SQUISH, 0.66 * slow, 2.2, t0 + 0.08, 1.3)
    this.splat(ctx, goo, WET.MUD + (Math.random() < 0.5 ? 0 : 1), 0.8 * slow, 1.8, t0 + 0.2, 1.8)
    this.splat(ctx, goo, WET.SLIME, 0.62 * slow, 2, t0 + 0.14, 2)
    // 間隔不規則、越來越疏：散開的碎塊，不是機關槍
    let t = 0.2
    for (let i = 0; i < 8; i++) {
      const u = i / 8
      this.splat(ctx, goo, bit(), 0.45 + 0.35 * u + 0.18 * Math.random(), (1.8 - 1.2 * u) * (0.6 + 0.4 * Math.random()), t0 + t, 0.6)
      t += (0.06 + 0.11 * u) * (0.5 + 1.3 * Math.random())
    }
    // 泡泡：先是大顆低沉的，再一串小的冒上去
    this.splat(ctx, v.out, WET.GLUG, 1.05 * slow, 0.4, t0 + 0.45, 1.7)
    this.splat(ctx, v.out, WET.BUBBLE, 1 * slow, 0.65, t0 + 0.6, 1.8)
    this.splat(ctx, v.out, WET.BUBBLE, 1.45 * slow, 0.45, t0 + 1.3, 1.3)
  }

  // ── 一下一下的聲音：都用下面三種做出來 ───────────────────────────
  /** 一個音：頻率從 f0 滑到 f1，t0 開始響 len 秒，最大 amp */
  private note(ctx: AudioContext, to: AudioNode, type: OscillatorType, f0: number, f1: number, amp: number, t0: number, len: number, rise = 0.008): void {
    const o = ctx.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(f0, t0)
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + len)
    const e = ctx.createGain()
    e.gain.setValueAtTime(0.0001, t0)
    e.gain.exponentialRampToValueAtTime(amp, t0 + rise)
    e.gain.exponentialRampToValueAtTime(0.0001, t0 + len)
    o.connect(e).connect(to)
    o.start(t0)
    o.stop(t0 + len + 0.05)
  }

  /** 一陣雜訊：帶通從 f0 滑到 f1（q 越大越像有音高），t0 開始響 len 秒，最大 amp */
  private hush(ctx: AudioContext, to: AudioNode, buf: AudioBuffer, f0: number, f1: number, q: number, amp: number, t0: number, len: number, rise = 0.01): void {
    const n = ctx.createBufferSource()
    n.buffer = buf
    n.loop = true
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = q
    bp.frequency.setValueAtTime(f0, t0)
    if (f1 !== f0) bp.frequency.exponentialRampToValueAtTime(f1, t0 + len)
    const e = ctx.createGain()
    e.gain.setValueAtTime(0.0001, t0)
    e.gain.exponentialRampToValueAtTime(amp, t0 + rise)
    e.gain.exponentialRampToValueAtTime(0.0001, t0 + len)
    n.connect(bp).connect(e).connect(to)
    n.start(t0, Math.random() * 1.5)
    n.stop(t0 + len + 0.05)
  }

  /** 敲在鋼板上：幾個不成比例的泛音，越高的越快消失 */
  private metal(ctx: AudioContext, to: AudioNode, f: number, amp: number, t0: number, len: number): void {
    for (const [r, a, l] of [[1, 1, 1], [2.32, 0.55, 0.7], [3.87, 0.32, 0.45], [5.41, 0.2, 0.28]]) {
      this.note(ctx, to, 'sine', f * r, f * r * 0.985, amp * a, t0, len * l, 0.004)
    }
  }

  /**
   * 撞到岩壁、被火山彈打到：hard 0～1（輕輕擦到 → 很重的一下）。擦到是鐵板被刮過去；撞到多一下鐵板的撞擊；猛撞再加整疊鋼板砸在一起。
   * 用真的金屬錄音，不要加低沉的「咚」（使用者說像打鼓）
   */
  thump(hard: number): void {
    const k = Math.min(1, Math.max(0, hard))
    const v = this.voice(0.3 + 0.14 * k, 2600 + 2600 * k, 1.2)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    // 錄音還沒載好：至少有刮到的沙沙聲
    if (!this.metalBuf) {
      this.hush(ctx, out, this.white, 1500, 700, 0.7, 0.3 + 0.6 * k, t0, 0.15 + 0.3 * k, 0.002)
      return
    }
    const slow = 0.9 + 0.2 * Math.random()
    // 越重的越慢：聽起來是越大塊的鋼板
    this.clip(ctx, out, CLIP.HIT + Math.floor(HITS * Math.random()), (0.62 - 0.14 * k) * slow, 0.25 + 0.75 * k, t0, 0.9)
    this.clip(ctx, out, Math.random() < 0.5 ? CLIP.SCRAPE : CLIP.DRAG, (0.68 - 0.14 * k) * slow, 0.5, t0 + 0.02 * k, 0.4 + 0.7 * k)
    if (k > 0.4) this.clip(ctx, out, Math.random() < 0.5 ? CLIP.PLATES : CLIP.SCRAP, 0.52 * slow, (k - 0.4) / 0.6, t0, 0.5 + 1.1 * k)
  }

  /** 船底被熱水、噴發柱燙、頂：悶悶的一下，加上滾燙的水沖在鋼板上的嘶聲 */
  groan(hard: number): void {
    const k = Math.min(1, Math.max(0, hard))
    const v = this.voice(0.35 + 0.5 * k, 3000, 0.8)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    this.hush(ctx, out, this.white, 1500, 500, 0.7, 0.16, t0, 0.35 + 0.3 * k, 0.008)
    this.note(ctx, out, 'sine', 70, 44, 0.5 * k, t0, 0.3)
  }

  /** 火山噴了：near 離船幾公尺、size 火山多大。先悶悶的一聲巨響，後面拖著隆隆聲 */
  blast(near: number, size: number): void {
    const d = Math.max(0, near)
    const v = this.voice(Math.min(1, 0.75 + 0.15 * size) * Math.exp(-d / 95), 260 + 1500 * Math.exp(-d / 45), 0.8)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    const len = 1.2 + 0.5 * size
    this.note(ctx, out, 'sine', 86, 24, 1, t0, len, 0.015)
    this.hush(ctx, out, this.brown, 420, 90, 0.5, 4.5, t0, len * 1.5, 0.03)
    this.hush(ctx, out, this.brown, 900, 300, 0.8, 1.6, t0, 0.35)
  }

  /**
   * 放一段真的金屬錄音（METAL 的第 k 段）：slow 放慢幾成（越慢聽起來是越大塊的鋼板），len 秒裡退到沒有。
   * 一開始就是最大聲再退掉：慢慢變大、突然切斷的話像倒放（使用者回報過）
   */
  private clip(ctx: AudioContext, to: AudioNode, k: number, slow: number, amp: number, t0: number, len: number): void {
    if (this.metalBuf) this.piece(ctx, to, this.metalBuf, METAL[k], slow, amp, t0, len)
  }

  /** 跟 clip 一樣，放軟爛的錄音（SPLAT 的第 k 段） */
  private splat(ctx: AudioContext, to: AudioNode, k: number, slow: number, amp: number, t0: number, len: number): void {
    if (this.splatBuf) this.piece(ctx, to, this.splatBuf, SPLAT[k], slow, amp, t0, len)
  }

  /** 跟 clip 一樣，放電焊的錄音（WELD 的第 k 段） */
  private weld(ctx: AudioContext, to: AudioNode, k: number, slow: number, amp: number, t0: number, len: number): void {
    if (this.weldBuf) this.piece(ctx, to, this.weldBuf, WELD[k], slow, amp, t0, len)
  }

  /** clip、splat、weld 共用：放 buf 從 from 秒開始的 dur 秒 */
  private piece(ctx: AudioContext, to: AudioNode, buf: AudioBuffer, [from, dur]: readonly [number, number], slow: number, amp: number, t0: number, len: number): void {
    const n = ctx.createBufferSource()
    n.buffer = buf
    n.playbackRate.value = slow
    const T = Math.min(len, dur / slow)
    const e = ctx.createGain()
    e.gain.setValueAtTime(amp, t0)
    e.gain.setValueAtTime(amp, t0 + 0.35 * T)
    e.gain.linearRampToValueAtTime(0, t0 + T)
    n.connect(e).connect(to)
    n.start(t0, from, dur)
    n.stop(t0 + T + 0.02)
  }

  /**
   * 裂開：low 是船底的裂縫（鋼板被壓扁、撕一下，接著一路劈哩啪啦裂過去），不然是船殼破洞（整片鋼板砸下來、撕開、水衝進來）。
   * 用真的金屬錄音，不要加低沉的「咚」（使用者說像打鼓）。kind：破洞的兩種錄音（試聽用；平常輪流）
   */
  crack(low: boolean, kind = Math.random() < 0.5 ? 0 : 1): void {
    const v = this.voice(low ? 0.3 : kind === 0 ? 0.6 : 0.48, 5200, 1.3)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    const slow = 0.94 + 0.12 * Math.random()
    if (low) {
      this.clip(ctx, out, CLIP.CAN, 0.5 * slow, 0.9, t0, 1)
      this.clip(ctx, out, CLIP.HIT + Math.floor(HITS * Math.random()), 0.45 * slow, 0.8, t0, 0.9)
      this.clip(ctx, out, CLIP.SCRAPE, 0.6 * slow, 0.45, t0 + 0.05, 0.8)
      this.clip(ctx, out, CLIP.CRACKLE, 0.72 * slow, 1, t0 + 0.05, 2)
    } else {
      this.clip(ctx, out, kind === 0 ? CLIP.PLATES : CLIP.SCRAP, 0.66 * slow, 1, t0, 2.6)
      this.clip(ctx, out, CLIP.SCRAPE, 0.5 * slow, 0.5, t0 + 0.12, 1.7)
    }
    // 錄音還沒載好：至少有撞裂的那一下
    if (!this.metalBuf) this.hush(ctx, out, this.white, 2600, 900, 0.7, 0.9, t0, 0.3, 0.002)
    // 水衝進來
    this.hush(ctx, out, this.white, 1100, 600, 0.6, low ? 0.12 : 0.28, t0 + 0.1, low ? 0.8 : 1.6, 0.03)
  }

  /** 斷路器：很重的一聲喀噠（斷電、來電） */
  private breaker(ctx: AudioContext, to: AudioNode, t0: number): void {
    this.metal(ctx, to, 97, 0.4, t0, 0.35)
    this.hush(ctx, to, this.white!, 1500, 700, 1, 0.5, t0, 0.07, 0.002)
    this.note(ctx, to, 'sine', 84, 40, 0.7, t0, 0.18, 0.004)
  }

  /** 沒電了：斷路器跳掉，機器的聲音一路往下掉，最後只剩水聲 */
  powerDown(): void {
    const v = this.voice(0.6, 1700, 0.75)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    this.breaker(ctx, out, t0)
    this.note(ctx, out, 'sawtooth', 124, 19, 0.36, t0 + 0.04, 2.1, 0.03)
    this.note(ctx, out, 'triangle', 249, 31, 0.22, t0 + 0.04, 1.7, 0.03)
  }

  /** 電回來了：斷路器推上去，燈管閃兩下，機器的聲音往上爬 */
  powerUp(): void {
    const v = this.voice(0.7, 3000, 0.75)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    this.breaker(ctx, out, t0)
    for (const [at, len] of [[0.22, 0.05], [0.34, 0.09], [0.52, 0.6]]) {
      this.note(ctx, out, 'square', 100, 100, 0.09, t0 + at, len, 0.004)
      this.hush(ctx, out, this.white, 4200, 3600, 2, 0.1, t0 + at, 0.05, 0.002)
    }
    this.note(ctx, out, 'sawtooth', 23, 92, 0.3, t0 + 0.25, 1.7, 0.9)
    this.note(ctx, out, 'triangle', 46, 185, 0.2, t0 + 0.25, 1.7, 0.9)
  }

  /** 過熱停機：安全閥放蒸氣，然後跟沒電一樣掉下去 */
  overheat(): void {
    const v = this.voice(0.5, 5200, 0.8)
    if (!v || !this.white) return
    this.hush(v.ctx, v.out, this.white, 3400, 1500, 0.6, 0.42, v.t0, 1.5, 0.05)
    this.powerDown()
  }

  /** 電：strong 是過載斷電的那一下，不然是碰到帶電的礦石 */
  zap(strong: boolean): void {
    const v = this.voice(strong ? 0.75 : 0.6, 7000, 0.85)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    const n = strong ? 9 : 4
    for (let k = 0; k < n; k++) {
      const s = t0 + k * 0.045 * (0.6 + 0.8 * Math.random())
      this.hush(ctx, out, this.white, 2500 + 3500 * Math.random(), 1800, 1.2, 0.6 * (1 - k / (n + 2)), s, 0.05, 0.002)
      this.note(ctx, out, 'square', 90 + 60 * Math.random(), 60, 0.12, s, 0.05, 0.002)
    }
    if (strong) this.note(ctx, out, 'sawtooth', 120, 30, 0.35, t0, 0.7, 0.004)
  }

  /** 冰：整艘冰封（shatter = false，結滿的喀啦聲），或冰震裂掉下來（true） */
  ice(shatter: boolean): void {
    const v = this.voice(0.65, 9000, 0.6)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    const n = shatter ? 14 : 9
    for (let k = 0; k < n; k++) {
      const s = t0 + (shatter ? 0.5 * (k / n) ** 1.6 : 0.8 * (k / n)) + 0.03 * Math.random()
      const f = 2200 + 3600 * Math.random()
      this.note(ctx, out, 'sine', f, f * 0.9, 0.12, s, 0.05 + 0.1 * Math.random(), 0.002)
      this.hush(ctx, out, this.white, f, f * 0.7, 3, 0.35, s, 0.04, 0.002)
    }
    if (shatter) this.note(ctx, out, 'sine', 130, 50, 0.5, t0, 0.3)
  }

  /** 金屬卡住：舵卡死（times = 1）、螺旋槳打彎（3：一頓一頓的） */
  clank(times: number): void {
    const v = this.voice(0.55, 2600, 0.85)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    for (let k = 0; k < times; k++) {
      const s = t0 + 0.17 * k
      this.metal(ctx, out, 118 - 9 * k, 0.32, s, 0.6)
      this.hush(ctx, out, this.brown, 520, 240, 1, 1.5, s, 0.16)
    }
  }

  /** 系統當機：一串往下掉的電子音，斷斷續續 */
  glitch(): void {
    const v = this.voice(0.5, 3600, 0.8)
    if (!v) return
    ;[740, 740, 554, 554, 370, 233].forEach((f, k) => this.note(v.ctx, v.out, 'square', f, f * 0.97, 0.16, v.t0 + 0.075 * k, k === 5 ? 0.4 : 0.05, 0.003))
  }

  /** 修對了一下（焊上一點、按對一個鍵）：電焊滋一下、卡榫扣上 */
  good(): void {
    const v = this.voice(0.6, 6500, 0.85)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    for (let k = 0; k < 4; k++) this.hush(ctx, out, this.white, 3000 + 2200 * Math.random(), 2600, 1.2, 0.34 * (1 - 0.18 * k), t0 + 0.028 * k, 0.04, 0.002)
    this.metal(ctx, out, 392, 0.2, t0 + 0.09, 0.22)
  }

  /** 修錯了（按錯、燒穿、太早太晚）：短路的嗡聲，悶悶地敲到鐵板 */
  bad(): void {
    const v = this.voice(0.75, 1500, 0.9)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    this.note(ctx, out, 'sawtooth', 100, 82, 0.34, t0, 0.32, 0.004)
    this.note(ctx, out, 'square', 50, 47, 0.22, t0, 0.32, 0.004)
    this.metal(ctx, out, 88, 0.22, t0 + 0.02, 0.3)
  }

  /** 電焊的出口：火花的劈啪提亮一點（電弧的味道在 4000 Hz 以上，太暗的話只剩嗡嗡聲） */
  private sizzle(ctx: AudioContext, to: AudioNode): AudioNode {
    const b = ctx.createBiquadFilter()
    b.type = 'highshelf'
    b.frequency.value = 3200
    b.gain.value = 6
    // 火花的尖峰很高，直接放大會爆音：超過 1.3 的慢慢壓住
    const inp = ctx.createGain()
    inp.gain.value = 1 / 5
    const cap = ctx.createWaveShaper()
    cap.curve = this.spark ??= Float32Array.from({ length: 1025 }, (_, i) => 1.3 * Math.tanh((5 * (i - 512)) / 512 / 1.3))
    b.connect(inp).connect(cap).connect(to)
    return b
  }

  /** 整個修好了：焊完最後一道，敲一下確定焊牢了，燒紅的鐵碰到水嘶嘶地冷掉（使用者要的：參照真的電焊） */
  fixed(): void {
    const v = this.voice(0.22, 14000, 1.2)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    const slow = 0.94 + 0.12 * Math.random()
    const arc = this.sizzle(ctx, out)
    this.weld(ctx, arc, ARC.BUZZ, slow, 0.2, t0, 0.75)
    this.weld(ctx, arc, ARC.BEAD + Math.floor(BEADS * Math.random()), slow, 2.4, t0, 0.95)
    this.clip(ctx, out, CLIP.HIT + Math.floor(HITS * Math.random()), 0.66 * slow, 1, t0 + 0.86, 0.6)
    this.hush(ctx, out, this.white, 4200, 1500, 0.6, 0.26, t0 + 0.88, 1.1, 0.01)
  }

  /** 撿到打撈箱：絞盤喀喀喀地收，箱子撞上船殼、鎖住 */
  pick(): void {
    const v = this.voice(0.65, 4200, 0.7)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    for (let k = 0; k < 6; k++) this.metal(ctx, out, 330 + 8 * k, 0.13, t0 + 0.075 * k, 0.08)
    this.metal(ctx, out, 139, 0.36, t0 + 0.52, 0.8)
    this.hush(ctx, out, this.brown, 420, 170, 0.9, 1.8, t0 + 0.52, 0.3)
    this.metal(ctx, out, 262, 0.2, t0 + 0.72, 0.3)
  }

  /** 備用鋼板補上船殼：鋼板貼上去，焊兩道，火花慢慢散掉（使用者要的：參照真的電焊） */
  plate(): void {
    const v = this.voice(0.22, 14000, 1.2)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    const slow = 0.94 + 0.12 * Math.random()
    const arc = this.sizzle(ctx, out)
    // 貼上去的那一下：放得很慢才低沉，加一點點回音（使用者要的）。電焊等回音出來才開始，不然蓋掉
    const hit = ctx.createGain()
    hit.connect(out)
    const send = ctx.createGain()
    send.gain.value = 0.08
    hit.connect(send).connect(this.hitEcho(ctx))
    this.clip(ctx, hit, CLIP.HIT + Math.floor(HITS * Math.random()), 0.34 * slow, 0.95, t0, 0.9)
    this.clip(ctx, hit, CLIP.PLATES, 0.4 * slow, 0.45, t0, 0.5)
    this.weld(ctx, arc, ARC.BUZZ, slow, 0.2, t0 + 0.52, 0.7)
    this.weld(ctx, arc, ARC.BEAD + Math.floor(BEADS * Math.random()), slow, 2.2, t0 + 0.52, 0.8)
    this.weld(ctx, arc, ARC.BUZZ, 0.94 * slow, 0.2, t0 + 1.34, 0.75)
    this.weld(ctx, arc, ARC.SPARKS, slow, 2.2, t0 + 1.34, 2.2)
  }

  /** 開進信標、進度記住了（到終點的時候基地也是這樣回應）：無線電的雜訊裡，低低的兩聲應答 */
  mark(): void {
    const v = this.voice(0.6, 3400, 0.5)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    this.hush(ctx, out, this.white, 1900, 1700, 3, 0.16, t0, 0.16, 0.01)
    this.note(ctx, out, 'sine', 587, 583, 0.34, t0 + 0.12, 0.7)
    this.note(ctx, out, 'sine', 440, 437, 0.36, t0 + 0.46, 1.5)
    this.hush(ctx, out, this.white, 1700, 2100, 3, 0.1, t0 + 1.05, 0.12, 0.01)
  }

  /**
   * 基地的無線電：喀一聲接通，沙沙的雜訊裡一段摩斯密碼，發完「嘶」一下斷掉。clear 0～1：訊號多好
   * （越靠近據點越清楚，遠的時候忽大忽小、快被雜訊蓋掉）。不要放人聲（使用者覺得詭異）。
   * 就在駕駛艙裡的小喇叭：只留中間的頻率、有點破音、沒有殘響。每個聲音都是一開始就到最大聲再退掉（反過來聽起來像倒放）
   */
  radio(clear: number): void {
    const { ctx, white } = this
    if (!this.on || !ctx || !this.master || !white || ctx.state !== 'running') return
    const c = Math.min(1, Math.max(0, clear))
    const t0 = ctx.currentTime + 0.005
    const filter = (type: BiquadFilterType, f: number, q: number): BiquadFilterNode => {
      const b = ctx.createBiquadFilter()
      b.type = type
      b.frequency.value = f
      b.Q.value = q
      return b
    }
    const gain = (v: number): GainNode => {
      const g = ctx.createGain()
      g.gain.value = v
      return g
    }
    const inp = gain(1)
    const clip = ctx.createWaveShaper()
    clip.curve = this.fuzz ??= Float32Array.from({ length: 257 }, (_, i) => Math.tanh((3 * (i - 128)) / 128))
    inp.connect(filter('highpass', 420, 0.8)).connect(filter('lowpass', 2500, 0.9)).connect(clip).connect(filter('peaking', 1300, 1)).connect(gain(0.065)).connect(this.master)

    const src = ctx.createBufferSource()
    src.buffer = white
    src.loop = true
    const air = gain(0)
    src.connect(air).connect(inp)

    let t = t0 + 0.3
    const o = ctx.createOscillator()
    o.frequency.value = MORSE_F * (0.97 + 0.06 * Math.random())
    const key = gain(0)
    o.connect(key).connect(inp)
    for (const ch of MORSE[Math.floor(MORSE.length * Math.random())]) {
      if (ch === ' ') {
        t += 2 * DIT
        continue
      }
      const len = ch === '-' ? 3 * DIT : DIT
      // 訊號差的時候忽大忽小；頭尾各 5 毫秒的坡，不要喀喀響
      const a = (0.16 + 0.24 * c) * (1 - 0.6 * (1 - c) * Math.random())
      key.gain.setValueAtTime(0, t)
      key.gain.linearRampToValueAtTime(a, t + 0.005)
      key.gain.setValueAtTime(a, t + len - 0.005)
      key.gain.linearRampToValueAtTime(0, t + len)
      t += len + DIT
    }
    o.start(t0)
    o.stop(t + 0.05)

    // 沙沙聲：接通就有，發密碼的時候退到後面，訊號差的時候忽大忽小；發完「嘶」一下
    const end = t + 0.12
    const hiss = 0.34 - 0.24 * c
    air.gain.setValueAtTime(0.75, t0)
    air.gain.setTargetAtTime(hiss, t0 + 0.03, 0.05)
    for (let u = t0 + 0.3; u < end - 0.1; u += 0.07 + 0.2 * Math.random()) air.gain.setTargetAtTime(hiss * (1 + (1 - c) * (1.6 * Math.random() - 0.7)), u, 0.012)
    air.gain.cancelScheduledValues(end)
    air.gain.setValueAtTime(0.8, end)
    air.gain.setTargetAtTime(0, end + 0.05, 0.045)
    src.start(t0, Math.random())
    src.stop(end + 0.4)
    // 按鍵的喀聲
    for (const at of [t0, end + 0.16]) this.hush(ctx, inp, white, 900, 700, 1.5, 1.6, at, 0.025, 0.001)
  }

  /** 遠遠的悶響：不知道是岩石還是什麼東西，幾乎只聽得到殘響 */
  distant(): void {
    const v = this.voice(1, 460, 0.2)
    if (!v || !this.brown) return
    const { ctx, out, t0 } = v
    this.note(ctx, out, 'sine', 66 + 20 * Math.random(), 27, 0.8, t0, 1.4, 0.03)
    this.hush(ctx, out, this.brown, 210, 80, 0.7, 2.2, t0, 1.6, 0.05)
  }

  /** 警報喇叭：兩聲低沉的，n 次（閘門要動了） */
  private klaxon(ctx: AudioContext, to: AudioNode, t0: number, n: number): void {
    for (let k = 0; k < n; k++) {
      const s = t0 + 1.05 * k
      for (const [f, a] of [[98, 0.24], [73.4, 0.24], [49, 0.2]]) {
        const o = ctx.createOscillator()
        o.type = 'sawtooth'
        o.frequency.setValueAtTime(f * 0.94, s)
        o.frequency.linearRampToValueAtTime(f, s + 0.07)
        const e = ctx.createGain()
        e.gain.setValueAtTime(0.0001, s)
        e.gain.linearRampToValueAtTime(a, s + 0.04)
        e.gain.setValueAtTime(a, s + 0.5)
        e.gain.exponentialRampToValueAtTime(0.0001, s + 0.8)
        o.connect(e).connect(to)
        o.start(s)
        o.stop(s + 0.85)
      }
    }
  }

  /** 閘門要動了：警報喇叭；open：先退開三根門栓、洩壓（之後一直響著的是 BED.GATE） */
  gate(open: boolean): void {
    // 整扇門五十幾公尺高：全部壓在低頻，高的只留一點點（使用者要的）
    const v = this.voice(1, 620, 0.5)
    if (!v || !this.white || !this.brown) return
    const { ctx, out, t0 } = v
    this.klaxon(ctx, out, t0, open ? 3 : 2)
    if (!open) return
    for (let k = 0; k < 3; k++) this.bolt(ctx, out, t0 + 0.1 + 0.34 * k)
    // 洩壓：悶悶的一大口氣；門板鬆開的那一下，整個基地跟著震
    this.hush(ctx, out, this.brown, 340, 130, 0.5, 3.2, t0 + 1.1, 2.4, 0.2)
    this.note(ctx, out, 'sine', 52, 24, 0.9, t0 + 1.1, 1.8, 0.05)
  }

  /** 一根門栓：很重的喀噠 */
  private bolt(ctx: AudioContext, to: AudioNode, t0: number): void {
    this.metal(ctx, to, 58, 0.46, t0, 0.8)
    this.hush(ctx, to, this.brown!, 330, 120, 0.8, 3, t0, 0.24, 0.003)
    this.note(ctx, to, 'sine', 56, 27, 1, t0, 0.34, 0.003)
  }

  /** 水密門的手輪轉一格：齒輪喀喀兩下、一根門栓滑進去；last 是最後一根：整扇門壓緊，外面的水聲被關在外面 */
  latch(last: boolean): void {
    const v = this.voice(last ? 0.85 : 0.6, 2400, 0.75)
    if (!v || !this.brown || !this.white) return
    const { ctx, out, t0 } = v
    for (let k = 0; k < 2; k++) this.hush(ctx, out, this.white, 1500 - 300 * k, 900, 2.4, 0.42, t0 + 0.07 * k, 0.035, 0.002)
    this.metal(ctx, out, 176, 0.2, t0 + 0.02, 0.2)
    this.bolt(ctx, out, t0 + 0.15)
    if (!last) return
    this.note(ctx, out, 'sine', 62, 24, 0.9, t0 + 0.42, 0.9, 0.006)
    this.metal(ctx, out, 47, 0.5, t0 + 0.42, 1.6)
    this.hush(ctx, out, this.brown, 520, 110, 0.6, 2.4, t0 + 0.45, 1.1, 0.02)
  }

  /** 水密門的手輪按錯：一根門栓彈回去，手輪往回甩一格（跟 bad 的嗡聲一起響，所以沒有低頻） */
  unlatch(): void {
    const v = this.voice(0.55, 3000, 0.75)
    if (!v || !this.white) return
    const { ctx, out, t0 } = v
    this.metal(ctx, out, 131, 0.42, t0 + 0.01, 0.5)
    for (let k = 0; k < 3; k++) this.hush(ctx, out, this.white, 1100 + 260 * k, 900, 2.4, 0.4 - 0.1 * k, t0 + 0.09 + 0.055 * k, 0.03, 0.002)
  }

  /** 門板停下來：shut 是兩片門板撞在一起、三根門栓一根一根鎖上，外面的水被抽掉；不然是開到底的一聲。home：船在裡面 */
  slam(shut: boolean, home = false): void {
    const v = this.voice(shut ? 1 : 0.85, 900, 0.55)
    if (!v || !this.brown || !this.white) return
    const { ctx, out, t0 } = v
    this.note(ctx, out, 'sine', 50, 20, 1, t0, shut ? 1.8 : 1.1, 0.006)
    this.hush(ctx, out, this.brown, 300, 80, 0.6, shut ? 5 : 3.4, t0, shut ? 1.4 : 0.9, 0.006)
    this.metal(ctx, out, 41, 0.6, t0, shut ? 3 : 1.6)
    if (!shut) return
    for (let k = 0; k < 3; k++) this.bolt(ctx, out, t0 + 0.6 + 0.36 * k)
    this.hush(ctx, out, this.brown, 420, 160, 0.5, 2, t0 + 1.8, 2.4, 0.3)
    if (!home) return
    // 到家了：很低、很暖的一個和弦慢慢亮起來，跟一路上的壓迫感不一樣
    for (const [f, a] of [[65.4, 0.3], [98, 0.24], [131, 0.2], [164.8, 0.14]]) this.note(ctx, out, 'triangle', f, f, a, t0 + 1.5, 4, 1.2)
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
