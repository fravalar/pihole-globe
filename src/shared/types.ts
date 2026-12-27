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

export interface TopDomain {
  domain: string
  count: number
}

export interface ClientStat {
  ip: string
  name: string | null
  total: number
  blocked: number
  // Campos opcionales: solo se rellenan con lo que el Pi-hole conectado devuelve de verdad
  // (v6: /api/network/devices; v5: tabla de red si es accesible). Ausente/null = el Pi-hole no lo sabe.
  /** dirección MAC (hwaddr) del dispositivo */
  mac?: string | null
  /** fabricante según la tabla OUI del propio Pi-hole (macVendor) */
  vendor?: string | null
  /** todas las direcciones conocidas del mismo dispositivo (misma MAC), incluida `ip` */
  ips?: string[]
  /** interfaz de red por la que lo ve el Pi-hole */
  iface?: string | null
  /** ms desde epoch: primera vez visto */
  firstSeen?: number | null
  /** ms desde epoch: última consulta DNS */
  lastQuery?: number | null
  /** consultas acumuladas del dispositivo en la base de datos del Pi-hole */
  numQueries?: number | null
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

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'ok'
  | 'auth-failed'
  | 'unreachable'
  | 'cert-untrusted'
  | 'error'

/** Versión de la API de Pi-hole: v5 (/admin/api.php, EOL) o v6 (/api/*). 'auto' = detectar. */
export type PiholeApiVersion = 'v5' | 'v6'
export type ApiVersionSetting = 'auto' | PiholeApiVersion

/** Un Pi-hole al que conectar (Umbrel, Raspberry, casa de la madre...). La contraseña va aparte, cifrada. */
export interface PiholeProfile {
  /** identificador estable (uuid o 'default') */
  id: string
  /** nombre visible, máx. 40 caracteres */
  name: string
  /** origen http(s)://host[:puerto]; '' = perfil sin configurar (no se conecta) */
  url: string
  apiVersion: ApiVersionSetting
  /** huella SHA-256 del certificado fijado (64 hex en minúsculas, sin ':'); null = solo certificados válidos */
  tlsFingerprint: string | null
}

export const MAX_PROFILES = 10

/** Certificado no fiable que el usuario puede confirmar (solo datos públicos del certificado). */
export interface CertInfo {
  /** SHA-256 en 64 hex minúsculas */
  fingerprint: string
  subject: string
  /** ISO 8601 */
  validTo: string
}

/** Resultado de "Probar conexión". */
export interface TestResult {
  state: ConnectionState
  /** versión detectada, si se llegó a hablar con un Pi-hole */
  version: PiholeApiVersion | null
  /** presente solo con state === 'cert-untrusted' */
  cert: CertInfo | null
}

/** Pi-hole encontrado por el barrido de la red local. */
export interface DiscoveredPihole {
  url: string
  version: PiholeApiVersion
  /** 'ok' = certificado válido, 'untrusted' = autofirmado/desconocido, null = http */
  tls: 'ok' | 'untrusted' | null
}

export interface AppSettings {
  /** Pi-holes a los que conectar (1 a MAX_PROFILES). Las contraseñas van aparte, cifradas por perfil. */
  profiles: PiholeProfile[]
  /** id del perfil con el que se conecta; siempre existe en `profiles` */
  activeProfileId: string
  /** lat/lon de tu casa: destino de los arcos */
  home: { lat: number; lon: number; label: string }
  geoEnabled: boolean
  /** ms entre sondeos */
  pollMs: number
  lang: 'es' | 'en'
}

/**
 * Valores de fábrica, sin datos de nadie: el perfil no tiene URL (primer arranque = sin configurar, estado `idle`)
 * y `home` es el marcador "sin elegir" (0,0, '—'). El proceso main deduce `home` del sistema operativo
 * (zona horaria/locale) la primera vez; los ajustes ya guardados por el usuario se respetan tal cual.
 */
export const DEFAULT_SETTINGS: AppSettings = {
  profiles: [{ id: 'default', name: 'Pi-hole', url: '', apiVersion: 'auto', tlsFingerprint: null }],
  activeProfileId: 'default',
  home: { lat: 0, lon: 0, label: '—' },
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
  /** renderer → main: crea o actualiza un perfil (objeto con id opcional); devuelve AppSettings */
  profileSave: 'profiles:save',
  profileRemove: 'profiles:remove',
  profileSelect: 'profiles:select',
  /** renderer → main: el usuario confirma la huella del certificado de un perfil */
  trustCert: 'pihole:trust-cert',
  discover: 'pihole:discover',
  discoverCancel: 'pihole:discover-cancel',
} as const

/** API expuesta por el preload en `window.api`. */
export interface PreloadApi {
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  /** profileId omitido = perfil activo */
  setPassword(password: string, profileId?: string): Promise<void>
  hasPassword(profileId?: string): Promise<boolean>
  /** prueba un perfil (omitido = activo): estado, versión detectada y, si el certificado no es fiable, su huella */
  testProfile(profileId?: string): Promise<TestResult>
  /** crea (sin `id`) o actualiza un perfil; la huella TLS solo se fija con `trustCert`. Devuelve los ajustes. */
  saveProfile(
    profile: Partial<Omit<PiholeProfile, 'tlsFingerprint'>> & Pick<PiholeProfile, 'url'>,
  ): Promise<AppSettings>
  /** no se puede borrar el último perfil */
  removeProfile(id: string): Promise<AppSettings>
  /** cambia el perfil activo y reconecta */
  selectProfile(id: string): Promise<AppSettings>
  /** el usuario confirma la huella del certificado; main solo la guarda si coincide con la que ve en ese momento */
  trustCert(profileId: string, fingerprint: string): Promise<AppSettings>
  /** barrido de la red local en busca de Pi-holes */
  discover(): Promise<DiscoveredPihole[]>
  cancelDiscover(): Promise<void>
  onConnectionState(cb: (s: ConnectionState) => void): () => void
  onFeedEvent(cb: (e: FeedEvent) => void): () => void
  startFeed(): Promise<void>
  stopFeed(): Promise<void>
  summary(): Promise<Summary>
  topBlocked(limit: number): Promise<TopDomain[]>
  topAllowed(limit: number): Promise<TopDomain[]>
  clients(limit: number): Promise<ClientStat[]>
}
