/**
 * R3 host smoke: deletion barriers live in the stable sessions domain, not in
 * one AgentRegistry; requests resolve their watch binding after the body read.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT, check } from './shared.mjs'
import { archivedRegistry, place, removeLive } from './host-half-session-disposal.mjs'

const DELETE = '/dsh-claude-style/session-delete'

export async function hostSessionDisposalDomain({ mod, fakeHost, request, browser, scratchHome, scratchCwd }) {
  console.log('\nhost half — session-domain deletion barriers')

  // Finding 1: two different AgentRegistries over one sessions service share
  // pending and then failed barriers; no B handle exists yet and retries stay refused.
  const reinId = 'session-smoke-disposal-0027'
  const reinDir = place(scratchCwd, reinId)
  const reinLive = []
  const reinSessions = { get: (id) => reinLive.includes(id) ? { id } : undefined, list: () => reinLive.map((id) => ({ id })) }
  const aAgent = { id: reinId, status: 'idle' }
  let aDisposed = 0
  let aArrived
  const aEntered = new Promise((resolve) => { aArrived = resolve })
  let aFinish
  const aGate = new Promise((resolve) => { aFinish = resolve })
  const aHandle = { agent: aAgent, async dispose() { aDisposed += 1; removeLive(reinLive, reinId); aArrived(); await aGate; throw new Error('A dispose failed') } }
  const aAgents = { resume(options) { if (!reinLive.includes(reinId)) reinLive.push(options.resumeSessionId); return Promise.resolve(aHandle) }, get: () => aAgent }
  const bAgent = { id: reinId, status: 'idle' }
  let bDisposed = 0
  const bHandle = { agent: bAgent, async dispose() { bDisposed += 1; removeLive(reinLive, reinId) } }
  const bAgents = { resume(options) { if (!reinLive.includes(reinId)) reinLive.push(options.resumeSessionId); return Promise.resolve(bHandle) }, get: () => bAgent }
  const reinRegistry = archivedRegistry(reinId)
  const reinOptions = { fenced: true, home: scratchHome, live: reinLive, registry: reinRegistry, sessions: reinSessions, waterfall: async () => [] }
  const aHost = fakeHost(mod, { ...reinOptions, agents: aAgents })
  await aHost.ctx.get('agents').resume({ resumeSessionId: reinId })
  await Promise.resolve()
  const aAsk = request(aHost, DELETE, 'POST', JSON.stringify({ sessionId: reinId }), browser)
  await aEntered
  await new Promise((resolve) => setImmediate(resolve))
  const bHost = fakeHost(mod, { ...reinOptions, agents: bAgents })
  let reinCompleted = 0
  const reinBoth = Promise.all([aAsk, request(bHost, DELETE, 'POST', JSON.stringify({ sessionId: reinId }), browser)])
    .then((answers) => { reinCompleted += 1; return answers })
  await new Promise((resolve) => setImmediate(resolve))
  check('a second AgentRegistry joins the pending barrier of the same sessions store',
    aDisposed === 1 && bDisposed === 0 && reinCompleted === 0 && fs.existsSync(reinDir), JSON.stringify({ aDisposed, bDisposed, reinCompleted }))
  aFinish()
  const reinAnswers = await reinBoth
  await new Promise((resolve) => setImmediate(resolve))
  check('a failed disposal in agents A blocks agents B after the barrier settles',
    reinAnswers.every((answer) => answer.status !== 200) && reinAnswers.some((answer) => answer.status === 500)
      && bDisposed === 0 && fs.existsSync(reinDir), JSON.stringify({ statuses: reinAnswers.map((answer) => answer.status), bDisposed }))
  const bRetry = await request(bHost, DELETE, 'POST', JSON.stringify({ sessionId: reinId }), browser)
  check('a fresh AgentRegistry with no captured handle is still blocked by the failed generation',
    bRetry.status === 409 && bDisposed === 0 && fs.existsSync(reinDir), JSON.stringify({ status: bRetry.status, bDisposed }))
  await bHost.ctx.get('agents').resume({ resumeSessionId: reinId })
  await Promise.resolve()
  const bRecovered = await request(bHost, DELETE, 'POST', JSON.stringify({ sessionId: reinId }), browser)
  check('a new ticket captured by agents B lifts the old failed barrier',
    bRecovered.status === 200 && bDisposed === 1 && !fs.existsSync(reinDir), JSON.stringify({ status: bRecovered.status, bDisposed }))
  aHost.dispose()
  bHost.dispose()

  // Finding 2: the route resolves watch.disposal only after readJsonBody.  If
  // the watch rebinds during that wait, the request must use the new disposal.
  const rebindId = 'session-smoke-disposal-0028'
  const rebindDir = place(scratchCwd, rebindId)
  const rebindLive = []
  const rebindSessions = { get: (id) => rebindLive.includes(id) ? { id } : undefined, list: () => rebindLive.map((id) => ({ id })) }
  const rebindAAgent = { id: rebindId, status: 'idle' }
  let rebindADisposed = 0
  const rebindAHandle = { agent: rebindAAgent, async dispose() { rebindADisposed += 1; removeLive(rebindLive, rebindId) } }
  const rebindAAgents = { resume(options) { rebindLive.push(options.resumeSessionId); return Promise.resolve(rebindAHandle) }, get: () => rebindAAgent }
  const rebindBAgent = { id: rebindId, status: 'idle' }
  let rebindBDisposed = 0
  const rebindBHandle = { agent: rebindBAgent, async dispose() { rebindBDisposed += 1; removeLive(rebindLive, rebindId) } }
  const rebindBAgents = { resume(options) { rebindLive.push(options.resumeSessionId); return Promise.resolve(rebindBHandle) }, get: () => rebindBAgent }
  const rebindRegistry = archivedRegistry(rebindId)
  const rebindHost = fakeHost(mod, { fenced: true, home: scratchHome, live: rebindLive, agents: rebindAAgents, registry: rebindRegistry, sessions: rebindSessions, waterfall: async () => [] })
  const rebindOriginalGet = rebindHost.ctx.get
  let rebindActive = rebindAAgents
  rebindHost.ctx.get = (name) => name === 'agents' ? rebindActive : rebindOriginalGet(name)
  const rebindRequest = request(rebindHost, DELETE, 'POST', JSON.stringify({ sessionId: rebindId }), browser)
  rebindActive = rebindBAgents
  const rebindInjection = rebindHost.injectCalls.find((call) => call.deps.includes('agents'))
  rebindInjection.cb({ get: rebindHost.ctx.get })
  await rebindHost.ctx.get('agents').resume({ resumeSessionId: rebindId })
  await Promise.resolve()
  const rebindAnswer = await rebindRequest
  check('a request body wait rebind uses the newly bound disposal',
    rebindAnswer.status === 200 && rebindBDisposed === 1 && rebindADisposed === 0 && !fs.existsSync(rebindDir),
    JSON.stringify({ status: rebindAnswer.status, rebindADisposed, rebindBDisposed, exists: fs.existsSync(rebindDir) }))
  rebindHost.dispose()

  // Finding 2: a disposal whose registry identity no longer matches ctx.agents cannot release.
  const mismatchId = 'session-smoke-disposal-0029'
  const mismatchDir = place(scratchCwd, mismatchId)
  const mismatchLive = []
  const mismatchSessions = { get: (id) => mismatchLive.includes(id) ? { id } : undefined, list: () => mismatchLive.map((id) => ({ id })) }
  const mismatchBAgent = { id: mismatchId, status: 'idle' }
  let mismatchBDisposed = 0
  const mismatchBHandle = { agent: mismatchBAgent, async dispose() { mismatchBDisposed += 1; removeLive(mismatchLive, mismatchId) } }
  const mismatchBAgents = { resume(options) { mismatchLive.push(options.resumeSessionId); return Promise.resolve(mismatchBHandle) }, get: () => mismatchBAgent }
  const mismatchAAgent = { id: mismatchId, status: 'idle' }
  const mismatchAAgents = { resume(options) { mismatchLive.push(options.resumeSessionId); return Promise.resolve({ agent: mismatchAAgent, async dispose() {} }) }, get: () => mismatchAAgent }
  const mismatchRegistry = archivedRegistry(mismatchId)
  const mismatchHost = fakeHost(mod, { fenced: true, home: scratchHome, live: mismatchLive, agents: mismatchBAgents, registry: mismatchRegistry, sessions: mismatchSessions, waterfall: async () => [] })
  await mismatchHost.ctx.get('agents').resume({ resumeSessionId: mismatchId })
  await Promise.resolve()
  const mismatchOriginalGet = mismatchHost.ctx.get
  let mismatchActive = mismatchBAgents
  mismatchHost.ctx.get = (name) => name === 'agents' ? mismatchActive : mismatchOriginalGet(name)
  const mismatchRequest = request(mismatchHost, DELETE, 'POST', JSON.stringify({ sessionId: mismatchId }), browser)
  mismatchActive = mismatchAAgents
  const mismatchAnswer = await mismatchRequest
  check('a disposal from another registry identity cannot release the current service',
    mismatchAnswer.status === 409 && mismatchBDisposed === 0 && fs.existsSync(mismatchDir), JSON.stringify({ status: mismatchAnswer.status, mismatchBDisposed }))
  mismatchHost.dispose()  // Finding 3: membership cleanup is scope-bound, idempotent and A→B→A cannot
  // let an old scope cleanup leave the new membership.
  const membershipId = 'session-smoke-disposal-0030'
  const membershipModule = await import(pathToFileURL(path.join(ROOT, 'lib', 'host', 'session-disposal.js')).href)
  const memberAAgent = { id: membershipId, status: 'idle' }
  const memberAHandle = { agent: memberAAgent, async dispose() {} }
  const memberAResume = function () { return Promise.resolve(memberAHandle) }
  const memberAAgents = { resume: memberAResume, get: () => memberAAgent }
  const memberBAgent = { id: membershipId, status: 'idle' }
  const memberBHandle = { agent: memberBAgent, async dispose() {} }
  const memberBResume = function () { return Promise.resolve(memberBHandle) }
  const memberBAgents = { resume: memberBResume, get: () => memberBAgent }
  let memberActive = memberAAgents
  let memberAttach
  const memberCleanups = []
  const memberCtx = {
    get: (name) => name === 'agents' ? memberActive : undefined,
    inject: (_deps, cb) => { memberAttach = cb },
    on: () => () => {},
  }
  const memberWatch = membershipModule.watchSessionHandles(memberCtx)
  const memberAttachNow = () => memberAttach({
    get: (name) => memberCtx.get(name),
    effect: (fn) => { const cleanup = fn(); if (typeof cleanup === 'function') memberCleanups.push(cleanup); return cleanup },
  })
  memberAttachNow()
  const memberDisposalA = memberWatch.disposal
  await memberAAgents.resume()
  await Promise.resolve()
  const firstAHandle = memberDisposalA.handles.size
  memberActive = memberBAgents
  memberAttachNow()
  const leftA = memberDisposalA.handles.size === 0 && memberAAgents.resume === memberAResume && memberWatch.disposal !== memberDisposalA
  await memberBAgents.resume()
  await Promise.resolve()
  memberActive = memberAAgents
  memberAttachNow()
  await memberAAgents.resume()
  await Promise.resolve()
  const beforeOldCleanup = memberWatch.disposal.handles.size
  memberCleanups[0]()
  const afterOldCleanup = memberWatch.disposal.handles.size
  const backA = memberWatch.disposal === memberDisposalA
  memberCleanups[memberCleanups.length - 1]()
  check('A to B leaves A and an old scope cleanup cannot leave the new A membership',
    firstAHandle === 1 && leftA && backA && beforeOldCleanup === 1 && afterOldCleanup === 1
      && memberWatch.disposal.handles.size === 0 && memberAAgents.resume === memberAResume,
    JSON.stringify({ firstAHandle, leftA, backA, beforeOldCleanup, afterOldCleanup, afterZero: memberWatch.disposal.handles.size }))
  memberWatch.stop()

  // Lead R4: a same-registry scope cleanup must clear the current binding so
  // the next attach captures again and a new handle can delete the archive.
  const reregisterId = 'session-smoke-disposal-0033'
  const reregisterDir = place(scratchCwd, reregisterId)
  const reregisterLive = []
  let reregisterGeneration = 0
  let reregisterCurrent
  const reregisterDisposed = []
  const reregisterAgents = {
    resume(options) {
      const mine = ++reregisterGeneration
      const agent = { id: reregisterId, status: 'idle' }
      reregisterCurrent = agent
      if (!reregisterLive.includes(reregisterId)) reregisterLive.push(options.resumeSessionId)
      return Promise.resolve({ agent, async dispose() { reregisterDisposed.push(mine); removeLive(reregisterLive, reregisterId) } })
    },
    get: () => reregisterCurrent,
  }
  const reregisterOriginalResume = reregisterAgents.resume
  const reregisterRegistry = archivedRegistry(reregisterId)
  const reregisterSessions = { get: (id) => reregisterLive.includes(id) ? { id } : undefined, list: () => reregisterLive.map((id) => ({ id })) }
  const reregisterHost = fakeHost(mod, { fenced: true, home: scratchHome, live: reregisterLive, agents: reregisterAgents, registry: reregisterRegistry, sessions: reregisterSessions, waterfall: async () => [] })
  const reregisterInjection = reregisterHost.injectCalls.find((call) => call.deps.includes('agents'))
  const reregisterCleanup = reregisterInjection.scope.lastCleanup
  await reregisterHost.ctx.get('agents').resume({ resumeSessionId: reregisterId })
  await Promise.resolve()
  reregisterCleanup()
  const reregisterRestored = reregisterAgents.resume === reregisterOriginalResume
  reregisterInjection.cb(reregisterInjection.scope)
  const reregisterRecaptured = reregisterAgents.resume !== reregisterOriginalResume
  await reregisterHost.ctx.get('agents').resume({ resumeSessionId: reregisterId })
  await Promise.resolve()
  const reregisterAnswer = await request(reregisterHost, DELETE, 'POST', JSON.stringify({ sessionId: reregisterId }), browser)
  check('same registry attach after its scope cleanup captures a new handle and deletes the archive',
    reregisterRestored && reregisterRecaptured && reregisterAnswer.status === 200 && reregisterDisposed.join(',') === '2' && !fs.existsSync(reregisterDir),
    JSON.stringify({ restored: reregisterRestored, recaptured: reregisterRecaptured, status: reregisterAnswer.status, reregisterDisposed, exists: fs.existsSync(reregisterDir) }))
  reregisterHost.dispose()

  // Finding 4: releaseReady drops a ready entry even while its activity query is
  // pending; after the query returns the lost entry cannot dispose on remount.
  const queryReadyId = 'session-smoke-disposal-0031'
  const queryReadyDir = place(scratchCwd, queryReadyId)
  const queryReadyLive = []
  let queryReadyDisposed = 0
  let queryReadyCalls = 0
  let queryReadyArrived
  const queryReadyEntered = new Promise((resolve) => { queryReadyArrived = resolve })
  let queryReadyFinish
  const queryReadyGate = new Promise((resolve) => { queryReadyFinish = resolve })
  const queryReadyAgent = { id: queryReadyId, status: 'idle' }
  const queryReadyHandle = { agent: queryReadyAgent, async dispose() { queryReadyDisposed += 1; removeLive(queryReadyLive, queryReadyId) } }
  const queryReadyAgents = { resume(options) { queryReadyLive.push(options.resumeSessionId); return Promise.resolve(queryReadyHandle) }, get: () => queryReadyAgent }
  const queryReadyRegistry = archivedRegistry(queryReadyId)
  const queryReadySessions = { get: (id) => queryReadyLive.includes(id) ? { id } : undefined, list: () => queryReadyLive.map((id) => ({ id })) }
  const queryReadyOptions = { fenced: true, home: scratchHome, live: queryReadyLive, agents: queryReadyAgents, registry: queryReadyRegistry, sessions: queryReadySessions,
    waterfall: async () => { queryReadyCalls += 1; if (queryReadyCalls === 1) { queryReadyArrived(); await queryReadyGate; return [{ kind: 'turn' }] } return [] } }
  const queryReadyHost = fakeHost(mod, queryReadyOptions)
  await queryReadyHost.ctx.get('agents').resume({ resumeSessionId: queryReadyId })
  await Promise.resolve()
  const queryReadyRequest = request(queryReadyHost, DELETE, 'POST', JSON.stringify({ sessionId: queryReadyId }), browser)
  await queryReadyEntered
  queryReadyHost.dispose()
  queryReadyFinish()
  const queryReadyAnswer = await queryReadyRequest
  const queryReadyAgain = fakeHost(mod, queryReadyOptions)
  const queryReadyRetry = await request(queryReadyAgain, DELETE, 'POST', JSON.stringify({ sessionId: queryReadyId }), browser)
  check('last watcher unload drops a ready entry with a pending query and remount cannot dispose it',
    queryReadyAnswer.status === 409 && queryReadyRetry.status === 409 && queryReadyDisposed === 0 && queryReadyCalls === 1 && fs.existsSync(queryReadyDir),
    JSON.stringify({ first: queryReadyAnswer.status, retry: queryReadyRetry.status, queryReadyDisposed, queryReadyCalls }))
  queryReadyAgain.dispose()

  const queryThrowId = 'session-smoke-disposal-0032'
  const queryThrowDir = place(scratchCwd, queryThrowId)
  const queryThrowLive = []
  let queryThrowDisposed = 0
  let queryThrowCalls = 0
  let queryThrowArrived
  const queryThrowEntered = new Promise((resolve) => { queryThrowArrived = resolve })
  let queryThrowFail
  const queryThrowGate = new Promise((_resolve, reject) => { queryThrowFail = reject })
  const queryThrowAgent = { id: queryThrowId, status: 'idle' }
  const queryThrowHandle = { agent: queryThrowAgent, async dispose() { queryThrowDisposed += 1; removeLive(queryThrowLive, queryThrowId) } }
  const queryThrowAgents = { resume(options) { queryThrowLive.push(options.resumeSessionId); return Promise.resolve(queryThrowHandle) }, get: () => queryThrowAgent }
  const queryThrowRegistry = archivedRegistry(queryThrowId)
  const queryThrowSessions = { get: (id) => queryThrowLive.includes(id) ? { id } : undefined, list: () => queryThrowLive.map((id) => ({ id })) }
  const queryThrowOptions = { fenced: true, home: scratchHome, live: queryThrowLive, agents: queryThrowAgents, registry: queryThrowRegistry, sessions: queryThrowSessions,
    waterfall: async () => { queryThrowCalls += 1; if (queryThrowCalls === 1) { queryThrowArrived(); await queryThrowGate } return [] } }
  const queryThrowHost = fakeHost(mod, queryThrowOptions)
  await queryThrowHost.ctx.get('agents').resume({ resumeSessionId: queryThrowId })
  await Promise.resolve()
  const queryThrowRequest = request(queryThrowHost, DELETE, 'POST', JSON.stringify({ sessionId: queryThrowId }), browser)
  await queryThrowEntered
  queryThrowHost.dispose()
  queryThrowFail(new Error('query throw after unload'))
  const queryThrowAnswer = await queryThrowRequest
  const queryThrowAgain = fakeHost(mod, queryThrowOptions)
  const queryThrowRetry = await request(queryThrowAgain, DELETE, 'POST', JSON.stringify({ sessionId: queryThrowId }), browser)
  check('last watcher unload drops a ready entry when its query later throws',
    queryThrowAnswer.status === 500 && queryThrowRetry.status === 409 && queryThrowDisposed === 0 && queryThrowCalls === 1 && fs.existsSync(queryThrowDir),
    JSON.stringify({ first: queryThrowAnswer.status, retry: queryThrowRetry.status, queryThrowDisposed, queryThrowCalls }))
  queryThrowAgain.dispose()

  // Finding 5: rollback failure during installation leaves the capture marked
  // broken and stored, so a second install throws rather than inheriting wrappers.
  const oneFn = function () {}
  const twoFn = function () {}
  const brokenBase = { create: oneFn, resume: twoFn }
  let sawSecond = false
  const brokenProxy = new Proxy(brokenBase, { defineProperty(target, name, descriptor) {
    if (name === 'resume' && !sawSecond) { sawSecond = true; throw new Error('second define exploded') }
    if (name === 'create' && sawSecond) throw new Error('rollback exploded')
    return Reflect.defineProperty(target, name, descriptor)
  } })
  let brokenInstallError
  try { membershipModule.captureAgentHandles(brokenProxy, () => {}) } catch (error) { brokenInstallError = error }
  const afterFailedCreate = brokenBase.create
  let brokenReinstallError
  try { membershipModule.captureAgentHandles(brokenProxy, () => {}) } catch (error) { brokenReinstallError = error }
  check('a failed definition whose rollback also fails stays broken and refuses reinstall',
    brokenInstallError instanceof AggregateError && sawSecond && brokenBase.create === afterFailedCreate && brokenBase.resume === twoFn
      && brokenReinstallError instanceof Error && brokenReinstallError.message.includes('partial uninstall'),
    JSON.stringify({ first: String(brokenInstallError), second: String(brokenReinstallError), sameCreate: brokenBase.create === afterFailedCreate }))

  // Finding 6: an initialization throw after watch creation must still run its
  // cleanup: the listener, capture wrapper and user membership are released.
  const initOriginalResume = function (options) { return Promise.resolve({ agent: { id: options.resumeSessionId, status: 'idle' }, async dispose() {} }) }
  const initAgents = { resume: initOriginalResume, get: () => ({ id: 'session-smoke-init-0001', status: 'idle' }) }
  const initOptions = { fenced: true, home: scratchHome, listen: true, throwOnListen: 'session/event', agents: initAgents }
  let initError
  try { fakeHost(mod, initOptions) } catch (error) { initError = error }
  const initListenerCount = (initError?.listeners?.['agent/disposed'] ?? []).length
  check('a post-watch initialization throw cleans its listener and capture wrapper',
    initError instanceof Error && initError.message.includes('listener init exploded') && initAgents.resume === initOriginalResume && initListenerCount === 0,
    JSON.stringify({ error: String(initError), restored: initAgents.resume === initOriginalResume, initListenerCount }))
  const initRecovered = fakeHost(mod, { ...initOptions, throwOnListen: undefined })
  await initRecovered.ctx.get('agents').resume({ resumeSessionId: 'session-smoke-init-0001' })
  initRecovered.dispose()
  check('a thrown watch initialization released its user membership for a later install',
    initAgents.resume === initOriginalResume, String(initAgents.resume === initOriginalResume))

  const remountId = 'session-smoke-disposal-0034'
  const remountDir = place(scratchCwd, remountId)
  const remountLive = []
  const remountSessions = () => ({ get: (id) => remountLive.includes(remountId) ? { id } : undefined, list: () => remountLive.map((id) => ({ id })) })
  const remountAgent = { id: remountId, status: 'idle' }
  let remountDispose = 0
  let remountArrived
  const remountEntered = new Promise((resolve) => { remountArrived = resolve })
  let remountFail
  const remountGate = new Promise((_resolve, reject) => { remountFail = reject })
  const remountHandle = { agent: remountAgent, async dispose() { remountDispose += 1; removeLive(remountLive, remountId); remountArrived(); await remountGate } }
  const remountAgents = { resume(options) { remountLive.push(options.resumeSessionId); return Promise.resolve(remountHandle) }, get: () => remountAgent }
  const remountOptions = { fenced: true, home: scratchHome, live: remountLive, agents: remountAgents, registry: archivedRegistry(remountId), waterfall: async () => [] }
  const remountHost = fakeHost(mod, { ...remountOptions, sessions: remountSessions() })
  await remountHost.ctx.get('agents').resume({ resumeSessionId: remountId })
  await Promise.resolve()
  const remountAsk = request(remountHost, DELETE, 'POST', JSON.stringify({ sessionId: remountId }), browser)
  await remountEntered
  const remountGet = remountHost.ctx.get
  remountHost.ctx.get = (name) => name === 'sessions' ? undefined : remountGet(name)
  const remountMissing = request(remountHost, DELETE, 'POST', JSON.stringify({ sessionId: remountId }), browser)
  remountFail(new Error('remount disposal failed'))
  const remountAnswers = await Promise.all([remountAsk, remountMissing])
  const remountNewSessions = fakeHost(mod, { ...remountOptions, sessions: remountSessions() })
  const remountRetry = await request(remountNewSessions, DELETE, 'POST', JSON.stringify({ sessionId: remountId }), browser)
  check('the sessions root preserves pending and failed barriers while the service is absent or replaced',
    remountAnswers.every((answer) => answer.status !== 200) && remountRetry.status === 409 && remountDispose === 1 && fs.existsSync(remountDir),
    JSON.stringify({ statuses: remountAnswers.map((answer) => answer.status), retry: remountRetry.status, remountDispose }))
  remountHost.dispose()
  remountNewSessions.dispose()

  const duplicateId = 'session-smoke-disposal-0035'
  const duplicateDir = place(scratchCwd, duplicateId)
  const duplicateLive = []
  const duplicateAgent = { id: duplicateId, status: 'idle' }
  let duplicateDispose = 0
  let duplicateArrived
  const duplicateEntered = new Promise((resolve) => { duplicateArrived = resolve })
  let duplicateFail
  const duplicateGate = new Promise((_resolve, reject) => { duplicateFail = reject })
  const duplicateHandle = { agent: duplicateAgent, async dispose() { duplicateDispose += 1; removeLive(duplicateLive, duplicateId); duplicateArrived(); await duplicateGate } }
  const duplicateAnswer = Promise.resolve(duplicateHandle)
  const duplicateAgents = { resume(options) { if (!duplicateLive.includes(duplicateId)) duplicateLive.push(options.resumeSessionId); return duplicateAnswer }, get: () => duplicateAgent }
  const duplicateHost = fakeHost(mod, { fenced: true, home: scratchHome, live: duplicateLive, agents: duplicateAgents, registry: archivedRegistry(duplicateId), waterfall: async () => [] })
  await duplicateHost.ctx.get('agents').resume({ resumeSessionId: duplicateId })
  await Promise.resolve()
  const duplicateAsk = request(duplicateHost, DELETE, 'POST', JSON.stringify({ sessionId: duplicateId }), browser)
  await duplicateEntered
  await duplicateHost.ctx.get('agents').resume({ resumeSessionId: duplicateId })
  duplicateFail(new Error('duplicate disposal failed'))
  const duplicateFirst = await duplicateAsk
  await duplicateHost.ctx.get('agents').resume({ resumeSessionId: duplicateId })
  await Promise.resolve()
  const duplicateRetry = await request(duplicateHost, DELETE, 'POST', JSON.stringify({ sessionId: duplicateId }), browser)
  check('repeated fulfillment of one Agent cannot lift its failed generation',
    duplicateFirst.status === 500 && duplicateRetry.status === 409 && duplicateDispose === 1 && fs.existsSync(duplicateDir),
    JSON.stringify({ first: duplicateFirst.status, retry: duplicateRetry.status, duplicateDispose }))
  duplicateHost.dispose()

  const orderedId = 'session-smoke-disposal-0036'
  const orderedDir = place(scratchCwd, orderedId)
  const orderedLive = []
  const orderedSessions = { get: (id) => orderedLive.includes(orderedId) ? { id } : undefined, list: () => orderedLive.map((id) => ({ id })) }
  const orderedAAgent = { id: orderedId, status: 'idle' }
  let orderedADispose = 0
  let orderedAResolve
  const orderedAResult = new Promise((resolve) => { orderedAResolve = resolve })
  const orderedAAgents = { resume() { return orderedAResult }, get: () => orderedAAgent }
  const orderedOptions = { fenced: true, home: scratchHome, live: orderedLive, registry: archivedRegistry(orderedId), sessions: orderedSessions, waterfall: async () => [] }
  const orderedAHost = fakeHost(mod, { ...orderedOptions, agents: orderedAAgents })
  const orderedALate = orderedAHost.ctx.get('agents').resume({ resumeSessionId: orderedId })
  const orderedBAgent = { id: orderedId, status: 'idle' }
  const orderedBHandle = { agent: orderedBAgent, async dispose() {} }
  const orderedBAgents = { resume(options) { orderedLive.push(options.resumeSessionId); return Promise.resolve(orderedBHandle) }, get: () => orderedBAgent }
  const orderedBHost = fakeHost(mod, { ...orderedOptions, agents: orderedBAgents })
  await orderedBHost.ctx.get('agents').resume({ resumeSessionId: orderedId })
  await Promise.resolve()
  removeLive(orderedLive, orderedId)
  await orderedBHost.emit('agent/disposed', { agent: orderedBAgent })
  if (!orderedLive.includes(orderedId)) orderedLive.push(orderedId)
  orderedAResolve({ agent: orderedAAgent, async dispose() { orderedADispose += 1; removeLive(orderedLive, orderedId) } })
  await orderedALate
  await Promise.resolve()
  const orderedAnswer = await request(orderedAHost, DELETE, 'POST', JSON.stringify({ sessionId: orderedId }), browser)
  check('an older out-of-order Agent cannot use a newer disposed generation to authorize release',
    orderedAnswer.status === 409 && orderedADispose === 0 && fs.existsSync(orderedDir), JSON.stringify({ status: orderedAnswer.status, orderedADispose }))
  orderedAHost.dispose()
  orderedBHost.dispose()

  const overlapModule = membershipModule
  const overlapId = 'session-smoke-disposal-0037'
  let overlapCurrent
  let overlapGeneration = 0
  const overlapAgents = {
    resume() { const agent = { id: overlapId, status: 'idle' }; overlapCurrent = agent; overlapGeneration += 1; return Promise.resolve({ agent, async dispose() {} }) },
    get: () => overlapCurrent,
  }
  const overlapOriginal = overlapAgents.resume
  let overlapAttach
  const overlapCleanups = []
  const overlapCtx = {
    get: (name) => name === 'agents' ? overlapAgents : name === 'dshHomePath' ? (...parts) => path.join(scratchHome, ...parts) : undefined,
    inject: (_deps, cb) => { overlapAttach = cb },
    on: () => () => {},
  }
  const overlapWatch = overlapModule.watchSessionHandles(overlapCtx)
  const overlapAttachNow = () => overlapAttach({
    get: overlapCtx.get,
    effect: (fn) => { const cleanup = fn(); if (typeof cleanup === 'function') overlapCleanups.push(cleanup); return cleanup },
  })
  overlapAttachNow()
  overlapAttachNow()
  overlapCleanups[0]()
  const overlapWrapped = overlapAgents.resume !== overlapOriginal
  await overlapAgents.resume()
  await Promise.resolve()
  const overlapCaptured = overlapWatch.disposal.handles.size === 1 && overlapGeneration === 1
  overlapCleanups[1]()
  check('overlapping scopes on one registry keep independent capture memberships',
    overlapWrapped && overlapCaptured && overlapAgents.resume === overlapOriginal,
    JSON.stringify({ overlapWrapped, overlapCaptured, restored: overlapAgents.resume === overlapOriginal }))
  overlapWatch.stop()

  const observerOriginal = () => Promise.resolve({ agent: { id: 'observer-agent', status: 'idle' }, async dispose() {} })
  const observerRegistry = { resume: observerOriginal }
  const observerErrors = []
  let observerSecond = 0
  let observerUnhandled = 0
  const observerOnUnhandled = () => { observerUnhandled += 1 }
  process.on('unhandledRejection', observerOnUnhandled)
  let observerResult
  let observerStopFirst = () => {}
  let observerStopSecond = () => {}
  try {
    observerStopFirst = overlapModule.captureAgentHandles(observerRegistry, () => { throw new Error('observer exploded') }, (error) => observerErrors.push(String(error)))
    observerStopSecond = overlapModule.captureAgentHandles(observerRegistry, () => { observerSecond += 1 }, (error) => observerErrors.push(String(error)))
    observerResult = await observerRegistry.resume()
    await new Promise((resolve) => setImmediate(resolve))
  } finally {
    observerStopSecond()
    observerStopFirst()
    process.removeListener('unhandledRejection', observerOnUnhandled)
  }
  check('a handle observer failure is reported without rejecting the original result or other observers',
    observerResult?.agent?.id === 'observer-agent' && observerSecond === 1 && observerErrors.length === 1 && observerErrors[0].includes('observer exploded')
      && observerUnhandled === 0 && observerRegistry.resume === observerOriginal,
    JSON.stringify({ observerSecond, observerErrors, observerUnhandled }))

  for (const status of [undefined, 'unknown']) {
    const statusId = 'session-smoke-disposal-status-' + String(status)
    const statusDir = place(scratchCwd, statusId)
    const statusLive = []
    const statusAgent = { id: statusId, status: status === undefined ? undefined : 'idle' }
    let statusDispose = 0
    let statusArrived = () => {}
    const statusEntered = new Promise((resolve) => { statusArrived = resolve })
    const statusHandle = { agent: statusAgent, async dispose() { statusDispose += 1; removeLive(statusLive, statusId) } }
    const statusAgents = { resume(options) { statusLive.push(options.resumeSessionId); return Promise.resolve(statusHandle) }, get: () => statusAgent }
    const statusHost = fakeHost(mod, { fenced: true, home: scratchHome, live: statusLive, agents: statusAgents, registry: archivedRegistry(statusId),
      waterfall: async () => { if (status === 'unknown') { statusAgent.status = 'unknown'; statusArrived() } return [] } })
    await statusHost.ctx.get('agents').resume({ resumeSessionId: statusId })
    await Promise.resolve()
    const statusRequest = request(statusHost, DELETE, 'POST', JSON.stringify({ sessionId: statusId }), browser)
    if (status === 'unknown') await statusEntered
    const statusAnswer = await statusRequest
    check('a session agent must be explicitly idle before disposal: ' + String(status),
      statusAnswer.status === 409 && statusDispose === 0 && fs.existsSync(statusDir), JSON.stringify({ status: statusAnswer.status, statusDispose }))
    statusHost.dispose()
  }
}
