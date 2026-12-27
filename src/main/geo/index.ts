import type { GeoResult } from '@shared/types'
import { TtlCache } from './cache'
import { isCdnDomain } from './cdn'
import { centroidOf } from './centroids'
import { isPublicDomain, normalizeDomain } from './domain-filter'
import { isPublicIp } from './ip'
import { createMmdbLocator, type IpLocator } from './locator'
import { TaskQueue } from './queue'
import { createDohResolver, type DnsResolver } from './resolvers'

export type { IpLocator } from './locator'
export type { DnsResolver } from './resolvers'
export { createDohResolver, createSystemDnsResolver, DEFAULT_DOH_ENDPOINT } from './resolvers'
export { createMmdbLocator } from './locator'

export interface GeoService {
  /** Ubica el servidor de un dominio. Nunca lanza: devuelve cc null si no puede. */
  lookup(domain: string): Promise<GeoResult>
  dispose(): void
}

/**
 * PRIVACIDAD: con `enabled: true`, cada dominio público NUEVO que consulte
 * cualquier equipo de la red se envía al resolver externo (por defecto Quad9,
 * por DoH) para averiguar su IP. Con `enabled: false` no sale ninguna petición
 * de red. Los dominios locales/privados nunca salen, y los repetidos se sirven
 * de caché.
 */
export interface GeoOptions {
  /** ruta al .mmdb de DB-IP Lite (país/ciudad); si falta, lookup devuelve cc null */
  dbPath?: string
  enabled: boolean

  // --- Ajustes opcionales (aditivos; los valores por defecto sirven para producción) ---
  /** resolver DNS externo; por defecto DoH de Quad9. Debe ser distinto del Pi-hole. */
  resolver?: DnsResolver
  /** locator IP→país; por defecto el mmdb de `dbPath` */
  locator?: IpLocator
  /** peticiones DNS simultáneas máximas (4) */
  concurrency?: number
  /** inicios de resolución por segundo como máximo (8) */
  maxPerSecond?: number
  /** tope de espera por dominio (4000 ms) */
  timeoutMs?: number
  /** TTL de aciertos (6 h) */
  positiveTtlMs?: number
  /** TTL de fallos "no hay IP/país" (10 min) */
  negativeTtlMs?: number
  /** TTL de errores de red (1 min) */
  errorTtlMs?: number
  /** entradas máximas de caché (5000) */
  cacheSize?: number
  /** dominios pendientes máximos en cola; los excedentes devuelven cc null (500) */
  maxPending?: number
  /** reloj inyectable para tests */
  now?: () => number
}

const NONE: GeoResult = { cc: null, lat: null, lon: null, approx: false }
/** Reintento de apertura del mmdb si no existía (el usuario puede ejecutar fetch-geo con la app abierta). */
const LOCATOR_RETRY_MS = 60_000

export function createGeoService(opts: GeoOptions): GeoService {
  const now = opts.now ?? Date.now
  const positiveTtl = opts.positiveTtlMs ?? 6 * 3600_000
  const negativeTtl = opts.negativeTtlMs ?? 10 * 60_000
  const errorTtl = opts.errorTtlMs ?? 60_000
  const timeoutMs = opts.timeoutMs ?? 4000
  const cache = new TtlCache<GeoResult>(opts.cacheSize ?? 5000, now)
  const inflight = new Map<string, Promise<GeoResult>>()
  const queue = new TaskQueue(
    opts.concurrency ?? 4,
    Math.ceil(1000 / (opts.maxPerSecond ?? 8)),
    opts.maxPending ?? 500,
  ) // el límite de tasa usa el reloj real: `now` solo gobierna la caché
  let resolver: DnsResolver | null = opts.resolver ?? null
  let disposed = false

  // Locator: el inyectado, o el mmdb abierto de forma perezosa.
  let locator: IpLocator | null = opts.locator ?? null
  let locatorOpening: Promise<IpLocator | null> | null = null
  let locatorFailedAt = -Infinity
  async function getLocator(): Promise<IpLocator | null> {
    if (locator) return locator
    if (!opts.dbPath) return null
    if (locatorOpening) return locatorOpening
    if (now() - locatorFailedAt < LOCATOR_RETRY_MS) return null
    locatorOpening = createMmdbLocator(opts.dbPath)
      .then((l) => (locator = l))
      .catch(() => {
        locatorFailedAt = now()
        return null
      })
      .finally(() => {
        locatorOpening = null
      })
    return locatorOpening
  }

  /** Resuelve y ubica un dominio ya validado. Cachea y nunca lanza. */
  async function locate(domain: string): Promise<GeoResult> {
    const loc = await getLocator()
    if (!loc) return NONE // sin base no se toca la red
    const approx = isCdnDomain(domain)
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), timeoutMs)
    try {
      resolver ??= createDohResolver()
      const ips = (await resolver.resolve(domain, ctl.signal)).filter(isPublicIp)
      let cc: string | null = null
      for (const ip of ips) {
        cc = loc.country(ip)
        if (cc) break
      }
      const c = cc ? centroidOf(cc) : null
      if (!cc || !c) {
        cache.set(domain, NONE, negativeTtl)
        return NONE
      }
      const result: GeoResult = { cc, lat: c[0], lon: c[1], approx }
      cache.set(domain, result, positiveTtl)
      return result
    } catch {
      if (!disposed) cache.set(domain, NONE, errorTtl)
      return NONE
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    async lookup(raw: string): Promise<GeoResult> {
      try {
        if (!opts.enabled || disposed) return NONE
        const domain = normalizeDomain(String(raw))
        if (!isPublicDomain(domain)) return NONE
        const hit = cache.get(domain)
        if (hit) return hit
        const pending = inflight.get(domain)
        if (pending) return await pending
        // cola cancelada (dispose) o llena: sin resultado y sin cachear
        const p = queue.add(() => locate(domain)).catch(() => NONE)
        inflight.set(domain, p)
        try {
          return await p
        } finally {
          inflight.delete(domain)
        }
      } catch {
        return NONE
      }
    },
    dispose() {
      disposed = true
      queue.clear()
      cache.clear()
      resolver?.close?.()
    },
  }
}

/** Ruta (relativa a la raíz del proyecto) donde `scripts/fetch-geo.mjs` deja la base descomprimida. */
export const DEFAULT_DB_RELATIVE_PATH = 'data/geo/dbip-country-lite.mmdb'
