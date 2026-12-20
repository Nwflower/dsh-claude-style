/**
 * Visibility and descending-order invariants for archived session ordering.
 *
 * @capability workspace-archive
 * @features workspace
 * @risk Subagent, side or non-current blank sessions leak into the archive, duplicates survive, or newest-first ordering breaks.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { archivedOrder } from '@dsh-claude-style/client/pure'
import type { HostSessionSummary } from '@dsh-claude-style/contracts/services'

const idArb = fc.stringMatching(/^s-[a-z0-9]{1,8}$/)

test('archivedOrder filters non-primary and foreign blank sessions and sorts newest first', () => {
  fc.assert(fc.property(
    fc.uniqueArray(fc.record({
      id: idArb,
      updatedAt: fc.integer({ min: 0, max: 1e12 }),
      origin: fc.constantFrom<string | undefined>(undefined, 'user', 'subagent', 'side'),
      blank: fc.boolean(),
    }), { selector: entry => entry.id, maxLength: 30 }),
    fc.option(idArb, { nil: null }),
    fc.array(idArb, { maxLength: 10 }),
    (entries, currentId, extraIds) => {
      const byId: Record<string, HostSessionSummary> = {}
      for (const entry of entries) {
        byId[entry.id] = {
          id: entry.id,
          displayTitle: entry.id,
          updatedAt: entry.updatedAt,
          ...(entry.origin !== undefined ? { origin: entry.origin } : {}),
          ...(entry.blank ? { blank: true } : {}),
        }
      }
      const input = [...entries.map(entry => entry.id), ...extraIds]
      const ordered = archivedOrder(input, byId, currentId)
      for (let i = 0; i < ordered.length; i += 1) {
        const summary = byId[ordered[i]]
        expect(summary).toBeDefined()
        expect(summary.origin).not.toBe('subagent')
        expect(summary.origin).not.toBe('side')
        if (summary.blank === true) expect(summary.id).toBe(currentId)
        if (i > 0) expect(byId[ordered[i - 1]].updatedAt ?? 0).toBeGreaterThanOrEqual(summary.updatedAt ?? 0)
      }
    },
  ))
})
