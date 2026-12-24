/**
 * @capability attention-notifications
 * @features attention-notifications
 * @risk Background tasks finish or ask for input without a system notification because its tag exceeds the desktop length limit.
 */
import { expect, test } from 'vitest'
import { notificationTag } from '@dsh-claude-style/client/pure'

test('notification tags stay below the Windows length ceiling for every session identifier', () => {
  const identifiers = [
    'parent',
    'session-e8e2c0ab-3052-4a67-9e50-ebe10d11975b',
    `session-${'a'.repeat(200)}`,
    '',
  ]
  for (const sessionId of identifiers) {
    const tag = notificationTag(sessionId)
    expect(tag.length).toBeGreaterThan(0)
    expect(tag.length).toBeLessThan(40)
  }
})

test('notification tags are stable per session and distinct across sessions', () => {
  expect(notificationTag('session-e8e2c0ab-3052-4a67-9e50-ebe10d11975b')).toBe(notificationTag('session-e8e2c0ab-3052-4a67-9e50-ebe10d11975b'))
  expect(notificationTag('session-aaaaaaaa-1111-4111-8111-cccccccccccc')).not.toBe(notificationTag('session-bbbbbbbb-1111-4111-8111-cccccccccccc'))
  expect(notificationTag('parent')).not.toBe(notificationTag('other'))
})
