/**
 * The session panel's machine row in the host Environment section: it follows
 * the live `workingDirectoryHost` projection, shows the host handle and remote
 * directory directly on the row while remote, and returns to "This computer"
 * when the session returns to local execution or runs on an older host without
 * the projection face.
 *
 * @capability session-panel
 * @features session-panel
 * @risk The machine row always says "This computer" while tool calls run on a remote execution host, or keeps showing the previous host after switching back to local execution.
 */
import { afterEach, expect, test } from 'vitest'
import { ComputerRow, clearPanelContext, setPanelContext } from '@dsh-claude-style/client/mechanisms'
import { React, reactDomClient } from '../../fixtures/react'
import { createSource, settle } from '../../fixtures/slot-host'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!()
  document.body.innerHTML = ''
})

function mountRow(source?: ReturnType<typeof createSource<unknown>>, hasFace = true) {
  const face = source ?? createSource<unknown>(null)
  const ctx = {
    get(name: string) {
      if (name !== 'sessions') return undefined
      return {
        binding: () => ({
          session: {
            projections: {
              faceOf: (key: string) => (key === 'workingDirectoryHost' && hasFace ? face : undefined),
            },
          },
        }),
      }
    },
  } as unknown as Parameters<typeof setPanelContext>[0]
  setPanelContext(ctx)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = reactDomClient.createRoot(container)
  cleanups.push(() => {
    root.unmount()
    clearPanelContext(ctx)
    container.remove()
  })
  root.render(React.createElement(ComputerRow, { sessionId: 'session-row' }))
  return { container, face, ready: settle() }
}

test('shows This computer locally and the host id plus remote directory on a remote execution host', async () => {
  const initial = createSource<unknown>(null)
  const view = mountRow(initial)
  await view.ready
  expect(view.container.textContent).toBe('This computer')

  initial.set({ id: 'build-box', cwd: '/srv/remote/project' })
  await settle()
  expect(view.container.textContent).toContain('build-box')
  expect(view.container.textContent).toContain('/srv/remote/project')
  expect(view.container.textContent).not.toContain('This computer')

  initial.set(null)
  await settle()
  expect(view.container.textContent).toBe('This computer')
})

test('keeps the local row when the host serves no projection face for workingDirectoryHost', async () => {
  const source = createSource<unknown>({ id: 'should-not-read', cwd: '/srv' })
  const view = mountRow(source, false)
  await view.ready
  expect(view.container.textContent).toBe('This computer')
})
