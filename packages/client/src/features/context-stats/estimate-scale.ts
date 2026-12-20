/* Recent settled-token ratios calibrate estimates across tokenizers. The median rejects outlier
   steps; settlements below RATIO_FLOOR are too small to provide a useful sample. */

export const SCALE_MIN = 0.9
export const SCALE_MAX = 1.1

/**
 * The intentional under-estimate the streaming growth figure is written at (D103). The
 * base estimator is fitted accurate for the detail panel; the live streaming figure
 * carries this separate factor so it grows up toward the settlement rather than
 * overshooting and retreating. It scales the written figure only — the settlement ratio
 * that learns SCALE_MIN..SCALE_MAX reads the unfactored estimate, so this never feeds
 * back into calibration. Tunable independently of the base accuracy.
 */
export const STREAM_UNDERESTIMATE = 0.95

const SAMPLE_COUNT = 20
const RATIO_FLOOR = 40

function median(samples: readonly number[]) {
  const ordered = [...samples].sort((left, right) => left - right)
  const middle = ordered.length >> 1
  return ordered.length % 2 === 0 ? (ordered[middle - 1] + ordered[middle]) / 2 : ordered[middle]
}

export function estimateScale(samples: readonly number[]) {
  if (samples.length === 0) return 1
  const mid = median(samples)
  if (!Number.isFinite(mid) || mid <= 0) return 1
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, 1 / mid))
}

export function recordSettlement(samples: readonly number[], estimated: number, settled: number) {
  if (!Number.isFinite(estimated) || !Number.isFinite(settled) || estimated <= 0 || settled < RATIO_FLOOR) return samples
  const next = [...samples, estimated / settled]
  return next.length <= SAMPLE_COUNT ? next : next.slice(next.length - SAMPLE_COUNT)
}
