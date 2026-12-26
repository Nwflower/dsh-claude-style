/** Storage size accounting and oldest-first pruning for workspace rewind checkpoints. */
import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, readFile as readFileAsync, readlink, rename, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { missing, sameDir } from './paths.js'
import { RewindSweep } from './session-rewind-maintenance.js'
import { gitWorkspace, listReachableObjects, type GitRepository, type GitWorkspace } from './session-rewind-git.js'

async function removeTemporary(temporary: string, error: unknown): Promise<void> {
  try { await unlink(temporary) } catch (cleanup) {
    if (!missing(cleanup)) throw new AggregateError([error, cleanup], 'session rewind: temporary cleanup failed')
  }
}

/** D111. Publish complete documents only. On Windows a short-lived reader can prevent replacement. */
export async function writeRewindDocument(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, text, { flag: 'wx', mode: 0o600 })
    for (let wait = 16; ; wait *= 2) {
      try {
        await rename(temporary, path)
        return
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (process.platform !== 'win32' || wait > 512 || !['EBUSY', 'EACCES', 'EPERM'].includes(code ?? '')) throw error
        await delay(wait)
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await removeTemporary(temporary, error)
    throw error
  }
}

export type Capture =
  | { kind: 'absent' }
  | { kind: 'file'; hash: string; mode: number }
  | { kind: 'symlink'; target: string; directory: boolean }
  | { kind: 'oversized' | 'unsupported' }

interface StoredGitRef extends GitRepository {
  beforeTree: string
}

interface StoredCaptureRef {
  kind: string
  hash?: string
}

interface PrunableCheckpoint {
  sessionId: string
  turn: number
  createdAt: number
  storage?: string
  git: StoredGitRef | null
  captures: Record<string, StoredCaptureRef>
}

export interface ProtectedTree {
  workspace: GitWorkspace
  tree: string
}

interface PruneOptions {
  storageDir: string
  defaultStorageDir: string
  limitBytes: number
  checkpoints: Record<string, PrunableCheckpoint[]>
  protectedTrees: readonly ProtectedTree[]
  protectedCheckpoints?: readonly PrunableCheckpoint[]
  /** Stops the sweep before its next deletion; what it already removed or evicted stands. */
  signal?: AbortSignal
  sweep?: RewindSweep
  warn: (message: string) => void
}

interface PruneResult {
  changed: boolean
  bytes: number
}

const HEX2_RE = /^[0-9a-f]{2}$/i
const HEX38_RE = /^[0-9a-f]{38}$/i
const PRUNE_TARGET_RATIO = 0.85

async function dirSize(dir: string, signal?: AbortSignal): Promise<number> {
  signal?.throwIfAborted()
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (missing(error)) return 0
    throw error
  }
  let total = 0
  for (const entry of entries) {
    signal?.throwIfAborted()
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      total += await dirSize(full, signal)
    } else if (entry.isFile()) {
      try {
        total += (await lstat(full)).size
      } catch (error) {
        if (!missing(error)) throw error
      }
    }
  }
  return total
}

/** Measure total bytes stored under objects/ and captures/ in one rewind storage directory. */
export async function measureRewindStorage(storageDir: string, signal?: AbortSignal): Promise<number> {
  const [objectsBytes, capturesBytes] = await Promise.all([
    dirSize(join(storageDir, 'objects'), signal),
    dirSize(join(storageDir, 'captures'), signal),
  ])
  return objectsBytes + capturesBytes
}

async function pruneCaptures(
  storageDir: string,
  referencedHashes: ReadonlySet<string>,
  sweep: RewindSweep,
): Promise<void> {
  const capturesDir = join(storageDir, 'captures')
  let entries
  try {
    entries = await readdir(capturesDir, { withFileTypes: true })
  } catch (error) {
    if (missing(error)) return
    throw error
  }
  for (const entry of entries) {
    if (!entry.isFile() || referencedHashes.has(entry.name)) continue
    try {
      await sweep.remove(join(capturesDir, entry.name))
    } catch (error) {
      if (!missing(error)) throw error
    }
  }
}

async function pruneLooseObjects(
  storageDir: string,
  reachable: ReadonlySet<string>,
  sweep: RewindSweep,
): Promise<void> {
  const objectsDir = join(storageDir, 'objects')
  let buckets
  try {
    buckets = await readdir(objectsDir, { withFileTypes: true })
  } catch (error) {
    if (missing(error)) return
    throw error
  }
  for (const bucket of buckets) {
    sweep.signal.throwIfAborted()
    if (!bucket.isDirectory() || !HEX2_RE.test(bucket.name)) continue
    const bucketDir = join(objectsDir, bucket.name)
    let entries
    try {
      entries = await readdir(bucketDir, { withFileTypes: true })
    } catch (error) {
      if (missing(error)) continue
      throw error
    }
    let remaining = 0
    for (const entry of entries) {
      if (!entry.isFile() || !HEX38_RE.test(entry.name)) {
        remaining++
        continue
      }
      const oid = (bucket.name + entry.name).toLowerCase()
      if (reachable.has(oid)) {
        remaining++
        continue
      }
      try {
        await sweep.remove(join(bucketDir, entry.name))
      } catch (error) {
        if (!missing(error)) throw error
      }
    }
    if (remaining === 0) {
      try {
        await sweep.remove(bucketDir, true)
      } catch (error) {
        const code = (error as { code?: unknown }).code
        if (code !== 'ENOENT' && code !== 'ENOTEMPTY' && code !== 'EEXIST') throw error
      }
    }
  }
}

async function collectGarbage(
  storageDir: string,
  defaultStorageDir: string,
  checkpoints: Record<string, PrunableCheckpoint[]>,
  protectedTrees: readonly ProtectedTree[],
  protectedCheckpoints: readonly PrunableCheckpoint[],
  sweep: RewindSweep,
  warn: (message: string) => void,
): Promise<void> {
  const referencedCaptures = new Set<string>()
  const gitGroups = new Map<string, { workspace: GitWorkspace, trees: Set<string> }>()
  const addTree = (workspace: GitWorkspace, tree: string) => {
    const key = workspace.root + '\0' + workspace.gitDir + '\0' + workspace.repositoryObjects
    let group = gitGroups.get(key)
    if (group === undefined) {
      group = { workspace, trees: new Set() }
      gitGroups.set(key, group)
    }
    group.trees.add(tree)
  }
  for (const rows of [...Object.values(checkpoints), protectedCheckpoints]) {
    for (const checkpoint of rows) {
      if (!sameDir(checkpoint.storage ?? defaultStorageDir, storageDir)) continue
      for (const capture of Object.values(checkpoint.captures)) {
        if (capture.kind === 'file' && typeof capture.hash === 'string') referencedCaptures.add(capture.hash)
      }
      if (checkpoint.git !== null) {
        addTree(gitWorkspace(checkpoint.git, storageDir), checkpoint.git.beforeTree)
      }
    }
  }
  for (const entry of protectedTrees) {
    if (sameDir(entry.workspace.objects, join(storageDir, 'objects'))) addTree(entry.workspace, entry.tree)
  }
  const { signal } = sweep
  await pruneCaptures(storageDir, referencedCaptures, sweep)

  const reachable = new Set<string>()
  let allResolved = true
  for (const group of gitGroups.values()) {
    try {
      const found = await listReachableObjects(group.workspace, [...group.trees], signal)
      for (const oid of found) reachable.add(oid)
    } catch (error) {
      signal?.throwIfAborted()
      allResolved = false
      const detail = error instanceof Error ? error.message : String(error)
      warn('skipping loose-object GC while repository is unavailable: ' + detail)
      break
    }
  }
  if (allResolved) await pruneLooseObjects(storageDir, reachable, sweep)
}

/** Evict oldest checkpoints and unreachable objects until storage sits within limitBytes or the signal aborts. */
export async function pruneRewindStorage(options: PruneOptions): Promise<PruneResult> {
  const result: PruneResult = { changed: false, bytes: 0 }
  const sweep = options.sweep ?? new RewindSweep(options.signal ?? new AbortController().signal)
  try {
    await sweepStorage(options, result, sweep)
  } catch (error) {
    // An interrupted sweep is a normal stop: its result still reports the evictions the caller must save.
    if (error !== sweep.signal.reason) throw error
  }
  return result
}

async function sweepStorage(options: PruneOptions, result: PruneResult, sweep: RewindSweep): Promise<void> {
  const { storageDir, defaultStorageDir, limitBytes, checkpoints, protectedTrees, protectedCheckpoints = [], warn } = options
  const collect = () => collectGarbage(storageDir, defaultStorageDir, checkpoints, protectedTrees, protectedCheckpoints, sweep, warn)
  const measure = async () => { result.bytes = await measureRewindStorage(storageDir, sweep.signal) }
  await measure()
  if (result.bytes <= limitBytes) return

  await collect()
  await measure()
  if (result.bytes <= limitBytes) return

  const targetBytes = Math.floor(limitBytes * PRUNE_TARGET_RATIO)
  const owned: PrunableCheckpoint[] = []
  for (const rows of Object.values(checkpoints)) {
    for (const checkpoint of rows) {
      if (sameDir(checkpoint.storage ?? defaultStorageDir, storageDir)) owned.push(checkpoint)
    }
  }
  owned.sort((left, right) => left.createdAt - right.createdAt)
  const newest = owned.at(-1)
  const protectedSet = new Set(protectedTrees.map(entry => entry.tree))
  const evictable = owned.filter((checkpoint) => {
    if (checkpoint === newest || protectedCheckpoints.includes(checkpoint)) return false
    if (checkpoint.git !== null && protectedSet.has(checkpoint.git.beforeTree)) return false
    return true
  })

  let cursor = 0
  while (result.bytes > targetBytes && cursor < evictable.length) {
    sweep.signal.throwIfAborted()
    const remaining = evictable.length - cursor
    const batchSize = Math.max(1, Math.ceil(remaining / 4))
    const victims = new Set(evictable.slice(cursor, cursor + batchSize))
    cursor += batchSize
    for (const [sessionId, rows] of Object.entries(checkpoints)) {
      const kept = rows.filter(row => !victims.has(row))
      if (kept.length !== rows.length) result.changed = true
      if (kept.length === 0) delete checkpoints[sessionId]
      else checkpoints[sessionId] = kept
    }
    await collect()
    await measure()
  }
}

/** Snapshot one file or symlink into captures/ before a file-tool mutation. */
export async function captureFile(absolute: string, storage: string | null, maxBytes: number): Promise<Capture> {
  let info
  try {
    info = await lstat(absolute)
  } catch (error) {
    if (missing(error)) return { kind: 'absent' }
    throw error
  }
  if (info.isSymbolicLink()) {
    let directory = false
    try {
      directory = (await stat(absolute)).isDirectory()
    } catch (error) {
      if (!missing(error)) throw error
    }
    return { kind: 'symlink', target: await readlink(absolute), directory }
  }
  if (!info.isFile()) return { kind: 'unsupported' }
  if (info.size > maxBytes) return { kind: 'oversized' }
  const bytes = await readFileAsync(absolute)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const capture = { kind: 'file' as const, hash, mode: info.mode & 0o777 }
  if (storage === null) return capture
  const path = join(storage, 'captures', hash)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  try {
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'EEXIST') throw error
  }
  return capture
}

/** Restore one captured file, symlink or absence without leaving partial temporaries behind. */
export async function restoreCapturedFile(absolute: string, capture: Capture, storage: string): Promise<void> {
  if (capture.kind === 'oversized' || capture.kind === 'unsupported') throw new Error(`no complete capture for ${absolute}`)
  if (capture.kind === 'absent') {
    try {
      const info = await lstat(absolute)
      if (info.isDirectory() && !info.isSymbolicLink()) throw new Error(`refusing to remove directory ${absolute}`)
      await unlink(absolute)
    } catch (error) {
      if (!missing(error)) throw error
    }
    return
  }
  await mkdir(dirname(absolute), { recursive: true, mode: 0o700 })
  if (capture.kind === 'symlink') {
    try {
      await unlink(absolute)
    } catch (error) {
      if (!missing(error)) throw error
    }
    await symlink(capture.target, absolute, capture.directory ? 'junction' : 'file')
    return
  }
  if (capture.kind !== 'file') throw new Error(`no complete capture for ${absolute}`)
  if (!/^[0-9a-f]{64}$/.test(capture.hash)) throw new Error(`invalid capture hash for ${absolute}`)
  const bytes = await readFileAsync(join(storage, 'captures', capture.hash))
  const temporary = absolute + '.dsh-claude-rewind-' + process.pid + '.tmp'
  try {
    await writeFile(temporary, bytes, { mode: capture.mode })
    await chmod(temporary, capture.mode)
    await rename(temporary, absolute)
  } catch (error) {
    // A failed replace leaves no temporary beside the target; the original failure propagates.
    await removeTemporary(temporary, error)
    throw error
  }
}
