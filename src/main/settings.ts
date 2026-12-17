import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppSettings } from '@shared/types'
import { DEFAULT_SETTINGS } from '../shared/types'

/** Subconjunto de `safeStorage` de Electron que necesitamos (inyectable para tests). */
export interface SecretCipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

const SETTINGS_FILE = 'settings.json'
/** Contraseña cifrada con safeStorage, en fichero aparte; nunca se serializa junto a los ajustes. */
const PASSWORD_FILE = 'pihole-password.bin'
const MAX_PASSWORD_LENGTH = 256

export class SettingsError extends Error {}

/** Solo http/https, sin credenciales embebidas; se normaliza a `origin` (esquema + host + puerto). */
export function validatePiholeUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) throw new SettingsError('URL de Pi-hole no válida')
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new SettingsError('URL de Pi-hole no válida')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SettingsError('La URL debe ser http o https')
  if (url.username || url.password) throw new SettingsError('La URL no puede llevar usuario ni contraseña')
  if (!url.hostname) throw new SettingsError('La URL no tiene host')
  return url.origin
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/**
 * Valida un parche parcial (viene del renderer: no es de confianza) y lo aplica sobre `current`.
 * Las claves desconocidas se descartan; los valores fuera de rango lanzan SettingsError.
 */
export function applySettingsPatch(current: AppSettings, patch: unknown): AppSettings {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) throw new SettingsError('Ajustes no válidos')
  const p = patch as Record<string, unknown>
  const next: AppSettings = { ...current, home: { ...current.home } }

  if (p['piholeUrl'] !== undefined) next.piholeUrl = validatePiholeUrl(p['piholeUrl'])
  if (p['geoEnabled'] !== undefined) {
    if (typeof p['geoEnabled'] !== 'boolean') throw new SettingsError('geoEnabled debe ser booleano')
    next.geoEnabled = p['geoEnabled']
  }
  if (p['pollMs'] !== undefined) {
    const v = p['pollMs']
    if (!isFiniteNumber(v) || v < 500 || v > 60_000) throw new SettingsError('pollMs debe estar entre 500 y 60000')
    next.pollMs = Math.round(v)
  }
  if (p['lang'] !== undefined) {
    if (p['lang'] !== 'es' && p['lang'] !== 'en') throw new SettingsError('Idioma no soportado')
    next.lang = p['lang']
  }
  if (p['home'] !== undefined) {
    const h = p['home']
    if (typeof h !== 'object' || h === null) throw new SettingsError('home no válido')
    const { lat, lon, label } = h as Record<string, unknown>
    if (!isFiniteNumber(lat) || lat < -90 || lat > 90) throw new SettingsError('Latitud fuera de rango')
    if (!isFiniteNumber(lon) || lon < -180 || lon > 180) throw new SettingsError('Longitud fuera de rango')
    if (typeof label !== 'string' || label.length > 40) throw new SettingsError('Etiqueta no válida')
    next.home = { lat, lon, label }
  }
  return next
}

export function validatePassword(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PASSWORD_LENGTH) {
    throw new SettingsError('Contraseña no válida')
  }
  return value
}

export interface SettingsStore {
  get(): AppSettings
  set(patch: unknown): AppSettings
  setPassword(password: unknown): void
  /** Solo para uso interno del main (el cliente de Pi-hole); nunca se expone por IPC. */
  getPassword(): string | null
  hasPassword(): boolean
}

export function createSettingsStore(opts: { dir: string; cipher: SecretCipher }): SettingsStore {
  const settingsPath = join(opts.dir, SETTINGS_FILE)
  const passwordPath = join(opts.dir, PASSWORD_FILE)

  function writeAtomic(path: string, data: string | Buffer): void {
    mkdirSync(opts.dir, { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, data, { mode: 0o600 })
    renameSync(tmp, path)
  }

  function load(): AppSettings {
    if (!existsSync(settingsPath)) return { ...DEFAULT_SETTINGS, home: { ...DEFAULT_SETTINGS.home } }
    try {
      const raw: unknown = JSON.parse(readFileSync(settingsPath, 'utf8'))
      return applySettingsPatch(DEFAULT_SETTINGS, raw)
    } catch {
      // Fichero corrupto o editado a mano: se vuelve a los valores por defecto.
      return { ...DEFAULT_SETTINGS, home: { ...DEFAULT_SETTINGS.home } }
    }
  }

  let current = load()

  return {
    get: () => ({ ...current, home: { ...current.home } }),
    set(patch) {
      current = applySettingsPatch(current, patch)
      writeAtomic(settingsPath, JSON.stringify(current, null, 2))
      return { ...current, home: { ...current.home } }
    },
    setPassword(password) {
      const pw = validatePassword(password)
      if (!opts.cipher.isEncryptionAvailable()) {
        // Sin cifrado del sistema no se guarda nada en disco.
        throw new SettingsError('El cifrado del sistema no está disponible: no se puede guardar la contraseña')
      }
      writeAtomic(passwordPath, opts.cipher.encryptString(pw))
    },
    getPassword() {
      if (!existsSync(passwordPath) || !opts.cipher.isEncryptionAvailable()) return null
      try {
        return opts.cipher.decryptString(readFileSync(passwordPath))
      } catch {
        // Fichero ilegible (p. ej. otro usuario del SO): se trata como "sin contraseña".
        rmSync(passwordPath, { force: true })
        return null
      }
    },
    hasPassword: () => existsSync(passwordPath),
  }
}
