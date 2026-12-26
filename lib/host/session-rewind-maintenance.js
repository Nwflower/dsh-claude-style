// packages/host/src/session-rewind-maintenance.ts
import { rmdir, unlink } from "node:fs/promises";
var RewindSweep = class {
  constructor(signal) {
    this.signal = signal;
  }
  signal;
  pending;
  remove(path, directory = false) {
    this.signal.throwIfAborted();
    const work = directory ? rmdir(path) : unlink(path);
    this.pending = work.catch(() => void 0);
    return work;
  }
};
var RewindMaintenance = class {
  constructor(prune, report, restMs = 6e4) {
    this.prune = prune;
    this.report = report;
    this.restMs = restMs;
  }
  prune;
  report;
  restMs;
  dirty = /* @__PURE__ */ new Set();
  timer;
  sweep;
  users = 0;
  stopped = false;
  checking = false;
  async use(work) {
    this.users++;
    try {
      const running = this.sweep;
      if (running) {
        running.controller.abort();
        await running.sweep.pending;
      }
      return await work();
    } finally {
      this.users--;
    }
  }
  schedule(directory) {
    if (this.stopped) return;
    this.dirty.add(directory);
    this.arm();
  }
  arm() {
    if (this.timer || this.checking || this.stopped || this.dirty.size === 0) return;
    this.timer = setTimeout(() => {
      void this.check();
    }, this.restMs);
    this.timer.unref();
  }
  async check() {
    this.timer = void 0;
    this.checking = true;
    const directories = [...this.dirty];
    this.dirty.clear();
    try {
      for (const directory of directories) {
        try {
          if (this.stopped) break;
          if (this.users > 0) this.dirty.add(directory);
          else await this.run(directory);
        } catch (error) {
          this.report(error);
        }
      }
    } finally {
      this.checking = false;
      this.arm();
    }
  }
  async run(directory) {
    const controller = new AbortController();
    const sweep = new RewindSweep(controller.signal);
    this.sweep = { controller, sweep };
    try {
      await this.prune(directory, sweep);
    } finally {
      this.sweep = void 0;
      if (controller.signal.aborted && !this.stopped) this.dirty.add(directory);
    }
  }
  dispose() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.sweep?.controller.abort();
    this.dirty.clear();
  }
};
export {
  RewindMaintenance,
  RewindSweep
};
