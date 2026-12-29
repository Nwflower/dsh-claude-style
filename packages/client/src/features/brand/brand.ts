import { BRAND_DEFAULT_PRESETS, BRAND_INK_ATTR, BRAND_INK_ORIGINAL, CUSTOM_EDGES_ATTR, CUSTOM_MARK_ATTR, CUSTOM_MARK_NONE_ATTR, CUSTOM_PALETTE_ATTR, CUSTOM_TINT_ATTR, CUSTOM_WORD_ATTR, CUSTOM_WORD_IMAGE, CUSTOM_WORD_TEXT } from '../../constants'
import { writeBodyProperty } from '@dsh-claude-style/engine/body-properties'
import { readPrefs, subscribePrefs } from '../../core/prefs'
import { accentInk } from '../../shared/contrast'
import { activeScheme } from '../../shared/palette-scheme'
import { oklchSeed } from '../../shared/palette-colours'
import { loadBrandImages, readBrandImages, resetBrandImages, subscribeBrandImages } from '../../shared/custom-brand'
import { brandingInkOf, brandInkColour } from '../../shared/branding-presets'
import type { HostContext } from '@dsh-claude-style/engine/host'
import { installBrandSlots } from './brand-slots'
import { installHeroBrandMark } from './hero-brand-mark'
import { BRAND_PROPERTIES, cssString, MARK_PROPERTY, MARK_RATIO_PROPERTY, WORD_PROPERTY, WORD_RATIO_PROPERTY, NAME_PROPERTY, ACCENT_PROPERTY, ACCENT_INK_PROPERTY, CANVAS_LIGHT_PROPERTY, CANVAS_DARK_PROPERTY, TEXT_LIGHT_PROPERTY, TEXT_DARK_PROPERTY, CODE_LIGHT_PROPERTY, CODE_DARK_PROPERTY, LINK_LIGHT_PROPERTY, LINK_DARK_PROPERTY, SIDEBAR_LIGHT_PROPERTY, SIDEBAR_DARK_PROPERTY, BUBBLE_LIGHT_PROPERTY, BUBBLE_DARK_PROPERTY, LOGO_INK_PROPERTY } from './brand-properties'
import { PALETTE_CARDS } from 'virtual:dsh-claude-style/generated'

/**
 * The custom brand layer (D97): the reader's own name, images and the colours
 * of the scheme they selected, over whichever brand is chosen.
 * Each part is written onto <body> only while the reader has supplied it — an
 * attribute the stylesheets switch on (brand.css, and the account avatar's rule
 * in account-footer.css) and the value as a custom property — so a reader who
 * supplied nothing gets the brand's own art and colours untouched. The one part
 * that stands without an image is the selected set's ink (brandingInkOf): it
 * names the ink the brand's own art is drawn in, so it writes
 * --dsh-claude-logo-ink under either brand.
 *
 * The colours are seeds: the token sheet turns them into the whole palette at
 * runtime (scripts/build/theme-tokens.mjs), which is why they are written as
 * properties rather than resolved here. A seed the scheme does not carry falls
 * back to its base preset's value, so picking one colour keeps the rest of the
 * look.
 *
 * The host's own art inside each seat gives way through brand-slots.ts.
 */

const ATTRIBUTES = [CUSTOM_MARK_ATTR, CUSTOM_MARK_NONE_ATTR, CUSTOM_WORD_ATTR, CUSTOM_TINT_ATTR, CUSTOM_PALETTE_ATTR, CUSTOM_EDGES_ATTR, BRAND_INK_ATTR]

export function install(ctx: HostContext) {
  const body = document.body

  const attribute = (name: string, value: string | null) => {
    if (value === null) body.removeAttribute(name)
    else if (body.getAttribute(name) !== value) body.setAttribute(name, value)
  }
  // Held through the engine: a seed dropped by a replaced style attribute while
  // CUSTOM_PALETTE_ATTR stays would leave every scheme colour, the popover cards'
  // fill among them, resolving to nothing.
  const property = writeBodyProperty

  function apply() {
    const prefs = readPrefs()
    const { mark, wordmark } = readBrandImages()
    const scheme = activeScheme(prefs)
    const custom = scheme !== undefined
    const card = PALETTE_CARDS.find((entry) => entry.id === (scheme?.base ?? BRAND_DEFAULT_PRESETS[prefs.brand])) ?? PALETTE_CARDS[0]
    const accent = scheme?.accent ?? card.accent
    // Seeds reach the token sheet as relative colours over these properties; a
    // hex seed would lose its hue on a low-chroma canvas (palette-colours.ts).
    const seed = (value: string | undefined | null) => (value === undefined || value === null ? null : oklchSeed(value))
    // A preset's override keeps the sidebar and bubble colours the preset hand-tunes, per appearance, while its background is the preset's own.
    const kept = (appearance: 'light' | 'dark', tuned: { light: string, dark: string } | undefined) =>
      custom && scheme.id === scheme.base && scheme.background?.[appearance] === undefined ? (tuned?.[appearance] ?? null) : null
    attribute(CUSTOM_MARK_ATTR, mark === null ? null : '')
    // A set other than the theme's own carries no mark when its art has none: its seat gives way to the wordmark.
    attribute(CUSTOM_MARK_NONE_ATTR, prefs.brandingPreset !== '' && mark === null ? '' : null)
    property(MARK_PROPERTY, mark === null ? null : `url("${mark.url}")`)
    property(MARK_RATIO_PROPERTY, mark === null ? null : String(mark.ratio))
    attribute(CUSTOM_WORD_ATTR, wordmark !== null ? CUSTOM_WORD_IMAGE : prefs.brandName !== '' ? CUSTOM_WORD_TEXT : null)
    property(WORD_PROPERTY, wordmark === null ? null : `url("${wordmark.url}")`)
    property(WORD_RATIO_PROPERTY, wordmark === null ? null : String(wordmark.ratio))
    property(NAME_PROPERTY, wordmark === null && prefs.brandName !== '' ? cssString(prefs.brandName) : null)
    const images = mark !== null || wordmark !== null
    const ink = brandingInkOf(prefs)
    attribute(CUSTOM_TINT_ATTR, ink !== BRAND_INK_ORIGINAL && images ? '' : null)
    attribute(BRAND_INK_ATTR, ink === BRAND_INK_ORIGINAL ? null : ink)
    attribute(CUSTOM_PALETTE_ATTR, custom ? '' : null)
    property(ACCENT_PROPERTY, custom ? seed(accent) : null)
    property(ACCENT_INK_PROPERTY, custom ? accentInk(accent) : null)
    property(CANVAS_LIGHT_PROPERTY, custom ? seed(scheme.background?.light ?? card.canvas.light) : null)
    property(CANVAS_DARK_PROPERTY, custom ? seed(scheme.background?.dark ?? card.canvas.dark) : null)
    property(TEXT_LIGHT_PROPERTY, custom ? seed(scheme.text?.light ?? card.text.light) : null)
    property(TEXT_DARK_PROPERTY, custom ? seed(scheme.text?.dark ?? card.text.dark) : null)
    // A chip is drawn on the scheme's canvas, so an unpicked colour takes that scheme's own ink.
    property(CODE_LIGHT_PROPERTY, custom ? seed(scheme.code?.light ?? card.code.light) : null)
    property(CODE_DARK_PROPERTY, custom ? seed(scheme.code?.dark ?? card.code.dark) : null)
    // A link seed the scheme does not carry stays unwritten: the token sheet derives the link from the accent.
    property(LINK_LIGHT_PROPERTY, custom ? seed(scheme.link?.light) : null)
    property(LINK_DARK_PROPERTY, custom ? seed(scheme.link?.dark) : null)
    attribute(CUSTOM_EDGES_ATTR, custom ? (scheme.edges ?? card.edges) : null)
    property(SIDEBAR_LIGHT_PROPERTY, kept('light', card.sidebar))
    property(SIDEBAR_DARK_PROPERTY, kept('dark', card.sidebar))
    property(BUBBLE_LIGHT_PROPERTY, kept('light', card.bubble))
    property(BUBBLE_DARK_PROPERTY, kept('dark', card.bubble))
    // The art's ink is a sheet token; this choice sits above every palette block, so it is written inline.
    property(LOGO_INK_PROPERTY, brandInkColour(ink))
    heroBrandMark?.sync()
  }

  let heroSlotActive = false
  let heroBrandMark: ReturnType<typeof installHeroBrandMark> | null = null
  const offPrefs = subscribePrefs(apply)
  const offImages = subscribeBrandImages(apply)
  loadBrandImages()
  apply()
  // After the attributes are written: the seats' first pass reads the state this
  // installation starts in.
  const stopSlots = installBrandSlots(() => heroSlotActive)
  heroBrandMark = installHeroBrandMark(ctx, (active) => {
    heroSlotActive = active
  })

  return () => {
    offPrefs()
    offImages()
    heroBrandMark?.dispose()
    stopSlots()
    resetBrandImages()
    for (const name of ATTRIBUTES) body.removeAttribute(name)
    for (const name of BRAND_PROPERTIES) writeBodyProperty(name, null)
  }
}
