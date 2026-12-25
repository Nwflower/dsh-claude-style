import { expect, test } from 'vitest'
import { userEvent } from 'vitest/browser'
import { showHeatTip } from '@dsh-claude-style/client/mechanisms'
import { cellAt, mountHeatGrid, ROWS, tipCleanups } from './tip-fixture'

/** Hover a range of the grid's weeks and keep judging the panel's height at every day. */
export function tipHeightSuite(from: number, to: number, label: string) {
  const cleanups = tipCleanups()
  test(`hovering ${label} leaves the panel's own height where it was`, async () => {
    const { panel, grid, cells } = mountHeatGrid(cleanups)
    const height = panel.clientHeight
    const scroll = panel.scrollHeight
    for (let column = from; column < to; column += 1) {
      for (let row = 0; row < ROWS; row += 1) {
        const cell = cellAt(cells, column, row)
        await userEvent.hover(cell)
        showHeatTip(cell, grid)
        // The tip travels over the grid; the panel keeps its own box, so nothing
        // under the pointer moves the edge of the card the reader looks at.
        expect(panel.clientHeight).toBe(height)
        expect(panel.scrollHeight).toBe(scroll)
      }
    }
  }, 20000)
}
