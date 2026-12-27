import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TtlCache } from './cache'
import { isCdnDomain } from './cdn'
import { COUNTRY_CENTROIDS, centroidOf } from './centroids'
import { decodeResponse, encodeQuery, QTYPE } from './dns-wire'
import { isPublicDomain, normalizeDomain } from './domain-filter'
import { createGeoService, type DnsResolver, type IpLocator } from './index'
import { isPublicIp } from './ip'
import { buildCountryMmdb } from './mmdb-fixture'
import { QueueCancelled, TaskQueue } from './queue'

/** Locator falso: tabla ip → país. */
const locatorOf = (table: Record<string, string>): IpLocator => ({
  country: (ip) => table[ip] ?? null,
})

/** Resolver falso con contador y respuesta por dominio. */
function fakeResolver(answers: Record<string, string[] | Error>) {
  const calls: string[] = []
  const r: DnsResolver = {
    async resolve(domain) {
      calls.push(domain)
      const a = answers[domain]
      if (a instanceof Error) throw a
      return a ?? []
    },
  }
  return { r, calls }
}

describe('filtro de dominios', () => {
  it.each([
    'router.lan',
    'nas.local',
    'pi.hole.home.arpa',
    '1.168.192.in-addr.arpa',
    '8.8.8.8',
    '::1',
    'localhost',
    'miservidor',
    'foo.localhost',
    '',
    '.',
    'a..b.com',
    'bad name.com',
    'x.internal',
  ])('descarta %j', (d) => {
    expect(isPublicDomain(normalizeDomain(d))).toBe(false)
  })

  it.each(['example.com', 'www.google.es', 'xn--bcher-kva.de', 'a-b.c_d.net', 'EXAMPLE.COM.'])(
    'acepta %j',
    (d) => {
      expect(isPublicDomain(normalizeDomain(d))).toBe(true)
    },
  )
})

describe('IP públicas', () => {
  it.each([
    '0.0.0.0',
    '::',
    '::1',
    '127.0.0.1',
    '10.1.2.3',
    '192.168.1.33',
    '172.16.0.1',
    '100.64.0.1',
    '169.254.1.1',
    'fe80::1',
    'fd00::1',
    '224.0.0.1',
    '::ffff:10.0.0.1',
    'no-es-ip',
  ])('rechaza %s', (ip) => {
    expect(isPublicIp(ip)).toBe(false)
  })
  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('acepta %s', (ip) => {
    expect(isPublicIp(ip)).toBe(true)
  })
})

describe('centroides y CDN', () => {
  it('cubre todos los ISO alfa-2 oficiales con coordenadas válidas', () => {
    const dn = new Intl.DisplayNames('en', { type: 'region' })
    const AMBIGUOUS = new Set([
      'AC',
      'CP',
      'DG',
      'EA',
      'EU',
      'EZ',
      'IC',
      'QO',
      'TA',
      'UN',
      'ZZ',
      'XA',
      'XB',
      'CQ',
      'AN',
      'BU',
      'CS',
      'DD',
      'DY',
      'FX',
      'HV',
      'NH',
      'RH',
      'SU',
      'TP',
      'UK',
      'VD',
      'YD',
      'YU',
      'ZR',
    ])
    const missing: string[] = []
    for (let a = 65; a <= 90; a++) {
      for (let b = 65; b <= 90; b++) {
        const cc = String.fromCharCode(a, b)
        let name: string | undefined
        try {
          name = dn.of(cc)
        } catch {
          continue
        }
        if (name && name !== cc && !AMBIGUOUS.has(cc) && !COUNTRY_CENTROIDS[cc]) missing.push(cc)
      }
    }
    expect(missing).toEqual([])
    expect(Object.keys(COUNTRY_CENTROIDS).length).toBeGreaterThanOrEqual(249)
    for (const [lat, lon] of Object.values(COUNTRY_CENTROIDS)) {
      expect(Math.abs(lat)).toBeLessThanOrEqual(90)
      expect(Math.abs(lon)).toBeLessThanOrEqual(180)
    }
    expect(centroidOf('es')).toEqual(COUNTRY_CENTROIDS.ES)
    expect(centroidOf('ZZ')).toBeNull()
  })

  it('detecta CDN por sufijo, no por coincidencia parcial', () => {
    expect(isCdnDomain('d111.cloudfront.net')).toBe(true)
    expect(isCdnDomain('foo.bar.akamaiedge.net')).toBe(true)
    expect(isCdnDomain('s3.eu-west-1.amazonaws.com')).toBe(true)
    expect(isCdnDomain('cloudfront.net')).toBe(true)
    expect(isCdnDomain('notcloudfront.net')).toBe(false)
    expect(isCdnDomain('example.com')).toBe(false)
  })
})

describe('TtlCache', () => {
  it('expira por TTL y expulsa el menos usado', () => {
    let t = 0
    const c = new TtlCache<number>(2, () => t)
    c.set('a', 1, 100)
    c.set('b', 2, 100)
    c.get('a') // a pasa a ser el más reciente
    c.set('c', 3, 100) // expulsa b
    expect(c.get('b')).toBeUndefined()
    expect(c.get('a')).toBe(1)
    t = 101
    expect(c.get('a')).toBeUndefined()
    expect(c.size).toBe(1)
  })
})

describe('TaskQueue', () => {
  it('respeta la concurrencia máxima', async () => {
    const q = new TaskQueue(3, 0, 100)
    let active = 0
    let peak = 0
    const release: (() => void)[] = []
    const jobs = Array.from({ length: 10 }, () =>
      q.add(async () => {
        active++
        peak = Math.max(peak, active)
        await new Promise<void>((res) => release.push(res))
        active--
      }),
    )
    for (let i = 0; i < 10; i++) {
      await vi.waitFor(() => expect(release.length).toBeGreaterThan(i))
      release[i]!()
    }
    await Promise.all(jobs)
    expect(peak).toBe(3)
  })

  describe('límite de tasa', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })
    it('separa los inicios al menos minIntervalMs', async () => {
      const q = new TaskQueue(10, 100, 100)
      const starts: number[] = []
      const jobs = [1, 2, 3].map(() =>
        q.add(async () => {
          starts.push(Date.now())
        }),
      )
      await vi.advanceTimersByTimeAsync(500)
      await Promise.all(jobs)
      expect(starts).toHaveLength(3)
      expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(100)
      expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(100)
    })
  })

  it('clear rechaza lo pendiente y bloquea tareas nuevas', async () => {
    const q = new TaskQueue(1, 0, 10)
    const first = q.add(() => new Promise<void>(() => {})) // nunca termina, ocupa el hueco
    const waiting = q.add(async () => 1)
    q.clear()
    await expect(waiting).rejects.toThrow(QueueCancelled)
    await expect(q.add(async () => 2)).rejects.toThrow(QueueCancelled)
    void first
  })

  it('rechaza cuando supera maxPending', async () => {
    const q = new TaskQueue(1, 0, 1)
    void q.add(() => new Promise<void>(() => {}))
    void q.add(async () => 1).catch(() => {})
    await expect(q.add(async () => 2)).rejects.toThrow('llena')
  })
})

describe('DNS wire', () => {
  it('codifica la consulta y decodifica A, AAAA y compresión de nombres', () => {
    const q = encodeQuery('example.com', QTYPE.A)
    expect([...q.subarray(0, 12)]).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0])
    expect(q.subarray(12).toString('latin1')).toBe('\x07example\x03com\x00\x00\x01\x00\x01')

    const header = Buffer.from([0, 0, 0x81, 0x80, 0, 1, 0, 2, 0, 0, 0, 0])
    const question = q.subarray(12)
    const a = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 93, 184, 216, 34])
    const aaaa = Buffer.concat([
      Buffer.from([0xc0, 12, 0, 28, 0, 1, 0, 0, 0, 60, 0, 16]),
      Buffer.from('26064700000000000000000000001111', 'hex'),
    ])
    const ans = decodeResponse(Buffer.concat([header, question, a, aaaa]))
    expect(ans).toEqual({ rcode: 0, ips: ['93.184.216.34', '2606:4700:0:0:0:0:0:1111'] })
  })

  it('lanza con respuestas truncadas', () => {
    expect(() => decodeResponse(Buffer.from([0, 0]))).toThrow('respuesta DNS demasiado corta')
  })
})

describe('lector mmdb real (fixture generado en el test)', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'geo-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('ubica IP con el paquete maxmind y el servicio devuelve el centroide', async () => {
    const dbPath = join(dir, 'fixture.mmdb')
    writeFileSync(dbPath, buildCountryMmdb({ '8.8.8.0/24': 'US', '81.0.0.0/8': 'ES' }))
    const { r } = fakeResolver({
      'example.es': ['81.2.3.4'],
      'example.us': ['8.8.8.8'],
      'nada.org': ['9.9.9.9'],
    })
    const svc = createGeoService({ enabled: true, dbPath, resolver: r })
    expect(await svc.lookup('example.es')).toEqual({
      cc: 'ES',
      lat: COUNTRY_CENTROIDS.ES![0],
      lon: COUNTRY_CENTROIDS.ES![1],
      approx: false,
    })
    expect((await svc.lookup('example.us')).cc).toBe('US')
    expect((await svc.lookup('nada.org')).cc).toBeNull()
    svc.dispose()
  })

  it('con dbPath inexistente devuelve cc null sin tocar la red', async () => {
    const { r, calls } = fakeResolver({ 'example.com': ['8.8.8.8'] })
    const svc = createGeoService({
      enabled: true,
      dbPath: join(dir, 'no-existe.mmdb'),
      resolver: r,
    })
    expect((await svc.lookup('example.com')).cc).toBeNull()
    expect(calls).toEqual([])
    svc.dispose()
  })
})

describe('GeoService', () => {
  const loc = locatorOf({ '8.8.8.8': 'US', '81.2.3.4': 'ES', '1.2.3.4': 'DE' })

  it('enabled=false: siempre null y sin red', async () => {
    const { r, calls } = fakeResolver({ 'example.com': ['8.8.8.8'] })
    const svc = createGeoService({ enabled: false, resolver: r, locator: loc })
    expect(await svc.lookup('example.com')).toEqual({
      cc: null,
      lat: null,
      lon: null,
      approx: false,
    })
    expect(calls).toEqual([])
  })

  it('dominios locales no llegan al resolver', async () => {
    const { r, calls } = fakeResolver({})
    const svc = createGeoService({ enabled: true, resolver: r, locator: loc })
    for (const d of ['router.lan', 'x.local', '192.168.1.1', 'localhost', 'host']) {
      expect((await svc.lookup(d)).cc).toBeNull()
    }
    expect(calls).toEqual([])
  })

  it('ubica el país y fija lat/lon al centroide', async () => {
    const { r } = fakeResolver({ 'example.com': ['8.8.8.8'] })
    const svc = createGeoService({ enabled: true, resolver: r, locator: loc })
    const g = await svc.lookup('Example.COM.')
    expect(g).toEqual({
      cc: 'US',
      lat: COUNTRY_CENTROIDS.US![0],
      lon: COUNTRY_CENTROIDS.US![1],
      approx: false,
    })
  })

  it('ignora 0.0.0.0, ::, privadas y toma la primera IP pública', async () => {
    const { r } = fakeResolver({
      'blocked.example.com': ['0.0.0.0', '::'],
      'mixed.example.com': ['0.0.0.0', '192.168.1.5', '81.2.3.4'],
    })
    const svc = createGeoService({
      enabled: true,
      resolver: r,
      locator: locatorOf({ '0.0.0.0': 'XX', '192.168.1.5': 'XX', '81.2.3.4': 'ES' }),
    })
    expect((await svc.lookup('blocked.example.com')).cc).toBeNull()
    expect((await svc.lookup('mixed.example.com')).cc).toBe('ES')
  })

  it('marca approx para CDN', async () => {
    const { r } = fakeResolver({ 'd1.cloudfront.net': ['8.8.8.8'], 'example.com': ['8.8.8.8'] })
    const svc = createGeoService({ enabled: true, resolver: r, locator: loc })
    expect((await svc.lookup('d1.cloudfront.net')).approx).toBe(true)
    expect((await svc.lookup('example.com')).approx).toBe(false)
  })

  it('caché: la segunda consulta no repite la resolución; el TTL la caduca', async () => {
    let t = 1_000_000
    const { r, calls } = fakeResolver({ 'example.com': ['8.8.8.8'], 'nada.com': [] })
    const svc = createGeoService({
      enabled: true,
      resolver: r,
      locator: loc,
      now: () => t,
      positiveTtlMs: 1000,
      negativeTtlMs: 100,
      maxPerSecond: 1000,
    })
    await svc.lookup('example.com')
    await svc.lookup('example.com')
    expect(calls).toEqual(['example.com'])
    t += 1001
    await svc.lookup('example.com')
    expect(calls).toEqual(['example.com', 'example.com'])
    // negativos: caducan antes
    await svc.lookup('nada.com')
    await svc.lookup('nada.com')
    expect(calls.filter((c) => c === 'nada.com')).toHaveLength(1)
    t += 101
    await svc.lookup('nada.com')
    expect(calls.filter((c) => c === 'nada.com')).toHaveLength(2)
  })

  it('deduplica peticiones en vuelo', async () => {
    let n = 0
    let release!: () => void
    const gate = new Promise<void>((res) => {
      release = res
    })
    const r: DnsResolver = {
      async resolve() {
        n++
        await gate
        return ['8.8.8.8']
      },
    }
    const svc = createGeoService({ enabled: true, resolver: r, locator: loc })
    const all = Promise.all([
      svc.lookup('example.com'),
      svc.lookup('example.com'),
      svc.lookup('EXAMPLE.com'),
    ])
    await vi.waitFor(() => expect(n).toBe(1))
    release()
    const res = await all
    expect(n).toBe(1)
    expect(res.every((x) => x.cc === 'US')).toBe(true)
  })

  it('limita la concurrencia de resoluciones', async () => {
    let active = 0
    let peak = 0
    const gates: (() => void)[] = []
    const r: DnsResolver = {
      async resolve() {
        active++
        peak = Math.max(peak, active)
        await new Promise<void>((res) => gates.push(res))
        active--
        return ['8.8.8.8']
      },
    }
    const svc = createGeoService({
      enabled: true,
      resolver: r,
      locator: loc,
      concurrency: 2,
      maxPerSecond: 1000,
    })
    const all = Promise.all(Array.from({ length: 6 }, (_, i) => svc.lookup(`d${i}.example.com`)))
    for (let i = 0; i < 6; i++) {
      await vi.waitFor(() => expect(gates.length).toBeGreaterThan(i))
      gates[i]!()
    }
    await all
    expect(peak).toBe(2)
  })

  it('los errores de red no lanzan y se cachean como negativos cortos', async () => {
    const { r, calls } = fakeResolver({ 'down.example.com': new Error('ECONNREFUSED') })
    const svc = createGeoService({ enabled: true, resolver: r, locator: loc })
    await expect(svc.lookup('down.example.com')).resolves.toMatchObject({ cc: null })
    await svc.lookup('down.example.com')
    expect(calls).toHaveLength(1)
  })

  it('el timeout corta resolvers colgados', async () => {
    const r: DnsResolver = {
      resolve: (_d, signal) =>
        new Promise((_res, rej) => signal.addEventListener('abort', () => rej(new Error('abort')))),
    }
    const svc = createGeoService({ enabled: true, resolver: r, locator: loc, timeoutMs: 30 })
    expect((await svc.lookup('slow.example.com')).cc).toBeNull()
  })

  it('un locator que lanza no rompe el servicio', async () => {
    const { r } = fakeResolver({ 'example.com': ['8.8.8.8'] })
    const svc = createGeoService({
      enabled: true,
      resolver: r,
      locator: {
        country() {
          throw new Error('boom')
        },
      },
    })
    expect((await svc.lookup('example.com')).cc).toBeNull()
  })

  it('dispose cancela la cola y las consultas posteriores devuelven null', async () => {
    const gates: (() => void)[] = []
    const r: DnsResolver = {
      async resolve() {
        await new Promise<void>((res) => gates.push(res))
        return ['8.8.8.8']
      },
    }
    const svc = createGeoService({
      enabled: true,
      resolver: r,
      locator: loc,
      concurrency: 1,
      maxPerSecond: 1000,
    })
    const p1 = svc.lookup('a.example.com')
    const p2 = svc.lookup('b.example.com')
    await vi.waitFor(() => expect(gates.length).toBe(1))
    svc.dispose()
    expect((await p2).cc).toBeNull()
    gates[0]!()
    await p1
    expect((await svc.lookup('c.example.com')).cc).toBeNull()
    expect(gates).toHaveLength(1)
  })
})
