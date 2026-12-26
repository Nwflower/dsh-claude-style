// packages/host/src/session-rewind-baseline.ts
import { lstat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { missing, sameDir } from "./paths.js";
import { gitWorkspace, locateRepository, snapshotTree } from "./session-rewind-git.js";
var BASELINE_LIMIT_MS = 15e3;
async function withinDeadline(parent, limitMs, work) {
  parent.throwIfAborted();
  const stop = new AbortController();
  const relay = () => stop.abort(parent.reason);
  const timer = setTimeout(() => stop.abort(new Error(`workspace snapshot timed out after ${String(limitMs)}ms`)), limitMs);
  const stopped = new Promise((_, reject) => {
    stop.signal.addEventListener("abort", () => reject(stop.signal.reason), { once: true });
  });
  parent.addEventListener("abort", relay, { once: true });
  try {
    return await Promise.race([stopped, work(stop.signal)]);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", relay);
  }
}
async function repositoryMarker(cwd, signal) {
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    signal.throwIfAborted();
    try {
      const info = await lstat(join(directory, ".git"));
      const stamp = info.isDirectory() ? String(info.ino) : `${info.ino}:${info.size}:${info.mtimeMs}`;
      return { root: directory, stamp };
    } catch (error) {
      if (!missing(error)) return null;
    }
    if (dirname(directory) === directory) return null;
  }
}
var BaselineRecorder = class {
  located = null;
  /** The turn's starting tree, or null outside a repository. */
  async record(cwd, storage, options, parent, limitMs = BASELINE_LIMIT_MS) {
    try {
      return await withinDeadline(parent, limitMs, async (signal) => {
        const repository = await this.locate(cwd, signal);
        if (repository === null) return null;
        const { tree, oversized } = await snapshotTree(gitWorkspace(repository, storage), storage, { ...options, signal });
        return { cwd, ...repository, beforeTree: tree, oversized };
      });
    } catch (error) {
      this.located = null;
      throw error;
    }
  }
  /** Skip the Git lookup while the nearest `.git` entry is the one the last lookup resolved to. */
  async locate(cwd, signal) {
    const marker = await repositoryMarker(cwd, signal);
    signal.throwIfAborted();
    const held = this.located;
    if (held !== null && marker !== null && held.cwd === cwd && held.stamp === marker.stamp && sameDir(held.repository.root, marker.root)) {
      return held.repository;
    }
    const repository = await locateRepository(cwd, signal);
    signal.throwIfAborted();
    this.located = repository !== null && marker !== null && sameDir(repository.root, marker.root) ? { cwd, stamp: marker.stamp, repository } : null;
    return repository;
  }
};
export {
  BaselineRecorder,
  withinDeadline
};
