// Genera build/icon.png (512) y build/icon.ico (16..256, PNG embebido) desde build/icon.svg.
// Se ejecuta con Electron para renderizar el SVG con Chromium sin dependencias nuevas:
//   npm run icon
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow } from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const svg = readFileSync(join(root, 'build', 'icon.svg'), 'utf8')
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

// Un pixel de pantalla = un pixel de imagen, sin escalado por DPI.
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.disableHardwareAcceleration()

let win
async function render(size) {
  if (!win) {
    win = new BrowserWindow({
      width: size,
      height: size,
      useContentSize: true,
      show: false,
      frame: false,
      transparent: true,
      webPreferences: { backgroundThrottling: false },
    })
    const page = join(tmpdir(), 'pihole-globe-icon.html')
    writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block}</style>${svg}`,
    )
    await win.loadFile(page)
  }
  win.setContentSize(size, size)
  await win.webContents.executeJavaScript(
    `{const s=document.querySelector('svg');s.setAttribute('width','${size}');s.setAttribute('height','${size}')}`,
  )
  await new Promise((r) => setTimeout(r, 250))
  let img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  if (img.getSize().width !== size) img = img.resize({ width: size, height: size, quality: 'best' })
  return img.toPNG()
}

/** ICO con entradas PNG (Vista+): cabecera 6 B + 16 B por imagen + datos. 256 se codifica como 0. */
function buildIco(entries) {
  const head = Buffer.alloc(6 + 16 * entries.length)
  head.writeUInt16LE(0, 0) // reservado
  head.writeUInt16LE(1, 2) // tipo: icono
  head.writeUInt16LE(entries.length, 4)
  let offset = head.length
  entries.forEach(({ size, png }, i) => {
    const p = 6 + 16 * i
    head[p] = size === 256 ? 0 : size
    head[p + 1] = size === 256 ? 0 : size
    head.writeUInt16LE(1, p + 4) // planos
    head.writeUInt16LE(32, p + 6) // bits por pixel
    head.writeUInt32LE(png.length, p + 8)
    head.writeUInt32LE(offset, p + 12)
    offset += png.length
  })
  return Buffer.concat([head, ...entries.map((e) => e.png)])
}

async function main() {
  try {
    mkdirSync(join(root, 'build'), { recursive: true })
    const entries = []
    for (const size of ICO_SIZES) entries.push({ size, png: await render(size) })
    writeFileSync(join(root, 'build', 'icon.png'), await render(512))
    writeFileSync(join(root, 'build', 'icon.ico'), buildIco(entries))
    console.log(`icon.png 512 + icon.ico ${ICO_SIZES.join(',')} generados`)
  } finally {
    app.quit()
  }
}

// Electron espera a que el módulo de entrada termine de evaluarse antes de emitir ready: sin await de nivel superior.
void app.whenReady().then(main)
