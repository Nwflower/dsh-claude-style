import { RIGHTBAR_COLUMN_SELECTOR, RIGHTBAR_HANDLE_SELECTOR, RIGHTBAR_PANEL_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { observeLayoutElements } from '@dsh-claude-style/engine/layout-elements'
import { cacheFirstMatch } from '@dsh-claude-style/engine/host'
import { PAGE_ZOOM_ATTR } from '../../constants'
import { heldWrites } from '../../shared/held-writes'
import { pageZoomFactor } from '../../shared/page-zoom'
import { panelLength } from '../../shared/panel-length'

/**
 * The right column's own box, in the page's pixels.
 *
 * The host states the panel's width from the viewport's pixels and places the
 * drag handle from the same measurement, while the page's zoom scales both a
 * second time: the panel stands wider than the track the frame gives it and
 * covers the centre, and the handle leaves the edge it exists to drag. The
 * frame's own columns are carried by the page-scale module (D81). At scale 1
 * the host keeps its own panel width and handle position.
 */

export function install() {
  const writes = heldWrites()
  let panel: HTMLElement | null = null
  let handle: HTMLElement | null = null

  function fixPanel(factor: number) {
    if (panel === null) return
    // The panel can mount before its grid track expands, so only a positive width caps it.
    const trackWidth = column()?.clientWidth ?? 0
    const limit = trackWidth > 0 ? trackWidth : Number.POSITIVE_INFINITY
    // The host may supply only the panel variable. Fullscreen uses a CSS expression.
    for (const property of ['width', '--dsh-sidebar-right-panel-width', '--dsh-sidebar-width']) {
      const current = panel.style.getPropertyValue(property).trim()
      if (!current.endsWith('px')) continue
      const raw = writes.hostValue(panel, property, current)
      const width = Number.parseFloat(raw)
      if (!Number.isFinite(width)) continue
      writes.write(panel, property, raw, panelLength(Math.min(width / factor, limit)))
    }
  }

  function fixHandle(factor: number) {
    if (handle === null || panel === null) return
    const current = handle.style.getPropertyValue('left').trim()
    if (!current.endsWith('px')) return
    const raw = writes.hostValue(handle, 'left', current)
    const left = Number.parseFloat(raw)
    if (!Number.isFinite(left)) return
    // The handle sits on the panel's visible left edge, which is the width the
    // panel actually took rather than the one the host wrote for it.
    const page = panelLength(document.documentElement.clientWidth / factor - panel.offsetWidth)
    writes.write(handle, 'left', raw, page)
  }

  function sync() {
    const factor = pageZoomFactor()
    if (factor === 1) {
      writes.restore()
      return
    }
    fixPanel(factor)
    fixHandle(factor)
  }

  // The panel and the handle mount inside the frame, where the body's own child
  // list does not reach; the bus's kept matches hear them arrive and leave.
  const column = cacheFirstMatch<HTMLElement>(RIGHTBAR_COLUMN_SELECTOR)
  // The factor rides an attribute on the body, so a change of zoom re-derives both.
  const stopLayout = observeLayoutElements({
    selectors: [RIGHTBAR_PANEL_SELECTOR, RIGHTBAR_HANDLE_SELECTOR],
    bodyAttributes: [PAGE_ZOOM_ATTR],
    sync([nextPanel, nextHandle]) { panel = nextPanel; handle = nextHandle; sync() },
    release: element => writes.restore(element),
  })

  return () => {
    stopLayout()
    panel = null
    handle = null
    writes.restore()
  }
}
