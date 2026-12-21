/**
 * The attachment form of the host's composer card: the form the host renders
 * when a draft holds an attachment, and the one in which the host draws no
 * hint of its own. The rail of attachments moves to the card's head, the
 * host's own hint leaves the page, and the field is emptied with the card's
 * own sentence for that form written into it.
 */
import { host, surface } from './behaviour.mjs'

const CARD = host('composer.card')
const FIELD = host('composer.input')
const HINT = host('composer.placeholder')
const LABEL = host('composer.placeholder-attribute')
const RAIL = host('composer.attachment-rail')
const STAND_IN = surface.attribute('composer.hint-standin')

/**
 * Put the card in the attachment form and let the page settle.
 * @param t - the test's page and its settle.
 */
export async function openAttachmentForm(t) {
  await t.page.evaluate(([card, field, hint, label, rail, standIn]) => {
    const element = document.querySelector(card)
    element.querySelector(`${hint}:not([${standIn}])`)?.remove()
    element.prepend(element.querySelector(rail))
    const input = element.querySelector(field)
    input.focus()
    document.execCommand('selectAll')
    document.execCommand('delete')
    input.setAttribute(label, 'Message or run a task, / commands, @ files or sessions')
  }, [CARD, FIELD, HINT, LABEL, RAIL, STAND_IN])
  await t.settle()
}

/**
 * Write words into the card's field, as the reader typing them does.
 * @param t - the test's page and its settle.
 * @param words - the draft to write; an empty string empties the field.
 */
export async function typeDraft(t, words) {
  await t.page.evaluate(([card, field, text]) => {
    const input = document.querySelector(card).querySelector(field)
    input.focus()
    input.textContent = text
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
  }, [CARD, FIELD, words])
  await t.settle()
}
/**
 * Write words into the card's field the way the host's editor applies them:
 * the edit lands in the DOM with no native input event behind it.
 * @param t - the test's page and its settle.
 * @param words - the draft to write; an empty string empties the field.
 */
/**
 * Mount the host's conversation frame around the card: a seat inside a
 * phase-marked root, within the conversation scroller the page already draws.
 * A batch the scroller holds alone is then a content-only pass, which skips
 * the composer's full sync once the transcript mark stands stable — the
 * condition an edit from the host's own editor lands in.
 * @param t - the test's page and its settle.
 */
export async function mountConversationFrame(t) {
  await t.page.evaluate(([card]) => {
    const stack = document.querySelector(card).parentElement
    const seat = document.createElement('div')
    seat.setAttribute('data-composer-seat', '')
    seat.setAttribute('data-phase', 'active')
    stack.replaceWith(seat)
    seat.appendChild(stack)
  }, [CARD])
  await t.settle()
}

export async function editDraftWithoutInput(t, words) {
  await t.page.evaluate(([card, field, text]) => {
    const input = document.querySelector(card).querySelector(field)
    input.focus()
    input.replaceChildren(...(text === '' ? [] : [document.createTextNode(text)]))
  }, [CARD, FIELD, words])
  await t.settle()
}
