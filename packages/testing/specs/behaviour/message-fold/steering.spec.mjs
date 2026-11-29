/**
 * A steering message folds like every other message the reader wrote: the host
 * mounts it first as the pending bubble of a claim, then replaces it with a
 * durable row of its own kind whose layout row-skip keeps active so off-screen
 * measurements stay real, and both shapes carry the cap and working control.
 *
 * @capability message-fold
 * @features chat-fold,row-skip
 * @risk A long message the reader steers into a running turn stays at full height with no control, fails to measure as a fresh admitted row, or loses its fold when row-skip skips off-screen layout.
 */
import { spec } from '../../fixtures/behaviour.mjs'
import { mountLongMessage } from '../../fixtures/message-fold.mjs'

export default spec({ page: 'chat-fold' }, ({ test }) => {
  test('a steering message folds while it waits, folds afresh when admitted, and stays laid out under row-skip', async (t) => {
    const foldAttribute = t.surface.attribute('chat.message-fold')
    const toggle = t.surface('chat.message-fold-toggle')
    const laidOut = t.surface.attribute('row-skip.laid-out')
    const contract = await mountLongMessage(t)
    const folded = () => t.page.evaluate((attribute) => window.__messageFoldFixture.message.hasAttribute(attribute), foldAttribute)

    await t.page.waitForFunction((attribute) => window.__messageFoldFixture.message.hasAttribute(attribute), foldAttribute, { timeout: 5000 })
    t.expectThat.equal(await t.page.locator(toggle).count(), 1, 'the waiting steering message gets one control')
    t.expectThat.equal(await folded(), true, 'the waiting steering message is capped')

    await t.page.locator(toggle).click()
    t.expectThat.equal(await folded(), false, 'pressing the waiting control expands the message')
    await t.page.locator(toggle).click()
    t.expectThat.equal(await folded(), true, 'pressing the waiting control again caps the message')

    // Admission replaces the pending bubble with a fresh durable steering row.
    await t.page.evaluate(([kind, steeringKind, attribute]) => {
      const fixture = window.__messageFoldFixture
      const row = document.createElement('div')
      row.setAttribute(kind, steeringKind)
      const admittedMessage = fixture.message.cloneNode(true)
      admittedMessage.removeAttribute(attribute)
      row.append(admittedMessage)
      fixture.column.append(row)
      fixture.row.remove()
      fixture.row = row
      fixture.message = admittedMessage
    }, [contract.kindAttribute, contract.steeringKind, foldAttribute])
    await t.page.waitForFunction(([toggleSelector, attribute]) => {
      const fixture = window.__messageFoldFixture
      return fixture.message.hasAttribute(attribute) && fixture.row.querySelector(toggleSelector) !== null
    }, [toggle, foldAttribute], { timeout: 5000 })
    t.expectThat.equal(await t.page.locator(toggle).count(), 1, 'the admitted steering message carries one control')
    t.expectThat.equal(await folded(), true, 'the fresh admitted steering message is measured and capped')

    await t.page.locator(toggle).click()
    t.expectThat.equal(await folded(), false, 'pressing the admitted control expands the message')
    await t.page.locator(toggle).click()
    t.expectThat.equal(await folded(), true, 'pressing the admitted control again caps the message')

    // Once row-skip marks the admitted row, it still stays laid out so message-fold readings remain real.
    await t.page.waitForFunction((attribute) => window.__messageFoldFixture.row.hasAttribute(attribute), laidOut, { timeout: 5000 })
    const rowSkipStyle = await t.page.evaluate(() => {
      const style = getComputedStyle(window.__messageFoldFixture.row)
      return { visibility: style.contentVisibility, intrinsic: style.containIntrinsicSize }
    })
    t.expectThat.equal(rowSkipStyle.visibility, 'visible', 'the admitted steering row stays laid out under row-skip')
    t.expectThat.equal(rowSkipStyle.intrinsic, 'none', 'the admitted steering row carries no estimated intrinsic height')

    await t.page.evaluate(() => {
      window.__messageFoldFixture.column.remove()
      delete window.__messageFoldFixture
    })
    await t.settle()
  })
})
