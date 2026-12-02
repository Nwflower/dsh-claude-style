/**
 * The home page's chrome, in the shape of the host: the composer stack carries
 * the hero part, the greeting stands above the card, and the draft is the
 * editable surface the chrome rules must leave selectable. The host's class
 * names are assembled at runtime so this file spells no mark.
 */
import { markComposerHero } from './hero-clearance.mjs'

export async function mountHomeChrome(t) {
  await markComposerHero(t)
  await t.page.evaluate(() => {
    const stack = document.querySelector('[data-composer-card]').parentElement
    const heading = document.createElement('div')
    heading.className = '_' + 'headline' + '_x_1'
    heading.setAttribute('data-test-home-heading', '')
    const titleGroup = document.createElement('span')
    titleGroup.className = '_' + 'titleGroup' + '_x_1'
    const words = document.createElement('span')
    words.textContent = 'Home greeting'
    titleGroup.append(words)
    heading.append(titleGroup)
    stack.prepend(heading)
    const editor = document.querySelector('[data-composer-input]')
    editor.textContent = 'A draft the reader wants to copy.'
  })
  await t.settle()
}

/** Put the page in the dark scheme the skin's light overrides key on. */
export async function setDarkHome(t) {
  await t.page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
  await t.settle()
}

/** The selection mode of the greeting, the card and the draft. */
export function readHomeChrome(t) {
  return t.page.evaluate(() => ({
    heading: getComputedStyle(document.querySelector('[data-test-home-heading]')).userSelect,
    card: getComputedStyle(document.querySelector('[data-composer-card]')).userSelect,
    draft: getComputedStyle(document.querySelector('[data-composer-input]')).userSelect,
  }))
}
