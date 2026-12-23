import { buildElement, closestFrom } from '@dsh-claude-style/engine/dom'
import { SESSION_ROW_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { followHover } from './hover'
import { animates } from './level'

/** One highlight that glides between sidebar rows as the pointer moves. */
export function installGlide() {
  const pill = buildElement('div', 'dsh-claude-lively-glide')
  pill.setAttribute('aria-hidden', 'true')
  function onOver(event: Event) {
    const row = animates() ? closestFrom<HTMLElement>(event.target, SESSION_ROW_SELECTOR) : null
    if (row === null) return pill.remove()
    const box = row.getBoundingClientRect()
    pill.style.width = `${box.width}px`
    pill.style.height = `${box.height}px`
    pill.style.transform = `translate(${box.left}px, ${box.top}px)`
    if (!pill.isConnected) document.body.appendChild(pill)
  }
  const hide = () => pill.remove()
  return followHover(onOver, hide)
}
