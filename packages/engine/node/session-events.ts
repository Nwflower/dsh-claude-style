/**
 * Events are read through `observeSession`: the observation lease answers one
 * id without listing the corpus, and every host the package loads on publishes
 * it. `readTitleSnapshots` discards events and cannot substitute.
 * Corrupt/vanished logs are omitted with a warning; all other failures propagate (D12).
 */
import type { DshContext, DshSessionObservation } from './dsh'

/** The `sessionQuery` service, in the members this module reads. */
interface QueryReader {
  observeSession?(sessionId: string, options?: { projectionMode?: 'all' | 'none' }): Promise<DshSessionObservation>
}

/** The caller's events out of whatever the host hands back, or null when it is not a log. */
function eventsOf<T>(events: unknown): T[] | null {
  return Array.isArray(events) ? events as T[] : null
}

/** Return only corrupt/vanished-session failures that may be omitted; other errors belong to the caller. */
function unreadableLog(error: unknown): { message?: string } | null {
  const failure = error as { code?: string, message?: string } | null
  return failure?.code === 'SESSION_QUERY_CORRUPT_SESSION' || failure?.code === 'SESSION_QUERY_SESSION_NOT_FOUND'
    ? failure
    : null
}

/** Report one session the reader refused, naming the pass it was left out of. */
function reportUnreadable(ctx: DshContext, packageName: string, error: unknown, sessionId: string, label: string) {
  ctx.logger?.warn?.(`${packageName}: session ${sessionId} left out of ${label}: ${unreadableLog(error)?.message}`)
}

/** Support host leases exposing either named `dispose` or `Symbol.dispose`. */
export function releaseObservation(observation: { dispose?: () => void, [Symbol.dispose]?: () => void }) {
  if (typeof observation.dispose === 'function') {
    observation.dispose()
    return
  }
  const symbol = observation[Symbol.dispose]
  if (typeof symbol === 'function') symbol.call(observation)
}

/** Undefined means this host has no query reader. Each caller decides how to surface that absence. */
export function withSessionObservation<T>(
  ctx: DshContext, sessionId: string, projectionMode: 'none' | 'all', read: (observation: DshSessionObservation) => T,
): Promise<T> | undefined {
  const query = ctx.get('sessionQuery') as QueryReader | null | undefined
  if (typeof query?.observeSession !== 'function') return undefined
  return Promise.resolve(query.observeSession(sessionId, { projectionMode })).then(observation => {
    try {
      return read(observation)
    } finally {
      releaseObservation(observation)
    }
  })
}

export async function readEvents<T>(ctx: DshContext, packageName: string, sessionId: string, label: string): Promise<T[] | null> {
  try {
    return await withSessionObservation(ctx, sessionId, 'none', observation => eventsOf<T>(observation.events)) ?? null
  } catch (error) {
    if (unreadableLog(error) === null) throw error
    reportUnreadable(ctx, packageName, error, sessionId, label)
    return null
  }
}

/** Generation-owned listeners may have no explicit disposer. Silence them on teardown too. */
export function sessionEventWatch<T>(ctx: DshContext, observe: (id: string, event: T) => void) {
  let off: (() => void) | undefined
  let active = false
  return {
    ensure() {
      if (active || typeof ctx.on !== 'function') return
      const stop = ctx.on('session/event', (session: { id?: unknown } | null, event: T) => {
        if (active && typeof session?.id === 'string' && session.id !== '') observe(session.id, event)
      })
      if (typeof stop === 'function') off = stop as () => void
      active = true
    },
    get active() { return active },
    get detachable() { return off !== undefined },
    dispose() {
      active = false
      const stop = off
      off = undefined
      stop?.()
    },
  }
}

export function sequenceOf(value: { seq?: unknown } | null | undefined): number | null {
  const seq = value?.seq
  return typeof seq === 'number' && Number.isFinite(seq) ? seq : null
}

/** Empty logs start at zero. Missing sequence numbers cannot support incremental reads. */
export function nextSequence(events: readonly { seq?: unknown }[]): number | null {
  if (!events.length) return 0
  const last = sequenceOf(events.at(-1))
  return last === null ? null : last + 1
}

/** A null result requires a new observation. Never read an unchanged tail. */
export function liveTail<T>(
  session: { seq?: number, snapshotEvents?(from: number): readonly T[] } | null, from: number | null,
) {
  const next = sequenceOf(session)
  if (!session || next === null || from === null || next < from) return null
  if (next === from) return { next, events: [] as readonly T[] }
  if (typeof session.snapshotEvents !== 'function') return null
  return { next, events: session.snapshotEvents(from) }
}
