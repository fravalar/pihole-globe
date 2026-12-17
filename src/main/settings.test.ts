import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../shared/types'
import { applySettingsPatch, createSettingsStore, SettingsError, validatePiholeUrl, type SecretCipher } from './settings'

// "Cifrado" de juguete: invierte los bytes, suficiente para comprobar que el texto plano no se escribe.
const fakeCipher: SecretCipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(Buffer.from(s, 'utf8').reverse()),
  decryptString: (b) => Buffer.from(b).reverse().toString('utf8'),
}

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'phg-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('validatePiholeUrl', () => {
  it('acepta http/https y normaliza al origen', () => {
    expect(validatePiholeUrl('http://192.168.1.33:8082/admin')).toBe('http://192.168.1.33:8082')
    expect(validatePiholeUrl('https://pi.hole')).toBe('https://pi.hole')
  })
  it('rechaza otros esquemas, credenciales y basura', () => {
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://x', 'http://u:p@host', 'no es url', '', 5, null]) {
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
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, { home: { lat: 99, lon: 0, label: 'x' } })).toThrow(SettingsError)
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, { lang: 'fr' })).toThrow(SettingsError)
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, 'texto')).toThrow(SettingsError)
  })
})

describe('createSettingsStore', () => {
  it('persiste los ajustes y los recarga', () => {
    const a = createSettingsStore({ dir, cipher: fakeCipher })
    a.set({ pollMs: 4000, piholeUrl: 'http://10.0.0.2:8080' })
    const b = createSettingsStore({ dir, cipher: fakeCipher })
    expect(b.get().pollMs).toBe(4000)
    expect(b.get().piholeUrl).toBe('http://10.0.0.2:8080')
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
    const s = createSettingsStore({ dir, cipher: { ...fakeCipher, isEncryptionAvailable: () => false } })
    expect(() => s.setPassword('x')).toThrow(SettingsError)
    expect(s.hasPassword()).toBe(false)
  })
})
