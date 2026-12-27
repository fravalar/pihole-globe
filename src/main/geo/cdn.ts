import { normalizeDomain } from './domain-filter'

/**
 * Sufijos de CDN / anycast / nubes públicas. Un dominio que cuelga de alguno de
 * ellos se resuelve a la IP del nodo de borde más cercano a quien consulta (o a
 * una IP anycast), no a la del servidor real: la ubicación es solo aproximada
 * (`approx: true`).
 */
export const CDN_SUFFIXES: readonly string[] = [
  // Cloudflare
  'cloudflare.com',
  'cloudflare.net',
  'cloudflare-dns.com',
  'workers.dev',
  'pages.dev',
  // Akamai
  'akamai.net',
  'akamaiedge.net',
  'akamaihd.net',
  'akamaitechnologies.com',
  'edgesuite.net',
  'edgekey.net',
  'akadns.net',
  'akamaized.net',
  // Fastly
  'fastly.net',
  'fastlylb.net',
  'fastly.com',
  // Google
  'googleusercontent.com',
  'googlevideo.com',
  'gstatic.com',
  'ggpht.com',
  'googleapis.com',
  'appspot.com',
  'ytimg.com',
  'withgoogle.com',
  // Amazon
  'amazonaws.com',
  'cloudfront.net',
  'awsglobalaccelerator.com',
  'awsdns-hosted.com',
  // Microsoft
  'azureedge.net',
  'azurefd.net',
  'trafficmanager.net',
  'msedge.net',
  'windows.net',
  'office.net',
  'office365.com',
  // Otros CDN
  'edgecastcdn.net',
  'edgecast.com',
  'stackpathcdn.com',
  'stackpathdns.com',
  'cdn77.org',
  'cdn77.com',
  'b-cdn.net',
  'bunnycdn.com',
  'cachefly.net',
  'limelight.com',
  'llnwd.net',
  'incapdns.net',
  'imperva.com',
  'sucuri.net',
  'cdn.jsdelivr.net',
  'jsdelivr.net',
  'unpkg.com',
  'cdnjs.com',
  'netlify.app',
  'netlify.com',
  'vercel.app',
  'vercel-dns.com',
  'herokuapp.com',
  'github.io',
  'githubusercontent.com',
  'fbcdn.net',
  'tiktokcdn.com',
  'twimg.com',
  'cdninstagram.com',
  'wp.com',
  'wixstatic.com',
  'squarespace.com',
  'shopify.com',
  'myshopify.com',
  'zendesk.com',
  'hubspot.com',
]

const suffixSet = new Set(CDN_SUFFIXES)

/** ¿El dominio (o alguno de sus padres) es un CDN/anycast conocido? */
export function isCdnDomain(domain: string): boolean {
  const labels = normalizeDomain(domain).split('.')
  for (let i = 0; i < labels.length - 1; i++) {
    if (suffixSet.has(labels.slice(i).join('.'))) return true
  }
  return false
}
