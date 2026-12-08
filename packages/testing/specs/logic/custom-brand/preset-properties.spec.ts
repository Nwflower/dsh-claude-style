/**
 * Record helpers and branding preset normalization, asset slot and id allocation properties (D73, D97).
 *
 * @capability custom-brand
 * @features brand, contracts
 * @risk Duplicate preset ids slip through normalization, generated ids collide, or shared record helpers drop entries or exceed record limits.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { BRANDING_PRESET_LIMIT, parseBrandingPreset, serializeBrandingPreset } from '@dsh-claude-style/contracts/branding-presets'
import type { BrandingAppearance, BrandingPreset } from '@dsh-claude-style/contracts/branding-presets'
import { nextRecordId, removeRecord, upsertRecord } from '@dsh-claude-style/contracts/records'
import { brandingAsset, normalizeBrandingPresets, withBrandingAsset } from '@dsh-claude-style/client/pure'

const slugArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/)
const refArb = fc.stringMatching(/^[a-z0-9_-]{1,10}$/).map(name => `./branding/${name}.svg`)

test('withBrandingAsset updates only the addressed kind and appearance slot', () => {
  fc.assert(fc.property(
    slugArb,
    fc.constantFrom<'mark' | 'wordmark'>('mark', 'wordmark'),
    fc.constantFrom<BrandingAppearance>('light', 'dark'),
    refArb,
    refArb,
    (id, kind, appearance, firstRef, secondRef) => {
      const otherKind = kind === 'mark' ? 'wordmark' : 'mark'
      const otherAppearance: BrandingAppearance = appearance === 'light' ? 'dark' : 'light'
      const base: BrandingPreset = { id, name: 'Test' }
      const seeded = withBrandingAsset(withBrandingAsset(base, otherKind, appearance, firstRef), kind, otherAppearance, firstRef)
      const updated = withBrandingAsset(seeded, kind, appearance, secondRef)
      expect(brandingAsset(updated, kind, appearance)).toBe(secondRef)
      expect(brandingAsset(updated, kind, otherAppearance)).toBe(firstRef)
      expect(brandingAsset(updated, otherKind, appearance)).toBe(firstRef)
    },
  ))
})

test('normalizeBrandingPresets deduplicates ids and rejects parent-directory traversal references', () => {
  fc.assert(fc.property(
    fc.array(slugArb, { maxLength: 12 }),
    (ids) => {
      const raw = ids.map(id => serializeBrandingPreset({ id, name: id }))
      const normalized = normalizeBrandingPresets([...raw, JSON.stringify({ id: 'bad-path', name: 'Bad', mark: '../escape.svg' })])
      const unique = new Set(ids)
      expect(normalized.entries).toHaveLength(unique.size)
      expect(normalized.entries.map(entry => parseBrandingPreset(entry).id)).toEqual([...unique])
      expect(normalized.problems.length).toBeGreaterThanOrEqual(1)
    },
  ))
})

test('nextRecordId, upsertRecord and removeRecord preserve uniqueness, ordering and cap', () => {
  const readId = (entry: string) => entry.split(':')[0]
  fc.assert(fc.property(
    fc.uniqueArray(fc.integer({ min: 1, max: 30 }), { maxLength: 10 }),
    (nums) => {
      let list = nums.map(n => `preset-${n}:v1`)
      const fresh = nextRecordId(list, 'preset', readId)
      expect(list.some(entry => readId(entry) === fresh)).toBe(false)
      list = upsertRecord(list, fresh, `${fresh}:v1`, readId, BRANDING_PRESET_LIMIT, 'limit')
      expect(list.at(-1)).toBe(`${fresh}:v1`)
      list = upsertRecord(list, fresh, `${fresh}:v2`, readId, BRANDING_PRESET_LIMIT, 'limit')
      expect(list.filter(entry => readId(entry) === fresh)).toEqual([`${fresh}:v2`])
      list = removeRecord(list, fresh, readId)
      expect(list.some(entry => readId(entry) === fresh)).toBe(false)
    },
  ))
})
