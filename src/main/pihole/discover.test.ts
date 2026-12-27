import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { PiholeApiVersion } from '@shared/types'
import { PiholeError } from './client'
import {
  discoverPiholes,
  isPrivateIPv4,
  sweepHosts,
  type DiscoverOptions,
  type InterfacesFn,
} from './discover'

const iface = (address: string, internal = false, netmask = '255.255.255.0') => ({
  address,
  family: 'IPv4',
  internal,
  netmask,
})

const lan: InterfacesFn = () => ({
  Ethernet: [iface('192.168.1.10')],
  Loopback: [iface('127.0.0.1', true, '255.0.0.0')],
  Publica: [iface('8.8.8.8')],
})

/** Opciones base: sin DNS real ni nombres conocidos. */
const base = (o: Partial<DiscoverOptions>): DiscoverOptions => ({
  detect: async () => 'v6',
  interfaces: () => ({}),
  resolveHost: async () => null,
  ...o,
})

describe('isPrivateIPv4', () => {
  it('acepta rangos RFC 1918', () => {
    for (const ip of [
      '10.0.0.1',
      '10.255.255.254',
      '172.16.0.1',
      '172.31.255.1',
      '192.168.0.1',
      '192.168.255.255',
    ])
      expect(isPrivateIPv4(ip), ip).toBe(true)
  })
  it('rechaza públicas, link-local, loopback y basura', () => {
    for (const ip of [
      '8.8.8.8',
      '172.15.0.1',
      '172.32.0.1',
      '192.169.0.1',
      '169.254.1.1',
      '127.0.0.1',
      '0.0.0.0',
      '256.1.1.1',
      '1.2.3',
      '1.2.3.4.5',
      '',
      'pihole.local',
      '::1',
      '192.168.1.1/24',
      '010.0.0.1x',
    ])
      expect(isPrivateIPv4(ip), ip).toBe(false)
  })
})

describe('sweepHosts', () => {
  it('barre la /24 de la interfaz privada sin la IP propia y sin red/broadcast', () => {
    const ips = sweepHosts(lan)
    expect(ips).toHaveLength(253)
    expect(ips[0]).toBe('192.168.1.1')
    expect(ips.at(-1)).toBe('192.168.1.254')
    expect(ips).not.toContain('192.168.1.10')
    expect(ips.every((i) => i.startsWith('192.168.1.'))).toBe(true)
  })
  it('ignora públicas, internas y link-local', () => {
    expect(
      sweepHosts(() => ({
        a: [iface('8.8.8.8')],
        b: [iface('10.0.0.5', true)],
        c: [iface('169.254.3.4')],
      })),
    ).toEqual([])
  })
  it('no barre una /16 entera ni sale de una subred menor que /24', () => {
    expect(sweepHosts(() => ({ a: [iface('10.1.2.3', false, '255.255.0.0')] }))).toHaveLength(253)
    expect(sweepHosts(() => ({ a: [iface('192.168.1.5', false, '255.255.255.248')] }))).toEqual([
      '192.168.1.1',
      '192.168.1.2',
      '192.168.1.3',
      '192.168.1.4',
      '192.168.1.6',
    ])
  })
  it('varias interfaces: sin duplicados y en orden numérico', () => {
    const ips = sweepHosts(() => ({
      a: [iface('192.168.1.10')],
      b: [iface('10.0.0.2')],
      c: [iface('192.168.1.99')],
    }))
    expect(ips[0]).toBe('10.0.0.1')
    expect(new Set(ips).size).toBe(ips.length)
    expect(ips).not.toContain('192.168.1.99')
  })
  it('acepta family numérico (Node 18.0-18.3)', () => {
    const f = { address: '192.168.5.2', family: 4, internal: false, netmask: '255.255.255.0' }
    expect(sweepHosts(() => ({ a: [f] }))).toHaveLength(253)
  })
})

describe('discoverPiholes (candidatos y sondeo falsos)', () => {
  it('solo detecta en puertos abiertos y nunca sondea fuera de la LAN', async () => {
    const probed: string[] = []
    const detected: string[] = []
    const res = await discoverPiholes(
      base({
        interfaces: lan,
        probe: async (h, p) => {
          probed.push(`${h}:${p}`)
          return h === '192.168.1.20' && (p === 80 || p === 8082)
        },
        detect: async (url) => {
          detected.push(url)
          return 'v6'
        },
      }),
    )
    expect(probed).toHaveLength(253 * 4)
    expect(probed.every((p) => p.startsWith('192.168.1.'))).toBe(true)
    expect(detected.sort()).toEqual(['http://192.168.1.20', 'http://192.168.1.20:8082'])
    expect(res.map((r) => r.url)).toEqual(['http://192.168.1.20', 'http://192.168.1.20:8082'])
    expect(res.every((r) => r.tls === null)).toBe(true)
  })

  it('nombres conocidos: usa los que resuelven a IP privada y descarta públicas', async () => {
    const seen: string[] = []
    await discoverPiholes(
      base({
        resolveHost: async (h) =>
          (
            {
              'pi.hole': '192.168.7.2',
              'pihole.local': '8.8.8.8',
              pihole: '169.254.1.1',
            } as Record<string, string>
          )[h] ?? null,
        probe: async (h) => {
          seen.push(h)
          return false
        },
        ports: [80],
      }),
    )
    expect([...new Set(seen)]).toEqual(['192.168.7.2'])
  })

  it('https: ok, untrusted (con y sin detectInsecure) y descarte', async () => {
    const mk = (detectInsecure?: DiscoverOptions['detectInsecure']) =>
      discoverPiholes(
        base({
          interfaces: () => ({ a: [iface('192.168.1.1')] }),
          ports: [443],
          probe: async (h) => ['192.168.1.2', '192.168.1.3', '192.168.1.4'].includes(h),
          detect: async (url) => {
            if (url.endsWith('.2')) return 'v5'
            if (url.includes('.3') || url.includes('.4'))
              throw new PiholeError('cert-untrusted', 'x')
            throw new PiholeError('unreachable', 'x')
          },
          detectInsecure,
        }),
      )
    expect(await mk()).toEqual([
      { url: 'https://192.168.1.2', version: 'v5', tls: 'ok' },
      { url: 'https://192.168.1.3', version: 'v6', tls: 'untrusted' },
      { url: 'https://192.168.1.4', version: 'v6', tls: 'untrusted' },
    ])
    const withInsecure = await mk(async (url) => {
      if (url.endsWith('.4')) throw new PiholeError('error', 'no es Pi-hole')
      return 'v5'
    })
    expect(withInsecure).toEqual([
      { url: 'https://192.168.1.2', version: 'v5', tls: 'ok' },
      { url: 'https://192.168.1.3', version: 'v5', tls: 'untrusted' },
    ])
  })

  it('un detect que lanza no tumba el barrido', async () => {
    const res = await discoverPiholes(
      base({
        interfaces: () => ({ a: [iface('192.168.1.1')] }),
        ports: [80],
        probe: async (h) => h === '192.168.1.2' || h === '192.168.1.3',
        detect: async (url) => {
          if (url.endsWith('.2')) throw new Error('boom')
          return 'v6'
        },
      }),
    )
    expect(res.map((r) => r.url)).toEqual(['http://192.168.1.3'])
  })

  it('ordena por IP numérica, https primero en el mismo host, dedupe y límite de 20', async () => {
    const res = await discoverPiholes(
      base({
        interfaces: () => ({ a: [iface('192.168.1.1')] }),
        // 192.168.1.9 antes que .10 (orden numérico, no alfabético)
        resolveHost: async (h) =>
          h === 'pi.hole' ? '192.168.1.9' : h === 'pihole' ? '192.168.1.9' : null,
        probe: async () => true,
        ports: [8080, 80, 443],
      }),
    )
    expect(res).toHaveLength(20)
    expect(res.slice(0, 3).map((r) => r.url)).toEqual([
      'https://192.168.1.2',
      'http://192.168.1.2',
      'http://192.168.1.2:8080',
    ])
    const urls = res.map((r) => r.url)
    expect(new Set(urls).size).toBe(urls.length)

    const only = await discoverPiholes(
      base({
        interfaces: () => ({ a: [iface('192.168.1.1')] }),
        resolveHost: async (h) =>
          h === 'pi.hole' || h === 'pihole'
            ? '192.168.1.9'
            : h === 'umbrel.local'
              ? '192.168.1.10'
              : null,
        probe: async (h) => ['192.168.1.9', '192.168.1.10'].includes(h),
        ports: [80, 443],
      }),
    )
    expect(only.map((r) => r.url)).toEqual([
      'https://192.168.1.9',
      'http://192.168.1.9',
      'https://192.168.1.10',
      'http://192.168.1.10',
    ])
  })

  it('informa del progreso', async () => {
    const calls: Array<[number, number]> = []
    await discoverPiholes(
      base({
        interfaces: () => ({ a: [iface('192.168.1.1', false, '255.255.255.252')] }),
        ports: [80, 8080],
        probe: async () => false,
        onProgress: (d, t) => calls.push([d, t]),
      }),
    )
    // /30: un único host (.2) × 2 puertos
    expect(calls).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ])
  })
})

describe('discoverPiholes (concurrencia, cancelación y tiempo)', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  it('nunca supera la concurrencia indicada', async () => {
    let cur = 0
    let max = 0
    const enter = () => {
      cur++
      max = Math.max(max, cur)
    }
    await discoverPiholes(
      base({
        interfaces: () => ({ a: [iface('192.168.1.1')] }),
        concurrency: 7,
        ports: [80],
        probe: async () => {
          enter()
          await sleep(2)
          return true
        },
        detect: async () => {
          await sleep(2)
          cur--
          return 'v6'
        },
      }),
    )
    expect(max).toBe(7)
    expect(cur).toBe(0)
  })

  it('con concurrencia por defecto no pasa de 64', async () => {
    let cur = 0
    let max = 0
    await discoverPiholes(
      base({
        interfaces: () => ({ a: [iface('192.168.1.1')] }),
        probe: async () => {
          cur++
          max = Math.max(max, cur)
          await sleep(1)
          cur--
          return false
        },
      }),
    )
    expect(max).toBeLessThanOrEqual(64)
    expect(max).toBeGreaterThan(1)
  })

  it('aborta rápido con AbortSignal y devuelve lo encontrado', async () => {
    const ctl = new AbortController()
    let started = 0
    const t0 = Date.now()
    const p = discoverPiholes(
      base({
        interfaces: () => ({ a: [iface('192.168.1.1')] }),
        concurrency: 4,
        signal: ctl.signal,
        probe: (_h, _p, _t, signal) =>
          new Promise<boolean>((resolve) => {
            started++
            signal?.addEventListener('abort', () => resolve(false), { once: true })
          }),
      }),
    )
    await sleep(20)
    ctl.abort()
    expect(await p).toEqual([])
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(started).toBe(4) // no se lanzan más sondeos tras abortar
  })

  it('señal ya abortada: no sondea nada', async () => {
    const ctl = new AbortController()
    ctl.abort()
    let calls = 0
    const res = await discoverPiholes(
      base({
        interfaces: lan,
        signal: ctl.signal,
        probe: async () => {
          calls++
          return true
        },
      }),
    )
    expect(res).toEqual([])
    expect(calls).toBe(0)
  })

  it('aborta aunque detect ignore la señal', async () => {
    const ctl = new AbortController()
    const p = discoverPiholes(
      base({
        interfaces: () => ({ a: [iface('192.168.1.1', false, '255.255.255.252')] }),
        ports: [80],
        signal: ctl.signal,
        probe: async () => true,
        detect: () => new Promise<PiholeApiVersion>(() => {}), // nunca termina
      }),
    )
    await sleep(10)
    ctl.abort()
    expect(await p).toEqual([])
  })

  it('respeta el tiempo total y devuelve resultados parciales', async () => {
    const t0 = Date.now()
    const res = await discoverPiholes(
      base({
        interfaces: () => ({ a: [iface('192.168.1.1')] }),
        totalTimeoutMs: 60,
        concurrency: 2,
        ports: [80],
        probe: async (h, _p, _t, signal) => {
          if (h === '192.168.1.2') return true
          await new Promise<void>((r) => {
            signal?.addEventListener('abort', () => r(), { once: true })
          })
          return false
        },
      }),
    )
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(res.map((r) => r.url)).toEqual(['http://192.168.1.2'])
  })
})

describe('discoverPiholes (extremo a extremo con servidor local)', () => {
  let server: Server | undefined
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())))

  const start = async (): Promise<number> => {
    let posts = 0
    server = createServer((req, res) => {
      if (req.method !== 'GET') posts++
      res.setHeader('content-type', 'application/json')
      res.end(req.url === '/api/info/version' ? '{"version":{}}' : '{}')
    })
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
    ;(server as Server & { posts: () => number }).posts = () => posts
    return (server.address() as AddressInfo).port
  }

  /** detect mínimo: GET y comprobación de cuerpo; sin seguir redirecciones. */
  const detect: DiscoverOptions['detect'] = async (url, { timeoutMs, signal }) => {
    const res = await fetch(`${url}/api/info/version`, {
      redirect: 'manual',
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
    })
    if (!res.ok) throw new PiholeError('error', 'no es Pi-hole')
    return 'v6'
  }

  it('encuentra el servidor por nombre conocido y solo con GET', async () => {
    const port = await start()
    const res = await discoverPiholes({
      detect,
      allowLoopback: true,
      interfaces: () => ({}),
      resolveHost: async (h) => (h === 'pihole.local' ? '127.0.0.1' : null),
      ports: [port, 9], // 9 (discard): cerrado, no debe aparecer
      probeTimeoutMs: 300,
    })
    expect(res).toEqual([{ url: `http://127.0.0.1:${port}`, version: 'v6', tls: null }])
    expect((server as Server & { posts: () => number }).posts()).toBe(0)
  })

  it('encuentra el servidor barriendo la subred de una interfaz de loopback (modo test; /30 con 127.0.0.1)', async () => {
    const port = await start()
    const res = await discoverPiholes({
      detect,
      allowLoopback: true,
      interfaces: () => ({ lo: [iface('127.0.0.2', false, '255.255.255.252')] }),
      resolveHost: async () => null,
      ports: [port],
      probeTimeoutMs: 300,
    })
    expect(res).toEqual([{ url: `http://127.0.0.1:${port}`, version: 'v6', tls: null }])
  })

  it('sin allowLoopback no conecta a 127.0.0.1 aunque resuelva el nombre', async () => {
    const port = await start()
    const res = await discoverPiholes({
      detect,
      interfaces: () => ({}),
      resolveHost: async () => '127.0.0.1',
      ports: [port],
    })
    expect(res).toEqual([])
  })
})
