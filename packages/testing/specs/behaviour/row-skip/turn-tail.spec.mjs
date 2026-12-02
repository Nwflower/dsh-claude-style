/**
 * A settled turn's action tail owns the hover-revealed action row. It stays
 * laid out under row-skip, so opening a non-portal tooltip inside it does not
 * change its containment and move the controls under the pointer.
 *
 * @capability row-skip
 * @features row-skip
 * @risk The tail row switches its content-visibility while a tooltip is open, nudging the action controls and clock.
 */
import { spec } from '../../fixtures/behaviour.mjs'

export default spec({ page: 'chat-fold', bands: ['phone'], densities: [1] }, ({ test }) => {
  test('a settled turn tail stays laid out under row-skip', async (t) => {
    const [kind, kindValue] = t.host.attributes('chat.turn-tail')[0]
    const laidOut = t.surface.attribute('row-skip.laid-out')
    const scroller = t.host('chat.scroller')
    const flow = t.host.attribute('chat.flow')

    await t.page.evaluate(([scrollerSelector, flowAttribute, kindAttribute, kindValue, laidOutAttribute]) => {
      const column = document.createElement('div')
      column.setAttribute(flowAttribute, '')
      const tail = document.createElement('div')
      tail.setAttribute(kindAttribute, kindValue)
      tail.setAttribute(laidOutAttribute, '')
      tail.style.height = '32px'
      column.append(tail)
      document.querySelector(scrollerSelector).prepend(column)
      window.__rowSkipFixture = { column, tail }
    }, [scroller, flow, kind, kindValue, laidOut])
    await t.settle()

    const skip = await t.page.evaluate(() => {
      const style = getComputedStyle(window.__rowSkipFixture.tail)
      return { visibility: style.contentVisibility, intrinsic: style.containIntrinsicSize }
    })
    t.expectThat.equal(skip.visibility, 'visible', 'the turn tail stays laid out')
    t.expectThat.equal(skip.intrinsic, 'none', 'the turn tail carries no estimated intrinsic height')

    await t.page.evaluate(() => {
      window.__rowSkipFixture.column.remove()
      delete window.__rowSkipFixture
    })
    await t.settle()
  })
})
