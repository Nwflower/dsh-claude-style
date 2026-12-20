/** Inclusive fork boundaries for message rewind over the host's stored session log. */

export interface ForkBoundaryEvent {
  seq?: number
  type?: string
  data?: { turn?: number }
}

/**
 * The last event before a turn opens. A fork ending there inherits only closed
 * turns, so the host adds no synthetic forked closer and the child starts with
 * the exact history before the removed prompt.
 *
 * Undefined means the turn starts at the first stored event: DSH's public fork
 * accepts only non-negative stored seq values, so that empty prefix cannot be expressed.
 */
export function forkBoundaryBeforeTurn(events: readonly ForkBoundaryEvent[], turn: number): number | undefined {
  const start = events.findIndex(event => event.type === 'turn/start' && event.data?.turn === turn)
  if (start <= 0) return undefined
  const seq = events[start - 1]?.seq
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    throw new Error('session rewind: the event before the target turn has no valid sequence number')
  }
  return seq
}
