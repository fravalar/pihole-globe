import { describe, expect, it } from 'vitest'
import type { CategoryId, FeedEvent, GeoResult, Outcome, Sev } from '@shared/types'
import {
  arcTone,
  arcVisibility,
  DIM_OTHER_CC,
  FADE,
  GlobeModel,
  matchesFilter,
  MAX_ARCS,
  ringTone,
  SEG,
} from './model'
import { fillArcPath, toXYZ } from './geo'

function ev(
  o: Partial<{
    cc: string | null
    lat: number | null
    lon: number | null
    geo: GeoResult | null
    category: CategoryId
    sev: Sev
    outcome: Outcome
    client: string
  }> = {},
): FeedEvent {
  const geo =
    o.geo !== undefined
      ? o.geo
      : {
          cc: o.cc === undefined ? 'US' : o.cc,
          lat: o.lat === undefined ? 37 : o.lat,
          lon: o.lon === undefined ? -122 : o.lon,
          approx: false,
        }
  return {
    query: {
      id: 1,
      time: 0,
      client: o.client ?? '192.168.1.10',
      clientName: null,
      domain: 'x.test',
      qtype: 'A',
      status: 'GRAVITY',
      outcome: o.outcome ?? 'allowed',
      replyMs: 1,
    },
    category: o.category ?? 'other',
    sev: o.sev ?? 1,
    geo,
  }
}

describe('mapeo FeedEvent a arco', () => {
  it('origen = geo del evento, destino = casa indicada', () => {
    const m = new GlobeModel({ lat: 39.47, lon: -0.38 })
    const a = m.ingest(ev({ lat: 35.7, lon: 139.7, cc: 'JP' }))!
    expect(a.from).toEqual({ lat: 35.7, lon: 139.7 })
    expect(a.cc).toBe('JP')
    expect(m.home).toEqual({ lat: 39.47, lon: -0.38 })
    // el último punto del recorrido está sobre la casa
    const end = toXYZ(39.47, -0.38, 1)
    const p = a.path.subarray(SEG * 3)
    expect(Math.hypot(p[0]! - end[0], p[1]! - end[1], p[2]! - end[2])).toBeLessThan(0.02)
  })

  it('home configurable', () => {
    const m = new GlobeModel({ lat: 10, lon: 20 })
    const a = m.ingest(ev())!
    m.setHome({ lat: -30, lon: 100 })
    const end = toXYZ(-30, 100, 1)
    const p = a.path.subarray(SEG * 3)
    expect(Math.hypot(p[0]! - end[0], p[1]! - end[1], p[2]! - end[2])).toBeLessThan(0.02)
  })

  it('sin geo o sin país: sin arco y suma a "sin ubicar"', () => {
    const m = new GlobeModel()
    expect(m.ingest(ev({ geo: null }))).toBeNull()
    expect(m.ingest(ev({ cc: null, lat: null, lon: null }))).toBeNull()
    expect(m.ingest(ev({ cc: 'ZZ', lat: null, lon: null }))).toBeNull()
    expect(m.unlocated).toBe(3)
    expect(m.active).toHaveLength(0)
    expect(m.total).toBe(3)
  })

  it('país conocido sin coordenadas usa el centroide del catálogo', () => {
    const m = new GlobeModel()
    const a = m.ingest(ev({ cc: 'FR', lat: null, lon: null }))!
    expect(a).not.toBeNull()
    expect(a.from.lat).toBeCloseTo(46.5)
  })

  it('cuenta consultas y bloqueadas por país, y registra países nuevos', () => {
    const m = new GlobeModel()
    m.ingest(ev({ cc: 'JP', outcome: 'blocked' }))
    m.ingest(ev({ cc: 'JP', outcome: 'allowed' }))
    m.ingest(ev({ cc: 'XX', lat: 1, lon: 2 }))
    expect(m.countries.get('JP')).toMatchObject({ count: 2, blocked: 1 })
    expect(m.countries.get('XX')).toMatchObject({ count: 1, lat: 1, lon: 2 })
    expect(m.topCountries(1)[0]!.cc).toBe('JP')
  })
})

describe('semántica de color', () => {
  it('arco: categoría, y acento solo con sev >= 3', () => {
    expect(arcTone('ads', 1)).toBe('ads')
    expect(arcTone('malware', 2)).toBe('malware')
    expect(arcTone('malware', 3)).toBe('severe')
    expect(arcTone('tracking', 4)).toBe('severe')
  })
  it('anillo: menta si bloqueada, neutro si pasa, acento si grave y pasa', () => {
    expect(ringTone('blocked', 1)).toBe('blocked')
    expect(ringTone('blocked', 4)).toBe('blocked')
    expect(ringTone('allowed', 1)).toBe('neutral')
    expect(ringTone('cached', 2)).toBe('neutral')
    expect(ringTone('allowed', 3)).toBe('severe')
  })
})

describe('filtros', () => {
  const a = { client: '192.168.1.10', category: 'ads' as CategoryId, cc: 'US' }
  const none = { clients: [] as string[], category: null, cc: null }
  it('sin filtro, todo visible', () => expect(arcVisibility(none, a)).toBe(1))
  it('cliente y categoría ocultan', () => {
    expect(arcVisibility({ ...none, clients: ['192.168.1.99'] }, a)).toBe(0)
    expect(arcVisibility({ ...none, category: 'malware' }, a)).toBe(0)
    expect(arcVisibility({ ...none, clients: [a.client], category: 'ads' }, a)).toBe(1)
    expect(arcVisibility({ ...none, clients: ['192.168.1.99', a.client] }, a)).toBe(1)
  })
  it('país atenúa los demás en vez de ocultarlos', () => {
    expect(arcVisibility({ ...none, cc: 'US' }, a)).toBe(1)
    expect(arcVisibility({ ...none, cc: 'JP' }, a)).toBe(DIM_OTHER_CC)
  })
  it('matchesFilter es estricto', () => {
    expect(matchesFilter({ ...none, cc: 'JP' }, a)).toBe(false)
    expect(matchesFilter({ ...none, cc: 'US', category: 'ads' }, a)).toBe(true)
  })
})

describe('vida de los arcos', () => {
  it('aterriza una vez, caduca tras el desvanecido y recicla', () => {
    const m = new GlobeModel(undefined, () => 0.5)
    const a = m.ingest(ev())!
    m.update(a.travel - 1)
    expect(m.impacts).toHaveLength(0)
    m.update(2)
    expect(m.impacts).toEqual([a])
    m.update(100)
    expect(m.impacts).toHaveLength(1)
    m.update(FADE)
    expect(m.active).toHaveLength(0)
    expect(m.impacts).toHaveLength(0)
    expect(m.ingest(ev())).toBe(a)
  })
  it('tope de arcos vivos: expulsa el más antiguo', () => {
    const m = new GlobeModel()
    const first = m.ingest(ev())!
    const firstId = first.id
    for (let i = 0; i < MAX_ARCS + 20; i++) m.ingest(ev())
    expect(m.active).toHaveLength(MAX_ARCS)
    expect(m.active.some((x) => x.id === firstId)).toBe(false)
  })
  it('la actividad reciente de un país decae', () => {
    const m = new GlobeModel()
    m.ingest(ev({ cc: 'JP' }))
    const r = m.countries.get('JP')!.recent
    m.update(14000)
    expect(m.countries.get('JP')!.recent).toBeLessThan(r * 0.4)
  })
})

describe('trayectoria', () => {
  it('es finita y se eleva sobre la superficie', () => {
    const out = new Float32Array((SEG + 1) * 3)
    fillArcPath({ lat: 0, lon: 0 }, { lat: 0, lon: 90 }, SEG, out)
    expect([...out].every(Number.isFinite)).toBe(true)
    const mid = SEG / 2
    expect(Math.hypot(out[mid * 3]!, out[mid * 3 + 1]!, out[mid * 3 + 2]!)).toBeGreaterThan(1.03)
  })
  it('origen == destino no genera NaN', () => {
    const out = new Float32Array((SEG + 1) * 3)
    fillArcPath({ lat: 10, lon: 10 }, { lat: 10, lon: 10 }, SEG, out)
    expect([...out].every(Number.isFinite)).toBe(true)
  })
})
