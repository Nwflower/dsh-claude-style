// packages/host/src/peakrate.ts
import { statSync } from "node:fs";
import { parseCatalog } from "./peakrate-catalog.js";
import { createRemoteDocumentStore } from "./remote-document.js";
var PEAKRATE_CATALOG_FILE = "peakrate-catalog.json";
var PEAKRATE_CATALOG_URLS = [
  "https://cdn.jsdelivr.net/gh/Nwflower/dsh-claude-style@master/packages/host/data/peakrate-catalog.json",
  "https://raw.githubusercontent.com/Nwflower/dsh-claude-style@master/packages/host/data/peakrate-catalog.json"
];
function createPeakRate(ctx) {
  const store = createRemoteDocumentStore(ctx, {
    shippedFile: PEAKRATE_CATALOG_FILE,
    cacheFileName: "peakrate.json",
    cacheLabel: "peak rate cache",
    sourceLabel: "peak rate source",
    invalidShippedMessage: "is not a catalog this build understands",
    missingSourceMessage: "no peak rate source answered; keeping the current catalog",
    urls: PEAKRATE_CATALOG_URLS,
    parse: parseCatalog,
    isOlder(cached, shipped, { cacheFile, shippedFile }) {
      if (cached.updatedAt !== void 0 && shipped.updatedAt !== void 0) return cached.updatedAt < shipped.updatedAt;
      return statSync(cacheFile).mtimeMs < statSync(shippedFile).mtimeMs;
    }
  });
  return {
    ensure: store.ensure,
    refresh: store.refresh,
    payload() {
      const { document, fetchedAt, origin } = store.read();
      return {
        profiles: document?.profiles ?? [],
        ...document?.updatedAt === void 0 ? {} : { updatedAt: document.updatedAt },
        ...fetchedAt === void 0 ? {} : { fetchedAt },
        origin
      };
    },
    dispose: store.dispose
  };
}
export {
  createPeakRate
};
