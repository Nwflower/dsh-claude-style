/**
 * Wide table edge shadows run declaratively through `@container scroll-state`
 * on sticky pseudo-elements inside the table scroll container, without sibling
 * overlays, horizontal sibling displacement, or geometry reads. LTR edge state
 * uses the physical direction queries; RTL keeps the named inline
 * scroll-timeline for Chromium's fractional-width rounding bug.
 *
 * @capability table-scroll-shadow
 * @features core
 * @risk Wide tables fail to show scroll edge cues, keep stale cues after scrolling or widening, displace non-table siblings horizontally, leak sticky pseudo-elements past the table stacking context, or show wrong edges and inverted gradients in RTL.
 */
import { afterEach, expect, test } from 'vitest'
import { TABLE_SCROLL_SHADOW_SHEET } from '@dsh-claude-style/client/mechanisms'
import { cleanupWith, frames } from '../../fixtures/teardown'
import { surfaceAttribute } from '../../fixtures/surface'

const ROOT = surfaceAttribute('skin.root')
const PART = surfaceAttribute('skin.part')

afterEach(() => {
  document.body.removeAttribute(ROOT)
})

function makeRealTable(parent: HTMLElement, wrapperWidth: number, columns: number) {
  const wrapper = document.createElement('div')
  wrapper.setAttribute(PART, 'table-scroll')
  wrapper.style.cssText = `width:${wrapperWidth}px;overflow-x:auto`
  const table = document.createElement('table')
  table.style.cssText = 'border-collapse:collapse;width:max-content;min-width:100%'
  const row = document.createElement('tr')
  for (let i = 0; i < columns; i += 1) {
    const cell = document.createElement('td')
    cell.style.cssText = 'padding:8px 16px;white-space:nowrap'
    cell.textContent = `Column ${i + 1}`
    row.append(cell)
  }
  table.append(row)
  wrapper.append(table)
  parent.append(wrapper)
  return wrapper
}

function makeBlock() {
  const block = document.createElement('div')
  block.style.cssText = 'width:320px;padding:10px'
  document.body.append(block)
  return block
}

function mountScrollStateSheet() {
  document.body.setAttribute(ROOT, '')
  const style = document.createElement('style')
  style.textContent = TABLE_SCROLL_SHADOW_SHEET
  document.head.append(style)
  cleanupWith(() => style.remove())
}

test('scroll-state drives edge shadows across scroll and resize without overlays or parent mutation', async () => {
  mountScrollStateSheet()
  const block = makeBlock()
  const wide = makeRealTable(block, 200, 10)
  const narrow = makeRealTable(block, 200, 1)

  await frames(2)
  expect([...block.children]).toEqual([wide, narrow])
  expect(block.style.position).toBe('')
  expect(getComputedStyle(wide).scrollTimeline).toBe('none')
  expect(getComputedStyle(wide, '::before').animationName).toBe('none')
  expect(getComputedStyle(wide, '::before').opacity).toBe('0')
  expect(getComputedStyle(wide, '::after').opacity).toBe('1')
  expect(getComputedStyle(narrow, '::before').opacity).toBe('0')
  expect(getComputedStyle(narrow, '::after').opacity).toBe('0')

  wide.scrollLeft = 100
  await frames(2)
  expect(getComputedStyle(wide, '::before').opacity).toBe('1')
  expect(getComputedStyle(wide, '::after').opacity).toBe('1')

  wide.scrollLeft = wide.scrollWidth - wide.clientWidth
  await frames(2)
  expect(getComputedStyle(wide, '::before').opacity).toBe('1')
  expect(getComputedStyle(wide, '::after').opacity).toBe('0')

  wide.style.width = '1400px'
  await frames(2)
  expect(getComputedStyle(wide, '::before').opacity).toBe('0')
  expect(getComputedStyle(wide, '::after').opacity).toBe('0')
  expect([...block.children]).toEqual([wide, narrow])
  expect(block.style.position).toBe('')
})

test('table scroll container isolates sticky edge pseudo-elements inside its own stacking context', async () => {
  mountScrollStateSheet()
  const block = makeBlock()
  const wide = makeRealTable(block, 200, 10)

  await frames(2)
  expect(getComputedStyle(wide).isolation).toBe('isolate')
  expect(getComputedStyle(wide, '::before').position).toBe('sticky')
  expect(getComputedStyle(wide, '::after').position).toBe('sticky')
  expect(getComputedStyle(wide, '::before').zIndex).toBe('3')
  expect(getComputedStyle(wide, '::after').zIndex).toBe('3')
})

test('RTL table flips edge shadow gradient directions to darken outer edges', async () => {
  mountScrollStateSheet()
  document.body.style.setProperty('--dsw-alias-label-primary', '#000')
  cleanupWith(() => document.body.style.removeProperty('--dsw-alias-label-primary'))
  const block = makeBlock()
  const ltr = makeRealTable(block, 200, 10)
  const rtl = makeRealTable(block, 200, 10)
  rtl.dir = 'rtl'

  await frames(2)
  expect(getComputedStyle(ltr, '::before').backgroundImage).toContain('to right')
  expect(getComputedStyle(ltr, '::after').backgroundImage).toContain('to left')
  expect(getComputedStyle(rtl, '::before').backgroundImage).toContain('to left')
  expect(getComputedStyle(rtl, '::after').backgroundImage).toContain('to right')
})

test('RTL table edge shadow opacities track logical scroll edges including fractional table widths', async () => {
  mountScrollStateSheet()
  const block = makeBlock()
  const rtl = makeRealTable(block, 200, 10)
  rtl.dir = 'rtl'
  const table = rtl.querySelector('table')!
  table.style.width = '600.73px'

  await frames(3)
  expect(getComputedStyle(rtl, '::before').opacity).toBe('0')
  expect(getComputedStyle(rtl, '::after').opacity).toBe('1')

  rtl.scrollLeft = -100
  await frames(3)
  expect(getComputedStyle(rtl, '::before').opacity).toBe('1')
  expect(getComputedStyle(rtl, '::after').opacity).toBe('1')

  rtl.scrollLeft = rtl.clientWidth - rtl.scrollWidth
  await frames(3)
  expect(getComputedStyle(rtl, '::before').opacity).toBe('1')
  expect(getComputedStyle(rtl, '::after').opacity).toBe('0')
})

test('non-table sibling stacks vertically above the table while shadows cover the table height', async () => {
  mountScrollStateSheet()
  const block = makeBlock()
  const wrapper = document.createElement('div')
  wrapper.setAttribute(PART, 'table-scroll')
  wrapper.style.cssText = 'width:200px;overflow-x:auto'
  const toolbar = document.createElement('div')
  toolbar.textContent = 'Copy'
  const table = document.createElement('table')
  table.style.cssText = 'border-collapse:collapse;width:max-content;min-width:100%'
  const row = document.createElement('tr')
  for (let i = 0; i < 10; i += 1) {
    const cell = document.createElement('td')
    cell.style.cssText = 'padding:8px 16px;white-space:nowrap'
    cell.textContent = `Column ${i + 1}`
    row.append(cell)
  }
  table.append(row)
  wrapper.append(toolbar, table)
  block.append(wrapper)

  await frames(2)
  const wrapperRect = wrapper.getBoundingClientRect()
  const toolbarRect = toolbar.getBoundingClientRect()
  const tableRect = table.getBoundingClientRect()
  expect(tableRect.top).toBeGreaterThanOrEqual(toolbarRect.bottom)
  expect(tableRect.left).toBe(wrapperRect.left)
  expect(parseFloat(getComputedStyle(wrapper, '::before').height)).toBeCloseTo(tableRect.height, 0)
  expect(parseFloat(getComputedStyle(wrapper, '::after').height)).toBeCloseTo(tableRect.height, 0)
})
