import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IPC } from '../shared/types'
import type { PiholeService } from './service'
import { validatePassword, type SettingsStore } from './settings'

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
      const url = event.senderFrame?.url ?? ''
      if (!deps.isTrustedUrl(url)) throw new Error('Origen no autorizado')
      return fn(...args)
    })
  }

  handle(IPC.settingsGet, () => settings.get())
  handle(IPC.settingsSet, (patch) => service.applySettings(patch))
  handle(IPC.passwordSet, async (password) => {
    settings.setPassword(validatePassword(password))
    // Otra contraseña = otra sesión: se cierra la anterior y se reconecta.
    await service.reset({ client: true })
  })
  handle(IPC.passwordHas, () => settings.hasPassword())
  handle(IPC.connectionTest, () => service.testConnection())
  handle(IPC.feedStart, () => { service.startFeed() })
  handle(IPC.feedStop, () => { service.stopFeed() })
  handle(IPC.summary, () => service.summary())
  handle(IPC.topBlocked, (limit) => service.topBlocked(validateLimit(limit)))
  handle(IPC.topAllowed, (limit) => service.topAllowed(validateLimit(limit)))
  handle(IPC.clients, (limit) => service.clients(validateLimit(limit)))

  const channels = [
    IPC.settingsGet, IPC.settingsSet, IPC.passwordSet, IPC.passwordHas, IPC.connectionTest,
    IPC.feedStart, IPC.feedStop, IPC.summary, IPC.topBlocked, IPC.topAllowed, IPC.clients,
  ]
  return () => { for (const c of channels) ipcMain.removeHandler(c) }
}
