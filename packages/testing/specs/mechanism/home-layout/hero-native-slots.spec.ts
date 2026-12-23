/**
 * Home native slot migration: `conversation.hero.headline` hoc layer and
 * `conversation.hero.workspace.mark` entry install through `slots.inject` only
 * while declared, switch cleanly back to legacy behavior on collapse, and the
 * workspace mark yields to `client-ui-exec-host`'s official mark.
 *
 * @capability home-layout
 * @features home
 * @risk On an older host the skin registers into undeclared hero slots, or after a slot collapse both native and legacy greetings run at once, or the home workspace chip shows two machine marks at once.
 */
import { afterEach, expect, test } from 'vitest'
import {
  ClaudeHeroHeadline,
  createHeroHeadline,
  createWorkspaceExecutionMark,
  HERO_HEADLINE_SLOT,
  HERO_WORKSPACE_MARK_SLOT,
  installWorkspaceExecutionMark,
} from '@dsh-claude-style/client/mechanisms'
import type { HostSlotRegistration } from '@dsh-claude-style/contracts/services'
import { React } from '../../fixtures/react'
import { createDeclaredSlotEnv, runCleanups, settle } from '../../fixtures/declared-slots'
import { surfaceSelector } from '../../fixtures/surface'

afterEach(() => {
  runCleanups()
  document.body.innerHTML = ''
})

test('ClaudeHeroHeadline replaces text in classic/studio layouts and leaves off mode children untouched', async () => {
  const env = createDeclaredSlotEnv()
  const hostLine = React.createElement('i', { 'data-test-default': 'yes' }, 'Host default line')
  const view = env.mount(React.createElement(ClaudeHeroHeadline, { layout: 'studio', username: 'Ada', draw: 0.1, children: hostLine }))
  await view.settled()
  const studioGreeting = view.container.querySelector(surfaceSelector('home.hero-greeting'))
  expect(studioGreeting?.textContent).toBe("What's up next, Ada?")
  expect(studioGreeting?.tagName).toBe('SPAN')

  view.update(React.createElement(ClaudeHeroHeadline, { layout: 'classic', username: 'Ada', draw: 0.5, children: hostLine }))
  await view.settled()
  const classicGreeting = view.container.querySelector(surfaceSelector('home.hero-greeting'))
  expect(classicGreeting).not.toBeNull()
  expect(classicGreeting?.textContent).not.toContain('{name}')

  view.update(React.createElement(ClaudeHeroHeadline, { layout: 'off', username: 'Ada', draw: 0.5, children: hostLine }))
  await view.settled()
  expect(view.container.querySelector(surfaceSelector('home.hero-greeting'))).toBeNull()
  expect(view.container.querySelector('[data-test-default]')?.textContent).toBe('Host default line')
})

test('createHeroHeadline follows slots.inject declaration lifetime and stops after dispose', async () => {
  const legacy = createDeclaredSlotEnv()
  const legacyChanges: boolean[] = []
  const legacyLayer = createHeroHeadline(legacy.ctx, active => legacyChanges.push(active))
  expect(legacy.injectedKeys).toContain(HERO_HEADLINE_SLOT)
  expect(legacyLayer.native()).toBe(false)
  expect(legacy.slots.entries(HERO_HEADLINE_SLOT)).toEqual([])
  expect(legacyChanges).toEqual([])
  legacyLayer.dispose()

  const env = createDeclaredSlotEnv({ declared: [HERO_HEADLINE_SLOT] })
  const changes: boolean[] = []
  const layer = createHeroHeadline(env.ctx, active => changes.push(active))
  expect(layer.native()).toBe(true)
  expect(changes).toEqual([true])
  const entries = env.slots.entries(HERO_HEADLINE_SLOT)
  expect(entries.length).toBe(1)
  expect(entries[0].options.id).toBe('claude-style-greeting')
  expect(entries[0].options.order).toBe(-10)

  const LayerComponent = entries[0].component as React.ComponentType<{ children?: React.ReactNode }>
  const view = env.mount(React.createElement(LayerComponent, null, React.createElement('span', null, 'Host default')))
  await view.settled()
  expect(view.container.querySelector(surfaceSelector('home.hero-greeting'))).not.toBeNull()
  expect(view.container.textContent).not.toBe('Host default')

  env.setDeclared(HERO_HEADLINE_SLOT, false)
  expect(layer.native()).toBe(false)
  expect(env.slots.entries(HERO_HEADLINE_SLOT)).toEqual([])
  expect(changes).toEqual([true, false])

  env.setDeclared(HERO_HEADLINE_SLOT, true)
  expect(layer.native()).toBe(true)
  expect(env.slots.entries(HERO_HEADLINE_SLOT).length).toBe(1)
  expect(changes).toEqual([true, false, true])

  layer.dispose()
  layer.dispose()
  expect(layer.native()).toBe(false)
  expect(env.slots.entries(HERO_HEADLINE_SLOT)).toEqual([])
  env.setDeclared(HERO_HEADLINE_SLOT, false)
  env.setDeclared(HERO_HEADLINE_SLOT, true)
  expect(layer.native()).toBe(false)
  expect(changes).toEqual([true, false, true])
  expect(env.slots.entries(HERO_HEADLINE_SLOT)).toEqual([])
})

type HeadlineLayerProps = { children?: React.ReactNode }

/** Host hoc composition contract (`scoped-slots.tsx`): ascending `order` sort, index 0 outermost, innermost renders `children`. */
function composedHeadlineTree(entries: readonly HostSlotRegistration[]): React.ReactNode {
  const layers = entries.slice().sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0))
  type RenderInner = (children: React.ReactNode) => React.ReactNode
  const render = layers.reduceRight<RenderInner>((renderInner, entry, index) => {
    const Layer = entry.component as React.ComponentType<HeadlineLayerProps>
    return (children) => {
      const body = React.createElement(Layer, null, renderInner(children))
      return index === 0 ? body : React.createElement('div', { style: { display: 'contents' } }, body)
    }
  }, (children) => children)
  const fallback = React.createElement('span', { 'data-test-default': 'yes' }, 'Host default line')
  return layers.length === 0 ? fallback : render(React.createElement('div', { style: { display: 'contents' } }, fallback))
}

/** Stand-in for `ui-settings-account` `HeroGreeting` (`order: 0`): replaces and drops `children` when signed in, else returns `children`. */
function accountGreetingLayer(signedIn: boolean): React.ComponentType<HeadlineLayerProps> {
  return function AccountGreeting({ children }) {
    if (!signedIn) return children ?? null
    return React.createElement('span', { 'data-test-account-greeting': 'yes' }, 'Account greeting')
  }
}

test('hero headline layer stays outermost to order 0 account-greeting in both registration orders and account modes', async () => {
  for (const signedIn of [true, false]) {
    let expectedMarkup = ''
    for (const officialFirst of [true, false]) {
      const env = createDeclaredSlotEnv({ declared: [HERO_HEADLINE_SLOT] })
      const Official = accountGreetingLayer(signedIn)
      let removeOfficial: () => void = () => {}
      if (officialFirst) removeOfficial = env.slots.register({ name: HERO_HEADLINE_SLOT, id: 'account-greeting', order: 0 }, Official)
      const layer = createHeroHeadline(env.ctx, () => {})
      if (!officialFirst) removeOfficial = env.slots.register({ name: HERO_HEADLINE_SLOT, id: 'account-greeting', order: 0 }, Official)

      const entries = env.slots.entries(HERO_HEADLINE_SLOT)
      expect(entries.length).toBe(2)
      expect(entries.find(entry => entry.options.id === 'claude-style-greeting')?.options.order).toBe(-10)

      const view = env.mount(composedHeadlineTree(entries))
      await view.settled()
      const greeting = view.container.querySelector(surfaceSelector('home.hero-greeting'))
      expect(greeting).not.toBeNull()
      expect((greeting?.textContent ?? '').length).toBeGreaterThan(0)
      expect(view.container.querySelector('[data-test-account-greeting]')).toBeNull()
      expect(view.container.querySelector('[data-test-default]')).toBeNull()
      expect(view.container.querySelectorAll('*').length).toBe(1)

      const clone = view.container.cloneNode(true) as HTMLElement
      const cloneGreeting = clone.querySelector(surfaceSelector('home.hero-greeting'))
      if (cloneGreeting !== null) cloneGreeting.textContent = 'GREETING'
      const markup = clone.innerHTML
      if (expectedMarkup === '') expectedMarkup = markup
      else expect(markup).toBe(expectedMarkup)

      layer.dispose()
      removeOfficial()
      expect(env.slots.entries(HERO_HEADLINE_SLOT)).toEqual([])
    }
  }
})

test('workspace execution mark renders phrasing host content, yields to exec-host mark and installs via slots.inject', async () => {
  const env = createDeclaredSlotEnv({ declared: [HERO_WORKSPACE_MARK_SLOT] })
  const installed = installWorkspaceExecutionMark(env.ctx)
  expect(env.injectedKeys).toContain(HERO_WORKSPACE_MARK_SLOT)
  const registered = env.slots.entries(HERO_WORKSPACE_MARK_SLOT)
  expect(registered.length).toBe(1)
  expect(registered[0].options.id).toBe('claude-style-execution-host')

  const Mark = createWorkspaceExecutionMark(env.slots)
  const useProjection = (key: string) => {
    const source = env.bindingSource(key)
    return React.useSyncExternalStore(source.subscribe, source.getSnapshot)
  }
  const view = env.mount(React.createElement(Mark, { useProjection }))
  expect(view.container.querySelector(surfaceSelector('home.hero-host-mark'))).toBeNull()

  env.bindingSource('workingDirectoryHost').set({ id: 'build-box', cwd: '/srv/remote-dir' })
  await settle()
  const mark = view.container.querySelector(surfaceSelector('home.hero-host-mark'))
  expect(mark).not.toBeNull()
  expect(mark?.tagName).toBe('SPAN')
  expect(mark?.textContent).toContain('build-box')
  expect(mark?.getAttribute('title')).toContain('/srv/remote-dir')
  expect(view.container.querySelectorAll('button, a').length).toBe(0)

  const removeOfficial = env.addEntry(HERO_WORKSPACE_MARK_SLOT, {
    options: { id: 'exec-host.host' },
    component: () => React.createElement('span'),
  })
  await settle()
  expect(view.container.querySelector(surfaceSelector('home.hero-host-mark'))).toBeNull()

  removeOfficial()
  await settle()
  expect(view.container.querySelector(surfaceSelector('home.hero-host-mark'))).not.toBeNull()

  installed.dispose()
  expect(env.slots.entries(HERO_WORKSPACE_MARK_SLOT)).toEqual([])
  env.setDeclared(HERO_WORKSPACE_MARK_SLOT, false)
  env.setDeclared(HERO_WORKSPACE_MARK_SLOT, true)
  expect(env.slots.entries(HERO_WORKSPACE_MARK_SLOT)).toEqual([])
})
