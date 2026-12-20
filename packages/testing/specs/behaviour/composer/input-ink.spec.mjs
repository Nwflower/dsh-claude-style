/**
 * A composer keeps its own surface-and-ink pair when a wallpaper plugin rewrites
 * the host's label aliases and input surface on the body from an independent
 * brightness verdict. The main card and a docked subagent card stay readable in
 * both schemes, including when the wallpaper verdict removes or replaces the
 * host's dark-theme attribute.
 *
 * @capability composer
 * @features composer
 * @risk The composer is left with black text on a dark wallpaper-tinted input surface.
 */
import { host, spec } from '../../fixtures/behaviour.mjs'

const CARD = host('composer.card')
const INPUT = host('composer.input')
const DARK_ATTR = host('shell.dark-theme')

/** Read the editable ink and the first painted surface inside each composer card. */
function readCards(page) {
  return page.evaluate(([cardSelector, inputSelector]) => {
    const paint = getComputedStyle
    const read = (card) => {
      const input = card.querySelector(inputSelector)
      if (input === null) throw new Error('composer ink: card has no editable input')
      const surface = [card, ...card.querySelectorAll('*')]
        .map((element) => paint(element).backgroundColor)
        .find((colour) => colour !== 'rgba(0, 0, 0, 0)')
      if (surface === undefined) throw new Error('composer ink: card paints no input surface')
      const cardStyle = paint(card)
      return {
        ink: paint(input).color,
        surface,
        primary: cardStyle.getPropertyValue('--dsw-alias-label-primary').trim(),
        secondary: cardStyle.getPropertyValue('--dsw-alias-label-secondary').trim(),
        tertiary: cardStyle.getPropertyValue('--dsw-alias-label-tertiary').trim(),
        caption: cardStyle.getPropertyValue('--dsw-alias-label-caption').trim(),
      }
    }
    const main = document.querySelector(cardSelector)
    if (main === null) throw new Error('composer ink: no main composer card')
    const docked = main.cloneNode(true)
    const sidebar = document.createElement('aside')
    sidebar.dataset.testComposer = 'docked-subagent'
    sidebar.append(docked)
    document.body.append(sidebar)
    try {
      return [read(main), read(docked)]
    } finally {
      sidebar.remove()
    }
  }, [CARD, INPUT])
}

/** Set the host scheme as the host's theme service does. */
function setDark(page, on) {
  return page.evaluate(([attribute, enabled]) => {
    document.body.toggleAttribute(attribute, enabled)
  }, [DARK_ATTR, on])
}

/** Emit the wallpaper plugin's global token sheet with a bright-wallpaper verdict. */
function pinWallpaperTokens(page) {
  return page.evaluate(() => {
    const style = document.createElement('style')
    style.dataset.testWallpaperTokens = ''
    style.textContent = `body {
      --dsw-specific-input-major: rgba(22, 24, 28, 0.78) !important;
      --dsw-alias-label-primary: #000 !important;
      --dsw-alias-label-secondary: #000 !important;
      --dsw-alias-label-tertiary: #000 !important;
    }`
    document.head.append(style)
  })
}

/** WCAG relative luminance contrast between two opaque computed RGB colours. */
function contrast(ink, surface) {
  const luminance = (colour) => {
    const match = /^rgba?\(([^)]+)\)$/.exec(colour)
    if (match === null) throw new Error('composer ink: expected an RGB colour, received ' + colour)
    const channels = match[1].split(/[ ,/]+/).slice(0, 3).map((part) => Number(part) / 255)
    const linear = channels.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
  }
  const first = luminance(ink)
  const second = luminance(surface)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

export default spec({ page: 'composer' }, ({ test }) => {
  test('both composers keep their paired surface and ink under a wallpaper token sheet', async (t) => {
    await t.settle()
    const baseline = {}
    for (const scheme of ['light', 'dark']) {
      await setDark(t.page, scheme === 'dark')
      baseline[scheme] = await readCards(t.page)
    }
    await pinWallpaperTokens(t.page)
    for (const scheme of ['light', 'dark']) {
      await setDark(t.page, scheme === 'dark')
      const cards = await readCards(t.page)
      t.expectThat.equal(cards, baseline[scheme], `${scheme} main and subagent cards keep the palette's paired input tokens`)
      for (const [index, card] of cards.entries()) {
        const label = index === 0 ? 'main' : 'subagent'
        const ratio = contrast(card.ink, card.surface)
        t.expectThat.equal(ratio >= 4.5, true, `${scheme} ${label} input ink keeps readable contrast: ${ratio.toFixed(2)}`)
      }
    }
  })
})
