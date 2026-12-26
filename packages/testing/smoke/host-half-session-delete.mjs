/**
 * Session deletion reservations on `sessionPersistence` and the legacy
 * directory-removal fallback: reservation before archive changes, `delete()`
 * with `finally` release, cross-process lock conflicts, unsupported backends
 * (SQLite) that never fall back to `rmSync`, best-effort `stat` for `ghost` only,
 * and unchanged legacy realpath checks.
 */
import fs from 'node:fs'
import path from 'node:path'
import { runsPath } from '../../../scripts/shared/debug-paths.mjs'
import { ROOT, check } from './shared.mjs'

const DELETE = '/dsh-claude-style/session-delete'

function seedDirectory(home, id) {
  const dir = path.join(home, 'sessions', '--D-delete--', id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), 'stored')
  return dir
}

function deletingBackend(reserveDeletion, stat = async () => ({ header: { id: 'stored' } })) {
  return {
    capabilities: () => ({ delete: true }),
    list: async () => (await stat() === undefined ? [] : [{ header: { id: 'stored' } }]),
    stat,
    reserveDeletion,
  }
}

function countingDeleteBackend(stat) {
  const counts = { deletes: 0, releases: 0 }
  const persistence = {
    capabilities: () => ({ delete: true }),
    list: async () => [],
    reserveDeletion: async () => ({
      delete: async () => { counts.deletes += 1 },
      release: async () => { counts.releases += 1 },
    }),
  }
  if (stat !== undefined) persistence.stat = stat
  return { counts, persistence }
}

async function deleteStoredSession(request, host, sessionId, browser) {
  const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId }), browser)
  return { answer, body: JSON.parse(answer.body) }
}

function trackingRegistry(ids) {
  return {
    archivedSessionIds: [...ids],
    unarchiveCalls: [],
    async unarchiveSession(id) {
      this.unarchiveCalls.push(id)
      this.archivedSessionIds = this.archivedSessionIds.filter(known => known !== id)
    },
  }
}

async function hostSessionDeleteReservations({ mod, fakeHost, request, browser, crossSite }) {
  console.log('\nhost half — session deletion reservations and legacy removal')
  const home = runsPath(ROOT, 'smoke', 'session-delete-home')
  fs.rmSync(home, { recursive: true, force: true })
  fs.mkdirSync(home, { recursive: true })

  // 1. A supported backend reserves before delete and archive removal, then releases in finally.
  {
    const id = 'session-reserve-ok'
    const decoyDir = seedDirectory(home, id)
    const order = []
    let removed = false
    let releases = 0
    const registry = trackingRegistry([id])
    const innerUnarchive = registry.unarchiveSession.bind(registry)
    registry.unarchiveSession = async function (sessionId) {
      order.push(`unarchive:${removed ? 'after-delete' : 'before-delete'}`)
      return innerUnarchive(sessionId)
    }
    const persistence = deletingBackend(async () => {
      order.push('reserve')
      return {
        async delete() {
          order.push('delete')
          removed = true
        },
        async release() {
          releases += 1
          order.push('release')
        },
      }
    }, async () => (removed ? undefined : { header: { id } }))
    const host = fakeHost(mod, { fenced: true, home, persistence, registry })
    const refused = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), crossSite)
    check('reservation-backed delete refuses a cross-site page before reserving',
      (refused.status === 401 || refused.status === 403) && order.length === 0, `HTTP ${refused.status}`)
    const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), browser)
    const body = JSON.parse(answer.body)
    check('reserveDeletion owns removal and runs release before unarchive',
      answer.status === 200 && body.ok === true && body.ghost === false && removed === true
        && JSON.stringify(order) === JSON.stringify(['reserve', 'delete', 'release', 'unarchive:after-delete']) && releases === 1
        && registry.archivedSessionIds.length === 0,
      JSON.stringify({ status: answer.status, body, order, registry }))
    check('reservation-backed delete never runs rmSync on a same-named local directory',
      fs.existsSync(decoyDir) === true, decoyDir)
  }

  // 2. A missing stored session still yields a reservation, deletes as a ghost and clears a ghost archive entry.
  {
    const id = 'session-reserve-ghost'
    let deletes = 0
    let releases = 0
    const registry = trackingRegistry([id])
    const persistence = deletingBackend(async () => ({
      delete: async () => { deletes += 1 },
      release: async () => { releases += 1 },
    }), async () => undefined)
    const host = fakeHost(mod, { fenced: true, home, persistence, registry })
    const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), browser)
    const body = JSON.parse(answer.body)
    check('a ghost on a deleting backend completes its reservation and leaves the archive set',
      answer.status === 200 && body.ok === true && body.ghost === true && deletes === 1 && releases === 1
        && registry.archivedSessionIds.length === 0,
      JSON.stringify({ status: answer.status, body, deletes, releases }))
  }

  // 3. capabilities().delete === false (SQLite): explicit refusal, no reserve call, no rmSync, no unarchive, no disposal.
  {
    const id = 'session-sqlite-unsupported'
    const dir = seedDirectory(home, id)
    let reserveCalls = 0
    let releases = 0
    const registry = trackingRegistry([id])
    const persistence = {
      capabilities: () => ({ delete: false }),
      list: async () => [{ header: { id } }],
      stat: async () => ({ header: { id } }),
      async reserveDeletion() {
        reserveCalls += 1
        throw Object.assign(new Error(`Session "${id}" cannot be deleted: SQLite Session persistence does not support deletion`), { code: 'SESSION_DELETE_UNSUPPORTED' })
      },
    }
    const liveAgents = []
    const host = fakeHost(mod, { fenced: true, home, persistence, registry, live: [], agents: { get: () => undefined } })
    const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), browser)
    const body = JSON.parse(answer.body)
    check('a backend reporting delete:false answers SESSION_DELETE_UNSUPPORTED explicitly',
      answer.status === 501 && body.ok === false && body.code === 'SESSION_DELETE_UNSUPPORTED'
        && typeof body.error === 'string' && body.error.includes('SQLite') && body.error.includes('SESSION_DELETE_UNSUPPORTED')
        && reserveCalls === 0 && releases === 0,
      JSON.stringify({ status: answer.status, body, reserveCalls }))
    check('an unsupported backend keeps stored history, local files and archive membership intact',
      fs.existsSync(dir) === true && registry.archivedSessionIds.join(',') === id && registry.unarchiveCalls.length === 0
        && (await persistence.list()).length === 1 && (await persistence.stat(id)) !== undefined && liveAgents.length === 0,
      JSON.stringify({ dirExists: fs.existsSync(dir), archived: registry.archivedSessionIds }))
  }

  // 4. reserveDeletion itself can reject SESSION_DELETE_UNSUPPORTED even if capabilities advertised delete.
  {
    const id = 'session-race-unsupported'
    const dir = seedDirectory(home, id)
    const registry = trackingRegistry([id])
    const persistence = deletingBackend(async () => {
      throw Object.assign(new Error(`Session "${id}" cannot be deleted: SQLite Session persistence does not support deletion`), { code: 'SESSION_DELETE_UNSUPPORTED' })
    })
    const host = fakeHost(mod, { fenced: true, home, persistence, registry })
    const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), browser)
    const body = JSON.parse(answer.body)
    check('reserveDeletion rejecting SESSION_DELETE_UNSUPPORTED never falls back to rmSync or unarchive',
      answer.status === 501 && body.code === 'SESSION_DELETE_UNSUPPORTED' && body.error.includes('SQLite')
        && fs.existsSync(dir) === true && registry.unarchiveCalls.length === 0,
      JSON.stringify({ status: answer.status, body }))
  }

  // 5. Cross-process write lock held by another writer: conflict/retryable response, storage and archive untouched.
  {
    const id = 'session-cross-process-lock'
    const dir = seedDirectory(home, id)
    const registry = trackingRegistry([id])
    const error = new Error(`session "${id}" is already owned by an active write handle`)
    error.name = 'SessionAlreadyOwnedError'
    const persistence = deletingBackend(async () => { throw error })
    const host = fakeHost(mod, { fenced: true, home, persistence, registry })
    const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), browser)
    const body = JSON.parse(answer.body)
    check('a cross-process write lock conflict answers a retryable 409 and leaves the session listed',
      answer.status === 409 && body.ok === false && body.code === 'SESSION_DELETE_CONFLICT' && body.retryable === true
        && typeof body.error === 'string' && body.error.includes('already owned')
        && fs.existsSync(dir) === true && registry.unarchiveCalls.length === 0
        && (await persistence.list()).length === 1,
      JSON.stringify({ status: answer.status, body }))
  }

  // 6. A writer opens the session between reserve and the final gate: release runs in finally and nothing is deleted.
  {
    const id = 'session-reserve-race'
    const live = []
    let deletes = 0
    let releases = 0
    const registry = trackingRegistry([id])
    const persistence = deletingBackend(async () => {
      live.push(id)
      return {
        delete: async () => { deletes += 1 },
        release: async () => { releases += 1 },
      }
    })
    const host = fakeHost(mod, { fenced: true, home, persistence, registry, live, stored: [{ header: { id } }] })
    const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), browser)
    const body = JSON.parse(answer.body)
    check('a session resumed during reserve is refused and its held reservation released without deleting',
      answer.status === 409 && body.error === 'session is open' && deletes === 0 && releases === 1
        && registry.unarchiveCalls.length === 0,
      JSON.stringify({ status: answer.status, body, deletes, releases }))
  }

  // 7. reservation.delete() failing still releases the lock in finally and reports the storage fault as 500.
  {
    const id = 'session-reserve-fault'
    let releases = 0
    const registry = trackingRegistry([id])
    const persistence = deletingBackend(async () => ({
      delete: async () => { throw new Error('rename refused by filesystem') },
      release: async () => { releases += 1 },
    }))
    const host = fakeHost(mod, { fenced: true, home, persistence, registry })
    const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), browser)
    const body = JSON.parse(answer.body)
    check('a failing reservation.delete() releases in finally and skips archive removal',
      answer.status === 500 && body.ok === false && body.error.includes('rename refused by filesystem')
        && releases === 1 && registry.unarchiveCalls.length === 0,
      JSON.stringify({ status: answer.status, body, releases }))
  }

  // 8. Legacy branch: a persistence object with only list() keeps realpath containment and directory removal.
  {
    const id = 'session-legacy-rm'
    const dir = seedDirectory(home, id)
    const registry = trackingRegistry([id])
    const persistence = { list: async () => [{ header: { id } }] }
    const host = fakeHost(mod, { fenced: true, home, persistence, registry })
    const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), browser)
    check('legacy persistence without reserveDeletion still removes the session directory and unarchives after removal',
      answer.status === 200 && JSON.parse(answer.body).ghost === false && fs.existsSync(dir) === false
        && registry.archivedSessionIds.length === 0,
      JSON.stringify({ status: answer.status, body: answer.body }))

    const outside = path.join(home, 'outside-sessions-root')
    fs.mkdirSync(outside, { recursive: true })
    fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep')
    const linkId = 'session-legacy-symlink'
    const link = path.join(home, 'sessions', '--D-delete--', linkId)
    fs.rmSync(link, { force: true })
    fs.symlinkSync(outside, link, 'junction')
    try {
      const escaped = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: linkId }), browser)
      check('legacy deletion still refuses a symlink pointing outside the sessions root',
        escaped.status === 403 && fs.existsSync(path.join(outside, 'keep.txt')) === true,
        JSON.stringify({ status: escaped.status, body: escaped.body }))
    } finally {
      fs.unlinkSync(link)
    }
  }

  // 9. persistence.stat rejecting (damaged or newer log header) never blocks reservation.delete() or archive cleanup.
  {
    const id = 'session-stat-rejected'
    const decoyDir = seedDirectory(home, id)
    const { counts, persistence } = countingDeleteBackend(async () => { throw new Error('unsupported session format version 99') })
    const registry = trackingRegistry([id])
    const host = fakeHost(mod, { fenced: true, home, persistence, registry })
    const { answer, body } = await deleteStoredSession(request, host, id, browser)
    check('a rejecting persistence.stat still runs reservation delete and clears the archive entry with ghost false',
      answer.status === 200 && body.ok === true && body.ghost === false && counts.deletes === 1 && counts.releases === 1
        && registry.archivedSessionIds.length === 0 && registry.unarchiveCalls.join(',') === id && fs.existsSync(decoyDir) === true,
      JSON.stringify({ status: answer.status, body, counts, registry }))
  }

  // 10. A deleting backend without stat proceeds without filesystem guessing and reports ghost false when unknown.
  {
    const id = 'session-stat-absent'
    const { counts, persistence } = countingDeleteBackend()
    const registry = trackingRegistry([id])
    const host = fakeHost(mod, { fenced: true, home, persistence, registry })
    const { answer, body } = await deleteStoredSession(request, host, id, browser)
    check('a deleting backend without stat still deletes and reports ghost false instead of scanning local directories',
      answer.status === 200 && body.ok === true && body.ghost === false && counts.deletes === 1 && counts.releases === 1
        && registry.archivedSessionIds.length === 0 && registry.unarchiveCalls.join(',') === id,
      JSON.stringify({ status: answer.status, body, counts, registry }))
  }

  // 11. DSH 0.4.0-alpha.2+ delegates deletion to workspaceRegistry.deleteSession with full safety checks.
  {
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
}

export { hostSessionDeleteReservations }
