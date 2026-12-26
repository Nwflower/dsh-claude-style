import { subscribeMutations } from './bus'
import { conversationSession, observeSession } from './host'
import { skin } from './skin'
import { CHAT_RUNNING_SELECTOR, COMPOSER_SELECTOR, CONVERSATION_SCROLL_SELECTOR, FOLLOW_THRESHOLD_PX, PROCESS_BODY_SELECTOR, SIDEBAR_SLOT_SELECTOR, STREAMING_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { SCROLL_KEYS, SUBMISSION_ROW_SELECTOR, conversationScroller, findFollowTailButton, isScrollbarStrip } from './chat-dom'
import { SCROLL_EASE_LEAD_PX, easeScroll, isScrollEasing, scrollEasePosition, scrollEnd, stopAllScrollEases, stopScrollEase } from './scroll-ease'

export { SCROLL_EASE_LEAD_PX }

/** Only jumps and process catch-up run a spring. The host pins streaming content (D40, D116). */
type EaseSource = 'jump' | 'process'
export type ScrollSource = EaseSource | 'fold' | 'reader' | 'composer'

/** How close to a process body's end the reader has to come for his hold on it to end. */
const PROCESS_RELEASE_THRESHOLD_PX = 4
/**
 * How long the stream slide stands down after a submission arrives: the host's jump to a message just sent is deliberate, and its echo row (SUBMISSION_ROW_SELECTOR, chat-dom.ts) is swapped for the real one about a second later, which moves the position again.
 */
const SUBMISSION_HOLD_MS = 1200
/** How many times a hand-back looks again; the host may turn its follow off a beat later. */
const FOLLOW_LOOK_ROUNDS = 5
/** The gap between two looks; five of them cover the host's 500 ms sampling window. */
const FOLLOW_LOOK_INTERVAL_MS = 100

/** The reader's intent events: a process body reads all but beforematch, and "moved since" reads only the four that move a position. */
const INTENT_TYPES = ['wheel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'pointerdown', 'keydown', 'beforematch']
const MOVING_INTENT_TYPES = new Set(['wheel', 'touchstart', 'pointerdown', 'keydown'])
/** Scroll keys that move away from the conversation's tail; Shift+Space joins them. */
const UPWARD_SCROLL_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])
/** Subtrees whose mutations are streaming tokens or sidebar chrome, never a user submission row. */
const NON_SUBMISSION_SUBTREE = `${SIDEBAR_SLOT_SELECTOR}, ${STREAMING_SELECTOR}, ${CHAT_RUNNING_SELECTOR}`
/** The two ends of a touch drag: the finger leaves the screen, and the drag's aim decides the hold. */
const TOUCH_END_TYPES = new Set(['touchend', 'touchcancel'])

/** Whether an event is the reader taking the scroll over: a pointer or key inside the composer is him typing, and of the keys only the ones that scroll the viewport count. */
function isReaderScrollIntent(event: Event) {
  const target = event.target
  if (target instanceof Element && target.closest(COMPOSER_SELECTOR) !== null) return false
  if (event.type !== 'keydown') return true
  return event instanceof KeyboardEvent && SCROLL_KEYS.has(event.key)
}

/** The source of the ease running on each container, stale once the spring has let go. A WeakMap because a spring that arrives on its own never asks again, and a Map would hold the container and its conversation subtree for the life of the page. */
const easeSources = new WeakMap<Element, EaseSource>()

interface ReaderHold {
  /** Host writes to the tail never replace the reader's position or advance its revision. */
  position: number
  revision: number
  /** The previous scroll range distinguishes growth from a return to the tail. */
  floor: number
  towardEnd: boolean
}

/** Per session (D91). A detached container cannot send the scroll that ends its hold. */
const held = new Map<Element, ReaderHold>()
let nextReaderRevision = 1
/** The conversation scrollers carrying the hold mark, so leaving the owner can take every one off again. */
const markedScrollers = new Set<Element>()
let lastMovingIntentAt = 0
/** The vertical reading the current touch drag last reported: touchstart's reading is its origin, and each touchmove's travel aims the hold. */
let touchContactY: number | null = null
/** The container whose scrollbar strip is currently pressed; direction follows actual scroll travel until release. */
let scrollbarDrag: Element | null = null

/**
 * Whether an event is a touch contact. A browser with its touch events off defines no TouchEvent constructor (desktop Firefox decides by a preference and by the hardware it finds), and naming the constructor there throws before the wheel, key or press that arrived is recorded as the reader's hold; with no constructor no event is a touch.
 */
function isTouchEvent(event: Event): event is TouchEvent {
  return typeof TouchEvent !== 'undefined' && event instanceof TouchEvent
}

/** The contact's vertical reading, or null when the event carries none. */
function contactY(event: TouchEvent): number | null {
  const contact = event.changedTouches[0]
  return contact === undefined ? null : contact.clientY
}
/** Until this moment the stream slide stands down: the reader's own message just arrived. */
let submissionHoldUntil = 0
/** How many features use the owner; its listeners live while one does. */
let members = 0
/** Bumped when the owner's listeners go: work begun by one installation ends with it. */
let ownerGeneration = 0
let stopSubmissionWatch: (() => void) | null = null
let stopSessionWatch: (() => void) | null = null

function clearHolds(scope: 'detached' | 'session') {
  for (const container of held.keys()) {
    if (scope === 'session' || !container.isConnected) held.delete(container)
  }
  for (const scroller of markedScrollers) {
    if (scope === 'detached' && scroller.isConnected) continue
    scroller.removeAttribute(skin().readerHold)
    markedScrollers.delete(scroller)
  }
}

/** Publish the hold on the container's conversation scroller, where the waiting line's pin hangs (chat-wait.css); a flip there invalidates the conversation's subtree rather than the document (D9). A held container with no conversation scroller above it marks nothing. */
function syncHoldMark(container: Element) {
  clearHolds('detached')
  const scroller = container.closest(CONVERSATION_SCROLL_SELECTOR)
  if (scroller === null) return
  let anyHeld = false
  for (const candidate of held.keys()) {
    if (candidate === scroller || scroller.contains(candidate)) {
      anyHeld = true
      break
    }
  }
  if (anyHeld) {
    scroller.setAttribute(skin().readerHold, '')
    markedScrollers.add(scroller)
    return
  }
  scroller.removeAttribute(skin().readerHold)
  markedScrollers.delete(scroller)
}

function floorOf(container: Element) {
  return Math.max(0, scrollEnd(container))
}

function takeHold(container: Element, direction: boolean | null, touchAim: boolean | null = null) {
  const hold = held.get(container)
  if (hold !== undefined) {
    hold.towardEnd = direction ?? touchAim ?? hold.towardEnd
    if (direction) hold.floor = floorOf(container)
    return
  }
  held.set(container, {
    position: container.scrollTop,
    revision: nextReaderRevision++,
    floor: floorOf(container),
    towardEnd: direction ?? false,
  })
  syncHoldMark(container)
}

function runningSource(container: Element) {
  if (!isScrollEasing(container)) {
    easeSources.delete(container)
    return undefined
  }
  return easeSources.get(container)
}

/** Whether `source` may move `container` now. */
function claim(container: Element, source: ScrollSource) {
  claimConversation()
  if (source !== 'jump' && runningSource(container) === 'jump') return false
  if (source === 'composer' || source === 'process') return !readerHolds(container)
  return true
}

/** The reader's chosen position, or null while that container is not held. */
export function readerScrollPosition(container: Element): number | null {
  return held.get(container)?.position ?? null
}

/** The held position's revision: a growth consumer can tell new travel from an old record. */
export function readerScrollRevision(container: Element): number {
  return held.get(container)?.revision ?? 0
}

function releaseThreshold(container: Element) {
  return container.matches(PROCESS_BODY_SELECTOR) ? PROCESS_RELEASE_THRESHOLD_PX : FOLLOW_THRESHOLD_PX
}

/** The floor grew while the reader's last position still sat beyond the release band. */
function isHostGrowthPin(container: Element, hold: ReaderHold, floor: number, threshold: number) {
  if (scrollbarDrag === container || floor - container.scrollTop > 0.5) return false
  return floor > hold.floor + 0.5 && hold.floor - hold.position > threshold
}

export function readerHolds(container: Element) {
  const hold = held.get(container)
  if (hold === undefined) return false
  // Only a move toward the end can end a hold, so a hold without one is
  // answered without reading the position: every following source asks on
  // every frame it runs, and a reading taken after the host's writes is a
  // layout pass over the whole page (D9).
  if (!hold.towardEnd) return true
  const threshold = releaseThreshold(container)
  const floor = floorOf(container)
  if (floor - container.scrollTop > threshold) return true
  if (isHostGrowthPin(container, hold, floor, threshold)) {
    hold.towardEnd = false
    hold.floor = floor
    return true
  }
  releaseReader(container)
  return false
}

/** End the reader's hold on a container that no longer shows its own position (a folded body). */
export function releaseReader(container: Element) {
  if (held.delete(container)) syncHoldMark(container)
}

/**
 * Settle a hold the reader's drag has carried back to the end, and hand the conversation's follow back with it: the end of a drag sends no scroll of its own, and the host's follow then comes back only from a scroll landing at the end or from its back-to-end button.
 */
function releaseAtTail(container: Element) {
  if (readerHolds(container)) return
  if (!container.matches(CONVERSATION_SCROLL_SELECTOR)) return
  // The hand-back in flight gives up where the reader takes the container
  // again, and where the owner has been left: it outlives the frame it began in.
  const generation = ownerGeneration
  handBackFollow({ stillWanted: () => generation === ownerGeneration && !held.has(container) })
}

/**
 * Take the reader's hold on a container without an intent event: a jump to a turn he picked is him choosing where to read, so the following sources stand down until his move toward the end or a position already at the end ends it.
 * @param container - the container the reader is now reading.
 */
export function holdReader(container: Element) {
  takeHold(container, false)
}

/** Whether the reader made a moving intent anywhere after `since` (a performance.now() reading). */
export function readerMovedSince(since: number) {
  return lastMovingIntentAt > since
}

/** Whether the stream slide (features/chat-follow/chat-follow.ts) stands down for the reader's own message right now. */
export function submissionHolds() {
  return performance.now() < submissionHoldUntil
}

/** Per session: the id last claimed; observeSession releases its holds on a switch (D91). */
let sessionId: string | null = null

/** Per-session holds, gestures and submission pauses end even while old DOM stays mounted (D91). */
function releaseSession() {
  ownerGeneration += 1
  submissionHoldUntil = 0
  touchContactY = null
  stopAllScrollEases()
  clearHolds('session')
  if (scrollbarDrag !== null) endScrollbarDrag()
}

/**
 * Note which conversation the owner is working in, and drop what belonged to the previous one: the submission hold is armed by the rows a conversation renders, so left standing it would hold the stream slide down over the history the new conversation opens.
 */
function claimConversation() {
  const next = conversationSession()
  if (next === sessionId) return
  sessionId = next
  releaseSession()
}

/**
 * Whether an intent is the reader's move in the conversation: inside its scroller, or a key pressed with nothing else focused. A press or wheel anywhere else moves something else, and taken as a hold it would stop the follow and leave every following source reading the position each frame.
 */
function intentReaches(scroller: Element, event: Event) {
  const target = event.target
  if (event.type === 'keydown') return target === document.body || target === document.documentElement || (target instanceof Node && scroller.contains(target))
  return target instanceof Node && scroller.contains(target)
}

/**
 * Whether an event is the reader asking for the conversation's end through the
 * host's back-to-end button, the one it renders only while its follow is off:
 * the primary press, the first touch of a tap, or the key that presses it.
 */
function answersFollowTail(event: Event, target: EventTarget | null) {
  if (!(target instanceof Element) || target.closest('button') === null) return false
  const button = findFollowTailButton()
  if (button === null || !button.contains(target)) return false
  if (event.type === 'pointerdown') return !(event instanceof PointerEvent) || event.button === 0
  if (event.type === 'touchstart') return true
  return event instanceof KeyboardEvent && (event.key === 'Enter' || event.key === ' ')
}

function noteIntent(event: Event) {
  const target = event.target
  // A press or tap on the host's back-to-end button is the reader's own move
  // toward the end, and it ends the hold here rather than at the arrival: the
  // host's jump is the write that brings the position to the end, and growth
  // landing between the press and that jump reads to noteScroll as the host
  // pinning the end, which keeps a hold alive and lets the follow feature put the
  // held position back on the next growth (holdGrowth, features/chat-follow). A
  // tap's touchstart would otherwise take a hold of its own.
  if (answersFollowTail(event, target)) {
    const scroller = conversationScroller()
    if (scroller !== null) releaseReader(scroller)
    return
  }
  if (!isReaderScrollIntent(event)) return
  const moving = MOVING_INTENT_TYPES.has(event.type)
  if (moving) lastMovingIntentAt = performance.now()
  // The finger left the screen: the drag it ends is aimed already, so this
  // settles holds and takes no new one. Read before the branches below, which
  // would otherwise hold a reader who is leaving.
  if (TOUCH_END_TYPES.has(event.type)) {
    touchContactY = null
    for (const container of [...held.keys()]) releaseAtTail(container)
    return
  }
  // Direction follows the gesture itself: wheel delta, scroll key polarity, or
  // actual scroll travel under a scrollbar drag. Upward keys, beforematch and
  // scrollbar presses start aimed away so the first scroll step never drops the hold.
  let towardEnd = true
  if (event instanceof WheelEvent) {
    // Pure horizontal scrolling across wide code/tables does not signal vertical release.
    if (event.deltaY === 0 && event.deltaX !== 0) return
    towardEnd = event.deltaY >= 0
  }
  else if (event instanceof KeyboardEvent) towardEnd = !(UPWARD_SCROLL_KEYS.has(event.key) || (event.key === ' ' && event.shiftKey))
  else if (event.type === 'pointerdown' || event.type === 'beforematch') towardEnd = false

  let touchAim: boolean | null = null
  if (isTouchEvent(event)) {
    const y = contactY(event)
    if (event.type === 'touchstart') {
      touchContactY = y
      towardEnd = false
    } else if (y !== null) {
      if (touchContactY !== null && y !== touchContactY) touchAim = y < touchContactY
      touchContactY = y
    }
  }
  const isScrollPointer = (container: Element) =>
    event.type !== 'pointerdown'
    || (event instanceof PointerEvent && (isScrollbarStrip(container, event, target) || event.button === 1))

  const direction = moving ? towardEnd : null
  if (event.type !== 'touchmove' || touchAim !== null) {
    const scroller = conversationScroller()
    claimConversation()
    if (touchAim !== null) {
      const hold = scroller && held.get(scroller)
      if (hold) hold.towardEnd = touchAim
    } else if (scroller !== null && intentReaches(scroller, event) && isScrollPointer(scroller) && scrollEnd(scroller) > 0) {
      if (event.type === 'pointerdown') beginScrollbarDrag(scroller)
      takeHold(scroller, direction)
    }
  }
  if (event.type === 'beforematch') return
  if (!(target instanceof Element)) return
  const body = target.closest(PROCESS_BODY_SELECTOR)
  if (body === null) return
  if (!isScrollPointer(body)) return
  if (event.type === 'keydown' && event.defaultPrevented) return
  if (event.type === 'pointerdown') beginScrollbarDrag(body)
  takeHold(body, direction, touchAim)
}

function endScrollbarDrag() {
  const dragged = scrollbarDrag
  scrollbarDrag = null
  document.removeEventListener('pointerup', endScrollbarDrag, true)
  document.removeEventListener('pointercancel', endScrollbarDrag, true)
  window.removeEventListener('blur', endScrollbarDrag)
  if (dragged !== null && held.has(dragged)) releaseAtTail(dragged)
}

function beginScrollbarDrag(container: Element) {
  scrollbarDrag = container
  document.addEventListener('pointerup', endScrollbarDrag, true)
  document.addEventListener('pointercancel', endScrollbarDrag, true)
  window.addEventListener('blur', endScrollbarDrag)
}

/** Release a held container as it comes back to its end, before growth can move the end away again, and hand a released conversation back to the host's follow. */
function noteScroll(event: Event) {
  const target = event.target
  if (!(target instanceof Element)) return
  const hold = held.get(target)
  if (hold === undefined) return
  const floor = floorOf(target)
  const top = target.scrollTop
  if (scrollbarDrag === target && Math.abs(top - hold.position) > 0.5) {
    hold.towardEnd = top > hold.position
  }
  if (floor - top > 0.5) {
    if (hold.position !== top) hold.revision = nextReaderRevision++
    hold.position = top
    hold.floor = floor
  } else if (isHostGrowthPin(target, hold, floor, releaseThreshold(target))) {
    return
  }
  releaseAtTail(target)
}

function hasSubmissionNode(nodes: NodeList) {
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]
    if (!(node instanceof Element)) continue
    if (node.matches(SUBMISSION_ROW_SELECTOR)) return true
    if (node.childElementCount > 0 && node.querySelector(SUBMISSION_ROW_SELECTOR) !== null) return true
  }
  return false
}

function noteSubmission(records: MutationRecord[]) {
  let lastTarget: Element | null = null
  let lastSkipped = false
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]
    if (record.addedNodes.length === 0 && record.removedNodes.length === 0) continue
    const target = record.target
    if (target instanceof Element) {
      if (target !== lastTarget) {
        lastTarget = target
        lastSkipped = target.closest(NON_SUBMISSION_SUBTREE) !== null
      }
      if (lastSkipped) continue
    }
    if (hasSubmissionNode(record.addedNodes) || hasSubmissionNode(record.removedNodes)) {
      submissionHoldUntil = performance.now() + SUBMISSION_HOLD_MS
      // The reader's own message takes the conversation to its end, so the hold
      // on the history they were reading ends with the send and the host's jump
      // stands (holdGrowth, features/chat-follow).
      const scroller = conversationScroller()
      if (scroller !== null) releaseReader(scroller)
      return
    }
  }
}

/**
 * Use the owner while a feature is installed: its intent, scroll and
 * submission watches live while any feature does.
 * @returns leave.
 */
export function joinScrollOwner() {
  members += 1
  if (members === 1) {
    sessionId = conversationSession()
    stopSessionWatch = observeSession(() => claimConversation())
    for (const type of INTENT_TYPES) document.addEventListener(type, noteIntent, { capture: true, passive: true })
    window.addEventListener('scroll', noteScroll, { capture: true, passive: true })
    stopSubmissionWatch = subscribeMutations(document.body, { childList: true, subtree: true, skipQuiet: true }, noteSubmission)
  }
  let left = false
  return () => {
    if (left) return
    left = true
    members -= 1
    if (members > 0) return
    for (const type of INTENT_TYPES) document.removeEventListener(type, noteIntent, true)
    window.removeEventListener('scroll', noteScroll, true)
    if (stopSubmissionWatch !== null) stopSubmissionWatch()
    stopSubmissionWatch = null
    stopSessionWatch?.()
    stopSessionWatch = null
    releaseSession()
    sessionId = null
  }
}

export function writeScroll(container: Element, value: number, source: ScrollSource) {
  if (!claim(container, source)) return false
  stopScrollEase(container)
  container.scrollTop = value
  return true
}

/**
 * Walk a container's position toward a destination on the spring, replacing
 * the ease running there.
 * @param destination - asked every frame: the position wanted now.
 * @param wanted - asked every frame; false ends the ease where it is.
 * @param lead - the longest stretch glided (packages/engine/src/scroll-ease.ts).
 * @returns whether the request was carried out.
 */
export function easeScrollFor(container: Element, source: EaseSource, destination: (element: Element, end: number) => number, wanted: () => boolean, lead = SCROLL_EASE_LEAD_PX) {
  if (!claim(container, source)) return false
  if (skin().motionReduced()) {
    stopScrollEase(container)
    container.scrollTop = destination(container, scrollEnd(container))
    return true
  }
  easeScroll(container, destination, () => wanted() && (source === 'jump' || !readerHolds(container)), lead)
  easeSources.set(container, source)
  return true
}

/** Walk a container's position to its end, wherever the end goes. */
export function easeScrollToEndFor(container: Element, source: EaseSource, wanted: () => boolean) {
  return easeScrollFor(container, source, (_element, end) => end, wanted)
}

/** End the ease running on a container, when it serves `source` (or whichever source, without one). */
export function stopScrollFor(container: Element, source?: EaseSource) {
  const running = runningSource(container)
  if (running === undefined) return
  if (source !== undefined && running !== source) return
  stopScrollEase(container)
  easeSources.delete(container)
}

/** The position the ease last wrote on a container, or null while none runs there. */
export function scrollPositionFor(container: Element) {
  return scrollEasePosition(container)
}

/**
 * Hand the conversation back to the host's own follow, lighting it up again when it is off. The host turns its follow off on any write inside its 500 ms sampling window and leaves one way back: the back-to-end button it renders only while off. The hand-back stands the follow up from the end the reader is already at: the button click covers the start of an execution, when there is no scrollbar and no scroll event, and the looks in between cover the host turning its follow off a beat late.
 * @param options - stillWanted is asked before every look; onSettled runs once the round is over.
 */
export function handBackFollow(options?: { stillWanted?: () => boolean, onSettled?: () => void }) {
  const generation = ownerGeneration
  const stillWanted = () => generation === ownerGeneration && (options?.stillWanted?.() ?? true)
  const onSettled = options?.onSettled ?? null
  const scroller = conversationScroller()
  if (scroller === null) {
    if (onSettled !== null) onSettled()
    return
  }
  // A position above the end is where the reader reads, and the end standing
  // above it is no sign of a follow that fell behind: the host restores the
  // saved position of a conversation inside the last screen whenever the reader
  // returns to it, and walking that place to the end would move what he went
  // back to read (D40 leaves the move to the reader). The hand-back stands the
  // follow up from the end; a reader above it keeps the host's button to come
  // down himself.
  if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 0.5) {
    if (onSettled !== null) onSettled()
    return
  }
  let rounds = 0
  const look = () => {
    if (!stillWanted() || rounds >= FOLLOW_LOOK_ROUNDS) {
      if (onSettled !== null) onSettled()
      return
    }
    rounds += 1
    // A position still easing is not one to press over: the host's own jump
    // would drop the ease before its curve had carried the position anywhere.
    if (isScrollEasing(scroller)) {
      window.setTimeout(look, FOLLOW_LOOK_INTERVAL_MS)
      return
    }
    // A pinned position does not mean the follow is back: the settlement may
    // switch it off a beat later, and after that only the button brings it
    // back. The button stands on the page only while the follow is off, so
    // finding one is the reading.
    const button = findFollowTailButton()
    if (button !== null) {
      button.click()
      if (onSettled !== null) onSettled()
      return
    }
    window.setTimeout(look, FOLLOW_LOOK_INTERVAL_MS)
  }
  window.setTimeout(look, FOLLOW_LOOK_INTERVAL_MS)
}
