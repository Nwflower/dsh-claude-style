import { buildElement } from '@dsh-claude-style/engine/dom'
import { MODEL_PLUGIN_OPTION_ID_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostSlotsService } from '@dsh-claude-style/contracts/services'
import { createHostToast } from '../../shared/host-toast'
import { createPluginOptions } from './plugin-options'
import { createTeamMode } from './team-mode'

/** Plugin entry that drills into a pane and sits with the picker's own rows above its switches. */
const PANE_ENTRY_ID = 'dsh-agents-targets'

/**
 * Level 1's pinned footer: the divider, the More-models row, the Agent Teams
 * switch (team-mode.ts) and the rows other plugins hand to the host's model
 * menu (plugin-options.ts). The list above scrolls under it.
 */
export function createModelFooter(options: {
  ctx: HostContext
  footer(): HTMLElement | null
  moreCell(): HTMLElement
  /** The slot registry from the scope that injected it (D75). */
  slots(): HostSlotsService | null
  schedule(): void
  dismiss(): void
  /** Hand the focus back to the picker's trigger once a dialog is gone. */
  restoreFocus(): void
  /** Open a keyed plugin detail pane; false when none is registered. */
  openPane(pane: { key: string; title: string }): boolean
  /** Whether the seat refuses selection changes right now (a model selection is in flight). */
  locked(): boolean
}) {
  const teamMode = createTeamMode({
    ctx: options.ctx,
    schedule: options.schedule,
    dismiss: options.dismiss,
    restoreFocus: options.restoreFocus,
    locked: options.locked,
  })
  // The footer owns the notice root: the host Toast renders through
  // ui-primitives, which only the host supplies, so the option rows' mechanism
  // takes the notice as a callback and stays loadable on its own.
  const toast = createHostToast()
  const pluginOptions = createPluginOptions({
    ctx: options.ctx,
    slots: options.slots,
    locked: options.locked,
    dismiss: options.dismiss,
    notice: (text) => toast.show({ text }),
    openPane: options.openPane,
    schedule: options.schedule,
  })

  return {
    /** What the footer's rows depend on, for the level-1 render signature. */
    signature(): string {
      return `${teamMode.available()}|${pluginOptions.signature()}`
    },
    /**
     * Rebuild the footer's rows. The divider exists to close the list off from
     * what follows it, so with no row after it, it is a stray line and is not
     * drawn either.
     */
    layout(showMore: boolean) {
      const footer = options.footer()
      if (!footer) return
      const stale: ChildNode[] = []
      for (let child = footer.firstChild; child !== null; child = child.nextSibling) stale.push(child)
      for (let i = 0; i < stale.length; i++) footer.removeChild(stale[i])
      const showTeam = teamMode.available()
      const pluginRows = pluginOptions.rows()
      const paneEntries = pluginRows.filter(row => row.getAttribute(MODEL_PLUGIN_OPTION_ID_ATTRIBUTE) === PANE_ENTRY_ID)
      const optionRows = pluginRows.filter(row => row.getAttribute(MODEL_PLUGIN_OPTION_ID_ATTRIBUTE) !== PANE_ENTRY_ID)
      if (!showMore && !showTeam && pluginRows.length === 0) return
      // The role is what the shared separator rule reads (shared/popover.css), so
      // this line is the same line as every separator the host draws in a card.
      const divider = buildElement('div', 'dsh-claude-model-divider')
      divider.setAttribute('role', 'separator')
      footer.appendChild(divider)
      if (showMore) footer.appendChild(options.moreCell())
      for (const row of paneEntries) footer.appendChild(row)
      if (showTeam) footer.appendChild(teamMode.row())
      for (const row of optionRows) footer.appendChild(row)
    },
    notify(text: string) { toast.show({ text }) },
    refresh() {
      teamMode.refresh()
      pluginOptions.refresh()
    },
    dispose() {
      teamMode.dispose()
      pluginOptions.dispose()
      toast.dispose()
    },
  }
}