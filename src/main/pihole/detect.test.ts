import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { PiholeError } from './client'
import { detectVersion } from './detect'

let server: Server | null = null
afterEach(async () => {
  if (server)
    await new Promise<void>((r) => {
      server!.closeAllConnections()
      server!.close(() => r())
    })
  server = null
})

type Handler = (path: string) => { status: number; body: string; headers?: Record<string, string> }

async function serve(h: Handler): Promise<string> {
  server = createServer((req, res) => {
    const r = h(req.url ?? '/')
    res.writeHead(r.status, { 'content-type': 'application/json', ...r.headers })
    res.end(r.body)
  })
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const json = (status: number, v: unknown) => ({ status, body: JSON.stringify(v) })

describe('detectVersion', () => {
  it('v6: /api/auth con session', async () => {
    const url = await serve((p) =>
      p === '/api/auth' ? json(200, { session: { valid: false } }) : json(404, {}),
    )
    expect(await detectVersion(url)).toBe('v6')
  })
  it('v6: 401 con error.key', async () => {
    const url = await serve((p) =>
      p === '/api/auth'
        ? json(401, { error: { key: 'unauthorized', message: 'x' } })
        : json(404, {}),
    )
    expect(await detectVersion(url)).toBe('v6')
  })
  it('v5: /api/auth no existe pero ?version responde', async () => {
    const url = await serve((p) =>
      p.startsWith('/admin/api.php?version')
        ? json(200, { version: 5 })
        : { status: 404, body: '<html>nope</html>' },
    )
    expect(await detectVersion(url)).toBe('v5')
  })
  it('v5: una redirección en /api/auth no se sigue y se sigue probando', async () => {
    const url = await serve((p) =>
      p === '/api/auth'
        ? { status: 302, body: '', headers: { location: '/admin/' } }
        : p.startsWith('/admin/api.php?version')
          ? json(200, { version: 5 })
          : json(404, {}),
    )
    expect(await detectVersion(url)).toBe('v5')
  })
  it('otra cosa -> "No parece un Pi-hole"', async () => {
    const url = await serve(() => ({ status: 200, body: '<html>hola</html>' }))
    await expect(detectVersion(url)).rejects.toMatchObject({
      kind: 'error',
      message: 'No parece un Pi-hole',
    })
  })
  it('JSON ajeno sin session ni version -> no es Pi-hole', async () => {
    const url = await serve(() => json(200, { hola: 1 }))
    await expect(detectVersion(url)).rejects.toBeInstanceOf(PiholeError)
  })
  it('no manda credenciales ni cabeceras de auth', async () => {
    const seen: string[] = []
    server = createServer((req, res) => {
      seen.push(
        `${req.url}|${req.headers['x-ftl-sid'] ?? ''}|${req.headers['authorization'] ?? ''}`,
      )
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"session":{}}')
    })
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
    await detectVersion(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    expect(seen).toEqual(['/api/auth||'])
  })
  it('servidor caído -> unreachable', async () => {
    const url = await serve(() => json(200, {}))
    await new Promise<void>((r) => {
      server!.closeAllConnections()
      server!.close(() => r())
    })
    server = null
    await expect(detectVersion(url, { timeoutMs: 500 })).rejects.toMatchObject({
      kind: 'unreachable',
    })
  })
  it('error de certificado -> cert-untrusted', async () => {
    const fetchImpl = (async () => {
      throw Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'SELF_SIGNED_CERT_IN_CHAIN' },
      })
    }) as typeof fetch
    await expect(detectVersion('https://pihole.lan', { fetchImpl })).rejects.toMatchObject({
      kind: 'cert-untrusted',
    })
  })
  it('valida la URL', async () => {
    await expect(detectVersion('ftp://x')).rejects.toMatchObject({ kind: 'error' })
    await expect(detectVersion('no-es-url')).rejects.toMatchObject({ kind: 'error' })
  })
})
