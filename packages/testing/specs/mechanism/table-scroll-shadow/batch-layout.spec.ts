/**
 * Wide table overlays measure all targets in one read phase before mutating the
 * DOM (D40), cache shared-parent geometry, coalesce scroll and resize updates,
 * skip unchanged writes, and restore positioning contexts on removal or teardown.
 *
 * @capability table-scroll-shadow
 * @features table-scroll-shadow
 * @risk Mounting or scrolling many tables interleaves layout reads and DOM writes into forced synchronous layouts, or leaves orphaned overlays and inline positioning behind.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { installTableScrollShadow } from '@dsh-claude-style/client/mechanisms'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { cleanupWith, frames } from '../../fixtures/teardown'
import { surfaceAttribute, surfaceSelector } from '../../fixtures/surface'

const PART = surfaceAttribute('skin.part')
const ZOOM = surfaceAttribute('skin.page-zoom')
const OVERLAY = surfaceSelector('table-scroll-shadow.overlay')
const LEFT = surfaceAttribute('table-scroll-shadow.left')
const RIGHT = surfaceAttribute('table-scroll-shadow.right')
const EMPTY = surfaceAttribute('table-scroll-shadow.empty')

afterEach(() => {
  vi.restoreAllMocks()
  document.body.removeAttribute(ZOOM)
})

function makeTable(parent: HTMLElement, wrapperWidth: number, tableWidth: number) {
  const wrapper = document.createElement('div')
  wrapper.setAttribute(PART, 'table-scroll')
  wrapper.style.cssText = `width:${wrapperWidth}px;height:40px;overflow-x:auto`
  const inner = document.createElement('div')
  inner.style.cssText = `width:${tableWidth}px;height:30px`
  wrapper.append(inner)
  parent.append(wrapper)
  return wrapper
}

function makeBlock(position = '') {
  const block = document.createElement('div')
  block.style.cssText = `width:320px;padding:10px;${position ? `position:${position}` : ''}`
  document.body.append(block)
  return block
}

test('initial mount places overlays with all reads before all writes and caches parent geometry', () => {
  const block = makeBlock()
  const wideA = makeTable(block, 200, 480)
  const wideB = makeTable(block, 200, 480)
  const narrow = makeTable(block, 200, 120)

  const events: string[] = []
  const origRect = Element.prototype.getBoundingClientRect
  const origAppend = Element.prototype.append
  // cost: D40 — verify no layout read happens after a DOM write during table sync.
  const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    events.push(this === block ? 'read:parent' : 'read:wrapper')
    return origRect.call(this)
  })
  // cost: D40 — verify computed style is queried once per unique static parent before writes.
  const styleSpy = vi.spyOn(window, 'getComputedStyle')
  // cost: D40 — observe overlay insertion order relative to layout reads.
  vi.spyOn(Element.prototype, 'append').mockImplementation(function (this: Element, ...nodes: (Node | string)[]) {
    events.push('write:append')
    return origAppend.apply(this, nodes)
  })

  const stop = installTableScrollShadow()
  cleanupWith(stop)

  const firstWrite = events.indexOf('write:append')
  expect(firstWrite).toBeGreaterThan(0)
  expect(events.slice(firstWrite).some(e => e.startsWith('read:'))).toBe(false)
  expect(events.filter(e => e === 'read:parent')).toHaveLength(1)
  expect(events.filter(e => e === 'read:wrapper')).toHaveLength(3)
  expect(styleSpy).toHaveBeenCalledTimes(1)
  expect(rectSpy).toHaveBeenCalledTimes(4)

  const overlays = block.querySelectorAll<HTMLElement>(OVERLAY)
  expect(overlays).toHaveLength(3)
  expect(block.style.position).toBe('relative')
  expect(overlays[0].style.width).toBe('200px')
  expect(overlays[0].style.height).toBe('40px')
  expect(overlays[0].hasAttribute(LEFT)).toBe(false)
  expect(overlays[0].hasAttribute(RIGHT)).toBe(true)
  expect(overlays[0].hasAttribute(EMPTY)).toBe(false)
  expect(overlays[1].hasAttribute(RIGHT)).toBe(true)
  expect(overlays[2].hasAttribute(EMPTY)).toBe(true)
  expect(overlays[2].hasAttribute(RIGHT)).toBe(false)

  expect(wideA.isConnected && wideB.isConnected && narrow.isConnected).toBe(true)
})

test('empty install performs no layout reads and late tables batch in one frame pass', async () => {
  const origRect = Element.prototype.getBoundingClientRect
  const origAppend = Element.prototype.append
  // cost: D40 — verify installing on an empty page performs zero layout reads.
  const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect')
  const stop = installTableScrollShadow()
  cleanupWith(stop)
  expect(rectSpy).not.toHaveBeenCalled()

  const block = makeBlock()
  makeTable(block, 200, 480)
  makeTable(block, 200, 480)

  const order: string[] = []
  rectSpy.mockImplementation(function (this: Element) {
    order.push('read')
    return origRect.call(this)
  })
  // cost: D40 — verify all writes wait for the frame write phase after every read.
  vi.spyOn(Element.prototype, 'append').mockImplementation(function (this: Element, ...nodes: (Node | string)[]) {
    order.push('write')
    return origAppend.apply(this, nodes)
  })

  await Promise.resolve()
  await frames(1)

  expect(block.querySelectorAll(OVERLAY)).toHaveLength(2)
  const firstWrite = order.indexOf('write')
  expect(firstWrite).toBeGreaterThan(0)
  expect(order.slice(firstWrite).includes('read')).toBe(false)
})

test('scroll events coalesce into one frame and update edge attributes without rewriting unchanged geometry', async () => {
  const block = makeBlock()
  const wrapper = makeTable(block, 200, 600)
  const stop = installTableScrollShadow()
  cleanupWith(stop)
  await frames(2)

  const overlay = block.querySelector<HTMLElement>(OVERLAY)!
  expect(overlay.hasAttribute(LEFT)).toBe(false)
  expect(overlay.hasAttribute(RIGHT)).toBe(true)

  const styleWrites: MutationRecord[] = []
  const observer = new MutationObserver(records => styleWrites.push(...records))
  observer.observe(overlay, { attributes: true, attributeFilter: ['style'] })
  cleanupWith(() => observer.disconnect())

  // cost: D40 — verify multiple scroll events in one frame coalesce into a single measurement pass.
  const rectSpy = vi.spyOn(wrapper, 'getBoundingClientRect')
  wrapper.scrollLeft = 50
  wrapper.scrollLeft = 120
  wrapper.dispatchEvent(new Event('scroll'))
  wrapper.dispatchEvent(new Event('scroll'))
  expect(rectSpy).not.toHaveBeenCalled()

  await frames(1)
  expect(rectSpy).toHaveBeenCalledTimes(1)
  expect(overlay.hasAttribute(LEFT)).toBe(true)
  expect(overlay.hasAttribute(RIGHT)).toBe(true)
  expect(styleWrites).toHaveLength(0)

  wrapper.scrollLeft = wrapper.scrollWidth - wrapper.clientWidth
  await frames(2)
  expect(overlay.hasAttribute(LEFT)).toBe(true)
  expect(overlay.hasAttribute(RIGHT)).toBe(false)
  expect(styleWrites).toHaveLength(0)
})

test('resizing a table wrapper updates its overlay box in a coalesced frame', async () => {
  const block = makeBlock()
  const wrapper = makeTable(block, 200, 480)
  const stop = installTableScrollShadow()
  cleanupWith(stop)
  await frames(2)

  const overlay = block.querySelector<HTMLElement>(OVERLAY)!
  expect(overlay.style.width).toBe('200px')
  expect(overlay.hasAttribute(EMPTY)).toBe(false)

  wrapper.style.width = '500px'
  await frames(3)
  expect(overlay.style.width).toBe('500px')
  expect(overlay.hasAttribute(EMPTY)).toBe(true)
  expect(overlay.hasAttribute(RIGHT)).toBe(false)
})

test('removing tables and teardown restore parent positioning only when the last table leaves', async () => {
  const staticBlock = makeBlock()
  const stickyBlock = makeBlock('sticky')
  const first = makeTable(staticBlock, 200, 480)
  const second = makeTable(staticBlock, 200, 480)
  makeTable(stickyBlock, 200, 480)

  const stop = installTableScrollShadow()
  expect(staticBlock.style.position).toBe('relative')
  expect(stickyBlock.style.position).toBe('sticky')

  first.remove()
  await frames(2)
  expect(staticBlock.querySelectorAll(OVERLAY)).toHaveLength(1)
  expect(staticBlock.style.position).toBe('relative')

  second.remove()
  makeTable(staticBlock, 200, 480)
  await frames(2)
  expect(staticBlock.querySelectorAll(OVERLAY)).toHaveLength(1)
  expect(staticBlock.style.position).toBe('relative')

  stop()
  expect(staticBlock.querySelectorAll(OVERLAY)).toHaveLength(0)
  expect(stickyBlock.querySelectorAll(OVERLAY)).toHaveLength(0)
  expect(staticBlock.style.position).toBe('')
  expect(stickyBlock.style.position).toBe('sticky')
})

test('a wrapper detached between read and write leaves no overlay or inline position behind', async () => {
  const stop = installTableScrollShadow()
  cleanupWith(stop)

  const block = makeBlock()
  const wrapper = makeTable(block, 200, 480)
  await Promise.resolve()
  requestFrame({ scroll: () => wrapper.remove() })
  await frames(2)

  expect(block.querySelectorAll(OVERLAY)).toHaveLength(0)
  expect(block.style.position).toBe('')
})

test('page zoom converts measured viewport boxes into page pixels once per pass', () => {
  document.body.setAttribute(ZOOM, '1.25')
  const block = makeBlock()
  const wrapper = makeTable(block, 200, 480)
  const rawRect = wrapper.getBoundingClientRect()
  const rawParent = block.getBoundingClientRect()

  const stop = installTableScrollShadow()
  cleanupWith(stop)

  const overlay = block.querySelector<HTMLElement>(OVERLAY)!
  expect(Number.parseFloat(overlay.style.left)).toBeCloseTo((rawRect.left - rawParent.left) / 1.25, 3)
  expect(Number.parseFloat(overlay.style.top)).toBeCloseTo((rawRect.top - rawParent.top) / 1.25, 3)
  expect(Number.parseFloat(overlay.style.width)).toBeCloseTo(rawRect.width / 1.25, 3)
  expect(Number.parseFloat(overlay.style.height)).toBeCloseTo(rawRect.height / 1.25, 3)
})
