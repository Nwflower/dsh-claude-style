/**
 * Pure plugin-section search rows: group rows and entries that render
 * `plugins.section.detail` open `openSection(sectionId, entryId)` on their own
 * ids. Only entries whose `packageName` resolves in the page's `listed` packages
 * are omitted; unlisted, hidden or uninstalled `packageName` entries keep rows.
 *
 * @capability search
 * @features search
 * @risk Searching a contributed settings group or custom entry fails to find it, opens the wrong entry id, or omits an entry the host renders through plugins.section.detail instead of a package page.
 */
import { expect, test } from 'vitest'
import { listedPackageNames, pluginSectionRows, sectionEntryTargetId } from '@dsh-claude-style/client/pure'
import type { HostPluginPackageInfo, HostPluginSectionGroup, HostPluginSectionSnapshot } from '@dsh-claude-style/contracts/services'

const LISTED = new Set(['@deepseek-ai/connector-github', 'a'])

const GROUPS: HostPluginSectionGroup[] = [{
  id: 'connectors',
  snapshot: {
    label: 'Connectors',
    entries: [
      { id: 'pkg:github', label: 'GitHub Connector', packageName: '@deepseek-ai/connector-github', iconSrc: '/icons/github.svg' },
      { id: 'server:mcp-build', label: 'Build MCP Server', iconSrc: '/icons/mcp.svg' },
      { id: 'server:mcp-build', label: 'Duplicate Build MCP' },
    ],
  },
}, {
  id: 'empty-section',
  snapshot: { label: 'Empty Group', entries: [] },
}]

function entryIds(rows: ReturnType<typeof pluginSectionRows>): string[] {
  return rows.map(row => row.id)
}

test('listedPackageNames mirrors the Plugins page listed filter including hidden, desktop-only, listedByDefault and error rules', () => {
  const packages: HostPluginPackageInfo[] = [
    { name: '@deepseek-ai/connector-github', official: true, installed: true, enabled: true },
    { name: '@deepseek-ai/dsh-base', official: true, installed: true, enabled: true },
    { name: '@deepseek-ai/dsh-office-frame-forwarding-bundle', official: true, installed: true, enabled: true },
    { name: '@scope/hidden-by-default-off', official: true, installed: false, enabled: false, listedByDefault: false, rows: [] },
    { name: '@scope/hidden-flag-running-rows', official: true, installed: false, enabled: false, listedByDefault: false, rows: [{ enabled: true }, { enabled: false }] },
    { name: '@scope/hidden-flag-enabled', official: false, installed: false, enabled: true, rows: [] },
    { name: '@scope/unlisted-uninstalled', official: false, installed: false, enabled: false, listedByDefault: false, rows: [] },
    { name: '@scope/listed-catalog-uninstalled', official: true, installed: false, enabled: false },
    { name: '@scope/broken-installed', official: false, installed: true, enabled: false, error: { message: 'load failed' } },
  ]
  const web = listedPackageNames(packages, false)
  expect([...web].sort()).toEqual([
    '@deepseek-ai/connector-github',
    '@scope/hidden-flag-running-rows',
    '@scope/listed-catalog-uninstalled',
    '@scope/broken-installed',
  ].sort())
  expect(web.has('@scope/hidden-flag-enabled')).toBe(false)
  expect(web.has('@scope/hidden-by-default-off')).toBe(false)
  expect(web.has('@scope/unlisted-uninstalled')).toBe(false)
  expect(listedPackageNames(packages, true).has('@deepseek-ai/dsh-office-frame-forwarding-bundle')).toBe(true)
  expect(web.has('@deepseek-ai/dsh-office-frame-forwarding-bundle')).toBe(false)
  expect(web.has('@deepseek-ai/dsh-base')).toBe(false)
  expect(listedPackageNames(undefined, false).size).toBe(0)
  expect(listedPackageNames(null, true).size).toBe(0)
})

test('sectionEntryTargetId prefers a plugins.section.detail entry over action or listed package entry', () => {
  expect(sectionEntryTargetId(GROUPS[0].snapshot, LISTED)).toBe('server:mcp-build')
  expect(sectionEntryTargetId({ label: 'Pkg only', entries: [{ id: 'pkg:a', label: 'A', packageName: 'a' }], action: { entryId: 'action:new', label: 'Add' } }, LISTED)).toBe('action:new')
  expect(sectionEntryTargetId({ label: 'Pkg fallback', entries: [{ id: 'pkg:a', label: 'A', packageName: 'a' }] }, LISTED)).toBe('pkg:a')
  expect(sectionEntryTargetId({ label: 'Empty', entries: [] }, LISTED)).toBeNull()
  const unlistedFirst: HostPluginSectionSnapshot = {
    label: 'Mixed',
    action: { entryId: 'action:add', label: 'Add' },
    entries: [
      { id: 'pkg:listed', label: 'Listed', packageName: 'a' },
      { id: 'entry:unlisted-pkg', label: 'Unlisted Package', packageName: '@scope/not-in-manager' },
    ],
  }
  expect(sectionEntryTargetId(unlistedFirst, LISTED)).toBe('entry:unlisted-pkg')
})

test('pluginSectionRows emits group and section-detail entry rows that call openSection once each', () => {
  const opened: string[][] = []
  const rows = pluginSectionRows(GROUPS, (sectionId, entryId) => { opened.push([sectionId, entryId]) }, LISTED)
  expect(entryIds(rows)).toEqual([
    'plugin-section:connectors',
    'plugin-section-entry:connectors:server:mcp-build',
  ])
  expect(rows[0].title).toBe('Connectors')
  expect(rows[0].kind).toBe('plugin')
  expect(rows[0].label).toContain('Build MCP Server')
  expect(rows[1].title).toBe('Build MCP Server')
  expect(rows[1].detail).toBe('Connectors')
  expect(rows[1].image).toBe('/icons/mcp.svg')

  for (const row of rows) row.run()
  expect(opened).toEqual([
    ['connectors', 'server:mcp-build'],
    ['connectors', 'server:mcp-build'],
  ])
  expect(pluginSectionRows([], () => {})).toEqual([])
})

test('packageName entries resolving to no listed package get their own rows and open their own entryId', () => {
  const managerPackages: HostPluginPackageInfo[] = [
    { name: '@deepseek-ai/connector-github', official: true, installed: true },
    { name: '@deepseek-ai/dsh-base', official: true, installed: true, enabled: true },
    { name: '@scope/unlisted-package', official: false, installed: false, listedByDefault: false },
  ]
  const listed = listedPackageNames(managerPackages, false)
  const snapshot: HostPluginSectionSnapshot = {
    label: 'Servers',
    entries: [
      { id: 'entry:github', label: 'Listed GitHub', packageName: '@deepseek-ai/connector-github' },
      { id: 'entry:hidden-base', label: 'Hidden Base Bundle', packageName: '@deepseek-ai/dsh-base' },
      { id: 'entry:unlisted', label: 'Unlisted Bundle Entry', packageName: '@scope/unlisted-package' },
      { id: 'entry:absent', label: 'Absent Package Entry', packageName: '@scope/not-in-manager-at-all' },
    ],
  }
  const groups: HostPluginSectionGroup[] = [{ id: 'servers', snapshot }]
  const opened: Array<[string, string]> = []
  const rows = pluginSectionRows(groups, (sectionId, entryId) => { opened.push([sectionId, entryId]) }, listed)
  expect(entryIds(rows)).toEqual([
    'plugin-section:servers',
    'plugin-section-entry:servers:entry:hidden-base',
    'plugin-section-entry:servers:entry:unlisted',
    'plugin-section-entry:servers:entry:absent',
  ])
  for (const row of rows) row.run()
  expect(opened).toEqual([
    ['servers', 'entry:hidden-base'],
    ['servers', 'entry:hidden-base'],
    ['servers', 'entry:unlisted'],
    ['servers', 'entry:absent'],
  ])

  const noSetRows = pluginSectionRows(groups, () => {})
  expect(noSetRows.some(row => row.id === 'plugin-section-entry:servers:entry:github')).toBe(true)
  expect(pluginSectionRows(groups, () => {}, new Set()).some(row => row.id === 'plugin-section-entry:servers:entry:github')).toBe(true)
})
