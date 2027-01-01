/**
 * Official slots register only while both are declared, render the skin's action buttons,
 * and refresh callbacks without re-rendering buttons whose actions and labels did not change.
 * @capability message-actions
 * @features message-actions
 * @risk The official slot bridge misses a declaration, leaves stale handlers after a bridge update, or re-renders every action button on each streaming notification.
 */
import { React, reactDomClient } from '../../fixtures/react'
import { cleanups, createDeclaredSlotEnv, runCleanups, settle } from '../../fixtures/declared-slots'
import { afterEach, expect, test } from 'vitest'
import { ACTION_BUTTON_ATTRIBUTE, BUTTONS_SEAT_ATTRIBUTE, installMessageActionSlots } from '@dsh-claude-style/client/mechanisms'
import type { MessageActionSlotBridge } from '@dsh-claude-style/client/mechanisms'
import { FLOW_KIND_ATTRIBUTE, MESSAGE_ACTION_ROW_ATTRIBUTE, USER_ROW_KIND } from '@dsh-claude-style/contracts/dom'
const USER_SLOT = 'conversation.chat.user-actions'
const ASSISTANT_SLOT = 'conversation.chat.assistant-actions'
type Handlers = ReturnType<MessageActionSlotBridge['getHandlers']>
type Labels = ReturnType<MessageActionSlotBridge['getLabels']>
function labels(prefix = ''): Labels {
  return {
    retract: `${prefix}retract`, edit: `${prefix}edit`, rerun: `${prefix}rerun`,
    delete: `${prefix}delete`, history: `${prefix}history`,
  }
}
function createBridge() {
  let handlers: Handlers = {}
  let text = labels()
  const listeners = new Set<() => void>()
  const activations: boolean[] = []
  const bridge: MessageActionSlotBridge = {
    getLabels: () => text,
    getHandlers: () => handlers,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    onActiveChange: (active) => { activations.push(active) },
  }
  return {
    bridge, activations,
    setHandlers: (next: Handlers) => { handlers = next },
    setLabels: (next: Labels) => { text = next },
    emit: () => { for (const listener of listeners) listener() },
  }
}
function actionNames(host: HTMLElement): Array<string | null> {
  return [...host.querySelectorAll(`[${ACTION_BUTTON_ATTRIBUTE}]`)].map(button => button.getAttribute(ACTION_BUTTON_ATTRIBUTE))
}
afterEach(() => { runCleanups(); document.body.innerHTML = '' })

test('official slots register only while both are declared and release on collapse or dispose', () => {
  const env = createDeclaredSlotEnv()
  const bridge = createBridge()
  const dispose = installMessageActionSlots(env.ctx, bridge.bridge)
  expect(env.injectedKeys).toEqual(expect.arrayContaining([USER_SLOT, ASSISTANT_SLOT]))
  expect(env.slots.entries(USER_SLOT)).toEqual([])
  expect(bridge.activations).toEqual([])
  env.setDeclared(USER_SLOT, true)
  expect([env.slots.entries(USER_SLOT).length, bridge.activations]).toEqual([1, []])
  env.setDeclared(ASSISTANT_SLOT, true)
  expect([env.slots.entries(ASSISTANT_SLOT).length, bridge.activations]).toEqual([1, [true]])
  env.setDeclared(USER_SLOT, false)
  expect(bridge.activations).toEqual([true, false])
  env.setDeclared(USER_SLOT, true)
  expect(bridge.activations).toEqual([true, false, true])
  dispose()
  expect([bridge.activations.at(-1), env.slots.entries(USER_SLOT), env.slots.entries(ASSISTANT_SLOT)]).toEqual([false, [], []])
})

test('an empty handler set keeps the official seat but renders no buttons', async () => {
  const { host, dispose } = await mountWithAction({})
  expect(host.querySelector(`[${BUTTONS_SEAT_ATTRIBUTE}]`)).not.toBeNull()
  expect(actionNames(host)).toEqual([])
  dispose()
})

test('streaming notifications update the latest callbacks without recreating unchanged buttons', async () => {
  const { bridge, dispose, host } = await mountWithAction({ retract: () => {}, edit: () => {} })
  const buttons = [...host.querySelectorAll(`[${ACTION_BUTTON_ATTRIBUTE}]`)]
  expect(actionNames(host)).toEqual(['retract', 'edit'])
  const calls: Array<number> = []; let mutations = 0
  const observer = new MutationObserver(() => { mutations += 1 })
  observer.observe(host, { childList: true, subtree: true, attributes: true, characterData: true })
  for (let i = 0; i < 20; i += 1) {
    bridge.setHandlers({ retract: () => { calls.push(i) }, edit: () => {} })
    bridge.emit()
  }
  await settle(); observer.disconnect()
  expect(mutations).toBe(0)
  expect([...host.querySelectorAll(`[${ACTION_BUTTON_ATTRIBUTE}]`)]).toEqual(buttons)
  ;(buttons[0] as HTMLElement).click()
  expect(calls).toEqual([19])
  dispose()
})

test('changing the action set or labels updates the button set in one notification', async () => {
  const { bridge, dispose, host } = await mountWithAction({})
  expect(actionNames(host)).toEqual([])
  bridge.setHandlers({ delete: () => {} }); bridge.emit()
  await settle()
  expect(actionNames(host)).toEqual(['delete'])
  expect(host.querySelector(`[${ACTION_BUTTON_ATTRIBUTE}]`)?.getAttribute('aria-label')).toBe('delete')
  bridge.setLabels(labels('zh-')); bridge.emit()
  await settle()
  expect(host.querySelector(`[${ACTION_BUTTON_ATTRIBUTE}]`)?.getAttribute('aria-label')).toBe('zh-delete')
  dispose()
})

async function mountWithAction(handlers: Handlers, prefix = '') {
  const env = createDeclaredSlotEnv({ declared: [USER_SLOT, ASSISTANT_SLOT] })
  const bridge = createBridge()
  bridge.setLabels(labels(prefix))
  bridge.setHandlers(handlers)
  const dispose = installMessageActionSlots(env.ctx, bridge.bridge)
  const [row, line, host] = ['div', 'div', 'span'].map(tag => document.createElement(tag))
  row.setAttribute(FLOW_KIND_ATTRIBUTE, USER_ROW_KIND)
  line.setAttribute(MESSAGE_ACTION_ROW_ATTRIBUTE, 'start')
  row.append(line); document.body.append(row); line.append(host)
  const root = reactDomClient.createRoot(host)
  root.render(React.createElement(env.slots.entries(USER_SLOT)[0]?.component as React.ComponentType))
  cleanups.push(() => { root.unmount(); host.remove() })
  await settle(); await settle()
  return { bridge, dispose, host }
}
