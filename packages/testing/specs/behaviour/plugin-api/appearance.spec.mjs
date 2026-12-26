/**
 * @capability plugin-api
 * @features composer,model
 * @risk Integrations read stale typography after a handoff or keep remeasuring on unrelated preferences and DOM changes.
 */
import { spec } from '../../fixtures/behaviour.mjs'

export default spec({ page: 'chat-send' }, ({ test }) => {
  test('appearance notifications follow the painted theme through handoff and release', async t => {
    await t.prefs({ composerScope: 'all', typeface: 'claude', pageZoom: '100', interfaceFontSize: '100', motion: 'full' })
    await t.page.evaluate(([card, size]) => {
      const api = window.__DSH_CLAUDE_STYLE_CONTROLS__
      const events = []
      const stop = api.subscribe('appearance', value => {
        const styled = !!getComputedStyle(document.querySelector(card)).getPropertyValue(size)
        events.push([value.active, styled, value.pageZoom, value.interfaceFontScale, value.reducedMotion])
      })
      window.appearanceReading = { events, stop }
    }, [t.host('composer.card'), t.surface.property('composer.input-size')])
    const readings = () => t.page.evaluate(() => window.appearanceReading.events)
    const initial = [true, true, 1, 1, false]
    await t.prefs({ modelGroupsFolded: true })
    await t.page.evaluate(() => {
      const sibling = document.createElement('aside')
      document.body.append(sibling)
      for (let i = 0; i < 100; i++) sibling.textContent = String(i)
      sibling.remove()
    })
    await t.settle()
    t.expectThat.equal(await readings(), [initial], 'the first notification is synchronous and unrelated writes are silent')
    await t.prefs({ pageZoom: '125', interfaceFontSize: '120' })
    const scaled = [true, true, 1.25, 1.2, false]
    await t.prefs({ typeface: 'system' })
    t.expectThat.equal(await readings(), [initial, scaled, scaled], 'one notification per change including a font-only change')
    const owner = t.host('shell.skin-center')
    for (const enabled of [true, false]) {
      await t.page.evaluate(([attr, on]) => document.documentElement.toggleAttribute(attr, on), [owner, enabled])
      await t.settle()
    }
    await t.page.evaluate(() => window.appearanceReading.stop())
    await t.prefs({ pageZoom: '100' })
    const events = await readings()
    t.expectThat.equal(events.map(event => event[0]), [true, true, true, false, true], 'a single yield and return, then silence')
    t.expectThat.equal(events.at(-1), scaled, 'the sheet and both scale factors are available inside the takeover callback')
  })
})
