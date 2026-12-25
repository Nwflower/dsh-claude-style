/**
 * The model card stays anchored to its seat when a description wraps after the
 * opening press and the card's height changes.
 *
 * @capability model-picker
 * @features model
 * @risk A late description line leaves the card covering the trigger or jumping to a stale position.
 */
import { spec, surface } from '../../fixtures/behaviour.mjs'

const CARD = surface('model.card')
const SEAT = surface('model.seat')
const DESCRIPTION = surface('model.description')

async function expectBesideSeat(t, label) {
  const card = await t.read.box(CARD)
  const seat = await t.read.box(SEAT)
  t.expectThat.visible(card, label + ': the card is drawn')
  t.expectThat.visible(seat, label + ': the seat is drawn')
  const above = Math.abs(card.bottom - (seat.top - 6)) <= 1
  const below = Math.abs(card.top - (seat.bottom + 6)) <= 1
  t.expectThat.equal(above || below, true, label + ': ' + JSON.stringify({ card, seat }))
}

export default spec({ page: 'model-meter' }, ({ test }) => {
  test('a late wrapping description keeps the open card beside its seat', async (t) => {
    await t.prefs({ modelDescriptions: true })
    await t.page.locator(t.surface('model.trigger')).click()
    await t.settle()
    await expectBesideSeat(t, 'the opened card')

    await t.page.locator(DESCRIPTION).first().evaluate((description) => {
      description.textContent += ' This late catalog line wraps onto another row and makes the open card taller.'
    })
    await t.settle()
    await expectBesideSeat(t, 'the resized card')
  })
})
