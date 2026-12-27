import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import type { ClientStat, PiholeApiVersion, Summary, TopDomain } from '@shared/types'
import type { PiholeApi, PiholeApiOptions } from './api'
import { networkError, outcomeOf, PiholeError, type PiholeQuery } from './client'

/**
 * Cliente de solo lectura de la API antigua (v5) de Pi-hole: `GET {origen}/admin/api.php?...`.
 * Docs: https://docs.pi-hole.net/ftldns/ (v5) y web/api.php + api_FTL.php de pi-hole/AdminLTE (rama v5).
 *
 * Endpoints usados (todo GET):
 *  - ?version                         -> {"version":5}
 *  - ?summaryRaw                      -> dns_queries_today, ads_blocked_today, ads_percentage_today, unique_domains,
 *                                        unique_clients, queries_cached ...   (no exige auth)
 *  - ?overTimeData10mins              -> {domains_over_time:{ts:n}, ads_over_time:{ts:n}}  (para el qps)
 *  - ?getAllQueries=N                 -> {data:[[ts,tipo,dominio,cliente,estado,dnssec,respuesta,retardo,cname,...]]}
 *  - ?getAllQueries&from&until        idem acotado por tiempo (segundos epoch)
 *  - ?topItems=N                      -> {top_queries:{dominio:n}, top_ads:{dominio:n}}
 *  - ?getQuerySources=N               -> {top_sources:{"host|ip":n}}
 *  - ?topClientsBlocked=N             -> {top_sources_blocked:{"host|ip":n}}
 *  - api_db.php?network               -> {network:[{id,hwaddr,interface,firstSeen,lastQuery,numQueries,macVendor,ip:[..],name:[..]}]}
 *                                        tabla de red de FTL; EXIGE auth (sin ella el objeto llega vacío). Fuente:
 *                                        api_db.php de pi-hole/AdminLTE (rama v5). Los tiempos son segundos epoch.
 *
 * Autenticación: token = sha256(sha256(contraseña UTF-8)) en hex minúsculas, calculado aquí y enviado como
 * parámetro `auth` SOLO si hay contraseña. v5 no usa sesión ni cabeceras. Como el token viaja en la URL, la URL
 * y el token NUNCA se registran ni se incluyen en mensajes de error.
 *
 * Limitaciones de v5 (documentadas a propósito):
 *  - Sin id de consulta: se generan ids sintéticos (ver `PiholeV5Client.assign`).
 *  - Sin lista Gravity por consulta: `listId` siempre null y `listNames()` vacío (la categoría sale de la heurística de dominio).
 *  - La columna "cliente" de getAllQueries puede ser IP o hostname según la configuración de Pi-hole
 *    (`API_QUERY_LOG_SHOW`/resolución): si no es una IP, el hostname se usa como `client` y `clientName`,
 *    porque v5 no entrega la IP en ese caso.
 *  - Datos de dispositivo (mac, fabricante, IPs de la misma MAC, interfaz, firstSeen, lastQuery, numQueries): solo
 *    salen si `api_db.php?network` responde (hace falta contraseña y que FTL tenga la base de datos activa). Si no,
 *    esos campos quedan sin definir y el ranking sigue siendo el de `getQuerySources` (ip, nombre, total, bloqueadas).
 *  - Los estados enteros se traducen a las cadenas estándar de v6 para reutilizar `outcomeOf` y `categorize`.
 */

/** Estados enteros de FTL v5 -> nombre estándar (el mismo que usa v6). */
export const V5_STATUS: Record<number, string> = {
  1: 'GRAVITY',
  2: 'FORWARDED',
  3: 'CACHE',
  4: 'REGEX',
  5: 'DENYLIST',
  6: 'EXTERNAL_BLOCKED_IP',
  7: 'EXTERNAL_BLOCKED_NULL',
  8: 'EXTERNAL_BLOCKED_NXRA',
  9: 'GRAVITY_CNAME',
  10: 'REGEX_CNAME',
  11: 'DENYLIST_CNAME',
  12: 'RETRIED',
  13: 'RETRIED_DNSSEC',
  14: 'IN_PROGRESS',
  15: 'DBBUSY',
  16: 'SPECIAL_DOMAIN',
  17: 'CACHE_STALE',
}

export function v5StatusName(code: number | null): string {
  return (code !== null && V5_STATUS[code]) || 'UNKNOWN'
}

/** Token de la API v5: sha256 doble de la contraseña (UTF-8), hex en minúsculas. */
export function v5Token(password: string): string {
  const once = createHash('sha256').update(password, 'utf8').digest()
  return createHash('sha256').update(once).digest('hex')
}

type Json = Record<string, unknown>
type Params = Record<string, string | number | undefined>

const MAC_RE = /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i
const MAX_CLIENTS = 100

interface V5Device {
  name: string | null
  mac: string | null
  vendor: string | null
  ips: string[]
  iface: string | null
  firstSeen: number | null
  lastQuery: number | null
  numQueries: number | null
}

function isObj(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
/** número o cadena numérica (v5 mezcla ambos según versión) */
const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}
const nz = (v: unknown): number => num(v) ?? 0
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)

/** Consulta normalizada aún sin id. */
export interface V5Row {
  query: Omit<PiholeQuery['query'], 'id'>
  cname: string | null
  listId: null
}

/** Normaliza una fila de `data[]`. Devuelve null si falta lo mínimo (instante y dominio). Sin id: lo pone el cliente. */
export function normalizeV5Row(row: unknown): V5Row | null {
  if (!Array.isArray(row)) return null
  const ts = num(row[0])
  const domain = str(row[2])
  if (ts === null || domain === null) return null
  const rawClient = str(row[3]) ?? '0.0.0.0'
  const isIp = isIP(rawClient) !== 0
  const status = v5StatusName(num(row[4]))
  // "A (IPv4)" en versiones antiguas, "A" en las actuales
  const qtype = (str(row[1]) ?? 'OTHER').split(/\s+/)[0] || 'OTHER'
  const delay = num(row[7])
  const cnameRaw = str(row[8])
  return {
    query: {
      time: Math.round(ts * 1000),
      client: rawClient,
      clientName: isIp ? null : rawClient,
      domain: domain.toLowerCase(),
      qtype,
      status,
      outcome: outcomeOf(status),
      // el retardo viene en décimas de ms; 0 o negativo = no disponible
      replyMs: delay !== null && delay > 0 ? Math.round(delay) / 10 : null,
    },
    cname: cnameRaw && cnameRaw !== '-' && cnameRaw !== 'N/A' ? cnameRaw : null,
    listId: null,
  }
}

/** Divide "host|ip" (o solo "ip"/"host") de getQuerySources. */
function splitSource(key: string): { ip: string; name: string | null } {
  const i = key.lastIndexOf('|')
  if (i < 0) return { ip: key, name: null }
  const name = key.slice(0, i)
  const ip = key.slice(i + 1)
  return { ip: ip || name, name: name && name !== ip ? name : null }
}

interface Seen {
  time: number
  count: number
}

export class PiholeV5Client implements PiholeApi {
  readonly kind: PiholeApiVersion = 'v5'
  private readonly base: URL
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly getPassword: PiholeApiOptions['getPassword']
  private readonly logFn: (msg: string) => void
  /** contador monótono de ids sintéticos (vive lo que viva la instancia) */
  private lastId = 0
  /** consultas ya entregadas: clave `time|client|domain|type` -> cuántas veces (ventana deslizante) */
  private readonly seen = new Map<string, Seen>()
  /** la auth se ha comprobado con un endpoint que distingue (topItems) desde el último fallo */
  private authOk = false
  private devicesCache: { at: number; byIp: Map<string, V5Device> } | null = null

  constructor(opts: PiholeApiOptions) {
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

  // ---------------------------------------------------------------- HTTP

  /**
   * GET /admin/api.php con los parámetros dados (+ `auth` si hay contraseña). Devuelve el JSON, o `null` si la
   * respuesta no es JSON. 401/403 -> auth-failed. Nunca registra ni propaga la URL.
   */
  private async get(params: Params, script = 'api.php'): Promise<unknown> {
    const url = new URL(`/admin/${script}`, this.base)
    if (url.origin !== this.base.origin) throw new PiholeError('error', 'Destino no permitido')
    for (const [k, v] of Object.entries(params))
      if (v !== undefined) url.searchParams.set(k, String(v))
    const password = await this.getPassword()
    if (password !== null && password !== '') url.searchParams.set('auth', v5Token(password))
    let res: Response
    try {
      res = await this.fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'error',
      })
    } catch (e) {
      throw networkError(e)
    }
    if (res.status === 401 || res.status === 403) {
      this.authOk = false
      throw new PiholeError(
        'auth-failed',
        `Pi-hole rechaza las credenciales (HTTP ${res.status})`,
        res.status,
      )
    }
    if (!res.ok) throw new PiholeError('error', `api.php: HTTP ${res.status}`, res.status)
    let text = ''
    try {
      text = await res.text()
    } catch {
      return null
    }
    try {
      return JSON.parse(text) as unknown
    } catch {
      // v5 responde "Not authorized!" en texto plano a algunos endpoints protegidos
      if (/not authori[sz]ed/i.test(text)) {
        this.authOk = false
        throw new PiholeError('auth-failed', 'Pi-hole rechaza las credenciales', res.status)
      }
      return null
    }
  }

  /** v5 contesta 200 con `[]` (o sin el objeto esperado) a un endpoint protegido sin auth válida. */
  private authFailed(): PiholeError {
    this.authOk = false
    return new PiholeError(
      'auth-failed',
      'Pi-hole no acepta la contraseña (respuesta vacía en endpoint protegido)',
      200,
    )
  }

  /** Valida el token con `topItems` (devuelve `[]` de primer nivel sin auth y un objeto con ella). */
  private async verifyAuth(): Promise<void> {
    const body = await this.get({ topItems: 1 })
    if (!isObj(body)) {
      if (body === null)
        throw new PiholeError('error', 'Respuesta inesperada del Pi-hole (¿es v5?)')
      throw this.authFailed()
    }
    this.authOk = true
  }

  // ---------------------------------------------------------------- datos

  /**
   * Comprueba conexión + credenciales: `summaryRaw` (conexión; no exige auth) y `topItems` (protegido: si el
   * token no vale, v5 devuelve `[]`). Con un Pi-hole sin contraseña, `topItems` responde igual y pasa.
   */
  async ping(): Promise<void> {
    const sum = await this.get({ summaryRaw: '' })
    if (!isObj(sum)) throw new PiholeError('error', 'Respuesta inesperada del Pi-hole (¿es v5?)')
    await this.verifyAuth()
  }

  /** Las N consultas más recientes (orden ascendente). Reinicia la ventana de deduplicado. */
  async recentQueries(limit: number): Promise<PiholeQuery[]> {
    const rows = await this.fetchRows({ getAllQueries: Math.max(1, Math.floor(limit)) })
    this.seen.clear()
    return this.assign(rows, 0)
  }

  /**
   * Consultas aún no entregadas. Los ids de v5 no existen, así que `afterId` apenas filtra: la novedad se decide
   * por deduplicado con la clave `time|client|domain|type` y un contador de apariciones (dos consultas idénticas en
   * el mismo segundo cuentan por separado; un sondeo posterior solo emite las que excedan lo ya entregado).
   * La ventana empieza 1 s antes de `sinceMs` (resolución de v5 = 1 s); las claves anteriores se descartan, así que
   * la memoria queda acotada. Con `PiholeFeed`, `sinceMs` solo avanza, por lo que nada anterior vuelve a aparecer.
   * Si en un sondeo llegan más de `pageSize*maxPages`, se devuelven las más recientes.
   */
  async queriesAfter(
    afterId: number,
    sinceMs: number,
    pageSize = 200,
    maxPages = 5,
  ): Promise<PiholeQuery[]> {
    const fromSec = Math.max(0, Math.floor(sinceMs / 1000) - 1)
    const untilSec = Math.ceil(Date.now() / 1000) + 60
    const rows = (
      await this.fetchRows({ getAllQueries: pageSize * maxPages, from: fromSec, until: untilSec })
    ).filter((r) => r.query.time >= fromSec * 1000)
    // el contador nunca retrocede respecto al `afterId` que maneja el consumidor
    if (afterId > this.lastId) this.lastId = afterId
    for (const [k, v] of this.seen) if (v.time < fromSec * 1000) this.seen.delete(k)
    const fresh = this.assign(rows, this.lastId)
    const cap = pageSize * maxPages
    return fresh.length > cap ? fresh.slice(fresh.length - cap) : fresh
  }

  /** id de lista -> dirección; v5 no expone la lista que bloqueó cada consulta. */
  async listNames(): Promise<Map<number, string>> {
    return new Map()
  }

  async summary(): Promise<Summary> {
    const body = await this.get({ summaryRaw: '' })
    if (!isObj(body)) throw new PiholeError('error', 'Respuesta inesperada del Pi-hole (¿es v5?)')
    const total = nz(body['dns_queries_today'])
    return {
      total,
      blocked: nz(body['ads_blocked_today']),
      percentBlocked: nz(body['ads_percentage_today']),
      uniqueDomains: nz(body['unique_domains']),
      activeClients: nz(body['unique_clients']),
      cached: nz(body['queries_cached']),
      qps: await this.qps(total),
    }
  }

  /**
   * qps = consultas de los últimos tramos de `overTimeData10mins` (el tramo completo anterior + lo que va del
   * actual) dividido entre los segundos que cubren. Si ese endpoint falla o no tiene datos, se usa el promedio del
   * día: `dns_queries_today` / segundos desde las 00:00 locales.
   */
  private async qps(totalToday: number): Promise<number> {
    try {
      const body = await this.get({ overTimeData10mins: '' })
      const dom = isObj(body) && isObj(body['domains_over_time']) ? body['domains_over_time'] : null
      if (dom) {
        const slots = Object.entries(dom)
          .map(([t, n]) => [Number(t), nz(n)] as const)
          .filter(([t]) => Number.isFinite(t))
          .sort((a, b) => a[0] - b[0])
        if (slots.length > 0) {
          const [curStart, curCount] = slots[slots.length - 1] ?? [0, 0]
          const elapsed = Math.min(600, Math.max(0, Date.now() / 1000 - curStart))
          const prev = slots[slots.length - 2]?.[1] ?? 0
          const secs = (slots.length > 1 ? 600 : 0) + elapsed
          if (secs >= 30) return Math.round(((prev + curCount) / secs) * 1000) / 1000
        }
      }
    } catch (e) {
      if (e instanceof PiholeError && e.kind !== 'error') throw e
    }
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const secs = Math.max(60, (now.getTime() - midnight) / 1000)
    return Math.round((totalToday / secs) * 1000) / 1000
  }

  async topDomains(blocked: boolean, limit: number): Promise<TopDomain[]> {
    const body = await this.get({ topItems: Math.max(1, Math.floor(limit)) })
    // sin auth válida v5 devuelve `[]` de primer nivel
    if (!isObj(body))
      throw body === null
        ? new PiholeError('error', 'Respuesta inesperada del Pi-hole (¿es v5?)')
        : this.authFailed()
    this.authOk = true
    const map = body[blocked ? 'top_ads' : 'top_queries']
    return Object.entries(isObj(map) ? map : {})
      .map(([domain, count]) => ({ domain, count: nz(count) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit)
  }

  /**
   * Ranking de clientes con `getQuerySources` (totales) y `topClientsBlocked` (bloqueadas), cruzados por IP.
   * Si el segundo falla (no auth), los bloqueados quedan en 0; la falta de credenciales sí se propaga.
   * Se enriquece con la tabla de red (`api_db.php?network`) cuando está disponible; si no, solo ip/nombre/totales.
   */
  async clients(limit: number): Promise<ClientStat[]> {
    const n = Math.min(MAX_CLIENTS, Math.max(1, Math.floor(limit)))
    const [all, blocked, devices] = await Promise.all([
      this.get({ getQuerySources: n }),
      this.get({ topClientsBlocked: MAX_CLIENTS }).catch((e: unknown) => {
        if (e instanceof PiholeError && e.kind === 'auth-failed') throw e
        return null
      }),
      this.devices(),
    ])
    if (!isObj(all))
      throw all === null
        ? new PiholeError('error', 'Respuesta inesperada del Pi-hole (¿es v5?)')
        : this.authFailed()
    this.authOk = true
    const blockedByIp = new Map<string, number>()
    const bsrc =
      isObj(blocked) && isObj(blocked['top_sources_blocked']) ? blocked['top_sources_blocked'] : {}
    for (const [k, c] of Object.entries(bsrc)) blockedByIp.set(splitSource(k).ip, nz(c))
    const src = isObj(all['top_sources']) ? all['top_sources'] : {}
    return Object.entries(src)
      .map(([k, c]): ClientStat => {
        const s = splitSource(k)
        const d = devices.get(s.ip)
        const stat: ClientStat = {
          ip: s.ip,
          name: s.name ?? d?.name ?? null,
          total: nz(c),
          blocked: blockedByIp.get(s.ip) ?? 0,
        }
        if (!d) return stat
        return {
          ...stat,
          mac: d.mac,
          vendor: d.vendor,
          ips: d.ips.includes(s.ip) ? d.ips : [s.ip, ...d.ips],
          iface: d.iface,
          firstSeen: d.firstSeen,
          lastQuery: d.lastQuery,
          numQueries: d.numQueries,
        }
      })
      .sort((a, b) => b.total - a.total)
      .slice(0, n)
  }

  /**
   * IP -> dispositivo desde `api_db.php?network`, con caché de 60 s. Es solo un enriquecimiento: cualquier fallo
   * (sin auth, base de datos desactivada, respuesta rara) deja lo último conocido, nunca rompe el ranking.
   */
  private async devices(): Promise<Map<string, V5Device>> {
    const now = Date.now()
    if (this.devicesCache && now - this.devicesCache.at < 60_000) return this.devicesCache.byIp
    const byIp = new Map<string, V5Device>(this.devicesCache?.byIp ?? [])
    try {
      const body = await this.get({ network: '' }, 'api_db.php')
      const list =
        isObj(body) && Array.isArray(body['network']) ? (body['network'] as unknown[]) : []
      for (const raw of list) {
        if (!isObj(raw)) continue
        const ipsRaw = Array.isArray(raw['ip']) ? (raw['ip'] as unknown[]) : []
        const namesRaw = Array.isArray(raw['name']) ? (raw['name'] as unknown[]) : []
        const ips: string[] = []
        const names = new Map<string, string>()
        ipsRaw.forEach((v, i) => {
          const ip = str(v)
          if (!ip || ips.includes(ip)) return
          ips.push(ip)
          const name = str(namesRaw[i])
          if (name && name !== ip) names.set(ip, name)
        })
        if (ips.length === 0) continue
        const hw = str(raw['hwaddr'])
        const sec = (v: unknown): number | null => {
          const t = num(v)
          return t !== null && t > 0 ? Math.round(t * 1000) : null
        }
        const shared = names.values().next().value ?? null
        for (const ip of ips) {
          byIp.set(ip, {
            name: names.get(ip) ?? shared,
            // sin MAC real FTL guarda un marcador ("ip-<dirección>"): no es una MAC
            mac: hw && MAC_RE.test(hw) ? hw.toLowerCase() : null,
            vendor: str(raw['macVendor']),
            ips,
            iface: str(raw['interface']),
            firstSeen: sec(raw['firstSeen']),
            lastQuery: sec(raw['lastQuery']),
            numQueries: num(raw['numQueries']),
          })
        }
      }
    } catch {
      this.logFn('no se pudo leer la tabla de red (v5)')
    }
    this.devicesCache = { at: now, byIp }
    return byIp
  }

  /** v5 no tiene sesión: nada que cerrar. */
  async logout(): Promise<void> {}

  // ---------------------------------------------------------------- consultas

  /** Pide `getAllQueries`, detecta auth ausente y normaliza (tolerante a filas rotas), orden ascendente por tiempo. */
  private async fetchRows(params: Params): Promise<V5Row[]> {
    const body = await this.get(params)
    // sin auth válida: `[]`, objeto sin `data` o texto "Not authorized!"
    if (body === null) throw new PiholeError('error', 'Respuesta inesperada del Pi-hole (¿es v5?)')
    if (!isObj(body) || !Array.isArray(body['data'])) throw this.authFailed()
    const rows = (body['data'] as unknown[]).flatMap((r) => {
      const n = normalizeV5Row(r)
      return n ? [n] : []
    })
    // `{data:[]}` también es lo que ocurre sin auth en algunas builds: se comprueba una vez con un endpoint que distingue
    if (rows.length === 0 && !this.authOk) await this.verifyAuth()
    else if (rows.length > 0) this.authOk = true
    return rows.sort((a, b) => a.query.time - b.query.time)
  }

  /**
   * Convierte filas en `PiholeQuery` con id sintético creciente, descartando las ya entregadas (por clave y
   * contador de apariciones). `floor` es el id mínimo previo (para no retroceder).
   */
  private assign(rows: V5Row[], floor: number): PiholeQuery[] {
    if (floor > this.lastId) this.lastId = floor
    const tally = new Map<string, { time: number; n: number }>()
    const out: PiholeQuery[] = []
    for (const r of rows) {
      const q = r.query
      const key = `${Math.floor(q.time / 1000)}|${q.client}|${q.domain}|${q.qtype}`
      const t = tally.get(key) ?? { time: q.time, n: 0 }
      t.n++
      tally.set(key, t)
      const already = this.seen.get(key)?.count ?? 0
      // la n-ésima aparición de la clave en esta respuesta solo es nueva si n > lo ya entregado
      if (t.n <= already) continue
      out.push({ query: { ...q, id: ++this.lastId }, cname: r.cname, listId: null })
    }
    for (const [key, t] of tally)
      this.seen.set(key, { time: t.time, count: Math.max(t.n, this.seen.get(key)?.count ?? 0) })
    return out
  }
}
