import { observeMatches, observeSizeGroup, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { PROCESS_BODY_SELECTOR, PROCESS_CONTENT_SELECTOR, PROCESS_EXPANDED_MODE_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { easeScrollToEndFor, joinScrollOwner, readerHolds, releaseReader, stopScrollFor } from '@dsh-claude-style/engine/scroll-owner'

/**
 * Keep a capped process body at its end while content streams. Beyond the
 * threshold the scroll owner eases past the host's slow smooth scroll (D40);
 * a reader-scrolled body stays held until they return to its end.
 */
/** Gap past which the catch-up replaces the host's smooth scroll. */
export const CATCH_UP_GAP_PX = 40

/** Watch every process body and catch up the ones that fall behind. */
export function createChatProcessFollow() {
  const leaveOwner = joinScrollOwner()
  const watched = new Map<Element, Element | null>()
  /** Set by the teardown, so an ease in flight stops with the feature. */
  let stopped = false

  /** Whether this body is ours to follow at all. */
  const followable = (body: Element) => {
    // Folded away, it is not visible.
    if (body.hasAttribute('hidden')) return false
    // Detailed and fully expanded do not cap the body: there is no inner scrollbar to follow.
    if (body.closest('[' + PROCESS_EXPANDED_MODE_ATTRIBUTE + ']') !== null) return false
    // With nothing to scroll there is nothing to do.
    return body.scrollHeight - body.clientHeight > 0
  }

  /** How far this body still is from its own end. */
  const gapOf = (body: Element) => body.scrollHeight - body.clientHeight - body.scrollTop

  /** Past the threshold, walk the body's position to its end on a curve. */
  const catchUp = (body: Element) => {
    if (readerHolds(body)) return
    if (!followable(body)) return
    if (gapOf(body) <= CATCH_UP_GAP_PX) return
    // Ease rather than jump; reduced motion writes the position directly.
    easeScrollToEndFor(body, 'process', () => !stopped && followable(body))
  }

  // Every content change is judged once. Watching the body itself matters
  // too: a window resize changes which cap applies.
  const onResize = (entries: ResizeObserverEntry[]) => {
    let lastBody: Element | null = null
    for (let i = 0; i < entries.length; i += 1) {
      const target = entries[i].target
      if (!(target instanceof HTMLElement)) continue
      const body = target.closest(PROCESS_BODY_SELECTOR)
      if (body === null || body === lastBody) continue
      lastBody = body
      catchUp(body)
    }
  }

  const sizeGroup = observeSizeGroup(onResize)

  /**
   * Re-observe one body's content layer, whose size changes while the capped
   * body's does not; React remounts require a fresh observer.
   */
  const syncBody = (body: Element) => {
    const content = body.querySelector(PROCESS_CONTENT_SELECTOR)
    if (!watched.has(body)) {
      watched.set(body, content)
      sizeGroup.add(body)
      if (content !== null) sizeGroup.add(content)
      return
    }
    const previous = watched.get(body) ?? null
    if (previous === content) return
    if (previous !== null) sizeGroup.delete(previous)
    watched.set(body, content)
    if (content !== null) sizeGroup.add(content)
  }

  /**
   * Re-observe every body and drop the ones that left. A batch inside one body
   * asks for that body alone (syncBody): a streamed answer lives in one, and
   * re-reading every body on each of its batches is the transcript's size paid
   * per frame.
   */
  const sync = () => {
    const present = new Set(bodies.all())
    for (const body of present) syncBody(body)
    for (const [body, content] of [...watched]) {
      if (present.has(body)) {
        // A body that was folded and is open again should not carry the last hold over.
        if (body.hasAttribute('hidden')) releaseReader(body)
        continue
      }
      watched.delete(body)
      releaseReader(body)
      sizeGroup.delete(body)
      if (content !== null) sizeGroup.delete(content)
      // A body leaving the page takes its ease with it; the loop would drop
      // it anyway (it is no longer connected), and this is the tidier exit.
      stopScrollFor(body, 'process')
    }
  }

  /** Every body on the page; registered before stopWatch so arrivals and removals run first (D40). */
  const bodies = observeMatches(PROCESS_BODY_SELECTOR, sync)

  /** Re-sync a watched body when React swaps its inner content layer (D40). */
  const stopWatch = subscribeMutations(document.body, { childList: true, subtree: true, skipQuiet: true }, records => {
    if (watched.size === 0) return
    let lastTarget: Element | null = null
    for (let i = 0; i < records.length; i += 1) {
      const target = records[i].target
      const element = target instanceof Element ? target : target.parentElement
      if (element === null || element === lastTarget) continue
      lastTarget = element
      const body = element.closest(PROCESS_BODY_SELECTOR)
      if (body !== null && watched.has(body)) syncBody(body)
    }
  })
  sync()

  return () => {
    stopped = true
    stopWatch()
    bodies.release()
    sizeGroup.stop()
    for (const body of watched.keys()) stopScrollFor(body, 'process')
    watched.clear()
    leaveOwner()
  }
}
