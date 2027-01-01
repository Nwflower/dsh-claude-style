/**
 * The dedicated dsh-mobile page pins its drawer toggle to the header's top-left
 * corner and keeps the conversation tabs on their own row. The skin's desktop
 * inline seat must yield there, then resume when the dedicated page leaves.
 *
 * @capability view-tabs
 * @features view-tabs
 * @risk On a phone, the orange selected-tab line crosses the Claude brand mark
 *   and the tabs cover the conversation title.
 */
import { HEADER_PARTS } from '@dsh-claude-style/engine/parts-table'
import { host, spec } from '../../fixtures/behaviour.mjs'
import { partClass } from '../../fixtures/parts.mjs'

const MOBILE = host('composer.dedicated-mobile')
const HEADER_SLOT = host.attributes('shell.header-slot')
const TABS = host.attributes('header.conversation-tabs')
const CLASSES = {
  header: partClass(HEADER_PARTS, 'conversation-header'),
  row: partClass(HEADER_PARTS, 'title-row'),
  cluster: partClass(HEADER_PARTS, 'title-cluster'),
  title: partClass(HEADER_PARTS, 'header-title'),
  tabs: partClass(HEADER_PARTS, 'view-tabs'),
  list: partClass(HEADER_PARTS, 'view-tabs-list'),
  tab: partClass(HEADER_PARTS, 'view-tab'),
}

function mountMobileHeader(t) {
  return t.page.evaluate(([slotAttrs, tabAttrs, classes]) => {
    document.body.style.margin = '0'
    const toggle = document.createElement('div')
    toggle.id = 'fixture-drawer-toggle'
    toggle.style.cssText = 'position:fixed;left:0;top:0;width:50px;height:52px;z-index:244;box-sizing:border-box;padding:4px'
    const mark = document.createElement('span')
    mark.style.cssText = 'display:block;width:18px;height:18px;background:currentColor'
    toggle.append(mark)

    const slot = document.createElement('div')
    for (const [name, value] of slotAttrs) slot.setAttribute(name, value)
    slot.style.cssText = 'box-sizing:border-box;width:calc(100% - 16px);margin:0 8px'
    const header = document.createElement('div')
    header.id = 'fixture-session-header'
    header.className = classes.header
    header.style.cssText = 'box-sizing:border-box;width:100%;padding:4px 8px 4px 42px'
    const row = document.createElement('div')
    row.id = 'fixture-title-row'
    row.className = classes.row
    row.style.cssText = 'display:flex;align-items:center;height:32px;min-width:0'
    const cluster = document.createElement('div')
    cluster.className = classes.cluster
    cluster.style.cssText = 'display:flex;flex:1 1 0;align-items:center;min-width:0'
    const title = document.createElement('span')
    title.id = 'fixture-session-title'
    title.className = classes.title
    title.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
    title.textContent = 'Session title'
    cluster.append(title)
    row.append(cluster)

    const tabs = document.createElement('div')
    tabs.id = 'fixture-tabs-row'
    tabs.className = classes.tabs
    tabs.style.cssText = 'box-sizing:border-box;width:100%;min-height:28px;padding:0 6px'
    const list = document.createElement('div')
    list.className = classes.list
    list.style.cssText = 'display:flex;align-items:center;gap:10px;width:max-content'
    for (const [name, value] of tabAttrs) list.setAttribute(name, value)
    list.setAttribute('role', 'tablist')
    for (const [label, selected] of [['Chat', true], ['Trajectory', false]]) {
      const tab = document.createElement('button')
      tab.type = 'button'
      tab.className = classes.tab
      tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-selected', String(selected))
      tab.textContent = label
      list.append(tab)
    }
    tabs.append(list)
    header.append(row, tabs)
    slot.append(header)
    document.body.prepend(toggle, slot)
  }, [HEADER_SLOT, TABS, CLASSES])
}

function setDedicatedMobile(t, active) {
  return t.page.evaluate(([selector, active]) => {
    const className = selector.slice('html.'.length)
    document.documentElement.classList.toggle(className, active)
  }, [MOBILE, active])
}

async function readHeader(t) {
  const [position, strip, titleRow, title, toggle] = await Promise.all([
    t.read.computed('#fixture-tabs-row', 'position'),
    t.read.box('#fixture-tabs-row'),
    t.read.box('#fixture-title-row'),
    t.read.box('#fixture-session-title'),
    t.read.box('#fixture-drawer-toggle'),
  ])
  return { position, strip, titleRow, title, toggle }
}

async function readMobile(t) {
  await setDedicatedMobile(t, true)
  await t.settle()
  return readHeader(t)
}

export default spec({ page: 'view-tabs' }, ({ test }) => {
  test('the dedicated mobile header keeps the tabs below its title and clear of the drawer mark', async (t) => {
    await t.page.setViewportSize({ width: 390, height: 844 })
    await mountMobileHeader(t)
    await t.settle()
    const desktop = await readHeader(t)
    t.expectThat.equal(desktop.position, 'absolute', 'the desktop header moves its tabs beside the title')

    const mobile = await readMobile(t)
    t.expectThat.equal(mobile.position, 'static', 'the tab strip stays in the mobile row')
    t.expectThat.equal(mobile.strip.top >= mobile.titleRow.bottom - 0.5, true, 'the tab strip starts below the title row')
    t.expectThat.boxesApart(mobile.strip, mobile.title, 'the tab strip does not cover the title')
    t.expectThat.boxesApart(mobile.strip, mobile.toggle, 'the tab strip does not cross the drawer mark')
    t.expectThat.equal(mobile.title.width > 0, true, 'the conversation title keeps a drawn box')

    await setDedicatedMobile(t, false)
    await t.settle()
    const restored = await readHeader(t)
    t.expectThat.equal(restored.position, 'absolute', 'leaving the dedicated mobile page restores the desktop inline seat')
  })
})
