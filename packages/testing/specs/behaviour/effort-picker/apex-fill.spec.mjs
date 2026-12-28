/**
 * A ranked apex keeps the strongest tier-coloured fill when an unranked rung
 * stands above it. The top rung alone owns the dot matrix; the apex below it
 * keeps a visible accent fill until the reader moves the knob to that top stop.
 *
 * @capability effort-picker
 * @features effort
 * @risk A reader at Max sees a neutral grey fill that names no strength when the model offers another named level above Max.
 */
import { spec } from '../../fixtures/behaviour.mjs'

/** Give the reasoning model an unranked level after Max, then seat it on Max. */
async function seatOnMaxBelowTop(t) {
  await t.page.evaluate(async () => {
    const directory = window.__dshSmokeHost.modelDirectories.directoryFor('smoke-session')
    const groups = directory.store.getSnapshot().groups.map(group => ({
      ...group,
      models: group.models.map(model => {
        if (model.id !== 'deepseek-reasoner') return model
        return {
          ...model,
          reasoning: {
            ...model.reasoning,
            efforts: [...model.reasoning.efforts, { id: 'custom', name: 'Custom' }],
          },
        }
      }),
    }))
    directory.replaceGroups(groups)
    await directory.select({ provider: 'deepseek-official', model: 'deepseek-reasoner', reasoningEffort: 'max' })
  })
  await t.settle()
}

export default spec({ page: 'effort' }, ({ test }) => {
  test('Max keeps the apex tier fill when a higher rung owns the dot matrix', async (t) => {
    await seatOnMaxBelowTop(t)
    await t.page.click(t.surface('effort.trigger'))
    await t.settle()

    const card = t.surface('effort.card')
    t.expectThat.equal(await t.read.attribute(card, t.surface.attribute('effort.tier')), 'apex', 'Max resolves to the strongest ranked tier')
    t.expectThat.equal(await t.read.attribute(card, t.surface.attribute('effort.apex')), null, 'the higher rung, not Max, owns the dot matrix')

    const fill = t.surface('effort.fill')
    t.expectThat.equal(await t.read.computed(fill, 'background-image') !== 'none', true, 'Max paints a tier gradient instead of the neutral default fill')
    t.expectThat.equal(Number(await t.read.computed(fill, 'opacity')), 1, 'the apex fill stays visible without the matrix')
  })
})
