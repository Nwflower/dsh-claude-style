/** Cordis fiber abort-signal and task-tracking helper checks against the shared host module. */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, check } from './shared.mjs'

export async function hostFiberLifecycle() {
  console.log('\nhost half — fiber lifecycle helpers')
  const modulePath = path.join(ROOT, 'packages', 'engine', 'node', 'fiber-lifecycle.ts')
  const { fiberSignalOf, combineSignals, runFiberTask, tryRunFiberTask } = await import(pathToFileURL(modulePath).href)

  const controller = new AbortController()
  check('fiberSignalOf returns the fiber AbortSignal when present and undefined otherwise',
    fiberSignalOf({ fiber: { signal: controller.signal } }) === controller.signal
      && fiberSignalOf({}) === undefined
      && fiberSignalOf({ fiber: { signal: {} } }) === undefined)

  const first = new AbortController()
  const second = new AbortController()
  const combined = combineSignals(first.signal, second.signal)
  second.abort(new Error('stop'))
  check('combineSignals handles missing sides and propagates abort',
    combineSignals(undefined, undefined) === undefined
      && combineSignals(first.signal, undefined) === first.signal
      && combined?.aborted === true)

  let tracked = 0
  const trackedCtx = {
    fiber: {
      task(callback) {
        tracked += 1
        return Promise.resolve(callback())
      },
    },
  }
  const trackedResult = await runFiberTask(trackedCtx, async () => 42)
  const plainResult = await runFiberTask({}, async () => 'plain')
  check('runFiberTask tracks through fiber.task and falls back directly when absent',
    trackedResult === 42 && tracked === 1 && plainResult === 'plain',
    JSON.stringify({ trackedResult, tracked, plainResult }))

  const abortedController = new AbortController()
  abortedController.abort()
  let ranWhenAborted = false
  const abortedResult = await tryRunFiberTask(
    { fiber: { signal: abortedController.signal, task: (cb) => Promise.resolve(cb()) } },
    async () => { ranWhenAborted = true; return 1 },
  )
  const inactiveResult = await tryRunFiberTask(
    { fiber: { task: () => Promise.reject(Object.assign(new Error('inactive'), { code: 'INACTIVE_EFFECT' })) } },
    async () => 1,
  )
  const notLiveResult = await tryRunFiberTask(
    { fiber: { task: () => Promise.reject(Object.assign(new Error('not live'), { code: 'NOT_LIVE' })) } },
    async () => 1,
  )
  const disposedResult = await tryRunFiberTask(
    { fiber: { task: () => Promise.reject(Object.assign(new Error('disposed'), { code: 'DISPOSED' })) } },
    async () => 1,
  )
  const isLiveFalseResult = await tryRunFiberTask(
    { fiber: { isLive: false, task: (cb) => Promise.resolve(cb()) } },
    async () => 1,
  )
  let rethrown = ''
  try {
    await tryRunFiberTask(
      { fiber: { task: (cb) => Promise.resolve(cb()) } },
      async () => { throw new Error('disk full') },
    )
  } catch (error) {
    rethrown = error instanceof Error ? error.message : String(error)
  }
  check('tryRunFiberTask skips aborted or inactive fibers and rethrows business errors',
    abortedResult === undefined && ranWhenAborted === false
      && inactiveResult === undefined && notLiveResult === undefined
      && disposedResult === undefined && isLiveFalseResult === undefined
      && rethrown === 'disk full',
    JSON.stringify({ abortedResult, ranWhenAborted, inactiveResult, notLiveResult, disposedResult, isLiveFalseResult, rethrown }))
}
