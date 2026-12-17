import type { FeedSource, PreloadApi } from '@shared/types'
import { MockFeed } from './MockFeed'
import { IpcFeed } from './ipcFeed'
import { createWebBridge, readDemo } from './webBridge'

/** Todo lo que la interfaz necesita del exterior: la API del preload y el origen de eventos. */
export interface Bridge { api: PreloadApi; source: FeedSource }

const windowApi = (): PreloadApi | undefined => window.api

/** Electron: IpcFeed sobre `window.api`. Navegador (dev:web): MockFeed con puente de demostración. */
export function createBridge(): Bridge {
  const real = windowApi()
  if (real?.startFeed) return { api: real, source: new IpcFeed(real) }
  return createWebBridge(new MockFeed(), readDemo(location.search))
}
