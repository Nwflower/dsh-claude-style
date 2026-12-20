/**
 * The conversation header the Windows caption row is read against: the desktop
 * shell's two answers (the caption row on the page, and the Window Controls
 * Overlay's measurement) and a header shaped the way the host draws it — a title
 * row carrying the title, the cluster beside it and the two control clusters,
 * with the view tab strip on a row below.
 */
import { HEADER_PARTS } from '@dsh-claude-style/engine/parts-table'
import { host } from './behaviour.mjs'
import { partClass } from './parts.mjs'

/** The Windows caption row the stand-in shell reports: three buttons and a 40px strip. */
export const BAND = 40
export const CONTROLS = 140
/** Where the host's conversation column starts: under the caption row, as the desktop shell draws it. */
export const COLUMN_TOP = 40
/** The host's own top inset for the row, which the pass stands over once it closes the header. */
export const INSET = 10
export const TITLE_HEIGHT = 28
/** The header's id, which a spec reads its boxes by. */
export const HEADER = 'specHeader'
/** The host's classes for the header and every part of its row, as the parts walk reads them. */
export const CLASSES = {
  header: partClass(HEADER_PARTS, 'conversation-header'),
  row: partClass(HEADER_PARTS, 'title-row'),
  cluster: partClass(HEADER_PARTS, 'title-cluster'),
  title: partClass(HEADER_PARTS, 'header-title'),
  trail: partClass(HEADER_PARTS, 'header-actions'),
  utilities: partClass(HEADER_PARTS, 'header-utilities'),
  corner: partClass(HEADER_PARTS, 'header-corner'),
  tabs: partClass(HEADER_PARTS, 'view-tabs'),
  tablist: partClass(HEADER_PARTS, 'view-tabs-list'),
}

/** Mount the desktop shell's two answers and a header shaped the way the host draws it. */
export async function mountCaptionHeader(t) {
  await t.page.evaluate(([windows, band, controls, columnTop, inset, titleHeight, id, slot, tablist, classes]) => {
    document.documentElement.setAttribute(windows, '')
    document.documentElement.style.setProperty('--dsh-windows-titlebar-height', band + 'px')
    Object.defineProperty(navigator, 'windowControlsOverlay', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        visible: true,
        getTitlebarAreaRect: () => ({
          x: 0, y: 0, width: window.innerWidth - controls, height: band,
          top: 0, left: 0, right: window.innerWidth - controls, bottom: band,
        }),
      }),
    })
    const element = (tag, name, style) => {
      const node = document.createElement(tag)
      node.className = name
      node.style.cssText = style
      return node
    }
    const header = element('header', classes.header, 'position:fixed;left:0;top:' + columnTop + 'px;width:100%;display:block;padding-top:' + inset + 'px')
    header.id = id
    for (const [name, value] of slot) header.setAttribute(name, value)
    // The host's own row: the title and the cluster beside it take the room, the
    // two control clusters stand at its end, and the tab strip has a row below.
    const row = element('div', classes.row, 'display:flex;align-items:center;width:100%;height:30px')
    const cluster = element('div', classes.cluster, 'display:flex;align-items:center;flex:1 1 0%;gap:10px;min-width:0')
    const title = element('nav', classes.title, 'display:flex;height:' + titleHeight + 'px;overflow:hidden')
    title.textContent = 'Session title'
    const trail = element('div', classes.trail, 'width:60px;height:' + titleHeight + 'px')
    trail.textContent = 'Preset'
    cluster.append(title, trail)
    const utilities = element('div', classes.utilities, 'display:flex;width:114px;height:28px')
    const corner = element('div', classes.corner, 'width:28px;height:28px')
    row.append(cluster, utilities, corner)
    const tabs = element('div', classes.tabs, '')
    const list = element('div', classes.tablist, 'width:152px;height:26px')
    list.setAttribute('role', 'tablist')
    for (const [name, value] of tablist) list.setAttribute(name, value)
    tabs.append(list)
    header.append(row, tabs)
    document.body.insertBefore(header, document.body.firstChild)
  }, [host('shell.windows-titlebar'), BAND, CONTROLS, COLUMN_TOP, INSET, TITLE_HEIGHT, HEADER, host.attributes('shell.header-slot'), host.attributes('header.conversation-tabs'), CLASSES])
  await t.settle()
}

/** Whether the placement a pass writes is the one the page already draws. */
export const samePlacement = (before, after) => JSON.stringify(before) === JSON.stringify(after)
