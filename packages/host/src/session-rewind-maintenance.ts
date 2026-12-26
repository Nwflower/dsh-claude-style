import { rmdir, unlink } from 'node:fs/promises'

/** D111. A snapshot may reuse any object. Only a deletion already issued must settle first. */
export class RewindSweep {
  pending?: Promise<void>

  constructor(readonly signal: AbortSignal) {}

  remove(path: string, directory = false): Promise<void> {
    this.signal.throwIfAborted()
    const work = directory ? rmdir(path) : unlink(path)
    // The sweep handles filesystem errors. A waiting tool needs only completion.
    this.pending = work.catch(() => undefined)
    return work
  }
}

export class RewindMaintenance {
  private readonly dirty = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private sweep?: { controller: AbortController, sweep: RewindSweep }
  private users = 0
  private stopped = false
  private checking = false

  constructor(
    private readonly prune: (directory: string, sweep: RewindSweep) => Promise<void>,
    private readonly report: (error: unknown) => void,
    private readonly restMs = 60_000,
  ) {}

  async use<T>(work: () => Promise<T>): Promise<T> {
    this.users++
    try {
      const running = this.sweep
      if (running) {
        running.controller.abort()
        await running.sweep.pending
      }
      return await work()
    } finally {
      this.users--
    }
  }

  schedule(directory: string): void {
    if (this.stopped) return
    this.dirty.add(directory)
    this.arm()
  }

  private arm(): void {
    if (this.timer || this.checking || this.stopped || this.dirty.size === 0) return
    this.timer = setTimeout(() => { void this.check() }, this.restMs)
    this.timer.unref()
  }

  private async check(): Promise<void> {
    this.timer = undefined
    this.checking = true
    const directories = [...this.dirty]
    this.dirty.clear()
    try {
      for (const directory of directories) {
        try {
          if (this.stopped) break
          if (this.users > 0) this.dirty.add(directory)
          else await this.run(directory)
        } catch (error) {
          this.report(error)
        }
      }
    } finally {
      this.checking = false
      this.arm()
    }
  }

  private async run(directory: string): Promise<void> {
    const controller = new AbortController()
    const sweep = new RewindSweep(controller.signal)
    this.sweep = { controller, sweep }
    try {
      await this.prune(directory, sweep)
    } finally {
      this.sweep = undefined
      if (controller.signal.aborted && !this.stopped) this.dirty.add(directory)
    }
  }

  dispose(): void {
    this.stopped = true
    clearTimeout(this.timer)
    this.sweep?.controller.abort()
    this.dirty.clear()
  }
}
