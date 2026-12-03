import { COMPOSER_CARD_SELECTOR, COMPOSER_SELECTOR, CONVERSATION_CONTENT_SELECTOR, CONVERSATION_SESSION_ATTRIBUTE, WORKSPACE_CHIP_LABEL_SELECTOR, WORKSPACE_COMPOSER_AUXILIARY_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { subscribeMutations } from './bus'
import { conversationSessionId } from './host-seats'

/** Suspend the picker's own composer until the host has rendered its committed Session (D3). */
export function observeWorkspaceComposer(
  anchor: HTMLButtonElement,
  expectedSession: string | null,
  opening: boolean,
  onWaiting: (waiting: boolean) => void,
) {
  const seat = anchor.closest<HTMLElement>(COMPOSER_SELECTOR)
  const conversation = anchor.closest<HTMLElement>(CONVERSATION_CONTENT_SELECTOR)
  if (seat === null || conversation === null) return

  const waitingForBinding = () => opening || conversationSessionId(conversation) !== expectedSession
  const waiting = waitingForBinding()
  onWaiting(waiting)
  if (!waiting) return

  // Retain only controls this pick made inert, until the pick settles or its slot unmounts.
  const held = new Set<HTMLElement>()
  const release = () => {
    for (const element of held) element.inert = false
    held.clear()
  }

  const sync = () => {
    if (!waitingForBinding()) {
      stop()
      release()
      onWaiting(false)
      return
    }
    for (const element of held) {
      if (seat.contains(element)) continue
      element.inert = false
      held.delete(element)
    }
    for (const element of seat.querySelectorAll<HTMLElement>(`${COMPOSER_CARD_SELECTOR}, ${WORKSPACE_COMPOSER_AUXILIARY_SELECTOR}`)) {
      if (element.inert) continue
      element.inert = true
      held.add(element)
    }
  }

  const stop = subscribeMutations(conversation, {
    childList: true, subtree: true, attributes: true, attributeFilter: [CONVERSATION_SESSION_ATTRIBUTE], beforePaint: true,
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
