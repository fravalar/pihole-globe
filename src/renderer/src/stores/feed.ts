import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { DEFAULT_SETTINGS } from '../../../shared/types'
import type { AppSettings, CategoryId, ClientStat, ConnectionState, DiscoveredPihole, FeedEvent, FeedSource, PiholeProfile, PreloadApi, Sev, Summary, TestResult, TopDomain } from '../../../shared/types'
import { emptyBin, isSpike, pushWindow, SEV_WEIGHT, threatLevel, threatScore, type Bin } from './stats'

/** Lo que la interfaz necesita del exterior (ver feed/index.ts). */
export interface Bridge { api: PreloadApi; source: FeedSource }

export const LIVE_MAX = 200
export const SERIES_LEN = 60
const COUNTRY_SERIES = 30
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

export type Phase = 'loading' | 'error' | 'empty' | 'ready'

export const useFeedStore = defineStore('feed', () => {
  // conexión y ajustes
  const conn = ref<ConnectionState>('connecting')
  const loaded = ref(false)
  const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS, home: { ...DEFAULT_SETTINGS.home }, profiles: DEFAULT_SETTINGS.profiles.map((p) => ({ ...p })) })
  /** ¿el perfil activo tiene contraseña guardada? */
  const hasPassword = ref(false)
  const settingsOpen = ref(false)

  // control
  const paused = ref(false)
  const speed = ref(1)
  // giro automático del globo: se recuerda entre arranques
  const ROTATE_KEY = 'pihole-globe.rotate'
  const rotate = ref((() => { try { return localStorage.getItem(ROTATE_KEY) !== '0' } catch { return true } })())
  watch(rotate, (v) => { try { localStorage.setItem(ROTATE_KEY, v ? '1' : '0') } catch { /* sin almacenamiento: no se recuerda */ } })

  // datos de la fuente (sondeo)
  const summary = shallowRef<Summary | null>(null)
  const topBlocked = shallowRef<TopDomain[]>([])
  const topAllowed = shallowRef<TopDomain[]>([])
  const clients = shallowRef<ClientStat[]>([])

  // datos locales (eventos de esta sesión)
  const live = shallowRef<FeedEvent[]>([])
  const events = ref(0)
  const qps = ref<number[]>(Array(SERIES_LEN).fill(0))
  const catCounts = reactive<Record<CategoryId, number>>({ ads: 0, tracking: 0, malware: 0, telemetry: 0, other: 0 })
  const sevCounts = ref<[number, number, number, number]>([0, 0, 0, 0])
  const spike = ref(false)
  const threat = ref({ score: 0, level: 1 as 1 | 2 | 3 | 4 | 5 })
  const countryTick = ref(0)

  // selección y filtros (el globo los recibe)
  const filter = reactive<{ client: string | null; category: CategoryId | null; cc: string | null }>({ client: null, category: null, cc: null })
  const selected = shallowRef<FeedEvent | null>(null)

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

  // derivados
  const isError = computed(() => ERRORS.includes(conn.value))
  const geoEnabled = computed(() => settings.value.geoEnabled)
  /** perfil con el que se conecta ahora */
  const activeProfile = computed<PiholeProfile>(() => settings.value.profiles.find((p) => p.id === settings.value.activeProfileId) ?? settings.value.profiles[0]!)
  const hasFilter = computed(() => !!(filter.client || filter.category || filter.cc))
  const phase = computed<Phase>(() => {
    if (!loaded.value) return isError.value ? 'error' : 'loading'
    if ((summary.value?.total ?? 0) === 0 && events.value === 0) return 'empty'
    return 'ready'
  })
  const filteredLive = computed(() => {
    if (!hasFilter.value) return live.value
    return live.value.filter((e) => (!filter.client || e.query.client === filter.client) && (!filter.category || e.category === filter.category) && (!filter.cc || e.geo?.cc === filter.cc))
  })
  const qpsNow = computed(() => {
    const t = qps.value.slice(-3)
    return t.reduce((a, b) => a + b, 0) / (t.length || 1)
  })
  const country = computed<CountrySnap | null>(() => {
    void countryTick.value
    return filter.cc ? snapshot(filter.cc) : null
  })

  function snapshot(cc: string): CountrySnap {
    const a = countries.get(cc)
    if (!a) return { cc, count: 0, blocked: 0, blockPct: 0, cats: CATS.map(() => 0), series: Array(COUNTRY_SERIES).fill(0), domains: [], recent: [] }
    const domains = [...a.domains.entries()].map(([domain, v]) => ({ domain, ...v })).sort((x, y) => y.n - x.n).slice(0, 8)
    return { cc, count: a.count, blocked: a.blocked, blockPct: a.count ? Math.round((a.blocked / a.count) * 100) : 0, cats: a.cats.slice(), series: a.series.slice(), domains, recent: a.recent.slice() }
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
        a = { count: 0, blocked: 0, cats: CATS.map(() => 0), domains: new Map(), series: Array(COUNTRY_SERIES).fill(0), cur: 0, recent: [] }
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
    spike.value = isSpike(next)
    const score = threatScore(bins, spike.value)
    threat.value = { score, level: threatLevel(score) }
    countryTick.value++
  }

  function flush() {
    if (!dirty) return
    dirty = false
    live.value = liveBuf.slice()
  }

  /** Sondeo del resumen, tops y clientes. */
  async function refresh() {
    const b = bridge
    if (!b) return
    try {
      const [s, tb, ta, cl] = await Promise.all([b.source.summary(), b.source.topBlocked(8), b.source.topAllowed(8), b.source.clients(8)])
      summary.value = s
      topBlocked.value = tb
      topAllowed.value = ta
      clients.value = cl
      loaded.value = true
      failures = 0
      if (conn.value !== 'ok') conn.value = 'ok'
    } catch {
      failures++
      if (failures >= 2 && (conn.value === 'ok' || conn.value === 'connecting')) conn.value = 'error'
    }
  }

  function attach(b: Bridge) {
    detach()
    bridge = b
    void b.api.getSettings().then((s) => { settings.value = s }).catch(() => {})
    void b.api.hasPassword().then((h) => { hasPassword.value = h }).catch(() => {})
    offConn = b.api.onConnectionState((s) => { conn.value = s })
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
  function setGlobeSink(fn: ((e: FeedEvent) => void) | undefined) { sink = fn }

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
    try { hasPassword.value = await bridge.api.hasPassword() } catch { hasPassword.value = false }
  }

  /** Contraseña de un perfil (omitido = activo); solo escritura. */
  async function savePassword(pw: string, profileId?: string) {
    if (!bridge) return
    await bridge.api.setPassword(pw, profileId)
    if (profileId === undefined || profileId === settings.value.activeProfileId) hasPassword.value = pw.length > 0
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
    countryTick.value++
    summary.value = null
    topBlocked.value = []
    topAllowed.value = []
    clients.value = []
    filter.client = filter.category = filter.cc = null
    selected.value = null
    loaded.value = false
    failures = 0
    conn.value = 'connecting'
    void refresh()
  }

  /** Crea (sin `id`) o actualiza un perfil; devuelve el id del perfil guardado. */
  async function saveProfile(input: Parameters<PreloadApi['saveProfile']>[0]): Promise<string | null> {
    if (!bridge) return null
    const before = settings.value
    const prev = before.profiles.find((p) => p.id === before.activeProfileId)
    const after = await bridge.api.saveProfile(input)
    settings.value = after
    const known = new Set(before.profiles.map((p) => p.id))
    const id = input.id ?? after.profiles.find((p) => !known.has(p.id))?.id ?? null
    // Si se edita el perfil activo y cambia a dónde conecta, lo mostrado deja de ser válido.
    const now = after.profiles.find((p) => p.id === after.activeProfileId)
    if (id === after.activeProfileId && prev && now && (prev.url !== now.url || prev.apiVersion !== now.apiVersion)) resetSession()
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

  const discover = (): Promise<DiscoveredPihole[]> => (bridge ? bridge.api.discover() : Promise.resolve([]))
  const cancelDiscover = (): Promise<void> => (bridge ? bridge.api.cancelDiscover() : Promise.resolve())

  // acciones de selección
  const toggleClient = (ip: string) => { filter.client = filter.client === ip ? null : ip }
  const toggleCategory = (c: CategoryId) => { filter.category = filter.category === c ? null : c }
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
    filter.client = null
    filter.category = null
    closeDrawer()
  }

  return {
    conn, loaded, settings, hasPassword, settingsOpen, paused, speed, rotate,
    summary, topBlocked, topAllowed, clients, live, events, qps, catCounts, sevCounts, spike, threat,
    filter, selected, isError, geoEnabled, activeProfile, hasFilter, phase, filteredLive, qpsNow, country,
    attach, detach, setGlobeSink, testProfile, retry, refresh, saveSettings, savePassword,
    saveProfile, selectProfile, removeProfile, trustCert, discover, cancelDiscover,
    toggleClient, toggleCategory, pickCountry, openEvent, closeDrawer, clearFilters,
    // solo para pruebas
    _tick: tick, _flush: flush,
  }
})
