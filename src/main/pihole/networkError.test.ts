import { describe, expect, it } from 'vitest'
import { networkError } from './client'

describe('networkError', () => {
  it('certificado de Node -> cert-untrusted', () => {
    const e = Object.assign(new Error('fetch failed'), {
      cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' },
    })
    expect(networkError(e).kind).toBe('cert-untrusted')
  })
  it('error de Electron net::ERR_CERT_* -> cert-untrusted', () => {
    expect(networkError(new Error('net::ERR_CERT_AUTHORITY_INVALID')).kind).toBe('cert-untrusted')
  })
  it('timeout y red caída -> unreachable', () => {
    expect(networkError(Object.assign(new Error('x'), { name: 'TimeoutError' })).kind).toBe(
      'unreachable',
    )
    expect(
      networkError(Object.assign(new Error('x'), { cause: { code: 'ECONNREFUSED' } })).message,
    ).toContain('ECONNREFUSED')
  })
})
