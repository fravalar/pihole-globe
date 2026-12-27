import type {
  ClientStat,
  FeedEvent,
  FeedSource,
  PreloadApi,
  Summary,
  TopDomain,
} from '@shared/types'

/** FeedSource sobre `window.api` (preload de Electron): el main hace el sondeo y empuja los eventos. */
export class IpcFeed implements FeedSource {
  constructor(private readonly api: PreloadApi) {}

  start(onEvent: (e: FeedEvent) => void): () => void {
    const off = this.api.onFeedEvent(onEvent)
    void this.api.startFeed()
    return () => {
      off()
      void this.api.stopFeed()
    }
  }

  summary(): Promise<Summary> {
    return this.api.summary()
  }
  topBlocked(limit: number): Promise<TopDomain[]> {
    return this.api.topBlocked(limit)
  }
  topAllowed(limit: number): Promise<TopDomain[]> {
    return this.api.topAllowed(limit)
  }
  clients(limit: number): Promise<ClientStat[]> {
    return this.api.clients(limit)
  }
}
