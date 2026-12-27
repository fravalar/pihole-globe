import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type {
  ClientStat,
  ConnectionState,
  FeedEvent,
  FeedSource,
  PreloadApi,
  Summary,
  TestResult,
} from '../../../shared/types'
import { DEFAULT_SETTINGS } from '../../../shared/types'
import { useFeedStore, type Bridge } from './feed'

const ev = (
  id: number,
  over: Partial<FeedEvent> = {},
  outcome: 'blocked' | 'allowed' = 'allowed',
): FeedEvent => ({
  query: {
    id,
    time: 1000 + id,
    client: '192.168.1.34',
    clientName: null,
    domain: `d${id}.example`,
    qtype: 'A',
    status: 'FORWARDED',
    outcome,
    replyMs: 5,
  },
  category: 'other',
  sev: 1,
  geo: { cc: 'DE', lat: 50, lon: 8, approx: false },
  ...over,
})

const SUMMARY: Summary = {
  total: 10,
  blocked: 3,
  percentBlocked: 30,
  uniqueDomains: 5,
  activeClients: 2,
  cached: 1,
  qps: 1,
}

const OK_RESULT: TestResult = { state: 'ok', version: 'v6', cert: null }
const PROFILE_B = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Raspberry',
  url: 'http://10.0.0.9',
  apiVersion: 'v5' as const,
  tlsFingerprint: null,
}

function makeBridge(
  over: {
    summary?: () => Promise<Summary>
    test?: () => Promise<TestResult>
    clients?: ClientStat[]
  } = {},
) {
  let emit: (e: FeedEvent) => void = () => {}
  let connCb: (s: ConnectionState) => void = () => {}
  const source: FeedSource = {
    start: (cb) => {
      emit = cb
      return () => {}
    },
    summary: over.summary ?? (() => Promise.resolve(SUMMARY)),
    topBlocked: () => Promise.resolve([{ domain: 'ads.example', count: 4 }]),
    topAllowed: () => Promise.resolve([]),
    clients: () =>
      Promise.resolve(over.clients ?? [{ ip: '192.168.1.34', name: null, total: 10, blocked: 3 }]),
  }
  const api = {
    getSettings: () => Promise.resolve({ ...DEFAULT_SETTINGS }),
    hasPassword: () => Promise.resolve(false),
    onConnectionState: (cb: (s: ConnectionState) => void) => {
      connCb = cb
      return () => {}
    },
    testProfile: over.test ?? (() => Promise.resolve(OK_RESULT)),
    setSettings: (p: object) => Promise.resolve({ ...DEFAULT_SETTINGS, ...p }),
    setPassword: vi.fn<PreloadApi['setPassword']>(() => Promise.resolve()),
    saveProfile: vi.fn<PreloadApi['saveProfile']>((p) => {
      const profiles = p.id
        ? DEFAULT_SETTINGS.profiles.map((q) => (q.id === p.id ? { ...q, ...p } : q))
        : [...DEFAULT_SETTINGS.profiles, PROFILE_B]
      return Promise.resolve({ ...DEFAULT_SETTINGS, profiles })
    }),
    selectProfile: vi.fn<PreloadApi['selectProfile']>((id) =>
      Promise.resolve({
        ...DEFAULT_SETTINGS,
        profiles: [...DEFAULT_SETTINGS.profiles, PROFILE_B],
        activeProfileId: id,
      }),
    ),
    removeProfile: vi.fn<PreloadApi['removeProfile']>(() =>
      Promise.resolve({ ...DEFAULT_SETTINGS }),
    ),
    trustCert: vi.fn<PreloadApi['trustCert']>(() => Promise.resolve({ ...DEFAULT_SETTINGS })),
    discover: vi.fn<PreloadApi['discover']>(() => Promise.resolve([])),
    cancelDiscover: vi.fn<PreloadApi['cancelDiscover']>(() => Promise.resolve()),
  } as unknown as PreloadApi
  const bridge: Bridge = { api, source }
  return { api, bridge, push: (e: FeedEvent) => emit(e), conn: (s: ConnectionState) => connCb(s) }
}

describe('feed store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    useFeedStore().detach()
    vi.useRealTimers()
  })

  it('pasa de cargando a listo al llegar el primer resumen', async () => {
    const s = useFeedStore()
    s.attach(makeBridge().bridge)
    expect(s.phase).toBe('loading')
    await vi.advanceTimersByTimeAsync(10)
    expect(s.phase).toBe('ready')
    expect(s.summary?.total).toBe(10)
    expect(s.clients).toHaveLength(1)
  })

  it('con resumen a cero y sin eventos queda vacío', async () => {
    const s = useFeedStore()
    s.attach(makeBridge({ summary: () => Promise.resolve({ ...SUMMARY, total: 0 }) }).bridge)
    await vi.advanceTimersByTimeAsync(10)
    expect(s.phase).toBe('empty')
  })

  it('un error de conexión sin datos da fase error', async () => {
    const s = useFeedStore()
    const b = makeBridge({ summary: () => Promise.reject(new Error('x')) })
    s.attach(b.bridge)
    b.conn('unreachable')
    await vi.advanceTimersByTimeAsync(10)
    expect(s.phase).toBe('error')
    expect(s.isError).toBe(true)
  })

  it('agrega eventos: categorías, severidad, país y LIVE', async () => {
    const s = useFeedStore()
    const b = makeBridge()
    s.attach(b.bridge)
    b.push(ev(1, { category: 'ads', sev: 2 }, 'blocked'))
    b.push(ev(2))
    await vi.advanceTimersByTimeAsync(300)
    expect(s.catCounts.ads).toBe(1)
    expect(s.catCounts.other).toBe(1)
    expect(s.sevCounts).toEqual([1, 1, 0, 0])
    expect(s.live.map((e) => e.query.id)).toEqual([2, 1])
    s.pickCountry('DE')
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.country?.count).toBe(2)
    expect(s.country?.blockPct).toBe(50)
  })

  it('el buffer LIVE no pasa de 200 y la pausa lo congela', async () => {
    const s = useFeedStore()
    const b = makeBridge()
    s.attach(b.bridge)
    for (let i = 0; i < 250; i++) b.push(ev(i))
    await vi.advanceTimersByTimeAsync(300)
    expect(s.live).toHaveLength(200)
    s.paused = true
    b.push(ev(999))
    await vi.advanceTimersByTimeAsync(300)
    expect(s.live[0]!.query.id).not.toBe(999)
  })

  it('filtra LIVE por cliente y categoría; abrir un evento fija el país', async () => {
    const s = useFeedStore()
    const b = makeBridge()
    s.attach(b.bridge)
    b.push(ev(1, { category: 'ads' }))
    b.push(ev(2, { category: 'tracking', geo: { cc: 'FR', lat: 0, lon: 0, approx: false } }))
    await vi.advanceTimersByTimeAsync(300)
    s.toggleCategory('tracking')
    expect(s.filteredLive.map((e) => e.query.id)).toEqual([2])
    s.toggleCategory('tracking')
    s.openEvent(s.live.find((e) => e.query.id === 1)!)
    expect(s.filter.cc).toBe('DE')
    expect(s.selected?.query.id).toBe(1)
    s.pickCountry('FR')
    expect(s.selected).toBeNull()
    s.clearFilters()
    expect(s.hasFilter).toBe(false)
  })

  it('reintentar prueba la conexión y vuelve a ok', async () => {
    const s = useFeedStore()
    const b = makeBridge()
    s.attach(b.bridge)
    b.conn('unreachable')
    await s.retry()
    expect(s.conn).toBe('ok')
  })

  it('cert-untrusted cuenta como error de conexión', () => {
    const s = useFeedStore()
    const b = makeBridge()
    s.attach(b.bridge)
    b.conn('cert-untrusted')
    expect(s.isError).toBe(true)
  })

  it('testProfile propaga el estado y devuelve el resultado completo', async () => {
    const s = useFeedStore()
    const cert = {
      fingerprint: 'ab'.repeat(32),
      subject: 'CN=pi.hole',
      validTo: '2031-01-01T00:00:00.000Z',
    }
    const b = makeBridge({
      test: () => Promise.resolve({ state: 'cert-untrusted', version: null, cert }),
    })
    s.attach(b.bridge)
    await vi.advanceTimersByTimeAsync(10)
    const r = await s.testProfile()
    expect(r.cert).toEqual(cert)
    expect(s.conn).toBe('cert-untrusted')
  })

  it('un fallo al probar queda como error', async () => {
    const s = useFeedStore()
    s.attach(makeBridge({ test: () => Promise.reject(new Error('x')) }).bridge)
    await vi.advanceTimersByTimeAsync(10)
    expect((await s.testProfile()).state).toBe('error')
    expect(s.conn).toBe('error')
  })

  it('cambiar de perfil activo vacía los datos de la sesión y reconecta', async () => {
    const s = useFeedStore()
    const b = makeBridge()
    s.attach(b.bridge)
    await vi.advanceTimersByTimeAsync(10)
    b.push(ev(1, { category: 'malware' }))
    await vi.advanceTimersByTimeAsync(300)
    expect(s.live).toHaveLength(1)
    await s.selectProfile(PROFILE_B.id)
    expect(s.settings.activeProfileId).toBe(PROFILE_B.id)
    expect(s.activeProfile.name).toBe('Raspberry')
    expect(s.live).toHaveLength(0)
    expect(s.events).toBe(0)
    expect(s.catCounts.malware).toBe(0)
    expect(b.api.selectProfile).toHaveBeenCalledWith(PROFILE_B.id)
  })

  it('seleccionar el perfil ya activo no hace nada', async () => {
    const s = useFeedStore()
    const b = makeBridge()
    s.attach(b.bridge)
    await vi.advanceTimersByTimeAsync(10)
    await s.selectProfile('default')
    expect(b.api.selectProfile).not.toHaveBeenCalled()
  })

  it('saveProfile devuelve el id del perfil nuevo; la contraseña se guarda por perfil', async () => {
    const s = useFeedStore()
    const b = makeBridge()
    s.attach(b.bridge)
    await vi.advanceTimersByTimeAsync(10)
    const id = await s.saveProfile({ name: 'Raspberry', url: 'http://10.0.0.9' })
    expect(id).toBe(PROFILE_B.id)
    await s.savePassword('secreto', id!)
    expect(b.api.setPassword).toHaveBeenCalledWith('secreto', PROFILE_B.id)
    expect(s.hasPassword).toBe(false) // la contraseña es de otro perfil, no del activo
  })

  it('editar la URL del perfil activo vacía los datos; renombrarlo no', async () => {
    const s = useFeedStore()
    const b = makeBridge()
    s.attach(b.bridge)
    await vi.advanceTimersByTimeAsync(10)
    b.push(ev(1))
    await vi.advanceTimersByTimeAsync(300)
    await s.saveProfile({ id: 'default', name: 'Casa', url: DEFAULT_SETTINGS.profiles[0]!.url })
    expect(s.live).toHaveLength(1)
    await s.saveProfile({ id: 'default', name: 'Casa', url: 'http://192.168.1.99' })
    expect(s.live).toHaveLength(0)
  })

  describe('clientes', () => {
    const CLIENTS: ClientStat[] = [
      {
        ip: '10.0.0.1',
        name: 'Portátil',
        total: 100,
        blocked: 10,
        mac: 'AA:BB:CC:00:00:01',
        vendor: 'Dell',
        ips: ['10.0.0.1', 'fd00::1'],
        lastQuery: 5000,
      },
      {
        ip: 'fd00::1',
        name: null,
        total: 50,
        blocked: 20,
        mac: 'aa:bb:cc:00:00:01',
        ips: ['10.0.0.1', 'fd00::1'],
        lastQuery: 9000,
      },
      {
        ip: '10.0.0.2',
        name: 'Móvil',
        total: 300,
        blocked: 150,
        mac: '11:22:33:44:55:66',
        vendor: 'Apple',
      },
      { ip: '10.0.0.3', name: null, total: 20, blocked: 0 },
    ]
    const evc = (
      id: number,
      client: string,
      over: Partial<FeedEvent> = {},
      outcome: 'blocked' | 'allowed' = 'allowed',
    ): FeedEvent => {
      const e = ev(id, over, outcome)
      e.query.client = client
      return e
    }
    async function setup(clients = CLIENTS) {
      const s = useFeedStore()
      const b = makeBridge({ clients })
      s.attach(b.bridge)
      await vi.advanceTimersByTimeAsync(10)
      return { s, b }
    }

    it('pide hasta 100 clientes al origen', async () => {
      const s = useFeedStore()
      const b = makeBridge()
      const spy = vi.spyOn(b.bridge.source, 'clients')
      s.attach(b.bridge)
      await vi.advanceTimersByTimeAsync(10)
      expect(spy).toHaveBeenCalledWith(100)
    })

    it('agrupa por MAC: una fila por dispositivo con totales sumados', async () => {
      const { s } = await setup()
      expect(s.clientsTotal).toBe(3)
      const dev = s.clientRows.find((r) => r.ip === '10.0.0.1')!
      expect(dev.total).toBe(150)
      expect(dev.blocked).toBe(30)
      expect(dev.ips).toEqual(['10.0.0.1', 'fd00::1'])
      expect(dev.name).toBe('Portátil')
      expect(dev.lastQuery).toBe(9000)
    })

    it('selección única, aditiva y dispositivo con 2 IPs', async () => {
      const { s } = await setup()
      s.toggleClient('fd00::1')
      expect(s.filter.clients).toEqual(['10.0.0.1', 'fd00::1'])
      expect(s.isClientSelected('10.0.0.1')).toBe(true)
      expect(s.selectedClients.map((r) => r.ip)).toEqual(['10.0.0.1'])
      s.toggleClient('10.0.0.2')
      expect(s.filter.clients).toEqual(['10.0.0.2'])
      s.toggleClient('10.0.0.3', true)
      expect(s.filter.clients).toEqual(['10.0.0.2', '10.0.0.3'])
      s.toggleClient('10.0.0.1', true)
      expect(s.filter.clients).toEqual(['10.0.0.2', '10.0.0.3', '10.0.0.1', 'fd00::1'])
      s.toggleClient('10.0.0.1', true)
      expect(s.filter.clients).toEqual(['10.0.0.2', '10.0.0.3'])
      s.toggleClient('10.0.0.3')
      expect(s.filter.clients).toEqual(['10.0.0.3'])
      s.toggleClient('10.0.0.3')
      expect(s.filter.clients).toEqual([])
      s.setClients(['10.0.0.2', '10.0.0.2'])
      expect(s.filter.clients).toEqual(['10.0.0.2'])
      expect(s.hasFilter).toBe(true)
      s.clearFilters()
      expect(s.filter.clients).toEqual([])
      expect(s.hasFilter).toBe(false)
    })

    it('ordena por columna con empate estable por IP', async () => {
      const { s } = await setup()
      expect(s.clientRows.map((r) => r.ip)).toEqual(['10.0.0.2', '10.0.0.1', '10.0.0.3'])
      s.clientSortDir = 'asc'
      expect(s.clientRows.map((r) => r.ip)).toEqual(['10.0.0.3', '10.0.0.1', '10.0.0.2'])
      s.clientSort = 'blocked'
      s.clientSortDir = 'desc'
      expect(s.clientRows.map((r) => r.ip)).toEqual(['10.0.0.2', '10.0.0.1', '10.0.0.3'])
      s.clientSort = 'pct'
      expect(s.clientRows.map((r) => r.ip)).toEqual(['10.0.0.2', '10.0.0.1', '10.0.0.3'])
      s.clientSort = 'name'
      s.clientSortDir = 'asc'
      expect(s.clientRows.map((r) => r.label)).toEqual(['10.0.0.3', 'Móvil', 'Portátil'])
      s.clientSort = 'recent'
      s.clientSortDir = 'desc'
      expect(s.clientRows[0]!.ip).toBe('10.0.0.1')
    })

    it('busca por IP, nombre, MAC y fabricante, con varias palabras', async () => {
      const { s } = await setup()
      s.clientQuery = '  PORT '
      expect(s.clientRows.map((r) => r.ip)).toEqual(['10.0.0.1'])
      s.clientQuery = 'fd00::1'
      expect(s.clientRows.map((r) => r.ip)).toEqual(['10.0.0.1'])
      s.clientQuery = '112233'
      expect(s.clientRows.map((r) => r.ip)).toEqual(['10.0.0.2'])
      s.clientQuery = 'apple 10.0.0'
      expect(s.clientRows.map((r) => r.ip)).toEqual(['10.0.0.2'])
      s.clientQuery = 'apple dell'
      expect(s.clientRows).toHaveLength(0)
      expect(s.clientsTotal).toBe(3)
    })

    it('sin selección las vistas son exactamente las globales', async () => {
      const { s, b } = await setup()
      b.push(evc(1, '10.0.0.1', { category: 'ads', sev: 2 }, 'blocked'))
      b.push(evc(2, '10.0.0.2'))
      await vi.advanceTimersByTimeAsync(1300)
      expect(s.viewCatCounts).toEqual(s.catCounts)
      expect(s.viewSevCounts).toEqual(s.sevCounts)
      expect(s.viewQps).toEqual(s.qps)
      expect(s.viewQpsNow).toBe(s.qpsNow)
      expect(s.viewTopBlocked).toEqual(s.topBlocked)
      expect(s.viewThreat).toEqual(s.threat)
      expect(s.viewSummary?.total).toBe(SUMMARY.total)
      expect(s.viewSummary?.fromPihole).toBe(true)
    })

    it('las vistas con 2 clientes seleccionados suman sus eventos', async () => {
      const { s, b } = await setup()
      b.push(evc(1, '10.0.0.1', { category: 'ads', sev: 2 }, 'blocked'))
      b.push(evc(2, 'fd00::1', { category: 'ads', sev: 2 }, 'blocked'))
      b.push(evc(3, '10.0.0.2', { category: 'malware', sev: 4 }))
      b.push(evc(4, '10.0.0.3', { category: 'tracking', sev: 3 }))
      b.push(evc(5, '10.0.0.3', { category: 'tracking', sev: 3 }, 'blocked'))
      await vi.advanceTimersByTimeAsync(1300)
      s.toggleClient('10.0.0.1') // dispositivo: 2 IPs
      expect(s.viewCatCounts).toEqual({ ads: 2, tracking: 0, malware: 0, telemetry: 0, other: 0 })
      expect(s.viewSevCounts).toEqual([0, 2, 0, 0])
      expect(s.viewTopBlocked).toEqual([
        { domain: 'd1.example', count: 1 },
        { domain: 'd2.example', count: 1 },
      ])
      expect(s.viewTopAllowed).toEqual([])
      s.toggleClient('10.0.0.3', true)
      expect(s.viewCatCounts).toEqual({ ads: 2, tracking: 2, malware: 0, telemetry: 0, other: 0 })
      expect(s.viewSevCounts).toEqual([0, 2, 2, 0])
      expect(s.viewQps.reduce((a, c) => a + c, 0)).toBe(4)
      expect(s.viewQps).toHaveLength(60)
      expect(s.viewTopAllowed).toEqual([{ domain: 'd4.example', count: 1 }])
      expect(s.viewThreat.score).toBeGreaterThan(0)
      expect(s.viewThreat.score).not.toBe(s.threat.score)
      // totales de Pi-hole de los dispositivos: 150 + 20
      expect(s.viewSummary).toMatchObject({ total: 170, blocked: 30, fromPihole: true, clients: 2 })
      // filteredLive respeta el conjunto
      expect(s.filteredLive.map((e) => e.query.id).sort()).toEqual([1, 2, 4, 5])
    })

    it('el detalle trae dominios, qtypes, países y recientes del dispositivo', async () => {
      const { s, b } = await setup()
      b.push(
        evc(1, '10.0.0.1', { category: 'ads', geo: { cc: 'DE', lat: 0, lon: 0, approx: false } }),
      )
      b.push(
        evc(
          2,
          'fd00::1',
          { category: 'ads', geo: { cc: 'FR', lat: 0, lon: 0, approx: false } },
          'blocked',
        ),
      )
      await vi.advanceTimersByTimeAsync(1300)
      const d = s.clientDetail('fd00::1')!
      expect(d.row.ip).toBe('10.0.0.1')
      expect(d.row.live).toBe(2)
      expect(d.row.liveBlocked).toBe(1)
      expect(d.row.topCategory).toBe('ads')
      expect(d.row.active).toBe(true)
      expect(d.cats[0]).toBe(2)
      expect(d.domains).toHaveLength(2)
      expect(d.qtypes).toEqual([{ qtype: 'A', n: 2 }])
      expect(d.countries.map((c) => c.cc).sort()).toEqual(['DE', 'FR'])
      expect(d.recent.map((e) => e.query.id)).toEqual([2, 1])
      expect(d.series).toHaveLength(30)
      expect(s.clientDetail('9.9.9.9')).toBeNull()
      s.openClient('10.0.0.1')
      expect(s.openedClient).toBe('10.0.0.1')
    })

    it('un cliente solo visto en eventos aparece en la lista; los eventos en pausa se acumulan', async () => {
      const { s, b } = await setup([])
      s.paused = true
      b.push(evc(1, '172.16.0.9', {}, 'blocked'))
      await vi.advanceTimersByTimeAsync(300)
      expect(s.live).toHaveLength(0)
      expect(s.clientRows).toHaveLength(1)
      expect(s.clientRows[0]).toMatchObject({ ip: '172.16.0.9', live: 1, liveBlocked: 1, total: 1 })
    })

    it('resetSession vacía acumuladores, selección y búsqueda', async () => {
      const { s, b } = await setup()
      b.push(evc(1, '10.0.0.2', { category: 'ads' }))
      await vi.advanceTimersByTimeAsync(1300)
      s.toggleClient('10.0.0.2')
      s.clientQuery = 'x'
      s.openClient('10.0.0.2')
      await s.selectProfile(PROFILE_B.id)
      expect(s.filter.clients).toEqual([])
      expect(s.clientQuery).toBe('')
      expect(s.openedClient).toBeNull()
      expect(s.viewCatCounts.ads).toBe(0)
      s.toggleClient('10.0.0.2')
      expect(s.viewCatCounts.ads).toBe(0)
      expect(s.clientDetail('10.0.0.2')?.row.live ?? 0).toBe(0)
    })

    it('limita los acumuladores a 300 clientes y los dominios por cliente a 300', async () => {
      const { s, b } = await setup([])
      for (let i = 0; i < 320; i++) b.push(evc(i, `10.1.${Math.floor(i / 250)}.${i % 250}`))
      await vi.advanceTimersByTimeAsync(300)
      expect(s.clientsTotal).toBe(300)
      expect(s.clientDetail('10.1.0.0')).toBeNull() // el menos reciente se descartó
      expect(s.clientDetail('10.1.1.69')).not.toBeNull()
      for (let i = 0; i < 350; i++) b.push(evc(1000 + i, '10.9.9.9'))
      await vi.advanceTimersByTimeAsync(300)
      expect(s.clientDetail('10.9.9.9')!.domains.length).toBeLessThanOrEqual(20)
      s.toggleClient('10.9.9.9')
      expect(s.viewSummary!.uniqueDomains).toBe(300)
    })

    it('needsSetup refleja un perfil sin URL', async () => {
      const { s } = await setup()
      s.settings = {
        ...s.settings,
        profiles: [{ ...s.settings.profiles[0]!, url: 'http://pihole.test' }],
      }
      expect(s.needsSetup).toBe(false)
      s.settings = { ...s.settings, profiles: [{ ...s.settings.profiles[0]!, url: '' }] }
      expect(s.needsSetup).toBe(true)
    })
  })
})
