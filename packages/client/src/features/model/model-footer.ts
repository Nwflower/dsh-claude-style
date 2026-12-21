import { buildElement } from '@dsh-claude-style/engine/dom'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostSlotsService } from '@dsh-claude-style/contracts/services'
import { createHostToast } from '../../shared/host-toast'
import { createPluginOptions } from './plugin-options'
import { createTeamMode } from './team-mode'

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
  /** Whether the seat refuses selection changes right now (a model selection is in flight). */
  locked(): boolean
  /** The side card's pane host; a plugin pane requested by an option row mounts into it. */
  paneHost(): HTMLElement | null
  /** Open the side card's pane view under `title`, and fold it again. */
  showPane(title: string): void
  hidePane(): void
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
    schedule: options.schedule,
    paneHost: options.paneHost,
    showPane: options.showPane,
    hidePane: options.hidePane,
    restoreFocus: options.restoreFocus,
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
      if (!showMore && !showTeam && pluginRows.length === 0) return
      // The role is what the shared separator rule reads (shared/popover.css), so
      // this line is the same line as every separator the host draws in a card.
      const divider = buildElement('div', 'dsh-claude-model-divider')
      divider.setAttribute('role', 'separator')
      footer.appendChild(divider)
      if (showMore) footer.appendChild(options.moreCell())
      if (showTeam) footer.appendChild(teamMode.row())
      for (const row of pluginRows) footer.appendChild(row)
    },
    refresh() {
      teamMode.refresh()
      pluginOptions.refresh()
    },
    /** Whether a plugin pane currently stands in the side card. */
    paneOpen(): boolean {
      return pluginOptions.paneOpen()
    },
    /** Whether the open pane stays through focus when the pointer leaves; false while it is only a hover preview. */
    panePinned(): boolean {
      return pluginOptions.panePinned()
    },
    /** Close the open plugin pane; answers whether one stood. */
    closePane(restoreFocus = false): boolean {
      return pluginOptions.closePane(restoreFocus)
    },
    dispose() {
      teamMode.dispose()
      pluginOptions.dispose()
      toast.dispose()
    },
  }
}
