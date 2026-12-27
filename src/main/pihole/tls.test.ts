import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  CERT_OK,
  CERT_REJECT,
  decideCert,
  fetchCertInfo,
  fingerprintOfDer,
  normalizeFingerprint,
} from './tls'

const FIX = join(__dirname, '__fixtures__')
const cert = readFileSync(join(FIX, 'selfsigned.cert.pem'), 'utf8')
const key = readFileSync(join(FIX, 'selfsigned.key.pem'), 'utf8')
const x509 = new X509Certificate(cert)
const realFp = x509.fingerprint256.replace(/:/g, '').toLowerCase()

const HEX = 'ab'.repeat(32)

describe('normalizeFingerprint', () => {
  it('acepta hex plano, con dos puntos, mayúsculas y espacios', () => {
    expect(normalizeFingerprint(HEX)).toBe(HEX)
    expect(normalizeFingerprint('AB'.repeat(32))).toBe(HEX)
    expect(normalizeFingerprint(Array(32).fill('AB').join(':'))).toBe(HEX)
    expect(normalizeFingerprint(`  ${Array(32).fill('aB').join(' ')} \n`)).toBe(HEX)
  })
  it('rechaza longitud incorrecta, caracteres no hex y vacío', () => {
    expect(normalizeFingerprint('')).toBeNull()
    expect(normalizeFingerprint('ab'.repeat(31))).toBeNull()
    expect(normalizeFingerprint('ab'.repeat(33))).toBeNull()
    expect(normalizeFingerprint('zz'.repeat(32))).toBeNull()
    expect(normalizeFingerprint(`${'ab'.repeat(31)}a`)).toBeNull()
  })
})

describe('fingerprintOfDer', () => {
  it('es el SHA-256 hex en minúsculas del DER', () => {
    expect(fingerprintOfDer(x509.raw)).toBe(realFp)
    expect(fingerprintOfDer(Buffer.from('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})

describe('decideCert', () => {
  const other = 'cd'.repeat(32)
  it('cadena válida -> acepta, con o sin pin', () => {
    expect(decideCert({ chainValid: true, fingerprint: HEX, pin: null })).toBe(CERT_OK)
    expect(decideCert({ chainValid: true, fingerprint: HEX, pin: other })).toBe(CERT_OK)
  })
  it('inválido sin pin -> rechaza', () => {
    expect(decideCert({ chainValid: false, fingerprint: HEX, pin: null })).toBe(CERT_REJECT)
  })
  it('inválido con pin correcto -> acepta (también en otro formato)', () => {
    expect(decideCert({ chainValid: false, fingerprint: HEX, pin: HEX })).toBe(CERT_OK)
    expect(
      decideCert({ chainValid: false, fingerprint: HEX, pin: Array(32).fill('AB').join(':') }),
    ).toBe(CERT_OK)
  })
  it('inválido con pin distinto o malformado -> rechaza', () => {
    expect(decideCert({ chainValid: false, fingerprint: HEX, pin: other })).toBe(CERT_REJECT)
    expect(decideCert({ chainValid: false, fingerprint: HEX, pin: 'abc' })).toBe(CERT_REJECT)
    expect(decideCert({ chainValid: false, fingerprint: 'abc', pin: 'abc' })).toBe(CERT_REJECT)
  })
})

describe('fetchCertInfo', () => {
  let server: Server
  let port = 0
  beforeAll(async () => {
    server = createServer({ key, cert }, (_req, res) => res.end('ok'))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
  })

  it('devuelve huella, sujeto y caducidad del certificado autofirmado', async () => {
    const info = await fetchCertInfo(`https://127.0.0.1:${port}/admin`)
    expect(info).not.toBeNull()
    expect(info?.fingerprint).toBe(realFp)
    expect(info?.subject).toBe('localhost, Pi-hole Globe test')
    expect(info?.validTo).toBe(new Date(x509.validTo).toISOString())
  })
  it('http -> null', async () => {
    expect(await fetchCertInfo(`http://127.0.0.1:${port}`)).toBeNull()
  })
  it('URL inválida o puerto cerrado -> null', async () => {
    expect(await fetchCertInfo('no es una url')).toBeNull()
    const closed = createServer()
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r))
    const p = (closed.address() as AddressInfo).port
    await new Promise<void>((r) => closed.close(() => r()))
    expect(await fetchCertInfo(`https://127.0.0.1:${p}`, 1000)).toBeNull()
  })
})
