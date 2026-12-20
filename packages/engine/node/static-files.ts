/**
 * Serving the files a plugin ships beside its code: one static file per request,
 * and the content-hashed assets a build routed rather than inlined.
 */
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'
import type { DshContext, DshRequest, DshResponse } from './dsh'

/** The build's asset manifest inside the assets directory: which names exist, their type and their storage. */
const ASSETS_MANIFEST = 'manifest.json'
const RAW_LIMIT = 64
/** How many decompressed assets are held: the sheets a client asks for again, with room for a rebuild's new names without keeping every name a rebuild ever made. */
const UNPRESSED_LIMIT = 32
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'
const FILE_CACHE_LIMIT = 32
const ACCEPT_BROTLI = /(?:^|,)\s*br\s*(?:;\s*q\s*=\s*([0-9.]+)\s*)?(?:,|$)/i

function acceptsBrotli(header: string | undefined): boolean {
  if (header === undefined || header === '') return false
  const match = ACCEPT_BROTLI.exec(header)
  if (match === null) return false
  if (match[1] === undefined) return true
  const quality = Number(match[1])
  return Number.isFinite(quality) && quality > 0
}

function lruSet<K, V>(cache: Map<K, V>, key: K, value: V, limit: number) {
  if (cache.has(key)) cache.delete(key)
  else if (cache.size >= limit) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, value)
}

interface ManifestAsset {
  type: string
  encoding: string | null
}

interface ManifestSnapshot {
  mtimeMs: number
  ctimeMs: number
  size: number
  assets: Record<string, ManifestAsset> | undefined
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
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

export function createStaticFiles(ctx: DshContext, packageName: string, assetsDir: string) {
  const manifestPath = join(assetsDir, ASSETS_MANIFEST)
  let manifestCache: ManifestSnapshot | null = null
  const rawCache = new Map<string, Buffer>()
  /** The decompressed payload of each brotli-stored asset served to a client that cannot take it. */
  const unpressed = new Map<string, Buffer>()
  const fileCache = new Map<string, { mtimeMs: number, ctimeMs: number, size: number, body: Buffer }>()

  function readCachedFile(path: string): Buffer | null {
    try {
      const stat = statSync(path)
      const cached = fileCache.get(path)
      if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.ctimeMs === stat.ctimeMs && cached.size === stat.size) {
        fileCache.delete(path)
        fileCache.set(path, cached)
        return cached.body
      }
      const body = readFileSync(path)
      lruSet(fileCache, path, { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, body }, FILE_CACHE_LIMIT)
      return body
    } catch (error) {
      fileCache.delete(path)
      if (isNotFound(error)) return null
      throw error
    }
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
    writeBody(res, method, headers, body ?? readCachedFile(path))
  }

  /** The build's asset manifest, or undefined when the build has not run. */
  function readManifest(): Record<string, ManifestAsset> | undefined {
    try {
      const stat = statSync(manifestPath)
      if (
        manifestCache !== null
        && stat.mtimeMs === manifestCache.mtimeMs
        && stat.ctimeMs === manifestCache.ctimeMs
        && stat.size === manifestCache.size
      ) {
        return manifestCache.assets
      }
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as { assets?: unknown }
      const raw = parsed.assets
      const assets = raw !== null && typeof raw === 'object' ? raw as Record<string, ManifestAsset> : undefined
      rawCache.clear()
      unpressed.clear()
      manifestCache = { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, assets }
      return assets
    } catch (error) {
      manifestCache = null
      rawCache.clear()
      unpressed.clear()
      // A missing manifest means the build has not run; an unreadable or partial
      // one warns once per request and answers 404 rather than failing the route (D12).
      if (!isNotFound(error)) {
        ctx.logger?.warn?.(`${packageName}: lib/assets/${ASSETS_MANIFEST} is unreadable: ${(error as { message?: string } | null)?.message ?? String(error)}`)
      }
      return undefined
    }
  }

  function readCachedRaw(stored: string): Buffer | null {
    const cached = rawCache.get(stored)
    if (cached !== undefined) {
      rawCache.delete(stored)
      rawCache.set(stored, cached)
      return cached
    }
    const body = readFileOrNull(stored)
    if (body === null) return null
    lruSet(rawCache, stored, body, RAW_LIMIT)
    return body
  }

  /**
   * Stat-check the manifest per request so rebuilds appear without restart while
   * repeated asset requests avoid re-reading and re-parsing. Only manifest names
   * are reachable; other paths return false.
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
      }, readCachedRaw(join(assetsDir, name)))
      return true
    }
    if (acceptsBrotli(req.headers['accept-encoding'])) {
      writeBody(res, method, {
        'content-type': asset.type,
        'cache-control': IMMUTABLE_CACHE_CONTROL,
        'content-encoding': 'br',
        vary: 'accept-encoding',
      }, readCachedRaw(join(assetsDir, `${name}.br`)))
      return true
    }
    // A client that does not take brotli: the sheet is decompressed, so it
    // is served rather than missing. Cached: the same few sheets are asked
    // for again on every reload of a page that never got them compressed.
    let body = unpressed.get(name)
    if (body !== undefined) {
      unpressed.delete(name)
      unpressed.set(name, body)
    } else {
      const compressed = readCachedRaw(join(assetsDir, `${name}.br`))
      if (compressed === null) {
        res.writeHead(404)
        res.end()
        return true
      }
      body = brotliDecompressSync(compressed)
      lruSet(unpressed, name, body, UNPRESSED_LIMIT)
    }
    writeBody(res, method, {
      'content-type': asset.type,
      'cache-control': IMMUTABLE_CACHE_CONTROL,
      vary: 'accept-encoding',
    }, body)
    return true
  }

  function dispose() {
    manifestCache = null
    rawCache.clear()
    unpressed.clear()
    fileCache.clear()
  }

  return { sendFile, sendAsset, dispose }
}
