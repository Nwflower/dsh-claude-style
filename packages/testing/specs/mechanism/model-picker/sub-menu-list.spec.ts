/**
 * The chunked level-2 model list indexes the catalog in memory, mounts only the
 * chunks near the viewport for large catalogs, discards unmounted row DOM
 * cleanly and rebuilds via `buildModelOption` on remount so peak-rate lookups
 * and inline labels never go stale or disappear after pruning, while updating
 * selections in place on mounted rows.
 *
 * @capability model-picker
 * @features model
 * @risk Large catalogs freeze opening or leave stale/missing peak-rate badges when virtualized rows unmount, get pruned by rate refresh, and later remount on scroll.
 */
import { afterEach, expect, test } from 'vitest'
import { createModelRows, createSubMenuList } from '@dsh-claude-style/client/mechanisms'
import { createHoverIntent } from '@dsh-claude-style/client/pure'
import type { HostModelEntry, HostModelGroup } from '@dsh-claude-style/contracts/services'
import { cleanups, createSlotHost, runCleanups } from '../../fixtures/slot-host'

afterEach(() => {
  runCleanups()
  document.body.innerHTML = ''
})

function buildCatalog(count: number): HostModelGroup[] {
  const models: HostModelEntry[] = []
  for (let i = 0; i < count; i += 1) {
    models.push({ id: `model-${String(i).padStart(3, '0')}`, name: `Model ${String(i).padStart(3, '0')}` })
  }
  return [
    { id: 'deepseek-official', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] },
    { id: 'openrouter', name: 'OpenRouter', models },
  ]
}

function setupList(groups: HostModelGroup[]) {
  const host = createSlotHost('sess-chunk')
  const body = document.createElement('div')
  body.style.height = '320px'
  body.style.overflowY = 'auto'
  body.style.position = 'relative'
  const emptyStatus = document.createElement('div')
  emptyStatus.hidden = true
  document.body.appendChild(body)

  const openSub = () => { body.hidden = false }
  const closeSub = () => { body.hidden = true }
  const subHoverIntent = createHoverIntent(openSub, closeSub, 0, 0)
  cleanups.push(subHoverIntent.cancel)

  const rows = createModelRows({
    ctx: host.ctx,
    pickModel() {},
    subHoverIntent,
    isSubOpen: () => !body.hidden,
    closeSub,
    openSub,
    rate: () => null,
  })
  const list = createSubMenuList({ body, emptyStatus, rows })
  cleanups.push(() => list.release())

  const current = { group: groups[0]!, model: groups[0]!.models[0]! }
  list.rebuildIndex(groups, current)
  list.applyFilter('')
  return { body, emptyStatus, rows, list, groups }
}

test('mounts only the viewport window for large catalogs and rebuilds unmounted rows cleanly on remount', () => {
  const groups = buildCatalog(240)
  const { body, list } = setupList(groups)

  const mountedInitially = body.querySelectorAll('[role="menuitemradio"]')
  expect(mountedInitially.length).toBeGreaterThan(0)
  expect(mountedInitially.length).toBeLessThan(240)

  const firstRowBefore = body.querySelector('[role="menuitemradio"][aria-label="Model 000"]')
  expect(firstRowBefore).not.toBeNull()

  // Scroll past unmount overscan so top chunks unmount and are discarded.
  body.scrollTop = body.scrollHeight
  body.dispatchEvent(new Event('scroll'))
  expect(body.querySelector('[role="menuitemradio"][aria-label="Model 239"]')).not.toBeNull()
  expect(body.querySelector('[role="menuitemradio"][aria-label="Model 000"]')).toBeNull()

  body.scrollTop = 0
  body.dispatchEvent(new Event('scroll'))

  const firstRowAfter = body.querySelector('[role="menuitemradio"][aria-label="Model 000"]')
  expect(firstRowAfter).not.toBeNull()
  expect(firstRowAfter).not.toBe(firstRowBefore)

  // Selection updates mounted rows in place without rebuilding them.
  list.syncSelection({ group: groups[1]!, model: groups[1]!.models[0]! })
  const sameRowAfterPick = body.querySelector('[role="menuitemradio"][aria-label="Model 000"]')
  expect(sameRowAfterPick).toBe(firstRowAfter)
  expect(sameRowAfterPick!.getAttribute('aria-checked')).toBe('true')
})

test('filters across all groups with space-separated tokens and mounts off-screen targets on keyboard navigation', () => {
  const groups = buildCatalog(240)
  const { body, emptyStatus, list } = setupList(groups)

  list.moveActive(-1)
  const lastRow = body.querySelector('[role="menuitemradio"][aria-label="Model 239"]')
  expect(lastRow).not.toBeNull()
  expect(list.activeOrFirst(false)).toEqual({ provider: 'openrouter', modelId: 'model-239' })
  list.moveActive(1)
  expect(list.activeOrFirst(false)).toEqual({ provider: 'openrouter', modelId: 'model-000' })

  const hitCount = list.applyFilter('openrouter 123')
  expect(hitCount).toBe(1)
  expect(emptyStatus.hidden).toBe(true)
  expect(body.querySelectorAll('[role="menuitemradio"]').length).toBe(1)
  expect(body.querySelector('[role="menuitemradio"][aria-label="Model 123"]')).not.toBeNull()

  const emptyCount = list.applyFilter('nonexistent-model-xyz')
  expect(emptyCount).toBe(0)
  expect(emptyStatus.hidden).toBe(false)
})
