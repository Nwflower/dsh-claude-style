/** A smoothed gap at or below this keeps a whole-column animation active nearly every frame. */
const DENSE_GROWTH_GAP_MS = 40
/** Consecutive dense gaps needed before the glide stands down, so one tight pair still glides. */
const DENSE_GROWTH_STREAK = 2

/** The stream's smoothed arrival gap, the current run of dense gaps, and whether the glide stands down. */
export interface StreamArrival {
  readonly every: number
  readonly fastGrowths: number
  readonly dense: boolean
}

/** A column that has not streamed yet. */
export const initialStreamArrival: StreamArrival = Object.freeze({ every: 0, fastGrowths: 0, dense: false })

/**
 * Smoothed inter-growth gap and whether it still leaves a frame for the glide to
 * show. The faster of the recent pace and the new gap wins, as the slide's
 * duration already did, so one slow frame in dense output does not restart the
 * whole-column animation; sustained slower output raises the average past the
 * dense threshold and the next growth glides again (D116). Entering dense needs
 * two consecutive gaps so an isolated tight pair after a quiet stretch remains
 * a burst and keeps its glide.
 */
export function nextStreamArrival(previous: StreamArrival, gapMs: number): StreamArrival {
  const every = previous.every === 0 ? gapMs : Math.min(gapMs, previous.every * 0.6 + gapMs * 0.4)
  const fast = every <= DENSE_GROWTH_GAP_MS
  if (previous.dense) {
    if (!fast) return { every, fastGrowths: 0, dense: false }
    return every === previous.every ? previous : { every, fastGrowths: 0, dense: true }
  }
  const fastGrowths = fast ? previous.fastGrowths + 1 : 0
  if (fastGrowths >= DENSE_GROWTH_STREAK) return { every, fastGrowths: 0, dense: true }
  return every === previous.every && fastGrowths === previous.fastGrowths ? previous : { every, fastGrowths, dense: false }
}
