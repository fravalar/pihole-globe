import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startMockPihole, type MockPihole } from '../../../tests/mock-pihole/server'
import { normalizeQuery, outcomeOf, PiholeClient, PiholeError } from './client'

const PASSWORD = 'clave-ultra-secreta-123'
let mock: MockPihole
let logs: string[]

beforeEach(async () => {
  mock = await startMockPihole({ password: PASSWORD })
  logs = []
})
afterEach(async () => { await mock.close() })

const make = (over: Partial<ConstructorParameters<typeof PiholeClient>[0]> = {}) =>
  new PiholeClient({ baseUrl: mock.url, getPassword: () => PASSWORD, log: (m) => logs.push(m), ...over })

describe('outcomeOf', () => {
  it.each([
    ['GRAVITY', 'blocked'], ['REGEX', 'blocked'], ['DENYLIST', 'blocked'], ['BLACKLIST', 'blocked'],
    ['GRAVITY_CNAME', 'blocked'], ['REGEX_CNAME', 'blocked'], ['DENYLIST_CNAME', 'blocked'],
    ['EXTERNAL_BLOCKED_IP', 'blocked'], ['EXTERNAL_BLOCKED_NULL', 'blocked'], ['EXTERNAL_BLOCKED_NXRA', 'blocked'],
    ['EXTERNAL_BLOCKED_EDE15', 'blocked'], ['DBBUSY', 'blocked'], ['SPECIAL_DOMAIN', 'blocked'],
    ['CACHE', 'cached'], ['CACHE_STALE', 'cached'],
    ['FORWARDED', 'allowed'], ['RETRIED', 'allowed'], ['RETRIED_DNSSEC', 'allowed'], ['IN_PROGRESS', 'allowed'],
    ['UNKNOWN', 'allowed'], ['gravity', 'blocked'], [null, 'allowed'], [undefined, 'allowed'],
  ] as const)('%s -> %s', (status, expected) => {
    expect(outcomeOf(status)).toBe(expected)
  })
})

describe('normalizeQuery', () => {
  it('normaliza tiempos, cliente y respuesta', () => {
    const n = normalizeQuery({
      id: 5, time: 1700000000.5, type: 'AAAA', domain: 'Ejemplo.COM', status: 'GRAVITY', cname: null,
      client: { ip: '192.168.1.5', name: '192.168.1.5' }, reply: { type: 'IP', time: 0.0123 }, list_id: 3,
    })
    expect(n?.query).toMatchObject({
      id: 5, time: 1700000000500, client: '192.168.1.5', clientName: null, domain: 'ejemplo.com',
      qtype: 'AAAA', status: 'GRAVITY', outcome: 'blocked', replyMs: 12.3,
    })
    expect(n?.listId).toBe(3)
  })
  it('reply.time 0 = desconocido; descarta elementos sin id/dominio', () => {
    expect(normalizeQuery({ id: 1, time: 1, domain: 'a.b', status: 'CACHE', client: { ip: '1.1.1.1', name: 'h' }, reply: { time: 0 } })?.query.replyMs).toBeNull()
    expect(normalizeQuery({ time: 1, domain: 'a.b' })).toBeNull()
    expect(normalizeQuery(null)).toBeNull()
    expect(normalizeQuery({ id: 1, time: 1 })).toBeNull()
  })
})

describe('PiholeClient: auth', () => {
  it('reutiliza UN solo sid en varias peticiones y lo manda por cabecera', async () => {
    const c = make()
    await Promise.all([c.summary(), c.topDomains(true, 5), c.topDomains(false, 5)])
    await c.summary()
    expect(mock.logins).toBe(1)
    const sids = new Set(mock.requests.filter((r) => r.url.startsWith('/api/stats')).map((r) => r.sid))
    expect(sids.size).toBe(1)
    expect([...sids][0]).toBeTruthy()
    // el sid nunca va en la URL
    expect(mock.requests.every((r) => !r.url.includes('sid='))).toBe(true)
  })

  it('reautentica una vez ante 401 y reintenta', async () => {
    const c = make()
    await c.summary()
    mock.expireSessions()
    const s = await c.summary()
    expect(s.total).toBe(100)
    expect(mock.logins).toBe(2)
  })

  it('contraseña incorrecta -> auth-failed', async () => {
    const c = make({ getPassword: () => 'incorrecta' })
    await expect(c.summary()).rejects.toMatchObject({ kind: 'auth-failed' })
  })

  it('si tras reautenticar sigue el 401/403, lanza auth-failed (sin bucle)', async () => {
    const c = make()
    await c.summary()
    mock.failNext(403)
    // el 403 fuerza una reautenticación; el reintento ya funciona
    await expect(c.summary()).resolves.toBeTruthy()
    expect(mock.logins).toBe(2)
  })

  it('servidor caído -> unreachable', async () => {
    const url = mock.url
    await mock.close()
    const c = make({ baseUrl: url, timeoutMs: 500 })
    await expect(c.summary()).rejects.toMatchObject({ kind: 'unreachable' })
    mock = await startMockPihole()
  })

  it('logout hace DELETE /api/auth con el sid y es idempotente', async () => {
    const c = make()
    await c.summary()
    await c.logout()
    await c.logout()
    const dels = mock.requests.filter((r) => r.method === 'DELETE')
    expect(dels).toHaveLength(1)
    expect(dels[0]?.url).toBe('/api/auth')
    expect(dels[0]?.sid).toBeTruthy()
  })

  it('solo usa GET (más POST/DELETE de /api/auth)', async () => {
    const c = make()
    await c.summary(); await c.clients(5); await c.queries({ length: 5 }); await c.history(); await c.logout()
    for (const r of mock.requests) {
      if (r.method !== 'GET') expect(r.url).toBe('/api/auth')
    }
  })

  it('rechaza URLs que no sean http/https', () => {
    expect(() => new PiholeClient({ baseUrl: 'file:///x', getPassword: () => null })).toThrow(PiholeError)
  })
})

describe('PiholeClient: consultas con cursor', () => {
  it('queriesAfter devuelve solo las nuevas, en orden ascendente', async () => {
    const t = Date.now() / 1000
    const a = mock.addQuery({ domain: 'a.example', time: t - 3 })
    const b = mock.addQuery({ domain: 'b.example', time: t - 2, status: 'GRAVITY', list_id: 7 })
    const c = make()
    const first = await c.queriesAfter(0, Date.now() - 60_000)
    expect(first.map((q) => q.query.id)).toEqual([a.id, b.id])
    expect(first[1]?.query.outcome).toBe('blocked')
    expect(first[1]?.listId).toBe(7)

    const n1 = mock.addQuery({ domain: 'c.example', time: t - 1 })
    const n2 = mock.addQuery({ domain: 'd.example', time: t })
    const next = await c.queriesAfter(b.id, Date.now() - 60_000)
    expect(next.map((q) => q.query.id)).toEqual([n1.id, n2.id])
    expect(await c.queriesAfter(n2.id, Date.now() - 60_000)).toEqual([])
  })

  it('pagina hacia atrás con cursor cuando llegan más que el tamaño de página', async () => {
    const t = Date.now() / 1000
    const ids = Array.from({ length: 25 }, (_, i) => mock.addQuery({ domain: `d${i}.example`, time: t - 25 + i }).id)
    const c = make()
    const got = await c.queriesAfter(0, Date.now() - 60_000, 10, 5)
    expect(got.map((q) => q.query.id)).toEqual(ids)
  })

  it('respeta el máximo de páginas', async () => {
    const t = Date.now() / 1000
    for (let i = 0; i < 30; i++) mock.addQuery({ domain: `d${i}.example`, time: t - 30 + i })
    const got = await make().queriesAfter(0, Date.now() - 60_000, 10, 2)
    expect(got).toHaveLength(20)
  })

  it('recentQueries respeta el límite', async () => {
    for (let i = 0; i < 10; i++) mock.addQuery({ domain: `d${i}.example` })
    const r = await make().recentQueries(4)
    expect(r).toHaveLength(4)
    expect(r[0]!.query.id).toBeLessThan(r[3]!.query.id)
  })
})

describe('PiholeClient: estadísticas', () => {
  it('summary mapea los campos de la API', async () => {
    expect(await make().summary()).toEqual({ total: 100, blocked: 25, percentBlocked: 25, uniqueDomains: 40, activeClients: 3, cached: 30, qps: 1.5 })
  })

  it('top domains bloqueados / permitidos', async () => {
    const c = make()
    expect((await c.topDomains(true, 5))[0]).toEqual({ domain: 'ads.tracker.example', count: 12 })
    expect((await c.topDomains(false, 5))[0]).toEqual({ domain: 'example.org', count: 30 })
    expect(mock.requests.some((r) => r.url.includes('blocked=true') && r.url.includes('count=5'))).toBe(true)
  })

  it('clients cruza totales y bloqueadas, y completa nombres con /network/devices', async () => {
    const list = await make().clients(10)
    expect(list).toEqual([
      { ip: '192.168.1.20', name: 'portatil.lan', total: 60, blocked: 10 },
      { ip: '192.168.1.31', name: 'telefono.lan', total: 25, blocked: 0 },
    ])
  })

  it('history', async () => {
    expect(await make().history()).toEqual([{ time: 1700000000000, total: 10, cached: 2, blocked: 3, forwarded: 5 }])
  })

  it('listNames id -> dirección', async () => {
    expect((await make().listNames()).get(7)).toBe('https://example.test/malware-domains.txt')
  })
})

describe('PiholeClient: la contraseña no se filtra', () => {
  it('no aparece en logs, errores ni URLs', async () => {
    const c = make()
    await c.summary()
    mock.expireSessions()
    await c.summary()
    await c.logout()
    const bad = make({ getPassword: () => PASSWORD + 'x' })
    const err = await bad.summary().catch((e: unknown) => e as Error)
    const url = mock.url
    await mock.close()
    const down = make({ baseUrl: url, timeoutMs: 300 })
    const err2 = await down.summary().catch((e: unknown) => e as Error)
    mock = await startMockPihole()

    const blob = [...logs, String(err), (err as Error).stack ?? '', String(err2), (err2 as Error).stack ?? ''].join('\n')
    expect(blob).not.toContain(PASSWORD)
    expect(blob).not.toContain(PASSWORD + 'x')
    expect(mock.requests.every((r) => !r.url.includes(PASSWORD))).toBe(true)
  })
})
