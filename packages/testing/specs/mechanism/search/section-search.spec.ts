/**
 * Palette search integration for contributed Plugins workspace sections: when
 * `plugins.section.detail` is declared through `slots.inject` and
 * `pluginNavigation.openSection` is served, searching group labels, custom
 * entry labels or `packageName` labels that resolve to no listed package finds
 * rows that open through `openSection`, and declaration/service arrivals after
 * `open` (or after the bounded microtask retry budget) still attach and repaint
 * without reopening. On hosts without that declaration, existing bundle and
 * action search stands unchanged.
 *
 * @capability search
 * @features search
 * @risk A search result for a settings group opens the wrong page, misses contributed sections when slot declaration precedes pluginNavigation, duplicates a listed package, or keeps firing after close/dispose.
 */
import { afterEach, expect, test } from 'vitest'
import { createSearchSources } from '@dsh-claude-style/client/mechanisms'
import type { SearchRow } from '@dsh-claude-style/client/mechanisms'
import type { HostPluginPackagesSnapshot, HostPluginSectionGroup } from '@dsh-claude-style/contracts/services'
import { createSource } from '../../fixtures/slot-host'
import { createDeclaredSlotEnv, runCleanups, settle } from '../../fixtures/declared-slots'

const DETAIL_SLOT = 'plugins.section.detail'

const GROUPS: readonly HostPluginSectionGroup[] = [{
  id: 'connectors',
  snapshot: {
    label: 'Connectors',
    entries: [
      { id: 'pkg:official', label: 'Official Connector', packageName: '@scope/official-connector' },
      { id: 'server:custom-a', label: 'Custom Alpha Server' },
      { id: 'pkg:hidden-base', label: 'Hidden Base Item', packageName: '@deepseek-ai/dsh-base' },
      { id: 'pkg:unlisted-pack', label: 'Unlisted Pack Item', packageName: '@scope/unlisted-pack' },
    ],
  },
}]

type SlotEnv = ReturnType<typeof createDeclaredSlotEnv>
type SectionsSource = ReturnType<typeof createSource<readonly HostPluginSectionGroup[]>>

interface ManagerFixture {
  source: ReturnType<typeof createSource<HostPluginPackagesSnapshot>>
  ensureCalls: { count: number }
}

function addSectionsFace(env: SlotEnv, source: SectionsSource, manager?: ManagerFixture): () => void {
  return env.addEntry('main', {
    options: { key: 'plugins' },
    component: () => null,
    inject: () => ({
      hooks: {
        sections: source,
        ...(manager === undefined ? {} : { pluginManager: manager.source }),
      },
      ...(manager === undefined ? {} : { ensure: () => { manager.ensureCalls.count += 1 } }),
    }),
  })
}

function managerFixture(): ManagerFixture {
  const source = createSource<HostPluginPackagesSnapshot>({
    status: 'ready',
    packages: [
      { name: '@scope/bundle-one', official: true, installed: true },
      { name: '@scope/official-connector', official: true, installed: true },
      { name: '@deepseek-ai/dsh-base', official: true, installed: true, enabled: true },
    ],
  })
  return { source, ensureCalls: { count: 0 } }
}

function searchServices(nav: Record<string, unknown>) {
  return {
    pluginNavigation: nav,
    'remote.pluginInventory': {
      list: async () => ({ ok: true, value: { managementAvailable: true } }),
    },
    'remote.pluginManager': {
      listBundles: async () => ({
        ok: true,
        value: [{ name: '@scope/bundle-one', meta: { title: 'Bundle One' }, description: 'Installed bundle' }],
      }),
    },
  }
}

function servicesWithoutNav(nav: Record<string, unknown>): Record<string, unknown> {
  const services: Record<string, unknown> = { ...searchServices(nav) }
  delete services.pluginNavigation
  return services
}

function navRecorder() {
  const opened: Array<[string, string]> = []
  const bundles: string[] = []
  const nav = {
    openBundle(name: string) { bundles.push(name) },
    openSection(sectionId: string, entryId: string) { opened.push([sectionId, entryId]) },
  }
  return { nav, opened, bundles }
}

async function openSources(env: SlotEnv) {
  const sources = createSearchSources(env.ctx, () => {})
  let notifies = 0
  sources.open(() => { notifies += 1 })
  for (let i = 0; i < 40 && sources.pending('plugin'); i++) await new Promise(resolve => setTimeout(resolve, 5))
  await settle()
  return { sources, notifies: () => notifies }
}

function sectionRows(sources: ReturnType<typeof createSearchSources>, query: string): SearchRow[] {
  return sources.sections(query, 'plugin', []).flatMap(section => section.rows).filter(row => row.id.startsWith('plugin-section'))
}

function findRow(rows: SearchRow[], title: string): SearchRow {
  const row = rows.find(item => item.title === title)
  if (row === undefined) throw new Error(`row not found: ${title}; got ${rows.map(item => item.title).join(', ')}`)
  return row
}

afterEach(() => {
  runCleanups()
  document.body.innerHTML = ''
})

test('declared plugins.section.detail surfaces detail entries and omits only listed package entries', async () => {
  const { nav, opened, bundles } = navRecorder()
  const env = createDeclaredSlotEnv({ declared: [DETAIL_SLOT], services: searchServices(nav) })
  const sectionsSource = createSource<readonly HostPluginSectionGroup[]>(GROUPS)
  const manager = managerFixture()
  addSectionsFace(env, sectionsSource, manager)

  const { sources } = await openSources(env)
  expect(env.injectedKeys).toContain(DETAIL_SLOT)
  expect(manager.ensureCalls.count).toBe(1)

  findRow(sectionRows(sources, 'connectors'), 'Connectors').run()
  expect(opened).toEqual([['connectors', 'server:custom-a']])

  findRow(sectionRows(sources, 'Custom Alpha'), 'Custom Alpha Server').run()
  expect(opened[1]).toEqual(['connectors', 'server:custom-a'])

  const bundleHits = sources.sections('Bundle One', 'plugin', []).flatMap(section => section.rows)
  findRow(bundleHits, 'Bundle One').run()
  expect(bundles).toEqual(['@scope/bundle-one'])

  // Listed in manager `packages`: resolves to package detail, so no duplicate section-entry row.
  const officialEntryIds = sectionRows(sources, 'Official Connector').map(row => row.id)
  expect(officialEntryIds).not.toContain('plugin-section-entry:connectors:pkg:official')

  // HIDDEN and unlisted packageName entries do not resolve in listedByName: they render and open as section entries.
  findRow(sectionRows(sources, 'Hidden Base'), 'Hidden Base Item').run()
  expect(opened.at(-1)).toEqual(['connectors', 'pkg:hidden-base'])
  findRow(sectionRows(sources, 'Unlisted Pack'), 'Unlisted Pack Item').run()
  expect(opened.at(-1)).toEqual(['connectors', 'pkg:unlisted-pack'])

  // Manager package store updates recompute which entries resolve to a listed package without reopening.
  manager.source.set({
    status: 'ready',
    packages: [...(manager.source.getSnapshot().packages ?? []), { name: '@scope/unlisted-pack', official: true, installed: true }],
  })
  await settle()
  expect(sectionRows(sources, 'Unlisted Pack').map(row => row.id)).not.toContain('plugin-section-entry:connectors:pkg:unlisted-pack')

  // Live source update and declaration epochs while open.
  sectionsSource.set([{
    id: 'connectors',
    snapshot: {
      label: 'Connectors',
      entries: [...GROUPS[0].snapshot.entries, { id: 'server:new-beta', label: 'New Beta MCP' }],
    },
  }])
  await settle()
  findRow(sectionRows(sources, 'New Beta'), 'New Beta MCP').run()
  expect(opened.at(-1)).toEqual(['connectors', 'server:new-beta'])

  env.setDeclared(DETAIL_SLOT, false)
  expect(sectionRows(sources, 'New Beta')).toEqual([])
  env.setDeclared(DETAIL_SLOT, true)
  expect(sectionRows(sources, 'New Beta').some(row => row.title === 'New Beta MCP')).toBe(true)

  sources.dispose()
  expect(sources.sections('New Beta', 'plugin', [])).toEqual([])
})

test('hosts without the declared slot or openSection keep existing search rows and never offer broken targets', async () => {
  const { nav: navWithOpen, opened } = navRecorder()
  const env = createDeclaredSlotEnv({ declared: [], services: searchServices(navWithOpen) })
  const sectionsSource = createSource<readonly HostPluginSectionGroup[]>(GROUPS)
  addSectionsFace(env, sectionsSource)
  const { sources } = await openSources(env)
  const rows = sectionRows(sources, 'Connectors')
  expect(rows).toEqual([])
  sources.dispose()
  expect(opened).toEqual([])

  // Slot declared and face present, but pluginNavigation lacks openSection: retries never produce broken rows.
  const { nav: bareNav } = navRecorder()
  const withoutOpenSection = { openBundle: bareNav.openBundle }
  const envNoMethod = createDeclaredSlotEnv({
    declared: [DETAIL_SLOT],
    services: searchServices(withoutOpenSection),
  })
  addSectionsFace(envNoMethod, sectionsSource)
  const withoutMethod = createSearchSources(envNoMethod.ctx, () => {})
  withoutMethod.open(() => {})
  await settle()
  expect(sectionRows(withoutMethod, 'Connectors')).toEqual([])
  withoutMethod.dispose()
})

test('declaration and open palette preceding pluginNavigation bind once the service arrives and repaint', async () => {
  // Case A: slot declared and main face ready before open, pluginNavigation arrives in a later microtask.
  const first = navRecorder()
  const envA = createDeclaredSlotEnv({ declared: [DETAIL_SLOT], services: servicesWithoutNav(first.nav) })
  const sourceA = createSource<readonly HostPluginSectionGroup[]>(GROUPS)
  addSectionsFace(envA, sourceA, managerFixture())
  const sourcesA = createSearchSources(envA.ctx, () => {})
  let notifiesA = 0
  sourcesA.open(() => { notifiesA += 1 })
  expect(sectionRows(sourcesA, '')).toEqual([])
  const beforeBindA = notifiesA
  queueMicrotask(() => { envA.setService('pluginNavigation', first.nav) })
  await settle()
  expect(notifiesA).toBeGreaterThan(beforeBindA)
  findRow(sectionRows(sourcesA, 'Custom Alpha'), 'Custom Alpha Server').run()
  expect(first.opened).toEqual([['connectors', 'server:custom-a']])
  sourcesA.close()
  expect(sectionRows(sourcesA, 'Custom Alpha')).toEqual([])
  sourcesA.dispose()

  // Case B: palette already open while slot undeclared; slots.inject declaration callback runs before pluginNavigation provide in one turn.
  const second = navRecorder()
  const envB = createDeclaredSlotEnv({ declared: [], services: servicesWithoutNav(second.nav) })
  const sourceB = createSource<readonly HostPluginSectionGroup[]>(GROUPS)
  addSectionsFace(envB, sourceB, managerFixture())
  const sourcesB = createSearchSources(envB.ctx, () => {})
  let notifiesB = 0
  sourcesB.open(() => { notifiesB += 1 })
  await settle()
  const beforeDeclareB = notifiesB
  envB.setDeclared(DETAIL_SLOT, true)
  expect(sectionRows(sourcesB, '')).toEqual([])
  envB.setService('pluginNavigation', second.nav)
  await settle()
  expect(notifiesB).toBeGreaterThan(beforeDeclareB)
  findRow(sectionRows(sourcesB, 'Connectors'), 'Connectors').run()
  expect(second.opened).toEqual([['connectors', 'server:custom-a']])
  sourcesB.dispose()
})

test('microtask retries stay bounded without timers and late service or main face changes bind until close/dispose', async () => {
  const first = navRecorder()
  const env = createDeclaredSlotEnv({ declared: [DETAIL_SLOT], services: servicesWithoutNav(first.nav) })
  const sourceA = createSource<readonly HostPluginSectionGroup[]>(GROUPS)
  const removeMainA = addSectionsFace(env, sourceA)

  const ctxWithGet = env.ctx as { get: (name: string) => unknown }
  const baseGet = ctxWithGet.get.bind(ctxWithGet)
  let pluginNavReads = 0
  ctxWithGet.get = (name: string) => {
    if (name === 'pluginNavigation') pluginNavReads += 1
    return baseGet(name)
  }

  const sources = createSearchSources(env.ctx, () => {})
  let notifies = 0
  sources.open(() => { notifies += 1 })
  // settle() drains every chained microtask: a self-sustaining microtask loop would never let its setTimeout resolve.
  await settle()
  const settledNotifies = notifies
  pluginNavReads = 0
  await new Promise(resolve => setTimeout(resolve, 30))
  expect(pluginNavReads).toBe(0)
  expect(notifies).toBe(settledNotifies)
  expect(sectionRows(sources, '')).toEqual([])

  // Beyond the microtask budget, the ctx.inject service listener still catches a late pluginNavigation.
  env.setService('pluginNavigation', first.nav)
  await settle()
  findRow(sectionRows(sources, 'Custom Alpha'), 'Custom Alpha Server').run()
  expect(first.opened).toEqual([['connectors', 'server:custom-a']])

  // HMR-style main registration replacement moves the subscription to the new sections source only.
  const nextGroups: readonly HostPluginSectionGroup[] = [{
    id: 'beta-tools',
    snapshot: { label: 'Beta Tools', entries: [{ id: 'entry:beta-one', label: 'Beta Tool One' }] },
  }]
  const sourceB = createSource<readonly HostPluginSectionGroup[]>(nextGroups)
  removeMainA()
  addSectionsFace(env, sourceB)
  await settle()
  findRow(sectionRows(sources, 'Beta Tool'), 'Beta Tool One').run()
  expect(first.opened.at(-1)).toEqual(['beta-tools', 'entry:beta-one'])

  const beforeOldSourceEmit = notifies
  sourceA.set(GROUPS)
  await settle()
  expect(notifies).toBe(beforeOldSourceEmit)

  // Service replacement (HMR re-provide) rebinds navigation; openSection calls reach the new implementation.
  const second = navRecorder()
  env.setService('pluginNavigation', second.nav)
  await settle()
  findRow(sectionRows(sources, 'Beta Tool'), 'Beta Tool One').run()
  expect(second.opened).toEqual([['beta-tools', 'entry:beta-one']])
  expect(first.opened.filter(([, entryId]) => entryId === 'entry:beta-one').length).toBe(1)

  // close() releases subscriptions and pending retries; reopening works; dispose() ends all future callbacks.
  sources.close()
  const afterClose = notifies
  sourceB.set([{ id: 'beta-tools', snapshot: { label: 'Beta Tools', entries: [{ id: 'entry:after-close', label: 'After Close Entry' }] } }])
  env.setService('pluginNavigation', undefined)
  await settle()
  expect(notifies).toBe(afterClose)
  expect(sectionRows(sources, '')).toEqual([])

  env.setService('pluginNavigation', first.nav)
  sources.open(() => { notifies += 1 })
  await settle()
  expect(sectionRows(sources, '').some(row => row.id === 'plugin-section:beta-tools')).toBe(true)

  sources.dispose()
  sources.dispose()
  const afterDispose = notifies
  env.setDeclared(DETAIL_SLOT, false)
  env.setDeclared(DETAIL_SLOT, true)
  env.setService('pluginNavigation', second.nav)
  sourceB.set(nextGroups)
  await settle()
  expect(notifies).toBe(afterDispose)
  expect(sectionRows(sources, '')).toEqual([])
})
