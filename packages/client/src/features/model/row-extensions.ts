import { hasExtensions, renderExtensions, type ModelPoint } from '../../core/extensions'
import type { createModelRows } from './rows'
import type { RenderedGroup } from './sub-menu-list'

type Release = () => void
type StandingRow = ReturnType<typeof createModelRows>['painted'][number]

// The shared popover registry admits one open picker, including external seats.
// Keep references to its existing lists for late registrations. Closed cards
// retain their DOM for reuse, so isConnected alone cannot own this lifetime.
let main: HTMLElement | null = null
let sub: HTMLElement | null = null
let rows: readonly StandingRow[] | undefined
let groups: readonly RenderedGroup[] | undefined
let mainLabels: Release[] | undefined
let subLabels: Release[] | undefined
let options: Map<StandingRow, { selected: boolean, release: Release }> | undefined

function inOpenCard(item: HTMLElement) {
  return main?.contains(item) || sub?.contains(item)
}

function syncOptions() {
  if (!rows || !hasExtensions('model-option.trailing')) return
  const standing = rows
  const mounted = options ??= new Map()
  for (const [row, binding] of mounted) {
    if (inOpenCard(row.item)) continue
    mounted.delete(row)
    binding.release()
  }
  for (const row of standing) {
    if (mounted !== options) return
    const { item, provider, modelId } = row
    if (!inOpenCard(item)) continue
    const selected = item.getAttribute('aria-checked') === 'true'
    const previous = mounted.get(row)
    if (previous?.selected === selected) continue
    previous?.release()
    const line = item.querySelector<HTMLElement>('.dsh-claude-model-line')!
    const release = renderExtensions('model-option.trailing', line, { providerId: provider, modelId, selected })
    if (mounted === options && inOpenCard(item)) mounted.set(row, { selected, release })
    else release()
  }
}

function releaseLabels(labels: Release[] | undefined) {
  if (labels) for (const release of labels) release()
}

function attachLabel(rule: HTMLElement, providerId: string, labels: Release[]) {
  const release = renderExtensions('model-group.trailing', rule, { providerId })
  if (labels === mainLabels || labels === subLabels) labels.push(release)
  else release()
}

function syncMainLabels() {
  const old = mainLabels
  mainLabels = undefined
  releaseLabels(old)
  if (mainLabels || !main || !rows || !hasExtensions('model-group.trailing')) return
  // Each named section has at least one row, even when folded. The unlisted
  // current provider has its own rule immediately before its single row.
  let previous: string | undefined
  const labels: Release[] = []
  mainLabels = labels
  for (const { item, provider } of rows) {
    if (labels !== mainLabels) return
    if (provider === previous || !main.contains(item)) continue
    previous = provider
    const rule = item.parentElement === main
      ? item.previousElementSibling
      : item.parentElement?.previousElementSibling
    if (!(rule instanceof HTMLElement) || !rule.classList.contains('dsh-claude-model-rule') || !rule.firstElementChild) continue
    attachLabel(rule, provider, labels)
  }
}

function syncSubLabels() {
  const old = subLabels
  subLabels = undefined
  releaseLabels(old)
  if (subLabels || !groups || !hasExtensions('model-group.trailing')) return
  // A virtualized group can have a heading with no mounted rows at all.
  const labels: Release[] = []
  subLabels = labels
  for (const { shell, group } of groups) {
    if (labels !== subLabels) return
    const rule = shell.section.firstElementChild as HTMLElement
    attachLabel(rule, group.id, labels)
  }
}

/** Called only on the first registration and final release for each point. */
export function refreshModelExtensions(point: ModelPoint) {
  if (point === 'model-group.trailing') {
    if (hasExtensions(point)) {
      syncMainLabels()
      syncSubLabels()
    } else {
      const previousMain = mainLabels
      const previousSub = subLabels
      mainLabels = subLabels = undefined
      releaseLabels(previousMain)
      releaseLabels(previousSub)
    }
  } else if (hasExtensions(point)) {
    syncOptions()
  } else {
    releaseOptions()
  }
}

function releaseOptions() {
  const mounted = options
  options = undefined
  if (mounted) for (const binding of mounted.values()) binding.release()
}

export function openMainExtensions(body: HTMLElement | null, painted: readonly StandingRow[], rebuilt: boolean) {
  if (!body || (!rebuilt && main === body)) return
  main = body
  rows = painted
  repaintMainExtensions(body)
}

export function repaintMainExtensions(body: HTMLElement | null) {
  if (main !== body) return
  syncMainLabels()
  syncOptions()
}

export function openSubExtensions(body: HTMLElement) {
  sub = body
}

export function repaintSubExtensions(body: HTMLElement, rendered: readonly RenderedGroup[]) {
  if (body !== sub) return
  if (groups !== rendered) {
    groups = rendered
    syncSubLabels()
  }
  syncOptions()
}

export function closeSubExtensions(body: HTMLElement) {
  if (body !== sub) return
  sub = null
  groups = undefined
  syncSubLabels()
  if (options) syncOptions()
}

export function closeMainExtensions(body: HTMLElement | null) {
  if (!main || main !== body) return
  main = sub = null
  rows = groups = undefined
  releaseOptions()
  syncMainLabels()
  syncSubLabels()
}
