import { buildElement } from '@dsh-claude-style/engine/dom'
import { observeSize } from '@dsh-claude-style/engine/bus'
import { MODEL_MENU_PANE_ATTRIBUTE, MODEL_PLUGIN_OPTION_ID_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { currentSessionId } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostSlotRegistration, HostSlotsService } from '@dsh-claude-style/contracts/services'
import { AUTO_POPOVER_ALL } from '../../constants'
import { activeLocale } from '../../core/i18n'
import { readPrefs } from '../../core/prefs'
import { POPOVER_CLOSE_DELAY, POPOVER_OPEN_DELAY, createHoverIntent } from '../../shared/popover'
import { acquireSlotBridge } from './slot-bridge'
import type { BridgeCell } from './slot-bridge'
import { copy } from './copy'

/** The host's list slot under the model and effort rows of its own model menu. */
export const MODEL_OPTIONS_SLOT_KEY = 'conversation.input.model.options'

/** The host's keyed slot for the detail pane an option row opens through `openPane`. */
export const MODEL_PANE_SLOT_KEY = 'conversation.input.model.pane'

/** Entries of that slot the picker draws itself: the host's Agent Teams row is team-mode.ts. */
const DRAWN_BY_PICKER = new Set(['agent-team'])

type OptionEntry = HostSlotRegistration & { options: { id: string } }
type PaneEntry = HostSlotRegistration & { options: { key: string } }

interface WrittenRow {
  node: HTMLElement
  serial: number
}

interface OpenPane {
  key: string
  title: string
  serial: number
}

interface ModelPaneRequest {
  key?: unknown
  title?: unknown
}

/**
 * The rows other plugins hand to the host's model menu
 * (`conversation.input.model.options`). The skin's picker replaces that menu, so
 * each entry is drawn through the slot bridge (slot-bridge.ts): a portal from
 * the composer's overlay seat into the container the picker's footer built,
 * carrying the full `SessionStandardProps` and `GlobalStandardProps` kit
 * alongside the menu's own controls (`locked`, `dismiss`, `reportFailure`,
 * `openPane`), `entry.inject(sessionId)` and `t`.
 *
 * An entry that calls `openPane` opens the matching entry of the host's keyed
 * pane slot (`conversation.input.model.pane`) in the picker's side card, drawn
 * through the same bridge with the host's pane controls (`locked`, `dismiss`,
 * `reportFailure`). A row whose button carries `data-model-menu-pane` also
 * opens the same pane on hover under the picker's hover preference. The pane
 * closes on `dismiss`, Escape, when the pointer returns to a level-1 row, or
 * when the picker leaves.
 */
export function createPluginOptions(options: {
  ctx: HostContext
  /** The slot registry from the scope that injected it (D75), or null while the host serves none. */
  slots(): HostSlotsService | null
  /** Whether the seat refuses changes right now (a model selection is in flight). */
  locked(): boolean
  dismiss(): void
  /** Show a notice: an entry's reported failure, or an option whose pane is not registered. */
  notice(text: string): void
  /** The scheduler wake-up asked for when registrations change. */
  schedule?: () => void
  /** The side card's pane host (model-cards.ts); the active pane mounts into it. */
  paneHost?: () => HTMLElement | null
  /** Open the side card's pane view under `title`; hide folds it away. */
  showPane?: (title: string) => void
  hidePane?: () => void
  /** Hand the focus back to the picker's trigger when the option row is gone. */
  restoreFocus?: () => void
}) {
  const { ctx } = options
  const schedule = options.schedule ?? (() => {})
  const bridge = acquireSlotBridge(ctx, schedule)
  const written = new Map<string, WrittenRow>()
  let serial = 0
  let paneSerial = 0
  let activePane: OpenPane | null = null
  let observedHost: HTMLElement | null = null
  let stopPaneSize: (() => void) | null = null
  let hoverRow: HTMLElement | null = null
  let hoverOpening = false
  let panePinned = false

  /** The menu controls every option row and pane shares; one identity each, so no row re-renders for them. */
  const controls = {
    dismiss() {
      closePane()
      options.dismiss()
    },
    reportFailure(message: string) { options.notice(message) },
  }

  function openPaneControl(request: ModelPaneRequest) {
    openPane(request)
  }

  /** What the footer's entries receive besides the standard kit, `locked` read fresh. */
  function menuProps(): Record<string, unknown> {
    return { ...controls, openPane: openPaneControl, locked: options.locked() }
  }

  /** What a mounted pane receives: the host's pane controls, without `openPane`. */
  function paneProps(): Record<string, unknown> {
    return { ...controls, locked: options.locked() }
  }

  const sinkId = bridge.attach({
    key: MODEL_OPTIONS_SLOT_KEY,
    sessionId: currentSessionId(ctx),
    locale: activeLocale(),
    props: menuProps(),
    cells: [],
  })
  const paneSinkId = bridge.attach({
    key: MODEL_PANE_SLOT_KEY,
    sessionId: currentSessionId(ctx),
    locale: activeLocale(),
    props: paneProps(),
    cells: [],
  })

  /** The entries to draw, in the order the host's menu draws them. */
  function entries(): OptionEntry[] {
    const slots = options.slots()
    if (slots === null || currentSessionId(ctx) === null) return []
    const listed: OptionEntry[] = []
    for (const entry of slots.entriesOfSlot(MODEL_OPTIONS_SLOT_KEY)) {
      const id = entry.options.id
      if (id === undefined || DRAWN_BY_PICKER.has(id) || entry.component === undefined) continue
      listed.push(entry as OptionEntry)
    }
    return listed
  }

  /** The keyed pane entry a request names, if its plugin currently provides one. */
  function paneEntry(key: string): PaneEntry | undefined {
    const slots = options.slots()
    if (slots === null) return undefined
    for (const entry of slots.entriesOfSlot(MODEL_PANE_SLOT_KEY)) {
      const candidate = entry as PaneEntry
      if (candidate.options.key === key && candidate.component !== undefined) return candidate
    }
    return undefined
  }

  /** Open the pane a hovered option row names, through the row's own button so its request supplies the title. */
  function openPaneFromRow(row: HTMLElement) {
    if (!row.isConnected || options.locked()) return
    const button = row.querySelector<HTMLButtonElement>(`button[${MODEL_MENU_PANE_ATTRIBUTE}]:not([disabled])`)
    if (button === null) return
    const key = button.getAttribute(MODEL_MENU_PANE_ATTRIBUTE)
    if (key === null || key === '' || key === activePane?.key || paneEntry(key) === undefined) return
    hoverOpening = true
    try {
      button.click()
    } finally {
      hoverOpening = false
    }
  }

  const hoverIntent = createHoverIntent(() => {
    const row = hoverRow
    if (row !== null) openPaneFromRow(row)
  }, () => {}, POPOVER_OPEN_DELAY, POPOVER_CLOSE_DELAY)

  function bindRowHover(node: HTMLElement) {
    node.addEventListener('mouseenter', () => {
      if (readPrefs().autoPopover !== AUTO_POPOVER_ALL) return
      hoverRow = node
      hoverIntent.scheduleOpen()
    })
    node.addEventListener('mouseleave', () => {
      if (hoverRow === node) hoverRow = null
      hoverIntent.cancel()
    })
  }

  function pinPane() {
    if (activePane !== null) panePinned = true
  }

  function observePaneHost(host: HTMLElement) {
    if (observedHost === host) return
    stopPaneSize?.()
    observedHost?.removeEventListener('pointerdown', pinPane, true)
    observedHost?.removeEventListener('keydown', pinPane, true)
    observedHost = host
    stopPaneSize = observeSize(host, () => options.schedule?.())
    host.addEventListener('pointerdown', pinPane, true)
    host.addEventListener('keydown', pinPane, true)
  }

  function stopObservingPane() {
    stopPaneSize?.()
    stopPaneSize = null
    observedHost?.removeEventListener('pointerdown', pinPane, true)
    observedHost?.removeEventListener('keydown', pinPane, true)
    observedHost = null
  }

  /** Mount or refresh the active pane in the side card's pane host. */
  function syncPane() {
    const sessionId = currentSessionId(ctx)
    const locale = activeLocale()
    if (activePane === null || sessionId === null) {
      bridge.publish(paneSinkId, { sessionId, locale, props: paneProps(), cells: [] })
      return
    }
    const entry = paneEntry(activePane.key)
    if (entry === undefined) {
      closePane()
      return
    }
    const host = options.paneHost?.() ?? null
    const cells: BridgeCell[] = []
    if (host !== null) {
      observePaneHost(host)
      cells.push({ key: activePane.key, serial: activePane.serial, entry, node: host, props: {} })
    }
    bridge.publish(paneSinkId, { sessionId, locale, props: paneProps(), cells })
    options.showPane?.(activePane.title)
  }

  function openPane(request: ModelPaneRequest): boolean {
    if (request === null || typeof request !== 'object') return false
    const key = typeof request.key === 'string' ? request.key : ''
    if (key === '' || currentSessionId(ctx) === null) return false
    if (paneEntry(key) === undefined) {
      options.notice(copy('pluginPaneUnavailable'))
      return false
    }
    const title = typeof request.title === 'string' && request.title !== '' ? request.title : key
    if (activePane !== null && activePane.key === key) {
      if (!hoverOpening) panePinned = true
      if (activePane.title !== title) {
        activePane = { ...activePane, title }
        syncPane()
        options.schedule?.()
      }
      return true
    }
    activePane = { key, title, serial: ++paneSerial }
    panePinned = !hoverOpening
    syncPane()
    options.schedule?.()
    return true
  }

  function closePane(restoreFocus = false): boolean {
    if (activePane === null) return false
    const closing = activePane
    activePane = null
    panePinned = false
    stopObservingPane()
    bridge.publish(paneSinkId, { sessionId: currentSessionId(ctx), locale: activeLocale(), props: paneProps(), cells: [] })
    options.hidePane?.()
    if (restoreFocus) {
      let target: HTMLElement | null = null
      for (const row of written.values()) {
        const button = row.node.querySelector<HTMLElement>(`[${MODEL_MENU_PANE_ATTRIBUTE}]`)
        if (button === null || button.getAttribute(MODEL_MENU_PANE_ATTRIBUTE) !== closing.key) continue
        target = button
        break
      }
      if (target !== null && target.isConnected) target.focus()
      else options.restoreFocus?.()
    }
    return true
  }

  return {
    /** What the footer's layout depends on: the session, slot revision and the entries drawn for it. */
    signature(): string {
      const sessionId = currentSessionId(ctx)
      const ids: string[] = []
      for (const entry of entries()) ids.push(entry.options.id)
      return `${sessionId ?? ''}:${bridge.revision(MODEL_OPTIONS_SLOT_KEY)}:${ids.join(',')}`
    },
    /** The row containers for the footer; entries that left are detached and unmounted. */
    rows(): HTMLElement[] {
      const listed = entries()
      const kept = new Set<string>()
      const cells: BridgeCell[] = []
      const elements: HTMLElement[] = []
      for (const entry of listed) {
        const id = entry.options.id
        kept.add(id)
        let row = written.get(id)
        if (row === undefined) {
          const node = buildElement('div', 'dsh-claude-model-plugin-option')
          node.setAttribute(MODEL_PLUGIN_OPTION_ID_ATTRIBUTE, id)
          bindRowHover(node)
          row = { node, serial: ++serial }
          written.set(id, row)
        }
        cells.push({ key: id, serial: row.serial, entry, node: row.node, props: {} })
        elements.push(row.node)
      }
      for (const [id, row] of written) {
        if (kept.has(id)) continue
        if (hoverRow === row.node) {
          hoverRow = null
          hoverIntent.cancel()
        }
        row.node.remove()
        written.delete(id)
      }
      bridge.publish(sinkId, { sessionId: currentSessionId(ctx), locale: activeLocale(), props: menuProps(), cells })
      return elements
    },
    /** Open the pane `request.key` selects, mounting its keyed slot entry in the side card's pane host. */
    openPane,
    /** Close the open pane and restore the root menu view; answers whether one stood. */
    closePane,
    /** Whether a plugin pane currently stands in the side card. */
    paneOpen(): boolean {
      return activePane !== null
    },
    /** Whether the open pane stays through focus when the pointer leaves; false while it is only a hover preview. */
    panePinned(): boolean {
      return activePane !== null && panePinned
    },
    /** Refresh the mounted rows with the current menu state (a selection in flight locks them). */
    refresh() {
      const sessionId = currentSessionId(ctx)
      const locale = activeLocale()
      bridge.publish(sinkId, { sessionId, locale, props: menuProps() })
      if (activePane === null) {
        bridge.publish(paneSinkId, { sessionId, locale, props: paneProps(), cells: [] })
        return
      }
      if (sessionId === null || paneEntry(activePane.key) === undefined) {
        closePane()
        return
      }
      syncPane()
    },
    dispose() {
      stopObservingPane()
      hoverIntent.cancel()
      hoverRow = null
      activePane = null
      bridge.detach(paneSinkId)
      bridge.detach(sinkId)
      bridge.release()
      for (const row of written.values()) row.node.remove()
      written.clear()
    },
  }
}
