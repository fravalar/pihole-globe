import { isIP } from 'node:net'

/** Códigos de tipo de registro que usa el servicio. */
export const QTYPE = { A: 1, AAAA: 28 } as const

/** Construye una consulta DNS (RFC 1035) con id 0, como pide RFC 8484 para ser cacheable. */
export function encodeQuery(name: string, qtype: number): Buffer {
  const labels = name.replace(/\.$/, '').split('.')
  const parts: Buffer[] = [Buffer.from([0, 0, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0])] // id 0, RD, 1 pregunta
  for (const l of labels) {
    const b = Buffer.from(l, 'ascii')
    if (b.length === 0 || b.length > 63) throw new Error('etiqueta DNS inválida')
    parts.push(Buffer.from([b.length]), b)
  }
  parts.push(Buffer.from([0, 0, qtype, 0, 1])) // fin de nombre, QTYPE, QCLASS IN
  return Buffer.concat(parts)
}

/** Avanza `off` más allá de un nombre (con posible compresión). */
function skipName(buf: Buffer, off: number): number {
  for (;;) {
    const len = buf[off]
    if (len === undefined) throw new Error('respuesta DNS truncada')
    if (len === 0) return off + 1
    if ((len & 0xc0) === 0xc0) return off + 2
    off += 1 + len
  }
}

export interface WireAnswer {
  rcode: number
  /** IPs de los registros A/AAAA de la respuesta */
  ips: string[]
}

/** Extrae las IP de una respuesta DNS; lanza si está malformada. */
export function decodeResponse(buf: Buffer): WireAnswer {
  if (buf.length < 12) throw new Error('respuesta DNS demasiado corta')
  const rcode = buf.readUInt16BE(2) & 0x0f
  const qd = buf.readUInt16BE(4)
  const an = buf.readUInt16BE(6)
  let off = 12
  for (let i = 0; i < qd; i++) off = skipName(buf, off) + 4
  const ips: string[] = []
  for (let i = 0; i < an; i++) {
    off = skipName(buf, off)
    if (off + 10 > buf.length) throw new Error('respuesta DNS truncada')
    const type = buf.readUInt16BE(off)
    const rdlen = buf.readUInt16BE(off + 8)
    off += 10
    if (off + rdlen > buf.length) throw new Error('respuesta DNS truncada')
    if (type === QTYPE.A && rdlen === 4) {
      ips.push(`${buf[off]}.${buf[off + 1]}.${buf[off + 2]}.${buf[off + 3]}`)
    } else if (type === QTYPE.AAAA && rdlen === 16) {
      const g: string[] = []
      for (let k = 0; k < 16; k += 2) g.push(buf.readUInt16BE(off + k).toString(16))
      ips.push(g.join(':'))
    }
    off += rdlen
  }
  return { rcode, ips: ips.filter((ip) => isIP(ip) !== 0) }
}
