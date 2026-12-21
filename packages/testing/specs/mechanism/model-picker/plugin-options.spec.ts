/**
 * Model menu third-party option rows: a zero-layout portal bridge in
 * `conversation.input.overlay` forwards the host's full `SessionStandardProps`
 * and `GlobalStandardProps` kit (such as `useProjection` and host React
 * context) into each `conversation.input.model.options` entry mounted in the
 * picker footer, isolates per-row failures, deduplicates duplicate session
 * mounts, reacts to dynamic slot changes and tears down cleanly when the last
 * picker leaves.
 *
 * @capability model-picker
 * @features model
 * @risk Third-party model menu rows calling `useProjection` or other standard session hooks crash and disappear behind the skin's model picker, duplicate across mounts, or leak slot registrations on teardown.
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
import { createPluginOptions, createPluginPane, MODEL_OPTIONS_SLOT_KEY, MODEL_PANE_SLOT_KEY } from '@dsh-claude-style/client/mechanisms'
import type { HostSlotRegistration } from '@dsh-claude-style/contracts/services'
import { MODEL_PLUGIN_OPTION_ID_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'

afterEach(() => {
  runCleanups()
  document.body.innerHTML = ''
})

/** A picker's option rows on the harness; the menu's own controls stay idle unless a test hands in its own. */
function createPicker(host: ReturnType<typeof createSlotHost>, controls: { locked?: () => boolean, schedule?: () => void, openPane?: (pane: { key: string, title: string }) => boolean } = {}) {
  return createPluginOptions({
    ctx: host.ctx,
    slots: () => host.slots,
    locked: controls.locked ?? (() => false),
    dismiss: () => {},
    notice: () => {},
    openPane: controls.openPane ?? (() => false),
    schedule: controls.schedule,
  })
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

test('opens a keyed plugin pane with the session kit and menu controls, and releases it on close', async () => {
  const host = createSlotHost('sess-pane')
  let locked = false
  const back = vi.fn()
  const pane = createPluginPane({
    ctx: host.ctx,
    slots: () => host.slots,
    locked: () => locked,
    dismiss: () => {},
    notice: () => {},
    onBack: back,
  })
  cleanups.push(() => pane.dispose())
  document.body.appendChild(pane.root)
  host.mountBridge('sess-pane')
  host.addEntry(MODEL_PANE_SLOT_KEY, {
    options: { key: 'targets' },
    component: (props: Record<string, unknown>) => React.createElement('div', { id: 'pane-probe' }, `${String(props.sessionId)}|${props.locked === true ? 'locked' : 'open'}|${typeof props.dismiss}`),
  })
  expect(pane.open({ key: 'missing', title: 'Missing' }, null)).toBe(false)
  expect(pane.open({ key: 'targets', title: 'Squads & Harness' }, document.body)).toBe(true)
  await settle()
  expect(pane.root.hidden).toBe(false)
  expect(pane.root.getAttribute('aria-label')).toBe('Squads & Harness')
  expect(pane.root.textContent).toContain('Squads & Harness')
  expect(pane.root.querySelector('#pane-probe')?.textContent).toBe('sess-pane|open|function')
  locked = true
  expect(pane.refresh()).toBe(true)
  await settle()
  expect(pane.root.querySelector('#pane-probe')?.textContent).toBe('sess-pane|locked|function')
  pane.close()
  await settle()
  expect(pane.root.hidden).toBe(true)
  expect(pane.root.querySelector('#pane-probe')).toBeNull()
})
