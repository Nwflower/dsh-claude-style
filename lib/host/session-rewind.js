// packages/host/src/session-rewind.ts
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";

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

// packages/host/src/session-rewind.ts
import { pluginPath } from "./paths.js";
import { SESSION_ID_RE } from "./session-name.js";
import { rewindPeerActive } from "./rewind-peer.js";
import { RewindMaintenance } from "./session-rewind-maintenance.js";
import { forkBoundaryBeforeTurn } from "./session-rewind-boundary.js";
import { planCapturedFiles, restorePlannedFiles, verifyCapturedFiles } from "./session-rewind-files.js";
import { readRewindConfig } from "./session-rewind-config.js";
import { rewindTurnTarget } from "./session-directory.js";
import { BaselineRecorder } from "./session-rewind-baseline.js";
import {
  applyTree,
  DEFAULT_MAX_SNAPSHOT_BYTES,
  DEFAULT_MAX_FILE_BYTES,
  diffTrees,
  gitWorkspace,
  pathInWorkspace,
  snapshotTree
} from "./session-rewind-git.js";
import {
  captureFile,
  pruneRewindStorage,
  writeRewindDocument
} from "./session-rewind-store.js";
var DOCUMENT_VERSION = 1;
var PLAN_LIFETIME_MS = 5 * 6e4;
var PLAN_LIMIT = 32;
function emptyDocument() {
  return { version: DOCUMENT_VERSION, checkpoints: {}, links: {}, conversations: [] };
}
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function validDocument(value) {
  if (!isRecord(value) || value.version !== DOCUMENT_VERSION || !isRecord(value.checkpoints) || !isRecord(value.links) || !Array.isArray(value.conversations)) {
    throw new Error("session rewind document has an unsupported shape");
  }
  return value;
}
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}
function publicPlan(plan) {
  return {
    id: plan.id,
    sessionId: plan.sessionId,
    atSeq: plan.atSeq,
    turn: plan.turn,
    laterTurns: plan.laterTurns,
    restoreAvailable: plan.restoreAvailable,
    reason: plan.reason,
    files: plan.files
  };
}
var SessionRewind = class {
  constructor(ctx, config) {
    this.ctx = ctx;
    this.config = config;
    this.defaultStorage = pluginPath(ctx, "rewind");
    this.documentPath = join(this.defaultStorage, "state.json");
    this.document = this.loadDocument();
    this.listen();
  }
  ctx;
  config;
  defaultStorage;
  documentPath;
  document;
  recorders = /* @__PURE__ */ new Map();
  mutations = /* @__PURE__ */ new WeakMap();
  plans = /* @__PURE__ */ new Map();
  disposers = [];
  abort = new AbortController();
  disposed = false;
  writes = Promise.resolve();
  /** The write that has not started yet; it takes in every change made before it does. */
  queuedWrite = null;
  maintenance = new RewindMaintenance(
    (directory, sweep) => this.prune(directory, sweep),
    (error) => {
      if (!this.disposed) this.warn("storage prune failed: " + messageOf(error));
    }
  );
  activeCheckpoints = /* @__PURE__ */ new Set();
  commitChain = Promise.resolve();
  /** Isolate a corrupted state file aside so other host routes still register (D12). */
  loadDocument() {
    if (!existsSync(this.documentPath)) return emptyDocument();
    try {
      return validDocument(JSON.parse(readFileSync(this.documentPath, "utf8")));
    } catch (error) {
      const backup = `${this.documentPath}.corrupt-${Date.now()}`;
      try {
        renameSync(this.documentPath, backup);
      } catch {
      }
      this.warn(`corrupt state moved aside (${messageOf(error)})`);
      return emptyDocument();
    }
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    this.maintenance.dispose();
    this.activeCheckpoints.clear();
    for (const off of this.disposers) {
      try {
        off();
      } catch {
      }
    }
    this.disposers.length = 0;
    this.recorders.clear();
    this.plans.clear();
  }
  runtimeConfig() {
    return readRewindConfig(this.ctx, this.config, this.defaultStorage);
  }
  storageOf(checkpoint) {
    return checkpoint?.storage ?? this.defaultStorage;
  }
  snapshotOptions() {
    const budget = this.runtimeConfig().storageLimitBytes;
    return {
      maxFileBytes: DEFAULT_MAX_FILE_BYTES,
      maxSnapshotBytes: Math.min(DEFAULT_MAX_SNAPSHOT_BYTES, Math.max(DEFAULT_MAX_FILE_BYTES, Math.floor(budget / 2))),
      signal: this.abort.signal
    };
  }
  signal() {
    return this.abort.signal;
  }
  save() {
    if (this.queuedWrite !== null) return this.queuedWrite;
    const run = this.writes.then(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      this.queuedWrite = null;
      await writeRewindDocument(this.documentPath, JSON.stringify(this.document));
    });
    this.writes = run.then(() => void 0, () => void 0);
    this.queuedWrite = run;
    return run;
  }
  liveSessions() {
    const sessions = this.ctx.get("sessions");
    return sessions !== null && typeof sessions === "object" ? sessions : null;
  }
  recorderFor(session, target) {
    let recorder = this.recorders.get(session.id);
    if (recorder === void 0) {
      recorder = new SessionRecorder(this, session.id, target.cwd, target.remote);
      this.recorders.set(session.id, recorder);
    } else recorder.setTarget(target.cwd, target.remote);
    return recorder;
  }
  listen() {
    if (typeof this.ctx.on !== "function") return;
    const listen = (name, handler, options) => {
      const off = this.ctx.on?.(name, handler, options);
      if (typeof off === "function") this.disposers.push(off);
    };
    listen("session/event", (session, event) => {
      if (this.disposed || session === null || typeof session.id !== "string") return;
      const recorder = this.recorders.get(session.id);
      if (event.type === "turn/start" && typeof event.data?.turn === "number") {
        if (rewindPeerActive(this.ctx) || !this.runtimeConfig().checkpointsEnabled) {
          recorder?.discard();
          this.recorders.delete(session.id);
          return;
        }
        const target = rewindTurnTarget(this.ctx, session);
        if (target !== null) this.recorderFor(session, target).start(event.data.turn);
      } else if (event.type === "turn/end" && typeof event.data?.turn === "number") {
        recorder?.end(event.data.turn);
      }
    });
    listen("session/disposed", (session) => {
      this.recorders.get(session.id)?.discard();
      this.recorders.delete(session.id);
    });
    listen("tools/pre-execute", async (exec, next) => {
      const recorder = exec.agent?.session === void 0 ? void 0 : this.recorders.get(exec.agent.session.id);
      if (recorder !== void 0) {
        this.mutations.set(exec, { recorder, remote: (exec.host ?? exec.environment) !== void 0 });
        await recorder.settled();
      }
      return next();
    });
    const capture = async (target, actor) => {
      const entry = actor === void 0 ? void 0 : this.mutations.get(actor);
      if (entry === void 0) return;
      if (entry.remote) {
        await entry.recorder.markIncomplete("remote-environment");
        return;
      }
      const fs = this.ctx.get("fs");
      if (typeof fs?.processPath !== "function") throw new Error("session rewind: host fs.processPath is unavailable");
      const targetPath = fs.processPath(target);
      if (targetPath.includes("\0")) {
        await entry.recorder.markIncomplete("remote-environment");
        return;
      }
      await entry.recorder.capture(targetPath);
    };
    for (const name of ["fs/write-intent", "fs/edit-intent", "fs/delete-intent"]) {
      listen(name, async (target, actor, next) => {
        const intent = await next();
        await capture(target, actor);
        return intent;
      }, { prepend: true });
    }
  }
  /** Publish one finished turn at once; the promise settles when the state file holds it. */
  putCheckpoint(checkpoint) {
    if (this.disposed) return Promise.resolve();
    const rows = Object.hasOwn(this.document.checkpoints, checkpoint.sessionId) ? this.document.checkpoints[checkpoint.sessionId] : [];
    const next = rows.filter((row) => row.turn !== checkpoint.turn);
    next.push(checkpoint);
    next.sort((a, b) => a.turn - b.turn);
    this.document.checkpoints[checkpoint.sessionId] = next;
    this.maintenance.schedule(this.storageOf(checkpoint));
    return this.save().catch((error) => this.warn("checkpoint not saved: " + messageOf(error)));
  }
  async prune(storageDir, sweep) {
    const protectedCheckpoints = new Set(this.activeCheckpoints);
    const protectedTrees = [];
    for (const plan of this.plans.values()) {
      if (Date.now() - plan.createdAt > PLAN_LIFETIME_MS) continue;
      for (const checkpoint of plan.checkpoints) protectedCheckpoints.add(checkpoint);
      if (plan.workspace && plan.currentTree) protectedTrees.push({ workspace: plan.workspace, tree: plan.currentTree });
    }
    const result = await pruneRewindStorage({
      storageDir,
      defaultStorageDir: this.defaultStorage,
      limitBytes: this.runtimeConfig().storageLimitBytes,
      checkpoints: this.document.checkpoints,
      protectedCheckpoints: [...protectedCheckpoints],
      protectedTrees,
      sweep,
      warn: (message) => this.warn(message)
    });
    if (result.changed && !this.disposed) await this.save();
  }
  checkpointStorage() {
    return this.runtimeConfig().storageDir;
  }
  warn(message) {
    this.ctx.logger?.warn?.("dsh-claude-style: session rewind: " + message);
  }
  checkpoint(sessionId, turn, seq, seen = /* @__PURE__ */ new Set()) {
    if (seen.has(sessionId)) throw new Error("session rewind: fork lineage contains a cycle");
    seen.add(sessionId);
    const direct = Object.hasOwn(this.document.checkpoints, sessionId) ? this.document.checkpoints[sessionId].find((row) => row.turn === turn) : void 0;
    if (direct !== void 0) return direct;
    const link = Object.hasOwn(this.document.links, sessionId) ? this.document.links[sessionId] : void 0;
    return link === void 0 || seq === void 0 || seq > link.cutSeq ? void 0 : this.checkpoint(link.sourceSessionId, turn, seq, seen);
  }
  conversationFor(sessionId) {
    return this.document.conversations.find((conversation) => conversation.activeSessionId === sessionId) ?? this.document.conversations.find((conversation) => conversation.revisions.some((revision) => revision.sessionId === sessionId));
  }
  workspaceRegistry() {
    const registry = this.ctx.get("workspaceRegistry");
    return registry !== null && typeof registry === "object" ? registry : null;
  }
  async storedSessionIds() {
    const persistence = this.ctx.get("sessionPersistence");
    if (typeof persistence?.list !== "function") return null;
    const listed = await persistence.list();
    const ids = /* @__PURE__ */ new Set();
    for (const entry of listed) {
      const id = entry?.header?.id;
      if (typeof id === "string" && id !== "") ids.add(id);
    }
    return ids;
  }
  async sessionKnown(sessionId, storedIds) {
    if (this.liveSessions()?.get?.(sessionId) !== void 0) return true;
    if (storedIds !== null) return storedIds.has(sessionId);
    try {
      return await withSessionObservation(this.ctx, sessionId, "none", () => true) ?? true;
    } catch (error) {
      if (error.code === "SESSION_QUERY_SESSION_NOT_FOUND") return false;
      throw error;
    }
  }
  /** Reconcile old plugin revisions with the native archive, including records written before archival existed. */
  async reconcileArchiveState(pinSessionId = null) {
    const registry = this.workspaceRegistry();
    if (registry === null) return;
    const storedIds = this.document.conversations.length === 0 ? null : await this.storedSessionIds();
    let changed = false;
    for (const conversation of this.document.conversations) {
      for (const revision of conversation.revisions) {
        const active = revision.sessionId === conversation.activeSessionId;
        const known = await this.sessionKnown(revision.sessionId, storedIds);
        if (!active && known && !registry.archivedSessionIds?.includes(revision.sessionId) && typeof registry.archiveSession === "function") {
          try {
            await registry.archiveSession(revision.sessionId, { stopActivity: true });
          } catch (error) {
            if (error.name !== "WorkspaceUnknownSessionError") throw error;
          }
        }
        const archived = active ? registry.archivedSessionIds?.includes(revision.sessionId) === true : known;
        if (revision.archived !== archived || revision.missing !== !known) {
          revision.archived = archived;
          revision.missing = !known;
          changed = true;
        }
      }
    }
    if (pinSessionId !== null && typeof registry.pinSession === "function") await registry.pinSession(pinSessionId);
    if (changed) await this.save();
  }
  async register(sourceSessionId, childSessionId, cutSeq, action, failed) {
    const inheritPin = this.workspaceRegistry()?.pinnedSessionIds?.includes(sourceSessionId) === true;
    let conversation = this.conversationFor(sourceSessionId);
    if (conversation === void 0) {
      conversation = {
        id: sourceSessionId,
        activeSessionId: sourceSessionId,
        revisions: [{ sessionId: sourceSessionId, sourceSessionId: null, cutSeq: null, action: "origin", createdAt: Date.now(), status: "active" }]
      };
      this.document.conversations.push(conversation);
    }
    for (const revision of conversation.revisions) if (revision.status === "active") revision.status = "superseded";
    if (!failed) conversation.activeSessionId = childSessionId;
    else {
      const active = conversation.revisions.find((revision) => revision.sessionId === conversation.activeSessionId);
      if (active !== void 0) active.status = "active";
    }
    conversation.revisions.push({
      sessionId: childSessionId,
      sourceSessionId,
      cutSeq,
      action,
      createdAt: Date.now(),
      status: failed ? "failed" : "active"
    });
    this.document.links[childSessionId] = { sourceSessionId, cutSeq };
    await this.save();
    await this.reconcileArchiveState(failed || !inheritPin ? null : childSessionId);
    return structuredClone(conversation);
  }
  async conversations() {
    await this.commitChain;
    await this.reconcileArchiveState();
    return structuredClone(this.document.conversations);
  }
  async activate(sessionId) {
    const run = this.commitChain.then(() => this.maintenance.use(() => this.activateNow(sessionId)));
    this.commitChain = run.then(() => void 0, () => void 0);
    return run;
  }
  async activateNow(sessionId) {
    const conversation = this.conversationFor(sessionId);
    if (conversation === void 0) throw new Error("session rewind: session is not in a logical conversation");
    const revision = conversation.revisions.find((row) => row.sessionId === sessionId);
    if (revision === void 0 || revision.status === "failed" || revision.missing === true) {
      throw new Error("session rewind: revision cannot be activated");
    }
    if (conversation.activeSessionId === sessionId) return structuredClone(conversation);
    const registry = this.workspaceRegistry();
    if (registry === null || typeof registry.unarchiveSession !== "function") {
      throw new Error("session rewind: the host archive service is unavailable");
    }
    const previousActive = conversation.activeSessionId;
    const inheritPin = registry.pinnedSessionIds?.includes(previousActive) === true;
    await registry.unarchiveSession(sessionId);
    for (const row of conversation.revisions) if (row.status === "active") row.status = "superseded";
    revision.status = "active";
    conversation.activeSessionId = sessionId;
    await this.save();
    await this.reconcileArchiveState(inheritPin && typeof registry.pinSession === "function" ? sessionId : null);
    return structuredClone(conversation);
  }
  async plan(sessionId, messageSeq, turn) {
    await this.commitChain;
    await this.recorders.get(sessionId)?.saved();
    return this.maintenance.use(() => this.prepare(sessionId, messageSeq, turn));
  }
  async prepare(sessionId, messageSeq, turn) {
    if (!Number.isSafeInteger(messageSeq) || messageSeq <= 0 || !Number.isSafeInteger(turn) || turn <= 0) {
      throw new Error("session rewind: invalid message boundary");
    }
    const events = await readEvents(this.ctx, "dsh-claude-style", sessionId, "the rewind plan");
    if (events === null) throw new Error("session rewind: session history is unavailable");
    const turns = events.flatMap((event) => event.type === "turn/start" && typeof event.data?.turn === "number" && event.data.turn >= turn ? [{ number: event.data.turn, seq: event.seq }] : []);
    if (!turns.some((candidate) => candidate.number === turn)) throw new Error(`session rewind: turn ${turn} does not exist`);
    const headSeq = events.at(-1)?.seq ?? -1;
    const checkpoints = turns.map((candidate) => this.checkpoint(sessionId, candidate.number, candidate.seq));
    const target = checkpoints.find((checkpoint) => checkpoint?.turn === turn);
    let reason = target === void 0 ? "missing-target" : "";
    if (reason === "" && checkpoints.some((checkpoint) => checkpoint === void 0)) reason = "incomplete-later";
    if (checkpoints.some((checkpoint) => checkpoint?.complete === false)) {
      reason = checkpoints.find((checkpoint) => checkpoint?.complete === false)?.reason || "unrestorable-files";
    }
    if (target?.git != null && checkpoints.some((checkpoint) => checkpoint !== void 0 && checkpoint.git?.root !== target.git?.root)) {
      reason = "workspace-moved";
    }
    const storage = this.storageOf(target);
    let workspace = null;
    let currentTree = null;
    let skipPaths = /* @__PURE__ */ new Set();
    let files = [];
    if (reason === "" && target?.git != null) {
      workspace = gitWorkspace(target.git, storage);
      const currentSnap = await snapshotTree(workspace, storage, this.snapshotOptions());
      currentTree = currentSnap.tree;
      skipPaths = /* @__PURE__ */ new Set([...target.git.oversized ?? [], ...currentSnap.oversized]);
      files = await diffTrees(workspace, target.git.beforeTree, currentTree, skipPaths, this.abort.signal);
    }
    const recorded = checkpoints.filter((row) => row !== void 0);
    const capturedFiles = reason === "" ? await planCapturedFiles(
      recorded,
      this.defaultStorage,
      workspace,
      target?.git?.beforeTree,
      files,
      skipPaths,
      this.abort.signal
    ) : /* @__PURE__ */ new Map();
    for (const [absolute, file] of capturedFiles) {
      const path = workspace && pathInWorkspace(workspace.root, absolute);
      files.push({ path: path ?? absolute, status: "captured" });
      if (file.confirmed.kind === "oversized" || file.confirmed.kind === "unsupported") reason = "unrestorable-files";
    }
    const now = Date.now();
    this.makeRoomForPlan(now);
    const id = randomUUID();
    const plan = {
      id,
      sessionId,
      atSeq: forkBoundaryBeforeTurn(events, turn) ?? messageSeq - 1,
      turn,
      laterTurns: turns.filter((candidate) => candidate.number > turn).length,
      restoreAvailable: reason === "",
      reason,
      files,
      createdAt: now,
      headSeq,
      storage,
      checkpoints: recorded,
      capturedFiles,
      workspace,
      currentTree,
      skipPaths
    };
    this.plans.set(id, plan);
    return publicPlan(plan);
  }
  /**
   * Expire confirmations past their lifetime, then drop the oldest until the
   * table has room for the plan about to be inserted. A reader's open dialog
   * survives an unrelated call: only plans over the limit leave, and the
   * newest ones stay.
   */
  makeRoomForPlan(now) {
    for (const [id, plan] of this.plans) {
      if (now - plan.createdAt > PLAN_LIFETIME_MS) this.plans.delete(id);
    }
    while (this.plans.size >= PLAN_LIMIT) {
      let oldestId = null;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const [id, plan] of this.plans) {
        if (plan.createdAt < oldestAt) {
          oldestAt = plan.createdAt;
          oldestId = id;
        }
      }
      if (oldestId === null) return;
      this.plans.delete(oldestId);
    }
  }
  async commit(request) {
    const run = this.commitChain.then(() => this.maintenance.use(() => this.commitNow(request)));
    this.commitChain = run.then(() => void 0, () => void 0);
    return run;
  }
  async commitNow(request) {
    const plan = this.plans.get(request.planId);
    if (plan === void 0 || Date.now() - plan.createdAt > PLAN_LIFETIME_MS) throw new Error("session rewind: confirmation expired");
    this.plans.delete(request.planId);
    if (!SESSION_ID_RE.test(request.childSessionId)) throw new Error("session rewind: invalid child session id");
    if (request.childSessionId === plan.sessionId || Object.hasOwn(this.document.links, request.childSessionId) || this.conversationFor(request.childSessionId) !== void 0) {
      throw new Error("session rewind: child session id is already registered in lineage");
    }
    const events = await readEvents(this.ctx, "dsh-claude-style", plan.sessionId, "the rewind commit");
    const headSeq = events?.at(-1)?.seq ?? -1;
    if (events === null || headSeq !== plan.headSeq) {
      await this.register(plan.sessionId, request.childSessionId, plan.atSeq, request.action, true);
      throw new Error("session rewind: the session changed after confirmation");
    }
    if (request.restore && !plan.restoreAvailable) {
      await this.register(plan.sessionId, request.childSessionId, plan.atSeq, request.action, true);
      throw new Error("session rewind: code restoration is unavailable");
    }
    try {
      if (request.restore) await this.restore(plan);
    } catch (error) {
      await this.register(plan.sessionId, request.childSessionId, plan.atSeq, request.action, true);
      throw error;
    }
    return this.register(plan.sessionId, request.childSessionId, plan.atSeq, request.action, false);
  }
  async restore(plan) {
    let skipPaths = plan.skipPaths;
    if (plan.workspace !== null && plan.currentTree !== null) {
      const currentSnap = await snapshotTree(plan.workspace, plan.storage, this.snapshotOptions());
      if (currentSnap.tree !== plan.currentTree) throw new Error("session rewind: the work tree changed after confirmation");
      skipPaths = /* @__PURE__ */ new Set([...plan.skipPaths, ...currentSnap.oversized]);
    }
    await verifyCapturedFiles(plan.capturedFiles, plan.storage);
    const target = plan.checkpoints.find((checkpoint) => checkpoint.turn === plan.turn);
    try {
      if (plan.workspace !== null && plan.currentTree !== null && target?.git != null) {
        await applyTree(plan.workspace, plan.storage, target.git.beforeTree, plan.currentTree, skipPaths, this.abort.signal);
      }
      await restorePlannedFiles(plan.capturedFiles);
    } catch (error) {
      try {
        await restorePlannedFiles(plan.capturedFiles, plan.storage);
        if (plan.workspace !== null && plan.currentTree !== null && target?.git != null) {
          await applyTree(plan.workspace, plan.storage, plan.currentTree, target.git.beforeTree, skipPaths, this.abort.signal);
        }
      } catch (rollback) {
        throw new AggregateError([error, rollback], "session rewind: restoration and its safety restoration both failed");
      }
      throw error;
    }
  }
};
var SessionRecorder = class {
  constructor(owner, sessionId, cwd, remote) {
    this.owner = owner;
    this.sessionId = sessionId;
    this.cwd = cwd;
    this.remote = remote;
  }
  owner;
  sessionId;
  cwd;
  remote;
  chain = Promise.resolve();
  active = null;
  baseline = new BaselineRecorder();
  write = Promise.resolve();
  setTarget(cwd, remote) {
    this.cwd = cwd;
    this.remote = remote;
  }
  start(turn) {
    const state = {
      sessionId: this.sessionId,
      turn,
      createdAt: Date.now(),
      cwd: this.cwd,
      storage: this.owner.checkpointStorage(),
      captures: {},
      git: null,
      complete: !this.remote,
      reason: this.remote ? "remote-environment" : ""
    };
    this.enqueue(async () => {
      this.release();
      this.active = state;
      this.owner.activeCheckpoints.add(state);
      try {
        if (state.complete) state.git = await this.baseline.record(state.cwd, state.storage, this.owner.snapshotOptions(), this.owner.signal());
      } catch (error) {
        state.complete = false;
        state.reason = messageOf(error);
        this.owner.warn(`turn ${turn} baseline unavailable: ${state.reason}`);
      }
    });
  }
  end(turn) {
    this.enqueue(async () => {
      if (this.active?.turn !== turn) return;
      this.write = this.owner.putCheckpoint(this.active);
      this.release();
    });
  }
  async capture(path) {
    await this.enqueue(async () => {
      const state = this.active;
      if (state === null || state.reason === "remote-environment" || Object.hasOwn(state.captures, path)) return;
      try {
        const capture = await captureFile(path, state.storage, DEFAULT_MAX_FILE_BYTES);
        state.captures[path] = capture;
        if (capture.kind === "oversized" || capture.kind === "unsupported") state.complete = false;
      } catch (error) {
        state.complete = false;
        state.reason = messageOf(error);
        this.owner.warn(`capture failed for ${path}: ${state.reason}`);
      }
    });
  }
  async markIncomplete(reason) {
    await this.enqueue(async () => {
      if (this.active === null || !this.active.complete) return;
      this.active.complete = false;
      this.active.reason = reason;
    });
  }
  release() {
    if (this.active) this.owner.activeCheckpoints.delete(this.active);
    this.active = null;
  }
  discard() {
    this.enqueue(async () => this.release());
  }
  /** The baseline and every queued capture are taken: all a tool call has to wait for. */
  settled() {
    return this.chain;
  }
  /** Also wait until the last finished turn is on disk, for a reader about to act on it. */
  async saved() {
    await this.chain;
    await this.write;
  }
  enqueue(task) {
    const run = this.chain.then(() => this.owner.maintenance.use(task));
    this.chain = run.then(() => void 0, () => void 0);
    return run;
  }
};
export {
  SessionRewind
};
