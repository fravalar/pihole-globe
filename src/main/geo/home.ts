import { centroidOf } from './centroids'

/**
 * Deduce la "casa" (destino de los arcos) del propio sistema, sin ningún dato fijo:
 *  1. zona horaria IANA del SO (`Intl`) -> país, con la tabla de abajo;
 *  2. si no se reconoce, la región del locale del SO (es-ES -> ES; "es" a secas se amplía con `Intl.Locale.maximize`);
 *  3. país -> centroide (`COUNTRY_CENTROIDS`).
 * Si nada de eso da un país conocido devuelve el marcador "sin elegir" (0, 0, '—'): la UI de ajustes deja elegir.
 * Es solo un valor inicial aproximado; en cuanto el usuario guarda su casa, ese valor manda.
 */

export interface Home {
  lat: number
  lon: number
  label: string
}

export const UNSET_HOME: Readonly<Home> = { lat: 0, lon: 0, label: '—' }

/** País -> zonas IANA habituales (las del SO que usa el 99 % de la gente; el resto cae al locale). */
const TZ_BY_COUNTRY: Readonly<Record<string, string>> = {
  ES: 'Europe/Madrid,Atlantic/Canary,Africa/Ceuta',
  PT: 'Europe/Lisbon,Atlantic/Azores,Atlantic/Madeira',
  FR: 'Europe/Paris',
  DE: 'Europe/Berlin,Europe/Busingen',
  GB: 'Europe/London',
  IE: 'Europe/Dublin',
  IT: 'Europe/Rome',
  NL: 'Europe/Amsterdam',
  BE: 'Europe/Brussels',
  LU: 'Europe/Luxembourg',
  CH: 'Europe/Zurich',
  AT: 'Europe/Vienna',
  PL: 'Europe/Warsaw',
  CZ: 'Europe/Prague',
  SK: 'Europe/Bratislava',
  HU: 'Europe/Budapest',
  RO: 'Europe/Bucharest',
  BG: 'Europe/Sofia',
  GR: 'Europe/Athens',
  HR: 'Europe/Zagreb',
  RS: 'Europe/Belgrade',
  SI: 'Europe/Ljubljana',
  BA: 'Europe/Sarajevo',
  MK: 'Europe/Skopje',
  AL: 'Europe/Tirane',
  ME: 'Europe/Podgorica',
  SE: 'Europe/Stockholm',
  NO: 'Europe/Oslo',
  DK: 'Europe/Copenhagen',
  FI: 'Europe/Helsinki',
  EE: 'Europe/Tallinn',
  LV: 'Europe/Riga',
  LT: 'Europe/Vilnius',
  IS: 'Atlantic/Reykjavik',
  UA: 'Europe/Kyiv,Europe/Kiev',
  BY: 'Europe/Minsk',
  MD: 'Europe/Chisinau',
  MT: 'Europe/Malta',
  CY: 'Asia/Nicosia,Europe/Nicosia',
  AD: 'Europe/Andorra',
  MC: 'Europe/Monaco',
  LI: 'Europe/Vaduz',
  SM: 'Europe/San_Marino',
  GI: 'Europe/Gibraltar',
  RU: 'Europe/Moscow,Europe/Kaliningrad,Europe/Samara,Asia/Yekaterinburg,Asia/Omsk,Asia/Novosibirsk,Asia/Krasnoyarsk,Asia/Irkutsk,Asia/Yakutsk,Asia/Vladivostok,Asia/Magadan,Asia/Kamchatka',
  TR: 'Europe/Istanbul,Asia/Istanbul',
  US: 'America/New_York,America/Chicago,America/Denver,America/Los_Angeles,America/Phoenix,America/Anchorage,America/Detroit,America/Boise,America/Indiana/Indianapolis,America/Kentucky/Louisville,Pacific/Honolulu,America/Adak',
  CA: 'America/Toronto,America/Vancouver,America/Edmonton,America/Winnipeg,America/Halifax,America/St_Johns,America/Regina,America/Montreal',
  MX: 'America/Mexico_City,America/Cancun,America/Monterrey,America/Tijuana,America/Merida,America/Chihuahua,America/Hermosillo',
  BR: 'America/Sao_Paulo,America/Manaus,America/Fortaleza,America/Bahia,America/Recife,America/Belem,America/Cuiaba,America/Campo_Grande',
  AR: 'America/Argentina/Buenos_Aires,America/Buenos_Aires,America/Argentina/Cordoba,America/Argentina/Mendoza',
  CL: 'America/Santiago,America/Punta_Arenas',
  CO: 'America/Bogota',
  PE: 'America/Lima',
  VE: 'America/Caracas',
  EC: 'America/Guayaquil',
  BO: 'America/La_Paz',
  PY: 'America/Asuncion',
  UY: 'America/Montevideo',
  CR: 'America/Costa_Rica',
  PA: 'America/Panama',
  GT: 'America/Guatemala',
  SV: 'America/El_Salvador',
  HN: 'America/Tegucigalpa',
  NI: 'America/Managua',
  DO: 'America/Santo_Domingo',
  CU: 'America/Havana',
  PR: 'America/Puerto_Rico',
  JM: 'America/Jamaica',
  CN: 'Asia/Shanghai,Asia/Urumqi,Asia/Chongqing',
  HK: 'Asia/Hong_Kong',
  TW: 'Asia/Taipei',
  JP: 'Asia/Tokyo',
  KR: 'Asia/Seoul',
  IN: 'Asia/Kolkata,Asia/Calcutta',
  PK: 'Asia/Karachi',
  BD: 'Asia/Dhaka',
  LK: 'Asia/Colombo',
  NP: 'Asia/Kathmandu,Asia/Katmandu',
  TH: 'Asia/Bangkok',
  VN: 'Asia/Ho_Chi_Minh,Asia/Saigon',
  MY: 'Asia/Kuala_Lumpur',
  SG: 'Asia/Singapore',
  ID: 'Asia/Jakarta,Asia/Makassar,Asia/Jayapura',
  PH: 'Asia/Manila',
  KH: 'Asia/Phnom_Penh',
  MM: 'Asia/Yangon,Asia/Rangoon',
  MN: 'Asia/Ulaanbaatar',
  KZ: 'Asia/Almaty,Asia/Aqtau,Asia/Aqtobe',
  UZ: 'Asia/Tashkent',
  AE: 'Asia/Dubai',
  SA: 'Asia/Riyadh',
  QA: 'Asia/Qatar',
  KW: 'Asia/Kuwait',
  BH: 'Asia/Bahrain',
  OM: 'Asia/Muscat',
  IL: 'Asia/Jerusalem,Asia/Tel_Aviv',
  JO: 'Asia/Amman',
  LB: 'Asia/Beirut',
  IQ: 'Asia/Baghdad',
  IR: 'Asia/Tehran',
  AF: 'Asia/Kabul',
  GE: 'Asia/Tbilisi',
  AM: 'Asia/Yerevan',
  AZ: 'Asia/Baku',
  SY: 'Asia/Damascus',
  AU: 'Australia/Sydney,Australia/Melbourne,Australia/Brisbane,Australia/Perth,Australia/Adelaide,Australia/Darwin,Australia/Hobart,Australia/Canberra',
  NZ: 'Pacific/Auckland',
  FJ: 'Pacific/Fiji',
  EG: 'Africa/Cairo',
  ZA: 'Africa/Johannesburg',
  NG: 'Africa/Lagos',
  KE: 'Africa/Nairobi',
  ET: 'Africa/Addis_Ababa',
  GH: 'Africa/Accra',
  MA: 'Africa/Casablanca',
  DZ: 'Africa/Algiers',
  TN: 'Africa/Tunis',
  LY: 'Africa/Tripoli',
  SN: 'Africa/Dakar',
  CI: 'Africa/Abidjan',
  TZ: 'Africa/Dar_es_Salaam',
  UG: 'Africa/Kampala',
  AO: 'Africa/Luanda',
  MZ: 'Africa/Maputo',
  ZW: 'Africa/Harare',
  CM: 'Africa/Douala',
  SD: 'Africa/Khartoum',
}

const COUNTRY_BY_TZ: ReadonlyMap<string, string> = new Map(
  Object.entries(TZ_BY_COUNTRY).flatMap(([cc, zones]) =>
    zones.split(',').map((z): [string, string] => [z, cc]),
  ),
)

/** Países que la tabla de zonas sabe reconocer (para tests). */
export const TZ_COUNTRIES: readonly string[] = Object.keys(TZ_BY_COUNTRY)

/** País (ISO 3166-1 alfa-2, mayúsculas) de una zona IANA, o null si no se reconoce. */
export function countryOfTimeZone(tz: string | null | undefined): string | null {
  return tz ? (COUNTRY_BY_TZ.get(tz) ?? null) : null
}

/** Región de un locale BCP 47 ("es-ES" -> ES; "es" -> la más probable según Intl). Null si no se puede. */
export function countryOfLocale(locale: string | null | undefined): string | null {
  if (!locale) return null
  try {
    const l = new Intl.Locale(locale)
    const region = l.region ?? l.maximize().region
    return region && /^[A-Z]{2}$/.test(region) ? region : null
  } catch {
    return null
  }
}

/** Casa deducida de la zona horaria y el locale dados; `UNSET_HOME` si no hay país con centroide conocido. */
export function homeFrom(tz: string | null | undefined, locale: string | null | undefined): Home {
  for (const cc of [countryOfTimeZone(tz), countryOfLocale(locale)]) {
    const c = cc ? centroidOf(cc) : null
    if (cc && c) return { lat: c[0], lon: c[1], label: cc }
  }
  return { ...UNSET_HOME }
}

/** Casa deducida del sistema en el que corre la app (zona horaria y locale del SO). */
export function systemHome(): Home {
  try {
    const o = Intl.DateTimeFormat().resolvedOptions()
    return homeFrom(o.timeZone, o.locale)
  } catch {
    return { ...UNSET_HOME }
  }
}
