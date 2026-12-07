/**
 * Compiled selector dispatch and ancestor-walk pruning for live DOM registries (D40).
 * Keeps matching and pruning free of whole-document lookups and long-lived element collections.
 */

export interface MatchTarget {
  readonly selector: string
  items: Set<Element>
}

export interface RemovedNodes {
  readonly all: Set<Node>
  readonly connected: Set<Node>
}

type AttrMatcher =
  | { readonly mode: 'exists' }
  | { readonly mode: 'equals'; readonly value: string }
  | { readonly mode: 'prefix'; readonly value: string }
  | { readonly mode: 'token'; readonly value: string }
  | { readonly mode: 'matches' }

interface MatchPlanEntry {
  readonly target: MatchTarget
  readonly selector: string
  readonly matcher: AttrMatcher
}

export interface MatchPlan {
  readonly combinedSelector: string
  readonly entries: readonly MatchTarget[]
  readonly byAttr: Map<string, MatchPlanEntry[]>
  readonly fallback: MatchPlanEntry[]
}

const STANDALONE_ATTR = /^\[\s*([a-z][a-z0-9_-]*)\s*(?:([~^]?=)\s*(?:"([^"\\]*)"|'([^'\\]*)'))?\s*\]$/
const CSS_WHITESPACE = /[ \t\n\r\f]/

function hasAncestorIn(node: Node, set: Set<Node>): boolean {
  for (let cur: Node | null = node; cur !== null; cur = cur.parentNode) {
    if (set.has(cur)) return true
  }
  return false
}

export function pruneRemoved(items: Set<Element>, removed: RemovedNodes): boolean {
  if (items.size === 0 || removed.all.size === 0) return false
  const hasConnected = removed.connected.size > 0
  let changed = false
  for (const item of items) {
    if (item.isConnected) {
      if (!hasConnected || !hasAncestorIn(item, removed.connected)) continue
    } else if (!hasAncestorIn(item, removed.all)) {
      continue
    }
    items.delete(item)
    changed = true
  }
  return changed
}

function walkUnquoted(input: string, start: number, visit: (ch: string, index: number) => boolean | void): boolean {
  let quote = ''
  for (let i = start; i < input.length; i += 1) {
    const ch = input[i]
    if (ch === '\\') {
      i += 1
      continue
    }
    if (quote !== '') {
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (visit(ch, i) === false) return false
  }
  return quote === ''
}

function findClosing(input: string, start: number, open: string, close: string): number {
  let depth = 0
  let found = -1
  walkUnquoted(input, start, (ch, i) => {
    if (ch === open) depth += 1
    else if (ch === close) {
      depth -= 1
      if (depth === 0) {
        found = i
        return false
      }
    }
  })
  return found
}

function scanTopLevel(input: string, onChar: (ch: string, index: number) => void): boolean {
  let paren = 0
  let bracket = 0
  const ok = walkUnquoted(input, 0, (ch, i) => {
    if (ch === '/' && input[i + 1] === '*') return false
    if (ch === '(') paren += 1
    else if (ch === ')') {
      paren -= 1
      if (paren < 0) return false
    } else if (ch === '[') bracket += 1
    else if (ch === ']') {
      bracket -= 1
      if (bracket < 0) return false
    } else if (paren === 0 && bracket === 0) {
      onChar(ch, i)
    }
  })
  return ok && paren === 0 && bracket === 0
}

export function splitTopLevelCommas(input: string): string[] | null {
  const parts: string[] = []
  let start = 0
  const ok = scanTopLevel(input, (ch, i) => {
    if (ch === ',') {
      parts.push(input.slice(start, i))
      start = i + 1
    }
  })
  if (!ok) return null
  parts.push(input.slice(start))
  return parts
}

export function subjectOfBranch(branch: string): string | null {
  const trimmed = branch.trim()
  if (trimmed === '') return null
  let subjectStart = 0
  const ok = scanTopLevel(trimmed, (ch, i) => {
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '>' || ch === '+' || ch === '~') {
      subjectStart = i + 1
    }
  })
  return ok ? trimmed.slice(subjectStart) : null
}

function attrSelectivity(name: string): number {
  if (name.startsWith('data-')) return 3
  if (name === 'role' || name.startsWith('aria-') || name === 'id') return 2
  if (name === 'class') return 0
  return 1
}

export function requiredAttrsForSubject(subject: string): string[] | null {
  if (subject === '') return null
  let bestAttr: string | null = null
  let bestScore = -1
  const consider = (attr: string) => {
    const score = attrSelectivity(attr)
    if (score > bestScore) {
      bestScore = score
      bestAttr = attr
    }
  }
  const isGroups: string[] = []
  let i = 0
  while (i < subject.length) {
    const ch = subject[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '[') {
      const end = findClosing(subject, i, '[', ']')
      if (end === -1) return null
      const inside = subject.slice(i + 1, end).trim()
      const match = /^([A-Za-z_][\w-]*)(?:\s*$|[\s~^$*=]|\|=)/.exec(inside)
      if (match !== null) consider(match[1])
      i = end + 1
      continue
    }
    if (ch === '.') {
      consider('class')
      i += 1
      continue
    }
    if (ch === '#') {
      consider('id')
      i += 1
      continue
    }
    if (ch === ':' && (subject.startsWith(':is(', i) || subject.startsWith(':where(', i))) {
      const open = subject.indexOf('(', i)
      const close = findClosing(subject, open, '(', ')')
      if (close === -1) return null
      isGroups.push(subject.slice(open + 1, close))
      i = close + 1
      continue
    }
    if (ch === '(') {
      const close = findClosing(subject, i, '(', ')')
      if (close === -1) return null
      i = close + 1
      continue
    }
    i += 1
  }
  if (bestAttr !== null) return [bestAttr]
  for (const group of isGroups) {
    const attrs = extractRequiredAttrs(group)
    if (attrs !== null) return attrs
  }
  return null
}

function extractRequiredAttrs(selector: string): string[] | null {
  const branches = splitTopLevelCommas(selector)
  if (branches === null || branches.length === 0) return null
  const required = new Set<string>()
  for (const branch of branches) {
    const subject = subjectOfBranch(branch)
    if (subject === null) return null
    const attrs = requiredAttrsForSubject(subject)
    if (attrs === null) return null
    for (const attr of attrs) required.add(attr)
  }
  return [...required]
}

/** HTML case-sensitive attributes where JS string comparison matches CSS attribute operators exactly. */
function isCaseSensitiveValueAttr(name: string): boolean {
  return name.startsWith('data-') || name.startsWith('aria-') || name === 'role'
}

function standaloneMatcher(selector: string): { attr: string; matcher: AttrMatcher } | null {
  const match = STANDALONE_ATTR.exec(selector.trim())
  if (match === null) return null
  const attr = match[1]
  const operator = match[2]
  if (operator === undefined) return { attr, matcher: { mode: 'exists' } }
  if (!isCaseSensitiveValueAttr(attr)) return { attr, matcher: { mode: 'matches' } }
  const value = match[3] ?? match[4] ?? ''
  if (operator === '=') return { attr, matcher: { mode: 'equals', value } }
  if (operator === '^=' && value.length > 0) return { attr, matcher: { mode: 'prefix', value } }
  if (operator === '~=' && value.length > 0 && !CSS_WHITESPACE.test(value)) {
    return { attr, matcher: { mode: 'token', value } }
  }
  return { attr, matcher: { mode: 'matches' } }
}

function indexEntry(byAttr: Map<string, MatchPlanEntry[]>, attr: string, entry: MatchPlanEntry) {
  const add = (key: string) => {
    let bucket = byAttr.get(key)
    if (bucket === undefined) {
      bucket = []
      byAttr.set(key, bucket)
    }
    bucket.push(entry)
  }
  add(attr)
  const lower = attr.toLowerCase()
  if (lower !== attr) add(lower)
}

export function compileMatchPlan(targets: Iterable<MatchTarget>): MatchPlan {
  const entries = [...targets]
  const combinedSelector = entries.map(target => target.selector).join(', ')
  const byAttr = new Map<string, MatchPlanEntry[]>()
  const fallback: MatchPlanEntry[] = []
  for (const target of entries) {
    const selector = target.selector
    const standalone = standaloneMatcher(selector)
    if (standalone !== null) {
      indexEntry(byAttr, standalone.attr, { target, selector, matcher: standalone.matcher })
      continue
    }
    const required = extractRequiredAttrs(selector)
    if (required === null) {
      fallback.push({ target, selector, matcher: { mode: 'matches' } })
      continue
    }
    const entry: MatchPlanEntry = { target, selector, matcher: { mode: 'matches' } }
    for (const attr of required) indexEntry(byAttr, attr, entry)
  }
  return { combinedSelector, entries, byAttr, fallback }
}

function hasWhitespaceToken(attrValue: string, token: string): boolean {
  if (attrValue === token) return true
  if (attrValue.length <= token.length || !attrValue.includes(token)) return false
  return attrValue.split(/[ \t\n\r\f]+/).includes(token)
}

function entryMatches(entry: MatchPlanEntry, el: Element, attrValue: string): boolean {
  switch (entry.matcher.mode) {
    case 'exists': return true
    case 'equals': return attrValue === entry.matcher.value
    case 'prefix': return attrValue.startsWith(entry.matcher.value)
    case 'token': return hasWhitespaceToken(attrValue, entry.matcher.value)
    case 'matches': return el.matches(entry.selector)
  }
}

export function compileSelectorPredicate(selector: string): (el: Element) => boolean {
  const standalone = standaloneMatcher(selector)
  if (standalone === null || standalone.matcher.mode === 'matches') return (el) => el.matches(selector)
  const { attr, matcher } = standalone
  switch (matcher.mode) {
    case 'exists': return (el) => el.hasAttribute(attr)
    case 'equals': return (el) => el.getAttribute(attr) === matcher.value
    case 'prefix': return (el) => {
      const value = el.getAttribute(attr)
      return value !== null && value.startsWith(matcher.value)
    }
    case 'token': return (el) => {
      const value = el.getAttribute(attr)
      return value !== null && hasWhitespaceToken(value, matcher.value)
    }
  }
}

export function dispatchMatchedElement(plan: MatchPlan, el: Element, changed: Set<MatchTarget>) {
  if (plan.entries.length === 1) {
    const target = plan.entries[0]
    if (!target.items.has(el)) {
      target.items.add(el)
      changed.add(target)
    }
    return
  }
  const attrs = el.attributes
  for (let i = 0; i < attrs.length; i += 1) {
    const attr = attrs[i]
    const bucket = plan.byAttr.get(attr.name)
    if (bucket === undefined) continue
    for (let j = 0; j < bucket.length; j += 1) {
      const entry = bucket[j]
      if (entry.target.items.has(el)) continue
      if (entryMatches(entry, el, attr.value)) {
        entry.target.items.add(el)
        changed.add(entry.target)
      }
    }
  }
  const fallback = plan.fallback
  for (let i = 0; i < fallback.length; i += 1) {
    const entry = fallback[i]
    if (entry.target.items.has(el)) continue
    if (el.matches(entry.selector)) {
      entry.target.items.add(el)
      changed.add(entry.target)
    }
  }
}

/**
 * What every match registry derives from one batch: the additions gathered
 * once, the non-carried roots, the position each holds, and whether anything left.
 */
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

const EMPTY_ELEMENTS: readonly Element[] = []
const WHOLE_PARENT_THRESHOLD = 4
const summaryGroups = new WeakMap<BatchAdditions, AddedGroups>()

function hasAncestorInMap(node: Element, map: Map<Element, number>): boolean {
  for (let cur: Element | null = node; cur !== null; cur = cur.parentElement) {
    if (map.has(cur)) return true
  }
  return false
}

function hasParentInSet(node: Element, set: Set<Node>): boolean {
  for (let cur: Element | null = node.parentElement; cur !== null; cur = cur.parentElement) {
    if (set.has(cur)) return true
  }
  return false
}

/** Group `topAdded` into connected whole-parent containers (whose entire child list arrived in this batch) plus remaining nodes. */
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
    const node = topAdded[i]
    if (!node.isConnected) continue
    const parent = node.parentElement
    if (parent !== null) counts.set(parent, (counts.get(parent) ?? 0) + 1)
  }
  const wholeParents: Element[] = []
  let wholeSet: Set<Node> | null = null
  for (const [parent, count] of counts) {
    const el = parent as Element
    if (count > 1 && el.isConnected && count === el.childElementCount && !hasAncestorInMap(el, summary.addedAt)) {
      wholeParents.push(el)
      wholeSet ??= new Set()
      wholeSet.add(el)
    }
  }
  let result: AddedGroups
  if (wholeSet === null) {
    result = { wholeParents: EMPTY_ELEMENTS, remaining: topAdded }
  } else {
    const remaining: Element[] = []
    for (let i = 0; i < topAdded.length; i += 1) {
      const node = topAdded[i]
      if (!node.isConnected) {
        remaining.push(node)
        continue
      }
      const parent = node.parentElement
      if (parent !== null && wholeSet.has(parent)) continue
      if (hasParentInSet(node, wholeSet)) continue
      remaining.push(node)
    }
    result = { wholeParents, remaining }
  }
  summaryGroups.set(summary, result)
  return result
}

function groupsForSelector(summary: BatchAdditions, selector: string): AddedGroups {
  return selector.includes(':scope')
    ? { wholeParents: EMPTY_ELEMENTS, remaining: summary.topAdded }
    : addedGroupsOf(summary)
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
    const parent = wholeParents[i]
    if (parent.isConnected) visitQueryMatches(parent, selector, visit)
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
    const parent = wholeParents[i]
    if (parent.isConnected && parent.querySelector(selector) !== null) return true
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
