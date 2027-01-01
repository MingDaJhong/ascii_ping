/**
 * 試聽（?sounds）：每一種聲音一顆按鈕，不用真的開去火山、把船撞破才聽得到。按了沒開聲音的話會先打開。
 * 一直響著的底（火山、熱泉、進水、抽水機、馬達、閘門）按一下響三秒，這時候附近真的在響的先讓開
 */
import { CHARGE_T } from '../core/level/yiwen'
import { BED, type Sound } from '../platform/audio'
import { bindTap } from '../platform/input'
import { h } from './stage'

let tuning = 0
/** 對頻：len 秒裡從差很遠調到疊準，再響一下（越準顫得越慢；調越久越小聲） */
const tuneIn = (len: number) => (s: Sound): void => {
  const t0 = performance.now()
  // 上一顆還在響就按：換成這一顆，不要兩個搶同一個音
  window.clearInterval(tuning)
  tuning = window.setInterval(() => {
    const t = (performance.now() - t0) / 1000
    if (t < len + 0.3) s.duet(118, 118 + 24 * Math.max(0, 1 - t / len) ** 1.6, 0.75, 0.75, t)
    else {
      s.duet(0)
      s.good()
      window.clearInterval(tuning)
    }
  }, 30)
}

/** 開砲蓄力：兩秒多蓄滿，接著開砲 */
const chargeUp = (s: Sound): void => {
  const t0 = performance.now()
  window.clearInterval(tuning)
  tuning = window.setInterval(() => {
    const k = (performance.now() - t0) / 1000 / CHARGE_T
    s.charge(k < 1 ? Math.max(0.01, k) : 0)
    if (k < 1) return
    s.beam()
    window.clearInterval(tuning)
  }, 30)
}

const SOUNDS: readonly [string, readonly [string, (s: Sound) => void][]][] = [
  ['聲納', [
    ['ping', (s) => s.ping()],
    ['近的回波', (s) => s.echo(0.8, 5000)],
    ['遠的回波', (s) => s.echo(0.35, 1100)],
  ]],
  ['船、深海', [
    ['馬達：慢（底）', (s) => s.solo(BED.ENGINE, 0.25)],
    ['馬達：全速（底）', (s) => s.solo(BED.ENGINE, 1)],
    ['無線電：離據點遠', (s) => s.radio(0.1)],
    ['無線電：快到據點', (s) => s.radio(1)],
    ['遠遠的悶響', (s) => s.distant()],
  ]],
  ['船塢閘門', [
    ['警報、解鎖', (s) => s.gate(true)],
    ['門在動（底）', (s) => s.solo(BED.GATE)],
    ['開到底', (s) => s.slam(false)],
    ['要關門了', (s) => s.gate(false)],
    ['關上、鎖好', (s) => s.slam(true, true)],
  ]],
  ['火山、熱泉', [
    ['隆隆聲（底）', (s) => s.solo(BED.RUMBLE)],
    ['噴發：近', (s) => s.blast(20, 1.2)],
    ['噴發：遠', (s) => s.blast(130, 1.2)],
    ['超級火山', (s) => s.blast(25, 3)],
    ['熱泉嘶嘶聲（底）', (s) => s.solo(BED.HISS)],
    ['燙到船底', (s) => s.groan(0.6)],
  ]],
  ['撞擊、進水', [
    ['擦到', (s) => s.thump(0.12)],
    ['撞到', (s) => s.thump(0.5)],
    ['猛撞', (s) => s.thump(1)],
    ['船殼破洞 A：鐵板砸落', (s) => s.crack(false, 0)],
    ['船殼破洞 B：廢鐵砸落', (s) => s.crack(false, 1)],
    ['船底裂開', (s) => s.crack(true)],
    ['進水：淺，水壓小（底）', (s) => s.solo(BED.LEAK, 0)],
    ['進水：深，水壓大（底）', (s) => s.solo(BED.LEAK, 1)],
    ['抽水機（底）', (s) => s.solo(BED.PUMP)],
  ]],
  ['故障', [
    ['斷電', (s) => s.powerDown()],
    ['過熱停機', (s) => s.overheat()],
    ['重新開機', (s) => s.powerUp()],
    ['碰到帶電礦石', (s) => s.zap(false)],
    ['過載斷電', (s) => s.zap(true)],
    ['冰封', (s) => s.ice(false)],
    ['冰震裂', (s) => s.ice(true)],
    ['舵卡死', (s) => s.clank(1)],
    ['螺旋槳損壞', (s) => s.clank(3)],
    ['系統當機', (s) => s.glitch()],
  ]],
  ['修船', [
    ['修對了', (s) => s.good()],
    ['修錯了', (s) => s.bad()],
    ['水密門：鎖上一根門栓', (s) => s.latch(false)],
    ['水密門：按錯，彈開一根', (s) => {
      s.bad()
      s.unlatch()
    }],
    ['水密門：最後一根，關緊了', (s) => s.latch(true)],
    ['修好了', (s) => s.fixed()],
    ['鋼板補上', (s) => s.plate()],
  ]],
  ['進度', [
    ['撿到箱子', (s) => s.pick()],
    ['進度記住了', (s) => s.mark()],
  ]],
  ['千眼', [
    ['睜開眼睛', (s) => s.stir(20)],
    ['叫聲', (s) => s.cry(30)],
    ['脈動', (s) => s.beat(0.8)],
    ['咬到', (s) => s.bite()],
  ]],
  ['異文', [
    ['嗡：短', (s) => s.hum(0.18)],
    ['嗡：長', (s) => s.hum(0.54)],
    ['對頻：一般人', tuneIn(2.4)],
    ['對頻：調很久', tuneIn(8)],
    ['念力抓住船', (s) => s.seize()],
    ['聽懂了', (s) => s.heed()],
    ['遠遠叫一聲', (s) => s.hum(0.54, 100)],
    ['撿到遺物', (s) => s.relic()],
    ['還牠第一件', (s) => s.give(1)],
    ['還牠最後一件', (s) => s.give(3)],
    ['甩回入口', (s) => s.fling()],
    ['蓄力、開砲', chargeUp],
    ['開砲', (s) => s.beam()],
  ]],
  ['井主', [
    ['觸手撲過來', (s) => s.lash()],
    ['四條觸手砸碎船', (s) => s.smash()],
    ['項鍊斷掉', (s) => s.beads()],
    ['拿走缺的眼睛', (s) => s.pluck()],
    ['小孩叫（撞到岩壁）', (s) => s.whine()],
    ['眼睛裝回項鍊', (s) => s.mend()],
    ['假的地形燒起來', (s) => s.flare(true)],
    ['火滅掉，露出真的', (s) => s.flare(false)],
  ]],
]

export function soundTest(sound: Sound, turnOn: () => void): HTMLElement {
  const list = h('div', { class: 'st-list' })
  for (const [name, items] of SOUNDS) {
    const row = h('div', { class: 'st-row' }, h('span', { class: 'st-name' }, name))
    for (const [label, play] of items) {
      const b = h('button', { type: 'button', class: 'st-btn' }, label)
      bindTap(b, () => {
        const was = sound.on
        if (!was) turnOn()
        // 剛打開的那一下還沒開始出聲，等一下再響
        window.setTimeout(() => play(sound), was ? 0 : 250)
        // 焦點還給畫面：不然按空白鍵（聲納）會變成再按一次這顆
        b.blur()
      })
      row.append(b)
    }
    list.append(row)
  }
  const el = h('div', { class: 'st' })
  const fold = h('button', { type: 'button', class: 'st-btn st-fold' }, '試聽 ▾')
  bindTap(fold, () => {
    fold.textContent = el.classList.toggle('fold') ? '試聽 ▴' : '試聽 ▾'
    fold.blur()
  })
  el.append(fold, list)
  return el
}
