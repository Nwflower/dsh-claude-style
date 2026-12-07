import { partRegions } from './parts-table'
import type { PartsTableVocabulary } from './parts-table'

/**
 * The part vocabulary resolved to the host's own class names (D101).
 *
 * A stylesheet names a host element by the skin's part name, and the host
 * names it by a hashed class a build cannot know. The marking pass reads every
 * mounted element's class names against the part tables
 * (packages/engine/src/parts.ts) and reports each hashed name it meets here;
 * this module finishes the sheet the build left open with them: each selector
 * that reads a part is written as selectors matching the classes behind it, one
 * per class where the part keys the last compound, so the browser buckets the
 * rule by a class the element carries from the moment the host inserts it.
 *
 * Only class names seen on the page go into the sheet. The host and its
 * plugins declare the common local names — `root`, `title`, `row` — once per
 * module, and a sheet written out for every declared hash grows with the number
 * of modules installed while a page shows a handful of them.
 *
 * A region's box, the subtree it does not read and the names read on its
 * anchor's children alone are conditions inside `:where()`, which weighs
 * nothing: a finished selector weighs what the part attribute weighed.
 */

const ROLE_REQUIRED = 0
const ROLE_KEYING = 1
const ROLE_OPTIONAL = 2

/** One piece of a selector the build left open: text, or a part name with its role (`0` required, `1` keying, `2` optional inside `:not()` or a multi-argument list). */
export type SelectorPiece = string | readonly [part: string, keys: typeof ROLE_REQUIRED | typeof ROLE_KEYING | typeof ROLE_OPTIONAL]

/** A sheet as the build ships it: `text[n]`, then the selector list of `rules[n]`, then `text[n + 1]`. */
export interface SheetTemplate {
  readonly text: readonly string[]
  readonly rules: readonly (readonly (readonly SelectorPiece[])[])[]
}

/** What the skin hands over: its vocabulary and the names no element carries (D73). */
export interface PartClassVocabulary extends PartsTableVocabulary {
  /** A class no element carries: the selector of a rule whose parts name no class on this page. */
  absent: string
  /** The attribute a feature writes a part name under where it names an element itself. */
  stamp: string
  /** The parts a feature stamps that way, which a finished selector reads beside their classes. */
  stamped: readonly string[]
}

/** Where one part is read from: the local names behind it and the condition its region puts on the element. */
interface PartSource {
  locals: readonly string[]
  condition: string
}

let adopted: PartClassVocabulary | null = null
/** Part name → where it is read from. */
let sources = new Map<string, PartSource[]>()
/** Local name → the hashed class names met on the page for it; a key for every local name a table reads. */
let classes = new Map<string, Set<string>>()
let localToParts = new Map<string, string[]>()
const resolved = new Map<string, string[]>()
let adoptEpoch = 0
let classEpoch = 0
let pendingParts = new Set<string>()
let lastChangedParts: ReadonlySet<string> = new Set()
let arrived = false
/** Called when class names arrived: the sheets finished before have to be finished again. */
const listeners = new Set<() => void>()

interface TemplateCache {
  adoptEpoch: number
  classEpoch: number
  partToRules: Map<string, number[]>
  chunks: string[]
  fullText: string
}

const templateCaches = new WeakMap<SheetTemplate, TemplateCache>()

function commitPendingClasses() {
  if (pendingParts.size === 0) return
  classEpoch += 1
  lastChangedParts = pendingParts
  pendingParts = new Set()
}

function vocabulary(): PartClassVocabulary {
  if (adopted === null) throw new Error('dsh-claude-style engine: part classes were asked for before the skin handed its vocabulary over')
  return adopted
}

/**
 * Take the skin's vocabulary and compile the tables into what each part is
 * read from. A hand-over starts with no class name met: the names belong to
 * the page the marking pass reads from here on.
 */
export function adoptPartClasses(next: PartClassVocabulary) {
  adopted = next
  const built = new Map<string, PartSource[]>()
  const met = new Map<string, Set<string>>()
  const localParts = new Map<string, Set<string>>()
  const add = (table: Record<string, string>, condition: string) => {
    const byPart = new Map<string, string[]>()
    for (const [local, part] of Object.entries(table)) {
      if (!met.has(local)) met.set(local, new Set())
      byPart.set(part, [...byPart.get(part) ?? [], local])
      let mapped = localParts.get(local)
      if (mapped === undefined) {
        mapped = new Set()
        localParts.set(local, mapped)
      }
      mapped.add(part)
    }
    for (const [part, names] of byPart) built.set(part, [...built.get(part) ?? [], { locals: names, condition }])
  }
  for (const region of partRegions(next)) {
    // The page-wide region puts no condition on an element: everything a rule can reach stands in `body`.
    const inside = region.within === 'body' ? '' : `:where(${region.within}, :is(${region.within}) *)`
    // A skipped subtree counts only where the region is in force above it, as the region's own box is.
    const skipped = region.skip === undefined ? '' : `:where(:not(:is(${region.within}, :is(${region.within}) *):is(${region.skip}) *))`
    add(region.parts, inside + skipped)
    if (region.rootParts !== undefined) add(region.rootParts, `:where(:is(${region.within}) > *)`)
  }
  sources = built
  classes = met
  localToParts = new Map([...localParts].map(([local, parts]) => [local, [...parts]]))
  adoptEpoch += 1
  classEpoch = 0
  pendingParts = new Set()
  lastChangedParts = new Set()
  arrived = false
  resolved.clear()
}

/**
 * Report one class name the marking pass read on an element, with the local
 * name it carries. A name no table reads, or one met before, changes nothing.
 * Before a vocabulary is handed over no name is wanted, so the pass may run
 * without this module.
 */
export function meetClass(local: string, name: string) {
  const names = classes.get(local)
  if (names === undefined || names.has(name)) return
  names.add(name)
  arrived = true
  for (const part of localToParts.get(local) ?? []) {
    resolved.delete(part)
    pendingParts.add(part)
  }
}

/**
 * Tell the listeners once that class names arrived. The marking pass calls
 * this at the end of each batch it reads, in the task that read it, so a sheet
 * is finished again before the frame that shows the new elements.
 */
export function announceClasses() {
  if (!arrived) return
  arrived = false
  commitPendingClasses()
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch (error) {
      reportError(error)
    }
  }
}

/** Hear when class names arrived. @returns the function that stops listening. */
export function onPartClasses(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * The compounds one part resolves to on this page: one per class and region,
 * each weighing one class, and the stamp where a feature names the element
 * itself. The stamp is an attribute of its own: the marking pass writes the part
 * attribute on every element it names, and a sheet that read that attribute
 * would have the browser look every such write up.
 */
function compounds(part: string): string[] {
  const known = resolved.get(part)
  if (known !== undefined) return known
  const found: string[] = []
  for (const source of sources.get(part) ?? []) {
    for (const local of source.locals) {
      for (const name of classes.get(local) ?? []) found.push(`.${CSS.escape(name)}${source.condition}`)
    }
  }
  if (vocabulary().stamped.includes(part)) found.push(`[${vocabulary().stamp}~="${part}"]`)
  resolved.set(part, found)
  return found
}

/** One part as a single compound: any of its classes, or the class nothing carries when the page shows none. */
function anyOf(part: string): string {
  const found = compounds(part)
  if (found.length === 0) return `.${vocabulary().absent}`
  return found.length === 1 ? found[0] : `:is(${found.join(',')})`
}

function finishSelector(pieces: readonly SelectorPiece[]): string[] {
  let key = -1
  for (let at = 0; at < pieces.length; at++) {
    const piece = pieces[at]
    if (typeof piece === 'string') continue
    if (piece[1] === ROLE_KEYING) key = at
    if (piece[1] !== ROLE_OPTIONAL && compounds(piece[0]).length === 0) return []
  }
  const written = pieces.map((piece, at) => typeof piece === 'string' || at === key ? piece : anyOf(piece[0]))
  if (key === -1) return [written.join('')]
  const before = written.slice(0, key).join('')
  const after = written.slice(key + 1).join('')
  return compounds((pieces[key] as Exclude<SelectorPiece, string>)[0]).map((compound) => `${before}${compound}${after}`)
}

function renderRule(selectors: readonly (readonly SelectorPiece[])[]): string {
  const finished = selectors.flatMap(finishSelector)
  return finished.length === 0 ? `.${vocabulary().absent}` : finished.join(',')
}

function buildTemplateCache(template: SheetTemplate): TemplateCache {
  const partToRules = new Map<string, number[]>()
  const ruleCount = template.rules.length
  const chunks = new Array<string>(ruleCount * 2 + 1)
  chunks[0] = template.text[0]
  for (let at = 0; at < ruleCount; at += 1) {
    const selectors = template.rules[at]
    for (let s = 0; s < selectors.length; s += 1) {
      const pieces = selectors[s]
      for (let p = 0; p < pieces.length; p += 1) {
        const piece = pieces[p]
        if (typeof piece === 'string') continue
        const part = piece[0]
        let list = partToRules.get(part)
        if (list === undefined) {
          list = [at]
          partToRules.set(part, list)
        } else if (list[list.length - 1] !== at) {
          list.push(at)
        }
      }
    }
    chunks[at * 2 + 1] = renderRule(selectors)
    chunks[at * 2 + 2] = template.text[at + 1]
  }
  const cache: TemplateCache = {
    adoptEpoch,
    classEpoch,
    partToRules,
    chunks,
    fullText: chunks.join(''),
  }
  templateCaches.set(template, cache)
  return cache
}

function updateRules(template: SheetTemplate, cache: TemplateCache, indices: Iterable<number>): boolean {
  let dirty = false
  for (const at of indices) {
    const next = renderRule(template.rules[at])
    const slot = at * 2 + 1
    if (next !== cache.chunks[slot]) {
      cache.chunks[slot] = next
      dirty = true
    }
  }
  return dirty
}

/**
 * The sheet's text for the page as it stands (D101). A rule none of whose
 * selectors names a class here keeps its place in the sheet under the class
 * nothing carries, so the rules around it keep their order.
 */
export function finishSheet(template: SheetTemplate): string {
  commitPendingClasses()
  const cache = templateCaches.get(template)
  if (cache === undefined) return buildTemplateCache(template).fullText
  if (cache.adoptEpoch === adoptEpoch) {
    if (cache.classEpoch === classEpoch) return cache.fullText
    if (cache.classEpoch + 1 === classEpoch) {
      let dirty = false
      if (lastChangedParts.size === 1) {
        for (const part of lastChangedParts) {
          const rules = cache.partToRules.get(part)
          if (rules !== undefined) dirty = updateRules(template, cache, rules)
        }
      } else {
        const rules = new Set<number>()
        for (const part of lastChangedParts) {
          const affected = cache.partToRules.get(part)
          if (affected !== undefined) for (const at of affected) rules.add(at)
        }
        if (rules.size > 0) dirty = updateRules(template, cache, rules)
      }
      cache.classEpoch = classEpoch
      if (dirty) cache.fullText = cache.chunks.join('')
      return cache.fullText
    }
  }
  for (let at = 0; at < template.rules.length; at += 1) {
    cache.chunks[at * 2 + 1] = renderRule(template.rules[at])
  }
  cache.adoptEpoch = adoptEpoch
  cache.classEpoch = classEpoch
  cache.fullText = cache.chunks.join('')
  return cache.fullText
}

/**
 * A selector written in the part vocabulary, as one the page can match without
 * a mark: every `[part~="name"]` in it stands for the classes behind that part,
 * exactly as a finished sheet writes them in an earlier compound.
 */
export function partSelector(written: string): string {
  const attribute = vocabulary().part
  return written.replaceAll(new RegExp(`\\[${attribute}~="([\\w-]+)"\\]`, 'g'), (_match, part: string) => anyOf(part))
}
