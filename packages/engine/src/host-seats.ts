/**
 * The host's element seats: every query the skin makes for a host element, each
 * resolved once and kept while it stays the document's first match (D40).
 *
 * One shared `beforePaint` body watch tracks per-seat arrival epochs, the global
 * epoch for external `cacheFirstMatch` callers, and session transitions (D40, D91).
 * `closeHostSeats` drops it with the skin generation that opened it.
 */

import { CHAT_TURN_ATTRIBUTE, COMPOSER_CARD_SELECTOR, COMPOSER_INPUT_SELECTOR, COMPOSER_PLACEHOLDER_SELECTOR, COMPOSER_SELECTOR, COMPOSER_STACK_SELECTOR, COMPOSER_STAT_SELECTOR, COMPOSER_VARIANT_ATTRIBUTE, CONVERSATION_HEADER_SELECTOR, CONVERSATION_MAIN_SLOT_SELECTOR, CONVERSATION_SCROLL_SELECTOR, CONVERSATION_SESSION_ATTRIBUTE, CONVERSATION_SESSION_SELECTOR, CONVERSATION_TABS_SELECTOR, DIALOG_TRIGGER_SELECTOR, FOOT_AREA_SELECTOR, FOREGROUND_SELECTOR, HEADER_CORNER_SELECTOR, HEADER_MORE_TRIGGER_SELECTOR, HEADER_TITLE_SELECTOR, HEADER_UTILITIES_SELECTOR, MENU_ANCHOR_NAME_PROPERTY, MENU_POPUP_SELECTOR, MENU_POSITION_ANCHOR_PROPERTY, MENU_ROLE_SELECTOR, MODAL_DIALOG_SELECTOR, MODEL_SLOT_SELECTOR, PERMISSION_SLOT_SELECTOR, PERMISSION_TRIGGER_SELECTOR, PHASE_ATTRIBUTE, PROCESS_GROUP_SELECTOR, RIGHTBAR_COLUMN_SELECTOR, RIGHTBAR_HANDLE_SELECTOR, RIGHTBAR_TOGGLE_SELECTOR, ROOT_SLOT_SELECTOR, SIDEBAR_BRAND_SELECTOR, SIDEBAR_CHAT_SELECTOR, SIDEBAR_ROOT_SELECTOR, SIDEBAR_SEARCH_SLOT_SELECTOR, SIDEBAR_SLOT_SELECTOR, SIDEBAR_TOGGLE_SELECTOR, TURN_PROCESS_ANSWER_SELECTOR, WINDOWS_MENU_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { addedGroupsOf, batchAdditions, observeMatches, subscribeMutations } from './bus'
import { closestFrom, inlineStyleAbove, shown } from './dom'
import { skin } from './skin'

/** A batch-scoped flow index: one group query and one answer query per container (D3, D40).
 * The caller drops this reader when its mutation batch or frame ends.
 */
export function createProcessTurnReader() {
  const flows = new Map<Element, { groups: Map<string, Element[]>, answered: Set<string> }>()
  return (flow: Element) => {
    let state = flows.get(flow)
    if (state !== undefined) return state
    const groups = new Map<string, Element[]>()
    for (const group of flow.querySelectorAll(PROCESS_GROUP_SELECTOR)) {
      const turn = group.getAttribute(CHAT_TURN_ATTRIBUTE) ?? ''
      const members = groups.get(turn)
      if (members === undefined) groups.set(turn, [group])
      else members.push(group)
    }
    const answered = new Set([...flow.querySelectorAll(TURN_PROCESS_ANSWER_SELECTOR)]
      .map(row => row.getAttribute(CHAT_TURN_ATTRIBUTE) ?? ''))
    state = { groups, answered }
    flows.set(flow, state)
    return state
  }
}

function noEarlierMatch(element: Element, selector: string) {
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    for (let earlier = node.previousElementSibling; earlier !== null; earlier = earlier.previousElementSibling) {
      if (earlier.matches(selector) || earlier.querySelector(selector) !== null) return false
    }
  }
  return true
}

function earlierSiblingsOf(element: Element): Element[] {
  const siblings: Element[] = []
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    for (let earlier = node.previousElementSibling; earlier !== null; earlier = earlier.previousElementSibling) {
      siblings.push(earlier)
    }
  }
  return siblings
}

function sameEarlierSiblings(element: Element, verified: readonly Element[]): boolean {
  let index = 0
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    for (let earlier = node.previousElementSibling; earlier !== null; earlier = earlier.previousElementSibling) {
      if (index >= verified.length || verified[index] !== earlier) return false
      index += 1
    }
  }
  return index === verified.length
}

interface FirstMatchCache<T extends Element = Element> {
  kept: T | null
  answered: boolean
  seenGeneration: number
  seenEpoch: number
  verifiedEpoch: number
  verifiedSiblings: Element[]
}

function emptyCache<T extends Element = Element>(): FirstMatchCache<T> {
  return { kept: null, answered: false, seenGeneration: -1, seenEpoch: -1, verifiedEpoch: -1, verifiedSiblings: [] }
}

function clearCache(cache: FirstMatchCache) {
  cache.kept = null
  cache.answered = false
  cache.seenEpoch = -1
  cache.verifiedEpoch = -1
  cache.verifiedSiblings = []
}

interface TrackedSeat {
  readonly selector: string
  readonly bit: number
  epoch: number
  readonly cache: FirstMatchCache
}

const PART_ATTRIBUTE = 'data-dsh-claude-part'
const HERO_ROOT_SELECTOR = `[${PHASE_ATTRIBUTE}="hero"]`
const MAIN_CONVERSATION_FRAME_SELECTOR = `${CONVERSATION_MAIN_SLOT_SELECTOR} > [${PHASE_ATTRIBUTE}]`
const SIDEBAR_SEARCH_BUTTON_SELECTOR = `${SIDEBAR_SEARCH_SLOT_SELECTOR} button`

const SEATS: TrackedSeat[] = []
const SEAT_BY_SELECTOR = new Map<string, TrackedSeat>()

function defineSeat(selector: string): TrackedSeat {
  const seat: TrackedSeat = { selector, bit: 1 << SEATS.length, epoch: 0, cache: emptyCache() }
  SEATS.push(seat)
  SEAT_BY_SELECTOR.set(selector, seat)
  return seat
}

const SEAT_ACCESS_TRIGGER = defineSeat(PERMISSION_TRIGGER_SELECTOR)
const SEAT_HERO_ROOT = defineSeat(HERO_ROOT_SELECTOR)
const SEAT_FOOT_AREA = defineSeat(FOOT_AREA_SELECTOR)
const SEAT_HOST_MODAL = defineSeat(MODAL_DIALOG_SELECTOR)
const SEAT_SIDEBAR_ROOT = defineSeat(SIDEBAR_ROOT_SELECTOR)
const SEAT_SIDEBAR_BRAND = defineSeat(SIDEBAR_BRAND_SELECTOR)
const SEAT_SIDEBAR_TOGGLE = defineSeat(SIDEBAR_TOGGLE_SELECTOR)
const SEAT_WINDOWS_MENU = defineSeat(WINDOWS_MENU_SELECTOR)
const SEAT_FOREGROUND = defineSeat(FOREGROUND_SELECTOR)
const SEAT_COMPOSER_CARD = defineSeat(COMPOSER_CARD_SELECTOR)
const SEAT_COMPOSER_STAT = defineSeat(COMPOSER_STAT_SELECTOR)
const SEAT_COMPOSER_SEAT = defineSeat(COMPOSER_SELECTOR)
const SEAT_CONVERSATION_SCROLL = defineSeat(CONVERSATION_SCROLL_SELECTOR)
const SEAT_MAIN_FRAME = defineSeat(MAIN_CONVERSATION_FRAME_SELECTOR)
const SEAT_CONVERSATION_SESSION = defineSeat(CONVERSATION_SESSION_SELECTOR)
const SEAT_MODEL_SLOT = defineSeat(MODEL_SLOT_SELECTOR)
const SEAT_RIGHTBAR_COLUMN = defineSeat(RIGHTBAR_COLUMN_SELECTOR)
const SEAT_RIGHTBAR_HANDLE = defineSeat(RIGHTBAR_HANDLE_SELECTOR)
const SEAT_CONVERSATION_TABS = defineSeat(CONVERSATION_TABS_SELECTOR)
const SEAT_ROOT_SLOT = defineSeat(ROOT_SLOT_SELECTOR)
const SEAT_SIDEBAR_SEARCH_BUTTON = defineSeat(SIDEBAR_SEARCH_BUTTON_SELECTOR)

const ALL_SEAT_BITS = (1 << SEATS.length) - 1
const COMBINED_SEATS = SEATS.map(seat => seat.selector).join(', ')
/** Slot ancestors required by button/sidebar-scoped seats; outside them, pre-filtering skips `button` matching across transcript rows. */
const SLOT_SCOPED_ANCESTORS = `${PERMISSION_SLOT_SELECTOR}, ${SIDEBAR_SLOT_SELECTOR}`
const SLOT_SCOPED_BITS = SEAT_ACCESS_TRIGGER.bit | SEAT_SIDEBAR_ROOT.bit | SEAT_SIDEBAR_BRAND.bit
  | SEAT_SIDEBAR_TOGGLE.bit | SEAT_SIDEBAR_SEARCH_BUTTON.bit
const OUTSIDE_SLOT_SEATS = [
  ...SEATS.filter(seat => (seat.bit & SLOT_SCOPED_BITS) === 0).map(seat => seat.selector),
  PERMISSION_SLOT_SELECTOR,
  SIDEBAR_SLOT_SELECTOR,
].join(', ')

const ANY_ATTR_BITS = new Map<string, number>([
  [PHASE_ATTRIBUTE, SEAT_HERO_ROOT.bit | SEAT_MAIN_FRAME.bit | SEAT_CONVERSATION_SESSION.bit],
  [CONVERSATION_SESSION_ATTRIBUTE, SEAT_CONVERSATION_SESSION.bit],
  // Removal can invalidate findPrimaryModelSlot while the inner slot stays connected.
  ['data-composer-card', SEAT_COMPOSER_CARD.bit],
  // Adding or removing docked scope changes which hero root or model slot counts as primary.
  ['data-sidebar-chat', SEAT_HERO_ROOT.bit | SEAT_MODEL_SLOT.bit],
])

const PRESENCE_ATTR_BITS = new Map<string, number>([
  ['data-composer-stat', SEAT_COMPOSER_STAT.bit],
  ['data-composer-seat', SEAT_COMPOSER_SEAT.bit],
  ['data-conversation-scroll', SEAT_CONVERSATION_SCROLL.bit],
  ['data-windows-menu', SEAT_WINDOWS_MENU.bit],
  ['data-rightbar-col', SEAT_RIGHTBAR_COLUMN.bit],
  ['data-conversation-tabs', SEAT_CONVERSATION_TABS.bit],
])

const SLOT_VALUE_BITS = new Map<string, number>([
  ['conversation.input.permission', SEAT_ACCESS_TRIGGER.bit],
  ['sidebar', SEAT_SIDEBAR_ROOT.bit | SEAT_SIDEBAR_BRAND.bit | SEAT_SIDEBAR_TOGGLE.bit | SEAT_SIDEBAR_SEARCH_BUTTON.bit],
  ['main.conversation', SEAT_MAIN_FRAME.bit],
  ['conversation.input.model', SEAT_MODEL_SLOT.bit],
  ['root', SEAT_ROOT_SLOT.bit],
])

const PART_TOKEN_BITS: readonly [string, number][] = [
  ['foot-area', SEAT_FOOT_AREA.bit],
  ['sidebar-root', SEAT_SIDEBAR_ROOT.bit],
  ['logo-row', SEAT_SIDEBAR_BRAND.bit | SEAT_SIDEBAR_TOGGLE.bit],
  ['brand-button', SEAT_SIDEBAR_BRAND.bit],
  ['sidebar-toggle', SEAT_SIDEBAR_TOGGLE.bit],
  ['search-slot', SEAT_SIDEBAR_SEARCH_BUTTON.bit],
]

const SEAT_ATTRIBUTE_FILTER = [
  ...ANY_ATTR_BITS.keys(),
  ...PRESENCE_ATTR_BITS.keys(),
  PART_ATTRIBUTE, 'role', 'aria-modal', 'data-slot', 'data-side', 'class',
]

function matchSeats(element: Element, bumped: number): number {
  for (let i = 0; i < SEATS.length; i += 1) {
    const seat = SEATS[i]
    if ((bumped & seat.bit) === 0 && element.matches(seat.selector)) bumped |= seat.bit
  }
  return bumped
}

function matchSeatDescendants(root: Element, bumped: number): number {
  const found = root.querySelectorAll(COMBINED_SEATS)
  for (let j = 0; j < found.length && bumped !== ALL_SEAT_BITS; j += 1) {
    bumped = matchSeats(found[j], bumped)
  }
  return bumped
}

function seatBitsForAttribute(record: MutationRecord): number {
  const target = record.target
  const name = record.attributeName
  if (!(target instanceof Element) || !target.isConnected || name === null) return 0
  const anyBits = ANY_ATTR_BITS.get(name)
  if (anyBits !== undefined) return anyBits
  const presenceBits = PRESENCE_ATTR_BITS.get(name)
  if (presenceBits !== undefined) return target.hasAttribute(name) ? presenceBits : 0
  if (name === PART_ATTRIBUTE) {
    const value = target.getAttribute(PART_ATTRIBUTE)
    if (value === null || value === '') return 0
    let bits = 0
    for (let i = 0; i < PART_TOKEN_BITS.length; i += 1) {
      if (value.includes(PART_TOKEN_BITS[i][0])) bits |= PART_TOKEN_BITS[i][1]
    }
    return bits
  }
  if (name === 'data-slot') return SLOT_VALUE_BITS.get(target.getAttribute('data-slot') ?? '') ?? 0
  if (name === 'role') {
    const role = target.getAttribute('role')
    if (role === 'dialog') return SEAT_HOST_MODAL.bit | SEAT_FOREGROUND.bit
    return role === 'menu' ? SEAT_FOREGROUND.bit : 0
  }
  if (name === 'aria-modal') return target.getAttribute('aria-modal') === 'true' ? SEAT_HOST_MODAL.bit | SEAT_FOREGROUND.bit : 0
  if (name === 'data-side') return target.getAttribute('data-side') === 'rightbar' ? SEAT_RIGHTBAR_HANDLE.bit : 0
  if (name === 'class') return target.tagName === 'BUTTON' && target.matches(PERMISSION_TRIGGER_SELECTOR) ? SEAT_ACCESS_TRIGGER.bit : 0
  return 0
}

let matchEpoch = 0
/** Generation counter bumped on closeHostSeats so cached seats drop prior-generation nodes and re-arm on next read. */
let seatGeneration = 0
let seatWatchActive = false
let stopBodyWatch: (() => void) | null = null

/** Shared listeners for the page's active session id (D91). */
const sessionListeners = new Set<(sessionId: string | null) => void>()
let sessionLast: string | null = null

const heroCache = { kept: null as HTMLElement | null, answered: false, epoch: -1, siblings: [] as Element[] }
const modelSlotCache = {
  kept: null as HTMLElement | null,
  card: null as HTMLElement | null,
  answered: false,
  cardEpoch: -1,
  slotEpoch: -1,
  cardSiblings: [] as Element[],
}

function resetSeatCaches() {
  for (let i = 0; i < SEATS.length; i += 1) {
    clearCache(SEATS[i].cache)
    SEATS[i].epoch += 1
  }
  Object.assign(heroCache, { kept: null, answered: false, epoch: -1, siblings: [] })
  Object.assign(modelSlotCache, { kept: null, card: null, answered: false, cardEpoch: -1, slotEpoch: -1, cardSiblings: [] })
}

function readFirstMatch<T extends Element>(cache: FirstMatchCache<T>, query: string, epoch: number): T | null {
  if (cache.seenGeneration !== seatGeneration) {
    clearCache(cache)
    cache.seenGeneration = seatGeneration
    cache.seenEpoch = epoch
  } else if (cache.seenEpoch !== epoch) {
    if (cache.kept === null) cache.answered = false
    cache.seenEpoch = epoch
  }
  const kept = cache.kept
  if (kept !== null && kept.isConnected && kept.matches(query)) {
    if (cache.verifiedEpoch === epoch && sameEarlierSiblings(kept, cache.verifiedSiblings)) return kept
    if (noEarlierMatch(kept, query)) {
      cache.verifiedSiblings = earlierSiblingsOf(kept)
      cache.verifiedEpoch = epoch
      return kept
    }
  }
  if (kept === null && cache.answered) return null
  const next = document.querySelector<T>(query)
  cache.kept = next
  cache.answered = true
  if (next !== null) {
    cache.verifiedSiblings = earlierSiblingsOf(next)
    cache.verifiedEpoch = epoch
  } else {
    cache.verifiedSiblings = []
    cache.verifiedEpoch = -1
  }
  return next
}

function readCurrentSessionId(): string | null {
  return conversationSessionId(readFirstMatch<HTMLElement>(
    SEAT_CONVERSATION_SESSION.cache as FirstMatchCache<HTMLElement>,
    SEAT_CONVERSATION_SESSION.selector,
    SEAT_CONVERSATION_SESSION.epoch,
  ))
}

function broadcastSession() {
  const next = readCurrentSessionId()
  if (next === sessionLast) return
  sessionLast = next
  for (const listener of [...sessionListeners]) {
    if (!sessionListeners.has(listener)) continue
    try {
      listener(next)
    } catch (error) {
      reportError(error)
    }
  }
}

function onBodyMutations(records: MutationRecord[]) {
  let bumped = 0
  let hasChildList = false
  let bumpGlobal = false
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]
    if (record.type === 'childList') {
      hasChildList = true
      bumpGlobal = true
      continue
    }
    if (record.type !== 'attributes') continue
    const attrBits = seatBitsForAttribute(record)
    bumped |= attrBits
    if (record.attributeName === PHASE_ATTRIBUTE || record.attributeName === CONVERSATION_SESSION_ATTRIBUTE) bumpGlobal = true
  }
  let removed = false
  if (hasChildList) {
    const summary = batchAdditions(records)
    removed = summary.removed
    if (removed && document.body.childElementCount === 0) {
      bumped = ALL_SEAT_BITS
    } else {
      const { wholeParents, remaining } = addedGroupsOf(summary)
      for (let i = 0; i < wholeParents.length && bumped !== ALL_SEAT_BITS; i += 1) {
        const parent = wholeParents[i]
        if (!parent.isConnected) continue
        const scanSelector = parent.closest(SLOT_SCOPED_ANCESTORS) !== null ? COMBINED_SEATS : OUTSIDE_SLOT_SEATS
        if (parent.querySelector(scanSelector) !== null) bumped = matchSeatDescendants(parent, bumped)
      }
      let lastParent: Element | null | undefined = undefined
      let scanSelector = COMBINED_SEATS
      for (let i = 0; i < remaining.length && bumped !== ALL_SEAT_BITS; i += 1) {
        const node = remaining[i]
        if (!node.isConnected) continue
        const parent = node.parentElement
        if (parent !== lastParent) {
          lastParent = parent
          scanSelector = parent !== null && parent.closest(SLOT_SCOPED_ANCESTORS) !== null
            ? COMBINED_SEATS
            : OUTSIDE_SLOT_SEATS
        }
        const hitSelf = node.matches(scanSelector)
        if (hitSelf) bumped = matchSeats(node, bumped)
        if (node.childElementCount > 0 && bumped !== ALL_SEAT_BITS && (hitSelf || node.querySelector(scanSelector) !== null)) {
          bumped = matchSeatDescendants(node, bumped)
        }
      }
    }
  }
  if (bumpGlobal) matchEpoch += 1
  if (bumped !== 0) {
    for (let i = 0; i < SEATS.length; i += 1) {
      if ((bumped & SEATS[i].bit) !== 0) SEATS[i].epoch += 1
    }
  }
  if (sessionListeners.size > 0 && ((bumped & SEAT_CONVERSATION_SESSION.bit) !== 0 || removed)) {
    broadcastSession()
  }
}

/** Open the one shared `beforePaint` body watch lazily for seats and session observers (D40, D91). */
function ensureBodyWatch() {
  if (stopBodyWatch !== null) return
  stopBodyWatch = subscribeMutations(document.body, {
    subtree: true, childList: true, attributes: true, attributeFilter: SEAT_ATTRIBUTE_FILTER, beforePaint: true,
  }, onBodyMutations)
}

function openMatchEpochWatch() {
  seatWatchActive = true
  ensureBodyWatch()
}

function teardownBodyWatch() {
  if (stopBodyWatch !== null) stopBodyWatch()
  stopBodyWatch = null
  seatGeneration += 1
  matchEpoch += 1
  resetSeatCaches()
}

function releaseBodyWatchIfUnused() {
  if (!seatWatchActive && sessionListeners.size === 0 && stopBodyWatch !== null) teardownBodyWatch()
}

/**
 * Drop the shared seat and session watches: the entry's teardown calls it, so a
 * page that gives the skin back keeps no body subscription behind. A later
 * generation invalidates kept seats and opens its own watch on its first read.
 */
export function closeHostSeats() {
  seatWatchActive = false
  sessionListeners.clear()
  teardownBodyWatch()
}

function readTrackedSeat<T extends Element>(seat: TrackedSeat) {
  return () => {
    openMatchEpochWatch()
    return readFirstMatch<T>(seat.cache as FirstMatchCache<T>, seat.selector, seat.epoch)
  }
}

/**
 * The first match of `selector`, resolved once and kept while it stays the first match (D40): repeated batches reuse it, and the document is queried again only when the host replaced the element or mounted one before it. An answer of "nothing matched" is kept for the rest of the batch and retried after a later one; one body watch serves every cached seat, and closeHostSeats drops it with the generation. Exported for the seats one feature alone reads.
 */
export function cacheFirstMatch<T extends Element>(selector: string | (() => string)) {
  if (typeof selector === 'string') {
    const tracked = SEAT_BY_SELECTOR.get(selector)
    if (tracked !== undefined) return readTrackedSeat<T>(tracked)
  }
  const cache = emptyCache<T>()
  return () => {
    openMatchEpochWatch()
    const query = typeof selector === 'function' ? selector() : selector
    return readFirstMatch(cache, query, matchEpoch)
  }
}

/** The host's access-mode trigger: the button its permission slot renders. Every slot render site carries a `[data-slot="<key>"]` wrapper (D3), and the skin's own buttons sit inside it, so those are skipped. */
export const findAccessTrigger = readTrackedSeat<HTMLButtonElement>(SEAT_ACCESS_TRIGGER)

/** The host's hero-phase conversation root: the page before a session is chosen. A sub-agent's docked conversation renders the same composer, so it is not the start screen and the home features (the ripple and the mascot among them) must not mount against it. Kept across unrelated batches via its tracked seat epoch (D9, D40). */
export function findHeroRoot(): HTMLElement | null {
  openMatchEpochWatch()
  if (heroCache.answered && heroCache.epoch === SEAT_HERO_ROOT.epoch) {
    const kept = heroCache.kept
    if (kept === null) return null
    if (kept.isConnected && kept.getAttribute(PHASE_ATTRIBUTE) === 'hero'
      && kept.closest(SIDEBAR_CHAT_SELECTOR) === null && sameEarlierSiblings(kept, heroCache.siblings)) {
      return kept
    }
  }
  let found: HTMLElement | null = null
  const roots = document.querySelectorAll<HTMLElement>(HERO_ROOT_SELECTOR)
  for (let i = 0; i < roots.length; i += 1) {
    if (roots[i].closest(SIDEBAR_CHAT_SELECTOR) === null) {
      found = roots[i]
      break
    }
  }
  heroCache.kept = found
  heroCache.answered = true
  heroCache.epoch = SEAT_HERO_ROOT.epoch
  heroCache.siblings = found === null ? [] : earlierSiblingsOf(found)
  return found
}

/** The sidebar footer, where the account row and the plugin footer entries live. */
export const findFootArea = readTrackedSeat<HTMLElement>(SEAT_FOOT_AREA)

/** The modal dialog the host has up, or null. The host portals its overlays onto <body>; the wrapper is `role="presentation"`, and the dialog inside it is what says a surface of the reader's own is up. */
export const findHostModal = readTrackedSeat<HTMLElement>(SEAT_HOST_MODAL)

/** The sidebar's own column, where the skin's sidebar-side nodes live: a sweep for its strays is scoped here, and the host replaces the column whole. */
export const findSidebarRoot = readTrackedSeat<HTMLElement>(SEAT_SIDEBAR_ROOT)

/** The sidebar's brand row and collapse toggle, and the desktop window's menu button beside them: the seats the surface switch and the header band are placed against. Each is absent on most pages, so the answer is kept rather than queried per pass. */
export const findSidebarBrand = readTrackedSeat<HTMLElement>(SEAT_SIDEBAR_BRAND)
export const findSidebarToggle = readTrackedSeat<HTMLElement>(SEAT_SIDEBAR_TOGGLE)
export const findWindowsMenu = readTrackedSeat<HTMLElement>(SEAT_WINDOWS_MENU)

/**
 * The right panel's own collapse control while that panel is open on screen.
 *
 * A Session the reader left keeps its panel mounted behind a hidden view, so
 * the first match in document order can belong to that earlier Session; the
 * control the page shows belongs to a panel that is actually visible. The
 * header's copy and the details rail both press this control to close the
 * panel standing beside the conversation.
 */
export function findRightbarToggle(): HTMLElement | null {
  const toggles = document.querySelectorAll<HTMLElement>(RIGHTBAR_TOGGLE_SELECTOR)
  for (let index = 0; index < toggles.length; index += 1) {
    const toggle = toggles[index]
    if (toggle.closest('[hidden]') === null && shown(toggle)) return toggle
  }
  return null
}

/** Host menu cards: the host portals menus to `<body>`, and every card the skin builds itself carries the skin's class prefix (D3, D73). A card with a search field answers `data-menu-popup` while its inner row container holds the role, so both marks name a card; the anchor pair below picks the card out of the two. The first one is kept until a menu opens or closes (D40). */
const hostMenuSelector = () => `:is(${MENU_ROLE_SELECTOR}, ${MENU_POPUP_SELECTOR}):not([class*="${skin().classPrefix}"])`
const findFirstHostMenu = cacheFirstMatch<HTMLElement>(hostMenuSelector)

/** The portaled card the host's menu `trigger` opened, or null. Several host menus can stand at once (a card the host keeps while it fades out, a panel's menu, another plugin's), so the first one in the document can be anyone's: the card is matched to its trigger through the anchor pair the host's Menu writes (MENU_ANCHOR_NAME_PROPERTY), and the kept first card is checked before the document is walked. */
export function findHostMenuOf(trigger: Element | null): HTMLElement | null {
  const name = trigger === null ? '' : inlineStyleAbove(trigger, MENU_ANCHOR_NAME_PROPERTY)
  const first = name === '' ? null : findFirstHostMenu()
  if (first === null || first.style.getPropertyValue(MENU_POSITION_ANCHOR_PROPERTY) === name) return first
  for (const card of document.querySelectorAll<HTMLElement>(hostMenuSelector())) {
    if (card.style.getPropertyValue(MENU_POSITION_ANCHOR_PROPERTY) === name) return card
  }
  return null
}

const findForegroundNode = readTrackedSeat<HTMLElement>(SEAT_FOREGROUND)

/**
 * The first menu or modal dialog the reader is facing, the host's or the skin's: the foreground a key or pointer must not act behind. A node kept mounted while hidden holds nothing, and the next shown one counts.
 */
export function findForeground(): HTMLElement | null {
  const first = findForegroundNode()
  if (first === null) return null
  if (shown(first)) return first
  const all = document.querySelectorAll<HTMLElement>(FOREGROUND_SELECTOR)
  for (let i = 0; i < all.length; i += 1) {
    if (shown(all[i])) return all[i]
  }
  return null
}

/** The composer cards, kept current by the bus instead of queried every pass (D40). */
export function observeComposerCards(onChange?: () => void) {
  return observeMatches<HTMLElement>(COMPOSER_CARD_SELECTOR, onChange)
}

/** The composer placeholders, kept current by the bus (D40); the skin's synthetic one is a match too. */
export function observeComposerPlaceholders() {
  return observeMatches<HTMLElement>(COMPOSER_PLACEHOLDER_SELECTOR)
}

export const findComposerCard = readTrackedSeat<HTMLElement>(SEAT_COMPOSER_CARD)

export function findModelSlotIn(scope: ParentNode) {
  return scope.querySelector<HTMLElement>(MODEL_SLOT_SELECTOR)
}

function keptModelCardValid(card: HTMLElement | null, slot: HTMLElement): boolean {
  if (card === null) return true
  return card.isConnected && card.matches(COMPOSER_CARD_SELECTOR) && card.contains(slot)
    && card.closest(SIDEBAR_CHAT_SELECTOR) === null && sameEarlierSiblings(card, modelSlotCache.cardSiblings)
}

/**
 * The model slot of the page's MAIN composer: the first card that is not a sub-agent's docked conversation, which draws the same composer with its own slot. Kept across unrelated batches and invalidated only when composer cards, model slots, or docked scope change (D40).
 */
export function findPrimaryModelSlot(): HTMLElement | null {
  openMatchEpochWatch()
  if (modelSlotCache.answered && modelSlotCache.cardEpoch === SEAT_COMPOSER_CARD.epoch && modelSlotCache.slotEpoch === SEAT_MODEL_SLOT.epoch) {
    const kept = modelSlotCache.kept
    if (kept === null) return null
    if (kept.isConnected && kept.matches(MODEL_SLOT_SELECTOR) && keptModelCardValid(modelSlotCache.card, kept)) return kept
  }
  let foundSlot: HTMLElement | null = null
  let foundCard: HTMLElement | null = null
  const cards = document.querySelectorAll<HTMLElement>(COMPOSER_CARD_SELECTOR)
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]
    if (card.closest(SIDEBAR_CHAT_SELECTOR) !== null) continue
    const slot = card.querySelector<HTMLElement>(MODEL_SLOT_SELECTOR)
    if (slot !== null) {
      foundSlot = slot
      foundCard = card
      break
    }
  }
  if (foundSlot === null) foundSlot = document.querySelector<HTMLElement>(MODEL_SLOT_SELECTOR)
  modelSlotCache.kept = foundSlot
  modelSlotCache.card = foundCard
  modelSlotCache.answered = true
  modelSlotCache.cardEpoch = SEAT_COMPOSER_CARD.epoch
  modelSlotCache.slotEpoch = SEAT_MODEL_SLOT.epoch
  modelSlotCache.cardSiblings = foundCard === null ? [] : earlierSiblingsOf(foundCard)
  return foundSlot
}

export function closestComposerCard(node: EventTarget | null | undefined, variant?: string) {
  if (variant === undefined) return closestFrom(node, COMPOSER_CARD_SELECTOR)
  return closestFrom(node, `${COMPOSER_CARD_SELECTOR}[${COMPOSER_VARIANT_ATTRIBUTE}="${variant}"]`)
}

export function findComposerPlaceholder(card: Element) {
  return card.querySelector<HTMLElement>(COMPOSER_PLACEHOLDER_SELECTOR)
}

/** The first marked figure in the composer stack, kept while it stays the document's first match (D40). */
const findComposerStatFigure = readTrackedSeat<HTMLElement>(SEAT_COMPOSER_STAT)

/**
 * The host's statistics in the composer stack: the element the marked figures share; null when the host draws none, which every reader tolerates. The kept figure is re-checked for connection and first position on every call, so a stack the host replaced answers the next pass without a new document query.
 */
export function findComposerStats() {
  const figure = findComposerStatFigure()
  return figure === null ? null : figure.parentElement
}

/**
 * The host's context meter inside `card`'s dock line, or null. The dock is the card's next sibling, and the meter is the dialog trigger in it that draws a ring of `<circle>`s; taken here because both the composer pass and the statistics feature read it.
 */
export function findDockedContextMeter(card: Element | null) {
  const dock = card === null ? null : card.nextElementSibling
  if (dock === null) return null
  const triggers = dock.querySelectorAll<HTMLElement>(DIALOG_TRIGGER_SELECTOR)
  for (let i = 0; i < triggers.length; i++) {
    const trigger = triggers[i]
    if (trigger.querySelector(':scope > svg > circle') === null) continue
    let node: HTMLElement = trigger
    while (node.parentElement !== null && node.parentElement !== dock) node = node.parentElement
    return node
  }
  return null
}

/** The editable draft inside `scope`: the element the caret and the send flight read. */
export function findComposerInput(scope: ParentNode = document) {
  return scope.querySelector<HTMLElement>(COMPOSER_INPUT_SELECTOR)
}

/** The composer seat around `scope`: a pointer or key inside it is the reader typing, which the scroll owner reads as intent that is not a scroll (D40). */
export function findComposerSeat(scope: ParentNode = document) {
  return scope.querySelector<HTMLElement>(COMPOSER_SELECTOR)
}

/** The page's composer seat, kept across unrelated batches (D40): the composer's pass reads it every frame, and a query from the document root on that path costs the page's size. */
export const findPageComposerSeat = readTrackedSeat<HTMLElement>(SEAT_COMPOSER_SEAT)

/** The session scroller: the element the host hangs its own follow off (D40). */
export const findConversationScroller = readTrackedSeat<HTMLElement>(SEAT_CONVERSATION_SCROLL)

/** The main conversation's phase root, whose own header and content are siblings (D3). */
export const findMainConversationFrame = readTrackedSeat<HTMLElement>(SEAT_MAIN_FRAME)

export function closestConversationHeader(node: Element | null) {
  return node?.closest<HTMLElement>(CONVERSATION_HEADER_SELECTOR) ?? null
}

export function conversationHeaderTitle(header: ParentNode) {
  return header.querySelector<HTMLElement>(HEADER_TITLE_SELECTOR)
}

export function conversationHeaderTools(row: ParentNode) {
  return {
    utilities: row.querySelector<HTMLElement>(HEADER_UTILITIES_SELECTOR),
    corner: row.querySelector<HTMLElement>(HEADER_CORNER_SELECTOR),
  }
}

export function conversationHeaderMore(utilities: ParentNode | null) {
  return utilities?.querySelector<HTMLButtonElement>(HEADER_MORE_TRIGGER_SELECTOR) ?? null
}

/** The shown conversation: the element carrying its session id, and the id itself. */
const CONVERSATION_SESSION = `[${CONVERSATION_SESSION_ATTRIBUTE}]`

/** The shown conversation, kept while it stays the document's first match: a session switch mounts the next one, and an earlier match invalidates the kept element. */
export const findConversationSession = readTrackedSeat<HTMLElement>(SEAT_CONVERSATION_SESSION)

export function closestConversationSession(node: EventTarget | null | undefined) {
  return closestFrom(node, CONVERSATION_SESSION)
}

/** A node outside conversations is shared UI; a retained inactive conversation owns no current stream (D3, D91). */
export function inCurrentConversation(node: Element) {
  const owner = closestConversationSession(node)
  return owner === null || owner === findConversationSession()
}

export function conversationSessionId(host: Element | null | undefined) {
  if (host === null || host === undefined) return null
  const id = host.getAttribute(CONVERSATION_SESSION_ATTRIBUTE)
  return typeof id === 'string' ? id : null
}

export function conversationSession(): string | null {
  return conversationSessionId(findConversationSession())
}

/** The host's composer stack: the composer card with the cards stacked above it, and on the new-session page the hero around them. */
export const COMPOSER_STACK = COMPOSER_STACK_SELECTOR

/**
 * Hear each session the page switches to, once per change (D91). Shares the one
 * `beforePaint` body subscription with cached seats so per-session states
 * broadcast from a single read per batch (D40).
 *
 * @returns unsubscribe.
 */
export function observeSession(onChange: (sessionId: string | null) => void): () => void {
  const opening = sessionListeners.size === 0
  sessionListeners.add(onChange)
  if (opening) {
    ensureBodyWatch()
    sessionLast = readCurrentSessionId()
  }
  return () => {
    sessionListeners.delete(onChange)
    releaseBodyWatchIfUnused()
  }
}

/**
 * A card's toolbar row: the flex line under the input field, carrying the leading tools and the trailing model slot. The host gives it no stable hook, so the row is the card's own child that holds the model slot (D3).
 */
export function findComposerRowIn(card: Element): HTMLElement | null {
  const slot = findModelSlotIn(card)
  if (slot === null) return null
  for (let i = 0; i < card.children.length; i += 1) {
    const child = card.children[i]
    if (child.contains(slot)) return child as HTMLElement
  }
  return null
}
