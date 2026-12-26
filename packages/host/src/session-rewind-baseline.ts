/**
 * D111. The turn-start snapshot the first tool call of a turn waits for.
 *
 * Nothing else belongs on that wait, so this module keeps it short and bounded:
 * a repository found once is reused while Git's own discovery would still stop
 * at it, and one deadline covers every step, including filesystem calls that
 * ignore an abort.
 */
import { lstat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { missing, sameDir } from './paths.js'
import { gitWorkspace, locateRepository, snapshotTree, type GitRepository, type SnapshotOptions } from './session-rewind-git.js'

/** The whole turn baseline shares half the normal Git command timeout (D111). */
const BASELINE_LIMIT_MS = 15_000

export interface StoredGit extends GitRepository {
  cwd: string
  beforeTree: string
  oversized?: string[]
}

/**
 * Run `work` under one deadline. Past it, or once `parent` aborts, the signal
 * handed to `work` aborts and the caller stops waiting; a late result is dropped.
 */
export async function withinDeadline<T>(parent: AbortSignal, limitMs: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  parent.throwIfAborted()
  const stop = new AbortController()
  const relay = () => stop.abort(parent.reason)
  const timer = setTimeout(() => stop.abort(new Error(`workspace snapshot timed out after ${String(limitMs)}ms`)), limitMs)
  const stopped = new Promise<never>((_, reject) => {
    stop.signal.addEventListener('abort', () => reject(stop.signal.reason), { once: true })
  })
  parent.addEventListener('abort', relay, { once: true })
  try {
    return await Promise.race([stopped, work(stop.signal)])
  } finally {
    clearTimeout(timer)
    parent.removeEventListener('abort', relay)
  }
}

/** The nearest directory at or above `cwd` with a `.git` entry, and what tells a rewritten `.git` file apart. */
async function repositoryMarker(cwd: string, signal: AbortSignal): Promise<{ root: string, stamp: string } | null> {
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    signal.throwIfAborted()
    try {
      const info = await lstat(join(directory, '.git'))
      const stamp = info.isDirectory() ? String(info.ino) : `${info.ino}:${info.size}:${info.mtimeMs}`
      return { root: directory, stamp }
    } catch (error) {
      // An entry this process may not read is Git's to judge: no marker, so the lookup runs.
      if (!missing(error)) return null
    }
    if (dirname(directory) === directory) return null
  }
}

/** One session's snapshots; the repository of its last turn is kept between them. */
export class BaselineRecorder {
  private located: { cwd: string, stamp: string, repository: GitRepository } | null = null

  /** The turn's starting tree, or null outside a repository. */
  async record(cwd: string, storage: string, options: SnapshotOptions, parent: AbortSignal, limitMs = BASELINE_LIMIT_MS): Promise<StoredGit | null> {
    try {
      return await withinDeadline(parent, limitMs, async signal => {
        const repository = await this.locate(cwd, signal)
        if (repository === null) return null
        const { tree, oversized } = await snapshotTree(gitWorkspace(repository, storage), storage, { ...options, signal })
        return { cwd, ...repository, beforeTree: tree, oversized }
      })
    } catch (error) {
      // A repository that failed once is looked up again before the next turn trusts it.
      this.located = null
      throw error
    }
  }

  /** Skip the Git lookup while the nearest `.git` entry is the one the last lookup resolved to. */
  private async locate(cwd: string, signal: AbortSignal): Promise<GitRepository | null> {
    const marker = await repositoryMarker(cwd, signal)
    signal.throwIfAborted()
    const held = this.located
    if (held !== null && marker !== null && held.cwd === cwd && held.stamp === marker.stamp && sameDir(held.repository.root, marker.root)) {
      return held.repository
    }
    const repository = await locateRepository(cwd, signal)
    signal.throwIfAborted()
    // A linked path or an environment override resolves elsewhere than the entry found here: ask Git every time.
    this.located = repository !== null && marker !== null && sameDir(repository.root, marker.root)
      ? { cwd, stamp: marker.stamp, repository }
      : null
    return repository
  }
}
