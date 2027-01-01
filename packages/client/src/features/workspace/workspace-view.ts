import { currentSessionId, hostSessions, hostUiWorkspace, hostWorkspaces, hostWorkspaceView } from '@dsh-claude-style/engine/host'
import { SIDEBAR_WORKSPACE_HEADER_SELECTOR } from '@dsh-claude-style/contracts/dom'
import type { HostContext } from '@dsh-claude-style/engine/host'
import { observeMatches, observeSize, subscribeMutations } from '@dsh-claude-style/engine/bus'
import type { MatchList } from '@dsh-claude-style/engine/bus'
import { createStamp } from '@dsh-claude-style/engine/dom'
import { markPartsWithin } from '@dsh-claude-style/engine/parts'
import { createHostToast } from '../../shared/host-toast'
import { createViewStoreFollower } from '../../shared/view-store'
import { createViewMenu } from './view-menu'
import { createArchivedActions } from './archived-actions'
import { createArchivedList } from './archived-list'
import { hostTooltip } from '../../shared/host-tooltip'
import type { HostSessionsService, HostUiWorkspaceService, HostWorkspacesService } from '@dsh-claude-style/contracts/services'
import type { FeatureUi } from '../../core/feature'
import type manifest from './workspace-view.manifest'

/**
 * Recast the sidebar workspace section into a 工作区 / 已归档 / 全部 view menu
 * driven by the host view store. The 已归档 view pages the skin's own list so a
 * large archive is not mounted whole; row actions stay the host's.
 */
export function install(ctx: HostContext, ui: FeatureUi<typeof manifest>) {
  /** The host's Toast and icons, reached through the plugin loader's `require` — the same packages its UI uses. */
  const toast = createHostToast()
  /** The section's view (工作区 / 已归档 / 全部), its heading, marked for workspace.css. */
  const viewStamp = createStamp('data-dsh-claude-ws-view')
  const labelStamp = createStamp('data-dsh-claude-ws-label')
  /** The trigger's text slot follows the label's own, measured in the read phase. */
  const MENU_LEFT_VAR = '--dsh-claude-ws-menu-left'
  const MENU_TOP_VAR = '--dsh-claude-ws-menu-top'
  const follower = createViewStoreFollower()
  const viewMenu = createViewMenu((next) => {
    follower.drive(next)
    sync()
  })
  /** The session list, pulled after a delete so the removed summary leaves. */
  let sessions: HostSessionsService | null = null
  /** The workspace list: the archive set the 已归档 page reads. */
  let workspaces: HostWorkspacesService | null = null
  /** The shell's workspace actions (uiWorkspace); null on a host without the seat. */
  let uiWorkspace: unknown = null
  /**
   * The section label, kept while it still stands; the section is a seat the
   * host mounts once and replaces whole, and this runs on every pass.
   */
  let sectionLabel: HTMLElement | null = null
  /** The label's offset within its header, taken in the read phase; null asks sync to read it. */
  let labelLeft: number | null = null
  let labelTop: number | null = null
  /** The header the trigger's alignment was written on, kept so it leaves with the control. */
  let dressedHeader: HTMLElement | null = null
  let disposed = false
  function schedulePass() {
    if (!disposed && typeof ui.schedule === 'function') ui.schedule()
  }
  /** Re-measure when quiet header controls or font swaps change the header's box without a bus mutation (D40). */
  let stopHeaderResize: (() => void) | null = null
  /** The section labels on the page, taken from the bus and released with the section. */
  let labelWatch: MatchList<HTMLElement> | null = null
  /** The list's additions, marked before the frame paints; see watchAdditions. */
  let stopAdditions: (() => void) | null = null
  let additionsRoot: Element | null = null
  const actions = createArchivedActions({
    toast,
    sessions: () => sessions,
    workspaces: () => hostWorkspaces(ctx) ?? workspaces,
    uiWorkspace: () => (hostUiWorkspace(ctx) ?? uiWorkspace) as HostUiWorkspaceService | null,
  })

  const list = createArchivedList({
    tooltip: hostTooltip,
    host: {
      workspaces: () => workspaces,
      sessions: () => sessions,
      currentSession: () => currentSessionId(ctx),
    },
    actions: {
      /** Open through the host's own navigation; an unavailable action fails at the press (D12). */
      open(id) {
        const seat = uiWorkspace as HostUiWorkspaceService | null
        if (seat === null || typeof seat.openSession !== 'function') throw new Error('workspace: host uiWorkspace.openSession is unavailable')
        seat.openSession(id)
      },
      /** Take the conversation back to 进行中 through the host's workspace service; the archive set's own subscription drops the row. */
      unarchive(id) {
        const service = workspaces
        if (service === null || typeof service.unarchiveSession !== 'function') throw new Error('workspace: host unarchiveSession is unavailable')
        service.unarchiveSession(id).then(() => {
          list.sync()
        }).catch((reason: unknown) => {
          console.warn('dsh-claude-style: session unarchive rejected:', reason)
        })
      },
      remove: (id) => actions.removeArchived(id),
    },
    schedule: () => {
      if (typeof ui.schedule === 'function') ui.schedule()
    },
  })

  /** Read the label's CSS-pixel offset from its header's padding box without integer rounding drift. */
  function readLabelOffset(label: HTMLElement, header: HTMLElement) {
    const headerRect = header.getBoundingClientRect()
    const labelRect = label.getBoundingClientRect()
    const scale = headerRect.width > 0 && header.offsetWidth > 0 ? headerRect.width / header.offsetWidth : 1
    return {
      left: Math.round(((labelRect.left - headerRect.left) / scale - header.clientLeft) * 100) / 100,
      top: Math.round(((labelRect.top - headerRect.top) / scale - header.clientTop) * 100) / 100,
    }
  }
  function sectionRoot(label: Element) {
    const header = label.parentElement
    if (header === null || !header.matches(SIDEBAR_WORKSPACE_HEADER_SELECTOR)) return null
    return header.parentElement
  }
  /** The section root a label stands in, or null when that root keeps no list area. */
  function sectionOf(label: Element) {
    const root = sectionRoot(label)
    if (root === null) return null
    return root.querySelector(LIST_AREA_SELECTOR) === null ? null : root
  }
  function findSection() {
    const kept = sectionLabel
    if (kept !== null && kept.isConnected && sectionOf(kept) !== null) return kept
    // The labels of every section the sidebar holds, kept current by the bus
    // (D40): which one dresses a control is decided here per pass, but the
    // document is walked once rather than on every pass.
    labelWatch ??= observeMatches<HTMLElement>('[data-dsh-claude-part~="section-label"]')
    const labels = labelWatch.all()
    for (let i = 0; i < labels.length; i++) {
      if (sectionOf(labels[i]) === null) continue
      sectionLabel = labels[i]
      return labels[i]
    }
    sectionLabel = null
    return null
  }

  /** The section's list area, the sibling its header shares a parent with. */
  const LIST_AREA_SELECTOR = '[data-dsh-claude-part~="list-area"]'

  /**
   * The host's view store, once the browser's registration is on the page; the
   * section keeps its plain label until then, since a menu that cannot drive
   * the host would lie about the list.
   */
  function watch() {
    if (follower.attached()) return true
    const next = hostWorkspaceView(ctx)
    if (next === null) return false
    follower.attach(next)
    sessions = hostSessions(ctx)
    workspaces = hostWorkspaces(ctx)
    uiWorkspace = hostUiWorkspace(ctx)
    follower.reconcile()
    return true
  }

  /** Mark new rows before paint; the bus otherwise reports them after the frame (D40). */
  function watchAdditions(root: Element) {
    if (additionsRoot === root) return
    stopAdditions?.()
    additionsRoot = root
    stopAdditions = subscribeMutations(root, { childList: true, subtree: true, beforePaint: true }, records => {
      for (let r = 0; r < records.length; r++) {
        const added = records[r].addedNodes
        for (let n = 0; n < added.length; n++) {
          const node = added[n]
          if (node instanceof Element) markPartsWithin(node)
        }
      }
    })
  }

  /** Remove the control and list; without the wide-sidebar heading a control would cover rail buttons. */
  function dropSection() {
    list.unmount()
    viewMenu.release()
    labelStamp.release()
    viewStamp.release()
    stopHeaderResize?.()
    stopHeaderResize = null
    dressedHeader?.style.removeProperty(MENU_LEFT_VAR)
    dressedHeader?.style.removeProperty(MENU_TOP_VAR)
    dressedHeader = null
    labelLeft = null
    labelTop = null
  }

  function sync() {
    const label = findSection()
    // No heading to dress: the sidebar is a rail, and the section keeps its
    // plain look until it is wide again.
    if (label === null || label.parentElement === null) {
      dropSection()
      return
    }
    // Until the host's view store is reachable the section keeps its plain label.
    if (!watch()) {
      dropSection()
      return
    }
    follower.reconcile()
    const root = sectionRoot(label)
    if (root === null) return
    watchAdditions(root)
    const header = label.parentElement
    labelStamp.mark(label)
    const view = follower.view()
    viewMenu.sync(header, view)
    if (dressedHeader !== header) {
      stopHeaderResize?.()
      dressedHeader?.style.removeProperty(MENU_LEFT_VAR)
      dressedHeader?.style.removeProperty(MENU_TOP_VAR)
      dressedHeader = header
      stopHeaderResize = observeSize(header, schedulePass)
    }
    // The host's header padding carries the label in from the header's edge;
    // the trigger's words stand on the label's own offset, not the header's.
    // The stylesheet subtracts the hover plate's padding from both.
    const measured = labelLeft !== null && labelTop !== null ? { left: labelLeft, top: labelTop } : readLabelOffset(label, header)
    const leftValue = `${measured.left}px`
    if (header.style.getPropertyValue(MENU_LEFT_VAR) !== leftValue) header.style.setProperty(MENU_LEFT_VAR, leftValue)
    const topValue = `${measured.top}px`
    if (header.style.getPropertyValue(MENU_TOP_VAR) !== topValue) header.style.setProperty(MENU_TOP_VAR, topValue)
    viewStamp.mark(root, view)
    // The archived list rides inside the host's own list seat, which the wide
    // sidebar registers as this section's scroller (host.sidebar-list-seat): its
    // tree body gives way, so the seat keeps serving the wheel hand-off, the
    // scroll-state gating and the gutter. The 工作区 and 全部 views restore the
    // host tree.
    if (view === 'archived') {
      const seat = root.querySelector(LIST_AREA_SELECTOR)
      // sectionOf() stood this label only where the root keeps a list seat.
      if (seat !== null) {
        list.mount(seat)
        list.sync()
      }
    } else {
      list.unmount()
    }
  }

  /** The pass's read phase: the label's own offset, taken before this frame's writes. */
  function measure() {
    const label = sectionLabel
    const header = label?.parentElement ?? null
    if (label !== null && label.isConnected && header !== null) {
      const offset = readLabelOffset(label, header)
      labelLeft = offset.left
      labelTop = offset.top
    } else {
      labelLeft = null
      labelTop = null
    }
  }

  document.fonts?.addEventListener('loadingdone', schedulePass)
  void document.fonts?.ready.then(schedulePass)

  ui.workspace = {
      skipOnContentOnly: true,
    measure,
    sync,
    // The archived list reads its labels from the skin's copy; a locale change
    // has to reach the rows the page already holds.
    onCopyChange() { list.copyChanged() },
  }

  return () => {
    disposed = true
    document.fonts?.removeEventListener('loadingdone', schedulePass)
    stopHeaderResize?.()
    stopHeaderResize = null
    toast.dispose()
    follower.dispose()
    list.dispose()
    stopAdditions?.()
    stopAdditions = null
    additionsRoot = null
    dropSection()
    // The heading's list outlives a rail: the section is dropped on every pass
    // there, and rebuilding the registry each time would walk the document and
    // rebuild the bus's subscriptions for it twice a pass.
    labelWatch?.release()
    labelWatch = null
    delete ui.workspace
  }
}
