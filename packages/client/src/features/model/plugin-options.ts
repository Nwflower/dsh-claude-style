import { buildElement } from '@dsh-claude-style/engine/dom'
import { MODEL_PLUGIN_OPTION_ID_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { currentSessionId } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostSlotRegistration, HostSlotsService } from '@dsh-claude-style/contracts/services'
import { activeLocale } from '../../core/i18n'
import { acquireSlotBridge } from './slot-bridge'
import type { BridgeCell } from './slot-bridge'
import { copy } from './copy'
import type { ModelPaneRequest } from './plugin-pane'

/** The host's list slot under the model and effort rows of its own model menu. */
export const MODEL_OPTIONS_SLOT_KEY = 'conversation.input.model.options'

/** Entries of that slot the picker draws itself: the host's Agent Teams row is team-mode.ts. */
const DRAWN_BY_PICKER = new Set(['agent-team'])

type OptionEntry = HostSlotRegistration & { options: { id: string } }

interface WrittenRow {
  node: HTMLElement
  serial: number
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
 * A request to open a detail pane goes to the picker's keyed pane card; a
 * request with no registered component gets a notice.
 */
export function createPluginOptions(options: {
  ctx: HostContext
  /** The slot registry from the scope that injected it (D75), or null while the host serves none. */
  slots(): HostSlotsService | null
  /** Whether the seat refuses changes right now (a model selection is in flight). */
  locked(): boolean
  dismiss(): void
  /** Show a notice: an entry's reported failure, or a missing detail pane. */
  notice(text: string): void
  /** Open a keyed plugin pane; false when no registrant supplied it. */
  openPane(request: ModelPaneRequest): boolean
  /** The scheduler wake-up asked for when registrations change. */
  schedule?: () => void
}) {
  const { ctx } = options
  const schedule = options.schedule ?? (() => {})
  const bridge = acquireSlotBridge(ctx, schedule)
  const written = new Map<string, WrittenRow>()
  let serial = 0

  /** The menu controls every row of this footer shares; one identity each, so no row re-renders for them. */
  const controls = {
    dismiss: options.dismiss,
    reportFailure(message: string) { options.notice(message) },
    openPane(pane: ModelPaneRequest) {
      if (!options.openPane(pane)) options.notice(copy('pluginPaneMissing', { title: pane.title }))
    },
  }

  /** What the footer's entries receive besides the standard kit, `locked` read fresh. */
  function menuProps(): Record<string, unknown> {
    return { ...controls, locked: options.locked() }
  }

  const sinkId = bridge.attach({
    key: MODEL_OPTIONS_SLOT_KEY,
    sessionId: currentSessionId(ctx),
    locale: activeLocale(),
    props: menuProps(),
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
          row = { node, serial: ++serial }
          written.set(id, row)
        }
        cells.push({ key: id, serial: row.serial, entry, node: row.node, props: {} })
        elements.push(row.node)
      }
      for (const [id, row] of written) {
        if (kept.has(id)) continue
        row.node.remove()
        written.delete(id)
      }
      bridge.publish(sinkId, { sessionId: currentSessionId(ctx), locale: activeLocale(), props: menuProps(), cells })
      return elements
    },
    /** Refresh the mounted rows with the current menu state (a selection in flight locks them). */
    refresh() {
      bridge.publish(sinkId, { sessionId: currentSessionId(ctx), locale: activeLocale(), props: menuProps() })
    },
    dispose() {
      bridge.detach(sinkId)
      for (const row of written.values()) row.node.remove()
      written.clear()
    },
  }
}
