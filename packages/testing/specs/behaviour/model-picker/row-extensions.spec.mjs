/**
 * @capability model-picker
 * @features model
 * @risk Quota plugins retain callbacks for closed menus or recycled rows, label the wrong provider, or leave placeholders after the last plugin unloads.
 */
import { spec } from '../../fixtures/behaviour.mjs'

const option = 'model-option.trailing'
const group = 'model-group.trailing'
const label = (t, point) => `[${t.surface.attribute('skin.extension')}="${point}"]`
const badges = (t, point, card) => t.page.locator(t.surface(card)).locator(label(t, point))

async function open(t) {
  await t.page.locator(t.surface('model.trigger')).click()
  await t.settle()
  await t.page.getByRole('menuitem', { name: 'More models' }).click()
  await t.settle()
}

async function register(t) {
  await t.page.evaluate(({ option, group }) => {
    const api = window.__DSH_CLAUDE_STYLE_CONTROLS__
    const state = window.modelBadges = { live: new Set(), draws: 0, duplicateCleanup: false }
    const draw = (slot, context) => {
      state.live.add(slot)
      state.draws++
      slot.textContent = context.modelId === undefined
        ? context.providerId
        : `${context.providerId}/${context.modelId}/${context.selected}`
      return () => {
        if (!state.live.delete(slot)) state.duplicateCleanup = true
      }
    }
    state.stopOptions = api.register(option, draw)
    state.stopGroups = api.register(group, draw)
  }, { option, group })
}

async function checkBindings(t, count) {
  const mounted = await t.page.evaluate(() => {
    const { live, duplicateCleanup } = window.modelBadges
    return [live.size, [...live].every(slot => slot.isConnected), duplicateCleanup]
  })
  t.expectThat.equal(mounted, [count, true, false], 'only live rows retain their consumers, each release runs once')
  t.expectThat.equal(await t.read.count(`${label(t, option)}, ${label(t, group)}`), count, 'each active consumer has exactly one slot')
}

async function unregister(t) {
  await t.page.evaluate(() => {
    const { stopOptions, stopGroups } = window.modelBadges
    stopOptions()
    stopOptions()
    stopGroups()
  })
  await checkBindings(t, 0)
}

export default spec({ page: 'model-account' }, ({ test }) => {
  test('a plugin can hand its badges to a successor synchronously during cleanup', async t => {
    await open(t)
    for (const point of [option, group]) {
      const counts = await t.page.evaluate(([name, selector]) => {
        const api = window.__DSH_CLAUDE_STYLE_CONTROLS__
        let next
        let draws = 0
        const release = api.register(name, () => () => {
          next ??= api.register(name, slot => {
            slot.textContent = 'balance'
            draws++
          })
        })
        const total = () => document.querySelectorAll(selector).length
        const initial = total()
        release()
        const current = total()
        next()
        return [initial, draws, current, total()]
      }, [point, label(t, point)])
      t.expectThat.equal(counts, [3, 3, 3, 0], 'one replacement per live row across both menus')
    }
  })

  test('late registration decorates both open cards without replacing the name, and another consumer leaves the first mounted', async t => {
    await open(t)
    const main = badges(t, option, 'model.card')
    const more = badges(t, option, 'model.sub-card')
    t.expectThat.equal(await main.count() + await more.count(), 0, 'a picker without consumers has no option slots')
    await register(t)
    await checkBindings(t, 6)
    t.expectThat.equal(await main.allTextContents(), ['deepseek-account/deepseek-flash/true', 'zai/glm-5.3/false'], 'identities on the first card')
    t.expectThat.equal(await more.allTextContents(), ['ocg/deepseek-flash/false'], 'the same model id on a different provider')
    t.expectThat.equal(await badges(t, group, 'model.card').allTextContents(), ['deepseek-account', 'zai'], 'named main groups')
    t.expectThat.equal(await badges(t, group, 'model.sub-card').allTextContents(), ['ocg'], 'named search group')
    t.expectThat.equal(await t.read.text(t.surface('model.sub-label')), 'Gateway', 'the original provider name remains')
    const draws = await t.page.evaluate(({ point, selector }) => {
      const stop = window.__DSH_CLAUDE_STYLE_CONTROLS__.register(point, slot => { slot.textContent = 'quota' })
      const count = [...document.querySelectorAll(selector)].filter(slot => slot.textContent === 'quota').length
      stop()
      return [window.modelBadges.draws, count, document.querySelectorAll(selector).length]
    }, { point: option, selector: label(t, option) })
    t.expectThat.equal(draws, [6, 3, 3], 'adding and removing another badge preserves all initial consumers')
    await unregister(t)
    t.expectThat.equal(await t.page.getByRole('menuitemradio', { name: 'Gateway Flash' }).count(), 1, 'the original option remains selectable')
  })

  test('selection, filtering, dismissal and reopening follow the actual rows retained by the menu', async t => {
    await register(t)
    await checkBindings(t, 0)
    await open(t)
    await checkBindings(t, 6)
    const field = t.page.locator(t.surface('model.search-field'))
    await field.fill('deepseek-flash')
    await t.settle()
    await checkBindings(t, 8)
    const more = badges(t, option, 'model.sub-card')
    t.expectThat.equal(await more.allTextContents(), ['deepseek-account/deepseek-flash/true', 'ocg/deepseek-flash/false'], 'search carries the selection across providers')
    await t.page.evaluate(() => window.__dshSmokeHost.modelDirectories.directoryFor('smoke-session').select({ provider: 'ocg', model: 'deepseek-flash' }))
    await t.settle()
    t.expectThat.equal(await more.allTextContents(), ['deepseek-account/deepseek-flash/false', 'ocg/deepseek-flash/true'], 'selection updates retained search rows')
    await checkBindings(t, 10)
    // The first Escape clears the query, the second dismisses both levels.
    await t.page.keyboard.press('Escape')
    await t.settle()
    t.expectThat.equal(await field.inputValue(), '', 'the first Escape cleared the query')
    await t.page.keyboard.press('Escape')
    await t.settle()
    t.expectThat.equal(await t.read.attribute(t.surface('model.trigger'), 'aria-expanded'), 'false', 'both levels were dismissed')
    await checkBindings(t, 0)
    await open(t)
    await checkBindings(t, 8)
    await unregister(t)
  })

  test('a large catalog only mounts badges on the current window and releases them on keyboard navigation', async t => {
    await t.page.evaluate(() => {
      const directory = window.__dshSmokeHost.modelDirectories.directoryFor('smoke-session')
      const list = directory.store.getSnapshot().groups.slice()
      const models = Array.from({ length: 384 }, (_, i) => ({ id: String(i).padStart(3, '0') }))
      list.push({ id: 'catalog', name: 'Catalog', models })
      directory.replaceGroups(list)
    })
    await register(t)
    await open(t)
    const more = badges(t, option, 'model.sub-card')
    const gateway = t.page.getByRole('menuitemradio', { name: 'Gateway Flash' })
    const windowMatches = async () => {
      const mounted = await t.read.count(t.surface('model.sub-row'))
      t.expectThat.equal(mounted > 0 && mounted < 384, true, 'a subset of the catalog is mounted')
      t.expectThat.equal(await more.count(), mounted, 'only mounted rows carry a badge')
      await checkBindings(t, mounted + 6)
    }
    await windowMatches()
    await t.page.keyboard.press('ArrowUp')
    await gateway.waitFor({ state: 'detached' })
    await windowMatches()
    await t.page.keyboard.press('ArrowDown')
    await gateway.waitFor({ state: 'visible' })
    await windowMatches()
    await unregister(t)
  })
})
