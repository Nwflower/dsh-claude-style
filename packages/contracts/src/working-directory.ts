/**
 * The `workingDirectoryHost` Session projection shape shared by the host half and
 * the browser half: `{ id, cwd }` while a non-local execution host is selected,
 * `null` on the local machine. Both halves validate the opaque value here once.
 */
export interface WorkingDirectoryHostValue {
  id: string
  cwd: string
}

/** Narrow an opaque `workingDirectoryHost` value; null means local execution or no valid host. */
export function workingDirectoryHostOf(value: unknown): WorkingDirectoryHostValue | null {
  if (value === null || typeof value !== 'object') return null
  const id = (value as { id?: unknown }).id
  const cwd = (value as { cwd?: unknown }).cwd
  return typeof id === 'string' && id !== '' && typeof cwd === 'string' && cwd !== '' ? { id, cwd } : null
}
