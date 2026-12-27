/**
 * 地形：一條往左右無限延伸的海底峽谷（洞穴）。天花板、地板上下起伏，有鐘乳石、石筍、海床上的大石頭、浮在中間的岩塊。
 *
 * - 形狀是一個「密度」函數 F(x, y)（公尺；正的是岩石），用雜訊疊出來，同一個種子永遠長一樣
 * - 每 32 公尺切一塊（Chunk），第一次用到才算：每 0.25 公尺一格，存「到岩壁的距離」（sdf，岩石裡是負的）和
 *   往外的法向量。距離用 F / |∇F| 估（只有靠近岩壁的地方準，聲納、畫面也只用到那裡）
 * - 每一塊另外記回波（echoT、echoA）：聲納的波打到岩壁的哪裡、什麼時候、多強（sonar.ts 寫、render.ts 讀），
 *   等於一張會慢慢褪色的「聲納記憶」。只有 CPU 版的畫面會讀，第一次要寫的時候才配（Chunk.wakeEcho）
 *
 * 座標：x 往右、y 往上，單位公尺。y 只算 Y0～Y1，外面都當成岩石。
 *
 * 地形長什麼樣子由 Shape 決定：預設是 CanyonShape（自由探索那條無限長的峽谷）；關卡用 level/cave.ts 的 CaveShape
 * （有起點、終點，照產生的路線挖出來的洞穴）。Terrain 只管切塊、算距離和法向量、回波記憶，換一種地形不用改這裡
 */
import { clamp, fbm1, fbm2, hash1, smoothstep } from './noise'

export const TEX = 0.25 // 一格幾公尺
export const CHUNK = 128 // 一塊幾格寬
export const CHUNK_M = CHUNK * TEX // 一塊幾公尺寬（32）
/**
 * 上下的範圍：關卡是上下四層的洞穴網路（每層之間隔一層岩石），還要放得下兩百多公尺高的大洞窟。
 * 每一欄只算形狀說的那一段（Shape.lo～hi），距離、法向量也只算整塊裡有用到的那幾列，外面直接當成很深的岩石，
 * 所以範圍大不會變慢（記憶體大一點：一塊大約 2 MB，CPU 版的畫面加上回波記憶 3.3 MB）
 */
export const Y0 = -160
export const Y1 = 160
export const ROWS = Math.round((Y1 - Y0) / TEX) // 1280
/** sdf、法向量一列幾格：右邊多存一格（下一塊的第一格），雙線性內插才不用跨塊 */
export const STRIDE = CHUNK + 1
/** 回波亮多深（從岩壁表面往岩石裡，公尺） */
export const SKIN = 1.6
export const DMAX = 16
/** 地形特徵（鐘乳石、大石頭…）每一段多寬（公尺） */
const SEG = 36
/** 一定過得去的通道的半徑（公尺）：潛水艇從龍骨到桅杆頂大約 17 公尺，上下各留一點 */
export const TUBE = 10.5
/**
 * 地形特徵影響多遠（公尺）：超過這個距離才不算它。距離記到 DMAX 為止，所以至少要 DMAX 再多一點，
 * 不然特徵的距離在中間突然出現、消失，海水裡會有一道看不見的牆
 */
const REACH = DMAX + 2
/** 岩壁的起伏只算到離岩壁多遠（公尺）；最後 7 公尺慢慢淡掉 */
const ROUGH = DMAX + 6
/**
 * 簡化的地形（coarse）只在岩石深處（密度 ≥ DEEP 公尺，大約是在岩石裡多深）內插，海水、靠近岩壁的岩石照樣每一點都算。
 * 海水裡不能內插：內插的點落在兩面牆正中間（密度的谷底）的話，兩邊的斜率被平均掉，「距離 = 密度 / 斜率」會估得太遠
 * （試過：離岩壁 3～6 公尺的地方估遠 2～3 公尺，碰撞框的大圓半徑快 5 公尺，會陷進岩石；聲納的光線也會一步跨太遠）。
 * 岩石深處畫面看不到（探照燈、回波只到岩壁表面幾公尺）、碰撞不會陷那麼深、聲納的光線碰到岩石就停了
 */
const DEEP = 4
/** 簡化的地形：岩石裡多深以外才做 tighten()（外面的點都是真的算的，不動） */
const TIGHT = 3
/**
 * 簡化的地形：兩邊的點都在岩石深處（密度 ≥ DEEP），或都在離岩壁很遠的海水裡（密度夾到 -REACH 了）的話，中間的點內插。
 * 海水只在「兩邊都夾到 -REACH」的時候內插：那裡算出來的密度本來就是 -REACH（離岩壁至少 REACH），內插出來一樣，
 * 距離、斜率都不會變（不會有上面說的估太遠的問題）
 */
const far = (f0: number, f1: number): boolean => (f0 >= DEEP && f1 >= DEEP) || (f0 <= -REACH && f1 <= -REACH)

/**
 * 岩石的種類（Chunk.mat）：畫面照這個上色（冰是淡藍色、探照燈照得進去比較深）；
 * 礦石（關卡的礦脈區）吸收聲波，聲納的回波只有一半（sonar.ts 的 ORE_ECHO），探照燈下是暗暗的金屬色、一點一點反光；
 * 帶電的礦石（關卡的帶電礦石區）自己發藍紫色的光、閃火花，碰到會累積電壓（world.ts 的 volt），回波跟一般的岩石一樣；
 * 結冰的岩石（冰區的地板、牆）只是看起來不一樣：表面包著一層冰（level/ice.ts 的 ICED），回波、碰撞都跟一般的岩石一樣
 */
export const TMAT = { ROCK: 0, ICE: 1, ORE: 2, CHARGE: 3, ICED: 4 } as const

/**
 * 地形的形狀：密度函數（正的是岩石，數值大約是到岩壁的距離）。一欄一欄算：column(x) 先把這一欄共用的東西算好
 * （中線、附近的地形特徵…），再一格一格呼叫 density(x, y)
 */
export interface Shape {
  /**
   * 這一欄要用的東西先算好；整欄都是很深的岩石（附近沒有水）就回傳 true，不用一格一格算。
   * 同時填 lo、hi：這一欄只有 lo～hi 之間可能不是很深的岩石（外面的密度一定 ≥ REACH），其他的列不用算
   */
  column(x: number): boolean
  lo: number
  hi: number
  /**
   * 密度（正的是岩石）；同時把這一點是哪一種岩石寫到 mat（TMAT）、這一點到岩石「至少」多遠寫到 clear
   * （知道的話：關卡的核心一定是水，裡面的點到岩石至少是到核心邊緣的距離；不知道就 0）
   */
  density(x: number, y: number): number
  mat: number
  clear: number
  /** 通道的中間、半高（魚群、鏡頭用） */
  centerY(x: number): number
  halfH(x: number): number
  /** 一定過得去的通道的中線（自由探索的自動駕駛照這條開） */
  pathY(x: number): number
  /** 離 x0～x1 很遠的快取丟掉 */
  prune(x0: number, x1: number): void
}

/** 一塊的資料（別的執行緒算好傳過來的；欄位跟 Chunk 一樣） */
export interface ChunkData {
  sdf: Float32Array
  mat: Uint8Array
  nx: Float32Array
  ny: Float32Array
}

/** 還沒有回波記憶的塊共用的空陣列 */
const NO_ECHO = new Float32Array(0)

export class Chunk implements ChunkData {
  /** 到岩壁的距離（公尺，岩石裡是負的），STRIDE × ROWS */
  readonly sdf: Float32Array
  /** 岩石的種類（TMAT），STRIDE × ROWS（跟 sdf 一樣排，GPU 版一起上傳） */
  readonly mat: Uint8Array
  /** 往外（岩石 → 海水）的法向量 */
  readonly nx: Float32Array
  readonly ny: Float32Array
  /**
   * 回波：什麼時候被打到（秒）、多強；CHUNK × ROWS。長度 0 = 還沒有回波：GPU 版的回波直接從最近幾個 ping 算，
   * 用不到這兩個（一塊 1.3 MB），所以波真的打到、而且要記的時候才配
   */
  echoT: Float32Array = NO_ECHO
  echoA: Float32Array = NO_ECHO

  readonly k: number

  /** d：別的執行緒算好的資料（直接拿來用，不用再配置） */
  constructor(k: number, d?: ChunkData) {
    this.k = k
    this.sdf = d?.sdf ?? new Float32Array(STRIDE * ROWS)
    this.mat = d?.mat ?? new Uint8Array(STRIDE * ROWS)
    this.nx = d?.nx ?? new Float32Array(STRIDE * ROWS)
    this.ny = d?.ny ?? new Float32Array(STRIDE * ROWS)
  }

  /** 第一次要寫回波：配好 */
  wakeEcho(): void {
    this.echoT = new Float32Array(CHUNK * ROWS).fill(-1e9)
    this.echoA = new Float32Array(CHUNK * ROWS)
  }
}

/**
 * 幫忙算地形塊的別的執行緒（platform/terrain-farm.ts 用 Web Worker；core 不管怎麼做到的）。
 * 關卡的一塊要算一兩百毫秒（手機更久），在主執行緒每一格只能分一點點時間慢慢算，潛水艇開快一點就追不上，
 * 追不上就只好在畫面那一格當場整塊算完（整個畫面卡住）。交給別的執行緒的話主執行緒完全不用花時間
 */
export interface ChunkFarm {
  /** 還能再交幾塊（交太多的話，之後要的近的塊排在後面要等很久） */
  room(): number
  /** 第 k 塊交出去算；算好了會呼叫 Terrain.adopt() */
  send(k: number): void
}

/**
 * 正在算的一塊：先一欄一欄算密度（最花時間），再一段一段算距離、法向量。
 * 分成小段是為了可以分好幾格畫面慢慢算（一塊一次算完要十幾毫秒，等於整格畫面卡一下）
 */
interface Job {
  ch: Chunk
  /** 密度、岩石種類的暫存（慢慢算的那一塊有自己的一份，中間有別的塊要馬上算也不會弄亂） */
  F: Float32Array
  M: Uint8Array
  /** 到岩石至少多遠（Shape.clear） */
  L: Float32Array
  /** 密度算到第幾欄（-1～CHUNK + 1），算完以後距離、法向量算到第幾列 */
  a: number
  b: number
  /** 每一欄算過的列（Shape.lo～hi）合起來的範圍：外面整列都是很深的岩石 */
  lo: number
  hi: number
  /** 花了多久（毫秒） */
  ms: number
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** 地形特徵：從天花板垂下來（dir -1）或從地板長上去（dir 1）的尖石；或一塊橢圓的石頭 */
type Feature =
  | { kind: 'spike'; x: number; base: number; tip: number; w: number; bend: number }
  | { kind: 'blob'; x: number; y: number; rx: number; ry: number }

export class Terrain {
  private chunks = new Map<number, Chunk>()
  private F = new Float32Array((CHUNK + 3) * (ROWS + 2))
  private M = new Uint8Array((CHUNK + 3) * (ROWS + 2))
  private L = new Float32Array((CHUNK + 3) * (ROWS + 2))
  /** 慢慢算的那一塊（prefetch 每次算一點）和它的密度暫存 */
  private bg: Job | null = null
  private Fbg = new Float32Array((CHUNK + 3) * (ROWS + 2))
  private Mbg = new Uint8Array((CHUNK + 3) * (ROWS + 2))
  private Lbg = new Float32Array((CHUNK + 3) * (ROWS + 2))
  /** tighten() 的暫存（簡化的地形才用） */
  private S: Float32Array | null = null
  /** 算一塊花了多久（毫秒，除錯用；慢慢算的話是加起來的時間） */
  msBuild = 0
  /** 要用的時候還沒算好、只好當場整塊算完的次數（除錯用：畫面會卡一下） */
  syncBuilds = 0
  /** 幫忙算的別的執行緒（沒有的話 prefetch() 自己分很多格慢慢算） */
  farm: ChunkFarm | null = null
  /** 交出去、還沒收到的塊 */
  private asked = new Set<number>()
  readonly shape: Shape
  readonly seed: number
  readonly coarse: boolean

  /**
   * coarse（簡化的地形，手機用）：密度先在奇數欄、每隔一列算（四分之一的點），其他的點能用旁邊的內插就不算。
   * 實際上岩石深處、離岩壁很遠的海水才能內插（見 DEEP），岩壁附近照樣每一點都算：關卡的一塊少算四成的點、快三成左右，
   * 手機的背景執行緒（大多跑在省電的小核心上）比較追得上，也比較不會發熱降頻。
   * 岩壁少了最細的紋路（0.25 公尺的坑洞變平滑一點），形狀、路線、核心都一樣（核心照樣最後挖出來）。
   * 同一個裝置上主執行緒和背景執行緒要一樣（terrain-farm.ts 照這個傳給 Worker），算出來才會一模一樣
   */
  constructor(seed = 1, shape?: Shape, coarse = false) {
    this.seed = seed
    this.coarse = coarse
    this.shape = shape ?? new CanyonShape(seed)
  }

  centerY(x: number): number {
    return this.shape.centerY(x)
  }

  halfH(x: number): number {
    return this.shape.halfH(x)
  }

  pathY(x: number): number {
    return this.shape.pathY(x)
  }

  /** 第 k 塊（沒有就馬上算；正好在慢慢算的話，把剩下的算完） */
  chunk(k: number): Chunk {
    if (k === this.lastK && this.lastC) return this.lastC
    let ch = this.chunks.get(k)
    if (!ch) {
      if (this.bg && this.bg.ch.k === k) {
        const job = this.bg
        this.bg = null
        while (!this.work(job)) {
          // 一直算到好
        }
        ch = job.ch
      } else ch = this.build(k)
      this.syncBuilds++
      this.chunks.set(k, ch)
    }
    this.lastK = k
    this.lastC = ch
    return ch
  }

  /** 馬上整塊算好第 k 塊，不存起來（chunk() 用；別的執行緒算好以後整塊傳走） */
  build(k: number): Chunk {
    const job = this.begin(k, this.F, this.M, this.L)
    while (!this.work(job)) {
      // 一直算到好
    }
    return job.ch
  }

  /**
   * 別的執行緒算好的第 k 塊。等不及、自己先算好的話不要換掉：回波的記憶可能已經寫在那一塊上了
   * （兩邊算出來的地形一模一樣，同一份程式、同一個種子）
   */
  adopt(k: number, d: ChunkData): void {
    this.asked.delete(k)
    if (!this.chunks.has(k)) this.chunks.set(k, new Chunk(k, d))
  }

  /** 換回自己算（別的執行緒壞了、換了一個世界）：交出去還沒收到的忘掉，之後照常自己慢慢算 */
  dropFarm(): void {
    this.farm = null
    this.asked.clear()
  }

  // 上一次查的塊（畫面一列一列往右查，通常連續好幾百次都是同一塊）
  private lastK = NaN
  private lastC: Chunk | null = null

  has(k: number): boolean {
    return this.chunks.has(k)
  }

  /**
   * x0～x1 之間的地形先算好，從中間往兩邊（離潛水艇近的先算）。一次最多花大約 budget 毫秒：
   * 一塊算不完就記著，下一次接著算（每一格畫面都花一點點，不會有哪一格突然卡住）
   */
  prefetch(x0: number, x1: number, budget: number): void {
    const t0 = now()
    const k0 = Math.floor(x0 / CHUNK_M)
    const k1 = Math.floor(x1 / CHUNK_M)
    const kc = Math.floor((x0 + x1) / 2 / CHUNK_M)
    const farm = this.farm
    if (farm) {
      // 有別的執行緒幫忙：近的先交出去（一次只交幾塊，潛水艇走了以後新的近的塊才不用排在一堆遠的後面）
      for (let d = 0; d <= Math.max(kc - k0, k1 - kc); d++) {
        for (let s = 0; s < 2; s++) {
          const k = s === 0 ? kc + d : kc - d
          if (k < k0 || k > k1 || (s === 1 && d === 0)) continue
          if (this.chunks.has(k) || this.asked.has(k)) continue
          if (farm.room() <= 0) return
          this.asked.add(k)
          farm.send(k)
        }
      }
      return
    }
    for (;;) {
      if (!this.bg) {
        let next = NaN
        for (let d = 0; d <= Math.max(kc - k0, k1 - kc); d++) {
          if (kc + d <= k1 && !this.chunks.has(kc + d)) {
            next = kc + d
            break
          }
          if (kc - d >= k0 && !this.chunks.has(kc - d)) {
            next = kc - d
            break
          }
        }
        if (Number.isNaN(next)) return
        this.bg = this.begin(next, this.Fbg, this.Mbg, this.Lbg)
      }
      if (this.work(this.bg)) {
        this.chunks.set(this.bg.ch.k, this.bg.ch)
        this.bg = null
      }
      if (now() - t0 > budget) return
    }
  }

  /** x0～x1 之間的地形塊算好幾成了（0～1；分段載入的進度條） */
  readyFrac(x0: number, x1: number): number {
    const k0 = Math.floor(x0 / CHUNK_M)
    const k1 = Math.floor(x1 / CHUNK_M)
    let n = 0
    for (let k = k0; k <= k1; k++) if (this.chunks.has(k)) n++
    return n / (k1 - k0 + 1)
  }

  /** 離 x0～x1 很遠的塊丟掉（回波的記憶也一起丟掉；回來時地形會重算出一樣的） */
  prune(x0: number, x1: number): void {
    const k0 = Math.floor(x0 / CHUNK_M) - 2
    const k1 = Math.floor(x1 / CHUNK_M) + 2
    for (const k of this.chunks.keys()) if (k < k0 || k > k1) this.chunks.delete(k)
    if (this.bg && (this.bg.ch.k < k0 || this.bg.ch.k > k1)) this.bg = null
    this.lastK = NaN
    this.lastC = null
    this.shape.prune(x0, x1)
  }

  get size(): number {
    return this.chunks.size
  }

  /** 回波記憶全部丟掉（換成 GPU 版的畫面，不用記了；換回來的時候 sonar.ts 的 replayEcho 重算） */
  dropEcho(): void {
    for (const ch of this.chunks.values()) ch.echoT = ch.echoA = NO_ECHO
  }

  /** 開始算第 k 塊 */
  private begin(k: number, F: Float32Array, M: Uint8Array, L: Float32Array): Job {
    return { ch: new Chunk(k), F, M, L, a: -1, b: 0, ms: 0, lo: ROWS, hi: -1 }
  }

  /** 算一小段：密度的一欄，或距離、法向量的 16 列。整塊算完回傳 true */
  private work(job: Job): boolean {
    const t0 = now()
    if (job.a <= CHUNK + 1) this.column(job)
    else this.rows(job, 16)
    job.ms += now() - t0
    if (job.b < ROWS) return false
    if (this.coarse) {
      const t1 = now()
      this.tighten(job.ch)
      job.ms += now() - t1
    }
    this.msBuild = job.ms
    return true
  }

  /**
   * 密度的一欄（多算一圈：左右各一欄、上下各一列，算斜率用）。
   * 簡化的地形（coarse）：奇數欄（-1、1、…、CHUNK + 1）每隔一列算；偶數欄先算右邊那一欄，再取左右兩欄的平均，一次前進兩欄。
   * 只在岩石深處內插（見 DEEP）。CHUNK 是偶數，兩塊交界重疊的那一欄（這一塊的 CHUNK - 1 = 下一塊的 -1）兩邊都是奇數、
   * 都是一樣算的，所以塊跟塊接得起來
   */
  private column(job: Job): void {
    const a = job.a
    if (!this.coarse) {
      this.fill(job, a, false)
      job.a++
    } else if ((a & 1) !== 0) {
      this.fill(job, a, true)
      job.a++
    } else {
      this.fill(job, a + 1, true)
      // 兩塊交界的那一欄（0、CHUNK）不取左右的平均：兩塊各自算的時候一定要一模一樣（見 tighten()）
      if (a === 0 || a === CHUNK) this.fill(job, a, true)
      else this.blend(job, a)
      job.a += 2
    }
  }

  /** 算第 a 欄的密度、岩石種類、到岩石至少多遠（half：每隔一列算，中間的上下兩列都在岩石深處的話取平均，不然真的算） */
  private fill(job: Job, a: number, half: boolean): void {
    const FW = CHUNK + 3
    const { F, M, L } = job
    const shape = this.shape
    const x = job.ch.k * CHUNK_M + (a + 0.5) * TEX
    if (shape.column(x)) {
      // 整欄都是很深的岩石（關卡的路線外面）：不用一格一格算
      for (let b = -1; b <= ROWS; b++) this.point(job, (b + 1) * FW + (a + 1), x, b, true)
      return
    }
    // 只算形狀說可能有水的那一段（其他的是很深的岩石，跟上面整欄都是岩石一樣填）
    const bLo = Math.max(-1, Math.floor((shape.lo - Y0) / TEX - 0.5))
    const bHi = Math.min(ROWS, Math.ceil((shape.hi - Y0) / TEX - 0.5))
    job.lo = Math.min(job.lo, bLo)
    job.hi = Math.max(job.hi, bHi)
    for (let b = -1; b <= ROWS; b++) {
      // 每隔一列：跟 bLo 差奇數列的之後再補（最後一列 bHi 一定算，補的時候上下兩列都是真的算的）
      if (half && b > bLo && b < bHi && ((b - bLo) & 1) !== 0) continue
      this.point(job, (b + 1) * FW + (a + 1), x, b, b < bLo || b > bHi)
    }
    if (!half) return
    for (let b = bLo + 1; b < bHi; b += 2) {
      const q = (b + 1) * FW + (a + 1)
      if (far(F[q - FW], F[q + FW])) this.mid(F, M, L, q, FW)
      else this.point(job, q, x, b, false)
    }
  }

  /**
   * 第 a 欄（簡化的地形；左右兩欄都已經算好）：左右兩欄都在岩石深處的取平均，其他的（海水、靠近岩壁）真的算
   * （要真的算的時候才準備這一欄）
   */
  private blend(job: Job, a: number): void {
    const FW = CHUNK + 3
    const { F, M, L } = job
    const shape = this.shape
    const x = job.ch.k * CHUNK_M + (a + 0.5) * TEX
    let deep = -1 // -1：這一欄還沒準備；1：整欄都是很深的岩石；0：lo～hi 之間要算
    let bLo = 0
    let bHi = -1
    for (let b = -1; b <= ROWS; b++) {
      const q = (b + 1) * FW + (a + 1)
      if (far(F[q - 1], F[q + 1])) {
        this.mid(F, M, L, q, 1)
        continue
      }
      if (deep < 0) {
        deep = shape.column(x) ? 1 : 0
        if (deep === 0) {
          bLo = Math.max(-1, Math.floor((shape.lo - Y0) / TEX - 0.5))
          bHi = Math.min(ROWS, Math.ceil((shape.hi - Y0) / TEX - 0.5))
          job.lo = Math.min(job.lo, bLo)
          job.hi = Math.max(job.hi, bHi)
        }
      }
      this.point(job, q, x, b, deep === 1 || b < bLo || b > bHi)
    }
  }

  /** 第 b 列（在第 q 格）真的算（deep：形狀說這裡一定是很深的岩石，直接填） */
  private point(job: Job, q: number, x: number, b: number, deep: boolean): void {
    const { F, M, L } = job
    if (deep) {
      F[q] = REACH
      M[q] = TMAT.ROCK
      L[q] = 0
      return
    }
    const shape = this.shape
    // 先夾在 ±REACH 以內：離岩壁很遠的地方（海水中間、岩石深處）就算密度有一點跳動，算出來的斜率也是 0，
    // 不會因為「距離 = 密度 / 斜率」被放大成一道假的薄牆
    F[q] = clamp(shape.density(x, Y0 + (b + 0.5) * TEX), -REACH, REACH)
    M[q] = shape.mat
    L[q] = shape.clear
  }

  /**
   * 第 q 點 = 前後兩點（q - d、q + d）的平均：密度、到岩石至少多遠都取平均；岩石的種類用密度大的那一點的（比較「裡面」的那一邊）。
   * 到岩石至少多遠（核心裡到核心邊緣多遠）不取兩邊小的那個：那樣每一點都少算將近一格，路線上碰撞框外面的空間會少 0.1～0.2 公尺；
   * 核心裡的距離大多是直的（平均剛好）或中間凸起來（平均會少算一點），只有在核心的凹角附近多算幾公分，那裡離碰撞框還有 0.9 公尺
   */
  private mid(F: Float32Array, M: Uint8Array, L: Float32Array, q: number, d: number): void {
    const f0 = F[q - d]
    const f1 = F[q + d]
    F[q] = (f0 + f1) * 0.5
    M[q] = f0 >= f1 ? M[q - d] : M[q + d]
    L[q] = (L[q - d] + L[q + d]) * 0.5
  }

  /**
   * 簡化的地形算完距離以後：岩石裡 TIGHT 公尺以深的點，深度不能比上下左右的點多一格以上（真的距離本來就是這樣）。
   * 內插的點落在岩石的稜線上（兩邊都是海水的岩石正中間）的話，兩邊的斜率被平均掉，深度會估得太深
   * （萬一潛水艇被推進岩石，以為陷得很深，一下被推出去很遠）；這裡拉回來，只會變淺、不會變深。
   * 海水、岩壁附近的點（都是真的算的，跟完整的地形一樣）不動。兩塊交界的那兩欄（0、CHUNK）只看上下：
   * 左右的鄰居在兩塊裡不一樣，看左右的話兩塊算出來的交界會對不起來
   */
  private tighten(ch: Chunk): void {
    const sdf = ch.sdf
    const n = STRIDE * ROWS
    if (!this.S) this.S = new Float32Array(n)
    const S = this.S
    S.set(sdf)
    for (let b = 0; b < ROWS; b++) {
      for (let a = 0; a < STRIDE; a++) {
        const o = b * STRIDE + a
        const d = S[o]
        if (d >= -TIGHT) continue
        let m = d
        if (b > 0) m = Math.max(m, S[o - STRIDE] - TEX)
        if (b < ROWS - 1) m = Math.max(m, S[o + STRIDE] - TEX)
        if (a > 0 && a < CHUNK) m = Math.max(m, S[o - 1] - TEX, S[o + 1] - TEX)
        sdf[o] = m
      }
    }
  }

  /** 距離、法向量：第 job.b 列開始的 n 列 */
  private rows(job: Job, n: number): void {
    const FW = CHUNK + 3
    const { F, M, L } = job
    const { sdf, nx, ny, mat } = job.ch
    const inv = 1 / (2 * TEX)
    const b1 = Math.min(ROWS, job.b + n)
    for (let b = job.b; b < b1; b++) {
      if (b < job.lo - 1 || b > job.hi + 1) {
        // 這一列和上下兩列整列都是很深的岩石（密度都是 REACH）：斜率 0，距離是 -DMAX、法向量朝上
        const o = b * STRIDE
        sdf.fill(-DMAX, o, o + STRIDE)
        mat.fill(TMAT.ROCK, o, o + STRIDE)
        nx.fill(0, o, o + STRIDE)
        ny.fill(1, o, o + STRIDE)
        continue
      }
      for (let a = 0; a <= CHUNK; a++) {
        const q = (b + 1) * FW + (a + 1)
        const gx = (F[q + 1] - F[q - 1]) * inv
        const gy = (F[q + FW] - F[q - FW]) * inv
        const g = Math.hypot(gx, gy)
        // 距離 = 密度 / 斜率。斜率用兩邊單側斜率比較陡的那個：兩塊岩石正中間（密度的稜線）左右的斜率方向相反，
        // 中央差分會互相抵消、算出很小的斜率，距離就會被算得太遠（往前一步就穿進岩石）
        const sx = Math.max(Math.abs(F[q + 1] - F[q]), Math.abs(F[q] - F[q - 1]))
        const sy = Math.max(Math.abs(F[q + FW] - F[q]), Math.abs(F[q] - F[q - FW]))
        const gm = Math.hypot(sx, sy) / TEX
        const o = b * STRIDE + a
        sdf[o] = clamp(-F[q] / Math.max(gm, 0.35), -DMAX, DMAX)
        // 岩壁的起伏讓斜率變大的地方「密度 / 斜率」會估得太近（水裡一道看不見的牆）：
        // 形狀知道這裡到岩石至少多遠（關卡的核心）的話，不會比那個近
        if (L[q] > 0 && L[q] > sdf[o]) sdf[o] = Math.min(L[q], DMAX)
        mat[o] = M[q]
        if (g > 1e-6) {
          nx[o] = -gx / g
          ny[o] = -gy / g
        } else {
          nx[o] = 0
          ny[o] = 1
        }
      }
    }
    job.b = b1
  }

  /** 到岩壁的距離（公尺，岩石裡是負的；雙線性內插） */
  sdf(x: number, y: number): number {
    if (y <= Y0 + TEX || y >= Y1 - TEX) return -DMAX
    let k = Math.floor(x / CHUNK_M)
    let fx = (x - k * CHUNK_M) / TEX - 0.5
    if (fx < 0) {
      k--
      fx += CHUNK
    }
    const ch = this.chunk(k)
    const a = Math.min(CHUNK - 1, Math.floor(fx))
    const tx = fx - a
    const fy = (y - Y0) / TEX - 0.5
    const b = Math.min(ROWS - 2, Math.floor(fy))
    const ty = fy - b
    const s = ch.sdf
    const i = b * STRIDE + a
    const top = s[i] + (s[i + 1] - s[i]) * tx
    const bot = s[i + STRIDE] + (s[i + STRIDE + 1] - s[i + STRIDE]) * tx
    return top + (bot - top) * ty
  }

  /**
   * 跟 sdf() 一樣，但那一塊還沒算好（或已經丟掉了）的話不算，當成海水（DMAX）。
   * 給不重要的東西用（氣泡）：熱泉、火山的氣泡可能飄在潛水艇後面很遠，為了它當場算一整塊的話畫面會卡住
   */
  sdfLoaded(x: number, y: number): number {
    let k = Math.floor(x / CHUNK_M)
    if ((x - k * CHUNK_M) / TEX - 0.5 < 0) k-- // 跟 sdf() 查同一塊
    return k === this.lastK || this.chunks.has(k) ? this.sdf(x, y) : DMAX
  }

  /** x 那裡的地形塊算好了沒（sdf() 要的那一塊：查了不會當場整塊算） */
  loadedAt(x: number): boolean {
    let k = Math.floor(x / CHUNK_M)
    if ((x - k * CHUNK_M) / TEX - 0.5 < 0) k--
    return this.chunks.has(k)
  }

  /** 最近一格的岩石種類（TMAT；地形塊還沒算好就當一般的岩石） */
  matAt(x: number, y: number): number {
    if (y <= Y0 || y >= Y1) return TMAT.ROCK
    const k = Math.floor(x / CHUNK_M)
    if (!this.has(k)) return TMAT.ROCK
    const ch = this.chunk(k)
    const a = Math.min(CHUNK - 1, Math.max(0, Math.floor((x - k * CHUNK_M) / TEX)))
    const b = Math.min(ROWS - 1, Math.max(0, Math.floor((y - Y0) / TEX)))
    return ch.mat[b * STRIDE + a]
  }

  /** 最近一格的法向量（往外），寫到 out */
  normal(x: number, y: number, out: { x: number; y: number }): void {
    if (y <= Y0 + TEX || y >= Y1 - TEX) {
      out.x = 0
      out.y = y > 0 ? -1 : 1
      return
    }
    const k = Math.floor(x / CHUNK_M)
    const ch = this.chunk(k)
    const a = Math.min(CHUNK, Math.max(0, Math.round((x - k * CHUNK_M) / TEX - 0.5)))
    const b = Math.min(ROWS - 1, Math.max(0, Math.round((y - Y0) / TEX - 0.5)))
    out.x = ch.nx[b * STRIDE + a]
    out.y = ch.ny[b * STRIDE + a]
  }

  /**
   * 從 (ox, oy) 往 (dx, dy)（單位向量）走，第一次碰到岩石有多遠；maxR 內都沒碰到回傳 Infinity。
   * 照距離跨大步（sphere tracing），距離是估的，所以只跨 0.8 倍。
   * 有背景執行緒在算地形（farm）的時候，還沒算好的塊當成海水：聲納的光線走 155 公尺，船開得快的時候最遠那塊可能還在算，
   * 不能為了它在主執行緒當場整塊算（手機上一卡就是零點幾秒）；頂多那一塊這一次沒有回波
   */
  march(ox: number, oy: number, dx: number, dy: number, maxR: number): number {
    const loaded = this.farm !== null
    let t = 0.3
    for (let n = 0; n < 400 && t < maxR; n++) {
      const d = loaded ? this.sdfLoaded(ox + dx * t, oy + dy * t) : this.sdf(ox + dx * t, oy + dy * t)
      if (d < 0.05) return t
      t += Math.max(0.12, d * 0.8)
    }
    return Infinity
  }
}

/**
 * 自由探索的地形：一條往左右無限延伸的峽谷。天花板、地板上下起伏，有鐘乳石、石筍、海床上的大石頭、浮在中間的岩塊，
 * 中間一定挖出一條過得去的通道（pathY）
 */
export class CanyonShape implements Shape {
  mat = 0
  clear = 0
  lo = Y0
  hi = Y1
  private feats = new Map<number, Feature[]>()
  private near: Feature[] = []
  private c = 0
  private h = 0
  private p = 0

  readonly seed: number

  constructor(seed: number) {
    this.seed = seed
  }

  /** 峽谷的中線高度 */
  centerY(x: number): number {
    return 7 * fbm1(x / 170, 3, this.seed) + 3 * fbm1(x / 52, 2, this.seed + 7)
  }

  /** 峽谷的半高（中線到天花板、地板，還沒加上岩壁的起伏） */
  halfH(x: number): number {
    return 27 + 8 * fbm1(x / 120 + 37.1, 3, this.seed + 13)
  }

  /**
   * 一定過得去的通道的中線：在峽谷裡上下慢慢彎（離岩壁至少留 TUBE + 起伏的空間）。
   * 通道裡的岩石都挖掉（density() 最後一步），自動駕駛照這條線開，才不會卡在鐘乳石、浮著的岩塊下面
   */
  pathY(x: number): number {
    const room = Math.max(0, this.halfH(x) - TUBE - 5.5)
    return this.centerY(x) + room * clamp(1.4 * fbm1(x / 95 + 11.3, 2, this.seed + 29), -1, 1)
  }

  /** 第 s 段（每段 SEG 公尺）的地形特徵 */
  private featuresOf(s: number): Feature[] {
    let list = this.feats.get(s)
    if (list) return list
    list = []
    const h = (n: number): number => hash1(s * 16 + n, this.seed + 977)
    const xs = (s + 0.2 + 0.6 * h(0)) * SEG
    const c = this.centerY(xs)
    const half = this.halfH(xs)
    if (s % 2 === 0) {
      // 鐘乳石：從天花板垂下來，長度不超過半高的 55%（下面一定留得出路）
      if (h(1) < 0.6) {
        const L = (0.25 + 0.3 * h(2)) * half
        const base = c + half + 4
        list.push({ kind: 'spike', x: xs, base, tip: c + half - L, w: 2.5 + 3.5 * h(3), bend: (h(4) - 0.5) * 4 })
      }
    } else if (h(1) < 0.55) {
      // 石筍：從地板長上去
      const L = (0.22 + 0.28 * h(2)) * half
      const base = c - half - 4
      list.push({ kind: 'spike', x: xs, base, tip: c - half + L, w: 3 + 4 * h(3), bend: (h(4) - 0.5) * 4 })
    }
    // 海床上的大石頭
    if (h(5) < 0.5) {
      const xb = (s + h(6)) * SEG
      const r = 2.5 + 4 * h(7)
      list.push({ kind: 'blob', x: xb, y: this.centerY(xb) - this.halfH(xb) + r * 0.2, rx: r * 1.3, ry: r })
    }
    // 浮在中間的岩塊：放在通道的上面或下面（不擋路），上下都放不下就不放
    if (h(8) < 0.3) {
      const xb = xs + SEG * 0.5
      const cb = this.centerY(xb)
      const hb = this.halfH(xb)
      const p = this.pathY(xb)
      const rx = 6 + 5 * h(10)
      const ry = 3 + 2.5 * h(11)
      const up = p + TUBE + ry + 2.5
      const dn = p - TUBE - ry - 2.5
      const upOk = up + ry < cb + hb - 5
      const dnOk = dn - ry > cb - hb + 5
      if (upOk || dnOk) list.push({ kind: 'blob', x: xb, y: upOk && (!dnOk || h(9) < 0.5) ? up : dn, rx, ry })
    }
    this.feats.set(s, list)
    return list
  }

  /**
   * 密度：正的是岩石，數值大約是到岩壁的距離（公尺）。c、h、p 是這個 x 的中線、半高、通道的中線（呼叫的人先算好，一整欄共用）。
   * feats：可能碰到這個 x 的地形特徵
   */
  private densityAt(x: number, y: number, c: number, h: number, p: number, feats: Feature[]): number {
    const wall = Math.max(y - (c + h), c - h - y)
    let F = wall
    // 岩壁的起伏（最多 ±4.5）：離岩壁很遠的地方不用算（一定是海水或一定是岩石）。
    // 要慢慢淡掉，不能一刀切：切的地方距離會突然跳一下，像一道看不見的牆（自動駕駛、聲納都會撞到）
    const aw = Math.abs(wall)
    if (aw < ROUGH) F += smoothstep(ROUGH, ROUGH - 7, aw) * (3.4 * fbm2(x / 15, y / 15, 4, this.seed + 21) + 1.1 * fbm2(x / 4.5, y / 4.5, 2, this.seed + 33))
    for (const f of feats) {
      let g: number
      if (f.kind === 'spike') {
        const lo = Math.min(f.base, f.tip)
        const hi = Math.max(f.base, f.tip)
        if (y < lo - REACH || y > hi + REACH) continue
        const t = clamp((y - f.tip) / (f.base - f.tip), 0, 1)
        const w = f.w * Math.min(t ** 0.75, 3 * t) // 尖端附近改成直線：t^0.75 在尖端斜率無限大，算出來的距離會太近
        const cx = f.x + f.bend * (1 - t) * (1 - t)
        g = w - Math.abs(x - cx)
        if (y < lo || y > hi) g = Math.min(g, -Math.abs(y < lo ? lo - y : y - hi))
      } else {
        // 橢圓的距離：表面附近用 Inigo Quilez 的近似；遠的地方那個近似會算得太近（扁的橢圓尤其明顯），
        // 再跟「到中心的距離 - 長半徑」取比較遠的（一定不會比真的距離遠），到 REACH 以外一定夠遠、可以不算
        const dx = x - f.x
        const dy = y - f.y
        const qx = dx / f.rx
        const qy = dy / f.ry
        const k0 = Math.sqrt(qx * qx + qy * qy)
        const k1 = Math.sqrt((qx / f.rx) ** 2 + (qy / f.ry) ** 2)
        g = k1 > 1e-6 ? -(k0 * (k0 - 1)) / k1 : Math.min(f.rx, f.ry)
        g = Math.min(g, Math.max(f.rx, f.ry) - Math.sqrt(dx * dx + dy * dy))
      }
      // 表面坑坑洞洞（離表面遠的地方淡掉）
      if (g > -8) g += clamp((g + 8) / 3, 0, 1) * 1.1 * fbm2(x / 3.5, y / 3.5, 2, this.seed + 55)
      if (g > F) F = g
    }
    // 挖出通道（平滑的 min：接的地方是圓的，不會像刀切的）
    const tube = Math.abs(y - p) - TUBE
    const k = 5
    const hk = Math.max(k - Math.abs(F - tube), 0) / k
    return Math.min(F, tube) - hk * hk * k * 0.25
  }

  column(x: number): boolean {
    this.c = this.centerY(x)
    this.h = this.halfH(x)
    this.p = this.pathY(x)
    // 離天花板、地板 REACH + 6 公尺以外：岩壁的起伏最多 ±4.5、地形特徵比岩壁矮，密度一定 ≥ REACH
    this.lo = this.c - this.h - REACH - 6
    this.hi = this.c + this.h + REACH + 6
    // 可能碰到這一欄的地形特徵（跟以前整塊先找、再一欄一欄篩出來的一樣）
    const near = this.near
    near.length = 0
    const s0 = Math.floor((x - REACH) / SEG) - 2
    const s1 = Math.floor((x + REACH) / SEG) + 1
    for (let s = s0; s <= s1; s++) {
      for (const f of this.featuresOf(s)) {
        const reach = (f.kind === 'spike' ? f.w + Math.abs(f.bend) : Math.max(f.rx, f.ry)) + REACH
        if (Math.abs(x - f.x) < reach) near.push(f)
      }
    }
    return false
  }

  density(x: number, y: number): number {
    return this.densityAt(x, y, this.c, this.h, this.p, this.near)
  }

  prune(x0: number, x1: number): void {
    for (const s of this.feats.keys()) if (s * SEG < x0 - 200 || s * SEG > x1 + 200) this.feats.delete(s)
  }
}
