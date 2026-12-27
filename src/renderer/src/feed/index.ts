import type { FeedSource, PreloadApi } from '@shared/types'
import { MockFeed } from './MockFeed'
import { IpcFeed } from './ipcFeed'
import { createWebBridge, readDemo } from './webBridge'

/** Todo lo que la interfaz necesita del exterior: la API del preload y el origen de eventos. */
export interface Bridge {
  api: PreloadApi
  source: FeedSource
}

const windowApi = (): PreloadApi | undefined => window.api

/**
 * Electron: IpcFeed sobre `window.api` (datos reales del Pi-hole configurado).
 * Navegador (dev:web): MockFeed con puente de demostración. El demo solo existe si el build lo declara
 * (`__PIHOLE_DEMO__`, true únicamente en vite.web.config.ts): en el build de Electron vale false, el MockFeed ni
 * entra en el bundle y, si faltara el preload, se falla con un error visible en vez de enseñar datos inventados.
 */
export function createBridge(): Bridge {
  const real = windowApi()
  if (real?.startFeed) return { api: real, source: new IpcFeed(real) }
  if (typeof __PIHOLE_DEMO__ !== 'undefined' && __PIHOLE_DEMO__)
    return createWebBridge(new MockFeed(), readDemo(location.search))
  throw new Error('window.api no está disponible: el preload no se cargó')
}
