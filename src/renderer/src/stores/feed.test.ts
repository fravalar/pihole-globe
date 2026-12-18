import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ConnectionState, FeedEvent, FeedSource, PreloadApi, Summary, TestResult } from '../../../shared/types'
import { DEFAULT_SETTINGS } from '../../../shared/types'
import { useFeedStore, type Bridge } from './feed'

const ev = (id: number, over: Partial<FeedEvent> = {}, outcome: 'blocked' | 'allowed' = 'allowed'): FeedEvent => ({
  query: { id, time: 1000 + id, client: '192.168.1.34', clientName: null, domain: `d${id}.example`, qtype: 'A', status: 'FORWARDED', outcome, replyMs: 5 },
  category: 'other', sev: 1, geo: { cc: 'DE', lat: 50, lon: 8, approx: false }, ...over,
})

const SUMMARY: Summary = { total: 10, blocked: 3, percentBlocked: 30, uniqueDomains: 5, activeClients: 2, cached: 1, qps: 1 }

const OK_RESULT: TestResult = { state: 'ok', version: 'v6', cert: null }
const PROFILE_B = { id: '22222222-2222-4222-8222-222222222222', name: 'Raspberry', url: 'http://10.0.0.9', apiVersion: 'v5' as const, tlsFingerprint: null }

function makeBridge(over: { summary?: () => Promise<Summary>; test?: () => Promise<TestResult> } = {}) {
  let emit: (e: FeedEvent) => void = () => {}
  let connCb: (s: ConnectionState) => void = () => {}
  const source: FeedSource = {
    start: (cb) => { emit = cb; return () => {} },
    summary: over.summary ?? (() => Promise.resolve(SUMMARY)),
    topBlocked: () => Promise.resolve([{ domain: 'ads.example', count: 4 }]),
    topAllowed: () => Promise.resolve([]),
    clients: () => Promise.resolve([{ ip: '192.168.1.34', name: null, total: 10, blocked: 3 }]),
  }
  const api = {
    getSettings: () => Promise.resolve({ ...DEFAULT_SETTINGS }),
    hasPassword: () => Promise.resolve(false),
    onConnectionState: (cb: (s: ConnectionState) => void) => { connCb = cb; return () => {} },
    testProfile: over.test ?? (() => Promise.resolve(OK_RESULT)),
    setSettings: (p: object) => Promise.resolve({ ...DEFAULT_SETTINGS, ...p }),
    setPassword: vi.fn(() => Promise.resolve()),
    saveProfile: vi.fn((p: { id?: string; name?: string; url: string }) => {
      const profiles = p.id
        ? DEFAULT_SETTINGS.profiles.map((q) => (q.id === p.id ? { ...q, ...p } : q))
        : [...DEFAULT_SETTINGS.profiles, PROFILE_B]
      return Promise.resolve({ ...DEFAULT_SETTINGS, profiles })
    }),
    selectProfile: vi.fn((id: string) => Promise.resolve({ ...DEFAULT_SETTINGS, profiles: [...DEFAULT_SETTINGS.profiles, PROFILE_B], activeProfileId: id })),
    removeProfile: vi.fn(() => Promise.resolve({ ...DEFAULT_SETTINGS })),
    trustCert: vi.fn(() => Promise.resolve({ ...DEFAULT_SETTINGS })),
    discover: vi.fn(() => Promise.resolve([])),
    cancelDiscover: vi.fn(() => Promise.resolve()),
  } as unknown as PreloadApi
  const bridge: Bridge = { api, source }
  return { api, bridge, push: (e: FeedEvent) => emit(e), conn: (s: ConnectionState) => connCb(s) }
}

describe('feed store', () => {
  beforeEach(() => { vi.useFakeTimers(); setActivePinia(createPinia()) })
  afterEach(() => { useFeedStore().detach(); vi.useRealTimers() })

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
    const cert = { fingerprint: 'ab'.repeat(32), subject: 'CN=pi.hole', validTo: '2031-01-01T00:00:00.000Z' }
    const b = makeBridge({ test: () => Promise.resolve({ state: 'cert-untrusted', version: null, cert }) })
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
})
