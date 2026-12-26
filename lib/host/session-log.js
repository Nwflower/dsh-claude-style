// packages/contracts/src/package.ts
var PACKAGE_NAME = "dsh-claude-style";

// packages/engine/node/session-events.ts
function eventsOf(events) {
  return Array.isArray(events) ? events : null;
}
function unreadableLog(error) {
  const failure = error;
  return failure?.code === "SESSION_QUERY_CORRUPT_SESSION" || failure?.code === "SESSION_QUERY_SESSION_NOT_FOUND" ? failure : null;
}
function reportUnreadable(ctx, packageName, error, sessionId, label) {
  ctx.logger?.warn?.(`${packageName}: session ${sessionId} left out of ${label}: ${unreadableLog(error)?.message}`);
}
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
async function readEvents(ctx, packageName, sessionId, label) {
  try {
    return await withSessionObservation(ctx, sessionId, "none", (observation) => eventsOf(observation.events)) ?? null;
  } catch (error) {
    if (unreadableLog(error) === null) throw error;
    reportUnreadable(ctx, packageName, error, sessionId, label);
    return null;
  }
}

// packages/host/src/session-log.ts
var CLOSED_SESSION_TTL_MS = 5 * 6e4;
var reads = /* @__PURE__ */ new WeakMap();
function readSessionLog(ctx, id, seq, label) {
  if (seq === null) return readEvents(ctx, PACKAGE_NAME, id, label);
  let pending = reads.get(ctx);
  if (!pending) {
    pending = /* @__PURE__ */ new Map();
    reads.set(ctx, pending);
  }
  const held = pending.get(id);
  if (held?.seq === seq) return held.work;
  const work = readEvents(ctx, PACKAGE_NAME, id, label).finally(() => {
    if (pending.get(id)?.work === work) pending.delete(id);
  });
  pending.set(id, { seq, work });
  return work;
}
function remember(map, id, value, limit = Infinity) {
  map.delete(id);
  map.set(id, value);
  if (map.size > limit) map.delete(map.keys().next().value);
  return value;
}
export {
  CLOSED_SESSION_TTL_MS,
  readSessionLog,
  remember
};
