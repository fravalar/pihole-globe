import type { CategoryId, FeedEvent, Outcome, Sev } from '@shared/types'
import { COUNTRIES } from './catalog'
import { fillArcPath } from './geo'

/** Segmentos por arco y tope de arcos vivos (los buffers del globo se dimensionan con ellos). */
export const SEG = 28
export const MAX_ARCS = 300
/** ms que un arco ya llegado tarda en apagarse. */
export const FADE = 2600
/** Vida media (ms) de la "actividad reciente" de un país: decide lo rojo que se pinta su punto. */
const RECENT_TAU = 14000

export interface LatLon {
  lat: number
  lon: number
}

/** Parte de `GlobeFilter` (GlobeView.vue) que necesita el modelo. */
export interface ArcFilter {
  /** IPs de cliente LAN seleccionadas; vacío = sin filtro de cliente */
  clients: string[]
  category: CategoryId | null
  cc: string | null
}

/** Tono del arco: la categoría, o `severe` (acento) si sev >= 3. */
export type ArcTone = CategoryId | 'severe'
/** Tono del anillo de impacto: menta = bloqueada, neutro = permitida/caché, acento = grave que se coló. */
export type RingTone = 'blocked' | 'neutral' | 'severe'

export interface Arc {
  id: number
  cc: string
  from: LatLon
  category: CategoryId
  sev: Sev
  outcome: Outcome
  client: string
  tone: ArcTone
  ring: RingTone
  /** ms de simulación que dura el vuelo del cometa */
  travel: number
  /** ms de simulación desde que nació */
  age: number
  landed: boolean
  /** (SEG + 1) puntos xyz del recorrido, ya elevados */
  path: Float32Array
}

export interface CountryStat extends LatLon {
  cc: string
  count: number
  blocked: number
  /** actividad con caída exponencial */
  recent: number
}

export const arcTone = (category: CategoryId, sev: Sev): ArcTone => (sev >= 3 ? 'severe' : category)

export function ringTone(outcome: Outcome, sev: Sev): RingTone {
  if (outcome === 'blocked') return 'blocked'
  return sev >= 3 ? 'severe' : 'neutral'
}

/** Factor de visibilidad de un arco según el filtro: 0 oculto (cliente/categoría), 0.07 atenuado (otro país), 1 pleno. */
export const DIM_OTHER_CC = 0.07
export function arcVisibility(f: ArcFilter, a: Pick<Arc, 'client' | 'category' | 'cc'>): number {
  if (f.clients.length && !f.clients.includes(a.client)) return 0
  if (f.category && a.category !== f.category) return 0
  if (f.cc && a.cc !== f.cc) return DIM_OTHER_CC
  return 1
}

/** Igual que `arcVisibility`, pero estricto: true solo si el arco cumple los tres criterios. */
export const matchesFilter = (f: ArcFilter, a: Pick<Arc, 'client' | 'category' | 'cc'>): boolean =>
  arcVisibility(f, a) === 1

/** solo si nadie indica el destino (demo del globo): los ajustes del usuario mandan */
export const HOME_DEFAULT: LatLon = { lat: 0, lon: 0 }

/**
 * Modelo fino del globo: convierte FeedEvent en arcos (origen = geo del evento, destino = casa).
 * Sin geo o sin país no hay arco: solo suma al contador `unlocated`. Sin three ni DOM, apto para tests.
 */
export class GlobeModel {
  home: LatLon
  /** arcos vivos, el más antiguo primero */
  active: Arc[] = []
  /** llegadas aún sin consumir por la vista (dibuja el anillo) */
  impacts: Arc[] = []
  countries = new Map<string, CountryStat>()
  unlocated = 0
  /** consultas totales recibidas (ubicadas o no) */
  total = 0

  private pool: Arc[] = []
  private nextId = 1

  constructor(
    home: LatLon = HOME_DEFAULT,
    private rnd: () => number = Math.random,
  ) {
    this.home = { ...home }
    for (const c of COUNTRIES)
      this.countries.set(c.cc, {
        cc: c.cc,
        lat: c.lat,
        lon: c.lon,
        count: 0,
        blocked: 0,
        recent: 0,
      })
  }

  setHome(home: LatLon): void {
    this.home = { ...home }
    for (const a of this.active) fillArcPath(a.from, this.home, SEG, a.path)
  }

  /** Procesa un evento. Devuelve el arco creado o null si no tiene ubicación. */
  ingest(e: FeedEvent): Arc | null {
    this.total++
    const g = e.geo
    const cc = g?.cc ?? null
    if (!g || !cc) {
      this.unlocated++
      return null
    }
    const known = this.countries.get(cc)
    const lat = g.lat ?? known?.lat ?? null
    const lon = g.lon ?? known?.lon ?? null
    if (lat === null || lon === null) {
      this.unlocated++
      return null
    }

    let stat = known
    if (!stat) {
      stat = { cc, lat, lon, count: 0, blocked: 0, recent: 0 }
      this.countries.set(cc, stat)
    }
    stat.count++
    if (e.query.outcome === 'blocked') stat.blocked++
    stat.recent += 0.5 + e.sev * 0.3

    if (this.active.length >= MAX_ARCS) this.recycle(this.active.shift()!)
    const a = this.pool.pop() ?? ({ path: new Float32Array((SEG + 1) * 3) } as Arc)
    a.id = this.nextId++
    a.cc = cc
    a.from = { lat, lon }
    a.category = e.category
    a.sev = e.sev
    a.outcome = e.query.outcome
    a.client = e.query.client
    a.tone = arcTone(e.category, e.sev)
    a.ring = ringTone(e.query.outcome, e.sev)
    a.travel = 1700 + this.rnd() * 1300
    a.age = 0
    a.landed = false
    fillArcPath(a.from, this.home, SEG, a.path)
    this.active.push(a)
    return a
  }

  /** Avanza `dtMs` ms de simulación: aterriza arcos, caduca los apagados y enfría la actividad de los países. */
  update(dtMs: number): void {
    const decay = Math.exp(-dtMs / RECENT_TAU)
    for (const c of this.countries.values()) c.recent *= decay
    let keep = 0
    for (const a of this.active) {
      a.age += dtMs
      if (!a.landed && a.age >= a.travel) {
        a.landed = true
        this.impacts.push(a)
        if (this.impacts.length > 80) this.impacts.splice(0, this.impacts.length - 80)
      }
      if (a.age >= a.travel + FADE) this.recycle(a)
      else this.active[keep++] = a
    }
    this.active.length = keep
  }

  private recycle(a: Arc): void {
    const i = this.impacts.indexOf(a)
    if (i >= 0) this.impacts.splice(i, 1)
    this.pool.push(a)
  }

  /** Los `n` países con más consultas (solo los que tienen alguna). */
  topCountries(n: number): CountryStat[] {
    return [...this.countries.values()]
      .filter((c) => c.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, n)
  }
}
