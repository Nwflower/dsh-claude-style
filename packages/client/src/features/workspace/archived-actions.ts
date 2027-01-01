import * as React from 'react'
import * as primitives from '@deepseek-ai/dsh-client-ui-primitives'
import { SESSION_DELETE_PATH } from '@dsh-claude-style/contracts/routes'
import { HostHttpError, readHostJson } from '@dsh-claude-style/engine/resource'
import type { HostSessionsService, HostUiWorkspaceService, HostWorkspacesService } from '@dsh-claude-style/contracts/services'
import type { createHostToast } from '../../shared/host-toast'
import { archiveDeleteNoticeKey } from './archive-delete-copy'
import { copy } from './copy'

export type ArchivedDeleteMode = 'native' | 'unsupported' | 'legacy'

/** Decide whether archived-session deletion uses the host confirmation dialog, stops early, or falls back to the plugin route. */
export function resolveArchivedDeleteMode(input: {
  readonly capabilities?: { readonly sessionDelete?: boolean }
  readonly hasNativeRequest: boolean
}): ArchivedDeleteMode {
  if (input.capabilities?.sessionDelete === true && input.hasNativeRequest) return 'native'
  if (input.capabilities?.sessionDelete === false) return 'unsupported'
  return 'legacy'
}

/** Archived-session deletion through the host native flow on 0.4.1-alpha.2+, falling back to the host half route on older hosts (D43, D75). */
export function createArchivedActions(options: {
  /** The host's Toast, rendered by the skin itself; disposed with the feature. */
  toast: ReturnType<typeof createHostToast>
  /** The session service, acquired once the host's registration stands. */
  sessions: () => HostSessionsService | null
  /** Optional workspace service exposing deletion capabilities on newer hosts. */
  workspaces?: () => HostWorkspacesService | null
  /** Optional shell workspace actions exposing `requestSessionDelete` on newer hosts. */
  uiWorkspace?: () => HostUiWorkspaceService | null
}) {
  /** Render the host Toast here because its notice channel is private to ui-workspace. */
  function notifyToast(text: string) {
    options.toast.show({ text, icon: React.createElement(primitives.IconWarningOutlineRegular) })
  }

  /**
   * Pull the session list after a delete so the projection prunes the removed
   * id now; the service single-flights an in-progress refresh.
   */
  function refreshSessions() {
    const followed = options.sessions()
    if (followed === null || typeof followed.refresh !== 'function') return
    // Best effort against the host's sessions service: a rejection leaves the list as it stands (D12).
    followed.refresh().catch((reason: unknown) => {
      console.warn('dsh-claude-style: session baseline refresh rejected:', reason)
    })
  }

  /**
   * Delete one stored session. Hosts advertising `capabilities.sessionDelete`
   * and `requestSessionDelete` own the confirmation dialog, optimistic hiding
   * and outcome notice. Older hosts keep the plugin route fallback (D75).
   */
  function removeArchived(id: string) {
    const workspaces = options.workspaces?.() ?? null
    const uiWorkspace = options.uiWorkspace?.() ?? null
    const capabilities = workspaces?.list?.getSnapshot?.().capabilities
    const mode = resolveArchivedDeleteMode({
      capabilities,
      hasNativeRequest: typeof uiWorkspace?.requestSessionDelete === 'function',
    })
    if (mode === 'native' && uiWorkspace?.requestSessionDelete) {
      uiWorkspace.requestSessionDelete(id)
      return
    }
    if (mode === 'unsupported') {
      notifyToast(copy('archiveDeleteUnsupported', { detail: '' }))
      return
    }
    readHostJson(SESSION_DELETE_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: id }),
    }).then(result => {
      if (result?.ok === true) {
        refreshSessions()
        return
      }
      throw new Error(String(result?.error || 'session delete failed'))
    }).catch((reason: unknown) => {
      if (reason instanceof HostHttpError && reason.status === 404 && reason.message === 'session not found') {
        refreshSessions()
        return
      }
      console.warn('dsh-claude-style: session delete rejected:', reason)
      const status = reason instanceof HostHttpError ? reason.status : undefined
      const code = reason instanceof HostHttpError ? reason.code : undefined
      const detail = reason instanceof Error ? reason.message : String(reason)
      notifyToast(copy(archiveDeleteNoticeKey(status, code), { detail }))
    })
  }

  return { removeArchived, refreshSessions, notifyToast }
}
