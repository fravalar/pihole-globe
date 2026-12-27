import type { CategoryId } from '@shared/types'

/** Centroides aproximados de países: puntos pulsables del globo (los que lleguen con otra geo se añaden en caliente). */
const raw: [string, number, number][] = [
  ['US', 39, -98],
  ['CA', 58, -100],
  ['MX', 23.6, -102.5],
  ['BR', -10, -52],
  ['AR', -35, -65],
  ['CO', 4, -73],
  ['CL', -33, -71],
  ['PE', -10, -75.5],
  ['VE', 7, -66],
  ['GB', 54, -2],
  ['IE', 53.3, -8],
  ['FR', 46.5, 2.5],
  ['ES', 40, -3.7],
  ['PT', 39.6, -8],
  ['DE', 51, 10],
  ['NL', 52.2, 5.5],
  ['BE', 50.6, 4.6],
  ['CH', 46.8, 8.2],
  ['IT', 42.5, 12.5],
  ['AT', 47.5, 14.5],
  ['SE', 62, 15],
  ['NO', 61, 9],
  ['FI', 64, 26],
  ['DK', 56, 10],
  ['PL', 52, 19],
  ['CZ', 49.8, 15.5],
  ['RO', 46, 25],
  ['UA', 49, 31],
  ['RU', 58, 60],
  ['TR', 39, 35],
  ['GR', 39, 22],
  ['BG', 42.7, 25.5],
  ['HU', 47, 19.5],
  ['LU', 49.8, 6.1],
  ['IS', 64.9, -18],
  ['IL', 31, 35],
  ['SA', 24, 45],
  ['AE', 24, 54],
  ['IR', 32.5, 54],
  ['KZ', 48, 67],
  ['IN', 22, 79],
  ['PK', 30, 70],
  ['BD', 24, 90],
  ['CN', 35, 103],
  ['HK', 22.3, 114.2],
  ['TW', 23.7, 121],
  ['JP', 36, 138],
  ['KR', 36.5, 128],
  ['KP', 40, 127],
  ['VN', 16, 107],
  ['TH', 15, 101],
  ['MY', 4, 102],
  ['SG', 1.35, 103.8],
  ['ID', -2, 118],
  ['PH', 12.5, 122],
  ['AU', -25, 134],
  ['NZ', -41, 172],
  ['EG', 27, 30],
  ['MA', 32, -6],
  ['NG', 9, 8],
  ['KE', 0, 38],
  ['ZA', -29, 24],
]

export interface CountryPoint {
  cc: string
  lat: number
  lon: number
}

export const COUNTRIES: CountryPoint[] = raw.map(([cc, lat, lon]) => ({ cc, lat, lon }))

/** Colores por categoría para arcos de gravedad baja/media. El rojo-naranja de acento queda reservado a sev >= 3. */
export const CATEGORY_COLOR: Record<CategoryId, string> = {
  ads: '#e9c46a',
  tracking: '#a78bfa',
  malware: '#f472b6',
  telemetry: '#5aa9e6',
  other: '#bdb6a6',
}

/** Tonos por defecto de los tokens CSS (los reales se leen de style.css con estos valores de reserva). */
export const DEFAULT_TOKENS = {
  ground: '#0b0b0d',
  ink: '#efeae0',
  accent: '#ff4a2b',
  mint: '#5eead4',
}
