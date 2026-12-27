import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeedEvent } from '@shared/types'
import { MockFeed } from './MockFeed'

/** PRNG determinista (mulberry32). */
function seeded(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('MockFeed', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('genera tráfico variado en 5 minutos simulados', async () => {
    const feed = new MockFeed(seeded(7), () => Date.now())
    const evs: FeedEvent[] = []
    const stop = feed.start((e) => evs.push(e))
    await vi.advanceTimersByTimeAsync(300_000)
    stop()
    expect(evs.length).toBeGreaterThan(800)
    const ccs = new Set(evs.map((e) => e.geo?.cc).filter(Boolean))
    expect(ccs.size).toBeGreaterThanOrEqual(20)
    expect(new Set(evs.map((e) => e.category)).size).toBe(5)
    expect(new Set(evs.map((e) => e.sev)).size).toBe(4)
    expect(new Set(evs.map((e) => e.query.client)).size).toBeGreaterThanOrEqual(6)
    expect(new Set(evs.map((e) => e.query.outcome)).size).toBe(3)
    expect(evs.some((e) => e.geo === null || e.geo.cc === null)).toBe(true)
    // ids únicos
    expect(new Set(evs.map((e) => e.query.id)).size).toBe(evs.length)
    const s = await feed.summary()
    expect(s.total).toBe(evs.length)
    expect(s.percentBlocked).toBeGreaterThan(10)
    expect(s.percentBlocked).toBeLessThan(80)
  })

  it('el pico de malware produce eventos de sev alta bloqueados', async () => {
    const feed = new MockFeed(seeded(3), () => Date.now())
    const evs: FeedEvent[] = []
    const stop = feed.start((e) => evs.push(e))
    feed.spikeMalware(5000)
    await vi.advanceTimersByTimeAsync(5000)
    stop()
    const mal = evs.filter((e) => e.category === 'malware' && e.sev >= 3)
    expect(mal.length).toBeGreaterThan(8)
    expect(mal.filter((e) => e.query.outcome === 'blocked').length / mal.length).toBeGreaterThan(
      0.9,
    )
  })

  it('las listas top y clients reflejan lo emitido', async () => {
    const feed = new MockFeed(seeded(1), () => Date.now())
    const stop = feed.start(() => {})
    await vi.advanceTimersByTimeAsync(60_000)
    stop()
    const tb = await feed.topBlocked(5)
    expect(tb.length).toBe(5)
    expect(tb[0]!.count).toBeGreaterThanOrEqual(tb[4]!.count)
    const cl = await feed.clients(3)
    expect(cl).toHaveLength(3)
  })

  it('clients trae datos de dispositivo realistas: IPv6, sin nombre, sin fabricante, inactivo', async () => {
    const t0 = Date.now()
    const feed = new MockFeed(seeded(11), () => Date.now())
    const stop = feed.start(() => {})
    await vi.advanceTimersByTimeAsync(120_000)
    stop()
    const cl = await feed.clients(100)
    expect(cl.length).toBeGreaterThanOrEqual(12)
    expect(
      cl.every(
        (c) =>
          c.mac &&
          Array.isArray(c.ips) &&
          c.ips.includes(c.ip) &&
          c.iface &&
          c.firstSeen! < c.lastQuery!,
      ),
    ).toBe(true)
    // dos IPs de un mismo dispositivo comparten MAC y lista de IPs
    const v6 = cl.find((c) => c.ip.includes(':'))!
    const v4 = cl.find((c) => c.mac === v6.mac && c.ip !== v6.ip)!
    expect(v4.ips).toEqual(v6.ips)
    expect(cl.some((c) => c.name === null)).toBe(true)
    expect(cl.some((c) => c.vendor === null)).toBe(true)
    const idle = cl.find((c) => t0 - c.lastQuery! > 2 * 86_400_000)!
    expect(idle).toBeTruthy()
    expect(idle.total).toBeGreaterThan(0)
    // los que consultan ahora tienen la última consulta reciente y más consultas históricas que en la sesión
    const live = cl.find((c) => c.lastQuery! >= t0)!
    expect(live.numQueries!).toBeGreaterThan(live.total)
    expect(await feed.clients(3)).toHaveLength(3)
  })
})
