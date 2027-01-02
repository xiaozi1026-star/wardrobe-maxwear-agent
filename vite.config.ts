import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'MaxWear 衣橱枢纽',
        short_name: 'MaxWear',
        description: '中国本土 AI 购前边际复用率求解器与 彩铅天气试衣台',
        theme_color: '#F8F6F2',
        background_color: '#F8F6F2',
        display: 'standalone',
        orientation: 'portrait',
        lang: 'zh-CN',
        start_url: '/',
        icons: [
          {
            src: 'favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        cacheId: 'maxwear-v101',
        importScripts: ['/upgrade-v100.js'],
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,svg,png,webp,json,webmanifest}'],
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:7860',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/')
          if (
            normalized.includes('/src/engine/learnedWeights.ts') ||
            normalized.includes('/src/engine/chineseAestheticWeights.ts')
          ) {
            return 'engine-weights'
          }
          if (
            normalized.includes('/src/engine/climateAnchors.ts') ||
            normalized.includes('/src/engine/chinaCitiesCatalog.ts')
          ) {
            return 'climate-data'
          }
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react'
          }
          if (normalized.includes('/node_modules/')) {
            return 'vendor-libs'
          }
          return undefined
        },
      },
    },
  },
})
