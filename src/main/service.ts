import type {
  AppSettings,
  CertInfo,
  ClientStat,
  ConnectionState,
  DiscoveredPihole,
  FeedEvent,
  PiholeApiVersion,
  PiholeProfile,
  Summary,
  TestResult,
  TopDomain,
} from '@shared/types'
import type { GeoOptions, GeoService } from './geo'
import type { PiholeApi, PiholeApiOptions } from './pihole/api'
import { PiholeError } from './pihole/client'
import { createPiholeApi } from './pihole/factory'
import { detectVersion } from './pihole/detect'
import { PiholeFeed, type FeedClient } from './pihole/feed'
import {
  normalizeFingerprint,
  SettingsError,
  validateOptionalProfileId,
  validatePassword,
  validateProfileId,
  type SettingsStore,
} from './settings'

/** Opciones de `detectVersion` (ver pihole/detect.ts). */
export interface DetectVersionOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export interface PiholeServiceDeps {
  settings: SettingsStore
  sendState: (s: ConnectionState) => void
  sendEvent: (e: FeedEvent) => void
  createGeo: (opts: GeoOptions) => GeoService
  /** ruta al .mmdb de geolocalización, si existe */
  geoDbPath?: () => string | undefined
  log?: (msg: string) => void

  // Puntos de inyección de otras ramas; todos opcionales, con un valor por defecto que ya funciona con v6.
  /** Crea el cliente de una versión. Por defecto: `createPiholeApi` (v6 o v5). */
  createApi?: (version: PiholeApiVersion, opts: PiholeApiOptions) => PiholeApi
  /** Detecta la versión de un Pi-hole con `apiVersion: 'auto'`. Por defecto: `detectVersion`. Lanza PiholeError si no responde. */
  detectVersion?: (url: string, opts: DetectVersionOptions) => Promise<PiholeApiVersion>
  /** fetch del perfil (p. ej. con huella TLS fijada). Por defecto undefined = fetch global. */
  getFetch?: (profile: PiholeProfile) => typeof fetch | undefined
  /** Certificado que presenta ahora mismo el servidor (feature/tls-pin). Por defecto null. */
  fetchCertInfo?: (url: string) => Promise<CertInfo | null>
  /** Se llama al borrar un perfil (libera su sesión TLS). */
  onProfileRemoved?: (id: string) => void
  /** Barrido de la red local (feature/descubrir). Por defecto []. */
  discover?: (signal: AbortSignal) => Promise<DiscoveredPihole[]>
}

const defaultCreateApi = (version: PiholeApiVersion, opts: PiholeApiOptions): PiholeApi =>
  createPiholeApi(version, opts)

/**
 * Ciclo de vida de cliente + geo + feed del perfil activo. Se reconstruye cuando cambian el perfil, su URL,
 * versión, huella o contraseña, o la geolocalización, y cierra la sesión del Pi-hole al terminar.
 */
export class PiholeService {
  private api: PiholeApi | null = null
  private apiPending: Promise<PiholeApi> | null = null
  /** se incrementa en cada reset de cliente: descarta construcciones en vuelo de una configuración vieja */
  private generation = 0
  /** versión detectada por perfil y URL (solo cuando apiVersion es 'auto') */
  private readonly versions = new Map<string, PiholeApiVersion>()
  private geo: GeoService | null = null
  private feed: PiholeFeed | null = null
  private wantFeed = false
  private discovering: AbortController | null = null

  constructor(private readonly d: PiholeServiceDeps) {}

  // ------------------------------------------------------------------ cliente

  private versionKey(p: PiholeProfile): string {
    return `${p.id}|${p.url}`
  }

  /** Versión efectiva: la fijada en el perfil o, con 'auto', la detectada (una vez por perfil/URL). */
  private async resolveVersion(profile: PiholeProfile, fresh = false): Promise<PiholeApiVersion> {
    if (profile.apiVersion !== 'auto') return profile.apiVersion
    const key = this.versionKey(profile)
    const cached = fresh ? undefined : this.versions.get(key)
    if (cached) return cached
    const detect = this.d.detectVersion ?? detectVersion
    const version = await detect(profile.url, { fetchImpl: this.d.getFetch?.(profile) })
    this.versions.set(key, version)
    return version
  }

  private async buildApi(profile: PiholeProfile, version: PiholeApiVersion): Promise<PiholeApi> {
    const create = this.d.createApi ?? defaultCreateApi
    return create(version, {
      baseUrl: profile.url,
      // El id se fija aquí: si luego cambia el perfil activo, este cliente sigue usando SU contraseña.
      getPassword: () => this.d.settings.getPassword(profile.id),
      fetchImpl: this.d.getFetch?.(profile),
      log: this.d.log,
    })
  }

  private activeProfile(): PiholeProfile {
    const p = this.d.settings.getProfile()
    if (!p) throw new PiholeError('error', 'No hay ningún perfil de Pi-hole configurado')
    // Primer arranque: el perfil de fábrica no tiene URL y no se intenta conectar a nada.
    if (p.url === '')
      throw new PiholeError('error', 'El perfil activo no tiene URL: configura tu Pi-hole')
    return p
  }

  /** Cliente del perfil activo (se crea la primera vez y tras cada reset). */
  private async getApi(): Promise<PiholeApi> {
    for (;;) {
      if (this.api) return this.api
      if (!this.apiPending) {
        const gen = this.generation
        const profile = this.activeProfile()
        const pending = this.resolveVersion(profile)
          .then((v) => this.buildApi(profile, v))
          .then((api) => {
            // Si hubo un reset mientras se construía, este cliente es de una configuración vieja.
            if (gen === this.generation) this.api = api
            return api
          })
          .finally(() => {
            if (this.apiPending === pending) this.apiPending = null
          })
        this.apiPending = pending
      }
      const api = await this.apiPending
      if (api === this.api) return api
    }
  }

  /** Cliente perezoso para el feed: resuelve versión y cliente en la primera llamada y tras cada reset. */
  private readonly lazyClient: FeedClient = {
    recentQueries: async (n) => (await this.getApi()).recentQueries(n),
    queriesAfter: async (afterId, sinceMs, pageSize, maxPages) =>
      (await this.getApi()).queriesAfter(afterId, sinceMs, pageSize, maxPages),
    listNames: async () => (await this.getApi()).listNames(),
  }

  private getGeo(): GeoService {
    if (!this.geo) {
      this.geo = this.d.createGeo({
        enabled: this.d.settings.get().geoEnabled,
        dbPath: this.d.geoDbPath?.(),
      })
    }
    return this.geo
  }

  startFeed(): void {
    this.wantFeed = true
    if (this.feed?.isRunning) return
    // Sin URL (primer arranque) no hay a quién conectar: estado idle; al guardar la URL, `reset` relanza el feed.
    if (this.d.settings.getProfile()?.url === '') {
      this.d.sendState('idle')
      return
    }
    this.feed = new PiholeFeed({
      client: this.lazyClient,
      geo: this.getGeo(),
      emit: this.d.sendEvent,
      setState: this.d.sendState,
      getPollMs: () => this.d.settings.get().pollMs,
      log: this.d.log,
    })
    this.feed.start()
  }

  stopFeed(): void {
    this.wantFeed = false
    this.feed?.stop()
    this.feed = null
  }

  /** Descarta cliente/geo (cerrando la sesión) y, si el feed estaba activo, lo relanza con la config nueva. */
  async reset(
    opts: { client?: boolean; geo?: boolean } = { client: true, geo: true },
  ): Promise<void> {
    const wasRunning = this.wantFeed
    this.feed?.stop()
    this.feed = null
    if (opts.client) {
      this.generation++
      const old = this.api
      this.api = null
      this.apiPending = null
      await old?.logout()
    }
    if (opts.geo) {
      this.geo?.dispose()
      this.geo = null
    }
    if (wasRunning) this.startFeed()
  }

  // ------------------------------------------------------------------ ajustes y perfiles

  /** Aplica un parche de ajustes generales y recarga lo que dependa de ellos. */
  async applySettings(patch: unknown): Promise<AppSettings> {
    const before = this.d.settings.get()
    const after = this.d.settings.set(patch)
    if (before.geoEnabled !== after.geoEnabled) await this.reset({ geo: true })
    return after
  }

  async saveProfile(input: unknown): Promise<AppSettings> {
    const before = this.d.settings.get()
    const after = this.d.settings.saveProfile(input)
    const id = (input as { id?: unknown }).id
    if (typeof id === 'string') {
      const b = before.profiles.find((p) => p.id === id)
      const a = after.profiles.find((p) => p.id === id)
      if (b) this.versions.delete(this.versionKey(b))
      const changed =
        !!b &&
        !!a &&
        (b.url !== a.url || b.apiVersion !== a.apiVersion || b.tlsFingerprint !== a.tlsFingerprint)
      if (changed && after.activeProfileId === id) await this.reset({ client: true })
    }
    return after
  }

  async removeProfile(id: unknown): Promise<AppSettings> {
    const before = this.d.settings.get()
    const after = this.d.settings.removeProfile(id)
    const removed = before.profiles.find((p) => p.id === id)
    if (removed) this.versions.delete(this.versionKey(removed))
    if (typeof id === 'string') this.d.onProfileRemoved?.(id)
    // Si era el activo, el cliente actual (con su sesión) es del perfil borrado.
    if (before.activeProfileId !== after.activeProfileId) await this.reset({ client: true })
    return after
  }

  async selectProfile(id: unknown): Promise<AppSettings> {
    const before = this.d.settings.get()
    const after = this.d.settings.selectProfile(id)
    if (before.activeProfileId !== after.activeProfileId) await this.reset({ client: true })
    return after
  }

  /** Otra contraseña = otra sesión: si es la del perfil activo se cierra la anterior y se reconecta. */
  async setPassword(password: unknown, profileId?: unknown): Promise<void> {
    const pw = validatePassword(password)
    const id = validateOptionalProfileId(profileId)
    this.d.settings.setPassword(pw, id)
    if (id === undefined || id === this.d.settings.get().activeProfileId)
      await this.reset({ client: true })
  }

  hasPassword(profileId?: unknown): boolean {
    return this.d.settings.hasPassword(validateOptionalProfileId(profileId))
  }

  /**
   * El usuario confirma la huella que ve en pantalla. Solo se guarda si coincide con el certificado que el
   * servidor presenta AHORA: nunca se acepta una huella arbitraria enviada por el renderer.
   */
  async trustCert(profileId: unknown, fingerprint: unknown): Promise<AppSettings> {
    const id = validateProfileId(profileId)
    const fp = normalizeFingerprint(fingerprint)
    if (!fp) throw new SettingsError('Huella de certificado no válida')
    const profile = this.d.settings.getProfile(id)
    if (!profile) throw new SettingsError('El perfil no existe')
    const info = await this.d.fetchCertInfo?.(profile.url)
    // Si el perfil cambió de URL mientras se leía el certificado, esa huella es de otro servidor.
    if (this.d.settings.getProfile(id)?.url !== profile.url)
      throw new SettingsError('El perfil ha cambiado: vuelve a probar la conexión')
    if (!info) throw new SettingsError('No se pudo leer el certificado del servidor')
    if (normalizeFingerprint(info.fingerprint) !== fp) {
      throw new SettingsError(
        'El certificado del servidor ha cambiado: vuelve a probar la conexión',
      )
    }
    const after = this.d.settings.setTlsFingerprint(id, fp)
    this.versions.delete(this.versionKey(profile))
    if (after.activeProfileId === id) await this.reset({ client: true })
    return after
  }

  // ------------------------------------------------------------------ prueba y descubrimiento

  /**
   * Prueba un perfil (omitido = activo): estado, versión y, si el certificado no es fiable, sus datos.
   * El perfil activo usa el cliente compartido (y lo deja bien o mal según el resultado); otro perfil usa uno
   * temporal y cierra su sesión al acabar.
   */
  async testProfile(profileId?: unknown): Promise<TestResult> {
    const id = validateOptionalProfileId(profileId)
    const profile = this.d.settings.getProfile(id)
    if (!profile) throw new SettingsError('El perfil no existe')
    const isActive = profile.id === this.d.settings.get().activeProfileId
    // Sin URL no hay nada que probar: no se abre ninguna conexión.
    if (profile.url === '') {
      if (isActive && !this.feed?.isRunning) this.d.sendState('idle')
      return { state: 'idle', version: null, cert: null }
    }

    let state: ConnectionState = 'ok'
    let version: PiholeApiVersion | null = null
    let temp: PiholeApi | null = null
    try {
      version = await this.resolveVersion(profile, true)
      let api: PiholeApi
      if (isActive) api = await this.getApi()
      else api = temp = await this.buildApi(profile, version)
      await api.ping()
    } catch (e) {
      state = e instanceof PiholeError ? e.kind : 'error'
      // Solo "se habló con un Pi-hole" si llegó a responder (auth-failed); en otro caso no hay versión fiable.
      if (state !== 'auth-failed') version = null
    } finally {
      await temp?.logout()
    }

    let cert: CertInfo | null = null
    if (state === 'cert-untrusted' && this.d.fetchCertInfo) {
      try {
        cert = await this.d.fetchCertInfo(profile.url)
      } catch {
        cert = null
      }
    }
    // Con el feed activo él es quien gobierna el estado; la prueba solo informa al ajustar el perfil activo.
    if (isActive && !this.feed?.isRunning) this.d.sendState(state)
    return { state, version, cert }
  }

  /** Barrido de la red local. Una nueva búsqueda cancela la anterior. */
  async discover(): Promise<DiscoveredPihole[]> {
    this.discovering?.abort()
    const ctl = new AbortController()
    this.discovering = ctl
    try {
      return (await this.d.discover?.(ctl.signal)) ?? []
    } catch (e) {
      // Cancelada: lista vacía, no es un error para el usuario.
      if (ctl.signal.aborted) return []
      throw e
    } finally {
      if (this.discovering === ctl) this.discovering = null
    }
  }

  cancelDiscover(): void {
    this.discovering?.abort()
    this.discovering = null
  }

  // ------------------------------------------------------------------ datos

  async summary(): Promise<Summary> {
    return (await this.getApi()).summary()
  }
  async topBlocked(limit: number): Promise<TopDomain[]> {
    return (await this.getApi()).topDomains(true, limit)
  }
  async topAllowed(limit: number): Promise<TopDomain[]> {
    return (await this.getApi()).topDomains(false, limit)
  }
  async clients(limit: number): Promise<ClientStat[]> {
    return (await this.getApi()).clients(limit)
  }

  /** Al salir: para el feed, cierra la sesión y libera la geo. */
  async dispose(): Promise<void> {
    this.stopFeed()
    this.cancelDiscover()
    this.generation++
    const old = this.api
    this.api = null
    this.apiPending = null
    await old?.logout()
    this.geo?.dispose()
    this.geo = null
  }
}
