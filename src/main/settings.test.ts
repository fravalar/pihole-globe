import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, MAX_PROFILES } from '../shared/types'
import {
  applySettingsPatch,
  createSettingsStore,
  normalizeFingerprint,
  SettingsError,
  validatePiholeUrl,
  type SecretCipher,
} from './settings'

// "Cifrado" de juguete: invierte los bytes, suficiente para comprobar que el texto plano no se escribe.
const fakeCipher: SecretCipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(Buffer.from(s, 'utf8').reverse()),
  decryptString: (b) => Buffer.from(b).reverse().toString('utf8'),
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'phg-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('validatePiholeUrl', () => {
  it('acepta http/https y normaliza al origen', () => {
    expect(validatePiholeUrl('http://192.168.1.33:8082/admin')).toBe('http://192.168.1.33:8082')
    expect(validatePiholeUrl('https://pi.hole')).toBe('https://pi.hole')
  })
  it('rechaza 0.0.0.0 y link-local (metadatos cloud), pero admite localhost y LAN', () => {
    for (const bad of [
      'http://0.0.0.0',
      'http://169.254.169.254',
      'http://[::]',
      'http://[fe80::1]:80',
    ]) {
      expect(() => validatePiholeUrl(bad)).toThrow(SettingsError)
    }
    expect(validatePiholeUrl('http://localhost:8080')).toBe('http://localhost:8080')
    expect(validatePiholeUrl('http://10.0.0.2')).toBe('http://10.0.0.2')
  })
  it('rechaza otros esquemas, credenciales y basura', () => {
    for (const bad of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://x',
      'http://u:p@host',
      'no es url',
      '',
      5,
      null,
    ]) {
      expect(() => validatePiholeUrl(bad)).toThrow(SettingsError)
    }
  })
})

describe('applySettingsPatch', () => {
  it('aplica solo claves conocidas y válidas', () => {
    const next = applySettingsPatch(DEFAULT_SETTINGS, { pollMs: 3000, lang: 'en', evil: 1 })
    expect(next.pollMs).toBe(3000)
    expect(next.lang).toBe('en')
    expect('evil' in next).toBe(false)
  })
  it('rechaza valores fuera de rango', () => {
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, { pollMs: 10 })).toThrow(SettingsError)
    expect(() =>
      applySettingsPatch(DEFAULT_SETTINGS, { home: { lat: 99, lon: 0, label: 'x' } }),
    ).toThrow(SettingsError)
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, { lang: 'fr' })).toThrow(SettingsError)
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, 'texto')).toThrow(SettingsError)
  })
})

describe('createSettingsStore', () => {
  it('persiste los ajustes y los recarga', () => {
    const a = createSettingsStore({ dir, cipher: fakeCipher })
    a.set({ pollMs: 4000 })
    a.saveProfile({ name: 'Raspberry', url: 'http://10.0.0.2:8080', apiVersion: 'v5' })
    const b = createSettingsStore({ dir, cipher: fakeCipher })
    expect(b.get().pollMs).toBe(4000)
    expect(b.get().profiles.map((p) => p.name)).toEqual(['Pi-hole', 'Raspberry'])
  })

  it('la contraseña va cifrada y aparte; nunca en settings.json', () => {
    const s = createSettingsStore({ dir, cipher: fakeCipher })
    s.setPassword('mi-clave-secreta')
    s.set({ pollMs: 2500 })
    expect(s.hasPassword()).toBe(true)
    expect(s.getPassword()).toBe('mi-clave-secreta')
    for (const f of readdirSync(dir)) {
      expect(readFileSync(join(dir, f)).toString('utf8')).not.toContain('mi-clave-secreta')
    }
    expect(JSON.stringify(s.get())).not.toContain('mi-clave-secreta')
  })

  it('sin cifrado disponible no guarda la contraseña', () => {
    const s = createSettingsStore({
      dir,
      cipher: { ...fakeCipher, isEncryptionAvailable: () => false },
    })
    expect(() => s.setPassword('x')).toThrow(SettingsError)
    expect(s.hasPassword()).toBe(false)
  })
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const FP = 'ab'.repeat(32)
const fresh = () =>
  createSettingsStore({
    dir,
    cipher: fakeCipher,
    home: () => ({ lat: 40.4, lon: -3.7, label: 'ES' }),
  })

describe('normalizeFingerprint', () => {
  it('acepta 64 hex y el formato AA:BB, y lo deja en minúsculas', () => {
    expect(normalizeFingerprint(FP.toUpperCase())).toBe(FP)
    expect(normalizeFingerprint(Array.from({ length: 32 }, () => 'AB').join(':'))).toBe(FP)
  })
  it('devuelve null con cualquier otra cosa', () => {
    for (const bad of [
      '',
      'abc',
      'zz'.repeat(32),
      'ab'.repeat(31),
      'ab'.repeat(33),
      `${FP}:`,
      5,
      null,
      undefined,
    ]) {
      expect(normalizeFingerprint(bad)).toBeNull()
    }
  })
})

describe('cambiar la URL de un perfil', () => {
  it('borra su contraseña (no se reenvía al nuevo destino) y su huella; renombrar la conserva', () => {
    const s = createSettingsStore({ dir, cipher: fakeCipher })
    s.saveProfile({ id: 'default', name: 'P', url: 'https://pi.example' })
    s.setPassword('secreta', 'default')
    s.setTlsFingerprint('default', 'ab'.repeat(32))
    s.saveProfile({ id: 'default', name: 'Nuevo nombre', url: s.get().profiles[0]!.url })
    expect(s.hasPassword('default')).toBe(true)
    expect(s.get().profiles[0]!.tlsFingerprint).toBe('ab'.repeat(32))
    s.saveProfile({ id: 'default', name: 'P', url: 'https://otro.example' })
    expect(s.hasPassword('default')).toBe(false)
    expect(s.get().profiles[0]!.tlsFingerprint).toBeNull()
  })
})

describe('primer arranque: sin URL ni casa fijas', () => {
  it('el perfil de fábrica no tiene URL y la casa sale del sistema', () => {
    const s = fresh().get()
    expect(s.profiles[0]!.url).toBe('')
    expect(s.home).toEqual({ lat: 40.4, lon: -3.7, label: 'ES' })
    expect(DEFAULT_SETTINGS.profiles[0]!.url).toBe('')
    expect(DEFAULT_SETTINGS.home).toEqual({ lat: 0, lon: 0, label: '—' })
  })
  it('sin país deducible la casa queda en 0,0 con etiqueta —', () => {
    const s = createSettingsStore({
      dir,
      cipher: fakeCipher,
      home: () => ({ lat: 0, lon: 0, label: '—' }),
    })
    expect(s.get().home).toEqual({ lat: 0, lon: 0, label: '—' })
  })
  it('la casa guardada por el usuario manda sobre la deducida', () => {
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ home: { lat: 10, lon: 20, label: 'XX' } }),
    )
    expect(fresh().get().home).toEqual({ lat: 10, lon: 20, label: 'XX' })
  })
  it('una casa guardada inválida no rompe: se usa la deducida', () => {
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ home: { lat: 999, lon: 0, label: 'x' } }),
    )
    expect(fresh().get().home.label).toBe('ES')
  })
  it('los ajustes ya guardados (URL incluida) se respetan intactos', () => {
    const p = {
      id: 'default',
      name: 'Pi-hole',
      url: 'http://192.168.1.33:8082',
      apiVersion: 'auto',
      tlsFingerprint: null,
    }
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({
        profiles: [p],
        activeProfileId: 'default',
        home: { lat: 39.47, lon: -0.38, label: 'ES' },
        pollMs: 3000,
      }),
    )
    const s = fresh().get()
    expect(s.profiles).toEqual([p])
    expect(s.home).toEqual({ lat: 39.47, lon: -0.38, label: 'ES' })
    expect(s.pollMs).toBe(3000)
  })
  it('url vacía: válida solo en el perfil de fábrica al leer del disco', () => {
    const other = {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Otro',
      url: '',
      apiVersion: 'auto',
      tlsFingerprint: null,
    }
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({
        profiles: [
          { id: 'default', name: 'Pi-hole', url: '', apiVersion: 'auto', tlsFingerprint: null },
          other,
        ],
      }),
    )
    expect(
      fresh()
        .get()
        .profiles.map((p) => p.id),
    ).toEqual(['default'])
  })
  it('un perfil nuevo no puede tener URL vacía; validatePiholeUrl sigue rechazándola', () => {
    const s = fresh()
    expect(() => s.saveProfile({ name: 'B', url: '' })).toThrow(SettingsError)
    expect(() => validatePiholeUrl('')).toThrow(SettingsError)
  })
  it('el perfil sin configurar puede renombrarse sin URL y luego configurarse (conservando su contraseña)', () => {
    const s = fresh()
    s.setPassword('antes-de-la-url', 'default')
    expect(s.saveProfile({ id: 'default', name: 'Salón', url: '' }).profiles[0]).toMatchObject({
      name: 'Salón',
      url: '',
    })
    expect(
      s.saveProfile({ id: 'default', name: 'Salón', url: 'http://pihole.lan' }).profiles[0]!.url,
    ).toBe('http://pihole.lan')
    expect(s.getPassword('default')).toBe('antes-de-la-url')
    // ya configurado, no se puede volver a vaciar
    expect(() => s.saveProfile({ id: 'default', name: 'Salón', url: '' })).toThrow(SettingsError)
  })
  it('seguir rechazando URLs inválidas no vacías y hosts link-local', () => {
    const s = fresh()
    for (const url of ['javascript:alert(1)', 'http://169.254.169.254', 'ftp://x', ' ']) {
      expect(() => s.saveProfile({ id: 'default', name: 'P', url })).toThrow(SettingsError)
    }
  })
})

describe('ajustes por defecto', () => {
  it('traen un perfil y ya no existe piholeUrl', () => {
    const s = fresh().get()
    expect(s.profiles).toHaveLength(1)
    expect(s.activeProfileId).toBe(s.profiles[0]!.id)
    expect('piholeUrl' in s).toBe(false)
  })
  it('applySettingsPatch ignora perfiles y piholeUrl: tienen sus propias operaciones', () => {
    const next = applySettingsPatch(DEFAULT_SETTINGS, {
      profiles: [],
      activeProfileId: 'x',
      piholeUrl: 'http://evil',
      pollMs: 1000,
    })
    expect(next.profiles).toEqual(DEFAULT_SETTINGS.profiles)
    expect(next.activeProfileId).toBe('default')
    expect('piholeUrl' in next).toBe(false)
  })
})

describe('perfiles', () => {
  it('crea con uuid, recorta el nombre y normaliza la URL', () => {
    const s = fresh()
    const after = s.saveProfile({
      name: '  Casa de mamá  ',
      url: 'https://192.168.1.50:8443/admin',
      apiVersion: 'v6',
    })
    const p = after.profiles[1]!
    expect(p.id).toMatch(UUID)
    expect(p).toMatchObject({
      name: 'Casa de mamá',
      url: 'https://192.168.1.50:8443',
      apiVersion: 'v6',
      tlsFingerprint: null,
    })
    expect(after.activeProfileId).toBe('default') // crear no cambia el activo
  })
  it('apiVersion omitida = auto', () => {
    expect(fresh().saveProfile({ name: 'X', url: 'http://a.b' }).profiles[1]!.apiVersion).toBe(
      'auto',
    )
  })
  it('valida nombre, URL y versión', () => {
    const s = fresh()
    const ok = { name: 'X', url: 'http://10.0.0.1' }
    for (const bad of [
      { ...ok, name: '' },
      { ...ok, name: '   ' },
      { ...ok, name: 'a'.repeat(41) },
      { ...ok, name: 'a\nb' },
      { ...ok, name: 5 },
      { ...ok, url: 'ftp://x' },
      { ...ok, url: 'http://u:p@h' },
      { ...ok, apiVersion: 'v7' },
      'texto',
      null,
      [],
    ]) {
      expect(() => s.saveProfile(bad)).toThrow(SettingsError)
    }
    expect(s.get().profiles).toHaveLength(1)
    expect(s.saveProfile({ ...ok, name: 'a'.repeat(40) }).profiles).toHaveLength(2)
  })
  it(`admite como máximo ${MAX_PROFILES} perfiles`, () => {
    const s = fresh()
    for (let i = 1; i < MAX_PROFILES; i++)
      s.saveProfile({ name: `P${i}`, url: `http://10.0.0.${i}` })
    expect(s.get().profiles).toHaveLength(MAX_PROFILES)
    expect(() => s.saveProfile({ name: 'otro', url: 'http://10.0.1.1' })).toThrow(SettingsError)
  })
  it('actualiza un perfil existente y rechaza ids desconocidos o mal formados', () => {
    const s = fresh()
    const id = s.get().profiles[0]!.id
    const after = s.saveProfile({
      id,
      name: 'Umbrel',
      url: 'http://umbrel.local',
      apiVersion: 'v6',
    })
    expect(after.profiles[0]).toMatchObject({
      id,
      name: 'Umbrel',
      url: 'http://umbrel.local',
      apiVersion: 'v6',
    })
    expect(() =>
      s.saveProfile({ id: '11111111-1111-4111-8111-111111111111', name: 'X', url: 'http://a.b' }),
    ).toThrow(SettingsError)
    expect(() => s.saveProfile({ id: '../x', name: 'X', url: 'http://a.b' })).toThrow(SettingsError)
  })
  it('selectProfile cambia el activo y exige que exista', () => {
    const s = fresh()
    const id = s.saveProfile({ name: 'B', url: 'http://10.0.0.9' }).profiles[1]!.id
    expect(s.selectProfile(id).activeProfileId).toBe(id)
    expect(fresh().get().activeProfileId).toBe(id)
    expect(() => s.selectProfile('11111111-1111-4111-8111-111111111111')).toThrow(SettingsError)
    expect(() => s.selectProfile(7)).toThrow(SettingsError)
  })
  it('removeProfile mueve el activo, borra la contraseña y no deja borrar el último', () => {
    const s = fresh()
    const id = s.saveProfile({ name: 'B', url: 'http://10.0.0.9' }).profiles[1]!.id
    s.selectProfile(id)
    s.setPassword('clave-b', id)
    expect(existsSync(join(dir, `pihole-password-${id}.bin`))).toBe(true)
    const after = s.removeProfile(id)
    expect(after.profiles.map((p) => p.id)).toEqual(['default'])
    expect(after.activeProfileId).toBe('default')
    expect(existsSync(join(dir, `pihole-password-${id}.bin`))).toBe(false)
    expect(() => s.removeProfile('default')).toThrow(SettingsError)
    expect(s.get().profiles).toHaveLength(1)
  })
  it('borrar un perfil no activo conserva el activo', () => {
    const s = fresh()
    const id = s.saveProfile({ name: 'B', url: 'http://10.0.0.9' }).profiles[1]!.id
    expect(s.removeProfile(id).activeProfileId).toBe('default')
  })
})

describe('huella TLS', () => {
  it('setTlsFingerprint guarda 64 hex normalizados y null la quita', () => {
    const s = fresh()
    expect(s.setTlsFingerprint('default', FP.toUpperCase()).profiles[0]!.tlsFingerprint).toBe(FP)
    expect(fresh().get().profiles[0]!.tlsFingerprint).toBe(FP)
    expect(s.setTlsFingerprint('default', null).profiles[0]!.tlsFingerprint).toBeNull()
  })
  it('rechaza huellas mal formadas y perfiles inexistentes', () => {
    const s = fresh()
    expect(() => s.setTlsFingerprint('default', 'abc')).toThrow(SettingsError)
    expect(() => s.setTlsFingerprint('default', 7)).toThrow(SettingsError)
    expect(() => s.setTlsFingerprint('11111111-1111-4111-8111-111111111111', FP)).toThrow(
      SettingsError,
    )
  })
  it('saveProfile ignora una huella enviada por el renderer', () => {
    const s = fresh()
    const after = s.saveProfile({
      id: 'default',
      name: 'X',
      url: 'http://192.168.1.33:8082',
      tlsFingerprint: FP,
    })
    expect(after.profiles[0]!.tlsFingerprint).toBeNull()
    const created = s.saveProfile({ name: 'Y', url: 'https://y.local', tlsFingerprint: FP })
    expect(created.profiles[1]!.tlsFingerprint).toBeNull()
  })
  it('la huella se conserva al renombrar y se borra si cambia la URL', () => {
    const s = fresh()
    s.saveProfile({ id: 'default', name: 'A', url: 'https://pi.local' })
    s.setTlsFingerprint('default', FP)
    expect(
      s.saveProfile({
        id: 'default',
        name: 'Otro nombre',
        url: 'https://pi.local',
        apiVersion: 'v6',
      }).profiles[0]!.tlsFingerprint,
    ).toBe(FP)
    expect(
      s.saveProfile({ id: 'default', name: 'Otro nombre', url: 'https://otro.local' }).profiles[0]!
        .tlsFingerprint,
    ).toBeNull()
  })
})

describe('contraseña por perfil', () => {
  it('cada perfil tiene la suya; omitida = perfil activo', () => {
    const s = fresh()
    const b = s.saveProfile({ name: 'B', url: 'http://10.0.0.9' }).profiles[1]!.id
    s.setPassword('clave-a')
    s.setPassword('clave-b', b)
    expect(s.getPassword('default')).toBe('clave-a')
    expect(s.getPassword(b)).toBe('clave-b')
    s.selectProfile(b)
    expect(s.getPassword()).toBe('clave-b')
    expect(s.hasPassword()).toBe(true)
    expect(s.hasPassword('default')).toBe(true)
    expect(
      readdirSync(dir)
        .filter((f) => f.endsWith('.bin'))
        .sort(),
    ).toEqual([`pihole-password-${b}.bin`, 'pihole-password-default.bin'].sort())
    for (const f of readdirSync(dir))
      expect(readFileSync(join(dir, f)).toString('utf8')).not.toContain('clave-')
  })
  it('un perfil sin contraseña no hereda la de otro', () => {
    const s = fresh()
    s.setPassword('clave-a')
    const b = s.saveProfile({ name: 'B', url: 'http://10.0.0.9' }).profiles[1]!.id
    expect(s.hasPassword(b)).toBe(false)
    expect(s.getPassword(b)).toBeNull()
  })
  it('bloquea path traversal e ids no válidos o inexistentes', () => {
    const s = fresh()
    for (const bad of [
      '../evil',
      '..\\evil',
      'default/../x',
      'DEFAULT',
      '',
      'a'.repeat(300),
      '11111111-1111-4111-8111-111111111111',
    ]) {
      expect(() => s.setPassword('x', bad)).toThrow(SettingsError)
      expect(s.hasPassword(bad)).toBe(false)
      expect(s.getPassword(bad)).toBeNull()
    }
    expect(readdirSync(dir).filter((f) => f.endsWith('.bin'))).toEqual([])
    expect(existsSync(join(dir, '..', 'evil'))).toBe(false)
  })
  it('un fichero de contraseña ilegible se trata como sin contraseña y se elimina', () => {
    const s = fresh()
    s.setPassword('x')
    const bad: SecretCipher = {
      ...fakeCipher,
      decryptString: () => {
        throw new Error('otro usuario')
      },
    }
    const s2 = createSettingsStore({ dir, cipher: bad })
    expect(s2.getPassword()).toBeNull()
    expect(s2.hasPassword()).toBe(false)
  })
})

describe('migración desde un solo Pi-hole', () => {
  const legacy = (extra: object = {}) =>
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({
        piholeUrl: 'http://10.1.1.1:8081/admin',
        pollMs: 3000,
        geoEnabled: false,
        ...extra,
      }),
    )
  const legacyPw = (plain = 'vieja') =>
    writeFileSync(join(dir, 'pihole-password.bin'), fakeCipher.encryptString(plain))

  it('piholeUrl pasa a un perfil "default" activo, conservando el resto de ajustes', () => {
    legacy()
    const s = fresh().get()
    expect(s.profiles).toEqual([
      {
        id: 'default',
        name: 'Pi-hole',
        url: 'http://10.1.1.1:8081',
        apiVersion: 'auto',
        tlsFingerprint: null,
      },
    ])
    expect(s.activeProfileId).toBe('default')
    expect(s.pollMs).toBe(3000)
    expect(s.geoEnabled).toBe(false)
    expect('piholeUrl' in s).toBe(false)
  })
  it('persiste ya migrado (sin piholeUrl) y la segunda carga es idéntica', () => {
    legacy()
    const first = fresh().get()
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).not.toContain('piholeUrl')
    expect(fresh().get()).toEqual(first)
  })
  it('con contraseña antigua: pasa a ser la del perfil default y desaparece el fichero viejo', () => {
    legacy()
    legacyPw('vieja')
    const s = fresh()
    expect(existsSync(join(dir, 'pihole-password.bin'))).toBe(false)
    expect(existsSync(join(dir, 'pihole-password-default.bin'))).toBe(true)
    expect(s.hasPassword()).toBe(true)
    expect(s.getPassword('default')).toBe('vieja')
  })
  it('sin contraseña antigua: no se crea nada', () => {
    legacy()
    const s = fresh()
    expect(s.hasPassword()).toBe(false)
    expect(readdirSync(dir).filter((f) => f.endsWith('.bin'))).toEqual([])
  })
  it('si ya existe la contraseña nueva no se pisa y se retira la antigua', () => {
    legacy()
    writeFileSync(join(dir, 'pihole-password-default.bin'), fakeCipher.encryptString('nueva'))
    legacyPw('vieja')
    expect(fresh().getPassword()).toBe('nueva')
    expect(existsSync(join(dir, 'pihole-password.bin'))).toBe(false)
  })
  it('fichero de contraseña corrupto: se migra y, al no poder leerlo, se descarta sin romper', () => {
    legacy()
    writeFileSync(join(dir, 'pihole-password.bin'), Buffer.from([0, 1, 2]))
    const bad: SecretCipher = {
      ...fakeCipher,
      decryptString: () => {
        throw new Error('corrupto')
      },
    }
    const s = createSettingsStore({ dir, cipher: bad })
    expect(s.getPassword()).toBeNull()
    expect(s.hasPassword()).toBe(false)
    expect(existsSync(join(dir, 'pihole-password.bin'))).toBe(false)
  })
  it('settings.json corrupto: ajustes por defecto, pero la contraseña antigua se conserva en el perfil default', () => {
    writeFileSync(join(dir, 'settings.json'), '{ esto no es json')
    legacyPw('vieja')
    const s = fresh()
    expect(s.get().profiles).toEqual(DEFAULT_SETTINGS.profiles)
    expect(s.getPassword()).toBe('vieja')
  })
  it('piholeUrl inválida: se usa la URL por defecto', () => {
    legacy({ piholeUrl: 'javascript:alert(1)' })
    expect(fresh().get().profiles[0]!.url).toBe(DEFAULT_SETTINGS.profiles[0]!.url)
  })
  it('un settings.json con perfiles no se vuelve a migrar y descarta lo inválido', () => {
    const good = {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Bueno',
      url: 'http://10.0.0.5',
      apiVersion: 'v6',
      tlsFingerprint: FP,
    }
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({
        piholeUrl: 'http://ignorada',
        profiles: [
          good,
          { ...good, id: 'x/../y' },
          { ...good, id: '33333333-3333-4333-8333-333333333333', url: 'file:///etc' },
          good,
          'basura',
        ],
        activeProfileId: 'no-existe',
      }),
    )
    const s = fresh().get()
    expect(s.profiles).toEqual([good])
    expect(s.activeProfileId).toBe(good.id)
  })
  it('un valor general inválido no hace perder los perfiles', () => {
    const p = {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Bueno',
      url: 'http://10.0.0.5',
      apiVersion: 'v6',
      tlsFingerprint: null,
    }
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ pollMs: 1, profiles: [p], activeProfileId: p.id }),
    )
    const s = fresh().get()
    expect(s.profiles).toEqual([p])
    expect(s.pollMs).toBe(DEFAULT_SETTINGS.pollMs)
  })
  it('limita los perfiles leídos del disco a MAX_PROFILES', () => {
    const many = Array.from({ length: MAX_PROFILES + 5 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      name: `P${i}`,
      url: `http://10.0.0.${i}`,
      apiVersion: 'auto',
      tlsFingerprint: null,
    }))
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ profiles: many, activeProfileId: many[0]!.id }),
    )
    expect(fresh().get().profiles).toHaveLength(MAX_PROFILES)
  })
})
