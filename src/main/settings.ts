import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ApiVersionSetting, AppSettings, PiholeProfile } from '@shared/types'
import { DEFAULT_SETTINGS, MAX_PROFILES } from '../shared/types'
import { systemHome, type Home } from './geo/home'
import { normalizeFingerprint as normalizeFp } from './pihole/tls'

/** Subconjunto de `safeStorage` de Electron que necesitamos (inyectable para tests). */
export interface SecretCipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

const SETTINGS_FILE = 'settings.json'
/** Fichero de contraseña de versiones anteriores (una sola contraseña); se migra al perfil 'default'. */
const LEGACY_PASSWORD_FILE = 'pihole-password.bin'
const MAX_PASSWORD_LENGTH = 256
const MAX_NAME_LENGTH = 40
const DEFAULT_PROFILE_ID = 'default'
/** 'default' (migrado) o uuid v4/v7... en minúsculas: nada que permita `..`, `/` ni `\` en el nombre del fichero. */
const PROFILE_ID_RE = /^(?:default|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
const API_VERSIONS: readonly ApiVersionSetting[] = ['auto', 'v5', 'v6']

export class SettingsError extends Error {}

/** 0.0.0.0 y link-local (169.254.0.0/16, p. ej. metadatos cloud): nunca son un Pi-hole. */
function isBlockedHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return h === '0.0.0.0' || h === '::' || h.startsWith('169.254.') || /^fe[89ab][0-9a-f]:/.test(h)
}

/** Solo http/https, sin credenciales embebidas; se normaliza a `origin` (esquema + host + puerto). */
export function validatePiholeUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048)
    throw new SettingsError('URL de Pi-hole no válida')
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new SettingsError('URL de Pi-hole no válida')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new SettingsError('La URL debe ser http o https')
  if (isBlockedHost(url.hostname)) throw new SettingsError('Host no permitido')
  if (url.username || url.password)
    throw new SettingsError('La URL no puede llevar usuario ni contraseña')
  if (!url.hostname) throw new SettingsError('La URL no tiene host')
  return url.origin
}

/** Perfil sin configurar (primer arranque): url vacía. Es el único caso en que `url` puede ser ''. */
export function isUnconfiguredUrl(value: unknown): boolean {
  return value === ''
}

/** Huella SHA-256 de un certificado (64 hex en minúsculas) o null. Acepta cualquier valor: el renderer no es de confianza. */
export function normalizeFingerprint(value: unknown): string | null {
  return typeof value === 'string' ? normalizeFp(value) : null
}

export function isProfileId(value: unknown): value is string {
  return typeof value === 'string' && PROFILE_ID_RE.test(value)
}

/** Id de perfil recibido del renderer o del disco; lanza si no tiene la forma esperada. */
export function validateProfileId(value: unknown): string {
  if (!isProfileId(value)) throw new SettingsError('Identificador de perfil no válido')
  return value
}

/** Lo mismo, pero `undefined` (= perfil activo) también es válido. */
export function validateOptionalProfileId(value: unknown): string | undefined {
  return value === undefined ? undefined : validateProfileId(value)
}

function validateName(value: unknown): string {
  if (typeof value !== 'string') throw new SettingsError('Nombre de perfil no válido')
  const name = value.trim()
  // oxlint-disable-next-line no-control-regex -- intencionado: rechaza caracteres de control en el nombre
  if (name.length < 1 || name.length > MAX_NAME_LENGTH || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new SettingsError(`El nombre debe tener entre 1 y ${MAX_NAME_LENGTH} caracteres`)
  }
  return name
}

function validateApiVersion(value: unknown): ApiVersionSetting {
  if (typeof value !== 'string' || !API_VERSIONS.includes(value as ApiVersionSetting)) {
    throw new SettingsError('Versión de API no válida')
  }
  return value as ApiVersionSetting
}

function validateFingerprint(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const fp = normalizeFingerprint(value)
  if (!fp) throw new SettingsError('Huella de certificado no válida')
  return fp
}

/** Valida un perfil completo (p. ej. leído del disco). `tlsFingerprint` ausente = null. */
export function validateProfile(value: unknown): PiholeProfile {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new SettingsError('Perfil no válido')
  const p = value as Record<string, unknown>
  return {
    id: validateProfileId(p['id']),
    name: validateName(p['name']),
    // url vacía solo en el perfil de fábrica ('default') aún sin configurar; cualquier otra debe ser válida
    url:
      p['id'] === DEFAULT_PROFILE_ID && isUnconfiguredUrl(p['url'])
        ? ''
        : validatePiholeUrl(p['url']),
    apiVersion: validateApiVersion(p['apiVersion']),
    tlsFingerprint: validateFingerprint(p['tlsFingerprint']),
  }
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function cloneSettings(s: AppSettings): AppSettings {
  return { ...s, home: { ...s.home }, profiles: s.profiles.map((p) => ({ ...p })) }
}

function defaultSettings(): AppSettings {
  return cloneSettings(DEFAULT_SETTINGS)
}

/**
 * Valida un parche parcial (viene del renderer: no es de confianza) y lo aplica sobre `current`.
 * Las claves desconocidas se descartan; los valores fuera de rango lanzan SettingsError.
 * Los perfiles NO se tocan aquí (`profiles`, `activeProfileId` y el legado `piholeUrl` se ignoran): tienen
 * sus propias operaciones (`saveProfile`, `removeProfile`, `selectProfile`, `setTlsFingerprint`).
 */
export function applySettingsPatch(current: AppSettings, patch: unknown): AppSettings {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch))
    throw new SettingsError('Ajustes no válidos')
  const p = patch as Record<string, unknown>
  const next = cloneSettings(current)

  if (p['geoEnabled'] !== undefined) {
    if (typeof p['geoEnabled'] !== 'boolean')
      throw new SettingsError('geoEnabled debe ser booleano')
    next.geoEnabled = p['geoEnabled']
  }
  if (p['pollMs'] !== undefined) {
    const v = p['pollMs']
    if (!isFiniteNumber(v) || v < 500 || v > 60_000)
      throw new SettingsError('pollMs debe estar entre 500 y 60000')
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
    if (!isFiniteNumber(lat) || lat < -90 || lat > 90)
      throw new SettingsError('Latitud fuera de rango')
    if (!isFiniteNumber(lon) || lon < -180 || lon > 180)
      throw new SettingsError('Longitud fuera de rango')
    if (typeof label !== 'string' || label.length > 40)
      throw new SettingsError('Etiqueta no válida')
    next.home = { lat, lon, label }
  }
  return next
}

/** Perfiles de un settings.json: se descartan los inválidos y los ids repetidos; nunca queda vacío. */
function sanitizeProfiles(raw: unknown): PiholeProfile[] {
  const out: PiholeProfile[] = []
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (out.length >= MAX_PROFILES) break
      try {
        const p = validateProfile(item)
        if (!out.some((q) => q.id === p.id)) out.push(p)
      } catch {
        // perfil corrupto o editado a mano: se ignora
      }
    }
  }
  return out.length > 0 ? out : DEFAULT_SETTINGS.profiles.map((p) => ({ ...p }))
}

export function validatePassword(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PASSWORD_LENGTH) {
    throw new SettingsError('Contraseña no válida')
  }
  return value
}

/** Datos editables de un perfil. La huella TLS no está: solo cambia con `setTlsFingerprint`. */
export interface ProfileInput {
  id?: unknown
  name?: unknown
  url?: unknown
  apiVersion?: unknown
}

export interface SettingsStore {
  get(): AppSettings
  /** perfil por id (omitido = activo); undefined si no existe */
  getProfile(profileId?: string): PiholeProfile | undefined
  /** ajustes generales (no perfiles); ver `applySettingsPatch` */
  set(patch: unknown): AppSettings
  /** Crea (sin `id`) o actualiza un perfil. La huella TLS se conserva, salvo que cambie la URL (entonces se borra). */
  saveProfile(input: unknown): AppSettings
  /** Borra un perfil y su contraseña. No se puede borrar el último. */
  removeProfile(id: unknown): AppSettings
  selectProfile(id: unknown): AppSettings
  /** fingerprint null = dejar de fijar la huella */
  setTlsFingerprint(profileId: unknown, fingerprint: unknown): AppSettings
  /** profileId omitido = perfil activo */
  setPassword(password: unknown, profileId?: unknown): void
  /** Solo para uso interno del main (el cliente de Pi-hole); nunca se expone por IPC. */
  getPassword(profileId?: string): string | null
  hasPassword(profileId?: string): boolean
}

export function createSettingsStore(opts: {
  dir: string
  cipher: SecretCipher
  /** casa inicial cuando no hay una guardada; por defecto se deduce de la zona horaria/locale del SO */
  home?: () => Home
}): SettingsStore {
  const settingsPath = join(opts.dir, SETTINGS_FILE)
  const legacyPasswordPath = join(opts.dir, LEGACY_PASSWORD_FILE)

  /** Ruta de la contraseña de un perfil; el id se valida contra el patrón (sin path traversal). */
  function passwordPath(id: string): string {
    return join(opts.dir, `pihole-password-${validateProfileId(id)}.bin`)
  }

  function writeAtomic(path: string, data: string | Buffer): void {
    mkdirSync(opts.dir, { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, data, { mode: 0o600 })
    renameSync(tmp, path)
  }

  /** `pihole-password.bin` (ajustes antiguos) pasa a ser la contraseña del perfil 'default'. */
  function migrateLegacyPassword(): void {
    if (!existsSync(legacyPasswordPath)) return
    try {
      const target = passwordPath(DEFAULT_PROFILE_ID)
      // rename es atómico en el mismo directorio y conserva los permisos del fichero.
      if (!existsSync(target)) renameSync(legacyPasswordPath, target)
      else rmSync(legacyPasswordPath, { force: true })
    } catch {
      // Sin permisos de escritura: se queda el fichero antiguo y se reintenta en el siguiente arranque.
    }
  }

  function load(): AppSettings {
    let raw: unknown = null
    if (existsSync(settingsPath)) {
      try {
        raw = JSON.parse(readFileSync(settingsPath, 'utf8'))
      } catch {
        // Fichero corrupto o editado a mano: se vuelve a los valores por defecto.
      }
    }
    const obj: Record<string, unknown> =
      typeof raw === 'object' && raw !== null && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {}

    // Sin casa guardada, se deduce del sistema; una casa ya guardada (valida) la pisa en el parche de abajo.
    let next = defaultSettings()
    next.home = (opts.home ?? systemHome)()
    try {
      next = applySettingsPatch(next, obj)
    } catch {
      // algún valor general inválido: se conservan los perfiles pero no el resto
    }

    const legacyUrl = obj['piholeUrl']
    if (obj['profiles'] === undefined && typeof legacyUrl === 'string') {
      // Migración desde la versión de un solo Pi-hole.
      let url = DEFAULT_SETTINGS.profiles[0]!.url
      try {
        url = validatePiholeUrl(legacyUrl)
      } catch {
        /* URL inválida: se usa la de por defecto */
      }
      next.profiles = [
        { id: DEFAULT_PROFILE_ID, name: 'Pi-hole', url, apiVersion: 'auto', tlsFingerprint: null },
      ]
      next.activeProfileId = DEFAULT_PROFILE_ID
      migrateLegacyPassword()
      try {
        writeAtomic(settingsPath, JSON.stringify(next, null, 2))
      } catch {
        /* se repite al guardar */
      }
      return next
    }

    next.profiles = sanitizeProfiles(obj['profiles'])
    const wanted = obj['activeProfileId']
    next.activeProfileId = next.profiles.some((p) => p.id === wanted)
      ? (wanted as string)
      : next.profiles[0]!.id
    // Un settings.json corrupto ya no tiene piholeUrl, pero la contraseña antigua sigue siendo del perfil por defecto.
    if (next.profiles.some((p) => p.id === DEFAULT_PROFILE_ID)) migrateLegacyPassword()
    return next
  }

  let current = load()

  const snapshot = (): AppSettings => cloneSettings(current)
  const persist = (): void => writeAtomic(settingsPath, JSON.stringify(current, null, 2))
  const find = (id: string): PiholeProfile | undefined => current.profiles.find((p) => p.id === id)
  const resolveId = (id?: string): string => id ?? current.activeProfileId
  const requireProfile = (id: unknown): PiholeProfile => {
    const p = find(validateProfileId(id))
    if (!p) throw new SettingsError('El perfil no existe')
    return p
  }

  /** Ids ya usados (en memoria): un uuid repetido es prácticamente imposible, pero se comprueba. */
  function newId(): string {
    let id = randomUUID()
    while (find(id)) id = randomUUID()
    return id
  }

  return {
    get: snapshot,
    getProfile(profileId) {
      const p = find(resolveId(profileId))
      return p ? { ...p } : undefined
    },
    set(patch) {
      current = applySettingsPatch(current, patch)
      persist()
      return snapshot()
    },
    saveProfile(input) {
      if (typeof input !== 'object' || input === null || Array.isArray(input))
        throw new SettingsError('Perfil no válido')
      const i = input as ProfileInput
      const name = validateName(i.name)
      const apiVersion = validateApiVersion(i.apiVersion ?? 'auto')
      // Un perfil nuevo siempre lleva URL válida; uno existente aún sin configurar puede seguir sin ella (p. ej. renombrarlo).
      const existing = i.id === undefined ? undefined : current.profiles.find((p) => p.id === i.id)
      const url =
        existing && isUnconfiguredUrl(existing.url) && isUnconfiguredUrl(i.url)
          ? ''
          : validatePiholeUrl(i.url)
      if (i.id === undefined) {
        if (current.profiles.length >= MAX_PROFILES)
          throw new SettingsError(`Máximo ${MAX_PROFILES} perfiles`)
        current.profiles.push({ id: newId(), name, url, apiVersion, tlsFingerprint: null })
      } else {
        const old = requireProfile(i.id)
        const idx = current.profiles.indexOf(old)
        // Huella y contraseña valen para un servidor concreto: si cambia la URL, la contraseña no se reenvía al nuevo
        // destino (hay que volver a introducirla) y la huella deja de valer.
        // (con la URL antigua vacía la contraseña aún no estaba ligada a ningún servidor: se conserva)
        if (url !== old.url && !isUnconfiguredUrl(old.url))
          rmSync(passwordPath(old.id), { force: true })
        current.profiles[idx] = {
          id: old.id,
          name,
          url,
          apiVersion,
          tlsFingerprint: url === old.url ? old.tlsFingerprint : null,
        }
      }
      persist()
      return snapshot()
    },
    removeProfile(id) {
      const target = requireProfile(id)
      if (current.profiles.length <= 1)
        throw new SettingsError('No se puede borrar el último perfil')
      current.profiles = current.profiles.filter((p) => p !== target)
      if (current.activeProfileId === target.id) current.activeProfileId = current.profiles[0]!.id
      persist()
      rmSync(passwordPath(target.id), { force: true })
      return snapshot()
    },
    selectProfile(id) {
      current.activeProfileId = requireProfile(id).id
      persist()
      return snapshot()
    },
    setTlsFingerprint(profileId, fingerprint) {
      const old = requireProfile(profileId)
      const fp = validateFingerprint(fingerprint)
      current.profiles[current.profiles.indexOf(old)] = { ...old, tlsFingerprint: fp }
      persist()
      return snapshot()
    },
    setPassword(password, profileId) {
      const pw = validatePassword(password)
      const profile =
        profileId === undefined
          ? requireProfile(current.activeProfileId)
          : requireProfile(profileId)
      if (!opts.cipher.isEncryptionAvailable()) {
        // Sin cifrado del sistema no se guarda nada en disco.
        throw new SettingsError(
          'El cifrado del sistema no está disponible: no se puede guardar la contraseña',
        )
      }
      writeAtomic(passwordPath(profile.id), opts.cipher.encryptString(pw))
    },
    getPassword(profileId) {
      const id = resolveId(profileId)
      if (!isProfileId(id) || !find(id)) return null
      const path = passwordPath(id)
      if (!existsSync(path) || !opts.cipher.isEncryptionAvailable()) return null
      try {
        return opts.cipher.decryptString(readFileSync(path))
      } catch {
        // Fichero ilegible (p. ej. otro usuario del SO): se trata como "sin contraseña".
        rmSync(path, { force: true })
        return null
      }
    },
    hasPassword(profileId) {
      const id = resolveId(profileId)
      return isProfileId(id) && !!find(id) && existsSync(passwordPath(id))
    },
  }
}
