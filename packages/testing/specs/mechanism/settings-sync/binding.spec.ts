/**
 * The binding between the skin's preferences and the host's settings form
 * (D75): a field this page is writing keeps the reader's value while the host
 * re-publishes the document mid-write, a refused write lands back on the stored
 * value, and a change made elsewhere is adopted once nothing of ours is in flight.
 * The host's form writes only when the spec settles it.
 *
 * @capability settings-sync
 * @features engine, settings
 * @risk A switch the reader flips in settings jumps back and forth while the host saves it, or a choice made on another device never arrives on this page.
 */
import { expect, test } from 'vitest'
import { createSettingsBinding } from '@dsh-claude-style/engine/settings-binding'
import type { HostContext } from '@dsh-claude-style/engine/host'

function hostForm(values: Record<string, unknown>) {
  let held = { ...values }
  let revision = 1
  const listeners = new Set<() => void>()
  const queued: { name: string, value: unknown, resolve(accepted: boolean): void }[] = []
  const refusedByConfig = new Set<string>()

  /** Publish the document the mirror holds: a fresh value object, as a re-read gives. */
  function publish() {
    held = { ...held }
    for (const listener of [...listeners]) listener()
  }

  /** The form the host serves now: a rebuild mints a new one and leaves the earlier one serving nobody. */
  let minted = 0
  function makeForm() {
    const mine = ++minted
    return {
      getSnapshot: () => minted === mine
        ? { status: 'ready', value: held, revision }
        : { status: 'unavailable', value: undefined, revision },
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      set(name: string, value: unknown) {
        // set() throws for a field path this Config does not carry, before anything crosses the wire.
        if (refusedByConfig.has(name)) throw new Error(`Config field "${name}" is not volatile`)
        return new Promise<boolean>(resolve => { queued.push({ name, value, resolve }) })
      },
    }
  }
  let form = makeForm()
  let directory: { ns: string }[] = [{ ns: 'ui-skin-test' }]
  const directoryListeners = new Set<() => void>()
  function serveDirectory() { for (const listener of [...directoryListeners]) listener() }
  const forms = {
    describe: () => ({
      getSnapshot: () => ({ status: 'ready', view: { namespaces: directory } }),
      subscribe(listener: () => void) {
        directoryListeners.add(listener)
        return () => { directoryListeners.delete(listener) }
      },
      ensure: () => {},
    }),
    get: () => form,
  }
  const ctx = {
    get: (name: string) => name === 'configForms' ? forms : undefined,
    fiber: { entry: { id: 'boot:ui-skin-test' } },
  } as unknown as HostContext

  return {
    ctx,
    publish,
    /** One field changing elsewhere, which the document then carries. */
    change(name: string, value: unknown) {
      held = { ...held, [name]: value }
      revision += 1
      publish()
    },
    /** The host answers the oldest queued write; an accepted one lands in the document first. */
    settle(accepted: boolean) {
      const write = queued.shift()
      if (write === undefined) throw new Error('no write is queued')
      if (accepted) {
        held = { ...held, [write.name]: write.value }
        revision += 1
      }
      publish()
      write.resolve(accepted)
    },
    refuseByConfig(name: string) {
      refusedByConfig.add(name)
    },
    /**
     * The host rebuilds the namespace under the live page: the directory empties,
     * then serves the same name over a new controller, whose document carries the
     * other value. Nothing republishes into the old controller.
     */
    rebuild() {
      directory = []
      serveDirectory()
      form = makeForm()
      held = { ...held, headerBand: !held.headerBand }
      revision += 1
      directory = [{ ns: 'ui-skin-test' }]
      serveDirectory()
    },
  }
}

/** A binding over that host, collecting every value it adopts. */
function boundHost(values: Record<string, unknown>) {
  const host = hostForm(values)
  const adopted: Record<string, unknown>[] = []
  const stored: Record<string, unknown>[] = []
  const binding = createSettingsBinding({
    namespaces: ['dsh-test-skin'],
    adoptForm(value, snapshot) { adopted.push(value); stored.push(snapshot) },
  })
  expect(binding.adopt(host.ctx)).toBe(true)
  return { host, adopted, binding, seen: () => adopted.slice(-1)[0], confirmed: () => stored.slice(-1)[0] }
}

/** Let a chained write reach the form: set() is called one microtask after save(). */
const sent = () => new Promise(resolve => setTimeout(resolve, 0))

test('the form answers with the document it holds', () => {
  const { seen } = boundHost({ headerBand: true, viewTabs: true })
  expect(seen()).toEqual({ headerBand: true, viewTabs: true })
})

test('a field this page is writing keeps its value while the document is re-read mid-write', async () => {
  const { host, adopted, binding, seen } = boundHost({ headerBand: true, viewTabs: true })
  const saving = binding.save({ headerBand: false })
  await sent()
  const from = adopted.length
  host.publish()
  host.publish()
  expect(adopted.slice(from).map(value => value.headerBand)).toEqual([false, false])
  host.settle(true)
  expect(await saving).toBe(true)
  expect(seen()).toEqual({ headerBand: false, viewTabs: true })
})

test('a refused write lands on the stored value once it settles', async () => {
  const { host, binding, seen, confirmed } = boundHost({ headerBand: true })
  const saving = binding.save({ headerBand: false })
  await sent()
  host.publish()
  expect(seen()).toEqual({ headerBand: false })
  expect(confirmed()).toEqual({ headerBand: true })
  host.settle(false)
  expect(await saving).toBe(false)
  expect(seen()).toEqual({ headerBand: true })
})

test('a field the Config does not carry is released when set() refuses it', async () => {
  const { host, binding, seen } = boundHost({ headerBand: true })
  host.refuseByConfig('headerBand')
  expect(await binding.save({ headerBand: false })).toBe(false)
  host.publish()
  expect(seen()).toEqual({ headerBand: true })
})

test('an earlier write settling does not drop a later write to the same field', async () => {
  const { host, binding, seen } = boundHost({ headerBand: true })
  const first = binding.save({ headerBand: false })
  const second = binding.save({ headerBand: true })
  await sent()
  host.settle(true)
  await first
  // The document holds the first write's value while the second still crosses:
  // the reader's latest choice stands until that one answers.
  host.publish()
  expect(seen()).toEqual({ headerBand: true })
  host.settle(true)
  await second
  expect(seen()).toEqual({ headerBand: true })
})

test('a change from elsewhere is adopted once nothing of ours is in flight', async () => {
  const { host, binding, seen } = boundHost({ headerBand: true })
  const saving = binding.save({ headerBand: false })
  await sent()
  host.settle(true)
  await saving
  host.change('viewTabs', false)
  expect(seen()).toEqual({ headerBand: false, viewTabs: false })
})

test('a field the write did not carry is adopted while another one is held', async () => {
  const { host, binding, seen } = boundHost({ headerBand: true, viewTabs: true })
  const saving = binding.save({ headerBand: false })
  await sent()
  host.change('viewTabs', false)
  expect(seen()).toEqual({ headerBand: false, viewTabs: false })
  host.settle(true)
  await saving
})

test('a write with no form bound holds nothing', async () => {
  const host = hostForm({ headerBand: true })
  const adopted: Record<string, unknown>[] = []
  const binding = createSettingsBinding({ namespaces: ['dsh-test-skin'], adoptForm(value) { adopted.push(value) } })
  expect(await binding.save({ headerBand: false })).toBe(null)
  expect(binding.adopt(host.ctx)).toBe(true)
  host.change('viewTabs', false)
  expect(adopted.slice(-1)[0]).toEqual({ headerBand: true, viewTabs: false })
})

test('a namespace the host rebuilds is bound again', async () => {
  const { host, binding, seen } = boundHost({ headerBand: true })
  host.rebuild()
  // The controller the page held serves nobody now; the namespace the host
  // serves carries the rebuilt document.
  expect(seen()).toEqual({ headerBand: false })
  const saving = binding.save({ headerBand: true })
  await sent()
  host.settle(true)
  expect(await saving).toBe(true)
})
