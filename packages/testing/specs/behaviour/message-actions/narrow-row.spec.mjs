/**
 * The answer's action row on a narrow conversation column: every control keeps
 * its own box, and the turn-usage and clock group takes a line of its own when
 * the buttons no longer leave it room.
 *
 * @capability message-actions
 * @features message-actions
 * @risk A narrow action row squeezes the turn-usage button below its icon and paints the clock under it.
 */
import { spec } from '../../fixtures/behaviour.mjs'

export default spec({ page: 'chat-fold', bands: ['phone'], densities: [1] }, ({ test }) => {
  test('a narrow answer action row keeps every control and wraps the metadata group', async (t) => {
    const clock = t.host.attribute('chat.message-actions')
    const [kind, tailKind] = t.host.attributes('chat.turn-tail')[0]
    const scroller = t.host('chat.scroller')
    const flow = t.host.attribute('chat.flow')

    await t.page.evaluate(([scrollerSelector, flowAttribute, clockAttribute, kindAttribute, kindValue]) => {
      const column = document.createElement('div')
      column.setAttribute(flowAttribute, '')
      const row = document.createElement('div')
      row.setAttribute(kindAttribute, kindValue)
      row.style.width = '315px'
      const actions = document.createElement('div')
      actions.setAttribute(clockAttribute, 'end')
      actions.style.cssText = 'display:flex;align-items:center;gap:8px'
      const icon = () => {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = 'x'
        button.style.cssText = 'width:28px;height:28px;padding:6px;box-sizing:border-box;flex:0 1 auto'
        return button
      }
      for (let index = 0; index < 7; index += 1) actions.append(icon())
      const end = document.createElement('span')
      end.style.cssText = 'display:flex;align-items:center;gap:8px;margin-left:8px'
      const usage = document.createElement('span')
      usage.style.cssText = 'display:inline-flex;min-width:0'
      const trigger = document.createElement('button')
      trigger.type = 'button'
      trigger.textContent = '用量 2.7M tok'
      trigger.style.cssText = 'width:28px;height:28px;padding:6px;box-sizing:border-box;display:inline-flex;justify-content:center;align-items:center'
      usage.append(trigger)
      const time = document.createElement('span')
      time.textContent = '12月1日 22:56'
      time.style.cssText = 'white-space:nowrap'
      end.append(usage, time)
      actions.append(end)
      row.append(actions)
      column.append(row)
      document.querySelector(scrollerSelector).prepend(column)
      window.__actionRowFixture = { column, row, actions, end, usage, trigger, time }
    }, [scroller, flow, clock, kind, tailKind])
    await t.settle()

    const state = await t.page.evaluate(() => {
      const fixture = window.__actionRowFixture
      const box = (element) => {
        const rect = element.getBoundingClientRect()
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
      }
      return {
        rowHeight: fixture.row.getBoundingClientRect().height,
        controls: [...fixture.actions.querySelectorAll('button')].map((button) => box(button)),
        usage: box(fixture.usage),
        time: box(fixture.time),
        timeOverflow: fixture.time.scrollWidth - fixture.time.clientWidth,
      }
    })
    t.expectThat.equal(state.rowHeight >= 56, true, 'the action row takes a second line for the metadata group')
    t.expectThat.equal(state.controls.every((control) => Math.round(control.width) === 28 && Math.round(control.height) === 28), true, 'every action button keeps its 28px box')
    t.expectThat.equal(Math.round(state.usage.width), 28, 'the turn-usage button keeps its 28px box')
    t.expectThat.boxesApart(state.usage, state.time, 'the usage button and the clock do not overlap')
    t.expectThat.equal(state.timeOverflow <= 1, true, 'the clock keeps its full text width')

    await t.page.evaluate(() => {
      window.__actionRowFixture.column.remove()
      delete window.__actionRowFixture
    })
    await t.settle()
  })
})
