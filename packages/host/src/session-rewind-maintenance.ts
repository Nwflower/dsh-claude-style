/**
 * D111. Quota sweeps, kept off the turn queue.
 *
 * A sweep deletes objects a new snapshot may be about to reuse, so the two never
 * overlap. Recording has the right of way: work that arrives during a sweep stops
 * it at its next step, and the directory is swept again once the recorders rest.
 */
export class RewindMaintenance {
  private readonly dirty = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private sweep: AbortController | null = null
  private sweeping: Promise<void> = Promise.resolve()
  private users = 0
  private stopped = false
  private checking = false

  constructor(
    private readonly overQuota: (directory: string) => Promise<boolean>,
    /** Must return soon after `signal` aborts, keeping what it has finished. */
    private readonly prune: (directory: string, signal: AbortSignal) => Promise<void>,
    private readonly report: (error: unknown) => void,
    private readonly restMs = 60_000,
  ) {}

  async use<T>(work: () => Promise<T>): Promise<T> {
    this.users++
    try {
      this.sweep?.abort()
      await this.sweeping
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
          // An ordinary size scan can run alongside recorders; only deletion needs a stable root set.
          if (!await this.overQuota(directory) || this.stopped) continue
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
    const sweep = new AbortController()
    this.sweep = sweep
    // Isolate a failed sweep from the tools waiting for it (D12).
    this.sweeping = this.prune(directory, sweep.signal).catch(this.report)
    await this.sweeping
    this.sweep = null
    if (sweep.signal.aborted) this.dirty.add(directory)
  }

  dispose(): void {
    this.stopped = true
    clearTimeout(this.timer)
    this.sweep?.abort()
    this.dirty.clear()
  }
}
