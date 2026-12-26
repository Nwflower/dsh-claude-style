// packages/contracts/src/package.ts
var PACKAGE_NAME = "dsh-claude-style";

// packages/host/src/remote-document.ts
import { join } from "node:path";
import { cachePath, packageRoot, readJsonDocument, writeJsonDocument } from "./paths.js";
import { createRefreshLoop } from "./refresh-loop.js";
var FETCH_TIMEOUT_MS = 1e4;
var DEFAULT_REFRESH_MS = 24 * 60 * 60 * 1e3;
var DEFAULT_IDLE_MS = 48 * 60 * 60 * 1e3;
function validTimestamp(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
function createRemoteDocumentStore(ctx, options) {
  const shippedFile = join(packageRoot(), "lib", options.shippedFile);
  const cacheFile = cachePath(ctx, options.cacheFileName);
  let document = null;
  let origin = "bundled";
  let fetchedAt = 0;
  let loaded = false;
  let inFlight = null;
  let disposed = false;
  const listeners = /* @__PURE__ */ new Set();
  const warn = (message) => ctx.logger?.warn?.(message);
  function load() {
    if (loaded) return;
    loaded = true;
    const shipped = options.parse(readJsonDocument(ctx, shippedFile, `lib/${options.shippedFile}`));
    if (shipped === null) warn(`${PACKAGE_NAME}: lib/${options.shippedFile} ${options.invalidShippedMessage}`);
    const stored = readJsonDocument(ctx, cacheFile, options.cacheLabel);
    if (stored !== null && typeof stored === "object") {
      const entry = stored;
      const parsed = options.parse(entry.document);
      if (parsed !== null && (shipped === null || !options.isOlder(parsed, shipped, { cacheFile, shippedFile }))) {
        document = parsed;
        fetchedAt = validTimestamp(entry.fetchedAt);
        return;
      }
    }
    document = shipped;
  }
  async function fetchOne(url) {
    const controller = new AbortController();
    inFlight = controller;
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, options.headers === void 0 ? { signal: controller.signal } : { signal: controller.signal, headers: options.headers });
      if (!response.ok) {
        warn(`${PACKAGE_NAME}: ${options.sourceLabel} ${url} answered ${response.status}`);
        return null;
      }
      const parsed = options.parse(await response.json());
      if (parsed === null) warn(`${PACKAGE_NAME}: ${options.sourceLabel} ${url} answered an invalid document`);
      return parsed;
    } finally {
      clearTimeout(timeout);
      if (inFlight === controller) inFlight = null;
    }
  }
  async function fetchDocument() {
    let next = null;
    for (const url of options.urls) {
      if (disposed) return false;
      try {
        next = await fetchOne(url);
      } catch (error) {
        warn(`${PACKAGE_NAME}: ${options.sourceLabel} ${url} unreachable: ${error.message}`);
      }
      if (next !== null) break;
    }
    if (next === null) {
      warn(`${PACKAGE_NAME}: ${options.missingSourceMessage}`);
      return false;
    }
    if (disposed) return false;
    const changed = options.hasChanged === void 0 ? true : options.hasChanged(document, next);
    document = next;
    origin = "remote";
    fetchedAt = Date.now();
    writeJsonDocument(ctx, cacheFile, options.cacheLabel, { fetchedAt, document: next });
    if (changed) for (const listener of listeners) listener();
    return true;
  }
  const loop = createRefreshLoop({
    refreshMs: DEFAULT_REFRESH_MS,
    idleMs: DEFAULT_IDLE_MS,
    fetch: fetchDocument,
    fetchedAt: () => fetchedAt,
    disposed: () => disposed
  });
  return {
    ensure() {
      load();
      loop.ensure();
    },
    refresh: loop.refresh,
    read() {
      loop.refreshIfStale();
      return {
        document,
        ...fetchedAt > 0 ? { fetchedAt: new Date(fetchedAt).toISOString() } : {},
        origin
      };
    },
    current() {
      return document;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      disposed = true;
      loop.stop();
      listeners.clear();
      if (inFlight !== null) {
        inFlight.abort();
        inFlight = null;
      }
    }
  };
}
export {
  createRemoteDocumentStore
};
