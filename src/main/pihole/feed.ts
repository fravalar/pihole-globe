import type { ConnectionState, FeedEvent, GeoResult } from '@shared/types'
import type { GeoService } from '../geo'
import { categorize } from '../categorize'
import { PiholeError, type PiholeClient, type PiholeQuery } from './client'

/** Lo que el feed necesita del cliente (facilita los tests). */
export type FeedClient = Pick<PiholeClient, 'recentQueries' | 'queriesAfter' | 'listNames'>

export interface PiholeFeedOptions {
  client: FeedClient
  geo: Pick<GeoService, 'lookup'>
  /** entrega un evento ya completo al renderer */
  emit: (e: FeedEvent) => void
  setState: (s: ConnectionState) => void
  /** ms entre sondeos (se lee en cada ciclo para respetar cambios de ajustes) */
  getPollMs: () => number
  /** espera máxima por la geo antes de emitir con geo null */
  geoTimeoutMs?: number
  /** consultas recientes que se emiten al arrancar para no empezar con el globo vacío */
  initialBackfill?: number
  /** tope de eventos por ciclo tras un corte largo (se descartan los más antiguos) */
  maxBurst?: number
  log?: (msg: string) => void
}

const MAX_BACKOFF_MS = 30_000
/** Tras un fallo de login no se insiste deprisa: Pi-hole limita los intentos (HTTP 429). */
const AUTH_BACKOFF_MS = 15_000

export class PiholeFeed {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  /** invalida resultados tardíos (geo) de una ejecución anterior */
  private generation = 0
  private lastId: number | null = null
  private lastTimeMs = 0
  private failures = 0
  private state: ConnectionState = 'idle'

  constructor(private readonly o: PiholeFeedOptions) {}

  start(): void {
    if (this.running) return
    this.running = true
    this.generation++
    this.lastId = null
    this.failures = 0
    this.setState('connecting')
    void this.tick(this.generation)
  }

  stop(): void {
    this.running = false
    this.generation++
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.setState('idle')
  }

  get isRunning(): boolean {
    return this.running
  }

  private setState(s: ConnectionState): void {
    if (s === this.state) return
    this.state = s
    this.o.setState(s)
  }

  private schedule(gen: number, ms: number): void {
    if (!this.running || gen !== this.generation) return
    this.timer = setTimeout(() => void this.tick(gen), ms)
  }

  private async tick(gen: number): Promise<void> {
    if (!this.running || gen !== this.generation) return
    try {
      const fresh = await this.fetchFresh()
      if (!this.running || gen !== this.generation) return
      this.failures = 0
      this.setState('ok')
      await this.dispatch(fresh, gen)
      this.schedule(gen, Math.max(500, this.o.getPollMs()))
    } catch (e) {
      if (!this.running || gen !== this.generation) return
      this.failures++
      const kind = e instanceof PiholeError ? e.kind : 'error'
      this.setState(kind)
      // Mensaje ya saneado por el cliente (sin contraseña ni sid).
      this.o.log?.(`sondeo fallido: ${e instanceof Error ? e.message : 'error desconocido'}`)
      this.schedule(gen, this.backoff(kind))
    }
  }

  private backoff(kind: ConnectionState): number {
    const base = Math.max(500, this.o.getPollMs())
    const exp = Math.min(MAX_BACKOFF_MS, base * 2 ** Math.min(this.failures, 8))
    const wait = kind === 'auth-failed' ? Math.max(AUTH_BACKOFF_MS, exp) : exp
    // jitter ±10 % para no sincronizar reintentos
    return Math.round(Math.min(MAX_BACKOFF_MS, wait) * (0.9 + Math.random() * 0.2))
  }

  private async fetchFresh(): Promise<PiholeQuery[]> {
    let fresh: PiholeQuery[]
    if (this.lastId === null) {
      // Primer ciclo: línea base + (opcional) un puñado de consultas recientes.
      const n = Math.max(1, this.o.initialBackfill ?? 25)
      const recent = await this.o.client.recentQueries(n)
      const newest = recent[recent.length - 1]
      this.lastId = newest ? newest.query.id : 0
      this.lastTimeMs = newest ? newest.query.time : Date.now() - 60_000
      return recent
    }
    fresh = await this.o.client.queriesAfter(this.lastId, this.lastTimeMs)
    const max = this.o.maxBurst ?? 300
    if (fresh.length > max) fresh = fresh.slice(fresh.length - max)
    for (const q of fresh) {
      if (q.query.id > this.lastId) this.lastId = q.query.id
      if (q.query.time > this.lastTimeMs) this.lastTimeMs = q.query.time
    }
    return fresh
  }

  /**
   * Categoriza y lanza la geolocalización SIN esperar a que termine: el sondeo sigue su curso y
   * cada evento sale cuando llega su geo o pasa `geoTimeoutMs` (entonces con geo null).
   */
  private async dispatch(items: PiholeQuery[], gen: number): Promise<void> {
    if (items.length === 0) return
    let lists = new Map<number, string>()
    // Pi-hole también envía list_id en consultas permitidas (p. ej. CACHE); solo vale si la bloqueó una lista Gravity.
    const byList = (i: PiholeQuery): boolean =>
      i.listId !== null && i.query.status.startsWith('GRAVITY')
    if (items.some(byList)) {
      try {
        lists = await this.o.client.listNames()
      } catch {
        // las listas solo afinan la categoría; sin ellas se sigue con heurística de dominio
      }
    }
    for (const item of items) {
      const { category, sev } = categorize({
        domain: item.query.domain,
        status: item.query.status,
        cname: item.cname,
        listName: byList(item) ? (lists.get(item.listId as number) ?? null) : null,
      })
      void this.withGeo(item.query.domain).then((geo) => {
        if (!this.running || gen !== this.generation) return
        this.o.emit({ query: item.query, category, sev, geo })
      })
    }
  }

  private withGeo(domain: string): Promise<GeoResult | null> {
    const timeoutMs = this.o.geoTimeoutMs ?? 1500
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), timeoutMs)
      this.o.geo.lookup(domain).then(
        (g) => {
          clearTimeout(t)
          resolve(g)
        },
        () => {
          clearTimeout(t)
          resolve(null)
        },
      )
    })
  }
}
