/**
 * Strict weak ordering and tier-separation invariants for model sorting (D5, D79).
 *
 * @capability model-picker
 * @features model
 * @risk A non-transitive comparator scrambles model lists differently across engines or interleaves unbranded entries ahead of recognised vendors.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { MODEL_COPY_DOCUMENT, byModelId, indexModelCopy, modelComparator, resolveModelBrand } from '@dsh-claude-style/client/pure'
import type { HostModelEntry } from '@dsh-claude-style/contracts/services'

const copyIndex = indexModelCopy(MODEL_COPY_DOCUMENT)
const brandOf = (id: unknown, name: unknown) => resolveModelBrand(copyIndex, id, name)
const compare = modelComparator(brandOf)

const modelEntryArb = fc.oneof(
  fc.constantFrom<HostModelEntry>(
    { id: 'anthropic/claude-opus-4-6', name: 'Claude Opus 4.6' },
    { id: 'anthropic/claude-sonnet-4-6', name: 'Claude Sonnet 4.6' },
    { id: 'anthropic/claude-haiku-4-5', name: 'Claude Haiku 4.5' },
    { id: 'openai/gpt-5', name: 'GPT-5' },
    { id: 'openai/o3-mini', name: 'o3-mini' },
    { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat' },
    { id: 'deepseek/deepseek-reasoner', name: 'DeepSeek R1' },
    { id: 'google/gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
    { id: 'moonshot/kimi-k2', name: 'Kimi K2' },
  ),
  fc.record<HostModelEntry>({
    id: fc.stringMatching(/^[a-z0-9._/-]{1,24}$/),
    name: fc.stringMatching(/^[A-Za-z0-9 .-]{1,24}$/),
  }),
)

const signOf = (value: number) => (value > 0 ? 1 : value < 0 ? -1 : 0)

test('modelComparator and byModelId satisfy strict weak ordering axioms', () => {
  fc.assert(fc.property(
    modelEntryArb,
    modelEntryArb,
    modelEntryArb,
    (a, b, c) => {
      expect(compare(a, a)).toBe(0)
      expect(signOf(compare(a, b))).toBe(-signOf(compare(b, a)) + 0)
      if (compare(a, b) <= 0 && compare(b, c) <= 0) {
        expect(compare(a, c)).toBeLessThanOrEqual(0)
      }
      expect(byModelId(a, a)).toBe(0)
      expect(signOf(byModelId(a, b))).toBe(-signOf(byModelId(b, a)) + 0)
    },
  ))
})

test('every recognised brand row sorts before every unbranded row', () => {
  fc.assert(fc.property(
    fc.array(modelEntryArb, { maxLength: 25 }),
    (rows) => {
      const sorted = rows.slice().sort(compare)
      let sawUnbranded = false
      for (const row of sorted) {
        const recognised = brandOf(row.id, row.name) !== null
        if (!recognised) sawUnbranded = true
        else expect(sawUnbranded).toBe(false)
      }
    },
  ))
})
