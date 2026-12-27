import { createHash, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { connect } from 'node:tls'
import type { CertInfo } from '@shared/types'

/**
 * Utilidades de TLS con huella fijada (pinning) para Pi-hole con certificado autofirmado.
 * Este módulo NO importa 'electron' para poder probarse con vitest; la sesión de Electron está en pinnedSession.ts.
 */

/** Resultado de aceptar el certificado en `setCertificateVerifyProc`. */
export const CERT_OK = 0
/**
 * Resultado de rechazar el certificado. Por indicación del encargo se usa -3, que en Chromium significa
 * "usar el resultado de la verificación de Chromium" (para un certificado inválido equivale a rechazarlo).
 * Nunca se devuelve en un caso en que decideCert hubiera aceptado.
 */
export const CERT_REJECT = -3

/**
 * Huella SHA-256 -> 64 hex en minúsculas. Acepta `AA:BB:..`, mayúsculas/minúsculas y espacios.
 * Devuelve null si no son exactamente 32 bytes hexadecimales.
 */
export function normalizeFingerprint(input: string): string | null {
  const v = input.trim().toLowerCase()
  if (/^[0-9a-f]{64}$/.test(v)) return v
  // `AA:BB:..` (o con espacios) solo si son exactamente 32 pares.
  return /^(?:[0-9a-f]{2}[: ]){31}[0-9a-f]{2}$/.test(v) ? v.replace(/[: ]/g, '') : null
}

/** SHA-256 (hex minúsculas) de un certificado en formato DER. */
export function fingerprintOfDer(der: Buffer): string {
  return createHash('sha256').update(der).digest('hex')
}

/** Comparación en tiempo constante de dos huellas ya normalizadas (64 hex). */
function samePin(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8')
  const y = Buffer.from(b, 'utf8')
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Decide si se acepta un certificado de servidor.
 *  - cadena válida por una CA -> se acepta (0);
 *  - cadena inválida -> se acepta SOLO si hay `pin` y coincide con la huella (tiempo constante);
 *  - en cualquier otro caso se rechaza. Nunca acepta por defecto.
 */
export function decideCert(opts: {
  chainValid: boolean
  fingerprint: string
  pin: string | null
}): number {
  if (opts.chainValid) return CERT_OK
  if (opts.pin === null) return CERT_REJECT
  const pin = normalizeFingerprint(opts.pin)
  const fp = normalizeFingerprint(opts.fingerprint)
  if (pin === null || fp === null) return CERT_REJECT
  return samePin(pin, fp) ? CERT_OK : CERT_REJECT
}

/** Texto corto del sujeto: "CN, O" (lo que exista), o "(sin nombre)". */
function shortSubject(
  subject: { CN?: string | string[]; O?: string | string[] } | undefined,
): string {
  const first = (v: string | string[] | undefined): string | null => {
    const s = Array.isArray(v) ? v[0] : v
    return s && s.length > 0 ? s : null
  }
  const parts = [first(subject?.CN), first(subject?.O)].filter((p): p is string => p !== null)
  return parts.length > 0 ? parts.join(', ') : '(sin nombre)'
}

/**
 * Lee el certificado que presenta un servidor HTTPS SIN validarlo (para que el usuario compruebe la huella).
 * Solo conecta con el host y puerto de la URL (http/https del usuario); no hace petición HTTP ni sigue redirecciones.
 *  - URL http (u otro esquema) -> null.
 *  - Error de conexión, tiempo agotado o servidor sin certificado -> null (nunca lanza).
 */
export function fetchCertInfo(url: string, timeoutMs = 4000): Promise<CertInfo | null> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return Promise.resolve(null)
  }
  if (u.protocol !== 'https:') return Promise.resolve(null)
  // new URL deja los corchetes en las IPv6 ("[::1]")
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const port = u.port ? Number(u.port) : 443

  return new Promise<CertInfo | null>((resolve) => {
    let done = false
    const socket = connect({
      host,
      port,
      // SNI solo con nombres de host; con IP no es válido
      servername: isIP(host) ? undefined : host,
      rejectUnauthorized: false,
    })
    const finish = (info: CertInfo | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      socket.destroy()
      resolve(info)
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    socket.once('secureConnect', () => {
      try {
        const cert = socket.getPeerCertificate()
        const fingerprint =
          cert && cert.fingerprint256 ? normalizeFingerprint(cert.fingerprint256) : null
        const validTo = cert ? new Date(cert.valid_to) : null
        if (!fingerprint || !validTo || Number.isNaN(validTo.getTime())) return finish(null)
        finish({ fingerprint, subject: shortSubject(cert.subject), validTo: validTo.toISOString() })
      } catch {
        finish(null)
      }
    })
    socket.once('error', () => finish(null))
  })
}
