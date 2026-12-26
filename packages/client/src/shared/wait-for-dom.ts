import { subscribeMutations } from '@dsh-claude-style/engine/bus'

/** D40: one bounded subscription per pending interaction. The host can commit
 * synchronously, after the click returns, or across several mutation batches. */
export function waitForDom<T>(options: {
  read(): T | null
  ready(value: T): void
  timeoutMs: number
  onTimeout(): void
  attributeFilter?: string[]
  beforePaint?: boolean
}) {
  let active = true
  const stop = subscribeMutations(document.body, {
    subtree: true, childList: true,
    attributeFilter: options.attributeFilter,
    beforePaint: options.beforePaint,
  }, check)
  const timer = window.setTimeout(() => {
    cancel()
    options.onTimeout()
  }, options.timeoutMs)

  function cancel() {
    if (!active) return
    active = false
    window.clearTimeout(timer)
    stop()
  }

  function check() {
    if (!active) return
    const value = options.read()
    if (value === null) return
    cancel()
    options.ready(value)
  }

  // Let callers retain the cancellation handle before even a synchronous hit.
  queueMicrotask(check)
  return cancel
}
