import { holdRelations, partRegions } from './parts-table'
import type { HoldRelation, PartsTableVocabulary } from './parts-table'
import { localClassName } from './dom'
import { batchAdditions, subscribeMutations } from './bus'
import { conversationColumn } from './chat-dom'
import { requiredAttrsForSubject, splitTopLevelCommas, subjectOfBranch } from './match-plan'
import { announceClasses, meetClass } from './part-classes'

/**
 * The marking pass behind the skin's part vocabulary (D3) and the holds a
 * stylesheet reads as structure (D9).
 *
 * The tables in packages/engine/src/parts-table.ts say which host class names
 * the skin reads and what it calls each one; this module walks the page once,
 * reads each host class name's local part exactly, and writes the skin's own
 * names for it onto the element under `vocabulary.part`. The browser half's
 * own queries and the relations below match that attribute whole, so a match
 * cannot take a neighbour that merely holds the same fragment and a host rename
 * leaves a reader quiet instead of wrong. No shipped rule reads the attribute:
 * a sheet reaches the same elements through their class names
 * (packages/engine/src/part-classes.ts, D101), so writing a mark moves no style.
 *
 * A region scopes a local name that means different things in different places
 * — the composer's `_row` is not the tool call's, the sidebar's `_title` is not
 * the conversation's — and keeps the walk off the rest of the page. A region is
 * entered where its anchor matches, so the walk carries the regions in force
 * down and asks each element once.
 *
 * Relations naming an element from what its subtree contains are answered here
 * during the same walk and written onto `vocabulary.holds`: one attribute read
 * in the stylesheet, updated only where a held node arrived, left, or changed.
 */

interface RegionLookup {
  within: string
  parts: Map<string, string>
  rootParts: Map<string, string> | null
  /** The subtree the region does not read inside, or null for a region that reads everywhere it stands. */
  skip: string | null
}

/** What the skin handed over at install: its own attributes and the anchors its menus stand in (D73). */
export interface PartsVocabulary extends PartsTableVocabulary {
  /** The attribute a holder carries: the hold words it answers for. */
  holds: string
}

let adopted: PartsVocabulary | null = null

/**
 * The last generation whose marking pass installed: a teardown that finds a
 * newer one here leaves the marks standing, because they are the newer one's.
 */
let lastPartsGeneration = 0

/**
 * The vocabulary, or a refusal: the marking pass writes the skin's own
 * attributes, so a pass running before the hand-over is a wiring mistake.
 */
function vocabulary(): PartsVocabulary {
  if (adopted === null) throw new Error('dsh-claude-style engine: parts were marked before the skin handed its vocabulary over')
  return adopted
}

function buildLookups(vocabulary: PartsTableVocabulary): RegionLookup[] {
  return partRegions(vocabulary).map((region) => ({
    within: region.within,
    parts: new Map(Object.entries(region.parts)),
    rootParts: region.rootParts === undefined ? null : new Map(Object.entries(region.rootParts)),
    skip: region.skip ?? null,
  }))
}

/** Every region's anchor as one selector, so a subtree the walk enters is tested once. */
let ANCHOR_SELECTOR = ''

/** The regions the current generation installed, in the order the walk enters them. */
let LOOKUPS: RegionLookup[] = []

/** Every region's skipped subtree as one selector, so a walk tests an element once. */
let SKIP_SELECTOR = ''

/**
 * Everything the walk decides on an element beyond its class names — an anchor,
 * a skipped subtree's root, the held side of a host-attribute relation — as one
 * selector. Non-slot elements test `NOTABLE_NON_SLOT_SELECTOR`, omitting the
 * universal-subject slot-child hold clauses (`> *`, `> :not(...)`).
 */
let NOTABLE_SELECTOR = ''
let NOTABLE_NON_SLOT_SELECTOR = ''

/** The local name of each class token met, so a token is taken apart once however many elements carry it. */
const LOCAL_NAMES = new Map<string, string | null>()
/** The tokens kept before the record starts over: a page shows a few thousand names, and one that mints them without end must not grow this without end. */
const LOCAL_NAMES_LIMIT = 8192

function localOf(token: string): string | null {
  const known = LOCAL_NAMES.get(token)
  if (known !== undefined) return known
  if (LOCAL_NAMES.size >= LOCAL_NAMES_LIMIT) LOCAL_NAMES.clear()
  const local = localClassName(token)
  LOCAL_NAMES.set(token, local)
  return local
}

/**
 * Per-batch tracking of whether every `part` or `holds` write stayed inside
 * `[data-chat-flow]` (D40). Active only during a mutation callback; `batchFlow`
 * is cleared in `finally` so no node is retained past the batch.
 */
let trackingBatch = false
let batchFlow: HTMLElement | null | undefined = undefined
let batchContentOnly = true

function recordMarkChange(element: Element) {
  if (!trackingBatch || !batchContentOnly) return
  if (batchFlow === undefined) batchFlow = conversationColumn()
  if (batchFlow === null || !batchFlow.contains(element)) batchContentOnly = false
}

/**
 * The parts one element's class list carries, as one attribute value, or null
 * when it plays none. Every hashed name read on the way is reported, whatever
 * region is in force here: the sheet is finished with the names the page shows,
 * and puts each region's condition on them itself (D101).
 */
function partsOf(element: Element, lookups: readonly RegionLookup[], rootParts: Map<string, string> | null) {
  if (typeof element.className === 'string' && element.className === '') return null
  if (lookups.length === 0 && rootParts === null) return null
  const tokens = element.classList
  if (tokens.length === 0) return null
  let parts: Set<string> | null = null
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at]
    const local = localOf(token)
    if (local === null) continue
    meetClass(local, token)
    for (const lookup of lookups) {
      const part = lookup.parts.get(local)
      if (part === undefined) continue
      parts ??= new Set()
      parts.add(part)
    }
    const rootPart = rootParts?.get(local)
    if (rootPart !== undefined) {
      parts ??= new Set()
      parts.add(rootPart)
    }
  }
  return parts === null ? null : [...parts].join(' ')
}

/** What `writeParts` answers, as two bits: the element's mark changed, and the element carries a mark now. */
const MARK_CHANGED = 1
const MARK_STANDS = 2

/** Write one element's parts, or take the attribute off when it plays none. @returns MARK_CHANGED and MARK_STANDS, each set or not. */
function writeParts(element: Element, lookups: readonly RegionLookup[], rootParts: Map<string, string> | null): number {
  const parts = partsOf(element, lookups, rootParts)
  const attribute = vocabulary().part
  if (parts === null) {
    if (!element.hasAttribute(attribute)) return 0
    element.removeAttribute(attribute)
    recordMarkChange(element)
    return MARK_CHANGED
  }
  if (element.getAttribute(attribute) === parts) return MARK_STANDS
  element.setAttribute(attribute, parts)
  recordMarkChange(element)
  return MARK_CHANGED | MARK_STANDS
}

/** One relation, with the held nodes the walk has found and the holders marked for each. */
interface HoldState {
  index: number
  spec: HoldRelation
  held: Map<Element, Element[]>
}

let HOLD_STATES: HoldState[] = []
let HOLD_BY_PART = new Map<string, HoldState[]>()
let HOLD_BY_ATTR = new Map<string, HoldState[]>()
let HOLD_CLASS_ENTRIES: [string, HoldState[]][] = []
let SLOT_CHILD_HOLD_STATES: HoldState[] = []
let FALLBACK_HOLD_STATES: HoldState[] = []

let HOLD_ATTRIBUTES = new Set<string>()

const STANDALONE_PART_TOKEN = /^\[\s*([A-Za-z_][\w-]*)\s*~=\s*"([^"\\]+)"\s*\]$/
const STANDALONE_CLASS = /^\.([A-Za-z_][\w-]*)$/
const SLOT_CHILD_BRANCH = /^\[\s*data-slot\b[^\]]*\]\s*>\s*(?:\[\s*data-slot-item\s*\]\s*>\s*)?[^>+~\s]+$/

function pushBucket(map: Map<string, HoldState[]>, key: string, state: HoldState) {
  let bucket = map.get(key)
  if (bucket === undefined) {
    bucket = []
    map.set(key, bucket)
  }
  if (!bucket.includes(state)) bucket.push(state)
}

function buildHoldIndexes(partAttr: string) {
  HOLD_BY_PART = new Map()
  HOLD_BY_ATTR = new Map()
  const byClass = new Map<string, HoldState[]>()
  SLOT_CHILD_HOLD_STATES = []
  FALLBACK_HOLD_STATES = []
  const notableHeld: string[] = []
  const nonSlotHeld: string[] = []
  for (let i = 0; i < HOLD_STATES.length; i += 1) {
    const state = HOLD_STATES[i]
    const branches = splitTopLevelCommas(state.spec.held)
    if (branches === null || branches.length === 0) {
      FALLBACK_HOLD_STATES.push(state)
      notableHeld.push(state.spec.held)
      nonSlotHeld.push(state.spec.held)
      continue
    }
    let allPartOnly = true
    let allSlotChild = true
    for (let b = 0; b < branches.length; b += 1) {
      const branch = branches[b].trim()
      const partMatch = STANDALONE_PART_TOKEN.exec(branch)
      if (partMatch !== null && partMatch[1] === partAttr) {
        pushBucket(HOLD_BY_PART, partMatch[2], state)
        allSlotChild = false
        continue
      }
      allPartOnly = false
      const classMatch = STANDALONE_CLASS.exec(branch)
      if (classMatch !== null) {
        pushBucket(byClass, classMatch[1], state)
        allSlotChild = false
        continue
      }
      const subject = subjectOfBranch(branch)
      const attrs = subject === null ? null : requiredAttrsForSubject(subject)
      if (attrs !== null && attrs.every(attr => attr !== 'class')) {
        for (let a = 0; a < attrs.length; a += 1) {
          pushBucket(HOLD_BY_ATTR, attrs[a], state)
          const lower = attrs[a].toLowerCase()
          if (lower !== attrs[a]) pushBucket(HOLD_BY_ATTR, lower, state)
        }
        allSlotChild = false
        continue
      }
      if (SLOT_CHILD_BRANCH.test(branch)) {
        if (!SLOT_CHILD_HOLD_STATES.includes(state)) SLOT_CHILD_HOLD_STATES.push(state)
        continue
      }
      allSlotChild = false
      if (!FALLBACK_HOLD_STATES.includes(state)) FALLBACK_HOLD_STATES.push(state)
    }
    if (!allPartOnly) {
      notableHeld.push(state.spec.held)
      if (!allSlotChild) nonSlotHeld.push(state.spec.held)
    }
  }
  HOLD_CLASS_ENTRIES = [...byClass.entries()]
  return {
    notableHeld: notableHeld.join(', '),
    nonSlotHeld: nonSlotHeld.join(', '),
  }
}

/** How many held nodes keep each relation's mark on an element. */
const HOLD_COUNTS = new Map<Element, Map<string, number>>()

/**
 * How many relations hold each node as their held side: the one lookup that
 * says whether a node the walk visits, or the host took out, has a mark to move.
 * It counts the relations' own `held` entries and lives as long as they do — the
 * node's own lifetime: an entry leaves when the host takes the node's subtree out
 * (dropHolds) or the node stops being a held side, and the table is emptied with
 * the marks at teardown.
 */
const HELD_IN = new Map<Element, number>()

function countHeld(node: Element, by: 1 | -1) {
  const next = (HELD_IN.get(node) ?? 0) + by
  if (next > 0) HELD_IN.set(node, next)
  else HELD_IN.delete(node)
}

/** Write one element's mark from its counts, or take the attribute off when nothing holds. */
function writeHolds(element: Element): boolean {
  const counts = HOLD_COUNTS.get(element)
  const value = counts === undefined || counts.size === 0 ? '' : [...counts.keys()].sort().join(' ')
  const attribute = vocabulary().holds
  if (value === '') {
    if (!element.hasAttribute(attribute)) return false
    element.removeAttribute(attribute)
    recordMarkChange(element)
    return true
  }
  if (element.getAttribute(attribute) === value) return false
  element.setAttribute(attribute, value)
  recordMarkChange(element)
  return true
}

function addMark(element: Element, name: string): boolean {
  let counts = HOLD_COUNTS.get(element)
  if (counts === undefined) {
    counts = new Map()
    HOLD_COUNTS.set(element, counts)
  }
  const next = (counts.get(name) ?? 0) + 1
  counts.set(name, next)
  return next === 1 && writeHolds(element)
}

function removeMark(element: Element, name: string): boolean {
  const counts = HOLD_COUNTS.get(element)
  if (counts === undefined) return false
  const next = (counts.get(name) ?? 0) - 1
  if (next > 0) {
    counts.set(name, next)
    return false
  }
  counts.delete(name)
  if (counts.size === 0) HOLD_COUNTS.delete(element)
  return writeHolds(element)
}

/**
 * The holders of one held node: the ancestors the relation's mark belongs on.
 *
 * A relation with a scope marks only nodes strictly inside it, so the answer is
 * empty for a node that stands outside the scope — the held side of a scoped
 * relation is a node the page may show anywhere, while the rule reads one box.
 */
function holdersOf(spec: HoldRelation, node: Element): Element[] {
  const parent = node.parentElement
  if (parent === null) return []
  if (spec.scope !== undefined && node.closest(spec.scope) === null) return []
  if (spec.direct === true) {
    if (spec.scope !== undefined && parent.matches(spec.scope)) return []
    return parent.matches(spec.holder) ? [parent] : []
  }
  const holders: Element[] = []
  for (let ancestor: Element | null = parent; ancestor !== null; ancestor = ancestor.parentElement) {
    if (spec.scope !== undefined && ancestor.matches(spec.scope)) break
    if (ancestor.matches(spec.holder)) holders.push(ancestor)
  }
  return holders
}

function sameHolders(before: readonly Element[], after: readonly Element[]) {
  return before.length === after.length && before.every((element, at) => element === after[at])
}

function remark(state: HoldState, node: Element, next: Element[]): boolean {
  const before = state.held.get(node)
  if (before === undefined ? next.length === 0 : sameHolders(before, next)) return false
  if (next.length === 0) state.held.delete(node)
  else state.held.set(node, next)
  if (before === undefined && next.length > 0) countHeld(node, 1)
  if (before !== undefined && next.length === 0) countHeld(node, -1)
  // Add before removing so holders kept across the transition never churn their attribute.
  let mutated = false
  for (const holder of next) if (addMark(holder, state.spec.name)) mutated = true
  if (before !== undefined) {
    for (const holder of before) if (removeMark(holder, state.spec.name)) mutated = true
  }
  return mutated
}

function applyHolds(node: Element, slotParent?: boolean): boolean {
  const wasHeld = HELD_IN.size > 0 && HELD_IN.has(node)
  let changed = false
  let seenMask = 0
  let seenExtra: Set<HoldState> | null = null
  const run = (state: HoldState) => {
    if (state.index < 30) {
      const bit = 1 << state.index
      if ((seenMask & bit) !== 0) return
      seenMask |= bit
    } else {
      seenExtra ??= new Set()
      if (seenExtra.has(state)) return
      seenExtra.add(state)
    }
    const was = state.held.has(node)
    const held = node.matches(state.spec.held)
    if (!was && !held) return
    if (remark(state, node, held ? holdersOf(state.spec, node) : [])) changed = true
  }
  const runBucket = (bucket: readonly HoldState[] | undefined) => {
    if (bucket === undefined) return
    for (let i = 0; i < bucket.length; i += 1) run(bucket[i])
  }
  const partAttr = vocabulary().part
  const attrs = node.attributes
  for (let i = 0; i < attrs.length; i += 1) {
    const attr = attrs[i]
    const name = attr.name
    if (name === partAttr) {
      const value = attr.value
      if (value.indexOf(' ') === -1) {
        runBucket(HOLD_BY_PART.get(value))
      } else {
        const tokens = value.split(/\s+/)
        for (let t = 0; t < tokens.length; t += 1) runBucket(HOLD_BY_PART.get(tokens[t]))
      }
      runBucket(HOLD_BY_ATTR.get(name))
      continue
    }
    if (name === 'class') {
      const value = attr.value
      for (let c = 0; c < HOLD_CLASS_ENTRIES.length; c += 1) {
        const [cls, states] = HOLD_CLASS_ENTRIES[c]
        if (value.includes(cls) && node.classList.contains(cls)) runBucket(states)
      }
      continue
    }
    runBucket(HOLD_BY_ATTR.get(name))
  }
  if (SLOT_CHILD_HOLD_STATES.length > 0 && (slotParent ?? (node.parentElement !== null && isSlotParent(node.parentElement)))) {
    runBucket(SLOT_CHILD_HOLD_STATES)
  }
  if (FALLBACK_HOLD_STATES.length > 0) runBucket(FALLBACK_HOLD_STATES)
  if (wasHeld) {
    for (let i = 0; i < HOLD_STATES.length; i += 1) {
      const state = HOLD_STATES[i]
      if (state.held.has(node)) run(state)
    }
  }
  return changed
}

/**
 * Drop a node's marks and those of everything under it, for a subtree the host
 * took out. A page that holds nothing has nothing to drop, and a node no
 * relation holds is passed with one lookup.
 */
function dropHolds(node: Element): boolean {
  if (HELD_IN.size === 0) return false
  let changed = false
  if (HELD_IN.has(node)) {
    for (const state of HOLD_STATES) {
      const holders = state.held.get(node)
      if (holders === undefined) continue
      state.held.delete(node)
      countHeld(node, -1)
      for (const holder of holders) if (removeMark(holder, state.spec.name)) changed = true
    }
  }
  for (let child = node.firstElementChild; child !== null; child = child.nextElementSibling) {
    if (dropHolds(child)) changed = true
  }
  return changed
}

/**
 * Re-answer the relations of the held nodes inside one element. A holder's own
 * mark or a scope anchor can arrive after the node it holds: the host adds
 * `data-phase` to a box its transcript already stands in, and the box is the
 * holder the rule reads. The subtree answers for itself, so a small box's
 * attribute change never walks the held set of the whole page.
 */
function remarkInside(element: Element): boolean {
  let changed = false
  for (const state of HOLD_STATES) {
    if (state.spec.held === '') continue
    for (const node of element.querySelectorAll(state.spec.held)) {
      if (remark(state, node, holdersOf(state.spec, node))) changed = true
    }
  }
  return changed
}

/**
 * Take up the held nodes under an element that has just become a holder. A node
 * the pass walked before the holder existed was never taken up — the relation
 * had no mark to give it — so its side is read here, once, on the attribute
 * that turned the element into a holder. Only the relations watching that
 * attribute are asked, so a walk of the page is never the price of one.
 */
function adoptHeldInside(element: Element, attribute: string): boolean {
  let changed = false
  for (const state of HOLD_STATES) {
    if (!state.spec.attributes.includes(attribute)) continue
    if (!element.matches(state.spec.holder)) continue
    for (const node of element.querySelectorAll(state.spec.held)) if (applyHolds(node)) changed = true
  }
  return changed
}

function isSlotParent(element: Element): boolean {
  return element.hasAttribute('data-slot') || element.hasAttribute('data-slot-item')
}

interface ParentContext {
  lookups: readonly RegionLookup[]
  roots: Map<string, string> | null
  slotParent: boolean
}

const EMPTY_CONTEXT: ParentContext = { lookups: [], roots: null, slotParent: false }

function parentContextOf(parent: Element | null, cache?: Map<Node, ParentContext>): ParentContext {
  if (parent === null) return EMPTY_CONTEXT
  const cached = cache?.get(parent)
  if (cached !== undefined) return cached
  const lookups: RegionLookup[] = []
  let roots: Map<string, string> | null = null
  for (const lookup of LOOKUPS) {
    const anchor: Element | null = parent.closest(lookup.within)
    if (anchor === null) continue
    if (lookup.skip === null || parent.closest(lookup.skip) === null) lookups.push(lookup)
    if (lookup.rootParts !== null && anchor === parent) roots = lookup.rootParts
  }
  const context: ParentContext = { lookups, roots, slotParent: isSlotParent(parent) }
  cache?.set(parent, context)
  return context
}

/**
 * The regions one element's children are read in: the ones whose skipped subtree
 * starts here are dropped, because nothing under it is the region's own.
 */
function lookupsBelow(element: Element, lookups: readonly RegionLookup[]): readonly RegionLookup[] {
  if (SKIP_SELECTOR === '' || !element.matches(SKIP_SELECTOR)) return lookups
  return lookups.filter((lookup) => lookup.skip === null || !element.matches(lookup.skip))
}

/**
 * Walk one subtree, carrying the regions in force down from its parent.
 *
 * A region's `rootParts` are read on the anchor's own element children — where
 * the host puts the subtree's box — and nowhere deeper: a local name as common
 * as `root` belongs to rows and tooltips further in. A region's `skip` drops
 * the region for everything inside that node; the node itself keeps its own
 * parts, because what the region names is its box, not what the host mounts in
 * it.
 *
 * Parts are written pre-order and holds are answered post-order, so every
 * descendant sees its ancestors' updated part marks before its own `applyHolds`
 * runs without a second subtree scan.
 */
function walk(element: Element, inherited: readonly RegionLookup[], roots: Map<string, string> | null, slotParent: boolean): boolean {
  if (element.attributes.length === 0 && !slotParent && element.tagName !== 'BODY') {
    let changed = false
    for (let child = element.firstElementChild; child !== null; child = child.nextElementSibling) {
      if (walk(child, inherited, null, false)) changed = true
    }
    if (HELD_IN.size > 0 && HELD_IN.has(element) && applyHolds(element, false)) changed = true
    return changed
  }
  let lookups = inherited
  let childRoots: Map<string, string> | null = null
  // The one test nearly every element fails: it is no anchor, starts no skipped
  // subtree and is no relation's held side, so the three questions below are not asked of it.
  const notable = element.matches(slotParent ? NOTABLE_SELECTOR : NOTABLE_NON_SLOT_SELECTOR)
  if (notable && element.matches(ANCHOR_SELECTOR)) {
    for (const lookup of LOOKUPS) {
      if (!element.matches(lookup.within)) continue
      if (!lookups.includes(lookup)) lookups = [...lookups, lookup]
      if (lookup.rootParts !== null) childRoots = lookup.rootParts
    }
  }
  const wrote = writeParts(element, lookups, roots)
  let changed = (wrote & MARK_CHANGED) !== 0
  let child = element.firstElementChild
  if (child !== null) {
    const below = notable ? lookupsBelow(element, lookups) : lookups
    const childSlotParent = element.attributes.length > 0 && isSlotParent(element)
    // By sibling, not through `children`: that list is built anew for every element asked.
    for (; child !== null; child = child.nextElementSibling) {
      if (walk(child, below, childRoots, childSlotParent)) changed = true
    }
  }
  // A held side is named by a host attribute, which the test above read, or by
  // the part mark just written; a node a relation held before may have stopped
  // being one. Any other element has no relation to answer.
  if ((notable || (wrote & MARK_STANDS) !== 0 || (HELD_IN.size > 0 && HELD_IN.has(element))) && applyHolds(element, slotParent)) changed = true
  return changed
}

/**
 * Write the parts of one subtree now, inside the task that built it (D40). A
 * feature that mounts its own list and measures it before handing the task back
 * asks here: the marking pass reads the batch in the observer's callback, which
 * is a task later than the one that wrote the nodes.
 */
export function markPartsWithin(root: Element) {
  const { lookups, roots, slotParent } = parentContextOf(root.parentElement)
  walk(root, lookups, roots, slotParent)
  announceClasses()
}

/** Take every part and hold mark off, for the teardown; only the installed pass's own teardown calls it. */
function clearParts(root: ParentNode = document) {
  for (const element of root.querySelectorAll(`[${vocabulary().part}], [${vocabulary().holds}]`)) {
    element.removeAttribute(vocabulary().part)
    element.removeAttribute(vocabulary().holds)
  }
  for (const state of HOLD_STATES) state.held.clear()
  HELD_IN.clear()
  HOLD_COUNTS.clear()
}

/**
 * Install the marking pass: one walk of the page, then one walk of each subtree
 * the host mounts and a rewrite of each element whose class list or region stamp
 * changed. A part is written only where it differs, and the attribute the pass
 * writes is not one it watches, so it never feeds itself (D9).
 *
 * A part a feature reads can move that feature's own measurement — which rows a
 * menu card holds, what height it draws — so a batch that wrote anything asks
 * for one more pass, through `onMarked`. The next pass writes nothing (every
 * mark already holds) and the walk settles.
 *
 * A teardown that runs after a newer generation has installed leaves the marks
 * standing: they are the newer generation's, and clearing them would hand it a
 * page without the parts its sheet reads (D74, as mountStylesheet guards its
 * own sheet).
 *
 * @param next - the skin's own attribute vocabulary and menu anchors (D73).
 * @param onMarked - called once per batch that changed a mark.
 */
export function installParts(next: PartsVocabulary, onMarked?: (options?: { contentOnly?: boolean }) => void) {
  const generation = ++lastPartsGeneration
  adopted = next
  LOOKUPS = buildLookups(next)
  ANCHOR_SELECTOR = partRegions(next).map((region) => region.within).join(', ')
  SKIP_SELECTOR = partRegions(next).flatMap((region) => region.skip === undefined ? [] : [region.skip]).join(', ')
  HOLD_STATES = holdRelations(next).map((spec, index) => ({ index, spec, held: new Map() }))
  HELD_IN.clear()
  HOLD_COUNTS.clear()
  const { notableHeld, nonSlotHeld } = buildHoldIndexes(next.part)
  NOTABLE_SELECTOR = [ANCHOR_SELECTOR, SKIP_SELECTOR, notableHeld].filter((selector) => selector !== '').join(', ')
  NOTABLE_NON_SLOT_SELECTOR = [ANCHOR_SELECTOR, SKIP_SELECTOR, nonSlotHeld].filter((selector) => selector !== '').join(', ')
  HOLD_ATTRIBUTES = new Set(holdRelations(next).flatMap((relation) => relation.attributes))
  const settle = (options?: { contentOnly?: boolean }) => { if (onMarked !== undefined) onMarked(options) }
  const marked = walk(document.body, [], null, false)
  // Before the marks' own readers hear: a sheet finished with the names this
  // walk met is on the page when a feature measures what it styles (D101).
  announceClasses()
  if (marked) settle()
  const stop = subscribeMutations(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    // A class rewrite moves an element's parts, and a menu stamp turns the card
    // under it into a region. Nothing else a class or a stamp means here. The
    // relations' own attributes are watched too: the node they belong to can
    // take one after it was mounted, and the mark answers what the subtree
    // holds from there on.
    attributeFilter: ['class', next.regions.account, next.regions.hero, next.regions.more, ...HOLD_ATTRIBUTES],
    skipQuiet: true,
    // The class names this pass reports are what the sheet is finished with,
    // and the hold marks it writes are what the sheet draws the frame with: the
    // prose's face and line height, the table's widths. A session switch mounts
    // its transcript in one large batch, and a pass that waited for the task
    // after the paint drew that frame in the host's own type and then moved it.
    // The pass a batch asks for afterwards (`onMarked`) is the
    // features' schedule, and that one still waits for its frame.
    beforePaint: true,
  }, (records) => {
    let changed = false
    const parentContexts = new Map<Node, ParentContext>()
    trackingBatch = onMarked !== undefined
    batchFlow = undefined
    batchContentOnly = true
    try {
      for (const record of records) {
        if (record.type === 'attributes') {
          if (record.target instanceof Element && record.target.isConnected) {
            const { lookups, roots, slotParent } = parentContextOf(record.target.parentElement, parentContexts)
            // A stamp — or a class rewrite — can turn the element into a region's
            // anchor, which is how a menu card portalled to `<body>` becomes one;
            // the rows under it are read inside that region, so the whole subtree
            // is walked. A plain class rewrite only moves the element's own parts.
            if (record.target.matches(ANCHOR_SELECTOR)) {
              if (walk(record.target, lookups, roots, slotParent)) changed = true
            } else {
              if ((writeParts(record.target, lookups, roots) & MARK_CHANGED) !== 0) {
                changed = true
                remarkInside(record.target)
              }
              if (applyHolds(record.target, slotParent)) changed = true
            }
            // A holder's own attribute — the host's phase mark, the skin's row
            // mark — can arrive under a held node that is already standing.
            if (record.attributeName !== null && HOLD_ATTRIBUTES.has(record.attributeName)) {
              if (adoptHeldInside(record.target, record.attributeName)) changed = true
              if (remarkInside(record.target)) changed = true
            }
          }
          continue
        }
        for (const node of record.removedNodes) {
          if (node instanceof Element && dropHolds(node)) changed = true
        }
      }
      // The additions are gathered once for the batch (D40): walk only top-level
      // roots so carried children are not walked twice.
      for (const node of batchAdditions(records).topAdded) {
        if (!node.isConnected) continue
        const { lookups, roots, slotParent } = parentContextOf(node.parentElement, parentContexts)
        if (walk(node, lookups, roots, slotParent)) changed = true
      }
    } finally {
      trackingBatch = false
      batchFlow = undefined
    }
    const contentOnly = batchContentOnly
    announceClasses()
    if (changed) settle(contentOnly ? { contentOnly: true } : undefined)
  })
  return () => {
    stop()
    // A newer generation installed after this one: its marks are the ones
    // standing, and clearing them here would strip the page it just marked.
    if (lastPartsGeneration === generation) clearParts()
  }
}
