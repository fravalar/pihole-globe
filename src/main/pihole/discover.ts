import { lookup } from 'node:dns/promises'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { DiscoveredPihole, PiholeApiVersion } from '@shared/types'
import { PiholeError } from './client'

/**
 * Descubrimiento de Pi-hole en la red local. SOLO se ejecuta cuando el usuario lo pide.
 *
 * Qué hace:
 *  1. Candidatos: nombres conocidos (`pi.hole`, `pihole.local`...) que resuelvan a una IP privada y la /24
 *     de cada interfaz IPv4 privada de esta máquina (nunca rangos públicos ni redes mayores que /24).
 *  2. Para cada host×puerto: comprobación TCP rápida; solo los puertos abiertos pasan a `detect`.
 *  3. `detect` (inyectado; lo implementa detect.ts) decide si es un Pi-hole y de qué versión.
 *
 * Garantías: solo se conecta a IPv4 privadas (`isPrivateIPv4`), no envía credenciales ni hace POST,
 * y `detect` NO debe seguir redirecciones (responsabilidad de quien lo implementa).
 *
 * Certificados no fiables (decisión): un candidato https cuyo `detect` falla con `cert-untrusted` se devuelve
 * con `tls: 'untrusted'`. La versión se obtiene con `detectInsecure` (si se inyecta; la integración debe
 * implementarlo con la huella no fiable permitida) y, si ese también falla, el candidato se descarta (no es
 * un Pi-hole). Sin `detectInsecure` se asume 'v6' (suposición documentada): en ese caso cualquier servicio
 * https autofirmado (p. ej. un router) aparecería como falso positivo, así que la integración debería pasarlo.
 *
 * Cancelación y tiempo total: tanto `signal` como `totalTimeoutMs` cortan el barrido y devuelven lo
 * encontrado hasta ese momento (no lanzan).
 */

export type DetectFn = (
  url: string,
  o: { timeoutMs: number; signal?: AbortSignal },
) => Promise<PiholeApiVersion>

/** Subconjunto de `os.NetworkInterfaceInfo` que usamos (family puede ser 'IPv4' o 4 según versión de Node). */
export interface InterfaceInfoLike {
  address: string
  family: string | number
  internal: boolean
  netmask?: string
}
export type InterfacesFn = () => Record<string, ReadonlyArray<InterfaceInfoLike> | undefined>

export type ProbeFn = (
  host: string,
  port: number,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<boolean>

export interface DiscoverOptions {
  detect: DetectFn
  /** versión de un https con certificado no fiable; ver nota «Certificados no fiables» */
  detectInsecure?: (
    url: string,
    o: { timeoutMs: number; signal?: AbortSignal },
  ) => Promise<PiholeApiVersion>
  signal?: AbortSignal
  interfaces?: InterfacesFn
  /** nombre -> IPv4 (null si no resuelve); por defecto `dns.lookup` */
  resolveHost?: (host: string) => Promise<string | null>
  /** comprobación TCP; por defecto `net.connect` */
  probe?: ProbeFn
  /** nombres conocidos a probar; por defecto `KNOWN_HOSTS` */
  hosts?: string[]
  concurrency?: number
  probeTimeoutMs?: number
  /** tiempo máximo de cada `detect` (def. 3000) */
  detectTimeoutMs?: number
  totalTimeoutMs?: number
  ports?: number[]
  onProgress?: (done: number, total: number) => void
  /** SOLO PARA TESTS: acepta también 127.0.0.0/8 como destino válido. Nunca lo uses en producción. */
  allowLoopback?: boolean
}

export const KNOWN_HOSTS = [
  'pi.hole',
  'pihole.local',
  'raspberrypi.local',
  'umbrel.local',
  'pihole',
]
export const DEFAULT_PORTS = [80, 443, 8080, 8082]
export const MAX_RESULTS = 20

// ---------------------------------------------------------------- IPs

function parseIPv4(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return null
  const o = m.slice(1).map(Number)
  return o.every((n) => n <= 255) ? o : null
}

function ipToInt(o: number[]): number {
  return ((o[0]! << 24) | (o[1]! << 16) | (o[2]! << 8) | o[3]!) >>> 0
}

function intToIp(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
}

/** IPv4 privada RFC 1918 (10/8, 172.16/12, 192.168/16). Link-local 169.254/16 y loopback quedan fuera. */
export function isPrivateIPv4(ip: string): boolean {
  const o = parseIPv4(ip)
  if (!o) return false
  const [a, b] = o as [number, number]
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

function allowed(ip: string, allowLoopback: boolean): boolean {
  if (isPrivateIPv4(ip)) return true
  const o = parseIPv4(ip)
  return allowLoopback && o !== null && o[0] === 127
}

function isIPv4Info(i: InterfaceInfoLike): boolean {
  return i.family === 'IPv4' || i.family === 4
}

/** Longitud de prefijo de una máscara 255.255.255.0 -> 24 (null si no es válida/contigua). */
function maskPrefix(mask: string | undefined): number | null {
  const o = mask ? parseIPv4(mask) : null
  if (!o) return null
  const n = ipToInt(o)
  const inv = ~n >>> 0
  return (inv & (inv + 1)) === 0 ? 32 - Math.log2(inv + 1) : null
}

/**
 * IPs a barrer: la /24 (o la subred real si es más pequeña) de cada interfaz IPv4 privada no interna,
 * sin red ni broadcast y sin las direcciones propias. Sin duplicados, orden numérico.
 */
export function sweepHosts(interfaces: InterfacesFn, allowLoopback = false): string[] {
  const all = Object.values(interfaces())
    .flatMap((l) => l ?? [])
    .filter(isIPv4Info)
  const own = new Set(all.map((i) => i.address))
  const out = new Set<number>()
  for (const i of all) {
    if (i.internal && !allowLoopback) continue
    if (!allowed(i.address, allowLoopback)) continue
    const ip = ipToInt(parseIPv4(i.address)!)
    // nunca más grande que /24: el barrido no sale de la subred local ni cubre redes enteras
    const prefix = Math.max(24, maskPrefix(i.netmask) ?? 24)
    const mask = prefix === 32 ? 0xffffffff : ~((1 << (32 - prefix)) - 1) >>> 0
    const net = (ip & mask) >>> 0
    const bcast = (net | ~mask) >>> 0
    for (let n = net + 1; n < bcast; n++) {
      const s = intToIp(n)
      if (!own.has(s)) out.add(n)
    }
  }
  return [...out].sort((a, b) => a - b).map(intToIp)
}

// ---------------------------------------------------------------- red

/** `true` si el puerto TCP acepta conexión antes del timeout. Nunca lanza. */
export const tcpOpen: ProbeFn = (host, port, timeoutMs, signal) =>
  new Promise<boolean>((resolve) => {
    if (signal?.aborted) return resolve(false)
    const sock = connect({ host, port })
    let done = false
    const end = (ok: boolean): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      sock.destroy()
      resolve(ok)
    }
    const onAbort = (): void => end(false)
    const timer = setTimeout(() => end(false), timeoutMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    sock.once('connect', () => end(true))
    sock.once('error', () => end(false))
  })

const defaultResolve = async (host: string): Promise<string | null> => {
  try {
    return (await lookup(host, { family: 4 })).address
  } catch {
    return null
  }
}

/** Resuelve cuando `p` termina o, si antes se aborta `signal`, con `undefined`. */
function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  if (signal.aborted) return Promise.resolve(undefined)
  return new Promise<T | undefined>((resolve, reject) => {
    const onAbort = (): void => resolve(undefined)
    signal.addEventListener('abort', onAbort, { once: true })
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort)
        resolve(v)
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(e)
      },
    )
  })
}

// ---------------------------------------------------------------- descubrimiento

interface Task {
  ip: string
  port: number
}

const urlOf = (t: Task): string =>
  t.port === 443 ? `https://${t.ip}` : t.port === 80 ? `http://${t.ip}` : `http://${t.ip}:${t.port}`

export async function discoverPiholes(opts: DiscoverOptions): Promise<DiscoveredPihole[]> {
  const concurrency = Math.max(1, Math.floor(opts.concurrency ?? 64))
  const probeTimeoutMs = opts.probeTimeoutMs ?? 800
  const detectTimeoutMs = opts.detectTimeoutMs ?? 3000
  const totalTimeoutMs = opts.totalTimeoutMs ?? 15_000
  const ports = [...new Set(opts.ports ?? DEFAULT_PORTS)]
  const allowLoopback = opts.allowLoopback === true
  const probe = opts.probe ?? tcpOpen
  const resolveHost = opts.resolveHost ?? defaultResolve

  // señal interna: cancelación del llamante o tiempo total agotado
  const ctl = new AbortController()
  const abort = (): void => ctl.abort()
  if (opts.signal?.aborted) return []
  opts.signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, totalTimeoutMs)
  const signal = ctl.signal

  try {
    // 1) candidatos: nombres conocidos (si resuelven a IP privada) + barrido de la /24 local
    const resolved = await Promise.all(
      (opts.hosts ?? KNOWN_HOSTS).map(async (h) => {
        const ip = await raceAbort(
          resolveHost(h).catch(() => null),
          signal,
        )
        return ip && allowed(ip, allowLoopback) ? ip : null
      }),
    )
    const ips = new Set<string>(resolved.filter((x): x is string => x !== null))
    for (const ip of sweepHosts(opts.interfaces ?? networkInterfaces, allowLoopback)) ips.add(ip)

    const tasks: Task[] = []
    for (const ip of ips) for (const port of ports) tasks.push({ ip, port })
    const total = tasks.length
    let done = 0
    opts.onProgress?.(0, total)

    // 2) sondeo con concurrencia limitada
    const found: Array<DiscoveredPihole & { ip: string; port: number }> = []
    let next = 0

    const check = async (t: Task): Promise<void> => {
      // defensa en profundidad: nunca conectar a una IP que no sea privada
      if (!allowed(t.ip, allowLoopback)) return
      if (!(await probe(t.ip, t.port, probeTimeoutMs, signal))) return
      if (signal.aborted) return
      const url = urlOf(t)
      const o = { timeoutMs: detectTimeoutMs, signal }
      try {
        const version = await raceAbort(opts.detect(url, o), signal)
        if (version)
          found.push({ url, version, tls: t.port === 443 ? 'ok' : null, ip: t.ip, port: t.port })
      } catch (e) {
        if (t.port !== 443 || !(e instanceof PiholeError) || e.kind !== 'cert-untrusted') return
        try {
          const version = opts.detectInsecure
            ? await raceAbort(opts.detectInsecure(url, o), signal)
            : 'v6'
          if (version) found.push({ url, version, tls: 'untrusted', ip: t.ip, port: t.port })
        } catch {
          // no es un Pi-hole ni siquiera aceptando el certificado: se descarta
        }
      }
    }

    const worker = async (): Promise<void> => {
      while (!signal.aborted && next < tasks.length) {
        const t = tasks[next++]!
        try {
          await check(t)
        } catch {
          // un candidato roto no debe tumbar el barrido
        }
        done++
        if (!signal.aborted) opts.onProgress?.(done, total)
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker))

    // 3) dedupe por URL, orden por IP numérica (https antes que http, luego puerto) y límite
    const byUrl = new Map(found.map((f) => [f.url, f]))
    return [...byUrl.values()]
      .sort(
        (a, b) =>
          ipToInt(parseIPv4(a.ip)!) - ipToInt(parseIPv4(b.ip)!) ||
          Number(b.url.startsWith('https')) - Number(a.url.startsWith('https')) ||
          a.port - b.port,
      )
      .slice(0, MAX_RESULTS)
      .map(({ url, version, tls }) => ({ url, version, tls }))
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', abort)
  }
}
