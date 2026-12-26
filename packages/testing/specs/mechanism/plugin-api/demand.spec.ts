/**
 * @capability plugin-api
 * @features model, home, chat-wait
 * @risk A page without companion plugins pays for idle observers, timers, measurements or placeholder nodes.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { installPluginApi } from '@dsh-claude-style/client/mechanisms'
import { DARK_THEME_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { moduleStops } from '../../fixtures/module-stops'

const stops = moduleStops()
afterEach(() => vi.restoreAllMocks())

test('publishing and probing the API starts no browser work (D40)', () => {
  const observers = [
    // cost: D40 — no idle mutation or size observation
    vi.spyOn(MutationObserver.prototype, 'observe'),
    vi.spyOn(ResizeObserver.prototype, 'observe'),
    // cost: D40 — no visibility gate or global input listener
    vi.spyOn(IntersectionObserver.prototype, 'observe'),
    vi.spyOn(EventTarget.prototype, 'addEventListener'),
    // cost: D40 — no frame or delayed work
    vi.spyOn(window, 'requestAnimationFrame'),
    vi.spyOn(window, 'setTimeout'),
    // cost: D40 — no polling or forced style resolution
    vi.spyOn(window, 'setInterval'),
    vi.spyOn(window, 'getComputedStyle'),
    // cost: D40 — no layout reads or measuring nodes
    vi.spyOn(Element.prototype, 'getBoundingClientRect'),
    vi.spyOn(document, 'createElement'),
  ]
  const previous = window.__DSH_CLAUDE_STYLE_CONTROLS__
  const dispose = installPluginApi(undefined as never, {})
  stops.push(dispose)
  const api = window.__DSH_CLAUDE_STYLE_CONTROLS__!
  const capabilities = [api.apiVersion, api.has('model-picker'), api.has('effort-card'), api.has('toString')]
  dispose()
  const calls = observers.map(watch => watch.mock.calls.length)
  expect(calls).toEqual(observers.map(() => 0))
  expect(capabilities).toEqual([1, true, true, false])
  expect(window.__DSH_CLAUDE_STYLE_CONTROLS__).toBe(previous)
  expect(() => api.subscribe('appearance', () => {})).toThrow()
})

test('appearance consumers share the body watch and the final unsubscribe releases it (D40)', async () => {
  // cost: D40 — the shared bus releases its observer after the last consumer
  const observe = vi.spyOn(MutationObserver.prototype, 'observe')
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
  const dispose = installPluginApi(undefined as never, {})
  stops.push(dispose)
  const api = window.__DSH_CLAUDE_STYLE_CONTROLS__!
  const dark = document.body.hasAttribute(DARK_THEME_ATTRIBUTE)
  stops.push(() => document.body.toggleAttribute(DARK_THEME_ATTRIBUTE, dark))
  const events: boolean[] = []
  const first = api.subscribe('appearance', event => events.push(event.dark))
  expect(observe).toHaveBeenCalledTimes(1)
  const second = api.subscribe('appearance', event => events.push(event.dark))
  expect(observe).toHaveBeenCalledTimes(1)
  first()
  first()
  document.body.toggleAttribute(DARK_THEME_ATTRIBUTE)
  await Promise.resolve()
  expect(events).toEqual([dark, dark, !dark])
  const count = disconnect.mock.calls.length
  second()
  expect(disconnect.mock.calls.length).toBeGreaterThan(count)
  document.body.toggleAttribute(DARK_THEME_ATTRIBUTE)
  await Promise.resolve()
  expect(events).toEqual([dark, dark, !dark])
  api.subscribe('appearance', event => events.push(event.dark))
  dispose()
  document.body.toggleAttribute(DARK_THEME_ATTRIBUTE)
  await Promise.resolve()
  expect(events).toEqual([dark, dark, !dark, dark])
})
