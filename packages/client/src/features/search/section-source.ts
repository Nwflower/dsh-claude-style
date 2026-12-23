/**
 * Live subscription to the Plugins page's contributed-section source and listed-package
 * store while the palette is open and `plugins.section.detail` is declared.
 * `ui-plugin-manager` declares `plugins.section.detail` before providing
 * `pluginNavigation` (`main` slot children vs `ctx.reflect.provide` after a `yield`),
 * so an initial miss retries on a bounded number of microtasks and listens through
 * `ctx.inject` and `slots.subscribe('main')` for late or replacement services, never
 * polling on timers. `stop` and `dispose` release every subscription and pending retry.
 */
import { hostPluginPackagesSource, hostPluginSectionNavigation, hostPluginSectionsSource, hostSlots } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'
import type { HostPluginPackagesSnapshot, HostPluginSectionGroup, HostSnapshotSource } from '@dsh-claude-style/contracts/services'

/** Microtask retries per external trigger before waiting on service/slot notifications alone. */
const MAX_MICROTASK_REBINDS = 8

export interface SectionSourceCallbacks {
  onGroups(groups: readonly HostPluginSectionGroup[]): void
  onPackages(snapshot: HostPluginPackagesSnapshot | null): void
  onLoaded(): void
}

export interface SectionSourceController {
  setDeclared(declared: boolean): void
  start(): void
  stop(): void
  dispose(): void
}

export function createSectionSourceController(ctx: HostContext, callbacks: SectionSourceCallbacks): SectionSourceController {
  let disposed = false
  let active = false
  let declared = false
  let retryToken = 0
  let retryPending = false
  let retryCount = 0
  let sectionToken = 0
  let packageToken = 0
  let sectionsSource: HostSnapshotSource<readonly HostPluginSectionGroup[]> | null = null
  let stopSections: (() => void) | null = null
  let packagesSource: HostSnapshotSource<HostPluginPackagesSnapshot> | null = null
  let stopPackages: (() => void) | null = null
  let navigationFiber: HostFiber | null = null
  let stopMainWatch: (() => void) | null = null

  function unbindSections(): void {
    sectionToken += 1
    sectionsSource = null
    const stop = stopSections
    stopSections = null
    if (stop !== null) stop()
  }

  function unbindPackages(): void {
    packageToken += 1
    packagesSource = null
    const stop = stopPackages
    stopPackages = null
    if (stop !== null) stop()
  }

  function unbindAll(): void {
    unbindSections()
    unbindPackages()
  }

  function readGroups(source: HostSnapshotSource<readonly HostPluginSectionGroup[]>): readonly HostPluginSectionGroup[] {
    const listed = source.getSnapshot()
    return Array.isArray(listed) ? listed : []
  }

  /** Bind the sections source and manager package store; false while `nav` or the sections source is missing. */
  function tryBind(): boolean {
    if (disposed || !active || !declared) return true
    const slots = hostSlots(ctx)
    const nav = hostPluginSectionNavigation(ctx)
    const sectionSource = nav === null ? null : hostPluginSectionsSource(slots)
    if (nav === null || sectionSource === null) {
      if (sectionsSource !== null || packagesSource !== null) {
        unbindAll()
        callbacks.onGroups([])
        callbacks.onPackages(null)
        callbacks.onLoaded()
      }
      return false
    }

    let attached = false
    if (sectionsSource !== sectionSource || stopSections === null) {
      unbindSections()
      const owner = sectionToken
      sectionsSource = sectionSource
      stopSections = sectionSource.subscribe(() => {
        if (disposed || !active || owner !== sectionToken) return
        callbacks.onGroups(readGroups(sectionSource))
        callbacks.onLoaded()
      })
      callbacks.onGroups(readGroups(sectionSource))
      attached = true
    }

    const packagesFace = hostPluginPackagesSource(slots)
    if (packagesFace === null) {
      if (packagesSource !== null || stopPackages !== null) {
        unbindPackages()
        callbacks.onPackages(null)
        attached = true
      }
    } else if (packagesSource !== packagesFace.source || stopPackages === null) {
      unbindPackages()
      const owner = packageToken
      packagesSource = packagesFace.source
      stopPackages = packagesFace.source.subscribe(() => {
        if (disposed || !active || owner !== packageToken) return
        callbacks.onPackages(packagesFace.source.getSnapshot())
        callbacks.onLoaded()
      })
      if (packagesFace.ensure !== null) packagesFace.ensure()
      callbacks.onPackages(packagesFace.source.getSnapshot())
      attached = true
    }

    if (attached) callbacks.onLoaded()
    return true
  }

  function scheduleRetry(): void {
    if (disposed || !active || !declared || retryPending || retryCount >= MAX_MICROTASK_REBINDS) return
    retryPending = true
    const token = retryToken
    queueMicrotask(() => {
      retryPending = false
      if (disposed || !active || !declared || token !== retryToken) return
      retryCount += 1
      if (!tryBind()) scheduleRetry()
    })
  }

  function reconcile(resetBudget: boolean): void {
    if (disposed || !active || !declared) return
    if (resetBudget) retryCount = 0
    if (!tryBind()) scheduleRetry()
  }

  function onNavigationLost(): void {
    if (disposed) return
    retryToken += 1
    const hadBindings = sectionsSource !== null || packagesSource !== null
    unbindAll()
    if (hadBindings) {
      callbacks.onGroups([])
      callbacks.onPackages(null)
      callbacks.onLoaded()
    }
    scheduleRetry()
  }

  if (typeof ctx.inject === 'function') {
    navigationFiber = ctx.inject(['pluginNavigation'], (scope) => {
      scope.effect(() => {
        if (!disposed) reconcile(true)
        return onNavigationLost
      }, 'dsh-claude-style: pluginNavigation section source')
    })
  }
  const slots = hostSlots(ctx)
  if (slots !== null && typeof slots.subscribe === 'function') {
    stopMainWatch = slots.subscribe('main', () => {
      if (!disposed) reconcile(true)
    })
  }

  return {
    setDeclared(value) {
      if (disposed) return
      declared = value
      retryToken += 1
      if (!declared) {
        const hadBindings = sectionsSource !== null || packagesSource !== null
        unbindAll()
        callbacks.onGroups([])
        callbacks.onPackages(null)
        if (hadBindings) callbacks.onLoaded()
        return
      }
      reconcile(true)
    },
    start() {
      if (disposed) return
      active = true
      reconcile(true)
    },
    stop() {
      active = false
      retryToken += 1
      unbindAll()
    },
    dispose() {
      if (disposed) return
      disposed = true
      active = false
      retryToken += 1
      unbindAll()
      if (navigationFiber !== null) {
        navigationFiber.dispose()
        navigationFiber = null
      }
      if (stopMainWatch !== null) {
        stopMainWatch()
        stopMainWatch = null
      }
    },
  }
}
