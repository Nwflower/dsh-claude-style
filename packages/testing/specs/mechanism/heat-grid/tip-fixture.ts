import { afterEach } from 'vitest'
import { userEvent } from 'vitest/browser'
import { HEAT_CELL_SELECTOR, HEAT_HINT_CLASS, HEAT_HINT_TEXT_CLASS, HOME_OVERVIEW_SHEET, POINTER_HINT_CLASS, POINTER_HINT_SHEET } from '@dsh-claude-style/client/mechanisms'
import { surfaceAttribute, surfaceClass } from '../../fixtures/surface'

const ROOT = surfaceAttribute('skin.root')
const TIP = surfaceAttribute('home.heat-tip')
export const ZOOM = surfaceAttribute('skin.page-zoom')
export const COLUMNS = 26
export const ROWS = 7

/** Register the pointer exit and the mounts' disposals after every spec in the file. */
export function tipCleanups() {
  const cleanups: (() => void)[] = []
  afterEach(async () => {
    await userEvent.unhover(document.body)
    while (cleanups.length > 0) cleanups.pop()!()
  })
  return cleanups
}

/** The usage panel's box holding one 26-week grid whose cells all carry the same tip, under the shipped sheet. */
export function mountHeatGrid(cleanups: (() => void)[], options: { short?: boolean } = {}) {
  const sheet = document.createElement('style')
  sheet.textContent = POINTER_HINT_SHEET + HOME_OVERVIEW_SHEET
  const panel = document.createElement('div')
  panel.style.cssText = 'width:480px;padding:12px;overflow:auto;box-sizing:border-box;margin:120px 40px'
  const grid = document.createElement('div')
  grid.className = surfaceClass('home.heat-grid')
  if (options.short === true) grid.style.height = '24px'
  for (let i = 0; i < COLUMNS * ROWS; i += 1) {
    const cell = document.createElement('span')
    cell.className = surfaceClass('home.heat-cell')
    cell.setAttribute(TIP, '9月29日 — 4.1B Token')
    grid.append(cell)
  }
  const pill = document.createElement('span')
  pill.className = `${HEAT_HINT_CLASS} ${POINTER_HINT_CLASS}`
  const words = document.createElement('span')
  words.className = HEAT_HINT_TEXT_CLASS
  pill.append(words)
  grid.append(pill)
  panel.append(grid)
  document.head.append(sheet)
  document.body.setAttribute(ROOT, '')
  document.body.append(panel)
  cleanups.push(() => { panel.remove(); sheet.remove(); document.body.removeAttribute(ROOT) })
  return { panel, grid, pill, cells: [...grid.children].filter((child) => child.matches(HEAT_CELL_SELECTOR)) as HTMLElement[] }
}

export const cellAt = (cells: HTMLElement[], column: number, row: number) => cells[column * ROWS + row]!
export const overflows = (panel: HTMLElement) => panel.scrollWidth > panel.clientWidth
export function pillBox(grid: HTMLElement, pill: HTMLElement) {
  const gridBox = grid.getBoundingClientRect()
  const box = pill.getBoundingClientRect()
  return { left: box.left - gridBox.left, right: box.right - gridBox.left, top: box.top - gridBox.top, bottom: box.bottom - gridBox.top }
}
