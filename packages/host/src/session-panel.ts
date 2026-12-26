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
import { sequenceOf, sessionEventWatch, withSessionObservation } from '@dsh-claude-style/engine/node/session-events'
import { CLOSED_SESSION_TTL_MS, remember } from './session-log.js'
import { liveSessionOf } from './host-services.js'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { PanelContextProjections, SessionPanelValue } from '@dsh-claude-style/contracts/session-panel'
import type { PanelEvent } from './session-panel-event.js'
import { createPanelContext, foldPanelContext, panelContextOf } from './session-panel-context.js'
import { panelCompactionOf } from './session-compact.js'
import type { PanelContextState } from './session-panel-context.js'
import { createPanelRound, foldPanelRound } from './session-panel-round.js'
import type { PanelRoundState } from './session-panel-round.js'
import { directoryReadingOf } from './session-directory.js'

/** Most sessions whose folded answer is kept; the panel reads the session on screen. */
const KEPT_SESSIONS = 32
/** How long a built answer is reused before the host folds again. */
const ANSWER_TTL_MS = 1200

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
  loading: Promise<Entry> | null
  /** Bumped by each session event so a fold started before it cannot make its answer fresh. */
  revision: number
}

/** One session panel service: a folded answer per session. */
interface SessionPanelService {
  /** Fold one session's answer, reusing the kept one while it is fresh; `fresh` asks past that kept answer. */
  get(sessionId: string, fresh?: boolean): Promise<SessionPanelValue>
  /** Start the session-event watch that marks folds stale. */
  ensure(): void
  /** Forget one session's cached fold after deletion. */
  evict(sessionId: string): void
  dispose(): void
}

/**
 * Build the panel service over one host context.
 * @param ctx - host plugin context.
 * @returns the service; `ensure` starts the event watch and `dispose` stops it.
 */
export function createSessionPanel(ctx: DshContext): SessionPanelService {
  const entries = new Map<string, Entry>()
  const watch = sessionEventWatch(ctx, id => {
    const entry = entries.get(id)
    if (entry !== undefined) {
      entry.at = 0
      entry.revision += 1
    }
  })

  /** The events that arrived after the fold's cursor, oldest first. */
  function arrivals(events: readonly PanelEvent[], cursor: number): PanelEvent[] {
    let index = events.length
    while (index > 0 && (events[index - 1].seq ?? -1) > cursor) index -= 1
    return index === events.length ? [] : events.slice(index)
  }

  async function build(sessionId: string, entry: Entry, revision: number): Promise<Entry> {
    const result = withSessionObservation(ctx, sessionId, 'all', observation => {
      const projections = (observation.projections?.values ?? {}) as PanelProjections
      // workingDirectory reflects directory moves; header.cwd only names the original project.
      // A session with neither works in the reader's home, as the host's own default does.
      const working = directoryReadingOf(observation.projections?.values, observation.header?.cwd)
      const resolvedDirectory = resolve(working.directory ?? homedir())
      const outputBase = working.host?.cwd ?? resolvedDirectory
      const events = (observation.events ?? []) as readonly PanelEvent[]
      const lastSeq = sequenceOf(events.at(-1)) ?? -1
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
      entry.value = {
        directory: resolvedDirectory,
        host: working.host,
        context: panelContextOf(projections, entry.context),
        // Newest first: the row a reader just caused stands at the top of the list.
        outputs: [...entry.round.outputs].reverse(),
      }
      if (entry.revision === revision) entry.at = Date.now()
      return entry
    })
    if (!result) throw new Error('the host carries no session query service')
    return result
  }

  async function folded(sessionId: string, fresh: boolean): Promise<Entry> {
    const held = entries.get(sessionId)
    if (held !== undefined) {
      remember(entries, sessionId, held)
      while (held.loading !== null) {
        if (!fresh) return await held.loading
        await held.loading.catch(() => undefined)
      }
      if (!fresh && held.at > 0) {
        const age = Date.now() - held.at
        if (age < ANSWER_TTL_MS) return held
        const liveSeq = sequenceOf(liveSessionOf(ctx, sessionId))
        if (liveSeq !== null && liveSeq === held.cursor + 1) return held
        if (liveSeq === null && watch.detachable && age < CLOSED_SESSION_TTL_MS) return held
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
    remember(entries, sessionId, entry, KEPT_SESSIONS)
    const work = build(sessionId, entry, entry.revision)
    entry.loading = work
    try {
      return await work
    } finally {
      if (entry.loading === work) entry.loading = null
    }
  }

  async function get(sessionId: string, fresh = false): Promise<SessionPanelValue> {
    const { value, context } = await folded(sessionId, fresh)
    if (value.context === null) return value
    // Command and backend registrations can change without a session event (D118).
    const compaction = panelCompactionOf(ctx, sessionId, context, value.context.window)
    return compaction === undefined ? value : { ...value, context: { ...value.context, compaction } }
  }

  return {
    get,
    ensure: watch.ensure,
    evict(sessionId: string) {
      entries.delete(sessionId)
    },
    dispose() {
      watch.dispose()
      entries.clear()
    },
  }
}
