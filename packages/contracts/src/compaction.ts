/**
 * Where automatic compaction fires, and what a manual request answers (D118).
 *
 * The compaction seam's `/compact` command and its step-boundary listener share one
 * policy: the backend fires at a fraction of the model's window, and never past the
 * room left after the request's own output reservation and the policy's headroom.
 * The rail states the same figure so a reader sees the distance the host works to,
 * and it is computed here rather than inside either half so a spec can pin it.
 */

/** The policy members the pressure threshold is made of. */
export interface CompactionPolicy {
  /** Fraction of the window pressure is measured against; the backend defaults to 0.8. */
  thresholdRatio?: unknown
  /** Room kept beyond the output reservation; the backend defaults to 65536 tokens. */
  headroomTokens?: unknown
  /** Output tokens one request reserves, used when the request states none. */
  maxTokens?: unknown
}

/** Everything the arithmetic needs from one session. */
export interface CompactionInputs {
  /** The route's context window in tokens. */
  contextWindow?: unknown
  /** Output tokens the latest request reserved for itself. */
  reservedOutput?: unknown
  /** The backend's policy for the routed model, or null when it states none. */
  policy?: CompactionPolicy | null
  /**
   * Whether to deduct the request's output reservation from the pressure budget.
   * Earlier compaction engines deduct it; DSH 0.4.0-alpha.1+ compares against `window - headroom`.
   */
  deductReservedOutput?: boolean
}

const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

const nonNegative = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

/**
 * The tokens a session may hold before automatic compaction runs.
 *
 * @param inputs - the window, the request's own output reservation, and the policy.
 * @returns the threshold in tokens, or null when the host states no usable policy
 *   (no ratio, no window, or a reservation that leaves no pressure budget).
 */
export function compactionThreshold(inputs: CompactionInputs): number | null {
  const window = positive(inputs.contextWindow)
  const ratio = positive(inputs.policy?.thresholdRatio)
  if (window === null || ratio === null || ratio > 1) return null
  const headroom = nonNegative(inputs.policy?.headroomTokens) ?? 0
  let reserved = 0
  if (inputs.deductReservedOutput !== false) {
    reserved = nonNegative(inputs.reservedOutput) ?? nonNegative(inputs.policy?.maxTokens) ?? 0
  }
  const pressureBudget = window - reserved - headroom
  if (pressureBudget <= 0) return null
  return Math.floor(Math.min(window * ratio, pressureBudget))
}

/** What stopped a manual compaction, in the terms the rail can name itself. */
export type CompactionFailure =
  /** The session has no live agent to compact. */
  | 'no-agent'
  /** The host could not dispatch the compaction command for this agent. */
  | 'unavailable'

/** The compact route's answer. */
export interface PanelCompactAnswer {
  ok?: boolean
  /** What stopped the request, when the rail can name it without the host's words. */
  code?: CompactionFailure
  /** The host's own sentence about the attempt, when it answered with one. */
  text?: string
  error?: string
}

/**
 * The policy the host's compaction backend states when it states none: 80% of the
 * window, with 64 Ki tokens kept free beyond the request's own output reservation.
 *
 * For an isolated backend, use these defaults only when the receiving agent
 * has a registered /compact command (D118).
 */
export const DEFAULT_COMPACTION_POLICY: CompactionPolicy = { thresholdRatio: 0.8, headroomTokens: 65_536 }

/**
 * The default policy shipped by DSH 0.4.0-alpha.1+ (`compaction-basic`): 90% of
 * the window, keeping 32 Ki tokens free without deducting the request's output reservation.
 */
export const CURRENT_COMPACTION_POLICY: CompactionPolicy = { thresholdRatio: 0.9, headroomTokens: 32_768 }
