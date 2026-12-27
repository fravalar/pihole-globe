import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PiholeError } from './client'
import { normalizeV5Row, PiholeV5Client, v5Token, V5_STATUS } from './clientV5'
import { createPiholeApi } from './factory'

const PASSWORD = 'clave-ultra-secreta-123'
const TOKEN = v5Token(PASSWORD)

interface Mock {
  url: string
  /** filas de getAllQueries: [ts, tipo, dominio, cliente, estado, ...] */
  rows: unknown[][]
  /** exige auth (token correcto) en los endpoints protegidos */
  requireAuth: boolean
  /** auth fallida responde 200 + `[]` (true) o HTTP 401 (false) */
  emptyOnUnauth: boolean
  /** getAllQueries sin auth responde `{data:[]}` en vez de `[]` */
  dataEmptyOnUnauth: boolean
  /** respuesta de api_db.php?network (undefined = 404, como un Pi-hole sin base de datos) */
  network?: unknown
  requests: string[]
  close: () => Promise<void>
}

async function startMock(): Promise<Mock> {
  const m: Mock = {
    url: '',
    rows: [],
    requireAuth: true,
    emptyOnUnauth: true,
    dataEmptyOnUnauth: false,
    requests: [],
    close: async () => {},
  }
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const u = new URL(req.url ?? '/', 'http://x')
    m.requests.push(u.search)
    const q = u.searchParams
    const send = (body: unknown, status = 200): void => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (u.pathname === '/admin/api_db.php' && q.has('network')) {
      if (m.network === undefined) return send({ error: 'nf' }, 404)
      // sin token correcto v5 devuelve el objeto vacío (`[]` en JSON)
      return send(m.requireAuth && q.get('auth') !== TOKEN ? [] : m.network)
    }
    if (u.pathname !== '/admin/api.php') return send({ error: 'nf' }, 404)
    if (q.has('version')) return send({ version: 5 })
    if (q.has('summaryRaw')) {
      return send({
        dns_queries_today: 864,
        ads_blocked_today: 200,
        ads_percentage_today: 23.1,
        unique_domains: 50,
        unique_clients: 4,
        queries_cached: 100,
      })
    }
    const authed = !m.requireAuth || q.get('auth') === TOKEN
    if (q.has('overTimeData10mins')) {
      const now = Math.floor(Date.now() / 1000)
      const cur = now - (now % 600)
      return send({ domains_over_time: { [cur - 600]: 600, [cur]: 60 }, ads_over_time: {} })
    }
    if (!authed) {
      if (!m.emptyOnUnauth) return send({ error: 'unauthorized' }, 401)
      if (q.has('getAllQueries')) return send(m.dataEmptyOnUnauth ? { data: [] } : [])
      return send([])
    }
    if (q.has('getAllQueries')) {
      const from = q.has('from') ? Number(q.get('from')) : -Infinity
      const rows = m.rows.filter((r) => Number(r[0]) >= from)
      const n = Number(q.get('getAllQueries'))
      return send({ data: q.has('from') || !Number.isFinite(n) ? rows : rows.slice(-n) })
    }
    if (q.has('topItems'))
      return send({
        top_queries: { 'a.com': 5, 'b.com': 9 },
        top_ads: { 'ads.net': 3, 'trk.io': 7 },
      })
    if (q.has('getQuerySources'))
      return send({ top_sources: { 'laptop|192.168.1.5': 40, '192.168.1.6': 70 } })
    if (q.has('topClientsBlocked'))
      return send({ top_sources_blocked: { 'laptop|192.168.1.5': 8 } })
    return send({}, 404)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  m.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  m.close = () =>
    new Promise<void>((r) => {
      server.closeAllConnections()
      server.close(() => r())
    })
  return m
}

let mock: Mock
let logs: string[]
beforeEach(async () => {
  mock = await startMock()
  logs = []
})
afterEach(async () => {
  await mock.close()
})

const make = (over: Partial<ConstructorParameters<typeof PiholeV5Client>[0]> = {}) =>
  new PiholeV5Client({
    baseUrl: mock.url,
    getPassword: () => PASSWORD,
    log: (m) => logs.push(m),
    ...over,
  })

const nowSec = (): number => Math.floor(Date.now() / 1000)
const row = (
  ts: number,
  domain: string,
  client = '192.168.1.5',
  status = 2,
  type = 'A',
): unknown[] => [ts, type, domain, client, status, 0, 4, 120, '-']

describe('v5Token', () => {
  it('sha256 doble en hex minúsculas (valor conocido para "pihole")', () => {
    expect(v5Token('pihole')).toBe(
      '9cb78b1299b34b22dfab2e3d59dacc36889c5f203d71c757ef2bc10311857f48',
    )
    expect(v5Token('contraseña-ñ')).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('normalizeV5Row / estados', () => {
  it.each(Object.entries(V5_STATUS))('estado %s -> %s', (code, name) => {
    const n = normalizeV5Row([1700000000, 'A', 'x.com', '1.2.3.4', Number(code)])
    expect(n?.query.status).toBe(name)
  })
  it('estado fuera de rango o ausente -> UNKNOWN', () => {
    expect(normalizeV5Row([1, 'A', 'x.com', '1.2.3.4', 99])?.query.status).toBe('UNKNOWN')
    expect(normalizeV5Row([1, 'A', 'x.com', '1.2.3.4'])?.query.status).toBe('UNKNOWN')
  })
  it('outcome coherente con outcomeOf', () => {
    const o = (s: number) => normalizeV5Row([1, 'A', 'x.com', '1.2.3.4', s])?.query.outcome
    expect([1, 4, 5, 6, 9, 15, 16].map(o)).toEqual(Array(7).fill('blocked'))
    expect([3, 17].map(o)).toEqual(['cached', 'cached'])
    expect([2, 12, 13, 14].map(o)).toEqual(Array(4).fill('allowed'))
  })
  it('parsing tolerante: números como cadena, columnas ausentes, tipo con sufijo', () => {
    const n = normalizeV5Row(['1700000000', 'AAAA (IPv6)', 'Ejemplo.COM', '10.0.0.1', '1'])
    expect(n).toMatchObject({
      query: {
        time: 1700000000000,
        qtype: 'AAAA',
        domain: 'ejemplo.com',
        status: 'GRAVITY',
        replyMs: null,
        clientName: null,
      },
      cname: null,
      listId: null,
    })
  })
  it('retardo en décimas de ms; cname real se conserva, "-" no', () => {
    expect(normalizeV5Row([1, 'A', 'x.com', '1.1.1.1', 2, 0, 4, 123, 'cdn.x.com'])).toMatchObject({
      query: { replyMs: 12.3 },
      cname: 'cdn.x.com',
    })
    expect(normalizeV5Row([1, 'A', 'x.com', '1.1.1.1', 2, 0, 4, 0, '-'])).toMatchObject({
      query: { replyMs: null },
      cname: null,
    })
  })
  it('cliente hostname -> client y clientName; IPv6 cuenta como IP', () => {
    expect(normalizeV5Row([1, 'A', 'x.com', 'portatil', 2])?.query).toMatchObject({
      client: 'portatil',
      clientName: 'portatil',
    })
    expect(normalizeV5Row([1, 'A', 'x.com', 'fe80::1', 2])?.query).toMatchObject({
      client: 'fe80::1',
      clientName: null,
    })
  })
  it('descarta filas sin instante o dominio', () => {
    expect(normalizeV5Row(null)).toBeNull()
    expect(normalizeV5Row({})).toBeNull()
    expect(normalizeV5Row([1, 'A'])).toBeNull()
    expect(normalizeV5Row(['x', 'A', 'a.com'])).toBeNull()
  })
})

describe('PiholeV5Client: auth', () => {
  it('envía el token (no la contraseña) como auth', async () => {
    await make().topDomains(true, 5)
    expect(mock.requests.at(-1)).toContain(`auth=${TOKEN}`)
    expect(mock.requests.join('\n')).not.toContain(PASSWORD)
  })
  it('sin contraseña guardada no manda auth', async () => {
    mock.requireAuth = false
    await make({ getPassword: () => null }).topDomains(true, 5)
    expect(mock.requests.at(-1)).not.toContain('auth=')
  })
  it('contraseña incorrecta con `[]` -> auth-failed en topItems, clientes, ping y consultas', async () => {
    const c = make({ getPassword: () => 'otra' })
    await expect(c.topDomains(false, 5)).rejects.toMatchObject({ kind: 'auth-failed' })
    await expect(c.clients(5)).rejects.toMatchObject({ kind: 'auth-failed' })
    await expect(c.ping()).rejects.toMatchObject({ kind: 'auth-failed' })
    await expect(c.recentQueries(10)).rejects.toMatchObject({ kind: 'auth-failed' })
    await expect(c.queriesAfter(0, Date.now())).rejects.toMatchObject({ kind: 'auth-failed' })
  })
  it('getAllQueries con `{data:[]}` sin auth válida también se detecta (verifica con topItems)', async () => {
    mock.dataEmptyOnUnauth = true
    await expect(make({ getPassword: () => 'otra' }).recentQueries(10)).rejects.toMatchObject({
      kind: 'auth-failed',
    })
  })
  it('Pi-hole sin consultas pero con auth válida no es un fallo', async () => {
    mock.dataEmptyOnUnauth = true
    expect(await make().recentQueries(10)).toEqual([])
  })
  it('HTTP 401 -> auth-failed', async () => {
    mock.emptyOnUnauth = false
    const c = make({ getPassword: () => 'otra' })
    await expect(c.topDomains(true, 5)).rejects.toMatchObject({ kind: 'auth-failed', status: 401 })
    await expect(c.ping()).rejects.toMatchObject({ kind: 'auth-failed' })
  })
  it('ping correcto con la contraseña buena', async () => {
    await expect(make().ping()).resolves.toBeUndefined()
  })
  it('texto "Not authorized!" -> auth-failed', async () => {
    const fetchImpl = (async () => new Response('Not authorized!', { status: 200 })) as typeof fetch
    await expect(make({ fetchImpl }).recentQueries(5)).rejects.toMatchObject({
      kind: 'auth-failed',
    })
  })
  it('el token no aparece en mensajes de error ni en logs', async () => {
    const errs: string[] = []
    const bad = make({
      getPassword: () => PASSWORD,
      fetchImpl: (async () => {
        throw new TypeError('fetch failed')
      }) as typeof fetch,
    })
    try {
      await bad.ping()
    } catch (e) {
      errs.push((e as Error).message)
    }
    mock.emptyOnUnauth = false
    const c = make({ getPassword: () => 'otra' })
    try {
      await c.topDomains(true, 5)
    } catch (e) {
      errs.push((e as Error).message)
    }
    mock.emptyOnUnauth = true
    try {
      await c.clients(5)
    } catch (e) {
      errs.push((e as Error).message)
    }
    await make().summary()
    const all = [...errs, ...logs].join('\n')
    expect(errs.length).toBeGreaterThan(0)
    for (const secret of [TOKEN, v5Token('otra'), PASSWORD, 'auth=', '/admin/api.php'])
      expect(all).not.toContain(secret)
  })
})

describe('PiholeV5Client: red', () => {
  it('error de certificado -> cert-untrusted', async () => {
    const fetchImpl = (async () => {
      throw Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' },
      })
    }) as typeof fetch
    await expect(make({ fetchImpl }).ping()).rejects.toMatchObject({ kind: 'cert-untrusted' })
  })
  it('servidor caído -> unreachable', async () => {
    const url = mock.url
    await mock.close()
    await expect(
      new PiholeV5Client({ baseUrl: url, getPassword: () => null, timeoutMs: 500 }).ping(),
    ).rejects.toMatchObject({ kind: 'unreachable' })
    mock = await startMock()
  })
  it('HTTP 500 -> error; redirect:error y señal de timeout en cada petición', async () => {
    const seen: RequestInit[] = []
    const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
      seen.push(init ?? {})
      return new Response('x', { status: 500 })
    }) as typeof fetch
    await expect(make({ fetchImpl }).ping()).rejects.toMatchObject({ kind: 'error', status: 500 })
    expect(seen[0]).toMatchObject({ method: 'GET', redirect: 'error' })
    expect(seen[0]!.signal).toBeInstanceOf(AbortSignal)
  })
  it('solo http/https', () => {
    expect(() => make({ baseUrl: 'ftp://x' })).toThrow(PiholeError)
  })
})

describe('PiholeV5Client: datos', () => {
  it('summary: campos de summaryRaw y qps desde overTimeData10mins', async () => {
    const s = await make().summary()
    expect(s).toMatchObject({
      total: 864,
      blocked: 200,
      percentBlocked: 23.1,
      uniqueDomains: 50,
      activeClients: 4,
      cached: 100,
    })
    expect(s.qps).toBeGreaterThan(0.5)
    expect(s.qps).toBeLessThan(1.2)
  })
  it('summary: sin overTimeData10mins cae al promedio diario', async () => {
    const fetchImpl = (async (u: URL | string) => {
      const url = new URL(String(u))
      if (url.searchParams.has('overTimeData10mins')) return new Response('{}', { status: 500 })
      return fetch(u)
    }) as typeof fetch
    const s = await make({ fetchImpl }).summary()
    expect(s.qps).toBeGreaterThan(0)
  })
  it('topDomains: bloqueados/permitidos ordenados y acotados', async () => {
    const c = make()
    expect(await c.topDomains(true, 1)).toEqual([{ domain: 'trk.io', count: 7 }])
    expect(await c.topDomains(false, 5)).toEqual([
      { domain: 'b.com', count: 9 },
      { domain: 'a.com', count: 5 },
    ])
  })
  it('clients: separa host|ip y cruza bloqueados', async () => {
    expect(await make().clients(10)).toEqual([
      { ip: '192.168.1.6', name: null, total: 70, blocked: 0 },
      { ip: '192.168.1.5', name: 'laptop', total: 40, blocked: 8 },
    ])
  })
  const NETWORK = {
    network: [
      // forma real de api_db.php?network (AdminLTE v5): ip[] y name[] paralelos, tiempos en segundos
      {
        id: 1,
        hwaddr: 'AA:BB:CC:DD:EE:01',
        interface: 'eth0',
        firstSeen: 1_700_000_000,
        lastQuery: 1_700_100_000,
        numQueries: 321,
        macVendor: 'Dell Inc.',
        ip: ['192.168.1.5', 'fd00::5'],
        name: ['laptop', ''],
      },
      {
        id: 2,
        hwaddr: 'ip-192.168.1.6',
        interface: 'eth0',
        firstSeen: 1_700_000_100,
        lastQuery: 0,
        numQueries: '7',
        macVendor: null,
        ip: ['192.168.1.6'],
        name: [''],
      },
      { id: 3, hwaddr: 'aa:bb:cc:dd:ee:03', ip: [], name: [] },
      'basura',
    ],
  }
  it('clients: enriquece con la tabla de red (api_db.php?network) cruzando por IP', async () => {
    mock.network = NETWORK
    expect(await make().clients(10)).toEqual([
      {
        ip: '192.168.1.6',
        name: null,
        total: 70,
        blocked: 0,
        mac: null,
        vendor: null,
        ips: ['192.168.1.6'],
        iface: 'eth0',
        firstSeen: 1_700_000_100_000,
        lastQuery: null,
        numQueries: 7,
      },
      {
        ip: '192.168.1.5',
        name: 'laptop',
        total: 40,
        blocked: 8,
        mac: 'aa:bb:cc:dd:ee:01',
        vendor: 'Dell Inc.',
        ips: ['192.168.1.5', 'fd00::5'],
        iface: 'eth0',
        firstSeen: 1_700_000_000_000,
        lastQuery: 1_700_100_000_000,
        numQueries: 321,
      },
    ])
  })
  it('clients: sin tabla de red (404), con respuesta rara o sin auth, el ranking sale sin campos extra', async () => {
    for (const net of [undefined, [], 'x', { network: 'no' }, { network: null }]) {
      mock.network = net
      const list = await make().clients(10)
      expect(list.map((c) => c.ip)).toEqual(['192.168.1.6', '192.168.1.5'])
      expect(list.every((c) => !('mac' in c))).toBe(true)
    }
    expect(mock.requests.some((r) => r.includes('network'))).toBe(true)
  })
  it('clients: pide hasta 100 y no manda la contraseña a la tabla de red salvo como token', async () => {
    mock.network = NETWORK
    await make().clients(5000)
    expect(mock.requests.some((r) => r.includes('getQuerySources=100'))).toBe(true)
    expect(mock.requests.some((r) => r.includes('network') && r.includes(`auth=${TOKEN}`))).toBe(
      true,
    )
    expect(mock.requests.some((r) => r.includes(PASSWORD))).toBe(false)
  })
  it('listNames vacío y logout no-op', async () => {
    const c = make()
    expect((await c.listNames()).size).toBe(0)
    await expect(c.logout()).resolves.toBeUndefined()
  })
  it('createPiholeApi(v5) crea el cliente v5', () => {
    expect(createPiholeApi('v5', { baseUrl: mock.url, getPassword: () => null }).kind).toBe('v5')
    expect(createPiholeApi('v6', { baseUrl: mock.url, getPassword: () => null }).kind).toBe('v6')
  })
})

describe('PiholeV5Client: ids sintéticos y deduplicado', () => {
  it('recentQueries: ascendente, ids crecientes, listId null', async () => {
    const t = nowSec()
    mock.rows = [row(t - 2, 'c.com'), row(t - 4, 'a.com'), row(t - 3, 'b.com', '192.168.1.6', 1)]
    const r = await make().recentQueries(10)
    expect(r.map((x) => x.query.domain)).toEqual(['a.com', 'b.com', 'c.com'])
    const ids = r.map((x) => x.query.id)
    expect(ids).toEqual([...ids].sort((a, b) => a - b))
    expect(new Set(ids).size).toBe(3)
    expect(r.every((x) => x.listId === null)).toBe(true)
    expect(r[1]!.query.outcome).toBe('blocked')
  })

  it('dos sondeos seguidos no repiten eventos y los nuevos llegan con id mayor', async () => {
    const t = nowSec()
    mock.rows = [row(t - 3, 'a.com'), row(t - 2, 'b.com')]
    const c = make()
    const first = await c.recentQueries(10)
    let lastId = first.at(-1)!.query.id
    let lastTime = first.at(-1)!.query.time

    expect(await c.queriesAfter(lastId, lastTime)).toEqual([])
    expect(await c.queriesAfter(lastId, lastTime)).toEqual([])

    mock.rows.push(row(t - 1, 'c.com'), row(t, 'd.com'))
    const next = await c.queriesAfter(lastId, lastTime)
    expect(next.map((x) => x.query.domain)).toEqual(['c.com', 'd.com'])
    expect(next.every((x) => x.query.id > lastId)).toBe(true)
    lastId = next.at(-1)!.query.id
    lastTime = next.at(-1)!.query.time
    expect(await c.queriesAfter(lastId, lastTime)).toEqual([])
  })

  it('no pierde consultas que llegan en el mismo segundo que la última vista', async () => {
    const t = nowSec() - 1
    mock.rows = [row(t, 'a.com')]
    const c = make()
    const first = await c.recentQueries(10)
    mock.rows.push(row(t, 'otra.com'), row(t, 'a.com'))
    const next = await c.queriesAfter(first[0]!.query.id, first[0]!.query.time)
    // otra.com es nueva y la segunda a.com (misma clave) también, porque la clave ya vista una vez
    expect(next.map((x) => x.query.domain).sort()).toEqual(['a.com', 'otra.com'])
    expect(await c.queriesAfter(next.at(-1)!.query.id, first[0]!.query.time)).toEqual([])
  })

  it('consultas idénticas en el mismo segundo se cuentan por separado, sin duplicar en el siguiente sondeo', async () => {
    const t = nowSec() - 1
    mock.rows = []
    const c = make()
    await c.recentQueries(10)
    mock.rows = [row(t, 'a.com'), row(t, 'a.com'), row(t, 'a.com')]
    const since = (t - 5) * 1000
    const a = await c.queriesAfter(0, since)
    expect(a).toHaveLength(3)
    expect(new Set(a.map((x) => x.query.id)).size).toBe(3)
    expect(await c.queriesAfter(0, since)).toEqual([])
    mock.rows.push(row(t, 'a.com'))
    expect(await c.queriesAfter(0, since)).toHaveLength(1)
  })

  it('el cambio de estado de una consulta ya vista no la repite', async () => {
    const t = nowSec() - 1
    mock.rows = [row(t, 'a.com', '192.168.1.5', 14)]
    const c = make()
    const first = await c.recentQueries(10)
    mock.rows = [row(t, 'a.com', '192.168.1.5', 2)]
    expect(await c.queriesAfter(first[0]!.query.id, first[0]!.query.time)).toEqual([])
  })

  it('el contador es monótono entre recentQueries y queriesAfter y respeta afterId mayor', async () => {
    const t = nowSec()
    mock.rows = [row(t - 2, 'a.com')]
    const c = make()
    const first = await c.recentQueries(10)
    mock.rows.push(row(t - 1, 'b.com'))
    const next = await c.queriesAfter(first[0]!.query.id + 100, first[0]!.query.time)
    expect(next[0]!.query.id).toBeGreaterThan(first[0]!.query.id + 100)
  })

  it('la ventana de deduplicado se poda al avanzar `sinceMs`', async () => {
    const t = nowSec()
    mock.rows = [row(t - 100, 'vieja.com'), row(t - 1, 'a.com')]
    const c = make()
    await c.recentQueries(10)
    await c.queriesAfter(0, (t - 2) * 1000)
    // las claves anteriores a la ventana ya no se guardan
    expect((c as unknown as { seen: Map<string, unknown> }).seen.size).toBe(1)
  })
})
