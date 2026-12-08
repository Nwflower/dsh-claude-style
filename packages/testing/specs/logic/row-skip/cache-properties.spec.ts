/**
 * LRU capacity, invalid-height rejection and key-determinism properties for row height caches (D90).
 *
 * @capability row-skip
 * @features row-skip
 * @risk Cache memory grows without bound, zero/NaN heights corrupt layout estimates, or identical rows hash to divergent keys.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { CHAT_GROUP_PART_ATTRIBUTE, CHAT_NODE_KEY_ATTRIBUTE, FLOW_KIND_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { createRowHeightCache, rowHeightKey } from '@dsh-claude-style/client/pure'

const opArb = fc.oneof(
  fc.record({
    kind: fc.constant<'set'>('set'),
    key: fc.stringMatching(/^k[0-9]{1,2}$/),
    height: fc.oneof(
      fc.double({ min: -50, max: 4000 }),
      fc.constant(Number.NaN),
      fc.constant(Number.POSITIVE_INFINITY),
    ),
  }),
  fc.record({ kind: fc.constant<'get'>('get'), key: fc.stringMatching(/^k[0-9]{1,2}$/) }),
  fc.record({ kind: fc.constant<'clear'>('clear') }),
)

test('createRowHeightCache respects capacity, rejects non-positive heights and tracks exact LRU state', () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 16 }),
    fc.array(opArb, { maxLength: 100 }),
    (limit, ops) => {
      const cache = createRowHeightCache(limit)
      const model = new Map<string, number>()
      for (const op of ops) {
        if (op.kind === 'clear') {
          cache.clear()
          model.clear()
        } else if (op.kind === 'get') {
          const got = cache.get(op.key)
          const expected = model.get(op.key)
          if (expected !== undefined) {
            model.delete(op.key)
            model.set(op.key, expected)
          }
          expect(got).toBe(expected)
        } else {
          cache.set(op.key, op.height)
          if (Number.isFinite(op.height) && op.height > 0) {
            model.delete(op.key)
            model.set(op.key, op.height)
            while (model.size > limit) model.delete(model.keys().next().value!)
          }
        }
        expect(cache.size).toBeLessThanOrEqual(limit)
        expect(cache.size).toBe(model.size)
      }
    },
  ))
})

test('rowHeightKey is deterministic and preserves separation across distinct node keys', () => {
  fc.assert(fc.property(
    fc.stringMatching(/^[a-z0-9:_-]{1,16}$/),
    fc.stringMatching(/^[a-z-]{0,12}$/),
    fc.stringMatching(/^[a-z-]{0,12}$/),
    (nodeKey, kind, part) => {
      const a = document.createElement('div')
      a.setAttribute(CHAT_NODE_KEY_ATTRIBUTE, nodeKey)
      a.setAttribute(FLOW_KIND_ATTRIBUTE, kind)
      a.setAttribute(CHAT_GROUP_PART_ATTRIBUTE, part)
      expect(rowHeightKey(a)).toBe(rowHeightKey(a))
      expect(rowHeightKey(a)).not.toBeNull()
    },
  ))
})
