import { COMPOSER_CARD_SELECTOR, COMPOSER_SELECTOR, WORKSPACE_CHIP_LABEL_SELECTOR, WORKSPACE_COMPOSER_AUXILIARY_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { subscribeMutations } from './bus'

/** Suspend the picker's own composer while its Workspace switch runs (D3). */
export function holdWorkspaceComposer(anchor: HTMLButtonElement) {
  const seat = anchor.closest<HTMLElement>(COMPOSER_SELECTOR)
  if (seat === null) return

  // Retain only controls this pick made inert, until the pick settles or its slot unmounts.
  const held = new Set<HTMLElement>()
  const release = () => {
    for (const element of held) element.inert = false
    held.clear()
  }

  const sync = () => {
    for (const element of seat.querySelectorAll<HTMLElement>(`${COMPOSER_CARD_SELECTOR}, ${WORKSPACE_COMPOSER_AUXILIARY_SELECTOR}`)) {
      if (element.inert) continue
      element.inert = true
      held.add(element)
    }
  }

  const stop = subscribeMutations(seat, {
    childList: true, subtree: true, beforePaint: true,
  }, sync)
  sync()
  return () => {
    stop()
    release()
  }
}

/** The host can leave its optimistic chip title behind when another action supersedes the pick (D43). */
export function showCommittedWorkspace(anchor: HTMLButtonElement, title: string) {
  const label = anchor.querySelector<HTMLElement>(WORKSPACE_CHIP_LABEL_SELECTOR)
  if (label === null) return
  const hidden = label.hidden
  const replacement = document.createElement('span')
  replacement.className = label.className
  replacement.textContent = title
  label.hidden = true
  label.after(replacement)
  return () => {
    replacement.remove()
    label.hidden = hidden
  }
}
