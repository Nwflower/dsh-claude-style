/**
 * @capability account-menu
 * @features account
 * @risk A settings shortcut exposes a partial account menu or dismisses it before its settings row arrives.
 */
import { spec } from '../../fixtures/behaviour.mjs'

async function partialMenu(t, complete) {
  await t.prefs({ collapseFooter: false })
  return t.page.evaluate(async ([menuSelector, complete]) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true, cancelable: true }))
    const row = document.querySelector(menuSelector + ' [aria-keyshortcuts]')
    const menu = row.closest(menuSelector)
    const parent = row.parentElement
    row.remove()
    await Promise.resolve()
    const hidden = getComputedStyle(menu).visibility
    if (complete) parent.append(row)
    return hidden
  }, [t.host('shell.menu'), complete])
}

export default spec({ page: 'desktop' }, ({ test }) => {
  test('the shortcut keeps the portal hidden while the host mounts its rows separately', async t => {
    const visibility = await partialMenu(t, true)
    t.expectThat.equal(visibility, 'hidden', 'the partial menu is hidden before paint')
    const dialog = t.page.getByRole('dialog').filter({ hasText: 'Settings' })
    await dialog.waitFor()
    t.expectThat.equal(await dialog.count(), 1, 'the delayed settings row opens exactly one dialog')
  })

  test('an incomplete menu closes and a later manual opening stays with the reader', async t => {
    await partialMenu(t, false)
    const trigger = t.page.locator(t.host('shell.account-trigger'))
    await t.page.waitForFunction(selector => document.querySelector(selector).getAttribute('aria-expanded') === 'false', t.host('shell.account-trigger'))
    await trigger.click()
    await t.settle()
    t.expectThat.equal(await trigger.getAttribute('aria-expanded'), 'true', 'the expired drive releases its subscription')
  })
})
