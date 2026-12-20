/**
 * Idempotence, deduplication, cap and multiset-conservation properties for custom typeface lists (D73).
 *
 * @capability typeface
 * @features contracts, settings
 * @risk Unsafe CSS tokens bypass normalization, reordering drops fonts, or duplicate case variants consume stack slots.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { FONT_STACK_MAX } from '@dsh-claude-style/contracts/typeface'
import {
  clampFontStack,
  formatFontFamilyList,
  normalizeFontFamily,
  reorderFontStack,
  toggleFontInStack,
} from '@dsh-claude-style/client/pure'

const safeFamilyArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 -]{0,20}$/)
  .map(name => name.replace(/\s+/g, ' ').trim())
  .filter(name => name.length > 0 && normalizeFontFamily(name) !== '')

test('normalizeFontFamily is idempotent and rejects CSS injection delimiters', () => {
  fc.assert(fc.property(
    fc.string({ maxLength: 80 }),
    (raw) => {
      const once = normalizeFontFamily(raw)
      expect(normalizeFontFamily(once)).toBe(once)
      if (/[;{},()]/.test(raw) || once.length > 64) {
        expect(once).toBe('')
      }
    },
  ))
})

test('clampFontStack is idempotent, capped and case-insensitively unique', () => {
  fc.assert(fc.property(
    fc.array(fc.oneof(safeFamilyArb, fc.string({ maxLength: 30 })), { maxLength: FONT_STACK_MAX * 2 }),
    (raw) => {
      const clamped = clampFontStack(raw)
      expect(clamped.length).toBeLessThanOrEqual(FONT_STACK_MAX)
      expect(clampFontStack(clamped)).toEqual(clamped)
      const lowered = clamped.map(name => name.toLowerCase())
      expect(new Set(lowered).size).toBe(lowered.length)
      expect(formatFontFamilyList(clamped)).not.toContain(';')
    },
  ))
})

test('reorderFontStack conserves elements and toggleFontInStack is involutive below capacity', () => {
  fc.assert(fc.property(
    fc.array(safeFamilyArb, { minLength: 1, maxLength: FONT_STACK_MAX }).map(list => clampFontStack(list)).filter(list => list.length > 0),
    fc.integer({ min: 0, max: FONT_STACK_MAX }),
    fc.integer({ min: 0, max: FONT_STACK_MAX }),
    (list, rawFrom, rawTo) => {
      const from = rawFrom % list.length
      const to = rawTo % list.length
      const moved = reorderFontStack(list, from, to)
      expect(moved).toHaveLength(list.length)
      expect([...moved].sort()).toEqual([...list].sort())
    },
  ))

  fc.assert(fc.property(
    fc.array(safeFamilyArb, { maxLength: Math.max(0, FONT_STACK_MAX - 1) }).map(list => clampFontStack(list)),
    safeFamilyArb,
    (list, candidate) => {
      const lower = candidate.toLowerCase()
      const had = list.some(item => item.toLowerCase() === lower)
      const toggled = toggleFontInStack(list, candidate)
      expect(toggled.length).toBe(had ? list.length - 1 : Math.min(FONT_STACK_MAX, list.length + 1))
      if (!had && list.length < FONT_STACK_MAX) {
        expect(toggleFontInStack(toggled, candidate)).toEqual(list)
      }
    },
  ))
})
