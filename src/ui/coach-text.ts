/**
 * 新手關的教學要講的話（什麼時候講哪一句在 core/level/coach.ts）：鍵盤、觸控各一份，手上拿的是什麼就教什麼。
 * 一句最多兩行：第一行要做什麼，第二行為什麼、怎麼辦（邊開船邊看，長了沒人看）
 */
import { TIP } from '../core/level/coach'

export const COACH_KEYS: Record<number, string> = {
  [TIP.MOVE]: 'WASD 或方向鍵開船，往上面粉紅色箭頭的方向走\n玩過了：Esc 選單 → 選關',
  [TIP.PING]: '按空白鍵發聲納：聲波碰到岩壁會亮起來\n發完要充電 3 秒',
  [TIP.BEACON]: '箭頭指著海底據點，不過路會繞來繞去\n迷路了按 Tab 看海圖',
  [TIP.VENT]: '附近有熱泉：開始冒泡就是快噴了，等它噴完再過\n不要停在上面：噴太久，船底會裂開漏水',
  [TIP.LIGHT]: '按 L 關燈，等眼睛適應黑暗\n青藍色的光長在該走的路旁邊',
  [TIP.LOOT]: '附近的死路裡有打撈箱（海圖上的黃點）\n開到旁邊就會自己撈起來，不撈也能過關',
  [TIP.DRILL]: '演習：船壞掉了，照船上面的提示按鍵修',
  [TIP.DRILLED]: '修好了！其他的故障怎麼修，按 H 看說明',
  [TIP.GOAL]: '快到了：開進閘門前面的圈，船會自己進港',
}

/**
 * 進關卡的時候，這一關有兩、三隻千眼才多這一行（通常一隻，不用講，遇到了再教）：
 * 先知道的話聲納會省著用，躲過一隻也不會以為沒事了
 */
export const packLine = (n: number): string => `這一關有 ${n} 隻千眼，聲納省著用`

/** 自動聲納、探照燈哪個還開著就講哪個怎麼關（兩個都關了是空的） */
function turnOff(kb: boolean, ping: boolean, lamp: boolean): string {
  if (kb) return ping && lamp ? '按 P 關自動聲納、按 L 關燈' : ping ? '按 P 關掉自動聲納' : lamp ? '按 L 關燈' : ''
  return ping && lamp ? '點右下的「自動」「燈」都關掉' : ping ? '點右下的「自動」關掉自動聲納' : lamp ? '點右下的「燈」關燈' : ''
}

/**
 * 正式關卡第一次吵到千眼（core/level/eyes.ts）：教一次就好。自動聲納、探照燈都是預設開著的，不關掉的話牠馬上找到船，
 * 可是沒有人會想到牠是被聲納吵醒、看著燈過來的
 */
export function eyesLine(kb: boolean, ping: boolean, lamp: boolean): string {
  return `${turnOff(kb, ping, lamp) || '別發聲納、別開燈'}，停下來等牠走\n牠聽得到聲納、螺旋槳，眼睛張開就看得到燈`
}

/**
 * 第一次被咬、剩一隻小眼睛跟著船（TAIL）：沒有人會想到要停下來（直覺是趕快跑，可是牠比船快），更不會想到要關燈，也只教一次。
 * 自動聲納、探照燈哪個還開著就講哪個怎麼關，關好了就不再講；跟丟了以後（ROAM、巡邏）換成 TAIL_WAIT，
 * 不然一看牠離開就馬上開走，又被發現
 */
export function tailLine(kb: boolean, ping: boolean, lamp: boolean): string {
  const off = turnOff(kb, ping, lamp)
  return `停下來${off ? `，${off}` : '、別發聲納、別開燈'}，牠就找不到你\n牠看得到光、看得到船在動；咬滿三口船就壞了`
}
export const TAIL_WAIT = '牠跟丟了：先不要動、不要開燈\n等牠游遠、回去睡了再走'

/**
 * 第一次聽懂異文要什麼（core/level/yiwen.ts）：東西在哪裡、怎麼找、撿了以後怎麼辦，只教一次。
 * 三種找法各是哪一件，看左上「遺物」那一行的圖標
 */
const SEEK_WHY = '\n有的關燈才看得到，有的要開燈、發聲納；看到了開過去就撈起來'
export const SEEK_KEYS = `牠弄丟了三件東西，都在這個大洞裡：按 Tab 看位置${SEEK_WHY}`
export const SEEK_TOUCH = `牠弄丟了三件東西，都在這個大洞裡：點小地圖看位置${SEEK_WHY}`
/** 東西還沒找齊就想走，被念力甩回來的時候（甩過兩次就不擋了，yiwen.ts 的 TOSS_MAX） */
export const STAY = '牠不讓你走：牠弄丟的東西還沒找齊'

/**
 * 有井主的關卡（core/level/lord.ts）：第一次遇到牠教兩件事，看到圈要變向、撲空了才撞；第一次解夢教轉盤。
 * 有酒的時候（WINE_ON，現在拔掉了）進關卡多一行（不然不知道左上的「酒」是做什麼的），快撐不住的時候也教倒酒
 */
export const WINE_LINE = '船上有一瓶酒：這一關的深井裡用得到'
export const DODGE_LINE = '井主要抓你：紅眼睛圍起來的地方，馬上變向離開'
export const RAM_LINE = '撲空了牠會閉上眼睛：趁兜帽全黑，全速撞過去\n不撞開牠，牠會一直抓；撞中三次牠就逃走'
export const DREAM_LINE = '短刃掃到燒得最旺的火就按\n按錯會熄掉一大截\n觸手碰到船以前全部點亮'
export const POUR_KEYS = '撐不住的話：按住 O 倒半瓶酒給牠，解開牠的夢\n全速撞牠也會退，可是牠會記仇'
export const POUR_TOUCH = '撐不住的話：按住「倒酒」分牠半瓶，解開牠的夢\n全速撞牠也會退，可是牠會記仇'
/** 撿到千眼的小孩（core/level/gem.ts）：是誰的、代價是什麼、要帶去哪裡，只教一次 */
export const GEM_LINE = '千眼的小孩：撞到岩壁牠會叫，媽媽再遠都聽得到\n帶去井裡：井主的項鍊就缺這一顆'
/** 帶著小孩遇到井主：牠要送船、快到井底了只收下 */
export const TOW_LINE = '牠認出了那顆眼睛：不抓你了，要送你一程'
export const PASS_LINE = '牠認出了那顆眼睛：不抓你了'
/** 沒解開、夢沒有醒（core/level/curse.ts）：只教第一次 */
export const CURSE_LINE = '夢沒有醒：燒起來的都是假的，撞不到\n離開這口井，它才會慢慢燒完'
/** 解夢成功：這一關沒有小孩（或是掉了）、小孩還在千眼的窩裡 */
export const FREE_LINE = '你看懂了牠的夢：牠放你走'
export const LACK_LINE = '你看懂了牠的夢：牠放你走\n牠的項鍊還缺一顆眼睛'

export const COACH_TOUCH: Record<number, string> = {
  [TIP.MOVE]: '左手拖搖桿開船，往上面粉紅色箭頭的方向走\n玩過了：左上 ≡ → 選關',
  [TIP.PING]: '點右下的 PING 發聲納：聲波碰到岩壁會亮起來\n發完要充電 3 秒',
  [TIP.BEACON]: '箭頭指著海底據點，不過路會繞來繞去\n迷路了點右上的小地圖看海圖',
  [TIP.VENT]: '附近有熱泉：開始冒泡就是快噴了，等它噴完再過\n不要停在上面：噴太久，船底會裂開漏水',
  [TIP.LIGHT]: '點右下的「燈」關燈，等眼睛適應黑暗\n青藍色的光長在該走的路旁邊',
  [TIP.LOOT]: '附近的死路裡有打撈箱（海圖上的黃點）\n開到旁邊就會自己撈起來，不撈也能過關',
  [TIP.DRILL]: '演習：船壞掉了，照船上面的手勢修',
  [TIP.DRILLED]: '修好了！其他的故障怎麼修，看 ≡ 裡的說明',
  [TIP.GOAL]: '快到了：開進閘門前面的圈，船會自己進港',
}
