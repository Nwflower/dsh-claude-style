/**
 * An opened thinking row's sticky header rides the page canvas, so the row
 * does not read as a white band over a warm or dark conversation.
 *
 * @capability reasoning-display
 * @features chat-fold
 * @risk The host's sticky reasoning header keeps its own base fill, which stands out as a white band over the reader's canvas.
 */
import { spec } from '../../fixtures/behaviour.mjs'

export default spec({ page: 'chat-fold' }, ({ test }) => {
  test('the opened thought header takes the page canvas in both themes', async (t) => {
    const rowSelector = t.host('chat.think-row')
    const rowAttributes = t.host.attributes('chat.think-row')
    const headerSelector = t.host('fold.disclosure-header')
    const headerAttribute = t.host.attribute('fold.disclosure-header')
    const expanded = t.host('fold.expanded')
    const dark = t.host('shell.dark-theme')
    const canvasProperty = t.surface.property('skin.canvas')
    await t.prefs({ palette: 'claude', paletteColors: 'brand' })
    await t.page.evaluate(([attributes, expanded, headerAttribute]) => {
      const row = document.createElement('div')
      row.id = 'issue592Thought'
      for (const [name, value] of attributes) row.setAttribute(name, value)
      row.setAttribute(expanded, '')
      const header = document.createElement('div')
      header.setAttribute(headerAttribute, '')
      row.append(header)
      document.body.append(row)
    }, [rowAttributes, expanded, headerAttribute])
    await t.settle()

    const readFill = () => t.page.evaluate(([rowSelector, headerSelector, expanded, canvasProperty]) => {
      const row = document.querySelector(rowSelector + '#issue592Thought')
      const header = row?.querySelector(headerSelector)
      const probe = document.createElement('span')
      probe.style.background = `var(${canvasProperty})`
      document.body.append(probe)
      const result = {
        expanded: row?.hasAttribute(expanded) ?? false,
        fill: header === null || header === undefined ? null : getComputedStyle(header).backgroundColor,
        canvas: getComputedStyle(probe).backgroundColor,
      }
      probe.remove()
      return result
    }, [rowSelector, headerSelector, expanded, canvasProperty])

    const light = await readFill()
    t.expectThat.equal(light.expanded, true, 'the fixture thought row stands open')
    t.expectThat.equal(light.fill, light.canvas, 'the opened thought header takes the light page canvas')

    await t.page.evaluate((name) => document.body.setAttribute(name, ''), dark)
    await t.settle()
    const darkFill = await readFill()
    t.expectThat.equal(darkFill.fill, darkFill.canvas, 'the opened thought header takes the dark page canvas')
    await t.page.evaluate((name) => document.body.removeAttribute(name), dark)
    await t.settle()
  })
})
