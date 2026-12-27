import { describe, expect, it } from 'vitest'
import { categorize } from './categorize'

describe('categorize', () => {
  it('reconoce publicidad por sufijo y por etiqueta', () => {
    expect(categorize({ domain: 'securepubads.g.doubleclick.net' })).toEqual({
      category: 'ads',
      sev: 1,
    })
    expect(categorize({ domain: 'ads.ejemplo.com' }).category).toBe('ads')
  })

  it('reconoce tracking y telemetría', () => {
    expect(categorize({ domain: 'www.google-analytics.com' })).toEqual({
      category: 'tracking',
      sev: 2,
    })
    expect(categorize({ domain: 'vortex.data.microsoft.com' })).toEqual({
      category: 'telemetry',
      sev: 2,
    })
    expect(categorize({ domain: 'telemetry.ejemplo.com' }).category).toBe('telemetry')
  })

  it('malware es severidad 4', () => {
    expect(categorize({ domain: 'coinhive.com' })).toEqual({ category: 'malware', sev: 4 })
  })

  it('la lista Gravity afina cuando el dominio no se reconoce', () => {
    expect(
      categorize({ domain: 'xk3j9.example', listName: 'https://urlhaus.abuse.ch/hostfile/' })
        .category,
    ).toBe('malware')
    expect(
      categorize({
        domain: 'xk3j9.example',
        listName: 'https://v.firebog.net/hosts/Easyprivacy.txt',
      }).category,
    ).toBe('tracking')
    expect(categorize({ domain: 'xk3j9.example', listName: 'StevenBlack/hosts' }).category).toBe(
      'ads',
    )
  })

  it('gana lo más grave entre dominio y lista', () => {
    expect(
      categorize({ domain: 'googleadservices.com', listName: 'phishing-filter' }).category,
    ).toBe('malware')
  })

  it('usa el CNAME bloqueado', () => {
    expect(
      categorize({ domain: 'cdn.sitio.com', cname: 'x.doubleclick.net', status: 'GRAVITY_CNAME' })
        .category,
    ).toBe('ads')
  })

  it('el dominio registrable no cuenta como etiqueta: ads.com no es publicidad por patrón', () => {
    expect(categorize({ domain: 'ads.com' }).category).toBe('other')
  })

  it('por defecto other con severidad 1; ignora mayúsculas y punto final', () => {
    expect(categorize({ domain: 'wikipedia.org' })).toEqual({ category: 'other', sev: 1 })
    expect(categorize({ domain: 'WWW.Google-Analytics.COM.' }).category).toBe('tracking')
    expect(categorize({ domain: '' }).category).toBe('other')
  })
})
