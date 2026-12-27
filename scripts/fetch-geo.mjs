#!/usr/bin/env node
/**
 * Descarga la base DB-IP Lite COUNTRY (mmdb) del mes actual y la deja
 * descomprimida en data/geo/dbip-country-lite.mmdb.
 *
 *   node scripts/fetch-geo.mjs            # mes actual (si aún no está publicado, prueba el anterior)
 *   node scripts/fetch-geo.mjs 2026-11    # mes concreto
 *
 * Patrón de URL: https://download.db-ip.com/free/dbip-country-lite-YYYY-MM.mmdb.gz
 * Licencia CC BY 4.0: "IP Geolocation by DB-IP" (https://db-ip.com). Ver CREDITS.md.
 *
 * Nota: si tu Pi-hole bloquea download.db-ip.com / db-ip.com, la descarga fallará
 * con un error de DNS; permítelo temporalmente o ejecuta el script desde otra red.
 */
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { createGunzip } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'data', 'geo')
const outFile = join(outDir, 'dbip-country-lite.mmdb')

const pad = (n) => String(n).padStart(2, '0')
const ym = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`

function candidates() {
  const arg = process.argv[2]
  if (arg) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(arg)) throw new Error('El mes debe tener formato YYYY-MM')
    return [arg]
  }
  const now = new Date()
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  return [ym(now), ym(prev)]
}

async function main() {
  await mkdir(outDir, { recursive: true })
  let lastErr
  for (const month of candidates()) {
    const url = `https://download.db-ip.com/free/dbip-country-lite-${month}.mmdb.gz`
    console.log(`Descargando ${url}`)
    let res
    try {
      res = await fetch(url)
    } catch (e) {
      lastErr = new Error(
        `No se pudo conectar (${e.cause?.code ?? e.message}). ¿Lo bloquea tu Pi-hole?`,
      )
      continue
    }
    if (!res.ok || !res.body) {
      lastErr = new Error(`HTTP ${res.status} en ${url}`)
      continue
    }
    const tmp = `${outFile}.part`
    try {
      await pipeline(Readable.fromWeb(res.body), createGunzip(), createWriteStream(tmp))
      await rename(tmp, outFile)
    } catch (e) {
      await rm(tmp, { force: true })
      throw e
    }
    console.log(`Listo: ${outFile} (DB-IP Lite ${month}, CC BY 4.0, https://db-ip.com)`)
    return
  }
  throw lastErr ?? new Error('Sin candidatos')
}

main().catch((e) => {
  console.error(`fetch-geo falló: ${e.message}`)
  process.exit(1)
})
