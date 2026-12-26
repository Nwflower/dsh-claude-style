// packages/host/src/refresh-loop.ts
var DEFAULT_FAILED_RETRY_MS = 5 * 60 * 1e3;
function createRefreshLoop(options) {
  let lastAskedAt = 0;
  let lastFailedAt = 0;
  let timer;
  let refreshing = null;
  function refresh() {
    refreshing ??= options.fetch().then((ok) => {
      lastFailedAt = ok ? 0 : Date.now();
      return ok;
    }, (error) => {
      lastFailedAt = Date.now();
      throw error;
    }).finally(() => {
      refreshing = null;
    });
    return refreshing;
  }
  function refreshIfStale() {
    if (options.disposed() || refreshing !== null) return;
    const now = Date.now();
    if (now - options.fetchedAt() <= options.refreshMs) return;
    const retryMs = options.retryAfterFailureMs ?? DEFAULT_FAILED_RETRY_MS;
    if (lastFailedAt > 0 && now - lastFailedAt < retryMs) return;
    void refresh();
  }
  function stop() {
    lastFailedAt = 0;
    if (timer === void 0) return;
    clearInterval(timer);
    timer = void 0;
  }
  return {
    ensure() {
      lastAskedAt = Date.now();
      refreshIfStale();
      if (timer !== void 0) return;
      timer = setInterval(() => {
        if (Date.now() - lastAskedAt > options.idleMs) {
          stop();
          return;
        }
        void refresh();
      }, options.refreshMs);
      timer.unref?.();
    },
    refreshIfStale,
    refresh,
    stop
  };
}
export {
  createRefreshLoop
};
