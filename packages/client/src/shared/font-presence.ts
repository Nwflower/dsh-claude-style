/**
 * Whether a font family really resolves on this page (D75): the browser offers
 * no truthful "is it installed" answer — `document.fonts.check` reports true for
 * a family nothing declares. When the requested family draws the probe,
 * changing the fallback leaves its advance unchanged.
 */

/** What is drawn: every Latin letter and digit, where the faces' advances differ most. */
const PROBE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

/** The probe's size in pixels: large enough that sub-pixel rounding cannot hide a difference. */
const PROBE_SIZE = 48

/** A measuring canvas, kept for the page's life; a canvas lays nothing out. */
let context: CanvasRenderingContext2D | null = null

/** The advance of the probe in one stack, in the canvas's own units. */
function advance(names: readonly string[], fallback: string) {
  if (context === null) {
    const canvas = document.createElement('canvas')
    const drawn = canvas.getContext('2d')
    if (drawn === null) throw new Error('font presence: the page offers no 2d canvas to measure with')
    context = drawn
  }
  // A family name with a space is quoted, as CSS needs; a single word is left as
  // it is, so a generic family ('serif') still names the generic it is.
  const list = names.map((name) => name.includes(' ') ? `"${name}"` : name).join(', ')
  context.font = `${PROBE_SIZE}px ${list}, ${fallback}`
  return context.measureText(PROBE).width
}

export function familyResolves(names: readonly string[]): boolean {
  // Some Windows locales give monospace and serif identical Latin advances.
  const width = advance(names, 'monospace')
  return width === advance(names, 'serif') && width === advance(names, 'system-ui')
}
