/**
 * Message-content search for the browser half's search palette.
 *
 * The corpus is the reader's own messages and the model's answers, matched the
 * way the host's own `text` filter does: literal, case-insensitive, whitespace
 * flexible — the host's content index matches whitespace-delimited tokens only,
 * so part of a Chinese sentence never matches there, and it is off in the
 * shipped web composition anyway.
 *
 * `user/message` also carries injected context, which names itself in
 * `data.source.kind`, so only `user` counts. Each session's corpus is cached
 * beside a change token, so a warm start re-reads only what moved, and nothing
 * is built unless the palette asks for a search or a prewarm.
 */

import { PACKAGE_NAME } from '@dsh-claude-style/contracts/package'
import { isNonPrimarySessionOrigin } from '@dsh-claude-style/contracts/services'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { combineSignals, fiberSignalOf, tryRunFiberTask } from '@dsh-claude-style/engine/node/fiber-lifecycle'
import { liveTail, nextSequence, sequenceOf } from '@dsh-claude-style/engine/node/session-events'
import { readSessionLog, remember } from './session-log.js'
import type { HostLiveSession, HostSessionPersistence, HostSessionSearch, HostSessionSearchHighlight, HostSessionsService } from './host-services.js'
import { cachePath, readJsonDocument, writeJsonDocument } from './paths.js'

/** UTF-16 code units held as original message text; oversized sessions are read for one pass only. */
export const CORPUS_CACHE_CHARS = 8_000_000
/** Sessions the answer lists, newest hit first. */
const SESSION_LIMIT = 40
/** Characters of context kept before the match in a snippet; the snippet runs to SNIPPET_CHARS. */
const SNIPPET_LEAD = 36
const SNIPPET_CHARS = 140
/** Longest query accepted, in characters. */
export const QUERY_MAX = 200
/** A session's cache file is rewritten at most this often while its log grows. */
const CACHE_WRITE_INTERVAL_MS = 5000
/**
 * How often the stored sessions may be listed. Listing opens every stored log's
 * header, so only the palette's own prewarm asks for it and a repeat within this
 * window reuses the listing already held.
 */
const LIST_INTERVAL_MS = 2000
/** The corpus cache document's version: a document from another build is discarded. */
const CACHE_VERSION = 1
/**
 * Cache files kept on disk. A session deleted from the host leaves its file
 * behind, so the directory is trimmed by modification time once per generation
 * and only the sessions read most recently keep one.
 */
const CACHE_FILES_KEPT = 32
/**
 * Characters of lowercased text kept across sessions. A search reads every
 * corpus, so keeping all of them lowercased would double the memory the
 * corpora themselves take; the sessions a search just read stay at the end of
 * the table and are the last to go.
 */
export const LOWER_CACHE_CHARS = 4_000_000

/**
 * The log events this module folds, and the shapes it keeps between reads. The
 * host service shapes it reads are declared once in host-services.ts.
 */
interface LogEvent {
  type: string
  seq: number
  time: number
  data?: {
    content?: ContentBlock[]
    message?: { content?: ContentBlock[] }
    /** Who sent a `user/message`: the reader (`user`), or the harness itself. */
    source?: { kind?: string }
  }
}

/** One block of a message's content; only text blocks carry searchable text. */
interface ContentBlock {
  type: string
  text?: string
}

/** The persistence service: one snapshot per stored session, with its revision. */
type PersistenceService = HostSessionPersistence<{ header: { id: string, origin?: string }, revision: string | number }>

/** One live session, as far as the tail read needs it: the shared shape plus the log events this fold reads. */
interface LiveSession extends HostLiveSession<LogEvent> {
  seq: number
  header?: { origin?: string }
  snapshotEvents(fromSeq?: number, toSeqExclusive?: number): readonly LogEvent[]
}

type SessionsService = HostSessionsService<LiveSession>

interface SearchMessage {
  seq: number
  time: number
  role: 'user' | 'assistant'
  text: string
}

/** One cached session: the token it was read at, how far its log was folded, and its messages. */
interface CachedSession {
  /** The stored log's revision the corpus was rebuilt from; '' for a live-only fold. */
  revision: string
  /** The last seq folded in: a live session reads on from here. */
  lastSeq: number
  messages: SearchMessage[]
}

interface SessionTarget {
  revision: string
  live: LiveSession | null
}

/**
 * The query service's own text rule (dsh-session-query `compileSessionTextFilter`):
 * whitespace-separated parts, each escaped, joined by `\s+`, Unicode and
 * case-insensitive.
 */
function compileQuery(query: string) {
  const pattern = query
    .trim()
    .split(/\s+/u)
    .map(part => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('\\s+')
  return new RegExp(pattern, 'iu')
}

/** The text blocks of one message's content, joined by newlines. */
function messageText(content: ContentBlock[]) {
  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * Whether one `user/message` carries the reader's own words: the harness records
 * the context it injects as user messages too, each naming itself in `source`.
 */
function isHumanMessage(event: LogEvent) {
  return event.data?.source?.kind === 'user'
}

/** The reader's messages and the model's answers in one run of events, as `{ seq, time, role, text }`. */
function messagesOf(events: readonly LogEvent[]) {
  const messages: SearchMessage[] = []
  for (const event of events) {
    let text = ''
    if (event.type === 'user/message') {
      if (!isHumanMessage(event)) continue
      text = messageText(event.data?.content ?? [])
    } else if (event.type === 'assistant/message') {
      text = messageText(event.data?.message?.content ?? [])
    } else continue
    if (typeof event.seq !== 'number' || !Number.isFinite(event.seq) || typeof event.time !== 'number' || !Number.isFinite(event.time)) continue
    if (text !== '') messages.push({ seq: event.seq, time: event.time, role: event.type === 'user/message' ? 'user' : 'assistant', text })
  }
  return messages
}

/** Avoid slicing in the middle of a UTF-16 surrogate pair. */
function safeSliceStart(text: string, index: number): number {
  if (index <= 0 || index >= text.length) return index
  const code = text.charCodeAt(index)
  const prev = text.charCodeAt(index - 1)
  return code >= 0xdc00 && code <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff ? index - 1 : index
}

function safeSliceEnd(text: string, index: number): number {
  if (index <= 0 || index >= text.length) return index
  const prev = text.charCodeAt(index - 1)
  const code = text.charCodeAt(index)
  return prev >= 0xd800 && prev <= 0xdbff && code >= 0xdc00 && code <= 0xdfff ? index + 1 : index
}

/** One line of context around the match: whitespace collapsed, ellipses where cut. */
function snippetOf(text: string, index: number, length: number) {
  const start = safeSliceStart(text, Math.max(0, index - SNIPPET_LEAD))
  const end = safeSliceEnd(text, Math.min(text.length, Math.max(start + SNIPPET_CHARS, index + length)))
  const flat = (value: string) => value.replace(/\s+/gu, ' ')
  const head = `${start > 0 ? '…' : ''}${flat(text.slice(start, index)).trimStart()}`
  const match = flat(text.slice(index, index + length))
  const tail = `${flat(text.slice(index + length, end)).trimEnd()}${end < text.length ? '…' : ''}`
  const span: [number, number] = [head.length, head.length + match.length]
  // A result outlives its session scan. Own the short UTF-16 string so a sliced
  // snippet cannot keep the complete log's backing string alive (D92).
  const snippet = Buffer.from(head + match + tail, 'utf16le').toString('utf16le')
  return { snippet, match: span }
}

function isStoredMessage(value: unknown): value is SearchMessage {
  if (value === null || typeof value !== 'object') return false
  const message = value as { seq?: unknown, time?: unknown, role?: unknown, text?: unknown }
  return Number.isFinite(message.seq) && Number.isFinite(message.time)
    && (message.role === 'user' || message.role === 'assistant')
    && typeof message.text === 'string'
}

/**
 * Trim the search cache directory to the files written most recently.
 *
 * A session the host no longer lists keeps a file nothing reads; the trim runs
 * once per plugin generation, before the first fold, so the directory cannot
 * grow with every session the user has ever opened.
 */
function pruneCacheFiles(ctx: DshContext): void {
  const directory = cachePath(ctx, 'search')
  let names: string[]
  try {
    names = readdirSync(directory)
  } catch (error) {
    // A directory that does not exist yet is the first run's answer, not a
    // fault; any other read failure must reach the caller (D12).
    if ((error as { code?: unknown }).code === 'ENOENT') return
    throw error
  }
  const rows: { path: string, writtenAt: number }[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const path = join(directory, name)
    try {
      rows.push({ path, writtenAt: statSync(path).mtimeMs })
    } catch (error) {
      // One entry removed between the listing and the stat is already gone;
      // a real stat failure on one file must not stop the sweep (D12).
      if ((error as { code?: unknown }).code !== 'ENOENT') {
        ctx.logger?.warn?.(`${PACKAGE_NAME}: session search cache entry not read: ${(error as { message?: string }).message}`)
      }
    }
  }
  if (rows.length <= CACHE_FILES_KEPT) return
  rows.sort((a, b) => b.writtenAt - a.writtenAt)
  for (const row of rows.slice(CACHE_FILES_KEPT)) {
    try {
      unlinkSync(row.path)
    } catch (error) {
      // One entry another process holds is isolated: the next generation
      // retries it, and the sweep still trims everything it can (D12).
      ctx.logger?.warn?.(`${PACKAGE_NAME}: session search cache entry not removed: ${(error as { message?: string }).message}`)
    }
  }
}

/**
 * The search the palette's route serves.
 *
 * @param ctx - host plugin context.
 * @returns `{ search(query), warm(), dispose() }`.
 */
export function createSessionSearch(ctx: DshContext) {
  // A session deleted since the last run leaves a cache file nothing reads;
  // trimming before the first fold keeps the directory in step with the store.
  // A cache-directory fault is reported and never aborts route registration (D12).
  try {
    pruneCacheFiles(ctx)
  } catch (error) {
    ctx.logger?.warn?.(`${PACKAGE_NAME}: search cache prune skipped (${error instanceof Error ? error.message : String(error)})`)
  }
  /** Session id → its corpus. */
  const cache = new Map<string, CachedSession>()
  const sizes = new Map<string, number>()
  let corpusChars = 0
  // Per plugin generation: the complete directory survives corpus eviction (D75).
  let catalog = new Map<string, SessionTarget>()
  /**
   * Lowercased message text per session, built by the first search that needs
   * it and dropped by the newest one when the table is full: keeping it for
   * every session doubled what the corpus itself holds.
   */
  const lower = new Map<string, string[]>()
  /** How many characters the lowercased table holds. */
  let lowerChars = 0
  const writtenAt = new Map<string, number>()
  /** The revision and last sequence each session's disk document already holds, written here or read back. */
  const writtenState = new Map<string, string>()
  /** One session read at a time across all requests bounds transient full-log ownership (D12). */
  let serial: Promise<void> = Promise.resolve()
  let warming: Promise<void> | null = null
  /** The stored sessions' id → revision, and when it was last listed. */
  let stored: Map<string, string> | null = null
  let listedAt = 0
  /** Set by dispose: a pass that outlives its routes must not write a cache file. */
  let disposed = false

  /**
   * The cache file for one session: its id hashed, because an id can carry `:`,
   * `/` or `..` and the entry has to stay one file inside this directory.
   */
  function cacheFile(sessionId: string) {
    return cachePath(ctx, 'search', `${createHash('sha256').update(sessionId).digest('hex')}.json`)
  }

  /** One session's corpus from its cache file, or null when there is none this build can read. */
  function readCached(sessionId: string): CachedSession | null {
    const parsed = readJsonDocument(ctx, cacheFile(sessionId), 'session search cache')
    if (parsed === null || typeof parsed !== 'object') return null
    const document = parsed as { version?: unknown, revision?: unknown, lastSeq?: unknown, messages?: unknown }
    if (document.version !== CACHE_VERSION) return null
    if (typeof document.revision !== 'string' || !Number.isFinite(document.lastSeq)) return null
    if (!Array.isArray(document.messages)) return null
    const messages: SearchMessage[] = []
    for (const value of document.messages) {
      if (!isStoredMessage(value)) return null
      messages.push({ seq: Number(value.seq), time: Number(value.time), role: value.role, text: value.text })
    }
    writtenState.set(sessionId, document.revision + ':' + document.lastSeq)
    return { revision: document.revision, lastSeq: Number(document.lastSeq), messages }
  }

  /** Hold one session's corpus in memory and, at the write interval, on disk. */
  function adopt(sessionId: string, entry: CachedSession, force: boolean) {
    // A corpus rebuilt after the routes left belongs to no page: it must not
    // write the cache file of a plugin that is no longer installed.
    if (disposed) return
    hold(sessionId, entry)
    const now = Date.now()
    if (!force && now - (writtenAt.get(sessionId) ?? 0) < CACHE_WRITE_INTERVAL_MS) return
    // The disk document is what lets the next instance reconstruct an evicted
    // corpus without reading the log again, so even a corpus past the memory
    // budget is written. Rewriting an unchanged document is the waste to skip:
    // the state already on disk (written here or read back) answers the same.
    const state = entry.revision + ':' + entry.lastSeq
    if (writtenState.get(sessionId) === state) return
    writtenAt.set(sessionId, now)
    const saved = writeJsonDocument(ctx, cacheFile(sessionId), 'session search cache', {
      version: CACHE_VERSION,
      revision: entry.revision,
      lastSeq: entry.lastSeq,
      messages: entry.messages,
    })
    if (saved) writtenState.set(sessionId, state)
  }

  /** Drop one session's lowercased copy, with its characters from the table's count. */
  function forgetLower(sessionId: string) {
    const held = lower.get(sessionId)
    if (held === undefined) return
    for (const text of held) lowerChars -= text.length
    lower.delete(sessionId)
  }

  /** Memory eviction leaves the derived disk document available to the next scan. */
  function releaseCorpus(sessionId: string) {
    corpusChars -= sizes.get(sessionId) ?? 0
    sizes.delete(sessionId)
    cache.delete(sessionId)
    forgetLower(sessionId)
  }

  /** Hold one session's corpus in memory; a corpus past the budget is read for one pass only. */
  function hold(sessionId: string, entry: CachedSession): void {
    let size = 0
    for (const message of entry.messages) size += message.text.length
    releaseCorpus(sessionId)
    if (size > CORPUS_CACHE_CHARS) return
    while (corpusChars + size > CORPUS_CACHE_CHARS && cache.size > 0) {
      releaseCorpus(cache.keys().next().value!)
    }
    cache.set(sessionId, entry)
    sizes.set(sessionId, size)
    corpusChars += size
  }

  /**
   * One session's lowercased text, built the first time a search reads it and
   * moved to the end of the table on every later read. A corpus larger than
   * this budget is matched one message at a time for this query alone.
   */
  function loweredFor(sessionId: string, entry: CachedSession) {
    const held = lower.get(sessionId)
    if (held !== undefined) return remember(lower, sessionId, held)
    // An oversized corpus is matched one message at a time without another full copy.
    if (!cache.has(sessionId) || (sizes.get(sessionId) ?? 0) > LOWER_CACHE_CHARS) return null
    const texts = entry.messages.map(message => message.text.toLowerCase())
    let size = 0
    for (const text of texts) size += text.length
    if (size > LOWER_CACHE_CHARS) return null
    while (lowerChars + size > LOWER_CACHE_CHARS && lower.size > 0) {
      const oldest = lower.keys().next().value
      if (oldest === undefined) break
      forgetLower(oldest)
    }
    lower.set(sessionId, texts)
    lowerChars += size
    return texts
  }

  /** Drop one session's corpus from memory and from disk. */
  function forget(sessionId: string) {
    if (disposed) return
    releaseCorpus(sessionId)
    writtenAt.delete(sessionId)
    writtenState.delete(sessionId)
    try {
      unlinkSync(cacheFile(sessionId))
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== 'ENOENT') {
        ctx.logger?.warn?.(`${PACKAGE_NAME}: session search cache not removed (${error instanceof Error ? error.message : String(error)})`)
      }
    }
  }

  /** Fold one session's complete log into a corpus. */
  async function rebuild(sessionId: string, { revision, live }: SessionTarget) {
    const events = await readSessionLog<LogEvent>(ctx, sessionId, sequenceOf(live), 'content search')
    if (disposed) return null
    // A null is a log the host would not hand back this pass: adopt nothing, so
    // the entry already held stands and the next pass retries, rather than an
    // empty corpus frozen at the current revision.
    if (events === null) return null
    // The next seq to read, off the log itself: a fold that stopped at the last
    // message would re-read the events after it on every live tail read.
    const lastSeq = nextSequence(events) ?? 0
    const entry = { revision, lastSeq, messages: messagesOf(events) }
    adopt(sessionId, entry, false)
    return entry
  }

  /** Materialize only the session being scanned, using the disk document after eviction. */
  async function corpusFor(id: string, want: SessionTarget): Promise<CachedSession | null> {
    if (disposed) return null
    const entry = cache.get(id) ?? readCached(id)
    if (entry === null || (want.live === null && entry.revision !== want.revision)) {
      return await rebuild(id, want) ?? entry
    }
    const tail = liveTail(want.live, entry.lastSeq)
    if (want.live && !tail) return await rebuild(id, want) ?? entry
    if (tail && tail.next > entry.lastSeq) {
      entry.messages = entry.messages.concat(messagesOf(tail.events))
      entry.lastSeq = tail.next
      adopt(id, entry, false)
    } else if (!cache.has(id)) hold(id, entry)
    else remember(cache, id, entry)
    return entry
  }

  /**
   * Bring the corpus level with the host. `store` is what the caller needs: a
   * search over stored sessions lists them, a tail-only pass leaves the listing
   * alone.
   */
  async function refresh(store: boolean) {
    if (disposed) return
    const persistence = ctx.get('sessionPersistence') as PersistenceService | null | undefined
    const sessions = ctx.get('sessions') as SessionsService | null | undefined
    if (!persistence || !sessions) throw new Error('the host exposes no session persistence or session service')
    if (store && (stored === null || Date.now() - listedAt >= LIST_INTERVAL_MS)) {
      const listing = new Map<string, string>()
      const snapshots = await persistence.list()
      if (disposed) return
      for (const snapshot of snapshots) {
        if (isNonPrimarySessionOrigin(snapshot.header.origin)) continue
        listing.set(snapshot.header.id, String(snapshot.revision))
      }
      stored = listing
      listedAt = Date.now()
    }
    if (stored === null) return
    const live = new Map<string, LiveSession>()
    for (const session of sessions.list()) {
      if (!isNonPrimarySessionOrigin(session.header?.origin)) live.set(session.id, session)
    }
    const wanted = new Map<string, SessionTarget>()
    for (const [id, revision] of stored) {
      const held = live.get(id) ?? null
      // A session the host holds open grows in memory ahead of its file: the
      // live log is what it contributes, so its stored revision is not read.
      wanted.set(id, { revision: held === null ? revision : '', live: held })
    }
    for (const [id, session] of live) {
      if (!wanted.has(id)) wanted.set(id, { revision: '', live: session })
    }
    for (const id of catalog.keys()) {
      if (!wanted.has(id)) forget(id)
    }
    catalog = wanted
  }

  function enqueue<T>(run: () => Promise<T>): Promise<T> {
    const result = serial.then(run)
    // A failed request is returned rejected; it must still release the next request (D12).
    serial = result.then(() => {}, () => {})
    return result
  }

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
   * Sessions whose messages hold the query, newest hit first, each with its
   * newest hit: `{ sessions: [{ sessionId, seq, time, role, snippet, match }], scanned }`.
   */
  async function search(text: string, signal?: AbortSignal) {
    const combined = combineSignals(signal, fiberSignalOf(ctx))
    const hostSearch = hostSessionSearchOf(ctx)
    if (hostSearch !== null) {
      return await searchWithHostService(hostSearch.service, hostSearch.maxLimit, text, combined, () => disposed || combined?.aborted === true)
    }
    // Nothing listed yet means no corpus at all: the first search reads the
    // store itself; later ones read the running sessions' new tails only.
    await refresh(stored === null)
    const query = text.trim()
    const parts = query.split(/\s+/u)
    const single = parts.length === 1 ? parts[0].toLowerCase() : ''
    let singlePattern: RegExp | null = null
    const pattern = single === '' ? compileQuery(query) : null
    const hits: { sessionId: string, seq: number, time: number, role: string, snippet: string, match: [number, number] }[] = []
    let scanned = 0
    for (const [sessionId, want] of catalog) {
      if (disposed || combined?.aborted === true) break
      const entry = await corpusFor(sessionId, want)
      if (entry === null || disposed) continue
      scanned += 1
      const lowered = single === '' ? [] : loweredFor(sessionId, entry)
      for (let i = entry.messages.length - 1; i >= 0; i--) {
        const message = entry.messages[i]
        let index = -1
        let length = single.length
        if (single === '') {
          const found = pattern!.exec(message.text)
          if (found === null) continue
          index = found.index
          length = found[0].length
        } else {
          const low = lowered?.[i] ?? message.text.toLowerCase()
          const lowIndex = low.indexOf(single)
          if (lowIndex >= 0 && low.length === message.text.length) {
            index = lowIndex
          } else if (lowIndex >= 0 || low.length !== message.text.length) {
            // Case folding such as U+0130 ('İ' → 'i\u0307') shifts UTF-16 indices; resolve against the original string.
            singlePattern ??= compileQuery(query)
            const found = singlePattern.exec(message.text)
            if (found === null) continue
            index = found.index
            length = found[0].length
          } else {
            continue
          }
        }
        hits.push({ sessionId, seq: message.seq, time: message.time, role: message.role, ...snippetOf(message.text, index, length) })
        break
      }
    }
    hits.sort((a, b) => (Number.isFinite(b.time) ? b.time : -Infinity) - (Number.isFinite(a.time) ? a.time : -Infinity))
    const stopped = disposed || combined?.aborted === true
    return { sessions: stopped ? [] : hits.slice(0, SESSION_LIMIT), scanned: stopped ? 0 : scanned }
  }

  /**
   * Drop the corpora with the routes that serve them: a reloaded plugin builds a
   * fresh one from the cache files.
   */
  function dispose() {
    disposed = true
    cache.clear()
    sizes.clear()
    corpusChars = 0
    catalog.clear()
    lower.clear()
    lowerChars = 0
    writtenAt.clear()
    writtenState.clear()
    stored = null
    warming = null
  }

  function warm() {
    if (hostSessionSearchOf(ctx) !== null) return Promise.resolve()
    if (warming !== null) return warming
    const done = enqueue(async () => {
      await tryRunFiberTask(ctx, async () => {
        await refresh(true)
        const signal = fiberSignalOf(ctx)
        for (const [id, want] of catalog) {
          if (disposed || signal?.aborted === true) break
          await corpusFor(id, want)
        }
      })
    }).finally(() => { if (warming === done) warming = null })
    warming = done
    return done
  }

  return {
    search: (text: string, signal?: AbortSignal) => enqueue(() => search(text, signal)), warm, dispose,
    evict: (sessionId: string) => { forget(sessionId) },
    /** Resident UTF-16 units only; directory metadata and transient log reads are separate. */
    memory: () => ({ corpusChars, lowerChars, sessions: cache.size, catalog: catalog.size }),
  }
}
