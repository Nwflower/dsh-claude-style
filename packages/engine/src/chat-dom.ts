import { CHAT_FLOW_SELECTOR, FLOW_KIND_ATTRIBUTE, INBOX_ADMITTING_SELECTOR, MESSAGE_BUBBLE_SELECTOR, PENDING_STEERING_SELECTOR, STEERING_ROW_KIND, SUBMISSION_ECHO_SELECTOR, USER_ROW_KIND } from '@dsh-claude-style/contracts/dom'
import { resolveColour } from './colour'
import { findConversationScroller, registerSeatReset } from './host-seats'

/** Chat DOM helpers over host-owned literals (D3); skin-owned marks remain with their features. */
/** The keys that scroll the viewport; the same set the host reads. */
export const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

/** The host scroller, shared with `host-seats.ts` so every caller reads one cache (D9, D40). */
export const conversationScroller = findConversationScroller

/** Cache the column for stream frames; session replacement and teardown release it immediately. */
const columnCache = {
  element: null as HTMLElement | null,
  reset() { this.element = null },
}
registerSeatReset(columnCache)

export function conversationColumn() {
  const column = columnCache.element
  if (column === null || !column.isConnected) columnCache.element = document.querySelector<HTMLElement>(CHAT_FLOW_SELECTOR)
  return columnCache.element
}

/**
 * Detect the classic scrollbar by event target and `clientWidth` geometry.
 * Overlay scrollbars occupy no strip and therefore return false.
 */
export function isScrollbarStrip(container: Element, event: PointerEvent, target: EventTarget | null) {
  if (target !== container) return false
  const box = container.getBoundingClientRect()
  return event.clientX >= box.left + container.clientWidth
}

/** Host follow-off button sits beside the column's grandparent frame; return null if that shape is absent. */
export function findFollowTailButton() {
  const root = (() => {
    const column = conversationColumn()
    if (column === null || column.parentElement === null) return null
    return column.parentElement.parentElement
  })()
  if (root === null || root.nextElementSibling === null) return null
  return root.nextElementSibling.querySelector('button')
}

const flowKind = (kind: string) => `[${FLOW_KIND_ATTRIBUTE}="${kind}"]`
/** Settled and optimistic echo rows carry marks at different depths and need separate selectors. */
export const USER_ROW_SELECTOR = flowKind(USER_ROW_KIND)
export const CHAT_USER_ROW_SELECTOR = `${CHAT_FLOW_SELECTOR} ${USER_ROW_SELECTOR}`
export const SUBMISSION_ROW_SELECTOR = `${USER_ROW_SELECTOR}, ${SUBMISSION_ECHO_SELECTOR}`
/** Both faces inside the chat column, asked in one query. */
export const CHAT_ROW_SELECTOR = `${CHAT_USER_ROW_SELECTOR}, ${SUBMISSION_ECHO_SELECTOR}`
/** The reader's own message rows: a settled user row, or a steering message's row the turn took in. */
const CHAT_READER_ROW_SELECTOR = `${CHAT_USER_ROW_SELECTOR}, ${CHAT_FLOW_SELECTOR} ${flowKind(STEERING_ROW_KIND)}`
/** The bubble a steering message stands as until the turn takes it in; it carries no flow kind of its own. */
const CHAT_PENDING_STEERING_SELECTOR = `${CHAT_FLOW_SELECTOR} ${PENDING_STEERING_SELECTOR}`
/** The bubble an admitting inbox message stands as while the turn takes it in (DSH 0.4.1-alpha.1). */
const CHAT_INBOX_ADMITTING_SELECTOR = `${CHAT_FLOW_SELECTOR} ${INBOX_ADMITTING_SELECTOR}`
/** Every row the message fold reads: the reader's own messages, in both shapes the host mounts a steering message, admitting inbox messages, and the submission echo. */
export const CHAT_READER_MESSAGE_ROW_SELECTOR = `${CHAT_READER_ROW_SELECTOR}, ${CHAT_PENDING_STEERING_SELECTOR}, ${CHAT_INBOX_ADMITTING_SELECTOR}, ${SUBMISSION_ECHO_SELECTOR}`

/** Parse ordinary `rgb()` directly; resolve other CSS colour forms through a painted pixel (D97). */
export function colorParts(color: string) {
  const match = /^rgba?\(([^)]+)\)$/.exec(color.trim())
  if (match !== null) {
    const raw = match[1]
    if (raw === undefined) return null
    const parts = raw.split(',').map(part => Number.parseFloat(part))
    if (parts.length < 3 || parts.some(part => !Number.isFinite(part))) return null
    return parts
  }
  const painted = resolveColour(color)
  return painted === null ? null : [painted.red, painted.green, painted.blue, painted.alpha]
}

/** How opaque a computed colour is. An unreadable one counts as 0: an unknown colour is never taken for a fill. */
export function colorAlpha(color: string) {
  const parts = colorParts(color)
  if (parts === null) return 0
  return parts[3] ?? 1
}

/**
 * Prefer the host bubble mark. Without it, breadth-first descent finds the first painted element;
 * fixed depth is unsafe because echo and settled rows differ by a wrapper.
 */
export function userBubble(row: Element) {
  const marked = row.querySelector<HTMLElement>(MESSAGE_BUBBLE_SELECTOR)
  if (marked !== null) return marked
  const queue = Array.from(row.children)
  while (queue.length > 0) {
    const node = queue.shift()
    if (node === undefined) break
    if (node instanceof HTMLElement && colorAlpha(window.getComputedStyle(node).backgroundColor) > 0) return node
    for (const child of node.children) queue.push(child)
  }
  return null
}
