/**
 * The workshop's serialized saves: a rejected save that a later save supersedes
 * must still mark the later success as partial, while an isolated rejection is
 * reconciled by reading the catalogue back.
 *
 * @capability mascot
 * @features mascot
 * @risk A failed scene edit is silently rolled back while the workshop reports it saved.
 */
import { expect, test } from 'vitest'
import { createEditSync } from '@dsh-claude-style/client/pure'
import type { EditSync } from '@dsh-claude-style/client/pure'

function sequence(sync: EditSync) {
  const first = sync.begin()
  const second = sync.begin()
  return { sync, first, second }
}

test('a superseded failure makes the latest success partial until it is reported', () => {
  const { sync, first, second } = sequence(createEditSync())
  expect(sync.rejected(first)).toBe(false)
  expect(sync.settled(second)).toBe('failed')
  expect(sync.settled(sync.begin())).toBe('saved')
})

test('the latest rejection reconciles only while it still owns the save', () => {
  const sync = createEditSync()
  const first = sync.begin()
  expect(sync.rejected(first)).toBe(true)
  expect(sync.recovered(first)).toBe(true)
  expect(sync.settled(sync.begin())).toBe('saved')

  const stale = sync.begin()
  expect(sync.rejected(stale)).toBe(true)
  const next = sync.begin()
  expect(sync.recovered(stale)).toBe(false)
  expect(sync.settled(next)).toBe('failed')
})

test('successful saves stay saved and stale successes are ignored', () => {
  const { sync, first, second } = sequence(createEditSync())
  expect(sync.settled(first)).toBe('stale')
  expect(sync.settled(second)).toBe('saved')
  expect(sync.rejected(first)).toBe(false)
  expect(sync.settled(second)).toBe('failed')
})
