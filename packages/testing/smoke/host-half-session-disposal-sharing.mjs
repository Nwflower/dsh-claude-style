/**
 * R2 follow-up host smoke: shared SessionDisposal state across route instances,
 * false pending admission, query-time disposal and abnormal cleanup safety.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, check } from './shared.mjs'
import { archivedRegistry, place, removeLive } from './host-half-session-disposal.mjs'

const DELETE = '/dsh-claude-style/session-delete'

export async function hostSessionDisposalSharing({ mod, fakeHost, request, browser, scratchHome, scratchCwd }) {
  console.log('\nhost half — shared session disposal state')

  // Finding 1: B joins A's pending release; its eventual false must refuse B,
  // never become none and let B release a fresh handle or delete the directory.
  const falseId = 'session-smoke-disposal-0019'
  const falseDir = place(scratchCwd, falseId)
  const falseLive = []
  let falseGeneration = 0
  let falseCurrent
  let falseDisposed = 0
  let falseQueries = 0
  let falseArrived
  const falseEntered = new Promise((resolve) => { falseArrived = resolve })
  let falseFinish
  const falseGate = new Promise((resolve) => { falseFinish = resolve })
  const falseAgents = {
    resume() {
      const mine = ++falseGeneration
      const agent = { id: falseId, status: 'idle' }
      falseCurrent = agent
      if (!falseLive.includes(falseId)) falseLive.push(falseId)
      return Promise.resolve({ agent, async dispose() { falseDisposed += 1; if (falseCurrent === agent) removeLive(falseLive, falseId) } })
    },
    get: (key) => key === falseId ? falseCurrent : undefined,
  }
  const falseRegistry = archivedRegistry(falseId)
  const falseHost = fakeHost(mod, { fenced: true, home: scratchHome, live: falseLive, agents: falseAgents, registry: falseRegistry,
    waterfall: async () => { falseQueries += 1; falseArrived(); await falseGate; return [] } })
  await falseHost.ctx.get('agents').resume({ resumeSessionId: falseId })
  await Promise.resolve()
  const falseA = request(falseHost, DELETE, 'POST', JSON.stringify({ sessionId: falseId }), browser)
  await falseEntered
  const falseB = request(falseHost, DELETE, 'POST', JSON.stringify({ sessionId: falseId }), browser)
  await new Promise((resolve) => setImmediate(resolve))
  await falseHost.ctx.get('agents').resume({ resumeSessionId: falseId })
  await Promise.resolve()
  falseFinish()
  const falseAnswers = await Promise.all([falseA, falseB])
  check('a waiter treats a false pending result as a refusal',
    falseAnswers.every((answer) => answer.status === 409) && falseQueries === 1 && falseDisposed === 0 && fs.existsSync(falseDir),
    JSON.stringify({ statuses: falseAnswers.map((answer) => answer.status), falseQueries, falseDisposed, exists: fs.existsSync(falseDir) }))
  const falseAfter = await request(falseHost, DELETE, 'POST', JSON.stringify({ sessionId: falseId }), browser)
  check('the newer handle remains usable after the false pending result is refused',
    falseAfter.status === 200 && falseDisposed === 1 && !fs.existsSync(falseDir), JSON.stringify({ status: falseAfter.status, falseDisposed }))
  falseHost.dispose()

  // Finding 2: two route instances over one unwrapped AgentRegistry share pending
  // and failed state; it survives old-route unload and last-user release.
  const crossId = 'session-smoke-disposal-0020'
  const crossDir = place(scratchCwd, crossId)
  const crossLive = []
  let crossGeneration = 0
  let crossCurrent
  let crossDisposed = 0
  let crossArrived
  const crossEntered = new Promise((resolve) => { crossArrived = resolve })
  let crossFinish
  const crossGate = new Promise((resolve) => { crossFinish = resolve })
  const crossAgents = {
    resume() {
      const mine = ++crossGeneration
      const agent = { id: crossId, status: 'idle' }
      crossCurrent = agent
      if (!crossLive.includes(crossId)) crossLive.push(crossId)
      return Promise.resolve({ agent, async dispose() {
        crossDisposed += 1
        removeLive(crossLive, crossId)
        if (mine === 1) { crossArrived(); await crossGate; throw new Error('shared dispose exploded') }
      } })
    },
    get: (key) => key === crossId ? crossCurrent : undefined,
  }
  const crossRegistry = archivedRegistry(crossId)
  const crossSessions = { get: (id) => crossLive.includes(id) ? { id } : undefined, list: () => crossLive.map((id) => ({ id })) }
  Object.defineProperty(crossAgents, Symbol.for('cordis.original'), { value: crossAgents })
  const options = { fenced: true, home: scratchHome, live: crossLive, registry: crossRegistry, sessions: crossSessions, waterfall: async () => [] }
  const crossA = fakeHost(mod, { ...options, agents: new Proxy(crossAgents, {}) })
  await crossA.ctx.get('agents').resume({ resumeSessionId: crossId })
  await Promise.resolve()
  const crossAskA = request(crossA, DELETE, 'POST', JSON.stringify({ sessionId: crossId }), browser)
  await crossEntered
  await new Promise((resolve) => setImmediate(resolve))
  const crossB = fakeHost(mod, { ...options, agents: new Proxy(crossAgents, {}) })
  let crossCompleted = 0
  const crossBoth = Promise.all([crossAskA, request(crossB, DELETE, 'POST', JSON.stringify({ sessionId: crossId }), browser)])
    .then((answers) => { crossCompleted += 1; return answers })
  await new Promise((resolve) => setImmediate(resolve))
  check('a second route joins the shared pending release',
    crossDisposed === 1 && crossCompleted === 0 && fs.existsSync(crossDir), JSON.stringify({ crossDisposed, crossCompleted }))
  crossA.dispose()
  crossFinish()
  const crossAnswers = await crossBoth
  await new Promise((resolve) => setImmediate(resolve))
  check('a shared rejected disposal blocks both route instances',
    crossAnswers.every((answer) => answer.status !== 200) && crossAnswers.some((answer) => answer.status === 500)
      && crossDisposed === 1 && fs.existsSync(crossDir) && crossRegistry.archivedSessionIds.includes(crossId),
    JSON.stringify({ statuses: crossAnswers.map((answer) => answer.status), crossDisposed, exists: fs.existsSync(crossDir) }))
  crossB.dispose()
  const crossC = fakeHost(mod, { ...options, agents: new Proxy(crossAgents, {}) })
  const crossRetry = await request(crossC, DELETE, 'POST', JSON.stringify({ sessionId: crossId }), browser)
  check('a failed generation survives route unload and remount',
    crossRetry.status === 409 && crossDisposed === 1 && fs.existsSync(crossDir), JSON.stringify({ status: crossRetry.status, crossDisposed }))
  await crossC.ctx.get('agents').resume({ resumeSessionId: crossId })
  await Promise.resolve()
  const crossFresh = await request(crossC, DELETE, 'POST', JSON.stringify({ sessionId: crossId }), browser)
  check('a new handle generation replaces the shared failed barrier',
    crossFresh.status === 200 && crossDisposed === 2 && !fs.existsSync(crossDir), JSON.stringify({ status: crossFresh.status, crossDisposed }))
  crossC.dispose()

  // The last watching mount may leave while its release is pending: the shared
  // failed generation must survive for a later remount.
  const lastPendingId = 'session-smoke-disposal-0025'
  const lastPendingDir = place(scratchCwd, lastPendingId)
  const lastPendingLive = []
  let lastPendingDisposed = 0
  let lastPendingArrived
  const lastPendingEntered = new Promise((resolve) => { lastPendingArrived = resolve })
  let lastPendingFinish
  const lastPendingGate = new Promise((resolve) => { lastPendingFinish = resolve })
  const lastPendingAgent = { id: lastPendingId, status: 'idle' }
  const lastPendingHandle = { agent: lastPendingAgent, async dispose() { lastPendingDisposed += 1; removeLive(lastPendingLive, lastPendingId); lastPendingArrived(); await lastPendingGate; throw new Error('last dispose exploded') } }
  const lastPendingAgents = { resume(options) { lastPendingLive.push(options.resumeSessionId); return Promise.resolve(lastPendingHandle) }, get: () => lastPendingAgent }
  const lastPendingRegistry = archivedRegistry(lastPendingId)
  const lastPendingSessions = { get: (id) => lastPendingLive.includes(id) ? { id } : undefined, list: () => lastPendingLive.map((id) => ({ id })) }
  const lastPendingOptions = { fenced: true, home: scratchHome, live: lastPendingLive, agents: lastPendingAgents, registry: lastPendingRegistry, sessions: lastPendingSessions, waterfall: async () => [] }
  const lastPendingHost = fakeHost(mod, lastPendingOptions)
  await lastPendingHost.ctx.get('agents').resume({ resumeSessionId: lastPendingId })
  await Promise.resolve()
  const lastPendingRequest = request(lastPendingHost, DELETE, 'POST', JSON.stringify({ sessionId: lastPendingId }), browser)
  await lastPendingEntered
  lastPendingHost.dispose()
  lastPendingFinish()
  const lastPendingAnswer = await lastPendingRequest
  await new Promise((resolve) => setImmediate(resolve))
  const lastPendingHostAgain = fakeHost(mod, lastPendingOptions)
  const lastPendingRetry = await request(lastPendingHostAgain, DELETE, 'POST', JSON.stringify({ sessionId: lastPendingId }), browser)
  check('last watcher unload keeps pending failure for a remount',
    lastPendingAnswer.status === 500 && lastPendingRetry.status === 409 && lastPendingDisposed === 1 && fs.existsSync(lastPendingDir),
    JSON.stringify({ status: lastPendingAnswer.status, retry: lastPendingRetry.status, lastPendingDisposed }))
  lastPendingHostAgain.dispose()

  // A last-user exit drops a ready reference; a remount must not reuse the old handle.
  const idleId = 'session-smoke-disposal-0026'
  const idleDir = place(scratchCwd, idleId)
  const idleLive = []
  let idleDisposed = 0
  const idleAgent = { id: idleId, status: 'idle' }
  const idleHandle = { agent: idleAgent, async dispose() { idleDisposed += 1; removeLive(idleLive, idleId) } }
  const idleAgents = { resume(options) { idleLive.push(options.resumeSessionId); return Promise.resolve(idleHandle) }, get: () => idleAgent }
  const idleRegistry = archivedRegistry(idleId)
  const idleOptions = { fenced: true, home: scratchHome, live: idleLive, agents: idleAgents, registry: idleRegistry, waterfall: async () => [] }
  const idleHost = fakeHost(mod, idleOptions)
  await idleHost.ctx.get('agents').resume({ resumeSessionId: idleId })
  await Promise.resolve()
  idleHost.dispose()
  const idleHostAgain = fakeHost(mod, idleOptions)
  const idleAgain = await request(idleHostAgain, DELETE, 'POST', JSON.stringify({ sessionId: idleId }), browser)
  check('last watcher unload clears only a ready reference',
    idleAgain.status === 409 && idleDisposed === 0 && fs.existsSync(idleDir),
    JSON.stringify({ status: idleAgain.status, idleDisposed, exists: fs.existsSync(idleDir) }))
  idleHostAgain.dispose()

  // Finding 3: entry remains ready while the activity query waits, so an
  // external agent/disposed can forget it; the returned answer must refuse.
  const forgottenId = 'session-smoke-disposal-0021'
  const forgottenDir = place(scratchCwd, forgottenId)
  const forgottenLive = []
  const forgottenAgent = { id: forgottenId, status: 'idle' }
  let forgottenDisposed = 0
  let forgottenQueries = 0
  let forgottenArrived
  const forgottenEntered = new Promise((resolve) => { forgottenArrived = resolve })
  let forgottenFinish
  const forgottenGate = new Promise((resolve) => { forgottenFinish = resolve })
  const forgottenHandle = { agent: forgottenAgent, async dispose() { forgottenDisposed += 1; removeLive(forgottenLive, forgottenId) } }
  const forgottenAgents = { resume(options) { forgottenLive.push(options.resumeSessionId); return Promise.resolve(forgottenHandle) }, get: () => forgottenAgent }
  const forgottenRegistry = archivedRegistry(forgottenId)
  const forgottenHost = fakeHost(mod, { fenced: true, listen: true, home: scratchHome, live: forgottenLive, agents: forgottenAgents, registry: forgottenRegistry,
    waterfall: async () => { forgottenQueries += 1; forgottenArrived(); await forgottenGate; return [] } })
  await forgottenHost.ctx.get('agents').resume({ resumeSessionId: forgottenId })
  await Promise.resolve()
  const forgottenRequest = request(forgottenHost, DELETE, 'POST', JSON.stringify({ sessionId: forgottenId }), browser)
  await forgottenEntered
  await forgottenHost.emit('agent/disposed', { agent: forgottenAgent })
  forgottenFinish()
  const forgotten = await forgottenRequest
  const forgottenAgain = await request(forgottenHost, DELETE, 'POST', JSON.stringify({ sessionId: forgottenId }), browser)
  check('agent/disposed during the activity query removes the ready entry and refuses',
    forgotten.status === 409 && forgottenAgain.status === 409 && forgottenDisposed === 0 && forgottenQueries === 1 && fs.existsSync(forgottenDir),
    JSON.stringify({ status: forgotten.status, again: forgottenAgain.status, forgottenDisposed, forgottenQueries }))
  forgottenHost.dispose()

  const thrownId = 'session-smoke-disposal-0022'
  const thrownDir = place(scratchCwd, thrownId)
  const thrownLive = []
  const thrownAgent = { id: thrownId, status: 'idle' }
  let thrownDisposed = 0
  let thrownQueries = 0
  let thrownArrived
  const thrownEntered = new Promise((resolve) => { thrownArrived = resolve })
  let thrownFail
  const thrownGate = new Promise((_resolve, reject) => { thrownFail = reject })
  const thrownHandle = { agent: thrownAgent, async dispose() { thrownDisposed += 1; removeLive(thrownLive, thrownId) } }
  const thrownAgents = { resume(options) { thrownLive.push(options.resumeSessionId); return Promise.resolve(thrownHandle) }, get: () => thrownAgent }
  const thrownRegistry = archivedRegistry(thrownId)
  const thrownHost = fakeHost(mod, { fenced: true, listen: true, home: scratchHome, live: thrownLive, agents: thrownAgents, registry: thrownRegistry,
    waterfall: async () => { thrownQueries += 1; thrownArrived(); await thrownGate; return [] } })
  await thrownHost.ctx.get('agents').resume({ resumeSessionId: thrownId })
  await Promise.resolve()
  const thrownRequest = request(thrownHost, DELETE, 'POST', JSON.stringify({ sessionId: thrownId }), browser)
  await thrownEntered
  await thrownHost.emit('agent/disposed', { agent: thrownAgent })
  thrownFail(new Error('activity query exploded'))
  const thrown = await thrownRequest
  const thrownAgain = await request(thrownHost, DELETE, 'POST', JSON.stringify({ sessionId: thrownId }), browser)
  check('a failed activity query does not revive an entry forgotten while waiting',
    thrown.status === 500 && JSON.parse(thrown.body).error.includes('activity query exploded') && thrownAgain.status === 409
      && thrownDisposed === 0 && thrownQueries === 1 && fs.existsSync(thrownDir),
    JSON.stringify({ status: thrown.status, again: thrownAgain.status, thrownDisposed, thrownQueries }))
  thrownHost.dispose()

  // Finding 5: replacing the agents service while the query waits must refuse
  // even when the replacement returns the same object.
  const replacedId = 'session-smoke-disposal-0023'
  const replacedDir = place(scratchCwd, replacedId)
  const replacedLive = []
  const replacedAgent = { id: replacedId, status: 'idle' }
  let replacedDisposed = 0
  let replacedQueries = 0
  let replacedArrived
  const replacedEntered = new Promise((resolve) => { replacedArrived = resolve })
  let replacedFinish
  const replacedGate = new Promise((resolve) => { replacedFinish = resolve })
  const replacedHandle = { agent: replacedAgent, async dispose() { replacedDisposed += 1; removeLive(replacedLive, replacedId) } }
  const replacedAgents = { resume(options) { replacedLive.push(options.resumeSessionId); return Promise.resolve(replacedHandle) }, get: () => replacedAgent }
  const replacedRegistry = archivedRegistry(replacedId)
  const replacedHost = fakeHost(mod, { fenced: true, home: scratchHome, live: replacedLive, agents: replacedAgents, registry: replacedRegistry,
    waterfall: async () => { replacedQueries += 1; replacedArrived(); await replacedGate; return [] } })
  await replacedHost.ctx.get('agents').resume({ resumeSessionId: replacedId })
  await Promise.resolve()
  const originalGet = replacedHost.ctx.get
  let replaced = false
  const replacementService = { get: () => replacedAgent }
  replacedHost.ctx.get = (name) => name === 'agents' && replaced ? replacementService : originalGet(name)
  const replacedRequest = request(replacedHost, DELETE, 'POST', JSON.stringify({ sessionId: replacedId }), browser)
  await replacedEntered
  replaced = true
  replacedFinish()
  const replacedAnswer = await replacedRequest
  check('a replacement agents service during the query is refused',
    replacedAnswer.status === 409 && replacedDisposed === 0 && replacedQueries === 1 && fs.existsSync(replacedDir),
    JSON.stringify({ status: replacedAnswer.status, replacedDisposed, replacedQueries }))
  replacedHost.dispose()

  // Finding 4: after a partial uninstall the same registry refuses reinstall.
  const disposalModule = await import(pathToFileURL(path.join(ROOT, 'lib', 'host', 'session-disposal.js')).href)
  let originalResumeCalls = 0
  const originalResume = function () { originalResumeCalls += 1; return 'original-result' }
  const partialRegistry = { resume: originalResume }
  const stopPartial = disposalModule.captureAgentHandles(partialRegistry, () => {})
  Object.defineProperty(partialRegistry, 'resume', { ...Object.getOwnPropertyDescriptor(partialRegistry, 'resume'), configurable: false, writable: false })
  let partialError
  try { stopPartial() } catch (error) { partialError = error }
  let reinstallError
  try { disposalModule.captureAgentHandles(partialRegistry, () => {}) } catch (error) { reinstallError = error }
  check('a partially uninstalled capture records broken and refuses reinstallation',
    partialError instanceof Error && reinstallError instanceof Error && reinstallError.message.includes('partial uninstall')
      && partialRegistry.resume() === 'original-result' && originalResumeCalls === 1,
    JSON.stringify({ partial: String(partialError), reinstall: String(reinstallError), result: partialRegistry.resume(), calls: originalResumeCalls }))

  // Finding 6: a throwing capture restore still detaches the instance's other
  // stops and leaves shared state to the users count, without a routes clear.
  const throwingId = 'session-smoke-disposal-0024'
  const throwingDir = place(scratchCwd, throwingId)
  const throwingLive = []
  const throwingAgent = { id: throwingId, status: 'idle' }
  let throwingDisposed = 0
  const throwingResume = function (options) { throwingLive.push(options.resumeSessionId); return Promise.resolve(throwingHandle) }
  const throwingCreate = function () { return Promise.resolve(throwingHandle) }
  const throwingHandle = { agent: throwingAgent, async dispose() { throwingDisposed += 1; removeLive(throwingLive, throwingId) } }
  const throwingAgents = { resume: throwingResume, create: throwingCreate, get: () => throwingAgent }
  const throwingRegistry = archivedRegistry(throwingId)
  const throwingHost = fakeHost(mod, { fenced: true, listen: true, home: scratchHome, live: throwingLive, agents: throwingAgents, registry: throwingRegistry,
    waterfall: async () => [] })
  await throwingHost.ctx.get('agents').resume({ resumeSessionId: throwingId })
  await Promise.resolve()
  Object.defineProperty(throwingAgents, 'create', { ...Object.getOwnPropertyDescriptor(throwingAgents, 'create'), configurable: false, writable: false })
  throwingHost.dispose()
  check('a throwing restore still removes the other disposed listener and leaves its sibling restored',
    (throwingHost.listeners['agent/disposed'] ?? []).length === 0 && throwingAgents.resume === throwingResume && throwingDisposed === 0
      && fs.existsSync(throwingDir), JSON.stringify({ listeners: (throwingHost.listeners['agent/disposed'] ?? []).length, resumeSame: throwingAgents.resume === throwingResume }))
}
