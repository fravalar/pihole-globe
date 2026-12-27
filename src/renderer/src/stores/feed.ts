import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { DEFAULT_SETTINGS } from '../../../shared/types'
import type {
  AppSettings,
  CategoryId,
  ClientStat,
  ConnectionState,
  DiscoveredPihole,
  FeedEvent,
  FeedSource,
  PiholeProfile,
  PreloadApi,
  Sev,
  Summary,
  TestResult,
  TopDomain,
} from '../../../shared/types'
import {
  emptyBin,
  isSpike,
  pushWindow,
  SEV_WEIGHT,
  threatLevel,
  threatScore,
  type Bin,
} from './stats'
import type { ClientDetail, ClientRow, ClientSort, ViewStats } from './clientsContract'

/** Lo que la interfaz necesita del exterior (ver feed/index.ts). */
export interface Bridge {
  api: PreloadApi
  source: FeedSource
}

export const LIVE_MAX = 200
export const SERIES_LEN = 60
const COUNTRY_SERIES = 30
/** Clientes con acumulador de sesión a la vez (se descarta el menos reciente) y topes por cliente. */
export const CLIENT_ACC_MAX = 300
const CLIENT_DOMAINS_MAX = 300
const CLIENT_RECENT_MAX = 30
const CLIENT_SPARK = 30
const CLIENT_TOP = 20
const CLIENTS_LIMIT = 100
const ACTIVE_MS = 60_000
const POLL_MS = 3000
const CATS: CategoryId[] = ['ads', 'tracking', 'malware', 'telemetry', 'other']
const ERRORS: ConnectionState[] = ['auth-failed', 'unreachable', 'cert-untrusted', 'error']

/** Acumulado por país mientras la app está abierta (alimenta el CountryDrawer). */
interface CountryAcc {
  count: number
  blocked: number
  cats: number[]
  domains: Map<string, { n: number; b: number }>
  series: number[]
  cur: number
  recent: FeedEvent[]
}

export interface CountrySnap {
  cc: string
  count: number
  blocked: number
  blockPct: number
  cats: number[]
  series: number[]
  domains: { domain: string; n: number; b: number }[]
  recent: FeedEvent[]
}

/** Acumulado por IP de cliente mientras la app está abierta (alimenta lista, detalle y vistas filtradas). */
interface ClientAcc {
  count: number
  blocked: number
  name: string | null
  /** ms (reloj local) del último evento */
  last: number
  cats: number[]
  sev: number[]
  /** ventana de SERIES_LEN segundos: consultas, peso de gravedad y bloqueadas */
  n: number[]
  w: number[]
  b: number[]
  cur: Bin
  domains: Map<string, { n: number; b: number }>
  qtypes: Map<string, number>
  countries: Map<string, number>
  recent: FeedEvent[]
}

/** Suma de varios acumuladores (dispositivo con varias IPs o selección múltiple). */
interface Merged {
  count: number
  blocked: number
  last: number
  cats: number[]
  sev: number[]
  n: number[]
  w: number[]
  b: number[]
  domains: Map<string, { n: number; b: number }>
  qtypes: Map<string, number>
  countries: Map<string, number>
  recent: FeedEvent[]
}

/** Un dispositivo: una o varias IPs (misma MAC) con los totales de Pi-hole sumados. */
interface Group {
  stat: ClientStat & { ips: string[] }
}

const zeros = (n: number): number[] => Array<number>(n).fill(0)
const newAcc = (): ClientAcc => ({
  count: 0,
  blocked: 0,
  name: null,
  last: 0,
  cats: zeros(CATS.length),
  sev: zeros(4),
  n: zeros(SERIES_LEN),
  w: zeros(SERIES_LEN),
  b: zeros(SERIES_LEN),
  cur: emptyBin(),
  domains: new Map(),
  qtypes: new Map(),
  countries: new Map(),
  recent: [],
})
const addTo = <K>(m: Map<K, number>, k: K, v: number) => m.set(k, (m.get(k) ?? 0) + v)
const NIL_MAC = /^(?:00[:-]?){5}00$/

function mergeAccs(list: ClientAcc[], full: boolean): Merged {
  const m: Merged = {
    count: 0,
    blocked: 0,
    last: 0,
    cats: zeros(CATS.length),
    sev: zeros(4),
    n: zeros(SERIES_LEN),
    w: full ? zeros(SERIES_LEN) : [],
    b: full ? zeros(SERIES_LEN) : [],
    domains: new Map(),
    qtypes: new Map(),
    countries: new Map(),
    recent: [],
  }
  for (const a of list) {
    m.count += a.count
    m.blocked += a.blocked
    if (a.last > m.last) m.last = a.last
    for (let i = 0; i < m.cats.length; i++) m.cats[i]! += a.cats[i]!
    for (let i = 0; i < SERIES_LEN; i++) m.n[i]! += a.n[i]!
    if (!full) continue
    for (let i = 0; i < 4; i++) m.sev[i]! += a.sev[i]!
    for (let i = 0; i < SERIES_LEN; i++) {
      m.w[i]! += a.w[i]!
      m.b[i]! += a.b[i]!
    }
    for (const [d, v] of a.domains) {
      const x = m.domains.get(d)
      if (x) {
        x.n += v.n
        x.b += v.b
      } else m.domains.set(d, { ...v })
    }
    for (const [q, v] of a.qtypes) addTo(m.qtypes, q, v)
    for (const [c, v] of a.countries) addTo(m.countries, c, v)
    m.recent.push(...a.recent)
  }
  if (full && list.length > 1)
    m.recent.sort((x, y) => y.query.time - x.query.time || y.query.id - x.query.id)
  if (m.recent.length > CLIENT_RECENT_MAX) m.recent.length = CLIENT_RECENT_MAX
  return m
}

const byCount = <T extends { n: number }>(a: T, b: T) => b.n - a.n

export type Phase = 'loading' | 'error' | 'empty' | 'ready'

export const useFeedStore = defineStore('feed', () => {
  // conexión y ajustes
  const conn = ref<ConnectionState>('connecting')
  const loaded = ref(false)
  const settings = ref<AppSettings>({
    ...DEFAULT_SETTINGS,
    home: { ...DEFAULT_SETTINGS.home },
    profiles: DEFAULT_SETTINGS.profiles.map((p) => ({ ...p })),
  })
  /** ¿el perfil activo tiene contraseña guardada? */
  const hasPassword = ref(false)
  const settingsOpen = ref(false)

  // control
  const paused = ref(false)
  const speed = ref(1)
  // giro automático del globo: se recuerda entre arranques
  const ROTATE_KEY = 'pihole-globe.rotate'
  const rotate = ref(
    (() => {
      try {
        return localStorage.getItem(ROTATE_KEY) !== '0'
      } catch {
        return true
      }
    })(),
  )
  watch(rotate, (v) => {
    try {
      localStorage.setItem(ROTATE_KEY, v ? '1' : '0')
    } catch {
      /* sin almacenamiento: no se recuerda */
    }
  })

  // datos de la fuente (sondeo)
  const summary = shallowRef<Summary | null>(null)
  const topBlocked = shallowRef<TopDomain[]>([])
  const topAllowed = shallowRef<TopDomain[]>([])
  const clients = shallowRef<ClientStat[]>([])

  // datos locales (eventos de esta sesión)
  const live = shallowRef<FeedEvent[]>([])
  const events = ref(0)
  const qps = ref<number[]>(Array(SERIES_LEN).fill(0))
  const catCounts = reactive<Record<CategoryId, number>>({
    ads: 0,
    tracking: 0,
    malware: 0,
    telemetry: 0,
    other: 0,
  })
  const sevCounts = ref<[number, number, number, number]>([0, 0, 0, 0])
  const spike = ref(false)
  const threat = ref({ score: 0, level: 1 as 1 | 2 | 3 | 4 | 5 })
  const countryTick = ref(0)

  // selección y filtros (el globo los recibe)
  const filter = reactive<{ clients: string[]; category: CategoryId | null; cc: string | null }>({
    clients: [],
    category: null,
    cc: null,
  })
  const selected = shallowRef<FeedEvent | null>(null)
  // lista de clientes: búsqueda, orden y cajón de detalle
  const clientQuery = ref('')
  const clientSort = ref<ClientSort>('queries')
  const clientSortDir = ref<'asc' | 'desc'>('desc')
  const openedClient = shallowRef<string | null>(null)
  /** sube cuando cambian los acumuladores por cliente (en cada flush y cada segundo); las vistas dependen de él */
  const accTick = ref(0)

  // internos, fuera de la reactividad
  let bridge: Bridge | undefined
  let sink: ((e: FeedEvent) => void) | undefined
  let stopFeed: (() => void) | undefined
  let offConn: (() => void) | undefined
  let timers: ReturnType<typeof setInterval>[] = []
  let failures = 0
  let liveBuf: FeedEvent[] = []
  let dirty = false
  let cur: Bin = emptyBin()
  const bins: Bin[] = []
  const countries = new Map<string, CountryAcc>()
  /** orden de inserción = recencia: el primero es el menos reciente */
  const accs = new Map<string, ClientAcc>()
  let accDirty = false

  // derivados
  const isError = computed(() => ERRORS.includes(conn.value))
  const geoEnabled = computed(() => settings.value.geoEnabled)
  /** perfil con el que se conecta ahora */
  const activeProfile = computed<PiholeProfile>(
    () =>
      settings.value.profiles.find((p) => p.id === settings.value.activeProfileId) ??
      settings.value.profiles[0]!,
  )
  /** el perfil activo aún no tiene URL: la interfaz debe mostrar el alta del primer Pi-hole */
  const needsSetup = computed(() => !activeProfile.value.url)
  const hasFilter = computed(() => !!(filter.clients.length || filter.category || filter.cc))
  const phase = computed<Phase>(() => {
    if (!loaded.value) return isError.value ? 'error' : 'loading'
    if ((summary.value?.total ?? 0) === 0 && events.value === 0) return 'empty'
    return 'ready'
  })
  const filteredLive = computed(() => {
    if (!hasFilter.value) return live.value
    const cl = filter.clients.length ? new Set(filter.clients) : null
    return live.value.filter(
      (e) =>
        (!cl || cl.has(e.query.client)) &&
        (!filter.category || e.category === filter.category) &&
        (!filter.cc || e.geo?.cc === filter.cc),
    )
  })
  const qpsNow = computed(() => {
    const t = qps.value.slice(-3)
    return t.reduce((a, b) => a + b, 0) / (t.length || 1)
  })
  const country = computed<CountrySnap | null>(() => {
    void countryTick.value
    return filter.cc ? snapshot(filter.cc) : null
  })

  // ---- clientes: dispositivos, filas, detalle y vistas filtradas ----
  const selSet = computed(() => new Set(filter.clients))

  /** Dispositivos conocidos por Pi-hole: misma MAC = un dispositivo; sin MAC, una fila por IP. */
  const groups = computed<Group[]>(() => {
    const byKey = new Map<string, ClientStat[]>()
    const seen = new Set<string>()
    for (const c of clients.value) {
      if (seen.has(c.ip)) continue
      seen.add(c.ip)
      const mac = c.mac && !NIL_MAC.test(c.mac.trim()) ? c.mac.trim().toLowerCase() : null
      const key = mac ? 'mac:' + mac : 'ip:' + c.ip
      const l = byKey.get(key)
      if (l) l.push(c)
      else byKey.set(key, [c])
    }
    const out: Group[] = []
    for (const list of byKey.values()) {
      const p = list.reduce((a, b) => (b.total > a.total ? b : a))
      const ips = [...new Set([p.ip, ...list.flatMap((c) => [c.ip, ...(c.ips ?? [])])])]
      const first = <K extends keyof ClientStat>(k: K) =>
        (p[k] ?? list.find((c) => c[k] != null)?.[k] ?? null) as ClientStat[K]
      const nums = (k: 'firstSeen' | 'lastQuery' | 'numQueries') =>
        list.map((c) => c[k]).filter((v): v is number => typeof v === 'number')
      const fs = nums('firstSeen'),
        lq = nums('lastQuery'),
        nq = nums('numQueries')
      out.push({
        stat: {
          ip: p.ip,
          name: first('name'),
          total: list.reduce((a, c) => a + c.total, 0),
          blocked: list.reduce((a, c) => a + c.blocked, 0),
          mac: first('mac'),
          vendor: first('vendor'),
          ips,
          iface: first('iface'),
          firstSeen: fs.length ? Math.min(...fs) : null,
          lastQuery: lq.length ? Math.max(...lq) : null,
          numQueries: nq.length ? nq.reduce((a, b) => a + b, 0) : null,
        },
      })
    }
    return out
  })
  const groupByIp = computed(() => {
    const m = new Map<string, Group>()
    for (const g of groups.value) for (const ip of g.stat.ips) m.set(ip, g)
    return m
  })
  const accsFor = (ips: string[]): ClientAcc[] =>
    ips.flatMap((ip) => {
      const a = accs.get(ip)
      return a ? [a] : []
    })

  function buildRow(stat: ClientStat & { ips: string[] }, now: number): ClientRow {
    const m = mergeAccs(accsFor(stat.ips), false)
    const last = Math.max(stat.lastQuery ?? 0, m.last)
    let top = -1
    m.cats.forEach((v, i) => {
      if (v > 0 && (top < 0 || v > m.cats[top]!)) top = i
    })
    return {
      ...stat,
      key: stat.ip,
      label: stat.name || stat.ip,
      pct: stat.total ? (stat.blocked / stat.total) * 100 : 0,
      selected: stat.ips.some((i) => selSet.value.has(i)),
      live: m.count,
      liveBlocked: m.blocked,
      topCategory: top < 0 ? null : CATS[top]!,
      spark: m.n.slice(-CLIENT_SPARK),
      active: last > 0 && now - last < ACTIVE_MS,
      lastQuery: last || null,
    }
  }

  /** Todos los clientes conocidos (Pi-hole + los vistos en la sesión que Pi-hole aún no lista), sin buscar ni ordenar. */
  const allRows = computed<ClientRow[]>(() => {
    void accTick.value
    const now = Date.now()
    const rows = groups.value.map((g) => buildRow(g.stat, now))
    for (const [ip, a] of accs) {
      if (groupByIp.value.has(ip)) continue
      rows.push(buildRow({ ip, name: a.name, total: a.count, blocked: a.blocked, ips: [ip] }, now))
    }
    return rows
  })
  const clientsTotal = computed(() => allRows.value.length)
  const rowByIp = computed(() => {
    const m = new Map<string, ClientRow>()
    for (const r of allRows.value) for (const ip of r.ips ?? [r.ip]) m.set(ip, r)
    return m
  })

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const clientRows = computed<ClientRow[]>(() => {
    const tokens = clientQuery.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    let rows = allRows.value
    if (tokens.length) {
      rows = rows.filter((r) => {
        const mac = (r.mac ?? '').toLowerCase()
        const hay = [
          ...(r.ips ?? [r.ip]),
          r.name ?? '',
          mac,
          mac.replace(/[:-]/g, ''),
          r.vendor ?? '',
        ]
          .join('\n')
          .toLowerCase()
        return tokens.every((t) => hay.includes(t))
      })
    }
    const dir = clientSortDir.value === 'asc' ? 1 : -1
    const key = clientSort.value
    const num = (r: ClientRow) =>
      key === 'queries'
        ? r.total
        : key === 'blocked'
          ? r.blocked
          : key === 'pct'
            ? r.pct
            : (r.lastQuery ?? 0)
    return rows.slice().sort((a, b) => {
      const d = key === 'name' ? collator.compare(a.label, b.label) : num(a) - num(b)
      return d !== 0 ? d * dir : collator.compare(a.ip, b.ip)
    })
  })
  const selectedClients = computed(() =>
    allRows.value
      .filter((r) => r.selected)
      .sort((a, b) => b.total - a.total || collator.compare(a.ip, b.ip)),
  )

  function clientDetail(ip: string): ClientDetail | null {
    void accTick.value
    const row = rowByIp.value.get(ip)
    if (!row) return null
    const m = mergeAccs(accsFor(row.ips ?? [row.ip]), true)
    return {
      row,
      cats: m.cats,
      sev: m.sev as [number, number, number, number],
      series: m.n.slice(-CLIENT_SPARK),
      domains: [...m.domains]
        .map(([domain, v]) => ({ domain, ...v }))
        .sort(byCount)
        .slice(0, CLIENT_TOP),
      qtypes: [...m.qtypes]
        .map(([qtype, n]) => ({ qtype, n }))
        .sort(byCount)
        .slice(0, CLIENT_TOP),
      countries: [...m.countries]
        .map(([cc, n]) => ({ cc, n }))
        .sort(byCount)
        .slice(0, CLIENT_TOP),
      recent: m.recent,
    }
  }

  /** Acumulado fusionado de la selección (null sin selección: las vistas usan entonces los datos globales). */
  const selMerged = computed<Merged | null>(() => {
    void accTick.value
    return filter.clients.length ? mergeAccs(accsFor(filter.clients), true) : null
  })
  const viewCatCounts = computed<Record<CategoryId, number>>(() => {
    const m = selMerged.value
    return m
      ? {
          ads: m.cats[0]!,
          tracking: m.cats[1]!,
          malware: m.cats[2]!,
          telemetry: m.cats[3]!,
          other: m.cats[4]!,
        }
      : catCounts
  })
  const viewSevCounts = computed<[number, number, number, number]>(() => {
    const m = selMerged.value
    return m ? [m.sev[0]!, m.sev[1]!, m.sev[2]!, m.sev[3]!] : sevCounts.value
  })
  const viewQps = computed(() => selMerged.value?.n ?? qps.value)
  const viewQpsNow = computed(() => {
    const m = selMerged.value
    if (!m) return qpsNow.value
    const t = m.n.slice(-3)
    return t.reduce((a, b) => a + b, 0) / (t.length || 1)
  })
  const topOf = (
    m: Map<string, { n: number; b: number }>,
    pick: (v: { n: number; b: number }) => number,
  ): TopDomain[] =>
    [...m]
      .map(([domain, v]) => ({ domain, count: pick(v) }))
      .filter((x) => x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
  const viewTopBlocked = computed<TopDomain[]>(() =>
    selMerged.value ? topOf(selMerged.value.domains, (v) => v.b) : topBlocked.value,
  )
  const viewTopAllowed = computed<TopDomain[]>(() =>
    selMerged.value ? topOf(selMerged.value.domains, (v) => v.n - v.b) : topAllowed.value,
  )
  const viewThreat = computed<{ score: number; level: 1 | 2 | 3 | 4 | 5 }>(() => {
    const m = selMerged.value
    if (!m) return threat.value
    const bins: Bin[] = m.n.map((n, i) => ({ n, w: m.w[i]!, b: m.b[i]! }))
    const score = threatScore(bins, isSpike(m.n))
    return { score, level: threatLevel(score) }
  })
  /** Resumen de la vista: Pi-hole global sin selección; con selección, los totales de Pi-hole de esos clientes (o la sesión si no los lista). */
  const viewSummary = computed<ViewStats | null>(() => {
    const m = selMerged.value
    if (!m) {
      const s = summary.value
      return s
        ? {
            total: s.total,
            blocked: s.blocked,
            percentBlocked: s.percentBlocked,
            uniqueDomains: s.uniqueDomains,
            clients: s.activeClients,
            qps: s.qps,
            fromPihole: true,
          }
        : null
    }
    const rows = selectedClients.value
    const known = rows.filter((r) => groupByIp.value.has(r.ip))
    const fromPihole = known.length > 0
    const total = fromPihole ? known.reduce((a, r) => a + r.total, 0) : m.count
    const blocked = fromPihole ? known.reduce((a, r) => a + r.blocked, 0) : m.blocked
    return {
      total,
      blocked,
      percentBlocked: total ? (blocked / total) * 100 : 0,
      uniqueDomains: m.domains.size,
      clients: rows.length || filter.clients.length,
      qps: viewQpsNow.value,
      fromPihole,
    }
  })

  function snapshot(cc: string): CountrySnap {
    const a = countries.get(cc)
    if (!a)
      return {
        cc,
        count: 0,
        blocked: 0,
        blockPct: 0,
        cats: CATS.map(() => 0),
        series: Array(COUNTRY_SERIES).fill(0),
        domains: [],
        recent: [],
      }
    const domains = [...a.domains.entries()]
      .map(([domain, v]) => ({ domain, ...v }))
      .sort((x, y) => y.n - x.n)
      .slice(0, 8)
    return {
      cc,
      count: a.count,
      blocked: a.blocked,
      blockPct: a.count ? Math.round((a.blocked / a.count) * 100) : 0,
      cats: a.cats.slice(),
      series: a.series.slice(),
      domains,
      recent: a.recent.slice(),
    }
  }

  /** Suma el evento al acumulador de SU IP de cliente (acotado a CLIENT_ACC_MAX, descarta el menos reciente). */
  function accumulate(e: FeedEvent, blocked: boolean) {
    const ip = e.query.client
    let a = accs.get(ip)
    if (a) accs.delete(ip)
    else a = newAcc()
    accs.set(ip, a)
    if (accs.size > CLIENT_ACC_MAX) accs.delete(accs.keys().next().value as string)
    a.count++
    a.cur.n++
    a.cur.w += SEV_WEIGHT[e.sev as Sev] ?? 0
    if (blocked) {
      a.blocked++
      a.cur.b++
    }
    a.last = Date.now()
    if (e.query.clientName) a.name = e.query.clientName
    a.cats[CATS.indexOf(e.category)]!++
    a.sev[e.sev - 1]!++
    const dk = e.query.domain
    const d = a.domains.get(dk) ?? { n: 0, b: 0 }
    d.n++
    if (blocked) d.b++
    a.domains.delete(dk)
    a.domains.set(dk, d)
    if (a.domains.size > CLIENT_DOMAINS_MAX)
      a.domains.delete(a.domains.keys().next().value as string)
    addTo(a.qtypes, e.query.qtype, 1)
    if (a.qtypes.size > 40) a.qtypes.delete(a.qtypes.keys().next().value as string)
    if (e.geo?.cc) addTo(a.countries, e.geo.cc, 1)
    a.recent.unshift(e)
    if (a.recent.length > CLIENT_RECENT_MAX) a.recent.pop()
    accDirty = true
  }

  function onEvent(e: FeedEvent) {
    loaded.value = true
    events.value++
    const blocked = e.query.outcome === 'blocked'
    cur.n++
    cur.w += SEV_WEIGHT[e.sev as Sev] ?? 0
    if (blocked) cur.b++
    catCounts[e.category]++
    sevCounts.value[e.sev - 1]!++

    const cc = e.geo?.cc
    if (cc) {
      let a = countries.get(cc)
      if (!a) {
        a = {
          count: 0,
          blocked: 0,
          cats: CATS.map(() => 0),
          domains: new Map(),
          series: Array(COUNTRY_SERIES).fill(0),
          cur: 0,
          recent: [],
        }
        countries.set(cc, a)
      }
      a.count++
      a.cur++
      if (blocked) a.blocked++
      a.cats[CATS.indexOf(e.category)]!++
      const d = a.domains.get(e.query.domain) ?? { n: 0, b: 0 }
      d.n++
      if (blocked) d.b++
      a.domains.set(e.query.domain, d)
      if (a.domains.size > 300) a.domains.delete(a.domains.keys().next().value as string)
      a.recent.unshift(e)
      if (a.recent.length > 30) a.recent.pop()
    }

    accumulate(e, blocked)

    if (!paused.value) {
      liveBuf.unshift(e)
      if (liveBuf.length > LIVE_MAX) liveBuf.length = LIVE_MAX
      dirty = true
      sink?.(e)
    }
  }

  /** Cada segundo: cierra el cubo de consultas/s, recalcula amenaza y avanza las series de país. */
  function tick() {
    const next = qps.value.slice()
    pushWindow(next, cur.n, SERIES_LEN)
    qps.value = next
    pushWindow(bins, cur, SERIES_LEN)
    cur = emptyBin()
    for (const a of countries.values()) {
      pushWindow(a.series, a.cur, COUNTRY_SERIES)
      a.cur = 0
    }
    for (const a of accs.values()) {
      pushWindow(a.n, a.cur.n, SERIES_LEN)
      pushWindow(a.w, a.cur.w, SERIES_LEN)
      pushWindow(a.b, a.cur.b, SERIES_LEN)
      a.cur = emptyBin()
    }
    accTick.value++
    accDirty = false
    spike.value = isSpike(next)
    const score = threatScore(bins, spike.value)
    threat.value = { score, level: threatLevel(score) }
    countryTick.value++
  }

  function flush() {
    if (accDirty) {
      accDirty = false
      accTick.value++
    }
    if (!dirty) return
    dirty = false
    live.value = liveBuf.slice()
  }

  /** Sondeo del resumen, tops y clientes. */
  async function refresh() {
    const b = bridge
    if (!b) return
    try {
      const [s, tb, ta, cl] = await Promise.all([
        b.source.summary(),
        b.source.topBlocked(8),
        b.source.topAllowed(8),
        b.source.clients(CLIENTS_LIMIT),
      ])
      summary.value = s
      topBlocked.value = tb
      topAllowed.value = ta
      clients.value = cl
      loaded.value = true
      failures = 0
      if (conn.value !== 'ok') conn.value = 'ok'
    } catch {
      failures++
      if (failures >= 2 && (conn.value === 'ok' || conn.value === 'connecting'))
        conn.value = 'error'
    }
  }

  function attach(b: Bridge) {
    detach()
    bridge = b
    void b.api
      .getSettings()
      .then((s) => {
        settings.value = s
      })
      .catch(() => {})
    void b.api
      .hasPassword()
      .then((h) => {
        hasPassword.value = h
      })
      .catch(() => {})
    offConn = b.api.onConnectionState((s) => {
      conn.value = s
    })
    stopFeed = b.source.start(onEvent)
    void refresh()
    timers = [setInterval(refresh, POLL_MS), setInterval(tick, 1000), setInterval(flush, 250)]
  }

  function detach() {
    timers.forEach(clearInterval)
    timers = []
    stopFeed?.()
    offConn?.()
    stopFeed = offConn = bridge = undefined
  }

  /** El contenedor del globo registra aquí su `pushEvent`. */
  function setGlobeSink(fn: ((e: FeedEvent) => void) | undefined) {
    sink = fn
  }

  async function testProfile(): Promise<TestResult> {
    if (!bridge) return { state: 'error', version: null, cert: null }
    conn.value = 'connecting'
    let r: TestResult
    try {
      r = await bridge.api.testProfile()
    } catch {
      r = { state: 'error', version: null, cert: null }
    }
    conn.value = r.state
    if (r.state === 'ok') void refresh()
    return r
  }

  function retry() {
    failures = 0
    return testProfile()
  }

  async function saveSettings(patch: Partial<AppSettings>) {
    if (!bridge) return
    settings.value = await bridge.api.setSettings(patch)
  }

  async function refreshHasPassword() {
    if (!bridge) return
    try {
      hasPassword.value = await bridge.api.hasPassword()
    } catch {
      hasPassword.value = false
    }
  }

  /** Contraseña de un perfil (omitido = activo); solo escritura. */
  async function savePassword(pw: string, profileId?: string) {
    if (!bridge) return
    await bridge.api.setPassword(pw, profileId)
    if (profileId === undefined || profileId === settings.value.activeProfileId)
      hasPassword.value = pw.length > 0
  }

  /** Vacía los datos de la sesión: al cambiar de Pi-hole no deben mezclarse con los del anterior. */
  function resetSession() {
    liveBuf = []
    live.value = []
    dirty = false
    events.value = 0
    qps.value = Array(SERIES_LEN).fill(0)
    for (const c of CATS) catCounts[c] = 0
    sevCounts.value = [0, 0, 0, 0]
    spike.value = false
    threat.value = { score: 0, level: 1 }
    cur = emptyBin()
    bins.length = 0
    countries.clear()
    accs.clear()
    accDirty = false
    accTick.value++
    countryTick.value++
    summary.value = null
    topBlocked.value = []
    topAllowed.value = []
    clients.value = []
    filter.clients = []
    filter.category = filter.cc = null
    clientQuery.value = ''
    openedClient.value = null
    selected.value = null
    loaded.value = false
    failures = 0
    conn.value = 'connecting'
    void refresh()
  }

  /** Crea (sin `id`) o actualiza un perfil; devuelve el id del perfil guardado. */
  async function saveProfile(
    input: Parameters<PreloadApi['saveProfile']>[0],
  ): Promise<string | null> {
    if (!bridge) return null
    const before = settings.value
    const prev = before.profiles.find((p) => p.id === before.activeProfileId)
    const after = await bridge.api.saveProfile(input)
    settings.value = after
    const known = new Set(before.profiles.map((p) => p.id))
    const id = input.id ?? after.profiles.find((p) => !known.has(p.id))?.id ?? null
    // Si se edita el perfil activo y cambia a dónde conecta, lo mostrado deja de ser válido.
    const now = after.profiles.find((p) => p.id === after.activeProfileId)
    if (
      id === after.activeProfileId &&
      prev &&
      now &&
      (prev.url !== now.url || prev.apiVersion !== now.apiVersion)
    )
      resetSession()
    return id
  }

  async function selectProfile(id: string) {
    if (!bridge || id === settings.value.activeProfileId) return
    settings.value = await bridge.api.selectProfile(id)
    resetSession()
    await refreshHasPassword()
  }

  async function removeProfile(id: string) {
    if (!bridge) return
    const wasActive = id === settings.value.activeProfileId
    settings.value = await bridge.api.removeProfile(id)
    if (wasActive) {
      resetSession()
      await refreshHasPassword()
    }
  }

  /** El usuario confía en el certificado mostrado: main solo lo acepta si es el que presenta el servidor ahora. */
  async function trustCert(profileId: string, fingerprint: string) {
    if (!bridge) return
    settings.value = await bridge.api.trustCert(profileId, fingerprint)
  }

  const discover = (): Promise<DiscoveredPihole[]> =>
    bridge ? bridge.api.discover() : Promise.resolve([])
  const cancelDiscover = (): Promise<void> =>
    bridge ? bridge.api.cancelDiscover() : Promise.resolve()

  // acciones de selección
  /** Selección de clientes: un dispositivo con varias IPs (misma MAC) se añade/quita entero. */
  function toggleClient(ip: string, additive = false) {
    const ips = groupByIp.value.get(ip)?.stat.ips ?? [ip]
    const cur = filter.clients
    if (additive) {
      filter.clients = ips.some((i) => cur.includes(i))
        ? cur.filter((i) => !ips.includes(i))
        : [...cur, ...ips.filter((i) => !cur.includes(i))]
    } else {
      filter.clients =
        cur.length === ips.length && ips.every((i) => cur.includes(i)) ? [] : ips.slice()
    }
  }
  const setClients = (ips: string[]) => {
    filter.clients = [...new Set(ips)]
  }
  const clearClients = () => {
    filter.clients = []
  }
  const isClientSelected = (ip: string) => selSet.value.has(ip)
  const openClient = (ip: string | null) => {
    openedClient.value = ip
  }
  const toggleCategory = (c: CategoryId) => {
    filter.category = filter.category === c ? null : c
  }
  function pickCountry(cc: string | null) {
    filter.cc = cc === filter.cc ? null : cc
    if (selected.value && selected.value.geo?.cc !== filter.cc) selected.value = null
  }
  /** Un evento del LIVE abre su detalle y, si tiene país, también el del país. */
  function openEvent(e: FeedEvent) {
    selected.value = e
    filter.cc = e.geo?.cc ?? null
  }
  function closeDrawer() {
    selected.value = null
    filter.cc = null
  }
  function clearFilters() {
    filter.clients = []
    filter.category = null
    closeDrawer()
  }

  return {
    conn,
    loaded,
    settings,
    hasPassword,
    settingsOpen,
    paused,
    speed,
    rotate,
    summary,
    topBlocked,
    topAllowed,
    clients,
    live,
    events,
    qps,
    catCounts,
    sevCounts,
    spike,
    threat,
    filter,
    selected,
    isError,
    geoEnabled,
    activeProfile,
    hasFilter,
    phase,
    filteredLive,
    qpsNow,
    country,
    attach,
    detach,
    setGlobeSink,
    testProfile,
    retry,
    refresh,
    saveSettings,
    savePassword,
    saveProfile,
    selectProfile,
    removeProfile,
    trustCert,
    discover,
    cancelDiscover,
    toggleClient,
    setClients,
    clearClients,
    isClientSelected,
    toggleCategory,
    pickCountry,
    openEvent,
    closeDrawer,
    clearFilters,
    needsSetup,
    clientQuery,
    clientSort,
    clientSortDir,
    clientRows,
    clientsTotal,
    selectedClients,
    clientDetail,
    openClient,
    openedClient,
    viewSummary,
    viewCatCounts,
    viewSevCounts,
    viewQps,
    viewQpsNow,
    viewTopBlocked,
    viewTopAllowed,
    viewThreat,
    // solo para pruebas
    _tick: tick,
    _flush: flush,
  }
})
