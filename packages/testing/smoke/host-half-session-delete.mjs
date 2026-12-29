/**
 * Session deletion delegated exclusively to `workspaceRegistry.deleteSession`:
 * live/activity checks, ghost archive cleanup, retryable conflicts, and
 * explicit 501 refusals on unsupported backends or older hosts.
 */
import fs from 'node:fs'
import { runsPath } from '../../../scripts/shared/debug-paths.mjs'
import { ROOT, check } from './shared.mjs'

const DELETE = '/dsh-claude-style/session-delete'

async function deleteStoredSession(request, host, sessionId, browser) {
  const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId }), browser)
  return { answer, body: JSON.parse(answer.body) }
}

async function hostSessionDeleteReservations({ mod, fakeHost, request, browser, crossSite }) {
  console.log('\nhost half — session deletion via workspaceRegistry.deleteSession')
  const home = runsPath(ROOT, 'smoke', 'session-delete-home')
  fs.rmSync(home, { recursive: true, force: true })
  fs.mkdirSync(home, { recursive: true })

  const refused = await request(fakeHost(mod, { fenced: true, home }), DELETE, 'POST', JSON.stringify({ sessionId: 'session-reg-ok' }), crossSite)
  check('registry delete refuses a cross-site page before touching the registry',
    refused.status === 401 || refused.status === 403, `HTTP ${refused.status}`)

  const unsupportedPersistence = {
    capabilities: () => ({ delete: false }),
    list: async () => [],
  }
  const unsupportedHost = fakeHost(mod, {
    fenced: true,
    home,
    persistence: unsupportedPersistence,
    registry: {
      archivedSessionIds: ['session-sqlite-unsupported'],
      async deleteSession() { throw new Error('must not call deleteSession on unsupported backend') },
    },
  })
  const unsupBackend = await deleteStoredSession(request, unsupportedHost, 'session-sqlite-unsupported', browser)
  check('a backend reporting delete:false answers 501 SESSION_DELETE_UNSUPPORTED before calling deleteSession',
    unsupBackend.answer.status === 501 && unsupBackend.body.code === 'SESSION_DELETE_UNSUPPORTED',
    JSON.stringify({ unsupBackend }))

  const called = []
  const okRegistry = {
    archivedSessionIds: ['session-reg-ok'],
    unarchiveCalls: [],
    async unarchiveSession(id) { this.unarchiveCalls.push(id) },
    async deleteSession(id) { called.push(id); return [id] },
  }
  const okHost = fakeHost(mod, { fenced: true, home, registry: okRegistry })
  const ok = await deleteStoredSession(request, okHost, 'session-reg-ok', browser)
  check('workspaceRegistry.deleteSession deletes a non-live session and returns ghost false',
    ok.answer.status === 200 && ok.body.ok === true && ok.body.ghost === false && called.join(',') === 'session-reg-ok',
    JSON.stringify({ ok, called }))

  const unknownRegistry = {
    archivedSessionIds: ['session-reg-ghost'],
    unarchiveCalls: [],
    async unarchiveSession(id) {
      this.unarchiveCalls.push(id)
      this.archivedSessionIds = this.archivedSessionIds.filter(known => known !== id)
    },
    async deleteSession() {
      const err = new Error('unknown session')
      err.name = 'WorkspaceUnknownSessionError'
      throw err
    },
  }
  const ghostHost = fakeHost(mod, { fenced: true, home, registry: unknownRegistry })
  const ghost = await deleteStoredSession(request, ghostHost, 'session-reg-ghost', browser)
  check('WorkspaceUnknownSessionError cleans up the archive entry and returns ghost true',
    ghost.answer.status === 200 && ghost.body.ok === true && ghost.body.ghost === true
      && unknownRegistry.unarchiveCalls.join(',') === 'session-reg-ghost',
    JSON.stringify({ ghost, unarchiveCalls: unknownRegistry.unarchiveCalls }))

  let liveCalls = 0
  const liveRegistry = {
    archivedSessionIds: [],
    async unarchiveSession() {},
    async deleteSession() { liveCalls += 1; return [] },
  }
  const liveHost = fakeHost(mod, { fenced: true, home, live: ['session-reg-live'], registry: liveRegistry })
  const liveRefused = await deleteStoredSession(request, liveHost, 'session-reg-live', browser)
  check('an unarchived live session is refused 409 before calling workspaceRegistry.deleteSession',
    liveRefused.answer.status === 409 && liveCalls === 0,
    JSON.stringify({ liveRefused, liveCalls }))

  let activeCalls = 0
  const activeRegistry = {
    archivedSessionIds: ['session-reg-active'],
    async unarchiveSession() {},
    async deleteSession() { activeCalls += 1; return [] },
  }
  const activeHost = fakeHost(mod, {
    fenced: true,
    home,
    live: ['session-reg-active'],
    registry: activeRegistry,
    waterfall: async () => [{ kind: 'turn' }],
  })
  const activeRefused = await deleteStoredSession(request, activeHost, 'session-reg-active', browser)
  check('an archived live session with reported activity is refused 409 before calling deleteSession',
    activeRefused.answer.status === 409 && activeCalls === 0,
    JSON.stringify({ activeRefused, activeCalls }))

  const timeoutRegistry = {
    archivedSessionIds: ['session-reg-timeout'],
    async unarchiveSession() {},
    async deleteSession() {
      const err = new Error('release timed out')
      err.name = 'WorkspaceSessionReleaseTimeoutError'
      throw err
    },
  }
  const timeoutHost = fakeHost(mod, { fenced: true, home, registry: timeoutRegistry })
  const timedOut = await deleteStoredSession(request, timeoutHost, 'session-reg-timeout', browser)
  check('WorkspaceSessionReleaseTimeoutError maps to retryable 409 SESSION_DELETE_CONFLICT',
    timedOut.answer.status === 409 && timedOut.body.code === 'SESSION_DELETE_CONFLICT' && timedOut.body.retryable === true,
    JSON.stringify({ timedOut }))

  const unsupRegistry = {
    archivedSessionIds: ['session-reg-unsup'],
    async unarchiveSession() {},
    async deleteSession() {
      const err = new Error('unsupported backend')
      err.name = 'WorkspaceSessionDeleteUnsupportedError'
      err.code = 'SESSION_DELETE_UNSUPPORTED'
      throw err
    },
  }
  const unsupHost = fakeHost(mod, { fenced: true, home, registry: unsupRegistry })
  const unsup = await deleteStoredSession(request, unsupHost, 'session-reg-unsup', browser)
  check('unsupported delete via workspaceRegistry maps to 501 SESSION_DELETE_UNSUPPORTED',
    unsup.answer.status === 501 && unsup.body.code === 'SESSION_DELETE_UNSUPPORTED',
    JSON.stringify({ unsup }))
}

export { hostSessionDeleteReservations }
