import { knownBatchShape, normalizeAttributeFilter, selectBatchRecords } from './batch-select'
import type { MutationOptions, MutationSubscription } from './batch-select'
import { compileMatchPlan, compileSelectorPredicate, dispatchMatchedElement, pruneRemoved, scanPlanAdditions } from './match-plan'
import type { BatchAdditions, MatchPlan, MatchTarget, RemovedNodes } from './match-plan'

export { addedGroupsOf, forEachAddedMatch, hasAddedMatch } from './match-plan'
export type { AddedGroups, BatchAdditions } from './match-plan'
export { observeSize, observeSizeGroup } from './size-bus'
export type { SizeGroup } from './size-bus'

/**
 * Shared mutation/size observation (D40). Small mutation batches dispatch before paint;
 * large batches use 8ms deferred slices except `beforePaint` subscribers.
 * Recreated `afterHost` ResizeObservers preserve host-before-skin callback order (D74).
 */

/** Every mutation subscription, in the order they were made. */
const mutationSubscriptions: MutationSubscription[] = []
/** Set form keeps liveness checks out of per-record array scans. */
const mutationSubscriptionSet = new Set<MutationSubscription>()
let mutationObserver: MutationObserver | null = null

/** Weight records plus bounded direct-child counts; large mounts defer without a deep subtree scan. */
const SYNC_BATCH_WEIGHT = 100
/** How long one deferred slice may run before the rest waits for the next task. */
const DISPATCH_BUDGET_MS = 8

/** One batch waiting for its deferred turn; `cursor` is the subscription it stopped before. */
interface DeferredBatch {
  records: MutationRecord[]
  audience: MutationSubscription[]
  cursor: number
}

const deferredBatches: DeferredBatch[] = []
let dispatchTimer: ReturnType<typeof setTimeout> | null = null
const queuedBatches: { records: MutationRecord[], audience: MutationSubscription[] }[] = []
let queuedFlushScheduled = false
let flushingQueuedBatches = false
let routingRecords: MutationRecord[] | null = null

function snapshotRegistryAudiences(records: MutationRecord[]) {
  if (!matchAudienceByBatch.has(records)) matchAudienceByBatch.set(records, { version: matchVersion, list: [...matchRegistries.values()] })
  if (!markerAudienceByBatch.has(records)) markerAudienceByBatch.set(records, { version: markerVersion, list: [...markerRegistries.values()] })
}

function flushQueuedBatches() {
  if (flushingQueuedBatches) return
  queuedFlushScheduled = false
  flushingQueuedBatches = true
  try {
    while (queuedBatches.length > 0) {
      const next = queuedBatches.shift()!
      routeRecords(next.records, next.audience)
    }
  } finally {
    flushingQueuedBatches = false
  }
}

function queuePending(pending: MutationRecord[], joining?: MutationSubscription) {
  if (pending.length === 0) return
  snapshotRegistryAudiences(pending)
  const audience = joining === undefined ? mutationSubscriptions.slice() : mutationSubscriptions.filter(s => s !== joining)
  queuedBatches.push({ records: pending, audience })
  if (!queuedFlushScheduled) {
    queuedFlushScheduled = true
    queueMicrotask(flushQueuedBatches)
  }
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

function selectedRecords(subscription: MutationSubscription, records: MutationRecord[]): MutationRecord[] {
  const selected = selectBatchRecords(subscription, records)
  // Link selected slices back to their raw batch so `batchAdditions` computes
  // additions lazily at most once per batch, never on batches nobody scans.
  if (selected.length > 0) {
    if (selected !== records && !batchOriginBySelected.has(selected)) batchOriginBySelected.set(selected, records)
    const matchAudience = matchAudienceByBatch.get(records)
    if (matchAudience !== undefined && !matchAudienceByBatch.has(selected)) matchAudienceByBatch.set(selected, matchAudience)
    const markerAudience = markerAudienceByBatch.get(records)
    if (markerAudience !== undefined && !markerAudienceByBatch.has(selected)) markerAudienceByBatch.set(selected, markerAudience)
  }
  return selected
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
      if (!mutationSubscriptionSet.has(subscription)) continue
      const selected = selectedRecords(subscription, batch.records)
      // One subscriber's error must neither stop the others nor vanish (D12).
      if (selected.length > 0) {
        try { subscription.callback(selected) } catch (error) { reportError(error) }
      }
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

/** Hand one subscription the records it selects, isolating its failure from the rest (D12). */
function deliver(subscription: MutationSubscription, records: MutationRecord[]) {
  const selected = selectedRecords(subscription, records)
  if (selected.length === 0) return
  try { subscription.callback(selected) } catch (error) { reportError(error) }
}

function routeRecords(records: MutationRecord[], audience: MutationSubscription[] = mutationSubscriptions.slice()) {
  const previous = routingRecords
  routingRecords = records
  try {
    // Keep deferred batches ordered: once a large batch is queued, later batches also defer non-beforePaint callbacks.
    if (deferredBatches.length > 0 || batchWeight(records) > SYNC_BATCH_WEIGHT) {
      snapshotRegistryAudiences(records)
      const deferred: MutationSubscription[] = []
      for (const subscription of audience) {
        // A subscription an earlier callback in this batch removed hears nothing more.
        if (!mutationSubscriptionSet.has(subscription)) continue
        if (subscription.options.beforePaint === true) deliver(subscription, records)
        else deferred.push(subscription)
      }
      if (deferred.length > 0) {
        deferredBatches.push({ records, audience: deferred, cursor: 0 })
        scheduleDispatch()
      }
      return
    }
    for (const subscription of audience) {
      // A subscription an earlier callback in this batch removed hears nothing more.
      if (!mutationSubscriptionSet.has(subscription)) continue
      deliver(subscription, records)
    }
  } finally {
    routingRecords = previous
  }
}

/** Last attached options, used to avoid disconnecting an unchanged shared observer. */
let observedInits = new Map<Node, string>()

function mergedObserverOptions() {
  const merged = new Map<Node, MutationObserverInit>()
  for (const { target, options } of mutationSubscriptions) {
    const into = merged.get(target) ?? {}
    if (options.childList === true) into.childList = true
    if (options.characterData === true) into.characterData = true
    if (options.characterDataOldValue === true) into.characterDataOldValue = true
    if (options.subtree === true) into.subtree = true
    if (options.attributeOldValue === true) into.attributeOldValue = true
    if (options.attributes === true && options.attributeFilter === undefined) {
      into.attributes = true
      delete into.attributeFilter
      merged.set(target, into)
      continue
    }
    if (options.attributeFilter !== undefined && !(into.attributes === true && into.attributeFilter === undefined)) {
      const normalized = options.attributeFilter.flatMap(name => {
        const lower = name.toLowerCase()
        return lower === name ? [name] : [name, lower]
      })
      into.attributeFilter = [...new Set([...(into.attributeFilter ?? []), ...normalized])]
    }
    merged.set(target, into)
  }
  for (const init of merged.values()) if (init.attributeFilter === undefined) delete init.attributeFilter
  return merged
}

/** Attach the observer to every subscribed target with the union of their options. */
function refreshMutationObserver(joining?: MutationSubscription) {
  const pending = mutationObserver?.takeRecords() ?? []
  const merged = mergedObserverOptions()
  const unchanged = mutationObserver !== null && merged.size === observedInits.size &&
    [...merged].every(([target, init]) => observedInits.get(target) === JSON.stringify(init))
  if (!unchanged) mutationObserver?.disconnect()
  if (mutationSubscriptions.length === 0) {
    mutationObserver = null
    observedInits.clear()
    queuedBatches.length = 0
    // Nothing is left to hear the queued batches: drop them rather than scan a
    // page no feature is watching any more.
    deferredBatches.length = 0
    if (dispatchTimer !== null) {
      clearTimeout(dispatchTimer)
      dispatchTimer = null
    }
  } else {
    if (mutationObserver === null) mutationObserver = new MutationObserver(records => { flushQueuedBatches(); routeRecords(records) })
    if (!unchanged) {
      for (const [target, init] of merged) mutationObserver.observe(target, init)
      observedInits = new Map([...merged].map(([target, init]) => [target, JSON.stringify(init)]))
    }
    // Records the old attachment had gathered still belong to their subscribers,
    // and only to those: a subscription made after the change hears none of it.
    if (pending.length > 0) queuePending(pending, joining)
  }
}

function addSubscription(target: Node, options: MutationOptions, callback: (records: MutationRecord[]) => void, excludeFromPending = true) {
  const subscription: MutationSubscription = {
    target,
    options,
    callback,
    normalizedFilter: normalizeAttributeFilter(options.attributeFilter),
  }
  mutationSubscriptions.push(subscription)
  mutationSubscriptionSet.add(subscription)
  refreshMutationObserver(excludeFromPending ? subscription : undefined)
  return subscription
}

function removeSubscription(subscription: MutationSubscription) {
  const at = mutationSubscriptions.indexOf(subscription)
  if (at === -1) return
  mutationSubscriptions.splice(at, 1)
  mutationSubscriptionSet.delete(subscription)
  refreshMutationObserver()
}

export function subscribeMutations(target: Node, options: MutationOptions, callback: (records: MutationRecord[]) => void) {
  const subscription = addSubscription(target, options, callback)
  return () => removeSubscription(subscription)
}

export function subscribeDynamicMutations(target: Node, options: MutationOptions, callback: (records: MutationRecord[]) => void) {
  const subscription = addSubscription(target, options, callback)
  return {
    updateFilter(filter: string[]) {
      if (!mutationSubscriptionSet.has(subscription)) return
      subscription.options.attributeFilter = filter
      subscription.normalizedFilter = normalizeAttributeFilter(filter)
      refreshMutationObserver()
    },
    stop: () => removeSubscription(subscription),
  }
}

export function takePendingMutations(): MutationRecord[] | null {
  if (mutationObserver === null) return null
  const pending = mutationObserver.takeRecords()
  if (pending.length === 0) return null
  queuePending(pending)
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

interface MatchRegistry extends MatchTarget {
  readonly selector: string
  items: Set<Element>
  /** The document-ordered array handed out, or null while the set has changed since the last read. */
  ordered: Element[] | null
  /** Readers told of a change in the batch's own callback, before the browser computes style. */
  listeners: Set<() => void>
  readers: number
}

const matchRegistries = new Map<string, MatchRegistry>()
let matchWatcherStop: (() => void) | null = null
let matchPlan: MatchPlan | null = null
let matchVersion = 0
const matchAudienceByBatch = new WeakMap<MutationRecord[], { version: number, list: MatchRegistry[] }>()

/** Strict weak ordering by document position. */
function byDocumentOrder(left: Element, right: Element) {
  if (left === right) return 0
  const pos = left.compareDocumentPosition(right)
  if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) return -1
  if ((pos & Node.DOCUMENT_POSITION_PRECEDING) !== 0) return 1
  return 0
}

const batchOriginBySelected = new WeakMap<MutationRecord[], MutationRecord[]>()
const additionsByBatch = new WeakMap<MutationRecord[], BatchAdditions>()
const summarySources = new WeakMap<BatchAdditions, MutationRecord[]>()
const summaryRemoved = new WeakMap<BatchAdditions, RemovedNodes>()

/** Gather the batch's element additions once; a carrier the batch also added is left to its carrier's walk. */
function additionsOf(records: MutationRecord[]): BatchAdditions {
  const origin = batchOriginBySelected.get(records) ?? records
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

/**
 * The elements one batch added, its position and whether anything left (D40).
 * Every subscriber of the batch reads the same object: the additions are walked
 * once for the registries, and a feature asking here does not walk the records
 * again. Read it in the callback the records arrived in — the set describes that
 * batch alone.
 */
export function batchAdditions(records: MutationRecord[]): BatchAdditions {
  return additionsOf(records)
}

function prunePlanRemoved(summary: BatchAdditions, registries: readonly MatchTarget[], changed: Set<MatchTarget>) {
  if (!summary.removed) return
  const removed = removedNodesOf(summary)
  if (removed.all.size === 0) return
  for (let i = 0; i < registries.length; i += 1) {
    if (pruneRemoved(registries[i].items, removed)) changed.add(registries[i])
  }
}

function notifyListeners<T extends MatchTarget & { listeners: Set<() => void> }>(
  registries: readonly T[],
  liveMap: Map<string, T>,
  changed: Set<MatchTarget>,
) {
  for (let i = 0; i < registries.length; i += 1) {
    const registry = registries[i]
    if (!changed.has(registry) || liveMap.get(registry.selector) !== registry) continue
    for (const listener of [...registry.listeners]) {
      try {
        listener()
      } catch (error) {
        reportError(error)
      }
    }
  }
}

/**
 * One body watcher serves every match registry with a combined selector scan
 * and shared ancestor-walk pruning (D40). Removals run before additions so a
 * node moved within the same batch stays registered.
 */
function onMatchBatch(records: MutationRecord[]) {
  const snapshot = matchAudienceByBatch.get(records)
  let plan: MatchPlan
  if (snapshot !== undefined && snapshot.version !== matchVersion) {
    const live = snapshot.list.filter(registry => matchRegistries.get(registry.selector) === registry)
    if (live.length === 0) return
    plan = compileMatchPlan(live)
  } else {
    if (matchRegistries.size === 0) return
    plan = matchPlan ??= compileMatchPlan(matchRegistries.values())
  }
  const registries = plan.entries as readonly MatchRegistry[]
  const summary = additionsOf(records)
  const changed = new Set<MatchTarget>()
  prunePlanRemoved(summary, registries, changed)
  let lastParent: Element | null = null
  let lastParentTargets: MatchRegistry[] | null = null
  const combined = plan.combinedSelector
  scanPlanAdditions(summary, plan, changed, node => {
    // Associate each detached addition with its own MutationRecord.target only.
    const at = summary.addedAt.get(node)
    const placedIn = at !== undefined ? summary.placedParents[at] : null
    if (placedIn !== null) {
      if (placedIn !== lastParent) {
        lastParent = placedIn
        lastParentTargets = []
        if (placedIn.matches(combined)) {
          for (let j = 0; j < registries.length; j += 1) {
            if (placedIn.matches(registries[j].selector)) lastParentTargets.push(registries[j])
          }
        }
      }
      for (let j = 0; j < lastParentTargets!.length; j += 1) {
        const registry = lastParentTargets![j]
        if (!registry.items.has(node)) {
          registry.items.add(node)
          changed.add(registry)
        }
      }
    }
    if (node.matches(combined)) dispatchMatchedElement(plan, node, changed)
  })
  if (changed.size === 0) return
  for (let i = 0; i < registries.length; i += 1) {
    const registry = registries[i]
    if (changed.has(registry)) registry.ordered = null
  }
  notifyListeners(registries, matchRegistries, changed)
}

function registryFor(selector: string): MatchRegistry {
  const kept = matchRegistries.get(selector)
  if (kept !== undefined) {
    kept.readers += 1
    return kept
  }
  const initial = document.querySelectorAll(selector)
  if (routingRecords !== null) snapshotRegistryAudiences(routingRecords)
  if (matchWatcherStop !== null && mutationObserver !== null) queuePending(mutationObserver.takeRecords())
  const registry: MatchRegistry = {
    selector,
    items: new Set(initial),
    ordered: null,
    listeners: new Set(),
    readers: 1,
  }
  matchRegistries.set(selector, registry)
  matchVersion += 1
  matchPlan = null
  if (matchWatcherStop === null) {
    matchWatcherStop = subscribeMutations(document.body, { childList: true, subtree: true }, onMatchBatch)
  }
  return registry
}

/**
 * Read one selector's matches through a shared registry (D40). The list is
 * resolved once and kept current by the bus's child list records, so a pass
 * reads it without walking the document.
 *
 * @param onChange - told of every batch that changed the set, in that batch's
 *        own callback: the task the host changed the page in still reads the
 *        page as it was, and the next frame reads it with the change.
 */
export function observeMatches<T extends Element>(selector: string, onChange?: () => void): MatchList<T> {
  const registry = registryFor(selector)
  if (onChange !== undefined) registry.listeners.add(onChange)
  let released = false
  return {
    all() {
      if (released) return []
      if (registry.ordered !== null && registry.ordered.every(item => item.isConnected)) return registry.ordered as T[]
      // An element that left the document is no match, whether or not this
      // reader's own task has been handed the removal record yet.
      registry.ordered = [...registry.items].filter(item => item.isConnected).sort(byDocumentOrder)
      registry.items = new Set(registry.ordered)
      return registry.ordered as T[]
    },
    release() {
      if (released) return
      released = true
      if (onChange !== undefined) registry.listeners.delete(onChange)
      registry.readers -= 1
      if (registry.readers > 0) return
      matchRegistries.delete(selector)
      matchVersion += 1
      matchPlan = null
      if (matchRegistries.size === 0 && matchWatcherStop !== null) {
        const stop = matchWatcherStop
        matchWatcherStop = null
        stop()
      }
    },
  }
}

/**
 * The attribute names a selector's matching turns on, so the marker's
 * subscription watches those and nothing else. A marker with neither an
 * attribute nor a class has no arrival to hear and is refused here.
 */
function markerAttributes(selector: string): string[] {
  const names = new Set<string>()
  // Strip quoted attribute values so brackets or dots inside literals never masquerade as selectors.
  const stripped = selector.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""')
  for (const match of stripped.matchAll(/\[\s*([\w-]+)/g)) names.add(match[1])
  if (/\.[A-Za-z_-]/.test(stripped)) names.add('class')
  if (names.size === 0) throw new Error(`observeMarker: "${selector}" names no attribute or class, so no arrival can be watched`)
  return [...names]
}

/** The elements a marker sits on, kept current as the marker arrives and leaves (D40). */
interface MarkerList<T extends Element> {
  all(): readonly T[]
  release(): void
}

interface MarkerRegistry extends MatchTarget {
  readonly selector: string
  readonly attributes: readonly string[]
  readonly predicate: (el: Element) => boolean
  items: Set<Element>
  listeners: Set<() => void>
  readers: number
}

const markerRegistries = new Map<string, MarkerRegistry>()
let markerByAttr = new Map<string, MarkerRegistry[]>()
let markerSubscription: MutationSubscription | null = null
let markerPlan: MatchPlan | null = null
let markerVersion = 0
const markerAudienceByBatch = new WeakMap<MutationRecord[], { version: number, list: MarkerRegistry[] }>()

function indexMarkerAttrs(registries: Iterable<MarkerRegistry>): Map<string, MarkerRegistry[]> {
  const byAttr = new Map<string, MarkerRegistry[]>()
  const add = (key: string, registry: MarkerRegistry) => {
    let bucket = byAttr.get(key)
    if (bucket === undefined) {
      bucket = []
      byAttr.set(key, bucket)
    }
    bucket.push(registry)
  }
  for (const registry of registries) {
    for (let i = 0; i < registry.attributes.length; i += 1) {
      const attr = registry.attributes[i]
      add(attr, registry)
      const lower = attr.toLowerCase()
      if (lower !== attr) add(lower, registry)
    }
  }
  return byAttr
}

function activeMarkerFilter(): string[] {
  const names = new Set<string>()
  for (const registry of markerRegistries.values()) {
    for (let i = 0; i < registry.attributes.length; i += 1) names.add(registry.attributes[i])
  }
  return [...names].sort()
}

function syncMarkerWatcher(joining = false) {
  if (markerRegistries.size === 0) {
    if (markerSubscription === null) return
    const subscription = markerSubscription
    markerSubscription = null
    removeSubscription(subscription)
    return
  }
  const attributeFilter = activeMarkerFilter()
  if (markerSubscription === null) {
    markerSubscription = addSubscription(document.body, { childList: true, subtree: true, attributes: true, attributeFilter }, onMarkerBatch, joining)
    return
  }
  markerSubscription.options.attributeFilter = attributeFilter
  markerSubscription.normalizedFilter = normalizeAttributeFilter(attributeFilter)
  refreshMutationObserver()
}

/** One shared body watcher serves every marker registry with O(1) attribute routing and combined childList scans (D40). */
function onMarkerBatch(records: MutationRecord[]) {
  const snapshot = markerAudienceByBatch.get(records)
  let plan: MatchPlan
  let byAttr: Map<string, MarkerRegistry[]>
  if (snapshot !== undefined && snapshot.version !== markerVersion) {
    const live = snapshot.list.filter(registry => markerRegistries.get(registry.selector) === registry)
    if (live.length === 0) return
    plan = compileMatchPlan(live)
    byAttr = indexMarkerAttrs(live)
  } else {
    if (markerRegistries.size === 0) return
    plan = markerPlan ??= compileMatchPlan(markerRegistries.values())
    byAttr = markerByAttr
  }
  const registries = plan.entries as readonly MarkerRegistry[]
  const changed = new Set<MatchTarget>()
  let hasChildList = false
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]
    if (record.type === 'childList') {
      hasChildList = true
      continue
    }
    if (record.type !== 'attributes') continue
    const target = record.target
    const attrName = record.attributeName
    if (!(target instanceof Element) || attrName === null) continue
    const targets = byAttr.get(attrName)
    if (targets === undefined) continue
    const connected = target.isConnected
    for (let j = 0; j < targets.length; j += 1) {
      const registry = targets[j]
      if (connected && registry.predicate(target)) {
        if (!registry.items.has(target)) {
          registry.items.add(target)
          changed.add(registry)
        }
      } else if (registry.items.delete(target)) {
        changed.add(registry)
      }
    }
  }
  if (hasChildList) {
    const summary = additionsOf(records)
    prunePlanRemoved(summary, registries, changed)
    scanPlanAdditions(summary, plan, changed)
  }
  if (changed.size === 0) return
  notifyListeners(registries, markerRegistries, changed)
}

function markerRegistryFor(selector: string): MarkerRegistry {
  const kept = markerRegistries.get(selector)
  if (kept !== undefined) {
    kept.readers += 1
    return kept
  }
  const attributes = markerAttributes(selector)
  const initial = document.querySelectorAll(selector)
  if (routingRecords !== null) snapshotRegistryAudiences(routingRecords)
  if (markerSubscription !== null && mutationObserver !== null) queuePending(mutationObserver.takeRecords())
  const registry: MarkerRegistry = {
    selector,
    attributes,
    predicate: compileSelectorPredicate(selector),
    items: new Set(initial),
    listeners: new Set(),
    readers: 1,
  }
  markerRegistries.set(selector, registry)
  markerVersion += 1
  markerByAttr = indexMarkerAttrs(markerRegistries.values())
  markerPlan = null
  syncMarkerWatcher(true)
  return registry
}

/**
 * Read the elements carrying one marker — an attribute or a class the host adds
 * to nodes already standing (D40). The shared match registry follows child
 * lists alone, so a marker that arrives by attribute is missed there; this
 * shared registry watches the union of active marker attributes and answers
 * with the elements carrying it, sorted by nothing the caller may depend on.
 */
export function observeMarker<T extends Element>(selector: string, onChange?: () => void): MarkerList<T> {
  const registry = markerRegistryFor(selector)
  if (onChange !== undefined) registry.listeners.add(onChange)
  let released = false
  return {
    all() {
      if (released) return []
      for (const element of registry.items) if (!element.isConnected) registry.items.delete(element)
      return [...registry.items] as T[]
    },
    release() {
      if (released) return
      released = true
      if (onChange !== undefined) registry.listeners.delete(onChange)
      registry.readers -= 1
      if (registry.readers > 0) return
      markerRegistries.delete(selector)
      markerVersion += 1
      markerByAttr = indexMarkerAttrs(markerRegistries.values())
      markerPlan = null
      syncMarkerWatcher()
    },
  }
}
