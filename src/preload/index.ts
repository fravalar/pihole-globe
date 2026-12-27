import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC } from '@shared/types'
import type { ConnectionState, FeedEvent, PreloadApi } from '@shared/types'

/** Suscripción a un canal main → renderer; devuelve la función que la cancela. */
function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

// La contraseña solo se escribe (setPassword): ningún método la devuelve.
const api: PreloadApi = {
  getSettings: () => ipcRenderer.invoke(IPC.settingsGet),
  setSettings: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),
  setPassword: (password, profileId) => ipcRenderer.invoke(IPC.passwordSet, password, profileId),
  hasPassword: (profileId) => ipcRenderer.invoke(IPC.passwordHas, profileId),
  testProfile: (profileId) => ipcRenderer.invoke(IPC.connectionTest, profileId),
  saveProfile: (profile) => ipcRenderer.invoke(IPC.profileSave, profile),
  removeProfile: (id) => ipcRenderer.invoke(IPC.profileRemove, id),
  selectProfile: (id) => ipcRenderer.invoke(IPC.profileSelect, id),
  trustCert: (profileId, fingerprint) => ipcRenderer.invoke(IPC.trustCert, profileId, fingerprint),
  discover: () => ipcRenderer.invoke(IPC.discover),
  cancelDiscover: () => ipcRenderer.invoke(IPC.discoverCancel),
  onConnectionState: (cb) => subscribe<ConnectionState>(IPC.connectionState, cb),
  onFeedEvent: (cb) => subscribe<FeedEvent>(IPC.feedEvent, cb),
  startFeed: () => ipcRenderer.invoke(IPC.feedStart),
  stopFeed: () => ipcRenderer.invoke(IPC.feedStop),
  summary: () => ipcRenderer.invoke(IPC.summary),
  topBlocked: (limit) => ipcRenderer.invoke(IPC.topBlocked, limit),
  topAllowed: (limit) => ipcRenderer.invoke(IPC.topAllowed, limit),
  clients: (limit) => ipcRenderer.invoke(IPC.clients, limit),
}

contextBridge.exposeInMainWorld('api', api)
