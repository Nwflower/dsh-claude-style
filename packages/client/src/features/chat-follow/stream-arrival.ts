/** A smoothed gap at or below this keeps a whole-column animation active nearly every frame. */
const DENSE_GROWTH_GAP_MS = 40
/** A single gap at least this long is a real pause, rather than the jitter of a loaded frame, and ends dense delivery at once. */
const DENSE_PAUSE_GAP_MS = 100
/** Consecutive dense gaps needed before the glide stands down, so one tight pair still glides. */
const DENSE_GROWTH_STREAK = 2
/** Consecutive slow gaps needed before dense delivery hands the glide back, so one stalled frame does not restart the whole-column animation. */
const DENSE_RECOVERY_STREAK = 2

/** The stream's smoothed arrival gap, the current run of dense or slow gaps, and whether the glide stands down. */
export interface StreamArrival {
  readonly every: number
  readonly fastGrowths: number
  readonly slowGrowths: number
  readonly dense: boolean
}

/** A column that has not streamed yet. */
export const initialStreamArrival: StreamArrival = Object.freeze({ every: 0, fastGrowths: 0, slowGrowths: 0, dense: false })

/**
 * Smoothed inter-growth gap and whether it still leaves a frame for the glide to
 * show. The faster of the recent pace and the new gap wins, as the slide's
 * duration already did. Dense delivery needs two consecutive dense gaps to
 * start, tolerates an isolated stalled frame, and hands the glide back only
 * after two consecutive slow gaps or one clear pause (D116).
 */
export function nextStreamArrival(previous: StreamArrival, gapMs: number): StreamArrival {
  const every = previous.every === 0 ? gapMs : Math.min(gapMs, previous.every * 0.6 + gapMs * 0.4)
  const fast = every <= DENSE_GROWTH_GAP_MS
  if (previous.dense) {
    if (gapMs >= DENSE_PAUSE_GAP_MS) return { every, fastGrowths: 0, slowGrowths: 0, dense: false }
    if (gapMs <= DENSE_GROWTH_GAP_MS) return every === previous.every && previous.slowGrowths === 0 ? previous : { every, fastGrowths: 0, slowGrowths: 0, dense: true }
    const slowGrowths = previous.slowGrowths + 1
    if (slowGrowths >= DENSE_RECOVERY_STREAK) return { every, fastGrowths: 0, slowGrowths: 0, dense: false }
    return { every, fastGrowths: 0, slowGrowths, dense: true }
  }
  const fastGrowths = fast ? previous.fastGrowths + 1 : 0
  if (fastGrowths >= DENSE_GROWTH_STREAK) return { every, fastGrowths: 0, slowGrowths: 0, dense: true }
  return every === previous.every && fastGrowths === previous.fastGrowths ? previous : { every, fastGrowths, slowGrowths: 0, dense: false }
}
