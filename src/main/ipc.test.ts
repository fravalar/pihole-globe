import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../shared/types'

type Frame = { url: string }
type Handler = (
  event: { senderFrame?: Frame; sender?: { mainFrame: Frame } },
  ...args: unknown[]
) => unknown
/** evento de un frame; por defecto es el frame principal (los iframes no lo son) */
const ev = (url: string, main = true) => {
  const f = { url }
  return { senderFrame: f, sender: { mainFrame: main ? f : { url } } }
}
const handlers = new Map<string, Handler>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      handlers.set(channel, fn)
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel)
    },
  },
}))

const { registerIpc, validateLimit } = await import('./ipc')
const { PiholeService } = await import('./service')
const { createSettingsStore } = await import('./settings')

const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s, 'utf8'),
  decryptString: (b: Buffer) => b.toString('utf8'),
}
const OK = ev('http://localhost:5173/')
const call = (channel: string, ...args: unknown[]) =>
  Promise.resolve().then(() => handlers.get(channel)!(OK, ...args))

let dir: string
let off: () => void

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'phg-ipc-'))
  const settings = createSettingsStore({ dir, cipher })
  const service = new PiholeService({
    settings,
    sendState: () => {},
    sendEvent: () => {},
    createGeo: () => ({
      lookup: async () => ({ cc: null, lat: null, lon: null, approx: false }),
      dispose: () => {},
    }),
  })
  off = registerIpc({
    service,
    settings,
    isTrustedUrl: (u) => u.startsWith('http://localhost:5173'),
  })
})
afterEach(() => {
  off()
  rmSync(dir, { recursive: true, force: true })
})

describe('registerIpc', () => {
  it('registra todos los canales de perfiles y los retira al terminar', () => {
    for (const c of [
      IPC.profileSave,
      IPC.profileRemove,
      IPC.profileSelect,
      IPC.trustCert,
      IPC.discover,
      IPC.discoverCancel,
      IPC.connectionTest,
      IPC.passwordSet,
      IPC.passwordHas,
    ]) {
      expect(handlers.has(c)).toBe(true)
    }
    off()
    expect(handlers.size).toBe(0)
    off = registerIpc({ service: {} as never, settings: {} as never, isTrustedUrl: () => true })
  })

  it('rechaza peticiones de un origen no autorizado', () => {
    expect(() =>
      handlers.get(IPC.profileSave)!(ev('https://evil.example/'), { name: 'x', url: 'http://a.b' }),
    ).toThrow('Origen no autorizado')
    expect(() => handlers.get(IPC.discover)!({}, undefined)).toThrow('Origen no autorizado')
  })

  it('profileSave valida el perfil; crea y devuelve los ajustes', async () => {
    await expect(call(IPC.profileSave, { name: '', url: 'http://a.b' })).rejects.toThrow(
      'El nombre debe tener entre',
    )
    await expect(call(IPC.profileSave, { name: 'X', url: 'file:///etc/passwd' })).rejects.toThrow(
      'La URL debe ser http o https',
    )
    await expect(call(IPC.profileSave, 'texto')).rejects.toThrow('Perfil no válido')
    const s = (await call(IPC.profileSave, { name: 'B', url: 'http://10.0.0.9' })) as {
      profiles: unknown[]
    }
    expect(s.profiles).toHaveLength(2)
  })

  it('profileSelect y profileRemove validan el id', async () => {
    const invalid = 'Identificador de perfil no válido'
    for (const [bad, message] of [
      ['../x', invalid],
      [5, invalid],
      [undefined, invalid],
      [null, invalid],
      ['11111111-1111-4111-8111-111111111111', 'El perfil no existe'],
    ]) {
      await expect(call(IPC.profileSelect, bad)).rejects.toThrow(message as string)
      await expect(call(IPC.profileRemove, bad)).rejects.toThrow(message as string)
    }
    await expect(call(IPC.profileRemove, 'default')).rejects.toThrow('último')
  })

  it('trustCert valida id y huella antes de nada', async () => {
    await expect(call(IPC.trustCert, '../x', 'ab'.repeat(32))).rejects.toThrow(
      'Identificador de perfil no válido',
    )
    await expect(call(IPC.trustCert, 'default', 'no-huella')).rejects.toThrow(
      'Huella de certificado no válida',
    )
    await expect(call(IPC.trustCert, 'default', 'ab'.repeat(32))).rejects.toThrow(
      'No se pudo leer el certificado',
    ) // sin fetchCertInfo
  })

  it('contraseña por perfil: valida contraseña e id; hasPassword nunca devuelve el secreto', async () => {
    await expect(call(IPC.passwordSet, '', undefined)).rejects.toThrow('Contraseña no válida')
    await expect(call(IPC.passwordSet, 'x'.repeat(300))).rejects.toThrow('Contraseña no válida')
    await expect(call(IPC.passwordSet, 'x', '../evil')).rejects.toThrow(
      'Identificador de perfil no válido',
    )
    await expect(call(IPC.passwordSet, 5)).rejects.toThrow('Contraseña no válida')
    expect(await call(IPC.passwordHas)).toBe(false)
    await call(IPC.passwordSet, 'secreto')
    expect(await call(IPC.passwordHas)).toBe(true)
    expect(await call(IPC.passwordHas, 'default')).toBe(true)
    await expect(call(IPC.passwordHas, '../evil')).rejects.toThrow(
      'Identificador de perfil no válido',
    )
  })

  it('testProfile valida el id', async () => {
    await expect(call(IPC.connectionTest, '../x')).rejects.toThrow(
      'Identificador de perfil no válido',
    )
    await expect(call(IPC.connectionTest, 7)).rejects.toThrow('Identificador de perfil no válido')
  })

  it('settingsSet no puede tocar los perfiles', async () => {
    await call(IPC.settingsSet, {
      profiles: [],
      activeProfileId: 'x',
      piholeUrl: 'http://evil.example',
    })
    const s = (await call(IPC.settingsGet)) as {
      profiles: { url: string }[]
      activeProfileId: string
    }
    expect(s.profiles).toHaveLength(1)
    expect(s.profiles[0]!.url).not.toContain('evil')
    expect(s.activeProfileId).toBe('default')
  })

  it('discover y discoverCancel funcionan sin implementación inyectada', async () => {
    expect(await call(IPC.discover)).toEqual([])
    await expect(call(IPC.discoverCancel)).resolves.toBeUndefined()
  })
})

describe('validateLimit', () => {
  it('acepta enteros 1..100', () => {
    expect(validateLimit(8)).toBe(8)
    expect(validateLimit(100)).toBe(100)
    for (const bad of [0, 101, 1.5, '8', null])
      expect(() => validateLimit(bad)).toThrow('Límite no válido')
  })
})
