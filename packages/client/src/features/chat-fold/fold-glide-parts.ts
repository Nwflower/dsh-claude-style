import { requestFrame } from '@dsh-claude-style/engine/frame'
import { CHAT_ROLLING_ATTR } from '../../constants'
import { CONVERSATION_SCROLL_SELECTOR, DISCLOSURE_EXPANDABLE_SELECTOR, DISCLOSURE_HEADER_SELECTOR, DISCLOSURE_ROW_SELECTOR, FOLD_TOGGLE_SELECTOR, FOLLOW_THRESHOLD_PX, PROCESS_BODY_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { handBackFollow, readerMovedSince } from '@dsh-claude-style/engine/scroll-owner'
import { motionMs } from '../../shared/motion'
import { inPagePixels } from '../../shared/page-zoom'

/** Longest roll: the movement token shared with the sliding highlight (D9). */
export const FOLD_ROLL_MS = motionMs('--dsh-claude-duration-move')
/** Shortest roll: the reveal token content carries as it enters the chat area (D9). */
const FOLD_ROLL_MIN_MS = motionMs('--dsh-claude-duration-reveal')
/** Visible travel at which the roll keeps the movement token's full duration; taller folds stay at the ceiling. */
const FOLD_ROLL_REFERENCE_PX = 400
/** Reserve time for offscreen height so the visible and offscreen stretches meet without a jump. */
export const FOLD_VISIBLE_SHARE = 0.9
/** An intent older than this is no longer trustworthy (no layout change followed, or it came from elsewhere). */
export const FOLD_INTENT_TTL_MS = 500
export { FOLD_SKIPPED_CONTROL_SELECTOR, FOLD_TOGGLE_SELECTOR } from '@dsh-claude-style/contracts/dom'
/** Popup controls (menus, dialogs, lists): they open no folding body, so the whole module skips them. */
export const FOLD_POPUP_SELECTOR = '[aria-haspopup]'
/** How many frames to wait at most for React to take the collapse before the shutdown animation is withdrawn. */
export const FOLD_SHUT_CONFIRM_FRAMES = 3
/** After the door lands, "the position belongs to the animation" is counted this much longer, so the settle frame does not meet the follow guard. */
export const FOLD_BUSY_GRACE_MS = 50

/** Until when the position belongs to the animation. */
export let chatFoldBusyUntil = 0

/** Host follow waits while height animation owns the scroll position. */
export function isChatFoldBusy() {
  return performance.now() < chatFoldBusyUntil
}

/**
 * The roll's duration grows with the visible travel under a square-root curve:
 * short bodies finish sooner, while a body that shows at least the reference
 * travel keeps the movement token's full duration. The reveal token is the floor.
 */
export function foldRollMs(visibleTravel: number) {
  const scaled = FOLD_ROLL_MS * Math.sqrt(Math.max(0, visibleTravel) / FOLD_ROLL_REFERENCE_PX)
  return Math.round(Math.min(FOLD_ROLL_MS, Math.max(FOLD_ROLL_MIN_MS, scaled)))
}

/** Reserve a stretch in which the position belongs to the animation. */
export function markChatFoldBusy(durationMs = FOLD_ROLL_MS) {
  chatFoldBusyUntil = Math.max(chatFoldBusyUntil, performance.now() + durationMs + FOLD_BUSY_GRACE_MS)
}

/** Measure visible travel through every clipping ancestor so tall content does not animate at full-height speed. */
export function foldVisibleReach(element: Element) {
  const rect = element.getBoundingClientRect()
  let bottom = Math.min(rect.bottom, window.innerHeight)
  // Every clipping ancestor can narrow the visible range further, so the
  // whole chain is walked; an ancestor whose overflow is visible clips
  // nothing and is skipped. getComputedStyle is not wasted here — the element
  // has just been inserted, and its styles have to be resolved anyway.
  for (let ancestor = element.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
    const style = window.getComputedStyle(ancestor)
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
    bottom = Math.min(bottom, ancestor.getBoundingClientRect().bottom)
  }
  return inPagePixels(Math.max(0, Math.min(rect.height, bottom - rect.top)))
}

/**
 * The fold control a press on `target` works: an expandable DisclosureRow
 * (whole-row button or its inner leading `[aria-expanded]` button), or any
 * other control carrying `aria-expanded`. Non-expandable open DisclosureRows
 * (such as Verbose-mode ProgramCallRow from 0.2.3-alpha.4 onward) return null.
 */
export function foldControlAt(target: Element) {
  const disclosure = target.closest<HTMLElement>(DISCLOSURE_ROW_SELECTOR)
  if (disclosure !== null) {
    if (disclosure.hasAttribute('aria-expanded') || disclosure.matches(DISCLOSURE_EXPANDABLE_SELECTOR) || disclosure.tagName === 'BUTTON') {
      return disclosure
    }
    const toggle = target.closest<HTMLElement>(FOLD_TOGGLE_SELECTOR)
    return toggle !== null && disclosure.contains(toggle) ? toggle : null
  }
  return target.closest<HTMLElement>(FOLD_TOGGLE_SELECTOR)
}

/* Prefer aria-controls; useId values can contain colons. Without it, support both the sibling-body
   and wrapped-header host shapes, including an inner leading toggle button when `expandOnRowClick`
   is false. Process headers are handled separately because they animate the root. */
export function foldExpandedBody(control: Element) {
  const controls = control.getAttribute('aria-controls')
  if (controls !== null) {
    const target = document.getElementById(controls)
    return target instanceof HTMLElement ? target : null
  }
  const row = control.matches(DISCLOSURE_ROW_SELECTOR) ? control : control.closest(DISCLOSURE_ROW_SELECTOR) ?? control
  const wrapper = row.parentElement
  const header = wrapper !== null && row.matches(DISCLOSURE_ROW_SELECTOR) && wrapper.matches(DISCLOSURE_HEADER_SELECTOR) ? wrapper : row
  const family = header.parentElement
  const last = family === null ? null : family.lastElementChild
  if (!(last instanceof HTMLElement) || last === header) return null
  if (!last.contains(header)) return last
  const inner = last.lastElementChild
  return inner instanceof HTMLElement && inner !== row ? inner : null
}

/** Only ProcessGroupHeader uses aria-controls for the group body; member rows must not match via closest(). */
export function foldProcessBody(control: Element) {
  const controls = control.getAttribute('aria-controls')
  if (controls === null) return null
  const target = document.getElementById(controls)
  return target instanceof HTMLElement && target.matches(PROCESS_BODY_SELECTOR) ? target : null
}

export function foldControlAtBottom(control: Element) {
  const scroller = control.closest(CONVERSATION_SCROLL_SELECTOR)
  // No scroller in reach counts as "not at the bottom".
  if (scroller === null) return false
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= FOLLOW_THRESHOLD_PX
}

/** Record reader scroll events during the fold; composer input events do not count as scrolling. */
export function foldWatchReader(atBottom: boolean) {
  const since = performance.now()
  return { atBottom, moved: () => readerMovedSince(since) }
}

export type FoldWatch = ReturnType<typeof foldWatchReader>

/** Hand follow back only when the reader started at the bottom and has not scrolled since. */
export function foldHandBackFollow(watch: FoldWatch) {
  if (!watch.atBottom) return
  // He took the scroll over himself in between: the hand-back is void.
  handBackFollow({ stillWanted: () => !watch.moved() })
}

/** Wait for the actual animation when present; otherwise use the longest roll. */
export function foldSettleAfter(watch: FoldWatch, roll?: Animation | null) {
  if (roll === null || roll === undefined) {
    const timer = window.setTimeout(() => {
      foldHandBackFollow(watch)
    }, FOLD_ROLL_MS)
    return () => { window.clearTimeout(timer) }
  }
  // A settle an ended generation should not make is dropped rather than left:
  // the hand-back walks the position and presses the host's own button.
  let stopped = false
  const settle = () => {
    if (stopped) return
    foldHandBackFollow(watch)
  }
  roll.finished.then(settle, settle)
  return () => { stopped = true }
}

/** fill:forwards pins the final height; wait for React's collapse before cancelling to avoid a full-height jump. */
export function foldConfirmCollapsed(settled: () => boolean, done: () => void) {
  let stopped = false
  let cancelLook: (() => void) | null = null
  let tries = 0
  const step = () => {
    cancelLook = null
    if (stopped) return
    if (settled() || tries >= FOLD_SHUT_CONFIRM_FRAMES) {
      done()
      return
    }
    tries += 1
    cancelLook = requestFrame({ write: step })
  }
  step()
  return () => {
    stopped = true
    if (cancelLook !== null) cancelLook()
    cancelLook = null
  }
}

/** Return prior inline styles and mark with the clip setup so either direction restores all of them. */
export function foldBeginHeightClip(target: HTMLElement) {
  const previousOverflow = target.style.overflow
  const previousBoxSizing = target.style.boxSizing
  target.style.overflow = 'hidden'
  target.style.boxSizing = 'border-box'
  target.setAttribute(CHAT_ROLLING_ATTR, '')
  return () => {
    target.style.overflow = previousOverflow
    target.style.boxSizing = previousBoxSizing
    target.removeAttribute(CHAT_ROLLING_ATTR)
  }
}
