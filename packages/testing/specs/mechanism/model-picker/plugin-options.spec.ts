/**
 * Model menu third-party option rows and their panes: a zero-layout portal
 * bridge in `conversation.input.overlay` forwards the host's full
 * `SessionStandardProps` and `GlobalStandardProps` kit (such as
 * `useProjection` and host React context) into each
 * `conversation.input.model.options` entry mounted in the picker footer and
 * into the matching `conversation.input.model.pane` entry an option opens,
 * isolates per-entry failures, deduplicates duplicate session mounts, reacts
 * to dynamic slot changes and tears down cleanly when the last picker leaves.
 *
 * @capability model-picker
 * @features model
 * @risk Third-party model menu rows or panes calling `useProjection` or other standard session hooks crash and disappear behind the skin's model picker, duplicate across mounts, leave the card stuck on a pane, or leak slot registrations on teardown.
 */
import { React } from '../../fixtures/react'
import {
  HostThemeContext,
  cleanups,
  createSlotHost,
  createSource,
  runCleanups,
  settle,
} from '../../fixtures/slot-host'
import { afterEach, expect, test, vi } from 'vitest'
import { createPluginOptions, MODEL_OPTIONS_SLOT_KEY, MODEL_PANE_SLOT_KEY } from '@dsh-claude-style/client/mechanisms'
import type { HostSlotRegistration } from '@dsh-claude-style/contracts/services'
import { MODEL_MENU_PANE_ATTRIBUTE, MODEL_PLUGIN_OPTION_ID_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'

afterEach(() => {
  runCleanups()
  document.body.innerHTML = ''
})

/** A picker's option rows on the harness; the menu's own controls stay idle unless a test hands in its own. */
function createPicker(host: ReturnType<typeof createSlotHost>, controls: {
  locked?: () => boolean
  schedule?: () => void
  notice?: (text: string) => void
  dismiss?: () => void
  paneHost?: () => HTMLElement | null
  showPane?: (title: string) => void
  hidePane?: () => void
  restoreFocus?: () => void
} = {}) {
  return createPluginOptions({
    ctx: host.ctx,
    slots: () => host.slots,
    locked: controls.locked ?? (() => false),
    dismiss: controls.dismiss ?? (() => {}),
    notice: controls.notice ?? (() => {}),
    schedule: controls.schedule,
    paneHost: controls.paneHost,
    showPane: controls.showPane,
    hidePane: controls.hidePane,
    restoreFocus: controls.restoreFocus,
  })
}

function mountPicker(host: ReturnType<typeof createSlotHost>, picker: ReturnType<typeof createPicker>, sessionId: string) {
  host.mountBridge(sessionId)
  const footer = document.createElement('div')
  document.body.appendChild(footer)
  for (const row of picker.rows()) footer.appendChild(row)
  return footer
}

function paneHostElement() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  return host
}

function openPaneOption(key: string, title: string) {
  return function OptionRow(props: Record<string, unknown>) {
    const openPane = props.openPane as (pane: { key: string, title: string }) => void
    return React.createElement('button', { type: 'button', [MODEL_MENU_PANE_ATTRIBUTE]: key, onClick: () => openPane({ key, title }) }, title)
  }
}

function addOptionEntry(host: ReturnType<typeof createSlotHost>, id: string, component: unknown) {
  host.addEntry(MODEL_OPTIONS_SLOT_KEY, { options: { id }, component })
}

function addPaneEntry(host: ReturnType<typeof createSlotHost>, key: string, component: unknown, extra: Partial<HostSlotRegistration> = {}) {
  host.addEntry(MODEL_PANE_SLOT_KEY, { options: { key }, ...extra, component })
}

test('forwards host SessionStandardProps (useProjection), host context, inject hooks and stable callbacks into option rows', async () => {
  const host = createSlotHost('sess-1')
  host.projectionSource('potetoMode').set({ enabled: true })
  const counter = createSource(42)
  const injectCalls = vi.fn()
  const receivedReadModes: Array<unknown> = []
  let locked = false

  function PotetoRow(props: Record<string, unknown>) {
    const useProjection = props.useProjection as (key: string) => { enabled: boolean } | undefined
    const useWorkspaces = props.useWorkspaces as () => string
    const useCounter = props.useCounter as () => number
    const t = props.t as (key: string) => string
    const projected = useProjection('potetoMode')
    const workspace = useWorkspaces()
    const count = useCounter()
    const theme = React.useContext(HostThemeContext)
    receivedReadModes.push(props.readMode)
    return React.createElement(
      'div',
      { className: 'poteto-row' },
      `${t('label')}|${projected?.enabled ? 'on' : 'off'}|${workspace}|${count}|${theme}|${props.locked ? 'locked' : 'open'}`,
    )
  }

  host.addEntry(MODEL_OPTIONS_SLOT_KEY, { options: { id: 'agent-team' }, component: () => React.createElement('div', null, 'host-team') })
  host.addEntry(MODEL_OPTIONS_SLOT_KEY, {
    options: { id: 'pstack-poteto-mode' },
    locale: 'pstack.poteto',
    inject(sessionId) {
      injectCalls(sessionId)
      return {
        readMode: () => Promise.resolve(true),
        hooks: { counter },
      }
    },
    component: PotetoRow,
  })

  const pluginOptions = createPicker(host, { locked: () => locked })
  cleanups.push(() => pluginOptions.dispose())

  expect(host.bridgeRegistrations.length).toBe(1)
  const bridge = host.mountBridge('sess-1')
  const footer = document.createElement('div')
  document.body.appendChild(footer)
  const rows = pluginOptions.rows()
  expect(rows.map(node => node.getAttribute(MODEL_PLUGIN_OPTION_ID_ATTRIBUTE))).toEqual(['pstack-poteto-mode'])
  for (const row of rows) footer.appendChild(row)
  await settle()

  expect(bridge.hostContainer.childNodes.length).toBe(0)
  expect(footer.textContent).toBe('pstack.poteto:label|on|workspace-main|42|host-theme|open')

  host.projectionSource('potetoMode').set({ enabled: false })
  counter.set(99)
  await settle()
  expect(footer.textContent).toBe('pstack.poteto:label|off|workspace-main|99|host-theme|open')

  // Refreshing locked state keeps the cached inject callback identity intact.
  locked = true
  pluginOptions.refresh()
  await settle()
  expect(footer.textContent).toBe('pstack.poteto:label|off|workspace-main|99|host-theme|locked')
  expect(injectCalls).toHaveBeenCalledTimes(1)
  expect(new Set(receivedReadModes).size).toBe(1)
})

test('deduplicates multiple bridge mounts for the same session and hands over on unmount', async () => {
  const host = createSlotHost('sess-dup')
  let mounts = 0
  function TrackedRow() {
    React.useEffect(() => {
      mounts += 1
      return () => { mounts -= 1 }
    }, [])
    return React.createElement('span', null, 'single-row')
  }
  host.addEntry(MODEL_OPTIONS_SLOT_KEY, { options: { id: 'tracked' }, component: TrackedRow })

  const pluginOptions = createPicker(host)
  cleanups.push(() => pluginOptions.dispose())

  const footer = document.createElement('div')
  document.body.appendChild(footer)
  expect(host.bridgeRegistrations.length).toBe(1)
  for (const row of pluginOptions.rows()) footer.appendChild(row)

  const first = host.mountBridge('sess-dup')
  const second = host.mountBridge('sess-dup')
  await settle()
  expect(footer.textContent).toBe('single-row')
  expect(mounts).toBe(1)

  first.unmount()
  await settle()
  expect(footer.textContent).toBe('single-row')
  expect(mounts).toBe(1)

  second.unmount()
  await settle()
  expect(mounts).toBe(0)
})

test('isolates failing rows and dynamic slot updates, and ref-counts bridge teardown across pickers', async () => {
  const host = createSlotHost('sess-err')
  // cost: D92 — the isolation check reads the warning's call count; silencing it keeps the run's output clean.
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  cleanups.push(() => warn.mockRestore())

  const wake = vi.fn()
  const firstPicker = createPicker(host, { schedule: wake })
  const secondPicker = createPicker(host)
  cleanups.push(() => firstPicker.dispose())
  cleanups.push(() => secondPicker.dispose())

  expect(host.bridgeRegistrations.length).toBe(1)

  const beforeSig = firstPicker.signature()
  host.addEntry(MODEL_OPTIONS_SLOT_KEY, {
    options: { id: 'broken-inject' },
    inject() { throw new Error('inject boom') },
    component: () => React.createElement('span', null, 'never'),
  } as HostSlotRegistration)
  host.addEntry(MODEL_OPTIONS_SLOT_KEY, {
    options: { id: 'healthy' },
    component: () => React.createElement('span', null, 'still-here'),
  } as HostSlotRegistration)
  expect(wake).toHaveBeenCalledTimes(2)
  expect(firstPicker.signature()).not.toBe(beforeSig)

  const footer = document.createElement('div')
  document.body.appendChild(footer)
  for (const row of firstPicker.rows()) footer.appendChild(row)
  host.mountBridge('sess-err')
  await settle()

  expect(footer.querySelector(`[${MODEL_PLUGIN_OPTION_ID_ATTRIBUTE}="broken-inject"]`)?.childNodes.length).toBe(0)
  expect(footer.querySelector(`[${MODEL_PLUGIN_OPTION_ID_ATTRIBUTE}="healthy"]`)?.textContent).toBe('still-here')
  expect(warn).toHaveBeenCalled()

  // Disposing one picker keeps the shared bridge alive; disposing the last removes it.
  firstPicker.dispose()
  expect(host.bridgeRegistrations.length).toBe(1)
  secondPicker.dispose()
  expect(host.bridgeRegistrations.length).toBe(0)
})

test('opens a keyed pane from an option row with the host controls and standard session kit', async () => {
  const host = createSlotHost('sess-pane')
  host.projectionSource('paneMode').set({ value: 'ready' })
  const dismiss = vi.fn()
  const notice = vi.fn()
  const showPane = vi.fn()
  const hidePane = vi.fn()
  const injectCalls = vi.fn()
  const paneHost = paneHostElement()
  let locked = false
  let paneProps: Record<string, unknown> | undefined

  function Pane(props: Record<string, unknown>) {
    paneProps = props
    const useProjection = props.useProjection as (key: string) => { value: string } | undefined
    const t = props.t as (key: string) => string
    const projected = useProjection('paneMode')
    return React.createElement('button', {
      type: 'button',
      onClick: () => (props.dismiss as () => void)(),
    }, `${t('title')}|${projected?.value ?? ''}|${String(props.locked)}|${String(props.sessionId)}|${typeof props.reportFailure}`)
  }

  addOptionEntry(host, 'agents-pane', openPaneOption('agents-pane', 'Squad & Harness'))
  addPaneEntry(host, 'agents-pane', Pane, {
    locale: 'agents',
    inject(sessionId) {
      injectCalls(sessionId)
      return { marker: 'from-inject' }
    },
  })

  const picker = createPicker(host, {
    locked: () => locked,
    dismiss,
    notice,
    paneHost: () => paneHost,
    showPane,
    hidePane,
  })
  cleanups.push(() => picker.dispose())
  const footer = mountPicker(host, picker, 'sess-pane')
  await settle()

  expect(footer.textContent).toBe('Squad & Harness')
  ;(footer.querySelector('button') as HTMLButtonElement).click()
  await settle()

  expect(showPane).toHaveBeenCalledWith('Squad & Harness')
  expect(hidePane).not.toHaveBeenCalled()
  expect(picker.paneOpen()).toBe(true)
  expect(paneHost.textContent).toBe('agents:title|ready|false|sess-pane|function')
  expect(paneProps?.marker).toBe('from-inject')
  expect(injectCalls).toHaveBeenCalledTimes(1)
  expect(injectCalls).toHaveBeenCalledWith('sess-pane')

  locked = true
  picker.refresh()
  await settle()
  expect(paneHost.textContent).toBe('agents:title|ready|true|sess-pane|function')
  expect(injectCalls).toHaveBeenCalledTimes(1)

  ;(paneHost.querySelector('button') as HTMLButtonElement).click()
  await settle()
  expect(picker.paneOpen()).toBe(false)
  expect(hidePane).toHaveBeenCalled()
  expect(dismiss).toHaveBeenCalledTimes(1)
  expect(paneHost.textContent).toBe('')
})

test('closes a pane whose slot entry leaves, and restores the option row focus on a deliberate close', async () => {
  const host = createSlotHost('sess-pane')
  const hidePane = vi.fn()
  const paneHost = paneHostElement()
  addOptionEntry(host, 'agents-option', openPaneOption('agents-pane', 'Squad & Harness'))
  addPaneEntry(host, 'agents-pane', () => React.createElement('span', null, 'pane body'))
  const picker = createPicker(host, { paneHost: () => paneHost, showPane: () => {}, hidePane })
  cleanups.push(() => picker.dispose())
  const footer = mountPicker(host, picker, 'sess-pane')
  await settle()

  const option = footer.querySelector('button') as HTMLButtonElement
  option.click()
  await settle()
  expect(paneHost.textContent).toBe('pane body')

  host.clearEntries(MODEL_PANE_SLOT_KEY)
  picker.refresh()
  await settle()
  expect(picker.paneOpen()).toBe(false)
  expect(paneHost.textContent).toBe('')
  expect(hidePane).toHaveBeenCalledTimes(1)

  addPaneEntry(host, 'agents-pane', () => React.createElement('span', null, 'pane again'))
  option.click()
  await settle()
  expect(picker.paneOpen()).toBe(true)

  option.blur()
  expect(picker.closePane(true)).toBe(true)
  await settle()
  expect(picker.paneOpen()).toBe(false)
  expect(document.activeElement).toBe(option)
  expect(picker.closePane(true)).toBe(false)
})

test('opens a registered pane from the hovered option row', async () => {
  const host = createSlotHost('sess-pane')
  const showPane = vi.fn()
  const paneHost = paneHostElement()
  addOptionEntry(host, 'agents-option', openPaneOption('agents-pane', 'Squad & Harness'))
  addPaneEntry(host, 'agents-pane', () => React.createElement('span', null, 'pane body'))
  const picker = createPicker(host, { paneHost: () => paneHost, showPane, hidePane: () => {} })
  cleanups.push(() => picker.dispose())
  const footer = mountPicker(host, picker, 'sess-pane')
  await settle()

  const row = footer.firstElementChild as HTMLElement
  row.dispatchEvent(new MouseEvent('mouseenter'))
  await vi.waitFor(() => expect(picker.paneOpen()).toBe(true))
  expect(showPane).toHaveBeenCalledWith('Squad & Harness')
  expect(paneHost.textContent).toBe('pane body')
  expect(picker.panePinned()).toBe(false)
  paneHost.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  expect(picker.panePinned()).toBe(true)
  row.dispatchEvent(new MouseEvent('mouseleave'))
  expect(picker.paneOpen()).toBe(true)
})

test('reports an option whose pane has no registered entry and leaves the root view standing', async () => {
  const host = createSlotHost('sess-missing')
  const notice = vi.fn()
  const showPane = vi.fn()
  const paneHost = paneHostElement()
  addOptionEntry(host, 'missing-option', openPaneOption('missing-pane', 'Missing'))
  const picker = createPicker(host, { notice, paneHost: () => paneHost, showPane })
  cleanups.push(() => picker.dispose())
  const footer = mountPicker(host, picker, 'sess-missing')
  await settle()

  ;(footer.querySelector('button') as HTMLButtonElement).click()
  await settle()
  expect(notice).toHaveBeenCalledTimes(1)
  expect(String(notice.mock.calls[0]?.[0])).toContain('pane')
  expect(showPane).not.toHaveBeenCalled()
  expect(picker.paneOpen()).toBe(false)
})
