/**
 * @capability chat-fold
 * @features chat-fold
 * @risk A collapse swallows a modified link or copy click, or loses the next fold behind it.
 */
import { expect, test } from 'vitest'
import { CHAT_FLOW_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { installChatFoldGlide } from '@dsh-claude-style/client/mechanisms'
import { attach } from '../../fixtures/host-markup'
import { cleanupWith } from '../../fixtures/teardown'

test('only a second fold waits for a closing animation', async () => {
  const flow = attach(document.body, CHAT_FLOW_SELECTOR)
  const toggle = document.createElement('button')
  const body = document.createElement('div')
  body.id = 'details'
  body.textContent = 'Expanded content'
  toggle.setAttribute('aria-controls', body.id)
  toggle.setAttribute('aria-expanded', 'true')
  const link = document.createElement('a')
  const copy = document.createElement('button')
  flow.append(toggle, body, link, copy)
  const clicks: string[] = []
  toggle.onclick = () => {
    clicks.push('fold')
    body.remove()
  }
  link.onclick = event => { clicks.push(event.ctrlKey ? 'ctrl-link' : 'link') }
  copy.onclick = () => { clicks.push('copy') }
  cleanupWith(installChatFoldGlide())

  toggle.click()
  toggle.click()
  const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
  link.dispatchEvent(modified)
  copy.click()
  expect(modified.defaultPrevented).toBe(false)
  expect(clicks).toEqual(['ctrl-link', 'copy'])
  const [roll] = body.getAnimations()
  await new Promise<void>(resolve => {
    roll.addEventListener('finish', () => resolve(), { once: true })
    roll.finish()
  })
  expect(clicks).toEqual(['ctrl-link', 'copy', 'fold', 'fold'])
})
