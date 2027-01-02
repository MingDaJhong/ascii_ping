# GPU 版跟 CPU 版比對

兩個版本的公式要一模一樣。改了下面這些檔案會動的部分，要一起改 `src/platform/gpu/glsl.ts`，提交前照這裡比：
`core/render.ts`、`field.ts`、`hifi.ts`、`sub.ts`、`level/env.ts`、`level/smoke.ts`（黑煙）、`rock.ts`（火山彈）、`icewall.ts`（冰牆）、`ice.ts`（冰、結冰的岩石）、`eyeskin.ts`（千眼）、`yiwenskin.ts`（異文）、`lordskin.ts`（井主、千眼的小孩；斗篷 `lordcloth.ts`、觸手 `lordarm.ts` 只在 CPU 算，兩個版本用同一份）、`dreamskin.ts`（解夢的大眼睛）、`curseskin.ts`（夢沒有醒：燒著的假地形）、`home.ts`（據點）。

- 網址加 `?debug`，按 K（或在 console 用 `__sonar.compare()`）：同一格兩個版本各算一次，印出幾成的字一樣。平常 99% 以上
- 用程式比的話，要等第一格畫好（`__sonar.stage.screen.cols` 不是 0）再叫 `compare()`，不然會說「要精緻模式、能用 GPU」
- 關卡的藍圖改了，下面的位置（`at=`）會跑掉，用 `planLevel()` 重找

## 潛水艇、故障

| 看什麼 | 網址 |
|---|---|
| 轉身 | `?yaw=40&pause&debug`、`?yaw=-90&pause&debug` |
| 冰殼、纏住 | `?level=1&at=60&t=0.5&pause&debug&fault=tangle,ice=0.7&sev=3` |
| 破洞 | 同上，`fault=breach` |
| 船底裂開、只有損傷 | 同上，`fault=belly`、`fault=belly=0.95` |
| 被噴斜 | `?level=1&at=2600&t=1&pause&debug`，console 設 `__sonar.world.tiltJ = 0.8` 再 `__sonar.compare()`（會被岩壁擋住，`__sonar.world.pose().flip` 是實際的角度） |

## 關卡（都加 `&pause&debug`）

| 看什麼 | 網址 |
|---|---|
| 熱泉（八個一起噴） | `?level=2&at=3480&t=5.5` |
| 火山群 | `?level=1&at=1200&t=2`、`?level=4&at=3440&t=14.2`（連鎖爆發） |
| 超級火山 | `?level=4&at=3720&t=5.8` |
| 火山彈 | `?level=4&at=3420&t=15.4` |
| 黑煙往旁邊散 | `?level=1&at=1190&t=3` |
| 濁水開燈反光 | `?level=2&at=1870&t=3` |
| 冰洞 | `?level=1&at=3056&t=4`、`?level=1&at=3228&t=4`（冰牆）、`?level=11&at=1294&t=3`（結冰的岩石）、`?level=4&at=640&t=4`（超大的冰洞） |
| 帶電的礦石 | `?level=1&at=2020&t=6` |
| 發光的路標 | `?level=4&at=4105&t=3&dark` |
| 礦脈區（礦石的顏色、反光） | `?level=9&at=3200&t=3` |
| 回波消散得快 | `?level=9&at=3260&t=2.2&dark` |
| 海中斷崖（聲納掃到邊界的偏藍回波） | `?level=2&at=3810&t=2` |
| 井 | `?level=2&at=900&t=3` |
| 千眼 | `?level=5&eyes=1`、`?level=9&eyes=1` |
| 千眼處決船（衝過來、圍著咬、船裂開、退開、聚回一整隻） | `?level=7&at=2577&maul&noping&dark`，`t=` 1、3、5.6、6.5、10 |
| 千眼的小孩把聲納傳出去（聲納圈後面一圈淡綠色） | `?level=22&lord=11&debug`，console 叫 `__sonar.world.ping()`，過 0.6～2 秒按 Enter 停住再比 |
| 異文和遺物 | `?level=3&yiwen=2&t=1.5`、`?level=3&yiwen=3`（念力抓住、拉走）的 `t=` 1.4、3.1、`?level=3&yiwen=4&t=2` |
| 異文的密室（浮著牠說過的三個字） | `?level=7&yiwen=7&t=1.5` |
| 異文消滅千眼（剛抓住、點全亮、捏扁、爆開） | `?level=55&yiwen=6`，`t=` 2.9、5、7.5、8.3 |
| 井主（站著、快瘋了、解夢、裝回眼睛送船、拍碎船） | `?level=2&lord=2&t=3&dark&noping`、`?level=2&lord=3&t=3&dark&noping`、`?level=2&lord=4&t=4&dark&noping`、`?level=2&lord=5&dark&noping` 的 `t=` 1.6、2.7、4.2、8.2（最後這個在送船途中，顆粒拉成線）、`?level=2&lord=8&t=3.8&dark&noping`；轉身：不加 `pause`，按一下讓船調頭的方向鍵，第 10～11 秒按 Enter 停住再比 |
| 千眼的育嬰房（綠光、觸鬚；媽媽和小孩睡在裡面；帶在船上） | `?level=22&lord=10&t=1`，在 console 設 `w = __sonar.world; G = w.level.lord.gem; w.teleport(G.x - 2, G.y + 10, 1)` 再 `w.step(1/60)` 幾次；`?level=22&lord=11&t=2` |
| 小孩叫（兩圈綠色的波） | `?level=22&lord=11&t=2`，在 console 設 `w = __sonar.world; G = w.level.lord.gem; G.cryT = w.t; G.cx = w.sub.x; G.cy = w.sub.y` 再 `w.step(1/60)` 二、三十次 |
| 千眼的媽媽趕走井主（炸開、圍著咬、項鍊斷掉、吸收） | `?level=22&lord=12&dark&noping`，不加 `pause`，看到炸開以後按 Enter 停住比，再繼續、再停 |
| 夢沒有醒（燒著的假地形、燒穿的那一刻、井裡輕輕的） | `?level=22&lord=7`（還在井裡）、`?level=22&lord=13`（馬上出井），夢闔上以後按 Enter 停住比 |
| 信標 | `?level=9&at=1215&t=2` |

**異文開砲**（`yiwen=4`；`?level=27` 往正上方打）：在 console 設 `w = __sonar.world; Y = w.level.yiwen; Y.lamp(true, w.t)`，`w.step(1/60)` 走三秒，再 `Y.lamp(false, w.t)`。要在同一次輸入裡做完，不然畫面會把燈放掉。蓄滿、噴到一半、噴完 0.3 秒、只剩粉塵都要比。

**打撈箱**（燈照到的岩石；`?level=2`，冰洞裡的 `?level=5`）：在 console 設 `w = __sonar.world; c = w.level.plan.caches.find((c) => c.nook); w.teleport(c.x, c.y - 32, 1)`，再 `w.step(1/60)` 幾次。燈亮、燈暗都要比。

**據點**（`?level=9`）：在 console 設 `w = __sonar.world; g = w.level.plan.goal; w.teleport(g.x, g.y, w.level.plan.home.dir)`，再 `w.step(1/60)` 幾次。門開到一半、開好、關上蓋住船都要比。
