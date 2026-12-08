/**
 * Conservation, surrogate safety and scale-factor bounds for token estimation (D104).
 *
 * @capability context-stats
 * @features session-panel, context-stats, contracts
 * @risk Message part totals drift from messageTokens, lone surrogates swallow following characters, or non-finite samples poison the live stream scale with NaN.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { messageBlockParts, messageTokens, textTokens } from '@dsh-claude-style/contracts/tokens'
import { estimateScale, recordSettlement } from '@dsh-claude-style/client/pure'

const blockArb = fc.oneof(
  fc.record({ type: fc.constant('text'), text: fc.string({ maxLength: 80 }) }),
  fc.record({ type: fc.constant('reasoning'), text: fc.string({ maxLength: 80 }) }),
  fc.record({
    type: fc.constant('tool-call'),
    name: fc.string({ maxLength: 20 }),
    arguments: fc.string({ maxLength: 80 }),
  }),
  fc.record({
    type: fc.constant('image'),
    attachment: fc.record({
      attachmentId: fc.string({ minLength: 1, maxLength: 12 }),
      bytes: fc.integer({ min: 0, max: 1_000_000 }),
      width: fc.integer({ min: 1, max: 4096 }),
      height: fc.integer({ min: 1, max: 4096 }),
    }),
  }),
  fc.record({ type: fc.constant('custom'), payload: fc.string({ maxLength: 40 }) }),
)

test('messageBlockParts sum strictly equals messageTokens and every part is a non-negative integer', () => {
  fc.assert(fc.property(
    fc.array(blockArb, { maxLength: 20 }),
    (content) => {
      const message = { content }
      const parts = messageBlockParts(message)
      const values = [parts.text, parts.reasoning, parts.toolCall, parts.attachment, parts.other]
      for (const value of values) {
        expect(Number.isInteger(value)).toBe(true)
        expect(value).toBeGreaterThanOrEqual(0)
      }
      expect(values.reduce((sum, value) => sum + value, 0)).toBe(messageTokens(message))
    },
  ))
})

test('textTokens is finite, non-negative and lone high surrogates never swallow following ASCII text', () => {
  fc.assert(fc.property(
    fc.array(fc.string({ maxLength: 60 }), { maxLength: 8 }),
    (runs) => {
      const total = textTokens(runs)
      expect(Number.isFinite(total)).toBe(true)
      expect(total).toBeGreaterThanOrEqual(0)
    },
  ))
  fc.assert(fc.property(
    fc.stringMatching(/^[a-zA-Z0-9]{1,20}$/),
    fc.integer({ min: 0xd800, max: 0xdbff }),
    (suffix, highCode) => {
      const high = String.fromCharCode(highCode)
      expect(textTokens([high + suffix])).toBeGreaterThan(textTokens([suffix]))
    },
  ))
})

test('estimateScale and recordSettlement remain finite within [0.9, 1.1] under arbitrary numeric inputs', () => {
  const numArb = fc.oneof(
    fc.double({ min: -1e6, max: 1e6 }),
    fc.constant(Number.NaN),
    fc.constant(Number.POSITIVE_INFINITY),
    fc.constant(Number.NEGATIVE_INFINITY),
  )
  fc.assert(fc.property(
    fc.array(fc.tuple(numArb, numArb), { maxLength: 30 }),
    (pairs) => {
      const samples: number[] = []
      for (const [estimated, settled] of pairs) {
        recordSettlement(samples, estimated, settled)
        const scale = estimateScale(samples)
        expect(Number.isFinite(scale)).toBe(true)
        expect(scale).toBeGreaterThanOrEqual(0.9)
        expect(scale).toBeLessThanOrEqual(1.1)
      }
    },
  ))
})
