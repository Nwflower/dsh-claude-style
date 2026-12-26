/**
 * @capability composer
 * @features composer,sidebar-status
 * @risk A third-party suggestion no longer matches the editor or sits beneath its input surface, or changing a running dot requires rewriting the theme.
 */
import { spec } from '../../fixtures/behaviour.mjs'

export default spec({ page: 'chat-send', bands: ['wide', 'phone'] }, ({ test }) => {
  test('an inline suggestion follows the editable type and stays above the scroll box', async t => {
    for (const [scale, dark, typeface] of [['100', false, 'claude'], ['125', true, 'system']]) {
      await t.page.evaluate(([attr, on]) => document.body.toggleAttribute(attr, on), [t.host('shell.dark-theme'), dark])
      await t.prefs({ interfaceFontSize: scale, pageZoom: scale, typeface, composerScope: 'all' })
      const result = await t.page.evaluate(([input, card, scroll, family, size, height, layer]) => {
        const editor = document.querySelector(input)
        const suggestion = document.createElement('span')
        suggestion.style.cssText = `position:absolute;font-family:var(${family});font-size:var(${size});line-height:var(${height});z-index:var(${layer})`
        editor.closest(card).append(suggestion)
        const read = element => {
          const style = getComputedStyle(element)
          return [style.fontFamily, style.fontSize, style.lineHeight]
        }
        const result = {
          type: read(suggestion),
          editor: read(editor),
          family: getComputedStyle(suggestion).getPropertyValue(family).trim().length > 0,
          above: Number(getComputedStyle(suggestion).zIndex) > Number(getComputedStyle(editor.closest(scroll)).zIndex),
        }
        suggestion.remove()
        return result
      }, [t.host('composer.input'), t.host('composer.card'), t.host('composer.scroll'), t.surface.property('composer.input-family'),
        t.surface.property('composer.input-size'), t.surface.property('composer.input-line'), t.surface.property('composer.overlay-z')])
      t.expectThat.equal(result.type, result.editor, 'the suggestion and editor resolve identical text metrics')
      t.expectThat.equal(result.family, true, 'the editor family is available before placing the suggestion')
      t.expectThat.equal(result.above, true, 'the suggestion clears the field')
    }
    await t.prefs({ composerScope: 'off' })
    t.expectThat.equal(await t.read.computed(t.host('composer.card'), t.surface.property('composer.input-size')), '',
      'the editor hands its type back with the restyle off')
  })

  test('a running colour can be scoped to one session', async t => {
    await t.prefs({ ongoingIndicator: 'breathe' })
    const result = await t.page.evaluate(([selector, row, token]) => {
      const dot = document.querySelector(selector)
      const owner = dot.closest(`[${row}]`)
      const read = () => getComputedStyle(dot).backgroundColor
      const original = read()
      const override = 'rgb(12, 34, 56)'
      owner.style.setProperty(token, override)
      const changed = read()
      owner.style.removeProperty(token)
      return { changed: changed === override && changed !== original, restored: read() === original }
    }, [t.host('session.ongoing'), t.surface.attribute('sidebar-status.row'), t.surface.property('sidebar-status.running-color')])
    t.expectThat.equal(result, { changed: true, restored: true }, 'the row honours an override and returns to the palette')
  })
})
