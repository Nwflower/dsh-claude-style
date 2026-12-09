/**
 * The model picker's two cards: its registered closer runs from the shared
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

type SubMenu = ReturnType<Parameters<typeof createModelCards>[0]['createSub']>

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
