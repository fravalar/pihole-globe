/** Formato de cifras según el idioma de la interfaz. */
export const int = (n: number, loc: string) => Math.round(n).toLocaleString(loc)

export const short = (n: number, loc: string) =>
  new Intl.NumberFormat(loc, { notation: 'compact', maximumFractionDigits: 1 }).format(n)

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

/** Fecha y hora completas según el idioma (para tooltips con el instante exacto). */
export const dateTime = (ms: number, loc: string) =>
  new Date(ms).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'medium' })

/** Solo la fecha, según el idioma. */
export const dateOnly = (ms: number, loc: string) =>
  new Date(ms).toLocaleDateString(loc, { dateStyle: 'medium' })

/** Tiempo relativo ("hace 3 min"). `now` se inyecta para poder probarlo. */
export function relTime(ms: number, loc: string, now = Date.now()): string {
  const diff = Math.round((ms - now) / 1000)
  const abs = Math.abs(diff)
  const rtf = new Intl.RelativeTimeFormat(loc, { numeric: 'auto' })
  if (abs < 5) return rtf.format(0, 'second')
  if (abs < 60) return rtf.format(diff, 'second')
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  return rtf.format(Math.round(diff / 86400), 'day')
}
