import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'
export default defineConfig({
  test: { environment: 'jsdom', setupFiles: ['./src/__tests__/setup.ts'] },
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src') } },
})
