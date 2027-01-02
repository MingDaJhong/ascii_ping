/**
 * 說明：一頁看完怎麼開、每一種地形要注意什麼、怎麼躲海怪、每一種狀況怎麼修（鍵盤 H、選單的「說明」、網址 ?help）。
 *
 * 為什麼做在遊戲裡、不是另外一個網頁：玩到一半最需要查怎麼修，同一個分頁跳走再回來整關的進度就不見了。
 * 打開的時候遊戲暫停，關掉接著玩；要傳給別人看就給 ?help 的網址，一打開就是這一頁。
 *
 * 看圖、看影片，字只留一兩句：玩到一半沒有人要讀一整頁。每一塊都是同一個順序：名字（白、大）→ 要做什麼（key：亮的青色、大）→
 * 為什麼、小心什麼（note：小一點的灰字，不看也沒關係），掃過去只看亮的字就夠了。
 *地形是遊戲裡真的畫面，修船是真的修一次錄下來的影片，
 * 都用 `pnpm manual` 重拍（scripts/manual-media.mjs）。
 *
 * 電腦、手機的修法不一樣（按鍵、手勢）：一段話寫成 [電腦, 手機] 的話兩個都建好，CSS 照最外面的 data-dev 藏掉另一個；
 * 影片換成那一份。預設照現在用的輸入，右上角可以切過去看另一種。〔〕裡的是按鍵、按鈕，畫成一顆鍵帽的樣子。
 *
 * 內容要跟程式一致：改了修法（core/fault.ts、touch-repair.ts、keys.ts 的 HOW_KEYS、gesture-prompt.ts 的 HOW_TOUCH）、
 * 危險（core/level/）這裡也要改，圖、影片重拍一次
 */
import { bindTap } from '../platform/input'
import { h } from './stage'

/** 圖、影片的網址（檔名帶雜湊：重拍以後不會看到舊的） */
const FILES = import.meta.glob<string>('../assets/manual/*.{webp,mp4,jpg}', { eager: true, query: '?url', import: 'default' })
const media = (name: string): string => FILES[`../assets/manual/${name}`] ?? ''

/** 一段話；電腦、手機不一樣的話寫成 [電腦, 手機] */
type Say = string | readonly [kb: string, touch: string]

/** 一塊要說的：名字、要做什麼（重點）、補充 */
interface Tip {
  name: string
  key: Say
  note: Say
}

interface Place extends Tip {
  /** 圖（pic-xxx.webp）；兩張的話佔兩格並排，各一個標籤 */
  pic: string | readonly (readonly [pic: string, label: string])[]
}

interface Trouble {
  name: string
  /** 影片：clip-xxx-kb.mp4、clip-xxx-touch.mp4 */
  clip: string
  /** 怎麼修；好幾步的話標 1、2、3 */
  fix: readonly Say[]
  /** 怎麼會壞的、要小心什麼 */
  why: string
}

/** 圖標：跟遊戲裡船旁邊的一樣畫 [圖標, 亮的量表, 暗的量表]；tone 是顏色（style.css 的 .mn-t-xxx） */
interface Icon extends Tip {
  sign: readonly [icon: string, fill?: string, rest?: string]
  tone: string
}

/** 海怪：牠的圖標放在牠的右邊，不跟船的圖標排在一起：先知道牠是什麼，才看得懂量的是什麼 */
interface Beast extends Place {
  icon: Icon
}

/** 最常用的四個放大，其他的小小一排 */
const MAIN_KB: readonly (readonly [string, string])[] = [
  ['WASD／方向鍵', '開船'],
  ['空白鍵', '聲納、修船'],
  ['L', '探照燈'],
  ['Tab', '海圖'],
]

const MORE_KB: readonly (readonly [string, string])[] = [
  ['P', '自動聲納'],
  ['H', '說明'],
  ['Esc', '選單'],
  ['R', '重來'],
  ['N', '換地形'],
  ['Q', '畫質'],
  ['B', '密度'],
  ['M', '聲音'],
]

const MAIN_TOUCH: readonly (readonly [string, string])[] = [
  ['左半邊拖曳', '開船'],
  ['PING', '聲納'],
  ['在船上比手勢', '修船'],
  ['燈', '探照燈'],
]

const MORE_TOUCH: readonly (readonly [string, string])[] = [
  ['小地圖', '海圖'],
  ['自動', '自動聲納'],
  ['≡', '重來、選關、畫質'],
]

/** 洞穴、窄縫、大洞窟、隱藏通道不放：開一下就懂，不用解釋 */
const PLACES: readonly Place[] = [
  { name: '信標、據點', pic: [['mark', '信標'], ['home', '據點']], key: '開進信標的圈，進度就記住', note: '下次打開從最後一座信標接著開。開到海底基地的閘門前面就過關，船會自己進港' },
  { name: '打撈箱', pic: 'crate', key: '開到旁邊就撈起來', note: '在死路的盡頭，亮黃燈' },
  { name: '熱泉', pic: 'vent', key: '等噴完再過', note: '冒泡就是要噴了。會推歪船，噴太久船底會裂' },
  { name: '火山群', pic: 'volcano', key: '等安靜，一口氣衝過', note: '被打到會壞。黑煙也會熱，越近越燙' },
  { name: '超級火山', pic: 'super', key: '離遠，貼著洞頂走', note: '正面被噴到，直接進水 100%' },
  { name: '冰層', pic: 'ice', key: '不要停太久', note: '會整艘凍住。冰牆擋眼睛，不擋聲納' },
  { name: '濁水', pic: [['murk-on', '開燈'], ['murk-off', '關燈']], key: ['按〔L〕關燈，靠聲納', '點〔燈〕關燈，靠聲納'], note: '燈會被泥沙反光，開著反而看不遠' },
  { name: '海流', pic: 'flow', key: '箭頭變琥珀色就頂著開', note: '箭頭是水流的方向，越多越強' },
  { name: '海中斷崖', pic: 'cliff', key: ['按住〔↑〕開過去', '搖桿往上推住'], note: '出現 ▼▼ 就是水變輕，船在往下掉' },
  { name: '礦脈區', pic: 'ore', key: '多發聲納', note: '岩壁會吸聲波，回波半秒就不見。也可以開燈慢慢走' },
  { name: '帶電的礦石', pic: 'charge', key: '不要碰', note: '碰兩下就斷電。離遠一點，電會慢慢放掉' },
]

/**
 * 海怪，照遇得到的機會排。千眼（core/level/eyes.ts）：醒著的、咬過一口以後剩一隻小眼睛的各一張，要做的事一樣（停下來、關燈、不發聲納）。
 * 異文（core/level/yiwen.ts）：互助的，不咬人；怎麼說話遊戲裡一步一步都有提示，這裡只說幫牠做什麼、有什麼好處、不想幫怎麼辦。
 * 井主（core/level/lord.ts）：跟千眼相反，停著就會被抓，還要反過來撞牠，所以重點寫這兩件；
 * 千眼的小孩（core/level/gem.ts）：不看說明想不到要帶去給井主
 */
const BEASTS: readonly Beast[] = [
  {
    name: '千眼', pic: [['eyes', '聽到你了'], ['eyes-tail', '咬過以後']],
    key: ['按〔P〕關自動聲納、〔L〕關燈，停下來', '點〔自動〕〔燈〕都關掉，停下來'],
    note: '聲納會吵醒牠。眼睛一張開就來找你，也看得到燈。被咬了一樣停下來、關燈、不要發聲納，小眼睛就會跟丟。一關撞滿四次船就毀了',
    icon: {
      sign: ['◎', '━━━', '┃────'], tone: 'eyes', name: '船旁邊的眼睛', key: '不要超過 ┃，牠會聽到',
      note: '━ 是你現在多吵，多出 ▬◗ 是牠看到你的燈了，✕ 是被撞了幾次。眼睛綠的在睡、或正要走開，黃的在找，紅的來了',
    },
  },
  {
    name: '異文', pic: [['yiwen', '跟你說話'], ['yiwen-fire', '幫你打洞']],
    key: '聽懂牠的話，幫牠找回三件東西',
    note: '牠不咬人，看到你的燈就把船拉過去。千眼追進來，牠會幫你消滅。找齊了給你一塊鋼板，再打穿岩石：開一條捷徑，或打開牠的海圖室，後面的路都畫給你看。幫牠的時間不算進準時。不想幫：關燈溜過去，或被甩回來一次就放你走',
    // 東西怎麼找：跟左上「遺物」那一行一樣（ui/yiwen-mark.ts）
    icon: {
      sign: ['●))　▬◗　▬◗≡'], tone: 'alien', name: '左上的「遺物」', key: '發聲納、關燈、開燈才看得到',
      note: '在哪裡：看海圖。開到那裡、用對方法看到它，牠就自己拿回去',
    },
  },
  {
    name: '井主', pic: [['lord', '要抓你了'], ['lord-dream', '被拖進夢裡']],
    key: '紅眼睛圍過來就變向；牠撲空、兜帽全黑，馬上全速撞過去',
    note: [
      '住在很深的井裡。停著、直直開都會被抓；撞中四次，牠就逃走，沒撞滿夢也會短一點。被拖進夢裡：短刃掃到亮的那段就按〔空白鍵〕，觸手碰到船以前把蠟燭全部點亮',
      '住在很深的井裡。停著、直直開都會被抓；撞中四次，牠就逃走，沒撞滿夢也會短一點。被拖進夢裡：短刃掃到亮的那段就點一下，觸手碰到船以前把蠟燭全部點亮',
    ],
    icon: {
      sign: ['Ψ', '━━━━', '──────'], tone: 'mad', name: '船旁邊的 Ψ', key: '滿了就被拖進夢裡',
      note: '牠在畫面裡就一直漲，撞開牠才退。下面的 ◆ 是撞中幾次，四個全亮牠就逃走。變成橘色是夢沒有醒：燒起來的岩壁是假的，離開那口井才會慢慢燒完',
    },
  },
  {
    name: '千眼的小孩', pic: [['kid', '睡在媽媽前面'], ['kid-tow', '帶去給井主']],
    key: ['〔P〕〔L〕都關掉，慢慢靠近就帶得走', '〔自動〕〔燈〕都關掉，慢慢靠近就帶得走'],
    note: '在發綠光的死路最裡面，有的關卡才有。十幾秒以後媽媽會醒來，找遍整張地圖。帶進井裡，井主就不抓你，還送你一程；媽媽追在附近的話，會把井主趕走',
    icon: {
      sign: ['((◉))'], tone: 'kid', name: '綠色的波', key: '不要撞到岩壁，小孩會叫',
      note: '傳遍整張地圖，岩石擋不住，媽媽馬上衝過來。被撞滿四次，小孩就被搶回去',
    },
  },
]

const TROUBLES: readonly Trouble[] = [
  { name: '冰封', clip: 'freeze', fix: [['指針到亮的那段，按〔空白鍵〕', '一直點船，一秒 4 下以上']], why: '在冰層待太久' },
  { name: '舵卡死', clip: 'jam', fix: [['照順序按方向鍵', '照箭頭一個一個滑']], why: '火山的衝擊、全速頂著強流。弄錯重來' },
  { name: '系統當機', clip: 'power', fix: [['指針到亮的那段，按〔空白鍵〕', '按住船，重新開機']], why: '火山的衝擊。不修也會自己恢復，慢一點' },
  { name: '螺旋槳損壞', clip: 'prop', fix: [['按住〔空白鍵〕，到亮的那段放開', '按住船，變綠色放開']], why: '螺旋槳轉著的時候打到岩石' },
  { name: '過載斷電', clip: 'shock', fix: [['照順序按方向鍵，兩組', '照圖一筆畫完，兩組']], why: '碰到帶電的礦石' },
  {
    name: '船殼破洞', clip: 'breach',
    fix: [
      ['大洞：電弧掃到亮的焊點就按〔空白鍵〕', '大洞：一直畫圈'],
      ['兩條裂縫：一樣的按法', '兩條裂縫：左右來回滑'],
      ['被怪物打壞的再轉手輪：指針到亮的那段按〔空白鍵〕', '被怪物打壞的再轉手輪：指針到亮的那段點一下'],
      ['斷電了：照順序按方向鍵，再按住〔空白鍵〕到亮的那段放開', '斷電了：照圖一筆畫完，再按住船、變綠色放開'],
    ],
    why: '船殼 ▤ 扣光：撞太多次、被火山彈打到。被超級火山正面噴到、被千眼撞滿四次、被井主砸碎也會',
  },
  {
    name: '船底裂開', clip: 'belly',
    fix: [
      ['三條裂縫：電弧掃到亮的焊點就按〔空白鍵〕', '三條裂縫：左右來回滑'],
      '斷電了的話，跟船殼破洞一樣重新點火',
    ],
    why: '船底 ⬓ 扣光：被熱泉、火山噴太久。水進得慢，快點補就不會斷電',
  },
]

/** 沒有影片的小狀況：自己會好的，或用開船的方法解決的 */
const OTHERS: readonly Tip[] = [
  { name: '過熱停機', key: '等 6 秒自己重開', note: '重開以後先用半速' },
  { name: '引擎熄火', key: '不用管，幾秒就好', note: '被火山的衝擊波震到' },
  { name: '螺旋槳結冰', key: ['〔←〕〔→〕全速切換', '搖桿左右推到底切換'], note: '把冰震掉。冷的水裡會結' },
]

/**
 * 船旁邊的圖標（ui/heat-mark.ts、volt-mark.ts、hull-mark.ts、ear-mark.ts、marks.ts、flow-mark.ts、sink-mark.ts）：上面一排是量表、下面一排是提醒。
 * 小心方向：船溫、電壓、進水是「滿了出事」，船殼、船底是「還剩多少」（像血條），扣光了出事
 */
const ICONS: readonly Icon[] = [
  { sign: ['≋', '━━━━━', '───'], tone: 'lava', name: '船溫', key: '滿了引擎停機', note: '離開熱的水就會降' },
  { sign: ['ϟ', '━━━━━', '───'], tone: 'charge', name: '電壓', key: '滿了斷電', note: '離礦石遠一點就會降' },
  { sign: ['≈', '━━', '│─────'], tone: 'flow', name: '進水', key: '超過 │ 就斷電', note: '破洞補好，水自己抽掉' },
  { sign: ['▤⬓', '━━━━', '──'], tone: 'rock', name: '船殼、船底', key: '扣光就破洞', note: '撞到扣船殼 ▤，被噴扣船底 ⬓。不會自己好，鋼板可以擋一次' },
  { sign: ['/!\\'], tone: 'warm', name: '故障', key: '標在壞掉的地方', note: '紅色、閃得快就是危急' },
  { sign: ['≈›››'], tone: 'flow', name: '海流', key: '船會往這邊被推', note: '越多越強，琥珀色最強' },
  { sign: ['▼▼'], tone: 'flow', name: '往下掉', key: ['按住〔↑〕撐住', '搖桿往上推住'], note: '水變輕了，不是船壞了' },
  { sign: ['●'], tone: 'loot', name: '打撈箱', key: '地圖上的黃點', note: '開到旁邊就撈起來' },
]

const SCORE: readonly Icon[] = [
  { sign: ['★'], tone: 'loot', name: '準時', key: '在時間內抵達', note: '時間照這一關有多長算' },
  { sign: ['★'], tone: 'loot', name: '船殼', key: '沒有破洞', note: '鋼板擋下來的不算' },
  { sign: ['★'], tone: 'loot', name: '打撈', key: '撿到一半以上的箱子', note: '箱子都在死路的盡頭' },
]

/** 捲動的速度（像素／秒）：按住上下鍵 */
const SCROLL_V = 900

/** 〔〕裡的畫成鍵帽 */
function rich(text: string): (Node | string)[] {
  return text.split(/(〔[^〕]*〕)/).filter(Boolean).map((p) => (p.startsWith('〔') ? h('kbd', {}, p.slice(1, -1)) : p))
}

function say(s: Say): (Node | string)[] {
  if (typeof s === 'string') return rich(s)
  return [h('span', { class: 'only-kb' }, ...rich(s[0])), h('span', { class: 'only-touch' }, ...rich(s[1]))]
}

const img = (name: string, alt: string): HTMLElement =>
  h('img', { src: media(`pic-${name}.webp`), alt, loading: 'lazy', decoding: 'async', draggable: 'false' })

/** 一塊的字：名字、重點、補充 */
const words = (t: Tip): HTMLElement[] => [
  h('h3', {}, t.name), h('p', { class: 'mn-key' }, ...say(t.key)), h('p', { class: 'mn-note' }, ...say(t.note)),
]

function place(p: Place): HTMLElement {
  if (typeof p.pic === 'string') return h('article', { class: 'mn-card' }, h('div', { class: 'mn-shot' }, img(p.pic, p.name)), ...words(p))
  return h('article', { class: 'mn-card mn-two' },
    h('div', { class: 'mn-pair' }, ...p.pic.map(([name, label]) =>
      h('figure', { class: 'mn-shot' }, img(name, `${p.name}：${label}`), h('figcaption', {}, label)))),
    ...words(p))
}

/** 沒有圖的一塊：圖標（有的話）放最上面，照遊戲裡的樣子畫、放大 */
const tile = (t: Tip, icon?: Icon): HTMLElement =>
  h('article', { class: `mn-tile${icon ? ` mn-t-${icon.tone}` : ''}` },
    ...(icon ? [h('div', { class: 'mn-sign', 'aria-hidden': 'true' }, icon.sign[0], h('i', {}, icon.sign[1] ?? ''), h('s', {}, icon.sign[2] ?? ''))] : []),
    ...words(t))

/** 不想看動畫的人（系統設定）：影片不自己播，點了才播 */
const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

/** 一段修船的影片：看得到才載入、才播；點一下暫停／播放（省電模式不讓自動播的時候也是點一下） */
class Clip {
  readonly el: HTMLElement
  private readonly video: HTMLVideoElement
  private readonly name: string
  private seen = false

  constructor(name: string, label: string) {
    this.name = name
    this.video = h('video', { preload: 'none', playsinline: '', 'aria-label': `${label}的修法` }) as HTMLVideoElement
    // 靜音要設屬性才算數（只寫在標籤上的話，用程式建的影片手機不讓自動播）
    this.video.muted = true
    this.video.loop = true
    this.el = h('div', { class: 'mn-shot mn-clip' }, this.video)
    const sync = (): void => void this.el.classList.toggle('paused', this.video.paused)
    this.video.addEventListener('play', sync)
    this.video.addEventListener('pause', sync)
    sync()
    bindTap(this.el, () => {
      if (this.video.paused) this.play()
      else this.video.pause()
    })
  }

  /** 換成電腦或手機那一份 */
  use(touch: boolean): void {
    const id = `clip-${this.name}-${touch ? 'touch' : 'kb'}`
    const src = media(`${id}.mp4`)
    if (this.video.getAttribute('src') === src) return
    this.video.poster = media(`${id}.jpg`)
    this.video.src = src
    this.show(this.seen)
  }

  /** 捲到看得到、看不到的地方 */
  show(on: boolean): void {
    this.seen = on
    if (!on) this.video.pause()
    else if (!still()) this.play()
  }

  private play(): void {
    this.video.play().catch(() => {}) // 不讓自動播就停在封面，上面有 ▶ 可以點
  }
}

export class Manual {
  readonly el: HTMLElement
  isOpen = false
  private readonly body = h('div', { class: 'mn-body', tabindex: '-1' })
  private readonly kbBtn = h('button', { class: 'mn-tab' }, '電腦')
  private readonly touchBtn = h('button', { class: 'mn-tab' }, '手機')
  private readonly clips = new Map<Element, Clip>()
  /** 影片捲到看得到的地方才播（關掉說明 = 全部看不到，自己會停） */
  private readonly watch: IntersectionObserver
  /** 按住上下鍵：往哪邊捲（1 往下） */
  private dir = 0

  constructor(close: () => void) {
    const nav = h('div', { class: 'mn-nav' })
    const sec = (title: string, ...kids: HTMLElement[]): void => {
      const el = h('section', { class: 'mn-sec' }, h('h2', {}, title), ...kids)
      const btn = h('button', { class: 'mn-go' }, title)
      bindTap(btn, () => this.body.scrollTo({ top: el.offsetTop - this.body.offsetTop }))
      nav.append(btn)
      this.body.append(el)
    }
    const keys = (cls: string, rows: readonly (readonly [string, string])[]): HTMLElement =>
      h('dl', { class: `mn-keys ${cls}` }, ...rows.map(([k, v]) => h('div', {}, h('dt', {}, h('kbd', {}, k)), h('dd', {}, v))))
    this.watch = new IntersectionObserver((es) => {
      for (const e of es) this.clips.get(e.target)?.show(e.isIntersecting)
    }, { root: this.body, threshold: 0.35 })
    const clip = (t: Trouble): HTMLElement => {
      const c = new Clip(t.clip, t.name)
      this.clips.set(c.el, c)
      this.watch.observe(c.el)
      return c.el
    }

    const trouble = (t: Trouble): HTMLElement =>
      h('article', { class: 'mn-card' }, clip(t), h('h3', {}, t.name),
        t.fix.length > 1 ? h('ol', { class: 'mn-key' }, ...t.fix.map((f) => h('li', {}, ...say(f)))) : h('p', { class: 'mn-key' }, ...say(t.fix[0])),
        h('p', { class: 'mn-note' }, t.why))

    sec('操作',
      keys('mn-main only-kb', MAIN_KB), keys('mn-more only-kb', MORE_KB),
      keys('mn-main only-touch', MAIN_TOUCH), keys('mn-more only-touch', MORE_TOUCH))
    sec('地形', h('div', { class: 'mn-grid' }, ...PLACES.map(place)))
    sec('海怪', h('div', { class: 'mn-grid' }, ...BEASTS.flatMap((b) => [place(b), tile(b.icon, b.icon)])))
    sec('修船',
      h('div', { class: 'mn-grid mn-fixes' }, ...TROUBLES.map(trouble)),
      h('div', { class: 'mn-tiles mn-three' }, ...OTHERS.map((t) => tile(t))))
    sec('圖標', h('div', { class: 'mn-tiles' }, ...ICONS.map((t) => tile(t, t))))
    sec('評分', h('div', { class: 'mn-tiles mn-three' }, ...SCORE.map((t) => tile(t, t))))

    const closeBtn = h('button', { class: 'cclose', 'aria-label': '關閉說明' }, '✕')
    bindTap(closeBtn, close)
    bindTap(this.kbBtn, () => this.device(false))
    bindTap(this.touchBtn, () => this.device(true))
    this.el = h('div', { class: 'manual empty', role: 'dialog', 'aria-label': '說明' },
      h('div', { class: 'mn-head' },
        h('span', { class: 'mn-title' }, '說明'), nav,
        h('div', { class: 'mn-dev', role: 'group', 'aria-label': '用什麼玩' }, this.kbBtn, this.touchBtn), closeBtn),
      this.body)
  }

  /** touch：現在用觸控（先給看手機的修法） */
  open(touch: boolean): void {
    this.isOpen = true
    this.dir = 0
    this.device(touch)
    this.el.classList.remove('empty')
    // 有焦點的話 PageDown、Home、End 瀏覽器自己會捲
    this.body.focus({ preventScroll: true })
  }

  close(): void {
    this.isOpen = false
    this.dir = 0
    this.body.blur()
    this.el.classList.add('empty')
  }

  private device(touch: boolean): void {
    this.el.dataset.dev = touch ? 'touch' : 'kb'
    this.kbBtn.classList.toggle('on', !touch)
    this.touchBtn.classList.toggle('on', touch)
    for (const c of this.clips.values()) c.use(touch)
  }

  /** 鍵盤：按住上下鍵捲動、空白鍵一次一頁、左右鍵換電腦／手機 */
  key(name: string): void {
    if (name === 'up' || name === 'down') this.dir = name === 'down' ? 1 : -1
    else if (name === 'space') this.body.scrollBy({ top: this.body.clientHeight * 0.85 })
    else if (name === 'left' || name === 'right') this.device(name === 'right')
  }

  keyUp(name: string): void {
    if (name === 'up' || name === 'down') this.dir = 0
  }

  /** 每一格（開著的時候） */
  update(dt: number): void {
    if (this.dir !== 0) this.body.scrollTop += this.dir * SCROLL_V * Math.min(0.1, dt)
  }
}
