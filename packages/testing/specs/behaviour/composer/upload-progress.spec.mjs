/**
 * @capability composer
 * @features composer
 * @risk A thumbnail can hide both measured and indeterminate image upload progress.
 */
import { CONVERSATION_PARTS } from '@dsh-claude-style/engine/parts-table'
import { openAttachmentForm } from '../../fixtures/attachment-form.mjs'
import { host, spec } from '../../fixtures/behaviour.mjs'
import { partClass } from '../../fixtures/parts.mjs'

const CARD = host('composer.card')
const DARK = host('shell.dark-theme')
const REMOVE = partClass(CONVERSATION_PARTS, 'attachment-remove')

export default spec({ page: 'composer' }, ({ test }) => {
  test('the upload track paints over the preview and both image actions remain reachable', async (t) => {
    await openAttachmentForm(t)
    const preview = t.page.locator(`${CARD} button:has(img)`).first()
    await preview.evaluate((button, removeClass) => {
      // Both upload modes share this positioned sibling. Leave it hit-testable
      // so the browser can report its paint order against the preview.
      const track = document.createElement('span')
      track.style.cssText = 'position:absolute;bottom:6px;left:8px;right:8px;height:2px'
      const remove = document.createElement('button')
      remove.className = removeClass
      remove.style.cssText = 'top:4px;right:4px;width:18px;height:18px'
      button.after(track, remove)
    }, REMOVE)
    await t.settle()
    for (const dark of [false, true]) {
      const painted = await preview.evaluate((button, [theme, on]) => {
        document.body.toggleAttribute(theme, on)
        const track = button.nextElementSibling
        const onTop = (node) => {
          const box = node.getBoundingClientRect()
          const layers = document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          return node.contains(layers[0]) && layers.includes(button)
        }
        return { track: onTop(track), preview: onTop(button), remove: onTop(track.nextElementSibling) }
      }, [DARK, dark])
      t.expectThat.equal(painted, { track: true, preview: true, remove: true }, `upload paint order in ${dark ? 'dark' : 'light'} mode`)
    }
  })
})
