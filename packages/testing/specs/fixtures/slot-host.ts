/**
 * A host harness for the slot bridge (packages/client/src/features/model/slot-bridge.ts):
 * the slots registry the skin registers its bridge into, the overlay bridge mount
 * that renders the portals, one session id, and the standard-prop sources a
 * third-party entry may read. The specs for the surfaces the picker replaces —
 * the model menu's footer rows and the model rows' inline label — share it (D92).
 */
import { React, reactDomClient } from './react'
import { SLOT_BRIDGE_SLOT_KEY } from '@dsh-claude-style/client/mechanisms'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostSlotRegistration, HostSlotsService, HostSnapshotSource } from '@dsh-claude-style/contracts/services'

/** The host React context an entry may read, to prove the tree it renders in is the host's. */
export const HostThemeContext = React.createContext('default')

/** What the specs asked to be undone after their test: unmounts, disposals, spies. */
export const cleanups: Array<() => void> = []

/** Run every registered cleanup, last first. */
export function runCleanups(): void {
  while (cleanups.length > 0) cleanups.pop()!()
}

/** Flush pending React renders and effects in the browser environment. */
export async function settle(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
}

/** Minimal observable snapshot source matching DSH's HostSnapshotSource contract. */
export function createSource<T>(initial: T): HostSnapshotSource<T> & { set(next: T): void } {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next) {
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

/**
 * Build one in-memory host: its slots ledger, the session it names, the locale
 * and the mount the bridge registers into.
 */
export function createSlotHost(initialSessionId: string | null, options: { subscribe?: boolean } = {}) {
  let sessionId = initialSessionId
  const ledger = new Map<string, HostSlotRegistration[]>()
  const listeners = new Map<string, Set<() => void>>()
  const bridgeRegistrations: Array<{ id: string, component: React.ComponentType<Record<string, unknown>> }> = []
  const projections = new Map<string, ReturnType<typeof createSource<unknown>>>()

  function projectionSource(key: string) {
    let source = projections.get(key)
    if (source === undefined) {
      source = createSource<unknown>(undefined)
      projections.set(key, source)
    }
    return source
  }

  function useProjection(key: string) {
    const source = projectionSource(key)
    return React.useSyncExternalStore(source.subscribe, source.getSnapshot)
  }

  function wake(key: string) {
    for (const listener of [...(listeners.get(key) ?? [])]) listener()
  }

  const slots: HostSlotsService = {
    entries(key) {
      return [...(ledger.get(key) ?? [])]
    },
    entriesOfSlot(key) {
      return [...(ledger.get(key) ?? [])]
    },
    inject(key, callback) {
      if (key !== SLOT_BRIDGE_SLOT_KEY) return () => {}
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    register(options, component) {
      const record = { id: options.id ?? '', component: component as React.ComponentType<Record<string, unknown>> }
      if (options.name === SLOT_BRIDGE_SLOT_KEY) {
        if (bridgeRegistrations.some(item => item.id === record.id)) {
          throw new Error(`duplicate bridge registration: ${record.id}`)
        }
        bridgeRegistrations.push(record)
      }
      return () => {
        const index = bridgeRegistrations.indexOf(record)
        if (index >= 0) bridgeRegistrations.splice(index, 1)
      }
    },
  }
  // A host that serves no subscription moves its ledger silently: the skin's own
  // wakes are the only sign, which is what the label spec exercises.
  if (options.subscribe !== false) {
    slots.subscribe = (key, listener) => {
      let set = listeners.get(key)
      if (set === undefined) {
        set = new Set()
        listeners.set(key, set)
      }
      set.add(listener)
      return () => { set.delete(listener) }
    }
  }

  const locale = {
    bind(namespace: string) {
      return (key: string) => `${namespace}:${key}`
    },
  }

  const uiSession = {
    // The engine's currentSessionId reads uiSession.current.value.key (D3).
    current: { get value() { return { key: sessionId } } },
    getSnapshot: () => ({ currentSessionId: sessionId }),
    subscribe: () => () => {},
  }

  const ctx = {
    get(name: string) {
      if (name === 'slots') return slots
      if (name === 'locale') return locale
      if (name === 'uiSession') return uiSession
      return undefined
    },
    inject(names: string[], callback: (scope: HostContext) => void) {
      const effects: Array<() => void> = []
      const scope = {
        get: (name: string) => ctx.get(name),
        effect(fn: () => (() => void) | void) {
          const stop = fn()
          if (typeof stop === 'function') effects.push(stop)
          return () => { if (typeof stop === 'function') stop() }
        },
      } as unknown as HostContext
      if (names.includes('slots')) callback(scope)
      return {
        dispose() {
          for (const stop of effects.splice(0).reverse()) stop()
        },
      }
    },
  } as unknown as HostContext

  /** Mount the bridge the skin registered, the way the host's overlay seat would render it. */
  function mountBridge(forSessionId: string, theme = 'host-theme') {
    const Bridge = bridgeRegistrations[0]?.component
    if (Bridge === undefined) throw new Error('the skin registered no slot bridge')
    const hostContainer = document.createElement('div')
    document.body.appendChild(hostContainer)
    const root = reactDomClient.createRoot(hostContainer)
    const renderBridge = (nextSessionId: string) => {
      root.render(
        React.createElement(
          HostThemeContext.Provider,
          { value: theme },
          React.createElement(Bridge, {
            sessionId: nextSessionId,
            useProjection,
            useWorkspaces: () => 'workspace-main',
          }),
        ),
      )
    }
    renderBridge(forSessionId)
    const unmount = () => {
      root.unmount()
      hostContainer.remove()
    }
    cleanups.push(unmount)
    return {
      hostContainer,
      rerender: renderBridge,
      unmount,
    }
  }

  /** Register one entry into a slot, as a plugin's `ctx.slots.register` would. */
  function addEntry(key: string, entry: HostSlotRegistration) {
    let listed = ledger.get(key)
    if (listed === undefined) {
      listed = []
      ledger.set(key, listed)
    }
    listed.push(entry)
    wake(key)
  }

  /** Hand every entry of one slot back, as a plugin leaving the page would. */
  function clearEntries(key: string) {
    ledger.delete(key)
    wake(key)
  }

  return {
    ctx,
    slots,
    bridgeRegistrations,
    projectionSource,
    mountBridge,
    addEntry,
    clearEntries,
    entries(key: string) { return slots.entriesOfSlot(key) },
    setSessionId(next: string | null) { sessionId = next },
  }
}
