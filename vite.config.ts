import { defineConfig } from 'vitest/config'
import { squeezeShaders } from './scripts/shader-min.ts'

export default defineConfig({
  // 用相對路徑：放在 https://<帳號>.github.io/<任何 repo 名稱>/ 底下都能用，不用另外設定 repo 名稱
  base: './',
  plugins: [
    {
      // 著色器裡的註解、縮排不用送給玩家（開發的時候不動）
      name: 'squeeze-shaders',
      apply: 'build',
      enforce: 'pre',
      transform: { filter: { id: /\/platform\/(gpu\/glsl|webgl)\.ts$/ }, handler: (src: string) => ({ code: squeezeShaders(src), map: null }) },
    },
  ],
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 20_000,
  },
})
