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

// packages/host/src/search.ts
var SESSION_LIMIT = 40;
var QUERY_MAX = 200;
function hostSessionSearchOf(ctx) {
  const candidate = ctx.get("sessionSearch");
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
function createSessionSearch(ctx) {
  let disposed = false;
  const lifetime = new AbortController();
  async function search(text, signal) {
    const query = text.trim();
    if (disposed || query === "") return { sessions: [], scanned: 0 };
    const hostSearch = hostSessionSearchOf(ctx);
    if (hostSearch === null) return { sessions: [], scanned: 0 };
    const combined = combineSignals(lifetime.signal, combineSignals(signal, fiberSignalOf(ctx)));
    return await searchWithHostService(
      hostSearch.service,
      hostSearch.maxLimit,
      query,
      combined,
      () => disposed || combined?.aborted === true
    );
  }
  function dispose() {
    disposed = true;
    lifetime.abort();
  }
  return { search, dispose };
}
export {
  QUERY_MAX,
  createSessionSearch
};
