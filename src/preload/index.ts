import { contextBridge } from 'electron'

// Se rellena en la rama feature/pihole-client: expone PreloadApi (ver src/shared/types.ts)
// con contextBridge.exposeInMainWorld('api', api). La contraseña solo se escribe, nunca se lee.
contextBridge.exposeInMainWorld('api', {})
