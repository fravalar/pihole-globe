import type { AppSettings, ClientStat, ConnectionState, FeedEvent, Summary, TopDomain } from '@shared/types'
import type { GeoOptions, GeoService } from './geo'
import { PiholeClient, PiholeError } from './pihole/client'
import { PiholeFeed } from './pihole/feed'
import type { SettingsStore } from './settings'

export interface PiholeServiceDeps {
  settings: SettingsStore
  sendState: (s: ConnectionState) => void
  sendEvent: (e: FeedEvent) => void
  createGeo: (opts: GeoOptions) => GeoService
  /** ruta al .mmdb de geolocalización, si existe */
  geoDbPath?: () => string | undefined
  log?: (msg: string) => void
}

/**
 * Ciclo de vida de cliente + geo + feed. Se reconstruye cuando cambian la URL, la contraseña
 * o la geolocalización, y cierra la sesión del Pi-hole (DELETE /api/auth) al terminar.
 */
export class PiholeService {
  private client: PiholeClient | null = null
  private geo: GeoService | null = null
  private feed: PiholeFeed | null = null
  private wantFeed = false

  constructor(private readonly d: PiholeServiceDeps) {}

  private getClient(): PiholeClient {
    if (!this.client) {
      this.client = new PiholeClient({
        baseUrl: this.d.settings.get().piholeUrl,
        getPassword: () => this.d.settings.getPassword(),
        log: this.d.log,
      })
    }
    return this.client
  }

  private getGeo(): GeoService {
    if (!this.geo) {
      this.geo = this.d.createGeo({ enabled: this.d.settings.get().geoEnabled, dbPath: this.d.geoDbPath?.() })
    }
    return this.geo
  }

  startFeed(): void {
    this.wantFeed = true
    if (this.feed?.isRunning) return
    this.feed = new PiholeFeed({
      client: this.getClient(),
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
  async reset(opts: { client?: boolean; geo?: boolean } = { client: true, geo: true }): Promise<void> {
    const wasRunning = this.wantFeed
    this.feed?.stop()
    this.feed = null
    if (opts.client) {
      const old = this.client
      this.client = null
      await old?.logout()
    }
    if (opts.geo) {
      this.geo?.dispose()
      this.geo = null
    }
    if (wasRunning) this.startFeed()
  }

  /** Aplica un parche de ajustes y recarga lo que dependa de ellos. */
  async applySettings(patch: unknown): Promise<AppSettings> {
    const before = this.d.settings.get()
    const after = this.d.settings.set(patch)
    const urlChanged = before.piholeUrl !== after.piholeUrl
    const geoChanged = before.geoEnabled !== after.geoEnabled
    if (urlChanged || geoChanged) await this.reset({ client: urlChanged, geo: geoChanged })
    return after
  }

  async testConnection(): Promise<ConnectionState> {
    let state: ConnectionState
    try {
      await this.getClient().ping()
      state = 'ok'
    } catch (e) {
      state = e instanceof PiholeError ? e.kind : 'error'
    }
    // Con el feed activo él es quien gobierna el estado; la prueba solo informa al ajustar.
    if (!this.feed?.isRunning) this.d.sendState(state)
    return state
  }

  summary(): Promise<Summary> {
    return this.getClient().summary()
  }
  topBlocked(limit: number): Promise<TopDomain[]> {
    return this.getClient().topDomains(true, limit)
  }
  topAllowed(limit: number): Promise<TopDomain[]> {
    return this.getClient().topDomains(false, limit)
  }
  clients(limit: number): Promise<ClientStat[]> {
    return this.getClient().clients(limit)
  }

  /** Al salir: para el feed, cierra la sesión y libera la geo. */
  async dispose(): Promise<void> {
    this.stopFeed()
    await this.client?.logout()
    this.client = null
    this.geo?.dispose()
    this.geo = null
  }
}
