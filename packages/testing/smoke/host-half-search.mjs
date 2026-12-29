/** Message-content search delegated to the host's native `ctx.sessionSearch` service (D75). */
import path from 'node:path'
import { check } from './shared.mjs'

export const said = (seq, time, text, kind = 'user') => ({
  seq, time, type: 'user/message', data: { content: [{ type: 'text', text }], source: { kind } },
})

export async function hostSearch({ mod, fakeHost, request, browser, crossSite, scratchHome }) {
  console.log('\nhost half — message content search')
  const SEARCH = '/dsh-claude-style/session-search'
  const delegatedCalls = []
  const delegatedLists = []
  const delegatedReads = []
  const delegatedHost = fakeHost(mod, {
    fenced: true,
    home: path.join(scratchHome, 'search-delegated'),
    lists: delegatedLists,
    reads: delegatedReads,
    sessionSearch: {
      capabilities: () => ({ enabled: true, indexedFields: ['prompt', 'response'], maxLimit: 20 }),
      search: async (query, options) => {
        delegatedCalls.push({ query, hasSignal: options?.signal !== undefined })
        return {
          items: [{
            sessionId: 'session-host-hit',
            match: { field: 'prompt', seq: 7, time: 9000, snippet: '这是官方全文搜索命中', highlights: [{ start: 4, end: 8 }] },
          }],
        }
      },
    },
  })

  const refused = await request(delegatedHost, `${SEARCH}?q=${encodeURIComponent('全文搜索')}`, 'GET', '', crossSite)
  check('cross-site page: content search refused', refused.status === 401 || refused.status === 403, `HTTP ${refused.status}`)

  const emptyAnswer = await request(delegatedHost, SEARCH, 'GET', '', browser)
  const hitAnswer = await request(delegatedHost, `${SEARCH}?q=${encodeURIComponent('全文搜索')}`, 'GET', '', browser)
  const hitBody = JSON.parse(hitAnswer.body)
  check('enabled ctx.sessionSearch serves delegated hits with highlights and ignores empty queries',
    emptyAnswer.status === 200 && JSON.parse(emptyAnswer.body).sessions.length === 0
      && hitAnswer.status === 200 && delegatedLists.length === 0 && delegatedReads.length === 0
      && delegatedCalls.length === 1 && delegatedCalls[0].query.limit === 20 && delegatedCalls[0].hasSignal === true
      && hitBody.sessions[0]?.sessionId === 'session-host-hit' && hitBody.sessions[0]?.role === 'user'
      && hitBody.sessions[0]?.seq === 7 && hitBody.sessions[0]?.snippet.slice(...hitBody.sessions[0].match) === '全文搜索',
    JSON.stringify({ delegatedCalls, delegatedLists, delegatedReads, hitBody }))
  delegatedHost.dispose()

  const disabledHost = fakeHost(mod, {
    fenced: true,
    home: path.join(scratchHome, 'search-disabled'),
    sessionSearch: {
      capabilities: () => ({ enabled: false, indexedFields: ['prompt', 'response'] }),
      search: async () => { throw new Error('disabled sessionSearch must not be called') },
    },
  })
  const disabledAnswer = await request(disabledHost, `${SEARCH}?q=${encodeURIComponent('搜索框')}`, 'GET', '', browser)
  check('disabled ctx.sessionSearch degrades gracefully to empty hits without calling search',
    disabledAnswer.status === 200 && JSON.parse(disabledAnswer.body).sessions.length === 0,
    JSON.stringify(disabledAnswer))
  disabledHost.dispose()

  const absentHost = fakeHost(mod, {
    fenced: true,
    home: path.join(scratchHome, 'search-absent'),
  })
  const absentAnswer = await request(absentHost, `${SEARCH}?q=${encodeURIComponent('搜索框')}`, 'GET', '', browser)
  check('absent ctx.sessionSearch degrades gracefully to empty hits',
    absentAnswer.status === 200 && JSON.parse(absentAnswer.body).sessions.length === 0,
    JSON.stringify(absentAnswer))
  absentHost.dispose()
}
