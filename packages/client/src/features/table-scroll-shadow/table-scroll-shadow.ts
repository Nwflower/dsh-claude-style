import { observeMarker, observeSizeGroup } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { pageZoomFactor } from '../../shared/page-zoom'

/** The host wrapper that scrolls a wide table horizontally. */
const TABLE_SCROLL = '[data-dsh-claude-part~="table-scroll"]'
/** The overlay the feature keeps beside each table wrapper: its pseudo-elements paint the two edge shadows. */
const SHADOW_CLASS = 'dsh-claude-table-shadow'
const EDGE_LEFT = 1
const EDGE_RIGHT = 2
const EDGE_EMPTY = 4

interface Measured {
  wrapper: HTMLElement
  parent: HTMLElement
  left: number
  top: number
  width: number
  height: number
  edges: number
}

interface Shadow extends Measured {
  overlay: HTMLDivElement
  onScroll: () => void
}

/** The inline position a markdown block had before this feature used it as a positioning context. */
const parentContexts = new WeakMap<HTMLElement, { count: number, previous: string, wasStatic: boolean }>()

/**
 * A table wider than its column has no cue that it scrolls sideways: the host
 * hides its bar until hover, and a touch screen has no hover. Draw a soft edge
 * shadow over the visible right edge while more content lies beyond it, and the
 * same on the left after the reader has moved away from the start. The overlay
 * sits beside the scroll container rather than inside it, so it does not scroll
 * with the table and adds no row to the frame; a ResizeObserver follows the
 * wrapper as a streamed answer rewrites its table.
 *
 * Geometry reads and DOM writes stay split across the shared frame pipeline
 * (D40): `.dsh-claude-table-shadow` is out of flow and promoting a static
 * parent to `relative` without offsets leaves box geometry unchanged, so one
 * pass measures every target before touching the DOM.
 */
export function install() {
  /** Keyed by the host's table wrapper: a table leaves the document with its row, so the entry goes with it (row lifetime). */
  const shadows = new Map<HTMLElement, Shadow>()
  const dirty = new Set<Shadow>()
  let syncNeeded = false
  let cancelFrame: (() => void) | null = null
  let pendingPass: { stale: Shadow[], staticParents: WeakSet<HTMLElement>, measurements: Measured[] } | null = null
  let disposed = false

  const scheduleFrame = () => { if (!disposed && cancelFrame === null) cancelFrame = requestFrame({ read, write }) }
  const scheduleSync = () => { if (!disposed) { syncNeeded = true; scheduleFrame() } }
  const markDirty = (shadow: Shadow) => {
    if (!disposed && shadows.get(shadow.wrapper) === shadow) { dirty.add(shadow); scheduleFrame() }
  }
  const isLive = (wrapper: HTMLElement, parent: HTMLElement) =>
    wrapper.isConnected && parent.isConnected && wrapper.parentElement === parent

  const sizeGroup = observeSizeGroup(entries => {
    for (const entry of entries) {
      const shadow = entry.target instanceof HTMLElement ? shadows.get(entry.target) : undefined
      if (shadow !== undefined) markDirty(shadow)
    }
  })

  function remove(shadow: Shadow) {
    dirty.delete(shadow)
    shadow.wrapper.removeEventListener('scroll', shadow.onScroll)
    sizeGroup.delete(shadow.wrapper)
    shadow.overlay.remove()
    shadows.delete(shadow.wrapper)
    // A markdown block can hold several tables; the last one out puts the
    // block's own inline position back.
    const context = parentContexts.get(shadow.parent)
    if (context === undefined || --context.count > 0) return
    if (context.wasStatic) shadow.parent.style.position = context.previous
    parentContexts.delete(shadow.parent)
  }

  function read() {
    if (disposed) return
    const fullSync = syncNeeded
    syncNeeded = false
    const stale: Shadow[] = []
    const staticParents = new WeakSet<HTMLElement>()
    const measurements: Measured[] = []
    const parentRects = new WeakMap<HTMLElement, DOMRect>()
    let zoom: number | null = null

    const measure = (wrapper: HTMLElement, parent: HTMLElement): Measured => {
      zoom ??= pageZoomFactor()
      const box = wrapper.getBoundingClientRect()
      let parentBox = parentRects.get(parent)
      if (parentBox === undefined) parentRects.set(parent, parentBox = parent.getBoundingClientRect())
      const { scrollWidth, clientWidth, scrollLeft } = wrapper
      const overflow = scrollWidth > clientWidth + 1
      const edges = overflow
        ? (scrollLeft > 1 ? EDGE_LEFT : 0) | (scrollLeft + clientWidth < scrollWidth - 1 ? EDGE_RIGHT : 0)
        : EDGE_EMPTY
      return {
        wrapper, parent, edges,
        left: (box.left - parentBox.left) / zoom, top: (box.top - parentBox.top) / zoom,
        width: box.width / zoom, height: box.height / zoom,
      }
    }

    for (const shadow of fullSync ? shadows.values() : dirty) {
      if (!fullSync && shadows.get(shadow.wrapper) !== shadow) continue
      if (!isLive(shadow.wrapper, shadow.parent)) stale.push(shadow)
      else measurements.push(measure(shadow.wrapper, shadow.parent))
    }
    dirty.clear()

    if (fullSync) {
      const checkedParents = new WeakSet<HTMLElement>()
      for (const wrapper of tables.all()) {
        if (!(wrapper instanceof HTMLElement) || !wrapper.isConnected) continue
        const parent = wrapper.parentElement
        if (parent === null || !parent.isConnected || shadows.get(wrapper)?.parent === parent) continue
        if (!checkedParents.has(parent)) {
          checkedParents.add(parent)
          const context = parentContexts.get(parent)
          if (context ? context.wasStatic : getComputedStyle(parent).position === 'static') staticParents.add(parent)
        }
        measurements.push(measure(wrapper, parent))
      }
    }
    pendingPass = stale.length === 0 && measurements.length === 0 ? null : { stale, staticParents, measurements }
  }

  function createShadow(wrapper: HTMLElement, parent: HTMLElement, wasStatic: boolean): Shadow {
    let context = parentContexts.get(parent)
    if (context === undefined) {
      context = { count: 0, previous: parent.style.position, wasStatic }
      if (wasStatic) parent.style.position = 'relative'
      parentContexts.set(parent, context)
    }
    context.count += 1
    const overlay = document.createElement('div')
    overlay.className = SHADOW_CLASS
    overlay.setAttribute('aria-hidden', 'true')
    parent.append(overlay)
    const shadow: Shadow = {
      wrapper, parent, overlay, onScroll: () => markDirty(shadow),
      left: Number.NaN, top: Number.NaN, width: Number.NaN, height: Number.NaN, edges: -1,
    }
    sizeGroup.add(wrapper)
    wrapper.addEventListener('scroll', shadow.onScroll, { passive: true })
    shadows.set(wrapper, shadow)
    return shadow
  }

  function apply(shadow: Shadow, m: Measured) {
    const { overlay } = shadow
    if (!overlay.isConnected) shadow.parent.append(overlay)
    const { style } = overlay
    if (shadow.left !== m.left) style.left = `${shadow.left = m.left}px`
    if (shadow.top !== m.top) style.top = `${shadow.top = m.top}px`
    if (shadow.width !== m.width) style.width = `${shadow.width = m.width}px`
    if (shadow.height !== m.height) style.height = `${shadow.height = m.height}px`
    if (shadow.edges !== m.edges) {
      shadow.edges = m.edges
      overlay.toggleAttribute('data-left', (m.edges & EDGE_LEFT) !== 0)
      overlay.toggleAttribute('data-right', (m.edges & EDGE_RIGHT) !== 0)
      overlay.toggleAttribute('data-empty', (m.edges & EDGE_EMPTY) !== 0)
    }
  }

  function write() {
    cancelFrame = null
    if (disposed) return
    const pass = pendingPass
    pendingPass = null
    if (pass !== null) {
      for (const shadow of pass.stale) if (shadows.get(shadow.wrapper) === shadow) remove(shadow)
      for (const m of pass.measurements) {
        let shadow = shadows.get(m.wrapper)
        if (!isLive(m.wrapper, m.parent)) { if (shadow !== undefined) remove(shadow); continue }
        if (shadow !== undefined && shadow.parent !== m.parent) { remove(shadow); shadow = undefined }
        apply(shadow ?? createShadow(m.wrapper, m.parent, pass.staticParents.has(m.parent)), m)
      }
    }
    if (!disposed && (syncNeeded || dirty.size > 0)) scheduleFrame()
  }

  const tables = observeMarker<HTMLElement>(TABLE_SCROLL, scheduleSync)
  if (tables.all().length > 0) { syncNeeded = true; read(); write() }

  return () => {
    disposed = true
    cancelFrame?.()
    cancelFrame = null
    tables.release()
    sizeGroup.stop()
    syncNeeded = false
    pendingPass = null
    dirty.clear()
    for (const shadow of [...shadows.values()]) remove(shadow)
  }
}
