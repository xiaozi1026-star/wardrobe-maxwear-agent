import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/kernel.test.mjs', 'node_modules/**', 'dist/**'],
  },
})
