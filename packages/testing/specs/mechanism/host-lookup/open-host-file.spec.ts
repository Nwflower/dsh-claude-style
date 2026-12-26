/**
 * DSH 0.4.0-alpha.2 adds an optional explicit `hostId` fourth argument to
 * `fileAddressFor` so remote execution-host outputs resolve on that machine
 * instead of the local filesystem. Earlier hosts take only three arguments.
 *
 * @capability host-lookup
 * @features engine, session-panel
 * @risk Dropping `hostId` sends remote session output previews to the local filesystem, or passing an extra argument breaks earlier callers when absent.
 */
import { expect, test } from 'vitest'
import { openHostFile } from '@dsh-claude-style/engine/host'

function lookupWithOpen(openResource: (address: string) => void) {
  return { get: (name: string) => (name === 'sidebarRight' ? { openResource } : undefined) }
}

test('openHostFile opens the canonical session resource address by default', () => {
  const opened: string[] = []
  openHostFile(lookupWithOpen(address => opened.push(address)), 's-local', '/work', 'notes.md')

  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatch(/^dsh-resource:\/\/file\/session\/s-local\//)
  expect(opened[0]).toMatch(/work\/notes\.md$/)
})

test('openHostFile forwards only non-empty explicit hostId as the fourth argument', () => {
  const calls: unknown[][] = []
  const opened: string[] = []
  const build = (sessionId: string, cwd: string | undefined, path: string, hostId?: string) => {
    calls.push(hostId === undefined ? [sessionId, cwd, path] : [sessionId, cwd, path, hostId])
    const base = `dsh-resource://file/session/${sessionId}/${path}`
    return hostId === undefined ? base : `${base}?host=${encodeURIComponent(hostId)}`
  }
  const lookup = lookupWithOpen(address => opened.push(address))

  openHostFile(lookup, 's-local', '/work', 'notes.md', undefined, build)
  openHostFile(lookup, 's-empty', '/work', 'notes.md', '', build)
  openHostFile(lookup, 's-remote', '/remote/work', 'report.md', 'build-box', build)

  expect(calls).toEqual([
    ['s-local', '/work', 'notes.md'],
    ['s-empty', '/work', 'notes.md'],
    ['s-remote', '/remote/work', 'report.md', 'build-box'],
  ])
  expect(opened).toEqual([
    'dsh-resource://file/session/s-local/notes.md',
    'dsh-resource://file/session/s-empty/notes.md',
    'dsh-resource://file/session/s-remote/report.md?host=build-box',
  ])
})
