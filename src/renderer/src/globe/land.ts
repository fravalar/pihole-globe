import land110 from 'world-atlas/land-110m.json'

type Ring = [number, number][]

interface Topology {
  arcs: [number, number][][]
  transform: { scale: [number, number]; translate: [number, number] }
  objects: { land: { type: string; geometries?: Geom[]; arcs?: number[][][] | number[][] } }
}
interface Geom {
  type: string
  arcs: number[][][] | number[][]
}

/** Decodifica un arco TopoJSON (deltas cuantizados) a coordenadas [lon, lat]. */
function decodeArcs(t: Topology): Ring[] {
  const { scale, translate } = t.transform
  return t.arcs.map((arc) => {
    let x = 0
    let y = 0
    return arc.map(([dx, dy]) => {
      x += dx
      y += dy
      return [x * scale[0] + translate[0], y * scale[1] + translate[1]] as [number, number]
    })
  })
}

/** Une los arcos de un anillo (índices negativos = arco recorrido al revés). */
function stitch(arcs: Ring[], idx: number[]): Ring {
  const out: Ring = []
  for (const i of idx) {
    const a = i < 0 ? [...arcs[~i]!].reverse() : arcs[i]!
    out.push(...(out.length ? a.slice(1) : a))
  }
  return out
}

/** Polígonos de tierra (anillos exteriores e interiores) de Natural Earth 110m. */
export function landRings(): Ring[] {
  const t = land110 as unknown as Topology
  const arcs = decodeArcs(t)
  const rings: Ring[] = []
  const geoms = t.objects.land.geometries ?? [t.objects.land as unknown as Geom]
  for (const g of geoms) {
    const polys =
      g.type === 'MultiPolygon'
        ? (g.arcs as number[][][])
        : g.type === 'Polygon'
          ? [g.arcs as number[][]]
          : []
    for (const poly of polys) for (const ring of poly) rings.push(stitch(arcs, ring))
  }
  return rings
}

/** Máscara de tierra equirectangular: devuelve una función (lat, lon) -> true si es tierra. */
export function landMask(w = 1024, h = 512): (lat: number, lon: number) => boolean {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#000'
  g.fillRect(0, 0, w, h)
  g.fillStyle = '#fff'
  // even-odd para que los lagos/mares interiores queden vacíos
  g.beginPath()
  for (const ring of landRings()) {
    ring.forEach(([lon, lat], i) => {
      const x = ((lon + 180) / 360) * w
      const y = ((90 - lat) / 180) * h
      if (i) g.lineTo(x, y)
      else g.moveTo(x, y)
    })
    g.closePath()
  }
  g.fill('evenodd')
  const data = g.getImageData(0, 0, w, h).data
  return (lat, lon) => {
    const x = Math.min(w - 1, Math.max(0, Math.floor(((lon + 180) / 360) * w)))
    const y = Math.min(h - 1, Math.max(0, Math.floor(((90 - lat) / 180) * h)))
    return data[(y * w + x) * 4]! > 127
  }
}
