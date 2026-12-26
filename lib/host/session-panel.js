// packages/engine/node/session-events.ts
function releaseObservation(observation) {
  if (typeof observation.dispose === "function") {
    observation.dispose();
    return;
  }
  const symbol = observation[Symbol.dispose];
  if (typeof symbol === "function") symbol.call(observation);
}

// packages/host/src/session-panel.ts
import { homedir } from "node:os";
import { resolve } from "node:path";
import { createPanelContext, foldPanelContext, panelContextOf } from "./session-panel-context.js";
import { panelCompactionOf } from "./session-compact.js";
import { createPanelRound, foldPanelRound } from "./session-panel-round.js";
import { directoryReadingOf } from "./session-directory.js";
var KEPT_SESSIONS = 32;
var ANSWER_TTL_MS = 1200;
var CLOSED_ANSWER_TTL_MS = 5 * 6e4;
function text(value) {
  return typeof value === "string" && value !== "" ? value : null;
}
function createSessionPanel(ctx) {
  const entries = /* @__PURE__ */ new Map();
  let stopEvents = null;
  let disposed = false;
  function query() {
    const reader = ctx.get("sessionQuery");
    return reader ?? null;
  }
  function remember(sessionId, entry) {
    entries.delete(sessionId);
    entries.set(sessionId, entry);
    while (entries.size > KEPT_SESSIONS) {
      const oldest = entries.keys().next().value;
      if (oldest === void 0 || oldest === sessionId) break;
      entries.delete(oldest);
    }
  }
  function observe(sessionId) {
    const reader = query();
    if (reader === null || typeof reader.observeSession !== "function") {
      return Promise.reject(new Error("the host carries no session query service"));
    }
    return reader.observeSession(sessionId, { projectionMode: "all" });
  }
  function arrivals(events, cursor) {
    let index = events.length;
    while (index > 0 && (events[index - 1].seq ?? -1) > cursor) index -= 1;
    return index === events.length ? [] : events.slice(index);
  }
  function liveSeqOf(sessionId) {
    const sessions = ctx.get("sessions");
    const seq = sessions?.get?.(sessionId)?.seq;
    return typeof seq === "number" && Number.isFinite(seq) ? seq : null;
  }
  async function build(sessionId, entry, revision) {
    const observation = await observe(sessionId);
    try {
      const projections = observation.projections?.values ?? {};
      const working = directoryReadingOf(observation.projections?.values, observation.header?.cwd);
      const resolvedDirectory = resolve(working.directory ?? homedir());
      const outputBase = working.host?.cwd ?? resolvedDirectory;
      const events = observation.events ?? [];
      const lastSeq = events.length > 0 ? events[events.length - 1].seq ?? -1 : -1;
      if (entry.cursor >= 0 && (events.length === 0 || lastSeq < entry.cursor)) {
        entry.context = createPanelContext();
        entry.round = createPanelRound();
        entry.cursor = -1;
      }
      if (entry.cursor === -1 || events.length > 0) {
        const incoming = arrivals(events, entry.cursor);
        foldPanelContext(entry.context, incoming);
        foldPanelRound(entry.round, incoming, outputBase);
        const last = incoming[incoming.length - 1];
        if (last !== void 0) entry.cursor = last.seq ?? entry.cursor;
      }
      entry.value = {
        directory: resolvedDirectory,
        host: working.host,
        context: panelContextOf(projections, entry.context),
        // Newest first: the row a reader just caused stands at the top of the list.
        outputs: [...entry.round.outputs].reverse()
      };
      if (entry.revision === revision) entry.at = Date.now();
      return entry;
    } finally {
      releaseObservation(observation);
    }
  }
  async function folded(sessionId, fresh) {
    const held = entries.get(sessionId);
    if (held !== void 0) {
      remember(sessionId, held);
      while (held.loading !== null) {
        if (!fresh) return await held.loading;
        await held.loading.catch(() => void 0);
      }
      if (!fresh && held.at > 0) {
        const age = Date.now() - held.at;
        if (age < ANSWER_TTL_MS) return held;
        const liveSeq = liveSeqOf(sessionId);
        if (liveSeq !== null && liveSeq === held.cursor + 1) return held;
        if (liveSeq === null && stopEvents !== null && age < CLOSED_ANSWER_TTL_MS) return held;
      }
    }
    const entry = held ?? {
      value: { directory: null, host: null, context: null, outputs: [] },
      at: 0,
      cursor: -1,
      context: createPanelContext(),
      round: createPanelRound(),
      loading: null,
      revision: 0
    };
    remember(sessionId, entry);
    const work = build(sessionId, entry, entry.revision);
    entry.loading = work;
    try {
      return await work;
    } finally {
      if (entry.loading === work) entry.loading = null;
    }
  }
  async function get(sessionId, fresh = false) {
    const { value, context } = await folded(sessionId, fresh);
    if (value.context === null) return value;
    const compaction = panelCompactionOf(ctx, sessionId, context, value.context.window);
    return compaction === void 0 ? value : { ...value, context: { ...value.context, compaction } };
  }
  function ensure() {
    if (stopEvents !== null || typeof ctx.on !== "function") return;
    const off = ctx.on("session/event", (session) => {
      if (disposed) return;
      const id = text(session?.id);
      if (id === null) return;
      const entry = entries.get(id);
      if (entry !== void 0) {
        entry.at = 0;
        entry.revision += 1;
      }
    });
    stopEvents = typeof off === "function" ? off : null;
  }
  return {
    get,
    ensure,
    dispose() {
      disposed = true;
      if (stopEvents !== null) stopEvents();
      stopEvents = null;
      entries.clear();
    }
  };
}
export {
  createSessionPanel
};
