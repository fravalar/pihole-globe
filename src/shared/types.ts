/**
 * Contrato compartido entre main, preload y renderer.
 * Cambiarlo exige avisar a todas las ramas: es el punto de unión de los agentes.
 */

export type Outcome = 'blocked' | 'allowed' | 'cached'

export type CategoryId = 'ads' | 'tracking' | 'malware' | 'telemetry' | 'other'

/** Severidad 1 (baja) a 4 (crítica), igual que SEV del portfolio. */
export type Sev = 1 | 2 | 3 | 4

/** Consulta DNS ya normalizada desde la API v6 de Pi-hole. */
export interface DnsQuery {
  /** id de Pi-hole; crece con el tiempo */
  id: number
  /** ms desde epoch */
  time: number
  /** IP del cliente LAN */
  client: string
  /** hostname del cliente si Pi-hole lo conoce */
  clientName: string | null
  domain: string
  /** A, AAAA, HTTPS, PTR... */
  qtype: string
  /** estado crudo de Pi-hole (GRAVITY, FORWARDED, CACHE...) */
  status: string
  outcome: Outcome
  /** milisegundos de respuesta, si se conocen */
  replyMs: number | null
}

export interface GeoResult {
  /** ISO 3166-1 alfa-2; null si no se pudo ubicar */
  cc: string | null
  lat: number | null
  lon: number | null
  /** true cuando es CDN/anycast y la ubicación es aproximada */
  approx: boolean
}

/** Evento listo para pintar: consulta + categoría + geolocalización. */
export interface FeedEvent {
  query: DnsQuery
  category: CategoryId
  sev: Sev
  geo: GeoResult | null
}

export interface Summary {
  total: number
  blocked: number
  /** 0..100 */
  percentBlocked: number
  uniqueDomains: number
  activeClients: number
  cached: number
  /** consultas por segundo, media reciente */
  qps: number
}

export interface TopDomain { domain: string; count: number }

export interface ClientStat {
  ip: string
  name: string | null
  total: number
  blocked: number
}

/** Origen de datos que consume la interfaz: lo implementan MockFeed y PiholeFeed. */
export interface FeedSource {
  /** arranca; devuelve la función que lo detiene */
  start(onEvent: (e: FeedEvent) => void): () => void
  summary(): Promise<Summary>
  topBlocked(limit: number): Promise<TopDomain[]>
  topAllowed(limit: number): Promise<TopDomain[]>
  clients(limit: number): Promise<ClientStat[]>
}

export type ConnectionState = 'idle' | 'connecting' | 'ok' | 'auth-failed' | 'unreachable' | 'error'

export interface AppSettings {
  /** p. ej. http://192.168.1.33:8082 */
  piholeUrl: string
  /** lat/lon de tu casa: destino de los arcos */
  home: { lat: number; lon: number; label: string }
  geoEnabled: boolean
  /** ms entre sondeos */
  pollMs: number
  lang: 'es' | 'en'
}

export const DEFAULT_SETTINGS: AppSettings = {
  piholeUrl: 'http://192.168.1.33:8082',
  home: { lat: 39.47, lon: -0.38, label: 'ES' },
  geoEnabled: true,
  pollMs: 2000,
  lang: 'es',
}

/** Canales IPC. La contraseña nunca viaja del main al renderer. */
export const IPC = {
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  /** renderer → main: guarda contraseña (solo escritura) */
  passwordSet: 'auth:password-set',
  /** ¿hay contraseña guardada? */
  passwordHas: 'auth:password-has',
  connectionTest: 'pihole:test',
  connectionState: 'pihole:state',
  feedEvent: 'feed:event',
  summary: 'pihole:summary',
  topBlocked: 'pihole:top-blocked',
  topAllowed: 'pihole:top-allowed',
  clients: 'pihole:clients',
  feedStart: 'feed:start',
  feedStop: 'feed:stop',
} as const

/** API expuesta por el preload en `window.api`. */
export interface PreloadApi {
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  setPassword(password: string): Promise<void>
  hasPassword(): Promise<boolean>
  testConnection(): Promise<ConnectionState>
  onConnectionState(cb: (s: ConnectionState) => void): () => void
  onFeedEvent(cb: (e: FeedEvent) => void): () => void
  startFeed(): Promise<void>
  stopFeed(): Promise<void>
  summary(): Promise<Summary>
  topBlocked(limit: number): Promise<TopDomain[]>
  topAllowed(limit: number): Promise<TopDomain[]>
  clients(limit: number): Promise<ClientStat[]>
}
