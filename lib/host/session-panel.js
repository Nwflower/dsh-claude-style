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
import { compactionThresholdOf } from "./session-compact.js";
import { createPanelRound, foldPanelRound } from "./session-panel-round.js";
var KEPT_SESSIONS = 32;
var ANSWER_TTL_MS = 1200;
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
    entries.set(sessionId, entry);
    if (entries.size <= KEPT_SESSIONS) return;
    const oldest = [...entries.entries()].filter(([id]) => id !== sessionId).sort((left, right) => left[1].touchedAt - right[1].touchedAt)[0];
    if (oldest === void 0) return;
    entries.delete(oldest[0]);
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
  async function build(sessionId, entry) {
    const observation = await observe(sessionId);
    try {
      const projections = observation.projections?.values ?? {};
      const recorded = text(observation.header?.cwd) ?? text(projections.workingDirectory);
      const resolvedDirectory = resolve(recorded ?? homedir());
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
        foldPanelRound(entry.round, incoming, resolvedDirectory);
        const last = incoming[incoming.length - 1];
        if (last !== void 0) entry.cursor = last.seq ?? entry.cursor;
      }
      const agents = ctx.get("agents");
      const thresholdTokens = compactionThresholdOf(ctx, agents, sessionId, entry.context, projections.contextPressure?.contextWindow);
      const value = {
        directory: resolvedDirectory,
        context: panelContextOf(projections, entry.context, thresholdTokens),
        // Newest first: the row a reader just caused stands at the top of the list.
        outputs: [...entry.round.outputs].reverse()
      };
      entry.value = value;
      entry.at = Date.now();
      entry.touchedAt = Date.now();
      return value;
    } finally {
      releaseObservation(observation);
    }
  }
  async function get(sessionId, fresh = false) {
    const held = entries.get(sessionId);
    if (held !== void 0) {
      held.touchedAt = Date.now();
      if (held.loading !== null) {
        if (!fresh) return await held.loading;
        await held.loading.catch(() => void 0);
      }
      if (!fresh && held.at > 0) {
        if (Date.now() - held.at < ANSWER_TTL_MS) return held.value;
        const liveSeq = liveSeqOf(sessionId);
        if (liveSeq !== null && liveSeq === held.cursor + 1) return held.value;
      }
    }
    const entry = held ?? {
      value: { directory: null, context: null, outputs: [] },
      at: 0,
      cursor: -1,
      context: createPanelContext(),
      round: createPanelRound(),
      loading: null,
      touchedAt: Date.now()
    };
    remember(sessionId, entry);
    const work = build(sessionId, entry);
    entry.loading = work;
    try {
      return await work;
    } finally {
      entry.loading = null;
    }
  }
  function ensure() {
    if (stopEvents !== null || typeof ctx.on !== "function") return;
    const off = ctx.on("session/event", (session) => {
      if (disposed) return;
      const id = text(session?.id);
      if (id === null) return;
      const entry = entries.get(id);
      if (entry !== void 0) entry.at = 0;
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
