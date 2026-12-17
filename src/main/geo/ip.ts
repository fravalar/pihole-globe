import { isIP } from 'node:net'

/** ¿Es una IP pública enrutable? Descarta 0.0.0.0, `::`, loopback, privadas, CGNAT, link-local y multicast. */
export function isPublicIp(ip: string): boolean {
  const v = isIP(ip)
  if (v === 4) return isPublicV4(ip)
  if (v === 6) return isPublicV6(ip)
  return false
}

function isPublicV4(ip: string): boolean {
  const p = ip.split('.').map(Number)
  const [a, b] = [p[0] ?? 0, p[1] ?? 0]
  if (a === 0 || a === 10 || a === 127) return false
  if (a === 100 && b >= 64 && b <= 127) return false // CGNAT
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 192 && b === 0 && (p[2] === 0 || p[2] === 2)) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && p[2] === 100) return false
  if (a === 203 && b === 0 && p[2] === 113) return false
  if (a >= 224) return false // multicast, reservado y broadcast
  return true
}

function isPublicV6(ip: string): boolean {
  const s = ip.toLowerCase()
  // IPv4 mapeada (::ffff:a.b.c.d): se valora la parte v4.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (mapped?.[1]) return isPublicV4(mapped[1])
  if (s === '::' || s === '::1') return false
  const first = parseInt(s.split(':')[0] || '0', 16)
  if ((first & 0xfe00) === 0xfc00) return false // fc00::/7 ULA
  if ((first & 0xffc0) === 0xfe80) return false // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return false // multicast
  if (s.startsWith('2001:db8')) return false // documentación
  return (first & 0xe000) === 0x2000 // solo unicast global 2000::/3
}
