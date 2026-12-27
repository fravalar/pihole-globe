import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, dialog, safeStorage, session, shell } from 'electron'
import { IPC } from '../shared/types'
import type { ConnectionState, FeedEvent } from '../shared/types'
import { createGeoService } from './geo'
import { registerIpc } from './ipc'
import { detectVersion } from './pihole/detect'
import { discoverPiholes } from './pihole/discover'
import { createPinnedManager } from './pihole/pinnedManager'
import { fetchCertInfo } from './pihole/tls'
import { PiholeService } from './service'
import { createSettingsStore } from './settings'

// El dev server solo cuenta fuera del binario empaquetado.
const RENDERER_URL = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const RENDERER_FILE = pathToFileURL(join(__dirname, '../renderer/index.html')).href

/** Solo el documento propio de la app puede usar el IPC (dev server en desarrollo, index.html empaquetado). */
function isTrustedUrl(url: string): boolean {
  if (RENDERER_URL) return url === RENDERER_URL || url.startsWith(`${RENDERER_URL}/`)
  return url === RENDERER_FILE
}

function sendToRenderer(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }
}

/**
 * Primer .mmdb (DB-IP Lite, no se versiona): data/geo en desarrollo, userData/geo si el usuario
 * pone la suya y, por último, la incluida en el instalador (resources/geo).
 */
function findGeoDb(): string | undefined {
  const dirs = [
    join(app.getAppPath(), 'data', 'geo'),
    join(app.getPath('userData'), 'geo'),
    join(process.resourcesPath, 'geo'),
  ]
  for (const dir of dirs) {
    try {
      const f = readdirSync(dir).find((n) => n.endsWith('.mmdb'))
      if (f) return join(dir, f)
    } catch {
      // el directorio puede no existir
    }
  }
  return undefined
}

/**
 * Icono de la app: build/icon.ico en Windows (nítido en barra de tareas y Alt+Tab), PNG en el resto.
 * app.getAppPath() es la raíz del proyecto tanto en dev (electron-vite) como al ejecutar `electron .` sobre out/.
 */
const APP_ICON = join(
  app.getAppPath(),
  'build',
  process.platform === 'win32' ? 'icon.ico' : 'icon.png',
)

function createWindow(): void {
  const win = new BrowserWindow({
    icon: APP_ICON,
    width: 1600,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0b0b0d',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })

  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  if (RENDERER_URL) void win.loadURL(RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

let service: PiholeService | null = null
let pinned: ReturnType<typeof createPinnedManager> | null = null
let quitting = false

// Identidad propia en Windows: la barra de tareas agrupa y muestra el icono de la app, no el de electron.exe.
app.setAppUserModelId('com.fvalls.piholeglobe')

// El AppRun del AppImage añade --no-sandbox si el sistema no permite user namespaces: no se arranca así.
const UNSANDBOXED =
  app.isPackaged && process.platform === 'linux' && app.commandLine.hasSwitch('no-sandbox')

void app.whenReady().then(() => {
  if (UNSANDBOXED) {
    dialog.showErrorBox(
      'Pi-hole Globe',
      'No se puede usar el sandbox de Chromium y la app no se ejecuta sin él. Instala el paquete .deb.\n\n' +
        'The Chromium sandbox is unavailable and the app will not run without it. Install the .deb package.',
    )
    app.exit(1)
    return
  }

  // El renderer no necesita ningún permiso del navegador.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  const settings = createSettingsStore({ dir: app.getPath('userData'), cipher: safeStorage })
  pinned = createPinnedManager()
  const pinnedMgr = pinned
  service = new PiholeService({
    settings,
    // Versión (v5/v6), certificado con huella fijada y barrido de la LAN (solo al pulsar "Detectar").
    detectVersion: (url, o) => detectVersion(url, o),
    getFetch: pinnedMgr.getFetch,
    onProfileRemoved: pinnedMgr.forget,
    fetchCertInfo: (url) => fetchCertInfo(url),
    discover: (signal) =>
      discoverPiholes({
        signal,
        detect: (url, o) => detectVersion(url, { timeoutMs: o.timeoutMs }),
        detectInsecure: (url, o) => pinnedMgr.detectInsecure(url, { timeoutMs: o.timeoutMs }),
      }),
    sendState: (s: ConnectionState) => sendToRenderer(IPC.connectionState, s),
    sendEvent: (e: FeedEvent) => sendToRenderer(IPC.feedEvent, e),
    createGeo: createGeoService,
    geoDbPath: findGeoDb,
    // Los mensajes ya vienen saneados (nunca contraseña ni sid).
    log: (m) => console.log(`[pihole] ${m}`),
  })
  registerIpc({ service, settings, isTrustedUrl })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Al salir se cierra la sesión del Pi-hole (DELETE /api/auth) antes de terminar, con tope de 3 s.
app.on('before-quit', (e) => {
  if (quitting || !service) return
  e.preventDefault()
  quitting = true
  void Promise.race([service.dispose(), new Promise((r) => setTimeout(r, 3000))]).finally(() => {
    pinned?.dispose()
    app.quit()
  })
})
