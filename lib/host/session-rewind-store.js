// packages/host/src/session-rewind-store.ts
import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, readdir, readFile as readFileAsync, readlink, rename, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { missing, sameDir } from "./paths.js";
import { RewindSweep } from "./session-rewind-maintenance.js";
import { gitWorkspace, listReachableObjects } from "./session-rewind-git.js";
async function removeTemporary(temporary, error) {
  try {
    await unlink(temporary);
  } catch (cleanup) {
    if (!missing(cleanup)) throw new AggregateError([error, cleanup], "session rewind: temporary cleanup failed");
  }
}
async function writeRewindDocument(path, text) {
  await mkdir(dirname(path), { recursive: true, mode: 448 });
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, text, { flag: "wx", mode: 384 });
    for (let wait = 16; ; wait *= 2) {
      try {
        await rename(temporary, path);
        return;
      } catch (error) {
        const code = error.code;
        if (process.platform !== "win32" || wait > 512 || !["EBUSY", "EACCES", "EPERM"].includes(code ?? "")) throw error;
        await delay(wait);
      }
    }
  } catch (error) {
    if (error.code !== "EEXIST") await removeTemporary(temporary, error);
    throw error;
  }
}
var HEX2_RE = /^[0-9a-f]{2}$/i;
var HEX38_RE = /^[0-9a-f]{38}$/i;
var PRUNE_TARGET_RATIO = 0.85;
async function dirSize(dir, signal) {
  signal?.throwIfAborted();
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (missing(error)) return 0;
    throw error;
  }
  let total = 0;
  for (const entry of entries) {
    signal?.throwIfAborted();
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await dirSize(full, signal);
    } else if (entry.isFile()) {
      try {
        total += (await lstat(full)).size;
      } catch (error) {
        if (!missing(error)) throw error;
      }
    }
  }
  return total;
}
async function measureRewindStorage(storageDir, signal) {
  const [objectsBytes, capturesBytes] = await Promise.all([
    dirSize(join(storageDir, "objects"), signal),
    dirSize(join(storageDir, "captures"), signal)
  ]);
  return objectsBytes + capturesBytes;
}
async function pruneCaptures(storageDir, referencedHashes, sweep) {
  const capturesDir = join(storageDir, "captures");
  let entries;
  try {
    entries = await readdir(capturesDir, { withFileTypes: true });
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isFile() || referencedHashes.has(entry.name)) continue;
    try {
      await sweep.remove(join(capturesDir, entry.name));
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
}
async function pruneLooseObjects(storageDir, reachable, sweep) {
  const objectsDir = join(storageDir, "objects");
  let buckets;
  try {
    buckets = await readdir(objectsDir, { withFileTypes: true });
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }
  for (const bucket of buckets) {
    sweep.signal.throwIfAborted();
    if (!bucket.isDirectory() || !HEX2_RE.test(bucket.name)) continue;
    const bucketDir = join(objectsDir, bucket.name);
    let entries;
    try {
      entries = await readdir(bucketDir, { withFileTypes: true });
    } catch (error) {
      if (missing(error)) continue;
      throw error;
    }
    let remaining = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !HEX38_RE.test(entry.name)) {
        remaining++;
        continue;
      }
      const oid = (bucket.name + entry.name).toLowerCase();
      if (reachable.has(oid)) {
        remaining++;
        continue;
      }
      try {
        await sweep.remove(join(bucketDir, entry.name));
      } catch (error) {
        if (!missing(error)) throw error;
      }
    }
    if (remaining === 0) {
      try {
        await sweep.remove(bucketDir, true);
      } catch (error) {
        const code = error.code;
        if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
      }
    }
  }
}
async function collectGarbage(storageDir, defaultStorageDir, checkpoints, protectedTrees, protectedCheckpoints, sweep, warn) {
  const referencedCaptures = /* @__PURE__ */ new Set();
  const gitGroups = /* @__PURE__ */ new Map();
  const addTree = (workspace, tree) => {
    const key = workspace.root + "\0" + workspace.gitDir + "\0" + workspace.repositoryObjects;
    let group = gitGroups.get(key);
    if (group === void 0) {
      group = { workspace, trees: /* @__PURE__ */ new Set() };
      gitGroups.set(key, group);
    }
    group.trees.add(tree);
  };
  for (const rows of [...Object.values(checkpoints), protectedCheckpoints]) {
    for (const checkpoint of rows) {
      if (!sameDir(checkpoint.storage ?? defaultStorageDir, storageDir)) continue;
      for (const capture of Object.values(checkpoint.captures)) {
        if (capture.kind === "file" && typeof capture.hash === "string") referencedCaptures.add(capture.hash);
      }
      if (checkpoint.git !== null) {
        addTree(gitWorkspace(checkpoint.git, storageDir), checkpoint.git.beforeTree);
      }
    }
  }
  for (const entry of protectedTrees) {
    if (sameDir(entry.workspace.objects, join(storageDir, "objects"))) addTree(entry.workspace, entry.tree);
  }
  const { signal } = sweep;
  await pruneCaptures(storageDir, referencedCaptures, sweep);
  const reachable = /* @__PURE__ */ new Set();
  let allResolved = true;
  for (const group of gitGroups.values()) {
    try {
      const found = await listReachableObjects(group.workspace, [...group.trees], signal);
      for (const oid of found) reachable.add(oid);
    } catch (error) {
      signal?.throwIfAborted();
      allResolved = false;
      const detail = error instanceof Error ? error.message : String(error);
      warn("skipping loose-object GC while repository is unavailable: " + detail);
      break;
    }
  }
  if (allResolved) await pruneLooseObjects(storageDir, reachable, sweep);
}
async function pruneRewindStorage(options) {
  const result = { changed: false, bytes: 0 };
  const sweep = options.sweep ?? new RewindSweep(options.signal ?? new AbortController().signal);
  try {
    await sweepStorage(options, result, sweep);
  } catch (error) {
    if (error !== sweep.signal.reason) throw error;
  }
  return result;
}
async function sweepStorage(options, result, sweep) {
  const { storageDir, defaultStorageDir, limitBytes, checkpoints, protectedTrees, protectedCheckpoints = [], warn } = options;
  const collect = () => collectGarbage(storageDir, defaultStorageDir, checkpoints, protectedTrees, protectedCheckpoints, sweep, warn);
  const measure = async () => {
    result.bytes = await measureRewindStorage(storageDir, sweep.signal);
  };
  await measure();
  if (result.bytes <= limitBytes) return;
  await collect();
  await measure();
  if (result.bytes <= limitBytes) return;
  const targetBytes = Math.floor(limitBytes * PRUNE_TARGET_RATIO);
  const owned = [];
  for (const rows of Object.values(checkpoints)) {
    for (const checkpoint of rows) {
      if (sameDir(checkpoint.storage ?? defaultStorageDir, storageDir)) owned.push(checkpoint);
    }
  }
  owned.sort((left, right) => left.createdAt - right.createdAt);
  const newest = owned.at(-1);
  const protectedSet = new Set(protectedTrees.map((entry) => entry.tree));
  const evictable = owned.filter((checkpoint) => {
    if (checkpoint === newest || protectedCheckpoints.includes(checkpoint)) return false;
    if (checkpoint.git !== null && protectedSet.has(checkpoint.git.beforeTree)) return false;
    return true;
  });
  let cursor = 0;
  while (result.bytes > targetBytes && cursor < evictable.length) {
    sweep.signal.throwIfAborted();
    const remaining = evictable.length - cursor;
    const batchSize = Math.max(1, Math.ceil(remaining / 4));
    const victims = new Set(evictable.slice(cursor, cursor + batchSize));
    cursor += batchSize;
    for (const [sessionId, rows] of Object.entries(checkpoints)) {
      const kept = rows.filter((row) => !victims.has(row));
      if (kept.length !== rows.length) result.changed = true;
      if (kept.length === 0) delete checkpoints[sessionId];
      else checkpoints[sessionId] = kept;
    }
    await collect();
    await measure();
  }
}
async function captureFile(absolute, storage, maxBytes) {
  let info;
  try {
    info = await lstat(absolute);
  } catch (error) {
    if (missing(error)) return { kind: "absent" };
    throw error;
  }
  if (info.isSymbolicLink()) {
    let directory = false;
    try {
      directory = (await stat(absolute)).isDirectory();
    } catch (error) {
      if (!missing(error)) throw error;
    }
    return { kind: "symlink", target: await readlink(absolute), directory };
  }
  if (!info.isFile()) return { kind: "unsupported" };
  if (info.size > maxBytes) return { kind: "oversized" };
  const bytes = await readFileAsync(absolute);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const capture = { kind: "file", hash, mode: info.mode & 511 };
  if (storage === null) return capture;
  const path = join(storage, "captures", hash);
  await mkdir(dirname(path), { recursive: true, mode: 448 });
  try {
    await writeFile(path, bytes, { flag: "wx", mode: 384 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  return capture;
}
async function restoreCapturedFile(absolute, capture, storage) {
  if (capture.kind === "oversized" || capture.kind === "unsupported") throw new Error(`no complete capture for ${absolute}`);
  if (capture.kind === "absent") {
    try {
      const info = await lstat(absolute);
      if (info.isDirectory() && !info.isSymbolicLink()) throw new Error(`refusing to remove directory ${absolute}`);
      await unlink(absolute);
    } catch (error) {
      if (!missing(error)) throw error;
    }
    return;
  }
  await mkdir(dirname(absolute), { recursive: true, mode: 448 });
  if (capture.kind === "symlink") {
    try {
      await unlink(absolute);
    } catch (error) {
      if (!missing(error)) throw error;
    }
    await symlink(capture.target, absolute, capture.directory ? "junction" : "file");
    return;
  }
  if (capture.kind !== "file") throw new Error(`no complete capture for ${absolute}`);
  if (!/^[0-9a-f]{64}$/.test(capture.hash)) throw new Error(`invalid capture hash for ${absolute}`);
  const bytes = await readFileAsync(join(storage, "captures", capture.hash));
  const temporary = absolute + ".dsh-claude-rewind-" + process.pid + ".tmp";
  try {
    await writeFile(temporary, bytes, { mode: capture.mode });
    await chmod(temporary, capture.mode);
    await rename(temporary, absolute);
  } catch (error) {
    await removeTemporary(temporary, error);
    throw error;
  }
}
export {
  captureFile,
  measureRewindStorage,
  pruneRewindStorage,
  restoreCapturedFile,
  writeRewindDocument
};
