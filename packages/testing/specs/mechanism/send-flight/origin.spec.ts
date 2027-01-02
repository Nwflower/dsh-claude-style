/**
 * @capability send-flight
 * @features chat-send
 * @risk Editing a draft clones the whole composer, or a submission loses its flight before React clears the editor.
 */
import { expect, test } from 'vitest'
import { installChatSend } from '@dsh-claude-style/client/mechanisms'
import { CHAT_FLOW_SELECTOR, COMPOSER_CARD_SELECTOR, COMPOSER_EXPANDED_ATTRIBUTE, COMPOSER_INPUT_SELECTOR, COMPOSER_SCROLL_SELECTOR, SUBMISSION_ECHO_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { attach } from '../../fixtures/host-markup'
import { pageCleanups } from '../../fixtures/page'
import { surfaceAttribute } from '../../fixtures/surface'

const cleanups = pageCleanups()
const control = surfaceAttribute('composer.control')
const part = surfaceAttribute('skin.part')

// A host widget is constructed again even when its deep copy never enters the document.
let widgets = 0
customElements.define('draft-widget', class extends HTMLElement {
  constructor() {
    super()
    widgets++
  }
})

function mount(nestedDraft = false) {
  const flow = attach(document.body, CHAT_FLOW_SELECTOR)
  const card = attach(document.body, COMPOSER_CARD_SELECTOR)
  const scrollHost = nestedDraft ? document.createElement('div') : card
  if (nestedDraft) card.append(scrollHost)
  const scroll = attach(scrollHost, COMPOSER_SCROLL_SELECTOR)
  const input = attach(scroll, COMPOSER_INPUT_SELECTOR)
  const text = document.createElement('span')
  text.textContent = 'draft'
  input.append(text, document.createElement('draft-widget'))
  const send = document.createElement('button')
  send.setAttribute(part, 'composer-primary')
  send.setAttribute(control, 'send')
  send.innerHTML = '<svg><path/></svg>'
  card.append(send)
  const ui: Parameters<typeof installChatSend>[1] = { retire() {} }
  cleanups.push(installChatSend({ get: () => undefined, effect() {} }, ui))
  return { flow, card, input, text, send, ui }
}

function enter(target: Element, modifiers: KeyboardEventInit = {}) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...modifiers }))
}

test('editing, other controls and Enter outside the editor take no snapshot', () => {
  const { card, input, text, send } = mount()
  const before = widgets
  text.click()
  input.click()
  card.click()
  enter(input, { shiftKey: true })
  enter(input, { isComposing: true })
  enter(input, { repeat: true })
  enter(input, { ctrlKey: true, metaKey: true })
  enter(input, { ctrlKey: true, shiftKey: true })
  enter(input, { metaKey: true, altKey: true })
  enter(document.body)
  send.setAttribute(control, 'stop')
  send.click()
  expect(widgets).toBe(before)
})

test.each(['ctrlKey', 'metaKey'])('expanded drafts keep Enter for editing and capture the %s submission', modifier => {
  const { card, input } = mount(true)
  card.setAttribute(COMPOSER_EXPANDED_ATTRIBUTE, '')
  const before = widgets
  enter(input)
  enter(input, { [modifier]: true, isComposing: true })
  enter(input, { [modifier]: true, repeat: true })
  expect(widgets).toBe(before)
  enter(input, { [modifier]: true })
  expect(widgets).toBe(before + 1)
})

test.each(['Enter', 'Ctrl+Enter', 'send icon', 'native primary', 'nested draft'])('%s captures one draft and starts a flight on the echo', async path => {
  const { flow, input, send, ui } = mount(path === 'nested draft')
  const before = widgets
  if (path === 'Enter' || path === 'nested draft') enter(input)
  else if (path === 'Ctrl+Enter') enter(input, { ctrlKey: true })
  else {
    if (path === 'native primary') send.removeAttribute(control)
    send.querySelector('path')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  }
  expect(widgets).toBe(before + 1)
  input.replaceChildren()
  const echo = attach(flow, SUBMISSION_ECHO_SELECTOR)
  echo.innerHTML = '<div style="background: silver; width: fit-content">draft</div>'
  await Promise.resolve()
  expect(ui.chatSend?.isEntering()).toBe(true)
})
