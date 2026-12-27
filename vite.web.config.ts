import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

/** Solo renderer, en navegador (sin Electron): para desarrollar y capturar la UI en headless con MockFeed. */
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@': resolve(__dirname, 'src/renderer/src'),
    },
  },
  // Solo este build incluye el modo demo (MockFeed + puente web); ver renderer/src/feed/index.ts.
  define: { __PIHOLE_DEMO__: 'true' },
  plugins: [vue(), tailwindcss()],
  server: { port: 5199, strictPort: true, host: '127.0.0.1' },
})
