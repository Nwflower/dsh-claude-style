/**
 * The host serves the settings form through a Cordis service whose provider can
 * reload under a live page (D75). The scope that injected it owns what it bound:
 * when the service leaves, its scope disposes the form and the subscriptions on
 * the old controller, and the replacement service is bound when it arrives.
 *
 * @capability settings-sync
 * @features engine, settings
 * @risk The settings page keeps writing through the controller the host already replaced, so a change the reader makes never reaches the document and another device's change never shows.
 */
import { afterEach, expect, test } from 'vitest'
import { adoptSettingsForm, clearPrefsAttributes, disposePrefsBinding, readPrefs } from '@dsh-claude-style/client/mechanisms'
import { createInjectedScope } from '../../fixtures/injected-scope'

const NAMESPACE = 'ui-skin-test'

function settingsService(values: Record<string, unknown>) {
  const formListeners = new Set<() => void>()
  const form = {
    getSnapshot: () => ({ status: 'ready', value: { ...values } }),
    subscribe(listener: () => void) {
      formListeners.add(listener)
      return () => { formListeners.delete(listener) }
    },
    set: () => Promise.resolve(true),
  }
  const directoryListeners = new Set<() => void>()
  const directory = [{ ns: NAMESPACE }]
  const mirror = {
    getSnapshot: () => ({ status: 'ready' as const, view: { namespaces: directory } }),
    subscribe: (listener: () => void) => {
      directoryListeners.add(listener)
      return () => directoryListeners.delete(listener)
    },
    ensure: () => undefined,
  }
  const service = {
    describe: () => mirror,
    get: (name: string) => name === NAMESPACE ? form : undefined,
  }
  return { service, formListeners }
}

/** A scope whose effects the test runs, as Cordis does when a dependency leaves. */
function injectedScope(current: () => unknown) {
  return createInjectedScope(
    (name: string) => name === 'configForms' ? current() : undefined,
    { entry: { id: `boot:${NAMESPACE}` } },
  )
}

afterEach(() => {
  disposePrefsBinding()
  clearPrefsAttributes()
})

test('the injected settings form is given back with its scope and the replacement is bound', () => {
  let current: unknown = settingsService({ headerBand: false }).service
  const first = injectedScope(() => current)
  adoptSettingsForm(first.scope)
  expect(readPrefs().headerBand).toBe(false)

  first.unload()
  const replacement = settingsService({ headerBand: true })
  current = replacement.service
  const second = injectedScope(() => current)
  adoptSettingsForm(second.scope)

  expect(readPrefs().headerBand).toBe(true)
  expect(replacement.formListeners.size).toBe(1)
})
