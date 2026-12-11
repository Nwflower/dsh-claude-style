// packages/host/src/prices.ts
import { parsePriceDocument } from "./prices-document.js";
import { createRemoteDocumentStore } from "./remote-document.js";
var PRICES_FILE = "prices.json";
var PRICES_URLS = [
  "https://cdn.jsdelivr.net/gh/Nwflower/dsh-claude-style@master/packages/host/data/prices.json",
  "https://raw.githubusercontent.com/Nwflower/dsh-claude-style@master/packages/host/data/prices.json"
];
function createPrices(ctx) {
  const store = createRemoteDocumentStore(ctx, {
    shippedFile: PRICES_FILE,
    cacheFileName: "prices.json",
    cacheLabel: "price cache",
    sourceLabel: "price source",
    invalidShippedMessage: "is not a price snapshot this build understands",
    missingSourceMessage: "no price source answered a document this build understands; keeping the current one",
    urls: PRICES_URLS,
    headers: { accept: "application/json" },
    parse: parsePriceDocument,
    isOlder: (cached, shipped) => cached.updatedAt < shipped.updatedAt,
    hasChanged: (previous, next) => previous === null || next.updatedAt !== previous.updatedAt || next.capturedAt !== previous.capturedAt
  });
  return {
    ensure: store.ensure,
    refresh: store.refresh,
    document: () => store.read().document,
    version() {
      const current = store.current();
      return current === null ? "" : `${current.updatedAt}:${current.capturedAt ?? ""}`;
    },
    payload: store.read,
    onChange: store.onChange,
    dispose: store.dispose
  };
}
export {
  createPrices
};
