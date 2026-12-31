import type { HostSessionsService, HostSubagentEntry, HostTokenUsageProjection } from './services'

/** The shared list and control-stream projections in the 0.4.1 host (D3). External entries have no local session. */
export interface CatalogChild extends HostSubagentEntry {
  mode?: string
  createdAt?: number
}

export interface ChildProjection {
  state?: 'idle' | 'loading' | 'ready' | 'migration-required' | 'error'
  values?: {
    subagentCatalog?: CatalogChild[]
    tokenUsage?: HostTokenUsageProjection
  }
}

export interface CatalogSessions extends HostSessionsService {
  refreshProjections?(sessionId: string): Promise<void>
}
