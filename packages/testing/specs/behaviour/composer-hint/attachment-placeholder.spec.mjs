/**
 * The hint a card holding an attachment draws where the host draws none.
 *
 * The host draws its own hint only while the draft is empty and nothing is
 * attached, so a card holding an attachment stands without a hint of the
 * host's. The skin draws its own there, and that hint has to sit on the
 * field's line: the rail of attachments stands between the card's top and the
 * field, so a hint placed against the card lands on the rail rather than
 * beside the field. A field the reader has typed in holds no hint at all.
 *
 * @capability composer-hint
 * @features composer
 * @risk A reader who attaches an image sees the composer's hint lying across the image, or sees the hint over words they have typed.
 */
import { spec, host, surface } from '../../fixtures/behaviour.mjs'
import { editDraftWithoutInput, mountConversationFrame, openAttachmentForm, typeDraft } from '../../fixtures/attachment-form.mjs'
import { CONVERSATION_PARTS } from '@dsh-claude-style/engine/parts-table'
import { partClass } from '../../fixtures/parts.mjs'

const CARD = host('composer.card')
const FIELD = host('composer.input')
const STAND_IN = surface.attribute('composer.hint-standin')
const ATTACHED = surface.attribute('composer.has-attachments')
const RAIL = host('composer.attachment-rail')
const FILE_CLASS = partClass(CONVERSATION_PARTS, 'composer-card-box')

/** The card's stand-in, where it stands, and whether it touches the rail's image. */
async function readStandIn(t) {
  return t.page.evaluate(([card, field, standIn, attached]) => {
    const element = document.querySelector(card)
    const node = element.querySelector(`[${standIn}]`)
    const input = element.querySelector(field)
    const image = element.querySelector('img')
    const box = (target) => {
      if (target === null) return null
      const rect = target.getBoundingClientRect()
      return { top: Math.round(rect.top), bottom: Math.round(rect.bottom) }
    }
    const standBox = box(node)
    const imageBox = box(image)
    const fieldBox = box(input)
    return {
      attached: element.getAttribute(attached),
      count: element.querySelectorAll(`[${standIn}]`).length,
      // The seat the hint stands in: the field's own wrapper, beside the field.
      inFieldSeat: node !== null && node.parentElement === input.parentElement,
      onFieldLine: standBox !== null && fieldBox !== null && standBox.top >= fieldBox.top && standBox.top < fieldBox.bottom,
      clearsImage: standBox === null || imageBox === null || standBox.top >= imageBox.bottom || standBox.bottom <= imageBox.top,
    }
  }, [CARD, FIELD, STAND_IN, ATTACHED])
}

export default spec({ page: 'composer' }, ({ test }) => {
  test('the hint a card with an attachment draws stands on the field\'s line, clear of the image', async (t) => {
    await openAttachmentForm(t)
    const state = await readStandIn(t)
    t.expectThat.equal(state.count, 1, 'the card with an attachment draws one hint of the skin\'s')
    t.expectThat.equal(state.inFieldSeat, true, 'the hint stands in the field\'s own wrapper: ' + JSON.stringify(state))
    t.expectThat.equal(state.onFieldLine, true, 'the hint stands on the line the field draws: ' + JSON.stringify(state))
    t.expectThat.equal(state.clearsImage, true, 'the hint does not lie across the attachment image: ' + JSON.stringify(state))
  })

  test('a field the reader has typed in holds no hint of the skin\'s', async (t) => {
    await openAttachmentForm(t)
    await typeDraft(t, '我们的文件')
    const state = await readStandIn(t)
    t.expectThat.equal(state.count, 0, 'a field with words in it draws no hint of the skin\'s: ' + JSON.stringify(state))
  })

  test('a rail holding only a native file card still takes the empty-draft hint', async (t) => {
    await openAttachmentForm(t)
    await t.page.evaluate(([card, rail, fileClass]) => {
      const file = document.createElement('div')
      file.className = fileClass
      document.querySelector(card).querySelector(rail).replaceChildren(file)
    }, [CARD, RAIL, FILE_CLASS])
    await t.settle()
    const state = await readStandIn(t)
    t.expectThat.equal(await t.page.locator(`${CARD} img`).count(), 0, 'the rail holds no image that could satisfy attachment detection')
    t.expectThat.equal(state.attached, 'true', 'the native file card marks the card as carrying attachments')
    t.expectThat.equal(state.count, 1, 'the native file card keeps the card in its attachment form: ' + JSON.stringify(state))
    t.expectThat.equal(state.onFieldLine, true, 'the empty-draft hint stays on the field line: ' + JSON.stringify(state))
  })

  test('a field the reader empties again takes the hint back', async (t) => {
    await openAttachmentForm(t)
    await typeDraft(t, '我们的文件')
    await typeDraft(t, '')
    const state = await readStandIn(t)
    t.expectThat.equal(state.count, 1, 'the emptied field draws the hint again: ' + JSON.stringify(state))
    t.expectThat.equal(state.clearsImage, true, 'the hint does not lie across the attachment image: ' + JSON.stringify(state))
  })

  test('an edit the host applies without an input event takes the hint away', async (t) => {
    await mountConversationFrame(t)
    await openAttachmentForm(t)
    await editDraftWithoutInput(t, '我们的文件')
    const state = await readStandIn(t)
    t.expectThat.equal(state.count, 0, 'a field the host editor filled without an input event draws no hint: ' + JSON.stringify(state))
  })

  test('emptying the field without an input event brings the hint back', async (t) => {
    await mountConversationFrame(t)
    await openAttachmentForm(t)
    await editDraftWithoutInput(t, '我们的文件')
    await editDraftWithoutInput(t, '')
    const state = await readStandIn(t)
    t.expectThat.equal(state.count, 1, 'the field the host editor emptied without an input event draws the hint again: ' + JSON.stringify(state))
    t.expectThat.equal(state.onFieldLine, true, 'the returned hint stands on the field line: ' + JSON.stringify(state))
  })
})
