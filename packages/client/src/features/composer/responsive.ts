import {
  COMPOSER_CONTROLS_SELECTOR, COMPOSER_TRAILING_SELECTOR as TRAILING, COMPOSER_VARIANT_ATTRIBUTE,
  DEDICATED_MOBILE_SELECTOR, MOBILE_COMPOSER_CONTROLS_ATTRIBUTE, MOBILE_COMPOSER_ROW_ATTRIBUTE,
  MOBILE_COMPOSER_TOOLS_ATTRIBUTE, MOBILE_COMPOSER_TRAILING_ATTRIBUTE, MODEL_SLOT_SELECTOR,
  PHASE_ATTRIBUTE, SIDEBAR_CHAT_SELECTOR,
} from '@dsh-claude-style/contracts/dom'
import { HOLDS_ATTR } from '../../constants'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { observeSize, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { setAttributeIfChanged } from '@dsh-claude-style/engine/dom'
import { findMainConversationFrame } from '@dsh-claude-style/engine/host'

const TOOLBAR = 'data-dsh-claude-composer-toolbar'
const TRAILING_OVERFLOW = 'data-dsh-claude-composer-trailing-overflow'
const LAYOUT = 'data-dsh-claude-composer-layout'
const FRAME = 'data-dsh-claude-composer-frame'
const HEIGHT = '--dsh-claude-composer-toolbar-height'
const TRAILING_MIN = '--dsh-claude-composer-trailing-min'
const MOBILE_FIT = '--dsh-claude-composer-mobile-fit'
const LABEL_NATURAL = '--dsh-claude-model-label-natural'
const TOOLS = '[data-dsh-claude-part~="tools"]'
const MOBILE_OWNER = 'dsh-claude-style'
type MobileAttribute = typeof MOBILE_COMPOSER_ROW_ATTRIBUTE | typeof MOBILE_COMPOSER_TOOLS_ATTRIBUTE
  | typeof MOBILE_COMPOSER_TRAILING_ATTRIBUTE | typeof MOBILE_COMPOSER_CONTROLS_ATTRIBUTE
const HOST_MODEL_ROOT = `${MODEL_SLOT_SELECTOR} > [data-dsh-claude-part~="host-root"]`
const HOST_MODEL_TRIGGER = `${HOST_MODEL_ROOT} > [data-dsh-claude-part~="trigger"]`
const MODEL_FLEX = `${COMPOSER_CONTROLS_SELECTOR}, .dsh-claude-model-seat, .dsh-claude-model-seat-model, .dsh-claude-model-btn, ${HOST_MODEL_ROOT}, ${HOST_MODEL_TRIGGER}`
const MODEL_LABEL = `.dsh-claude-model-btn-label, ${HOST_MODEL_TRIGGER} > [data-dsh-claude-part~="trigger-label"]`

function number(value: string) {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** The label's own text width; the hidden sizer already measures a swap's widest wording. */
function labelTextWidth(element: HTMLElement): number {
  const sizer = element.querySelector<HTMLElement>('.dsh-claude-swap-sizer')
  if (sizer !== null) return sizer.getBoundingClientRect().width
  const range = document.createRange()
  range.selectNodeContents(element)
  return range.getBoundingClientRect().width
}

function horizontalMargins({ element, style }: FlexItem) {
  // D40: the trailing cluster's auto inline start absorbs the previous frame's
  // spare space. Its resolved pixels cannot also enter the minimum that lays it out.
  if (element.matches(`${TRAILING} > :nth-child(2)`)) {
    const start = element.computedStyleMap?.().get('margin-inline-start')
    if (start === undefined || start.toString() === 'auto') return number(style.marginInlineEnd)
  }
  return number(style.marginLeft) + number(style.marginRight)
}

function horizontalInsets(style: CSSStyleDeclaration) {
  return number(style.paddingLeft) + number(style.paddingRight) + number(style.borderLeftWidth) + number(style.borderRightWidth)
}

interface FlexItem {
  element: HTMLElement
  style: CSSStyleDeclaration
}

/** The children that really take a flex seat; slot anchors themselves draw no box. */
function flexItems(container: HTMLElement): FlexItem[] {
  const items: FlexItem[] = []
  for (let child = container.firstElementChild; child !== null; child = child.nextElementSibling) {
    if (!(child instanceof HTMLElement)) continue
    const style = getComputedStyle(child)
    if (style.display === 'none' || style.position === 'absolute' || style.position === 'fixed') continue
    if (style.display === 'contents') items.push(...flexItems(child))
    else items.push({ element: child, style })
  }
  return items
}

/** The label can shrink; every remaining item contributes its usable width. */
function minimumItemWidth(item: FlexItem, state: { sawLabel: boolean; mobile: boolean }): number {
  const { element, style } = item
  const margins = horizontalMargins(item)
  const minimum = number(style.minWidth)
  if (element.matches(MODEL_LABEL)) {
    state.sawLabel = true
    const cap = style.minWidth.startsWith('min(') ? number(style.minWidth.slice(4)) : minimum
    const width = state.mobile ? labelTextWidth(element) : element.getBoundingClientRect().width
    const floor = Math.min(cap, width) + (style.boxSizing === 'border-box' ? 0 : horizontalInsets(style))
    return floor + margins
  }
  if (element.matches(MODEL_FLEX)) {
    const contents = minimumFlexWidth(element, state, style)
    const floor = minimum + (style.boxSizing === 'border-box' ? 0 : horizontalInsets(style))
    return (state.mobile ? Math.max(contents, floor) : contents) + margins
  }
  return element.getBoundingClientRect().width + margins
}

function minimumFlexWidth(container: HTMLElement, state: { sawLabel: boolean; mobile: boolean }, style = getComputedStyle(container)): number {
  const items = flexItems(container)
  const gap = number(style.columnGap) * Math.max(0, items.length - 1)
  return horizontalInsets(style) + gap + items.reduce((sum, item) => sum + minimumItemWidth(item, state), 0)
}

/** On the dedicated page, every themed toolbar can wrap at its fixed-control floor. */
function composerTrailingMinimum(card: HTMLElement, row: HTMLElement, mobile: boolean): number | null {
  const held = (card.getAttribute(HOLDS_ATTR) ?? '').split(/\s+/).includes('composer-right-filled')
  if (!held && !mobile) return null
  const trailing = row.querySelector<HTMLElement>(TRAILING)
  if (trailing === null) return null
  const state = { sawLabel: false, mobile }
  const width = Math.ceil(minimumFlexWidth(trailing, state))
  return state.sawLabel || mobile ? width : null
}

/**
 * Mobile finds the toolbar after a direct scrollport. With DSH's draft wrapper
 * its 44px targets and wrapping rules lose their hooks. Supply only the layout
 * attributes, yielding the entire row as soon as Mobile marks it (D3, D43).
 */
function mobileToolbarHooks(rows: ReadonlyMap<HTMLElement, HTMLElement>) {
  if (rows.size === 0 || !document.documentElement.matches(DEDICATED_MOBILE_SELECTOR)) return
  // Per view: reconcile replaced groups even when React keeps the same row.
  const hooks = new Map<Element, MobileAttribute>()
  for (const [card, row] of rows) {
    if (row.parentElement !== card || !row.previousElementSibling?.matches('[data-dsh-claude-part~="composer-draft"]')) continue
    if (card.closest(SIDEBAR_CHAT_SELECTOR)) continue
    const owner = row.getAttribute(MOBILE_COMPOSER_ROW_ATTRIBUTE)
    if (owner !== null && owner !== MOBILE_OWNER) continue
    hooks.set(row, MOBILE_COMPOSER_ROW_ATTRIBUTE)
    const tools = row.querySelector(TOOLS)
    const trailing = row.querySelector(TRAILING)
    const controls = trailing?.querySelector(COMPOSER_CONTROLS_SELECTOR)
    if (tools) hooks.set(tools, MOBILE_COMPOSER_TOOLS_ATTRIBUTE)
    if (trailing) hooks.set(trailing, MOBILE_COMPOSER_TRAILING_ATTRIBUTE)
    if (controls) hooks.set(controls, MOBILE_COMPOSER_CONTROLS_ATTRIBUTE)
  }
  return hooks
}

/** Share the composer's scheduler and size notifications (D40). */
export function createComposerResponsive() {
  const rows = new Map<HTMLElement, HTMLElement>()
  const frames = new Set<HTMLElement>()
  let sizeStops: (() => void)[] = []
  let cancel: (() => void) | null = null
  let mobileHooks: ReturnType<typeof mobileToolbarHooks>

  function syncMobile() {
    const next = mobileToolbarHooks(rows)
    for (const [element, name] of mobileHooks ?? []) {
      if (next?.get(element) !== name && element.getAttribute(name) === MOBILE_OWNER) element.removeAttribute(name)
    }
    for (const [element, name] of next ?? []) {
      if (!element.hasAttribute(name)) element.setAttribute(name, MOBILE_OWNER)
    }
    mobileHooks = next
  }
  const stopMobile = subscribeMutations(document.documentElement, {
    attributes: true, attributeFilter: ['class'], beforePaint: true,
  }, syncMobile)

  function stopSizes() {
    for (const stop of sizeStops) stop()
    sizeStops = []
  }

  function sameRows(next: ReadonlyMap<HTMLElement, HTMLElement>) {
    if (rows.size !== next.size) return false
    for (const [card, row] of next) if (rows.get(card) !== row) return false
    return true
  }

  function clear(card: HTMLElement, row: HTMLElement) {
    row.removeAttribute(TOOLBAR)
    row.removeAttribute(TRAILING_OVERFLOW)
    card.removeAttribute(LAYOUT)
    card.style.removeProperty(HEIGHT)
    row.style.removeProperty(TRAILING_MIN)
  }

  /** Claim only the main native frame, even before its toolbar has arrived. */
  function syncFrames(cards: readonly HTMLElement[], active: boolean) {
    const knownFrames = new Set<HTMLElement>()
    const nextFrames = new Set<HTMLElement>()
    const frame = findMainConversationFrame()
    if (frame !== null && cards.some(card => frame.contains(card))) {
      knownFrames.add(frame)
      const phase = frame.getAttribute(PHASE_ATTRIBUTE)
      if (active && frame.isConnected && (phase === 'hero' || phase === 'settling' || phase === 'active')) nextFrames.add(frame)
    }
    // Include structurally known frames from this batch: a fresh HMR scope
    // has no old Set, but still releases its predecessor when inactive.
    for (const frame of new Set([...frames, ...knownFrames])) {
      if (nextFrames.has(frame) === false) frame.removeAttribute(FRAME)
    }
    frames.clear()
    for (const frame of nextFrames) {
      setAttributeIfChanged(frame, FRAME, '')
      frames.add(frame)
    }
  }

  function measure() {
    if (cancel !== null || rows.size === 0) return
    const readings: { card: HTMLElement; row: HTMLElement; layout: string; height: number; trailingMin: number | null; trailingOverflow: boolean; labels: { element: HTMLElement; width: number }[] }[] = []
    cancel = requestFrame({
      read() {
        for (const [card, row] of rows) {
          if (card.isConnected === false || card.clientWidth === 0) continue
          const width = card.clientWidth
          const inline = card.getAttribute(COMPOSER_VARIANT_ATTRIBUTE) === 'inline'
          const layout = inline ? (width <= 320 ? 'stacked' : width < 440 ? 'compact' : 'wide') : 'wide'
          const style = getComputedStyle(row)
          const mobile = number(style.getPropertyValue(MOBILE_FIT)) === 1
          const trailingMin = composerTrailingMinimum(card, row, mobile)
          const trailingOverflow = mobile && trailingMin !== null
            && trailingMin > row.getBoundingClientRect().width - horizontalInsets(style)
          readings.push({ card, row, layout, height: row.offsetHeight, trailingMin, trailingOverflow, labels: Array.from(card.querySelectorAll<HTMLElement>(MODEL_LABEL), element => ({ element, width: labelTextWidth(element) })) })
        }
      },
      write() {
        cancel = null
        let changed = false
        for (const { card, row, layout, height, trailingMin, trailingOverflow, labels } of readings) {
          if (rows.get(card) !== row) continue
          for (const { element, width } of labels) {
            const value = String(width) + 'px'
            if (element.style.getPropertyValue(LABEL_NATURAL) === value) continue
            element.style.setProperty(LABEL_NATURAL, value)
            changed = true
          }
          const minimum = trailingMin === null ? '' : String(trailingMin) + 'px'
          changed ||= card.getAttribute(LAYOUT) !== layout || row.style.getPropertyValue(TRAILING_MIN) !== minimum
            || row.hasAttribute(TRAILING_OVERFLOW) !== trailingOverflow
          setAttributeIfChanged(card, LAYOUT, layout)
          row.toggleAttribute(TRAILING_OVERFLOW, trailingOverflow)
          if (trailingMin === null) row.style.removeProperty(TRAILING_MIN)
          else row.style.setProperty(TRAILING_MIN, minimum)
          const value = `${height}px`
          if (card.style.getPropertyValue(HEIGHT) !== value) card.style.setProperty(HEIGHT, value)
        }
        // Changing the row arrangement changes the send/stop anchor too. Read
        // the resulting row on the next shared frame before publishing it.
        if (changed) measure()
      },
    })
  }

  return {
    sync(cards: readonly HTMLElement[], active: boolean) {
      syncFrames(cards, active)
      const next = new Map<HTMLElement, HTMLElement>()
      if (active) {
        for (const card of cards) {
          const tools = card.querySelector<HTMLElement>(TOOLS)
          const row = tools?.parentElement
          if (row?.matches('[data-dsh-claude-part~="row"]')) next.set(card, row)
        }
      }
      const unchanged = sameRows(next)
      for (const [card, row] of rows) if (next.get(card) !== row) clear(card, row)
      rows.clear()
      for (const [card, row] of next) {
        rows.set(card, row)
        setAttributeIfChanged(row, TOOLBAR, '')
      }
      syncMobile()
      if (unchanged) return
      stopSizes()
      // A repeated scheduler sync with the same boxes has nothing to measure.
      // Real width or content-height changes arrive through these subscriptions.
      for (const [card, row] of rows) sizeStops.push(observeSize([card, row], measure))
      measure()
    },
    measure,
    dispose() {
      stopMobile()
      stopSizes()
      cancel?.()
      cancel = null
      for (const [card, row] of rows) clear(card, row)
      rows.clear()
      syncMobile()
      for (const frame of frames) frame.removeAttribute(FRAME)
      frames.clear()
    },
  }
}
