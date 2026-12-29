/**
 * Stored session deletion behind the plugin's private route (D75).
 *
 * Delegates removal directly to `workspaceRegistry.deleteSession` (DSH 0.4.0-rc.2+).
 * A live session is refused unless it is archived and reports no active work;
 * an unknown session cleans up any lingering archive entry and reports `ghost: true`.
 */
import type { DshContext, DshPeerScope, DshRequest, DshResponse } from '@dsh-claude-style/engine/node/dsh'
import { fenceRefused, readJsonBody, sendJson } from '@dsh-claude-style/engine/node/http'
import { SESSION_ID_RE } from './session-name.js'
import type { HostSessionEntry, HostSessionPersistence, HostSessionsService, HostWorkspaceRegistry } from './host-services.js'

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

function unknownSessionError(error: unknown): boolean {
  return errorField(error, 'name') === 'WorkspaceUnknownSessionError' || errorField(error, 'code') === 'WORKSPACE_UNKNOWN_SESSION'
}

function releaseTimeoutError(error: unknown): boolean {
  return errorField(error, 'name') === 'WorkspaceSessionReleaseTimeoutError' || errorField(error, 'code') === 'WORKSPACE_SESSION_RELEASE_TIMEOUT'
}

function deleteOriginError(error: unknown): boolean {
  return errorField(error, 'name') === 'WorkspaceSessionDeleteOriginError' || errorField(error, 'code') === 'WORKSPACE_SESSION_DELETE_ORIGIN'
}

function sessionIsLive(ctx: DshContext, sessionId: string): boolean {
  const sessions = ctx.get('sessions') as HostSessionsService<string | HostSessionEntry> | null | undefined
  if (sessions === null || sessions === undefined) return false
  if (typeof sessions.get === 'function') {
    const found = sessions.get(sessionId)
    return found !== undefined && found !== null
  }
  if (typeof sessions.list === 'function') {
    const listed = sessions.list()
    if (Array.isArray(listed)) {
      return listed.some((item) => (typeof item === 'string' ? item : item?.id ?? item?.sessionId) === sessionId)
    }
  }
  return true
}

function sessionIsArchived(ctx: DshContext, sessionId: string): boolean {
  const registry = ctx.get('workspaceRegistry') as HostWorkspaceRegistry | null | undefined
  return Array.isArray(registry?.archivedSessionIds) && registry.archivedSessionIds.includes(sessionId)
}

async function unarchiveSession(ctx: DshContext, sessionId: string) {
  const registry = ctx.get('workspaceRegistry') as HostWorkspaceRegistry | null | undefined
  if (typeof registry?.unarchiveSession !== 'function') return
  await registry.unarchiveSession(sessionId)
}

interface HostActivitySource {
  waterfall?(
    name: 'workspace/session-activity',
    request: { readonly sessionId: string },
    next: () => Promise<readonly unknown[]>,
  ): Promise<readonly unknown[]>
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

/** Delete one stored session through `workspaceRegistry.deleteSession`. */
export async function deleteSession(ctx: DshContext, req: DshRequest, res: DshResponse, peer?: DshPeerScope) {
  if (fenceRefused(ctx, req, res, peer)) return
  const body = await readJsonBody(req, res, DELETE_BODY_MAX)
  if (!body.ok) return
  const request = body.value !== null && typeof body.value === 'object' ? body.value as { sessionId?: unknown } : null
  const sessionId = typeof request?.sessionId === 'string' ? request.sessionId : ''
  if (!SESSION_ID_RE.test(sessionId)) {
    sendJson(res, 400, { ok: false, error: 'invalid session id' })
    return
  }
  const persistence = ctx.get('sessionPersistence') as HostSessionPersistence | null | undefined
  if (persistence !== null && persistence !== undefined && typeof persistence.capabilities === 'function' && persistence.capabilities().delete !== true) {
    sendJson(res, 501, { ok: false, code: 'SESSION_DELETE_UNSUPPORTED', error: UNSUPPORTED_DELETE_MESSAGE })
    return
  }
  const registry = ctx.get('workspaceRegistry') as HostWorkspaceRegistry | null | undefined
  if (typeof registry?.deleteSession !== 'function') {
    sendJson(res, 501, { ok: false, code: 'SESSION_DELETE_UNSUPPORTED', error: UNSUPPORTED_DELETE_MESSAGE })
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
    if (!sessionIsArchived(ctx, sessionId)) {
      sendJson(res, 409, { ok: false, error: 'session is open' })
      return
    }
  }
  try {
    await registry.deleteSession(sessionId)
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
