# ASCII 聲納

潛水艇聲納的原型（之後做成 ASCII 潛水艇遊戲）。說明、操作、畫質、結構、效能都在 [README.md](README.md)。

## 指令

- 套件管理用 **pnpm**（不要用 npm，不要產生 `package-lock.json`）
- `pnpm dev`／`pnpm test`／`pnpm build`（含 `tsc --noEmit`）／`pnpm typecheck`
- `pnpm frame [秒] [寬] [高]`：在終端機印一格（`SHOW=mat` 印材質、`SHOW=obj` 印海水／岩石／潛水艇、`YAW=60` 潛水艇轉到某個偏航角、`FAULT=flip,tangle,breach,ice=0.6` 關卡讓它故障、`NOORE=1` 拿掉礦脈區跟有礦石的比回波）
- `pnpm bench [寬] [高] [格數]`：量每一格要畫多久（`T=` 先跑幾秒、`DENS=` 密度、`YAW=` 轉身的時候、`FAULT=` 故障的時候）。改了 `render.ts`、`sub.ts`、`terrain.ts`、挑字之前、之後各跑一次（`T=21.6` 波前在畫面上，最重）

## 規則

- 註解、畫面上的文字都用白話的繁體中文，寫「為什麼這樣做」
- `src/core/` 不能碰 DOM（測試在 Node 跑）；`performance` 例外
- 畫面上的東西一律先畫進 Field（每個取樣點的亮度 `sv`、材質 `sm`（`MAT`）、是什麼東西 `so`（`OBJ`）），不要直接把字寫到格子上：這樣五種畫質、四種密度才會自動跟著變（使用者要求切換畫質要影響所有效果）。細節照取樣點大小（`mps`）決定要不要畫、畫多粗。新的東西要上色就加一種 `MAT`，在 `platform/screen.ts` 的 `PALETTE` 加顏色
- 精緻模式預設在 GPU 上算（`platform/gpu/`）：改 `core/render.ts`、`field.ts`、`hifi.ts`、`sub.ts`、`level/env.ts` 會動的部分的公式，要一起改 `platform/gpu/glsl.ts`，改完 `?debug` 按 K 跟 CPU 版比（平常 99% 以上一樣；潛水艇轉身的樣子用 `?yaw=40&pause&debug`、`?yaw=-90&pause&debug` 比；故障（翻覆、冰殼、纏住）用 `?level=1&at=60&t=0.5&pause&debug&fault=flip,tangle,ice=0.7&sev=3` 比，破洞用 `fault=breach`（翻過去的時候 `fault=flip,breach`、`?level=1&at=1036&t=4.8&pause&debug&fault=flip,breach&sev=3`），翹到一半在 console 設 `__sonar.world.faults.flipE = 0.5` 再 `__sonar.compare()`，翹起來（沒被岩壁擋住）用 `?level=1&at=2511&t=1&pause&debug&fault=flip,tangle&sev=2`；關卡的熱泉、火山群、超級火山、冰層、濁水也要比：`?level=1&at=1608&t=24.3&pause&debug`、`?level=1&at=3315&t=3.9&pause&debug`、`?level=1&at=2511&t=20.8&pause&debug`（連鎖爆發）、`?level=1&at=1036&t=4.8&pause&debug`（超級火山）、`?level=1&at=216&t=4&pause&debug`、`?level=1&at=619&t=6&pause&debug`；礦脈區（礦石的顏色、反光）用 `?level=9&at=2700&t=3&pause&debug`，回波消散得快用 `?level=9&at=2660&t=2.2&pause&debug&dark`（左邊礦脈的岩壁已經暗了、右邊的還亮著）；關卡的藍圖改了位置會跑掉，用 `planLevel(1)` 重找）
- 關卡（`core/level/`）：照路線走一定過得去是靠「最後挖出核心」（`cave.ts`），新的地形特徵、危險不能放在核心裡面；改了 `plan.ts`、`cave.ts`、`world.ts` 的碰撞、`sub.ts` 的 `HITBOX` 要跑 `tests/level.test.ts`（從起點開到終點）。`cave.ts` 的密度在相鄰兩欄之間不能跳（某個東西在某一欄突然算進來、算出去），不然距離場會算出一道看不見的薄牆（測試「沒有看不見的牆」會抓到）；細的紋路只加在岩壁表面附近（加在水中間會讓斜率變大、距離估太近）。危險要不規則（雜湊決定每一格噴不噴、多久、多強），但每次噴完一定要有安靜的空檔（`QUIET_V`、火山 `quietOf`；同一群的火山共用時鐘、整群一起安靜 `Volcano.quiet`）。火山的危險等級要遠高於地熱：只有火山會讓船過熱停機（熱泉的加熱有上限 `VENT_BURN`）、只有火山的撞擊會造成故障。新的危險組合加在 `plan.ts` 的 `combos`（最後才加，前面的地形不會變），海流不要蓋到豎井、轉角
- 故障（`core/fault.ts`）：每一種都要修得好（不能卡死在故障裡，破洞進水斷電、沉到底了也要補得好）、只用原本的鍵（方向鍵、空白鍵）、同時最多 `MAX_ACTIVE` 種、修好隔 `REARM` 秒才會再來；嚴重程度照雜湊（`impactFault`、`breachSev`），大部分輕微、偶爾很慘。船殼的損傷（`World.dent`：撞岩壁、被火山打到；熱泉不會）不會自己消退，只有補好破洞會降回 `PATCH_LEFT`。翻覆、被噴斜是畫面上的俯仰（不轉體），碰撞一律照平的（`World.hitPose()`），畫面上的角度被岩壁擋住（`World.tiltFit`，要一路轉得過去）。改了故障要跑 `tests/fault.test.ts` 和 `tests/level.test.ts`（RouteBot 也要會修）
- 每一格的流程（`frame()`、`render()`、挑字、小聲納螢幕、`GpuRenderer.render()`）不要配置記憶體：陣列先配好重複用
- 地形、海雪、魚都是決定性的（雜湊、雜訊，不用 `Math.random`）：同一個種子每次都一樣，測試和 `pnpm frame` 才能重現
- 儀表的文字用 `setText`（沒變就不動 DOM）
- 改完要看實際的畫面（瀏覽器 `?t=20&debug`，或 `pnpm frame`）：至少原本、點字兩種畫質，密度 1× 和 2.5×，也看一下 `?debug` 的毫秒數
