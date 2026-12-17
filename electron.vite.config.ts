import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'electron-vite'

const shared = resolve(__dirname, 'src/shared')

export default defineConfig({
  main: { resolve: { alias: { '@shared': shared } } },
  preload: {
    resolve: { alias: { '@shared': shared } },
    // El preload con sandbox:true debe ser CommonJS (con "type":"module" electron-vite emitiría index.mjs).
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].js' } } },
  },
  renderer: {
    resolve: { alias: { '@shared': shared, '@': resolve(__dirname, 'src/renderer/src') } },
    plugins: [vue(), tailwindcss()],
  },
})
