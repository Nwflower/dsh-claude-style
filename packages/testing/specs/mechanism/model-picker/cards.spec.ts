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
import { MODEL_PANE_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'

type SubMenu = ReturnType<Parameters<typeof createModelCards>[0]['createSub']>

afterEach(() => {
  document.body.innerHTML = ''
})

function fakePane() {
  const root = document.createElement('section')
  root.hidden = true
  let open = false
  let key: string | null = null
  return {
    root,
    open(request: { key: string }) { open = true; key = request.key; root.hidden = false; return true },
    refresh() { return true },
    active: () => open,
    activeKey: () => key,
    close() { open = false; root.hidden = true },
    dispose() { root.remove() },
  } as unknown as ReturnType<Parameters<typeof createModelCards>[0]['createPane']>
}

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

function makeCards(sub: SubMenu) {
  const trigger = document.createElement('button')
  document.body.appendChild(trigger)
  return createModelCards({
    onOpen() {},
    createSub: () => sub,
    createPane() { return fakePane() },
    anchor: () => trigger,
    trigger: () => trigger,
    requestPass() {},
  })
}

test('leaves a closed level-2 picker alone until it holds a query', () => {
  const forget = vi.fn()
  let query = false
  const sub = makeSub(forget, () => query)
  const cards = createModelCards({
    onOpen() {},
    createSub: () => sub,
    createPane() { return fakePane() },
    anchor: () => null,
    trigger: () => null,
    requestPass() {},
  })

  cards.ensureChrome()
  cards.closeAll()
  expect(forget).not.toHaveBeenCalled()

  query = true
  cards.closeAll()
  expect(forget).toHaveBeenCalledTimes(1)

  cards.dispose()
})

test('keeps the menu role on the second card only while the model list is open', () => {
  const sub = makeSub(() => {}, () => false)
  const cards = makeCards(sub)
  cards.ensureChrome()
  expect(cards.subPopover()!.getAttribute('role')).toBeNull()
  cards.openMain()
  expect(cards.subPopover()!.getAttribute('role')).toBeNull()
  cards.openSub()
  expect(cards.subPopover()!.getAttribute('role')).toBe('menu')
  cards.closeAll()
  expect(cards.subPopover()!.getAttribute('role')).toBeNull()
  cards.dispose()
})

test('opens a keyed pane in the second card and returns to the model list on Back', async () => {
  const sub = makeSub(() => {}, () => false)
  const cards = makeCards(sub)
  cards.ensureChrome()
  cards.openMain()
  const origin = document.createElement('button')
  cards.popover()!.appendChild(origin)
  origin.setAttribute(MODEL_PANE_ATTRIBUTE, 'squad-targets')
  expect(cards.openDetail({ key: 'squad-targets', title: 'Squads \u0026 Harness' })).toBe(true)
  expect(cards.detailOpen()).toBe(true)
  expect(cards.subOpen()).toBe(false)
  expect(cards.subPopover()!.getAttribute('aria-label')).toBe('Squads \u0026 Harness')
  cards.closeDetail()
  expect(document.activeElement).toBe(cards.popover())
  await new Promise<void>(resolve => { requestAnimationFrame(() => resolve()) })
  expect(document.activeElement).toBe(origin)
  expect(cards.detailOpen()).toBe(false)
  expect(sub.head.hidden).toBe(false)
  cards.dispose()
})
