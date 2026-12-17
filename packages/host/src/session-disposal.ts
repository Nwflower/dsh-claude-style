/**
 * Releasing the Agent of an archived Session that the Host still holds open.
 *
 * DSH's session controller resumes an Agent and keeps only its `agent`; the
 * `AgentHandle` that owns the matching `dispose()` is dropped at
 * `session-controller/src/agent.ts`. This module captures those handles at the
 * registry boundary for the lifetime of the host routes, then releases only
 * the handle that belongs to a deletion target. A handle is identified by the
 * Agent it belongs to, never by the Session id alone: a later resume may own
 * that id while an older disposal is still settling.
 */
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { harnessPath } from '@dsh-claude-style/engine/node/harness-home'
import { resolve } from 'node:path'
import type { HostAgentHandle, HostAgentRegistry, HostSessionEntry, HostSessionsService, HostWorkspaceRegistry } from './host-services.js'

const CORDIS_ORIGINAL = Symbol.for('cordis.original')
const LIFECYCLE_METHODS = ['create', 'resume', 'createFromData'] as const

type HandleListener = (handle: HostAgentHandle, ticket: number) => void

interface CapturedMethod {
  readonly descriptor: PropertyDescriptor | undefined
  readonly wrapper: (...args: unknown[]) => unknown
}

interface RegistryCapture {
  readonly methods: Map<string, CapturedMethod>
  readonly listeners: Map<HandleListener, number>
  /** A partial uninstall left wrapper state this record can no longer describe; never reuse it. */
  broken?: boolean
}

const captures = new WeakMap<object, RegistryCapture>()
let nextTicket = 0

/** Strip the Cordis tracing proxy so the property lives on the shared service object. */
function unwrapRegistry(registry: object): object {
  let current: unknown = registry
  for (let hop = 0; hop < 8; hop += 1) {
    const next = (current as Record<symbol, unknown>)[CORDIS_ORIGINAL]
    if (next === undefined || next === current) break
    current = next
  }
  return current as object
}

function agentIsIdle(agent: HostAgentHandle['agent']): boolean {
  return agent.status === 'idle'
}

function isAgentHandle(value: unknown): value is HostAgentHandle {
  if (value === null || typeof value !== 'object') return false
  const candidate = value as { agent?: unknown, dispose?: unknown }
  if (typeof candidate.dispose !== 'function' || candidate.agent === null || typeof candidate.agent !== 'object') return false
  return typeof (candidate.agent as { id?: unknown }).id === 'string'
}

/** Put back one captured property if this capture still owns it; an error is returned, not thrown. */
function restoreCapturedMethod(source: object, name: string, method: CapturedMethod): unknown {
  try {
    const current = Object.getOwnPropertyDescriptor(source, name)
    if (current?.value !== method.wrapper) return undefined
    if (method.descriptor === undefined) {
      if (!Reflect.deleteProperty(source, name)) return new Error(`could not delete captured method ${name}`)
    } else {
      Object.defineProperty(source, name, method.descriptor)
    }
    return undefined
  } catch (error: unknown) {
    return error
  }
}

function restoreCapturedMethods(source: object, methods: ReadonlyMap<string, CapturedMethod>): unknown[] {
  const failures: unknown[] = []
  for (const [name, method] of methods) {
    const failure = restoreCapturedMethod(source, name, method)
    if (failure !== undefined) failures.push(failure)
  }
  return failures
}

/**
 * Watch every handle the registry's three lifecycle entry points return. The
 * original function still receives the same `this`, arguments and return value;
 * the observer only records a fulfilled AgentHandle.
 *
 * Installation is all-or-nothing: every candidate is checked before any
 * property is replaced, and a failed definition puts every property already
 * changed by this installation back before rethrowing its error. Uninstall
 * restores each property independently so one refusing descriptor cannot
 * leave the others wrapped.
 */
export function captureAgentHandles(registry: HostAgentRegistry | null | undefined, listener: HandleListener, reportListenerError: (error: unknown) => void = error => console.error('[dsh-claude-style] agent handle listener failed', error)): () => void {
  if (registry === null || registry === undefined) return () => {}
  const source = unwrapRegistry(registry)
  let capture = captures.get(source)
  if (capture?.broken === true) throw new Error('capture installation is unavailable after a partial uninstall')
  if (capture === undefined) {
    const created: RegistryCapture = { methods: new Map(), listeners: new Map() }
    const candidates: { name: string, descriptor: PropertyDescriptor | undefined, original: (...args: unknown[]) => unknown }[] = []
    for (const name of LIFECYCLE_METHODS) {
      const descriptor = Object.getOwnPropertyDescriptor(source, name)
      if (descriptor !== undefined && !('value' in descriptor)) continue
      const original: unknown = descriptor === undefined ? Reflect.get(source, name) : descriptor.value
      if (typeof original === 'function') candidates.push({ name, descriptor, original: original as (...args: unknown[]) => unknown })
    }
    if (candidates.length === 0) return () => {}
    for (const { name, descriptor } of candidates) {
      if (descriptor === undefined) {
        if (!Object.isExtensible(source)) throw new TypeError(`cannot capture ${name}: the registry is not extensible`)
      } else if (descriptor.configurable !== true && descriptor.writable !== true) {
        throw new TypeError(`cannot capture ${name}: its property is neither configurable nor writable`)
      }
    }
    try {
      for (const { name, descriptor, original } of candidates) {
        const wrapper = function (this: unknown, ...args: unknown[]): unknown {
          const ticket = ++nextTicket
          const answer = Reflect.apply(original, this, args)
          void Promise.resolve(answer).then((value: unknown) => {
            if (!isAgentHandle(value)) return
            for (const recipient of [...created.listeners.keys()]) {
              // One observer is isolated from the others and the caller's original result.
              try { recipient(value, ticket) } catch (error: unknown) { reportListenerError(error) }
            }
          }, () => {
            // The original promise carries a rejection to its caller; this observation branch adds no outcome.
          })
          return answer
        }
        Object.defineProperty(source, name, descriptor === undefined
          ? { value: wrapper, writable: true, configurable: true, enumerable: false }
          : { ...descriptor, value: wrapper })
        created.methods.set(name, { descriptor, wrapper })
      }
    } catch (error: unknown) {
      const rollbackFailures = restoreCapturedMethods(source, created.methods)
      if (rollbackFailures.length !== 0) {
        created.broken = true
        captures.set(source, created)
        throw new AggregateError([error, ...rollbackFailures], 'capture installation failed and rollback was incomplete')
      }
      throw error
    }
    captures.set(source, created)
    capture = created
  }
  capture.listeners.set(listener, (capture.listeners.get(listener) ?? 0) + 1)
  let active = true
  return () => {
    if (!active) return
    active = false
    const count = capture.listeners.get(listener) ?? 0
    if (count <= 1) capture.listeners.delete(listener)
    else capture.listeners.set(listener, count - 1)
    if (capture.listeners.size !== 0) return
    const failures = restoreCapturedMethods(source, capture.methods)
    if (failures.length === 0) {
      if (captures.get(source) === capture) captures.delete(source)
      return
    }
    capture.broken = true
    throw failures.length === 1 ? failures[0] : new AggregateError(failures, 'capture uninstall restored only part of the registry')
  }
}

export interface SessionWatch {
  disposal: SessionDisposal
  stop(): void
}

interface SharedDisposalRecord {
  readonly disposal: SessionDisposal
  users: number
}

/** One captured-handle table per unwrapped AgentRegistry, shared by every watch and route mount. */
const sharedDisposals = new WeakMap<object, SharedDisposalRecord>()

/** Wire handle capture and Agent-disposed cleanup; memberships are counted per scope binding. */
export function watchSessionHandles(ctx: DshContext): SessionWatch {
  const stops = new Set<() => void>()
  let stopped = false
  let currentRecord: SharedDisposalRecord | undefined
  const currentCleanups = new Set<() => void>()
  const stopAll = (): void => {
    if (stopped) return
    stopped = true
    const failures: unknown[] = []
    for (const stop of [...stops]) {
      stops.delete(stop)
      try { stop() } catch (error: unknown) { failures.push(error) }
    }
    if (failures.length > 0) ctx.logger?.warn?.('dsh-claude-style: session handle cleanup failed: ' + failures.map(String).join('; '))
  }
  const view: SessionWatch = { disposal: new SessionDisposal(), stop: stopAll }
  const fail = (error: unknown): never => {
    try { stopAll() } catch (cleanupError: unknown) {
      throw new AggregateError([error, cleanupError], 'session handle installation failed and cleanup was incomplete')
    }
    throw error
  }
  const recordFor = (registry: HostAgentRegistry): SharedDisposalRecord => {
    const source = unwrapRegistry(registry)
    let record = sharedDisposals.get(source)
    if (record === undefined) {
      record = { disposal: new SessionDisposal(source), users: 0 }
      sharedDisposals.set(source, record)
    }
    return record
  }
  const leaveCurrent = (): void => {
    const failures: unknown[] = []
    for (const cleanup of [...currentCleanups]) {
      try { cleanup() } catch (error: unknown) { failures.push(error) }
    }
    currentCleanups.clear()
    currentRecord = undefined
    if (failures.length > 0) ctx.logger?.warn?.('dsh-claude-style: previous session handle membership cleanup failed: ' + failures.map(String).join('; '))
  }
  const initial = ctx.get('agents') as HostAgentRegistry | null | undefined
  if (initial !== null && initial !== undefined) {
    try { view.disposal = recordFor(initial).disposal } catch (error: unknown) { fail(error) }
  }
  const attach = (scope: DshContext) => {
    if (stopped) return
    try {
      const registry = scope.get('agents') as HostAgentRegistry | null | undefined
      if (registry === null || registry === undefined) return
      const record = recordFor(registry)
      if (currentRecord !== record) leaveCurrent()
      record.users += 1
      const listener = (handle: HostAgentHandle, ticket: number): void => {
        record.disposal.capture(handle, ticket)
        noteCapturedHandle(ctx, handle, ticket)
      }
      let detachCapture: () => void
      try {
        detachCapture = captureAgentHandles(registry, listener, (error: unknown) => {
          const message = 'dsh-claude-style: agent handle listener failed: ' + String(error)
          if (ctx.logger?.error) ctx.logger.error(message)
          else if (ctx.logger?.warn) ctx.logger.warn(message)
          else console.error(message)
        })
      } catch (error: unknown) {
        record.users = Math.max(0, record.users - 1)
        if (record.users === 0) record.disposal.releaseReady()
        throw error
      }
      let active = true
      const cleanup = (): void => {
        if (!active) return
        active = false
        stops.delete(cleanup)
        currentCleanups.delete(cleanup)
        const failures: unknown[] = []
        try { detachCapture() } catch (error: unknown) { failures.push(error) }
        record.users = Math.max(0, record.users - 1)
        if (record.users === 0) {
          try { record.disposal.releaseReady() } catch (error: unknown) { failures.push(error) }
        }
        if (currentRecord === record && currentCleanups.size === 0) currentRecord = undefined
        if (failures.length === 1) throw failures[0]
        if (failures.length > 1) throw new AggregateError(failures, 'session handle cleanup failed')
      }
      currentRecord = record
      currentCleanups.add(cleanup)
      stops.add(cleanup)
      view.disposal = record.disposal
      const effect = scope.effect ?? ctx.effect
      effect?.(() => cleanup)
    } catch (error: unknown) { fail(error) }
  }
  try {
    if (typeof ctx.inject === 'function') ctx.inject(['agents'], attach)
    else attach(ctx)
    if (typeof ctx.on === 'function') {
      const off = ctx.on('agent/disposed', (payload: unknown) => {
        if (payload === null || typeof payload !== 'object') return
        view.disposal.forget((payload as { agent?: unknown }).agent)
      })
      if (typeof off === 'function') stops.add(off as () => void)
    }
  } catch (error: unknown) { fail(error) }
  return view
}

/** Whether the host holds this Session open right now. An unreadable set answers live. */
export function sessionIsLive(ctx: DshContext, sessionId: string): boolean {
  const sessions = ctx.get('sessions') as HostSessionsService<string | HostSessionEntry> | null | undefined
  // A host with no sessions service holds nothing open.
  if (sessions === null || sessions === undefined) return false
  if (typeof sessions.get === 'function') {
    const found = sessions.get(sessionId)
    return found !== undefined && found !== null
  }
  if (typeof sessions.list === 'function') {
    const listed = sessions.list()
    if (Array.isArray(listed)) {
      return listed.some((item) => (typeof item === 'string' ? item : item?.id ?? item?.sessionId) === sessionId)
    }
  }
  return true
}

interface HostActivitySource {
  waterfall?(
    name: 'workspace/session-activity',
    request: { readonly sessionId: string },
    next: () => Promise<readonly unknown[]>,
  ): Promise<readonly unknown[]>
}

/** Whether the workspace registry's archive set still contains this Session. */
export function sessionIsArchived(ctx: DshContext, sessionId: string): boolean {
  const registry = ctx.get('workspaceRegistry') as HostWorkspaceRegistry | null | undefined
  return Array.isArray(registry?.archivedSessionIds) && registry.archivedSessionIds.includes(sessionId)
}

interface DeletionBarrier {
  pending?: Promise<boolean>
  latest?: { readonly ticket: number, readonly agent: unknown }
  failed?: { readonly ticket: number, readonly agent: unknown }
}

const barrierDomains = new Map<string, Map<string, DeletionBarrier>>()

/** Pending and failed deletion barriers belong to the stored sessions root, not a replaceable service. */
function barrierOf(ctx: DshContext, sessionId: string): DeletionBarrier {
  const root = resolve(harnessPath(ctx, 'sessions'))
  let domain = barrierDomains.get(root)
  if (domain === undefined) { domain = new Map(); barrierDomains.set(root, domain) }
  let state = domain.get(sessionId)
  if (state === undefined) { state = {}; domain.set(sessionId, state) }
  return state
}

/** Only the current registry can confirm a different Agent as a newer generation. */
function noteCapturedHandle(ctx: DshContext, handle: HostAgentHandle, ticket: number): void {
  const id = handle.agent.id
  if (typeof id !== 'string') return
  const agents = ctx.get('agents') as HostAgentRegistry | null | undefined
  if (typeof agents?.get !== 'function' || agents.get(id) !== handle.agent) return
  const state = barrierOf(ctx, id)
  if (state.latest === undefined || (state.latest.agent !== handle.agent && ticket > state.latest.ticket)) {
    state.latest = { ticket, agent: handle.agent }
  }
  if (state.failed !== undefined && state.failed.agent !== handle.agent && ticket > state.failed.ticket) state.failed = undefined
}

interface SessionHandleEntry {
  readonly handle: HostAgentHandle
  readonly ticket: number
  phase: 'ready' | 'releasing' | 'failed'
}

function entryIsStale(entry: SessionHandleEntry, barrier: DeletionBarrier): boolean {
  return barrier.latest !== undefined && barrier.latest.agent !== entry.handle.agent && entry.ticket < barrier.latest.ticket
}

type PriorRelease = 'none' | 'released' | 'failed'

/**
 * The handles this route generation saw the registry return, by Session. A
 * ticket follows the call that produced a handle: a slower older resume must
 * not replace the handle a newer one already recorded.  An entry is the unit
 * of identity for one emitted handle, and its phase remembers a failed release
 * for exactly that generation; a later handle replaces the entry and its
 * deletion is not poisoned by its predecessor.
 */
export class SessionDisposal {
  private readonly handles = new Map<string, SessionHandleEntry>()
  /** The unwrapped AgentRegistry this view may capture from and release on. */
  private readonly registryIdentity: object | undefined

  constructor(registryIdentity?: object) {
    this.registryIdentity = registryIdentity
  }

  readonly capture = (handle: HostAgentHandle, ticket = 0): void => {
    const id = handle.agent.id as string
    const previous = this.handles.get(id)
    if (previous !== undefined && previous.handle.agent === handle.agent) return
    if (previous !== undefined && previous.ticket > ticket) return
    this.handles.set(id, { handle, ticket, phase: 'ready' })
  }

  /** An owner outside this route disposed this exact Agent: drop only its ready entry. */
  readonly forget = (agent: unknown): void => {
    if (agent === null || typeof agent !== 'object') return
    const id = (agent as { id?: unknown }).id
    if (typeof id !== 'string') return
    const entry = this.handles.get(id)
    if (entry !== undefined && entry.phase === 'ready' && entry.handle.agent === agent) this.handles.delete(id)
  }

  /** Drop every ready reference, including one whose activity query is still pending; leave the barrier. */
  releaseReady(): void {
    for (const [sessionId, entry] of [...this.handles]) {
      if (entry.phase === 'ready') this.handles.delete(sessionId)
    }
  }

  /** Wait for an in-flight release in this sessions domain before any deletion looks at liveness. */
  async admitDeletion(ctx: DshContext, sessionId: string): Promise<PriorRelease> {
    const barrier = barrierOf(ctx, sessionId)
    const pending = barrier.pending
    if (pending !== undefined) {
      try {
        return await pending ? 'released' : 'failed'
      } catch {
        return 'failed'
      }
    }
    return barrier.failed !== undefined ? 'failed' : 'none'
  }

  /** The synchronous final gate: an in-flight or failed generation forbids removal. */
  isDeletionBlocked(ctx: DshContext, sessionId: string): boolean {
    const barrier = barrierOf(ctx, sessionId)
    return barrier.pending !== undefined || barrier.failed !== undefined
  }

  /**
   * Release the captured handle of an archived, idle Session. False means the
   * caller must keep its 409; a fulfilled disposal returns true so the caller
   * records that its deletion used an archived release. Concurrent callers for
   * one Session join the pending in its sessions domain instead of disposing
   * the same handle twice.
   */
  releaseArchived(ctx: DshContext, sessionId: string): Promise<boolean> {
    const barrier = barrierOf(ctx, sessionId)
    const pending = barrier.pending
    if (pending !== undefined) return pending
    const entry = this.handles.get(sessionId)
    if (entry === undefined || entry.phase !== 'ready' || barrier.failed !== undefined) return Promise.resolve(false)
    const releasing = this.releaseArchivedNow(ctx, sessionId, entry, barrier)
    barrier.pending = releasing
    const settle = (): void => {
      if (barrier.pending === releasing) delete barrier.pending
    }
    void releasing.then(settle, settle)
    return releasing
  }

  private async releaseArchivedNow(ctx: DshContext, sessionId: string, entry: SessionHandleEntry, barrier: DeletionBarrier): Promise<boolean> {
    const agents = ctx.get('agents') as HostAgentRegistry | null | undefined
    if (this.registryIdentity === undefined || agents === null || agents === undefined || unwrapRegistry(agents) !== this.registryIdentity) return false
    if (entryIsStale(entry, barrier)) return false
    if (!sessionIsArchived(ctx, sessionId)) return false
    const events = ctx as DshContext & HostActivitySource
    if (typeof events.waterfall !== 'function') return false
    if (typeof agents.get !== 'function' || agents.get(sessionId) !== entry.handle.agent) return false
    if (!agentIsIdle(entry.handle.agent)) return false
    let disposalStarted = false
    try {
      const activity = await events.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
      if (!Array.isArray(activity) || activity.length !== 0) return false
      // The query sampled activity before awaiting next, the service can be
      // replaced while it waits, and this view belongs to the registry that
      // captured the entry. All checks run again before the irreversible dispose.
      const currentAgents = ctx.get('agents') as HostAgentRegistry | null | undefined
      if (currentAgents === null || currentAgents === undefined || unwrapRegistry(currentAgents) !== this.registryIdentity) return false
      if (typeof currentAgents.get !== 'function' || currentAgents.get(sessionId) !== entry.handle.agent) return false
      if (entryIsStale(entry, barrier)) return false
      if (!agentIsIdle(entry.handle.agent)) return false
      if (!sessionIsArchived(ctx, sessionId)) return false
      // Entry stays ready through the query: agent/disposed may still forget it,
      // and the last watching mount may drop its ready reference.
      if (this.handles.get(sessionId) !== entry) return false
      entry.phase = 'releasing'
      disposalStarted = true
      await entry.handle.dispose()
      if (this.handles.get(sessionId) === entry) this.handles.delete(sessionId)
      return true
    } catch (error: unknown) {
      if (disposalStarted) {
        entry.phase = 'failed'
        barrier.failed = { ticket: entry.ticket, agent: entry.handle.agent }
        const latest = barrier.latest
        if (latest !== undefined && latest.agent !== entry.handle.agent && latest.ticket > entry.ticket) {
          // A different generation supersedes this failure only while the current registry confirms it.
          try {
            const currentAgents = ctx.get('agents') as HostAgentRegistry | null | undefined
            if (typeof currentAgents?.get === 'function' && currentAgents.get(sessionId) === latest.agent) barrier.failed = undefined
          } catch (supersedeError: unknown) {
            throw new AggregateError([error, supersedeError], 'agent disposal failed and its successor could not be confirmed')
          }
        }
      }
      throw error
    }
  }
}

