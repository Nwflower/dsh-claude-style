/**
 * Host-side evidence for deleting an archived Session whose resumed Agent is
 * still held open by the DSH session controller (issue #619).
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, check } from './shared.mjs'

const DELETE = '/dsh-claude-style/session-delete'

function place(scratchCwd, id) {
  const dir = path.join(scratchCwd, id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), 'x')
  return dir
}

function removeLive(live, id) {
  const at = live.indexOf(id)
  if (at >= 0) live.splice(at, 1)
}

function archivedRegistry(id) {
  return {
    archivedSessionIds: [id],
    unarchived: [],
    async unarchiveSession(name) {
      this.unarchived.push(name)
      this.archivedSessionIds = this.archivedSessionIds.filter((known) => known !== id)
    },
  }
}

export async function hostSessionDisposal({ mod, fakeHost, request, browser, scratchHome, scratchCwd }) {
  console.log('\nhost half — archived session handle disposal')

  // A resume through the wrapped registry captures its AgentHandle.  The delete
  // awaits its disposal, sees the sessions service release the id, then removes.
  const id = 'session-smoke-disposal-0001'
  const dir = place(scratchCwd, id)
  const live = []
  let disposeCalls = 0
  let activityCalls = 0
  let seenThis
  let seenArgs
  const agent = { id, status: 'idle' }
  const handle = { agent, async dispose() { disposeCalls += 1; removeLive(live, id) } }
  const expected = Promise.resolve(handle)
  const originalResume = function (...args) {
    seenThis = this
    seenArgs = args
    if (!live.includes(id)) live.push(id)
    return expected
  }
  const agents = { resume: originalResume, get: (key) => live.includes(key) ? agent : undefined }
  const registry = archivedRegistry(id)
  const host = fakeHost(mod, {
    fenced: true, home: scratchHome, live, agents, registry,
    waterfall: async (name, _request, next) => { if (name === 'workspace/session-activity') activityCalls += 1; return next() },
  })
  const options = { resumeSessionId: id }
  const returned = host.ctx.get('agents').resume(options, 'extra')
  const received = await returned
  await Promise.resolve()
  check('the resume wrapper preserves this, its arguments and the original promise',
    returned === expected && received === handle && seenThis === agents && seenArgs?.length === 2 && seenArgs[0] === options && seenArgs[1] === 'extra',
    JSON.stringify({ samePromise: returned === expected, sameThis: seenThis === agents, args: seenArgs?.length }))
  const answer = await request(host, DELETE, 'POST', JSON.stringify({ sessionId: id }), browser)
  const body = JSON.parse(answer.body)
  check('an archived session with a captured idle handle is disposed and deleted',
    answer.status === 200 && body.ok === true && body.ghost === false && disposeCalls === 1 && activityCalls === 1
      && fs.existsSync(dir) === false && registry.archivedSessionIds.length === 0,
    JSON.stringify({ status: answer.status, body, disposeCalls, activityCalls, exists: fs.existsSync(dir) }))
  host.dispose()
  check('unloading the routes restores the original resume method', agents.resume === originalResume, 'method identity')

  // A captured handle does not make an unarchived live session deletable.
  const plainId = 'session-smoke-disposal-0002'
  const plainDir = place(scratchCwd, plainId)
  const plainLive = []
  let plainDisposed = 0
  const plainHandle = { agent: { id: plainId, status: 'idle' }, async dispose() { plainDisposed += 1; removeLive(plainLive, plainId) } }
  const plainAgents = { resume(options) { plainLive.push(options.resumeSessionId); return Promise.resolve(plainHandle) }, get: () => plainHandle.agent }
  const plainRegistry = { archivedSessionIds: [], async unarchiveSession() {} }
  const plainHost = fakeHost(mod, { fenced: true, home: scratchHome, live: plainLive, agents: plainAgents, registry: plainRegistry,
    waterfall: async (_name, _request, next) => next() })
  await plainHost.ctx.get('agents').resume({ resumeSessionId: plainId })
  await Promise.resolve()
  const plain = await request(plainHost, DELETE, 'POST', JSON.stringify({ sessionId: plainId }), browser)
  check('a non-archived live session stays protected even when its handle is captured',
    plain.status === 409 && JSON.parse(plain.body).error === 'session is open' && plainDisposed === 0 && fs.existsSync(plainDir),
    JSON.stringify({ status: plain.status, plainDisposed, exists: fs.existsSync(plainDir) }))
  plainHost.dispose()

  // An archived session with work reported by the host activity seam is not deletable.
  const busyId = 'session-smoke-disposal-0003'
  const busyDir = place(scratchCwd, busyId)
  const busyLive = []
  let busyDisposed = 0
  let busyQueries = 0
  const busyHandle = { agent: { id: busyId, status: 'idle' }, async dispose() { busyDisposed += 1; removeLive(busyLive, busyId) } }
  const busyAgents = { resume(options) { busyLive.push(options.resumeSessionId); return Promise.resolve(busyHandle) }, get: () => busyHandle.agent }
  const busyRegistry = archivedRegistry(busyId)
  const busyHost = fakeHost(mod, { fenced: true, home: scratchHome, live: busyLive, agents: busyAgents, registry: busyRegistry,
    waterfall: async () => { busyQueries += 1; return [{ kind: 'turn' }] } })
  await busyHost.ctx.get('agents').resume({ resumeSessionId: busyId })
  await Promise.resolve()
  const busy = await request(busyHost, DELETE, 'POST', JSON.stringify({ sessionId: busyId }), browser)
  check('an archived session with reported activity stays protected',
    busy.status === 409 && busyDisposed === 0 && busyQueries === 1 && fs.existsSync(busyDir) && busyRegistry.archivedSessionIds.includes(busyId),
    JSON.stringify({ status: busy.status, busyDisposed, busyQueries }))
  busyHost.dispose()

  // An unarchive that completes while the activity query is pending must stop
  // the release: the archive set is read again after that await.
  const revokedId = 'session-smoke-disposal-0008'
  const revokedDir = place(scratchCwd, revokedId)
  const revokedLive = []
  let revokedDisposed = 0
  let queryArrived
  const queryEntered = new Promise((resolve) => { queryArrived = resolve })
  let finishQuery
  const queryGate = new Promise((resolve) => { finishQuery = resolve })
  const revokedHandle = { agent: { id: revokedId, status: 'idle' }, async dispose() { revokedDisposed += 1; removeLive(revokedLive, revokedId) } }
  const revokedAgents = { resume(options) { revokedLive.push(options.resumeSessionId); return Promise.resolve(revokedHandle) }, get: () => revokedHandle.agent }
  const revokedRegistry = archivedRegistry(revokedId)
  const revokedHost = fakeHost(mod, { fenced: true, home: scratchHome, live: revokedLive, agents: revokedAgents, registry: revokedRegistry,
    waterfall: async () => { queryArrived(); await queryGate; return [] } })
  await revokedHost.ctx.get('agents').resume({ resumeSessionId: revokedId })
  await Promise.resolve()
  const revoking = request(revokedHost, DELETE, 'POST', JSON.stringify({ sessionId: revokedId }), browser)
  await queryEntered
  await revokedRegistry.unarchiveSession(revokedId)
  const revokedAfterCancel = [...revokedRegistry.archivedSessionIds]
  finishQuery()
  const revoked = await revoking
  check('an unarchive during the activity query cancels the release',
    revoked.status === 409 && revokedDisposed === 0 && fs.existsSync(revokedDir)
      && revokedRegistry.archivedSessionIds.join(',') === revokedAfterCancel.join(',')
      && revokedRegistry.unarchived.join(',') === revokedId,
    JSON.stringify({ status: revoked.status, revokedDisposed, exists: fs.existsSync(revokedDir), unarchived: revokedRegistry.unarchived }))
  revokedHost.dispose()

  // Two delete requests for one Session share the in-flight release.  Neither
  // may call the same AgentHandle.dispose again while the first call is waiting.
  const concurrentId = 'session-smoke-disposal-0009'
  const concurrentDir = place(scratchCwd, concurrentId)
  const concurrentLive = []
  let concurrentDisposed = 0
  let concurrentQueries = 0
  let disposeArrived
  const disposeEntered = new Promise((resolve) => { disposeArrived = resolve })
  let releaseDispose
  const disposeGate = new Promise((resolve) => { releaseDispose = resolve })
  const concurrentHandle = { agent: { id: concurrentId, status: 'idle' }, async dispose() {
    concurrentDisposed += 1
    if (concurrentDisposed > 1) throw new Error('dispose called more than once')
    disposeArrived()
    await disposeGate
    removeLive(concurrentLive, concurrentId)
  } }
  const concurrentAgents = { resume(options) { concurrentLive.push(options.resumeSessionId); return Promise.resolve(concurrentHandle) }, get: () => concurrentHandle.agent }
  const concurrentRegistry = archivedRegistry(concurrentId)
  const concurrentHost = fakeHost(mod, { fenced: true, home: scratchHome, live: concurrentLive, agents: concurrentAgents, registry: concurrentRegistry,
    waterfall: async () => { concurrentQueries += 1; return [] } })
  await concurrentHost.ctx.get('agents').resume({ resumeSessionId: concurrentId })
  await Promise.resolve()
  const observedUnhandled = []
  const captureUnhandled = (reason) => { observedUnhandled.push(String(reason)) }
  process.on('unhandledRejection', captureUnhandled)
  try {
    let concurrentCompleted = 0
    const both = Promise.all([
      request(concurrentHost, DELETE, 'POST', JSON.stringify({ sessionId: concurrentId }), browser),
      request(concurrentHost, DELETE, 'POST', JSON.stringify({ sessionId: concurrentId }), browser),
    ]).then((answers) => { concurrentCompleted += 1; return answers })
    await disposeEntered
    await new Promise((resolve) => setImmediate(resolve))
    check('two concurrent deletes share one in-flight release',
      concurrentDisposed === 1 && concurrentQueries === 1 && concurrentCompleted === 0,
      JSON.stringify({ concurrentDisposed, concurrentQueries, concurrentCompleted }))
    releaseDispose()
    const settled = await both
    await new Promise((resolve) => setImmediate(resolve))
    check('concurrent deletes call dispose once and finish without an unhandled error',
      settled.every((answer) => answer.status === 200 && JSON.parse(answer.body).ok === true)
        && concurrentDisposed === 1 && !fs.existsSync(concurrentDir) && observedUnhandled.length === 0,
      JSON.stringify({ statuses: settled.map((answer) => answer.status), concurrentDisposed, exists: fs.existsSync(concurrentDir), observedUnhandled }))
  } finally {
    process.off('unhandledRejection', captureUnhandled)
  }
  concurrentHost.dispose()

  // Finding 1: the activity query waits on a gate while a resume replaces the
  // captured entry. The empty answer taken before the wait cannot dispose it.
  const swapId = 'session-smoke-disposal-0010'
  const swapDir = place(scratchCwd, swapId)
  const swapLive = []
  let swapGeneration = 0
  let swapCurrent
  let swapDisposed = 0
  let swapQueried = 0
  let swapArrived
  const swapEntered = new Promise((resolve) => { swapArrived = resolve })
  let swapFinish
  const swapGate = new Promise((resolve) => { swapFinish = resolve })
  const swapAgents = {
    resume() {
      const mine = ++swapGeneration
      const agent = { id: swapId, status: 'idle' }
      swapCurrent = agent
      if (!swapLive.includes(swapId)) swapLive.push(swapId)
      return Promise.resolve({ agent, async dispose() { swapDisposed += 1; if (swapCurrent === agent) removeLive(swapLive, swapId) } })
    },
    get: (key) => key === swapId ? swapCurrent : undefined,
  }
  const swapRegistry = archivedRegistry(swapId)
  const swapHost = fakeHost(mod, { fenced: true, home: scratchHome, live: swapLive, agents: swapAgents, registry: swapRegistry,
    waterfall: async () => { swapQueried += 1; swapArrived(); await swapGate; return [] } })
  await swapHost.ctx.get('agents').resume({ resumeSessionId: swapId })
  await Promise.resolve()
  const swapPending = request(swapHost, DELETE, 'POST', JSON.stringify({ sessionId: swapId }), browser)
  await swapEntered
  await swapHost.ctx.get('agents').resume({ resumeSessionId: swapId })
  await Promise.resolve()
  swapFinish()
  const swapped = await swapPending
  check('a handle replaced during the activity query cannot use the old empty result',
    swapped.status === 409 && swapDisposed === 0 && swapQueried === 1 && fs.existsSync(swapDir) && swapLive.includes(swapId),
    JSON.stringify({ status: swapped.status, swapDisposed, swapQueried, exists: fs.existsSync(swapDir) }))
  const afterSwap = await request(swapHost, DELETE, 'POST', JSON.stringify({ sessionId: swapId }), browser)
  check('the new handle remains usable after the stale query is refused',
    afterSwap.status === 200 && swapDisposed === 1 && !fs.existsSync(swapDir),
    JSON.stringify({ status: afterSwap.status, swapDisposed }))
  swapHost.dispose()

  // Finding 1: archive-admission samples status before awaiting next().  If the
  // same Agent turns running during that wait its stale empty answer is refused.
  const startsId = 'session-smoke-disposal-0011'
  const startsDir = place(scratchCwd, startsId)
  const startsLive = []
  const startsAgent = { id: startsId, status: 'idle' }
  let startsDisposed = 0
  let startsQueried = 0
  let startsArrived
  const startsEntered = new Promise((resolve) => { startsArrived = resolve })
  let startsFinish
  const startsGate = new Promise((resolve) => { startsFinish = resolve })
  const startsHandle = { agent: startsAgent, async dispose() { startsDisposed += 1; removeLive(startsLive, startsId) } }
  const startsAgents = { resume(options) { startsLive.push(options.resumeSessionId); return Promise.resolve(startsHandle) }, get: () => startsAgent }
  const startsRegistry = archivedRegistry(startsId)
  const startsHost = fakeHost(mod, { fenced: true, home: scratchHome, live: startsLive, agents: startsAgents, registry: startsRegistry,
    waterfall: async () => { startsQueried += 1; startsArrived(); await startsGate; return [] } })
  await startsHost.ctx.get('agents').resume({ resumeSessionId: startsId })
  await Promise.resolve()
  const startsPending = request(startsHost, DELETE, 'POST', JSON.stringify({ sessionId: startsId }), browser)
  await startsEntered
  startsAgent.status = 'running'
  startsFinish()
  const started = await startsPending
  check('a same-Agent turn started during the activity query forfeits its stale empty result',
    started.status === 409 && startsDisposed === 0 && startsQueried === 1 && startsAgent.status === 'running' && fs.existsSync(startsDir),
    JSON.stringify({ status: started.status, startsDisposed, startsQueried, statusNow: startsAgent.status }))
  startsHost.dispose()

  // Finding 1: the Agent reached through ctx.agents.get must be the exact Agent
  // the fixed handle belongs to, not another object with the same id.
  const otherId = 'session-smoke-disposal-0012'
  const otherDir = place(scratchCwd, otherId)
  const otherLive = []
  const otherAgent = { id: otherId, status: 'idle' }
  const impostor = { id: otherId, status: 'idle' }
  let otherReported = otherAgent
  let otherDisposed = 0
  let otherArrived
  const otherEntered = new Promise((resolve) => { otherArrived = resolve })
  let otherFinish
  const otherGate = new Promise((resolve) => { otherFinish = resolve })
  const otherHandle = { agent: otherAgent, async dispose() { otherDisposed += 1; removeLive(otherLive, otherId) } }
  const otherAgents = { resume(options) { otherLive.push(options.resumeSessionId); return Promise.resolve(otherHandle) }, get: () => otherReported }
  const otherRegistry = archivedRegistry(otherId)
  const otherHost = fakeHost(mod, { fenced: true, home: scratchHome, live: otherLive, agents: otherAgents, registry: otherRegistry,
    waterfall: async () => { otherArrived(); await otherGate; return [] } })
  await otherHost.ctx.get('agents').resume({ resumeSessionId: otherId })
  await Promise.resolve()
  const otherPending = request(otherHost, DELETE, 'POST', JSON.stringify({ sessionId: otherId }), browser)
  await otherEntered
  otherReported = impostor
  otherFinish()
  const other = await otherPending
  check('a different Agent object with the same id cannot authorize the fixed handle',
    other.status === 409 && otherDisposed === 0 && fs.existsSync(otherDir), JSON.stringify({ status: other.status, otherDisposed }))
  otherHost.dispose()

  // Finding 2: one failed disposal removes the live Session, stays pending,
  // then rejects. Both concurrent callers and every later retry must leave the
  // directory, keep the failed generation blocked, and raise no unhandled error.
  const poisonId = 'session-smoke-disposal-0013'
  const poisonDir = place(scratchCwd, poisonId)
  const poisonLive = []
  let poisonGeneration = 0
  let poisonCurrent
  let poisonDisposed = 0
  let poisonArrived
  const poisonEntered = new Promise((resolve) => { poisonArrived = resolve })
  let poisonRelease
  const poisonGate = new Promise((resolve) => { poisonRelease = resolve })
  const poisonAgents = {
    resume() {
      const mine = ++poisonGeneration
      const agent = { id: poisonId, status: 'idle' }
      poisonCurrent = agent
      if (!poisonLive.includes(poisonId)) poisonLive.push(poisonId)
      return Promise.resolve({ agent, async dispose() {
        poisonDisposed += 1
        removeLive(poisonLive, poisonId)
        if (mine === 1) { poisonArrived(); await poisonGate; throw new Error('dispose failed after detach') }
      } })
    },
    get: (key) => key === poisonId ? poisonCurrent : undefined,
  }
  const poisonRegistry = archivedRegistry(poisonId)
  const poisonHost = fakeHost(mod, { fenced: true, listen: true, home: scratchHome, live: poisonLive, agents: poisonAgents, registry: poisonRegistry,
    waterfall: async () => [] })
  await poisonHost.ctx.get('agents').resume({ resumeSessionId: poisonId })
  await Promise.resolve()
  const poisonFirstAgent = poisonCurrent
  const poisonUnhandled = []
  const capturePoisonUnhandled = (reason) => { poisonUnhandled.push(String(reason)) }
  process.on('unhandledRejection', capturePoisonUnhandled)
  try {
    let poisonCompleted = 0
    const poisonBoth = Promise.all([
      request(poisonHost, DELETE, 'POST', JSON.stringify({ sessionId: poisonId }), browser),
      request(poisonHost, DELETE, 'POST', JSON.stringify({ sessionId: poisonId }), browser),
    ]).then((answers) => { poisonCompleted += 1; return answers })
    await poisonEntered
    await new Promise((resolve) => setImmediate(resolve))
    await poisonHost.emit('agent/disposed', { agent: poisonFirstAgent })
    check('an in-flight agent/disposed event keeps the releasing generation blocked',
      poisonDisposed === 1 && poisonCompleted === 0 && poisonUnhandled.length === 0,
      JSON.stringify({ poisonDisposed, poisonCompleted, poisonUnhandled }))
    poisonRelease()
    const poisonAnswers = await poisonBoth
    await new Promise((resolve) => setImmediate(resolve))
    check('a rejected disposal prevents every concurrent delete from removing the directory',
      poisonAnswers.every((answer) => answer.status !== 200) && poisonAnswers.some((answer) => answer.status === 500)
        && poisonDisposed === 1 && fs.existsSync(poisonDir) && poisonRegistry.archivedSessionIds.includes(poisonId) && poisonUnhandled.length === 0,
      JSON.stringify({ statuses: poisonAnswers.map((answer) => answer.status), poisonDisposed, exists: fs.existsSync(poisonDir), poisonUnhandled }))
    const poisonRetry = await request(poisonHost, DELETE, 'POST', JSON.stringify({ sessionId: poisonId }), browser)
    check('a failed generation blocks later retries after its promise settles',
      poisonRetry.status === 409 && poisonDisposed === 1 && fs.existsSync(poisonDir),
      JSON.stringify({ status: poisonRetry.status, poisonDisposed, exists: fs.existsSync(poisonDir) }))
    await poisonHost.ctx.get('agents').resume({ resumeSessionId: poisonId })
    await Promise.resolve()
    const poisonRecovered = await request(poisonHost, DELETE, 'POST', JSON.stringify({ sessionId: poisonId }), browser)
    check('a new handle generation is not poisoned by the failed predecessor',
      poisonRecovered.status === 200 && poisonDisposed === 2 && !fs.existsSync(poisonDir) && poisonUnhandled.length === 0,
      JSON.stringify({ status: poisonRecovered.status, poisonDisposed, exists: fs.existsSync(poisonDir), poisonUnhandled }))
  } finally {
    process.off('unhandledRejection', capturePoisonUnhandled)
  }
  poisonHost.dispose()

  // Finding 3: after a successful disposal, an unarchive that completed while
  // dispose was pending withdraws the archived-release authorization before rm.
  const withdrawId = 'session-smoke-disposal-0014'
  const withdrawDir = place(scratchCwd, withdrawId)
  const withdrawLive = []
  let withdrawDisposed = 0
  let withdrawArrived
  const withdrawEntered = new Promise((resolve) => { withdrawArrived = resolve })
  let withdrawFinish
  const withdrawGate = new Promise((resolve) => { withdrawFinish = resolve })
  const withdrawAgent = { id: withdrawId, status: 'idle' }
  const withdrawHandle = { agent: withdrawAgent, async dispose() { withdrawDisposed += 1; withdrawArrived(); await withdrawGate; removeLive(withdrawLive, withdrawId) } }
  const withdrawAgents = { resume(options) { withdrawLive.push(options.resumeSessionId); return Promise.resolve(withdrawHandle) }, get: () => withdrawAgent }
  const withdrawRegistry = archivedRegistry(withdrawId)
  const withdrawHost = fakeHost(mod, { fenced: true, home: scratchHome, live: withdrawLive, agents: withdrawAgents, registry: withdrawRegistry,
    waterfall: async () => [] })
  await withdrawHost.ctx.get('agents').resume({ resumeSessionId: withdrawId })
  await Promise.resolve()
  const withdrawing = request(withdrawHost, DELETE, 'POST', JSON.stringify({ sessionId: withdrawId }), browser)
  await withdrawEntered
  await withdrawRegistry.unarchiveSession(withdrawId)
  withdrawFinish()
  const withdrawn = await withdrawing
  check('an unarchive during the dispose wait withdraws the archived-release authorization',
    withdrawn.status === 409 && withdrawDisposed === 1 && fs.existsSync(withdrawDir)
      && withdrawRegistry.archivedSessionIds.length === 0 && withdrawRegistry.unarchived.join(',') === withdrawId,
    JSON.stringify({ status: withdrawn.status, withdrawDisposed, exists: fs.existsSync(withdrawDir), unarchived: withdrawRegistry.unarchived }))
  withdrawHost.dispose()

  // Shared pending release: the waiting request also records that it used the
  // archived release, so an unarchive while dispose is pending refuses both.
  const jointId = 'session-smoke-disposal-0017'
  const jointDir = place(scratchCwd, jointId)
  const jointLive = []
  let jointDisposed = 0
  let jointArrived
  const jointEntered = new Promise((resolve) => { jointArrived = resolve })
  let jointFinish
  const jointGate = new Promise((resolve) => { jointFinish = resolve })
  const jointAgent = { id: jointId, status: 'idle' }
  const jointHandle = { agent: jointAgent, async dispose() { jointDisposed += 1; removeLive(jointLive, jointId); jointArrived(); await jointGate } }
  const jointAgents = { resume(options) { jointLive.push(options.resumeSessionId); return Promise.resolve(jointHandle) }, get: () => jointAgent }
  const jointRegistry = archivedRegistry(jointId)
  const jointHost = fakeHost(mod, { fenced: true, home: scratchHome, live: jointLive, agents: jointAgents, registry: jointRegistry, waterfall: async () => [] })
  await jointHost.ctx.get('agents').resume({ resumeSessionId: jointId })
  await Promise.resolve()
  const jointBoth = Promise.all([
    request(jointHost, DELETE, 'POST', JSON.stringify({ sessionId: jointId }), browser),
    request(jointHost, DELETE, 'POST', JSON.stringify({ sessionId: jointId }), browser),
  ])
  await jointEntered
  await new Promise((resolve) => setImmediate(resolve))
  await jointRegistry.unarchiveSession(jointId)
  jointFinish()
  const jointAnswers = await jointBoth
  check('a waiting request also loses the shared archived-release authorization after unarchive',
    jointAnswers.every((answer) => answer.status === 409) && jointDisposed === 1 && fs.existsSync(jointDir)
      && jointRegistry.unarchived.join(',') === jointId,
    JSON.stringify({ statuses: jointAnswers.map((answer) => answer.status), jointDisposed, exists: fs.existsSync(jointDir), unarchived: jointRegistry.unarchived }))
  jointHost.dispose()

  // A same-id Agent becomes live again while a waiting request is in
  // admitDeletion: both requests, including the waiter, must observe the 409.
  const recrossId = 'session-smoke-disposal-0018'
  const recrossDir = place(scratchCwd, recrossId)
  const recrossLive = []
  let recrossGeneration = 0
  let recrossCurrent
  const recrossDisposed = []
  let recrossArrived
  const recrossEntered = new Promise((resolve) => { recrossArrived = resolve })
  let recrossFinish
  const recrossGate = new Promise((resolve) => { recrossFinish = resolve })
  const recrossAgents = {
    resume() {
      const mine = ++recrossGeneration
      const agent = { id: recrossId, status: 'idle' }
      recrossCurrent = agent
      if (!recrossLive.includes(recrossId)) recrossLive.push(recrossId)
      return Promise.resolve({ agent, async dispose() {
        recrossDisposed.push(mine)
        removeLive(recrossLive, recrossId)
        if (mine === 1) { recrossArrived(); await recrossGate }
      } })
    },
    get: () => recrossCurrent,
  }
  const recrossRegistry = archivedRegistry(recrossId)
  const recrossHost = fakeHost(mod, { fenced: true, home: scratchHome, live: recrossLive, agents: recrossAgents, registry: recrossRegistry, waterfall: async () => [] })
  await recrossHost.ctx.get('agents').resume({ resumeSessionId: recrossId })
  await Promise.resolve()
  const recrossFirst = request(recrossHost, DELETE, 'POST', JSON.stringify({ sessionId: recrossId }), browser)
  await recrossEntered
  const recrossSecond = request(recrossHost, DELETE, 'POST', JSON.stringify({ sessionId: recrossId }), browser)
  await new Promise((resolve) => setImmediate(resolve))
  await recrossHost.ctx.get('agents').resume({ resumeSessionId: recrossId })
  await Promise.resolve()
  recrossFinish()
  const recrossAnswers = await Promise.all([recrossFirst, recrossSecond])
  check('a same-id Agent restored while a waiter is in admitDeletion gives both requests 409',
    recrossAnswers.every((answer) => answer.status === 409) && recrossDisposed.join(',') === '1' && fs.existsSync(recrossDir) && recrossLive.includes(recrossId),
    JSON.stringify({ statuses: recrossAnswers.map((answer) => answer.status), recrossDisposed, exists: fs.existsSync(recrossDir) }))
  const recrossThird = await request(recrossHost, DELETE, 'POST', JSON.stringify({ sessionId: recrossId }), browser)
  check('after the restored Agent is idle, a later delete can release its own handle',
    recrossThird.status === 200 && recrossDisposed.join(',') === '1,2' && !fs.existsSync(recrossDir),
    JSON.stringify({ status: recrossThird.status, recrossDisposed }))
  recrossHost.dispose()

  // Finding 6: an Agent disposed by its external owner is dropped from the
  // ready-handle table by identity, so it is no longer a release candidate.
  const externalId = 'session-smoke-disposal-0015'
  const externalDir = place(scratchCwd, externalId)
  const externalLive = []
  const externalAgent = { id: externalId, status: 'idle' }
  let externalDisposed = 0
  const externalHandle = { agent: externalAgent, async dispose() { externalDisposed += 1; removeLive(externalLive, externalId) } }
  const externalAgents = { resume(options) { externalLive.push(options.resumeSessionId); return Promise.resolve(externalHandle) }, get: () => externalAgent }
  const externalRegistry = archivedRegistry(externalId)
  const externalHost = fakeHost(mod, { fenced: true, listen: true, home: scratchHome, live: externalLive, agents: externalAgents, registry: externalRegistry,
    waterfall: async () => [] })
  await externalHost.ctx.get('agents').resume({ resumeSessionId: externalId })
  await Promise.resolve()
  await externalHost.emit('agent/disposed', { agent: externalAgent })
  const external = await request(externalHost, DELETE, 'POST', JSON.stringify({ sessionId: externalId }), browser)
  check('agent/disposed forgets a ready handle by its exact Agent identity',
    external.status === 409 && externalDisposed === 0 && fs.existsSync(externalDir) && externalLive.includes(externalId),
    JSON.stringify({ status: external.status, externalDisposed, exists: fs.existsSync(externalDir) }))
  externalHost.dispose()
  check('unloading the routes removes the agent/disposed listener', (externalHost.listeners['agent/disposed'] ?? []).length === 0, String((externalHost.listeners['agent/disposed'] ?? []).length))

  // An older Agent's disposed event must not clear the newer handle entry.
  const replacementId = 'session-smoke-disposal-0016'
  const replacementDir = place(scratchCwd, replacementId)
  const replacementLive = []
  let replacementGeneration = 0
  let replacementCurrent
  const replacementDisposed = []
  const replacementAgents = {
    resume() {
      const mine = ++replacementGeneration
      const agent = { id: replacementId, status: 'idle' }
      replacementCurrent = agent
      if (!replacementLive.includes(replacementId)) replacementLive.push(replacementId)
      return Promise.resolve({ agent, async dispose() { replacementDisposed.push(mine); removeLive(replacementLive, replacementId) } })
    },
    get: () => replacementCurrent,
  }
  const replacementRegistry = archivedRegistry(replacementId)
  const replacementHost = fakeHost(mod, { fenced: true, listen: true, home: scratchHome, live: replacementLive, agents: replacementAgents, registry: replacementRegistry,
    waterfall: async () => [] })
  await replacementHost.ctx.get('agents').resume({ resumeSessionId: replacementId })
  const firstReplacementAgent = replacementCurrent
  await replacementHost.ctx.get('agents').resume({ resumeSessionId: replacementId })
  await Promise.resolve()
  await replacementHost.emit('agent/disposed', { agent: firstReplacementAgent })
  const replacement = await request(replacementHost, DELETE, 'POST', JSON.stringify({ sessionId: replacementId }), browser)
  check('an old Agent disposed event does not clear the newer handle entry',
    replacement.status === 200 && replacementDisposed.join(',') === '2' && !fs.existsSync(replacementDir),
    JSON.stringify({ status: replacement.status, replacementDisposed, exists: fs.existsSync(replacementDir) }))
  replacementHost.dispose()

  // A rejected disposal is an error response and leaves both disk and archive alone.
  const failId = 'session-smoke-disposal-0004'
  const failDir = place(scratchCwd, failId)
  const failLive = []
  let failDisposed = 0
  const failHandle = { agent: { id: failId, status: 'idle' }, async dispose() { failDisposed += 1; throw new Error('dispose exploded') } }
  const failAgents = { resume(options) { failLive.push(options.resumeSessionId); return Promise.resolve(failHandle) }, get: () => failHandle.agent }
  const failRegistry = archivedRegistry(failId)
  const failHost = fakeHost(mod, { fenced: true, home: scratchHome, live: failLive, agents: failAgents, registry: failRegistry,
    waterfall: async (_name, _request, next) => next() })
  await failHost.ctx.get('agents').resume({ resumeSessionId: failId })
  await Promise.resolve()
  const failed = await request(failHost, DELETE, 'POST', JSON.stringify({ sessionId: failId }), browser)
  check('a rejected handle disposal answers an error and does not delete',
    failed.status === 500 && JSON.parse(failed.body).error.includes('dispose exploded') && failDisposed === 1
      && fs.existsSync(failDir) && failRegistry.archivedSessionIds.includes(failId),
    JSON.stringify({ status: failed.status, body: failed.body, failDisposed, exists: fs.existsSync(failDir) }))
  failHost.dispose()

  // A resume that arrives while the old handle is still disposing owns the id:
  // the old disposal must not remove its replacement from the captured map.
  const raceId = 'session-smoke-disposal-0005'
  const raceDir = place(scratchCwd, raceId)
  const raceLive = []
  let generation = 0
  let owner = 0
  let raceCurrent
  const raceDisposed = []
  let firstEntered
  const firstEntry = new Promise((resolve) => { firstEntered = resolve })
  let releaseFirst
  const gate = new Promise((resolve) => { releaseFirst = resolve })
  const raceAgents = {
    resume() {
      const mine = ++generation
      owner = mine
      if (!raceLive.includes(raceId)) raceLive.push(raceId)
      const agent = { id: raceId, status: 'idle' }
      raceCurrent = agent
      return Promise.resolve({ agent, async dispose() {
        raceDisposed.push(mine)
        if (mine === 1) { firstEntered(); await gate }
        if (owner === mine) { owner = 0; removeLive(raceLive, raceId) }
      } })
    },
    get: (key) => raceLive.includes(key) ? raceCurrent : undefined,
  }
  const raceRegistry = archivedRegistry(raceId)
  const raceHost = fakeHost(mod, { fenced: true, home: scratchHome, live: raceLive, agents: raceAgents, registry: raceRegistry,
    waterfall: async (_name, _request, next) => next() })
  await raceHost.ctx.get('agents').resume({ resumeSessionId: raceId })
  await Promise.resolve()
  const racing = request(raceHost, DELETE, 'POST', JSON.stringify({ sessionId: raceId }), browser)
  await firstEntry
  await raceHost.ctx.get('agents').resume({ resumeSessionId: raceId })
  await Promise.resolve()
  releaseFirst()
  const first = await racing
  check('a resume during disposal keeps the new handle and gets a 409',
    first.status === 409 && raceDisposed.join(',') === '1' && raceLive.includes(raceId) && fs.existsSync(raceDir),
    JSON.stringify({ status: first.status, raceDisposed, live: raceLive, exists: fs.existsSync(raceDir) }))
  const next = await request(raceHost, DELETE, 'POST', JSON.stringify({ sessionId: raceId }), browser)
  check('a later delete releases the newer handle and removes the session',
    next.status === 200 && raceDisposed.join(',') === '1,2' && !raceLive.includes(raceId) && !fs.existsSync(raceDir),
    JSON.stringify({ status: next.status, body: next.body, raceDisposed, live: raceLive }))
  raceHost.dispose()

  // Without a captured handle an archived live id remains the existing 409 case.
  const unknownId = 'session-smoke-disposal-0006'
  const unknownDir = place(scratchCwd, unknownId)
  const unknownRegistry = archivedRegistry(unknownId)
  const unknownHost = fakeHost(mod, { fenced: true, home: scratchHome, live: [unknownId], registry: unknownRegistry,
    waterfall: async (_name, _request, next) => next() })
  const unknown = await request(unknownHost, DELETE, 'POST', JSON.stringify({ sessionId: unknownId }), browser)
  check('an archived live session without a captured handle stays protected',
    unknown.status === 409 && fs.existsSync(unknownDir), JSON.stringify({ status: unknown.status }))
  unknownHost.dispose()

  // Two host generations sharing one registry share one wrapper; the first
  // unload leaves it installed for the second, and the last restores it.
  const sharedId = 'session-smoke-disposal-0007'
  const sharedLive = []
  const originalShared = (options) => Promise.resolve({ agent: { id: options.resumeSessionId }, async dispose() { removeLive(sharedLive, options.resumeSessionId) } })
  const sharedAgents = { resume: originalShared }
  const firstHost = fakeHost(mod, { fenced: true, home: scratchHome, agents: sharedAgents, live: sharedLive })
  const firstWrapper = sharedAgents.resume
  const secondHost = fakeHost(mod, { fenced: true, home: scratchHome, agents: sharedAgents, live: sharedLive })
  check('a second install reuses the active wrapper', firstWrapper !== originalShared && sharedAgents.resume === firstWrapper, 'one wrapper')
  firstHost.dispose()
  check('one unload leaves the wrapper installed for the other generation', sharedAgents.resume === firstWrapper, 'still wrapped')
  secondHost.dispose()
  check('the final unload restores the original registry method', sharedAgents.resume === originalShared, 'restored')

  // Finding 5: capture installation is all-or-nothing and uninstall restores
  // every property independently. The built module is its own exports boundary.
  const disposalModule = await import(pathToFileURL(path.join(ROOT, 'lib', 'host', 'session-disposal.js')).href)
  const capturedIds = []
  const captureHandles = ['create', 'resume', 'createFromData'].map((name) => ({ agent: { id: 'captured-' + name, status: 'idle' }, async dispose() {} }))
  const multiRegistry = {
    create() { return Promise.resolve(captureHandles[0]) },
    resume() { return Promise.resolve(captureHandles[1]) },
    createFromData() { return Promise.resolve(captureHandles[2]) },
  }
  const stopMulti = disposalModule.captureAgentHandles(multiRegistry, (handle) => { capturedIds.push(handle.agent.id) })
  await multiRegistry.create()
  await multiRegistry.resume()
  await multiRegistry.createFromData()
  await new Promise((resolve) => setImmediate(resolve))
  check('capture keeps the create, resume and createFromData handles', capturedIds.sort().join(',') === 'captured-create,captured-createFromData,captured-resume', JSON.stringify(capturedIds))
  stopMulti()
  const sharedFn = function () {}
  const frozenRegistry = {}
  Object.defineProperty(frozenRegistry, 'create', { value: sharedFn, writable: true, configurable: true, enumerable: true })
  Object.defineProperty(frozenRegistry, 'resume', { value: sharedFn, writable: false, configurable: false, enumerable: true })
  let preflightError
  try { disposalModule.captureAgentHandles(frozenRegistry, () => {}) } catch (error) { preflightError = error }
  check('capture installation preflights every method before changing any property',
    preflightError instanceof TypeError && frozenRegistry.create === sharedFn && frozenRegistry.resume === sharedFn
      && Object.getOwnPropertyDescriptor(frozenRegistry, 'create').configurable === true,
    JSON.stringify({ error: String(preflightError), createSame: frozenRegistry.create === sharedFn }))
  const firstFn = function () {}
  const secondFn = function () {}
  const rollbackBase = { create: firstFn, resume: secondFn }
  let blockDefinition = true
  const rollbackProxy = new Proxy(rollbackBase, { defineProperty(target, name, descriptor) {
    if (name === 'resume' && blockDefinition) { blockDefinition = false; throw new Error('definition exploded') }
    return Reflect.defineProperty(target, name, descriptor)
  } })
  let definitionError
  try { disposalModule.captureAgentHandles(rollbackProxy, () => {}) } catch (error) { definitionError = error }
  check('a definition failure rolls back every property this installation already wrapped',
    definitionError?.message === 'definition exploded' && rollbackBase.create === firstFn && rollbackBase.resume === secondFn,
    JSON.stringify({ error: definitionError?.message, createSame: rollbackBase.create === firstFn, resumeSame: rollbackBase.resume === secondFn }))
  const restoreCreate = function () {}
  const restoreResume = function () {}
  const restoreTarget = { create: restoreCreate, resume: restoreResume }
  const stopRestore = disposalModule.captureAgentHandles(restoreTarget, () => {})
  const wrappedCreate = restoreTarget.create
  Object.defineProperty(restoreTarget, 'create', { ...Object.getOwnPropertyDescriptor(restoreTarget, 'create'), configurable: false, writable: false })
  let uninstallError
  try { stopRestore() } catch (error) { uninstallError = error }
  check('capture uninstall restores every other property when one cannot be restored',
    uninstallError instanceof Error && restoreTarget.resume === restoreResume && restoreTarget.create === wrappedCreate,
    JSON.stringify({ error: String(uninstallError), resumeSame: restoreTarget.resume === restoreResume, createWrapped: restoreTarget.create === wrappedCreate }))
}

export { archivedRegistry, place, removeLive }
