import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/** Servidor HTTP que imita la forma de la API v6 de Pi-hole, solo para tests (nunca toca el Pi-hole real). */

export interface MockQuery {
  id: number
  /** segundos epoch (como la API real) */
  time: number
  type: string
  domain: string
  cname?: string | null
  status: string
  client: { ip: string; name: string | null }
  reply?: { type: string | null; time: number }
  list_id?: number | null
}

export interface RecordedRequest {
  method: string
  /** ruta + query string */
  url: string
  sid: string | null
}

export interface MockPihole {
  url: string
  requests: RecordedRequest[]
  /** nº de POST /api/auth con contraseña correcta */
  logins: number
  /** invalida todas las sesiones: la siguiente petición recibe 401 */
  expireSessions(): void
  addQuery(q: Partial<MockQuery> & { domain: string }): MockQuery
  /** fuerza el siguiente status HTTP (una vez) en la siguiente petición autenticada */
  failNext(status: number): void
  close(): Promise<void>
}

export interface MockOptions {
  password?: string
  /** respuestas de /api/stats/summary */
  summary?: { total: number; blocked: number; unique: number; cached: number; active: number; frequency: number }
}

export async function startMockPihole(opts: MockOptions = {}): Promise<MockPihole> {
  const password = opts.password ?? 'secreto-de-prueba'
  const sessions = new Set<string>()
  const queries: MockQuery[] = []
  let nextId = 1000
  let failStatus: number | null = null

  const mock: MockPihole = {
    url: '',
    requests: [],
    logins: 0,
    expireSessions: () => sessions.clear(),
    addQuery(q) {
      const full: MockQuery = {
        id: nextId++,
        time: Date.now() / 1000,
        type: 'A',
        status: 'FORWARDED',
        client: { ip: '192.168.1.20', name: 'portatil.lan' },
        reply: { type: 'IP', time: 0.012 },
        list_id: null,
        cname: null,
        ...q,
      }
      queries.push(full)
      return full
    },
    failNext(status) { failStatus = status },
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections() }),
  }

  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
      let data = ''
      req.on('data', (c: Buffer) => { data += c.toString() })
      req.on('end', () => resolve(data))
    })

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://mock')
      const sidHeader = req.headers['x-ftl-sid']
      const sid = typeof sidHeader === 'string' ? sidHeader : null
      mock.requests.push({ method: req.method ?? 'GET', url: `${url.pathname}${url.search}`, sid })

      if (url.pathname === '/api/auth' && req.method === 'POST') {
        let body: { password?: unknown } = {}
        try { body = JSON.parse(await readBody(req)) as { password?: unknown } } catch { return json(res, 400, { error: { key: 'bad_request' } }) }
        if (body.password !== password) {
          return json(res, 401, { session: { valid: false, totp: false, sid: null, validity: -1, message: 'password incorrect' } })
        }
        const newSid = randomBytes(12).toString('base64')
        sessions.add(newSid)
        mock.logins++
        return json(res, 200, { session: { valid: true, totp: false, sid: newSid, csrf: 'x', validity: 300, message: 'correct password' }, took: 0.001 })
      }
      if (url.pathname === '/api/auth' && req.method === 'DELETE') {
        if (sid) sessions.delete(sid)
        res.writeHead(204).end()
        return
      }

      // Todo lo demás exige sesión válida.
      if (!sid || !sessions.has(sid)) return json(res, 401, { error: { key: 'unauthorized', message: 'Unauthorized' } })
      if (failStatus !== null) {
        const s = failStatus
        failStatus = null
        return json(res, s, { error: { key: 'forced' } })
      }
      if (req.method !== 'GET') return json(res, 405, { error: { key: 'method_not_allowed' } })

      switch (url.pathname) {
        case '/api/queries': {
          const length = Number(url.searchParams.get('length') ?? 100)
          const from = url.searchParams.get('from')
          const cursor = url.searchParams.get('cursor')
          let list = [...queries].sort((a, b) => b.id - a.id)
          if (cursor !== null) list = list.filter((q) => q.id <= Number(cursor))
          if (from !== null) list = list.filter((q) => q.time >= Number(from))
          const page = list.slice(0, length)
          return json(res, 200, {
            queries: page,
            cursor: queries.length ? Math.max(...queries.map((q) => q.id)) : null,
            recordsTotal: queries.length,
            recordsFiltered: list.length,
            draw: 0,
            took: 0.001,
          })
        }
        case '/api/stats/summary': {
          const s = opts.summary ?? { total: 100, blocked: 25, unique: 40, cached: 30, active: 3, frequency: 1.5 }
          return json(res, 200, {
            queries: { total: s.total, blocked: s.blocked, percent_blocked: (s.blocked / s.total) * 100, unique_domains: s.unique, forwarded: 45, cached: s.cached, frequency: s.frequency },
            clients: { active: s.active, total: 5 },
            gravity: { domains_being_blocked: 100000, last_update: 1700000000 },
            took: 0.001,
          })
        }
        case '/api/stats/top_domains': {
          const blocked = url.searchParams.get('blocked') === 'true'
          const domains = blocked
            ? [{ domain: 'ads.tracker.example', count: 12 }, { domain: 'doubleclick.net', count: 7 }]
            : [{ domain: 'example.org', count: 30 }, { domain: 'wikipedia.org', count: 9 }]
          return json(res, 200, { domains, total_queries: 100, blocked_queries: 25, took: 0.001 })
        }
        case '/api/stats/top_clients': {
          const blocked = url.searchParams.get('blocked') === 'true'
          const clients = blocked
            ? [{ ip: '192.168.1.20', name: 'portatil.lan', count: 10 }]
            : [{ ip: '192.168.1.20', name: 'portatil.lan', count: 60 }, { ip: '192.168.1.31', name: '', count: 25 }]
          return json(res, 200, { clients, total_queries: 100, blocked_queries: 25, took: 0.001 })
        }
        case '/api/network/devices':
          return json(res, 200, {
            devices: [{ id: 1, hwaddr: 'aa:bb:cc:dd:ee:ff', interface: 'eth0', firstSeen: 1, lastQuery: 2, numQueries: 3, macVendor: null,
              ips: [{ ip: '192.168.1.31', name: 'telefono.lan', lastSeen: 2, nameUpdated: 2 }] }],
            took: 0.001,
          })
        case '/api/lists':
          return json(res, 200, { lists: [{ id: 7, address: 'https://example.test/malware-domains.txt', type: 'block', enabled: true, comment: null }], took: 0.001 })
        case '/api/history':
          return json(res, 200, { history: [{ timestamp: 1700000000, total: 10, cached: 2, blocked: 3, forwarded: 5 }], took: 0.001 })
        default:
          return json(res, 404, { error: { key: 'not_found' } })
      }
    })()
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return mock
}
