import { closestFrom } from '@dsh-claude-style/engine/dom'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { COMPOSER_CARD_SELECTOR, COMPOSER_INPUT_SELECTOR, MESSAGE_BUBBLE_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { CHAT_USER_ROW_SELECTOR } from '@dsh-claude-style/engine/chat-dom'
import { observeMatches } from '@dsh-claude-style/engine/bus'
import { LIVELY_CHARGE_VAR, LIVELY_DROP_ATTR } from '../../constants'

/** A draft this long glows fully. */
const FULL_CHARGE_CHARS = 600

/** Put `text` at the caret as a plain-text paste: the host's editor keeps its line breaks and can undo it. */
export function typeInto(input: HTMLElement, text: string) {
  input.focus()
  const data = new DataTransfer()
  data.setData('text/plain', text)
  input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
}

/** Composer charge glow, file drop swell, and ↑ on an empty composer recalling sent prompts. */
export function installInputEffects() {
  const sent = observeMatches<HTMLElement>(`${CHAT_USER_ROW_SELECTOR} ${MESSAGE_BUBBLE_SELECTOR}`)
  let recall = 0
  let recalled: string | null = null
  let cancel: (() => void) | null = null

  function onInput(event: Event) {
    const input = closestFrom(event.target, COMPOSER_INPUT_SELECTOR)
    const card = input === null ? null : input.closest<HTMLElement>(COMPOSER_CARD_SELECTOR)
    if (input === null || card === null) return
    card.style.setProperty(LIVELY_CHARGE_VAR, String(Math.min(1, (input.textContent ?? '').length / FULL_CHARGE_CHARS)))
  }
  function onKey(event: KeyboardEvent) {
    if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
    const input = closestFrom(event.target, COMPOSER_INPUT_SELECTOR)
    if (input === null) return
    const current = (input.textContent ?? '').trim()
    // Only an empty draft, or one this recall put there untouched, is replaced.
    const browsing = recalled !== null && current === recalled.trim()
    if (current !== '' && !browsing) return
    if (!browsing) recall = 0
    const rows = sent.all()
    const next = event.key === 'ArrowUp' ? recall + 1 : recall - 1
    if (next < 0 || next > rows.length || (next === 0 && !browsing)) return
    event.preventDefault()
    event.stopPropagation()
    recall = next
    recalled = next === 0 ? '' : rows[rows.length - next].innerText
    input.focus()
    document.execCommand('selectAll')
    const text = recalled
    // The host's editor learns of the selection on the next frame; the edit follows it.
    cancel?.()
    const apply = () => {
      if (text !== '') typeInto(input, text)
      // The editor ignores the delete command; it does answer the key.
      else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', keyCode: 8, bubbles: true, cancelable: true }))
    }
    // Two frames: the editor reads a new selection from an event that lands after the first.
    cancel = requestFrame({ write: () => { cancel = requestFrame({ write: apply }) } })
  }
  let depth = 0
  function card(event: DragEvent) {
    return event.dataTransfer?.types.includes('Files') === true
  }
  function onEnter(event: DragEvent) {
    if (card(event) && ++depth === 1) document.body.setAttribute(LIVELY_DROP_ATTR, '')
  }
  function onLeave(event: DragEvent) {
    if (card(event) && depth > 0 && --depth === 0) document.body.removeAttribute(LIVELY_DROP_ATTR)
  }
  function onDrop() {
    depth = 0
    document.body.removeAttribute(LIVELY_DROP_ATTR)
  }
  document.addEventListener('input', onInput, true)
  document.addEventListener('keydown', onKey, true)
  document.addEventListener('dragenter', onEnter, true)
  document.addEventListener('dragleave', onLeave, true)
  document.addEventListener('drop', onDrop, true)
  document.addEventListener('dragend', onDrop, true)
  return () => {
    sent.release()
    cancel?.()
    document.removeEventListener('input', onInput, true)
    document.removeEventListener('keydown', onKey, true)
    document.removeEventListener('dragenter', onEnter, true)
    document.removeEventListener('dragleave', onLeave, true)
    document.removeEventListener('drop', onDrop, true)
    document.removeEventListener('dragend', onDrop, true)
    onDrop()
  }
}
