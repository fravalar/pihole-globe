import { describe, expect, it } from 'vitest'
import { COUNTRY_CENTROIDS } from './centroids'
import {
  countryOfLocale,
  countryOfTimeZone,
  homeFrom,
  systemHome,
  TZ_COUNTRIES,
  UNSET_HOME,
} from './home'

describe('home deducido del sistema', () => {
  it('la zona horaria manda sobre el locale', () => {
    expect(homeFrom('Europe/Madrid', 'en-US')).toEqual({
      lat: COUNTRY_CENTROIDS.ES![0],
      lon: COUNTRY_CENTROIDS.ES![1],
      label: 'ES',
    })
    expect(homeFrom('America/Mexico_City', 'es-ES').label).toBe('MX')
    expect(homeFrom('Asia/Tokyo', 'en').label).toBe('JP')
  })
  it('sin zona reconocible usa la región del locale', () => {
    expect(homeFrom('Etc/GMT+5', 'pt-BR').label).toBe('BR')
    expect(homeFrom(undefined, 'de-AT').label).toBe('AT')
    expect(countryOfLocale('es')).toBe('ES')
  })
  it('sin nada deducible: 0,0 con etiqueta —', () => {
    expect(homeFrom('Etc/UTC', 'en')).not.toEqual(UNSET_HOME) // "en" se amplía a US
    expect(homeFrom(undefined, undefined)).toEqual({ lat: 0, lon: 0, label: '—' })
    expect(homeFrom('Etc/UTC', 'basura!!')).toEqual({ lat: 0, lon: 0, label: '—' })
    expect(homeFrom('', '')).toEqual({ lat: 0, lon: 0, label: '—' })
  })
  it('cada país de la tabla de zonas tiene centroide', () => {
    for (const cc of TZ_COUNTRIES) expect(COUNTRY_CENTROIDS[cc], cc).toBeDefined()
    for (const tz of [
      'Europe/Berlin',
      'America/New_York',
      'Australia/Sydney',
      'Africa/Lagos',
      'Asia/Kolkata',
    ]) {
      expect(countryOfTimeZone(tz)).toMatch(/^[A-Z]{2}$/)
    }
  })
  it('systemHome nunca lanza y devuelve coordenadas válidas', () => {
    const h = systemHome()
    expect(Math.abs(h.lat)).toBeLessThanOrEqual(90)
    expect(Math.abs(h.lon)).toBeLessThanOrEqual(180)
    expect(h.label.length).toBeGreaterThan(0)
  })
})
