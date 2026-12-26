/**
 * The idle hint the composer shows while its field stands empty, read on the
 * built page: the host's own hint, which the skin rewrites in the shell's
 * language, and the stand-in the skin draws for a card whose host has taken its
 * hint away.
 *
 * @capability composer-hint
 * @features composer
 * @risk A reader on a Chinese interface types into a field hinted in English, or a card the host leaves without a hint stands without one at all.
 */
import { spec, host, surface } from '../../fixtures/behaviour.mjs'
import { mountConversationFrame, openAttachmentForm } from '../../fixtures/attachment-form.mjs'

const CARD = host('composer.card')
const FIELD = host('composer.input')
const HINT = host('composer.placeholder')
const LABEL = host('composer.placeholder-attribute')
const COMPOSING = host('composer.composing')
const STAND_IN = surface.attribute('composer.hint-standin')
const COMPOSING_CARD = surface.attribute('composer.composing-card')

/** The field's label, the host's hint and the skin's stand-ins, all read off the card. */
function readHint(t) {
  return t.page.evaluate(([card, field, hint, label, standIn, composingCard]) => {
    const element = document.querySelector(card)
    const hostHint = element.querySelector(`${hint}:not([${standIn}])`)
    return {
      label: element.querySelector(field)?.getAttribute(label) ?? null,
      composing: element.hasAttribute(composingCard),
      hint: hostHint?.textContent ?? null,
      hostVisibility: hostHint === null ? null : getComputedStyle(hostHint).visibility,
      // The host wraps its words in an element of its own; the skin writes the
      // words and must leave that element standing.
      children: hostHint?.childElementCount ?? 0,
      standIns: [...element.querySelectorAll(`[${standIn}]`)].map((node) => node.textContent),
      standInVisibility: [...element.querySelectorAll(`[${standIn}]`)].map((node) => getComputedStyle(node).visibility),
    }
  }, [CARD, FIELD, HINT, LABEL, STAND_IN, COMPOSING_CARD])
}

export default spec({ page: 'composer' }, ({ test }) => {
  test('the host\'s own hint carries the skin\'s words in the shell\'s language', async (t) => {
    const english = await readHint(t)
    t.expectThat.equal(english.hint, 'Type / for commands', 'the hint of the empty composer in English')
    t.expectThat.equal(english.children, 1, 'the host\'s own element inside the hint, still standing after the words were written')
    await t.page.evaluate(() => window.__dshSmokeHost.setSmokeLocale('zh'))
    await t.settle()
    t.expectThat.equal((await readHint(t)).hint, '输入 / 以使用命令', 'the hint of the empty composer in Chinese')
    await t.page.evaluate(() => window.__dshSmokeHost.setSmokeLocale('en'))
    await t.settle()
    t.expectThat.equal((await readHint(t)).hint, 'Type / for commands', 'the hint once the interface is back in English')
  })

  test('repeated nested slots keep their anchors and show the hint only once', async (t) => {
    const hint = t.page.locator(HINT).first()
    await hint.evaluate(element => {
      const first = document.createElement('span')
      const second = document.createElement('span')
      first.append(document.createComment('slot'), document.createTextNode('Message or run a task'))
      second.append(first.cloneNode(true))
      element.replaceChildren(first, second)
    })
    await t.settle()
    t.expectThat.equal(await hint.evaluate(element => [...element.children].map(child => child.textContent)),
      ['Type / for commands', ''], 'only the first text node carries the new hint')
    t.expectThat.equal(await hint.locator('span span').count(), 1, 'the repeated slot keeps its nested anchor')
  })

  test('a composition hides the host\'s hint until it lands', async (t) => {
    t.expectThat.equal((await readHint(t)).hostVisibility, 'visible', 'the host hint of the idle composer')
    t.expectThat.equal((await readHint(t)).composing, false, 'the card of the idle composer carries no composition mark')
    await t.page.evaluate(([field, composing]) => {
      document.querySelector(field)?.setAttribute(composing, '')
    }, [FIELD, COMPOSING])
    await t.settle()
    t.expectThat.equal((await readHint(t)).composing, true, 'the card marked while a composition is in flight')
    t.expectThat.equal((await readHint(t)).hostVisibility, 'hidden', 'the host hint while a composition is in flight')
    await t.page.evaluate(([field, composing]) => {
      document.querySelector(field)?.removeAttribute(composing)
    }, [FIELD, COMPOSING])
    await t.settle()
    t.expectThat.equal((await readHint(t)).composing, false, 'the card unmarked once the composition has landed')
    t.expectThat.equal((await readHint(t)).hostVisibility, 'visible', 'the host hint once the composition has landed')
  })

  test('a card the host leaves without a hint draws the skin\'s own, once, in the shell\'s language', async (t) => {
    await openAttachmentForm(t)
    t.expectThat.equal((await readHint(t)).label, 'Message or run a task, / commands, @ files or sessions', 'the field of the attachment form')
    t.expectThat.equal((await readHint(t)).standIns, ['Type / for commands'], 'the hint a card with no hint of the host\'s draws')
    await t.page.evaluate(() => window.__dshSmokeHost.setSmokeLocale('zh'))
    await t.settle()
    t.expectThat.equal((await readHint(t)).standIns, ['输入 / 以使用命令'], 'the stand-in once the interface is in Chinese')
  })

  test('a composition in flight holds the hint until it lands', async (t) => {
    await openAttachmentForm(t)
    t.expectThat.equal((await readHint(t)).standIns, ['Type / for commands'], 'the stand-in of the attachment form')
    // The host flags the field for the span of a composition and announces each
    // keystroke inside it with an input event; a hint written under that span
    // makes the browser drop the letters typed but not committed.
    await t.page.evaluate(([field, composing]) => {
      const input = document.querySelector(field)
      input.setAttribute(composing, '')
      input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, inputType: 'insertCompositionText' }))
    }, [FIELD, COMPOSING])
    await t.page.evaluate(() => window.__dshSmokeHost.setSmokeLocale('zh'))
    await t.settle()
    t.expectThat.equal((await readHint(t)).standIns, ['Type / for commands'], 'the stand-in while a composition is in flight')
    t.expectThat.equal((await readHint(t)).standInVisibility, ['hidden'], 'the stand-in hidden while a composition is in flight')
    // compositionend reaches this page before the host's keymap has dropped its
    // flag: the flag goes in the same task, and the frame the settle waits for
    // is the one after it.
    await t.page.evaluate(([field, composing]) => {
      const input = document.querySelector(field)
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '你好' }))
      input.removeAttribute(composing)
    }, [FIELD, COMPOSING])
    await t.settle()
    t.expectThat.equal((await readHint(t)).standIns, ['输入 / 以使用命令'], 'the stand-in once the composition has landed')
    t.expectThat.equal((await readHint(t)).standInVisibility, ['visible'], 'the stand-in visible once the composition has landed')
    await t.page.evaluate(() => window.__dshSmokeHost.setSmokeLocale('en'))
  })

  test('the empty-draft mark leaves when the host takes its hint away without an input event', async (t) => {
    await mountConversationFrame(t)
    const draftEmpty = surface.attribute('composer.draft-empty')
    const marked = () => t.page.evaluate(([card, mark]) => document.querySelector(card).hasAttribute(mark), [CARD, draftEmpty])
    t.expectThat.equal(await marked(), true, 'the idle composer carries the empty-draft mark')
    await t.page.evaluate(([card, hint, standIn]) => {
      document.querySelector(card).querySelector(`${hint}:not([${standIn}])`)?.remove()
    }, [CARD, HINT, STAND_IN])
    await t.settle()
    t.expectThat.equal(await marked(), false, 'the mark leaves with the host hint the editor took away without an input event')
  })
})
