import { describe, expect, it } from 'vitest'
import en from './en'
import es from './es'

/** Todas las claves anidadas como `a.b.c`. */
function keys(o: object, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  )
}

/** Marcadores `{nombre}` de un texto. */
const params = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(',')

function flat(o: object, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(o).flatMap(([k, v]) =>
      typeof v === 'object' && v !== null
        ? Object.entries(flat(v, `${prefix}${k}.`))
        : [[`${prefix}${k}`, String(v)]],
    ),
  )
}

describe('i18n es/en', () => {
  it('tienen exactamente las mismas claves', () => {
    expect(keys(en).sort()).toEqual(keys(es).sort())
  })
  it('usan los mismos marcadores {param} en cada clave', () => {
    const a = flat(es)
    const b = flat(en)
    for (const k of Object.keys(a)) expect(params(b[k] ?? ''), k).toBe(params(a[k]!))
  })
  it('solo usan "|" (pluralización de vue-i18n) en las claves plural.*, con dos formas', () => {
    const entries = [...Object.entries(flat(es)), ...Object.entries(flat(en))]
    const plural = entries.filter(([k]) => k.startsWith('plural.'))
    const rest = entries.filter(([k]) => !k.startsWith('plural.'))
    for (const [k, v] of plural) expect(v.split('|'), k).toHaveLength(2)
    for (const [k, v] of rest) expect(v, k).not.toContain('|')
  })
})
