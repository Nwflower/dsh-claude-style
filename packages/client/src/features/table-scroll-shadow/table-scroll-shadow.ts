import { observeMarker, observeSizeGroup } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { pageZoomFactor } from '../../shared/page-zoom'

/** The host wrapper that scrolls a wide table horizontally. */
const TABLE_SCROLL = '[data-dsh-claude-part~="table-scroll"]'

/** The overlay the feature keeps beside each table wrapper: its pseudo-elements paint the two edge shadows. */
const SHADOW_CLASS = 'dsh-claude-table-shadow'

interface ShadowGeometry {
  left: number
  top: number
  width: number
  height: number
  leftEdge: boolean
  rightEdge: boolean
  empty: boolean
}

interface Shadow extends ShadowGeometry {
  wrapper: HTMLElement
  parent: HTMLElement
  overlay: HTMLDivElement
  onScroll: () => void
}

interface Measured extends ShadowGeometry {
  wrapper: HTMLElement
  parent: HTMLElement
}

interface ParentContext {
  count: number
  previous: string
  wasStatic: boolean
}

interface PendingPass {
  stale: Shadow[]
  staticParents: WeakSet<HTMLElement>
  measurements: Measured[]
}

/** The inline position a markdown block had before this feature used it as a positioning context. */
const parentContexts = new WeakMap<HTMLElement, ParentContext>()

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
  let pendingPass: PendingPass | null = null
  let disposed = false

  function scheduleFrame() {
    if (disposed || cancelFrame !== null) return
    cancelFrame = requestFrame({ read, write })
  }

  function scheduleSync() {
    if (disposed) return
    syncNeeded = true
    scheduleFrame()
  }

  function markDirty(shadow: Shadow) {
    if (disposed || shadows.get(shadow.wrapper) !== shadow) return
    dirty.add(shadow)
    scheduleFrame()
  }

  const sizeGroup = observeSizeGroup(entries => {
    for (const entry of entries) {
      if (!(entry.target instanceof HTMLElement)) continue
      const shadow = shadows.get(entry.target)
      if (shadow !== undefined) markDirty(shadow)
    }
  })

  function isLive(wrapper: HTMLElement, parent: HTMLElement) {
    return wrapper.isConnected && parent.isConnected && wrapper.parentElement === parent
  }

  function remove(shadow: Shadow) {
    dirty.delete(shadow)
    shadow.wrapper.removeEventListener('scroll', shadow.onScroll)
    sizeGroup.delete(shadow.wrapper)
    shadow.overlay.remove()
    shadows.delete(shadow.wrapper)
    // A markdown block can hold several tables; the last one out puts the
    // block's own inline position back.
    const context = parentContexts.get(shadow.parent)
    if (context === undefined) return
    context.count -= 1
    if (context.count > 0) return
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
      if (zoom === null) zoom = pageZoomFactor()
      const box = wrapper.getBoundingClientRect()
      let parentBox = parentRects.get(parent)
      if (parentBox === undefined) {
        parentBox = parent.getBoundingClientRect()
        parentRects.set(parent, parentBox)
      }
      const scrollWidth = wrapper.scrollWidth
      const clientWidth = wrapper.clientWidth
      const scrollLeft = wrapper.scrollLeft
      const overflow = scrollWidth > clientWidth + 1
      return {
        wrapper,
        parent,
        left: (box.left - parentBox.left) / zoom,
        top: (box.top - parentBox.top) / zoom,
        width: box.width / zoom,
        height: box.height / zoom,
        leftEdge: overflow && scrollLeft > 1,
        rightEdge: overflow && scrollLeft + clientWidth < scrollWidth - 1,
        empty: !overflow,
      }
    }

    if (fullSync) {
      dirty.clear()
      for (const shadow of shadows.values()) {
        if (!isLive(shadow.wrapper, shadow.parent)) stale.push(shadow)
        else measurements.push(measure(shadow.wrapper, shadow.parent))
      }
      const checkedParents = new WeakSet<HTMLElement>()
      for (const wrapper of tables.all()) {
        if (!(wrapper instanceof HTMLElement) || !wrapper.isConnected) continue
        const parent = wrapper.parentElement
        if (parent === null || !parent.isConnected) continue
        const existing = shadows.get(wrapper)
        if (existing !== undefined && existing.parent === parent) continue
        if (!checkedParents.has(parent)) {
          checkedParents.add(parent)
          const context = parentContexts.get(parent)
          if (context !== undefined) {
            if (context.wasStatic) staticParents.add(parent)
          } else if (getComputedStyle(parent).position === 'static') {
            staticParents.add(parent)
          }
        }
        measurements.push(measure(wrapper, parent))
      }
    } else {
      for (const shadow of dirty) {
        if (shadows.get(shadow.wrapper) !== shadow) continue
        if (!isLive(shadow.wrapper, shadow.parent)) stale.push(shadow)
        else measurements.push(measure(shadow.wrapper, shadow.parent))
      }
      dirty.clear()
    }

    pendingPass = stale.length === 0 && measurements.length === 0
      ? null
      : { stale, staticParents, measurements }
  }

  function createShadow(wrapper: HTMLElement, parent: HTMLElement, wasStatic: boolean) {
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
      wrapper,
      parent,
      overlay,
      onScroll: () => markDirty(shadow),
      left: Number.NaN,
      top: Number.NaN,
      width: Number.NaN,
      height: Number.NaN,
      leftEdge: false,
      rightEdge: false,
      empty: false,
    }
    sizeGroup.add(wrapper)
    wrapper.addEventListener('scroll', shadow.onScroll, { passive: true })
    shadows.set(wrapper, shadow)
    return shadow
  }

  function apply(shadow: Shadow, measured: Measured) {
    const { overlay } = shadow
    if (!overlay.isConnected) shadow.parent.append(overlay)
    const { style } = overlay
    if (shadow.left !== measured.left) {
      shadow.left = measured.left
      style.left = `${measured.left}px`
    }
    if (shadow.top !== measured.top) {
      shadow.top = measured.top
      style.top = `${measured.top}px`
    }
    if (shadow.width !== measured.width) {
      shadow.width = measured.width
      style.width = `${measured.width}px`
    }
    if (shadow.height !== measured.height) {
      shadow.height = measured.height
      style.height = `${measured.height}px`
    }
    if (shadow.leftEdge !== measured.leftEdge) {
      shadow.leftEdge = measured.leftEdge
      overlay.toggleAttribute('data-left', measured.leftEdge)
    }
    if (shadow.rightEdge !== measured.rightEdge) {
      shadow.rightEdge = measured.rightEdge
      overlay.toggleAttribute('data-right', measured.rightEdge)
    }
    if (shadow.empty !== measured.empty) {
      shadow.empty = measured.empty
      overlay.toggleAttribute('data-empty', measured.empty)
    }
  }

  function write() {
    cancelFrame = null
    if (disposed) return
    const pass = pendingPass
    pendingPass = null
    if (pass !== null) {
      for (const shadow of pass.stale) {
        if (shadows.get(shadow.wrapper) === shadow) remove(shadow)
      }
      for (const measured of pass.measurements) {
        if (!isLive(measured.wrapper, measured.parent)) {
          const existing = shadows.get(measured.wrapper)
          if (existing !== undefined) remove(existing)
          continue
        }
        let shadow = shadows.get(measured.wrapper)
        if (shadow !== undefined && shadow.parent !== measured.parent) {
          remove(shadow)
          shadow = undefined
        }
        if (shadow === undefined) {
          shadow = createShadow(measured.wrapper, measured.parent, pass.staticParents.has(measured.parent))
        }
        apply(shadow, measured)
      }
    }
    if (!disposed && (syncNeeded || dirty.size > 0)) scheduleFrame()
  }

  const tables = observeMarker<HTMLElement>(TABLE_SCROLL, scheduleSync)
  if (tables.all().length > 0) {
    syncNeeded = true
    read()
    write()
  }

  return () => {
    disposed = true
    if (cancelFrame !== null) {
      cancelFrame()
      cancelFrame = null
    }
    tables.release()
    sizeGroup.stop()
    syncNeeded = false
    pendingPass = null
    dirty.clear()
    for (const shadow of [...shadows.values()]) remove(shadow)
  }
}
