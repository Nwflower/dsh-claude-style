import { observeMarker, observeSize } from '@dsh-claude-style/engine/bus'
import { inPageBox } from '../../shared/page-zoom'

/** The host wrapper that scrolls a wide table horizontally. */
const TABLE_SCROLL = '[data-dsh-claude-part~="table-scroll"]'

/** The overlay the feature keeps beside each table wrapper: its pseudo-elements paint the two edge shadows. */
const SHADOW_CLASS = 'dsh-claude-table-shadow'

interface Shadow {
  wrapper: HTMLElement
  parent: HTMLElement
  overlay: HTMLDivElement
  stopResize: () => void
  onScroll: () => void
}

/** The inline position a markdown block had before this feature used it as a positioning context. */
const parentContexts = new WeakMap<HTMLElement, { count: number, previous: string }>()

/**
 * A table wider than its column has no cue that it scrolls sideways: the host
 * hides its bar until hover, and a touch screen has no hover. Draw a soft edge
 * shadow over the visible right edge while more content lies beyond it, and the
 * same on the left after the reader has moved away from the start. The overlay
 * sits beside the scroll container rather than inside it, so it does not scroll
 * with the table and adds no row to the frame; a ResizeObserver follows the
 * wrapper as a streamed answer rewrites its table.
 */
export function install() {
  /** Keyed by the host's table wrapper: a table leaves the document with its row, so the entry goes with it (row lifetime). */
  const shadows = new Map<HTMLElement, Shadow>()
  let scheduled = false
  let frame = 0

  const schedule = () => {
    if (scheduled) return
    scheduled = true
    frame = requestAnimationFrame(() => {
      scheduled = false
      sync()
    })
  }

  /** Keep one overlay per live table wrapper, positioned over its visible box. */
  function place(shadow: Shadow) {
    const { wrapper, parent, overlay } = shadow
    if (!wrapper.isConnected || !parent.isConnected) return
    if (!overlay.isConnected) parent.append(overlay)
    const box = inPageBox(wrapper.getBoundingClientRect())
    const parentBox = inPageBox(parent.getBoundingClientRect())
    overlay.style.left = `${box.left - parentBox.left}px`
    overlay.style.top = `${box.top - parentBox.top}px`
    overlay.style.width = `${box.width}px`
    overlay.style.height = `${box.height}px`
    const overflow = wrapper.scrollWidth > wrapper.clientWidth + 1
    const left = overflow && wrapper.scrollLeft > 1
    const right = overflow && wrapper.scrollLeft + wrapper.clientWidth < wrapper.scrollWidth - 1
    overlay.toggleAttribute('data-left', left)
    overlay.toggleAttribute('data-right', right)
    overlay.toggleAttribute('data-empty', !overflow)
  }

  function remove(shadow: Shadow) {
    shadow.wrapper.removeEventListener('scroll', shadow.onScroll)
    shadow.stopResize()
    shadow.overlay.remove()
    shadows.delete(shadow.wrapper)
    // A markdown block can hold several tables; the last one out puts the
    // block's own inline position back.
    const context = parentContexts.get(shadow.parent)
    if (context === undefined) return
    context.count -= 1
    if (context.count > 0) return
    shadow.parent.style.position = context.previous
    parentContexts.delete(shadow.parent)
  }

  function ensure(wrapper: HTMLElement) {
    const known = shadows.get(wrapper)
    if (known !== undefined) return known
    const parent = wrapper.parentElement
    if (parent === null) return null
    let context = parentContexts.get(parent)
    if (context === undefined) {
      context = { count: 0, previous: parent.style.position }
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative'
      parentContexts.set(parent, context)
    }
    context.count += 1
    const overlay = document.createElement('div')
    overlay.className = SHADOW_CLASS
    overlay.setAttribute('aria-hidden', 'true')
    parent.append(overlay)
    const shadow: Shadow = {
      wrapper,
      parent,
      overlay,
      stopResize: () => {},
      onScroll: () => place(shadow),
    }
    shadow.stopResize = observeSize(wrapper, () => place(shadow))
    wrapper.addEventListener('scroll', shadow.onScroll, { passive: true })
    shadows.set(wrapper, shadow)
    place(shadow)
    return shadow
  }

  function sync() {
    for (const [wrapper, shadow] of shadows) {
      if (!wrapper.isConnected) remove(shadow)
    }
    for (const wrapper of tables.all()) {
      if (wrapper instanceof HTMLElement) ensure(wrapper)
    }
    for (const shadow of shadows.values()) place(shadow)
  }

  const tables = observeMarker<HTMLElement>(TABLE_SCROLL, schedule)
  sync()
  return () => {
    tables.release()
    if (scheduled) cancelAnimationFrame(frame)
    for (const shadow of [...shadows.values()]) remove(shadow)
  }
}
