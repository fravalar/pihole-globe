/**
 * Generador mínimo de ficheros .mmdb IPv4 (formato MaxMind DB 2.0, registros de
 * 24 bits) solo para tests: permite probar el lector real `maxmind` sin
 * descargar la base DB-IP. No se usa en producción.
 */

function str(s: string): Buffer {
  const b = Buffer.from(s, 'utf8')
  return Buffer.concat([Buffer.from([(2 << 5) | b.length]), b])
}

function uint(type: 5 | 6, n: number): Buffer {
  const bytes: number[] = []
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256)
  return Buffer.concat([Buffer.from([(type << 5) | bytes.length]), Buffer.from(bytes)])
}

function uint64(n: number): Buffer {
  const bytes: number[] = []
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256)
  return Buffer.concat([Buffer.from([bytes.length, 2]), Buffer.from(bytes)]) // tipo extendido 9
}

function map(entries: [string, Buffer][]): Buffer {
  return Buffer.concat([
    Buffer.from([(7 << 5) | entries.length]),
    ...entries.flatMap(([k, v]) => [str(k), v]),
  ])
}

/** Construye un mmdb con rangos `cidr` → país ISO. Ej: `{ '8.8.8.0/24': 'US' }`. */
export function buildCountryMmdb(ranges: Record<string, string>): Buffer {
  // Sección de datos: un registro por país distinto
  const data: Buffer[] = []
  const offsets = new Map<string, number>()
  let dataLen = 0
  for (const cc of new Set(Object.values(ranges))) {
    const rec = map([['country', map([['iso_code', str(cc)]])]])
    offsets.set(cc, dataLen)
    data.push(rec)
    dataLen += rec.length
  }

  // Árbol binario: cada nodo tiene [izq, der]; { n } = nodo hijo, { cc } = dato
  type Ref = { node: number } | { cc: string } | null
  const nodes: [Ref, Ref][] = [[null, null]]
  for (const [cidr, cc] of Object.entries(ranges)) {
    const [addr = '', lenStr = '32'] = cidr.split('/')
    const len = Number(lenStr)
    const bits = addr
      .split('.')
      .flatMap((o) => Number(o).toString(2).padStart(8, '0').split('').map(Number))
    let cur = 0
    for (let i = 0; i < len; i++) {
      const bit = bits[i] as 0 | 1
      if (i === len - 1) {
        nodes[cur]![bit] = { cc }
      } else {
        let next = nodes[cur]![bit]
        if (!next || !('node' in next)) {
          next = { node: nodes.length }
          nodes.push([null, null])
          nodes[cur]![bit] = next
        }
        cur = next.node
      }
    }
  }

  const nodeCount = nodes.length
  const rec24 = (r: Ref): Buffer => {
    const v =
      r === null ? nodeCount : 'node' in r ? r.node : nodeCount + 16 + (offsets.get(r.cc) as number)
    return Buffer.from([(v >> 16) & 255, (v >> 8) & 255, v & 255])
  }
  const tree = Buffer.concat(nodes.flatMap(([l, r]) => [rec24(l), rec24(r)]))

  const meta = map([
    ['binary_format_major_version', uint(5, 2)],
    ['binary_format_minor_version', Buffer.from([5 << 5])],
    ['build_epoch', uint64(1_700_000_000)],
    ['database_type', str('DBIP-Country-Lite')],
    ['description', map([['en', str('fixture')]])],
    ['ip_version', uint(5, 4)],
    [
      'languages',
      Buffer.concat([Buffer.from([1 /* elementos */, 4 /* tipo array = 7 + 4 */]), str('en')]),
    ],
    ['node_count', uint(6, nodeCount)],
    ['record_size', uint(5, 24)],
  ])
  return Buffer.concat([
    tree,
    Buffer.alloc(16),
    ...data,
    Buffer.from('\xAB\xCD\xEFMaxMind.com', 'latin1'),
    meta,
  ])
}
