// packages/contracts/src/package.ts
var PACKAGE_NAME = "dsh-claude-style";

// packages/contracts/src/services.ts
function isNonPrimarySessionOrigin(origin) {
  return origin === "subagent" || origin === "side";
}

// packages/host/src/search.ts
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";

// packages/engine/node/fiber-lifecycle.ts
function fiberSignalOf(ctx) {
  const signal = ctx.fiber?.signal;
  if (signal === null || typeof signal !== "object") return void 0;
  if (typeof signal.aborted !== "boolean") return void 0;
  return signal;
}
function combineSignals(a, b) {
  if (a === void 0) return b;
  if (b === void 0) return a;
  return AbortSignal.any([a, b]);
}
function isInactiveEffectError(error) {
  if (error === null || typeof error !== "object") return false;
  return error.code === "INACTIVE_EFFECT";
}
async function tryRunFiberTask(ctx, work) {
  if (fiberSignalOf(ctx)?.aborted === true) return void 0;
  const task = ctx.fiber?.task;
  if (typeof task !== "function") return await work();
  try {
    return await task.call(ctx.fiber, work);
  } catch (error) {
    if (isInactiveEffectError(error)) return void 0;
    throw error;
  }
}

// packages/engine/node/session-events.ts
function sequenceOf(value) {
  const seq = value?.seq;
  return typeof seq === "number" && Number.isFinite(seq) ? seq : null;
}
function nextSequence(events) {
  if (!events.length) return 0;
  const last = sequenceOf(events.at(-1));
  return last === null ? null : last + 1;
}
function liveTail(session, from) {
  const next = sequenceOf(session);
  if (!session || next === null || from === null || next < from) return null;
  if (next === from) return { next, events: [] };
  if (typeof session.snapshotEvents !== "function") return null;
  return { next, events: session.snapshotEvents(from) };
}

// packages/host/src/search.ts
import { readSessionLog, remember } from "./session-log.js";
import { cachePath, readJsonDocument, writeJsonDocument } from "./paths.js";
var CORPUS_CACHE_CHARS = 8e6;
var SESSION_LIMIT = 40;
var SNIPPET_LEAD = 36;
var SNIPPET_CHARS = 140;
var QUERY_MAX = 200;
var CACHE_WRITE_INTERVAL_MS = 5e3;
var LIST_INTERVAL_MS = 2e3;
var CACHE_VERSION = 1;
var CACHE_FILES_KEPT = 32;
var LOWER_CACHE_CHARS = 4e6;
function compileQuery(query) {
  const pattern = query.trim().split(/\s+/u).map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("\\s+");
  return new RegExp(pattern, "iu");
}
function messageText(content) {
  const parts = [];
  for (const block of content) {
    if (block.type === "text" && typeof block.text === "string" && block.text.trim() !== "") parts.push(block.text);
  }
  return parts.join("\n");
}
function isHumanMessage(event) {
  return event.data?.source?.kind === "user";
}
function messagesOf(events) {
  const messages = [];
  for (const event of events) {
    let text = "";
    if (event.type === "user/message") {
      if (!isHumanMessage(event)) continue;
      text = messageText(event.data?.content ?? []);
    } else if (event.type === "assistant/message") {
      text = messageText(event.data?.message?.content ?? []);
    } else continue;
    if (typeof event.seq !== "number" || !Number.isFinite(event.seq) || typeof event.time !== "number" || !Number.isFinite(event.time)) continue;
    if (text !== "") messages.push({ seq: event.seq, time: event.time, role: event.type === "user/message" ? "user" : "assistant", text });
  }
  return messages;
}
function safeSliceStart(text, index) {
  if (index <= 0 || index >= text.length) return index;
  const code = text.charCodeAt(index);
  const prev = text.charCodeAt(index - 1);
  return code >= 56320 && code <= 57343 && prev >= 55296 && prev <= 56319 ? index - 1 : index;
}
function safeSliceEnd(text, index) {
  if (index <= 0 || index >= text.length) return index;
  const prev = text.charCodeAt(index - 1);
  const code = text.charCodeAt(index);
  return prev >= 55296 && prev <= 56319 && code >= 56320 && code <= 57343 ? index + 1 : index;
}
function snippetOf(text, index, length) {
  const start = safeSliceStart(text, Math.max(0, index - SNIPPET_LEAD));
  const end = safeSliceEnd(text, Math.min(text.length, Math.max(start + SNIPPET_CHARS, index + length)));
  const flat = (value) => value.replace(/\s+/gu, " ");
  const head = `${start > 0 ? "\u2026" : ""}${flat(text.slice(start, index)).trimStart()}`;
  const match = flat(text.slice(index, index + length));
  const tail = `${flat(text.slice(index + length, end)).trimEnd()}${end < text.length ? "\u2026" : ""}`;
  const span = [head.length, head.length + match.length];
  const snippet = Buffer.from(head + match + tail, "utf16le").toString("utf16le");
  return { snippet, match: span };
}
function isStoredMessage(value) {
  if (value === null || typeof value !== "object") return false;
  const message = value;
  return Number.isFinite(message.seq) && Number.isFinite(message.time) && (message.role === "user" || message.role === "assistant") && typeof message.text === "string";
}
function pruneCacheFiles(ctx) {
  const directory = cachePath(ctx, "search");
  let names;
  try {
    names = readdirSync(directory);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const rows = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const path = join(directory, name);
    try {
      rows.push({ path, writtenAt: statSync(path).mtimeMs });
    } catch (error) {
      if (error.code !== "ENOENT") {
        ctx.logger?.warn?.(`${PACKAGE_NAME}: session search cache entry not read: ${error.message}`);
      }
    }
  }
  if (rows.length <= CACHE_FILES_KEPT) return;
  rows.sort((a, b) => b.writtenAt - a.writtenAt);
  for (const row of rows.slice(CACHE_FILES_KEPT)) {
    try {
      unlinkSync(row.path);
    } catch (error) {
      ctx.logger?.warn?.(`${PACKAGE_NAME}: session search cache entry not removed: ${error.message}`);
    }
  }
}
function createSessionSearch(ctx) {
  try {
    pruneCacheFiles(ctx);
  } catch (error) {
    ctx.logger?.warn?.(`${PACKAGE_NAME}: search cache prune skipped (${error instanceof Error ? error.message : String(error)})`);
  }
  const cache = /* @__PURE__ */ new Map();
  const sizes = /* @__PURE__ */ new Map();
  let corpusChars = 0;
  let catalog = /* @__PURE__ */ new Map();
  const lower = /* @__PURE__ */ new Map();
  let lowerChars = 0;
  const writtenAt = /* @__PURE__ */ new Map();
  const writtenState = /* @__PURE__ */ new Map();
  let serial = Promise.resolve();
  let warming = null;
  let stored = null;
  let listedAt = 0;
  let disposed = false;
  function cacheFile(sessionId) {
    return cachePath(ctx, "search", `${createHash("sha256").update(sessionId).digest("hex")}.json`);
  }
  function readCached(sessionId) {
    const parsed = readJsonDocument(ctx, cacheFile(sessionId), "session search cache");
    if (parsed === null || typeof parsed !== "object") return null;
    const document = parsed;
    if (document.version !== CACHE_VERSION) return null;
    if (typeof document.revision !== "string" || !Number.isFinite(document.lastSeq)) return null;
    if (!Array.isArray(document.messages)) return null;
    const messages = [];
    for (const value of document.messages) {
      if (!isStoredMessage(value)) return null;
      messages.push({ seq: Number(value.seq), time: Number(value.time), role: value.role, text: value.text });
    }
    writtenState.set(sessionId, document.revision + ":" + document.lastSeq);
    return { revision: document.revision, lastSeq: Number(document.lastSeq), messages };
  }
  function adopt(sessionId, entry, force) {
    if (disposed) return;
    hold(sessionId, entry);
    const now = Date.now();
    if (!force && now - (writtenAt.get(sessionId) ?? 0) < CACHE_WRITE_INTERVAL_MS) return;
    const state = entry.revision + ":" + entry.lastSeq;
    if (writtenState.get(sessionId) === state) return;
    writtenAt.set(sessionId, now);
    const saved = writeJsonDocument(ctx, cacheFile(sessionId), "session search cache", {
      version: CACHE_VERSION,
      revision: entry.revision,
      lastSeq: entry.lastSeq,
      messages: entry.messages
    });
    if (saved) writtenState.set(sessionId, state);
  }
  function forgetLower(sessionId) {
    const held = lower.get(sessionId);
    if (held === void 0) return;
    for (const text of held) lowerChars -= text.length;
    lower.delete(sessionId);
  }
  function releaseCorpus(sessionId) {
    corpusChars -= sizes.get(sessionId) ?? 0;
    sizes.delete(sessionId);
    cache.delete(sessionId);
    forgetLower(sessionId);
  }
  function hold(sessionId, entry) {
    let size = 0;
    for (const message of entry.messages) size += message.text.length;
    releaseCorpus(sessionId);
    if (size > CORPUS_CACHE_CHARS) return;
    while (corpusChars + size > CORPUS_CACHE_CHARS && cache.size > 0) {
      releaseCorpus(cache.keys().next().value);
    }
    cache.set(sessionId, entry);
    sizes.set(sessionId, size);
    corpusChars += size;
  }
  function loweredFor(sessionId, entry) {
    const held = lower.get(sessionId);
    if (held !== void 0) return remember(lower, sessionId, held);
    if (!cache.has(sessionId) || (sizes.get(sessionId) ?? 0) > LOWER_CACHE_CHARS) return null;
    const texts = entry.messages.map((message) => message.text.toLowerCase());
    let size = 0;
    for (const text of texts) size += text.length;
    if (size > LOWER_CACHE_CHARS) return null;
    while (lowerChars + size > LOWER_CACHE_CHARS && lower.size > 0) {
      const oldest = lower.keys().next().value;
      if (oldest === void 0) break;
      forgetLower(oldest);
    }
    lower.set(sessionId, texts);
    lowerChars += size;
    return texts;
  }
  function forget(sessionId) {
    if (disposed) return;
    releaseCorpus(sessionId);
    writtenAt.delete(sessionId);
    writtenState.delete(sessionId);
    try {
      unlinkSync(cacheFile(sessionId));
    } catch (error) {
      if (error?.code !== "ENOENT") {
        ctx.logger?.warn?.(`${PACKAGE_NAME}: session search cache not removed (${error instanceof Error ? error.message : String(error)})`);
      }
    }
  }
  async function rebuild(sessionId, { revision, live }) {
    const events = await readSessionLog(ctx, sessionId, sequenceOf(live), "content search");
    if (disposed) return null;
    if (events === null) return null;
    const lastSeq = nextSequence(events) ?? 0;
    const entry = { revision, lastSeq, messages: messagesOf(events) };
    adopt(sessionId, entry, false);
    return entry;
  }
  async function corpusFor(id, want) {
    if (disposed) return null;
    const entry = cache.get(id) ?? readCached(id);
    if (entry === null || want.live === null && entry.revision !== want.revision) {
      return await rebuild(id, want) ?? entry;
    }
    const tail = liveTail(want.live, entry.lastSeq);
    if (want.live && !tail) return await rebuild(id, want) ?? entry;
    if (tail && tail.next > entry.lastSeq) {
      entry.messages = entry.messages.concat(messagesOf(tail.events));
      entry.lastSeq = tail.next;
      adopt(id, entry, false);
    } else if (!cache.has(id)) hold(id, entry);
    else remember(cache, id, entry);
    return entry;
  }
  async function refresh(store) {
    if (disposed) return;
    const persistence = ctx.get("sessionPersistence");
    const sessions = ctx.get("sessions");
    if (!persistence || !sessions) throw new Error("the host exposes no session persistence or session service");
    if (store && (stored === null || Date.now() - listedAt >= LIST_INTERVAL_MS)) {
      const listing = /* @__PURE__ */ new Map();
      const snapshots = await persistence.list();
      if (disposed) return;
      for (const snapshot of snapshots) {
        if (isNonPrimarySessionOrigin(snapshot.header.origin)) continue;
        listing.set(snapshot.header.id, String(snapshot.revision));
      }
      stored = listing;
      listedAt = Date.now();
    }
    if (stored === null) return;
    const live = /* @__PURE__ */ new Map();
    for (const session of sessions.list()) {
      if (!isNonPrimarySessionOrigin(session.header?.origin)) live.set(session.id, session);
    }
    const wanted = /* @__PURE__ */ new Map();
    for (const [id, revision] of stored) {
      const held = live.get(id) ?? null;
      wanted.set(id, { revision: held === null ? revision : "", live: held });
    }
    for (const [id, session] of live) {
      if (!wanted.has(id)) wanted.set(id, { revision: "", live: session });
    }
    for (const id of catalog.keys()) {
      if (!wanted.has(id)) forget(id);
    }
    catalog = wanted;
  }
  function enqueue(run) {
    const result = serial.then(run);
    serial = result.then(() => {
    }, () => {
    });
    return result;
  }
  function hostSessionSearchOf(ctx2) {
    const candidate = ctx2.get("sessionSearch");
    if (candidate === null || candidate === void 0) return null;
    if (typeof candidate.capabilities !== "function" || typeof candidate.search !== "function") return null;
    const caps = candidate.capabilities();
    if (caps?.enabled !== true) return null;
    if (Array.isArray(caps.indexedFields) && !caps.indexedFields.includes("prompt") && !caps.indexedFields.includes("response")) return null;
    const maxLimit = typeof caps.maxLimit === "number" && Number.isFinite(caps.maxLimit) && caps.maxLimit > 0 ? Math.floor(caps.maxLimit) : SESSION_LIMIT;
    return { service: candidate, maxLimit };
  }
  function firstHighlightSpan(highlights, snippetLength) {
    for (const span of highlights) {
      if (!Number.isInteger(span.start) || !Number.isInteger(span.end)) continue;
      if (span.start < 0 || span.end < span.start || span.end > snippetLength) continue;
      return [span.start, span.end];
    }
    return [0, 0];
  }
  async function searchWithHostService(service, maxLimit, text, signal, isStopped) {
    const query = text.trim();
    const answer = await service.search(
      { query, fields: ["prompt", "response"], origins: [null], limit: Math.min(SESSION_LIMIT, maxLimit) },
      signal === void 0 ? void 0 : { signal }
    );
    if (isStopped()) return { sessions: [], scanned: 0 };
    const items = Array.isArray(answer?.items) ? answer.items : [];
    const hits = items.map((item) => ({
      sessionId: item.sessionId,
      seq: typeof item.match.seq === "number" ? item.match.seq : 0,
      time: item.match.time,
      role: item.match.field === "prompt" ? "user" : "assistant",
      snippet: item.match.snippet,
      match: firstHighlightSpan(item.match.highlights, item.match.snippet.length)
    }));
    hits.sort((a, b) => (Number.isFinite(b.time) ? b.time : -Infinity) - (Number.isFinite(a.time) ? a.time : -Infinity));
    return { sessions: hits.slice(0, SESSION_LIMIT), scanned: items.length };
  }
  async function search(text, signal) {
    const combined = combineSignals(signal, fiberSignalOf(ctx));
    const hostSearch = hostSessionSearchOf(ctx);
    if (hostSearch !== null) {
      return await searchWithHostService(hostSearch.service, hostSearch.maxLimit, text, combined, () => disposed || combined?.aborted === true);
    }
    await refresh(stored === null);
    const query = text.trim();
    const parts = query.split(/\s+/u);
    const single = parts.length === 1 ? parts[0].toLowerCase() : "";
    let singlePattern = null;
    const pattern = single === "" ? compileQuery(query) : null;
    const hits = [];
    let scanned = 0;
    for (const [sessionId, want] of catalog) {
      if (disposed || combined?.aborted === true) break;
      const entry = await corpusFor(sessionId, want);
      if (entry === null || disposed) continue;
      scanned += 1;
      const lowered = single === "" ? [] : loweredFor(sessionId, entry);
      for (let i = entry.messages.length - 1; i >= 0; i--) {
        const message = entry.messages[i];
        let index = -1;
        let length = single.length;
        if (single === "") {
          const found = pattern.exec(message.text);
          if (found === null) continue;
          index = found.index;
          length = found[0].length;
        } else {
          const low = lowered?.[i] ?? message.text.toLowerCase();
          const lowIndex = low.indexOf(single);
          if (lowIndex >= 0 && low.length === message.text.length) {
            index = lowIndex;
          } else if (lowIndex >= 0 || low.length !== message.text.length) {
            singlePattern ??= compileQuery(query);
            const found = singlePattern.exec(message.text);
            if (found === null) continue;
            index = found.index;
            length = found[0].length;
          } else {
            continue;
          }
        }
        hits.push({ sessionId, seq: message.seq, time: message.time, role: message.role, ...snippetOf(message.text, index, length) });
        break;
      }
    }
    hits.sort((a, b) => (Number.isFinite(b.time) ? b.time : -Infinity) - (Number.isFinite(a.time) ? a.time : -Infinity));
    const stopped = disposed || combined?.aborted === true;
    return { sessions: stopped ? [] : hits.slice(0, SESSION_LIMIT), scanned: stopped ? 0 : scanned };
  }
  function dispose() {
    disposed = true;
    cache.clear();
    sizes.clear();
    corpusChars = 0;
    catalog.clear();
    lower.clear();
    lowerChars = 0;
    writtenAt.clear();
    writtenState.clear();
    stored = null;
    warming = null;
  }
  function warm() {
    if (hostSessionSearchOf(ctx) !== null) return Promise.resolve();
    if (warming !== null) return warming;
    const done = enqueue(async () => {
      await tryRunFiberTask(ctx, async () => {
        await refresh(true);
        const signal = fiberSignalOf(ctx);
        for (const [id, want] of catalog) {
          if (disposed || signal?.aborted === true) break;
          await corpusFor(id, want);
        }
      });
    }).finally(() => {
      if (warming === done) warming = null;
    });
    warming = done;
    return done;
  }
  return {
    search: (text, signal) => enqueue(() => search(text, signal)),
    warm,
    dispose,
    evict: (sessionId) => {
      forget(sessionId);
    },
    /** Resident UTF-16 units only; directory metadata and transient log reads are separate. */
    memory: () => ({ corpusChars, lowerChars, sessions: cache.size, catalog: catalog.size })
  };
}
export {
  CORPUS_CACHE_CHARS,
  LOWER_CACHE_CHARS,
  QUERY_MAX,
  createSessionSearch
};
