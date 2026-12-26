import { knownBatchShape, normalizeAttributeFilter, selectBatchRecords } from './batch-select'
import type { MutationOptions, MutationSubscription } from './batch-select'
import { compileMatchPlan, compileSelectorPredicate, dispatchMatchedElement, pruneRemoved, recordMatch, scanPlanAdditions } from './match-plan'
import type { BatchAdditions, MatchPlan, MatchTarget, RemovedNodes } from './match-plan'
import { selectorFeatures } from './selector-features'

export { addedGroupsOf, forEachAddedMatch, hasAddedMatch } from './match-plan'
export type { AddedGroups, BatchAdditions } from './match-plan'
export { observeSize, observeSizeGroup } from './size-bus'
export type { SizeGroup } from './size-bus'

/**
 * Shared mutation/size observation (D40). Small mutation batches dispatch before paint;
 * large batches use 8ms deferred slices except `beforePaint` subscribers.
 * Recreated `afterHost` ResizeObservers preserve host-before-skin callback order (D74).
 */

/** Insertion order is also delivery order (D40). */
const mutationSubscriptions = new Set<MutationSubscription>()
let mutationObserver: MutationObserver | null = null

/** Weight records plus bounded direct-child counts; large mounts defer without a deep subtree scan. */
const SYNC_BATCH_WEIGHT = 100
/** How long one deferred slice may run before the rest waits for the next task. */
const DISPATCH_BUDGET_MS = 8

/** A registry can only hear batches captured after it joined (D40). */
let lastRegistryId = 0
interface BatchSource {
  records: MutationRecord[]
  registryLimit: number
}

interface MutationBatch {
  source: BatchSource
  audience: MutationSubscription[]
}

const batchOriginBySelected = new WeakMap<MutationRecord[], BatchSource>()
const queuedBatches: MutationBatch[] = []
const deferredBatches: (MutationBatch & { cursor: number })[] = []
let dispatchTimer: ReturnType<typeof setTimeout> | null = null

function capture(records: MutationRecord[]): MutationBatch {
  return { source: { records, registryLimit: lastRegistryId }, audience: [...mutationSubscriptions] }
}

function flushQueuedBatches() {
  for (const batch of queuedBatches.splice(0)) routeRecords(batch)
}

function onMutations(records: MutationRecord[]) {
  // Freeze this audience before an earlier queued callback can register another reader.
  const batch = capture(records)
  if (queuedBatches.length > 0) flushQueuedBatches()
  routeRecords(batch)
}

function batchWeight(records: MutationRecord[]) {
  let weight = 0
  for (const record of records) {
    weight += 1
    for (const node of record.addedNodes) {
      if (node instanceof Element) weight += 1 + Math.min(node.childElementCount, 128)
    }
  }
  return weight
}

/** Give the deferred batches their next slice, once the task that made them has painted. */
function scheduleDispatch() {
  if (dispatchTimer !== null || deferredBatches.length === 0) return
  dispatchTimer = setTimeout(dispatchSlices, 0)
}

/** Share the raw batch across selected slices and isolate each callback's errors (D12). */
function deliver(subscription: MutationSubscription, source: BatchSource) {
  const selected = selectBatchRecords(subscription, source.records)
  if (selected.length === 0) return
  batchOriginBySelected.set(selected, source)
  try { subscription.callback(selected) } catch (error) { reportError(error) }
}

/** Run deferred callbacks until the slice's budget is spent, then wait for the next task. */
function dispatchSlices() {
  dispatchTimer = null
  const started = performance.now()
  while (deferredBatches.length > 0) {
    const batch = deferredBatches[0]
    while (batch.cursor < batch.audience.length) {
      const subscription = batch.audience[batch.cursor++]
      // A subscription removed before its turn hears nothing more.
      if (!mutationSubscriptions.has(subscription)) continue
      deliver(subscription, batch.source)
      // Selecting from a large batch costs time even when nothing is selected,
      // so the budget is read after every turn; the cursor already points past
      // this subscription, and the next slice resumes in delivery order.
      if (performance.now() - started >= DISPATCH_BUDGET_MS) {
        scheduleDispatch()
        return
      }
    }
    deferredBatches.shift()
  }
}

function routeRecords({ source, audience }: MutationBatch) {
  // Later batches stay behind deferred work, except for paint-critical subscriptions (D40).
  const defer = deferredBatches.length > 0 || batchWeight(source.records) > SYNC_BATCH_WEIGHT
  const deferred: MutationSubscription[] = []
  for (const subscription of audience) {
    if (!mutationSubscriptions.has(subscription)) continue
    if (defer && !subscription.options.beforePaint) deferred.push(subscription)
    else deliver(subscription, source)
  }
  if (deferred.length === 0) return
  deferredBatches.push({ source, audience: deferred, cursor: 0 })
  scheduleDispatch()
}

/** The browser can replace a target's options, but can only detach all targets together. */
const observedInits = new Map<Node, MutationObserverInit>()

function mergedObserverOptions(target: Node) {
  let into: MutationObserverInit | undefined
  for (const subscription of mutationSubscriptions) {
    if (subscription.target !== target) continue
    const { options } = subscription
    into ??= {}
    if (options.childList === true) into.childList = true
    if (options.characterData === true) into.characterData = true
    if (options.characterDataOldValue === true) into.characterDataOldValue = true
    if (options.subtree === true) into.subtree = true
    if (options.attributeOldValue === true) into.attributeOldValue = true
    if (options.attributes === true && options.attributeFilter === undefined) {
      into.attributes = true
      delete into.attributeFilter
      continue
    }
    if (options.attributeFilter !== undefined && !(into.attributes === true && into.attributeFilter === undefined)) {
      const normalized = options.attributeFilter.flatMap(name => {
        const lower = name.toLowerCase()
        return lower === name ? [name] : [name, lower]
      })
      into.attributeFilter = [...new Set([...(into.attributeFilter ?? []), ...normalized])]
    }
  }
  return into
}

function refreshMutationObserver(target: Node) {
  const init = mergedObserverOptions(target)
  if (init !== undefined) {
    if (JSON.stringify(observedInits.get(target)) === JSON.stringify(init)) return
    mutationObserver ??= new MutationObserver(onMutations)
    mutationObserver.observe(target, init)
    observedInits.set(target, init)
    return
  }

  if (mutationObserver === null) return
  observedInits.delete(target)
  // Disconnect discards undelivered records. Preserve them for surviving readers (D40).
  if (observedInits.size > 0) takePendingMutations()
  mutationObserver.disconnect()
  if (observedInits.size > 0) {
    for (const [node, options] of observedInits) mutationObserver.observe(node, options)
    return
  }
  mutationObserver = null
  queuedBatches.length = 0
  deferredBatches.length = 0
  if (dispatchTimer !== null) clearTimeout(dispatchTimer)
  dispatchTimer = null
}

function addSubscription(target: Node, options: MutationOptions, callback: (records: MutationRecord[]) => void) {
  // A new reader must never receive records collected before it joined (D40).
  takePendingMutations()
  const subscription: MutationSubscription = {
    target,
    options,
    callback,
    normalizedFilter: normalizeAttributeFilter(options.attributeFilter),
  }
  mutationSubscriptions.add(subscription)
  refreshMutationObserver(target)
  return subscription
}

function removeSubscription(subscription: MutationSubscription) {
  if (mutationSubscriptions.delete(subscription)) refreshMutationObserver(subscription.target)
}

export function subscribeMutations(target: Node, options: MutationOptions, callback: (records: MutationRecord[]) => void) {
  const subscription = addSubscription(target, options, callback)
  return () => removeSubscription(subscription)
}

export function subscribeDynamicMutations(target: Node, options: MutationOptions, callback: (records: MutationRecord[]) => void) {
  const subscription = addSubscription(target, options, callback)
  return {
    updateFilter(filter: string[]) {
      if (!mutationSubscriptions.has(subscription)) return
      subscription.options.attributeFilter = filter
      subscription.normalizedFilter = normalizeAttributeFilter(filter)
      refreshMutationObserver(target)
    },
    /** A synchronous seat read consumes its own turn only, including batches already drained by joins. */
    syncPending() {
      if (!mutationSubscriptions.has(subscription)) return
      takePendingMutations()
      for (const { source, audience } of queuedBatches) {
        const index = audience.indexOf(subscription)
        if (index < 0) continue
        audience.splice(index, 1)
        deliver(subscription, source)
      }
    },
    stop: () => removeSubscription(subscription),
  }
}

export function takePendingMutations(): MutationRecord[] | null {
  if (mutationObserver === null) return null
  const pending = mutationObserver.takeRecords()
  if (pending.length === 0) return null
  if (queuedBatches.push(capture(pending)) === 1) queueMicrotask(flushQueuedBatches)
  return pending
}

/** Reference-counted live selector registry; query on creation/arrival, not every pass (D40). */
export interface MatchList<T extends Element> {
  /**
   * The matches right now, in document order; the same array until a match
   * changes. An arrival is seen once the bus has delivered its record — every
   * reader here reads inside a frame pass or a resize callback, both of which
   * run after the batch — while a departure is settled on the read itself.
   */
  all(): T[]
  /** Drop this reader; the registry leaves with its last reader. */
  release(): void
}

/** The elements a marker sits on, kept current as the marker arrives and leaves (D40). */
interface MarkerList<T extends Element> {
  all(): readonly T[]
  release(): void
}

interface Registry extends MatchTarget {
  readonly id: number
  readonly attributes: readonly string[]
  readonly predicate: ((el: Element) => boolean) | null
  readonly listeners: Set<() => void>
  ordered: Element[] | null
  readers: number
}

interface RegistryPlan {
  readonly entries: Registry[]
  readonly byAttribute: Map<string, Registry[]>
  matches?: MatchPlan
}

function planFor(entries: Registry[]): RegistryPlan {
  const byAttribute = new Map<string, Registry[]>()
  for (const registry of entries) {
    for (const name of registry.attributes) {
      const bucket = byAttribute.get(name)
      if (bucket === undefined) byAttribute.set(name, [registry])
      else bucket.push(registry)
    }
  }
  return { entries, byAttribute }
}

/** Strict weak ordering by document position. */
function byDocumentOrder(left: Element, right: Element) {
  if (left === right) return 0
  const pos = left.compareDocumentPosition(right)
  if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) return -1
  if ((pos & Node.DOCUMENT_POSITION_PRECEDING) !== 0) return 1
  return 0
}

const additionsByBatch = new WeakMap<MutationRecord[], BatchAdditions>()
const summarySources = new WeakMap<BatchAdditions, MutationRecord[]>()
const summaryRemoved = new WeakMap<BatchAdditions, RemovedNodes>()

/** All subscribers share one lazy summary of the original batch, even after record selection (D40). */
export function batchAdditions(records: MutationRecord[]): BatchAdditions {
  const origin = batchOriginBySelected.get(records)?.records ?? records
  const known = additionsByBatch.get(origin)
  if (known !== undefined) return known
  const shape = knownBatchShape(origin)
  const source = shape !== undefined ? shape.childList : origin
  const added: Element[] = []
  const placedParents: (Element | null)[] = []
  const addedAt = new Map<Element, number>()
  let removed = false
  for (let i = 0; i < source.length; i += 1) {
    const record = source[i]
    const addedNodes = record.addedNodes
    if (addedNodes.length > 0) {
      const parent = record.target instanceof Element ? record.target : null
      for (let j = 0; j < addedNodes.length; j += 1) {
        const node = addedNodes[j]
        if (node instanceof Element && !addedAt.has(node)) {
          addedAt.set(node, added.length)
          added.push(node)
          placedParents.push(parent)
        }
      }
    }
    if (!removed && record.removedNodes.length > 0) removed = true
  }
  let topAdded: Element[]
  if (added.length <= 1) {
    topAdded = added
  } else {
    topAdded = [added[0]]
    for (let at = 1; at < added.length; at += 1) {
      const node = added[at]
      let carried = false
      for (let parent = node.parentElement; parent !== null; parent = parent.parentElement) {
        const earlier = addedAt.get(parent)
        if (earlier !== undefined && earlier < at) {
          carried = true
          break
        }
      }
      if (!carried) topAdded.push(node)
    }
  }
  const summary: BatchAdditions = { added, topAdded, addedAt, placedParents, removed }
  additionsByBatch.set(origin, summary)
  if (removed) summarySources.set(summary, source)
  return summary
}

function removedNodesOf(summary: BatchAdditions): RemovedNodes {
  const cached = summaryRemoved.get(summary)
  if (cached !== undefined) return cached
  const all = new Set<Node>()
  const connected = new Set<Node>()
  const source = summarySources.get(summary)
  if (source !== undefined) {
    for (let i = 0; i < source.length; i += 1) {
      const removedNodes = source[i].removedNodes
      for (let j = 0; j < removedNodes.length; j += 1) {
        const node = removedNodes[j]
        if (!(node instanceof Element)) continue
        all.add(node)
        if (node.isConnected) connected.add(node)
      }
    }
  }
  const result: RemovedNodes = { all, connected }
  summaryRemoved.set(summary, result)
  return result
}

function prunePlanRemoved(summary: BatchAdditions, registries: readonly MatchTarget[], changed: Set<MatchTarget>) {
  if (!summary.removed) return
  const removed = removedNodesOf(summary)
  if (removed.all.size === 0) return
  for (let i = 0; i < registries.length; i += 1) {
    if (pruneRemoved(registries[i].items, removed)) changed.add(registries[i])
  }
}

/** Detached additions can inherit only their own insertion parent's selectors (D40). */
function detachedMatches(summary: BatchAdditions, plan: MatchPlan, changed: Set<MatchTarget>) {
  let previous: Element | null = null
  let targets: readonly MatchTarget[] = []
  return (node: Element) => {
    const index = summary.addedAt.get(node)
    const parent = index === undefined ? null : summary.placedParents[index]
    if (parent !== null) {
      if (parent !== previous) {
        previous = parent
        targets = parent.matches(plan.combinedSelector)
          ? plan.entries.filter(entry => parent.matches(entry.selector))
          : []
      }
      for (const target of targets) recordMatch(target, node, changed)
    }
    if (node.matches(plan.combinedSelector)) dispatchMatchedElement(plan, node, changed)
  }
}

function applyAttributes(records: MutationRecord[], plan: RegistryPlan, changed: Set<MatchTarget>) {
  let hasChildList = false
  for (const { type, target, attributeName } of records) {
    if (type === 'childList') hasChildList = true
    if (type !== 'attributes' || attributeName === null || !(target instanceof Element)) continue
    const targets = plan.byAttribute.get(attributeName)
    if (targets === undefined) continue
    const connected = target.isConnected
    for (const registry of targets) {
      if (connected && registry.predicate?.(target)) recordMatch(registry, target, changed)
      else if (registry.items.delete(target)) changed.add(registry)
    }
  }
  return hasChildList
}

/** Separate subscription positions preserve D40 delivery order and keep ordinary matches child-list only. */
function createRegistryGroup(watchAttributes: boolean) {
  const live = new Map<string, Registry>()
  let watcher: ReturnType<typeof subscribeDynamicMutations> | null = null
  let current: RegistryPlan | null = null

  function onBatch(records: MutationRecord[]) {
    const limit = batchOriginBySelected.get(records)!.registryLimit
    const active = current ??= planFor([...live.values()])
    // A delayed batch needs only the still-live prefix that existed at capture.
    const plan = (active.entries.at(-1)?.id ?? 0) <= limit
      ? active
      : planFor(active.entries.filter(registry => registry.id <= limit))
    if (plan.entries.length === 0) return
    const changed = new Set<MatchTarget>()
    if (!watchAttributes || applyAttributes(records, plan, changed)) {
      const summary = batchAdditions(records)
      // Prune before scanning so a node moved in the same batch survives.
      prunePlanRemoved(summary, plan.entries, changed)
      const matches = plan.matches ??= compileMatchPlan(plan.entries)
      scanPlanAdditions(summary, matches, changed, watchAttributes ? undefined : detachedMatches(summary, matches, changed))
    }
    if (changed.size === 0) return
    // Every listener must see the new ordering even when reading another registry.
    for (const registry of plan.entries) if (changed.has(registry)) registry.ordered = null
    for (const registry of plan.entries) {
      if (!changed.has(registry) || live.get(registry.selector) !== registry) continue
      for (const listener of [...registry.listeners]) {
        // A failed listener must not prevent later listeners from running (D12).
        try { listener() } catch (error) { reportError(error) }
      }
    }
  }

  function syncWatcher() {
    current = null
    if (live.size === 0) {
      watcher?.stop()
      watcher = null
      return
    }
    let attributeFilter: string[] | undefined
    if (watchAttributes) {
      current = planFor([...live.values()])
      attributeFilter = [...current.byAttribute.keys()].sort()
    }
    if (watcher === null) {
      watcher = subscribeDynamicMutations(document.body, { childList: true, subtree: true, attributeFilter }, onBatch)
    } else if (attributeFilter !== undefined) watcher.updateFilter(attributeFilter)
  }

  return function observe<T extends Element>(selector: string, onChange?: () => void): MatchList<T> {
    let registry = live.get(selector)
    if (registry === undefined) {
      const attributes = watchAttributes ? selectorFeatures(selector, 'marker').attrs : []
      if (watchAttributes && attributes.length === 0) {
        throw new Error(`observeMarker: "${selector}" names no attribute or class, so no arrival can be watched`)
      }
      const items = new Set(document.querySelectorAll(selector))
      if (watcher !== null) takePendingMutations()
      registry = {
        id: ++lastRegistryId, selector, items, attributes,
        predicate: watchAttributes ? compileSelectorPredicate(selector) : null,
        ordered: null, listeners: new Set(), readers: 0,
      }
      live.set(selector, registry)
      syncWatcher()
    }
    registry.readers += 1
    if (onChange !== undefined) registry.listeners.add(onChange)
    let released = false
    return {
      all() {
        if (released) return []
        return readMatches(registry, watchAttributes) as T[]
      },
      release() {
        if (released) return
        released = true
        if (onChange !== undefined) registry.listeners.delete(onChange)
        if (--registry.readers > 0) return
        live.delete(selector)
        syncWatcher()
      },
    }
  }
}

function readMatches(registry: Registry, watchAttributes: boolean) {
  if (watchAttributes) {
    for (const element of registry.items) if (!element.isConnected) registry.items.delete(element)
    return [...registry.items]
  }
  if (registry.ordered !== null && registry.ordered.every(item => item.isConnected)) return registry.ordered
  registry.ordered = [...registry.items].filter(item => item.isConnected).sort(byDocumentOrder)
  registry.items = new Set(registry.ordered)
  return registry.ordered
}

/** Shared child-list registry with stable, document-ordered results (D40). */
export const observeMatches = createRegistryGroup(false)

/** Follow attribute or class changes on standing nodes too. Marker results have no order guarantee (D40). */
export const observeMarker: <T extends Element>(selector: string, onChange?: () => void) => MarkerList<T> = createRegistryGroup(true)
