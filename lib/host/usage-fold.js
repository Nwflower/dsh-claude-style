// packages/host/src/usage-fold.ts
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { sessionIdFromDirectoryName } from "./session-name.js";
import { BUCKET_KEYS, addBuckets, emptyBuckets } from "./usage-ledger.js";
var SESSION_LOG = /^session(?:\.v([1-9][0-9]*))?\.jsonl(?:\.zstd)?$/i;
function dayKey(time) {
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return null;
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function usageOf(event) {
  const data = event?.data;
  if (data === null || data === void 0 || typeof data !== "object") return void 0;
  if (event.type === "assistant/message" && data.usage !== void 0) return data.usage;
  if (event.type !== "assistant/message" && event.type !== "assistant/attempt") return void 0;
  const stream = data.stream;
  if (!Array.isArray(stream)) return void 0;
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index];
    if (record !== null && typeof record === "object" && record.type === "chunk" && record.chunk !== null && typeof record.chunk === "object" && record.chunk.type === "usage") {
      return record.chunk.usage;
    }
  }
  return void 0;
}
function bucketsFrom(usage) {
  const count = (value) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
  return {
    input: count(usage?.inputTokens),
    output: count(usage?.outputTokens),
    cacheRead: count(usage?.cacheReadTokens),
    cacheWrite: count(usage?.cacheWriteTokens),
    calls: 1
  };
}
function bucketsEqual(left, right) {
  return BUCKET_KEYS.every((key) => left[key] === right[key]);
}
function modelOf(event) {
  const model = event?.data?.message?.source?.model;
  return typeof model === "string" && model !== "" ? model : null;
}
function createSessionFoldCursor() {
  return {
    days: /* @__PURE__ */ new Map(),
    hours: new Array(24).fill(0),
    last: null,
    nextSeq: 0
  };
}
function cloneFoldedDays(days) {
  const out = /* @__PURE__ */ new Map();
  for (const [day, bucket] of days) {
    const copy = {
      input: bucket.input,
      output: bucket.output,
      cacheRead: bucket.cacheRead,
      cacheWrite: bucket.cacheWrite,
      calls: bucket.calls
    };
    if (bucket.hours !== void 0) copy.hours = [...bucket.hours];
    if (bucket.models !== void 0) {
      const models = /* @__PURE__ */ new Map();
      for (const [model, cell] of bucket.models) models.set(model, { ...cell });
      copy.models = models;
    }
    out.set(day, copy);
  }
  return out;
}
function advanceSessionFold(cursor, events) {
  const { days, hours } = cursor;
  const bump = (day, hour, buckets, sign, model) => {
    let target = days.get(day);
    if (target === void 0) {
      if (sign < 0) return;
      const fresh = emptyBuckets();
      fresh.hours = new Array(24).fill(0);
      fresh.models = /* @__PURE__ */ new Map();
      days.set(day, fresh);
      target = fresh;
    }
    hours[hour] = Math.max(0, hours[hour] + sign);
    const targetHours = target.hours ?? (target.hours = new Array(24).fill(0));
    targetHours[hour] = Math.max(0, targetHours[hour] + sign);
    addBuckets(target, buckets, sign);
    if (model !== null) {
      const models = target.models ?? (target.models = /* @__PURE__ */ new Map());
      let cell = models.get(model);
      if (cell === void 0 && sign > 0) {
        if (target.models === void 0) target.models = /* @__PURE__ */ new Map();
        cell = emptyBuckets();
        models.set(model, cell);
      }
      if (cell !== void 0) {
        addBuckets(cell, buckets, sign);
        if (sign < 0 && BUCKET_KEYS.every((key) => cell[key] === 0) && cell.calls === 0) models.delete(model);
      }
    }
    if (sign < 0 && BUCKET_KEYS.every((key) => target[key] === 0) && target.calls === 0) days.delete(day);
  };
  for (const event of events) {
    if (typeof event?.seq === "number" && Number.isFinite(event.seq)) {
      if (cursor.nextSeq !== null) {
        if (event.seq < cursor.nextSeq) continue;
        cursor.nextSeq = event.seq + 1;
      }
    } else {
      cursor.nextSeq = null;
    }
    const type = event?.type;
    if (type === "session/end-seed" && event.data?.inherited === true) {
      days.clear();
      hours.fill(0);
      cursor.last = null;
      continue;
    }
    if (type === "llm/retry-started") {
      const data = event.data;
      if (cursor.last !== null && cursor.last.turn === data?.turn && cursor.last.step === data?.step) cursor.last = null;
      continue;
    }
    if (type !== "assistant/message" && type !== "assistant/attempt") continue;
    const usage = usageOf(event);
    if (usage === void 0) continue;
    if (typeof event.time !== "number" || !Number.isFinite(event.time)) continue;
    const date = new Date(event.time);
    if (!Number.isFinite(date.getTime())) continue;
    const m = date.getMonth() + 1;
    const d = date.getDate();
    const day = `${date.getFullYear()}-${m < 10 ? "0" : ""}${m}-${d < 10 ? "0" : ""}${d}`;
    const hour = date.getHours();
    const buckets = bucketsFrom(usage);
    const model = modelOf(event);
    const turn = event.data?.turn;
    const step = event.data?.step;
    const previous = cursor.last;
    const hasPosition = turn !== void 0 && step !== void 0;
    const replacing = hasPosition && previous !== null && previous.turn === turn && previous.step === step;
    if (replacing && previous !== null && bucketsEqual(previous.buckets, buckets) && previous.model === model && previous.day === day && previous.hour === hour) continue;
    if (replacing && previous !== null) bump(previous.day, previous.hour, previous.buckets, -1, previous.model);
    bump(day, hour, buckets, 1, model);
    cursor.last = hasPosition ? { turn, step, buckets, day, hour, model } : null;
  }
}
function foldSession(events) {
  const cursor = createSessionFoldCursor();
  advanceSessionFold(cursor, events);
  return { days: cursor.days, hours: cursor.hours };
}
async function newestLog(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  let best = null;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = SESSION_LOG.exec(entry.name);
    if (match === null) continue;
    const version = Number(match[1] ?? 0);
    const compressed = /\.zstd$/i.test(entry.name);
    if (best === null || version > best.version || version === best.version && Number(compressed) > Number(best.compressed)) {
      best = { name: entry.name, version, compressed };
    }
  }
  if (best === null) return null;
  const path = join(dir, best.name);
  try {
    const info = await stat(path);
    return { path, size: info.size, mtimeMs: info.mtimeMs };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
var LOG_LIST_CONCURRENCY = 24;
async function listSessionLogs(root) {
  const out = [];
  if (!existsSync(root)) return out;
  const projects = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  const candidates = [];
  await Promise.all(projects.map(async (project) => {
    const projectDir = join(root, project.name);
    let sessions;
    try {
      sessions = await readdir(projectDir, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    for (const session of sessions) {
      if (session.isDirectory()) candidates.push({ dir: join(projectDir, session.name), storedName: session.name });
    }
  }));
  for (let i = 0; i < candidates.length; i += LOG_LIST_CONCURRENCY) {
    const batch = candidates.slice(i, i + LOG_LIST_CONCURRENCY);
    const logs = await Promise.all(batch.map(async ({ dir, storedName }) => {
      const log = await newestLog(dir);
      return log === null ? null : { id: sessionIdFromDirectoryName(storedName), storedName, ...log };
    }));
    for (const item of logs) if (item !== null) out.push(item);
  }
  return out;
}
export {
  advanceSessionFold,
  cloneFoldedDays,
  createSessionFoldCursor,
  dayKey,
  foldSession,
  listSessionLogs,
  modelOf,
  usageOf
};
