import { describe, expect, it } from 'vitest'
import { emptyBin, isSpike, pushWindow, threatLevel, threatScore } from './stats'

describe('isSpike', () => {
  it('no avisa con poca historia', () => {
    expect(isSpike([1, 2, 3])).toBe(false)
  })
  it('detecta un salto sostenido sobre la mediana', () => {
    const calm = Array(55).fill(2)
    expect(isSpike([...calm, 9, 9, 10, 9, 11])).toBe(true)
  })
  it('ignora ruido bajo aunque multiplique la mediana', () => {
    const calm = Array(55).fill(0)
    expect(isSpike([...calm, 1, 1, 0, 1, 1])).toBe(false)
  })
  it('no avisa con tráfico estable', () => {
    expect(isSpike(Array(60).fill(8))).toBe(false)
  })
})

describe('threatScore / threatLevel', () => {
  it('sin consultas es 0 y nivel 1', () => {
    const s = threatScore([emptyBin()], false)
    expect(s).toBe(0)
    expect(threatLevel(s)).toBe(1)
  })
  it('mucho grave sube el nivel', () => {
    const bins = [{ n: 10, w: 8, b: 8 }]
    expect(threatLevel(threatScore(bins, false))).toBeGreaterThanOrEqual(3)
  })
  it('el pico anómalo suma', () => {
    const bins = [{ n: 10, w: 0.5, b: 3 }]
    expect(threatScore(bins, true)).toBeGreaterThan(threatScore(bins, false))
  })
  it('nunca pasa de 1 ni de nivel 5', () => {
    const s = threatScore([{ n: 5, w: 5, b: 5 }], true)
    expect(s).toBeLessThanOrEqual(1)
    expect(threatLevel(s)).toBe(5)
  })
})

describe('pushWindow', () => {
  it('mantiene el tamaño fijo', () => {
    const a = [1, 2, 3]
    pushWindow(a, 4, 3)
    expect(a).toEqual([2, 3, 4])
  })
})
