/**
 * Message-content search for the browser half's search palette.
 *
 * Delegates directly to the host's native `ctx.sessionSearch` service (SQLite
 * FTS5). Hosts that do not mount or enable `sessionSearch` degrade gracefully
 * to an empty hit list without scanning session logs on disk.
 */

import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { combineSignals, fiberSignalOf } from '@dsh-claude-style/engine/node/fiber-lifecycle'
import type { HostSessionSearch, HostSessionSearchHighlight } from './host-services.js'

/** Sessions the answer lists, newest hit first. */
const SESSION_LIMIT = 40
/** Longest query accepted, in characters. */
export const QUERY_MAX = 200

function hostSessionSearchOf(ctx: DshContext): { service: HostSessionSearch, maxLimit: number } | null {
  const candidate = ctx.get('sessionSearch') as HostSessionSearch | null | undefined
  if (candidate === null || candidate === undefined) return null
  if (typeof candidate.capabilities !== 'function' || typeof candidate.search !== 'function') return null
  const caps = candidate.capabilities()
  if (caps?.enabled !== true) return null
  if (Array.isArray(caps.indexedFields) && !caps.indexedFields.includes('prompt') && !caps.indexedFields.includes('response')) return null
  const maxLimit = typeof caps.maxLimit === 'number' && Number.isFinite(caps.maxLimit) && caps.maxLimit > 0
    ? Math.floor(caps.maxLimit)
    : SESSION_LIMIT
  return { service: candidate, maxLimit }
}

function firstHighlightSpan(highlights: readonly HostSessionSearchHighlight[], snippetLength: number): [number, number] {
  for (const span of highlights) {
    if (!Number.isInteger(span.start) || !Number.isInteger(span.end)) continue
    if (span.start < 0 || span.end < span.start || span.end > snippetLength) continue
    return [span.start, span.end]
  }
  return [0, 0]
}

async function searchWithHostService(
  service: HostSessionSearch,
  maxLimit: number,
  text: string,
  signal: AbortSignal | undefined,
  isStopped: () => boolean,
) {
  const query = text.trim()
  const answer = await service.search(
    { query, fields: ['prompt', 'response'], origins: [null], limit: Math.min(SESSION_LIMIT, maxLimit) },
    signal === undefined ? undefined : { signal },
  )
  if (isStopped()) return { sessions: [], scanned: 0 }
  const items = Array.isArray(answer?.items) ? answer.items : []
  const hits = items.map(item => ({
    sessionId: item.sessionId,
    seq: typeof item.match.seq === 'number' ? item.match.seq : 0,
    time: item.match.time,
    role: item.match.field === 'prompt' ? 'user' : 'assistant',
    snippet: item.match.snippet,
    match: firstHighlightSpan(item.match.highlights, item.match.snippet.length),
  }))
  hits.sort((a, b) => (Number.isFinite(b.time) ? b.time : -Infinity) - (Number.isFinite(a.time) ? a.time : -Infinity))
  return { sessions: hits.slice(0, SESSION_LIMIT), scanned: items.length }
}

/**
 * The search the palette's route serves.
 *
 * @param ctx - host plugin context.
 * @returns `{ search(text, signal), dispose() }`.
 */
export function createSessionSearch(ctx: DshContext) {
  let disposed = false
  const lifetime = new AbortController()

  async function search(text: string, signal?: AbortSignal) {
    const query = text.trim()
    if (disposed || query === '') return { sessions: [], scanned: 0 }
    const hostSearch = hostSessionSearchOf(ctx)
    if (hostSearch === null) return { sessions: [], scanned: 0 }
    const combined = combineSignals(lifetime.signal, combineSignals(signal, fiberSignalOf(ctx)))
    return await searchWithHostService(
      hostSearch.service,
      hostSearch.maxLimit,
      query,
      combined,
      () => disposed || combined?.aborted === true,
    )
  }

  function dispose() {
    disposed = true
    lifetime.abort()
  }

  return { search, dispose }
}
