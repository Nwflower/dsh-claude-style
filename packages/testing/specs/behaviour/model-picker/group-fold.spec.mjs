/**
 * A provider group keeps the fold the reader chose when the model menu closes,
 * opens again and survives a page reload. Groups the reader leaves alone follow
 * the default-fold preference.
 *
 * @capability model-picker
 * @features model
 * @risk Reopening the model menu resets every provider group, losing the reader's manual expand or fold choice.
 */
import { spec } from '../../fixtures/behaviour.mjs'

/** Read a group heading and whether the models it controls are hidden. */
async function readGroup(t, name) {
  const toggle = t.page.getByRole('button', { name, exact: true })
  const state = await toggle.evaluate((element) => ({
    expanded: element.getAttribute('aria-expanded'),
    hidden: document.getElementById(element.getAttribute('aria-controls'))?.hidden,
  }))
  return state
}

/** Close the cards with the keyboard and wait for the open state to clear. */
async function close(t) {
  await t.page.keyboard.press('Escape')
  await t.settle()
}

export default spec({ page: 'model-account' }, ({ test }) => {
  test('a manually adjusted group keeps its state while untouched groups follow the default', async (t) => {
    await t.prefs({ modelGroupsFolded: true })
    await t.page.locator(t.surface('model.trigger')).click()
    await t.settle()

    t.expectThat.equal(await readGroup(t, 'DeepSeek Account'), { expanded: 'false', hidden: true }, 'the untouched group starts folded')
    t.expectThat.equal(await readGroup(t, 'Z.ai'), { expanded: 'false', hidden: true }, 'the adjusted group also starts folded')

    await t.page.getByRole('button', { name: 'Z.ai', exact: true }).click()
    await t.settle()
    t.expectThat.equal(await readGroup(t, 'Z.ai'), { expanded: 'true', hidden: false }, 'the press expands the chosen group')

    await close(t)
    await t.page.locator(t.surface('model.trigger')).click()
    await t.settle()
    t.expectThat.equal(await readGroup(t, 'Z.ai'), { expanded: 'true', hidden: false }, 'reopening restores the manual expansion')
    t.expectThat.equal(await readGroup(t, 'DeepSeek Account'), { expanded: 'false', hidden: true }, 'the untouched group still follows the default')

    await t.page.reload({ waitUntil: 'domcontentloaded' })
    await t.page.waitForFunction(() => window.__smoke !== undefined)
    await t.settle()
    await t.prefs({ modelGroupsFolded: false })
    await t.page.locator(t.surface('model.trigger')).click()
    await t.settle()
    t.expectThat.equal(await readGroup(t, 'Z.ai'), { expanded: 'true', hidden: false }, 'the manual expansion survives a page reload')
    t.expectThat.equal(await readGroup(t, 'DeepSeek Account'), { expanded: 'true', hidden: false }, 'the untouched group follows the new default')

    await t.page.getByRole('button', { name: 'Z.ai', exact: true }).click()
    await t.settle()
    await close(t)
    await t.page.locator(t.surface('model.trigger')).click()
    await t.settle()
    t.expectThat.equal(await readGroup(t, 'Z.ai'), { expanded: 'false', hidden: true }, 'a later manual fold replaces the saved expansion')
  })
})
