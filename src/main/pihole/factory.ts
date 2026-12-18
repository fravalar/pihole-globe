import type { PiholeApiVersion } from '@shared/types'
import type { PiholeApi, PiholeApiOptions } from './api'
import { PiholeClient } from './client'
import { PiholeV5Client } from './clientV5'

/** Crea el cliente adecuado para la versión de API del Pi-hole. */
export function createPiholeApi(version: PiholeApiVersion, opts: PiholeApiOptions): PiholeApi {
  return version === 'v5' ? new PiholeV5Client(opts) : new PiholeClient(opts)
}
