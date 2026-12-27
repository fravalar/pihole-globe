import type { PiholeApiVersion } from '@shared/types'
import { networkError, PiholeError } from './client'

export interface DetectOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Averigua qué API habla un Pi-hole, sin credenciales:
 *  - v6: `GET /api/auth` responde JSON con la clave `session` (o 401/403 con `error.key`).
 *  - v5: `GET /admin/api.php?version` responde JSON con `version`.
 *  - otra cosa: PiholeError('error', 'No parece un Pi-hole').
 * Los fallos de red/certificado se propagan como PiholeError ('unreachable' | 'cert-untrusted').
 * No sigue redirecciones (un 3xx cuenta como "no es esa API") y solo toca el origen indicado.
 */
export async function detectVersion(
  baseUrl: string,
  opts: DetectOptions = {},
): Promise<PiholeApiVersion> {
  let base: URL
  try {
    base = new URL(baseUrl)
  } catch {
    throw new PiholeError('error', 'La URL del Pi-hole no es válida')
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new PiholeError('error', 'La URL del Pi-hole debe ser http o https')
  }
  const fetchImpl = opts.fetchImpl ?? fetch
  const timeoutMs = opts.timeoutMs ?? 5000

  const probe = async (path: string): Promise<{ status: number; json: unknown }> => {
    const url = new URL(path, base)
    if (url.origin !== base.origin) throw new PiholeError('error', 'Destino no permitido')
    let res: Response
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      })
    } catch (e) {
      throw networkError(e)
    }
    let json: unknown = null
    try {
      json = await res.json()
    } catch {
      // no era JSON: no es esa API
    }
    return { status: res.status, json }
  }

  const v6 = await probe('/api/auth')
  if (isObj(v6.json)) {
    if ('session' in v6.json) return 'v6'
    if (
      (v6.status === 401 || v6.status === 403) &&
      isObj(v6.json['error']) &&
      'key' in v6.json['error']
    )
      return 'v6'
  }

  const v5 = await probe('/admin/api.php?version')
  if (v5.status >= 200 && v5.status < 300 && isObj(v5.json) && 'version' in v5.json) return 'v5'

  throw new PiholeError('error', 'No parece un Pi-hole')
}
