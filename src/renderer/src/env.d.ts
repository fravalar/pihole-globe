import type { PreloadApi } from '@shared/types'

export {}

declare global {
  /** true solo en el build web de demostración (vite.web.config.ts); en Electron false/indefinido. */
  const __PIHOLE_DEMO__: boolean | undefined

  interface Window {
    /** Solo existe dentro de Electron (lo inyecta el preload); en el navegador (dev:web) es undefined. */
    api?: PreloadApi
  }
}
