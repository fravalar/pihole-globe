import type { CategoryId, ConnectionState, Outcome, Sev } from '@shared/types'

/**
 * Categorías de consulta. Cada una tiene color Y glifo propio, para distinguirlas sin depender solo del color.
 * `grave` marca las que usan el naranja-rojo de acento (lo grave, nada más).
 */
export interface CategoryDef {
  id: CategoryId
  icon: string
  color: string
  grave: boolean
}

export const CATEGORIES: CategoryDef[] = [
  { id: 'ads', icon: 'ads', color: 'var(--color-cat-ads)', grave: false },
  { id: 'tracking', icon: 'tracking', color: 'var(--color-cat-tracking)', grave: false },
  { id: 'malware', icon: 'malware', color: 'var(--color-cat-malware)', grave: true },
  { id: 'telemetry', icon: 'telemetry', color: 'var(--color-cat-telemetry)', grave: false },
  { id: 'other', icon: 'other', color: 'var(--color-cat-other)', grave: false },
]
export const CATEGORY = Object.fromEntries(CATEGORIES.map((c) => [c.id, c])) as Record<
  CategoryId,
  CategoryDef
>
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id)

/** Resultado: menta = bloqueada (la defensa funcionó), crema tenue = permitida o en caché. */
export const OUTCOME: Record<Outcome, { icon: string; color: string }> = {
  blocked: { icon: 'block', color: 'var(--color-mint)' },
  allowed: { icon: 'check', color: 'var(--color-ink-3)' },
  cached: { icon: 'cached', color: 'var(--color-ink-3)' },
}

/** Severidad 1..4: solo la alta y la crítica usan el acento. La cantidad de barras repite el nivel sin color. */
export const SEV_COLOR: Record<Sev, string> = {
  1: 'var(--color-ink-3)',
  2: 'var(--color-ink)',
  3: 'var(--color-cat-ads)',
  4: 'var(--color-accent)',
}

/** Gravedad de una consulta: sube a acento si es malware o severidad >= 3. */
export const isGrave = (category: CategoryId, sev: Sev) => CATEGORY[category].grave || sev >= 3

/** Tramos del medidor de amenaza, de menta (tranquilo) a acento (grave). */
export const GAUGE_COLORS = ['#5eead4', '#d9d4c5', '#f2c14e', '#ff8a3d', '#ff5a1f']

export const CONN_ERRORS: ConnectionState[] = [
  'auth-failed',
  'unreachable',
  'cert-untrusted',
  'error',
]
