import { DEFAULT_SETTINGS } from '@shared/types'
import type { AppSettings, ClientStat, ConnectionState, FeedEvent, FeedSource, PreloadApi, Summary, TopDomain } from '@shared/types'

/**
 * Puente para `dev:web` (renderer en navegador, sin Electron): ajustes en localStorage, contraseña ficticia y
 * un FeedSource de demostración. `?demo=` fuerza un estado para revisarlo en capturas:
 *   empty (sin tráfico) | loading (nunca conecta) | error (inalcanzable) | auth (contraseña inválida) | geooff | grave (parte del tráfico sale como malware crítico)
 */
export type DemoMode = 'empty' | 'loading' | 'error' | 'auth' | 'geooff' | 'grave' | null

const KEY = 'pg.settings'
const ZERO: Summary = { total: 0, blocked: 0, percentBlocked: 0, uniqueDomains: 0, activeClients: 0, cached: 0, qps: 0 }

export function readDemo(search: string): DemoMode {
  const d = new URLSearchParams(search).get('demo')
  return d === 'empty' || d === 'loading' || d === 'error' || d === 'auth' || d === 'geooff' || d === 'grave' ? d : null
}

export function createWebBridge(mock: FeedSource, demo: DemoMode): { api: PreloadApi; source: FeedSource } {
  let settings: AppSettings = { ...DEFAULT_SETTINGS }
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) settings = { ...settings, ...(JSON.parse(raw) as Partial<AppSettings>) }
  } catch { /* localStorage no disponible: ajustes por defecto */ }
  if (demo === 'geooff') settings.geoEnabled = false

  let hasPw = false
  const state = (): ConnectionState => (demo === 'error' ? 'unreachable' : demo === 'auth' ? 'auth-failed' : demo === 'loading' ? 'connecting' : 'ok')
  const listeners = new Set<(s: ConnectionState) => void>()
  const never = <T>() => new Promise<T>(() => {})

  const source: FeedSource = demo === 'empty' || demo === 'error' || demo === 'auth' || demo === 'loading'
    ? {
        start: () => () => {},
        summary: () => (demo === 'empty' ? Promise.resolve({ ...ZERO }) : demo === 'loading' ? never<Summary>() : Promise.reject(new Error('demo'))),
        topBlocked: () => (demo === 'empty' ? Promise.resolve([]) : demo === 'loading' ? never<TopDomain[]>() : Promise.reject(new Error('demo'))),
        topAllowed: () => (demo === 'empty' ? Promise.resolve([]) : demo === 'loading' ? never<TopDomain[]>() : Promise.reject(new Error('demo'))),
        clients: () => (demo === 'empty' ? Promise.resolve([]) : demo === 'loading' ? never<ClientStat[]>() : Promise.reject(new Error('demo'))),
      }
    : demo === 'grave'
      ? { ...mock, start: (cb) => mock.start((e) => cb(Math.random() < 0.3 ? { ...e, category: 'malware', sev: 4 } : e)), summary: () => mock.summary(), topBlocked: (n) => mock.topBlocked(n), topAllowed: (n) => mock.topAllowed(n), clients: (n) => mock.clients(n) }
      : mock

  const api: PreloadApi = {
    getSettings: async () => ({ ...settings }),
    setSettings: async (patch) => {
      settings = { ...settings, ...patch }
      try { localStorage.setItem(KEY, JSON.stringify(settings)) } catch { /* sin persistencia */ }
      return { ...settings }
    },
    setPassword: async (pw) => { hasPw = pw.length > 0 },
    hasPassword: async () => hasPw,
    testConnection: () => new Promise((res) => setTimeout(() => res(state() === 'connecting' ? 'ok' : state()), 600)),
    onConnectionState: (cb) => {
      listeners.add(cb)
      const t = setTimeout(() => cb(state()), demo === 'loading' ? 1e9 : 500)
      return () => { clearTimeout(t); listeners.delete(cb) }
    },
    onFeedEvent: (_cb: (e: FeedEvent) => void) => () => {},
    startFeed: async () => {},
    stopFeed: async () => {},
    summary: () => source.summary(),
    topBlocked: (n) => source.topBlocked(n),
    topAllowed: (n) => source.topAllowed(n),
    clients: (n) => source.clients(n),
  }
  return { api, source }
}
