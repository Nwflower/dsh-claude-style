/**
 * Execution-host projection parsing and output directory selection: a valid
 * `{ id, cwd }` host object is read verbatim, local/malformed values become null,
 * and relative outputs resolve against `host.cwd` when remote rather than the
 * local working directory.
 *
 * @capability session-panel
 * @features session-panel
 * @risk A remote execution directory is replaced by the local working directory or a malformed projection value sends file opens to an arbitrary local path.
 */
import { expect, test } from 'vitest'
import { executionHostOf, outputDirectoryOf } from '@dsh-claude-style/client/pure'
import type { ExecutionHostInfo } from '@dsh-claude-style/client/pure'
import type { SessionPanelValue } from '@dsh-claude-style/contracts/session-panel'

test('executionHostOf accepts only a non-empty host handle and directory', () => {
  const host: ExecutionHostInfo = { id: 'build-box', cwd: '/srv/repo' }
  expect(executionHostOf({ id: 'build-box', cwd: '/srv/repo', extra: 1 })).toEqual(host)
  expect(executionHostOf(null)).toBeNull()
  expect(executionHostOf(undefined)).toBeNull()
  expect(executionHostOf('build-box')).toBeNull()
  expect(executionHostOf({ id: '', cwd: '/srv/repo' })).toBeNull()
  expect(executionHostOf({ id: 'build-box', cwd: '' })).toBeNull()
  expect(executionHostOf({ id: 'build-box' })).toBeNull()
})

test('outputDirectoryOf uses remote host.cwd for relative outputs and local directory otherwise', () => {
  const local: SessionPanelValue = { directory: '/local/project', host: null, context: null, outputs: [] }
  const remote: SessionPanelValue = {
    directory: '/local/project',
    host: { id: 'build-box', cwd: '/srv/remote/project' },
    context: null,
    outputs: [],
  }
  expect(outputDirectoryOf(local)).toBe('/local/project')
  expect(outputDirectoryOf(remote)).toBe('/srv/remote/project')
  expect(outputDirectoryOf({ ...local, directory: null })).toBeUndefined()
})
