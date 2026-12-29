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
  [TIP.LOOT]: '附近的死路裡有打撈箱（海圖上的黃點）\n開到箱子上面停 2 秒就撿起來，不撿也能過關',
  [TIP.DRILL]: '演習：船壞掉了，照船上面的提示按鍵修',
  [TIP.DRILLED]: '修好了！其他的故障怎麼修，按 H 看說明',
  [TIP.GOAL]: '快到了：開進閘門前面的圈，船會自己進港',
}

/**
 * 進關卡的時候，這一關有兩、三隻千眼才多這一行（通常一隻，不用講，遇到了再教）：
 * 先知道的話聲納會省著用，躲過一隻也不會以為沒事了
 */
export const packLine = (n: number): string => `這一關有 ${n} 隻千眼，聲納省著用`

/**
 * 正式關卡第一次吵到千眼（core/level/eyes.ts）：教一次就好。自動聲納是預設開著的，不關掉的話每五秒叫牠一次，
 * 可是沒有人會想到牠是被聲納吵醒的。自動聲納本來就關著（或照著關掉了）的時候換成 EYES_QUIET
 */
const EYES_WHY = '\n牠聽得到聲納，也聽得到螺旋槳'
export const EYES_KEYS = `按 P 關掉自動聲納，慢慢開過去${EYES_WHY}`
export const EYES_TOUCH = `點右下的「自動」關掉自動聲納，慢慢開過去${EYES_WHY}`
export const EYES_QUIET = `先別發聲納，慢慢開過去${EYES_WHY}`
/**
 * 第一次被咬、剩一隻小眼睛跟著船（TAIL）：沒有人會想到要停下來（直覺是趕快跑，可是牠比船快），也只教一次。
 * 自動聲納還開著的話先講怎麼關；跟丟了以後（ROAM、巡邏）換成 TAIL_WAIT，不然一看牠離開就馬上開走，又被發現
 */
const TAIL_WHY = '\n身體長回來以後會再撞，咬滿三口船就壞了'
export const TAIL_KEYS = `停下來，按 P 關掉自動聲納，牠就找不到你${TAIL_WHY}`
export const TAIL_TOUCH = `停下來，點右下的「自動」關掉自動聲納，牠就找不到你${TAIL_WHY}`
export const TAIL_QUIET = `停下來、別發聲納，牠就找不到你${TAIL_WHY}`
export const TAIL_WAIT = '牠跟丟了：先不要動\n等牠游遠、回去睡了再走'

/**
 * 第一次聽懂異文要什麼（core/level/yiwen.ts）：東西在哪裡、怎麼找、撿了以後怎麼辦，只教一次。
 * 三種找法各是哪一件，看左上「遺物」那一行的圖標
 */
const SEEK_WHY = '\n聲納掃、關燈看、開燈照（左上的圖標），停 2 秒撿起來還牠'
export const SEEK_KEYS = `牠弄丟了三件東西，都在這個大洞裡：按 Tab 看圈${SEEK_WHY}`
export const SEEK_TOUCH = `牠弄丟了三件東西，都在這個大洞裡：點小地圖看圈${SEEK_WHY}`
/** 東西還沒找齊就想走，被念力甩回來的時候（甩過兩次就不擋了，yiwen.ts 的 TOSS_MAX） */
export const STAY = '牠不讓你走：牠弄丟的東西還沒找齊'

export const COACH_TOUCH: Record<number, string> = {
  [TIP.MOVE]: '左手拖搖桿開船，往上面粉紅色箭頭的方向走\n玩過了：左上 ≡ → 選關',
  [TIP.PING]: '點右下的 PING 發聲納：聲波碰到岩壁會亮起來\n發完要充電 3 秒',
  [TIP.BEACON]: '箭頭指著海底據點，不過路會繞來繞去\n迷路了點右上的小地圖看海圖',
  [TIP.VENT]: '附近有熱泉：開始冒泡就是快噴了，等它噴完再過\n不要停在上面：噴太久，船底會裂開漏水',
  [TIP.LIGHT]: '點右下的「燈」關燈，等眼睛適應黑暗\n青藍色的光長在該走的路旁邊',
  [TIP.LOOT]: '附近的死路裡有打撈箱（海圖上的黃點）\n開到箱子上面停 2 秒就撿起來，不撿也能過關',
  [TIP.DRILL]: '演習：船壞掉了，照船上面的手勢修',
  [TIP.DRILLED]: '修好了！其他的故障怎麼修，看 ≡ 裡的說明',
  [TIP.GOAL]: '快到了：開進閘門前面的圈，船會自己進港',
}
