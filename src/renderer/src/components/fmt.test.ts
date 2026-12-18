import { describe, expect, it } from 'vitest'
import { relTime } from './fmt'

describe('relTime', () => {
  const now = Date.UTC(2026, 0, 1, 12, 0, 0)
  it('usa unidades razonables en español e inglés', () => {
    expect(relTime(now - 30_000, 'es', now)).toBe('hace 30 segundos')
    expect(relTime(now - 3 * 60_000, 'en', now)).toBe('3 minutes ago')
    expect(relTime(now - 5 * 3600_000, 'es', now)).toBe('hace 5 horas')
    expect(relTime(now - 4 * 86400_000, 'en', now)).toBe('4 days ago')
  })
  it('"ahora" para instantes casi simultáneos', () => {
    expect(relTime(now - 2000, 'es', now)).toBe('ahora')
  })
})
