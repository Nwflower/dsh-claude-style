/**
 * Serving the files a plugin ships beside its code: one static file per request,
 * and the content-hashed assets a build routed rather than inlined.
 */
import { readFileSync, watch, type FSWatcher } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'
import type { DshContext, DshRequest, DshResponse } from './dsh'

/** The build's asset manifest inside the assets directory: which names exist, their type and their storage. */
const ASSETS_MANIFEST = 'manifest.json'
const RAW_LIMIT = 64
/** How many decompressed assets are held: the sheets a client asks for again, with room for a rebuild's new names without keeping every name a rebuild ever made. */
const UNPRESSED_LIMIT = 32
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'
const ACCEPT_BROTLI = /\bbr\b/
const FALLBACK_RETRY_MIN_MS = 50
const FALLBACK_RETRY_MAX_MS = 2000

interface ManifestAsset {
  type: string
  encoding: string | null
}

interface ManifestSnapshot {
  raw: string
  assets: Record<string, ManifestAsset> | undefined
}

type WatchState =
  | { kind: 'pending' }
  | { kind: 'active', watcher: FSWatcher }
  | { kind: 'fallback', retryAt: number, backoffMs: number }
  | { kind: 'disposed' }

type ManifestState =
  | { kind: 'dirty', snapshot: ManifestSnapshot | null }
  | { kind: 'absent' }
  | { kind: 'loaded', snapshot: ManifestSnapshot }

function closeQuietly(watcher: FSWatcher) {
  try {
    watcher.close()
  } catch {
    // Closing an already-closing or failed watcher must not disrupt fallback or teardown (D12).
  }
}

function isNotFound(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

function isTransientReadError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES'
}

function readFileOrNull(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch (error) {
    // Missing optional drop-in or retired asset file is a normal 404, not a fault (D12).
    if (isNotFound(error)) return null
    throw error
  }
}

function readAssetOrNull(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch (error) {
    if (isNotFound(error) || isTransientReadError(error)) return null
    throw error
  }
}

const IS_WIN32 = process.platform === 'win32'

function sameEntry(a: string, b: string): boolean {
  return a === b || (IS_WIN32 && a.toLowerCase() === b.toLowerCase())
}

function deleteCacheKey(cache: Map<string, Buffer>, key: string) {
  if (cache.delete(key) || !IS_WIN32) return
  const lower = key.toLowerCase()
  for (const existing of cache.keys()) {
    if (existing.toLowerCase() === lower) {
      cache.delete(existing)
      return
    }
  }
}

function decodeWatchName(filename: string | Buffer | null): string | null {
  if (filename == null) return null
  return typeof filename === 'string' ? filename : filename.toString('utf8')
}

export function createStaticFiles(ctx: DshContext, packageName: string, assetsDir: string) {
  const resolvedDir = resolve(assetsDir)
  const parentDir = dirname(resolvedDir)
  const assetsName = basename(resolvedDir)
  const manifestPath = join(resolvedDir, ASSETS_MANIFEST)
  let watchState: WatchState = { kind: 'pending' }
  let parentWatcher: FSWatcher | null = null
  let manifestState: ManifestState = { kind: 'dirty', snapshot: null }
  const rawCache = new Map<string, Buffer>()
  /** The decompressed payload of each brotli-stored asset served to a client that cannot take it. */
  const unpressed = new Map<string, Buffer>()

  function markDirty(dropSnapshot = false) {
    if (dropSnapshot) {
      manifestState = { kind: 'dirty', snapshot: null }
    } else if (manifestState.kind === 'loaded') {
      manifestState = { kind: 'dirty', snapshot: manifestState.snapshot }
    } else if (manifestState.kind === 'absent') {
      manifestState = { kind: 'dirty', snapshot: null }
    }
  }

  function clearCaches() {
    rawCache.clear()
    unpressed.clear()
  }

  function evictAsset(name: string) {
    deleteCacheKey(rawCache, join(resolvedDir, name))
    if (name.endsWith('.br') || (IS_WIN32 && name.toLowerCase().endsWith('.br'))) {
      deleteCacheKey(unpressed, name.slice(0, -3))
    }
  }

  function dropWatcher(target: FSWatcher) {
    if (watchState.kind !== 'active' || watchState.watcher !== target) return
    watchState = { kind: 'pending' }
    clearCaches()
    markDirty(true)
    closeQuietly(target)
  }

  function attachParentWatcher() {
    if (parentWatcher !== null || watchState.kind === 'disposed' || parentDir === resolvedDir) return
    let watcher: FSWatcher
    try {
      watcher = watch(parentDir, { persistent: false }, (_eventType, filename: string | Buffer | null) => {
        if (watchState.kind === 'disposed' || parentWatcher !== watcher) return
        const name = decodeWatchName(filename)
        if (name !== null && !sameEntry(name, assetsName)) return
        clearCaches()
        if (watchState.kind === 'active') dropWatcher(watchState.watcher)
        else {
          if (watchState.kind === 'fallback') watchState = { kind: 'pending' }
          markDirty(true)
        }
      })
    } catch {
      return
    }
    watcher.unref?.()
    const release = () => {
      if (parentWatcher !== watcher) return
      parentWatcher = null
      closeQuietly(watcher)
    }
    watcher.on('error', release)
    watcher.on('close', release)
    parentWatcher = watcher
  }

  function onWatchEvent(target: FSWatcher, filename: string | Buffer | null) {
    if (watchState.kind !== 'active' || watchState.watcher !== target) return
    const name = decodeWatchName(filename)
    if (name === null) {
      clearCaches()
      markDirty()
      return
    }
    // Windows ReadDirectoryChangesW emits the removed watched directory as a full `\\?\...` path
    // in a tight loop; closing immediately stops the spin and re-attaches once recreated.
    if (name.includes('\\') || name.includes('/')) {
      dropWatcher(target)
      return
    }
    if (sameEntry(name, ASSETS_MANIFEST)) {
      markDirty()
      return
    }
    evictAsset(name)
  }

  function attachWatcher() {
    if (watchState.kind === 'disposed' || watchState.kind === 'active') return
    if (watchState.kind === 'fallback' && Date.now() < watchState.retryAt) return
    attachParentWatcher()
    let watcher: FSWatcher
    try {
      watcher = watch(resolvedDir, { persistent: false }, (_eventType, filename) => {
        onWatchEvent(watcher, filename)
      })
    } catch (error) {
      clearCaches()
      if (isNotFound(error)) {
        watchState = { kind: 'pending' }
        return
      }
      const prevFallback = watchState.kind === 'fallback' ? watchState : null
      const backoffMs = prevFallback !== null
        ? Math.min(prevFallback.backoffMs * 2, FALLBACK_RETRY_MAX_MS)
        : FALLBACK_RETRY_MIN_MS
      watchState = { kind: 'fallback', retryAt: Date.now() + backoffMs, backoffMs }
      if (prevFallback === null) {
        ctx.logger?.warn?.(`${packageName}: failed to watch lib/assets: ${(error as { message?: string } | null)?.message ?? String(error)}`)
      }
      return
    }
    watcher.unref?.()
    watcher.on('error', () => { dropWatcher(watcher) })
    watcher.on('close', () => { dropWatcher(watcher) })
    watchState = { kind: 'active', watcher }
  }

  function writeBody(res: DshResponse, method: string, headers: Record<string, string>, payload: Buffer | null) {
    if (payload === null) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, {
      ...headers,
      'content-length': String(payload.byteLength),
    })
    res.end(method === 'HEAD' ? undefined : payload)
  }

  /** Send a file, or an already held body; HEAD omits the payload. */
  function sendFile(res: DshResponse, method: string, path: string, headers: Record<string, string>, body: Buffer | null = null) {
    // Read per request when no buffer is given: the files are small, and an
    // in-place edit or newly dropped font shows up on reload without restarting the host.
    writeBody(res, method, headers, body ?? readFileOrNull(path))
  }

  /** The build's asset manifest, or undefined when the build has not run. */
  function readManifest(): Record<string, ManifestAsset> | undefined {
    if (watchState.kind === 'disposed') return undefined
    if (watchState.kind === 'active') {
      if (manifestState.kind === 'loaded') return manifestState.snapshot.assets
      if (manifestState.kind === 'absent') return undefined
    }
    if (watchState.kind === 'pending' || watchState.kind === 'fallback') attachWatcher()
    else attachParentWatcher()
    const previous = manifestState.kind === 'dirty' ? manifestState.snapshot : null
    try {
      const rawText = readFileSync(manifestPath, 'utf8')
      if (previous !== null && rawText === previous.raw) {
        manifestState = watchState.kind === 'active'
          ? { kind: 'loaded', snapshot: previous }
          : { kind: 'dirty', snapshot: previous }
        return previous.assets
      }
      const parsed = JSON.parse(rawText) as { assets?: unknown }
      const raw = parsed.assets
      const assets = raw !== null && typeof raw === 'object' ? raw as Record<string, ManifestAsset> : undefined
      clearCaches()
      const snapshot: ManifestSnapshot = { raw: rawText, assets }
      manifestState = watchState.kind === 'active'
        ? { kind: 'loaded', snapshot }
        : { kind: 'dirty', snapshot }
      return assets
    } catch (error) {
      clearCaches()
      if (isNotFound(error)) {
        manifestState = watchState.kind === 'active'
          ? { kind: 'absent' }
          : { kind: 'dirty', snapshot: null }
        return undefined
      }
      manifestState = { kind: 'dirty', snapshot: null }
      // An unreadable or partial manifest warns and answers 404 rather than failing the route (D12).
      ctx.logger?.warn?.(`${packageName}: lib/assets/${ASSETS_MANIFEST} is unreadable: ${(error as { message?: string } | null)?.message ?? String(error)}`)
      return undefined
    }
  }

  function readCachedRaw(stored: string): Buffer | null {
    if (watchState.kind !== 'active') return readAssetOrNull(stored)
    const cached = rawCache.get(stored)
    if (cached !== undefined) return cached
    const body = readAssetOrNull(stored)
    if (body === null) return null
    if (rawCache.size >= RAW_LIMIT) rawCache.clear()
    rawCache.set(stored, body)
    return body
  }

  /**
   * Serve a manifest-declared asset from the watched cache so steady-state
   * requests avoid per-request filesystem stats while rebuilds invalidate
   * asynchronously. Only manifest names are reachable; other paths return false.
   */
  function sendAsset(req: DshRequest, res: DshResponse, name: string) {
    const assets = readManifest()
    if (assets === undefined || !Object.hasOwn(assets, name)) return false
    const asset = assets[name]
    if (asset === null || typeof asset !== 'object' || typeof asset.type !== 'string') return false
    const method = req.method ?? 'GET'
    if (asset.encoding !== 'br') {
      writeBody(res, method, {
        'content-type': asset.type,
        'cache-control': IMMUTABLE_CACHE_CONTROL,
      }, readCachedRaw(join(resolvedDir, name)))
      return true
    }
    if (ACCEPT_BROTLI.test(req.headers['accept-encoding'] ?? '')) {
      writeBody(res, method, {
        'content-type': asset.type,
        'cache-control': IMMUTABLE_CACHE_CONTROL,
        'content-encoding': 'br',
      }, readCachedRaw(join(resolvedDir, `${name}.br`)))
      return true
    }
    // A client that does not take brotli: the sheet is decompressed, so it
    // is served rather than missing. Cached only while watched so fallback
    // reads never serve stale bytes after an in-place asset overwrite.
    const watchActive = watchState.kind === 'active'
    let body = watchActive ? unpressed.get(name) : undefined
    if (body === undefined) {
      const stored = join(resolvedDir, `${name}.br`)
      const compressed = readCachedRaw(stored)
      if (compressed === null) {
        res.writeHead(404)
        res.end()
        return true
      }
      try {
        body = brotliDecompressSync(compressed)
      } catch (error) {
        deleteCacheKey(rawCache, stored)
        ctx.logger?.warn?.(`${packageName}: lib/assets/${name}.br is unreadable: ${(error as { message?: string } | null)?.message ?? String(error)}`)
        res.writeHead(404)
        res.end()
        return true
      }
      if (watchActive) {
        if (unpressed.size >= UNPRESSED_LIMIT) unpressed.clear()
        unpressed.set(name, body)
      }
    }
    writeBody(res, method, {
      'content-type': asset.type,
      'cache-control': IMMUTABLE_CACHE_CONTROL,
    }, body)
    return true
  }

  function dispose() {
    const active = watchState.kind === 'active' ? watchState.watcher : null
    const parent = parentWatcher
    parentWatcher = null
    watchState = { kind: 'disposed' }
    manifestState = { kind: 'dirty', snapshot: null }
    clearCaches()
    if (active !== null) closeQuietly(active)
    if (parent !== null) closeQuietly(parent)
  }

  return { sendFile, sendAsset, dispose }
}
