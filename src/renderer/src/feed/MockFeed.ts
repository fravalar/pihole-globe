import type { ClientStat, FeedEvent, FeedSource, Summary, TopDomain } from '@shared/types'

/**
 * STUB mínimo: lo mejora la rama feature/globo-ui (datos más realistas, ráfagas, categorías).
 * Implementa FeedSource igual que lo hará PiholeFeed, para desarrollar la UI sin Pi-hole.
 */
const PLACES = [
  { cc: 'US', lat: 37.4, lon: -122.1 }, { cc: 'IE', lat: 53.3, lon: -6.3 }, { cc: 'DE', lat: 50.1, lon: 8.7 },
  { cc: 'NL', lat: 52.4, lon: 4.9 }, { cc: 'GB', lat: 51.5, lon: -0.1 }, { cc: 'JP', lat: 35.7, lon: 139.7 },
  { cc: 'BR', lat: -23.5, lon: -46.6 }, { cc: 'SG', lat: 1.35, lon: 103.8 }, { cc: 'FR', lat: 48.9, lon: 2.35 },
]
const DOMAINS = ['doubleclick.net', 'googletagmanager.com', 'graph.facebook.com', 'telemetry.example', 'cdn.example.org', 'api.github.com']
const CLIENTS = ['192.168.1.100', '192.168.1.34', '192.168.1.36', '192.168.1.39']

export class MockFeed implements FeedSource {
  private n = 0
  private blocked = 0

  start(onEvent: (e: FeedEvent) => void): () => void {
    const timer = setInterval(() => {
      const p = PLACES[Math.floor(Math.random() * PLACES.length)]!
      const isBlocked = Math.random() < 0.3
      this.n++
      if (isBlocked) this.blocked++
      onEvent({
        query: {
          id: this.n, time: Date.now(), client: CLIENTS[this.n % CLIENTS.length]!, clientName: null,
          domain: DOMAINS[Math.floor(Math.random() * DOMAINS.length)]!, qtype: 'A',
          status: isBlocked ? 'GRAVITY' : 'FORWARDED', outcome: isBlocked ? 'blocked' : 'allowed', replyMs: 12,
        },
        category: isBlocked ? 'tracking' : 'other', sev: isBlocked ? 2 : 1,
        geo: { cc: p.cc, lat: p.lat, lon: p.lon, approx: false },
      })
    }, 400)
    return () => clearInterval(timer)
  }

  async summary(): Promise<Summary> {
    return { total: this.n, blocked: this.blocked, percentBlocked: this.n ? (this.blocked / this.n) * 100 : 0, uniqueDomains: DOMAINS.length, activeClients: CLIENTS.length, cached: 0, qps: 2.5 }
  }
  async topBlocked(): Promise<TopDomain[]> { return DOMAINS.slice(0, 3).map((domain, i) => ({ domain, count: 30 - i * 7 })) }
  async topAllowed(): Promise<TopDomain[]> { return DOMAINS.slice(3).map((domain, i) => ({ domain, count: 50 - i * 9 })) }
  async clients(): Promise<ClientStat[]> { return CLIENTS.map((ip, i) => ({ ip, name: null, total: 100 - i * 20, blocked: 30 - i * 5 })) }
}
