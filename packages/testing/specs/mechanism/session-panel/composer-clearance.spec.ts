/**
 * The host session panel's clearance beside the composer (D113, D40).
 * @capability session-panel
 * @features session-panel
 * @risk A panel covers the composer card, keeps a stale mark after the card moves, or keeps a detached subscription after teardown.
 */
import { afterEach, expect, test } from 'vitest'
import { installComposerClearance } from '@dsh-claude-style/client/mechanisms'
import { COMPOSER_CARD_SELECTOR, CONVERSATION_CONTENT_SELECTOR, SESSION_PANEL_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { hostElement } from '../../fixtures/host-markup'
import { surfaceAttribute } from '../../fixtures/surface'
import { frames } from '../../fixtures/frames'

const CLEAR = surfaceAttribute('session-panel.composer-clear')
const stops: (() => void)[] = []

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  document.body.replaceChildren()
})

/** One conversation body holding a panel and the composer card its clearance reads. */
function conversation() {
  const content = hostElement(CONVERSATION_CONTENT_SELECTOR)
  content.style.cssText = 'position:fixed;inset:0'
  const card = hostElement(COMPOSER_CARD_SELECTOR)
  card.style.cssText = 'position:absolute;left:100px;top:400px;width:300px;height:40px'
  const panel = hostElement(SESSION_PANEL_SELECTOR, 'overlay')
  panel.style.cssText = 'position:absolute;left:500px;top:20px;width:200px;height:100px'
  content.append(card, panel)
  document.body.append(content)
  return { card, panel }
}

test('the mark follows the composer card and teardown gives the panel back', async () => {
  const { card, panel } = conversation()
  const stop = installComposerClearance()
  stops.push(stop)
  await frames(2)
  expect(panel.hasAttribute(CLEAR)).toBe(true)

  card.style.left = '450px'
  await frames(2)
  expect(panel.hasAttribute(CLEAR)).toBe(false)

  card.style.left = '100px'
  await frames(2)
  expect(panel.hasAttribute(CLEAR)).toBe(true)

  stop()
  stops.pop()
  expect(panel.hasAttribute(CLEAR)).toBe(false)
})

test('a moving panel is never clear', async () => {
  const { panel } = conversation()
  const stop = installComposerClearance()
  stops.push(stop)
  await frames(2)
  expect(panel.hasAttribute(CLEAR)).toBe(true)

  const keyframes = document.createElement('style')
  keyframes.textContent = '@keyframes clearance-motion { to { transform: translateX(20px); } }'
  document.head.append(keyframes)
  panel.style.animation = 'clearance-motion 1000ms linear'
  await frames(2)
  expect(panel.hasAttribute(CLEAR)).toBe(false)
  await Promise.all(panel.getAnimations().map(animation => animation.finished))
  panel.style.removeProperty('animation')
  keyframes.remove()
  await frames(2)
  expect(panel.hasAttribute(CLEAR)).toBe(true)
})
