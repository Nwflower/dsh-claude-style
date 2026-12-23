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
  let chip: HTMLElement | null = null
  function hide() {
    chip?.remove()
    chip = null
  }
  function show(event: Event) {
    // Releasing over the chip must leave it standing for its click.
    if (event.target instanceof Node && chip?.contains(event.target)) return
    hide()
    const selection = document.getSelection()
    const text = selection === null || selection.isCollapsed ? '' : selection.toString().trim()
    if (selection === null || text === '') return
    const anchor = selection.anchorNode?.parentElement
    if (anchor === null || anchor === undefined || anchor.closest(CHAT_FLOW_SELECTOR) === null) return
    const box = selection.getRangeAt(0).getBoundingClientRect()
    const bar = buildElement('div', 'dsh-claude-lively-quote')
    bar.style.left = `${box.left + box.width / 2}px`
    bar.style.top = `${Math.max(8, box.top - 40)}px`
    // A press must not collapse the selection it is about to read.
    bar.addEventListener('pointerdown', (event) => event.preventDefault())
    const quoted = text.split('\n').map((line) => `> ${line}`).join('\n')
    const action = (name: string, run: () => void) => {
      const button = buildElement('button', '', name)
      button.type = 'button'
      button.addEventListener('click', () => {
        run()
        selection.removeAllRanges()
        hide()
      })
      bar.appendChild(button)
    }
    const write = (draft: string) => {
      const input = inputs.all()[0]
      if (input === undefined) return
      typeInto(input, draft)
      if (animates()) input.animate([{ scale: '1.02' }, { scale: '1' }], { duration: motionMs('--dsh-claude-duration-enter'), easing: motionEase('--dsh-claude-ease-spring') })
    }
    action(copy('quote'), () => write(`${quoted}\n\n`))
    action(copy('explain'), () => write(`${quoted}\n\n${copy('explainPrompt')}`))
    action(copy('copyText'), () => void navigator.clipboard.writeText(text))
    document.body.appendChild(bar)
    chip = bar
  }
  function onDown(event: Event) {
    if (!(event.target instanceof Node) || !chip?.contains(event.target)) hide()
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
