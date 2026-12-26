/**
 * Shared shipped-plus-cached remote JSON document store used by the peak-rate catalog
 * and official price snapshot routes.
 */
import { PACKAGE_NAME } from '@dsh-claude-style/contracts/package'
import { join } from 'node:path'
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { combineSignals, fiberSignalOf, tryRunFiberTask } from '@dsh-claude-style/engine/node/fiber-lifecycle'
import { cachePath, packageRoot, readJsonDocument, writeJsonDocument } from './paths.js'
import { createRefreshLoop } from './refresh-loop.js'

const FETCH_TIMEOUT_MS = 10_000
const DEFAULT_REFRESH_MS = 24 * 60 * 60 * 1000
const DEFAULT_IDLE_MS = 48 * 60 * 60 * 1000

interface CacheDocument {
  fetchedAt?: unknown
  document?: unknown
}

interface RemoteDocumentOptions<T> {
  shippedFile: string
  cacheFileName: string
  cacheLabel: string
  sourceLabel: string
  invalidShippedMessage: string
  missingSourceMessage: string
  urls: readonly string[]
  headers?: Record<string, string>
  parse(raw: unknown): T | null
  isOlder(cached: T, shipped: T, paths: { cacheFile: string, shippedFile: string }): boolean
  hasChanged?(previous: T | null, next: T): boolean
}

interface RemoteDocumentStore<T> {
  ensure(): void
  refresh(): Promise<boolean>
  read(): { document: T | null, fetchedAt?: string, origin: 'remote' | 'bundled' }
  current(): T | null
  onChange(listener: () => void): () => void
  dispose(): void
}

function validTimestamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

export function createRemoteDocumentStore<T>(ctx: DshContext, options: RemoteDocumentOptions<T>): RemoteDocumentStore<T> {
  const shippedFile = join(packageRoot(), 'lib', options.shippedFile)
  const cacheFile = cachePath(ctx, options.cacheFileName)

  let document: T | null = null
  let origin: 'remote' | 'bundled' = 'bundled'
  let fetchedAt = 0
  let loaded = false
  let inFlight: AbortController | null = null
  let disposed = false
  const listeners = new Set<() => void>()
  const warn = (message: string) => ctx.logger?.warn?.(message)

  function load(): void {
    if (loaded) return
    loaded = true
    const shipped = options.parse(readJsonDocument(ctx, shippedFile, `lib/${options.shippedFile}`))
    if (shipped === null) warn(`${PACKAGE_NAME}: lib/${options.shippedFile} ${options.invalidShippedMessage}`)
    const stored = readJsonDocument(ctx, cacheFile, options.cacheLabel)
    if (stored !== null && typeof stored === 'object') {
      const entry = stored as CacheDocument
      const parsed = options.parse(entry.document)
      if (parsed !== null && (shipped === null || !options.isOlder(parsed, shipped, { cacheFile, shippedFile }))) {
        document = parsed
        fetchedAt = validTimestamp(entry.fetchedAt)
        return
      }
    }
    document = shipped
  }

  async function fetchOne(url: string): Promise<T | null> {
    const controller = new AbortController()
    inFlight = controller
    const signal = combineSignals(controller.signal, fiberSignalOf(ctx)) ?? controller.signal
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    try {
      const response = await fetch(url, options.headers === undefined ? { signal } : { signal, headers: options.headers })
      if (!response.ok) {
        warn(`${PACKAGE_NAME}: ${options.sourceLabel} ${url} answered ${response.status}`)
        return null
      }
      const parsed = options.parse(await response.json())
      if (parsed === null) warn(`${PACKAGE_NAME}: ${options.sourceLabel} ${url} answered an invalid document`)
      return parsed
    } finally {
      clearTimeout(timeout)
      if (inFlight === controller) inFlight = null
    }
  }

  async function fetchDocument(): Promise<boolean> {
    const outcome = await tryRunFiberTask(ctx, async () => {
      let next: T | null = null
      for (const url of options.urls) {
        if (disposed || fiberSignalOf(ctx)?.aborted === true) return false
        try {
          next = await fetchOne(url)
        } catch (error) {
          // An unreachable mirror falls through to the next URL while keeping the held document (D12).
          warn(`${PACKAGE_NAME}: ${options.sourceLabel} ${url} unreachable: ${(error as { message?: string }).message}`)
        }
        if (next !== null) break
      }
      if (next === null) {
        warn(`${PACKAGE_NAME}: ${options.missingSourceMessage}`)
        return false
      }
      if (disposed || fiberSignalOf(ctx)?.aborted === true) return false
      const changed = options.hasChanged === undefined ? true : options.hasChanged(document, next)
      document = next
      origin = 'remote'
      fetchedAt = Date.now()
      writeJsonDocument(ctx, cacheFile, options.cacheLabel, { fetchedAt, document: next })
      if (changed) for (const listener of listeners) listener()
      return true
    })
    return outcome === true
  }

  const loop = createRefreshLoop({
    refreshMs: DEFAULT_REFRESH_MS,
    idleMs: DEFAULT_IDLE_MS,
    fetch: fetchDocument,
    fetchedAt: () => fetchedAt,
    disposed: () => disposed,
  })

  return {
    ensure() {
      load()
      loop.ensure()
    },
    refresh: loop.refresh,
    read() {
      loop.refreshIfStale()
      return {
        document,
        ...(fetchedAt > 0 ? { fetchedAt: new Date(fetchedAt).toISOString() } : {}),
        origin,
      }
    },
    current() {
      return document
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      disposed = true
      loop.stop()
      listeners.clear()
      if (inFlight !== null) {
        inFlight.abort()
        inFlight = null
      }
    },
  }
}
