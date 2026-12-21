/**
 * The model picker's cards and a plugin option's side pane: its registered closer runs from the shared
 * popover registry whenever another popover opens or the host hands focus
 * away. A picker already folded has nothing to forget, so the closer must
 * leave its level-2 search state alone; a query still held in the closed card
 * remains the one reason to run the cleanup.
 *
 * @capability model-picker
 * @features model
 * @risk A closed model picker still clears or repaints its level-2 list on every hand-off, or a closed picker holding a query loses that query without being cleaned.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { createModelCards } from '@dsh-claude-style/client/mechanisms'
import { surfaceAttribute } from '../../fixtures/surface'

type SubMenu = ReturnType<Parameters<typeof createModelCards>[0]['createSub']>
const OPEN = surfaceAttribute('popover.open')

afterEach(() => {
  document.body.innerHTML = ''
})

function makeSub(forget: () => void, hasQuery: () => boolean): SubMenu {
  const head = document.createElement('div')
  const body = document.createElement('div')
  return {
    head,
    body,
    render() {},
    reset() {},
    hasQuery,
    focused: () => false,
    containsFocus: () => false,
    focus() {},
    type() {},
    clearQuery: () => false,
    forget,
    release() {},
  } as unknown as SubMenu
}

test('leaves a closed level-2 picker alone until it holds a query', () => {
  const forget = vi.fn()
  let query = false
  const sub = makeSub(forget, () => query)
  const cards = createModelCards({
    onOpen() {},
    createSub: () => sub,
    anchor: () => null,
    trigger: () => null,
  })

  cards.ensureChrome()
  cards.closeAll()
  expect(forget).not.toHaveBeenCalled()

  query = true
  cards.closeAll()
  expect(forget).toHaveBeenCalledTimes(1)

  cards.dispose()
})

test('opens a plugin pane in the side card while level 1 stays up and yields when the pointer returns to the list', async () => {
  const trigger = document.createElement('button')
  document.body.appendChild(trigger)
  const onPaneClose = vi.fn()
  const sub = makeSub(() => {}, () => false)
  const cards = createModelCards({
    onOpen() {},
    createSub: () => sub,
    anchor: () => trigger,
    trigger: () => trigger,
    onPaneClose,
  })

  cards.ensureChrome()
  cards.openMain()
  const main = cards.popover()
  const paneHost = cards.paneHost()
  expect(main?.getAttribute(OPEN)).toBe('true')
  expect(paneHost).not.toBeNull()

  cards.showPane('Squad & Harness')
  const pane = cards.panePopover()
  expect(cards.paneOpen()).toBe(true)
  expect(cards.mainOpen()).toBe(true)
  expect(cards.popover()).toBe(main)
  expect(pane?.getAttribute(OPEN)).toBe('true')
  expect(pane?.getAttribute('role')).toBe('group')
  expect(pane?.getAttribute('aria-label')).toBe('Squad & Harness')
  expect(pane?.contains(paneHost!)).toBe(true)

  cards.hidePane()
  expect(cards.paneOpen()).toBe(false)
  expect(cards.mainOpen()).toBe(true)
  expect(pane?.getAttribute(OPEN)).toBe('false')
  expect(pane?.hasAttribute('role')).toBe(false)

  cards.showPane('Squad & Harness')
  const row = document.createElement('div')
  cards.body()!.appendChild(row)
  row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
  await vi.waitFor(() => expect(onPaneClose).toHaveBeenCalledTimes(1))
  cards.closeAll()
  expect(cards.mainOpen()).toBe(false)
  expect(cards.paneOpen()).toBe(false)
  cards.dispose()
})
