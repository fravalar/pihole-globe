import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionState, FeedEvent, GeoResult } from '@shared/types'
import { PiholeError, type PiholeQuery } from './client'
import { PiholeFeed, type FeedClient } from './feed'

const pq = (
  id: number,
  domain: string,
  over: Partial<PiholeQuery['query']> = {},
  listId: number | null = null,
): PiholeQuery => ({
  query: {
    id,
    time: 1_700_000_000_000 + id * 1000,
    client: '192.168.1.2',
    clientName: null,
    domain,
    qtype: 'A',
    status: 'FORWARDED',
    outcome: 'allowed',
    replyMs: 10,
    ...over,
  },
  cname: null,
  listId,
})

const GEO: GeoResult = { cc: 'US', lat: 37, lon: -122, approx: false }

function setup(
  opts: { geo?: (d: string) => Promise<GeoResult>; client?: Partial<FeedClient> } = {},
) {
  const events: FeedEvent[] = []
  const states: ConnectionState[] = []
  const client: FeedClient = {
    recentQueries: vi.fn<FeedClient['recentQueries']>(async () => [
      pq(1, 'a.example'),
      pq(2, 'b.example'),
    ]),
    queriesAfter: vi.fn<FeedClient['queriesAfter']>(async () => []),
    listNames: vi.fn<FeedClient['listNames']>(async () => new Map<number, string>()),
    ...opts.client,
  }
  const feed = new PiholeFeed({
    client,
    geo: { lookup: opts.geo ?? (async () => GEO) },
    emit: (e) => events.push(e),
    setState: (s) => states.push(s),
    getPollMs: () => 1000,
    geoTimeoutMs: 200,
  })
  return { feed, events, states, client }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PiholeFeed', () => {
  it('arranca: connecting -> ok y emite el backfill con categoría y geo', async () => {
    const { feed, events, states } = setup()
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    expect(states).toEqual(['connecting', 'ok'])
    expect(events.map((e) => e.query.id)).toEqual([1, 2])
    expect(events[0]).toMatchObject({ category: 'other', sev: 1, geo: GEO })
    feed.stop()
  })

  it('en cada sondeo pide solo lo posterior al último id visto', async () => {
    const { feed, events, client } = setup()
    vi.mocked(client.queriesAfter).mockResolvedValueOnce([
      pq(3, 'securepubads.g.doubleclick.net', { status: 'GRAVITY', outcome: 'blocked' }),
    ])
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    await vi.advanceTimersByTimeAsync(1000)
    expect(client.queriesAfter).toHaveBeenCalledWith(2, expect.any(Number))
    expect(events.at(-1)).toMatchObject({ category: 'ads', query: { id: 3, outcome: 'blocked' } })
    await vi.advanceTimersByTimeAsync(1000)
    expect(client.queriesAfter).toHaveBeenLastCalledWith(3, expect.any(Number))
    feed.stop()
  })

  it('no bloquea el sondeo esperando la geo: emite con geo null tras el timeout', async () => {
    const { feed, events, client } = setup({ geo: () => new Promise(() => {}) })
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    expect(events).toHaveLength(0)
    // el siguiente sondeo ocurre aunque la geo siga colgada
    await vi.advanceTimersByTimeAsync(1000)
    expect(client.queriesAfter).toHaveBeenCalled()
    expect(events.length).toBeGreaterThan(0)
    expect(events.every((e) => e.geo === null)).toBe(true)
    feed.stop()
  })

  it('si la geo lanza, emite con geo null', async () => {
    const { feed, events } = setup({
      geo: async () => {
        throw new Error('x')
      },
    })
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    expect(events.map((e) => e.geo)).toEqual([null, null])
    feed.stop()
  })

  it('usa el nombre de la lista Gravity para categorizar', async () => {
    const { feed, events } = setup({
      client: {
        recentQueries: vi.fn<FeedClient['recentQueries']>(async () => [
          pq(1, 'xk3j9.example', { status: 'GRAVITY', outcome: 'blocked' }, 7),
        ]),
        listNames: vi.fn<FeedClient['listNames']>(
          async () => new Map([[7, 'https://urlhaus.abuse.ch/hostfile/']]),
        ),
      },
    })
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    expect(events[0]).toMatchObject({ category: 'malware', sev: 4 })
    feed.stop()
  })

  it('ignora el list_id de consultas permitidas (CACHE) al categorizar', async () => {
    const listNames = vi.fn<FeedClient['listNames']>(
      async () => new Map([[132, 'https://openphish.com/feed.txt']]),
    )
    const { feed, events } = setup({
      client: {
        recentQueries: vi.fn<FeedClient['recentQueries']>(async () => [
          pq(1, 'a.root-servers.net', { status: 'CACHE', outcome: 'allowed' }, 132),
        ]),
        listNames,
      },
    })
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    expect(events[0]).toMatchObject({ category: 'other', sev: 1 })
    expect(listNames).not.toHaveBeenCalled()
    feed.stop()
  })

  it('errores: unreachable con backoff creciente y recuperación a ok', async () => {
    const queriesAfter = vi
      .fn<FeedClient['queriesAfter']>()
      .mockRejectedValueOnce(new PiholeError('unreachable', 'x'))
      .mockRejectedValueOnce(new PiholeError('unreachable', 'x'))
      .mockResolvedValue([])
    const { feed, states } = setup({ client: { queriesAfter } })
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    await vi.advanceTimersByTimeAsync(1100) // el primer sondeo falla
    expect(states).toEqual(['connecting', 'ok', 'unreachable'])
    await vi.advanceTimersByTimeAsync(1000) // backoff (~2 s) aún no cumplido
    expect(queriesAfter).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(queriesAfter.mock.calls.length).toBeGreaterThanOrEqual(3)
    expect(states.at(-1)).toBe('ok')
    feed.stop()
  })

  it('auth-failed se refleja en el estado y espera bastante antes de reintentar', async () => {
    const recentQueries = vi
      .fn<FeedClient['recentQueries']>()
      .mockRejectedValue(new PiholeError('auth-failed', 'x', 401))
    const { feed, states } = setup({ client: { recentQueries } })
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    expect(states).toEqual(['connecting', 'auth-failed'])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(recentQueries).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(recentQueries).toHaveBeenCalledTimes(2)
    feed.stop()
  })

  it('stop() detiene el sondeo, pasa a idle y descarta eventos tardíos', async () => {
    let resolveGeo: (g: GeoResult) => void = () => {}
    const { feed, events, states, client } = setup({
      geo: () =>
        new Promise((r) => {
          resolveGeo = r
        }),
    })
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    feed.stop()
    resolveGeo(GEO)
    await vi.advanceTimersByTimeAsync(5000)
    expect(events).toHaveLength(0)
    expect(states.at(-1)).toBe('idle')
    expect(client.queriesAfter).not.toHaveBeenCalled()
  })

  it('limita el volumen por ciclo tras un corte largo', async () => {
    const burst = Array.from({ length: 500 }, (_, i) => pq(10 + i, `d${i}.example`))
    const { feed, events, client } = setup()
    vi.mocked(client.queriesAfter).mockResolvedValueOnce(burst)
    feed.start()
    await vi.advanceTimersByTimeAsync(10)
    events.length = 0
    await vi.advanceTimersByTimeAsync(1000)
    expect(events).toHaveLength(300)
    expect(events.at(-1)?.query.id).toBe(509)
    feed.stop()
  })
})
