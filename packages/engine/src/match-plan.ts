/**
 * Compiled selector dispatch and ancestor-walk pruning for live DOM registries (D40).
 * Keeps matching and pruning free of whole-document lookups and long-lived element collections.
 */

export interface MatchTarget { readonly selector: string; items: Set<Element> }
export interface RemovedNodes { readonly all: Set<Node>; readonly connected: Set<Node> }

type AttrGuard =
  | { readonly mode: 'exists' }
  | { readonly mode: 'equals' | 'prefix' | 'token'; readonly value: string }
  | { readonly mode: 'class'; readonly value: string }

interface MatchPlanEntry {
  readonly target: MatchTarget
  readonly selector: string
  readonly guard: AttrGuard | null
  readonly tag: string | null
  readonly exact: boolean
}

export interface MatchPlan {
  readonly combinedSelector: string
  readonly entries: readonly MatchTarget[]
  readonly byAttr: Map<string, MatchPlanEntry[]>
  readonly byTag: Map<string, MatchPlanEntry[]>
  readonly fallback: MatchPlanEntry[]
}

const STANDALONE_ATTR = /^\[\s*([a-z][a-z0-9_-]*)\s*(?:([~^]?=)\s*(?:"([^"\\]*)"|'([^'\\]*)'))?\s*\]$/
const OUTER_GROUP = /^:(?:is|where)\(((?:[^()"'\\]|"[^"\\]*"|'[^'\\]*')+)\)$/
const SPACE = /[ \t\n\r\f]+/y
const TAG_OR_STAR = /([a-z][a-z0-9-]*|\*)(?![a-zA-Z0-9_-]|\|)/y
const SIMPLE_UNIT = /\[\s*([a-z][a-z0-9_-]*)\s*(?:([~^$*|]?=)\s*(?:"([^"\\]*)"|'([^'\\]*)'|([^\s\]"'\\]+))(?:\s+([iIsS]))?)?\s*\]|\.([a-zA-Z_-][a-zA-Z0-9_-]*)|#([a-zA-Z_-][a-zA-Z0-9_-]*)|:[a-z-]+(?:\((?:[^()"'\\]|"[^"\\]*"|'[^'\\]*')*\))?/y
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

function attrGuardFor(attr: string, op: string | undefined, value: string, flag?: string): { guard: AttrGuard; exact: boolean } {
  if (op === undefined) return { guard: { mode: 'exists' }, exact: true }
  // HTML case-sensitive attributes where JS string comparison matches CSS operators exactly.
  if (flag === undefined && (attr.startsWith('data-') || attr.startsWith('aria-') || attr === 'role')) {
    if (op === '=') return { guard: { mode: 'equals', value }, exact: true }
    if (op === '^=' && value.length > 0) return { guard: { mode: 'prefix', value }, exact: true }
    if (op === '~=' && value.length > 0 && !CSS_WHITESPACE.test(value)) return { guard: { mode: 'token', value }, exact: true }
  }
  return { guard: { mode: 'exists' }, exact: false }
}

function standaloneMatcher(selector: string): { attr: string; guard: AttrGuard; exact: boolean } | null {
  const m = STANDALONE_ATTR.exec(selector.trim())
  if (m === null) return null
  const attr = m[1]
  const { guard, exact } = attrGuardFor(attr, m[2], m[3] ?? m[4] ?? '')
  return { attr, guard, exact }
}

type SubjectKey =
  | { readonly kind: 'attr'; readonly attr: string; readonly guard: AttrGuard; readonly tag: string | null }
  | { readonly kind: 'tag'; readonly tag: string }

/** Extract necessary rightmost-compound guards per top-level branch; every indexed hit still confirms via `el.matches`. */
function subjectKeysOf(selector: string): SubjectKey[] | null {
  const trimmed = selector.trim()
  if (trimmed.length === 0 || trimmed.includes('\\')) return null
  const group = OUTER_GROUP.exec(trimmed)
  const text = group !== null ? group[1] : trimmed
  const keys: SubjectKey[] = []
  let pos = 0
  const skipSpace = () => {
    SPACE.lastIndex = pos
    if (SPACE.exec(text) !== null) pos = SPACE.lastIndex
  }
  while (pos < text.length) {
    skipSpace()
    if (pos >= text.length) return null
    let lastKey: SubjectKey | null = null
    while (true) {
      let tag: string | null = null
      let bestAttr: { attr: string; guard: AttrGuard; score: number } | null = null
      let consumed = false
      TAG_OR_STAR.lastIndex = pos
      const tagMatch = TAG_OR_STAR.exec(text)
      if (tagMatch !== null) {
        consumed = true
        pos = TAG_OR_STAR.lastIndex
        if (tagMatch[1] !== '*') tag = tagMatch[1]
      }
      while (pos < text.length) {
        SIMPLE_UNIT.lastIndex = pos
        const unit = SIMPLE_UNIT.exec(text)
        if (unit === null) break
        consumed = true
        pos = SIMPLE_UNIT.lastIndex
        if (unit[1] !== undefined) {
          const attr = unit[1]
          const { guard } = attrGuardFor(attr, unit[2], unit[3] ?? unit[4] ?? unit[5] ?? '', unit[6])
          const score = attr === 'class' ? 1 : guard.mode === 'exists' ? 2 : 3
          if (bestAttr === null || score > bestAttr.score) bestAttr = { attr, guard, score }
        } else if (unit[7] !== undefined) {
          if (bestAttr === null || 1 > bestAttr.score) bestAttr = { attr: 'class', guard: { mode: 'class', value: unit[7] }, score: 1 }
        } else if (unit[8] !== undefined) {
          if (bestAttr === null || 2 > bestAttr.score) bestAttr = { attr: 'id', guard: { mode: 'exists' }, score: 2 }
        }
      }
      if (!consumed) return null
      lastKey = bestAttr !== null
        ? { kind: 'attr', attr: bestAttr.attr, guard: bestAttr.guard, tag }
        : tag !== null ? { kind: 'tag', tag } : null
      const beforeSpace = pos
      skipSpace()
      if (pos >= text.length) break
      const ch = text[pos]
      if (ch === ',') {
        pos += 1
        skipSpace()
        if (pos >= text.length) return null
        break
      }
      if (ch === '>' || ch === '+' || ch === '~') {
        pos += 1
        skipSpace()
        continue
      }
      if (pos > beforeSpace) continue
      return null
    }
    if (lastKey === null) return null
    keys.push(lastKey)
  }
  return keys.length > 0 ? keys : null
}

function matchAttrValue(guard: Extract<AttrGuard, { mode: 'equals' | 'prefix' | 'token' }>, attrValue: string): boolean {
  if (guard.mode === 'equals') return attrValue === guard.value
  if (guard.mode === 'prefix') return attrValue.startsWith(guard.value)
  return attrValue === guard.value
    || (attrValue.length > guard.value.length && attrValue.includes(guard.value) && attrValue.split(/[ \t\n\r\f]+/).includes(guard.value))
}

function pushBucket(map: Map<string, MatchPlanEntry[]>, key: string, entry: MatchPlanEntry) {
  const bucket = map.get(key)
  if (bucket === undefined) map.set(key, [entry])
  else bucket.push(entry)
}

export function compileMatchPlan(targets: Iterable<MatchTarget>): MatchPlan {
  const entries = [...targets]
  const byAttr = new Map<string, MatchPlanEntry[]>()
  const byTag = new Map<string, MatchPlanEntry[]>()
  const fallback: MatchPlanEntry[] = []
  for (const target of entries) {
    const selector = target.selector
    const standalone = standaloneMatcher(selector)
    if (standalone !== null) {
      pushBucket(byAttr, standalone.attr, { target, selector, guard: standalone.guard, tag: null, exact: standalone.exact })
      continue
    }
    const keys = subjectKeysOf(selector)
    if (keys === null) {
      fallback.push({ target, selector, guard: null, tag: null, exact: false })
      continue
    }
    const seen = new Set<string>()
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]
      if (key.kind === 'attr') {
        const sig = `a:${key.attr}:${key.guard.mode}:${'value' in key.guard ? key.guard.value : ''}:${key.tag ?? ''}`
        if (seen.has(sig)) continue
        seen.add(sig)
        pushBucket(byAttr, key.attr, { target, selector, guard: key.guard, tag: key.tag, exact: false })
      } else {
        const sig = `t:${key.tag}`
        if (seen.has(sig)) continue
        seen.add(sig)
        pushBucket(byTag, key.tag, { target, selector, guard: null, tag: key.tag, exact: false })
      }
    }
  }
  return { combinedSelector: entries.map(t => t.selector).join(', '), entries, byAttr, byTag, fallback }
}

const HTML_NS = 'http://www.w3.org/1999/xhtml'

export function compileSelectorPredicate(selector: string): (el: Element) => boolean {
  const standalone = standaloneMatcher(selector)
  if (standalone === null || !standalone.exact) return el => el.matches(selector)
  const { attr, guard } = standalone
  if (guard.mode === 'exists') return el => el.namespaceURI === HTML_NS ? el.hasAttribute(attr) : el.matches(selector)
  if (guard.mode === 'class') return el => el.matches(selector)
  return el => {
    if (el.namespaceURI !== HTML_NS) return el.matches(selector)
    const value = el.getAttribute(attr)
    return value !== null && matchAttrValue(guard, value)
  }
}

function recordMatch(target: MatchTarget, el: Element, changed: Set<MatchTarget>) {
  if (target.items.has(el)) return
  target.items.add(el)
  changed.add(target)
}

export function dispatchMatchedElement(plan: MatchPlan, el: Element, changed: Set<MatchTarget>) {
  if (plan.entries.length === 1) return recordMatch(plan.entries[0], el, changed)
  const tagName = el.localName.toLowerCase()
  const isHtml = el.namespaceURI === HTML_NS
  // Use getAttributeNames() rather than el.attributes so Blink never lazily
  // materializes Attr/NamedNodeMap DOM nodes on ElementRareData.
  if (plan.byAttr.size > 0) {
    const names = el.getAttributeNames()
    for (let i = 0; i < names.length; i += 1) {
      const rawName = names[i]
      const bucket = plan.byAttr.get(rawName.toLowerCase())
      if (bucket === undefined) continue
      let value: string | null = null
      for (let j = 0; j < bucket.length; j += 1) {
        const entry = bucket[j]
        if (entry.target.items.has(el)) continue
        if (entry.tag !== null && tagName !== entry.tag) continue
        const guard = entry.guard
        if (guard !== null) {
          if (guard.mode === 'class') {
            if (el.ownerDocument.compatMode !== 'BackCompat' && !el.classList.contains(guard.value)) continue
          } else if (guard.mode !== 'exists') {
            if (!matchAttrValue(guard, value ??= el.getAttribute(rawName) ?? '')) continue
          }
        }
        if ((entry.exact && isHtml) || el.matches(entry.selector)) recordMatch(entry.target, el, changed)
      }
    }
  }
  if (plan.byTag.size > 0) {
    const bucket = plan.byTag.get(tagName)
    if (bucket !== undefined) {
      for (let i = 0; i < bucket.length; i += 1) {
        const entry = bucket[i]
        if (!entry.target.items.has(el) && el.matches(entry.selector)) recordMatch(entry.target, el, changed)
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
  placedIn: Element | null
  removed: boolean
}

/** Whole-parent grouping of `topAdded`: connected containers whose entire child list arrived together. */
export interface AddedGroups {
  readonly wholeParents: readonly Element[]
  readonly remaining: readonly Element[]
}

interface WholeParentGroup {
  readonly parent: Element
  readonly count: number
  readonly nodes: Element[]
}

interface CachedGroups {
  readonly whole: readonly WholeParentGroup[]
  readonly remaining: readonly Element[]
  readonly groups: AddedGroups
}

const EMPTY_ELEMENTS: readonly Element[] = []
const EMPTY_WHOLE: readonly WholeParentGroup[] = []
const WHOLE_PARENT_THRESHOLD = 4
const summaryGroups = new WeakMap<BatchAdditions, CachedGroups>()

function isWholeValid(group: WholeParentGroup): boolean {
  return group.parent.isConnected && group.parent.childElementCount === group.count
}

function internalGroupsOf(summary: BatchAdditions): CachedGroups {
  const cached = summaryGroups.get(summary)
  if (cached !== undefined) return cached
  const topAdded = summary.topAdded
  if (topAdded.length <= WHOLE_PARENT_THRESHOLD) {
    const plain: CachedGroups = { whole: EMPTY_WHOLE, remaining: topAdded, groups: { wholeParents: EMPTY_ELEMENTS, remaining: topAdded } }
    summaryGroups.set(summary, plain)
    return plain
  }
  const counts = new Map<Node, number>()
  for (let i = 0; i < topAdded.length; i += 1) {
    const parent = topAdded[i].isConnected ? topAdded[i].parentElement : null
    if (parent !== null) counts.set(parent, (counts.get(parent) ?? 0) + 1)
  }
  const whole: WholeParentGroup[] = []
  let wholeByParent: Map<Node, WholeParentGroup> | null = null
  for (const [parent, count] of counts) {
    const el = parent as Element
    if (count > 1 && el.isConnected && count === el.childElementCount && !hasAncestor(el, summary.addedAt)) {
      const group: WholeParentGroup = { parent: el, count, nodes: [] }
      whole.push(group)
      ;(wholeByParent ??= new Map<Node, WholeParentGroup>()).set(el, group)
    }
  }
  if (wholeByParent === null) {
    const plain: CachedGroups = { whole: EMPTY_WHOLE, remaining: topAdded, groups: { wholeParents: EMPTY_ELEMENTS, remaining: topAdded } }
    summaryGroups.set(summary, plain)
    return plain
  }
  const remaining: Element[] = []
  for (let i = 0; i < topAdded.length; i += 1) {
    const node = topAdded[i]
    let owner: WholeParentGroup | undefined
    if (node.isConnected) {
      for (let cur = node.parentElement; cur !== null; cur = cur.parentElement) {
        owner = wholeByParent.get(cur)
        if (owner !== undefined) break
      }
    }
    if (owner !== undefined) owner.nodes.push(node)
    else remaining.push(node)
  }
  const result: CachedGroups = { whole, remaining, groups: { wholeParents: whole.map(group => group.parent), remaining } }
  summaryGroups.set(summary, result)
  return result
}

/** Group `topAdded` into connected whole-parent containers plus remaining nodes. */
export function addedGroupsOf(summary: BatchAdditions): AddedGroups {
  const cached = internalGroupsOf(summary)
  if (cached.whole.length === 0 || cached.whole.every(isWholeValid)) return cached.groups
  const wholeParents: Element[] = []
  const remaining = cached.remaining.slice()
  for (let i = 0; i < cached.whole.length; i += 1) {
    const group = cached.whole[i]
    if (isWholeValid(group)) wholeParents.push(group.parent)
    else remaining.push(...group.nodes)
  }
  return { wholeParents, remaining }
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
