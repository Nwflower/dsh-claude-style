import { COMPOSER_CARD_SELECTOR, CONVERSATION_CONTENT_SELECTOR, SESSION_PANEL_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { observeMatches, observeSizeGroup, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { setAttributeIfChanged } from '@dsh-claude-style/engine/dom'
import { PAGE_ZOOM_ATTR, SESSION_PANEL_CLEAR_ATTR } from '../../constants'

/**
 * The host session panel's room beside the composer.
 *
 * The host ends the panel above the composer seat because that seat paints its
 * bar and fade across the whole conversation body. When every composer card in
 * the same conversation ends before the panel starts, the seat covers nothing
 * the panel needs: the panel keeps the host's own insets and runs to the body's
 * bottom edge. The mark says so, and session-panel.css drops the composer
 * height from the host's maximum for that panel alone.
 *
 * The answer is geometry, so it follows the boxes' sizes, the host's style
 * writes, the page scale and the panel's own entrance and exit. A moving panel
 * is never clear, and one card reaching into the panel's column withdraws the
 * mark at once.
 */

/** The room kept between the widest composer card and the panel, in viewport pixels. */
const COMPOSER_GAP = 8

function shown(element: HTMLElement) {
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

export function installComposerClearance() {
  const panels = observeMatches<HTMLElement>(SESSION_PANEL_SELECTOR, sync)
  const contents = observeMatches<HTMLElement>(CONVERSATION_CONTENT_SELECTOR, sync)
  const cards = observeMatches<HTMLElement>(COMPOSER_CARD_SELECTOR, sync)
  const sizes = observeSizeGroup(schedule)
  /** Per generation: one mutation subscription per box the answer reads, released with the box or this teardown. */
  const heard = new Map<HTMLElement, () => void>()
  let queued = false
  let stopped = false

  function schedule() {
    if (stopped || queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (stopped) return
      measure()
    })
  }

  /** The conversations that hold a panel, and the composer cards inside them. */
  function standing() {
    const roots: HTMLElement[] = []
    for (const panel of panels.all()) {
      const root = panel.closest<HTMLElement>(CONVERSATION_CONTENT_SELECTOR)
      if (root !== null && !roots.includes(root)) roots.push(root)
    }
    return {
      roots: [...roots],
      cards: cards.all().filter(card => roots.some(root => root.contains(card))),
    }
  }

  /** Hear every box the answer reads; a box that leaves gives its subscription back. */
  function sync() {
    if (stopped) return
    const { roots, cards: standingCards } = standing()
    const present = [...panels.all(), ...roots, ...standingCards]
      .filter((element, index, all) => all.indexOf(element) === index)
    for (const [element, stop] of heard) {
      if (present.includes(element)) continue
      stop()
      sizes.delete(element)
      heard.delete(element)
    }
    for (const element of present) {
      if (heard.has(element)) continue
      sizes.add(element)
      // A panel's own attributes carry its presentation and motion; the other
      // boxes only change geometry through the host's style and class writes.
      const stopMutations = subscribeMutations(element, panels.all().includes(element)
        ? { attributes: true }
        : { attributes: true, attributeFilter: ['style', 'class'] }, schedule)
      // The host's entrance and exit are CSS animations on the panel itself.
      // Their start and end change no box, so the events are what withdraws
      // the mark while it moves and bring the settled panel back.
      const motionEvents = panels.all().includes(element)
        ? ['animationstart', 'animationend', 'animationcancel', 'transitionstart', 'transitionend', 'transitioncancel']
        : []
      for (const event of motionEvents) element.addEventListener(event, schedule)
      heard.set(element, () => {
        stopMutations()
        for (const event of motionEvents) element.removeEventListener(event, schedule)
      })
    }
    schedule()
  }

  function measure() {
    for (const panel of panels.all()) {
      const root = panel.closest<HTMLElement>(CONVERSATION_CONTENT_SELECTOR)
      const panelRect = panel.getBoundingClientRect()
      const clear = root !== null
        && panelRect.width > 0
        && panelRect.height > 0
        && panel.getAnimations({ subtree: false }).length === 0
        && cards.all().filter(card => root.contains(card) && shown(card))
          .every(card => panelRect.left >= card.getBoundingClientRect().right + COMPOSER_GAP)
      if (clear) setAttributeIfChanged(panel, SESSION_PANEL_CLEAR_ATTR, '')
      else panel.removeAttribute(SESSION_PANEL_CLEAR_ATTR)
    }
  }

  const stopScale = subscribeMutations(document.body, {
    attributes: true,
    attributeFilter: [PAGE_ZOOM_ATTR],
  }, schedule)
  window.addEventListener('resize', schedule)
  sync()

  return () => {
    stopped = true
    for (const panel of panels.all()) panel.removeAttribute(SESSION_PANEL_CLEAR_ATTR)
    for (const stop of heard.values()) stop()
    heard.clear()
    sizes.stop()
    panels.release()
    contents.release()
    cards.release()
    stopScale()
    window.removeEventListener('resize', schedule)
  }
}
