/** Tracks serialized workshop saves so a superseded failure cannot hide behind a later success. */
export interface EditSync {
  /** Start one save and return its ticket. */
  begin(): number
  /** Record a rejected save; true when no newer save has started. */
  rejected(ticket: number): boolean
  /** Finish a successful save: stale, fully saved, or saved after an earlier failure. */
  settled(ticket: number): 'stale' | 'saved' | 'failed'
  /** Finish the latest save's catalogue recovery and clear its failure. */
  recovered(ticket: number): boolean
}

export function createEditSync(): EditSync {
  let revision = 0
  let failed = false
  return {
    begin() {
      revision += 1
      return revision
    },
    rejected(ticket) {
      failed = true
      return ticket === revision
    },
    settled(ticket) {
      if (ticket !== revision) return 'stale'
      const outcome = failed ? 'failed' : 'saved'
      failed = false
      return outcome
    },
    recovered(ticket) {
      if (ticket !== revision) return false
      failed = false
      return true
    },
  }
}
