/**
 * Contrato entre el store (rama feature/clientes-filtro) y la UI (rama feature/clientes-ui).
 * Los nombres y formas de aquí son fijos: si hace falta cambiarlos, se avisa al coordinador.
 *
 * API que el store `useFeedStore()` DEBE exponer (la UI la consume tal cual):
 *
 *  Filtro (reemplaza a `filter.client: string | null`):
 *   - `filter.clients: string[]`            IPs seleccionadas (vacío = todos). Un dispositivo con varias IPs
 *                                            (misma MAC) se selecciona entero: `toggleClient` añade/quita todas sus `ips`.
 *   - `toggleClient(ip: string, additive?: boolean)`  additive=false: selección única (o deselecciona si ya era la única);
 *                                            additive=true (Ctrl/Mayús/casilla): añade o quita sin tocar el resto.
 *   - `setClients(ips: string[])`, `clearClients()`, `isClientSelected(ip: string): boolean`
 *   - `hasFilter` incluye clientes; `clearFilters()` los limpia.
 *
 *  Lista de clientes (para el panel):
 *   - `clientQuery: Ref<string>`            búsqueda: IP, nombre, MAC o fabricante, sin distinguir mayúsculas
 *   - `clientSort: Ref<ClientSort>`         por defecto 'queries'
 *   - `clientSortDir: Ref<'asc'|'desc'>`    por defecto 'desc'
 *   - `clientRows: ComputedRef<ClientRow[]>`  TODOS los clientes conocidos tras buscar y ordenar (sin recortar)
 *   - `clientsTotal: ComputedRef<number>`   nº de clientes conocidos antes de buscar
 *   - `selectedClients: ComputedRef<ClientRow[]>`
 *   - `clientDetail(ip: string): ClientDetail | null`   instantánea del cliente (para el cajón de detalle)
 *
 *  Vista filtrada: todo lo que pinta un panel debe salir de aquí, y con `filter.clients` vacío
 *  equivale a los datos globales. Con clientes seleccionados se calcula con los eventos de la sesión
 *  de esos clientes (acumuladores por cliente), salvo `viewSummary`, que usa los totales de Pi-hole del cliente.
 *   - `viewSummary: ComputedRef<ViewStats | null>`
 *   - `viewCatCounts: Record<CategoryId, number>` · `viewSevCounts: [n,n,n,n]` · `viewQps: number[]` · `viewQpsNow: number`
 *   - `viewTopBlocked: TopDomain[]` · `viewTopAllowed: TopDomain[]`
 *   - `viewThreat: { score: number; level: 1|2|3|4|5 }`
 *   - `filteredLive` ya respeta clientes + categoría + país (como hoy).
 *
 *  Globo: `GlobeView` recibe `clients: string[]` en lugar de `client: string | null`.
 *
 *  Detalle: `openClient(ip: string | null)` / `openedClient: ShallowRef<string | null>` abren/cierran el cajón de cliente.
 */
import type { CategoryId, ClientStat, FeedEvent } from '../../../shared/types'

export type ClientSort = 'queries' | 'blocked' | 'pct' | 'recent' | 'name'

/** Un cliente de la lista: lo que dice Pi-hole + lo medido en esta sesión. */
export interface ClientRow extends ClientStat {
  /** = ip; clave estable para v-for */
  key: string
  /** name || ip */
  label: string
  /** % bloqueadas 0..100 (según Pi-hole) */
  pct: number
  selected: boolean
  /** eventos vistos en esta sesión */
  live: number
  liveBlocked: number
  /** categoría dominante de la sesión (null si no hay eventos) */
  topCategory: CategoryId | null
  /** consultas/s de los últimos 30 s en esta sesión (para el sparkline) */
  spark: number[]
  /** hay consulta en los últimos 60 s */
  active: boolean
}

export interface ClientDetail {
  row: ClientRow
  /** por CategoryId en orden ads, tracking, malware, telemetry, other */
  cats: number[]
  /** severidad 1..4 */
  sev: [number, number, number, number]
  /** consultas/s, 30 s */
  series: number[]
  domains: { domain: string; n: number; b: number }[]
  qtypes: { qtype: string; n: number }[]
  countries: { cc: string; n: number }[]
  recent: FeedEvent[]
}

export interface ViewStats {
  total: number
  blocked: number
  percentBlocked: number
  uniqueDomains: number
  /** clientes que entran en la vista */
  clients: number
  qps: number
  /** true si viene de los totales de Pi-hole; false si se estima con eventos de la sesión */
  fromPihole: boolean
}
