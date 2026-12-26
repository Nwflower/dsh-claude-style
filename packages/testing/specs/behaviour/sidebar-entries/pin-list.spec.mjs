/**
 * The sidebar's pin list is the host's own, held in the sidebar plugin's memory
 * and empty on every load. The skin stores it: the entries the reader took off
 * are replayed into the host's list once the panels stand, every later change of
 * the host list (its unpin button, its More menu, the dialog) is written back,
 * and a reload of the sidebar plugin replays the stored ids instead of storing
 * the empty list over them.
 *
 * @capability sidebar-entries
 * @features sidebar-entries
 * @risk An entry the reader took off the sidebar comes back after the host reloads, an unpin made with the host's own button is forgotten at the next start, or the host's reset list overwrites the stored choice.
 */
import { spec } from '../../fixtures/behaviour.mjs'
import { localClass } from '../../fixtures/parts.mjs'

/** The stored list, as the appearance overlay holds it. */
const stored = (page) => page.evaluate(() => window.__appearanceOverlay.sidebarHidden)
const calls = (page) => page.evaluate(() => window.__sidebarPins.calls)
const hostList = (page) => page.evaluate(() => window.__sidebarPins.unpinned())
/** The search entry's panel id, which the stand-in's sidebar keeps. */
const searchId = (page) => page.evaluate(() => window.__sidebarPins.searchId)

export default spec({ page: 'search' }, ({ test }) => {
  test('a delayed glyph releases its stored panel within the mount batch', async t => {
    await t.page.waitForFunction(() => window.__sidebarPins.unpinned().length > 0)
    await t.page.evaluate(([sidebar, listClass, rowClass, glyphClass]) => {
      // D101: let the real part walk mark the row before its SVG arrives.
      const list = document.createElement('nav')
      list.className = listClass
      const button = document.createElement('button')
      button.className = rowClass
      button.setAttribute('aria-label', window.__sidebarPins.searchId)
      const glyph = document.createElement('span')
      glyph.className = glyphClass
      button.append(glyph)
      list.append(button)
      document.querySelector(sidebar).append(list)
      window.__pendingGlyph = glyph
      window.__sidebarPins.reload()
    }, [t.host('shell.sidebar-slot'), localClass('panelList'), localClass('panelRow'), localClass('panelGlyph')])
    await t.settle()
    const state = await t.page.evaluate(async () => {
      const before = window.__sidebarPins.unpinned()
      window.__pendingGlyph.append(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
      await Promise.resolve()
      return { before, after: window.__sidebarPins.unpinned() }
    })
    t.expectThat.equal(state, { before: [], after: [await searchId(t.page)] }, 'the icon is copied before the host drops the row')
  })

  test('the stored entries are replayed into the host list once their panels are registered', async (t) => {
    await t.page.waitForFunction(() => window.__sidebarPins.unpinned().length > 0, undefined, { timeout: 5000 })
    const search = await searchId(t.page)
    t.expectThat.equal(await hostList(t.page), [search], 'the search entry the reader took off is unpinned in the host')
    t.expectThat.equal(await calls(t.page), [[search, false]], 'the host was told once')
    t.expectThat.equal(await stored(t.page), [search], 'the stored list stands as it was')
  })

  test('a change the host list makes is written back to the stored list', async (t) => {
    await t.page.waitForFunction(() => window.__sidebarPins.unpinned().length > 0, undefined, { timeout: 5000 })
    const search = await searchId(t.page)
    await t.page.evaluate(() => window.__sidebarPins.setPinned('another-panel', false))
    await t.page.waitForFunction(() => window.__appearanceOverlay.sidebarHidden.length === 2, undefined, { timeout: 5000 })
    t.expectThat.equal(await stored(t.page), [search, 'another-panel'], 'the unpin made with the host button is stored after the one already there')
    await t.page.evaluate((id) => window.__sidebarPins.setPinned(id, true), search)
    await t.page.waitForFunction(() => window.__appearanceOverlay.sidebarHidden.length === 1, undefined, { timeout: 5000 })
    t.expectThat.equal(await stored(t.page), ['another-panel'], 'pinning an entry back takes it out of the stored list')
  })

  test('a reload of the sidebar plugin replays the stored list instead of storing its empty one', async (t) => {
    await t.page.waitForFunction(() => window.__sidebarPins.unpinned().length > 0, undefined, { timeout: 5000 })
    const search = await searchId(t.page)
    await t.page.evaluate(() => window.__sidebarPins.reload())
    await t.page.waitForFunction(() => window.__sidebarPins.unpinned().length > 0, undefined, { timeout: 5000 })
    t.expectThat.equal(await hostList(t.page), [search], 'the reloaded host list holds the stored entry again')
    t.expectThat.equal(await stored(t.page), [search], 'the stored list was not replaced by the empty one')
  })

  test('a late-registered panel already in the stored list is hidden synchronously on registration', async (t) => {
    await t.page.waitForFunction(() => window.__sidebarPins.unpinned().length > 0, undefined, { timeout: 5000 })
    await t.page.evaluate(() => window.__sidebarPins.setPinned('late-panel', false))
    await t.page.waitForFunction(() => window.__appearanceOverlay.sidebarHidden.includes('late-panel'), undefined, { timeout: 5000 })
    await t.page.evaluate(() => window.__sidebarPins.reload())
    await t.page.waitForFunction(() => window.__sidebarPins.unpinned().length > 0, undefined, { timeout: 5000 })
    const immediate = await t.page.evaluate(() => {
      const dispose = window.__dshSmokeHost.slotRegistry.register({ name: 'sidebar.panellist', id: 'late-panel', label: 'Late' }, () => null)
      const list = window.__sidebarPins.unpinned()
      dispose()
      return list
    })
    t.expectThat.equal(immediate.includes('late-panel'), true, 'the late panel is unpinned synchronously inside its slot registration')
  })
})
