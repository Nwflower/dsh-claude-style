/** Inclusive fork boundaries for message rewind over the host's stored session log. */

export interface ForkBoundaryEvent {
  seq?: number
  type?: string
  data?: { turn?: number }
  surfaceOp?: string
}

/**
 * The closed prefix before a turn opens. A fork ending there inherits only
 * closed turns, so the host adds no synthetic forked closer and the child starts
 * with the history before the removed prompt. Standalone events between the
 * previous turn/end and the next prompt stay in the prefix; the inbox splice
 * that arrives with the next prompt does not.
 *
 * Undefined when no closed turn precedes the target. The host accepts a
 * non-negative stored seq, so the caller falls back to the message boundary for
 * a first turn whose log begins with state events before turn/start.
 */
export function forkBoundaryBeforeTurn(events: readonly ForkBoundaryEvent[], turn: number): number | undefined {
  const start = events.findIndex(event => event.type === 'turn/start' && event.data?.turn === turn)
  if (start <= 0) return undefined
  let boundary = -1
  for (let at = start - 1; at >= 0; at -= 1) {
    if (events[at]?.type === 'turn/end') {
      boundary = at
      break
    }
  }
  if (boundary === -1) return undefined
  for (let at = boundary + 1; at < start; at += 1) {
    const event = events[at]
    if (event === undefined) break
    if (event.type === 'turn/start' || event.type === 'agent/inbox/spliced'
      || (event.type === 'user/message' && event.surfaceOp === 'append')) break
    boundary = at
  }
  const seq = events[boundary]?.seq
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    throw new Error('session rewind: the closed prefix before the target turn has no valid sequence number')
  }
  return seq
}
