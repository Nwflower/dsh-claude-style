import { writeBodyProperty } from '@dsh-claude-style/engine/body-properties'

/** Parse a stored percentage into a clamped scale factor (`1` on invalid input). */
export function clampedPercentFactor(stored: string, min: number, max: number, positiveOnly = true): number {
  const percent = Math.round(Number.parseFloat(stored))
  if (!Number.isFinite(percent) || (positiveOnly && percent <= 0)) return 1
  return Math.min(max, Math.max(min, percent)) / 100
}

/** Mirror a percentage body attribute into a CSS custom property, clearing at factor `1`. */
export function projectPercentAttribute(attr: string, cssVar: string, factorOf: (stored: string) => number): void {
  const stored = document.body.getAttribute(attr)
  const factor = stored === null ? 1 : factorOf(stored)
  writeBodyProperty(cssVar, factor === 1 ? null : String(factor))
}
