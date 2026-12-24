/**
 * @capability custom-brand
 * @features brand,settings,engine
 * @risk A cold page flashes the default palette or keeps a deleted scheme after the host answers.
 */
import { APPEARANCE_OVERLAY_PATH } from '@dsh-claude-style/contracts/routes'
import { spec } from '../../fixtures/behaviour.mjs'

export default spec({ page: 'late-forms' }, ({ test }) => {
  test('a reload paints the last scheme until each host source replaces its own values', async t => {
    const seed = t.surface.property('brand.custom-canvas-light')
    const canvas = () => t.page.evaluate(key => document.body.style.getPropertyValue(key), seed)
    const serve = async () => {
      await t.page.evaluate(() => window.__serveNamespace())
      await t.settle()
    }
    const reload = async overlay => {
      await t.page.route(`**${APPEARANCE_OVERLAY_PATH}`, route => route.fulfill({ json: { ok: true, value: overlay } }), { times: 1 })
      await t.page.reload({ waitUntil: 'domcontentloaded' })
      await t.page.waitForFunction(() => window.__smoke !== undefined)
      await t.settle()
    }

    await serve()
    const plain = await canvas()
    const scheme = { id: 'dawn', base: 'claude', background: { light: '#f5e8f0' } }
    await t.prefs({ paletteColors: scheme.id, paletteSchemes: [scheme] })
    const chosen = await canvas()
    t.expectThat.equal(chosen !== plain, true, 'the form paints a custom canvas')

    const override = { ...scheme, background: { light: '#eff5ea' } }
    await reload({ paletteSchemeOverrides: [JSON.stringify(override)] })
    const edited = await canvas()
    t.expectThat.equal(edited !== chosen && edited !== plain, true, 'a fresh overlay updates the remembered form')
    await reload({})
    t.expectThat.equal(await canvas(), chosen, 'an empty overlay restores the file scheme before the form answers')
    await serve()
    t.expectThat.equal(await canvas(), plain, 'the fresh form retires the last startup hint')
  })
})
