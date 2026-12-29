import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: './',
  // The CSP allows no inline scripts, so nothing may be inlined; WebView2 is always a current Chrome.
  build: { target: 'chrome120', modulePreload: { polyfill: false }, assetsInlineLimit: 0, reportCompressedSize: true },
  test: { environment: 'jsdom', include: ['test/**/*.test.ts'] },
})
