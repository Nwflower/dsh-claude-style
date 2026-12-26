/**
 * @capability date-groups
 * @features date-groups
 * @risk Losing the host grouping store leaves date headings and hidden rows behind.
 */
import { expect, test } from 'vitest'
import { DATE_VIEW_TOGGLE_EVENT, installDateGroups } from '@dsh-claude-style/client/mechanisms'
import { SESSION_ROW_KEY_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import type { HostSessionGroupBy } from '@dsh-claude-style/contracts/services'
import type { HostContext } from '@dsh-claude-style/engine/host'
import { surfaceAttribute } from '../../fixtures/surface'
import { frames } from '../../fixtures/frames'

const MODE = surfaceAttribute('date-groups.mode')
const HEADER = surfaceAttribute('date-groups.header')
const RERANKING = surfaceAttribute('date-groups.reranking')

function fixture() {
  const selection: { groupBy: HostSessionGroupBy, archivedFilter: string } = { groupBy: 'workspace', archivedFilter: 'default' }
  const view = {
    getSnapshot: () => selection,
    subscribe: () => () => {},
    actions: {
      setGroupBy(groupBy: HostSessionGroupBy) { selection.groupBy = groupBy },
      setArchivedFilter() {},
    } as { setGroupBy?: (groupBy: HostSessionGroupBy) => void, setArchivedFilter?: () => void },
  }
  const list = {
    getSnapshot: () => ({ phase: 'ready', ids: ['one'], byId: { one: { updatedAt: Date.now() } }, items: [{ title: 'Workspace', sessionIds: ['one'] }] }),
    subscribe: () => () => {},
  }
  const services = new Map<string, unknown>([
    ['sessions', { list }],
    ['workspaces', { list }],
    ['slots', { entries: (key: string) => key === 'sidebar.workspaces' ? [{ store: { create: () => view } }] : [] }],
  ])
  const ctx = { get: (name: string) => services.get(name) } as HostContext
  const box = document.createElement('div')
  const row = document.createElement('div')
  row.setAttribute(SESSION_ROW_KEY_ATTRIBUTE, 'session:one')
  box.append(row)
  const sessionList = document.createElement('div')
  sessionList.append(box)
  document.body.append(sessionList)
  const ui = { schedule() {} } as Parameters<typeof installDateGroups>[1]
  return { view, selection, sessionList, box, ctx, ui }
}

test('a host pick wins both during arrangement and when it races the return to workspace', () => {
  const { ctx, ui, selection, sessionList } = fixture()
  const stop = installDateGroups(ctx, ui)
  try {
    const toggle = () => document.dispatchEvent(new CustomEvent(DATE_VIEW_TOGGLE_EVENT))
    const sync = ui.dateGroups!.sync!
    toggle()
    sync()
    expect(selection.groupBy).toBe('flat')
    selection.groupBy = 'workspace-tree'
    sync()
    expect(document.body.hasAttribute(MODE)).toBe(false)
    expect(sessionList.querySelector(`[${HEADER}]`)).toBeNull()
    expect(selection.groupBy).toBe('workspace-tree')

    toggle()
    sync()
    expect(selection.groupBy).toBe('flat')
    toggle()
    selection.groupBy = 'workspace'
    sync()
    expect(selection.groupBy).toBe('workspace')
  } finally {
    stop()
    sessionList.remove()
  }
})

test('losing the host grouping contract clears the date view before another arrangement', async () => {
  const { ctx, ui, selection, sessionList, box, view } = fixture()
  const stop = installDateGroups(ctx, ui)
  try {
    const dateGroups = ui.dateGroups
    if (dateGroups?.sync === undefined) throw new Error('date groups did not register its scheduler handle')
    await frames(2)
    document.dispatchEvent(new CustomEvent(DATE_VIEW_TOGGLE_EVENT))
    dateGroups.sync()
    expect(document.body.hasAttribute(MODE)).toBe(true)
    expect(document.body.hasAttribute(RERANKING)).toBe(true)
    expect(sessionList.querySelector(`[${HEADER}]`)).not.toBeNull()

    document.dispatchEvent(new CustomEvent(DATE_VIEW_TOGGLE_EVENT))
    dateGroups.measure?.()
    dateGroups.sync()
    expect(document.body.hasAttribute(MODE)).toBe(false)
    dateGroups.sync()
    const reverseAnimations = document.getAnimations()
    expect(reverseAnimations.length).toBeGreaterThan(0)
    await Promise.allSettled(reverseAnimations.map(animation => animation.finished))
    expect(document.body.hasAttribute(RERANKING)).toBe(false)

    document.dispatchEvent(new CustomEvent(DATE_VIEW_TOGGLE_EVENT))
    dateGroups.sync()
    expect(document.body.hasAttribute(MODE)).toBe(true)

    const actions = view.actions
    view.actions = {}
    dateGroups.sync()
    expect(document.body.hasAttribute(MODE)).toBe(false)
    expect(document.body.hasAttribute(RERANKING)).toBe(false)
    expect(sessionList.querySelector(`[${HEADER}]`)).toBeNull()
    expect(box.style.display).not.toBe('none')
    expect(sessionList.firstElementChild).toBe(box)
    expect(selection.groupBy).toBe('flat')
    view.actions = actions
    dateGroups.sync()
    expect(selection.groupBy).toBe('workspace')
  } finally {
    stop()
    document.body.replaceChildren()
    document.body.removeAttribute(MODE)
  }
})
