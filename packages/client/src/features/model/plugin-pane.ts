import { buildElement } from '@dsh-claude-style/engine/dom'
import { observeSize } from '@dsh-claude-style/engine/bus'
import { currentSessionId } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostSlotRegistration, HostSlotsService } from '@dsh-claude-style/contracts/services'
import { activeLocale } from '../../core/i18n'
import { copy } from './copy'
import { acquireSlotBridge } from './slot-bridge'
import type { BridgeCell } from './slot-bridge'

/** A keyed detail view a plugin asked the host model menu to open. */
export interface ModelPaneRequest { key: string; title: string }

/** The host's keyed model-menu panes; the picker supplies the controls each pane receives. */
export const MODEL_PANE_SLOT_KEY = 'conversation.input.model.pane'

type PaneEntry = HostSlotRegistration & { options: { key: string } }

const BACK_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5 5.5 8 10 12.5"/></svg>'

/**
 * A keyed plugin pane drawn inside the picker's second card. The shared slot
 * bridge supplies the standard session kit, the entry's inject face and its
 * translations; this module owns only the pane's frame and lifecycle.
 */
export function createPluginPane(options: {
  ctx: HostContext
  slots(): HostSlotsService | null
  locked(): boolean
  dismiss(): void
  notice(text: string): void
  schedule?: () => void
  onBack(origin: HTMLElement | null): void
  reposition?(): void
}) {
  const schedule = options.schedule ?? (() => {})
  const bridge = acquireSlotBridge(options.ctx, schedule)
  let active: { request: ModelPaneRequest; entry: PaneEntry; origin: HTMLElement | null } | null = null
  let serial = 0

  const root = buildElement('section', 'dsh-claude-model-plugin-pane')
  root.hidden = true
  root.tabIndex = -1
  const header = buildElement('div', 'dsh-claude-model-plugin-head')
  const back = buildElement('button', 'dsh-claude-model-plugin-back')
  back.type = 'button'
  back.setAttribute('aria-label', copy('paneBack'))
  back.innerHTML = BACK_SVG
  back.addEventListener('click', () => {
    const origin = active?.origin ?? null
    options.onBack(origin)
  })
  const title = buildElement('span', 'dsh-claude-model-plugin-title')
  header.appendChild(back)
  header.appendChild(title)
  const body = buildElement('div', 'dsh-claude-model-plugin-body')
  root.appendChild(header)
  root.appendChild(body)

  const controls = {
    dismiss: options.dismiss,
    reportFailure(message: string) { options.notice(message) },
    openPane() {},
  }

  function props(): Record<string, unknown> {
    return { ...controls, locked: options.locked() }
  }

  const sinkId = bridge.attach({
    key: MODEL_PANE_SLOT_KEY,
    sessionId: currentSessionId(options.ctx),
    locale: activeLocale(),
    props: props(),
    cells: [],
  })

  function entryFor(key: string): PaneEntry | null {
    const slots = options.slots()
    if (slots === null || currentSessionId(options.ctx) === null) return null
    for (const entry of slots.entriesOfSlot(MODEL_PANE_SLOT_KEY)) {
      if (entry.options.key === key && entry.component !== undefined) return entry as PaneEntry
    }
    return null
  }

  function publish() {
    const cells: BridgeCell[] = active === null ? [] : [{
      key: active.entry.options.key,
      serial,
      entry: active.entry,
      node: body,
      props: {},
    }]
    bridge.publish(sinkId, {
      sessionId: currentSessionId(options.ctx),
      locale: activeLocale(),
      props: props(),
      cells,
    })
  }

  function close() {
    if (active === null) return
    active = null
    root.hidden = true
    publish()
  }

  const stopSize = observeSize(root, () => {
    if (active !== null) options.reposition?.()
  })

  return {
    root,
    /** Open a pane and return whether a registrant supplied its component. */
    open(request: ModelPaneRequest, origin: HTMLElement | null): boolean {
      const entry = entryFor(request.key)
      if (entry === null) return false
      active = { request, entry, origin }
      serial += 1
      title.textContent = request.title
      root.setAttribute('aria-label', request.title)
      root.hidden = false
      root.focus({ preventScroll: true })
      publish()
      return true
    },
    /** Refresh the panel with current lock state and registrations; false when its registrant left. */
    refresh(): boolean {
      if (active === null) return true
      const next = entryFor(active.request.key)
      if (next === null) {
        const { title: lostTitle } = active.request
        close()
        options.notice(copy('pluginPaneMissing', { title: lostTitle }))
        return false
      }
      active.entry = next
      publish()
      return true
    },
    active() { return active !== null },
    activeKey() { return active?.request.key ?? null },
    close,
    dispose() {
      stopSize()
      active = null
      root.remove()
      bridge.detach(sinkId)
    },
  }
}
