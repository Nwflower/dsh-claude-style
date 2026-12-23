/** Copy key for an archived-session deletion refusal, chosen by HTTP status and route error code. */
export type ArchiveDeleteNoticeKey = 'archiveDeleteFailed' | 'archiveDeleteOpen' | 'archiveDeleteLocked' | 'archiveDeleteUnsupported'

/**
 * Keep local occupancy (409 `session is open`), cross-writer lock conflicts and
 * unsupported backends (`SESSION_DELETE_UNSUPPORTED`, answered 501) distinct so a
 * reader is never told to restart for a backend that cannot delete or for another
 * process's write lock.
 */
export function archiveDeleteNoticeKey(status: number | undefined, code: string | undefined): ArchiveDeleteNoticeKey {
  if (code === 'SESSION_DELETE_UNSUPPORTED' || status === 501) return 'archiveDeleteUnsupported'
  if (code === 'SESSION_DELETE_CONFLICT') return 'archiveDeleteLocked'
  if (status === 409) return 'archiveDeleteOpen'
  return 'archiveDeleteFailed'
}
