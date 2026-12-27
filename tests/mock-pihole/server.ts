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
  summary?: {
    total: number
    blocked: number
    unique: number
    cached: number
    active: number
    frequency: number
  }
}

/** Cliente tal como lo da /api/stats/top_clients: nombre vacío = sin nombre (el real manda "" o la IP). */
interface DemoClient {
  ip: string
  name: string
  total: number
  blocked: number
}
const NOW_S = Math.floor(Date.now() / 1000)
/** Dispositivo con la forma real de /api/network/devices (FTL docs: network.yaml). */
interface DemoDevice {
  id: number
  hwaddr: string
  interface: string
  firstSeen: number
  lastQuery: number
  numQueries: number
  macVendor: string | null
  ips: { ip: string; name: string | null; lastSeen: number; nameUpdated: number }[]
}

/** Datos inventados (solo para tests): 13 IPs de 12 dispositivos; algunos con IPv4+IPv6, uno sin nombre, uno sin fabricante, uno inactivo. */
const DEMO_CLIENTS: DemoClient[] = [
  { ip: '192.168.1.20', name: 'portatil.lan', total: 60, blocked: 10 },
  { ip: '192.168.1.31', name: '', total: 25, blocked: 0 },
  { ip: 'fd00::1f', name: 'telefono.lan', total: 14, blocked: 2 },
  { ip: '192.168.1.40', name: 'tv-salon.lan', total: 22, blocked: 9 },
  { ip: '192.168.1.41', name: 'consola.lan', total: 18, blocked: 3 },
  { ip: '192.168.1.42', name: '192.168.1.42', total: 12, blocked: 1 },
  { ip: '192.168.1.43', name: 'tablet.lan', total: 11, blocked: 4 },
  { ip: '192.168.1.44', name: 'nas.lan', total: 9, blocked: 0 },
  { ip: '192.168.1.45', name: 'altavoz.lan', total: 8, blocked: 5 },
  { ip: '192.168.1.46', name: 'impresora.lan', total: 6, blocked: 0 },
  { ip: '192.168.1.47', name: 'camara.lan', total: 5, blocked: 2 },
  { ip: '192.168.1.48', name: 'invitado.lan', total: 4, blocked: 1 },
  { ip: '192.168.1.49', name: 'xbox.lan', total: 3, blocked: 0 },
]
const dev = (
  id: number,
  hwaddr: string,
  vendor: string | null,
  lastAgo: number,
  num: number,
  ips: [string, string | null][],
): DemoDevice => ({
  id,
  hwaddr,
  interface: 'eth0',
  firstSeen: NOW_S - 86_400 * (30 + id),
  lastQuery: NOW_S - lastAgo,
  numQueries: num,
  macVendor: vendor,
  ips: ips.map(([ip, name]) => ({
    ip,
    name,
    lastSeen: NOW_S - lastAgo,
    nameUpdated: NOW_S - lastAgo,
  })),
})
const DEMO_DEVICES: DemoDevice[] = [
  dev(1, 'aa:bb:cc:00:00:20', 'Intel Corporate', 5, 9_120, [['192.168.1.20', 'portatil.lan']]),
  // un teléfono con IPv4 e IPv6 (misma MAC); la IPv4 sin nombre
  dev(2, 'aa:bb:cc:00:00:31', 'Apple, Inc.', 20, 4_310, [
    ['192.168.1.31', null],
    ['fd00::1f', 'telefono.lan'],
  ]),
  dev(3, 'aa:bb:cc:00:00:40', 'Samsung Electronics Co.,Ltd', 60, 2_001, [
    ['192.168.1.40', 'tv-salon.lan'],
  ]),
  dev(4, 'aa:bb:cc:00:00:41', 'Sony Interactive Entertainment Inc.', 90, 1_330, [
    ['192.168.1.41', 'consola.lan'],
  ]),
  dev(5, 'aa:bb:cc:00:00:42', 'Espressif Inc.', 120, 760, [['192.168.1.42', null]]),
  // MAC aleatoria: sin fabricante
  dev(6, '7a:2b:91:c4:08:e5', null, 300, 410, [['192.168.1.43', 'tablet.lan']]),
  dev(7, 'aa:bb:cc:00:00:44', 'Synology Incorporated', 600, 380, [['192.168.1.44', 'nas.lan']]),
  dev(8, 'aa:bb:cc:00:00:45', 'Amazon Technologies Inc.', 900, 290, [
    ['192.168.1.45', 'altavoz.lan'],
  ]),
  dev(9, 'aa:bb:cc:00:00:46', 'Hewlett Packard', 1_800, 150, [['192.168.1.46', 'impresora.lan']]),
  dev(10, 'aa:bb:cc:00:00:47', 'Hangzhou Hikvision Digital Technology', 3_600, 120, [
    ['192.168.1.47', 'camara.lan'],
  ]),
  dev(11, 'aa:bb:cc:00:00:48', 'Google, Inc.', 7_200, 60, [['192.168.1.48', 'invitado.lan']]),
  // inactivo desde hace 4 días
  dev(12, 'aa:bb:cc:00:00:49', 'Microsoft Corporation', 4 * 86_400, 3_300, [
    ['192.168.1.49', 'xbox.lan'],
  ]),
]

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
    failNext(status) {
      failStatus = status
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }

  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
      let data = ''
      req.on('data', (c: Buffer) => {
        data += c.toString()
      })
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
        try {
          body = JSON.parse(await readBody(req)) as { password?: unknown }
        } catch {
          return json(res, 400, { error: { key: 'bad_request' } })
        }
        if (body.password !== password) {
          return json(res, 401, {
            session: {
              valid: false,
              totp: false,
              sid: null,
              validity: -1,
              message: 'password incorrect',
            },
          })
        }
        const newSid = randomBytes(12).toString('base64')
        sessions.add(newSid)
        mock.logins++
        return json(res, 200, {
          session: {
            valid: true,
            totp: false,
            sid: newSid,
            csrf: 'x',
            validity: 300,
            message: 'correct password',
          },
          took: 0.001,
        })
      }
      if (url.pathname === '/api/auth' && req.method === 'DELETE') {
        if (sid) sessions.delete(sid)
        res.writeHead(204).end()
        return
      }

      // Todo lo demás exige sesión válida.
      if (!sid || !sessions.has(sid))
        return json(res, 401, { error: { key: 'unauthorized', message: 'Unauthorized' } })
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
          const s = opts.summary ?? {
            total: 100,
            blocked: 25,
            unique: 40,
            cached: 30,
            active: 3,
            frequency: 1.5,
          }
          return json(res, 200, {
            queries: {
              total: s.total,
              blocked: s.blocked,
              percent_blocked: (s.blocked / s.total) * 100,
              unique_domains: s.unique,
              forwarded: 45,
              cached: s.cached,
              frequency: s.frequency,
            },
            clients: { active: s.active, total: 5 },
            gravity: { domains_being_blocked: 100000, last_update: 1700000000 },
            took: 0.001,
          })
        }
        case '/api/stats/top_domains': {
          const blocked = url.searchParams.get('blocked') === 'true'
          const domains = blocked
            ? [
                { domain: 'ads.tracker.example', count: 12 },
                { domain: 'doubleclick.net', count: 7 },
              ]
            : [
                { domain: 'example.org', count: 30 },
                { domain: 'wikipedia.org', count: 9 },
              ]
          return json(res, 200, { domains, total_queries: 100, blocked_queries: 25, took: 0.001 })
        }
        case '/api/stats/top_clients': {
          const blocked = url.searchParams.get('blocked') === 'true'
          const count = Number(url.searchParams.get('count') ?? 10)
          const rows = DEMO_CLIENTS.map((c) => ({
            ip: c.ip,
            name: c.name,
            count: blocked ? c.blocked : c.total,
          }))
            .filter((c) => c.count > 0)
            .sort((a, b) => b.count - a.count)
            .slice(0, Number.isFinite(count) && count > 0 ? count : 10)
          return json(res, 200, {
            clients: rows,
            total_queries: 100,
            blocked_queries: 25,
            took: 0.001,
          })
        }
        case '/api/network/devices': {
          // Como el Pi-hole real: más recientes primero, acotado por max_devices / max_addresses.
          const maxDevices = Number(url.searchParams.get('max_devices') ?? 10)
          const maxAddr = Number(url.searchParams.get('max_addresses') ?? 3)
          const devices = [...DEMO_DEVICES]
            .sort((a, b) => b.lastQuery - a.lastQuery)
            .slice(0, Number.isFinite(maxDevices) && maxDevices > 0 ? maxDevices : 10)
            .map((d) => ({
              ...d,
              ips: d.ips.slice(0, Number.isFinite(maxAddr) && maxAddr > 0 ? maxAddr : 3),
            }))
          return json(res, 200, { devices, took: 0.001 })
        }
        case '/api/lists':
          return json(res, 200, {
            lists: [
              {
                id: 7,
                address: 'https://example.test/malware-domains.txt',
                type: 'block',
                enabled: true,
                comment: null,
              },
            ],
            took: 0.001,
          })
        case '/api/history':
          return json(res, 200, {
            history: [{ timestamp: 1700000000, total: 10, cached: 2, blocked: 3, forwarded: 5 }],
            took: 0.001,
          })
        default:
          return json(res, 404, { error: { key: 'not_found' } })
      }
    })()
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return mock
}
