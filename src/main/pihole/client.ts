import type {
  ClientStat,
  DnsQuery,
  Outcome,
  PiholeApiVersion,
  Summary,
  TopDomain,
} from '@shared/types'
import type { PiholeApi, PiholeApiOptions } from './api'

/**
 * Cliente de solo lectura de la API v6 de Pi-hole (FTL).
 * Fuente de endpoints y campos: especificación OpenAPI oficial
 * https://github.com/pi-hole/FTL/tree/master/src/api/docs/content/specs  (docs: https://docs.pi-hole.net/api/)
 *
 * Endpoints usados (todo GET salvo la autenticación):
 *  - POST   /api/auth                 {password} -> {session:{valid,sid,validity,totp,...}}
 *  - DELETE /api/auth                 cierra la sesión (cabecera X-FTL-SID)
 *  - GET    /api/queries              ?from&length&cursor  -> {queries:[...],cursor,...}
 *  - GET    /api/stats/summary
 *  - GET    /api/stats/top_domains    ?blocked&count
 *  - GET    /api/stats/top_clients    ?blocked&count
 *  - GET    /api/network/devices      dispositivos: hwaddr, macVendor, interface, firstSeen, lastQuery, numQueries
 *                                     e ips[] {ip,name,...} (campos según network.yaml de la especificación OpenAPI)
 *  - GET    /api/lists                id -> dirección de la lista Gravity
 *  - GET    /api/history              actividad en el tiempo (opcional)
 *
 * El sid viaja SIEMPRE en la cabecera `X-FTL-SID` (nunca en la URL, para que no acabe en logs).
 */

export type PiholeErrorKind = 'auth-failed' | 'unreachable' | 'cert-untrusted' | 'error'

export class PiholeError extends Error {
  constructor(
    readonly kind: PiholeErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'PiholeError'
  }
}

/** Consulta normalizada + datos extra que no caben en el contrato compartido. */
export interface PiholeQuery {
  query: DnsQuery
  /** dominio bloqueado en la inspección CNAME profunda */
  cname: string | null
  /** id de la lista (adlist si es Gravity, domainlist si no) */
  listId: number | null
}

/** Lo que /api/network/devices sabe de un dispositivo (misma MAC), indexado por cada una de sus IPs. */
export interface DeviceInfo {
  name: string | null
  mac: string | null
  vendor: string | null
  ips: string[]
  iface: string | null
  /** ms desde epoch */
  firstSeen: number | null
  /** ms desde epoch */
  lastQuery: number | null
  numQueries: number | null
}

/** Tope de clientes que se piden al Pi-hole (la UI pide hasta 100). */
const MAX_CLIENTS = 100
/** Dispositivos que se leen de la tabla de red: holgura sobre MAX_CLIENTS porque varias IPs comparten dispositivo. */
const MAX_DEVICES = 300
const MAX_ADDRESSES = 8
const MAC_RE = /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i

export interface HistoryPoint {
  /** ms desde epoch */
  time: number
  total: number
  cached: number
  blocked: number
  forwarded: number
}

/** p. ej. baseUrl http://pihole.lan:8080 (solo http/https); la contraseña se pide en cada login. */
export type PiholeClientOptions = PiholeApiOptions

/** Estados que Pi-hole cuenta como bloqueados. Ver mapeo en `outcomeOf`. */
const BLOCKED_STATUSES = new Set([
  'GRAVITY',
  'REGEX',
  'DENYLIST',
  'BLACKLIST',
  'WILDCARD',
  'GRAVITY_CNAME',
  'REGEX_CNAME',
  'DENYLIST_CNAME',
  'BLACKLIST_CNAME',
  'DBBUSY',
  'SPECIAL_DOMAIN',
])
const CACHED_STATUSES = new Set(['CACHE', 'CACHE_STALE'])

/**
 * Mapeo estado de Pi-hole -> outcome:
 *  - blocked: GRAVITY, REGEX, DENYLIST (+ legacy BLACKLIST/WILDCARD), sus variantes *_CNAME,
 *             EXTERNAL_BLOCKED_* (IP, NULL, NXRA, EDE15), DBBUSY y SPECIAL_DOMAIN
 *             (los tres últimos los cuenta Pi-hole como bloqueados en sus estadísticas).
 *  - cached:  CACHE, CACHE_STALE.
 *  - allowed: el resto (FORWARDED, RETRIED, RETRIED_DNSSEC, IN_PROGRESS, UNKNOWN, null...).
 */
export function outcomeOf(status: string | null | undefined): Outcome {
  const s = (status ?? '').toUpperCase()
  if (BLOCKED_STATUSES.has(s) || s.startsWith('EXTERNAL_BLOCKED') || s.endsWith('_CNAME'))
    return 'blocked'
  if (CACHED_STATUSES.has(s)) return 'cached'
  return 'allowed'
}

type Json = Record<string, unknown>

function isObj(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const nz = (v: unknown): number => num(v) ?? 0

/** Normaliza un elemento de `queries[]`. Devuelve null si no tiene lo mínimo (id, dominio). */
export function normalizeQuery(raw: unknown): PiholeQuery | null {
  if (!isObj(raw)) return null
  const id = num(raw['id'])
  const domain = str(raw['domain'])
  const time = num(raw['time'])
  if (id === null || domain === null || time === null) return null
  const client = isObj(raw['client']) ? raw['client'] : {}
  const reply = isObj(raw['reply']) ? raw['reply'] : {}
  const status = (str(raw['status']) ?? 'UNKNOWN').toUpperCase()
  const ip = str(client['ip']) ?? '0.0.0.0'
  const name = str(client['name'])
  const replySec = num(reply['time'])
  return {
    query: {
      id,
      time: Math.round(time * 1000),
      client: ip,
      clientName: name && name !== ip ? name : null,
      domain: domain.toLowerCase(),
      qtype: str(raw['type']) ?? 'OTHER',
      status,
      outcome: outcomeOf(status),
      // 0 significa "no disponible" en la API
      replyMs: replySec && replySec > 0 ? Math.round(replySec * 1000 * 10) / 10 : null,
    },
    cname: str(raw['cname']),
    listId: num(raw['list_id']),
  }
}

export interface QueriesPage {
  items: PiholeQuery[]
  /** id más reciente devuelto por el servidor (null si no hay consultas) */
  cursor: number | null
  /** cuántos elementos crudos llegaron (para saber si la página estaba llena) */
  rawCount: number
}

export class PiholeClient implements PiholeApi {
  readonly kind: PiholeApiVersion = 'v6'
  private readonly base: URL
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly getPassword: PiholeClientOptions['getPassword']
  private readonly logFn: (msg: string) => void
  /** UN solo sid reutilizado. null = sin sesión; '' = Pi-hole sin contraseña (no hace falta sid). */
  private sid: string | null = null
  private loginInFlight: Promise<void> | null = null
  private devicesCache: { at: number; byIp: Map<string, DeviceInfo> } | null = null
  private listsCache: { at: number; names: Map<number, string> } | null = null

  constructor(opts: PiholeClientOptions) {
    const url = new URL(opts.baseUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new PiholeError('error', 'La URL del Pi-hole debe ser http o https')
    }
    this.base = url
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.timeoutMs = opts.timeoutMs ?? 8000
    this.getPassword = opts.getPassword
    this.logFn = opts.log ?? (() => {})
  }

  private log(msg: string): void {
    this.logFn(msg)
  }

  // ---------------------------------------------------------------- auth

  /** Inicia sesión si no hay sid. Las llamadas concurrentes comparten una sola petición. */
  async login(force = false): Promise<void> {
    if (force) this.sid = null
    if (this.sid !== null) return
    if (!this.loginInFlight) {
      this.loginInFlight = this.doLogin().finally(() => {
        this.loginInFlight = null
      })
    }
    return this.loginInFlight
  }

  private async doLogin(): Promise<void> {
    const password = await this.getPassword()
    if (password === null || password === '') {
      // Sin contraseña guardada: se intenta sin sesión (Pi-hole sin contraseña lo permite).
      this.sid = ''
      return
    }
    const res = await this.send('POST', '/api/auth', undefined, { password })
    if (res.status === 401 || res.status === 403)
      throw new PiholeError('auth-failed', 'Contraseña rechazada por el Pi-hole', res.status)
    if (res.status === 429)
      throw new PiholeError('error', 'Demasiados intentos de login (HTTP 429)', 429)
    if (!res.ok) throw new PiholeError('error', `Login: HTTP ${res.status}`, res.status)
    const body: unknown = await safeJson(res)
    const session = isObj(body) && isObj(body['session']) ? body['session'] : null
    if (!session || session['valid'] !== true) {
      throw new PiholeError(
        'auth-failed',
        'Sesión no válida (¿2FA activo? Usa una contraseña de aplicación)',
        res.status,
      )
    }
    // sid null + valid=true: Pi-hole sin contraseña.
    this.sid = str(session['sid']) ?? ''
    this.log('sesión iniciada')
  }

  /** Cierra la sesión en el Pi-hole (DELETE /api/auth). Nunca lanza. */
  async logout(): Promise<void> {
    const sid = this.sid
    this.sid = null
    if (!sid) return
    try {
      await this.send('DELETE', '/api/auth', sid)
      this.log('sesión cerrada')
    } catch {
      // al salir no importa si el Pi-hole no responde
    }
  }

  // ---------------------------------------------------------------- HTTP

  private async send(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    sid?: string,
    body?: unknown,
    params?: Record<string, string | number | boolean | undefined>,
  ): Promise<Response> {
    const url = new URL(path, this.base)
    // Solo se hacen peticiones al host configurado.
    if (url.origin !== this.base.origin) throw new PiholeError('error', 'Destino no permitido')
    for (const [k, v] of Object.entries(params ?? {}))
      if (v !== undefined) url.searchParams.set(k, String(v))
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (sid) headers['X-FTL-SID'] = sid
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    try {
      return await this.fetchImpl(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'error',
      })
    } catch (e) {
      throw networkError(e)
    }
  }

  /** GET autenticado; ante 401/403 reautentica UNA vez y reintenta. */
  private async get(
    path: string,
    params?: Record<string, string | number | boolean | undefined>,
  ): Promise<unknown> {
    await this.login()
    const used = this.sid
    let res = await this.send('GET', path, used ?? undefined, undefined, params)
    if (res.status === 401 || res.status === 403) {
      this.log('sid rechazado, reautenticando')
      // Si otra petición ya renovó el sid, se reutiliza el nuevo en vez de abrir otra sesión.
      await this.login(this.sid === used)
      res = await this.send('GET', path, this.sid ?? undefined, undefined, params)
      if (res.status === 401 || res.status === 403) {
        this.sid = null
        throw new PiholeError(
          'auth-failed',
          `Pi-hole rechaza la sesión (HTTP ${res.status})`,
          res.status,
        )
      }
    }
    if (!res.ok) throw new PiholeError('error', `${path}: HTTP ${res.status}`, res.status)
    return safeJson(res)
  }

  // ---------------------------------------------------------------- datos

  /** Comprueba conexión + credenciales. */
  async ping(): Promise<void> {
    await this.get('/api/stats/summary')
  }

  /**
   * Página de consultas, de la más reciente a la más antigua.
   * `from` (segundos, epoch) limita por tiempo; `cursor` es "id de la consulta más reciente a mostrar"
   * y sirve para paginar hacia atrás.
   */
  async queries(opts: { length: number; fromSec?: number; cursor?: number }): Promise<QueriesPage> {
    const body = await this.get('/api/queries', {
      length: opts.length,
      from: opts.fromSec,
      cursor: opts.cursor,
    })
    const raw = isObj(body) && Array.isArray(body['queries']) ? (body['queries'] as unknown[]) : []
    const items = raw.map(normalizeQuery).filter((q): q is PiholeQuery => q !== null)
    const cursor = isObj(body) ? num(body['cursor']) : null
    return { items, cursor, rawCount: raw.length }
  }

  /**
   * Consultas con id > `afterId`, en orden ascendente (más antigua primero).
   * Usa `from` (con margen) para acotar el trabajo del servidor y `cursor` para paginar hacia atrás
   * si llegaron más de `pageSize` desde el último sondeo (máx. `maxPages` páginas).
   */
  async queriesAfter(
    afterId: number,
    sinceMs: number,
    pageSize = 200,
    maxPages = 5,
  ): Promise<PiholeQuery[]> {
    const fromSec = Math.max(0, Math.floor(sinceMs / 1000) - 5)
    const out: PiholeQuery[] = []
    let cursor: number | undefined
    for (let page = 0; page < maxPages; page++) {
      const res = await this.queries({ length: pageSize, fromSec, cursor })
      const fresh = res.items.filter((q) => q.query.id > afterId)
      out.push(...fresh)
      // Página incompleta o ya llegamos a lo conocido: no hay más.
      if (res.rawCount < pageSize || fresh.length < res.items.length || res.items.length === 0)
        break
      const minId = Math.min(...res.items.map((q) => q.query.id))
      cursor = minId - 1
    }
    return out.sort((a, b) => a.query.id - b.query.id)
  }

  /** Las N consultas más recientes (en orden ascendente). */
  async recentQueries(limit: number): Promise<PiholeQuery[]> {
    const res = await this.queries({ length: limit })
    return res.items.sort((a, b) => a.query.id - b.query.id)
  }

  async summary(): Promise<Summary> {
    const body = await this.get('/api/stats/summary')
    const q = isObj(body) && isObj(body['queries']) ? body['queries'] : {}
    const c = isObj(body) && isObj(body['clients']) ? body['clients'] : {}
    return {
      total: nz(q['total']),
      blocked: nz(q['blocked']),
      percentBlocked: nz(q['percent_blocked']),
      uniqueDomains: nz(q['unique_domains']),
      activeClients: nz(c['active']),
      cached: nz(q['cached']),
      // `frequency` = media de consultas por segundo
      qps: nz(q['frequency']),
    }
  }

  async topDomains(blocked: boolean, limit: number): Promise<TopDomain[]> {
    const body = await this.get('/api/stats/top_domains', { blocked, count: limit })
    const list = isObj(body) && Array.isArray(body['domains']) ? (body['domains'] as unknown[]) : []
    return list.flatMap((d) => {
      if (!isObj(d)) return []
      const domain = str(d['domain'])
      return domain ? [{ domain, count: nz(d['count']) }] : []
    })
  }

  /**
   * Ranking de clientes. `top_clients` sin `blocked` da el total por cliente y con `blocked=true`
   * las bloqueadas; se cruzan por IP. Cada IP se enriquece con su dispositivo de /api/network/devices
   * (cruce por IP: un dispositivo con IPv4 e IPv6 reparte sus datos entre todas sus entradas).
   * Sin ese endpoint, o con un campo ausente, los campos extra quedan sin definir: nada se inventa.
   */
  async clients(limit: number): Promise<ClientStat[]> {
    const count = Math.min(MAX_CLIENTS, Math.max(1, Math.floor(limit)))
    const [all, blocked, devices] = await Promise.all([
      this.get('/api/stats/top_clients', { blocked: false, count }),
      this.get('/api/stats/top_clients', { blocked: true, count: MAX_CLIENTS }).catch(() => null),
      this.devices(),
    ])
    const blockedByIp = new Map<string, number>()
    for (const c of clientList(blocked)) blockedByIp.set(c.ip, c.count)
    return clientList(all).map((c): ClientStat => {
      const d = devices.get(c.ip)
      const stat: ClientStat = {
        ip: c.ip,
        name: c.name ?? d?.name ?? null,
        total: c.count,
        blocked: blockedByIp.get(c.ip) ?? 0,
      }
      if (!d) return stat
      return {
        ...stat,
        mac: d.mac,
        vendor: d.vendor,
        ips: d.ips.includes(c.ip) ? d.ips : [c.ip, ...d.ips],
        iface: d.iface,
        firstSeen: d.firstSeen,
        lastQuery: d.lastQuery,
        numQueries: d.numQueries,
      }
    })
  }

  /** IP -> hostname, con la misma caché que `devices()`. */
  async deviceNames(): Promise<Map<string, string>> {
    const names = new Map<string, string>()
    for (const [ip, d] of await this.devices()) if (d.name) names.set(ip, d.name)
    return names
  }

  /**
   * IP -> dispositivo (todas las IPs de una misma MAC apuntan al mismo contenido), con caché de 60 s. Si falla,
   * devuelve lo último conocido (o vacío). Defensivo: un campo con forma rara pasa a null, nunca lanza.
   */
  async devices(): Promise<Map<string, DeviceInfo>> {
    const now = Date.now()
    if (this.devicesCache && now - this.devicesCache.at < 60_000) return this.devicesCache.byIp
    const byIp = new Map<string, DeviceInfo>(this.devicesCache?.byIp ?? [])
    try {
      const body = await this.get('/api/network/devices', {
        max_devices: MAX_DEVICES,
        max_addresses: MAX_ADDRESSES,
      })
      const list =
        isObj(body) && Array.isArray(body['devices']) ? (body['devices'] as unknown[]) : []
      for (const raw of list) {
        const dev = parseDevice(raw)
        if (!dev) continue
        // sin nombre propio, la IP hereda el de otra dirección del mismo dispositivo (misma MAC)
        const shared = dev.names.values().next().value ?? null
        for (const ip of dev.ips) byIp.set(ip, { ...dev.info, name: dev.names.get(ip) ?? shared })
      }
    } catch (e) {
      if (e instanceof PiholeError && e.kind === 'auth-failed') throw e
      this.log('no se pudieron leer los dispositivos de red')
    }
    this.devicesCache = { at: now, byIp }
    return byIp
  }

  /** id de lista -> dirección (URL) de la lista, con caché de 10 min. Tolerante a fallos. */
  async listNames(): Promise<Map<number, string>> {
    const now = Date.now()
    if (this.listsCache && now - this.listsCache.at < 600_000) return this.listsCache.names
    const names = new Map<number, string>(this.listsCache?.names ?? [])
    try {
      const body = await this.get('/api/lists')
      const lists = isObj(body) && Array.isArray(body['lists']) ? (body['lists'] as unknown[]) : []
      for (const l of lists) {
        if (!isObj(l)) continue
        const id = num(l['id'])
        const address = str(l['address'])
        if (id !== null && address) names.set(id, address)
      }
    } catch (e) {
      if (e instanceof PiholeError && e.kind === 'auth-failed') throw e
      this.log('no se pudieron leer las listas Gravity')
    }
    this.listsCache = { at: now, names }
    return names
  }

  /** Actividad por intervalos de 10 min de las últimas 24 h (opcional, para gráficas). */
  async history(): Promise<HistoryPoint[]> {
    const body = await this.get('/api/history')
    const list = isObj(body) && Array.isArray(body['history']) ? (body['history'] as unknown[]) : []
    return list.flatMap((h) => {
      if (!isObj(h)) return []
      const t = num(h['timestamp'])
      if (t === null) return []
      return [
        {
          time: Math.round(t * 1000),
          total: nz(h['total']),
          cached: nz(h['cached']),
          blocked: nz(h['blocked']),
          forwarded: nz(h['forwarded']),
        },
      ]
    })
  }
}

/** Un elemento de `devices[]`; null si no trae ninguna IP. Los timestamps de Pi-hole son segundos. */
function parseDevice(
  raw: unknown,
): { ips: string[]; names: Map<string, string>; info: DeviceInfo } | null {
  if (!isObj(raw) || !Array.isArray(raw['ips'])) return null
  const ips: string[] = []
  const names = new Map<string, string>()
  for (const entry of raw['ips'] as unknown[]) {
    if (!isObj(entry)) continue
    const ip = str(entry['ip'])
    if (!ip || ips.includes(ip)) continue
    ips.push(ip)
    const name = str(entry['name'])
    if (name && name !== ip) names.set(ip, name)
  }
  if (ips.length === 0) return null
  const hw = str(raw['hwaddr'])
  const sec = (v: unknown): number | null => {
    const n = num(v)
    return n !== null && n > 0 ? Math.round(n * 1000) : null
  }
  return {
    ips,
    names,
    info: {
      name: null,
      // sin MAC real FTL guarda un marcador ("ip-<dirección>"): no es una MAC, se descarta
      mac: hw && MAC_RE.test(hw) ? hw.toLowerCase() : null,
      vendor: str(raw['macVendor']),
      ips,
      iface: str(raw['interface']),
      firstSeen: sec(raw['firstSeen']),
      lastQuery: sec(raw['lastQuery']),
      numQueries: num(raw['numQueries']),
    },
  }
}

function clientList(body: unknown): { ip: string; name: string | null; count: number }[] {
  const list = isObj(body) && Array.isArray(body['clients']) ? (body['clients'] as unknown[]) : []
  return list.flatMap((c) => {
    if (!isObj(c)) return []
    const ip = str(c['ip'])
    if (!ip) return []
    const name = str(c['name'])
    return [{ ip, name: name && name !== ip ? name : null, count: nz(c['count']) }]
  })
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    return null
  }
}

const CERT_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
])

/**
 * Error de red -> PiholeError. Solo el código de error: el mensaje nativo podría arrastrar detalles de la petición.
 * Los fallos de certificado (Node: `cause.code`; Electron: `net::ERR_CERT_*`) dan 'cert-untrusted'.
 * Lo reutilizan todos los clientes (v5 incluido).
 */
export function networkError(e: unknown): PiholeError {
  const code = errorCode(e)
  if (
    CERT_CODES.has(code) ||
    code.startsWith('ERR_CERT') ||
    (e instanceof Error && /ERR_CERT_|ERR_SSL_/.test(e.message))
  ) {
    return new PiholeError('cert-untrusted', `Certificado no fiable (${code})`)
  }
  return new PiholeError('unreachable', `Pi-hole no responde (${code})`)
}

function errorCode(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'timeout'
    const cause = (e as { cause?: unknown }).cause
    if (isObj(cause) && typeof cause['code'] === 'string') return cause['code']
  }
  return 'red'
}
