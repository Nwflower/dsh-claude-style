/**
 * The peak / off-peak catalog store: prefers a disk cache at least as new as the
 * packaged snapshot and refreshes daily from the repository.
 */
import { statSync } from 'node:fs'
import type { PeakCatalog, RateProfile } from '@dsh-claude-style/contracts/peakrate'
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { parseCatalog } from './peakrate-catalog.js'
import { createRemoteDocumentStore } from './remote-document.js'

const PEAKRATE_CATALOG_FILE = 'peakrate-catalog.json'
const PEAKRATE_CATALOG_URLS = [
  'https://cdn.jsdelivr.net/gh/Nwflower/dsh-claude-style@master/packages/host/data/peakrate-catalog.json',
  'https://raw.githubusercontent.com/Nwflower/dsh-claude-style@master/packages/host/data/peakrate-catalog.json',
]

interface PeakRatePayload {
  profiles: RateProfile[]
  updatedAt?: string
  fetchedAt?: string
  origin: 'remote' | 'bundled'
}

interface PeakRateStore {
  ensure(): void
  refresh(): Promise<boolean>
  payload(): PeakRatePayload
  dispose(): void
}

export function createPeakRate(ctx: DshContext): PeakRateStore {
  const store = createRemoteDocumentStore<PeakCatalog>(ctx, {
    shippedFile: PEAKRATE_CATALOG_FILE,
    cacheFileName: 'peakrate.json',
    cacheLabel: 'peak rate cache',
    sourceLabel: 'peak rate source',
    invalidShippedMessage: 'is not a catalog this build understands',
    missingSourceMessage: 'no peak rate source answered; keeping the current catalog',
    urls: PEAKRATE_CATALOG_URLS,
    parse: parseCatalog,
    isOlder(cached, shipped, { cacheFile, shippedFile }) {
      if (cached.updatedAt !== undefined && shipped.updatedAt !== undefined) return cached.updatedAt < shipped.updatedAt
      return statSync(cacheFile).mtimeMs < statSync(shippedFile).mtimeMs
    },
  })

  return {
    ensure: store.ensure,
    refresh: store.refresh,
    payload() {
      const { document, fetchedAt, origin } = store.read()
      return {
        profiles: document?.profiles ?? [],
        ...(document?.updatedAt === undefined ? {} : { updatedAt: document.updatedAt }),
        ...(fetchedAt === undefined ? {} : { fetchedAt }),
        origin,
      }
    },
    dispose: store.dispose,
  }
}
