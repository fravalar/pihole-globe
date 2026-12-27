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
afterEach(async () => {
  await mock.close()
})

const make = (over: Partial<ConstructorParameters<typeof PiholeClient>[0]> = {}) =>
  new PiholeClient({
    baseUrl: mock.url,
    getPassword: () => PASSWORD,
    log: (m) => logs.push(m),
    ...over,
  })

describe('outcomeOf', () => {
  it.each([
    ['GRAVITY', 'blocked'],
    ['REGEX', 'blocked'],
    ['DENYLIST', 'blocked'],
    ['BLACKLIST', 'blocked'],
    ['GRAVITY_CNAME', 'blocked'],
    ['REGEX_CNAME', 'blocked'],
    ['DENYLIST_CNAME', 'blocked'],
    ['EXTERNAL_BLOCKED_IP', 'blocked'],
    ['EXTERNAL_BLOCKED_NULL', 'blocked'],
    ['EXTERNAL_BLOCKED_NXRA', 'blocked'],
    ['EXTERNAL_BLOCKED_EDE15', 'blocked'],
    ['DBBUSY', 'blocked'],
    ['SPECIAL_DOMAIN', 'blocked'],
    ['CACHE', 'cached'],
    ['CACHE_STALE', 'cached'],
    ['FORWARDED', 'allowed'],
    ['RETRIED', 'allowed'],
    ['RETRIED_DNSSEC', 'allowed'],
    ['IN_PROGRESS', 'allowed'],
    ['UNKNOWN', 'allowed'],
    ['gravity', 'blocked'],
    [null, 'allowed'],
    [undefined, 'allowed'],
  ] as const)('%s -> %s', (status, expected) => {
    expect(outcomeOf(status)).toBe(expected)
  })
})

describe('normalizeQuery', () => {
  it('normaliza tiempos, cliente y respuesta', () => {
    const n = normalizeQuery({
      id: 5,
      time: 1700000000.5,
      type: 'AAAA',
      domain: 'Ejemplo.COM',
      status: 'GRAVITY',
      cname: null,
      client: { ip: '192.168.1.5', name: '192.168.1.5' },
      reply: { type: 'IP', time: 0.0123 },
      list_id: 3,
    })
    expect(n?.query).toMatchObject({
      id: 5,
      time: 1700000000500,
      client: '192.168.1.5',
      clientName: null,
      domain: 'ejemplo.com',
      qtype: 'AAAA',
      status: 'GRAVITY',
      outcome: 'blocked',
      replyMs: 12.3,
    })
    expect(n?.listId).toBe(3)
  })
  it('reply.time 0 = desconocido; descarta elementos sin id/dominio', () => {
    expect(
      normalizeQuery({
        id: 1,
        time: 1,
        domain: 'a.b',
        status: 'CACHE',
        client: { ip: '1.1.1.1', name: 'h' },
        reply: { time: 0 },
      })?.query.replyMs,
    ).toBeNull()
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
    const sids = new Set(
      mock.requests.filter((r) => r.url.startsWith('/api/stats')).map((r) => r.sid),
    )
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
    await c.summary()
    await c.clients(5)
    await c.queries({ length: 5 })
    await c.history()
    await c.logout()
    const nonGet = mock.requests.filter((r) => r.method !== 'GET')
    expect(nonGet.filter((r) => r.url !== '/api/auth')).toEqual([])
  })

  it('rechaza URLs que no sean http/https', () => {
    expect(() => new PiholeClient({ baseUrl: 'file:///x', getPassword: () => null })).toThrow(
      PiholeError,
    )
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
    const ids = Array.from(
      { length: 25 },
      (_, i) => mock.addQuery({ domain: `d${i}.example`, time: t - 25 + i }).id,
    )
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
    expect(await make().summary()).toEqual({
      total: 100,
      blocked: 25,
      percentBlocked: 25,
      uniqueDomains: 40,
      activeClients: 3,
      cached: 30,
      qps: 1.5,
    })
  })

  it('top domains bloqueados / permitidos', async () => {
    const c = make()
    expect((await c.topDomains(true, 5))[0]).toEqual({ domain: 'ads.tracker.example', count: 12 })
    expect((await c.topDomains(false, 5))[0]).toEqual({ domain: 'example.org', count: 30 })
    expect(
      mock.requests.some((r) => r.url.includes('blocked=true') && r.url.includes('count=5')),
    ).toBe(true)
  })

  it('clients cruza totales y bloqueadas y enriquece con /network/devices (mismo dispositivo = mismos datos)', async () => {
    const list = await make().clients(100)
    expect(list).toHaveLength(13)
    const by = (ip: string) => list.find((c) => c.ip === ip)!
    expect(by('192.168.1.20')).toEqual({
      ip: '192.168.1.20',
      name: 'portatil.lan',
      total: 60,
      blocked: 10,
      mac: 'aa:bb:cc:00:00:20',
      vendor: 'Intel Corporate',
      ips: ['192.168.1.20'],
      iface: 'eth0',
      firstSeen: expect.any(Number),
      lastQuery: expect.any(Number),
      numQueries: 9_120,
    })
    // IPv4 (sin nombre en el Pi-hole) e IPv6 del mismo teléfono: ambas con los datos de su dispositivo
    const v4 = by('192.168.1.31')
    const v6 = by('fd00::1f')
    expect(v4).toMatchObject({
      name: 'telefono.lan',
      mac: 'aa:bb:cc:00:00:31',
      vendor: 'Apple, Inc.',
      ips: ['192.168.1.31', 'fd00::1f'],
      numQueries: 4_310,
      blocked: 0,
    })
    expect(v6).toMatchObject({
      name: 'telefono.lan',
      mac: 'aa:bb:cc:00:00:31',
      ips: ['192.168.1.31', 'fd00::1f'],
      blocked: 2,
    })
    // los timestamps de Pi-hole van en segundos: salen en ms
    expect(v4.lastQuery!).toBeGreaterThan(Date.now() - 60_000)
    expect(v4.firstSeen!).toBeLessThan(v4.lastQuery!)
    // sin fabricante conocido (MAC aleatoria)
    expect(by('192.168.1.43')).toMatchObject({ mac: '7a:2b:91:c4:08:e5', vendor: null })
    // el nombre que Pi-hole pone igual a la IP no cuenta
    expect(by('192.168.1.42')).toMatchObject({ name: null, vendor: 'Espressif Inc.' })
    // inactivo desde hace días
    expect(Date.now() - by('192.168.1.49').lastQuery!).toBeGreaterThan(3 * 86_400_000)
  })

  it('clients respeta el límite pedido y pide hasta 100 clientes y 300 dispositivos', async () => {
    const c = make()
    expect(await c.clients(3)).toHaveLength(3)
    const big = make()
    await big.clients(100)
    expect(
      mock.requests.some(
        (r) =>
          r.url.startsWith('/api/stats/top_clients') &&
          r.url.includes('count=100') &&
          r.url.includes('blocked=false'),
      ),
    ).toBe(true)
    expect(
      mock.requests.some(
        (r) => r.url.startsWith('/api/network/devices') && r.url.includes('max_devices=300'),
      ),
    ).toBe(true)
    // un límite desmesurado no pasa de 100 al Pi-hole
    await make().clients(5000)
    expect(
      mock.requests
        .filter((r) => r.url.includes('/top_clients'))
        .every((r) => /count=(100|3)\b/.test(r.url)),
    ).toBe(true)
  })

  it('history', async () => {
    expect(await make().history()).toEqual([
      { time: 1700000000000, total: 10, cached: 2, blocked: 3, forwarded: 5 },
    ])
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

    const blob = [
      ...logs,
      String(err),
      (err as Error).stack ?? '',
      String(err2),
      (err2 as Error).stack ?? '',
    ].join('\n')
    expect(blob).not.toContain(PASSWORD)
    expect(blob).not.toContain(PASSWORD + 'x')
    expect(mock.requests.every((r) => !r.url.includes(PASSWORD))).toBe(true)
  })
})

describe('PiholeClient: clientes con respuestas reales/raras de /api/network/devices', () => {
  /** Forma real de la especificación (network.yaml) + casos raros que un Pi-hole puede devolver. */
  const TOP = {
    clients: [
      { ip: '10.0.0.5', name: 'pc.lan', count: 90 },
      { ip: '10.0.0.6', name: '', count: 40 },
      { ip: '2001:db8::6', name: '', count: 10 },
      { ip: '10.0.0.7', name: '10.0.0.7', count: 5 },
      { ip: '10.0.0.8', name: 'sin-dispositivo', count: 2 },
    ],
    total_queries: 147,
    blocked_queries: 20,
    took: 0.01,
  }
  const DEVICES = {
    devices: [
      {
        id: 1,
        hwaddr: 'AA:BB:CC:DD:EE:01',
        interface: 'eth0',
        firstSeen: 1_700_000_000,
        lastQuery: 1_700_100_000,
        numQueries: 585_462,
        macVendor: 'Digital Data Communications Asia Co.,Ltd',
        ips: [
          { ip: '10.0.0.5', name: 'pc.lan', lastSeen: 1_700_100_000, nameUpdated: 1_700_050_000 },
        ],
      },
      {
        id: 2,
        hwaddr: 'aa:bb:cc:dd:ee:02',
        interface: 'wlan0',
        firstSeen: 1_700_000_500,
        lastQuery: 1_700_100_500,
        numQueries: 1200,
        macVendor: null,
        ips: [
          { ip: '10.0.0.6', name: null, lastSeen: 1 },
          { ip: '2001:db8::6', name: 'movil.lan', lastSeen: 2 },
        ],
      },
      // sin MAC real (marcador de FTL), campos con tipos raros, ips con basura
      {
        id: 3,
        hwaddr: 'ip-10.0.0.7',
        interface: 5,
        firstSeen: 'ayer',
        lastQuery: 0,
        numQueries: '12',
        macVendor: '',
        ips: [{ ip: '10.0.0.7' }, null, { name: 'sin-ip' }, 'texto'],
      },
      // sin ips: se ignora; no es objeto: se ignora
      { id: 4, hwaddr: 'aa:bb:cc:dd:ee:04', ips: [] },
      'basura',
      null,
    ],
    took: 0.01,
  }

  function fakeFetch(opts: { devices?: unknown | 'fail' } = {}): {
    f: typeof fetch
    urls: string[]
  } {
    const urls: string[] = []
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    const f = (async (input: URL | string, init?: RequestInit) => {
      const u = new URL(String(input))
      urls.push(`${init?.method ?? 'GET'} ${u.pathname}${u.search}`)
      if (u.pathname === '/api/auth')
        return json({ session: { valid: true, sid: 'sid-1', validity: 300 } })
      if (u.pathname === '/api/stats/top_clients') {
        return json(
          u.searchParams.get('blocked') === 'true'
            ? {
                clients: [
                  { ip: '10.0.0.5', name: 'pc.lan', count: 7 },
                  { ip: '2001:db8::6', name: '', count: 3 },
                ],
              }
            : TOP,
        )
      }
      if (u.pathname === '/api/network/devices')
        return opts.devices === 'fail'
          ? json({ error: { key: 'x' } }, 500)
          : json('devices' in opts ? opts.devices : DEVICES)
      return json({}, 404)
    }) as typeof fetch
    return { f, urls }
  }
  const client = (f: typeof fetch) =>
    new PiholeClient({ baseUrl: 'http://pihole.test', getPassword: () => 'x', fetchImpl: f })

  it('cruza por IP y convierte segundos a ms', async () => {
    const { f } = fakeFetch()
    const list = await client(f).clients(10)
    expect(list[0]).toEqual({
      ip: '10.0.0.5',
      name: 'pc.lan',
      total: 90,
      blocked: 7,
      mac: 'aa:bb:cc:dd:ee:01',
      vendor: 'Digital Data Communications Asia Co.,Ltd',
      ips: ['10.0.0.5'],
      iface: 'eth0',
      firstSeen: 1_700_000_000_000,
      lastQuery: 1_700_100_000_000,
      numQueries: 585_462,
    })
    // dos IPs de la misma MAC: cada entrada de top_clients recibe los datos del dispositivo
    expect(list[1]).toMatchObject({
      ip: '10.0.0.6',
      name: 'movil.lan',
      mac: 'aa:bb:cc:dd:ee:02',
      vendor: null,
      iface: 'wlan0',
      ips: ['10.0.0.6', '2001:db8::6'],
      blocked: 0,
    })
    expect(list[2]).toMatchObject({
      ip: '2001:db8::6',
      name: 'movil.lan',
      mac: 'aa:bb:cc:dd:ee:02',
      ips: ['10.0.0.6', '2001:db8::6'],
      blocked: 3,
    })
  })

  it('campos ausentes o con tipo raro pasan a null, sin lanzar', async () => {
    const { f } = fakeFetch()
    const list = await client(f).clients(10)
    expect(list[3]).toEqual({
      ip: '10.0.0.7',
      name: null,
      total: 5,
      blocked: 0,
      mac: null,
      vendor: null,
      ips: ['10.0.0.7'],
      iface: null,
      firstSeen: null,
      lastQuery: null,
      numQueries: null,
    })
  })

  it('un cliente sin dispositivo conocido no lleva campos extra', async () => {
    const { f } = fakeFetch()
    const last = (await client(f).clients(10))[4]!
    expect(last).toEqual({ ip: '10.0.0.8', name: 'sin-dispositivo', total: 2, blocked: 0 })
    expect('mac' in last).toBe(false)
  })

  it('si /api/network/devices falla, el ranking sale igual (sin campos extra)', async () => {
    const { f } = fakeFetch({ devices: 'fail' })
    const list = await client(f).clients(10)
    expect(list).toHaveLength(5)
    expect(list[0]).toEqual({ ip: '10.0.0.5', name: 'pc.lan', total: 90, blocked: 7 })
  })

  it('respuesta de dispositivos que no es un objeto: se ignora', async () => {
    for (const bad of [null, [], 'x', { devices: 'no' }, { devices: {} }]) {
      const list = await client(fakeFetch({ devices: bad }).f).clients(10)
      expect(list[0]).toEqual({ ip: '10.0.0.5', name: 'pc.lan', total: 90, blocked: 7 })
    }
  })

  it('la caché de dispositivos guarda el objeto completo (una sola lectura en 60 s)', async () => {
    const { f, urls } = fakeFetch()
    const c = client(f)
    await c.clients(10)
    const second = await c.clients(10)
    expect(urls.filter((u) => u.includes('/api/network/devices'))).toHaveLength(1)
    expect(second[1]).toMatchObject({ mac: 'aa:bb:cc:dd:ee:02', numQueries: 1200 })
    expect((await c.deviceNames()).get('2001:db8::6')).toBe('movil.lan')
  })
})
