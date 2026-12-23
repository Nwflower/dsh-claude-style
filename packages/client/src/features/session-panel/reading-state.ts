/**
 * The reading the panel sections show, scoped to the session it belongs to (D113).
 *
 * A session switch remounts the sections and opens the new session's reading;
 * the reading is kept with the session id that answered it, so a frame between
 * the two never draws the previous session's context or outputs under the new
 * session's title, and a failed first ask shows its failure instead of the old
 * answer.
 */
import type { SessionPanelValue } from '@dsh-claude-style/contracts/session-panel'

/** What one session's reading knows: the host's last folded answer, and whether the last ask failed. */
export interface PanelReading {
  value: SessionPanelValue | null
  failed: boolean
}

/** The reading before the first answer. */
export const EMPTY_READING: PanelReading = { value: null, failed: false }

export interface PanelReadingState {
  session: string
  reading: PanelReading
}

/**
 * The reading for one session: the kept one when it belongs to that session,
 * the empty one otherwise.
 * @param sessionId - the session the panel shows now.
 * @param state - the last kept reading and its session.
 */
export function readingFor(sessionId: string, state: PanelReadingState): PanelReading {
  return state.session === sessionId ? state.reading : EMPTY_READING
}

/** The reading after an answer for the session that asked. */
export function answeredReading(sessionId: string, value: SessionPanelValue): PanelReadingState {
  return { session: sessionId, reading: { value, failed: false } }
}

/** The reading after a failed ask: the same session keeps what it showed, with the failure flag. */
export function failedReading(state: PanelReadingState): PanelReadingState {
  return { session: state.session, reading: { value: state.reading.value, failed: true } }
}

/** Base directory for resolving and opening relative outputs: the execution host's `cwd` when remote, else local `directory`. */
export function outputDirectoryOf(value: SessionPanelValue): string | undefined {
  return value.host?.cwd ?? value.directory ?? undefined
}
