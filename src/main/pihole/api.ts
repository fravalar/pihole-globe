import type { ClientStat, PiholeApiVersion, Summary, TopDomain } from '@shared/types'
import type { PiholeQuery } from './client'

/**
 * Contrato común de los clientes de Pi-hole (solo lectura). Lo implementan:
 *  - `PiholeClient`   (v6, /api/*)               -> client.ts
 *  - `PiholeV5Client` (v5, /admin/api.php)       -> clientV5.ts   (rama feature/pihole-v5)
 * `PiholeFeed` y `PiholeService` solo dependen de esta interfaz.
 */
export interface PiholeApi {
  readonly kind: PiholeApiVersion
  /** comprueba conexión + credenciales; lanza PiholeError */
  ping(): Promise<void>
  /** las N consultas más recientes, orden ascendente */
  recentQueries(limit: number): Promise<PiholeQuery[]>
  /** consultas con id > afterId (id sintético en v5), orden ascendente */
  queriesAfter(
    afterId: number,
    sinceMs: number,
    pageSize?: number,
    maxPages?: number,
  ): Promise<PiholeQuery[]>
  /** id de lista Gravity -> dirección; en v5 siempre vacío */
  listNames(): Promise<Map<number, string>>
  summary(): Promise<Summary>
  topDomains(blocked: boolean, limit: number): Promise<TopDomain[]>
  clients(limit: number): Promise<ClientStat[]>
  /** cierra la sesión en el Pi-hole; nunca lanza (no-op en v5) */
  logout(): Promise<void>
}

/** Dependencias comunes al construir un cliente (todas opcionales salvo la contraseña). */
export interface PiholeApiOptions {
  baseUrl: string
  getPassword: () => string | null | Promise<string | null>
  /** p. ej. `session.fetch` de la sesión con huella fijada (tls.ts); por defecto `fetch` global */
  fetchImpl?: typeof fetch
  timeoutMs?: number
  /** log sin datos sensibles (nunca URLs con token ni contraseñas) */
  log?: (msg: string) => void
}
