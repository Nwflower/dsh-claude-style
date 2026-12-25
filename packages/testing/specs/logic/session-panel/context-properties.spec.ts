/**
 * Conservation, ordering and formatting invariants for session-panel context rows (D104, D113).
 *
 * @capability session-panel
 * @features session-panel
 * @risk Rounded context legend rows disagree with total used occupancy, sort out of order, or format non-finite strings.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import type { PanelContext, PanelContextKind } from '@dsh-claude-style/contracts/session-panel'
import { COMPACT_OFFER_SHARE, compactOffer, contextOverview, contextRows, formatCompactTokens, formatUnitTokens } from '@dsh-claude-style/client/pure'

const ALL_KINDS: readonly PanelContextKind[] = [
  'system', 'tools', 'mcp', 'skills', 'conversation', 'reasoning', 'tool-call', 'tool-result', 'attachment', 'injection',
]

test('contextRows conserve used occupancy, sort descending and keep shares finite', () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 500_000 }),
    fc.integer({ min: 1, max: 1_000_000 }),
    fc.array(fc.record({
      kind: fc.constantFrom(...ALL_KINDS),
      tokens: fc.integer({ min: 0, max: 200_000 }),
    }), { minLength: 1, maxLength: 10 }),
    (used, extraWindow, rawParts) => {
      const seen = new Set<PanelContextKind>()
      const parts = rawParts.filter(part => {
        if (part.tokens <= 0 || seen.has(part.kind)) return false
        seen.add(part.kind)
        return true
      })
      if (parts.length === 0) return
      const context: PanelContext = { used, window: used + extraWindow, parts }
      const rows = contextRows(context)
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.reduce((sum, row) => sum + row.tokens, 0)).toBe(used)
      for (let i = 0; i < rows.length; i += 1) {
        expect(rows[i].tokens).toBeGreaterThanOrEqual(0)
        expect(Number.isFinite(rows[i].share)).toBe(true)
        expect(rows[i].share).toBeGreaterThanOrEqual(0)
        if (i > 0) expect(rows[i - 1].tokens).toBeGreaterThanOrEqual(rows[i].tokens)
      }
    },
  ))
})

test('compactOffer threshold boundary and token formatters remain finite', () => {
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 2_000_000 }),
    fc.integer({ min: 1, max: 2_000_000 }),
    fc.integer({ min: 1, max: 2_000_000 }),
    (used, window, thresholdTokens) => {
      const context: PanelContext = { used, window, parts: [], compaction: { thresholdTokens, manual: true } }
      const overview = contextOverview(context, null)
      if (overview !== null) {
        const offer = compactOffer(context, overview)
        const expected = thresholdTokens - overview.used <= overview.window * COMPACT_OFFER_SHARE
        expect(offer !== null).toBe(expected)
      }
      for (const formatted of [formatCompactTokens(used), formatUnitTokens(used)]) {
        expect(formatted).not.toContain('NaN')
        expect(formatted).not.toContain('Infinity')
        expect(formatted.length).toBeGreaterThan(0)
      }
    },
  ))
})
