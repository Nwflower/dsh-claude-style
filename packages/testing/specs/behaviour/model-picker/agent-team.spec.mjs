/**
 * The host's model menu carries an Agent Teams switch (the session's saved
 * team selection). The skin's picker replaces that menu, so it draws the
 * switch itself: under the model rows, reading the session's `agentTeam`
 * projection, saving through `remote.agentTeams`, saving the same choice as the
 * default for new roots, and asking before it turns the team off in a session
 * that has already sent a model request. The host's dialog and toast primitives
 * are inert; the specs read the warning handed to the Toast root.
 *
 * @capability model-picker
 * @features model
 * @risk A reader who turns on agent teamwork from the model picker finds no switch, a switch that does not save, or one that turns a running session's team off without asking.
 */
import { spec } from '../../fixtures/behaviour.mjs'
import { MODEL_SEAT_NAME } from '../../fixtures/model-seat.mjs'

const modelButton = (page) => page.getByRole('button', { name: MODEL_SEAT_NAME })
const teamSwitch = (page) => page.getByRole('switch', { name: 'Enable agent teamwork' })
const DEFAULT_WARNING = 'Team mode changed for this session. Could not confirm the default was saved for new sessions.'

const lastToast = (page) => page.evaluate(() => {
  for (let index = window.__roots.length - 1; index >= 0; index -= 1) {
    const text = window.__roots[index].tree?.props?.text
    if (typeof text === 'string') return text
  }
  return null
})

export default spec({ page: 'effort' }, ({ test }) => {
  test('the switch stands under the model rows and saves the session and new-session default', async (t) => {
    await modelButton(t.page).click()
    await t.settle()
    t.expectThat.equal(await teamSwitch(t.page).getAttribute('aria-checked'), 'false', 'a session with no saved selection reads off')
    await teamSwitch(t.page).click()
    await t.settle()
    t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.calls), [['smoke-session', true]], 'the press saves the selection for the shown session')
    t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.defaultCalls), [['defaultEnabled', true]], 'the same choice becomes the default for new sessions')
    t.expectThat.equal(await teamSwitch(t.page).getAttribute('aria-checked'), 'true', 'the saved projection turns the switch on')
  })

  for (const failure of ['refused', 'rejected']) {
    test(`a ${failure} default write keeps the session on and warns`, async (t) => {
      await modelButton(t.page).click()
      await t.settle()
      await t.page.evaluate(kind => { window.__agentTeam.defaultFail = kind }, failure)
      await teamSwitch(t.page).click()
      await t.settle()
      t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.enabled()), true, 'the shown session keeps its saved selection')
      t.expectThat.equal(await lastToast(t.page), DEFAULT_WARNING, 'the reader learns that new sessions did not receive the default')
    })
  }

  test('an unavailable default form keeps the session on and warns', async (t) => {
    await modelButton(t.page).click()
    await t.settle()
    await t.page.evaluate(() => { window.__agentTeam.disableDefault() })
    await teamSwitch(t.page).click()
    await t.settle()
    t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.enabled()), true, 'the shown session keeps its saved selection')
    t.expectThat.equal(await lastToast(t.page), DEFAULT_WARNING, 'the reader learns that the default could not be saved')
  })

  test('a press anywhere on the row toggles it', async (t) => {
    await modelButton(t.page).click()
    await t.settle()
    await t.page.getByText('Enable agent teamwork').click()
    await t.settle()
    t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.enabled()), true, 'the label presses the switch')
  })

  test('turning it off before the session has sent a request needs no confirmation', async (t) => {
    await modelButton(t.page).click()
    await t.settle()
    await teamSwitch(t.page).click()
    await t.settle()
    await teamSwitch(t.page).click()
    await t.settle()
    t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.calls.length), 2, 'both presses saved')
    t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.defaultCalls), [['defaultEnabled', true], ['defaultEnabled', false]], 'both choices become the new-session default')
    t.expectThat.equal(await t.page.getByRole('dialog').count(), 0, 'no dialog stands')
  })

  test('turning it off after a model request asks first instead of saving', async (t) => {
    await modelButton(t.page).click()
    await t.settle()
    await teamSwitch(t.page).click()
    await t.settle()
    await t.page.evaluate(() => window.__agentTeam.start(true))
    await t.settle()
    await teamSwitch(t.page).click()
    await t.settle()
    t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.calls.length), 1, 'the press that would turn the team off saves nothing before the reader confirms')
    t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.enabled()), true, 'the team stays on while the confirmation is up')
  })

  test('a failed save leaves the switch where it was', async (t) => {
    await modelButton(t.page).click()
    await t.settle()
    await t.page.evaluate(() => { window.__agentTeam.failNext = 'gateway refused' })
    await teamSwitch(t.page).click()
    await t.settle()
    t.expectThat.equal(await t.page.evaluate(() => window.__agentTeam.calls.length), 1, 'the press asked the host to save')
    t.expectThat.equal(await teamSwitch(t.page).getAttribute('aria-checked'), 'false', 'the switch shows the saved selection, not the press')
  })
})
