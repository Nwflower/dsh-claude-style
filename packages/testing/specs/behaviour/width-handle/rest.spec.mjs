/**
 * The conversation width handle's bar waits for the pointer (issue #270). The
 * host draws the bar on the handle's own `::after` and reveals it while the
 * pointer is over the hit strip, so a pointer crossing the transcript's edge on
 * its way anywhere else flashes a rule down the page; the skin reveals it once
 * the pointer has rested on the handle, and at once when the handle is pressed,
 * which is a reader who means to drag.
 *
 * @capability width-handle
 * @features width-handle
 * @risk A pointer passing over the transcript's edge flashes a 2px rule down the
 *   page, or a reader who rests on the handle — or presses it — gets no bar at all.
 */
import { host, spec } from '../../fixtures/behaviour.mjs'

const HANDLE = '#handle-stage ' + host('shell.width-handle')

/**
 * The host's own handle and its bar (ui-conversation's ConversationRoot.module.css,
 * which the stand-in page does not carry), placed on a stage of its own so the
 * pointer can enter and leave it.
 */
const mount = (t) => t.page.evaluate((handleAttr) => {
  const style = document.createElement('style')
  style.textContent = `
    .probe-handle { position: absolute; top: 0; bottom: 0; width: 10px; cursor: col-resize; }
    .probe-handle::after { content: ''; position: absolute; top: 0; bottom: 0; width: 2px; border-radius: 2px;
      background: currentColor; opacity: 0; pointer-events: none; }
    @media (hover: hover) { .probe-handle:hover::after { opacity: 1 } }
  `
  document.head.append(style)
  const stage = document.createElement('div')
  stage.id = 'handle-stage'
  stage.style.cssText = 'position:fixed;left:400px;top:40px;width:300px;height:400px'
  const handle = document.createElement('div')
  handle.className = 'probe-handle'
  handle.setAttribute(handleAttr, '')
  handle.style.left = '150px'
  stage.append(handle)
  document.body.append(stage)
}, host.attribute('shell.width-handle'))

const opacity = (t) => t.read.computed(HANDLE, 'opacity', '::after')

export default spec({ page: 'desktop', bands: ['wide'] }, ({ test }) => {
  for (const theme of ['light', 'dark']) {
    test(`only hover waits to reveal the width handle in ${theme}`, async (t) => {
      await t.page.evaluate(([name, dark]) => document.body.toggleAttribute(name, dark), [host('shell.dark-theme'), theme === 'dark'])
      await mount(t)
      await t.settle()
      const handle = t.page.locator(HANDLE)
      await t.page.mouse.move(10, 10)
      t.expectThat.equal(await opacity(t), '0', 'the idle bar is hidden')

      await handle.hover()
      t.expectThat.equal(await opacity(t), '0', 'entering the strip does not flash the bar')
      t.expectThat.equal(await t.read.computed(HANDLE, 'transition-delay', '::after'), '0.22s', 'hover waits for the full rest')
      await t.page.waitForFunction(selector => getComputedStyle(document.querySelector(selector), '::after').opacity === '1', HANDLE, { timeout: 3000 })
      await t.page.mouse.move(10, 10)
      t.expectThat.equal(await opacity(t), '0', 'leaving hides the bar immediately')

      await handle.hover()
      await t.page.mouse.down()
      t.expectThat.equal(await opacity(t), '1', 'pressing cancels a pending rest immediately')
      await t.page.mouse.up()
      await t.page.mouse.move(10, 10)
      await handle.evaluate(element => { element.dataset.dragging = '' })
      t.expectThat.equal(await opacity(t), '1', 'the host drag keeps the bar visible outside the strip')
      await handle.evaluate(element => { delete element.dataset.dragging })
      t.expectThat.equal(await opacity(t), '0', 'ending the drag outside hides the bar immediately')
    })
  }
})
