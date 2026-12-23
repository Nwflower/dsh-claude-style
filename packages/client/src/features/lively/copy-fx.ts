import { closestFrom, buildElement } from '@dsh-claude-style/engine/dom'
import { CODE_BLOCK_BANNER_SELECTOR, CODE_BLOCK_CONTENT_SELECTOR, CODE_BLOCK_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { copy } from './copy'
import { animates } from './level'

/** A press on a code block's copy button sweeps its banner and says how much was taken. */
export function installCopyEffects(cheer: () => void) {
  let last: HTMLElement | null = null
  function onClick(event: Event) {
    const button = closestFrom(event.target, `${CODE_BLOCK_BANNER_SELECTOR} button`)
    // The wrap toggle carries a pressed state; the copy button does not.
    if (button === null || button.hasAttribute('aria-pressed')) return
    const banner = button.closest<HTMLElement>(CODE_BLOCK_BANNER_SELECTOR)
    const source = button.closest(CODE_BLOCK_SELECTOR)?.querySelector(CODE_BLOCK_CONTENT_SELECTOR)?.textContent
    if (banner === null || source === undefined || source === null) return
    const lines = source.replace(/\n$/, '').split('\n').length
    const note = buildElement('span', 'dsh-claude-lively-note', copy('copiedLines', { count: String(lines) }))
    note.setAttribute('role', 'status')
    const box = button.getBoundingClientRect()
    note.style.left = `${box.right}px`
    note.style.top = `${box.top}px`
    last?.remove()
    last = note
    document.body.appendChild(note)
    note.addEventListener('animationend', () => note.remove())
    if (!animates()) return
    const sheen = buildElement('span', 'dsh-claude-lively-sheen')
    sheen.setAttribute('aria-hidden', 'true')
    banner.appendChild(sheen)
    sheen.addEventListener('animationend', () => sheen.remove())
    cheer()
  }
  document.addEventListener('click', onClick, true)
  return () => {
    document.removeEventListener('click', onClick, true)
    last?.remove()
  }
}
