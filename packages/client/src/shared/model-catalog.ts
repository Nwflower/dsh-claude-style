import { MODEL_EFFORT_DEFAULT } from './model-labels'
import { currentSessionId, hostModelDirectories } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import { ACCOUNT_MODEL_GROUP, OFFICIAL_MODEL_GROUP } from '@dsh-claude-style/contracts/services'
import type { HostModelCatalogSnapshot, HostModelDirectory, HostModelEntry, HostModelGroup, HostModelReasoning } from '@dsh-claude-style/contracts/services'
import { notifyAll } from '@dsh-claude-style/engine/notify'
import { dropHostRejection } from './host-rejection'

/**
 * DeepSeek routes accept `off` in requests, yet the host model selector hides
 * `off` from their effort choices unless the model declares `off` as its own
 * default (0.2.3-alpha.4).
 */
const OFF_HIDDEN_PROVIDERS: ReadonlySet<string> = new Set([ACCOUNT_MODEL_GROUP, OFFICIAL_MODEL_GROUP])

/** Reasoning descriptor with `off` filtered on DeepSeek routes while keeping an explicit `off` default. */
export function visibleReasoning(providerId: string, reasoning: HostModelReasoning): HostModelReasoning {
  if (!OFF_HIDDEN_PROVIDERS.has(providerId)) return reasoning
  const efforts = reasoning.efforts.filter(level => level.id !== 'off' || level.id === reasoning.defaultEffort)
  return efforts.length === reasoning.efforts.length ? reasoning : { ...reasoning, efforts }
}

/** One provider the catalog lists, with how many models it carries. */
export interface CatalogProvider {
  id: string
  name: string
  count: number
}

/** The catalog handle createModelCatalog returns. */
export type ModelCatalog = ReturnType<typeof createModelCatalog>

/**
 * Model catalog: the per-session ModelDirectory and its reactive store — the
 * catalog half of the model picker feature. It reaches outside its own closure
 * only through its options — `ctx` (the host context, for
 * `sessions` / `modelDirectories`) and `schedule()` (the scheduler
 * wake-up the directory's store subscription calls). The directory
 * instance, the session id, the warm-up flag, the last usable snapshot and the
 * provider listeners stay in this closure and are handed back through the
 * returned handle.
 *
 * The host re-enumerates the whole directory after every selection, and for
 * seconds its snapshot can carry no groups and no seat. That window is one
 * fact, so it is held here once rather than in each reader: `snapshot()`
 * answers with the last directory that named the seat, and `inFlight()` is the
 * loading state a reader asks for by name.
 *
 * @param options - { ctx, schedule }.
 */
export function createModelCatalog(options: { ctx: HostContext, schedule?: () => void, directory?: HostModelDirectory }) {
  const ctx = options.ctx
  const schedule = options.schedule
  let modelSub: (() => void) | null = null
  let modelDir: HostModelDirectory | null = null
  let modelSessionId: string | null = null
  let modelWarmRequested = false
  /** The last snapshot that could name the seat, kept while the host re-enumerates (readers' one copy). */
  let lastGood: HostModelCatalogSnapshot | null = null
  /** Settings-page listeners waiting on the provider list. */
  const providerListeners: ((providers: CatalogProvider[]) => void)[] = []

  /** The current session id, read through the shared currentSessionId() in packages/engine/src/host.ts. */
  function currentModelSessionId() {
    return currentSessionId(ctx)
  }

  function dropSubscription() {
    if (modelSub) modelSub()
    modelSub = null
  }

  /** Resolve the session's directory (and observe it) once per session. */
  function directory() {
    if (options.directory !== undefined) {
      if (modelDir === options.directory) return modelDir
      dropSubscription()
      modelDir = options.directory
      modelSessionId = 'external'
      lastGood = null
      if (typeof modelDir.store?.subscribe === 'function') {
        modelSub = modelDir.store.subscribe(() => { notifyProviders(); if (schedule) schedule() })
      }
      return modelDir
    }
    const id = currentModelSessionId()
    if (id === null) {
      dropSubscription()
      modelDir = null
      modelSessionId = null
      lastGood = null
      return null
    }
    if (modelSessionId === id && modelDir !== null) return modelDir
    dropSubscription()
    modelDir = null
    modelSessionId = null
    // The catalogue belongs to the session: a snapshot standing in for one
    // session must never name a seat in the next.
    lastGood = null
    const dirs = hostModelDirectories(ctx)
    if (typeof dirs?.directoryFor === 'function') {
      try {
        modelDir = dirs.directoryFor(id)
      } catch (error) {
        // The host throws for a session id that has not materialized
        // its scope yet (ui-model-selection directoryFor): no directory
        // this time, and the next pass asks again.
        modelDir = null
      }
    }
    modelSessionId = id
    // The directory INSTANCE only carries load/select — its reactive state
    // hangs off the `.store` snapshot store (the host hands that same store
    // to its own menu as `directory`). Subscribe to the store, never to the
    // instance.
    if (typeof modelDir?.store?.subscribe === 'function') {
      modelSub = modelDir.store.subscribe(() => { notifyProviders(); if (schedule) schedule() })
    }
    return modelDir
  }

  /** The store's own answer, whether or not it can name the seat. */
  function fresh(): HostModelCatalogSnapshot | null {
    if (modelDir === null || !modelDir.store) return null
    return modelDir.store.getSnapshot()
  }

  /**
   * The directory as readers should see it: the host's own answer when it names
   * the seat, and otherwise the last one that did. A first load has no last
   * good yet, so it still hands the loading snapshot through and the picker
   * shows that the catalog is on its way.
   */
  function snapshot(): HostModelCatalogSnapshot | null {
    const answer = fresh()
    if (answer !== null && current(answer) !== null) {
      lastGood = answer
      return answer
    }
    return lastGood ?? answer
  }

  /**
   * Whether the host is re-enumerating the directory: the load before the first
   * list, or the whole selectModel round trip after every selection. The
   * snapshot stands on its last good through it, so a reader asks here when it
   * wants to show the loading state.
   */
  function inFlight(): boolean {
    const answer = fresh()
    if (answer === null) return true
    return answer.status === 'idle' || answer.status === 'loading' || answer.status === 'selecting'
  }

  /**
   * The catalog's providers, in catalog order, each with its model count.
   *
   * The settings page's quick-provider picker is the other consumer, and it
   * may be opened before the picker itself ever was — so this resolves the
   * directory and starts the shared catalog load rather than requiring a
   * first popover open.
   */
  function providers() {
    directory()
    warm()
    const snap = snapshot()
    const groups = (snap && snap.groups) || []
    const out: CatalogProvider[] = []
    for (let i = 0; i < groups.length; i++) {
      if (groups[i].models.length === 0) continue
      out.push({ id: groups[i].id, name: groups[i].name || groups[i].id, count: groups[i].models.length })
    }
    return out
  }

  /** Tell the settings picker the provider list moved (catalog arrived, changed). */
  function notifyProviders() {
    if (providerListeners.length === 0) return
    notifyAll(providerListeners, providers())
  }

  /**
   * Start the host's model catalog load as soon as a session resolves, rather
   * than waiting for the first popover open.
   *
   * The catalog is one RPC per Host generation (`remote.models.catalog`)
   * and nothing else fetches it: the host kicks it off from its own menu's
   * `show()`, and this skin hides that seat, so leaving it to the first open
   * pays the whole round-trip inside a popover the user is waiting on. Starting
   * it here moves that wait into the startup the user is already sitting
   * through, and the trigger's label needs the same catalog anyway: the current
   * model's name comes out of it. The load is shared and cached host-side, so
   * the popover's own `load()` becomes a no-op instead of a second request.
   *
   * Failures are the store's to report — the popover shows the error and the
   * host offers a retry — and the rejection is claimed, not thrown into a pass.
   */
  function warm() {
    if (modelWarmRequested || modelDir === null || typeof modelDir.load !== 'function') return
    modelWarmRequested = true
    dropHostRejection(modelDir.load())
  }

  /** The current selection resolved to its group + model entries. */
  function current(snap: HostModelCatalogSnapshot | null): { group: HostModelGroup, model: HostModelEntry } | null {
    if (!snap || snap.current === null) return null
    for (let g = 0; g < snap.groups.length; g++) {
      const group = snap.groups[g]
      if (group.id !== snap.current.provider) continue
      for (let m = 0; m < group.models.length; m++) {
        if (group.models[m].id === snap.current.model) return { group, model: group.models[m] }
      }
    }
    return null
  }

  /** Reasoning metadata + the effective effort for the current model. */
  function effort(snap: HostModelCatalogSnapshot | null): { reasoning: HostModelReasoning, effective: string | undefined, label: string, identity?: string } | null {
    const active = current(snap)
    if (active === null || !active.model.reasoning || snap === null || snap.current === null) return null
    const rawReasoning = active.model.reasoning
    const selection = snap.current
    const effective = selection.reasoningEffort !== undefined ? selection.reasoningEffort : rawReasoning.defaultEffort
    let label = MODEL_EFFORT_DEFAULT
    if (effective !== undefined) {
      label = effective
      // Resolve the label against the unfiltered catalog so a retained `off` selection keeps its display name.
      for (let i = 0; i < rawReasoning.efforts.length; i++) {
        if (rawReasoning.efforts[i].id === effective) {
          label = rawReasoning.efforts[i].name
          break
        }
      }
    }
    return { reasoning: visibleReasoning(active.group.id, rawReasoning), effective, label, identity: `${active.group.id}/${active.model.id}` }
  }

  /** Register a provider-list listener; the returned call removes it again. */
  function onProviders(listener: (providers: CatalogProvider[]) => void) {
    providerListeners.push(listener)
    return () => {
      const at = providerListeners.indexOf(listener)
      if (at !== -1) providerListeners.splice(at, 1)
    }
  }

  /** Drop the directory, its subscription and its standing snapshot (a feature switch-off). */
  function reset() {
    dropSubscription()
    modelDir = null
    modelSessionId = null
    lastGood = null
  }

  /** Let a fresh install warm the catalog again (teardown). */
  function resetWarm() {
    modelWarmRequested = false
  }

  return {
    directory,
    snapshot,
    inFlight,
    providers,
    notifyProviders,
    warm,
    current,
    effort,
    onProviders,
    reset,
    resetWarm
  }
}
