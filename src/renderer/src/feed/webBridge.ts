import { DEFAULT_SETTINGS, MAX_PROFILES } from '@shared/types'
import type {
  AppSettings,
  CertInfo,
  ClientStat,
  ConnectionState,
  DiscoveredPihole,
  FeedEvent,
  FeedSource,
  PiholeProfile,
  PreloadApi,
  Summary,
  TestResult,
  TopDomain,
} from '@shared/types'

/**
 * Puente para `dev:web` (renderer en navegador, sin Electron): ajustes y perfiles en localStorage, contraseñas
 * ficticias (solo en memoria) y un FeedSource de demostración. `?demo=` fuerza un estado para revisarlo en capturas:
 *   empty (sin tráfico y sin Pi-holes en la red) | loading (nunca conecta) | error (inalcanzable) | auth (contraseña inválida)
 *   | geooff | grave (parte del tráfico sale como malware crítico)
 *   | cert (certificado autofirmado sin fijar) | certchanged (la huella fijada ya no coincide)
 */
export type DemoMode =
  | 'empty'
  | 'loading'
  | 'error'
  | 'auth'
  | 'geooff'
  | 'grave'
  | 'cert'
  | 'certchanged'
  | null

const KEY = 'pg.settings'
const ZERO: Summary = {
  total: 0,
  blocked: 0,
  percentBlocked: 0,
  uniqueDomains: 0,
  activeClients: 0,
  cached: 0,
  qps: 0,
}
const DEMOS: readonly string[] = [
  'empty',
  'loading',
  'error',
  'auth',
  'geooff',
  'grave',
  'cert',
  'certchanged',
]

/** Certificado "presentado" por el Pi-hole de demostración. */
const DEMO_CERT: CertInfo = {
  fingerprint: '3f9a1c07be52d84e6a10c7d93b5e28f4a6d1c0b97e3a54f28d6b01c9e7a3524d',
  subject: 'CN=pi.hole, O=Pi-hole',
  validTo: '2031-03-14T09:30:00.000Z',
}
const OLD_FINGERPRINT = '9c1e44d07a8b3f6251e0d4a7c93b8f12056ad4e7b1c89f03a2d65e7184b0cf3a'

/**
 * Solo dev:web: los valores de fábrica (DEFAULT_SETTINGS) no traen Pi-hole ni casa, y esta demo sí necesita
 * un perfil "conectable" y una casa para dibujar los arcos. En Electron nada de esto existe (createBridge).
 */
const DEMO_URL = 'http://192.168.1.2'
const DEMO_HOME = { lat: 40.42, lon: -3.7, label: 'ES' }

/** Pi-holes "encontrados" en la red en la demo. */
const DEMO_FOUND: DiscoveredPihole[] = [
  { url: 'http://192.168.1.2:8082', version: 'v6', tls: null },
  { url: 'https://192.168.1.50', version: 'v6', tls: 'untrusted' },
  { url: 'http://192.168.1.72', version: 'v5', tls: null },
]

export function readDemo(search: string): DemoMode {
  const d = new URLSearchParams(search).get('demo')
  return d !== null && DEMOS.includes(d) ? (d as DemoMode) : null
}

const uuid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
        Math.floor(Math.random() * 16).toString(16),
      )

const cloneSettings = (s: AppSettings): AppSettings => ({
  ...s,
  home: { ...s.home },
  profiles: s.profiles.map((p) => ({ ...p })),
})

/** Lee los ajustes de localStorage tolerando datos viejos o manipulados (solo claves conocidas). */
function loadSettings(): AppSettings {
  const base = cloneSettings(DEFAULT_SETTINGS)
  base.home = { ...DEMO_HOME }
  base.profiles.forEach((p) => {
    if (p.url === '') p.url = DEMO_URL
  })
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<AppSettings> | null
    if (!raw || typeof raw !== 'object') return base
    if (typeof raw.geoEnabled === 'boolean') base.geoEnabled = raw.geoEnabled
    if (typeof raw.pollMs === 'number') base.pollMs = raw.pollMs
    if (raw.lang === 'es' || raw.lang === 'en') base.lang = raw.lang
    if (raw.home && typeof raw.home.lat === 'number' && typeof raw.home.lon === 'number')
      base.home = { ...raw.home }
    if (
      Array.isArray(raw.profiles) &&
      raw.profiles.length > 0 &&
      raw.profiles.every(
        (p) =>
          p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.url === 'string',
      )
    ) {
      base.profiles = raw.profiles.slice(0, MAX_PROFILES).map((p) => ({
        id: p.id,
        name: p.name,
        url: p.url || DEMO_URL,
        apiVersion: p.apiVersion ?? 'auto',
        tlsFingerprint: p.tlsFingerprint ?? null,
      }))
    }
    base.activeProfileId = base.profiles.some((p) => p.id === raw.activeProfileId)
      ? (raw.activeProfileId as string)
      : base.profiles[0]!.id
  } catch {
    /* localStorage no disponible o corrupto: ajustes por defecto */
  }
  return base
}

function cleanName(v: unknown): string {
  const n = typeof v === 'string' ? v.trim() : ''
  if (n.length < 1 || n.length > 40) throw new Error('Nombre no válido')
  return n
}

function cleanUrl(v: unknown): string {
  const u = new URL(String(v).trim())
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('URL no válida')
  return u.origin
}

export function createWebBridge(
  mock: FeedSource,
  demo: DemoMode,
): { api: PreloadApi; source: FeedSource } {
  let settings = loadSettings()
  if (demo === 'geooff') settings.geoEnabled = false
  // En los modos de certificado, el perfil activo apunta a un Pi-hole con HTTPS autofirmado.
  if (demo === 'cert' || demo === 'certchanged') {
    const p = settings.profiles.find((q) => q.id === settings.activeProfileId)!
    p.url = 'https://192.168.1.50'
    p.tlsFingerprint = demo === 'certchanged' ? OLD_FINGERPRINT : null
  }
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings))
    } catch {
      /* sin persistencia */
    }
  }
  const active = (): PiholeProfile =>
    settings.profiles.find((p) => p.id === settings.activeProfileId)!
  const profile = (id: string | undefined): PiholeProfile => {
    const p = settings.profiles.find((q) => q.id === (id ?? settings.activeProfileId))
    if (!p) throw new Error('El perfil no existe')
    return p
  }

  const passwords = new Set<string>()
  /** estado de conexión de un perfil según la demo */
  const stateOf = (p: PiholeProfile): ConnectionState => {
    if (demo === 'error') return 'unreachable'
    if (demo === 'auth') return 'auth-failed'
    if (demo === 'loading') return 'connecting'
    if ((demo === 'cert' || demo === 'certchanged') && p.tlsFingerprint !== DEMO_CERT.fingerprint)
      return 'cert-untrusted'
    return 'ok'
  }
  const listeners = new Set<(s: ConnectionState) => void>()
  const never = <T>() => new Promise<T>(() => {})
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const later = (ms: number, fn: () => void) => {
    const t = setTimeout(() => {
      timers.delete(t)
      fn()
    }, ms)
    timers.add(t)
  }
  const notify = (s: ConnectionState) => listeners.forEach((cb) => cb(s))
  /** al cambiar la configuración del perfil activo, la demo "reconecta" */
  const reconnect = () => {
    notify('connecting')
    later(500, () => notify(stateOf(active())))
  }

  // En los modos de certificado, el feed funciona solo cuando el perfil activo ya tiene fijada la huella buena.
  const gated = <T>(fn: () => Promise<T>): Promise<T> =>
    stateOf(active()) === 'ok' ? fn() : Promise.reject(new Error('demo'))
  const source: FeedSource =
    demo === 'cert' || demo === 'certchanged'
      ? {
          start: (cb) =>
            mock.start((e) => {
              if (stateOf(active()) === 'ok') cb(e)
            }),
          summary: () => gated(() => mock.summary()),
          topBlocked: (n) => gated(() => mock.topBlocked(n)),
          topAllowed: (n) => gated(() => mock.topAllowed(n)),
          clients: (n) => gated(() => mock.clients(n)),
        }
      : demo === 'empty' || demo === 'error' || demo === 'auth' || demo === 'loading'
        ? {
            start: () => () => {},
            summary: () =>
              demo === 'empty'
                ? Promise.resolve({ ...ZERO })
                : demo === 'loading'
                  ? never<Summary>()
                  : Promise.reject(new Error('demo')),
            topBlocked: () =>
              demo === 'empty'
                ? Promise.resolve([])
                : demo === 'loading'
                  ? never<TopDomain[]>()
                  : Promise.reject(new Error('demo')),
            topAllowed: () =>
              demo === 'empty'
                ? Promise.resolve([])
                : demo === 'loading'
                  ? never<TopDomain[]>()
                  : Promise.reject(new Error('demo')),
            clients: () =>
              demo === 'empty'
                ? Promise.resolve([])
                : demo === 'loading'
                  ? never<ClientStat[]>()
                  : Promise.reject(new Error('demo')),
          }
        : demo === 'grave'
          ? {
              ...mock,
              start: (cb) =>
                mock.start((e) =>
                  cb(Math.random() < 0.3 ? { ...e, category: 'malware', sev: 4 } : e),
                ),
              summary: () => mock.summary(),
              topBlocked: (n) => mock.topBlocked(n),
              topAllowed: (n) => mock.topAllowed(n),
              clients: (n) => mock.clients(n),
            }
          : mock

  let finishDiscover: ((r: DiscoveredPihole[]) => void) | null = null

  const api: PreloadApi = {
    getSettings: async () => cloneSettings(settings),
    setSettings: async (patch) => {
      // Igual que en main: los perfiles no se tocan por aquí.
      const { profiles: _p, activeProfileId: _a, ...rest } = patch
      settings = { ...settings, ...rest }
      save()
      return cloneSettings(settings)
    },
    setPassword: async (pw, profileId) => {
      if (pw.length > 0) passwords.add(profile(profileId).id)
    },
    hasPassword: async (profileId) => passwords.has(profile(profileId).id),
    testProfile: (profileId) =>
      new Promise<TestResult>((res, rej) =>
        later(600, () => {
          try {
            const p = profile(profileId)
            const state = stateOf(p)
            const talked = state === 'ok' || state === 'connecting' || state === 'auth-failed'
            const version = talked ? (p.apiVersion === 'auto' ? 'v6' : p.apiVersion) : null
            // Al probar en la demo, un "connecting" eterno se resuelve como correcto.
            res({
              state: state === 'connecting' ? 'ok' : state,
              version,
              cert: state === 'cert-untrusted' ? { ...DEMO_CERT } : null,
            })
            if (p.id === settings.activeProfileId) notify(state === 'connecting' ? 'ok' : state)
          } catch (e) {
            rej(e)
          }
        }),
      ),
    saveProfile: async (input) => {
      const name = cleanName(input.name)
      const url = cleanUrl(input.url)
      const apiVersion =
        input.apiVersion === 'v5' || input.apiVersion === 'v6' ? input.apiVersion : 'auto'
      if (input.id === undefined) {
        if (settings.profiles.length >= MAX_PROFILES)
          throw new Error(`Máximo ${MAX_PROFILES} perfiles`)
        settings.profiles.push({ id: uuid(), name, url, apiVersion, tlsFingerprint: null })
      } else {
        const old = profile(input.id)
        const changed = old.url !== url || old.apiVersion !== apiVersion
        Object.assign(old, {
          name,
          url,
          apiVersion,
          tlsFingerprint: old.url === url ? old.tlsFingerprint : null,
        })
        if (changed && old.id === settings.activeProfileId) reconnect()
      }
      save()
      return cloneSettings(settings)
    },
    removeProfile: async (id) => {
      const p = profile(id)
      if (settings.profiles.length <= 1) throw new Error('No se puede borrar el último perfil')
      settings.profiles = settings.profiles.filter((q) => q !== p)
      passwords.delete(p.id)
      if (settings.activeProfileId === p.id) {
        settings.activeProfileId = settings.profiles[0]!.id
        reconnect()
      }
      save()
      return cloneSettings(settings)
    },
    selectProfile: async (id) => {
      const p = profile(id)
      if (settings.activeProfileId !== p.id) {
        settings.activeProfileId = p.id
        reconnect()
      }
      save()
      return cloneSettings(settings)
    },
    trustCert: async (profileId, fingerprint) => {
      const p = profile(profileId)
      // Como main: solo se acepta la huella que el "servidor" presenta ahora.
      if (fingerprint.toLowerCase() !== DEMO_CERT.fingerprint)
        throw new Error('El certificado del servidor ha cambiado')
      p.tlsFingerprint = DEMO_CERT.fingerprint
      save()
      if (p.id === settings.activeProfileId) reconnect()
      return cloneSettings(settings)
    },
    discover: () =>
      new Promise<DiscoveredPihole[]>((res) => {
        finishDiscover = res
        later(1800, () => {
          finishDiscover = null
          res(demo === 'empty' ? [] : DEMO_FOUND.map((d) => ({ ...d })))
        })
      }),
    cancelDiscover: async () => {
      finishDiscover?.([])
      finishDiscover = null
    },
    onConnectionState: (cb) => {
      listeners.add(cb)
      const t = setTimeout(() => cb(stateOf(active())), demo === 'loading' ? 1e9 : 500)
      return () => {
        clearTimeout(t)
        listeners.delete(cb)
      }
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
