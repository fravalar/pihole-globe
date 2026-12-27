import type { CategoryId, Sev } from '@shared/types'

/**
 * Categorización heurística de una consulta DNS.
 * Pi-hole no clasifica los dominios: solo da el estado y (opcionalmente) el id de la lista
 * Gravity que bloqueó. Aquí se combina el sufijo del dominio con el nombre de la lista.
 * Prioridad: malware > telemetry > tracking > ads > other (lo más grave gana).
 */

export interface CategorizeInput {
  domain: string
  /** estado crudo de Pi-hole (GRAVITY, FORWARDED...) */
  status?: string | null
  /** dominio bloqueado durante la inspección CNAME profunda, si lo hay */
  cname?: string | null
  /** dirección/nombre de la lista Gravity que bloqueó (si la API lo da) */
  listName?: string | null
}

export interface Categorized {
  category: CategoryId
  sev: Sev
}

// Sufijos de dominio conocidos (se compara por etiquetas: "a.b.c" casa con "b.c" y con "c").
const MALWARE_SUFFIXES = new Set([
  'coinhive.com',
  'coin-hive.com',
  'crypto-loot.com',
  'cryptoloot.pro',
  'minero.cc',
  'webminepool.com',
  'authedmine.com',
  'jsecoin.com',
  'ppoi.org',
  'miner.pr0gramm.com',
])

const TELEMETRY_SUFFIXES = new Set([
  'telemetry.microsoft.com',
  'vortex.data.microsoft.com',
  'watson.microsoft.com',
  'data.microsoft.com',
  'events.data.microsoft.com',
  'settings-win.data.microsoft.com',
  'pipe.aria.microsoft.com',
  'metrics.apple.com',
  'iphonesubmissions.apple.com',
  'xp.apple.com',
  'radarsubmissions.apple.com',
  'app-measurement.com',
  'crashlytics.com',
  'sentry.io',
  'bugsnag.com',
  'browser-intake-datadoghq.com',
  'samsungacr.com',
  'logs.roku.com',
  'sdk.split.io',
  'nr-data.net',
  'newrelic.com',
  'telemetry.mozilla.org',
  'incoming.telemetry.mozilla.org',
  'stats.unity3d.com',
  'cdp.cloud.unity3d.com',
  'api.segment.io',
])

const TRACKING_SUFFIXES = new Set([
  'google-analytics.com',
  'googletagmanager.com',
  'googletagservices.com',
  'analytics.google.com',
  'connect.facebook.net',
  'pixel.facebook.com',
  'hotjar.com',
  'hotjar.io',
  'mixpanel.com',
  'segment.com',
  'segment.io',
  'amplitude.com',
  'scorecardresearch.com',
  'quantserve.com',
  'quantcount.com',
  'branch.io',
  'adjust.com',
  'appsflyer.com',
  'kochava.com',
  'singular.net',
  'fullstory.com',
  'mouseflow.com',
  'crazyegg.com',
  'clarity.ms',
  'omtrdc.net',
  '2o7.net',
  'demdex.net',
  'bluekai.com',
  'krxd.net',
  'hubspot.com',
  'hs-analytics.net',
  'matomo.cloud',
  'heap.io',
  'heapanalytics.com',
  'optimizely.com',
  'chartbeat.com',
  'chartbeat.net',
  'tiktokv.com',
  'analytics.tiktok.com',
  'ads-twitter.com',
  'analytics.twitter.com',
  'static.ads-twitter.com',
  'px.ads.linkedin.com',
  'snap.licdn.com',
  'bat.bing.com',
  'stats.wp.com',
  'pixel.wp.com',
])

const ADS_SUFFIXES = new Set([
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google.com',
  'pagead2.googlesyndication.com',
  'adnxs.com',
  'taboola.com',
  'outbrain.com',
  'criteo.com',
  'criteo.net',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'advertising.com',
  'amazon-adsystem.com',
  'moatads.com',
  'smartadserver.com',
  'adsrvr.org',
  'casalemedia.com',
  'indexww.com',
  'media.net',
  'adform.net',
  'yieldmo.com',
  'sharethrough.com',
  'teads.tv',
  'unityads.unity3d.com',
  'applovin.com',
  'ads.yahoo.com',
  'advertising.yahoo.com',
  'ads.pubmatic.com',
  'serving-sys.com',
  'adcolony.com',
  'inmobi.com',
  'mopub.com',
  'ads.tiktok.com',
  'ads.linkedin.com',
  'adsafeprotected.com',
])

// Patrones por etiqueta (primer subdominio o cualquier etiqueta) cuando el sufijo no está en las listas.
const TELEMETRY_LABELS =
  /^(telemetry|diagnostics?|crashreport(s|er)?|crash-?reports?|metrics?|logs?-?collector|watson)$/
const TRACKING_LABELS =
  /^(analytics?|tracker?s?|tracking|pixel|beacon|stats|statistics|collect|events?|insights?|tag|tags|gtm)$/
const ADS_LABELS =
  /^(ads?|adserver|adservice|adsystem|adtech|advert(s|ising)?|banner(s)?|pagead\d*|doubleclick|syndication)$/

// Pistas en el nombre/URL de la lista Gravity.
const LIST_MALWARE =
  /malware|phish|threat|scam|ransom|crypto-?jack|cryptominer|miner|abuse|urlhaus|spyware|badware|fraud|exploit|hijack|virus/i
const LIST_TELEMETRY = /telemetry|windowsspyblocker|win10spy|smart-?tv/i
const LIST_TRACKING = /track|privacy|analytic|fingerprint|disconnect|spy|easyprivacy|metric/i
const LIST_ADS =
  /\bads?\b|adservers?|advert|adaway|stevenblack|yoyo|hosts|easylist|adblock|anudeep/i

function matchesSuffix(domain: string, set: Set<string>): boolean {
  const labels = domain.split('.')
  for (let i = 0; i < labels.length - 1; i++) {
    if (set.has(labels.slice(i).join('.'))) return true
  }
  return false
}

function hasLabel(domain: string, re: RegExp): boolean {
  const labels = domain.split('.')
  // El TLD y el dominio registrable no cuentan: solo subdominios (p. ej. "ads.ejemplo.com").
  return labels.slice(0, -2).some((l) => re.test(l))
}

function normalize(domain: string | null | undefined): string {
  return (domain ?? '').trim().toLowerCase().replace(/\.$/, '')
}

type Hit = CategoryId | null

function classifyDomain(domain: string): Hit {
  if (!domain) return null
  if (matchesSuffix(domain, MALWARE_SUFFIXES)) return 'malware'
  if (matchesSuffix(domain, TELEMETRY_SUFFIXES) || hasLabel(domain, TELEMETRY_LABELS))
    return 'telemetry'
  if (matchesSuffix(domain, TRACKING_SUFFIXES) || hasLabel(domain, TRACKING_LABELS))
    return 'tracking'
  if (matchesSuffix(domain, ADS_SUFFIXES) || hasLabel(domain, ADS_LABELS)) return 'ads'
  return null
}

function classifyList(listName: string | null | undefined): Hit {
  if (!listName) return null
  if (LIST_MALWARE.test(listName)) return 'malware'
  if (LIST_TELEMETRY.test(listName)) return 'telemetry'
  if (LIST_TRACKING.test(listName)) return 'tracking'
  if (LIST_ADS.test(listName)) return 'ads'
  return null
}

const RANK: Record<CategoryId, number> = { malware: 4, telemetry: 3, tracking: 2, ads: 1, other: 0 }

function worst(a: Hit, b: Hit): Hit {
  if (!a) return b
  if (!b) return a
  return RANK[a] >= RANK[b] ? a : b
}

/** Severidad por categoría: solo malware llega a 4 (rojo-naranja reservado a lo grave). */
const SEV: Record<CategoryId, Sev> = { malware: 4, telemetry: 2, tracking: 2, ads: 1, other: 1 }

export function categorize(input: CategorizeInput): Categorized {
  const domainHit = worst(
    classifyDomain(normalize(input.domain)),
    classifyDomain(normalize(input.cname)),
  )
  // Dominio y lista pueden opinar distinto: gana la categoría más grave.
  const category = worst(domainHit, classifyList(input.listName)) ?? 'other'
  return { category, sev: SEV[category] }
}
