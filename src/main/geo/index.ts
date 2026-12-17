import type { GeoResult } from '@shared/types'

export interface GeoService {
  /** Ubica el servidor de un dominio. Nunca lanza: devuelve cc null si no puede. */
  lookup(domain: string): Promise<GeoResult>
  dispose(): void
}

export interface GeoOptions {
  /** ruta al .mmdb de DB-IP Lite (país/ciudad); si falta, lookup devuelve cc null */
  dbPath?: string
  enabled: boolean
}

/** STUB: lo sustituye la rama feature/geo-service. */
export function createGeoService(_opts: GeoOptions): GeoService {
  return {
    async lookup() { return { cc: null, lat: null, lon: null, approx: false } },
    dispose() {},
  }
}
