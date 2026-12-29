// packages/engine/node/session-events.ts
function releaseObservation(observation) {
  if (typeof observation.dispose === "function") {
    observation.dispose();
    return;
  }
  const symbol = observation[Symbol.dispose];
  if (typeof symbol === "function") symbol.call(observation);
}
function withSessionObservation(ctx, sessionId, projectionMode, read) {
  const query = ctx.get("sessionQuery");
  if (typeof query?.observeSession !== "function") return void 0;
  return Promise.resolve(query.observeSession(sessionId, { projectionMode })).then((observation) => {
    try {
      return read(observation);
    } finally {
      releaseObservation(observation);
    }
  });
}
function sessionEventWatch(ctx, observe) {
  let off;
  let active = false;
  return {
    ensure() {
      if (active || typeof ctx.on !== "function") return;
      const stop = ctx.on("session/event", (session, event) => {
        if (active && typeof session?.id === "string" && session.id !== "") observe(session.id, event);
      });
      if (typeof stop === "function") off = stop;
      active = true;
    },
    get active() {
      return active;
    },
    get detachable() {
      return off !== void 0;
    },
    dispose() {
      active = false;
      const stop = off;
      off = void 0;
      stop?.();
    }
  };
}
function sequenceOf(value) {
  const seq = value?.seq;
  return typeof seq === "number" && Number.isFinite(seq) ? seq : null;
}

// packages/host/src/session-panel.ts
import { CLOSED_SESSION_TTL_MS, remember } from "./session-log.js";
import { liveSessionOf } from "./host-services.js";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { createPanelContext, foldPanelContext, panelContextOf } from "./session-panel-context.js";
import { panelCompactionOf } from "./session-compact.js";
import { createPanelRound, foldPanelRound } from "./session-panel-round.js";
import { directoryReadingOf } from "./session-directory.js";
var KEPT_SESSIONS = 32;
var ANSWER_TTL_MS = 1200;
function createSessionPanel(ctx) {
  const entries = /* @__PURE__ */ new Map();
  const watch = sessionEventWatch(ctx, (id) => {
    const entry = entries.get(id);
    if (entry !== void 0) {
      entry.at = 0;
      entry.revision += 1;
    }
  });
  function arrivals(events, cursor) {
    let index = events.length;
    while (index > 0 && (events[index - 1].seq ?? -1) > cursor) index -= 1;
    return index === events.length ? [] : events.slice(index);
  }
  async function build(sessionId, entry, revision) {
    const result = withSessionObservation(ctx, sessionId, "all", (observation) => {
      const projections = observation.projections?.values ?? {};
      const working = directoryReadingOf(observation.projections?.values, observation.header?.cwd);
      const resolvedDirectory = resolve(working.directory ?? homedir());
      const outputBase = working.host?.cwd ?? resolvedDirectory;
      const events = observation.events ?? [];
      const lastSeq = sequenceOf(events.at(-1)) ?? -1;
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
    });
    if (!result) throw new Error("the host carries no session query service");
    return result;
  }
  async function folded(sessionId, fresh) {
    const held = entries.get(sessionId);
    if (held !== void 0) {
      remember(entries, sessionId, held);
      while (held.loading !== null) {
        if (!fresh) return await held.loading;
        await held.loading.catch(() => void 0);
      }
      if (!fresh && held.at > 0) {
        const age = Date.now() - held.at;
        if (age < ANSWER_TTL_MS) return held;
        const liveSeq = sequenceOf(liveSessionOf(ctx, sessionId));
        if (liveSeq !== null && liveSeq === held.cursor + 1) return held;
        if (liveSeq === null && watch.detachable && age < CLOSED_SESSION_TTL_MS) return held;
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
    remember(entries, sessionId, entry, KEPT_SESSIONS);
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
  return {
    get,
    ensure: watch.ensure,
    evict(sessionId) {
      entries.delete(sessionId);
    },
    dispose() {
      watch.dispose();
      entries.clear();
    }
  };
}
export {
  createSessionPanel
};
