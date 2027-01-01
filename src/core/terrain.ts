/**
 * 地形：一條往左右無限延伸的海底峽谷（洞穴）。天花板、地板上下起伏，有鐘乳石、石筍、海床上的大石頭、浮在中間的岩塊。
 *
 * - 形狀是一個「密度」函數 F(x, y)（公尺；正的是岩石），用雜訊疊出來，同一個種子永遠長一樣
 * - 每 32 公尺寬、64 公尺高切一塊（Chunk，第 k 欄第 j 排），第一次用到才算：每 0.25 公尺一格，存「到岩壁的距離」
 *   （sdf，岩石裡是負的）和往外的法向量。距離用 F / |∇F| 估（只有靠近岩壁的地方準，聲納、畫面也只用到那裡）
 * - 每一塊另外記回波（echoT、echoA）：聲納的波打到岩壁的哪裡、什麼時候、多強（sonar.ts 寫、render.ts 讀），
 *   等於一張會慢慢褪色的「聲納記憶」。只有 CPU 版的畫面會讀，第一次要寫的時候才配（Chunk.wakeEcho）
 *
 * 座標：x 往右、y 往上，單位公尺。左右、上下都沒有界線（關卡的洞穴外面全是岩石：Shape.lo～hi 以外）。
 *
 * 地形長什麼樣子由 Shape 決定：預設是 CanyonShape（自由探索那條無限長的峽谷）；關卡用 level/cave.ts 的 CaveShape
 * （有起點、終點，照產生的路線挖出來的洞穴）。Terrain 只管切塊、算距離和法向量、回波記憶，換一種地形不用改這裡
 */
import { clamp, Fbm, fbm1, hash1, smoothstep } from './noise'

export const TEX = 0.25 // 一格幾公尺
export const CHUNK = 128 // 一塊幾格寬
export const CHUNK_M = CHUNK * TEX // 一塊幾公尺寬（32）
/**
 * 地形塊上下也切：一塊 CHUNK_H 格（64 公尺）高，只算潛水艇附近的，所以世界上下要多高都可以（關卡有上千公尺深的井）。
 * 以前一塊是一整條直的、上下固定 320 公尺：再高的話每一塊都要多算、多佔記憶體。
 * 一塊大約 0.4 MB（CPU 版的畫面加上回波記憶 0.7 MB）；整塊都是岩石深處、整塊都是離岩壁很遠的海水的共用同一份（flatOf），不佔記憶體
 */
export const CHUNK_H = 256
export const CHUNK_HM = CHUNK_H * TEX // 64
/** 第 0 列（第 0 排的最下面）有多高。往上、往下都沒有界線：第 j 排是 Y0 + 64 j 開始的 64 公尺 */
export const Y0 = -160
/** sdf、法向量一列幾格、一欄幾格：右邊、上面各多存一格（下一塊的第一格），雙線性內插才不用跨塊 */
export const STRIDE = CHUNK + 1
export const VSTRIDE = CHUNK_H + 1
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
   * 同時填 lo、hi：這一欄只有 lo～hi 之間可能不是很深的岩石（外面的密度一定 ≥ REACH），其他的列不用算。
   * y0～y1：接下來只問這之間的高度（離很遠的東西可以不用看；不寫就是都會問）
   */
  column(x: number, y0?: number, y1?: number): boolean
  lo: number
  hi: number
  /**
   * 密度（正的是岩石）；同時把這一點是哪一種岩石寫到 mat（TMAT）、這一點到岩石「至少」多遠寫到 clear
   * （知道的話：關卡的核心一定是水，裡面的點到岩石至少是到核心邊緣的距離；不知道就 0）
   */
  density(x: number, y: number): number
  mat: number
  clear: number
  /** 通道的中間、半高 */
  centerY(x: number): number
  halfH(x: number): number
  /** 魚群用：x 這一欄、高度 y0～y1 之間有沒有通道；有的話填 laneY（中間）、laneH（半高） */
  lane(x: number, y0: number, y1: number): boolean
  /** 同一個 x 上上下下有好幾層通道（關卡的洞穴）；自由探索的峽谷只有一條 */
  readonly layered: boolean
  laneY: number
  laneH: number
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

/** 整塊都一樣的地形塊：NO 不是、ROCK 整塊都在岩石深處、WATER 整塊都是離岩壁 DMAX 以上的海水 */
export const FLAT = { NO: 0, ROCK: 1, WATER: 2 } as const

const flats: (ChunkData | null)[] = [null, null, null]
/** 整塊都一樣的塊共用的陣列（只讀）：超大洞窟、很深的井中間大多是海水，每一塊各存一份的話很浪費 */
export function flatOf(kind: number): ChunkData {
  let d = flats[kind]
  if (!d) {
    const n = STRIDE * VSTRIDE
    d = flats[kind] = {
      sdf: new Float32Array(n).fill(kind === FLAT.ROCK ? -DMAX : DMAX),
      mat: new Uint8Array(n).fill(TMAT.ROCK),
      nx: new Float32Array(n),
      ny: new Float32Array(n).fill(1),
    }
  }
  return d
}

/**
 * 玩到一半才打出來的洞（異文的激光，level/bore.ts）。背景執行緒照藍圖算，不知道有洞；所以洞是疊上去的：
 * 塊算好、存起來的時候再挖一次（Terrain.dig）
 */
export interface Hole {
  /** 碰得到的範圍（含洞壁往岩石裡 DMAX 公尺） */
  readonly x0: number
  readonly x1: number
  readonly y0: number
  readonly y1: number
  /** 洞口：離這裡近的塊先打開 */
  readonly ox: number
  readonly oy: number
  /** 在洞裡面、離洞壁幾公尺（洞外面是負的） */
  depth(x: number, y: number): number
}

/** 還沒有回波記憶的塊共用的空陣列 */
const NO_ECHO = new Float32Array(0)

export class Chunk implements ChunkData {
  /** 到岩壁的距離（公尺，岩石裡是負的），STRIDE × VSTRIDE */
  readonly sdf: Float32Array
  /** 岩石的種類（TMAT），STRIDE × VSTRIDE（跟 sdf 一樣排，GPU 版一起上傳） */
  readonly mat: Uint8Array
  /** 往外（岩石 → 海水）的法向量 */
  readonly nx: Float32Array
  readonly ny: Float32Array
  /** 整塊都一樣（FLAT）：陣列是共用的 */
  readonly flat: number
  /**
   * 回波：什麼時候被打到（秒）、多強；CHUNK × CHUNK_H。長度 0 = 還沒有回波：GPU 版的回波直接從最近幾個 ping 算，
   * 用不到這兩個（一塊 0.26 MB），所以波真的打到、而且要記的時候才配
   */
  echoT: Float32Array = NO_ECHO
  echoA: Float32Array = NO_ECHO

  /** 第幾欄（x 從 k × 32 公尺開始）、第幾排（y 從 Y0 + j × 64 公尺開始） */
  readonly k: number
  readonly j: number
  /** 洞挖過了（Terrain.dig） */
  dug = false

  /** d：別的執行緒算好的資料（直接拿來用，不用再配置）；flat：整塊都一樣（用共用的陣列） */
  constructor(k: number, j: number, d?: ChunkData | null, flat: number = FLAT.NO) {
    this.k = k
    this.j = j
    this.flat = flat
    const n = STRIDE * VSTRIDE
    const from = flat !== FLAT.NO ? flatOf(flat) : d
    this.sdf = from?.sdf ?? new Float32Array(n)
    this.mat = from?.mat ?? new Uint8Array(n)
    this.nx = from?.nx ?? new Float32Array(n)
    this.ny = from?.ny ?? new Float32Array(n)
  }

  /** 第一次要寫回波：配好 */
  wakeEcho(): void {
    this.echoT = new Float32Array(CHUNK * CHUNK_H).fill(-1e9)
    this.echoA = new Float32Array(CHUNK * CHUNK_H)
  }
}

/** 第 k 欄第 j 排的塊在 Map 裡的鑰匙（j 在 ±4096 以內：上下二十幾萬公尺） */
const keyOf = (k: number, j: number): number => k * 8192 + j + 4096

/**
 * 幫忙算地形塊的別的執行緒（platform/terrain-farm.ts 用 Web Worker；core 不管怎麼做到的）。
 * 關卡的一塊要算一兩百毫秒（手機更久），在主執行緒每一格只能分一點點時間慢慢算，潛水艇開快一點就追不上，
 * 追不上就只好在畫面那一格當場整塊算完（整個畫面卡住）。交給別的執行緒的話主執行緒完全不用花時間
 */
export interface ChunkFarm {
  /** 還能再交幾塊（交太多的話，之後要的近的塊排在後面要等很久） */
  room(): number
  /** 第 k 欄第 j 排那一塊交出去算；算好了會呼叫 Terrain.adopt() */
  send(k: number, j: number): void
}

/**
 * 正在算的一塊：先一欄一欄算密度（最花時間），再一段一段算距離、法向量。
 * 分成小段是為了可以分好幾格畫面慢慢算（一塊一次算完要十幾毫秒，等於整格畫面卡一下）
 */
interface Job {
  k: number
  j: number
  /** 算好的塊（密度算完才配：整塊都是岩石的話用共用的那一份） */
  ch: Chunk | null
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
  /** 到現在為止每一格都是離岩壁 DMAX 以上的海水 */
  water: boolean
  /** 花了多久（毫秒） */
  ms: number
}

/** 地形特徵：從天花板垂下來（dir -1）或從地板長上去（dir 1）的尖石；或一塊橢圓的石頭 */
type Feature =
  | { kind: 'spike'; x: number; base: number; tip: number; w: number; bend: number }
  | { kind: 'blob'; x: number; y: number; rx: number; ry: number }

export class Terrain {
  private chunks = new Map<number, Chunk>()
  private F = new Float32Array((CHUNK + 3) * (CHUNK_H + 3))
  private M = new Uint8Array((CHUNK + 3) * (CHUNK_H + 3))
  private L = new Float32Array((CHUNK + 3) * (CHUNK_H + 3))
  /** 慢慢算的那一塊（prefetch 每次算一點）和它的密度暫存 */
  private bg: Job | null = null
  private Fbg = new Float32Array((CHUNK + 3) * (CHUNK_H + 3))
  private Mbg = new Uint8Array((CHUNK + 3) * (CHUNK_H + 3))
  private Lbg = new Float32Array((CHUNK + 3) * (CHUNK_H + 3))
  /** tighten() 的暫存（簡化的地形才用） */
  private S: Float32Array | null = null
  /** 算一塊花了多久（毫秒，除錯用；慢慢算的話是加起來的時間） */
  msBuild = 0
  /** 要用的時候還沒算好、只好當場整塊算完的次數（除錯用：畫面會卡一下） */
  syncBuilds = 0
  /** 幫忙算的別的執行緒（沒有的話 prefetch() 自己分很多格慢慢算） */
  farm: ChunkFarm | null = null
  /** 交出去、還沒收到的塊（鑰匙：keyOf） */
  private asked = new Set<number>()
  /** 玩到一半打出來的洞、已經打到離洞口幾公尺 */
  private hole: Hole | null = null
  private reach = 0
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

  /** 魚群用：見 Shape.lane */
  lane(x: number, y0: number, y1: number): boolean {
    return this.shape.lane(x, y0, y1)
  }
  get laneY(): number {
    return this.shape.laneY
  }
  get layered(): boolean {
    return this.shape.layered
  }
  get laneH(): number {
    return this.shape.laneH
  }

  pathY(x: number): number {
    return this.shape.pathY(x)
  }

  /** 第 k 欄第 j 排的塊（沒有就馬上算；正好在慢慢算的話，把剩下的算完） */
  chunk(k: number, j: number): Chunk {
    if (k === this.lastK && j === this.lastJ && this.lastC) return this.lastC
    let ch = this.chunks.get(keyOf(k, j))
    if (!ch) {
      const job = this.bg
      if (job && job.k === k && job.j === j) {
        this.bg = null
        while (!this.work(job)) {
          // 一直算到好
        }
        ch = job.ch!
      } else ch = this.build(k, j)
      this.syncBuilds++
      this.chunks.set(keyOf(k, j), (ch = this.keep(ch)))
    }
    this.lastK = k
    this.lastJ = j
    this.lastC = ch
    return ch
  }

  /** 馬上整塊算好，不存起來（chunk() 用；別的執行緒算好以後整塊傳走） */
  build(k: number, j: number): Chunk {
    const job = this.begin(k, j, this.F, this.M, this.L)
    while (!this.work(job)) {
      // 一直算到好
    }
    return job.ch!
  }

  /**
   * 別的執行緒算好的塊（d；整塊都一樣的話是 null，看 flat）。等不及、自己先算好的話不要換掉：回波的記憶可能已經寫在那一塊上了
   * （兩邊算出來的地形一模一樣，同一份程式、同一個種子）
   */
  adopt(k: number, j: number, d: ChunkData | null, flat: number = FLAT.NO): void {
    const id = keyOf(k, j)
    this.asked.delete(id)
    if (!this.chunks.has(id)) this.chunks.set(id, this.keep(new Chunk(k, j, d, flat)))
  }

  /**
   * 打洞：離洞口 reach 公尺以內的塊打開，一次最多挖 max 塊（一塊幾毫秒，分好幾格畫面挖才不會卡一下）；
   * 都挖好了回傳 true。之後才算好的塊存起來的時候照樣挖（keep）。挖過的塊是新的一個，GPU 版看到換了就會重新上傳
   */
  dig(h: Hole, reach: number, max = Infinity): boolean {
    this.hole = h
    this.reach = Math.max(this.reach, reach)
    for (const [id, ch] of this.chunks) {
      if (ch.dug || !this.near(ch, h)) continue
      if (max-- <= 0) return false
      this.chunks.set(id, this.carve(ch, h))
      this.lastK = NaN
      this.lastC = null
    }
    return true
  }

  /** 要存起來的塊：碰得到打出來的洞就挖 */
  private keep(ch: Chunk): Chunk {
    return this.hole && this.near(ch, this.hole) ? this.carve(ch, this.hole) : ch
  }

  /** 這一塊碰得到洞，而且已經打到這裡了 */
  private near(ch: Chunk, h: Hole): boolean {
    const x0 = ch.k * CHUNK_M
    const y0 = Y0 + ch.j * CHUNK_HM
    if (x0 > h.x1 || x0 + CHUNK_M < h.x0 || y0 > h.y1 || y0 + CHUNK_HM < h.y0) return false
    return Math.hypot(Math.max(x0 - h.ox, 0, h.ox - x0 - CHUNK_M), Math.max(y0 - h.oy, 0, h.oy - y0 - CHUNK_HM)) <= this.reach
  }

  /**
   * 把洞挖進一塊：離洞壁的距離比原來離岩壁的遠（本來是岩石、或洞口旁邊的水）就換掉。
   * 回傳新的一塊，原來的陣列不動（整塊都一樣的塊陣列是共用的）；完全碰不到的話原來那塊直接用
   */
  private carve(ch: Chunk, h: Hole): Chunk {
    ch.dug = true
    const FW = CHUNK + 3
    const D = this.F
    const gx = ch.k * CHUNK_M + 0.5 * TEX
    const gy = Y0 + ch.j * CHUNK_HM + 0.5 * TEX
    // 只看洞的範圍；多算一圈，方向用旁邊兩格的差
    const a0 = Math.max(0, Math.ceil((h.x0 - gx) / TEX))
    const a1 = Math.min(CHUNK, Math.floor((h.x1 - gx) / TEX))
    const b0 = Math.max(0, Math.ceil((h.y0 - gy) / TEX))
    const b1 = Math.min(CHUNK_H, Math.floor((h.y1 - gy) / TEX))
    let hit = false
    for (let b = b0 - 1; b <= b1 + 1; b++) {
      for (let a = a0 - 1; a <= a1 + 1; a++) {
        const d = h.depth(gx + a * TEX, gy + b * TEX)
        D[(b + 1) * FW + a + 1] = d
        if (!hit && a >= a0 && a <= a1 && b >= b0 && b <= b1 && d > ch.sdf[b * STRIDE + a]) hit = true
      }
    }
    if (!hit) return ch
    const out = new Chunk(ch.k, ch.j, { sdf: ch.sdf.slice(), mat: ch.mat.slice(), nx: ch.nx.slice(), ny: ch.ny.slice() })
    out.dug = true
    out.echoT = ch.echoT
    out.echoA = ch.echoA
    for (let b = b0; b <= b1; b++) {
      for (let a = a0; a <= a1; a++) {
        const q = (b + 1) * FW + a + 1
        const o = b * STRIDE + a
        if (D[q] <= out.sdf[o]) continue
        out.sdf[o] = Math.min(DMAX, D[q])
        const u = D[q + 1] - D[q - 1]
        const v = D[q + FW] - D[q - FW]
        const g = Math.hypot(u, v)
        out.nx[o] = g > 1e-6 ? u / g : 0
        out.ny[o] = g > 1e-6 ? v / g : 1
      }
    }
    return out
  }

  /** 換回自己算（別的執行緒壞了、換了一個世界）：交出去還沒收到的忘掉，之後照常自己慢慢算 */
  dropFarm(): void {
    this.farm = null
    this.asked.clear()
  }

  // 上一次查的塊（畫面一列一列往右查，通常連續好幾百次都是同一塊）
  private lastK = NaN
  private lastJ = NaN
  private lastC: Chunk | null = null

  has(k: number, j: number): boolean {
    return this.chunks.has(keyOf(k, j))
  }

  // next() 找到的塊
  private nk = 0
  private nj = 0

  /** x0～x1、y0～y1 裡還沒算（也還沒交出去、自己沒有在算）的塊，找離中間最近的放到 nk、nj；都好了回傳 false */
  private next(x0: number, x1: number, y0: number, y1: number): boolean {
    const k0 = Math.floor(x0 / CHUNK_M)
    const k1 = Math.floor(x1 / CHUNK_M)
    const j0 = Math.floor((y0 - Y0) / CHUNK_HM)
    const j1 = Math.floor((y1 - Y0) / CHUNK_HM)
    const cx = (x0 + x1) / 2 / CHUNK_M - 0.5
    const cy = ((y0 + y1) / 2 - Y0) / CHUNK_HM - 0.5
    let best = Infinity
    for (let j = j0; j <= j1; j++) {
      const dy = (j - cy) * CHUNK_HM
      for (let k = k0; k <= k1; k++) {
        const dx = (k - cx) * CHUNK_M
        const d = dx * dx + dy * dy
        if (d >= best) continue
        const id = keyOf(k, j)
        if (this.chunks.has(id) || this.asked.has(id) || (this.bg?.k === k && this.bg.j === j)) continue
        best = d
        this.nk = k
        this.nj = j
      }
    }
    return best < Infinity
  }

  /**
   * x0～x1、y0～y1 之間的地形先算好，從中間往外（離潛水艇近的先算）。一次最多花大約 budget 毫秒：
   * 一塊算不完就記著，下一次接著算（每一格畫面都花一點點，不會有哪一格突然卡住）。
   * help：有別的執行緒幫忙的時候自己也一起算（載入的時候；玩的時候不要，時間留給畫面）
   */
  prefetch(x0: number, x1: number, y0: number, y1: number, budget: number, help = false): void {
    const t0 = performance.now()
    const farm = this.farm
    if (farm) {
      // 有別的執行緒幫忙：近的先交出去（一次只交幾塊，潛水艇走了以後新的近的塊才不用排在一堆遠的後面）
      while (farm.room() > 0 && this.next(x0, x1, y0, y1)) {
        this.asked.add(keyOf(this.nk, this.nj))
        farm.send(this.nk, this.nj)
      }
      if (!help) {
        this.bg = null
        return
      }
    }
    for (;;) {
      if (!this.bg) {
        if (!this.next(x0, x1, y0, y1)) return
        this.bg = this.begin(this.nk, this.nj, this.Fbg, this.Mbg, this.Lbg)
      }
      const job = this.bg
      if (this.work(job)) {
        this.chunks.set(keyOf(job.k, job.j), this.keep(job.ch!))
        this.bg = null
      }
      if (performance.now() - t0 > budget) return
    }
  }

  /** x0～x1、y0～y1 之間的地形塊算好幾成了（0～1；分段載入的進度條） */
  readyFrac(x0: number, x1: number, y0: number, y1: number): number {
    const k0 = Math.floor(x0 / CHUNK_M)
    const k1 = Math.floor(x1 / CHUNK_M)
    const j0 = Math.floor((y0 - Y0) / CHUNK_HM)
    const j1 = Math.floor((y1 - Y0) / CHUNK_HM)
    let n = 0
    for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) if (this.has(k, j)) n++
    return n / ((k1 - k0 + 1) * (j1 - j0 + 1))
  }

  /** 離 x0～x1、y0～y1 很遠的塊丟掉（回波的記憶也一起丟掉；回來時地形會重算出一樣的） */
  prune(x0: number, x1: number, y0: number, y1: number): void {
    const k0 = Math.floor(x0 / CHUNK_M) - 2
    const k1 = Math.floor(x1 / CHUNK_M) + 2
    const j0 = Math.floor((y0 - Y0) / CHUNK_HM) - 1
    const j1 = Math.floor((y1 - Y0) / CHUNK_HM) + 1
    const out = (c: { k: number; j: number }): boolean => c.k < k0 || c.k > k1 || c.j < j0 || c.j > j1
    for (const [id, ch] of this.chunks) if (out(ch)) this.chunks.delete(id)
    if (this.bg && out(this.bg)) this.bg = null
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

  /** 開始算第 k 欄第 j 排的塊 */
  private begin(k: number, j: number, F: Float32Array, M: Uint8Array, L: Float32Array): Job {
    return { k, j, ch: null, F, M, L, a: -1, b: 0, ms: 0, lo: VSTRIDE + 1, hi: -2, water: true }
  }

  /** 算一小段：密度的一欄，或距離、法向量的 16 列。整塊算完回傳 true */
  private work(job: Job): boolean {
    const t0 = performance.now()
    if (job.a <= CHUNK + 1) {
      this.column(job)
      // 每一欄都在岩石深處：整塊都是岩石，距離、法向量不用算
      if (job.a > CHUNK + 1 && job.hi < job.lo) {
        job.ch = new Chunk(job.k, job.j, null, FLAT.ROCK)
        job.b = VSTRIDE
        job.water = false
      }
    } else this.rows(job, 16)
    job.ms += performance.now() - t0
    if (job.b < VSTRIDE) return false
    if (job.water) job.ch = new Chunk(job.k, job.j, null, FLAT.WATER)
    if (this.coarse && job.ch!.flat === FLAT.NO) {
      const t1 = performance.now()
      this.tighten(job.ch!)
      job.ms += performance.now() - t1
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

  /** 形狀說這一欄可能有水的那一段（Shape.lo～hi）是這一塊的第幾列到第幾列（bLo > bHi：這一塊裡整欄都是很深的岩石） */
  private bLo = 0
  private bHi = -1

  /** 準備好算 x 這一欄：填 bLo、bHi */
  private aim(job: Job, x: number): void {
    const y0 = Y0 + job.j * CHUNK_HM
    this.bLo = 0
    this.bHi = -1
    // 上下各多算一列
    if (this.shape.column(x, y0 - TEX, y0 + CHUNK_HM + 2 * TEX)) return
    const g0 = job.j * CHUNK_H
    this.bLo = Math.max(-1, Math.floor((this.shape.lo - Y0) / TEX - 0.5) - g0)
    this.bHi = Math.min(CHUNK_H + 1, Math.ceil((this.shape.hi - Y0) / TEX - 0.5) - g0)
    if (this.bLo > this.bHi) return
    job.lo = Math.min(job.lo, this.bLo)
    job.hi = Math.max(job.hi, this.bHi)
  }

  /**
   * 算第 a 欄的密度、岩石種類、到岩石至少多遠（half：偶數列先跳過，上下兩列都在岩石深處的話取平均，不然真的算）。
   * CHUNK_H 是偶數，上下兩塊重疊的列奇偶一樣；兩塊共用的那一列（0、CHUNK_H）不取平均，兩塊各自算的時候一定要一模一樣（見 tighten()）
   */
  private fill(job: Job, a: number, half: boolean): void {
    const FW = CHUNK + 3
    const { F, M, L } = job
    const x = job.k * CHUNK_M + (a + 0.5) * TEX
    // 只算形狀說可能有水的那一段，其他的是很深的岩石（關卡的路線外面整欄都是）
    this.aim(job, x)
    const { bLo, bHi } = this
    for (let b = -1; b <= CHUNK_H + 1; b++) {
      if (half && (b & 1) === 0 && b !== 0 && b !== CHUNK_H && b > bLo && b < bHi) continue
      this.point(job, (b + 1) * FW + (a + 1), x, b, b < bLo || b > bHi)
    }
    if (!half) return
    for (let b = 2; b < CHUNK_H; b += 2) {
      if (b <= bLo || b >= bHi) continue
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
    const x = job.k * CHUNK_M + (a + 0.5) * TEX
    let ready = false // 這一欄準備好了沒
    for (let b = -1; b <= CHUNK_H + 1; b++) {
      const q = (b + 1) * FW + (a + 1)
      if (far(F[q - 1], F[q + 1])) {
        this.mid(F, M, L, q, 1)
        continue
      }
      if (!ready) this.aim(job, x)
      ready = true
      this.point(job, q, x, b, b < this.bLo || b > this.bHi)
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
    F[q] = clamp(shape.density(x, Y0 + (job.j * CHUNK_H + b + 0.5) * TEX), -REACH, REACH)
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
   * 海水、岩壁附近的點（都是真的算的，跟完整的地形一樣）不動。兩塊交界的那兩欄（0、CHUNK）只看上下、
   * 那兩列（0、CHUNK_H）只看左右：外面的鄰居在兩塊裡不一樣，看的話兩塊算出來的交界會對不起來
   */
  private tighten(ch: Chunk): void {
    const sdf = ch.sdf
    const n = STRIDE * VSTRIDE
    if (!this.S) this.S = new Float32Array(n)
    const S = this.S
    S.set(sdf)
    for (let b = 0; b < VSTRIDE; b++) {
      for (let a = 0; a < STRIDE; a++) {
        const o = b * STRIDE + a
        const d = S[o]
        if (d >= -TIGHT) continue
        let m = d
        if (b > 0 && b < CHUNK_H) m = Math.max(m, S[o - STRIDE] - TEX, S[o + STRIDE] - TEX)
        if (a > 0 && a < CHUNK) m = Math.max(m, S[o - 1] - TEX, S[o + 1] - TEX)
        sdf[o] = m
      }
    }
  }

  /** 距離、法向量：第 job.b 列開始的 n 列 */
  private rows(job: Job, n: number): void {
    const FW = CHUNK + 3
    const { F, M, L } = job
    const { sdf, nx, ny, mat } = (job.ch ??= new Chunk(job.k, job.j))
    const inv = 1 / (2 * TEX)
    const b1 = Math.min(VSTRIDE, job.b + n)
    for (let b = job.b; b < b1; b++) {
      if (b < job.lo - 1 || b > job.hi + 1) {
        // 這一列和上下兩列整列都是很深的岩石（密度都是 REACH）：斜率 0，距離是 -DMAX、法向量朝上
        const o = b * STRIDE
        sdf.fill(-DMAX, o, o + STRIDE)
        mat.fill(TMAT.ROCK, o, o + STRIDE)
        nx.fill(0, o, o + STRIDE)
        ny.fill(1, o, o + STRIDE)
        job.water = false
        continue
      }
      for (let a = 0; a <= CHUNK; a++) {
        const q = (b + 1) * FW + (a + 1)
        const gx = (F[q + 1] - F[q - 1]) * inv
        const gy = (F[q + FW] - F[q - FW]) * inv
        // 每一點都要算：Math.hypot 比自己開根號慢十倍左右
        const g = Math.sqrt(gx * gx + gy * gy)
        // 距離 = 密度 / 斜率。斜率用兩邊單側斜率比較陡的那個：兩塊岩石正中間（密度的稜線）左右的斜率方向相反，
        // 中央差分會互相抵消、算出很小的斜率，距離就會被算得太遠（往前一步就穿進岩石）
        const sx = Math.max(Math.abs(F[q + 1] - F[q]), Math.abs(F[q] - F[q - 1]))
        const sy = Math.max(Math.abs(F[q + FW] - F[q]), Math.abs(F[q] - F[q - FW]))
        const gm = Math.sqrt(sx * sx + sy * sy) / TEX
        const o = b * STRIDE + a
        sdf[o] = clamp(-F[q] / Math.max(gm, 0.35), -DMAX, DMAX)
        // 岩壁的起伏讓斜率變大的地方「密度 / 斜率」會估得太近（水裡一道看不見的牆）：
        // 形狀知道這裡到岩石至少多遠（關卡的核心）的話，不會比那個近
        if (L[q] > 0 && L[q] > sdf[o]) sdf[o] = Math.min(L[q], DMAX)
        if (sdf[o] < DMAX) job.water = false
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
    let k = Math.floor(x / CHUNK_M)
    let fx = (x - k * CHUNK_M) / TEX - 0.5
    if (fx < 0) {
      k--
      fx += CHUNK
    }
    const a = Math.min(CHUNK - 1, Math.floor(fx))
    const tx = fx - a
    const fy = (y - Y0) / TEX - 0.5
    const g = Math.floor(fy)
    const ty = fy - g
    const j = Math.floor(g / CHUNK_H)
    const b = g - j * CHUNK_H
    const ch = this.chunk(k, j)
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
    return this.loadedAt(x, y) ? this.sdf(x, y) : DMAX
  }

  /** (x, y) 那裡的地形塊算好了沒（sdf() 要的那一塊：查了不會當場整塊算） */
  loadedAt(x: number, y: number): boolean {
    let k = Math.floor(x / CHUNK_M)
    if ((x - k * CHUNK_M) / TEX - 0.5 < 0) k-- // 跟 sdf() 查同一塊
    const j = Math.floor(Math.floor((y - Y0) / TEX - 0.5) / CHUNK_H)
    return (k === this.lastK && j === this.lastJ) || this.has(k, j)
  }

  /** 最近一格的岩石種類（TMAT；地形塊還沒算好就當一般的岩石） */
  matAt(x: number, y: number): number {
    const k = Math.floor(x / CHUNK_M)
    const g = Math.floor((y - Y0) / TEX)
    const j = Math.floor(g / CHUNK_H)
    if (!this.has(k, j)) return TMAT.ROCK
    const a = Math.min(CHUNK - 1, Math.max(0, Math.floor((x - k * CHUNK_M) / TEX)))
    return this.chunk(k, j).mat[(g - j * CHUNK_H) * STRIDE + a]
  }

  /** 最近一格的法向量（往外），寫到 out */
  normal(x: number, y: number, out: { x: number; y: number }): void {
    const k = Math.floor(x / CHUNK_M)
    const g = Math.round((y - Y0) / TEX - 0.5)
    const j = Math.floor(g / CHUNK_H)
    const ch = this.chunk(k, j)
    const a = Math.min(CHUNK, Math.max(0, Math.round((x - k * CHUNK_M) / TEX - 0.5)))
    const o = (g - j * CHUNK_H) * STRIDE + a
    out.x = ch.nx[o]
    out.y = ch.ny[o]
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
  lo = 0
  hi = 0
  private feats = new Map<number, Feature[]>()
  private near: Feature[] = []
  private c = 0
  private h = 0
  private p = 0
  // 岩壁的起伏（大的、小的）、地形特徵的表面
  private readonly zWall: Fbm
  private readonly zPit: Fbm
  private readonly zFeat: Fbm

  readonly seed: number

  constructor(seed: number) {
    this.seed = seed
    this.zWall = new Fbm(4, seed + 21)
    this.zPit = new Fbm(2, seed + 33)
    this.zFeat = new Fbm(2, seed + 55)
  }

  /** 峽谷的中線高度 */
  centerY(x: number): number {
    return 7 * fbm1(x / 170, 3, this.seed) + 3 * fbm1(x / 52, 2, this.seed + 7)
  }

  /** 峽谷的半高（中線到天花板、地板，還沒加上岩壁的起伏） */
  halfH(x: number): number {
    return 27 + 8 * fbm1(x / 120 + 37.1, 3, this.seed + 13)
  }

  readonly layered = false
  laneY = 0
  laneH = 0
  lane(x: number, y0: number, y1: number): boolean {
    const c = this.centerY(x)
    if (c < y0 || c >= y1) return false
    this.laneY = c
    this.laneH = this.halfH(x)
    return true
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
    if (aw < ROUGH) F += smoothstep(ROUGH, ROUGH - 7, aw) * (3.4 * this.zWall.at(x / 15, y / 15) + 1.1 * this.zPit.at(x / 4.5, y / 4.5))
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
      if (g > -8) g += clamp((g + 8) / 3, 0, 1) * 1.1 * this.zFeat.at(x / 3.5, y / 3.5)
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
