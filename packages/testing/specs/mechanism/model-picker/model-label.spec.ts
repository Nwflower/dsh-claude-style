/**
 * The host's inline model label in the rebuilt picker rows: a plugin that
 * registers `conversation.input.model.label` draws the row's own words through
 * the slot bridge, receiving the owner props the host passes (`provider`,
 * `model`, `placement`, `selected`) beside the standard session kit, its
 * `inject(sessionId)` face and its `t`. A picker with no contribution keeps the
 * skin's own label, a hand-back repaints the rows, a row that left the page
 * takes its portal with it, and the teardown hands the bridge back.
 *
 * @capability model-picker
 * @features model
 * @risk A third-party quota or status label registered for the host's model rows never reaches the skin's picker, renders with another row's model or session, keeps drawing after it was handed back, or leaves a portal on a row that left the page.
 */
import { React } from '../../fixtures/react'
import {
  cleanups,
  createSlotHost,
  createSource,
  runCleanups,
  settle,
} from '../../fixtures/slot-host'
import { afterEach, expect, test, vi } from 'vitest'
import { MODEL_LABEL_SLOT_KEY, buildClaimedModelLabel, buildModelLabel, createModelLabel } from '@dsh-claude-style/client/mechanisms'
import type { HostModelEntry, HostModelGroup, HostSlotRegistration } from '@dsh-claude-style/contracts/services'
import { surfaceSelector } from '../../fixtures/surface'

const group: HostModelGroup = { id: 'deepseek-official', name: 'DeepSeek', models: [] }
const model: HostModelEntry = { id: 'deepseek-v4', name: 'DeepSeek V4' }
const otherModel: HostModelEntry = { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' }

afterEach(() => {
  runCleanups()
  document.body.innerHTML = ''
})

function rowLine(): HTMLElement {
  const body = document.createElement('div')
  document.body.appendChild(body)
  const line = document.createElement('span')
  body.appendChild(line)
  return line
}

function createLabel(host: ReturnType<typeof createSlotHost>, wake: () => void = () => {}) {
  const label = createModelLabel({ ctx: host.ctx, slots: () => host.slots, schedule: wake })
  cleanups.push(() => label.dispose())
  return label
}

/** A contribution that writes every owner prop it was handed. */
function badgeComponent(props: Record<string, unknown>) {
  const owner = props.provider as { id: string, name?: string }
  const entry = props.model as HostModelEntry
  const t = props.t as ((key: string) => string) | undefined
  return React.createElement(
    'span',
    { className: 'third-party-badge' },
    `${entry.name}|${owner.id}|${owner.name ?? ''}|${String(props.placement)}|${props.selected ? 'on' : 'off'}|${t === undefined ? 'no-t' : t('quota')}`,
  )
}

test('keeps the vendor lockup beside the words a plugin owns', () => {
  const words = document.createElement('span')
  words.className = 'third-party-badge'
  words.textContent = 'DeepSeek V4 · 12.5M/100M'
  const line = document.createElement('span')
  line.appendChild(buildClaimedModelLabel('DeepSeek V4', 'deepseek', words))

  const lockup = line.querySelector(surfaceSelector('model.combine'))
  expect(lockup).not.toBeNull()
  expect(lockup!.getAttribute('aria-hidden')).toBe('true')
  expect(line.lastElementChild).toBe(words)
  expect(words.textContent).toBe('DeepSeek V4 · 12.5M/100M')
})


function expectScopedSvgIds(labels: HTMLElement[]) {
  const ids = labels.flatMap(label => [...label.querySelectorAll('[id]')].map(el => el.getAttribute('id')))
  expect(new Set(ids).size).toBe(ids.length)

  for (const label of labels) {
    const local = new Set([...label.querySelectorAll('[id]')].map(el => el.getAttribute('id')))
    for (const element of [label, ...label.querySelectorAll('*')]) {
      for (const attr of [...element.attributes]) {
        for (const match of attr.value.matchAll(/url\(\s*#([^)\s]+)\s*\)/g)) {
          expect(local.has(match[1])).toBe(true)
        }
        if (attr.name !== 'href' && attr.name !== 'xlink:href') continue
        const fragment = /^#([^\s]+)$/.exec(attr.value)
        if (fragment !== null) expect(local.has(fragment[1])).toBe(true)
      }
    }
  }
}

test('scopes every lockup clone ID and rewrites its internal references', () => {
  const first = buildModelLabel('Gemini 2.5 Pro', 'gemini')
  const second = buildModelLabel('Gemini 2.5 Flash', 'gemini')
  document.body.appendChild(first)
  document.body.appendChild(second)
  expectScopedSvgIds([first, second])
})

test('renders Meta lockup layers for Muse and Llama rows with isolated gradient IDs', () => {
  const muse = buildModelLabel('Muse Glimmer 1.5', 'meta')
  const llama = buildModelLabel('Llama 4 Scout', 'meta')
  document.body.appendChild(muse)
  document.body.appendChild(llama)

  for (const label of [muse, llama]) {
    const lockup = label.querySelector(surfaceSelector('model.combine'))
    expect(lockup).not.toBeNull()
    expect(lockup!.querySelector('.dsh-combine-mark-color')).not.toBeNull()
    expect(lockup!.querySelector('.dsh-combine-mark-mono')).not.toBeNull()
    expect(lockup!.querySelector('.dsh-combine-text')).not.toBeNull()
    expect(lockup!.querySelectorAll('linearGradient').length).toBe(13)
  }

  expectScopedSvgIds([muse, llama])
})

test('keeps wordmark-only brands without a vendor lockup', () => {
  const cases: Array<[string, string]> = [
    ['Jamba 1.6 Large', 'ai21'],
    ['Granite 3.3 8B', 'ibm'],
    ['SCNet-Max', 'scnet'],
  ]
  for (const [name, brand] of cases) {
    const label = buildModelLabel(name, brand)
    expect(label.querySelector(surfaceSelector('model.combine'))).toBeNull()
    expect(label.textContent).toBe(name)
  }
})

test('leaves a contribution alone when the brand table has no lockup', () => {
  const words = document.createElement('span')
  words.className = 'third-party-badge'
  words.textContent = 'Unlisted model'
  const line = document.createElement('span')
  line.appendChild(buildClaimedModelLabel('Unlisted model', null, words))

  expect(line.querySelector(surfaceSelector('model.combine'))).toBeNull()
  expect(line.textContent).toBe('Unlisted model')
})

test('leaves the row to the skin until a plugin claims the label', async () => {
  const host = createSlotHost('sess-plain')
  const label = createLabel(host)
  expect(label.cell(group, model, false)).toBeNull()
  expect(label.signature()).toContain('sess-plain')
})

test('draws the contribution into each row with the host owner props, its inject face and its t', async () => {
  const host = createSlotHost('sess-label')
  const quota = createSource('12.5M/100M')
  const injectCalls = vi.fn()
  const entry: HostSlotRegistration = {
    options: { id: 'quota-badge' },
    locale: 'pstack.quota',
    inject(sessionId) {
      injectCalls(sessionId)
      return { hooks: { quota } }
    },
    component: badgeComponent,
  }
  host.addEntry(MODEL_LABEL_SLOT_KEY, entry)

  const label = createLabel(host)

  const line = rowLine()
  const cell = label.cell(group, model, true)
  expect(cell).not.toBeNull()
  const otherCell = label.cell(group, otherModel, false)
  line.appendChild(cell!)
  line.appendChild(otherCell!)
  label.publish()

  expect(host.bridgeRegistrations.length).toBe(1)
  host.mountBridge('sess-label')
  await settle()

  const written = cell!.textContent ?? ''
  expect(written).toBe('DeepSeek V4|deepseek-official|DeepSeek|option|on|pstack.quota:quota')
  expect(otherCell!.textContent).toBe('DeepSeek V4 Flash|deepseek-official|DeepSeek|option|off|pstack.quota:quota')
  expect(injectCalls).toHaveBeenCalledTimes(1)
  expect(injectCalls).toHaveBeenCalledWith('sess-label')
})

test('repaints the rows when the claim is handed back, and drops the portal of a row that left the page', async () => {
  const host = createSlotHost('sess-hand-back')
  host.addEntry(MODEL_LABEL_SLOT_KEY, { options: { id: 'quota-badge' }, component: badgeComponent })

  const wake = vi.fn()
  const label = createLabel(host, wake)
  const before = label.signature()

  const line = rowLine()
  const kept = label.cell(group, model, false)
  const dropped = label.cell(group, otherModel, false)
  line.appendChild(kept!)
  line.appendChild(dropped!)
  label.publish()
  host.mountBridge('sess-hand-back')
  await settle()
  expect(dropped!.textContent).toContain('DeepSeek V4 Flash')

  // A row this paint no longer carries keeps no portal: its node left the page.
  dropped!.remove()
  label.publish()
  await settle()
  expect(dropped!.textContent).toBe('')
  expect(kept!.textContent).toContain('DeepSeek V4')

  host.clearEntries(MODEL_LABEL_SLOT_KEY)
  expect(wake).toHaveBeenCalled()
  expect(label.signature()).not.toBe(before)
  expect(label.cell(group, model, false)).toBeNull()
})

test('re-reads the registry on a wake from the picker when the host serves no subscription', async () => {
  const host = createSlotHost('sess-silent', { subscribe: false })
  const label = createLabel(host)
  expect(label.cell(group, model, false)).toBeNull()
  const plain = label.signature()

  // The ledger moves with no subscription to report it: only the wake the picker's
  // slots/changed handler sends drops the kept answer.
  host.addEntry(MODEL_LABEL_SLOT_KEY, { options: { id: 'quota-badge' }, component: badgeComponent })
  expect(label.cell(group, model, false)).toBeNull()
  label.invalidate()
  expect(label.signature()).not.toBe(plain)
  const cell = label.cell(group, model, false)
  expect(cell).not.toBeNull()
  const line = rowLine()
  line.appendChild(cell!)
  label.publish()
  host.mountBridge('sess-silent')
  await settle()
  expect(cell!.textContent).toContain('DeepSeek V4')

  host.clearEntries(MODEL_LABEL_SLOT_KEY)
  label.invalidate()
  expect(label.cell(group, model, false)).toBeNull()
})

test('hands the slot bridge back with the picker that owned it', async () => {
  const host = createSlotHost('sess-close')
  host.addEntry(MODEL_LABEL_SLOT_KEY, { options: { id: 'quota-badge' }, component: badgeComponent })

  const label = createModelLabel({ ctx: host.ctx, slots: () => host.slots })
  expect(host.bridgeRegistrations.length).toBe(1)
  label.dispose()
  expect(host.bridgeRegistrations.length).toBe(0)
})
