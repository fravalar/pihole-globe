/** Formato de cifras según el idioma de la interfaz. */
export const int = (n: number, loc: string) => Math.round(n).toLocaleString(loc)

export const short = (n: number, loc: string) => new Intl.NumberFormat(loc, { notation: 'compact', maximumFractionDigits: 1 }).format(n)

export const pct = (n: number, digits = 1) => `${n.toFixed(digits)}%`

/** HH:MM:SS local de un instante en ms. */
export function clock(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** Nombre del país según el idioma; el código si el runtime no lo conoce. */
export function countryName(cc: string, loc: string): string {
  try {
    return new Intl.DisplayNames([loc], { type: 'region' }).of(cc) ?? cc
  } catch {
    return cc
  }
}
