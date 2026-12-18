import type { PiholeApiVersion, PiholeProfile } from '@shared/types'
import { detectVersion } from './detect'
import { fetchCertInfo } from './tls'
import { createPinnedFetch } from './pinnedSession'

type Pinned = ReturnType<typeof createPinnedFetch>

/**
 * Un `fetch` con huella fijada por perfil y huella (sesión de Electron dedicada, ver pinnedSession.ts).
 * Electron cachea el veredicto del certificado, así que al cambiar la huella de un perfil se descarta su sesión
 * y se crea otra. Los perfiles http usan el `fetch` global (undefined).
 */
export function createPinnedManager(): {
  getFetch: (profile: PiholeProfile) => typeof fetch | undefined
  detectInsecure: (url: string, o?: { timeoutMs?: number }) => Promise<PiholeApiVersion>
  /** descarta la sesión de un perfil borrado */
  forget: (id: string) => void
  dispose: () => void
} {
  const entries = new Map<string, { fp: string | null; pinned: Pinned }>()

  return {
    getFetch(profile) {
      if (!profile.url.startsWith('https:')) return undefined
      const cur = entries.get(profile.id)
      if (cur && cur.fp === profile.tlsFingerprint) return cur.pinned.fetch
      cur?.pinned.dispose()
      const fp = profile.tlsFingerprint
      const pinned = createPinnedFetch(() => fp)
      entries.set(profile.id, { fp, pinned })
      return pinned.fetch
    },

    /**
     * Versión de un https con certificado no fiable, solo para el descubrimiento: se fija la huella que
     * presenta el servidor SOLO en una sesión efímera de sondeo (nunca se guarda ni se confía en ella).
     */
    async detectInsecure(url, o) {
      const info = await fetchCertInfo(url)
      if (!info) throw new Error('Sin certificado')
      const pinned = createPinnedFetch(() => info.fingerprint)
      try {
        return await detectVersion(url, { fetchImpl: pinned.fetch, timeoutMs: o?.timeoutMs })
      } finally {
        pinned.dispose()
      }
    },

    forget(id) {
      entries.get(id)?.pinned.dispose()
      entries.delete(id)
    },

    dispose() {
      for (const e of entries.values()) e.pinned.dispose()
      entries.clear()
    },
  }
}
