/**
 * @capability heat-grid
 * @features home
 * @risk A homepage decoration covers day tips, moves the grid, leaks into a sample, or remains attached after the live panel changes.
 */
import { expect, test, vi } from 'vitest'
import { createHomeOverview, installPluginApi } from '@dsh-claude-style/client/mechanisms'
import { homePanelData } from '@dsh-claude-style/client/pure'
import { createDeclaredSlotEnv, runCleanups } from '../../fixtures/declared-slots'
import { surfaceAttribute, surfaceSelector } from '../../fixtures/surface'
import { mountHeatGrid, tipCleanups } from './tip-fixture'

const cleanups = tipCleanups()
const gridSelector = surfaceSelector('home.heat-grid')
const extension = `[${surfaceAttribute('skin.extension')}="home.heatmap"]`

test('only a live grid hosts decorations, across rerenders, zoom and the cold-start handover', async () => {
  const { grid: sample } = mountHeatGrid(cleanups)
  const env = createDeclaredSlotEnv()
  cleanups.push(runCleanups, installPluginApi(env.ctx, {}))
  const api = window.__DSH_CLAUDE_STYLE_CONTROLS__!
  const data = homePanelData({
    scope: 'all', value: null, computing: true, error: null, loading: false, answeredAt: null,
  }, null, 'all', 0)
  const overview = createHomeOverview()
  const cold = env.mount(overview.view(data))
  await vi.waitFor(() => expect(cold.container.querySelector(gridSelector)).toBeTruthy())
  const grid = cold.container.querySelector<HTMLElement>(gridSelector)!
  const before = grid.getBoundingClientRect().toJSON()
  expect(grid.querySelector(extension)).toBeNull()
  const mounts: HTMLElement[] = []
  const contexts: unknown[] = []
  const releases: HTMLElement[] = []
  const stop = api.register('home.heatmap', (element, context) => {
    mounts.push(element)
    contexts.push(context)
    return () => { releases.push(element) }
  })
  cleanups.push(stop)
  expect(contexts).toEqual([{}])
  expect(sample.querySelector(extension)).toBeNull()
  const overlay = mounts[0]!
  expect(overlay.parentElement).toBe(grid)
  expect(getComputedStyle(overlay).pointerEvents).toBe('none')
  expect(grid.getBoundingClientRect().toJSON()).toEqual(before)
  cold.container.style.zoom = '1.25'
  expect(overlay.getBoundingClientRect().toJSON()).toEqual(grid.getBoundingClientRect().toJSON())
  cold.update(overview.view(data))
  await cold.settled()
  expect(mounts).toHaveLength(1)

  const dock = env.mount(createHomeOverview().view(data))
  await vi.waitFor(() => expect(dock.container.querySelector(extension)).toBeTruthy())
  expect(overlay.isConnected).toBe(false)
  expect(releases).toEqual([overlay])
  cold.update(null)
  await cold.settled()
  expect(mounts[1]!.isConnected).toBe(true)
  dock.update(null)
  await vi.waitFor(() => expect(releases).toHaveLength(2))
  dock.update(createHomeOverview().view(data))
  await vi.waitFor(() => expect(mounts).toHaveLength(3))
  stop()
  stop()
  expect(releases).toEqual(mounts)
  expect(dock.container.querySelector(extension)).toBeNull()
  const errors: unknown[] = []
  const report = (event: ErrorEvent) => {
    errors.push(event.error)
    event.preventDefault()
  }
  window.addEventListener('error', report)
  cleanups.push(() => window.removeEventListener('error', report))
  const failure = new Error('decoration unavailable')
  const off = api.register('home.heatmap', () => { throw failure })
  expect(errors).toEqual([failure])
  expect(dock.container.querySelector(extension)).toBeNull()
  const successor: HTMLElement[] = []
  const replace = api.register('home.heatmap', () => () => {
    api.register('home.heatmap', slot => { successor.push(slot) })
  })
  off()
  replace()
  expect(successor).toHaveLength(1)
  expect(dock.container.querySelector(extension)).toBe(successor[0])
})
