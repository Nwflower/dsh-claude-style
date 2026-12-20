/**
 * A session row with a host-supplied device line under its title keeps both
 * lines at their full height and inside the row's plate, while rows without a
 * second line keep the skin's relaxed and compact density.
 *
 * @capability sidebar-hierarchy
 * @features workspace
 * @risk A fixed row height shrinks a two-line title stack until the device line overlaps the title or leaves the plate.
 */
import { spec } from '../../fixtures/behaviour.mjs'

export default spec({ page: 'desktop' }, ({ test }) => {
  test('a two-line session row grows in both densities', async (t) => {
    await t.prefs({ sidebarLayout: 'relaxed' })
    const fixture = await t.page.evaluate((titleSelector) => {
      const title = document.querySelector(titleSelector)
      if (title === null) throw new Error('the stand-in page has no session title')
      const row = title.closest('[role="treeitem"]')
      if (row === null) throw new Error('the session title is not inside a row')
      const control = row.cloneNode(true)
      control.classList.add('device-fixture-control')
      row.after(control)
      const style = document.createElement('style')
      style.textContent = [
        '.device-fixture-row { display: flex; align-items: center; gap: 6px; box-sizing: border-box; min-height: 48px; padding: 6px 8px; }',
        '.device-fixture-stack { display: flex; flex: 1; flex-direction: column; justify-content: center; min-width: 0; height: 100%; gap: 2px; }',
        '.device-fixture-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; line-height: 18px; }',
      ].join('\n')
      document.head.append(style)
      for (const candidate of document.querySelectorAll('[role="treeitem"]:not(.device-fixture-control)')) candidate.classList.add('device-fixture-row')
      const stack = document.createElement('span')
      stack.className = 'device-fixture-stack'
      title.replaceWith(stack)
      stack.append(title)
      const device = document.createElement('span')
      device.className = 'device-fixture-meta'
      device.textContent = '来自 DESKTOP-REGRESSION'
      stack.append(device)
      return { row: title.closest('[role="treeitem"]') !== null }
    }, t.surface('sidebar.session-title'))
    t.expectThat.equal(fixture.row, true, 'the fixture keeps the title inside its session row')

    const read = () => t.page.evaluate((titleSelector) => {
      const title = document.querySelector(titleSelector)
      const row = title?.closest('[role="treeitem"]')
      const device = row?.querySelector('.device-fixture-meta')
      if (title === null || row === null || device === null) throw new Error('the two-line fixture is incomplete')
      const box = (element) => {
        const rect = element.getBoundingClientRect()
        return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left, width: rect.width, height: rect.height }
      }
      const control = document.querySelector('.device-fixture-control')
      if (control === null) throw new Error('the fixture has no single-line control row')
      const lineHeight = (element) => Number.parseFloat(getComputedStyle(element).lineHeight)
      return {
        row: box(row), title: box(title), device: box(device),
        titleLine: lineHeight(title), deviceLine: lineHeight(device),
        controlHeight: box(control).height,
        overflow: row.scrollHeight - row.clientHeight,
      }
    }, t.surface('sidebar.session-title'))

    for (const layout of ['relaxed', 'compact']) {
      await t.prefs({ sidebarLayout: layout })
      const shown = await t.page.evaluate((attribute) => document.body.getAttribute(attribute), t.surface.attribute('skin.sidebar-layout'))
      t.expectThat.equal(shown, layout, `the sidebar carries the ${layout} density`)
      const state = await read()
      const single = layout === 'relaxed' ? 28 : 24
      t.expectThat.equal(state.controlHeight, single, `${layout}: a single-line row keeps its density`)
      t.expectThat.equal(state.title.height >= state.titleLine, true, `${layout}: the title keeps its full line height`)
      t.expectThat.equal(state.device.height >= state.deviceLine, true, `${layout}: the device line keeps its full line height`)
      t.expectThat.boxWithin(state.title, state.row, `${layout}: the title stays inside the session row`)
      t.expectThat.boxWithin(state.device, state.row, `${layout}: the device line stays inside the session row`)
      t.expectThat.boxesApart(state.title, state.device, `${layout}: the title and device line do not overlap`)
      t.expectThat.equal(state.overflow <= 1, true, `${layout}: the row encloses its two lines without vertical overflow`)
    }
  })
})
