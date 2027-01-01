/**
 * Global search session candidates: a nonempty query matches archived sessions
 * by title, workspace name and message content, while empty browsing and
 * recents keep showing active sessions only. Non-primary origins and blank
 * placeholders never enter the candidates.
 *
 * @capability search
 * @features search
 * @risk Archived sessions stay absent from title or content results, or empty browsing and recents start listing archived rows.
 */
import { afterEach, expect, test } from 'vitest'
import { createSearchSources } from '@dsh-claude-style/client/mechanisms'
import type { ContentHit } from '@dsh-claude-style/contracts/usage'
import type { HostSessionListSnapshot, HostSessionSummary, HostWorkspaceListSnapshot } from '@dsh-claude-style/contracts/services'
import { createDeclaredSlotEnv, cleanups, runCleanups } from '../../fixtures/declared-slots'
import { createSource } from '../../fixtures/slot-host'

const SESSIONS: Record<string, HostSessionSummary> = {
  'active-deploy': { id: 'active-deploy', displayTitle: '线上部署流程', updatedAt: 300 },
  'active-old': { id: 'active-old', displayTitle: '旧版本回滚', updatedAt: 200 },
  'archived-deploy': { id: 'archived-deploy', displayTitle: '旧版部署踩坑记录', updatedAt: 400 },
  'archived-project': { id: 'archived-project', displayTitle: '专项复盘记录', updatedAt: 250 },
  'archived-subagent': { id: 'archived-subagent', displayTitle: '子代理部署记录', origin: 'subagent', updatedAt: 500 },
  'archived-side': { id: 'archived-side', displayTitle: '旁支部署记录', origin: 'side', updatedAt: 510 },
  'archived-blank': { id: 'archived-blank', displayTitle: '空白部署占位', blank: true, updatedAt: 520 },
}

const ARCHIVED_IDS = ['archived-deploy', 'archived-project', 'archived-subagent', 'archived-side', 'archived-blank']

function createSearchFixture() {
  const opened: string[] = []
  const revealed: Array<[string, number]> = []
  const sessions = createSource<HostSessionListSnapshot>({
    phase: 'ready',
    ids: Object.keys(SESSIONS),
    byId: SESSIONS,
    projectionsBySession: {},
  })
  const workspaces = createSource<HostWorkspaceListSnapshot>({
    phase: 'ready',
    items: [
      { workspaceId: 'w-core', title: '核心项目', path: '/tmp/core', sessionIds: ['active-deploy', 'active-old'] },
      { workspaceId: 'w-archive', title: '归档专项', path: '/tmp/archive', sessionIds: ['archived-project'] },
    ],
    archivedSessionIds: ARCHIVED_IDS,
  })
  const env = createDeclaredSlotEnv({
    declared: [],
    services: {
      sessions: { list: sessions, binding: () => undefined },
      workspaces: { list: workspaces, unarchiveSession: async () => undefined },
      uiWorkspace: { openSession: (id: string) => { opened.push(id) }, startSession: () => {} },
    },
  })
  const sources = createSearchSources(env.ctx, (sessionId, seq) => { revealed.push([sessionId, seq]) })
  sources.open(() => {})
  cleanups.push(() => { sources.dispose() })
  return { sources, opened, revealed, workspaces }
}

function sessionRows(sources: ReturnType<typeof createSearchSources>, query: string, contentHits: ContentHit[] = []) {
  return sources.sections(query, 'session', contentHits).flatMap(section => section.rows)
}

afterEach(() => { runCleanups() })

test('empty queries and recents keep listing active sessions only', () => {
  const { sources } = createSearchFixture()
  expect(sessionRows(sources, '').map(row => row.title)).toEqual(['线上部署流程', '旧版本回滚'])
  const recents = sources.sections('', 'all', []).find(section => section.kind === 'session')?.rows ?? []
  expect(recents.map(row => row.title)).toEqual(['线上部署流程', '旧版本回滚'])
})

test('a nonempty query matches archived titles and workspace names alongside active sessions', () => {
  const { sources } = createSearchFixture()
  expect(sessionRows(sources, '部署').map(row => row.title)).toEqual(['旧版部署踩坑记录', '线上部署流程'])
  expect(sessionRows(sources, '归档专项').map(row => row.title)).toEqual(['专项复盘记录'])
})

test('archived content hits merge into results and open the archived session at the matched turn', () => {
  const { sources, opened, revealed } = createSearchFixture()
  const hits: ContentHit[] = [
    { sessionId: 'archived-deploy', seq: 42, snippet: 'rollback strategy', match: [0, 8] },
  ]
  const rows = sessionRows(sources, 'rollback', hits)
  expect(rows.map(row => row.title)).toEqual(['旧版部署踩坑记录'])
  expect(rows[0].snippet).toBe('rollback strategy')
  rows[0].run()
  expect(opened).toEqual(['archived-deploy'])
  expect(revealed).toEqual([['archived-deploy', 42]])
})

test('non-primary and blank sessions stay excluded from title and content matches', () => {
  const { sources } = createSearchFixture()
  const hits: ContentHit[] = ['archived-subagent', 'archived-side', 'archived-blank'].map(sessionId => ({
    sessionId, seq: 1, snippet: '部署记录', match: [0, 2],
  }))
  expect(sessionRows(sources, '部署', hits).map(row => row.title)).toEqual(['旧版部署踩坑记录', '线上部署流程'])
})
