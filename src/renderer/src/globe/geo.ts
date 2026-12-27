/** Geometría esférica sin DOM (apta para tests). */
const R = Math.PI / 180

export type V3 = [number, number, number]

/** lat/lon (grados) a punto de esfera de radio r (y hacia el polo norte). */
export function toXYZ(lat: number, lon: number, r = 1): V3 {
  const la = lat * R
  const lo = lon * R
  return [r * Math.cos(la) * Math.sin(lo), r * Math.sin(la), r * Math.cos(la) * Math.cos(lo)]
}

/** Elevación del arco sobre la superficie: más alta cuanto más largo el recorrido, nula en los extremos. */
export const lift = (omega: number, t: number): number =>
  0.006 + (0.03 + 0.2 * (omega / Math.PI)) * Math.sin(Math.PI * t)

/** Rellena `out` con (seg+1) puntos xyz del arco geodésico elevado entre dos coordenadas. */
export function fillArcPath(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  seg: number,
  out: Float32Array,
): void {
  const A = toXYZ(from.lat, from.lon, 1)
  const B = toXYZ(to.lat, to.lon, 1)
  const omega = Math.acos(Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])))
  const so = Math.sin(omega) || 1
  for (let i = 0; i <= seg; i++) {
    const t = i / seg
    const wa = Math.sin((1 - t) * omega) / so
    const wb = Math.sin(t * omega) / so
    const r = 1 + lift(omega, t)
    out[i * 3] = (A[0] * wa + B[0] * wb) * r
    out[i * 3 + 1] = (A[1] * wa + B[1] * wb) * r
    out[i * 3 + 2] = (A[2] * wa + B[2] * wb) * r
  }
}
