/**
 * DSH 0.4.1-alpha.1 compatibility: permissionModes lookup, colon/dotted
 * service injection fallback, and admitting inbox message rows.
 *
 * @capability permissions
 * @features permissions
 * @risk Admitting inbox rows or colon-form service lookups fail on newer hosts while older hosts fail to resolve dotted service names.
 */
import { describe, expect, test, vi } from 'vitest'
import { INBOX_ADMITTING_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { CHAT_READER_MESSAGE_ROW_SELECTOR } from '@dsh-claude-style/engine/chat-dom'
import { hostPermissionModes, hostRemoteAccount, injectAssociatedService } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostPermissionModeMap } from '@dsh-claude-style/contracts/permission-modes'

describe('DSH 0.4.1-alpha.1 permission and DOM compatibility', () => {
  test('CHAT_READER_MESSAGE_ROW_SELECTOR includes admitting inbox rows', () => {
    expect(CHAT_READER_MESSAGE_ROW_SELECTOR).toContain(INBOX_ADMITTING_SELECTOR)
  })

  test('hostPermissionModes reads valid stores and ignores missing services', () => {
    const modes: HostPermissionModeMap = new Map([
      ['auto', () => ({
        badge: 'Beta',
        confirmation: { title: 'Enable Auto', description: 'Risk', confirmLabel: 'Confirm' },
      })],
    ])
    const service = { store: { getSnapshot: () => modes, subscribe: () => () => {} } }
    const lookup = { get: (name: string) => (name === 'permissionModes' ? service : undefined) }
    expect(hostPermissionModes(lookup)).toBe(service)
    expect(hostPermissionModes({ get: () => ({}) })).toBeNull()
    expect(hostPermissionModes(null)).toBeNull()
  })

  test('hostRemoteAccount and injectAssociatedService support colon and dotted spellings', () => {
    const colonAccount = { tag: 'colon' }
    const dottedAccount = { tag: 'dotted' }
    expect(hostRemoteAccount({ get: (name: string) => (name === 'remote:account' ? colonAccount : dottedAccount) })).toBe(colonAccount)
    expect(hostRemoteAccount({ get: (name: string) => (name === 'remote.account' ? dottedAccount : undefined) })).toBe(dottedAccount)

    const callbacks = new Map<string, (scope: HostContext) => void>()
    const effectCleanups: Array<() => void> = []
    const ctx = {
      get: () => undefined,
      inject: (names: string[], fn: (scope: HostContext) => void) => {
        callbacks.set(names[0], fn)
        return { dispose: vi.fn() }
      },
      effect: (fn: () => (() => void) | void) => {
        const cleanup = fn()
        if (typeof cleanup === 'function') effectCleanups.push(cleanup)
      },
    } as unknown as HostContext
    const onReady = vi.fn()
    const fiber = injectAssociatedService(ctx, 'remote.account', 'test', onReady)
    callbacks.get('remote:account')?.(ctx)
    callbacks.get('remote.account')?.(ctx)
    expect(onReady).toHaveBeenCalledTimes(1)
    fiber?.dispose()
    for (const fn of effectCleanups) fn()
  })
})
