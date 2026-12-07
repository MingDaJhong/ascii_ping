# ASCII 聲納

潛水艇聲納的原型（之後做成 ASCII 潛水艇遊戲）。說明、操作、畫質、結構、效能都在 [README.md](README.md)。

## 指令

- 套件管理用 **pnpm**（不要用 npm，不要產生 `package-lock.json`）
- `pnpm dev`／`pnpm test`／`pnpm build`（含 `tsc --noEmit`）／`pnpm typecheck`
- `pnpm frame [秒] [寬] [高]`：在終端機印一格（`SHOW=mat` 印材質、`SHOW=obj` 印海水／岩石／潛水艇）
- `pnpm bench [寬] [高] [格數]`：量每一格要畫多久（`T=` 先跑幾秒、`DENS=` 密度）。改了 `render.ts`、`sub.ts`、`terrain.ts`、挑字之前、之後各跑一次（`T=21.6` 波前在畫面上，最重）

## 規則

- 註解、畫面上的文字都用白話的繁體中文，寫「為什麼這樣做」
- `src/core/` 不能碰 DOM（測試在 Node 跑）；`performance` 例外
- 畫面上的東西一律先畫進 Field（每個取樣點的亮度 `sv`、材質 `sm`（`MAT`）、是什麼東西 `so`（`OBJ`）），不要直接把字寫到格子上：這樣五種畫質、四種密度才會自動跟著變（使用者要求切換畫質要影響所有效果）。細節照取樣點大小（`mps`）決定要不要畫、畫多粗。新的東西要上色就加一種 `MAT`，在 `platform/screen.ts` 的 `PALETTE` 加顏色
- 精緻模式預設在 GPU 上算（`platform/gpu/`）：改 `core/render.ts`、`field.ts`、`hifi.ts`、`sub.ts`、`level/env.ts` 會動的部分的公式，要一起改 `platform/gpu/glsl.ts`，改完 `?debug` 按 K 跟 CPU 版比（平常 99% 以上一樣；關卡的熱泉、火山、冰層、濁水也要比：`?level=1&at=600&t=1.4&pause&debug`、`?level=1&at=2404&t=4.7&pause&debug`、`?level=1&at=1990&t=4&pause&debug`、`?level=1&at=1080&t=6&pause&debug`；關卡的藍圖改了位置會跑掉，用 `planLevel(1)` 重找）
- 關卡（`core/level/`）：照路線走一定過得去是靠「最後挖出核心」（`cave.ts`），新的地形特徵、危險不能放在核心裡面；改了 `plan.ts`、`cave.ts`、`world.ts` 的碰撞、`sub.ts` 的 `HITBOX` 要跑 `tests/level.test.ts`（從起點開到終點）。`cave.ts` 的密度在相鄰兩欄之間不能跳（某個東西在某一欄突然算進來、算出去），不然距離場會算出一道看不見的薄牆（測試「沒有看不見的牆」會抓到）；細的紋路只加在岩壁表面附近（加在水中間會讓斜率變大、距離估太近）。危險要不規則（雜湊決定每一格噴不噴、多久、多強），但每次噴完一定要有安靜的空檔（`QUIET_V`、`QUIET_C`）
- 每一格的流程（`frame()`、`render()`、挑字、小聲納螢幕、`GpuRenderer.render()`）不要配置記憶體：陣列先配好重複用
- 地形、海雪、魚都是決定性的（雜湊、雜訊，不用 `Math.random`）：同一個種子每次都一樣，測試和 `pnpm frame` 才能重現
- 儀表的文字用 `setText`（沒變就不動 DOM）
- 改完要看實際的畫面（瀏覽器 `?t=20&debug`，或 `pnpm frame`）：至少原本、點字兩種畫質，密度 1× 和 2.5×，也看一下 `?debug` 的毫秒數
