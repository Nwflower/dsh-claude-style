/**
 * The workspace switch's model-control guard: while the host is creating and
 * binding a picked workspace's session, the composer's model seat still
 * belongs to the session being left. Presses on that seat wait for the switch's
 * own promise, whether it binds or refuses, and the wrapped navigation action
 * is handed back exactly as it was when the feature stops.
 *
 * @capability workspace-switch
 * @features workspace-switch
 * @risk A model or permission change made while a workspace pick is still binding lands on the old session, or the failed switch leaves the model seat blocked.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { WORKSPACE_SWITCH_ATTR, installWorkspaceSwitch } from '@dsh-claude-style/client/mechanisms'
import { MODEL_SLOT_SELECTOR, PERMISSION_SLOT_SELECTOR, SIDEBAR_CHAT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import type { HostContext } from '@dsh-claude-style/engine/host'
import { hostElement } from '../../fixtures/host-markup'

const stops: (() => void)[] = []

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  document.body.innerHTML = ''
  document.body.removeAttribute(WORKSPACE_SWITCH_ATTR)
})

function context(navigation: Record<string, unknown>): HostContext {
  return { get: (name: string) => name === 'uiWorkspace' ? navigation : undefined } as unknown as HostContext
}

/** One session-bound seat and its button, as the host renders them. */
function seat(selector: string, sidebar = false) {
  const slot = hostElement(selector)
  const button = document.createElement('button')
  button.type = 'button'
  slot.appendChild(button)
  if (sidebar) {
    const dock = hostElement(SIDEBAR_CHAT_SELECTOR)
    dock.appendChild(slot)
    document.body.appendChild(dock)
  } else {
    document.body.appendChild(slot)
  }
  return button
}

test('holds the session controls until the switch binds, then hands the navigation action back', async () => {
  let bind!: () => void
  const binding = new Promise<void>(resolve => { bind = resolve })
  const openWorkspace = vi.fn(() => binding)
  const navigation: Record<string, unknown> = { openWorkspace }
  stops.push(installWorkspaceSwitch(context(navigation)))
  const button = seat(MODEL_SLOT_SELECTOR)
  const permission = seat(PERMISSION_SLOT_SELECTOR)
  const docked = seat(MODEL_SLOT_SELECTOR, true)
  const picked = vi.fn()
  const permissionPicked = vi.fn()
  const dockedPicked = vi.fn()
  button.addEventListener('click', picked)
  permission.addEventListener('click', permissionPicked)
  docked.addEventListener('click', dockedPicked)

  const switching = (navigation.openWorkspace as (...args: unknown[]) => Promise<unknown>)('workspace-b')
  expect(openWorkspace).toHaveBeenCalledWith('workspace-b')
  expect(document.body.hasAttribute(WORKSPACE_SWITCH_ATTR)).toBe(true)
  button.click()
  permission.click()
  docked.click()
  expect(picked).not.toHaveBeenCalled()
  expect(permissionPicked).not.toHaveBeenCalled()
  expect(dockedPicked).toHaveBeenCalledTimes(1)

  bind()
  await switching
  expect(document.body.hasAttribute(WORKSPACE_SWITCH_ATTR)).toBe(false)
  button.click()
  permission.click()
  expect(picked).toHaveBeenCalledTimes(1)
  expect(permissionPicked).toHaveBeenCalledTimes(1)

  // The fake's own action comes back with its original descriptor.
  stops.pop()?.()
  expect(navigation.openWorkspace).toBe(openWorkspace)
})

test('lifts the guard when the host refuses the switch', async () => {
  const openWorkspace = vi.fn(() => Promise.reject(new Error('gateway/internal')))
  const navigation: Record<string, unknown> = { openWorkspace }
  stops.push(installWorkspaceSwitch(context(navigation)))
  const button = seat(MODEL_SLOT_SELECTOR)
  const picked = vi.fn()
  button.addEventListener('click', picked)

  await expect((navigation.openWorkspace as (...args: unknown[]) => Promise<unknown>)('workspace-b'))
    .rejects.toThrow('gateway/internal')
  expect(document.body.hasAttribute(WORKSPACE_SWITCH_ATTR)).toBe(false)
  button.click()
  expect(picked).toHaveBeenCalledTimes(1)
})
