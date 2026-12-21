import * as React from 'react'
import * as reactDom from 'react-dom'
import { hostLocale, withSlots } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'
import type {
  HostLocaleService,
  HostSlotRegistration,
  HostSlotsService,
  HostSnapshotSource,
} from '@dsh-claude-style/contracts/services'

/**
 * The bridge the skin's rewritten host surfaces draw third-party slot entries
 * through.
 *
 * A host slot renders wherever the host's own React tree says, and the skin
 * replaces some of those surfaces with plain DOM of its own — the model menu's
 * footer and its model rows. A zero-layout entry in the composer's overlay slot
 * (`conversation.input.overlay`) is the one place inside the host's own
 * `ui-renderer` session scope where the skin can stand, so each written cell is
 * a portal from there into the node the rewritten surface built. The entry then
 * receives what the host would have handed it: the `SessionStandardProps` and
 * `GlobalStandardProps` kit, its `inject(sessionId)` face, its namespace-bound
 * `t`, and the owner props of the slot it fills.
 *
 * One bridge serves every participant: the host's overlay slot takes one bridge
 * registration per host context, and its subscribers draw all of their cells
 * from that single mount.
 */

/** The host's overlay seat the bridge stands in: session-scoped, zero layout. */
export const SLOT_BRIDGE_SLOT_KEY = 'conversation.input.overlay'

const SLOT_BRIDGE_ID = 'dsh-claude-style-slot-bridge'

type TranslateFn = ReturnType<HostLocaleService['bind']>
type SnapshotHook = <S = unknown>(selector?: (snapshot: unknown) => S, equal?: (left: S, right: S) => boolean) => S
type KeyedSourceResolver = (key: string, member?: string) => HostSnapshotSource<unknown> | undefined
type KeyedSnapshotHook = (
  key: string,
  memberOrSelector?: string | ((value: unknown) => unknown),
  equal?: (left: unknown, right: unknown) => boolean,
) => unknown

/**
 * One entry drawn into one node.
 *
 * `serial` names the cell for the lifetime of its node: two rows may list the
 * same model, and a portal's React key has to stay with the node, not with the
 * model. `key` is the caller's own identity (a list slot's entry id, a row's
 * model), which the failure warning names.
 */
export interface BridgeCell {
  key: string
  serial: number
  entry: HostSlotRegistration
  node: HTMLElement
  /** Props this cell adds on top of the sink's shared ones: the owner props of the slot it fills. */
  props: Record<string, unknown>
}

/** One participant's cells: the slot they come from, the session they belong to and what they share. */
export interface BridgeSink {
  /** The slot whose winning entries this sink draws. The bridge follows its registrations. */
  key: string
  sessionId: string | null
  locale: string
  /** Props every cell of this sink receives besides the standard kit (a menu's own controls). */
  props: Record<string, unknown>
  cells: readonly BridgeCell[]
}

/** The bridge one host context keeps, as its participants reach it. */
export interface SlotBridge {
  attach(sink: BridgeSink): number
  publish(id: number, next: Partial<BridgeSink>): void
  detach(id: number): void
  /** Release this participant's hold on the bridge; the hub disposes with its last holder. */
  release(): void
  /** How many registration changes one watched slot has seen: render signatures carry it. */
  revision(key: string): number
}

interface BridgeHub {
  ctx: HostContext
  refs: number
  version: number
  revisions: Map<string, number>
  sinks: Map<number, BridgeSink>
  schedules: Set<() => void>
  watches: Map<string, () => void>
  sessionMounts: Map<string, number[]>
  listeners: Set<() => void>
  slots: HostSlotsService | null
  slotsFiber: HostFiber | null
  subscribe(listener: () => void): () => void
  getVersion(): number
  notify(): void
  attachMount(sessionId: string, mountId: number): void
  detachMount(sessionId: string, mountId: number): void
  ownsSession(sessionId: string, mountId: number): boolean
}

const bridgeHubs = new WeakMap<HostContext, BridgeHub>()
const observableHookCache = new WeakMap<HostSnapshotSource<unknown>, SnapshotHook>()
const keyedHookCache = new WeakMap<KeyedSourceResolver, KeyedSnapshotHook>()
const injectCache = new WeakMap<HostSlotRegistration, Map<string, Record<string, unknown>>>()
/** Cap cached per-session inject faces per slot entry so long-running sessions stay bounded. */
const MAX_INJECT_SESSIONS = 32
const localeSeatCache = new WeakMap<HostLocaleService, Map<string, { locale: string, t: TranslateFn }>>()

const absentSource: HostSnapshotSource<unknown> = {
  getSnapshot: () => undefined,
  subscribe: () => () => {},
}

let nextSinkId = 0
let nextMountId = 0

/** Match ui-slots' `standardHookPropName`: turn an inject source name into `use<Name>`. */
function standardHookPropName(name: string): string {
  return `use${name[0]?.toUpperCase() ?? ''}${name.slice(1)}`
}

/** Bind a bare HostSnapshotSource into a stable React selector hook. */
function bindObservableHook(source: HostSnapshotSource<unknown>): SnapshotHook {
  let hook = observableHookCache.get(source)
  if (hook !== undefined) return hook
  const subscribe = (listener: () => void) => source.subscribe(listener)
  const getSnapshot = () => source.getSnapshot()
  hook = function useObservableSnapshot<S = unknown>(
    selector?: (snapshot: unknown) => S,
    equal: (left: S, right: S) => boolean = Object.is,
  ): S {
    const cache = React.useRef<{ has: boolean, value: S }>({ has: false, value: undefined as S })
    const read = () => {
      const raw = getSnapshot()
      const next = selector === undefined ? raw as S : selector(raw)
      if (cache.current.has && equal(cache.current.value, next)) return cache.current.value
      cache.current.has = true
      cache.current.value = next
      return next
    }
    return React.useSyncExternalStore(subscribe, read)
  }
  observableHookCache.set(source, hook)
  return hook
}

/** Bind a keyed source resolver into a stable `useName(key, member | selector?, equal?)` hook. */
function bindKeyedObservableHook(resolver: KeyedSourceResolver): KeyedSnapshotHook {
  let hook = keyedHookCache.get(resolver)
  if (hook !== undefined) return hook
  hook = (key, second, equal) => {
    const resolved = typeof second === 'string' ? resolver(key, second) : resolver(key)
    const useValue = bindObservableHook(resolved ?? absentSource)
    return typeof second === 'function' ? useValue(second, equal) : useValue()
  }
  keyedHookCache.set(resolver, hook)
  return hook
}

/** Mirror ui-renderer's `bindInjectSources`: turn `hooks` / `keyedHooks` entries into `use<Name>` props. */
function bindInjectFace(face: Record<string, unknown>): Record<string, unknown> {
  const sources = face.hooks
  const keyedSources = face.keyedHooks
  if (sources === undefined && keyedSources === undefined) return face
  const { hooks: _hooks, keyedHooks: _keyedHooks, ...rest } = face
  const bound: Record<string, unknown> = rest
  if (sources !== null && typeof sources === 'object') {
    for (const [name, source] of Object.entries(sources as Record<string, HostSnapshotSource<unknown>>)) {
      bound[standardHookPropName(name)] = bindObservableHook(source)
    }
  }
  if (keyedSources !== null && typeof keyedSources === 'object') {
    for (const [name, source] of Object.entries(keyedSources as Record<string, KeyedSourceResolver>)) {
      bound[standardHookPropName(name)] = bindKeyedObservableHook(source)
    }
  }
  return bound
}

/** Cache `entry.inject(sessionId)` per (entry, sessionId) so callback props keep stable identity across re-renders. */
function cachedInjectProps(entry: HostSlotRegistration, sessionId: string): Record<string, unknown> {
  if (typeof entry.inject !== 'function') return {}
  let perSession = injectCache.get(entry)
  if (perSession === undefined) {
    perSession = new Map()
    injectCache.set(entry, perSession)
  }
  let cached = perSession.get(sessionId)
  if (cached !== undefined) {
    perSession.delete(sessionId)
    perSession.set(sessionId, cached)
    return cached
  }
  const face = entry.inject(sessionId)
  cached = face !== null && typeof face === 'object' ? bindInjectFace(face) : {}
  if (perSession.size >= MAX_INJECT_SESSIONS) {
    const oldest = perSession.keys().next().value
    if (oldest !== undefined) perSession.delete(oldest)
  }
  perSession.set(sessionId, cached)
  return cached
}

/**
 * Bind a namespace's `t` prop per (locale service, namespace, active language):
 * stable identity within one language, fresh reference on language change so
 * memoized entry components re-render naturally.
 */
function localeSeat(ctx: HostContext, namespace: string, language: string): TranslateFn | undefined {
  const locale = hostLocale(ctx)
  if (locale === null) return undefined
  let perNamespace = localeSeatCache.get(locale)
  if (perNamespace === undefined) {
    perNamespace = new Map()
    localeSeatCache.set(locale, perNamespace)
  }
  const existing = perNamespace.get(namespace)
  if (existing !== undefined && existing.locale === language) return existing.t
  const bound = locale.bind(namespace)
  const fresh: TranslateFn = (key, params) => bound(key, params)
  perNamespace.set(namespace, { locale: language, t: fresh })
  return fresh
}

/**
 * Keeps one entry from taking the others down. A broken entry component or a
 * throwing `inject(sessionId)` stops at this boundary (D12), and the warning
 * names the cell it hid.
 */
class EntryBoundary extends React.Component<{ id: string, children?: React.ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override componentDidCatch(error: unknown) {
    console.warn(`dsh-claude-style: the slot entry "${this.props.id}" is hidden, it failed to render:`, error)
  }
  override render() {
    return this.state.failed ? null : this.props.children
  }
}

/** Render one cell's entry with the props the host would have handed it; an `inject(sessionId)` error is isolated too. */
function BridgeEntry(props: {
  ctx: HostContext
  standardProps: Record<string, unknown>
  sink: BridgeSink
  cell: BridgeCell
  sessionId: string
}): React.ReactNode {
  const { entry, props: ownerProps } = props.cell
  const component = entry.component as React.ComponentType<Record<string, unknown>> | undefined
  if (component === undefined) return null
  const merged: Record<string, unknown> = {
    ...props.standardProps,
    ...cachedInjectProps(entry, props.sessionId),
    ...props.sink.props,
    ...ownerProps,
  }
  if (entry.locale !== undefined) {
    const t = localeSeat(props.ctx, entry.locale, props.sink.locale)
    if (t !== undefined) merged.t = t
  }
  return React.createElement(component, merged)
}

/** Whether two prop bags carry the same values, so a republish that changes nothing wakes no entry. */
function sameProps(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  for (let i = 0; i < keys.length; i++) {
    if (!Object.is(left[keys[i]], right[keys[i]])) return false
  }
  return true
}

/** Whether two cell lists draw the same entries into the same nodes. */
function sameCells(left: readonly BridgeCell[], right: readonly BridgeCell[]): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    const a = left[i]
    const b = right[i]
    if (a.serial !== b.serial || a.entry !== b.entry || a.node !== b.node) return false
    if (!sameProps(a.props, b.props)) return false
  }
  return true
}

/** Follow one watched slot's registrations, so a participant's signature moves and its paint runs. */
function syncWatches(hub: BridgeHub) {
  const wanted = new Set<string>()
  for (const sink of hub.sinks.values()) wanted.add(sink.key)
  for (const [key, stop] of hub.watches) {
    if (wanted.has(key)) continue
    stop()
    hub.watches.delete(key)
  }
  const slots = hub.slots
  if (slots === null || typeof slots.subscribe !== 'function') return
  for (const key of wanted) {
    if (hub.watches.has(key)) continue
    hub.watches.set(key, slots.subscribe(key, () => {
      hub.revisions.set(key, (hub.revisions.get(key) ?? 0) + 1)
      for (const wake of hub.schedules) wake()
    }))
  }
}

/** Acquire or create the ref-counted bridge for one host context. */
function acquireBridgeHub(ctx: HostContext, schedule: () => void): BridgeHub {
  const existing = bridgeHubs.get(ctx)
  if (existing !== undefined) {
    existing.refs += 1
    existing.schedules.add(schedule)
    return existing
  }
  const hub: BridgeHub = {
    ctx,
    refs: 1,
    version: 0,
    revisions: new Map(),
    sinks: new Map(),
    schedules: new Set([schedule]),
    watches: new Map(),
    sessionMounts: new Map(),
    listeners: new Set(),
    slots: null,
    slotsFiber: null,
    subscribe(listener) {
      hub.listeners.add(listener)
      return () => { hub.listeners.delete(listener) }
    },
    getVersion() { return hub.version },
    notify() {
      hub.version += 1
      for (const listener of [...hub.listeners]) listener()
    },
    attachMount(sessionId, mountId) {
      let stack = hub.sessionMounts.get(sessionId)
      if (stack === undefined) {
        stack = []
        hub.sessionMounts.set(sessionId, stack)
      }
      if (!stack.includes(mountId)) stack.push(mountId)
      if (stack[0] === mountId) hub.notify()
    },
    detachMount(sessionId, mountId) {
      const stack = hub.sessionMounts.get(sessionId)
      if (stack === undefined) return
      const index = stack.indexOf(mountId)
      if (index === -1) return
      stack.splice(index, 1)
      if (stack.length === 0) hub.sessionMounts.delete(sessionId)
      if (index === 0) hub.notify()
    },
    ownsSession(sessionId, mountId) {
      const stack = hub.sessionMounts.get(sessionId)
      return stack !== undefined && stack[0] === mountId
    },
  }

  function BridgeHost(standardProps: Record<string, unknown>): React.ReactNode {
    const sessionId = typeof standardProps.sessionId === 'string' ? standardProps.sessionId : null
    const mountIdRef = React.useRef<number>(0)
    if (mountIdRef.current === 0) mountIdRef.current = ++nextMountId
    const mountId = mountIdRef.current

    React.useLayoutEffect(() => {
      if (sessionId === null) return
      hub.attachMount(sessionId, mountId)
      return () => { hub.detachMount(sessionId, mountId) }
    }, [sessionId, mountId])

    React.useSyncExternalStore(hub.subscribe, hub.getVersion)

    if (sessionId === null || !hub.ownsSession(sessionId, mountId)) return null

    const portals: React.ReactNode[] = []
    for (const [sinkId, sink] of hub.sinks) {
      if (sink.sessionId !== sessionId || sink.cells.length === 0) continue
      for (const cell of sink.cells) {
        const name = `${sinkId}:${cell.serial}`
        portals.push(reactDom.createPortal(
          React.createElement(
            EntryBoundary,
            { id: cell.key, key: name },
            React.createElement(BridgeEntry, {
              ctx,
              standardProps,
              sink,
              cell,
              sessionId,
            }),
          ),
          cell.node,
          name,
        ))
      }
    }
    return portals.length === 0 ? null : React.createElement(React.Fragment, null, portals)
  }

  hub.slotsFiber = withSlots(ctx, (slots, scope) => {
    hub.slots = slots
    scope.effect(() => () => { hub.slots = null }, 'dsh-claude-style: slot bridge registry')
    scope.effect(
      () => slots.inject(SLOT_BRIDGE_SLOT_KEY, () => slots.register(
        { name: SLOT_BRIDGE_SLOT_KEY, id: SLOT_BRIDGE_ID },
        BridgeHost,
      )),
      'dsh-claude-style: slot bridge',
    )
    scope.effect(() => () => {
      for (const stop of hub.watches.values()) stop()
      hub.watches.clear()
    }, 'dsh-claude-style: slot bridge watches')
    syncWatches(hub)
  })

  bridgeHubs.set(ctx, hub)
  return hub
}

function detachBridgeSink(hub: BridgeHub, sinkId: number): void {
  const removed = hub.sinks.delete(sinkId)
  if (removed) hub.notify()
  syncWatches(hub)
}

function releaseBridgeHub(hub: BridgeHub, schedule: () => void): void {
  hub.schedules.delete(schedule)
  hub.refs -= 1
  if (hub.refs <= 0) {
    if (hub.slotsFiber !== null) hub.slotsFiber.dispose()
    hub.slotsFiber = null
    for (const stop of hub.watches.values()) stop()
    hub.watches.clear()
    hub.sinks.clear()
    hub.sessionMounts.clear()
    hub.listeners.clear()
    bridgeHubs.delete(hub.ctx)
  }
}

/**
 * Reach the bridge of one host context, as one participant (D75 keeps the
 * registry in the injected scope; the bridge registration rides that scope).
 */
export function acquireSlotBridge(ctx: HostContext, schedule: () => void): SlotBridge {
  const hub = acquireBridgeHub(ctx, schedule)
  return {
    attach(sink) {
      const id = ++nextSinkId
      hub.sinks.set(id, { ...sink, cells: [...sink.cells] })
      syncWatches(hub)
      hub.notify()
      return id
    },
    publish(id, next) {
      const sink = hub.sinks.get(id)
      if (sink === undefined) return
      let changed = false
      if (next.sessionId !== undefined && next.sessionId !== sink.sessionId) {
        sink.sessionId = next.sessionId
        changed = true
      }
      if (next.locale !== undefined && next.locale !== sink.locale) {
        sink.locale = next.locale
        changed = true
      }
      if (next.props !== undefined && !sameProps(sink.props, next.props)) {
        sink.props = next.props
        changed = true
      }
      if (next.cells !== undefined && !sameCells(sink.cells, next.cells)) {
        sink.cells = [...next.cells]
        changed = true
      }
      if (changed) hub.notify()
    },
    detach(id) {
      detachBridgeSink(hub, id)
    },
    release() {
      releaseBridgeHub(hub, schedule)
    },
    revision(key) {
      return hub.revisions.get(key) ?? 0
    },
  }
}
