/**
 * The host services the plugin's routes read, declared once (D73).
 *
 * The host ships no type package for its own services, so each shape here is
 * the part this plugin actually reads. A member the host may leave out is
 * optional and its reader checks for it; a required member is one every reader
 * calls, and a route that reaches the host untyped still checks it at runtime.
 * The type says what a present member answers, not that a host must mount it.
 */

import type { DshContext } from '@dsh-claude-style/engine/node/dsh'

/** One session the host holds open, as the deletion route and the rewind recorder read it. */
export interface HostLiveSession<Event = unknown> {
  id: string
  /** The session header: its working directory and what started it. */
  header?: {
    cwd?: unknown
    origin?: unknown
  }
  /** The seq the live log has reached. */
  seq?: number
  /** The live log events from `fromSeq` up to `toSeqExclusive`; absent where the host publishes no tail read. */
  snapshotEvents?(fromSeq?: number, toSeqExclusive?: number): readonly Event[]
}

/** A listing entry that names its session rather than being one; some server generations list these. */
export interface HostSessionEntry {
  id?: unknown
  sessionId?: unknown
}

/**
 * The `sessions` service: the sessions the host holds open.
 *
 * `Entry` is what this reader's `list()` answers. The deletion route accepts an
 * id, an entry object or a session, while the search fold reads sessions with
 * their live event feed; the service itself is the same one.
 */
export interface HostSessionsService<Entry = HostLiveSession | string | HostSessionEntry> {
  /** One open session by id; a host generation without a lookup omits it. */
  get?(id: string): HostLiveSession | null | undefined
  /**
   * The open sessions. Every reader of this shape enumerates them; the deletion
   * route still checks that the member is callable at runtime, because the host
   * ships no type that could enforce it.
   */
  list(): readonly Entry[]
}

/** One owned Agent handle, as the registry's create, resume and createFromData return it. */
export interface HostAgentHandle {
  /** The Agent whose identity is the Session id. */
  readonly agent: { readonly id?: unknown, readonly status?: 'idle' | 'running' }
  /** Stop the loop, wait for its exit, unregister the Agent and release its Session. */
  dispose(): Promise<void>
}

/** The `agents` service: the live agents are also why an archived Session can still be open. */
export interface HostAgentRegistry {
  resume?(options: { resumeSessionId?: unknown }, ...rest: unknown[]): unknown
  create?(...args: unknown[]): unknown
  createFromData?(...args: unknown[]): unknown
  get?(id: string): HostAgentHandle['agent'] | undefined
}

interface HostStoredSession {
  /** The stored header; a record still being written has none. */
  header?: {
    id?: unknown
    origin?: unknown
  }
  /** Changes whenever the stored log does. */
  revision?: string | number
}

/** A deletion reservation returned by `sessionPersistence.reserveDeletion`: delete stored history or release without deleting. */
export interface SessionDeletionReservationLike {
  delete(): Promise<void>
  release(): Promise<void>
}

/**
 * The `sessionPersistence` service: the stored sessions.
 *
 * `Snapshot` is the record this reader's `list()` answers: the search fold
 * relies on a complete header and revision, while the rewind store accepts a
 * record whose header it may not read. `capabilities`, `reserveDeletion` and
 * `stat` are optional because hosts before deletion support omit them.
 */
export interface HostSessionPersistence<Snapshot = HostStoredSession> {
  list(): Promise<readonly Snapshot[]>
  capabilities?(): { readonly delete: boolean }
  reserveDeletion?(id: string): Promise<SessionDeletionReservationLike>
  stat?(id: string): Promise<unknown>
}

/** A highlight interval `[start, end)` in UTF-16 code units within a search snippet. */
export interface HostSessionSearchHighlight {
  readonly start: number
  readonly end: number
}

/** One session hit returned by the host's `ctx.sessionSearch` service. */
export interface HostSessionSearchHit {
  readonly sessionId: string
  readonly match: {
    readonly field: string
    readonly seq: number | null
    readonly time: number
    readonly snippet: string
    readonly highlights: readonly HostSessionSearchHighlight[]
  }
}

/** The standalone `sessionSearch` service introduced by DSH 0.4.0-alpha.2. */
export interface HostSessionSearch {
  capabilities(): {
    readonly enabled: boolean
    readonly indexedFields?: readonly string[]
    readonly maxLimit?: number
  }
  search(
    query: {
      readonly query: string
      readonly fields?: readonly string[]
      readonly origins?: readonly (string | null)[]
      readonly limit?: number
    },
    options?: { readonly signal?: AbortSignal },
  ): Promise<{ readonly items: readonly HostSessionSearchHit[] }>
}

/** The `workspaceRegistry` service: the archive, pin and session-deletion surface of the host's workspace domain. */
export interface HostWorkspaceRegistry {
  archivedSessionIds?: readonly string[]
  pinnedSessionIds?: readonly string[]
  archiveSession?(sessionId: string, options?: { stopActivity?: boolean }): Promise<void>
  unarchiveSession?(sessionId: string): Promise<void>
  pinSession?(sessionId: string): Promise<void>
  deleteSession?(sessionId: string): Promise<readonly string[]>
}

export function liveSessionOf<Event = unknown>(ctx: DshContext, sessionId: string): HostLiveSession<Event> | null {
  const sessions = ctx.get('sessions') as HostSessionsService<HostLiveSession<Event>> | null | undefined
  const live = sessions?.get?.(sessionId) as HostLiveSession<Event> | null | undefined
  return live !== undefined && live !== null && typeof live === 'object' ? live : null
}
