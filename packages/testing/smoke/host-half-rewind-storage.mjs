/**
 * What a tool call waits for before it runs (D111): the turn's snapshot, held to
 * one deadline and one repository lookup, and never a storage sweep.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHook } from 'node:async_hooks'
import { execFileSync } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { runsPath } from '../../../scripts/shared/debug-paths.mjs'
import { ROOT, check } from './shared.mjs'

const load = name => import(pathToFileURL(path.join(ROOT, 'lib', 'host', name)).href)
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** How many child processes `run` starts. */
async function childProcesses(run) {
  let count = 0
  const hook = createHook({ init(_id, type) { if (type === 'PROCESSWRAP') count++ } }).enable()
  try {
    await run()
    return count
  } finally {
    hook.disable()
  }
}

async function hostRewindStorage() {
  console.log('\nhost half — rewind snapshots and storage sweeps')
  const [gitMod, storeMod, baselineMod, { RewindMaintenance }] = await Promise.all([
    load('session-rewind-git.js'), load('session-rewind-store.js'), load('session-rewind-baseline.js'), load('session-rewind-maintenance.js'),
  ])
  const root = runsPath(ROOT, 'smoke', 'rewind-storage')
  const repo = path.join(root, 'repo')
  const nested = path.join(repo, 'nested')
  const storage = path.join(root, 'storage')
  fs.mkdirSync(nested, { recursive: true })
  git(repo, 'init')
  fs.writeFileSync(path.join(nested, 'kept.txt'), 'kept\n')
  const never = new AbortController().signal

  const recorder = new baselineMod.BaselineRecorder()
  const record = cwd => recorder.record(cwd, storage, {}, never)
  let first, second
  const firstCost = await childProcesses(async () => { first = await record(nested) })
  const secondCost = await childProcesses(async () => { second = await record(nested) })
  check('a later turn in the same repository skips the Git lookup and records the same tree',
    secondCost === firstCost - 1 && first.beforeTree === second.beforeTree && first.root === second.root, JSON.stringify({ firstCost, secondCost }))
  git(nested, 'init')
  const moved = await record(nested)
  check('a repository created closer to the working directory is found on the next turn',
    path.resolve(moved.root) === path.resolve(nested) && path.resolve(first.root) === path.resolve(repo), JSON.stringify({ before: first.root, after: moved.root }))
  fs.rmSync(path.join(nested, '.git'), { recursive: true, force: true })

  const started = Date.now()
  let received
  const expired = await baselineMod.withinDeadline(never, 50, signal => {
    received = signal
    return new Promise(() => {})
  }).then(() => null, error => error)
  check('a snapshot step that ignores its abort still releases the tool at the deadline',
    /timed out after 50ms/.test(expired?.message) && received.aborted && Date.now() - started < 5000, String(expired))
  const host = new AbortController()
  const pending = baselineMod.withinDeadline(host.signal, 60_000, () => new Promise(() => {})).then(() => 'finished', () => 'stopped')
  host.abort()
  check('disposing the host releases a waiting tool at once', await pending === 'stopped')

  // Over quota with every tree but the newest evictable, so a sweep has real objects to delete.
  const workspace = gitMod.gitWorkspace(await gitMod.locateGit(repo), storage)
  const checkpoints = { sweep: [] }
  const snapshot = async (turn, fill) => {
    fs.writeFileSync(path.join(repo, 'blob.bin'), Buffer.from(`${fill}\n`.repeat(3000)))
    for (let file = 0; file < 40; file += 1) fs.writeFileSync(path.join(repo, `part-${file}.txt`), `${fill} ${file} ${Math.random()}\n`)
    const { tree } = await gitMod.snapshotTree(workspace, storage)
    return { sessionId: 'sweep', turn, createdAt: turn, storage, git: { root: workspace.root, gitDir: workspace.gitDir, repositoryObjects: workspace.repositoryObjects, beforeTree: tree }, captures: {} }
  }
  for (let turn = 1; turn <= 3; turn += 1) checkpoints.sweep.push(await snapshot(turn, `turn ${turn}`))
  const full = await storeMod.measureRewindStorage(storage)
  const limitBytes = Math.floor(full / 2)
  const prune = signal => storeMod.pruneRewindStorage({
    storageDir: storage, defaultStorageDir: storage, limitBytes, checkpoints, protectedTrees: [], signal, warn: message => { throw new Error(message) },
  })
  const halted = await prune(AbortSignal.abort())
  check('a sweep stopped before it starts deletes nothing',
    !halted.changed && checkpoints.sweep.length === 3 && await storeMod.measureRewindStorage(storage) === full, JSON.stringify(halted))

  const sweeps = []
  const failures = []
  const maintenance = new RewindMaintenance(
    async directory => await storeMod.measureRewindStorage(directory) > limitBytes,
    async (_directory, signal) => {
      const sweep = { stopped: false, ended: false }
      sweeps.push(sweep)
      await prune(signal)
      Object.assign(sweep, { stopped: signal.aborted, ended: true })
    },
    error => failures.push(error),
    1,
  )
  const until = async condition => {
    for (const end = Date.now() + 20_000; Date.now() < end; await pause(1)) if (condition()) return true
    return false
  }
  maintenance.schedule(storage)
  const running = await until(() => sweeps.length === 1)
  let overlapped = false
  await maintenance.use(async () => {
    overlapped = !sweeps[0].ended
    checkpoints.sweep.push(await snapshot(4, 'turn 1'))
  })
  check('a snapshot that arrives during a sweep stops it and runs alone', running && !overlapped && sweeps[0].stopped, JSON.stringify(sweeps))
  const settled = await until(() => sweeps.length > 1 && sweeps.at(-1).ended && !sweeps.at(-1).stopped)
  const newest = checkpoints.sweep.at(-1)
  const reachable = await gitMod.listReachableObjects(workspace, [newest.git.beforeTree]).then(found => found.size, () => 0)
  check('the stopped sweep finishes later and keeps every object of the new snapshot',
    settled && failures.length === 0 && newest.turn === 4 && reachable > 40 && await storeMod.measureRewindStorage(storage) <= limitBytes,
    JSON.stringify({ settled, failures: failures.map(String), turns: checkpoints.sweep.map(row => row.turn), reachable, limitBytes, sweeps }))
  maintenance.dispose()
}

export { hostRewindStorage }
