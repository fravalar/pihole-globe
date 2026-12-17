import type { PreloadApi } from '@shared/types'

export {}

declare global {
  interface Window {
    /** Solo existe dentro de Electron (lo inyecta el preload); en el navegador (dev:web) es undefined. */
    api?: PreloadApi
  }
}
