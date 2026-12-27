import { connect as http2Connect, type ClientHttp2Session } from 'node:http2'
import { promises as dnsPromises } from 'node:dns'
import { decodeResponse, encodeQuery, QTYPE } from './dns-wire'

/**
 * Resuelve un dominio a sus IP (A y AAAA) usando un resolver DISTINTO del
 * Pi-hole: si el dominio está bloqueado, el DNS de la red devuelve 0.0.0.0 y no
 * serviría para ubicar el servidor real.
 *
 * PRIVACIDAD: cada dominio nuevo consultado en la red sale a este resolver
 * externo (por defecto Quad9). Se puede desactivar todo con `enabled: false`.
 */
export interface DnsResolver {
  resolve(domain: string, signal: AbortSignal): Promise<string[]>
  /** libera conexiones abiertas (opcional) */
  close?(): void
}

/**
 * Endpoint por defecto: DoH RFC 8484 de Quad9 por IP (no por nombre). Motivo: la
 * ruta `https://dns.quad9.net/dns-query` por nombre queda bloqueada si el
 * Pi-hole filtra ese hostname (devuelve 0.0.0.0) y el resolver DoH no podría
 * arrancar; el certificado de Quad9 incluye 9.9.9.9 como SAN.
 */
export const DEFAULT_DOH_ENDPOINT = 'https://9.9.9.9/dns-query'

export interface DohOptions {
  endpoint?: string
  /**
   * `wire` (por defecto): RFC 8484, binario, HTTP/2 vía `node:http2`; es lo que
   * implementa Quad9 hoy en `/dns-query`. `json`: API JSON estilo Google/Cloudflare
   * (`accept: application/dns-json`) vía `fetch`, para endpoints que la ofrezcan.
   */
  format?: 'wire' | 'json'
}

/** Resolver DoH. Pide A y AAAA en paralelo y junta los resultados. */
export function createDohResolver(opts: DohOptions = {}): DnsResolver {
  const endpoint = new URL(opts.endpoint ?? DEFAULT_DOH_ENDPOINT)
  const format = opts.format ?? 'wire'
  // Sesión HTTP/2 reutilizada entre consultas; se recrea si se cae.
  let session: ClientHttp2Session | null = null
  const getSession = (): ClientHttp2Session => {
    if (session && !session.closed && !session.destroyed) return session
    const s = http2Connect(endpoint.origin)
    s.unref()
    s.on('error', () => {
      if (session === s) session = null
      s.destroy()
    })
    s.on('close', () => {
      if (session === s) session = null
    })
    session = s
    return s
  }
  return {
    close() {
      session?.destroy()
      session = null
    },
    async resolve(domain, signal) {
      const types = [QTYPE.A, QTYPE.AAAA]
      const settled = await Promise.allSettled(
        types.map((t) =>
          format === 'json'
            ? queryJson(endpoint, domain, t, signal)
            : queryWire(getSession, endpoint, domain, t, signal),
        ),
      )
      const ips = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
      // Si ambas fallaron, propaga el error para que el servicio lo trate como fallo de red.
      if (ips.length === 0) {
        const failed = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')
        if (failed && settled.every((r) => r.status === 'rejected')) throw failed.reason
      }
      return ips
    },
  }
}

function queryWire(
  getSession: () => ClientHttp2Session,
  endpoint: URL,
  domain: string,
  qtype: number,
  signal: AbortSignal,
): Promise<string[]> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('timeout o cancelado'))
    const dns = encodeQuery(domain, qtype).toString('base64url')
    let req: ReturnType<ClientHttp2Session['request']>
    try {
      req = getSession().request({
        ':path': `${endpoint.pathname}?dns=${dns}`,
        accept: 'application/dns-message',
      })
    } catch (e) {
      return reject(e)
    }
    const finish = (err: Error | null, ips?: string[]) => {
      signal.removeEventListener('abort', onAbort)
      if (!req.closed) req.close()
      if (err) reject(err)
      else resolve(ips ?? [])
    }
    const onAbort = () => finish(new Error('timeout o cancelado'))
    signal.addEventListener('abort', onAbort, { once: true })
    const chunks: Buffer[] = []
    let status = 0
    req.on('response', (h) => {
      status = Number(h[':status'])
    })
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('error', (e) => finish(e))
    req.on('end', () => {
      if (status !== 200) return finish(new Error(`DoH HTTP ${status}`))
      try {
        const ans = decodeResponse(Buffer.concat(chunks))
        finish(null, ans.rcode === 0 ? ans.ips : [])
      } catch (e) {
        finish(e as Error)
      }
    })
    req.end()
  })
}

async function queryJson(
  endpoint: URL,
  domain: string,
  qtype: number,
  signal: AbortSignal,
): Promise<string[]> {
  const url = new URL(endpoint)
  url.searchParams.set('name', domain)
  url.searchParams.set('type', qtype === QTYPE.A ? 'A' : 'AAAA')
  const res = await fetch(url, { headers: { accept: 'application/dns-json' }, signal })
  if (!res.ok) throw new Error(`DoH HTTP ${res.status}`)
  const body = (await res.json()) as { Status?: number; Answer?: { type: number; data: string }[] }
  if (body.Status !== 0) return []
  return (body.Answer ?? []).filter((a) => a.type === qtype).map((a) => a.data)
}

export interface SystemDnsOptions {
  /** servidores DNS a usar (UDP/TCP 53), p. ej. ['9.9.9.9']; nunca el del Pi-hole */
  servers?: string[]
}

/** Alternativa sin HTTPS: `dns.Resolver` de Node contra servidores DNS concretos. */
export function createSystemDnsResolver(opts: SystemDnsOptions = {}): DnsResolver {
  const r = new dnsPromises.Resolver({ timeout: 3000, tries: 1 })
  r.setServers(opts.servers ?? ['9.9.9.9'])
  return {
    async resolve(domain, signal) {
      const onAbort = () => r.cancel()
      signal.addEventListener('abort', onAbort, { once: true })
      try {
        const [a, aaaa] = await Promise.allSettled([r.resolve4(domain), r.resolve6(domain)])
        const ips = [a, aaaa].flatMap((x) => (x.status === 'fulfilled' ? x.value : []))
        if (ips.length === 0 && a.status === 'rejected' && aaaa.status === 'rejected') {
          const code = (a.reason as { code?: string }).code
          // NODATA / NXDOMAIN: respuesta válida sin IP, no es un fallo de red
          if (code !== 'ENODATA' && code !== 'ENOTFOUND') throw a.reason
        }
        return ips
      } finally {
        signal.removeEventListener('abort', onAbort)
      }
    },
  }
}
