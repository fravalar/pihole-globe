import { X509Certificate, randomBytes } from 'node:crypto'
import { session } from 'electron'
import { decideCert, fingerprintOfDer, CERT_REJECT } from './tls'

/**
 * Sesión de Electron dedicada para hablar con un Pi-hole con certificado autofirmado fijado por huella.
 *
 * Verificado en electron.d.ts de Electron 45.7.0 (Context7 no estaba disponible en esta sesión):
 *  - `Session.fromPartition(partition, { cache })`: sin prefijo `persist:` la sesión es en memoria; `cache: false` desactiva la caché HTTP.
 *  - `Session.setCertificateVerifyProc(proc | null)`: `proc(request, callback)`; `callback(0)` acepta, `callback(-2)` rechaza,
 *    `setCertificateVerifyProc(null)` restaura la verificación por defecto. El resultado queda en la caché del servicio de red.
 *  - `Request`: `hostname`, `certificate` (PEM en `certificate.data`), `verificationResult` ('OK' si la cadena es de confianza,
 *    si no un error como 'net::ERR_CERT_AUTHORITY_INVALID'; se acepta también 'net::OK' por si la forma varía), `errorCode`.
 *  - `Session.fetch(input, init?)` existe y es compatible con el `fetch` estándar (acepta `signal`, `redirect`...).
 *
 * Como el resultado se cachea, si el pin cambia hay que crear una sesión nueva (otra partición) en vez de reutilizar esta;
 * `getPin` se consulta en cada verificación nueva.
 */
export function createPinnedFetch(getPin: () => string | null): {
  fetch: typeof fetch
  dispose(): void
} {
  const ses = session.fromPartition(`pihole-tls-${randomBytes(8).toString('hex')}`, {
    cache: false,
  })
  ses.setCertificateVerifyProc((req, cb) => {
    try {
      // `certificate.data` es PEM; X509Certificate (node:crypto) lo parsea y `raw` es el DER sobre el que se calcula la huella.
      const fingerprint = fingerprintOfDer(new X509Certificate(req.certificate.data).raw)
      cb(
        decideCert({
          chainValid: req.verificationResult === 'OK' || req.verificationResult === 'net::OK',
          fingerprint,
          pin: getPin(),
        }),
      )
    } catch {
      // Certificado ilegible: nunca se acepta
      cb(CERT_REJECT)
    }
  })
  let disposed = false
  return {
    fetch: ((input, init) => ses.fetch(input as string, init)) as typeof fetch,
    dispose(): void {
      if (disposed) return
      disposed = true
      // Limpieza en la medida de lo posible: cierra conexiones, borra caché y credenciales y quita el verificador.
      void ses.closeAllConnections().catch(() => {})
      void ses.clearAuthCache().catch(() => {})
      void ses.clearCache().catch(() => {})
      ses.setCertificateVerifyProc(null)
    },
  }
}
