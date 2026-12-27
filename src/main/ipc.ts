import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IPC } from '../shared/types'
import type { PiholeService } from './service'
import type { SettingsStore } from './settings'

/** El renderer no es de confianza: todo argumento se valida aquí. */
export function validateLimit(value: unknown, max = 100): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(`Límite no válido (entero entre 1 y ${max})`)
  }
  return value
}

export interface IpcDeps {
  service: PiholeService
  settings: SettingsStore
  /** origen permitido del renderer: URL del dev server o `file://` en producción */
  isTrustedUrl: (url: string) => boolean
}

/** Registra todos los canales de `IPC`. Devuelve una función que los retira. */
export function registerIpc(deps: IpcDeps): () => void {
  const { service, settings } = deps

  const handle = (channel: string, fn: (...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      // Solo responde a nuestro propio documento (no a iframes ni a navegaciones inesperadas).
      // Solo el frame principal de la ventana (no iframes).
      if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame)
        throw new Error('Origen no autorizado')
      const url = event.senderFrame.url
      if (!deps.isTrustedUrl(url)) throw new Error('Origen no autorizado')
      return fn(...args)
    })
  }

  handle(IPC.settingsGet, () => settings.get())
  handle(IPC.settingsSet, (patch) => service.applySettings(patch))
  // Los validadores de contraseña e ids viven en el servicio/almacén: un único sitio, también para estos canales.
  handle(IPC.passwordSet, (password, profileId) => service.setPassword(password, profileId))
  handle(IPC.passwordHas, (profileId) => service.hasPassword(profileId))
  handle(IPC.connectionTest, (profileId) => service.testProfile(profileId))
  handle(IPC.profileSave, (profile) => service.saveProfile(profile))
  handle(IPC.profileRemove, (id) => service.removeProfile(id))
  handle(IPC.profileSelect, (id) => service.selectProfile(id))
  handle(IPC.trustCert, (profileId, fingerprint) => service.trustCert(profileId, fingerprint))
  handle(IPC.discover, () => service.discover())
  handle(IPC.discoverCancel, () => {
    service.cancelDiscover()
  })
  handle(IPC.feedStart, () => {
    service.startFeed()
  })
  handle(IPC.feedStop, () => {
    service.stopFeed()
  })
  handle(IPC.summary, () => service.summary())
  handle(IPC.topBlocked, (limit) => service.topBlocked(validateLimit(limit)))
  handle(IPC.topAllowed, (limit) => service.topAllowed(validateLimit(limit)))
  handle(IPC.clients, (limit) => service.clients(validateLimit(limit)))

  const channels = [
    IPC.settingsGet,
    IPC.settingsSet,
    IPC.passwordSet,
    IPC.passwordHas,
    IPC.connectionTest,
    IPC.profileSave,
    IPC.profileRemove,
    IPC.profileSelect,
    IPC.trustCert,
    IPC.discover,
    IPC.discoverCancel,
    IPC.feedStart,
    IPC.feedStop,
    IPC.summary,
    IPC.topBlocked,
    IPC.topAllowed,
    IPC.clients,
  ]
  return () => {
    for (const c of channels) ipcMain.removeHandler(c)
  }
}
