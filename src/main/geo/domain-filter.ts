import { isIP } from 'node:net'

/** Sufijos de TLD/zonas que nunca existen en Internet público. */
const LOCAL_SUFFIXES = [
  'lan',
  'local',
  'localdomain',
  'localhost',
  'home',
  'internal',
  'intranet',
  'corp',
  'private',
  'invalid',
  'test',
  'example',
  'onion',
  'home.arpa',
  'arpa',
]

/** Normaliza: minúsculas, sin punto final ni espacios. */
export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/\.+$/, '')
}

/**
 * ¿Merece la pena ubicar este dominio? Descarta nombres locales, IP literales,
 * `localhost`, nombres sin punto y cadenas que no son nombres DNS válidos.
 * Recibe el dominio ya normalizado.
 */
export function isPublicDomain(domain: string): boolean {
  if (domain.length === 0 || domain.length > 253) return false
  if (isIP(domain) !== 0) return false
  if (!domain.includes('.')) return false
  // solo ASCII (los IDN llegan ya en punycode `xn--`)
  if (!/^[a-z0-9_.-]+$/.test(domain)) return false
  const labels = domain.split('.')
  if (labels.some((l) => l.length === 0 || l.length > 63)) return false
  for (const suffix of LOCAL_SUFFIXES) {
    if (domain === suffix || domain.endsWith(`.${suffix}`)) return false
  }
  return true
}
