/**
 * Optional Cordis fiber lifecycle helpers shared across host services.
 *
 * Hosts that expose `ctx.fiber.signal` and `ctx.fiber.task()` (Cordis 4.2.2+)
 * cancel in-flight work as soon as unloading begins and delay effect disposal
 * until registered tasks settle. Older hosts fall back to direct execution.
 */
import type { DshContext } from './dsh.js'

/** Return the owning fiber's abort signal when the host provides one. */
export function fiberSignalOf(ctx: DshContext): AbortSignal | undefined {
  const signal = ctx.fiber?.signal
  if (signal === null || typeof signal !== 'object') return undefined
  if (typeof signal.aborted !== 'boolean') return undefined
  return signal
}

/** Combine two optional abort signals without failing when either side is absent. */
export function combineSignals(a: AbortSignal | undefined, b: AbortSignal | undefined): AbortSignal | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return AbortSignal.any([a, b])
}

function isInactiveEffectError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false
  const code = (error as { code?: unknown }).code
  return code === 'INACTIVE_EFFECT' || code === 'NOT_LIVE' || code === 'DISPOSED'
}

/** Run an async job as a tracked fiber task when supported, otherwise invoke directly. */
export function runFiberTask<T>(ctx: DshContext, work: () => Promise<T>): Promise<T> {
  const task = ctx.fiber?.task
  if (typeof task !== 'function') return work()
  return task.call(ctx.fiber, work) as Promise<T>
}

/**
 * Start a tracked background fiber task, returning undefined only when the fiber
 * has already started unloading (`INACTIVE_EFFECT`, `NOT_LIVE`, `DISPOSED`,
 * non-live state, or aborted signal).
 */
export async function tryRunFiberTask<T>(ctx: DshContext, work: () => Promise<T>): Promise<T | undefined> {
  if (fiberSignalOf(ctx)?.aborted === true) return undefined
  if (ctx.fiber?.isLive === false || ctx.fiber?.isDisposed === true) return undefined
  const task = ctx.fiber?.task
  if (typeof task !== 'function') return await work()
  try {
    return await (task.call(ctx.fiber, work) as Promise<T>)
  } catch (error: unknown) {
    // The fiber is already unloading, so background work must not start (D12).
    if (isInactiveEffectError(error)) return undefined
    throw error
  }
}
