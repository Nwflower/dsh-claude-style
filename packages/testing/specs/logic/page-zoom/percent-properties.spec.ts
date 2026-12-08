/**
 * Clamping, monotonicity and formatting invariants for percentage-backed scale and opacity settings (D73).
 *
 * @capability page-zoom
 * @features settings, contracts
 * @risk Out-of-range or unreadable numeric strings produce zero factors, invert ordering, or emit floating-point tails in mirrored attributes.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import {
  BACKGROUND_OPACITY_MAX,
  BACKGROUND_OPACITY_MIN,
  INTERFACE_FONT_SIZE_MAX,
  INTERFACE_FONT_SIZE_MIN,
  PAGE_ZOOM_MAX,
  PAGE_ZOOM_MIN,
} from '@dsh-claude-style/contracts/prefs'
import {
  backgroundOpacityOf,
  backgroundOpacityPercent,
  interfaceFontSizeOf,
  interfaceFontSizePercent,
  pageZoomOf,
  pageZoomPercent,
  pageZoomText,
} from '@dsh-claude-style/client/pure'

test('pageZoom, interfaceFontSize and backgroundOpacity stay within declared bounds on arbitrary strings', () => {
  fc.assert(fc.property(
    fc.oneof(
      fc.string({ maxLength: 24 }),
      fc.double({ min: -500, max: 1000 }).map(String),
      fc.constantFrom('', 'NaN', 'Infinity', '-Infinity', '0', '-10', '100', '9999'),
    ),
    (raw) => {
      const zoom = pageZoomOf(raw)
      expect(Number.isFinite(zoom)).toBe(true)
      expect(zoom).toBeGreaterThanOrEqual(PAGE_ZOOM_MIN / 100)
      expect(zoom).toBeLessThanOrEqual(PAGE_ZOOM_MAX / 100)
      expect(pageZoomPercent(raw)).toBeGreaterThanOrEqual(PAGE_ZOOM_MIN)
      expect(pageZoomPercent(raw)).toBeLessThanOrEqual(PAGE_ZOOM_MAX)

      const font = interfaceFontSizeOf(raw)
      expect(Number.isFinite(font)).toBe(true)
      expect(font).toBeGreaterThanOrEqual(INTERFACE_FONT_SIZE_MIN / 100)
      expect(font).toBeLessThanOrEqual(INTERFACE_FONT_SIZE_MAX / 100)
      expect(interfaceFontSizePercent(raw)).toBeGreaterThanOrEqual(INTERFACE_FONT_SIZE_MIN)
      expect(interfaceFontSizePercent(raw)).toBeLessThanOrEqual(INTERFACE_FONT_SIZE_MAX)

      const opacity = backgroundOpacityOf(raw)
      expect(Number.isFinite(opacity)).toBe(true)
      expect(opacity).toBeGreaterThanOrEqual(BACKGROUND_OPACITY_MIN / 100)
      expect(opacity).toBeLessThanOrEqual(BACKGROUND_OPACITY_MAX / 100)
      expect(backgroundOpacityPercent(raw)).toBeGreaterThanOrEqual(BACKGROUND_OPACITY_MIN)
      expect(backgroundOpacityPercent(raw)).toBeLessThanOrEqual(BACKGROUND_OPACITY_MAX)
    },
  ))
})

test('percentage readers are monotone over positive finite numbers and pageZoomText omits scientific notation', () => {
  fc.assert(fc.property(
    fc.integer({ min: 1, max: 500 }),
    fc.integer({ min: 1, max: 500 }),
    (first, second) => {
      const low = Math.min(first, second)
      const high = Math.max(first, second)
      expect(pageZoomOf(String(low))).toBeLessThanOrEqual(pageZoomOf(String(high)))
      expect(interfaceFontSizeOf(String(low))).toBeLessThanOrEqual(interfaceFontSizeOf(String(high)))
      expect(backgroundOpacityOf(String(low))).toBeLessThanOrEqual(backgroundOpacityOf(String(high)))
      const text = pageZoomText(pageZoomOf(String(low)))
      expect(/^\d+(?:\.\d{1,2})?$/.test(text)).toBe(true)
    },
  ))
})
