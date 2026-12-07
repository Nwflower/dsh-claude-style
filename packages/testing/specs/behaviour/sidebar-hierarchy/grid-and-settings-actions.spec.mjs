/**
 * The sidebar scroll area keeps every content track sized to its content even
 * when a host defines a 5-track scroll grid (DSH 0.2.2-rc.5) with explicit
 * `grid-area` on the panel list and workspace region, and the footer keeps the
 * host's `sidebar.settings.action` bar above the account row without overlap.
 *
 * @capability sidebar-hierarchy
 * @features account, engine
 * @risk On DSH 0.2.2-rc.5 the panel list collapses into a 2px track and overlaps the session list, or the sidebar settings action buttons overlap the account row.
 */
import { host, spec, surface } from '../../fixtures/behaviour.mjs'

const PART = surface.attribute('skin.part')
const ACCOUNT_ROW = surface('account.row')
const SETTINGS_ACTIONS_SELECTOR = host('shell.sidebar-settings-actions')
const SETTINGS_ACTIONS_ATTR = SETTINGS_ACTIONS_SELECTOR.slice(1, -1)

export default spec({ page: 'account' }, ({ test }) => {
  test('a 5-track sidebar scroll grid keeps the panel list above the workspace region without overlap', async (t) => {
    const boxes = await t.page.evaluate((part) => {
      const root = document.querySelector(`[${part}~="sidebar-root"]`)
      if (root === null) throw new Error('the stand-in sidebar root is missing')
      const style = document.createElement('style')
      style.textContent = `
        .test-five-track-scroll {
          display: grid;
          grid-template-columns: 4px minmax(0, 1fr) 6px;
          grid-template-rows: 8px max-content max-content 2px max-content;
          align-content: start;
        }
        .test-five-track-scroll::before { content: ''; grid-area: 1 / 2; }
        .test-five-track-scroll::after { content: ''; grid-area: 4 / 2; }
        .test-five-track-panels { grid-area: 3 / 2; display: flex; flex-direction: column; }
        .test-five-track-region { grid-area: 5 / 2; display: flex; flex-direction: column; }
      `
      document.head.appendChild(style)

      const scrollArea = document.createElement('div')
      scrollArea.className = '_scrollArea_test_1 test-five-track-scroll'
      scrollArea.setAttribute(part, 'sidebar-scroll-area')

      const panelList = document.createElement('nav')
      panelList.className = '_panelList_test_1 test-five-track-panels'
      panelList.setAttribute(part, 'panel-list')
      for (const label of ['Search', 'Plugins', 'More']) {
        const button = document.createElement('button')
        button.type = 'button'
        button.setAttribute(part, 'panel-row')
        button.style.height = '28px'
        button.textContent = label
        panelList.appendChild(button)
      }

      const regionArea = document.createElement('div')
      regionArea.className = '_regionArea_test_1 test-five-track-region'
      regionArea.setAttribute(part, 'region-area')
      const session = document.createElement('div')
      session.style.height = '40px'
      session.textContent = 'Sessions'
      regionArea.appendChild(session)

      scrollArea.append(panelList, regionArea)
      root.appendChild(scrollArea)

      const panelRect = panelList.getBoundingClientRect()
      const regionRect = regionArea.getBoundingClientRect()
      scrollArea.remove()
      style.remove()
      return {
        panelHeight: Math.round(panelRect.height),
        panelBottom: Math.round(panelRect.bottom),
        regionTop: Math.round(regionRect.top),
        regionHeight: Math.round(regionRect.height),
      }
    }, PART)

    t.expectThat.equal(boxes.panelHeight >= 80, true, 'panel list keeps its full content height: ' + JSON.stringify(boxes))
    t.expectThat.equal(boxes.regionHeight >= 40, true, 'workspace region keeps its height: ' + JSON.stringify(boxes))
    t.expectThat.equal(boxes.panelBottom <= boxes.regionTop, true, 'panel list does not overlap the workspace region: ' + JSON.stringify(boxes))
  })

  test('sidebar settings action buttons stack above the account row without overlapping it', async (t) => {
    await t.page.evaluate(({ part, actionsAttr }) => {
      const settingsArea = document.querySelector(`[${part}~="foot-area"] > [${part}~="settings-area"]`)
      if (settingsArea === null) throw new Error('the stand-in settings area is missing')
      const bar = document.createElement('div')
      bar.setAttribute(actionsAttr, '')
      for (const label of ['Maintenance', 'Phone']) {
        const button = document.createElement('button')
        button.type = 'button'
        button.style.height = '28px'
        button.textContent = label
        bar.appendChild(button)
      }
      settingsArea.appendChild(bar)
    }, { part: PART, actionsAttr: SETTINGS_ACTIONS_ATTR })
    await t.settle()

    const boxes = await t.page.evaluate(({ part, actionsSelector, accountRow }) => {
      const foot = document.querySelector(`[${part}~="foot-area"]`)
      const bar = foot.querySelector(actionsSelector)
      const account = foot.querySelector(accountRow)
      const barRect = bar.getBoundingClientRect()
      const accountRect = account.getBoundingClientRect()
      return {
        barHeight: Math.round(barRect.height),
        barBottom: Math.round(barRect.bottom),
        accountTop: Math.round(accountRect.top),
        accountHeight: Math.round(accountRect.height),
      }
    }, { part: PART, actionsSelector: SETTINGS_ACTIONS_SELECTOR, accountRow: ACCOUNT_ROW })

    t.expectThat.equal(boxes.barHeight >= 28, true, 'settings action bar keeps its visible height: ' + JSON.stringify(boxes))
    t.expectThat.equal(boxes.accountHeight >= 28, true, 'account row keeps its visible height: ' + JSON.stringify(boxes))
    t.expectThat.equal(boxes.barBottom <= boxes.accountTop, true, 'settings action bar clears the account row: ' + JSON.stringify(boxes))
  })
})
