import { defineConfig } from 'vitest/config'

export default defineConfig({
  // 用相對路徑：放在 https://<帳號>.github.io/<任何 repo 名稱>/ 底下都能用，不用另外設定 repo 名稱
  base: './',
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 20_000,
  },
})
