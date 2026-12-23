/**
 * The session panel sections' host assembly (D113).
 *
 * The page cannot reach what the skin's context and outputs sections in the
 * host's session panel show: the context window's composition and the files the
 * session presented or wrote. The session's figures are the host's own
 * `sessionStats` and `tokenUsage` projections, which the page reads itself, so
 * this fold carries none of them. The checkout and its branch are the host panel's
 * own Environment rows, so this fold runs no Git. The host half folds them
 * from the session log and the host's own projections and services, and answers
 * one route per ask; the browser half renders the sections and polls while one
 * of them is mounted. The work around the conversation — jobs, subagents, the
 * Team and change requests — is the host panel's own sections, so this fold
 * reads none of it.
 *
 * Live sessions come through `sessionQuery.observeSession`, whose projection
 * baseline is already driven by the host's eager fold; a closed session's log is
 * prepared on first ask and cached by the query service. The context and outputs
 * folds are advanced from the event cursor kept with the session's entry, so a
 * poll pays for the events that arrived since the last one, not for the whole log.
 */
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { releaseObservation } from '@dsh-claude-style/engine/node/session-events'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { PanelContextProjections, SessionPanelValue } from '@dsh-claude-style/contracts/session-panel'
import type { PanelEvent } from './session-panel-event.js'
import { createPanelContext, foldPanelContext, panelContextOf } from './session-panel-context.js'
import { compactionThresholdOf } from './session-compact.js'
import type { PanelContextState } from './session-panel-context.js'
import { createPanelRound, foldPanelRound } from './session-panel-round.js'
import type { PanelRoundState } from './session-panel-round.js'
import { directoryReadingOf } from './session-directory.js'

/** Most sessions whose folded answer is kept; the panel reads the session on screen. */
const KEPT_SESSIONS = 32
/** How long a built answer is reused before the host folds again. */
const ANSWER_TTL_MS = 1200
/** Closed sessions cannot mutate without reopening live or emitting session/event. */
const CLOSED_ANSWER_TTL_MS = 5 * 60_000

/** The session-query service, in the members this module reads. */
interface SessionQueryReader {
  observeSession?(sessionId: string, options?: { projectionMode?: 'all' | 'none' }): Promise<SessionObservation>
}

/** One prepared or live observation; its lease is released as soon as the answers are read. */
interface SessionObservation {
  header?: { cwd?: string }
  cursor?: number
  events?: readonly PanelEvent[]
  projections?: { values?: Record<string, unknown> }
  dispose?(): void
  [Symbol.dispose]?(): void
}

/** The live-agent registry, in the member the compaction threshold reads. */
interface AgentsRegistry {
  get?(id: string): { status?: string } | undefined
}

/** The projections the fold reads, as the host's merged table types them. */
interface PanelProjections extends PanelContextProjections {
  workingDirectory?: unknown
  workingDirectoryHost?: unknown
}

interface Entry {
  value: SessionPanelValue
  at: number
  /** The last event seq consumed by the context and round folds. */
  cursor: number
  context: PanelContextState
  /** The latest human-input round and call ownership across polls. */
  round: PanelRoundState
  loading: Promise<SessionPanelValue> | null
  /** Bumped by each session event so a fold started before it cannot make its answer fresh. */
  revision: number
}

/** One session panel service: a folded answer per session. */
export interface SessionPanelService {
  /** Fold one session's answer, reusing the kept one while it is fresh; `fresh` asks past that kept answer. */
  get(sessionId: string, fresh?: boolean): Promise<SessionPanelValue>
  /** Start the session-event watch that marks folds stale. */
  ensure(): void
  dispose(): void
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Build the panel service over one host context.
 * @param ctx - host plugin context.
 * @returns the service; `ensure` starts the event watch and `dispose` stops it.
 */
export function createSessionPanel(ctx: DshContext): SessionPanelService {
  const entries = new Map<string, Entry>()
  /** Stops the session-event watch; opened by `ensure`. */
  let stopEvents: (() => void) | null = null
  let disposed = false

  function query(): SessionQueryReader | null {
    const reader = ctx.get('sessionQuery') as SessionQueryReader | null | undefined
    return reader ?? null
  }

  function remember(sessionId: string, entry: Entry) {
    entries.delete(sessionId)
    entries.set(sessionId, entry)
    while (entries.size > KEPT_SESSIONS) {
      const oldest = entries.keys().next().value
      if (oldest === undefined || oldest === sessionId) break
      entries.delete(oldest)
    }
  }

  function observe(sessionId: string): Promise<SessionObservation> {
    const reader = query()
    if (reader === null || typeof reader.observeSession !== 'function') {
      return Promise.reject(new Error('the host carries no session query service'))
    }
    return reader.observeSession(sessionId, { projectionMode: 'all' })
  }

  /** The events that arrived after the fold's cursor, oldest first. */
  function arrivals(events: readonly PanelEvent[], cursor: number): PanelEvent[] {
    let index = events.length
    while (index > 0 && (events[index - 1].seq ?? -1) > cursor) index -= 1
    return index === events.length ? [] : events.slice(index)
  }

  function liveSeqOf(sessionId: string): number | null {
    const sessions = ctx.get('sessions') as { get?(id: string): { seq?: unknown } | undefined } | null | undefined
    const seq = sessions?.get?.(sessionId)?.seq
    return typeof seq === 'number' && Number.isFinite(seq) ? seq : null
  }

  async function build(sessionId: string, entry: Entry, revision: number): Promise<SessionPanelValue> {
    const observation = await observe(sessionId)
    try {
      const projections = (observation.projections?.values ?? {}) as PanelProjections
      // workingDirectory reflects directory moves; header.cwd only names the original project.
      // A session with neither works in the reader's home, as the host's own default does.
      const working = directoryReadingOf(observation.projections?.values, observation.header?.cwd)
      const resolvedDirectory = resolve(working.directory ?? homedir())
      const outputBase = working.host?.cwd ?? resolvedDirectory
      const events = observation.events ?? []
      const lastSeq = events.length > 0 ? (events[events.length - 1].seq ?? -1) : -1
      // Reset cached fold when the session log truncated or rewound to a lower seq.
      if (entry.cursor >= 0 && (events.length === 0 || lastSeq < entry.cursor)) {
        entry.context = createPanelContext()
        entry.round = createPanelRound()
        entry.cursor = -1
      }
      if (entry.cursor === -1 || events.length > 0) {
        const incoming = arrivals(events, entry.cursor)
        foldPanelContext(entry.context, incoming)
        foldPanelRound(entry.round, incoming, outputBase)
        const last = incoming[incoming.length - 1]
        if (last !== undefined) entry.cursor = last.seq ?? entry.cursor
      }
      const agents = ctx.get('agents') as AgentsRegistry | null | undefined
      // Where automatic compaction fires is the host's own policy, scaled to this
      // session's window and output reservation (D100).
      const thresholdTokens = compactionThresholdOf(ctx, agents, sessionId, entry.context, projections.contextPressure?.contextWindow)
      const value: SessionPanelValue = {
        directory: resolvedDirectory,
        host: working.host,
        context: panelContextOf(projections, entry.context, thresholdTokens),
        // Newest first: the row a reader just caused stands at the top of the list.
        outputs: [...entry.round.outputs].reverse(),
      }
      entry.value = value
      if (entry.revision === revision) entry.at = Date.now()
      return value
    } finally {
      releaseObservation(observation)
    }
  }

  async function get(sessionId: string, fresh = false): Promise<SessionPanelValue> {
    const held = entries.get(sessionId)
    if (held !== undefined) {
      remember(sessionId, held)
      while (held.loading !== null) {
        if (!fresh) return await held.loading
        await held.loading.catch(() => undefined)
      }
      if (!fresh && held.at > 0) {
        const age = Date.now() - held.at
        if (age < ANSWER_TTL_MS) return held.value
        const liveSeq = liveSeqOf(sessionId)
        if (liveSeq !== null && liveSeq === held.cursor + 1) return held.value
        if (liveSeq === null && stopEvents !== null && age < CLOSED_ANSWER_TTL_MS) return held.value
      }
    }
    const entry: Entry = held ?? {
      value: { directory: null, host: null, context: null, outputs: [] },
      at: 0,
      cursor: -1,
      context: createPanelContext(),
      round: createPanelRound(),
      loading: null,
      revision: 0,
    }
    remember(sessionId, entry)
    const work = build(sessionId, entry, entry.revision)
    entry.loading = work
    try {
      return await work
    } finally {
      if (entry.loading === work) entry.loading = null
    }
  }

  function ensure() {
    if (stopEvents !== null || typeof ctx.on !== 'function') return
    const off = ctx.on('session/event', (session: { id?: unknown } | null) => {
      if (disposed) return
      const id = text(session?.id)
      if (id === null) return
      const entry = entries.get(id)
      // The next ask folds the events that moved; the kept answer is reused
      // until then.
      if (entry !== undefined) {
        entry.at = 0
        entry.revision += 1
      }
    })
    stopEvents = typeof off === 'function' ? (off as () => void) : null
  }

  return {
    get,
    ensure,
    dispose() {
      disposed = true
      if (stopEvents !== null) stopEvents()
      stopEvents = null
      entries.clear()
    },
  }
}
