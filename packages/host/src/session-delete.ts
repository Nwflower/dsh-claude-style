/**
 * Stored session deletion behind the plugin's private route (D75).
 *
 * A persistence service that exposes `capabilities` and `reserveDeletion` owns
 * removal: the session's cross-process write lock is reserved before any archive
 * or listing change, `reservation.delete()` removes the stored history, and
 * `finally` releases the reservation. Backends without deletion support refuse
 * explicitly and leave both stored history and archive membership untouched.
 * `persistence.stat` is read best-effort for the `ghost` flag alone: when it fails
 * (a damaged or newer log header) deletion still runs and reports `ghost: false`.
 * Hosts whose persistence service predates those members keep the directory
 * scan, realpath containment check and `rmSync` branch.
 */
import { readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { DshContext, DshPeerScope, DshRequest, DshResponse } from '@dsh-claude-style/engine/node/dsh'
import { harnessPath } from '@dsh-claude-style/engine/node/harness-home'
import { fenceRefused, readJsonBody, sendJson } from '@dsh-claude-style/engine/node/http'
import { insideRoot } from './paths.js'
import { SESSION_ID_RE, sessionDirectoryName } from './session-name.js'
import { sessionIsArchived, sessionIsLive, type SessionWatch } from './session-disposal.js'
import type { HostSessionPersistence, HostWorkspaceRegistry, SessionDeletionReservationLike } from './host-services.js'

/** Largest deletion request body read; a real one carries one id. */
const DELETE_BODY_MAX = 4096

/** Explicit refusal shared by pre-check and contract errors without their own message. */
const UNSUPPORTED_DELETE_MESSAGE = 'session persistence does not support session deletion (SESSION_DELETE_UNSUPPORTED); SQLite session storage cannot delete individual sessions'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorField(error: unknown, field: 'code' | 'name'): string | undefined {
  if (error === null || typeof error !== 'object') return undefined
  const value = (error as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : undefined
}

function unsupportedError(error: unknown): boolean {
  return errorField(error, 'code') === 'SESSION_DELETE_UNSUPPORTED' || errorMessage(error).includes('SESSION_DELETE_UNSUPPORTED')
}

function writeLockConflict(error: unknown): boolean {
  return errorField(error, 'name') === 'SessionAlreadyOwnedError' || errorField(error, 'code') === 'SESSION_ALREADY_OWNED'
}

function reservationPersistence(ctx: DshContext): HostSessionPersistence | null {
  const persistence = ctx.get('sessionPersistence') as HostSessionPersistence | null | undefined
  if (persistence === null || persistence === undefined) return null
  if (typeof persistence.capabilities !== 'function' || typeof persistence.reserveDeletion !== 'function') return null
  return persistence
}

/** Find a session's directory under the sessions root, or null when no project entry holds it. */
function findSessionDirectory(root: string, storedName: string): string | null {
  for (const entry of readdirSync(root)) {
    const candidate = join(root, entry, storedName)
    if (statSync(candidate, { throwIfNoEntry: false })?.isDirectory() === true) return candidate
  }
  return null
}

/**
 * Drop one id from the workspace registry's archive set, durably.
 *
 * The registry is read at request time because it mounts with the workspace domain
 * and can complete after this plugin. A host without one has no archive set to
 * update. Callers run this only after stored removal so a failed removal keeps the
 * archive entry; a failing unarchive propagates to the route's 500 answer.
 */
async function unarchiveSession(ctx: DshContext, sessionId: string) {
  const registry = ctx.get('workspaceRegistry') as HostWorkspaceRegistry | null | undefined
  if (typeof registry?.unarchiveSession !== 'function') return
  await registry.unarchiveSession(sessionId)
}

/** Reserve a session's write lock, classifying only expected refusals (D12). */
async function reserveForDeletion(res: DshResponse, persistence: HostSessionPersistence, sessionId: string): Promise<SessionDeletionReservationLike | null> {
  try {
    return await persistence.reserveDeletion!(sessionId)
  } catch (error) {
    // Expected reservation refusals have a reader-facing answer; storage faults rethrow to the route's 500.
    if (unsupportedError(error)) {
      sendJson(res, 501, { ok: false, code: 'SESSION_DELETE_UNSUPPORTED', error: errorMessage(error) || UNSUPPORTED_DELETE_MESSAGE })
      return null
    }
    if (writeLockConflict(error)) {
      sendJson(res, 409, { ok: false, code: 'SESSION_DELETE_CONFLICT', retryable: true, error: errorMessage(error) || 'session is locked by another writer' })
      return null
    }
    throw error
  }
}

/** Removal through `sessionPersistence.reserveDeletion` on a backend that reports `delete: true`. */
async function deleteWithReservation(ctx: DshContext, res: DshResponse, persistence: HostSessionPersistence, sessionId: string, disposal: SessionWatch['disposal'], usedArchivedRelease: boolean) {
  const reservation = await reserveForDeletion(res, persistence, sessionId)
  if (reservation === null) return
  let ghost = false
  try {
    // The reservation now blocks write opens across processes; re-check in-process liveness before deleting.
    if (disposal.isDeletionBlocked(ctx, sessionId) || sessionIsLive(ctx, sessionId)
      || (usedArchivedRelease && !sessionIsArchived(ctx, sessionId))) {
      sendJson(res, 409, { ok: false, error: 'session is open' })
      return
    }
    if (typeof persistence.stat === 'function') {
      try {
        const snapshot = await persistence.stat(sessionId)
        ghost = snapshot === undefined || snapshot === null
      } catch (error) {
        // `stat` only supplies the `ghost` flag: a damaged or newer log must still reach reservation.delete() repair, and unknown reports false (D12).
        ctx.logger?.warn?.('dsh-claude-style: session stat before delete failed: ' + errorMessage(error))
      }
    }
    await reservation.delete()
  } finally {
    await reservation.release()
  }
  await unarchiveSession(ctx, sessionId)
  sendJson(res, 200, { ok: true, ghost })
}

interface HostActivitySource {
  waterfall?(
    name: 'workspace/session-activity',
    request: { readonly sessionId: string },
    next: () => Promise<readonly unknown[]>,
  ): Promise<readonly unknown[]>
}

function unknownSessionError(error: unknown): boolean {
  return errorField(error, 'name') === 'WorkspaceUnknownSessionError' || errorField(error, 'code') === 'WORKSPACE_UNKNOWN_SESSION'
}

function releaseTimeoutError(error: unknown): boolean {
  return errorField(error, 'name') === 'WorkspaceSessionReleaseTimeoutError' || errorField(error, 'code') === 'WORKSPACE_SESSION_RELEASE_TIMEOUT'
}

function deleteOriginError(error: unknown): boolean {
  return errorField(error, 'name') === 'WorkspaceSessionDeleteOriginError' || errorField(error, 'code') === 'WORKSPACE_SESSION_DELETE_ORIGIN'
}

function registryDeleteError(res: DshResponse, error: unknown): boolean {
  if (unsupportedError(error)) {
    sendJson(res, 501, { ok: false, code: 'SESSION_DELETE_UNSUPPORTED', error: errorMessage(error) || UNSUPPORTED_DELETE_MESSAGE })
    return true
  }
  if (writeLockConflict(error) || releaseTimeoutError(error)) {
    sendJson(res, 409, { ok: false, code: 'SESSION_DELETE_CONFLICT', retryable: true, error: errorMessage(error) || 'session is locked or busy' })
    return true
  }
  if (deleteOriginError(error)) {
    sendJson(res, 409, { ok: false, code: 'SESSION_DELETE_CONFLICT', retryable: false, error: errorMessage(error) || 'session cannot be deleted' })
    return true
  }
  return false
}

/** Removal delegated to `workspaceRegistry.deleteSession` on DSH 0.4.0-alpha.2+. */
async function deleteViaRegistry(
  ctx: DshContext,
  res: DshResponse,
  registry: HostWorkspaceRegistry,
  sessionId: string,
  disposal: SessionWatch['disposal'],
) {
  const priorRelease = await disposal.admitDeletion(ctx, sessionId)
  if (priorRelease === 'failed') {
    sendJson(res, 409, { ok: false, error: 'session is open' })
    return
  }
  if (sessionIsLive(ctx, sessionId)) {
    if (!sessionIsArchived(ctx, sessionId)) {
      sendJson(res, 409, { ok: false, error: 'session is open' })
      return
    }
    const events = ctx as DshContext & HostActivitySource
    if (typeof events.waterfall === 'function') {
      const activity = await events.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
      if (!Array.isArray(activity) || activity.length !== 0) {
        sendJson(res, 409, { ok: false, error: 'session is open' })
        return
      }
    }
    if (!sessionIsArchived(ctx, sessionId) || disposal.isDeletionBlocked(ctx, sessionId)) {
      sendJson(res, 409, { ok: false, error: 'session is open' })
      return
    }
  }
  try {
    await registry.deleteSession!(sessionId)
    sendJson(res, 200, { ok: true, ghost: false })
  } catch (error) {
    // Expected registry refusals map to explicit HTTP statuses; storage faults rethrow (D12).
    if (unknownSessionError(error)) {
      await unarchiveSession(ctx, sessionId)
      sendJson(res, 200, { ok: true, ghost: true })
      return
    }
    if (registryDeleteError(res, error)) return
    throw error
  }
}

/**
 * Delete one stored session: its stored history and its entry in the workspace
 * registry's archive set.
 *
 * A live session is refused unless it is an archived, idle session whose captured
 * AgentHandle this process can release; the occupancy check runs again under the
 * reservation so a concurrent resume still observes the 409 path.
 */
export async function deleteSession(ctx: DshContext, req: DshRequest, res: DshResponse, watch: SessionWatch, peer?: DshPeerScope) {
  if (fenceRefused(ctx, req, res, peer)) return
  const body = await readJsonBody(req, res, DELETE_BODY_MAX)
  if (!body.ok) return
  const request = body.value !== null && typeof body.value === 'object' ? body.value as { sessionId?: unknown } : null
  const sessionId = typeof request?.sessionId === 'string' ? request.sessionId : ''
  if (!SESSION_ID_RE.test(sessionId)) {
    sendJson(res, 400, { ok: false, error: 'invalid session id' })
    return
  }
  const persistence = reservationPersistence(ctx)
  // Refuse a non-deleting backend before releasing any Agent handle or touching archive/filesystem state.
  if (persistence !== null && persistence.capabilities!().delete !== true) {
    sendJson(res, 501, { ok: false, code: 'SESSION_DELETE_UNSUPPORTED', error: UNSUPPORTED_DELETE_MESSAGE })
    return
  }
  const registry = ctx.get('workspaceRegistry') as HostWorkspaceRegistry | null | undefined
  if (typeof registry?.deleteSession === 'function') {
    await deleteViaRegistry(ctx, res, registry, sessionId, watch.disposal)
    return
  }
  // The watch may be rebound to another AgentRegistry while the body was read.
  const disposal = watch.disposal
  const priorRelease = await disposal.admitDeletion(ctx, sessionId)
  if (priorRelease === 'failed') {
    sendJson(res, 409, { ok: false, error: 'session is open' })
    return
  }
  let usedArchivedRelease = priorRelease === 'released'
  if (priorRelease === 'none' && sessionIsLive(ctx, sessionId)) {
    if (!await disposal.releaseArchived(ctx, sessionId)) {
      sendJson(res, 409, { ok: false, error: 'session is open' })
      return
    }
    usedArchivedRelease = true
  }
  if (sessionIsLive(ctx, sessionId)) {
    sendJson(res, 409, { ok: false, error: 'session is open' })
    return
  }
  if (persistence !== null) {
    await deleteWithReservation(ctx, res, persistence, sessionId, disposal, usedArchivedRelease)
    return
  }
  // Legacy persistence without reserveDeletion: remove the escaped directory name inside the sessions root.
  const root = resolve(harnessPath(ctx, 'sessions'))
  const storedName = sessionDirectoryName(sessionId)
  const dir = findSessionDirectory(root, storedName)
  if (dir === null) {
    await unarchiveSession(ctx, sessionId)
    sendJson(res, 200, { ok: true, ghost: true })
    return
  }
  // Compare resolved paths so a symlink entry cannot carry removal outside the root (D75).
  const realRoot = realpathSync(root)
  if (!insideRoot(realpathSync(dir), realRoot, true)) {
    sendJson(res, 403, { ok: false, error: 'session directory outside the sessions root' })
    return
  }
  // Final gate with no await before rmSync: a resumed session or lost archive authorization keeps its files.
  if (disposal.isDeletionBlocked(ctx, sessionId) || sessionIsLive(ctx, sessionId)
    || (usedArchivedRelease && !sessionIsArchived(ctx, sessionId))) {
    sendJson(res, 409, { ok: false, error: 'session is open' })
    return
  }
  rmSync(dir, { recursive: true, force: true })
  await unarchiveSession(ctx, sessionId)
  sendJson(res, 200, { ok: true, ghost: false })
}
