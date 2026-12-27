import type { Sev } from '@shared/types'

/** Peso de gravedad de cada severidad (1..4) para el medidor de amenaza. */
export const SEV_WEIGHT: Record<Sev, number> = { 1: 0, 2: 0.15, 3: 0.55, 4: 1 }

/** Acumulado de un segundo: consultas, peso de gravedad y bloqueadas. */
export interface Bin {
  n: number
  w: number
  b: number
}

export const emptyBin = (): Bin => ({ n: 0, w: 0, b: 0 })

/**
 * Pico anómalo: la media de los últimos `recent` segundos supera `factor` veces la mediana del resto
 * y un mínimo absoluto (para que un Pi-hole casi parado no dispare avisos por 3 consultas).
 */
export function isSpike(series: number[], recent = 5, factor = 2.5, min = 3): boolean {
  if (series.length < recent * 3) return false
  const tail = series.slice(-recent)
  const base = series
    .slice(0, -recent)
    .slice()
    .sort((a, b) => a - b)
  const median = base[Math.floor(base.length / 2)] ?? 0
  const mean = tail.reduce((a, b) => a + b, 0) / recent
  return mean >= min && mean > Math.max(1, median) * factor
}

/**
 * Amenaza 0..1: 50 % presión de gravedad (peso medio de severidad de la ventana), 20 % ratio de bloqueo
 * y 30 % si hay pico anómalo. Sin consultas, 0.
 */
export function threatScore(bins: Bin[], spike: boolean): number {
  let n = 0,
    w = 0,
    b = 0
  for (const x of bins) {
    n += x.n
    w += x.w
    b += x.b
  }
  if (!n) return 0
  const grave = Math.min(1, (w / n) * 2)
  return Math.min(1, 0.5 * grave + 0.2 * (b / n) + (spike ? 0.3 : 0))
}

/** Nivel 1..5 a partir de la puntuación. */
export const threatLevel = (score: number): 1 | 2 | 3 | 4 | 5 =>
  Math.min(5, Math.max(1, Math.ceil(score * 5))) as 1 | 2 | 3 | 4 | 5

/** Desplaza una serie de ventana fija: descarta el más viejo y añade el nuevo. */
export function pushWindow<T>(arr: T[], v: T, size: number): void {
  arr.push(v)
  if (arr.length > size) arr.splice(0, arr.length - size)
}
