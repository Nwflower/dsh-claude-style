/**
 * The smoke's session panel sections, in Node: the route the sections read, its
 * answer folded from a session's log and projections, and the fence and id
 * checks every read of the user's own session runs (D75, D113).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runsPath } from '../../../scripts/shared/debug-paths.mjs'
import { ROOT } from './shared.mjs'
import { check } from './shared.mjs'
import { hostPanelRound } from './host-half-panel-round.mjs'

/**
 * Run the session panel route checks.
 *
 * @param options.mod - the host-half module (lib/host/index.js).
 * @param options.fakeHost - the fake cordis context (host-half.mjs).
 * @param options.request - one request through a registered route (host-half.mjs).
 * @param options.browser - the headers of a same-origin loopback page.
 * @param options.crossSite - the headers of a page from another origin.
 * @param options.scratchHome - the scratch harness home.
 */
async function hostPanel({ mod, fakeHost, request, browser, crossSite, scratchHome }) {
  console.log('\nhost half — the session panel sections')
  let backend
  let registered = true
  let executions = 0
  const liveAgent = { status: 'idle', ctx: { get: (name) => name === 'compaction' ? backend : undefined } }
  const splitWrite = [{ seq: 1, type: 'tool/call', data: { callId: 'split-write', name: 'write', arguments: JSON.stringify({ file_path: 'split-note.md' }) } }]
  const panelHost = fakeHost(mod, {
    fenced: true,
    home: scratchHome,
    events: {
      'session-overview': [
        {
          seq: 1,
          time: Date.parse('2026-10-17T02:00:00Z'),
          type: 'deliverables/presented',
          data: { turn: 1, callId: 'call-1', files: [{ path: '/panel/does-not-exist/notes.md' }] },
        },
        {
          seq: 2,
          time: Date.parse('2026-10-17T02:00:00Z'),
          type: 'tool/result',
          data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'call-read' }, toolCallId: 'call-read', content: [{ type: 'text', text: 'finished-line\n' }] } },
        },
      ],
      'split-write': splitWrite,
    },
    projections: {
      'session-overview': {
        workingDirectory: '/panel/does-not-exist',
        contextPressure: { projectedTokens: 32_000, contextWindow: 1_000_000 },
        sessionStats: { turns: 2, steps: 9, llmMs: 61_000, toolMs: 12_000, ttftMs: 3_000, ttftSteps: 2, decodeMs: 40_000, decodeTokens: 246 },
        tokenUsage: { uncachedInputTokens: 9_200, cacheReadTokens: 5_800, cacheWriteTokens: 92_000, outputTokens: 246 },
      },
    },
    stored: [
      { header: { id: 'session-overview' }, revision: 'o1' },
      { header: { id: 'split-write' }, revision: 's1' },
    ],
    // The agent registry and the command registry, as the context section's
    // compact control reads them: the press runs the host's own `/compact` command (D118).
    agents: { get: (id) => (id === 'session-overview' ? liveAgent : undefined) },
    commands: {
      find: (agent, name) => registered && agent === liveAgent && name === 'compact' ? { name } : undefined,
      async execute(agent, line) {
        executions += 1
        if (!registered || line !== '/compact' || agent !== liveAgent) return undefined
        return { commandId: 'cmd-1', result: { kind: 'success', text: 'Compacted 2 history items (~4096 tokens).' } }
      },
    },
  })
  const refusedPanel = await request(panelHost, '/dsh-claude-style/session-panel?id=session-overview', 'GET', '', crossSite)
  check('cross-site page: the session overview is refused',
    refusedPanel.status === 401 || refusedPanel.status === 403, `HTTP ${refusedPanel.status}`)
  const shapedPanel = await request(panelHost, '/dsh-claude-style/session-panel?id=..%2Fetc', 'GET', '', browser)
  check('a session id that names a path is refused by the overview', shapedPanel.status === 400, `HTTP ${shapedPanel.status}`)
  const panelAnswer = await request(panelHost, '/dsh-claude-style/session-panel?id=session-overview', 'GET', '', browser)
  const panelBody = panelAnswer.status === 200 ? JSON.parse(panelAnswer.body) : null
  check('the overview answers the working directory, the context reading and the presented file',
    panelBody !== null && panelBody.ok === true &&
      panelBody.value?.directory === resolve('/panel/does-not-exist') &&
      panelBody.value?.context?.used === 32_000 && panelBody.value?.context?.window === 1_000_000 &&
      panelBody.value?.outputs?.length === 1 && panelBody.value.outputs[0].name === 'notes.md' &&
      panelBody.value.outputs[0].origin === 'presented' && panelBody.value.outputs[0].kind === 'document',
    JSON.stringify(panelBody?.value ?? panelBody))
  check('the overview leaves the work around the conversation to the host panel\'s own sections',
    panelBody !== null && !('background' in panelBody.value) && !('changes' in panelBody.value),
    JSON.stringify(Object.keys(panelBody?.value ?? {})))
  const parts = panelBody?.value?.context?.parts ?? []
  check('the composition is priced from the session log, the tool result included',
    parts.some((part) => part.kind === 'tool-result') && parts.every((part) => Number.isInteger(part.tokens) && part.tokens > 0),
    JSON.stringify(parts))
  check('the overview leaves the session\'s figures to the host\'s own projections, which the page reads',
    panelBody !== null && !('stats' in panelBody.value),
    JSON.stringify(Object.keys(panelBody?.value ?? {})))
  const pendingAnswer = await request(panelHost, '/dsh-claude-style/session-panel?id=split-write', 'GET', '', browser)
  check('a pending write is absent until its result arrives', JSON.parse(pendingAnswer.body).value.outputs.length === 0)
  splitWrite.push({ seq: 2, type: 'tool/result', data: { message: { source: { callId: 'split-write' }, content: [] } } })
  // The panel's answer cache lasts 1200ms; the next request must fold a new batch.
  await new Promise(resolve => setTimeout(resolve, 1300))
  const splitAnswer = await request(panelHost, '/dsh-claude-style/session-panel?id=split-write', 'GET', '', browser)
  const splitOutputs = JSON.parse(splitAnswer.body).value.outputs
  check('a write completed in a later poll remains an output', splitOutputs.length === 1 && splitOutputs[0].path === 'split-note.md', JSON.stringify(splitOutputs))
  // The compaction backend's own defaults: 80% of a 1M window, under the room the
  // request's own output reservation and the 65,536-token headroom leave (D118).
  check('the context reading states where automatic compaction fires',
    panelBody?.value?.context?.compaction?.thresholdTokens === 800_000 && panelBody.value.context.compaction.manual,
    JSON.stringify(panelBody?.value?.context?.compaction ?? null))
  const contextNow = async () => {
    const answer = await request(panelHost, '/dsh-claude-style/session-panel?id=session-overview', 'GET', '', browser)
    return JSON.parse(answer.body).value.context
  }
  registered = false
  const inactive = await contextNow()
  check('an unrelated command registry supplies no compaction estimate',
    inactive.used === 32_000 && !('compaction' in inactive), JSON.stringify(inactive))
  backend = { config: { thresholdRatio: 0.7 } }
  const automatic = await contextNow()
  check('a readable backend without the command supplies only its automatic threshold',
    automatic.compaction?.thresholdTokens === 700_000 && automatic.compaction.manual === false, JSON.stringify(automatic))
  registered = true
  backend.config.auto = false
  check('a backend with automatic compaction off supplies no countdown', (await contextNow()).compaction === undefined)
  backend = undefined
  check('the cached panel notices the isolated command without running it',
    (await contextNow()).compaction?.manual === true && executions === 0)
  // DSH 0.4.0-alpha.2 backends expose compactRange/minSummaryTokens and use 0.9 / 32768 without deducting reserved output.
  backend = { compactRange: () => {}, config: { minSummaryTokens: 16_384 } }
  const currentDefault = await contextNow()
  check('a DSH 0.4.0-alpha.2 backend defaults to 90% of a 1M window',
    currentDefault.compaction?.thresholdTokens === 900_000 && currentDefault.compaction.manual === true,
    JSON.stringify(currentDefault.compaction ?? null))
  {
    const modernAgent = { status: 'idle', ctx: { get: (name) => name === 'compaction' ? { compactRange: () => {}, config: { minSummaryTokens: 16_384 } } : undefined } }
    const modernHost = fakeHost(mod, {
      fenced: true,
      home: scratchHome,
      events: {
        'session-modern-300k': [
          { seq: 1, time: Date.parse('2026-10-17T02:00:00Z'), type: 'request/header', data: { header: { config: { provider: 'p', model: 'm', maxTokens: 32_768 }, tools: [] } } },
        ],
      },
      projections: {
        'session-modern-300k': {
          workingDirectory: '/panel/modern',
          contextPressure: { projectedTokens: 120_000, contextWindow: 300_000 },
        },
      },
      stored: [{ header: { id: 'session-modern-300k' }, revision: 'm1' }],
      agents: { get: (id) => (id === 'session-modern-300k' ? modernAgent : undefined) },
      commands: { find: (agent, name) => (agent === modernAgent && name === 'compact' ? { name } : undefined), execute: async () => undefined },
    })
    const modernAnswer = await request(modernHost, '/dsh-claude-style/session-panel?id=session-modern-300k', 'GET', '', browser)
    const modernCompaction = JSON.parse(modernAnswer.body).value?.context?.compaction
    check('a DSH 0.4.0-alpha.2 300k window does not deduct request output reservation',
      modernCompaction?.thresholdTokens === 267_232 && modernCompaction.manual === true,
      JSON.stringify(modernCompaction ?? null))
    modernHost.dispose()
  }
  {
    const isolatedAgent = { status: 'idle', ctx: { get: () => undefined } }
    const isolatedModernHost = fakeHost(mod, {
      fenced: true,
      home: scratchHome,
      events: { 'session-isolated-modern': [] },
      projections: {
        'session-isolated-modern': {
          workingDirectory: '/panel/isolated',
          contextPressure: { projectedTokens: 120_000, contextWindow: 1_000_000 },
        },
      },
      stored: [{ header: { id: 'session-isolated-modern' }, revision: 'i1' }],
      registry: { archivedSessionIds: [], environments: { mainDirectory: () => '/panel/isolated' } },
      agents: { get: (id) => (id === 'session-isolated-modern' ? isolatedAgent : undefined) },
      commands: { find: (agent, name) => (agent === isolatedAgent && name === 'compact' ? { name } : undefined), execute: async () => undefined },
    })
    const isolatedAnswer = await request(isolatedModernHost, '/dsh-claude-style/session-panel?id=session-isolated-modern', 'GET', '', browser)
    const isolatedCompaction = JSON.parse(isolatedAnswer.body).value?.context?.compaction
    check('an isolated DSH 0.4+ backend detected via workspace environments uses the 0.9 / 32768 default',
      isolatedCompaction?.thresholdTokens === 900_000 && isolatedCompaction.manual === true,
      JSON.stringify(isolatedCompaction ?? null))
    isolatedModernHost.dispose()
  }
  backend = undefined
  const compacted = await request(panelHost, '/dsh-claude-style/session-compact?id=session-overview', 'POST', '', browser)
  const compactBody = compacted.status === 200 ? JSON.parse(compacted.body) : null
  check('one press runs the host\'s own compact command',
    compactBody !== null && compactBody.ok === true && compactBody.text === 'Compacted 2 history items (~4096 tokens).',
    JSON.stringify(compactBody ?? compacted))
  const refusedCompact = await request(panelHost, '/dsh-claude-style/session-compact?id=session-overview', 'POST', '', crossSite)
  check('a cross-site page cannot compact the session',
    refusedCompact.status === 401 || refusedCompact.status === 403, `HTTP ${refusedCompact.status}`)
  const shapedCompact = await request(panelHost, '/dsh-claude-style/session-compact?id=..%2Fetc', 'POST', '', browser)
  check('a compact ask that names a path is refused', shapedCompact.status === 400, `HTTP ${shapedCompact.status}`)
  const readCompact = await request(panelHost, '/dsh-claude-style/session-compact?id=session-overview', 'GET', '', browser)
  check('a read of the compact route is refused', readCompact.status === 405, `HTTP ${readCompact.status}`)
  const agentlessCompact = await request(panelHost, '/dsh-claude-style/session-compact?id=split-write', 'POST', '', browser)
  const agentlessBody = agentlessCompact.status === 200 ? JSON.parse(agentlessCompact.body) : null
  check('a session with no live agent answers why it could not compact',
    agentlessBody !== null && agentlessBody.ok === false && agentlessBody.code === 'no-agent',
    JSON.stringify(agentlessBody ?? agentlessCompact))
  await hostPanelRound({ mod, fakeHost, request, browser, scratchHome })

  // Live session-cost and session-panel skip redundant full reads while live.seq is unchanged or tail-readable.
  {
    // The lane owns its home: the shared scratch home is wiped by later sections,
    // and a price cache written there would not survive to the first ask.
    const liveHome = runsPath(ROOT, 'smoke', 'panel-live-home')
    rmSync(liveHome, { recursive: true, force: true })
    // The warm-cache lane judges incremental folds, so it starts from the table
    // this build ships, held as a fresh cache: no fetch runs mid-lane, and a
    // table arriving mid-lane would re-price every fold with a full read by design.
    const shippedPrices = JSON.parse(readFileSync(new URL('../../../lib/prices.json', import.meta.url), 'utf8'))
    const priceCacheDir = join(liveHome, 'cache', 'dsh-claude-style')
    mkdirSync(priceCacheDir, { recursive: true })
    writeFileSync(join(priceCacheDir, 'prices.json'), JSON.stringify({ fetchedAt: Date.now(), document: shippedPrices }))
    const liveEvents = [
      { seq: 0, type: 'session/start', time: 1_700_000_000_000, data: { header: { cwd: '/panel/live' } } },
      { seq: 1, type: 'assistant/message', time: 1_700_000_000_100, data: { turn: 1, step: 0, usage: { inputTokens: 1000, outputTokens: 100 }, message: { source: { model: 'kimi-k3' } } } },
    ]
    const reads = []
    const tails = []
    const releases = []
    const liveHost = fakeHost(mod, {
      fenced: true,
      home: liveHome,
      listen: true,
      live: ['session-live'],
      events: { 'session-live': liveEvents },
      projections: { 'session-live': { workingDirectory: '/panel/live', sessionStats: { turns: 1, steps: 1 }, tokenUsage: { uncachedInputTokens: 1000, outputTokens: 100 } } },
      reads,
      tails,
      releases,
    })
    const firstPanel = await request(liveHost, '/dsh-claude-style/session-panel?id=session-live', 'GET', '', browser)
    const readsAfterCold = reads.length
    check('live session-panel cold open succeeds', firstPanel.status === 200 && readsAfterCold > 0, JSON.stringify({ status: firstPanel.status, reads }))
    // Wait past ANSWER_TTL_MS (1200ms); unchanged live.seq must NOT trigger another observeSession.
    await new Promise(resolve => setTimeout(resolve, 1300))
    const secondPanel = await request(liveHost, '/dsh-claude-style/session-panel?id=session-live', 'GET', '', browser)
    check('live session-panel with unchanged seq reuses cached answer past ANSWER_TTL_MS',
      secondPanel.status === 200 && reads.length === readsAfterCold, JSON.stringify({ status: secondPanel.status, readsAfterCold, reads }))

    // The panel carries no cost, so the first cost ask is the one that folds the log.
    const firstCost = await request(liveHost, '/dsh-claude-style/session-cost?id=session-live', 'GET', '', browser)
    const readsAfterCostCold = reads.length
    const secondCost = await request(liveHost, '/dsh-claude-style/session-cost?id=session-live', 'GET', '', browser)
    liveEvents.push({ seq: 2, type: 'assistant/message', time: 1_700_000_000_200, data: { turn: 2, step: 0, usage: { inputTokens: 1000, outputTokens: 100 }, message: { source: { model: 'kimi-k3' } } } })
    const thirdCost = await request(liveHost, '/dsh-claude-style/session-cost?id=session-live', 'GET', '', browser)
    const c1 = JSON.parse(firstCost.body).value
    const c2 = JSON.parse(secondCost.body).value
    const c3 = JSON.parse(thirdCost.body).value
    check('live session-cost reuses warm cache and advances new events incrementally via snapshotEvents',
      reads.length === readsAfterCostCold
        && tails.some(([id, from]) => id === 'session-live' && from === 2)
        && c1 !== null && c2 !== null && c2.usd === c1.usd && c3 !== null && c3.usd === c1.usd * 2,
      JSON.stringify({ readsAfterCostCold, reads, tails, c1, c2, c3 }))
    const id = 'session-live'
    const session = liveHost.ctx.get('sessions').get(id)
    const settlement = { ...liveEvents[2], seq: 3, data: { ...liveEvents[2].data, turn: 3 } }
    liveEvents.push(settlement)
    const beforeEvents = tails.length
    await liveHost.emit('session/event', session, settlement)
    await liveHost.emit('session/event', session, settlement)
    const advanced = await request(liveHost, '/dsh-claude-style/session-cost?id=session-live', 'GET', '', browser)
    const refreshed = await request(liveHost, '/dsh-claude-style/session-panel?id=session-live', 'GET', '', browser)
    check('a repeated event updates cost only once and invalidates the panel without an extra tail read',
      JSON.parse(advanced.body).value.usd === c1.usd * 3 && refreshed.status === 200 && tails.length === beforeEvents
        && reads.length === readsAfterCostCold + 1 && releases.length === reads.length, JSON.stringify({ reads, releases, tails }))
    const { readSessionLog } = await import('../../../lib/host/session-log.js')
    const before = reads.length
    const observe = (seq, label) => readSessionLog(liveHost.ctx, id, seq, label)
    await Promise.all([observe(4, 'cost'), observe(4, 'usage'), observe(5, 'search')])
    await observe(5, 'cost')
    check('concurrent live reads share only the same cursor and keep no completed logs',
      reads.length === before + 3 && releases.length === reads.length, JSON.stringify({ before, reads, releases }))
    liveHost.dispose()
    check('disposing live folds releases their session event subscriptions', liveHost.listeners['session/event'].length === 0)
  }
}

export { hostPanel }
