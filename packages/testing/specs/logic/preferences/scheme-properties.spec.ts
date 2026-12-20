/**
 * Palette scheme round-trip, neutral-grey OKLch, contrast bounds and preference clamp idempotence (D73, D97).
 *
 * @capability preferences
 * @features settings, contracts, core
 * @risk Editing only text colour drops a preset override, neutral greys acquire phantom OKLch hue, recreating a deleted scheme leaves its id in the tombstone list, or clampPrefs oscillates.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { PALETTE_PRESETS, clampPrefs } from '@dsh-claude-style/contracts/prefs'
import { parsePaletteScheme, serializePaletteScheme } from '@dsh-claude-style/contracts/palette-schemes'
import type { PaletteScheme } from '@dsh-claude-style/contracts/palette-schemes'
import { contrastRatio, linkFromAccent, oklchOf, oklchSeed, preferenceWritePatch, storeSchemePatch, storedSchemes } from '@dsh-claude-style/client/pure'

const hexByte = fc.integer({ min: 0, max: 255 }).map(n => n.toString(16).padStart(2, '0'))
const hexColorArb = fc.tuple(hexByte, hexByte, hexByte).map(([r, g, b]) => `#${r}${g}${b}`)
const slugArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,14}$/).filter(id => !(PALETTE_PRESETS as readonly string[]).includes(id))

test('parsePaletteScheme and serializePaletteScheme round-trip canonically', () => {
  const pairArb = fc.option(
    fc.record({
      light: fc.option(hexColorArb, { nil: undefined }),
      dark: fc.option(hexColorArb, { nil: undefined }),
    }).filter(pair => pair.light !== undefined || pair.dark !== undefined),
    { nil: undefined },
  )
  fc.assert(fc.property(
    slugArb,
    fc.stringMatching(/^[A-Za-z0-9 ]{1,20}$/).map(s => s.trim()).filter(s => s.length > 0),
    fc.constantFrom(...PALETTE_PRESETS),
    fc.option(hexColorArb, { nil: undefined }),
    pairArb,
    pairArb,
    (id, name, base, accent, background, text) => {
      const scheme: PaletteScheme = { id, name, base }
      if (accent !== undefined) scheme.accent = accent
      if (background !== undefined) scheme.background = background
      if (text !== undefined) scheme.text = text
      const first = serializePaletteScheme(scheme)
      const parsed = parsePaletteScheme(first, PALETTE_PRESETS)
      expect(serializePaletteScheme(parsed)).toBe(first)
    },
  ))
})

test('storeSchemePatch preserves a preset override carrying only a text colour and drops an empty override', () => {
  fc.assert(fc.property(
    fc.constantFrom(...PALETTE_PRESETS),
    hexColorArb,
    (preset, colour) => {
      const basePrefs = clampPrefs({})
      const kept = clampPrefs({ ...basePrefs, ...storeSchemePatch(basePrefs, { id: preset, name: '', base: preset, text: { light: colour } }) })
      expect(storedSchemes(kept).some(entry => entry.id === preset && entry.text?.light === colour)).toBe(true)

      const dropped = clampPrefs({ ...kept, ...storeSchemePatch(kept, { id: preset, name: '', base: preset }) })
      expect(storedSchemes(dropped).some(entry => entry.id === preset)).toBe(false)
    },
  ))
})

test('pure neutral greys resolve to exact zero OKLch chroma and zero hue', () => {
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 255 }),
    (channel) => {
      const part = channel.toString(16).padStart(2, '0')
      const hex = `#${part}${part}${part}`
      const color = oklchOf(hex)
      expect(color.c).toBe(0)
      expect(color.h).toBe(0)
      expect(oklchSeed(hex)).toMatch(/^oklch\([0-9.]+ 0 0\)$/)
    },
  ))
})

test('contrastRatio is symmetric, reflexive at 1 and bounded in [1, 21]; linkFromAccent emits valid hex', () => {
  fc.assert(fc.property(
    hexColorArb,
    hexColorArb,
    fc.constantFrom<'light' | 'dark'>('light', 'dark'),
    (first, second, mode) => {
      const forward = contrastRatio(first, second)
      const backward = contrastRatio(second, first)
      expect(forward).toBeCloseTo(backward, 10)
      expect(forward).toBeGreaterThanOrEqual(1)
      expect(forward).toBeLessThanOrEqual(21.0001)
      expect(contrastRatio(first, first)).toBeCloseTo(1, 10)
      expect(linkFromAccent(first, mode)).toMatch(/^#[0-9a-f]{6}$/)
    },
  ))
})

test('clampPrefs is idempotent on arbitrary raw objects and preferenceWritePatch drops resurrected ids from deleted lists', () => {
  fc.assert(fc.property(
    fc.dictionary(fc.string({ maxLength: 20 }), fc.anything({ maxDepth: 2 })),
    (raw) => {
      const once = clampPrefs(raw)
      expect(clampPrefs(once)).toEqual(once)
    },
  ))
  const record = serializePaletteScheme({ id: 'reborn-one', name: 'Reborn', base: 'claude', accent: '#123456' })
  const patch = preferenceWritePatch({ paletteSchemes: [record] })
  expect(patch.paletteSchemeDeleted).not.toContain('reborn-one')
})
