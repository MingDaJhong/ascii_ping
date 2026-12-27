# ASCII 聲納

潛水艇聲納的原型（之後做成 ASCII 潛水艇遊戲）。說明、操作、畫質、結構、效能都在 [README.md](README.md)。

## 指令

- 套件管理用 **pnpm**（不要用 npm，不要產生 `package-lock.json`）
- `pnpm dev`／`pnpm test`／`pnpm build`（含 `tsc --noEmit`）／`pnpm typecheck`
- `pnpm frame [秒] [寬] [高]`：在終端機印一格（`SHOW=mat` 印材質、`SHOW=obj` 印海水／岩石／潛水艇、`YAW=60` 潛水艇轉到某個偏航角、`FAULT=tangle,breach,ice=0.6` 關卡讓它故障、`NOORE=1` 拿掉礦脈區跟有礦石的比回波）
- `pnpm manual [pics|clips] [名字…]`：重拍說明頁的圖、修船影片（開無頭 Chrome，全部一分多鐘）。改了修法、提示、危險，說明頁的字（`ui/manual.ts`）要一起改，圖、影片重拍
- `pnpm bench [寬] [高] [格數]`：量每一格要畫多久（`T=` 先跑幾秒、`DENS=` 密度、`YAW=` 轉身的時候、`FAULT=` 故障的時候）。改 `render.ts`、`sub.ts`、`terrain.ts`、挑字之前先跑一次當基準，提交前（見「改東西的流程」第 2 段）再跑一次比（`T=21.6` 波前在畫面上，最重）

## 規則

- 註解、畫面上的文字都用白話的繁體中文，寫「為什麼這樣做」
- 設定是**外星球的深海**：不放地球的生物（使用者決定的：水母、漂流網都拿掉了）。類似的生物以後做怪物系統再一起加。不要再加太容易碰到、一直要停下來修的東西（漂流網、水母、翻覆都是這樣被拿掉的）
- `src/core/` 不能碰 DOM（測試在 Node 跑）；`performance` 例外
- 畫面上的東西一律先畫進 Field（每個取樣點的亮度 `sv`、材質 `sm`（`MAT`）、是什麼東西 `so`（`OBJ`）），不要直接把字寫到格子上：這樣六種畫質、四種密度才會自動跟著變（使用者要求切換畫質要影響所有效果）。細節照取樣點大小（`mps`）決定要不要畫、畫多粗。新的東西要上色就加一種 `MAT`（`MAT_COUNT` 跟著加：WebGL 的顏色表 `u_pal` 照它開，開太小的話整個 WebGL 默默退回 Canvas 2D），在 `platform/screen.ts` 的 `PALETTE` 加顏色、`scripts/frame.ts` 的 `LETTERS` 加一個字母
- 精緻模式預設在 GPU 上算（`platform/gpu/`）：改 `core/render.ts`、`field.ts`、`hifi.ts`、`sub.ts`、`level/env.ts` 會動的部分、`level/smoke.ts`（黑煙）、`rock.ts`（火山彈）、`icewall.ts`（冰牆）、`ice.ts`（冰、結冰的岩石）的公式，要一起改 `platform/gpu/glsl.ts`，提交前 `?debug` 按 K 跟 CPU 版比（平常 99% 以上一樣；潛水艇轉身的樣子用 `?yaw=40&pause&debug`、`?yaw=-90&pause&debug` 比；故障（冰殼、纏住）用 `?level=1&at=60&t=0.5&pause&debug&fault=tangle,ice=0.7&sev=3` 比，破洞用 `fault=breach`；船身被噴斜用 `?level=1&at=2511&t=1&pause&debug`，在 console 設 `__sonar.world.tiltJ = 0.8` 再 `__sonar.compare()`（會被岩壁擋住，`__sonar.world.pose().flip` 是實際的角度）；關卡的熱泉、火山群、超級火山、冰層、濁水也要比：`?level=1&at=2250&t=4&pause&debug`（六個熱泉一起噴）、`?level=1&at=3315&t=3.9&pause&debug`、`?level=1&at=2511&t=20.8&pause&debug`（連鎖爆發）、`?level=1&at=1036&t=4.8&pause&debug`（超級火山）、`?level=9&at=1390&t=3&pause&debug`（濁水開燈反光）；冰洞用 `?level=1&at=216&t=4&pause&debug`、`?level=1&at=236&t=4&pause&debug`（冰牆）、`?level=1&at=398&t=3&pause&debug`（結冰的岩石）、`?level=25&at=1240&t=4&pause&debug`（超大的冰洞）；火山彈用 `?level=1&at=1036&t=6.6&pause&debug`、`?level=1&at=2511&t=22.4&pause&debug`；黑煙往旁邊散用 `?level=1&at=2440&t=3&pause&debug`；帶電的礦石用 `?level=1&at=619&t=6&pause&debug`，發光的路標用 `?level=1&at=1313&t=3&pause&debug&dark`；礦脈區（礦石的顏色、反光）用 `?level=9&at=2700&t=3&pause&debug`，回波消散得快用 `?level=9&at=2660&t=2.2&pause&debug&dark`（左邊礦脈的岩壁已經暗了、右邊的還亮著）；海中斷崖（聲納掃到邊界的偏藍回波）用 `?level=1&at=900&t=2&pause&debug`；關卡的藍圖改了位置會跑掉，用 `planLevel(1)` 重找）
- GPU 的上限（超過的話有些裝置編不過，整個默默退回 Canvas 2D）：一段 shader 的 uniform 224 個 vec4、貼圖 16 張（`tests/gpu.test.ts` 會數）；整頁的貼圖位置 32 個已經剛好用滿，要再加貼圖就跟別步共用；一步最多輸出 256 位元。`mat` 照種類查的表（`ICE_THRU`、`SMOKE_THRU`）開 64 格，`MAT` 最多 64 種。火山彈在 Field 裡是 `OBJ.BOMB`（煙只蓋住它一點點：危險要看得到）
- 關卡（`core/level/`）：照路線走一定過得去是靠「最後挖出核心」（`cave.ts`），新的地形特徵、危險不能放在核心裡面；改了 `plan.ts`、`cave.ts`、`world.ts` 的碰撞、`sub.ts` 的 `HITBOX`，提交前一定要跑 `tests/level/`（從起點開到終點；不能省，見「改東西的流程」）。`cave.ts` 的密度在相鄰兩欄之間不能跳（某個東西在某一欄突然算進來、算出去），不然距離場會算出一道看不見的薄牆（測試「沒有看不見的牆」會抓到）；細的紋路只加在岩壁表面附近（加在水中間會讓斜率變大、距離估太近）。危險要不規則（雜湊決定每一格噴不噴、多久、多強），但每次噴完一定要有安靜的空檔（`QUIET_V`、火山 `quietOf`；同一群的火山共用時鐘、整群一起安靜 `Volcano.quiet`）。火山的危險等級要遠高於地熱：只有火山噴發會讓船過熱停機（熱泉的加熱有上限 `VENT_BURN`；沒在噴的時候一直冒的煙有上限 `SMOKE_MAX`，要比 `RESTART` 低，不然停機以後泡在煙裡永遠開不起來）、只有火山的撞擊會造成故障。新的危險組合加在 `plan.ts` 的 `combos`（最後才加，前面的地形不會變），海流不要蓋到豎井、轉角。冰洞裡只留冷泉（`iceAlone`：前景的冰牆已經擋掉大半的視線，再疊別的太難），帶電的礦石不放在地熱的路段、火山和熱泉推得到的地方（`throwBoxes`）：都是使用者要求的，加新的危險也要守。冰和火山的熱不能重疊（使用者回報過：一邊冰封、一邊過熱）：`melt.ts` 算火山的熱沿著水路傳到哪裡（`Volcano.reach`），那裡的冰退掉（`plan.melts`）；新的、會讓船熱的東西要乘 `heatOpen`，不能只看直線多遠（會穿過岩石燙到隔壁的洞）。拿掉危險的時候把它用掉的亂數照樣用掉（`skipSnags`、`skipFloes`），後面的東西才不會全部換位置。長在岩石上的東西（尖石、大石頭、熱泉、冷泉）在 `plan.ts` 照預計的岩壁放就好，藍圖定案以後 `settle.ts` 會接到真的岩壁上、接不到的拿掉（使用者回報過：熱泉底下沒有岩石、石筍浮在水裡）；新的種類也要加進 `settle.ts`。超大洞窟裡浮著的大岩塊是故意的（`Blob.free`，使用者決定保留），不要接上去
- 故障（`core/fault.ts`）：每一種都要修得好（不能卡死在故障裡，破洞進水斷電、沉到底了也要補得好）、只用原本的鍵（方向鍵、空白鍵）、同時最多 `MAX_ACTIVE` 種、修好隔 `REARM` 秒才會再來；嚴重程度照雜湊（`impactFault`、`breachSev`），大部分輕微、偶爾很慘。船殼的損傷（`World.dent`：撞岩壁、被火山打到；熱泉不會）不會自己消退，只有補好破洞會降回 `PATCH_LEFT`。被噴斜是畫面上的俯仰（不轉體），碰撞一律照平的（`World.hitPose()`），畫面上的角度被岩壁擋住（`World.tiltFit`，要一路轉得過去；`tiltNear` 只能往平的退，往更斜的找會在窄豎井裡越扳越斜）。翻覆拿掉了（使用者覺得一直連按不好玩）：斜太多船自己緊急吹除扶正（`hydro.ts` 的 `blow`），不要再加要玩家反覆連按才扶得正的狀況。被大火山噴穿（`World.wreck`：超級火山的噴發柱正面噴到，或被火山噴到倒過來）直接最大的破洞、進水 100%、斷電，別的故障全部清掉，只剩修洞一件事；修好到水抽完以前火山打不壞船（不然沉在火山口上會一直重來）。改了故障，提交前要跑 `tests/fault.test.ts` 和 `tests/level/`（RouteBot 也要會修）
- 船身的俯仰照真的物理算（`core/hydro.ts`、`world.ts` 的 `tiltStep`）：使用者要「忠於現實物理的參數」，不要用調出來的係數、死區、硬擋（以前正中間被噴到也翹起來，就是調出來的力矩造成的）。質量、轉動慣量、浮心照船身形狀積分，緊急吹除的水櫃照真的比例，水流照每一段船身的阻力（`hullSpin`，平均的流速扣掉：整艘泡在一樣的水裡不轉），火山彈照真的動量；只有噴穿以後擺正（`WRECK_W`）不照真的，倒著看不懂要修哪裡；升降（上下推多少）還是遊戲的手感，不改成真的。改了 `hydro.ts`、`tiltStep`、`env.ts` 的 `Haz.wy`／`Haz.tq`，要跑 `tests/hydro.test.ts`、`tests/fault.test.ts`、`tests/level/`
- 每一格的流程（`frame()`、`render()`、挑字、小聲納螢幕、`GpuRenderer.render()`）不要配置記憶體：陣列先配好重複用；給 `eachSnow` 這類的 callback 也只做一次重複用
- CPU 版只跟高度有關的一列算一次（`env.ts` 的 `jetRow`、`envRow`，`smoke.ts` 的 `spreadRow`、`smokeRow`），只跟左右有關的一欄算一次（`envCols`、`render.ts` 的 `sdfCols`、`icewall.ts` 的 `wallCols`）。記著的是「上一次的 y」，`frameEnv` 每格清掉：同一格畫到一半不能改 `EnvFrame` 裡的熱泉、水域、火山
- 選單、說明頁開著的時候時間停住、畫面不重畫（`sonar-scene.ts` 的 `still()`）：加了新的、暫停時也能改到畫面的設定，要加進 `still()` 比的那幾項，不然改了看不到
- 回波記憶（`Chunk.echoT`、`echoA`）只有 CPU 版在畫的時候才配（`World.setEcho`），切過去的時候照最近的 ping 補算（`replayEcho`）；直接讀 `echoA` 要先想到它可能是空的
- 地形、海雪、魚都是決定性的（雜湊、雜訊，不用 `Math.random`）：同一個種子每次都一樣，測試和 `pnpm frame` 才能重現
- 儀表的文字用 `setText`（沒變就不動 DOM）
- 提交前要看實際的畫面（瀏覽器 `?t=20&debug`，或 `pnpm frame`）：至少原本、點字兩種畫質，密度 1× 和 2.5×，也看一下 `?debug` 的毫秒數（還在調的時候交給使用者看，見下面）

## 改東西的流程（兩段式：省時間、省 Token）

設計還在改的時候寫測試、截圖看畫面最浪費（同一組測試跟著設計改寫好幾次；一張截圖一千多個 Token），完整的 `pnpm test` 也要跑一分半左右（八核心全開）。所以分兩段：

1. **還在調的時候**（顏色、速度、機率、範圍、手感，使用者還會再改）：改完只跑 `pnpm typecheck`，加上跟這次改動有關、幾秒就跑完的測試（例如 `pnpm vitest run tests/sonar.test.ts`，或用 `-t` 挑幾個），確定沒壞就交給使用者在瀏覽器試，告訴使用者看哪個網址（例如 `?level=9&at=2700&t=3&pause&debug`）。這時候不寫新測試、不改測試檔（改了設計讓舊的測試不過的話，先跳過那幾個，最後一起改）、不跑完整的 `pnpm test`、不截圖看畫面（使用者說要我看才看）
2. **使用者說可以了、要提交之前**：一次做完：照定案的設計寫測試（中間試過又拿掉的做法不用留測試）、跑完整的 `pnpm test`（背景跑）和 `pnpm build`、該量的效能（`pnpm bench`）、該比的 GPU／CPU（`?debug` 按 K）、看畫面（上面那幾種畫質、密度）

不能省的：動到地形、路線、碰撞（`plan.ts`、`cave.ts`、`world.ts` 的碰撞、`sub.ts` 的 `HITBOX`）提交前一定要跑 `tests/level/`：某個種子突然過不去、哪裡多一道看不見的牆，使用者手動玩一兩關看不出來，這組測試一次查好幾個種子。使用者說某一關過不去、卡住的時候，馬上跑，不用等到第 2 段
