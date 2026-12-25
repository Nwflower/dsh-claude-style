import { beforeAll, expect, test } from 'vitest'
import { page } from 'vitest/browser'
import { CONVERSATION_ACTIVITY_SLOT_SELECTOR, PHASE_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { setSwappingText } from '@dsh-claude-style/client/mechanisms'
import { pageCleanups } from '../../fixtures/page'
import { surfaceAttribute, surfaceSelector } from '../../fixtures/surface'
import { crowdingMount, frames, LAYOUT, settled, TOOLBAR, type CrowdedComposer } from './fixture'
import { core, geometry, intrinsic, sameGeometry, usable, visibleBox } from './layout-checks'

function layoutSetup() {
  beforeAll(async () => { await page.viewport(1280, 1000) })
  const cleanups = pageCleanups()
  return { cleanups, mount: crowdingMount(cleanups) }
}

export function pressureLayoutSuite(variant: 'hero' | 'inline', direction: 'ltr' | 'rtl') {
  const { mount } = layoutSetup()
  for (const zoom of [1, 1.25, 1.5]) {
    test(`${variant} ${direction} ${zoom}: actual slot children survive 100/160/240px pressure and restore`, async () => {
      const view = mount({ width: 700, zoom, direction, variant }); await settled(view)
      expect(getComputedStyle(view.modelSlot).display).toBe('contents')
      expect(view.modelSlot.getBoundingClientRect().width).toBe(0)
      expect(view.right.getBoundingClientRect().width).toBe(0)
      expect(view.controls.contains(view.modelSlot)).toBe(true)
      const snapshots = new Map<number, number[][]>()
      for (const pressure of [0, 100, 160, 240, 0, 240, 0]) {
        view.setPressure(pressure); await settled(view); core(view)
        if (pressure > 0) {
          expect(view.pressure.getBoundingClientRect().width).toBeCloseTo(pressure * zoom, 1)
          usable(view.pressure, view)
        }
        const previous = snapshots.get(pressure)
        if (previous) sameGeometry(previous, geometry(view))
        else snapshots.set(pressure, geometry(view))
      }
    })
  }
}

export function staticLayoutSuite() {
  const { mount } = layoutSetup()
  for (const variant of ['hero', 'inline']) {
    test(`${variant} 480px/150% RTL retains the actual label, High and original handlers`, async () => {
      const view = mount({ width: 480, zoom: 1.5, direction: 'rtl', variant }); view.setPressure(240); await settled(view); core(view)
      const control = surfaceAttribute('composer.control')
      const primary = view.primary; const parent = primary.parentElement
      const send = primary.getAttribute(control); expect(send).toBe('send')
      const sameAction = (action: string | null) => {
        expect(view.trailing.querySelector(`[${control}]`)).toBe(primary)
        expect(primary.parentElement).toBe(parent); expect(primary.getAttribute(control)).toBe(action)
      }
      sameAction(send)
      expect(view.model.querySelector(surfaceSelector('model.release-tag'))).toBe(view.release)
      expect(view.release.checkVisibility()).toBe(true)
      expect(view.activity.hasAttribute(surfaceAttribute('skin.holds'))).toBe(false)
      view.model.click(); view.primary.click(); expect(view.clicks()).toEqual({ model: 1, primary: 1 })
      view.primary.disabled = true; view.primary.click(); expect(view.clicks().primary).toBe(1); sameAction(send)
      view.primary.disabled = false; view.setAction('stop')
      view.primary.click(); expect(view.clicks().primary).toBe(2); sameAction('stop')
      view.setActivity(true); await settled(view)
      expect(view.activity.getAttribute(surfaceAttribute('skin.holds'))).toMatch(/\S/)
      expect(view.model.checkVisibility()).toBe(false); usable(view.activityButton, view); sameAction('stop')
      view.setActivity(false); await settled(view); core(view); sameAction('stop')
      expect(view.activity.hasAttribute(surfaceAttribute('skin.holds'))).toBe(false)
      expect(view.activityButton.checkVisibility()).toBe(false)
      view.responsive.sync([view.card], false); await settled(view)
      expect(view.card.hasAttribute(LAYOUT)).toBe(false); expect(view.row.hasAttribute(TOOLBAR)).toBe(false); sameAction('stop')
      view.responsive.sync([view.card], true); await settled(view); core(view); sameAction('stop')
      expect(view.model.querySelector(surfaceSelector('model.release-tag'))).toBe(view.release)
      expect(view.release.checkVisibility()).toBe(true)
      view.responsive.dispose(); sameAction('stop')
      expect(view.card.hasAttribute(LAYOUT)).toBe(false); expect(view.row.hasAttribute(TOOLBAR)).toBe(false)
    })
  }
  test('a foreign effective root remains in its original contents anchor through pressure changes', async () => {
    const view = mount({ width: 1000, foreign: true }); await settled(view)
    const original = view.foreignRoot.parentElement
    for (const pressure of [0, 240, 0]) {
      view.setPressure(pressure); await settled(view); core(view); usable(view.foreign, view)
      expect(view.foreignRoot.parentElement).toBe(original)
      expect(view.foreignRoot.getBoundingClientRect().width).toBeGreaterThan(0)
      expect(view.modelSlot.getBoundingClientRect().width).toBe(0)
    }
  })
}

export function namesLayoutSuite() {
  const { mount } = layoutSetup()
  test('wide default and long/short name round trips do not retain a wrapped height or change identity', async () => {
    const view = mount({ width: 1200 }); await settled(view); core(view)
    const release = view.release; const parent = release.parentElement
    const sameRelease = () => {
      expect(view.model.querySelector(surfaceSelector('model.release-tag'))).toBe(release)
      expect(release.parentElement).toBe(parent); expect(release.checkVisibility()).toBe(true)
      expect(visibleBox(release, view.model).width).toBeGreaterThan(0)
    }
    sameRelease()
    expect(view.row.offsetHeight).toBe(28)
    const initial = geometry(view)
    const short = 'mini'; const long = 'Unusually-long-provider-model-identifier-with-release-suffix'
    for (const name of [short, long, short, 'DeepSeek-V4.1-Flash']) {
      setSwappingText(view.label, name); await settleSwapped(view); core(view, name); sameRelease()
      expect(view.row.offsetHeight).toBe(28)
    }
    sameGeometry(initial, geometry(view))
    view.resize(480); view.setPressure(240); await settled(view); core(view)
    view.setPressure(0); view.resize(1200); await settled(view); core(view); sameGeometry(initial, geometry(view)); sameRelease()
  })

  test('a short model name takes its own width beside a right-hand control', async () => {
    const view = mount({ width: 1200 }); view.host.setAttribute(PHASE_ATTRIBUTE, 'active'); view.responsive.measure(); await settled(view); core(view)
    const short = 'K3.1 Pro'
    setSwappingText(view.label, short); await settleSwapped(view); core(view, short)
    const text = intrinsic(view.label, short, view.zoom)
    const shown = visibleBox(view.label, view.model).width
    expect(shown).toBeGreaterThanOrEqual(text - 0.5)
    expect(shown).toBeLessThanOrEqual(text + 1)
    expect(shown).toBeLessThan(intrinsic(view.label, '0000000000', view.zoom) - 1)
    const long = 'Unusually-long-provider-model-identifier-with-release-suffix'
    setSwappingText(view.label, long); await settleSwapped(view); core(view, long)
    expect(visibleBox(view.label, view.model).width).toBeGreaterThan(intrinsic(view.label, '0000000000', view.zoom) + 1)
    setSwappingText(view.label, 'DeepSeek-V4.1-Flash'); await settleSwapped(view); core(view)
  })
}

/** Wait until a wording swap has taken the leaving copies down, then let the layout settle. */
async function settleSwapped(view: CrowdedComposer) {
  await expect.poll(() => view.label.children.length).toBeLessThanOrEqual(2)
  view.responsive.measure()
  await settled(view)
}

async function settledActiveView(view: CrowdedComposer) {
  await settleSwapped(view)
}

function moved(left: number[][], right: number[][]) {
  return left.some((box, index) => box.some((value, axis) => Math.abs(right[index][axis] - value) > 0.05))
}

const activeCases = [
  { direction: 'ltr', zoom: 1, width: 700, pressure: 240 },
  { direction: 'rtl', zoom: 1, width: 700, pressure: 240 },
  { direction: 'ltr', zoom: 1.25, width: 1000, pressure: 160 },
  { direction: 'rtl', zoom: 1.25, width: 1000, pressure: 160 },
] as const

export function activityLayoutSuite(direction: 'ltr' | 'rtl') {
  const { cleanups, mount } = layoutSetup()
  function activeView(options: { width: number; direction?: string; zoom?: number }) {
    const view = mount(options)
    const active = surfaceAttribute('composer.active')
    document.body.setAttribute(active, '')
    cleanups.push(() => document.body.removeAttribute(active))
    view.host.setAttribute(PHASE_ATTRIBUTE, 'active')
    view.activity.querySelector(CONVERSATION_ACTIVITY_SLOT_SELECTOR)!.append(view.activityButton)
    setSwappingText(view.label, 'K3.1 Pro')
    return view
  }

  for (const { direction: flow, zoom, width, pressure } of activeCases.filter(one => one.direction === direction)) {
    test(`${flow} ${zoom}: an active composer with the microphone visible settles and restores after pressure`, async () => {
      const view = activeView({ width, direction: flow, zoom })
      await settledActiveView(view)
      expect(view.activityButton.checkVisibility()).toBe(true)
      usable(view.activityButton, view)
      core(view, 'K3.1 Pro')
      if (zoom !== 1) expect(geometry(view).flat().some(value => Math.abs(value - Math.round(value)) > 0.01)).toBe(true)
      const initial = geometry(view)
      let previous = geometry(view)
      for (let frame = 0; frame < 8; frame += 1) {
        await frames(1)
        const next = geometry(view)
        sameGeometry(previous, next)
        previous = next
      }
      view.setPressure(pressure); await settled(view); core(view, 'K3.1 Pro')
      expect(view.pressure.checkVisibility()).toBe(true)
      expect(view.activityButton.checkVisibility()).toBe(true)
      usable(view.activityButton, view)
      expect(moved(initial, geometry(view))).toBe(true)
      view.setPressure(0); await settled(view); core(view, 'K3.1 Pro')
      sameGeometry(initial, geometry(view))
      expect(view.activityButton.checkVisibility()).toBe(true)
    })
  }

  test(`${direction}: the selector fallback excludes the auto margin without CSS Typed OM`, async () => {
    // D92: remove only the browser API a real browser can lack for this fallback path.
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'computedStyleMap')
    Object.defineProperty(Element.prototype, 'computedStyleMap', { configurable: true, value: undefined })
    try {
      const view = activeView({ width: 1000, direction, zoom: 1.25 })
      await settledActiveView(view)
      const initial = geometry(view)
      view.setPressure(160); await settled(view)
      view.setPressure(0); await settled(view)
      sameGeometry(initial, geometry(view))
      expect(view.activityButton.checkVisibility()).toBe(true)
    } finally {
      if (original === undefined) Reflect.deleteProperty(Element.prototype, 'computedStyleMap')
      else Object.defineProperty(Element.prototype, 'computedStyleMap', original)
    }
  })
}
