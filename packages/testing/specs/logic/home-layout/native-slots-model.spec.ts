/**
 * Home native-slot view models: the shared greeting text for classic and studio
 * layouts, and the workspace execution-machine mark's visibility and yield to
 * the official `exec-host.host` mark.
 *
 * @capability home-layout
 * @features home
 * @risk A native hero headline omits or leaks template placeholders, or the skin's workspace mark duplicates the official execution-host mark or draws on local execution.
 */
import { expect, test } from 'vitest'
import { homeGreetingText, workspaceExecutionMarkModel } from '@dsh-claude-style/client/pure'

test('homeGreetingText serves studio and classic lines with placeholders filled', () => {
  expect(homeGreetingText('studio', 'Ada', 0.25)).toBe("What's up next, Ada?")
  expect(homeGreetingText('studio', '', 0.25)).toBe("What's up next, User?")
  for (const draw of [0, 0.3, 0.7, 0.99]) {
    const classic = homeGreetingText('classic', 'Ada', draw)
    expect(classic.length).toBeGreaterThan(0)
    expect(classic).not.toContain('{name}')
    expect(classic).not.toContain('{weekday}')
  }
})

test('workspaceExecutionMarkModel draws only for a remote host without the official mark', () => {
  expect(workspaceExecutionMarkModel({ id: 'build-box', cwd: '/srv/work' }, false)).toEqual({ id: 'build-box', cwd: '/srv/work' })
  expect(workspaceExecutionMarkModel({ id: 'build-box', cwd: '/srv/work' }, true)).toBeNull()
  expect(workspaceExecutionMarkModel(null, false)).toBeNull()
  expect(workspaceExecutionMarkModel({ id: 'build-box' }, false)).toBeNull()
})
