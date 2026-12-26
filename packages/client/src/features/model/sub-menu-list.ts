import { buildElement } from '@dsh-claude-style/engine/dom'
import { POPOVER_CHECK_SVG } from '../../shared/popover'
import { modelGroupName } from '../../shared/provider-name'
import { modelBrand } from './brand'
import { copy } from './copy'
import { repaintSubExtensions } from './row-extensions'
import { compareByBrand } from './model-order'
import type { createModelRows, ProviderGroupShell } from './rows'
import type { HostModelEntry, HostModelGroup } from '@dsh-claude-style/contracts/services'

const CHUNK_SIZE = 32
const ROW_HEIGHT_EST = 28
const GROUP_HEADER_EST = 26
const GROUP_GAP_EST = 12
const OVERSCAN_MOUNT_PX = 1400
const OVERSCAN_UNMOUNT_PX = 2400
const EAGER_MOUNT_THRESHOLD = 160

interface IndexedModel {
  model: HostModelEntry
  brand: string | null
  haystack: string
  row: HTMLElement | null
  check: Element | null
  selected: boolean
}

interface IndexedGroup {
  group: HostModelGroup
  label: string
  inRemaining: boolean
  items: IndexedModel[]
}

interface RenderedChunk {
  el: HTMLElement
  items: IndexedModel[]
  mounted: boolean
  height: number
  top: number
  bottom: number
}

export interface RenderedGroup {
  group: HostModelGroup
  shell: ProviderGroupShell
  items: IndexedModel[]
  chunks: RenderedChunk[]
  top: number
  bottom: number
}

export interface SubMenuListOptions {
  body: HTMLElement
  emptyStatus: HTMLElement
  rows: ReturnType<typeof createModelRows>
  onPaint?: () => void
}

function syncRowCheck(item: IndexedModel) {
  if (item.row === null) return
  const want = item.selected ? 'true' : 'false'
  if (item.row.getAttribute('aria-checked') !== want) {
    item.row.setAttribute('aria-checked', want)
  }
  if (item.check !== null && (item.check.childElementCount > 0) !== item.selected) {
    item.check.innerHTML = item.selected ? POPOVER_CHECK_SVG : ''
  }
}

/**
 * Chunked natural-flow list controller for the level-2 model menu.
 * Indexes and pre-sorts the catalog in JS memory, filters in JS, and mounts
 * only chunks near the scroll viewport when catalogs exceed EAGER_MOUNT_THRESHOLD.
 * Unmounted rows are always dropped cleanly (`item.row = null`) and rebuilt
 * via `rows.buildModelOption` on remount so peak-rate badges and tooltips stay fresh.
 */
export function createSubMenuList(options: SubMenuListOptions) {
  const { body, emptyStatus, rows } = options

  let indexedGroups: IndexedGroup[] = []
  let renderedGroups: RenderedGroup[] = []
  let hasRemaining = false
  let totalCatalogModels = 0
  let totalVisible = 0
  let selectedItem: IndexedModel | null = null
  let activeItemRef: IndexedModel | null = null

  function updateRemainingSet(groups: HostModelGroup[]): Set<string> {
    const remainingList = rows.remainingGroups(groups, rows.levelOneSections(groups))
    hasRemaining = remainingList.length > 0
    return new Set(remainingList.map(g => g.id))
  }

  function clearActive() {
    if (activeItemRef === null) return
    if (activeItemRef.row !== null) activeItemRef.row.removeAttribute('data-active')
    activeItemRef = null
  }

  function setActiveItem(next: IndexedModel | null) {
    if (activeItemRef === next) return
    if (activeItemRef !== null && activeItemRef.row !== null) activeItemRef.row.removeAttribute('data-active')
    activeItemRef = next
    if (activeItemRef !== null && activeItemRef.row !== null) activeItemRef.row.setAttribute('data-active', 'true')
  }

  function setItemSelected(item: IndexedModel, next: boolean) {
    if (item.selected === next) return
    item.selected = next
    syncRowCheck(item)
  }

  function recomputeOffsets() {
    let cursor = 0
    for (let g = 0; g < renderedGroups.length; g += 1) {
      const grp = renderedGroups[g]!
      if (g > 0) cursor += GROUP_GAP_EST
      grp.top = cursor
      cursor += GROUP_HEADER_EST
      if (!grp.shell.content.hidden) {
        for (let c = 0; c < grp.chunks.length; c += 1) {
          const chunk = grp.chunks[c]!
          chunk.top = cursor
          cursor += chunk.height
          chunk.bottom = cursor
        }
      }
      grp.bottom = cursor
    }
  }

  function groupToggled() {
    clearActive()
    recomputeOffsets()
    syncWindow()
  }

  function clearChunkRefs(chunk: RenderedChunk) {
    for (let i = 0; i < chunk.items.length; i += 1) {
      const item = chunk.items[i]!
      item.row = null
      item.check = null
    }
  }

  function mountChunk(grp: RenderedGroup, chunk: RenderedChunk): boolean {
    if (chunk.mounted) return false
    const frag = document.createDocumentFragment()
    for (let i = 0; i < chunk.items.length; i += 1) {
      const item = chunk.items[i]!
      // Always build a fresh row so peakrate registers live badges/tooltips on remount.
      const row = rows.buildModelOption(grp.group, item.model, item.selected, false, {
        brand: item.brand,
      })
      item.row = row
      item.check = row.querySelector('.dsh-claude-popover-check')
      if (item === activeItemRef) row.setAttribute('data-active', 'true')
      frag.appendChild(row)
    }
    chunk.el.appendChild(frag)
    chunk.el.style.height = ''
    chunk.mounted = true
    return true
  }

  function releaseChunkDom(chunk: RenderedChunk, measuredHeight: number) {
    chunk.height = measuredHeight
    chunk.el.style.height = `${measuredHeight}px`
    chunk.el.textContent = ''
    chunk.mounted = false
    clearChunkRefs(chunk)
  }

  function chunkHoldsActive(chunk: RenderedChunk): boolean {
    return activeItemRef !== null && chunk.items.includes(activeItemRef)
  }

  function syncWindow(publish = false, selectionOrOpen = false) {
    const viewTop = body.scrollTop
    const viewHeight = body.clientHeight || 520
    const eager = totalVisible <= EAGER_MOUNT_THRESHOLD
    const mountTop = viewTop - OVERSCAN_MOUNT_PX
    const mountBottom = viewTop + viewHeight + OVERSCAN_MOUNT_PX
    const unmountTop = viewTop - OVERSCAN_UNMOUNT_PX
    const unmountBottom = viewTop + viewHeight + OVERSCAN_UNMOUNT_PX

    const toMount: { grp: RenderedGroup, chunk: RenderedChunk, oldHeight: number, oldBottom: number }[] = []
    const toUnmount: RenderedChunk[] = []

    for (let g = 0; g < renderedGroups.length; g += 1) {
      const grp = renderedGroups[g]!
      const folded = grp.shell.content.hidden
      for (let c = 0; c < grp.chunks.length; c += 1) {
        const chunk = grp.chunks[c]!
        if (folded) {
          if (!eager && chunk.mounted && !chunkHoldsActive(chunk)) toUnmount.push(chunk)
          continue
        }
        if (eager) {
          if (!chunk.mounted) {
            toMount.push({ grp, chunk, oldHeight: chunk.height, oldBottom: chunk.bottom })
          }
          continue
        }
        const inMountRange = chunk.bottom >= mountTop && chunk.top <= mountBottom
        if (!chunk.mounted && inMountRange) {
          toMount.push({ grp, chunk, oldHeight: chunk.height, oldBottom: chunk.bottom })
        } else if (chunk.mounted && (chunk.bottom < unmountTop || chunk.top > unmountBottom) && !chunkHoldsActive(chunk)) {
          toUnmount.push(chunk)
        }
      }
    }

    if (toMount.length === 0 && toUnmount.length === 0) {
      if (publish || selectionOrOpen) repaintSubExtensions(body, renderedGroups)
      if (publish) options.onPaint?.()
      return
    }

    const unmountHeights: number[] = new Array(toUnmount.length)
    for (let i = 0; i < toUnmount.length; i += 1) {
      unmountHeights[i] = toUnmount[i]!.el.offsetHeight || toUnmount[i]!.height
    }

    for (let i = 0; i < toMount.length; i += 1) {
      const entry = toMount[i]!
      mountChunk(entry.grp, entry.chunk)
    }

    for (let i = 0; i < toUnmount.length; i += 1) {
      releaseChunkDom(toUnmount[i]!, unmountHeights[i]!)
    }

    repaintSubExtensions(body, renderedGroups)
    let scrollAdjust = 0
    for (let i = 0; i < toMount.length; i += 1) {
      const entry = toMount[i]!
      const actual = entry.chunk.el.offsetHeight || entry.oldHeight
      entry.chunk.height = actual
      if (!eager && entry.oldBottom <= viewTop) {
        scrollAdjust += actual - entry.oldHeight
      }
    }

    recomputeOffsets()
    if (scrollAdjust !== 0) {
      body.scrollTop = Math.max(0, viewTop + scrollAdjust)
    }
    if (toUnmount.length > 0) rows.pruneDisconnected()
    options.onPaint?.()
  }

  function rebuildIndex(groups: HostModelGroup[], current: { group: HostModelGroup, model: HostModelEntry } | null): number {
    clearActive()
    selectedItem = null
    const remainingIds = updateRemainingSet(groups)
    const nextGroups: IndexedGroup[] = []
    let count = 0

    for (let g = 0; g < groups.length; g += 1) {
      const group = groups[g]!
      if (group.models.length === 0) continue
      const label = modelGroupName(group.id, group.name)
      const groupSearchName = group.name || group.id
      const items: IndexedModel[] = new Array(group.models.length)
      for (let m = 0; m < group.models.length; m += 1) {
        const model = group.models[m]!
        const selected = current !== null && current.group.id === group.id && current.model.id === model.id
        const item: IndexedModel = {
          model,
          brand: modelBrand(model.id, model.name),
          haystack: `${model.name || model.id} ${model.id} ${groupSearchName}`.toLowerCase(),
          row: null,
          check: null,
          selected,
        }
        if (selected) selectedItem = item
        items[m] = item
        count += 1
      }
      items.sort((a, b) => compareByBrand(a.model, b.model, a.brand, b.brand))
      nextGroups.push({
        group,
        label,
        inRemaining: remainingIds.has(group.id),
        items,
      })
    }

    indexedGroups = nextGroups
    totalCatalogModels = count
    return count
  }

  function syncRemaining(groups: HostModelGroup[]): boolean {
    const prevHasRemaining = hasRemaining
    const remainingIds = updateRemainingSet(groups)
    let changed = prevHasRemaining !== hasRemaining
    for (let g = 0; g < indexedGroups.length; g += 1) {
      const grp = indexedGroups[g]!
      const next = remainingIds.has(grp.group.id)
      if (next !== grp.inRemaining) {
        grp.inRemaining = next
        changed = true
      }
    }
    return changed
  }

  function syncSelection(current: { group: HostModelGroup, model: HostModelEntry } | null) {
    let nextSelected: IndexedModel | null = null
    if (current !== null) {
      for (let g = 0; g < indexedGroups.length; g += 1) {
        const grp = indexedGroups[g]!
        if (grp.group.id !== current.group.id) continue
        for (let m = 0; m < grp.items.length; m += 1) {
          if (grp.items[m]!.model.id === current.model.id) {
            nextSelected = grp.items[m]!
            break
          }
        }
        break
      }
    }
    if (selectedItem !== null && selectedItem !== nextSelected) {
      setItemSelected(selectedItem, false)
    }
    if (nextSelected !== null) {
      setItemSelected(nextSelected, true)
    }
    selectedItem = nextSelected
  }

  function clearRenderedRefs() {
    for (let g = 0; g < renderedGroups.length; g += 1) {
      const grp = renderedGroups[g]!
      for (let c = 0; c < grp.chunks.length; c += 1) {
        if (grp.chunks[c]!.mounted) clearChunkRefs(grp.chunks[c]!)
      }
    }
  }

  function applyFilter(query: string): number {
    const tokens = query === '' ? [] : query.split(/\s+/).filter(Boolean)
    const useRemaining = tokens.length === 0 && hasRemaining

    clearRenderedRefs()
    while (body.firstChild) body.removeChild(body.firstChild)
    rows.pruneDisconnected()

    const frag = document.createDocumentFragment()
    const nextRendered: RenderedGroup[] = []
    let visibleCount = 0
    let activeStillVisible = false

    for (let g = 0; g < indexedGroups.length; g += 1) {
      const grp = indexedGroups[g]!
      if (useRemaining && !grp.inRemaining) continue

      let matched: IndexedModel[]
      if (tokens.length === 0) {
        matched = grp.items
      } else {
        matched = []
        for (let m = 0; m < grp.items.length; m += 1) {
          const item = grp.items[m]!
          let ok = true
          for (let t = 0; t < tokens.length; t += 1) {
            if (!item.haystack.includes(tokens[t]!)) {
              ok = false
              break
            }
          }
          if (ok) matched.push(item)
        }
      }
      if (matched.length === 0) continue

      const shell = rows.buildProviderGroupShell(grp.group, grp.label, groupToggled)
      const chunks: RenderedChunk[] = []
      const contentFrag = document.createDocumentFragment()
      for (let start = 0; start < matched.length; start += CHUNK_SIZE) {
        const slice = matched.slice(start, start + CHUNK_SIZE)
        const est = slice.length * ROW_HEIGHT_EST
        const el = buildElement('div', 'dsh-claude-model-chunk')
        el.style.height = `${est}px`
        contentFrag.appendChild(el)
        chunks.push({ el, items: slice, mounted: false, height: est, top: 0, bottom: 0 })
      }
      shell.content.appendChild(contentFrag)
      frag.appendChild(shell.section)
      nextRendered.push({ group: grp.group, shell, items: matched, chunks, top: 0, bottom: 0 })
      visibleCount += matched.length
      if (activeItemRef !== null && !shell.content.hidden && matched.includes(activeItemRef)) {
        activeStillVisible = true
      }
    }

    if (!activeStillVisible) clearActive()
    renderedGroups = nextRendered
    totalVisible = visibleCount

    emptyStatus.hidden = visibleCount > 0
    if (visibleCount === 0) {
      const msg = query === '' ? copy('empty') : copy('searchEmpty')
      if (emptyStatus.textContent !== msg) emptyStatus.textContent = msg
    }
    frag.appendChild(emptyStatus)
    body.appendChild(frag)

    recomputeOffsets()
    syncWindow(true)
    return visibleCount
  }

  // Navigate the sorted groups directly. A single key can cross a chunk or
  // wrap to another provider without allocating an entry per catalog model.
  function navigationTarget(delta: -1 | 0 | 1) {
    const groups = renderedGroups.filter(group => !group.shell.content.hidden)
    if (groups.length === 0) return
    const active = activeItemRef
    if (active !== null) {
      for (const [index, group] of groups.entries()) {
        const current = group.items.indexOf(active)
        if (current < 0) continue
        const next = current + delta
        if (next >= 0 && next < group.items.length) return { group, index: next }
        const adjacent = groups[(index + delta + groups.length) % groups.length]!
        return { group: adjacent, index: delta < 0 ? adjacent.items.length - 1 : 0 }
      }
    }
    const group = groups[delta < 0 ? groups.length - 1 : 0]!
    return { group, index: delta < 0 ? group.items.length - 1 : 0 }
  }

  function moveActive(delta: -1 | 1) {
    const target = navigationTarget(delta)
    if (!target) return
    const { group, index } = target
    const chunk = group.chunks[Math.floor(index / CHUNK_SIZE)]!
    const item = group.items[index]!
    const mounted = mountChunk(group, chunk)
    if (mounted) {
      chunk.height = chunk.el.offsetHeight || chunk.height
      recomputeOffsets()
    }
    setActiveItem(item)
    item.row?.scrollIntoView({ block: 'nearest' })
    syncWindow(mounted)
  }

  function activeOrFirst(hasQuery: boolean): { provider: string, modelId: string } | undefined {
    if (activeItemRef === null && !hasQuery) return
    const hit = navigationTarget(0)
    if (hit === undefined) return undefined
    return { provider: hit.group.group.id, modelId: hit.group.items[hit.index]!.model.id }
  }

  function release() {
    clearActive()
    clearRenderedRefs()
    while (body.firstChild) body.removeChild(body.firstChild)
    indexedGroups = []
    renderedGroups = []
    selectedItem = null
    totalCatalogModels = 0
    totalVisible = 0
    rows.pruneDisconnected()
  }

  body.addEventListener('scroll', () => syncWindow(), { passive: true })

  return {
    rebuildIndex,
    syncRemaining,
    syncSelection,
    applyFilter,
    syncWindow,
    moveActive,
    activeOrFirst,
    clearActive,
    release,
    totalCount: () => totalCatalogModels,
    visibleCount: () => totalVisible,
  }
}
