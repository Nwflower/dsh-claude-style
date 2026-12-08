/**
 * The official price snapshot store: prefers a disk cache at least as new as the
 * packaged copy and refreshes daily from the repository.
 */
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import type { PriceDocument } from '@dsh-claude-style/contracts/prices'
import { parsePriceDocument } from './prices-document.js'
import { createRemoteDocumentStore } from './remote-document.js'

const PRICES_FILE = 'prices.json'
const PRICES_URLS = [
  'https://cdn.jsdelivr.net/gh/Nwflower/dsh-claude-style@master/packages/host/data/prices.json',
  'https://raw.githubusercontent.com/Nwflower/dsh-claude-style@master/packages/host/data/prices.json',
]

interface PricesPayload {
  document: PriceDocument | null
  fetchedAt?: string
  origin: 'remote' | 'bundled'
}

/** What the store hands the session-cost fold. */
export interface PriceStore {
  ensure(): void
  refresh(): Promise<boolean>
  document(): PriceDocument | null
  /** Changes whenever the table is replaced, so priced state can be discarded. */
  version(): string
  payload(): PricesPayload
  onChange(listener: () => void): () => void
  dispose(): void
}

export function createPrices(ctx: DshContext): PriceStore {
  const store = createRemoteDocumentStore<PriceDocument>(ctx, {
    shippedFile: PRICES_FILE,
    cacheFileName: 'prices.json',
    cacheLabel: 'price cache',
    sourceLabel: 'price source',
    invalidShippedMessage: 'is not a price snapshot this build understands',
    missingSourceMessage: 'no price source answered a document this build understands; keeping the current one',
    urls: PRICES_URLS,
    headers: { accept: 'application/json' },
    parse: parsePriceDocument,
    isOlder: (cached, shipped) => cached.updatedAt < shipped.updatedAt,
    hasChanged: (previous, next) => previous === null || next.updatedAt !== previous.updatedAt || next.capturedAt !== previous.capturedAt,
  })

  return {
    ensure: store.ensure,
    refresh: store.refresh,
    document: () => store.read().document,
    version() {
      const current = store.current()
      return current === null ? '' : `${current.updatedAt}:${current.capturedAt ?? ''}`
    },
    payload: store.read,
    onChange: store.onChange,
    dispose: store.dispose,
  }
}
