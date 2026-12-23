/**
 * An in-memory host environment with declaration-aware `slots.inject`: callbacks
 * run while their key is declared and stop on declaration collapse or disposer,
 * matching ui-renderer's `slots.inject` declaration epochs. Also carries default
 * `sessions`, `uiSession` and `locale` services for slot standard props, Cordis-style
 * `ctx.inject` scopes that attach when services arrive via `setService` and clean up
 * on withdrawal or disposal, and a small React mount helper sharing `slot-host.ts`'s
 * cleanup list.
 */
import { React, reactDomClient } from './react'
import { cleanups, createSource, runCleanups, settle } from './slot-host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'
import type { HostSlotRegistration, HostSlotsService, HostSnapshotSource } from '@dsh-claude-style/contracts/services'

export { cleanups, runCleanups, settle }

interface WaitRecord {
  key: string
  run(): void
  stop(): void
}

interface ServiceScopeRecord {
  names: string[]
  callback: (scope: HostContext) => void
  running: boolean
  disposed: boolean
  cleanupsHere: Array<() => void>
}

export interface DeclaredSlotEnv {
  ctx: HostContext
  slots: HostSlotsService
  injectedKeys: string[]
  setDeclared(key: string, declared: boolean): void
  addEntry(key: string, entry: HostSlotRegistration): () => void
  bindingSource(key: string): ReturnType<typeof createSource<unknown>>
  setCurrentSession(sessionId: string | null): void
  setService(name: string, value: unknown): void
  emit(name: string, payload: unknown): void
  mount(element: React.ReactNode): { container: HTMLElement, update(next: React.ReactNode): void, settled(): Promise<void> }
}

export function createDeclaredSlotEnv(options: {
  declared?: readonly string[]
  services?: Record<string, unknown>
  currentSessionId?: string | null
} = {}): DeclaredSlotEnv {
  const ledger = new Map<string, HostSlotRegistration[]>()
  const listeners = new Map<string, Set<() => void>>()
  const waits = new Map<string, Set<WaitRecord>>()
  const declaredSet = new Set<string>(options.declared ?? [])
  const injectedKeys: string[] = []
  const bindingSources = new Map<string, ReturnType<typeof createSource<unknown>>>()
  const eventListeners = new Map<string, Set<(payload: unknown) => void>>()
  const rootCleanups: Array<() => void> = []
  const servicesBag: Record<string, unknown> = { ...(options.services ?? {}) }
  const serviceScopes = new Set<ServiceScopeRecord>()
  let currentSession = options.currentSessionId === undefined ? 'session-alpha' : options.currentSessionId

  const notify = (key: string) => {
    for (const listener of [...(listeners.get(key) ?? [])]) listener()
  }

  function bindingSource(key: string) {
    let source = bindingSources.get(key)
    if (source === undefined) {
      source = createSource<unknown>(undefined)
      bindingSources.set(key, source)
    }
    return source
  }

  const subscribeListener = (key: string, listener: () => void) => {
    const set = listeners.get(key) ?? new Set<() => void>()
    set.add(listener)
    listeners.set(key, set)
    return () => { set.delete(listener) }
  }

  const slots: HostSlotsService = {
    entries: (key: string) => [...(ledger.get(key) ?? [])],
    entriesOfSlot: (key: string) => [...(ledger.get(key) ?? [])],
    inject(key, callback) {
      injectedKeys.push(key)
      let active = false
      let stopEffect: (() => void) | null = null
      const rec: WaitRecord = {
        key,
        run() {
          if (active || !declaredSet.has(key)) return
          active = true
          const cleanup = callback()
          stopEffect = typeof cleanup === 'function' ? cleanup : null
        },
        stop() {
          if (!active) return
          active = false
          const stop = stopEffect
          stopEffect = null
          if (stop !== null) stop()
        },
      }
      let set = waits.get(key)
      if (set === undefined) {
        set = new Set()
        waits.set(key, set)
      }
      set.add(rec)
      rec.run()
      return () => {
        rec.stop()
        waits.get(key)?.delete(rec)
      }
    },
    register(options, component) {
      const name = options.name ?? ''
      const entry: HostSlotRegistration = {
        options: { ...options },
        component,
        ...(options.locale === undefined ? {} : { locale: options.locale }),
      }
      return addEntry(name, entry)
    },
    subscribe: subscribeListener,
  }

  function addEntry(key: string, entry: HostSlotRegistration): () => void {
    const list = ledger.get(key) ?? []
    list.push(entry)
    ledger.set(key, list)
    notify(key)
    let removed = false
    return () => {
      if (removed) return
      removed = true
      ledger.set(key, (ledger.get(key) ?? []).filter(item => item !== entry))
      notify(key)
    }
  }

  function setDeclared(key: string, declared: boolean) {
    if (declaredSet.has(key) === declared) return
    if (declared) declaredSet.add(key)
    else declaredSet.delete(key)
    for (const rec of [...(waits.get(key) ?? [])]) {
      if (declared) rec.run()
      else rec.stop()
    }
  }

  const defaultSessions = {
    list: createSource({ phase: 'ready', ids: [] as string[], byId: {}, projectionsBySession: {} }),
    binding: () => ({
      session: {
        projections: { faceOf: (key: string) => bindingSource(key) },
      },
    }),
  }
  const defaultUiSession = {
    current: { get value() { return { key: currentSession } } },
  }
  const defaultLocale = {
    bind: () => (key: string) => key,
    resolveText: (value: unknown) => (typeof value === 'string' ? value : ''),
    getSnapshot: () => ({ revision: 0 }),
    subscribe: () => () => {},
  }

  const getService = (name: string): unknown => {
    if (name === 'slots') return slots
    if (Object.hasOwn(servicesBag, name)) return servicesBag[name]
    if (name === 'sessions') return defaultSessions
    if (name === 'uiSession') return defaultUiSession
    if (name === 'locale') return defaultLocale
    return undefined
  }

  const stopServiceScope = (record: ServiceScopeRecord) => {
    if (!record.running) return
    record.running = false
    const stops = record.cleanupsHere.splice(0).reverse()
    for (const stop of stops) stop()
  }

  const reconcileServiceScope = (record: ServiceScopeRecord) => {
    if (record.disposed) return
    if (!record.names.every(name => getService(name) !== undefined)) {
      stopServiceScope(record)
      return
    }
    if (record.running) return
    record.running = true
    const scope = {
      get: getService,
      effect(fn: () => () => void) {
        const stop = fn()
        if (typeof stop === 'function') {
          record.cleanupsHere.push(stop)
          return stop
        }
        return () => {}
      },
    } as unknown as HostContext
    record.callback(scope)
    if (!record.running || record.disposed) {
      for (const stop of record.cleanupsHere.splice(0).reverse()) stop()
    }
  }

  const ctx = {
    get: getService,
    on(name: string, listener: (payload: unknown) => void) {
      let set = eventListeners.get(name)
      if (set === undefined) {
        set = new Set()
        eventListeners.set(name, set)
      }
      set.add(listener)
      return () => { set.delete(listener) }
    },
    effect(fn: () => () => void) {
      const stop = fn()
      if (typeof stop === 'function') rootCleanups.push(stop)
    },
    inject(names: string[], callback: (scope: HostContext) => void): HostFiber {
      const record: ServiceScopeRecord = { names, callback, running: false, disposed: false, cleanupsHere: [] }
      serviceScopes.add(record)
      reconcileServiceScope(record)
      const dispose = () => {
        if (record.disposed) return
        record.disposed = true
        stopServiceScope(record)
        serviceScopes.delete(record)
      }
      rootCleanups.push(dispose)
      return { dispose }
    },
  } as unknown as HostContext

  const disposeEnv = () => {
    while (rootCleanups.length > 0) rootCleanups.pop()!()
  }
  cleanups.push(disposeEnv)

  return {
    ctx,
    slots,
    injectedKeys,
    setDeclared,
    addEntry,
    bindingSource,
    setCurrentSession(sessionId) { currentSession = sessionId },
    setService(name, value) {
      const previous = servicesBag[name]
      servicesBag[name] = value
      for (const record of [...serviceScopes]) {
        if (record.running && previous !== value && record.names.includes(name)) stopServiceScope(record)
        reconcileServiceScope(record)
      }
    },
    emit(name, payload) {
      for (const listener of [...(eventListeners.get(name) ?? [])]) listener(payload)
    },
    mount(element) {
      const container = document.createElement('div')
      document.body.appendChild(container)
      const root = reactDomClient.createRoot(container)
      root.render(element)
      const view = {
        container,
        update(next: React.ReactNode) { root.render(next) },
        settled: () => settle(),
      }
      cleanups.push(() => {
        root.unmount()
        container.remove()
      })
      return view
    },
  }
}

export type { HostSnapshotSource }
