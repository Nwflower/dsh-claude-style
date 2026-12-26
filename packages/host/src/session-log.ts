import { PACKAGE_NAME } from '@dsh-claude-style/contracts/package'
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { readEvents } from '@dsh-claude-style/engine/node/session-events'

/** Closed sessions stay fresh while the host reports changes through session/event. */
export const CLOSED_SESSION_TTL_MS = 5 * 60_000

// Engine modules are inlined per host entry (D73). Keep this table in one host
// module so simultaneous usage, search and cost folds can share a live read.
const reads = new WeakMap<DshContext, Map<string, { seq: number, work: Promise<unknown[] | null> }>>()

export function readSessionLog<T>(ctx: DshContext, id: string, seq: number | null, label: string): Promise<T[] | null> {
  // Without a live cursor there is no common revision across consumers.
  if (seq === null) return readEvents<T>(ctx, PACKAGE_NAME, id, label)
  let pending = reads.get(ctx)
  if (!pending) {
    pending = new Map()
    reads.set(ctx, pending)
  }
  const held = pending.get(id)
  if (held?.seq === seq) return held.work as Promise<T[] | null>
  const work = readEvents<T>(ctx, PACKAGE_NAME, id, label).finally(() => {
    if (pending.get(id)?.work === work) pending.delete(id)
  })
  pending.set(id, { seq, work })
  return work
}

/** Count-bounded folds and character-budgeted search caches share Map insertion order. */
export function remember<T>(map: Map<string, T>, id: string, value: T, limit = Infinity) {
  map.delete(id)
  map.set(id, value)
  if (map.size > limit) map.delete(map.keys().next().value!)
  return value
}
