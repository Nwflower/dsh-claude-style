/**
 * Archived-session deletion refusal messages: local occupancy, cross-writer lock
 * conflicts and unsupported storage backends select distinct copy so a backend
 * that cannot delete is never described as a temporary lock, and error codes
 * survive `HostHttpError` construction.
 *
 * @capability workspace-archive
 * @features workspace
 * @risk A session on an unsupported backend such as SQLite shows "session open, restart to delete" or a lock retry message, or a cross-process lock conflict is hidden behind a generic failure.
 */
import { expect, test } from 'vitest'
import { archiveDeleteNoticeKey } from '@dsh-claude-style/client/pure'
import type { ArchiveDeleteNoticeKey } from '@dsh-claude-style/client/pure'
import { HostHttpError } from '@dsh-claude-style/engine/resource'

test('each deletion refusal family maps to its own copy key', () => {
  const unsupported: ArchiveDeleteNoticeKey = archiveDeleteNoticeKey(501, 'SESSION_DELETE_UNSUPPORTED')
  expect(unsupported).toBe('archiveDeleteUnsupported')
  expect(archiveDeleteNoticeKey(409, 'SESSION_DELETE_UNSUPPORTED')).toBe('archiveDeleteUnsupported')
  expect(archiveDeleteNoticeKey(409, 'SESSION_DELETE_CONFLICT')).toBe('archiveDeleteLocked')
  expect(archiveDeleteNoticeKey(409, undefined)).toBe('archiveDeleteOpen')
  expect(archiveDeleteNoticeKey(500, undefined)).toBe('archiveDeleteFailed')
  expect(archiveDeleteNoticeKey(undefined, undefined)).toBe('archiveDeleteFailed')
})

test('HostHttpError keeps the route code beside status and message', () => {
  const error = new HostHttpError(501, 'SQLite Session persistence does not support deletion', 'SESSION_DELETE_UNSUPPORTED')
  expect(error).toBeInstanceOf(Error)
  expect(error.status).toBe(501)
  expect(error.code).toBe('SESSION_DELETE_UNSUPPORTED')
  expect(error.message).toContain('SQLite')
  expect(new HostHttpError(409, 'session is open').code).toBeUndefined()
})
