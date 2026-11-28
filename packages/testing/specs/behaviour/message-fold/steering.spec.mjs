/**
 * A steering message folds like every other message the reader wrote: the host
 * mounts it first as the pending bubble of a claim, then as a durable row of its
 * own kind, and both shapes carry the cap and the control.
 *
 * @capability message-fold
 * @features chat-fold
 * @risk A long message the reader steers into a running turn stays at full height with no control, covering the transcript with the text it pasted.
 */
import { spec } from '../../fixtures/behaviour.mjs'
import { mountLongMessage } from '../../fixtures/message-fold.mjs'

export default spec({ page: 'chat-fold' }, ({ test }) => {
  test('a steering message folds while it waits and after the turn takes it in', async (t) => {
    const foldAttribute = t.surface.attribute('chat.message-fold')
    const toggle = t.surface('chat.message-fold-toggle')
    const contract = await mountLongMessage(t)
    const folded = () => t.page.evaluate((attribute) => window.__messageFoldFixture.message.hasAttribute(attribute), foldAttribute)

    await t.page.waitForFunction((attribute) => window.__messageFoldFixture.message.hasAttribute(attribute), foldAttribute, { timeout: 5000 })
    t.expectThat.equal(await t.page.locator(toggle).count(), 1, 'the waiting steering message gets one control')
    t.expectThat.equal(await folded(), true, 'the waiting steering message is capped')

    await t.page.evaluate(([kind, steeringKind]) => {
      const fixture = window.__messageFoldFixture
      const row = document.createElement('div')
      row.setAttribute(kind, steeringKind)
      row.append(fixture.message)
      fixture.column.append(row)
      fixture.row.remove()
      fixture.row = row
    }, [contract.kindAttribute, contract.steeringKind])
    await t.page.waitForFunction(([toggleSelector, attribute]) => {
      const fixture = window.__messageFoldFixture
      return fixture.message.hasAttribute(attribute) && fixture.row.querySelector(toggleSelector) !== null
    }, [toggle, foldAttribute], { timeout: 5000 })
    t.expectThat.equal(await t.page.locator(toggle).count(), 1, 'the admitted steering message carries one control')
    t.expectThat.equal(await folded(), true, 'the admitted steering message stays capped')

    await t.page.evaluate(() => {
      window.__messageFoldFixture.column.remove()
      delete window.__messageFoldFixture
    })
    await t.settle()
  })
})
