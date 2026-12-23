/**
 * Working-directory projections in the session panel and turn checkpoints:
 * `workingDirectory` ahead of `header.cwd`, `header.cwd` fallback, directory
 * switches between turns, `workingDirectoryHost` display fields, and remote
 * execution hosts recording message-only checkpoints without local Git or file reads.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { runsPath } from '../../../scripts/shared/debug-paths.mjs'
import { ROOT, check } from './shared.mjs'

const PLAN = '/dsh-claude-style/session-rewind-plan'
const COMMIT = '/dsh-claude-style/session-rewind-commit'

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

function makeRepo(dir, content) {
  fs.mkdirSync(dir, { recursive: true })
  git(dir, 'init')
  fs.writeFileSync(path.join(dir, 'note.txt'), content)
  git(dir, 'add', 'note.txt')
  return fs.realpathSync(dir)
}

function readState(home) {
  return JSON.parse(fs.readFileSync(path.join(home, 'dsh-claude-style', 'rewind', 'state.json'), 'utf8'))
}

function checkpointOf(home, sessionId, turn) {
  return (readState(home).checkpoints[sessionId] ?? []).find(row => row.turn === turn)
}

async function panelWorkingDirectoryChecks({ mod, fakeHost, request, browser }) {
  const ids = ['session-pd-proj', 'session-pd-fallback', 'session-pd-remote', 'session-pd-badhost']
  const home = runsPath(ROOT, 'smoke', 'panel-wd-home')
  fs.mkdirSync(home, { recursive: true })
  const projectedDir = path.join(home, 'proj-from-projection')
  const projectedBase = projectedDir.replaceAll('\\', '/')
  const host = fakeHost(mod, {
    fenced: true,
    home,
    live: ids,
    stored: ids.map(id => ({ header: { id }, revision: 'r' })),
    events: {
      'session-pd-proj': [
        { seq: 0, type: 'deliverables/presented', time: 100, data: { turn: 1, files: [{ path: `${projectedBase}/docs/out.md` }] } },
      ],
      'session-pd-fallback': [],
      'session-pd-remote': [
        { seq: 0, type: 'deliverables/presented', time: 100, data: { turn: 1, files: [{ path: '/srv/remote-work/reports/report.md' }] } },
      ],
      'session-pd-badhost': [],
    },
    observeCwds: {
      'session-pd-proj': '/header/original-cwd',
      'session-pd-fallback': '/header/fallback-cwd',
      'session-pd-remote': '/header/remote-original',
      'session-pd-badhost': '/header/bad-original',
    },
    projections: {
      'session-pd-proj': { workingDirectory: projectedDir, workingDirectoryHost: null },
      'session-pd-fallback': { workingDirectory: null, workingDirectoryHost: null },
      'session-pd-remote': { workingDirectory: '/proj/local-recorded', workingDirectoryHost: { id: 'build-box', cwd: '/srv/remote-work' } },
      'session-pd-badhost': { workingDirectory: '', workingDirectoryHost: { id: '', cwd: '/srv/bad' } },
    },
  })
  const readValue = async (id) => {
    const answer = await request(host, `/dsh-claude-style/session-panel?id=${encodeURIComponent(id)}`, 'GET', '', browser)
    const body = JSON.parse(answer.body)
    return answer.status === 200 && body.ok === true ? body.value : null
  }
  const projected = await readValue('session-pd-proj')
  check('session panel prefers workingDirectory over header.cwd and normalizes outputs against it',
    projected !== null && projected.directory === path.resolve(projectedDir) && projected.host === null
      && projected.outputs?.[0]?.display === 'docs/out.md',
    JSON.stringify(projected && { directory: projected.directory, host: projected.host, outputs: projected.outputs }))
  const fallback = await readValue('session-pd-fallback')
  check('session panel falls back to header.cwd when workingDirectory projection is null',
    fallback !== null && fallback.directory === path.resolve('/header/fallback-cwd') && fallback.host === null,
    JSON.stringify(fallback && { directory: fallback.directory, host: fallback.host }))
  const remote = await readValue('session-pd-remote')
  check('session panel reports host and remote directory while keeping local workingDirectory in directory',
    remote !== null && remote.directory === path.resolve('/proj/local-recorded')
      && remote.host?.id === 'build-box' && remote.host?.cwd === '/srv/remote-work'
      && remote.outputs?.[0]?.display === 'reports/report.md',
    JSON.stringify(remote && { directory: remote.directory, host: remote.host, outputs: remote.outputs }))
  const badHost = await readValue('session-pd-badhost')
  check('an empty workingDirectory and malformed workingDirectoryHost fall back cleanly',
    badHost !== null && badHost.directory === path.resolve('/header/bad-original') && badHost.host === null,
    JSON.stringify(badHost && { directory: badHost.directory, host: badHost.host }))
}

async function rewindWorkingDirectoryChecks({ mod, fakeHost, request, browser }) {
  const root = runsPath(ROOT, 'smoke', 'working-dir-rewind')
  fs.rmSync(root, { recursive: true, force: true })
  const home = path.join(root, 'home')
  const repoA = makeRepo(path.join(root, 'repo-a'), 'a-before\n')
  const repoB = makeRepo(path.join(root, 'repo-b'), 'b-before\n')
  const repoC = makeRepo(path.join(root, 'repo-c'), 'c-before\n')
  const sessionId = 'session-wd-rewind'
  const log = [{ seq: 0, type: 'session/start', time: 1 }]
  const events = { [sessionId]: log }
  const projectionState = { cwd: repoB, host: null }
  const requestedKeys = []
  const sessionProjections = {
    getProjections(subject, keys) {
      requestedKeys.push([...keys])
      return { values: { workingDirectory: projectionState.cwd, workingDirectoryHost: projectionState.host } }
    },
  }
  const hostConfig = { messageActions: true, rewindCheckpoints: true, rewindStorageLimit: '512mb', rewindStorageDir: '' }
  const host = fakeHost(mod, {
    fenced: true,
    home,
    listen: true,
    live: [sessionId],
    events,
    stored: [{ header: { id: sessionId }, revision: 'r' }],
    directories: { [sessionId]: repoA },
    sessionProjections,
    config: hostConfig,
    filesystem: { processPath: target => target.path },
  })
  const session = host.ctx.get('sessions').get(sessionId)
  let seq = 1
  const pushEvent = (event) => { log.push(event) }
  const runTurn = async (turn, mutate) => {
    const start = { seq: seq++, type: 'turn/start', time: seq * 1000, data: { turn } }
    pushEvent(start)
    await host.emit('session/event', session, start)
    // Product tools/pre-execute barrier: baseline snapshot settles before any tool mutation runs.
    await host.emit('tools/pre-execute', { agent: { session } }, async () => ({}))
    if (mutate !== undefined) await mutate()
    const end = { seq: seq++, type: 'turn/end', time: seq * 1000, data: { turn } }
    pushEvent(end)
    await host.emit('session/event', session, end)
    // Flush the end-of-turn checkpoint write before reading persisted state.
    await host.emit('tools/pre-execute', { agent: { session } }, async () => ({}))
  }
  const planTurn = async (turn) => {
    const response = await request(host, PLAN, 'POST', JSON.stringify({ sessionId, messageSeq: 1, turn }), browser)
    const body = JSON.parse(response.body)
    return response.status === 200 ? body.value : { error: body.error ?? response.body }
  }

  // Turn 1: workingDirectory names repoB while immutable header.cwd names repoA.
  await runTurn(1, async () => {
    fs.writeFileSync(path.join(repoB, 'note.txt'), 'b-after\n')
  })
  const plan1 = await planTurn(1)
  const cp1 = checkpointOf(home, sessionId, 1)
  check('turn/start records a checkpoint on workingDirectory (repoB) rather than header.cwd (repoA)',
    cp1 !== undefined && path.resolve(cp1.cwd) === path.resolve(repoB) && cp1.git !== null
      && path.resolve(cp1.git.root) === path.resolve(repoB) && cp1.complete === true
      && plan1.restoreAvailable === true && plan1.files?.some(file => file.path === 'note.txt'),
    JSON.stringify({ cwd: cp1?.cwd, root: cp1?.git?.root, plan1 }))
  const commit1 = await request(host, COMMIT, 'POST', JSON.stringify({
    planId: plan1.id, childSessionId: 'session-wd-child-t1', action: 'edit', restore: true,
  }), browser)
  check('restoring turn 1 restores repoB and leaves repoA untouched',
    commit1.status === 200 && fs.readFileSync(path.join(repoB, 'note.txt'), 'utf8') === 'b-before\n'
      && fs.readFileSync(path.join(repoA, 'note.txt'), 'utf8') === 'a-before\n',
    JSON.stringify({ status: commit1.status, body: commit1.body, b: fs.readFileSync(path.join(repoB, 'note.txt'), 'utf8') }))

  // Turn 2 switches workingDirectory to repoC on the same Session: recorder must move its directory.
  projectionState.cwd = repoC
  await runTurn(2, async () => {
    fs.writeFileSync(path.join(repoC, 'note.txt'), 'c-after\n')
  })
  const plan2 = await planTurn(2)
  const cp2 = checkpointOf(home, sessionId, 2)
  check('a directory switch between turns moves the next turn checkpoint to the new workingDirectory',
    cp2 !== undefined && path.resolve(cp2.cwd) === path.resolve(repoC) && cp2.git !== null
      && path.resolve(cp2.git.root) === path.resolve(repoC) && plan2.restoreAvailable === true,
    JSON.stringify({ cwd: cp2?.cwd, root: cp2?.git?.root, plan2 }))
  const commit2 = await request(host, COMMIT, 'POST', JSON.stringify({
    planId: plan2.id, childSessionId: 'session-wd-child-t2', action: 'edit', restore: true,
  }), browser)
  check('restoring the switched turn restores repoC and keeps repoB at its restored state',
    commit2.status === 200 && fs.readFileSync(path.join(repoC, 'note.txt'), 'utf8') === 'c-before\n'
      && fs.readFileSync(path.join(repoB, 'note.txt'), 'utf8') === 'b-before\n',
    JSON.stringify({ status: commit2.status, body: commit2.body }))

  // Turn 3: projection value null falls back to header.cwd (repoA).
  projectionState.cwd = null
  await runTurn(3)
  const cp3 = checkpointOf(home, sessionId, 3)
  check('turn checkpoint falls back to header.cwd when workingDirectory projection is null',
    cp3 !== undefined && path.resolve(cp3.cwd) === path.resolve(repoA) && cp3.complete === true
      && cp3.git !== null && path.resolve(cp3.git.root) === path.resolve(repoA),
    JSON.stringify({ cwd: cp3?.cwd, root: cp3?.git?.root, reason: cp3?.reason }))

  // Turn 4: remote workingDirectoryHost active — no local Git baseline and no local file capture.
  projectionState.cwd = repoB
  projectionState.host = { id: 'build-box', cwd: '/srv/remote-only-checkout' }
  const exec = { agent: { session } }
  await runTurn(4, async () => {
    await host.emit('tools/pre-execute', exec, async () => ({}))
    await host.emit('fs/write-intent', { path: '/srv/remote-only-checkout/remote.txt' }, exec, async () => ({}))
  })
  const plan4 = await planTurn(4)
  const cp4 = checkpointOf(home, sessionId, 4)
  check('a non-local workingDirectoryHost skips local Git and local file capture and records remote-environment',
    cp4 !== undefined && cp4.git === null && cp4.complete === false && cp4.reason === 'remote-environment'
      && Object.keys(cp4.captures ?? {}).length === 0
      && plan4.restoreAvailable === false && plan4.reason === 'remote-environment',
    JSON.stringify({ cp4, plan4 }))

  // Turn 5: back to local execution resumes real Git checkpoints on the current workingDirectory.
  projectionState.host = null
  projectionState.cwd = repoB
  await runTurn(5)
  const cp5 = checkpointOf(home, sessionId, 5)
  check('returning to local execution resumes local Git checkpoints on the current directory',
    cp5 !== undefined && cp5.complete === true && cp5.git !== null
      && path.resolve(cp5.cwd) === path.resolve(repoB) && path.resolve(cp5.git.root) === path.resolve(repoB),
    JSON.stringify({ cwd: cp5?.cwd, complete: cp5?.complete, root: cp5?.git?.root }))
  check('live checkpoint reads request both workingDirectory and workingDirectoryHost projections',
    requestedKeys.length > 0 && requestedKeys.every(keys => keys.includes('workingDirectory') && keys.includes('workingDirectoryHost')),
    JSON.stringify(requestedKeys[0]))

  // Older registry exposing only snapshot(), then a host with no sessionProjections service at all.
  const snapshotEvents = [{ seq: 0, type: 'session/start' }]
  const snapshotHost = fakeHost(mod, {
    fenced: true,
    home: path.join(root, 'home-snapshot'),
    listen: true,
    live: ['session-wd-snapshot'],
    events: { 'session-wd-snapshot': snapshotEvents },
    directories: { 'session-wd-snapshot': repoA },
    sessionProjections: { snapshot: () => ({ values: { workingDirectory: repoB } }) },
    config: hostConfig,
  })
  const snapshotSession = snapshotHost.ctx.get('sessions').get('session-wd-snapshot')
  const snapshotStart = { seq: 1, type: 'turn/start', time: 1, data: { turn: 1 } }
  snapshotEvents.push(snapshotStart)
  await snapshotHost.emit('session/event', snapshotSession, snapshotStart)
  await snapshotHost.emit('session/event', snapshotSession, { seq: 2, type: 'turn/end', time: 2, data: { turn: 1 } })
  const snapshotResponse = await request(snapshotHost, PLAN, 'POST', JSON.stringify({ sessionId: 'session-wd-snapshot', messageSeq: 2, turn: 1 }), browser)
  const snapshotBody = JSON.parse(snapshotResponse.body)
  const snapshotPlan = snapshotBody.value
  const snapshotCp = checkpointOf(path.join(root, 'home-snapshot'), 'session-wd-snapshot', 1)
  check('a projection registry with only snapshot() still supplies workingDirectory',
    snapshotResponse.status === 200 && snapshotCp?.cwd === path.resolve(repoB) && snapshotPlan?.restoreAvailable === true,
    JSON.stringify({ status: snapshotResponse.status, body: snapshotBody, cp: snapshotCp?.cwd }))

  const legacyEvents = [{ seq: 0, type: 'session/start' }]
  const legacyHost = fakeHost(mod, {
    fenced: true,
    home: path.join(root, 'home-legacy'),
    listen: true,
    live: ['session-wd-legacy'],
    events: { 'session-wd-legacy': legacyEvents },
    directories: { 'session-wd-legacy': repoB },
    config: hostConfig,
  })
  const legacySession = legacyHost.ctx.get('sessions').get('session-wd-legacy')
  const legacyStart = { seq: 1, type: 'turn/start', time: 1, data: { turn: 1 } }
  legacyEvents.push(legacyStart)
  await legacyHost.emit('session/event', legacySession, legacyStart)
  await legacyHost.emit('session/event', legacySession, { seq: 2, type: 'turn/end', time: 2, data: { turn: 1 } })
  const legacyResponse = await request(legacyHost, PLAN, 'POST', JSON.stringify({ sessionId: 'session-wd-legacy', messageSeq: 2, turn: 1 }), browser)
  const legacyBody = JSON.parse(legacyResponse.body)
  const legacyPlan = legacyBody.value
  const legacyCp = checkpointOf(path.join(root, 'home-legacy'), 'session-wd-legacy', 1)
  check('a host with no sessionProjections service records checkpoints on header.cwd',
    legacyResponse.status === 200 && legacyCp?.cwd === path.resolve(repoB) && legacyCp?.git !== null && legacyPlan?.restoreAvailable === true,
    JSON.stringify({ status: legacyResponse.status, body: legacyBody, cp: legacyCp?.cwd }))

  host.dispose()
  snapshotHost.dispose()
  legacyHost.dispose()
}

async function hostWorkingDirectory({ mod, fakeHost, request, browser }) {
  console.log('\nhost half — workingDirectory and workingDirectoryHost projections')
  await panelWorkingDirectoryChecks({ mod, fakeHost, request, browser })
  await rewindWorkingDirectoryChecks({ mod, fakeHost, request, browser })
}

export { hostWorkingDirectory }
