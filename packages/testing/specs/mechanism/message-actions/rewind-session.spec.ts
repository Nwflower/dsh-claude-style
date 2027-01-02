/**
 * DSH may select a blank session while the source is being archived (D111).
 *
 * @capability message-actions
 * @features message-actions
 * @risk A rewind releases the sidebar's opening session reference, or waits indefinitely to restore the committed fork.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { openRewindSession } from '@dsh-claude-style/client/mechanisms'
import type { HostContext } from '@dsh-claude-style/engine/host'

function selection(key: string | undefined, blank = true) {
  const openSession = vi.fn()
  const state = { openState: 'loading' }
  const services: Record<string, unknown> = {
    uiSession: { current: { value: { key } } },
    uiWorkspace: { openSession },
    sessions: {
      list: { getSnapshot: () => ({ byId: { interim: { blank } } }) },
      binding: (id: string) => id === 'interim' ? { session: { getSnapshot: () => state } } : undefined,
    },
  }
  const ctx = { get: (name: string) => services[name] } as HostContext
  return { openSession, state, open: () => openRewindSession(ctx, 'source', 'fork') }
}

afterEach(() => { vi.useRealTimers() })

test('an unselected or unrelated session does not delay the committed fork', async () => {
  vi.useFakeTimers()
  for (const view of [selection(undefined), selection('source'), selection('interim', false)]) {
    const opening = view.open()
    expect(view.openSession).toHaveBeenCalledWith('fork')
    await opening
  }
})

test('a selected blank keeps its sidebar reference until opening finishes', async () => {
  vi.useFakeTimers()
  const view = selection('interim')
  const opening = view.open()
  await vi.advanceTimersByTimeAsync(180)
  expect(view.openSession).not.toHaveBeenCalled()
  view.state.openState = 'open'
  await vi.advanceTimersToNextTimerAsync()
  await opening
  expect(view.openSession).toHaveBeenCalledExactlyOnceWith('fork')
})

test('a stalled blank cannot hold the committed fork indefinitely', async () => {
  vi.useFakeTimers()
  const view = selection('interim')
  const opening = view.open()
  expect(view.openSession).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(4100)
  expect(view.openSession).toHaveBeenCalledExactlyOnceWith('fork')
  await opening
})
