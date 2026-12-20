// packages/engine/node/harness-home.ts
import { homedir } from "node:os";
import { join } from "node:path";
function harnessPath(ctx, ...segments) {
  const resolvePath = ctx.get("dshHomePath");
  if (typeof resolvePath === "function") return resolvePath(...segments);
  return join(process.env.DSH_HOME ?? join(homedir(), ".dsh"), ...segments);
}

// packages/host/src/session-disposal.ts
import { resolve } from "node:path";
var CORDIS_ORIGINAL = /* @__PURE__ */ Symbol.for("cordis.original");
var LIFECYCLE_METHODS = ["create", "resume", "createFromData"];
var captures = /* @__PURE__ */ new WeakMap();
var nextTicket = 0;
function unwrapRegistry(registry) {
  let current = registry;
  for (let hop = 0; hop < 8; hop += 1) {
    const next = current[CORDIS_ORIGINAL];
    if (next === void 0 || next === current) break;
    current = next;
  }
  return current;
}
function agentIsIdle(agent) {
  return agent.status === "idle";
}
function isAgentHandle(value) {
  if (value === null || typeof value !== "object") return false;
  const candidate = value;
  if (typeof candidate.dispose !== "function" || candidate.agent === null || typeof candidate.agent !== "object") return false;
  return typeof candidate.agent.id === "string";
}
function restoreCapturedMethod(source, name, method) {
  try {
    const current = Object.getOwnPropertyDescriptor(source, name);
    if (current?.value !== method.wrapper) return void 0;
    if (method.descriptor === void 0) {
      if (!Reflect.deleteProperty(source, name)) return new Error(`could not delete captured method ${name}`);
    } else {
      Object.defineProperty(source, name, method.descriptor);
    }
    return void 0;
  } catch (error) {
    return error;
  }
}
function restoreCapturedMethods(source, methods) {
  const failures = [];
  for (const [name, method] of methods) {
    const failure = restoreCapturedMethod(source, name, method);
    if (failure !== void 0) failures.push(failure);
  }
  return failures;
}
function captureAgentHandles(registry, listener, reportListenerError = (error) => console.error("[dsh-claude-style] agent handle listener failed", error)) {
  if (registry === null || registry === void 0) return () => {
  };
  const source = unwrapRegistry(registry);
  let capture = captures.get(source);
  if (capture?.broken === true) throw new Error("capture installation is unavailable after a partial uninstall");
  if (capture === void 0) {
    const created = { methods: /* @__PURE__ */ new Map(), listeners: /* @__PURE__ */ new Map() };
    const candidates = [];
    for (const name of LIFECYCLE_METHODS) {
      const descriptor = Object.getOwnPropertyDescriptor(source, name);
      if (descriptor !== void 0 && !("value" in descriptor)) continue;
      const original = descriptor === void 0 ? Reflect.get(source, name) : descriptor.value;
      if (typeof original === "function") candidates.push({ name, descriptor, original });
    }
    if (candidates.length === 0) return () => {
    };
    for (const { name, descriptor } of candidates) {
      if (descriptor === void 0) {
        if (!Object.isExtensible(source)) throw new TypeError(`cannot capture ${name}: the registry is not extensible`);
      } else if (descriptor.configurable !== true && descriptor.writable !== true) {
        throw new TypeError(`cannot capture ${name}: its property is neither configurable nor writable`);
      }
    }
    try {
      for (const { name, descriptor, original } of candidates) {
        const wrapper = function(...args) {
          const ticket = ++nextTicket;
          const answer = Reflect.apply(original, this, args);
          void Promise.resolve(answer).then((value) => {
            if (!isAgentHandle(value)) return;
            for (const recipient of [...created.listeners.keys()]) {
              try {
                recipient(value, ticket);
              } catch (error) {
                reportListenerError(error);
              }
            }
          }, () => {
          });
          return answer;
        };
        Object.defineProperty(source, name, descriptor === void 0 ? { value: wrapper, writable: true, configurable: true, enumerable: false } : { ...descriptor, value: wrapper });
        created.methods.set(name, { descriptor, wrapper });
      }
    } catch (error) {
      const rollbackFailures = restoreCapturedMethods(source, created.methods);
      if (rollbackFailures.length !== 0) {
        created.broken = true;
        captures.set(source, created);
        throw new AggregateError([error, ...rollbackFailures], "capture installation failed and rollback was incomplete");
      }
      throw error;
    }
    captures.set(source, created);
    capture = created;
  }
  capture.listeners.set(listener, (capture.listeners.get(listener) ?? 0) + 1);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const count = capture.listeners.get(listener) ?? 0;
    if (count <= 1) capture.listeners.delete(listener);
    else capture.listeners.set(listener, count - 1);
    if (capture.listeners.size !== 0) return;
    const failures = restoreCapturedMethods(source, capture.methods);
    if (failures.length === 0) {
      if (captures.get(source) === capture) captures.delete(source);
      return;
    }
    capture.broken = true;
    throw failures.length === 1 ? failures[0] : new AggregateError(failures, "capture uninstall restored only part of the registry");
  };
}
var sharedDisposals = /* @__PURE__ */ new WeakMap();
function watchSessionHandles(ctx) {
  const stops = /* @__PURE__ */ new Set();
  let stopped = false;
  let currentRecord;
  const currentCleanups = /* @__PURE__ */ new Set();
  const stopAll = () => {
    if (stopped) return;
    stopped = true;
    const failures = [];
    for (const stop of [...stops]) {
      stops.delete(stop);
      try {
        stop();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) ctx.logger?.warn?.("dsh-claude-style: session handle cleanup failed: " + failures.map(String).join("; "));
  };
  const view = { disposal: new SessionDisposal(), stop: stopAll };
  const fail = (error) => {
    try {
      stopAll();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "session handle installation failed and cleanup was incomplete");
    }
    throw error;
  };
  const recordFor = (registry) => {
    const source = unwrapRegistry(registry);
    let record = sharedDisposals.get(source);
    if (record === void 0) {
      record = { disposal: new SessionDisposal(source), users: 0 };
      sharedDisposals.set(source, record);
    }
    return record;
  };
  const leaveCurrent = () => {
    const failures = [];
    for (const cleanup of [...currentCleanups]) {
      try {
        cleanup();
      } catch (error) {
        failures.push(error);
      }
    }
    currentCleanups.clear();
    currentRecord = void 0;
    if (failures.length > 0) ctx.logger?.warn?.("dsh-claude-style: previous session handle membership cleanup failed: " + failures.map(String).join("; "));
  };
  const initial = ctx.get("agents");
  if (initial !== null && initial !== void 0) {
    try {
      view.disposal = recordFor(initial).disposal;
    } catch (error) {
      fail(error);
    }
  }
  const attach = (scope) => {
    if (stopped) return;
    try {
      const registry = scope.get("agents");
      if (registry === null || registry === void 0) return;
      const record = recordFor(registry);
      if (currentRecord !== record) leaveCurrent();
      record.users += 1;
      const listener = (handle, ticket) => {
        record.disposal.capture(handle, ticket);
        noteCapturedHandle(ctx, handle, ticket);
      };
      let detachCapture;
      try {
        detachCapture = captureAgentHandles(registry, listener, (error) => {
          const message = "dsh-claude-style: agent handle listener failed: " + String(error);
          if (ctx.logger?.error) ctx.logger.error(message);
          else if (ctx.logger?.warn) ctx.logger.warn(message);
          else console.error(message);
        });
      } catch (error) {
        record.users = Math.max(0, record.users - 1);
        if (record.users === 0) record.disposal.releaseReady();
        throw error;
      }
      let active = true;
      const cleanup = () => {
        if (!active) return;
        active = false;
        stops.delete(cleanup);
        currentCleanups.delete(cleanup);
        const failures = [];
        try {
          detachCapture();
        } catch (error) {
          failures.push(error);
        }
        record.users = Math.max(0, record.users - 1);
        if (record.users === 0) {
          try {
            record.disposal.releaseReady();
          } catch (error) {
            failures.push(error);
          }
        }
        if (currentRecord === record && currentCleanups.size === 0) currentRecord = void 0;
        if (failures.length === 1) throw failures[0];
        if (failures.length > 1) throw new AggregateError(failures, "session handle cleanup failed");
      };
      currentRecord = record;
      currentCleanups.add(cleanup);
      stops.add(cleanup);
      view.disposal = record.disposal;
      const effect = scope.effect ?? ctx.effect;
      effect?.(() => cleanup);
    } catch (error) {
      fail(error);
    }
  };
  try {
    if (typeof ctx.inject === "function") ctx.inject(["agents"], attach);
    else attach(ctx);
    if (typeof ctx.on === "function") {
      const off = ctx.on("agent/disposed", (payload) => {
        if (payload === null || typeof payload !== "object") return;
        view.disposal.forget(payload.agent);
      });
      if (typeof off === "function") stops.add(off);
    }
  } catch (error) {
    fail(error);
  }
  return view;
}
function sessionIsLive(ctx, sessionId) {
  const sessions = ctx.get("sessions");
  if (sessions === null || sessions === void 0) return false;
  if (typeof sessions.get === "function") {
    const found = sessions.get(sessionId);
    return found !== void 0 && found !== null;
  }
  if (typeof sessions.list === "function") {
    const listed = sessions.list();
    if (Array.isArray(listed)) {
      return listed.some((item) => (typeof item === "string" ? item : item?.id ?? item?.sessionId) === sessionId);
    }
  }
  return true;
}
function sessionIsArchived(ctx, sessionId) {
  const registry = ctx.get("workspaceRegistry");
  return Array.isArray(registry?.archivedSessionIds) && registry.archivedSessionIds.includes(sessionId);
}
var barrierDomains = /* @__PURE__ */ new Map();
function barrierOf(ctx, sessionId) {
  const root = resolve(harnessPath(ctx, "sessions"));
  let domain = barrierDomains.get(root);
  if (domain === void 0) {
    domain = /* @__PURE__ */ new Map();
    barrierDomains.set(root, domain);
  }
  let state = domain.get(sessionId);
  if (state === void 0) {
    state = {};
    domain.set(sessionId, state);
  }
  return state;
}
function noteCapturedHandle(ctx, handle, ticket) {
  const id = handle.agent.id;
  if (typeof id !== "string") return;
  const agents = ctx.get("agents");
  if (typeof agents?.get !== "function" || agents.get(id) !== handle.agent) return;
  const state = barrierOf(ctx, id);
  if (state.latest === void 0 || state.latest.agent !== handle.agent && ticket > state.latest.ticket) {
    state.latest = { ticket, agent: handle.agent };
  }
  if (state.failed !== void 0 && state.failed.agent !== handle.agent && ticket > state.failed.ticket) state.failed = void 0;
}
function entryIsStale(entry, barrier) {
  return barrier.latest !== void 0 && barrier.latest.agent !== entry.handle.agent && entry.ticket < barrier.latest.ticket;
}
var SessionDisposal = class {
  handles = /* @__PURE__ */ new Map();
  /** The unwrapped AgentRegistry this view may capture from and release on. */
  registryIdentity;
  constructor(registryIdentity) {
    this.registryIdentity = registryIdentity;
  }
  capture = (handle, ticket = 0) => {
    const id = handle.agent.id;
    const previous = this.handles.get(id);
    if (previous !== void 0 && previous.handle.agent === handle.agent) return;
    if (previous !== void 0 && previous.ticket > ticket) return;
    this.handles.set(id, { handle, ticket, phase: "ready" });
  };
  /** An owner outside this route disposed this exact Agent: drop only its ready entry. */
  forget = (agent) => {
    if (agent === null || typeof agent !== "object") return;
    const id = agent.id;
    if (typeof id !== "string") return;
    const entry = this.handles.get(id);
    if (entry !== void 0 && entry.phase === "ready" && entry.handle.agent === agent) this.handles.delete(id);
  };
  /** Drop every ready reference, including one whose activity query is still pending; leave the barrier. */
  releaseReady() {
    for (const [sessionId, entry] of [...this.handles]) {
      if (entry.phase === "ready") this.handles.delete(sessionId);
    }
  }
  /** Wait for an in-flight release in this sessions domain before any deletion looks at liveness. */
  async admitDeletion(ctx, sessionId) {
    const barrier = barrierOf(ctx, sessionId);
    const pending = barrier.pending;
    if (pending !== void 0) {
      try {
        return await pending ? "released" : "failed";
      } catch {
        return "failed";
      }
    }
    return barrier.failed !== void 0 ? "failed" : "none";
  }
  /** The synchronous final gate: an in-flight or failed generation forbids removal. */
  isDeletionBlocked(ctx, sessionId) {
    const barrier = barrierOf(ctx, sessionId);
    return barrier.pending !== void 0 || barrier.failed !== void 0;
  }
  /**
   * Release the captured handle of an archived, idle Session. False means the
   * caller must keep its 409; a fulfilled disposal returns true so the caller
   * records that its deletion used an archived release. Concurrent callers for
   * one Session join the pending in its sessions domain instead of disposing
   * the same handle twice.
   */
  releaseArchived(ctx, sessionId) {
    const barrier = barrierOf(ctx, sessionId);
    const pending = barrier.pending;
    if (pending !== void 0) return pending;
    const entry = this.handles.get(sessionId);
    if (entry === void 0 || entry.phase !== "ready" || barrier.failed !== void 0) return Promise.resolve(false);
    const releasing = this.releaseArchivedNow(ctx, sessionId, entry, barrier);
    barrier.pending = releasing;
    const settle = () => {
      if (barrier.pending === releasing) delete barrier.pending;
    };
    void releasing.then(settle, settle);
    return releasing;
  }
  async releaseArchivedNow(ctx, sessionId, entry, barrier) {
    const agents = ctx.get("agents");
    if (this.registryIdentity === void 0 || agents === null || agents === void 0 || unwrapRegistry(agents) !== this.registryIdentity) return false;
    if (entryIsStale(entry, barrier)) return false;
    if (!sessionIsArchived(ctx, sessionId)) return false;
    const events = ctx;
    if (typeof events.waterfall !== "function") return false;
    if (typeof agents.get !== "function" || agents.get(sessionId) !== entry.handle.agent) return false;
    if (!agentIsIdle(entry.handle.agent)) return false;
    let disposalStarted = false;
    try {
      const activity = await events.waterfall("workspace/session-activity", { sessionId }, () => Promise.resolve([]));
      if (!Array.isArray(activity) || activity.length !== 0) return false;
      const currentAgents = ctx.get("agents");
      if (currentAgents === null || currentAgents === void 0 || unwrapRegistry(currentAgents) !== this.registryIdentity) return false;
      if (typeof currentAgents.get !== "function" || currentAgents.get(sessionId) !== entry.handle.agent) return false;
      if (entryIsStale(entry, barrier)) return false;
      if (!agentIsIdle(entry.handle.agent)) return false;
      if (!sessionIsArchived(ctx, sessionId)) return false;
      if (this.handles.get(sessionId) !== entry) return false;
      entry.phase = "releasing";
      disposalStarted = true;
      await entry.handle.dispose();
      if (this.handles.get(sessionId) === entry) this.handles.delete(sessionId);
      return true;
    } catch (error) {
      if (disposalStarted) {
        entry.phase = "failed";
        barrier.failed = { ticket: entry.ticket, agent: entry.handle.agent };
        const latest = barrier.latest;
        if (latest !== void 0 && latest.agent !== entry.handle.agent && latest.ticket > entry.ticket) {
          try {
            const currentAgents = ctx.get("agents");
            if (typeof currentAgents?.get === "function" && currentAgents.get(sessionId) === latest.agent) barrier.failed = void 0;
          } catch (supersedeError) {
            throw new AggregateError([error, supersedeError], "agent disposal failed and its successor could not be confirmed");
          }
        }
      }
      throw error;
    }
  }
};
export {
  SessionDisposal,
  captureAgentHandles,
  sessionIsArchived,
  sessionIsLive,
  watchSessionHandles
};
