/**
 * Search rows for contributed Plugins workspace sections on hosts that declare
 * `plugins.section.detail` and serve `pluginNavigation.openSection`. Every row
 * opens through `openSection(sectionId, entryId)`. The Plugins page renders a
 * section entry as `plugins.section.detail` whenever its `packageName` does not
 * resolve in `listedByName`, and as that package's detail page when it does
 * (`PluginManagerPage.tsx` `activeSectionPkg`). So only entries whose
 * `packageName` resolves in `listedPackageNames` are left out, avoiding a
 * duplicate beside the package's row; entries with an unlisted, hidden or
 * uninstalled `packageName` still get their own rows and open their own `entryId`.
 */
import type { HostPluginPackageInfo, HostPluginSectionEntry, HostPluginSectionGroup, HostPluginSectionSnapshot } from '@dsh-claude-style/contracts/services'
import type { SearchRow } from './sources'

export const PLUGINS_SECTION_DETAIL_SLOT = 'plugins.section.detail'

const MAX_LABEL_SEARCH_CHARS = 512
const MAX_GROUP_LABELS = 24

/** Bundles `ui-plugin-manager` never lists on the Plugins page even while enabled (`official-bundles` `HIDDEN_BUNDLES`). */
const HIDDEN_BUNDLES: ReadonlySet<string> = new Set([
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-desktop-host',
  '@deepseek-ai/dsh-headless',
  '@deepseek-ai/dsh-sdk-app',
  '@deepseek-ai/dsh-sdk-preset',
  '@deepseek-ai/dsh-acp-app',
  '@deepseek-ai/dsh-sdk-minimal',
  '@deepseek-ai/dsh-cua-mcp',
  '@deepseek-ai/dsh-experimental-tool-worktree',
  '@deepseek-ai/dsh-client-ui-exec-host',
])

/** Bundles `ui-plugin-manager` lists only in the Desktop renderer (`DESKTOP_ONLY_BUNDLES`). */
const DESKTOP_ONLY_BUNDLES: ReadonlySet<string> = new Set(['@deepseek-ai/dsh-office-frame-forwarding-bundle'])

function nonEmptyText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function entriesOf(snapshot: HostPluginSectionSnapshot): readonly HostPluginSectionEntry[] {
  return Array.isArray(snapshot.entries) ? snapshot.entries : []
}

/**
 * The package names `PluginManagerPage`'s `listedByName` resolves, mirrored from
 * the `listed` filter over the manager store's `packages` (`state.packages`):
 * not hidden (or desktop-only outside Desktop), listed by default or enabled /
 * installed / running rows, and installed, official or carrying an error.
 */
export function listedPackageNames(
  packages: readonly HostPluginPackageInfo[] | null | undefined,
  desktop: boolean,
): Set<string> {
  const names = new Set<string>()
  if (!Array.isArray(packages)) return names
  for (const pkg of packages) {
    if (pkg === null || typeof pkg !== 'object' || typeof pkg.name !== 'string' || pkg.name === '') continue
    if (HIDDEN_BUNDLES.has(pkg.name)) continue
    if (!desktop && DESKTOP_ONLY_BUNDLES.has(pkg.name)) continue
    const rows: readonly { enabled?: boolean }[] = Array.isArray(pkg.rows) ? pkg.rows : []
    const rowsRunning = rows.some(row => row !== null && typeof row === 'object' && row.enabled === true)
    if (pkg.listedByDefault === false && pkg.enabled !== true && pkg.installed !== true && !rowsRunning) continue
    if (pkg.installed !== true && pkg.official !== true && pkg.error === undefined) continue
    names.add(pkg.name)
  }
  return names
}

/** Whether `openSection` on this entry lands on a listed package's detail page instead of `plugins.section.detail`. */
function resolvesToListedPackage(entry: HostPluginSectionEntry, listedPackages?: ReadonlySet<string> | null): boolean {
  return typeof entry?.packageName === 'string'
    && listedPackages !== undefined
    && listedPackages !== null
    && listedPackages.has(entry.packageName)
}

/**
 * The `entryId` a group row passes to `openSection`: first an entry rendered by
 * `plugins.section.detail` (`activeSectionPkg` absent, so `packageName` absent or
 * not in `listedPackages`), else the header action's `entryId`, else the first entry id.
 */
export function sectionEntryTargetId(snapshot: HostPluginSectionSnapshot, listedPackages?: ReadonlySet<string> | null): string | null {
  const entries = entriesOf(snapshot)
  for (const entry of entries) {
    const id = nonEmptyText(entry?.id)
    if (id !== null && !resolvesToListedPackage(entry, listedPackages)) return id
  }
  const actionEntry = nonEmptyText(snapshot.action?.entryId)
  if (actionEntry !== null) return actionEntry
  for (const entry of entries) {
    const id = nonEmptyText(entry?.id)
    if (id !== null) return id
  }
  return null
}

/** Build plugin-kind rows for one group list, opening every row via `openSection`. */
export function pluginSectionRows(
  groups: readonly HostPluginSectionGroup[],
  openSection: (sectionId: string, entryId: string) => void,
  listedPackages?: ReadonlySet<string> | null,
): SearchRow[] {
  if (!Array.isArray(groups)) return []
  const rows: SearchRow[] = []
  const seenGroups = new Set<string>()
  const seenEntries = new Set<string>()
  for (const group of groups) {
    if (group === null || typeof group !== 'object') continue
    const sectionId = nonEmptyText(group.id)
    const snapshot = group.snapshot
    if (sectionId === null || snapshot === null || typeof snapshot !== 'object') continue
    const sectionLabel = nonEmptyText(snapshot.label) ?? sectionId
    const entries = entriesOf(snapshot)
    const targetEntryId = sectionEntryTargetId(snapshot, listedPackages)
    if (targetEntryId !== null && !seenGroups.has(sectionId)) {
      seenGroups.add(sectionId)
      const memberLabels: string[] = []
      for (const entry of entries.slice(0, MAX_GROUP_LABELS)) {
        const label = nonEmptyText(entry?.label)
        if (label !== null) memberLabels.push(label)
      }
      const searchLabel = `${sectionId} ${memberLabels.join(' ')}`.slice(0, MAX_LABEL_SEARCH_CHARS)
      const openId = targetEntryId
      rows.push({
        kind: 'plugin',
        id: `plugin-section:${sectionId}`,
        title: sectionLabel,
        detail: sectionId,
        icon: 'plugin',
        label: searchLabel,
        run() { openSection(sectionId, openId) },
      })
    }
    for (const entry of entries) {
      const entryId = nonEmptyText(entry?.id)
      const entryLabel = nonEmptyText(entry?.label)
      if (entryId === null || entryLabel === null || resolvesToListedPackage(entry, listedPackages)) continue
      const key = JSON.stringify([sectionId, entryId])
      if (seenEntries.has(key)) continue
      seenEntries.add(key)
      const iconSrc = nonEmptyText(entry.iconSrc)
      rows.push({
        kind: 'plugin',
        id: `plugin-section-entry:${sectionId}:${entryId}`,
        title: entryLabel,
        detail: sectionLabel,
        icon: 'plugin',
        ...(iconSrc === null ? {} : { image: iconSrc }),
        label: `${entryId} ${sectionLabel}`.slice(0, MAX_LABEL_SEARCH_CHARS),
        run() { openSection(sectionId, entryId) },
      })
    }
  }
  return rows
}
