import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CertInfo, ConnectionState, PiholeApiVersion, Summary } from '../shared/types'
import type { PiholeApi, PiholeApiOptions } from './pihole/api'
import { PiholeError } from './pihole/client'
import { PiholeService, type PiholeServiceDeps } from './service'
import {
  createSettingsStore,
  SettingsError,
  type SecretCipher,
  type SettingsStore,
} from './settings'

const cipher: SecretCipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(Buffer.from(s, 'utf8').reverse()),
  decryptString: (b) => Buffer.from(b).reverse().toString('utf8'),
}
const SUMMARY: Summary = {
  total: 1,
  blocked: 0,
  percentBlocked: 0,
  uniqueDomains: 1,
  activeClients: 1,
  cached: 0,
  qps: 0,
}
const FP = 'cd'.repeat(32)
const CERT: CertInfo = { fingerprint: FP, subject: 'pi.hole', validTo: '2030-01-01T00:00:00.000Z' }

interface FakeApi extends PiholeApi {
  opts: PiholeApiOptions
  logout: ReturnType<typeof vi.fn<() => Promise<void>>>
  ping: ReturnType<typeof vi.fn<() => Promise<void>>>
}

type CreateApi = NonNullable<PiholeServiceDeps['createApi']>
type DetectVersion = NonNullable<PiholeServiceDeps['detectVersion']>
type FetchCertInfo = NonNullable<PiholeServiceDeps['fetchCertInfo']>

let dir: string
let settings: SettingsStore
let apis: FakeApi[]
let states: ConnectionState[]
let pingImpl: (api: FakeApi) => Promise<void>

function makeService(over: Partial<PiholeServiceDeps> = {}) {
  const createApi = vi.fn<CreateApi>(
    (version: PiholeApiVersion, opts: PiholeApiOptions): PiholeApi => {
      const api: FakeApi = {
        kind: version,
        opts,
        ping: vi.fn<PiholeApi['ping']>(() => pingImpl(api)),
        recentQueries: vi.fn<PiholeApi['recentQueries']>(async () => []),
        queriesAfter: vi.fn<PiholeApi['queriesAfter']>(async () => []),
        listNames: vi.fn<PiholeApi['listNames']>(async () => new Map()),
        summary: vi.fn<PiholeApi['summary']>(async () => SUMMARY),
        topDomains: vi.fn<PiholeApi['topDomains']>(async () => []),
        clients: vi.fn<PiholeApi['clients']>(async () => []),
        logout: vi.fn<PiholeApi['logout']>(async () => {}),
      }
      apis.push(api)
      return api
    },
  )
  const service = new PiholeService({
    settings,
    sendState: (s) => states.push(s),
    sendEvent: () => {},
    createGeo: () => ({
      lookup: async () => ({ cc: null, lat: null, lon: null, approx: false }),
      dispose: () => {},
    }),
    createApi,
    // Sin red real: 'auto' se resuelve a v6 salvo que el test pase otra cosa.
    detectVersion: async () => 'v6',
    ...over,
  })
  return { service, createApi }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'phg-svc-'))
  settings = createSettingsStore({ dir, cipher, home: () => ({ lat: 0, lon: 0, label: '—' }) })
  // El perfil de fábrica nace sin URL; estos tests parten de uno ya configurado.
  settings.saveProfile({ id: 'default', name: 'Pi-hole', url: 'http://192.0.2.33:8082' })
  apis = []
  states = []
  pingImpl = async () => {}
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('cliente del perfil activo', () => {
  it('construye el cliente con la URL y la contraseña del perfil activo (no de otro)', async () => {
    const b = settings.saveProfile({ name: 'B', url: 'http://10.0.0.9:8080', apiVersion: 'v6' })
      .profiles[1]!.id
    settings.setPassword('clave-a', 'default')
    settings.setPassword('clave-b', b)
    const { service, createApi } = makeService()
    await service.selectProfile(b)
    await service.summary()
    expect(createApi).toHaveBeenCalledTimes(1)
    const [version, opts] = createApi.mock.calls[0]!
    expect(version).toBe('v6')
    expect(opts.baseUrl).toBe('http://10.0.0.9:8080')
    expect(await opts.getPassword()).toBe('clave-b')
  })

  it('reutiliza el mismo cliente entre llamadas', async () => {
    const { service, createApi } = makeService()
    await service.summary()
    await service.topBlocked(5)
    await service.clients(5)
    expect(createApi).toHaveBeenCalledTimes(1)
  })

  it('apiVersion fija: no detecta; por defecto sin detectVersion usa v6', async () => {
    const detectVersion = vi.fn<DetectVersion>(async () => 'v5' as const)
    const { service, createApi } = makeService({ detectVersion })
    settings.saveProfile({
      id: 'default',
      name: 'P',
      url: 'http://192.0.2.33:8082',
      apiVersion: 'v6',
    })
    await service.summary()
    expect(detectVersion).not.toHaveBeenCalled()
    expect(createApi.mock.calls[0]![0]).toBe('v6')
    const plain = makeService()
    settings.saveProfile({
      id: 'default',
      name: 'P',
      url: 'http://192.0.2.33:8082',
      apiVersion: 'auto',
    })
    await plain.service.summary()
    expect(plain.createApi.mock.calls[0]![0]).toBe('v6')
  })

  it('auto: detecta una sola vez por perfil/URL y cachea, incluso tras un reset', async () => {
    const detectVersion = vi.fn<DetectVersion>(async () => 'v5' as const)
    const getFetch = vi.fn<NonNullable<PiholeServiceDeps['getFetch']>>(() => undefined)
    const { service, createApi } = makeService({ detectVersion, getFetch })
    await service.summary()
    await service.reset({ client: true })
    await service.summary()
    expect(detectVersion).toHaveBeenCalledTimes(1)
    expect(detectVersion).toHaveBeenCalledWith('http://192.0.2.33:8082', { fetchImpl: undefined })
    expect(createApi.mock.calls.map((c) => c[0])).toEqual(['v5', 'v5'])
  })

  it('pasa el fetch del perfil al cliente y a la detección', async () => {
    const myFetch = (async () => new Response('')) as typeof fetch
    const detectVersion = vi.fn<DetectVersion>(async () => 'v6' as const)
    const { service, createApi } = makeService({ getFetch: () => myFetch, detectVersion })
    await service.summary()
    expect(createApi.mock.calls[0]![1].fetchImpl).toBe(myFetch)
    expect(detectVersion).toHaveBeenCalledWith(expect.any(String), { fetchImpl: myFetch })
  })

  it('cambiar de perfil cierra la sesión del anterior y construye otro cliente', async () => {
    const b = settings.saveProfile({ name: 'B', url: 'http://10.0.0.9', apiVersion: 'v6' })
      .profiles[1]!.id
    const { service, createApi } = makeService()
    await service.summary()
    const first = apis[0]!
    await service.selectProfile(b)
    expect(first.logout).toHaveBeenCalledTimes(1)
    await service.summary()
    expect(createApi).toHaveBeenCalledTimes(2)
    expect(apis[1]!.opts.baseUrl).toBe('http://10.0.0.9')
  })

  it('seleccionar el perfil ya activo no reconecta', async () => {
    const { service, createApi } = makeService()
    await service.summary()
    await service.selectProfile('default')
    await service.summary()
    expect(createApi).toHaveBeenCalledTimes(1)
  })

  it('editar la URL, la versión o la contraseña del perfil activo resetea; el nombre no', async () => {
    const { service, createApi } = makeService()
    await service.summary()
    await service.saveProfile({
      id: 'default',
      name: 'Renombrado',
      url: 'http://192.0.2.33:8082',
    })
    await service.summary()
    expect(createApi).toHaveBeenCalledTimes(1)
    await service.saveProfile({
      id: 'default',
      name: 'Renombrado',
      url: 'http://192.168.1.99:8082',
    })
    await service.summary()
    expect(createApi).toHaveBeenCalledTimes(2)
    await service.saveProfile({
      id: 'default',
      name: 'Renombrado',
      url: 'http://192.168.1.99:8082',
      apiVersion: 'v6',
    })
    await service.summary()
    expect(createApi).toHaveBeenCalledTimes(3)
    await service.setPassword('nueva')
    await service.summary()
    expect(createApi).toHaveBeenCalledTimes(4)
  })

  it('guardar la contraseña de un perfil NO activo no resetea', async () => {
    const b = settings.saveProfile({ name: 'B', url: 'http://10.0.0.9' }).profiles[1]!.id
    const { service, createApi } = makeService()
    await service.summary()
    await service.setPassword('x', b)
    await service.summary()
    expect(createApi).toHaveBeenCalledTimes(1)
    expect(service.hasPassword(b)).toBe(true)
    expect(service.hasPassword()).toBe(false)
  })

  it('borrar el perfil activo reconecta con el siguiente', async () => {
    const b = settings.saveProfile({ name: 'B', url: 'http://10.0.0.9' }).profiles[1]!.id
    const { service } = makeService()
    await service.selectProfile(b)
    await service.summary()
    const after = await service.removeProfile(b)
    expect(after.activeProfileId).toBe('default')
    expect(apis[0]!.logout).toHaveBeenCalled()
    await service.summary()
    expect(apis[1]!.opts.baseUrl).toBe('http://192.0.2.33:8082')
  })

  it('un reset durante la construcción descarta el cliente de la configuración vieja', async () => {
    let release: (v: 'v5' | 'v6') => void = () => {}
    const detectVersion = vi.fn<DetectVersion>(
      () =>
        new Promise<'v5' | 'v6'>((r) => {
          release = r
        }),
    )
    const { service, createApi } = makeService({ detectVersion })
    const pending = service.summary()
    await Promise.resolve()
    const b = settings.saveProfile({ name: 'B', url: 'http://10.0.0.9', apiVersion: 'v6' })
      .profiles[1]!.id
    await service.selectProfile(b)
    release('v6')
    await pending
    // el cliente efectivo es el de B, nunca el de default
    expect(apis.at(-1)!.opts.baseUrl).toBe('http://10.0.0.9')
    expect(createApi.mock.calls.some((c) => c[1].baseUrl === 'http://10.0.0.9')).toBe(true)
  })

  it('dispose cierra la sesión', async () => {
    const { service } = makeService()
    await service.summary()
    await service.dispose()
    expect(apis[0]!.logout).toHaveBeenCalledTimes(1)
  })
})

describe('testProfile', () => {
  it('ok: devuelve versión y publica el estado si no hay feed', async () => {
    const { service } = makeService({ detectVersion: async () => 'v5' })
    const r = await service.testProfile()
    expect(r).toEqual({ state: 'ok', version: 'v5', cert: null })
    expect(states).toEqual(['ok'])
  })

  it('auth-failed conserva la versión; unreachable no', async () => {
    const { service } = makeService({ detectVersion: async () => 'v6' })
    pingImpl = async () => {
      throw new PiholeError('auth-failed', 'x')
    }
    expect(await service.testProfile()).toEqual({ state: 'auth-failed', version: 'v6', cert: null })
    pingImpl = async () => {
      throw new PiholeError('unreachable', 'x')
    }
    expect(await service.testProfile()).toEqual({ state: 'unreachable', version: null, cert: null })
  })

  it('un error que no es de Pi-hole es "error"', async () => {
    const { service } = makeService()
    pingImpl = async () => {
      throw new Error('boom')
    }
    expect((await service.testProfile()).state).toBe('error')
  })

  it('error al detectar la versión: estado del error, sin versión', async () => {
    const { service } = makeService({
      detectVersion: async () => {
        throw new PiholeError('unreachable', 'sin red')
      },
    })
    expect(await service.testProfile()).toEqual({ state: 'unreachable', version: null, cert: null })
  })

  it('cert-untrusted: rellena el certificado con fetchCertInfo', async () => {
    const fetchCertInfo = vi.fn<FetchCertInfo>(async () => CERT)
    const { service } = makeService({ fetchCertInfo })
    pingImpl = async () => {
      throw new PiholeError('cert-untrusted', 'x')
    }
    const r = await service.testProfile()
    expect(r).toEqual({ state: 'cert-untrusted', version: null, cert: CERT })
    expect(fetchCertInfo).toHaveBeenCalledWith('http://192.0.2.33:8082')
  })

  it('cert-untrusted sin fetchCertInfo, o si este falla: cert null', async () => {
    pingImpl = async () => {
      throw new PiholeError('cert-untrusted', 'x')
    }
    expect((await makeService().service.testProfile()).cert).toBeNull()
    const failing = makeService({
      fetchCertInfo: async () => {
        throw new Error('x')
      },
    })
    expect((await failing.service.testProfile()).cert).toBeNull()
  })

  it('fetchCertInfo no se llama con otros errores', async () => {
    const fetchCertInfo = vi.fn<FetchCertInfo>(async () => CERT)
    const { service } = makeService({ fetchCertInfo })
    pingImpl = async () => {
      throw new PiholeError('unreachable', 'x')
    }
    await service.testProfile()
    expect(fetchCertInfo).not.toHaveBeenCalled()
  })

  it('un perfil no activo usa un cliente temporal, cierra su sesión y no toca el estado global', async () => {
    const b = settings.saveProfile({ name: 'B', url: 'http://10.0.0.9', apiVersion: 'v6' })
      .profiles[1]!.id
    settings.setPassword('clave-b', b)
    const { service } = makeService()
    const r = await service.testProfile(b)
    expect(r.state).toBe('ok')
    expect(apis).toHaveLength(1)
    expect(apis[0]!.opts.baseUrl).toBe('http://10.0.0.9')
    expect(await apis[0]!.opts.getPassword()).toBe('clave-b')
    expect(apis[0]!.logout).toHaveBeenCalledTimes(1)
    expect(states).toEqual([])
  })

  it('rechaza ids inválidos o inexistentes', async () => {
    const { service } = makeService()
    await expect(service.testProfile('../x')).rejects.toThrow(SettingsError)
    await expect(service.testProfile('11111111-1111-4111-8111-111111111111')).rejects.toThrow(
      SettingsError,
    )
  })

  it('con el feed en marcha no pisa el estado', async () => {
    vi.useFakeTimers()
    try {
      const { service } = makeService()
      service.startFeed()
      await service.testProfile()
      expect(states.filter((s) => s === 'ok').length).toBeLessThanOrEqual(1)
      service.stopFeed()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('trustCert', () => {
  it('guarda la huella solo si coincide con la que ve main ahora, y reconecta', async () => {
    const fetchCertInfo = vi.fn<FetchCertInfo>(async () => CERT)
    const { service, createApi } = makeService({ fetchCertInfo })
    await service.summary()
    const after = await service.trustCert('default', FP.toUpperCase())
    expect(after.profiles[0]!.tlsFingerprint).toBe(FP)
    expect(settings.get().profiles[0]!.tlsFingerprint).toBe(FP)
    await service.summary()
    expect(createApi).toHaveBeenCalledTimes(2)
    expect(apis[0]!.logout).toHaveBeenCalled()
  })

  it('rechaza si la URL del perfil cambia mientras se lee el certificado', async () => {
    const { service } = makeService({
      fetchCertInfo: async () => {
        settings.saveProfile({
          id: 'default',
          name: 'P',
          url: 'https://otro.example',
          apiVersion: 'auto',
        })
        return CERT
      },
    })
    await expect(service.trustCert('default', FP)).rejects.toThrow(SettingsError)
    expect(settings.get().profiles[0]!.tlsFingerprint).toBeNull()
  })

  it('rechaza una huella arbitraria del renderer', async () => {
    const { service } = makeService({ fetchCertInfo: async () => CERT })
    await expect(service.trustCert('default', 'ef'.repeat(32))).rejects.toThrow(SettingsError)
    expect(settings.get().profiles[0]!.tlsFingerprint).toBeNull()
  })

  it('rechaza sin fetchCertInfo, si no hay certificado o con datos mal formados', async () => {
    await expect(makeService().service.trustCert('default', FP)).rejects.toThrow(SettingsError)
    await expect(
      makeService({ fetchCertInfo: async () => null }).service.trustCert('default', FP),
    ).rejects.toThrow(SettingsError)
    const { service } = makeService({ fetchCertInfo: async () => CERT })
    await expect(service.trustCert('default', 'abc')).rejects.toThrow(SettingsError)
    await expect(service.trustCert('../x', FP)).rejects.toThrow(SettingsError)
    await expect(service.trustCert('11111111-1111-4111-8111-111111111111', FP)).rejects.toThrow(
      SettingsError,
    )
    expect(settings.get().profiles[0]!.tlsFingerprint).toBeNull()
  })
})

describe('descubrimiento', () => {
  it('devuelve lo que encuentre y por defecto una lista vacía', async () => {
    const found = [{ url: 'http://192.168.1.2', version: 'v6' as const, tls: null }]
    expect(await makeService({ discover: async () => found }).service.discover()).toEqual(found)
    expect(await makeService().service.discover()).toEqual([])
  })

  it('cancelDiscover aborta la señal y la búsqueda cancelada devuelve []', async () => {
    let signal!: AbortSignal
    const discover = (s: AbortSignal) =>
      new Promise<never>((_, rej) => {
        signal = s
        s.addEventListener('abort', () => rej(new Error('abortado')))
      })
    const { service } = makeService({ discover })
    const p = service.discover()
    await Promise.resolve()
    service.cancelDiscover()
    expect(signal.aborted).toBe(true)
    expect(await p).toEqual([])
  })

  it('una búsqueda nueva cancela la anterior', async () => {
    const signals: AbortSignal[] = []
    const discover = (s: AbortSignal) =>
      new Promise<never[]>((res) => {
        signals.push(s)
        s.addEventListener('abort', () => res([]))
      })
    const { service } = makeService({ discover })
    const a = service.discover()
    await Promise.resolve()
    const b = service.discover()
    await Promise.resolve()
    expect(signals[0]!.aborted).toBe(true)
    expect(signals[1]!.aborted).toBe(false)
    service.cancelDiscover()
    await Promise.all([a, b])
  })

  it('los errores reales (no cancelaciones) se propagan', async () => {
    const { service } = makeService({
      discover: async () => {
        throw new Error('red caída')
      },
    })
    await expect(service.discover()).rejects.toThrow('red caída')
  })
})

describe('createApi por defecto', () => {
  it('una versión v5 crea el cliente v5 (no el v6)', async () => {
    const service = new PiholeService({
      settings,
      sendState: (s) => states.push(s),
      sendEvent: () => {},
      createGeo: () => ({
        lookup: async () => ({ cc: null, lat: null, lon: null, approx: false }),
        dispose: () => {},
      }),
      detectVersion: async () => 'v5',
    })
    settings.saveProfile({ id: 'default', name: 'P', url: 'http://127.0.0.1:9', apiVersion: 'v5' })
    // el puerto 9 no escucha: llegar a 'unreachable' demuestra que se construyó un cliente y se intentó la red
    expect((await service.testProfile()).state).toBe('unreachable')
  })
})

describe('primer arranque (perfil sin URL)', () => {
  const blank = () => {
    const d = mkdtempSync(join(tmpdir(), 'phg-svc0-'))
    return {
      d,
      store: createSettingsStore({ dir: d, cipher, home: () => ({ lat: 0, lon: 0, label: '—' }) }),
    }
  }

  it('startFeed no intenta conectar: estado idle y ningún cliente creado', async () => {
    const { d, store } = blank()
    settings = store
    const { service, createApi } = makeService()
    service.startFeed()
    expect(states).toEqual(['idle'])
    expect(createApi).not.toHaveBeenCalled()
    await service.dispose()
    rmSync(d, { recursive: true, force: true })
  })

  it('testProfile devuelve idle sin tocar la red y los datos fallan con un error claro', async () => {
    const { d, store } = blank()
    settings = store
    const detectVersion = vi.fn<DetectVersion>(async () => 'v6' as const)
    const { service, createApi } = makeService({ detectVersion })
    expect(await service.testProfile()).toEqual({ state: 'idle', version: null, cert: null })
    expect(states).toEqual(['idle'])
    await expect(service.clients(5)).rejects.toBeInstanceOf(PiholeError)
    expect(detectVersion).not.toHaveBeenCalled()
    expect(createApi).not.toHaveBeenCalled()
    rmSync(d, { recursive: true, force: true })
  })

  it('al guardar la URL del perfil activo, el feed pendiente arranca', async () => {
    const { d, store } = blank()
    settings = store
    const { service, createApi } = makeService()
    service.startFeed()
    expect(createApi).not.toHaveBeenCalled()
    await service.saveProfile({
      id: 'default',
      name: 'Pi-hole',
      url: 'http://pihole.lan',
      apiVersion: 'v6',
    })
    await vi.waitFor(() => expect(createApi).toHaveBeenCalled())
    await service.dispose()
    rmSync(d, { recursive: true, force: true })
  })
})
