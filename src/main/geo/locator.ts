import { open, type CountryResponse } from 'maxmind'

/** Traduce una IP a un código de país ISO alfa-2 (o null). Inyectable en tests. */
export interface IpLocator {
  country(ip: string): string | null
}

/**
 * Locator sobre la base DB-IP Lite COUNTRY (.mmdb) leída con `maxmind`.
 * Lanza si el fichero no existe o no es un mmdb válido.
 * Base: "IP Geolocation by DB-IP" (https://db-ip.com), CC BY 4.0.
 */
export async function createMmdbLocator(dbPath: string): Promise<IpLocator> {
  const reader = await open<CountryResponse>(dbPath)
  return {
    country(ip) {
      try {
        const cc = reader.get(ip)?.country?.iso_code
        return cc ? cc.toUpperCase() : null
      } catch {
        return null
      }
    },
  }
}
