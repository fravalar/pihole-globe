import type {
  CategoryId,
  ClientStat,
  DnsQuery,
  FeedEvent,
  FeedSource,
  GeoResult,
  Outcome,
  Sev,
  Summary,
  TopDomain,
} from '@shared/types'

/**
 * Feed simulado para desarrollar la UI sin Pi-hole. Implementa FeedSource igual que PiholeFeed.
 * Tráfico en ráfagas (carga de página: web + anuncios + rastreadores), goteo de fondo de dispositivos,
 * varias categorías y severidades, clientes LAN variados, 20+ países y picos ocasionales de malware.
 */

interface Place {
  cc: string
  lat: number
  lon: number
}
const P = (cc: string, lat: number, lon: number): Place => ({ cc, lat, lon })
const PLACE = {
  US: P('US', 37.4, -122.1),
  US_E: P('US', 39.0, -77.5),
  IE: P('IE', 53.3, -6.3),
  DE: P('DE', 50.1, 8.7),
  NL: P('NL', 52.4, 4.9),
  GB: P('GB', 51.5, -0.1),
  FR: P('FR', 48.9, 2.35),
  JP: P('JP', 35.7, 139.7),
  BR: P('BR', -23.5, -46.6),
  SG: P('SG', 1.35, 103.8),
  AU: P('AU', -33.9, 151.2),
  CA: P('CA', 45.5, -73.6),
  IN: P('IN', 19.1, 72.9),
  ZA: P('ZA', -26.2, 28.0),
  SE: P('SE', 59.3, 18.1),
  IT: P('IT', 45.5, 9.2),
  PL: P('PL', 52.2, 21.0),
  KR: P('KR', 37.6, 127.0),
  HK: P('HK', 22.3, 114.2),
  ES: P('ES', 40.4, -3.7),
  CH: P('CH', 47.4, 8.5),
  FI: P('FI', 60.2, 24.9),
  RU: P('RU', 55.8, 37.6),
  CN: P('CN', 39.9, 116.4),
  UA: P('UA', 50.4, 30.5),
  VN: P('VN', 21.0, 105.8),
  NG: P('NG', 6.5, 3.4),
  RO: P('RO', 44.4, 26.1),
  TR: P('TR', 41.0, 29.0),
  MX: P('MX', 19.4, -99.1),
  AR: P('AR', -34.6, -58.4),
  PT: P('PT', 38.7, -9.1),
  ID: P('ID', -6.2, 106.8),
  TW: P('TW', 25.0, 121.5),
}
type PlaceKey = keyof typeof PLACE

interface Dom {
  d: string
  cat: CategoryId
  at: PlaceKey[]
  w: number
  /** prob. de bloqueo */ pb: number
}
const D = (d: string, cat: CategoryId, at: PlaceKey[], w: number, pb: number): Dom => ({
  d,
  cat,
  at,
  w,
  pb,
})

const DOMAINS: Dom[] = [
  // anuncios
  D('doubleclick.net', 'ads', ['US', 'IE', 'NL'], 10, 0.97),
  D('googleadservices.com', 'ads', ['US', 'IE'], 6, 0.97),
  D('pagead2.googlesyndication.com', 'ads', ['US', 'IE', 'DE'], 8, 0.97),
  D('ads.yahoo.com', 'ads', ['US_E', 'IE'], 3, 0.95),
  D('adnxs.com', 'ads', ['US_E', 'NL'], 4, 0.97),
  D('criteo.com', 'ads', ['FR', 'NL', 'US'], 4, 0.96),
  D('taboola.com', 'ads', ['US_E', 'DE'], 3, 0.96),
  D('outbrain.com', 'ads', ['US_E', 'IE'], 2, 0.96),
  D('pubmatic.com', 'ads', ['US', 'IN'], 3, 0.96),
  D('amazon-adsystem.com', 'ads', ['US_E', 'IE', 'JP'], 4, 0.96),
  D('adsrvr.org', 'ads', ['US', 'DE', 'SG'], 2, 0.96),
  D('smartadserver.com', 'ads', ['FR', 'DE'], 2, 0.96),
  // rastreadores
  D('google-analytics.com', 'tracking', ['US', 'IE'], 9, 0.92),
  D('www.googletagmanager.com', 'tracking', ['US', 'IE'], 8, 0.6),
  D('graph.facebook.com', 'tracking', ['IE', 'US'], 5, 0.85),
  D('connect.facebook.net', 'tracking', ['IE', 'US_E'], 4, 0.85),
  D('static.hotjar.com', 'tracking', ['IE', 'DE'], 3, 0.95),
  D('api.mixpanel.com', 'tracking', ['US', 'NL'], 2, 0.95),
  D('sb.scorecardresearch.com', 'tracking', ['US_E', 'IE'], 3, 0.95),
  D('api.segment.io', 'tracking', ['US', 'IE'], 2, 0.95),
  D('www.clarity.ms', 'tracking', ['US', 'SG'], 3, 0.9),
  D('analytics.tiktok.com', 'tracking', ['SG', 'US', 'DE'], 3, 0.94),
  D('bat.bing.com', 'tracking', ['US', 'NL'], 2, 0.9),
  D('stats.wp.com', 'tracking', ['US', 'DE'], 1, 0.9),
  // telemetría de dispositivos
  D('vortex.data.microsoft.com', 'telemetry', ['US', 'IE', 'NL'], 5, 0.9),
  D('settings-win.data.microsoft.com', 'telemetry', ['US', 'IE'], 3, 0.8),
  D('watson.telemetry.microsoft.com', 'telemetry', ['US', 'NL'], 2, 0.9),
  D('app-measurement.com', 'telemetry', ['US', 'IE'], 5, 0.9),
  D('metrics.icloud.com', 'telemetry', ['US', 'DE'], 2, 0.5),
  D('samsungacr.com', 'telemetry', ['KR', 'US', 'IE'], 3, 0.95),
  D('logs.netflix.com', 'telemetry', ['US', 'IE', 'BR'], 2, 0.6),
  D('device-metrics-us.amazon.com', 'telemetry', ['US_E', 'IE'], 3, 0.9),
  D('tvinteractive.tv', 'telemetry', ['US', 'DE'], 2, 0.97),
  D('crashlogs.whatsapp.net', 'telemetry', ['IE', 'US'], 1, 0.5),
  // malware / phishing
  D('xk3jq9vlt.top', 'malware', ['RU', 'CN'], 1, 0.99),
  D('secure-login-verify.ru', 'malware', ['RU', 'UA'], 1, 0.99),
  D('update-flashplayer.cn', 'malware', ['CN', 'HK'], 1, 0.99),
  D('cdn-payload-7f3a.xyz', 'malware', ['NL', 'RO', 'US'], 1, 0.99),
  D('paypal-resolve-account.com', 'malware', ['VN', 'NG', 'TR'], 1, 0.99),
  D('amazon-prime-gift.live', 'malware', ['BR', 'IN', 'ID'], 1, 0.99),
  D('track-your-parcel.click', 'malware', ['RO', 'PL', 'RU'], 1, 0.99),
  D('c2.botnet-relay.su', 'malware', ['RU', 'UA', 'CN'], 1, 0.99),
  D('wallet-drainer.info', 'malware', ['NG', 'VN', 'MX'], 1, 0.99),
  // tráfico legítimo
  D('www.google.com', 'other', ['US', 'IE', 'ES'], 12, 0),
  D('www.youtube.com', 'other', ['US', 'IE', 'DE', 'ES'], 10, 0),
  D('i.ytimg.com', 'other', ['US', 'IE', 'ES'], 6, 0),
  D('www.netflix.com', 'other', ['US', 'IE', 'ES'], 4, 0),
  D('occ-0-1.nflxso.net', 'other', ['IE', 'DE', 'ES'], 3, 0),
  D('github.com', 'other', ['US_E', 'DE'], 4, 0),
  D('api.github.com', 'other', ['US_E', 'DE'], 3, 0),
  D('web.whatsapp.com', 'other', ['IE', 'US', 'NL'], 5, 0),
  D('open.spotify.com', 'other', ['SE', 'DE', 'GB'], 4, 0),
  D('cloudflare.com', 'other', ['US', 'DE', 'SG'], 3, 0),
  D('www.apple.com', 'other', ['US', 'DE', 'JP'], 3, 0),
  D('es.wikipedia.org', 'other', ['NL', 'US_E'], 3, 0),
  D('www.amazon.es', 'other', ['IE', 'DE', 'ES'], 4, 0),
  D('www.elpais.com', 'other', ['ES', 'DE'], 2, 0),
  D('twitch.tv', 'other', ['US', 'DE', 'SE'], 3, 0),
  D('discord.com', 'other', ['US', 'DE', 'FR'], 3, 0),
  D('store.steampowered.com', 'other', ['US', 'DE', 'SE'], 2, 0),
  D('www.bbc.co.uk', 'other', ['GB', 'IE'], 2, 0),
  D('www.nhk.or.jp', 'other', ['JP'], 1, 0),
  D('www.globo.com', 'other', ['BR'], 1, 0),
  D('www.abc.net.au', 'other', ['AU'], 1, 0),
  D('www.timesofindia.com', 'other', ['IN', 'SG'], 1, 0),
  D('www.news24.com', 'other', ['ZA'], 1, 0),
  D('www.gov.uk', 'other', ['GB'], 1, 0),
  D('www.ikea.com', 'other', ['SE', 'NL', 'ES'], 1, 0),
  D('www.lemonde.fr', 'other', ['FR'], 1, 0),
  D('www.spiegel.de', 'other', ['DE'], 1, 0),
  D('www.corriere.it', 'other', ['IT'], 1, 0),
  D('www.onet.pl', 'other', ['PL'], 1, 0),
  D('www.naver.com', 'other', ['KR'], 1, 0),
  D('www.mercadolibre.com.ar', 'other', ['AR', 'MX', 'BR'], 1, 0),
  D('www.cbc.ca', 'other', ['CA', 'US_E'], 1, 0),
  D('www.ptt.cc', 'other', ['TW'], 1, 0),
  D('www.helsinki.fi', 'other', ['FI'], 1, 0),
  D('www.admin.ch', 'other', ['CH'], 1, 0),
  D('www.publico.pt', 'other', ['PT', 'ES'], 1, 0),
  D('www.detik.com', 'other', ['ID', 'SG'], 1, 0),
]

type Bias = Partial<Record<CategoryId, number>>

/**
 * Dispositivo de demostración (datos inventados, solo para dev:web y tests; en Electron no se usa nunca).
 * Un dispositivo con varias IPs (IPv4 + IPv6) genera una entrada por IP, como hace /api/stats/top_clients.
 */
interface Device {
  name: string | null
  mac: string
  vendor: string | null
  ips: string[]
  iface: string
  /** peso de tráfico del dispositivo (0 = inactivo, no genera consultas) */
  w: number
  bias: Bias
  /** días desde que el Pi-hole lo vio por primera vez */
  ageDays: number
  /** consultas históricas previas a esta sesión */
  history: number
  /** inactivo: última consulta hace tantos días, con totales fijos */
  idle?: { days: number; total: number; blocked: number }
}

const DEVICES: Device[] = [
  {
    name: 'pc-salon',
    mac: '3c:7c:3f:a1:52:0e',
    vendor: 'ASUSTek COMPUTER INC.',
    ips: ['192.168.1.100', 'fd12:3456:789a::64'],
    iface: 'eth0',
    w: 5,
    bias: {},
    ageDays: 412,
    history: 184_220,
  },
  {
    name: 'movil-ana',
    mac: 'f0:18:98:6b:2d:c1',
    vendor: 'Apple, Inc.',
    ips: ['192.168.1.34'],
    iface: 'eth0',
    w: 4,
    bias: { tracking: 1.6, ads: 1.4 },
    ageDays: 230,
    history: 96_410,
  },
  {
    name: 'tv-samsung',
    mac: '8c:79:f5:0d:93:44',
    vendor: 'Samsung Electronics Co.,Ltd',
    ips: ['192.168.1.36'],
    iface: 'eth0',
    w: 3,
    bias: { telemetry: 5, ads: 1.5 },
    ageDays: 540,
    history: 71_903,
  },
  {
    name: 'portatil-otto',
    mac: '48:e7:da:31:b0:7a',
    vendor: 'Intel Corporate',
    ips: ['192.168.1.39', 'fd12:3456:789a::27'],
    iface: 'eth0',
    w: 4,
    bias: { other: 1.3 },
    ageDays: 320,
    history: 152_776,
  },
  {
    name: 'iphone-lucia',
    mac: 'a4:83:e7:5c:19:f8',
    vendor: 'Apple, Inc.',
    ips: ['192.168.1.45', 'fd12:3456:789a::2d'],
    iface: 'eth0',
    w: 3,
    bias: { tracking: 1.8, telemetry: 1.5 },
    ageDays: 150,
    history: 58_332,
  },
  {
    name: 'alexa-cocina',
    mac: '74:c2:46:e8:60:3b',
    vendor: 'Amazon Technologies Inc.',
    ips: ['192.168.1.52'],
    iface: 'eth0',
    w: 2,
    bias: { telemetry: 6, other: 0.4 },
    ageDays: 610,
    history: 44_018,
  },
  {
    name: 'ps5',
    mac: '0c:fe:45:9a:d2:81',
    vendor: 'Sony Interactive Entertainment Inc.',
    ips: ['192.168.1.60'],
    iface: 'eth0',
    w: 2,
    bias: { telemetry: 3, other: 1.4 },
    ageDays: 280,
    history: 38_551,
  },
  {
    name: 'chromecast-salon',
    mac: 'f4:f5:d8:3e:07:b2',
    vendor: 'Google, Inc.',
    ips: ['192.168.1.64'],
    iface: 'eth0',
    w: 1.5,
    bias: { telemetry: 3, other: 1.2, ads: 0.5 },
    ageDays: 360,
    history: 27_104,
  },
  {
    name: 'nas-synology',
    mac: '00:11:32:5d:ae:19',
    vendor: 'Synology Incorporated',
    ips: ['192.168.1.15'],
    iface: 'eth0',
    w: 1,
    bias: { telemetry: 2, ads: 0, tracking: 0.1 },
    ageDays: 700,
    history: 19_870,
  },
  {
    name: 'raspberrypi',
    mac: 'dc:a6:32:7f:44:0d',
    vendor: 'Raspberry Pi Trading Ltd',
    ips: ['192.168.1.18', 'fd12:3456:789a::12'],
    iface: 'eth0',
    w: 0.8,
    bias: { ads: 0.1, tracking: 0.1, other: 1.5 },
    ageDays: 450,
    history: 12_640,
  },
  // sin nombre ni fabricante conocido (MAC aleatoria de un móvil)
  {
    name: null,
    mac: '7a:2b:91:c4:08:e5',
    vendor: null,
    ips: ['192.168.1.88'],
    iface: 'wlan0',
    w: 1,
    bias: { tracking: 2, ads: 2 },
    ageDays: 9,
    history: 1_204,
  },
  // sin nombre, con fabricante (IoT)
  {
    name: null,
    mac: '24:6f:28:b5:1c:90',
    vendor: 'Espressif Inc.',
    ips: ['192.168.1.71'],
    iface: 'eth0',
    w: 1,
    bias: { telemetry: 10, other: 0.2, ads: 0.1, tracking: 0.1 },
    ageDays: 95,
    history: 6_377,
  },
  {
    name: 'impresora',
    mac: '9c:b6:54:20:6e:f3',
    vendor: 'Hewlett Packard',
    ips: ['192.168.1.20'],
    iface: 'eth0',
    w: 0.5,
    bias: { telemetry: 4, other: 0.3, ads: 0, tracking: 0 },
    ageDays: 800,
    history: 4_902,
  },
  {
    name: 'hue-bridge',
    mac: '00:17:88:2a:c7:5e',
    vendor: 'Philips Lighting BV',
    ips: ['192.168.1.23'],
    iface: 'eth0',
    w: 0.4,
    bias: { telemetry: 6, other: 0.5, ads: 0, tracking: 0 },
    ageDays: 520,
    history: 8_115,
  },
  // inactivo desde hace días
  {
    name: 'xbox-antigua',
    mac: '28:18:78:94:e1:6c',
    vendor: 'Microsoft Corporation',
    ips: ['192.168.1.77'],
    iface: 'eth0',
    w: 0,
    bias: {},
    ageDays: 900,
    history: 31_450,
    idle: { days: 4, total: 212, blocked: 38 },
  },
]

interface Client {
  ip: string
  name: string | null
  w: number
  bias: Bias
  dev: Device
}
/** Una entrada por IP; en un dispositivo con IPv6 el tráfico se reparte 75 % IPv4 / 25 % IPv6 entre sus direcciones. */
const CLIENTS: Client[] = /* @__PURE__ */ DEVICES.flatMap((dev) =>
  dev.ips.map((ip, i) => ({
    ip,
    name: dev.name,
    w: dev.ips.length > 1 ? dev.w * (i === 0 ? 0.75 : 0.25 / (dev.ips.length - 1)) : dev.w,
    bias: dev.bias,
    dev,
  })),
)
/** Los que pueden generar consultas ahora. */
const ACTIVE_CLIENTS = /* @__PURE__ */ CLIENTS.filter((c) => c.w > 0)

const QTYPES: [string, number][] = [
  ['A', 60],
  ['AAAA', 22],
  ['HTTPS', 12],
  ['PTR', 3],
  ['SRV', 1],
  ['TXT', 2],
]

const TICK_MS = 100
/** consultas por segundo de fondo (sin contar ráfagas) */
const BASE_RATE = 2.2
/** ráfagas de carga de página por segundo */
const BURST_RATE = 0.35

interface Due {
  at: number
  run: () => void
}

export class MockFeed implements FeedSource {
  private n = 0
  private blocked = 0
  private cached = 0
  private nextId = 1
  private seen = new Set<string>()
  private topB = new Map<string, number>()
  private topA = new Map<string, number>()
  private perClient = new Map<string, { total: number; blocked: number; last: number }>()
  /** instante de arranque: referencia de firstSeen/lastQuery */
  private readonly t0: number
  private recent: number[] = []
  private queue: Due[] = []
  private nextSpike = 0
  private spikeUntil = 0
  private spikeClient: Client | null = null

  constructor(
    private rnd: () => number = Math.random,
    private clock: () => number = Date.now,
  ) {
    this.t0 = clock()
  }

  start(onEvent: (e: FeedEvent) => void): () => void {
    const t0 = this.clock()
    this.nextSpike = t0 + 20_000 + this.rnd() * 20_000
    const timer = setInterval(() => this.tick(onEvent), TICK_MS)
    return () => clearInterval(timer)
  }

  /** Arranca un pico de malware ya (lo usa la demo para verlo sin esperar). */
  spikeMalware(durationMs = 12_000): void {
    this.spikeUntil = this.clock() + durationMs
    this.spikeClient = this.pickClient()
  }

  private tick(emit: (e: FeedEvent) => void): void {
    const now = this.clock()
    this.pending = emit
    // pico de malware: un cliente infectado consulta dominios de C2 y phishing varios por segundo
    if (!this.spikeClient && now >= this.nextSpike) this.spikeMalware(8_000 + this.rnd() * 8_000)
    if (this.spikeClient) {
      if (now > this.spikeUntil) {
        this.spikeClient = null
        this.nextSpike = now + 50_000 + this.rnd() * 70_000
      } else {
        for (let i = this.poisson(4 * (TICK_MS / 1000)); i > 0; i--)
          emit(this.make(now, this.spikeClient, 'malware', true))
      }
    }
    // ráfagas de carga de página, repartidas en 0.4-2.5 s
    for (let i = this.poisson(BURST_RATE * (TICK_MS / 1000)); i > 0; i--) this.burst(now)
    // goteo de fondo
    for (let i = this.poisson(BASE_RATE * (TICK_MS / 1000)); i > 0; i--) {
      const c = this.pickClient()
      emit(this.make(now, c, this.pickCategory(c)))
    }
    // eventos diferidos de las ráfagas
    if (this.queue.length) {
      const due = this.queue.filter((q) => q.at <= now)
      if (due.length) {
        this.queue = this.queue.filter((q) => q.at > now)
        for (const q of due) q.run()
      }
    }
  }

  /** `emit` vigente, para que los eventos diferidos de una ráfaga lleguen al consumidor actual. */
  private pending: (e: FeedEvent) => void = () => {}

  private burst(now: number): void {
    const c = this.pickClient()
    const size = 6 + Math.floor(this.rnd() * 20)
    const span = 400 + this.rnd() * 2100
    // una página: el sitio (otro), sus CDN, anuncios y rastreadores
    for (let i = 0; i < size; i++) {
      const r = this.rnd()
      const cat: CategoryId =
        i === 0
          ? 'other'
          : r < 0.4
            ? 'other'
            : r < 0.65
              ? 'ads'
              : r < 0.9
                ? 'tracking'
                : 'telemetry'
      const at = now + (i === 0 ? 0 : this.rnd() * span)
      this.queue.push({ at, run: () => this.pending(this.make(at, c, cat)) })
    }
  }

  private make(time: number, client: Client, cat: CategoryId, spike = false): FeedEvent {
    const dom = this.pickDomain(cat)
    const blocked = this.rnd() < dom.pb
    const cacheable = !blocked && cat === 'other' && this.rnd() < 0.3
    const outcome: Outcome = blocked ? 'blocked' : cacheable ? 'cached' : 'allowed'
    const sev = this.sevOf(cat, spike)
    // ~3 % de dominios que no se pudieron ubicar: sin geo o sin país
    const u = this.rnd()
    const geo: GeoResult | null =
      u < 0.015
        ? null
        : u < 0.03
          ? { cc: null, lat: null, lon: null, approx: false }
          : this.geoOf(dom)
    const query: DnsQuery = {
      id: this.nextId++,
      time: Math.round(time),
      client: client.ip,
      clientName: client.name,
      domain: dom.d,
      qtype: this.pickQtype(),
      status: blocked ? 'GRAVITY' : cacheable ? 'CACHE' : 'FORWARDED',
      outcome,
      replyMs: blocked
        ? Math.round(this.rnd() * 2)
        : cacheable
          ? 0
          : Math.round(6 + this.rnd() * 70),
    }
    this.count(query)
    return { query, category: cat, sev, geo }
  }

  private count(q: DnsQuery): void {
    this.n++
    this.seen.add(q.domain)
    const c = this.perClient.get(q.client) ?? { total: 0, blocked: 0, last: 0 }
    c.total++
    c.last = q.time
    this.perClient.set(q.client, c)
    if (q.outcome === 'blocked') {
      this.blocked++
      c.blocked++
      this.topB.set(q.domain, (this.topB.get(q.domain) ?? 0) + 1)
    } else {
      if (q.outcome === 'cached') this.cached++
      this.topA.set(q.domain, (this.topA.get(q.domain) ?? 0) + 1)
    }
    this.recent.push(q.time)
    while (this.recent.length && this.recent[0]! < q.time - 10_000) this.recent.shift()
  }

  /** Severidad por categoría: malware 3-4 (casi siempre 4 en un pico), rastreo 1-2, el resto 1. */
  private sevOf(cat: CategoryId, spike: boolean): Sev {
    const r = this.rnd()
    if (cat === 'malware') return spike ? (r < 0.5 ? 4 : 3) : r < 0.15 ? 2 : r < 0.7 ? 3 : 4
    if (cat === 'tracking') return r < 0.3 ? 2 : 1
    if (cat === 'telemetry') return r < 0.1 ? 2 : 1
    return 1
  }

  private geoOf(dom: Dom): GeoResult {
    const p = PLACE[dom.at[Math.floor(this.rnd() * dom.at.length)]!]
    // CDN / anycast: ubicación aproximada con algo de dispersión
    const approx = dom.cat !== 'malware' && (p.cc === 'US' || p.cc === 'IE') && this.rnd() < 0.6
    const j = approx ? 3 : 0.4
    return {
      cc: p.cc,
      lat: p.lat + (this.rnd() - 0.5) * j,
      lon: p.lon + (this.rnd() - 0.5) * j,
      approx,
    }
  }

  private pickDomain(cat: CategoryId): Dom {
    const list = DOMAINS.filter((d) => d.cat === cat)
    return this.weighted(list, (d) => d.w)
  }

  private pickClient(): Client {
    return this.weighted(ACTIVE_CLIENTS, (c) => c.w)
  }

  private pickCategory(c: Client): CategoryId {
    const base: [CategoryId, number][] = [
      ['other', 45],
      ['ads', 18],
      ['tracking', 16],
      ['telemetry', 12],
      ['malware', 0.35],
    ]
    return this.weighted(base, ([id, w]) => w * (c.bias[id] ?? 1))[0]
  }

  private pickQtype(): string {
    return this.weighted(QTYPES, (q) => q[1])[0]
  }

  private weighted<T>(items: T[], w: (x: T) => number): T {
    let total = 0
    for (const x of items) total += w(x)
    let r = this.rnd() * total
    for (const x of items) {
      r -= w(x)
      if (r <= 0) return x
    }
    return items[items.length - 1]!
  }

  private poisson(lambda: number): number {
    const l = Math.exp(-lambda)
    let k = 0
    let p = 1
    do {
      k++
      p *= this.rnd()
    } while (p > l)
    return k - 1
  }

  async summary(): Promise<Summary> {
    const now = this.clock()
    const recent = this.recent.filter((t) => t > now - 10_000).length
    return {
      total: this.n,
      blocked: this.blocked,
      percentBlocked: this.n ? (this.blocked / this.n) * 100 : 0,
      uniqueDomains: this.seen.size,
      activeClients: this.perClient.size,
      cached: this.cached,
      qps: recent / 10,
    }
  }
  async topBlocked(limit: number): Promise<TopDomain[]> {
    return top(this.topB, limit)
  }
  async topAllowed(limit: number): Promise<TopDomain[]> {
    return top(this.topA, limit)
  }
  async clients(limit: number): Promise<ClientStat[]> {
    const DAY = 86_400_000
    const sessionTotal = (d: Device): number =>
      d.ips.reduce((n, ip) => n + (this.perClient.get(ip)?.total ?? 0), 0)
    return CLIENTS.flatMap((c): ClientStat[] => {
      const live = this.perClient.get(c.ip)
      const d = c.dev
      // un dispositivo inactivo conserva sus totales fijos; los demás solo salen si ya han consultado
      const stats =
        live ??
        (d.idle
          ? { total: d.idle.total, blocked: d.idle.blocked, last: this.t0 - d.idle.days * DAY }
          : null)
      if (!stats) return []
      return [
        {
          ip: c.ip,
          name: c.name,
          total: stats.total,
          blocked: stats.blocked,
          mac: d.mac,
          vendor: d.vendor,
          ips: [...d.ips],
          iface: d.iface,
          firstSeen: this.t0 - d.ageDays * DAY,
          lastQuery: Math.round(stats.last),
          numQueries: d.history + sessionTotal(d),
        },
      ]
    })
      .sort((a, b) => b.total - a.total)
      .slice(0, limit)
  }
}

function top(m: Map<string, number>, limit: number): TopDomain[] {
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([domain, count]) => ({ domain, count }))
}
