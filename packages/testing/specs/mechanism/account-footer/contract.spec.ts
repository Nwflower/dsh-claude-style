/**
 * @capability account-footer
 * @features account
 * @risk An unrecognised footer wrapper is hidden and mirrored as a plugin card.
 */
import { expect, test } from 'vitest'
import { createFooterVisibility } from '@dsh-claude-style/client/mechanisms'
import { FOOTER_ACTIONS_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { hostElement } from '../../fixtures/host-markup'
import { surfaceAttribute } from '../../fixtures/surface'

const ENTRY = surfaceAttribute('account.footer-entry')
const HIDDEN = surfaceAttribute('account.footer-hidden')
const PART = surfaceAttribute('skin.part')

test('a footer without its native action-list anchor returns every direct card to the host', () => {
  const footer = document.createElement('div')
  const card = document.createElement('div')
  footer.append(card)
  const visibility = createFooterVisibility()
  expect(visibility.sync(footer)).toEqual([])
  expect(card.hasAttribute(ENTRY)).toBe(false)

  const actions = hostElement(FOOTER_ACTIONS_SELECTOR)
  actions.append(document.createElement('button'))
  footer.prepend(actions)
  expect(visibility.sync(footer)).toContain(card)
  expect(card.hasAttribute(ENTRY)).toBe(true)
  expect(card.hasAttribute(HIDDEN)).toBe(true)

  actions.removeAttribute(PART)
  expect(visibility.sync(footer)).toEqual([])
  expect(card.hasAttribute(ENTRY)).toBe(false)
  expect(card.hasAttribute(HIDDEN)).toBe(false)
})
