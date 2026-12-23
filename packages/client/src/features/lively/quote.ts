import { buildElement } from '@dsh-claude-style/engine/dom'
import { observeMatches } from '@dsh-claude-style/engine/bus'
import { CHAT_FLOW_SELECTOR, COMPOSER_INPUT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { motionEase, motionMs } from '../../shared/motion'
import { copy } from './copy'
import { typeInto } from './input-fx'
import { animates } from './level'

/** A Quote chip over text selected in the conversation; pressing it writes the selection into the composer. */
export function installQuote() {
  const inputs = observeMatches<HTMLElement>(COMPOSER_INPUT_SELECTOR)
  let chip: HTMLButtonElement | null = null
  function hide() {
    chip?.remove()
    chip = null
  }
  function show(event: Event) {
    // Releasing over the chip must leave it standing for its click.
    if (event.target === chip && chip !== null) return
    hide()
    const selection = document.getSelection()
    const text = selection === null || selection.isCollapsed ? '' : selection.toString().trim()
    if (selection === null || text === '') return
    const anchor = selection.anchorNode?.parentElement
    if (anchor === null || anchor === undefined || anchor.closest(CHAT_FLOW_SELECTOR) === null) return
    const box = selection.getRangeAt(0).getBoundingClientRect()
    const button = buildElement('button', 'dsh-claude-lively-quote', copy('quote'))
    button.type = 'button'
    button.style.left = `${box.left + box.width / 2}px`
    button.style.top = `${Math.max(8, box.top - 36)}px`
    // The press must not collapse the selection it is about to read.
    button.addEventListener('pointerdown', (event) => event.preventDefault())
    button.addEventListener('click', () => {
      const input = inputs.all()[0]
      if (input === undefined) return
      const from = button.getBoundingClientRect()
      const ghost = button.cloneNode(true) as HTMLElement
      selection.removeAllRanges()
      hide()
      const quoted = text.split('\n').map((line) => `> ${line}`).join('\n')
      typeInto(input, `${quoted}\n\n`)
      if (!animates()) return
      document.body.appendChild(ghost)
      const to = input.getBoundingClientRect()
      const flight = ghost.animate([
        { transform: 'translate(-50%, 0)', opacity: 1 },
        { transform: `translate(calc(-50% + ${to.left + 40 - from.left - from.width / 2}px), ${to.top - from.top}px) scale(0.5)`, opacity: 0 },
      ], { duration: motionMs('--dsh-claude-duration-enter'), easing: motionEase('--dsh-claude-ease-glide') })
      flight.onfinish = () => ghost.remove()
    })
    document.body.appendChild(button)
    chip = button
  }
  function onDown(event: Event) {
    if (event.target !== chip) hide()
  }
  document.addEventListener('pointerup', show)
  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('scroll', hide, true)
  return () => {
    hide()
    inputs.release()
    document.removeEventListener('pointerup', show)
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('scroll', hide, true)
  }
}
