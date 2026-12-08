/**
 * Compiled selector dispatch and ancestor-walk pruning for live DOM registries (D40).
 * Keeps matching and pruning free of whole-document lookups and long-lived element collections.
 */

export interface MatchTarget { readonly selector: string; items: Set<Element> }
export interface RemovedNodes { readonly all: Set<Node>; readonly connected: Set<Node> }

type AttrMatcher =
  | { readonly mode: 'exists' }
  | { readonly mode: 'equals' | 'prefix' | 'token'; readonly value: string }
  | { readonly mode: 'matches' }

interface MatchPlanEntry { readonly target: MatchTarget; readonly selector: string; readonly matcher: AttrMatcher }

export interface MatchPlan {
  readonly combinedSelector: string
  readonly entries: readonly MatchTarget[]
  readonly byAttr: Map<string, MatchPlanEntry[]>
  readonly fallback: MatchPlanEntry[]
}

const STANDALONE_ATTR = /^\[\s*([a-z][a-z0-9_-]*)\s*(?:([~^]?=)\s*(?:"([^"\\]*)"|'([^'\\]*)'))?\s*\]$/
const CSS_WHITESPACE = /[ \t\n\r\f]/

function hasAncestor(start: Element | null, seen: { has(node: Element): boolean }): boolean {
  for (let cur = start; cur !== null; cur = cur.parentElement) if (seen.has(cur)) return true
  return false
}

export function pruneRemoved(items: Set<Element>, removed: RemovedNodes): boolean {
  if (items.size === 0 || removed.all.size === 0) return false
  const hasConnected = removed.connected.size > 0
  let changed = false
  for (const item of items) {
    const gone = item.isConnected ? hasConnected && hasAncestor(item, removed.connected) : hasAncestor(item, removed.all)
    if (!gone) continue
    items.delete(item)
    changed = true
  }
  return changed
}

function standaloneMatcher(selector: string): { attr: string; matcher: AttrMatcher } | null {
  const m = STANDALONE_ATTR.exec(selector.trim())
  if (m === null) return null
  const attr = m[1]
  const op = m[2]
  if (op === undefined) return { attr, matcher: { mode: 'exists' } }
  // HTML case-sensitive attributes where JS string comparison matches CSS operators exactly.
  if (!(attr.startsWith('data-') || attr.startsWith('aria-') || attr === 'role')) return { attr, matcher: { mode: 'matches' } }
  const value = m[3] ?? m[4] ?? ''
  if (op === '=') return { attr, matcher: { mode: 'equals', value } }
  if (op === '^=' && value.length > 0) return { attr, matcher: { mode: 'prefix', value } }
  if (op === '~=' && value.length > 0 && !CSS_WHITESPACE.test(value)) return { attr, matcher: { mode: 'token', value } }
  return { attr, matcher: { mode: 'matches' } }
}

function matchAttrValue(matcher: Exclude<AttrMatcher, { mode: 'matches' }>, attrValue: string): boolean {
  if (matcher.mode === 'exists') return true
  if (matcher.mode === 'equals') return attrValue === matcher.value
  if (matcher.mode === 'prefix') return attrValue.startsWith(matcher.value)
  return attrValue === matcher.value
    || (attrValue.length > matcher.value.length && attrValue.includes(matcher.value) && attrValue.split(/[ \t\n\r\f]+/).includes(matcher.value))
}

export function compileMatchPlan(targets: Iterable<MatchTarget>): MatchPlan {
  const entries = [...targets]
  const byAttr = new Map<string, MatchPlanEntry[]>()
  const fallback: MatchPlanEntry[] = []
  for (const target of entries) {
    const selector = target.selector
    const standalone = standaloneMatcher(selector)
    if (standalone === null) {
      fallback.push({ target, selector, matcher: { mode: 'matches' } })
      continue
    }
    const entry: MatchPlanEntry = { target, selector, matcher: standalone.matcher }
    const bucket = byAttr.get(standalone.attr)
    if (bucket === undefined) byAttr.set(standalone.attr, [entry])
    else bucket.push(entry)
  }
  return { combinedSelector: entries.map(t => t.selector).join(', '), entries, byAttr, fallback }
}

export function compileSelectorPredicate(selector: string): (el: Element) => boolean {
  const standalone = standaloneMatcher(selector)
  if (standalone === null || standalone.matcher.mode === 'matches') return el => el.matches(selector)
  const { attr, matcher } = standalone
  if (matcher.mode === 'exists') return el => el.hasAttribute(attr)
  return el => {
    const value = el.getAttribute(attr)
    return value !== null && matchAttrValue(matcher, value)
  }
}

function recordMatch(target: MatchTarget, el: Element, changed: Set<MatchTarget>) {
  if (target.items.has(el)) return
  target.items.add(el)
  changed.add(target)
}

export function dispatchMatchedElement(plan: MatchPlan, el: Element, changed: Set<MatchTarget>) {
  if (plan.entries.length === 1) return recordMatch(plan.entries[0], el, changed)
  // Use getAttributeNames() rather than el.attributes so Blink never lazily
  // materializes Attr/NamedNodeMap DOM nodes on ElementRareData.
  if (plan.byAttr.size > 0) {
    const names = el.getAttributeNames()
    for (let i = 0; i < names.length; i += 1) {
      const name = names[i]
      const bucket = plan.byAttr.get(name)
      if (bucket === undefined) continue
      let value: string | null = null
      for (let j = 0; j < bucket.length; j += 1) {
        const entry = bucket[j]
        if (entry.target.items.has(el)) continue
        const matched = entry.matcher.mode === 'exists'
          ? true
          : entry.matcher.mode === 'matches'
            ? el.matches(entry.selector)
            : matchAttrValue(entry.matcher, value ??= el.getAttribute(name) ?? '')
        if (matched) recordMatch(entry.target, el, changed)
      }
    }
  }
  for (let i = 0; i < plan.fallback.length; i += 1) {
    const entry = plan.fallback[i]
    if (!entry.target.items.has(el) && el.matches(entry.selector)) recordMatch(entry.target, el, changed)
  }
}

/** What every match registry derives from one batch: additions, non-carried roots, positions, and whether anything left. */
export interface BatchAdditions {
  added: Element[]
  topAdded: Element[]
  addedAt: Map<Element, number>
  /** Parallel to `added`: the `MutationRecord.target` each element was inserted under, or null. */
  placedParents: (Element | null)[]
  removed: boolean
}

/** Whole-parent grouping of `topAdded`: connected containers whose entire child list arrived together. */
export interface AddedGroups {
  readonly wholeParents: readonly Element[]
  readonly remaining: readonly Element[]
}

const EMPTY_ELEMENTS: readonly Element[] = []
const WHOLE_PARENT_THRESHOLD = 4
const summaryGroups = new WeakMap<BatchAdditions, AddedGroups>()

/** Group `topAdded` into connected whole-parent containers plus remaining nodes. */
export function addedGroupsOf(summary: BatchAdditions): AddedGroups {
  const cached = summaryGroups.get(summary)
  if (cached !== undefined) return cached
  const topAdded = summary.topAdded
  if (topAdded.length <= WHOLE_PARENT_THRESHOLD) {
    const plain: AddedGroups = { wholeParents: EMPTY_ELEMENTS, remaining: topAdded }
    summaryGroups.set(summary, plain)
    return plain
  }
  const counts = new Map<Node, number>()
  for (let i = 0; i < topAdded.length; i += 1) {
    const parent = topAdded[i].isConnected ? topAdded[i].parentElement : null
    if (parent !== null) counts.set(parent, (counts.get(parent) ?? 0) + 1)
  }
  const wholeParents: Element[] = []
  let wholeSet: Set<Node> | null = null
  for (const [parent, count] of counts) {
    const el = parent as Element
    if (count > 1 && el.isConnected && count === el.childElementCount && !hasAncestor(el, summary.addedAt)) {
      wholeParents.push(el)
      ;(wholeSet ??= new Set()).add(el)
    }
  }
  const result: AddedGroups = wholeSet === null
    ? { wholeParents: EMPTY_ELEMENTS, remaining: topAdded }
    : { wholeParents, remaining: topAdded.filter(node => !node.isConnected || !hasAncestor(node.parentElement, wholeSet)) }
  summaryGroups.set(summary, result)
  return result
}

function groupsForSelector(summary: BatchAdditions, selector: string): AddedGroups {
  return selector.includes(':scope') ? { wholeParents: EMPTY_ELEMENTS, remaining: summary.topAdded } : addedGroupsOf(summary)
}

function visitQueryMatches(root: Element, selector: string, visit: (el: Element) => void) {
  const found = root.querySelectorAll(selector)
  for (let i = 0; i < found.length; i += 1) visit(found[i])
}

function visitGroupedMatches(
  summary: BatchAdditions,
  selector: string,
  visit: (el: Element) => void,
  connectedOnly: boolean,
  onDisconnected?: (node: Element) => void,
) {
  if (summary.topAdded.length === 0) return
  const { wholeParents, remaining } = groupsForSelector(summary, selector)
  for (let i = 0; i < wholeParents.length; i += 1) {
    if (wholeParents[i].isConnected) visitQueryMatches(wholeParents[i], selector, visit)
  }
  for (let i = 0; i < remaining.length; i += 1) {
    const node = remaining[i]
    if (connectedOnly && !node.isConnected) {
      onDisconnected?.(node)
      continue
    }
    if (node.matches(selector)) visit(node)
    if (node.childElementCount > 0) visitQueryMatches(node, selector, visit)
  }
}

/** Visit every added element or descendant matching `selector`, scanning whole-parent containers in one query. */
export function forEachAddedMatch(summary: BatchAdditions, selector: string, visit: (el: Element) => void): void {
  visitGroupedMatches(summary, selector, visit, false)
}

/** Whether any added element or descendant matches `selector`, scanning whole-parent containers in one query. */
export function hasAddedMatch(summary: BatchAdditions, selector: string): boolean {
  if (summary.topAdded.length === 0) return false
  const { wholeParents, remaining } = groupsForSelector(summary, selector)
  for (let i = 0; i < wholeParents.length; i += 1) {
    if (wholeParents[i].isConnected && wholeParents[i].querySelector(selector) !== null) return true
  }
  for (let i = 0; i < remaining.length; i += 1) {
    const node = remaining[i]
    if (node.matches(selector) || (node.childElementCount > 0 && node.querySelector(selector) !== null)) return true
  }
  return false
}

export function scanPlanAdditions(
  summary: BatchAdditions,
  plan: MatchPlan,
  changed: Set<MatchTarget>,
  onDisconnected?: (node: Element) => void,
) {
  visitGroupedMatches(summary, plan.combinedSelector, el => dispatchMatchedElement(plan, el, changed), true, onDisconnected)
}
