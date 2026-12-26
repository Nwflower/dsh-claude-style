/**
 * A conversation row may be skipped off screen only once it has been laid out at
 * its real size, so the height it keeps while skipped is its own; a change of the
 * column's width takes every mark off, and each row is laid out again once that
 * width stands still.
 *
 * @capability row-skip
 * @features row-skip
 * @risk A row the reader scrolls toward stands at an estimated height and takes its real one under him, and the conversation jumps by the difference while he scrolls.
 */
import { expect, test, vi } from 'vitest'
import { CHAT_NODE_KEY_ATTRIBUTE, CONVERSATION_SCROLL_SELECTOR, FLOW_KIND_ATTRIBUTE, ASSISTANT_STEP_KIND, TURN_PROCESS_MEMBER_ATTRIBUTE, TURN_PROCESS_ROW_KIND } from '@dsh-claude-style/contracts/dom'
import { installRowSkip, WIDTH_SETTLE_MS } from '@dsh-claude-style/client/mechanisms'
import { cleanupWith, frames } from '../../fixtures/teardown'
import { attach } from '../../fixtures/host-markup'
import { surfaceAttribute } from '../../fixtures/surface'

const LAID_OUT = surfaceAttribute('row-skip.laid-out')
const ZOOM = surfaceAttribute('skin.page-zoom')
const FONT = surfaceAttribute('skin.interface-font-size')

/** Hold the settle window so the marks can be read before and after the relay. */
function heldSettleWindow() {
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  cleanupWith(() => { vi.useRealTimers() })
}


/** The host's conversation scroller, at a width, holding `count` rows. */
function conversation(count: number, width = 600) {
  const scroller = attach(document.body, CONVERSATION_SCROLL_SELECTOR)
  scroller.style.cssText = `width:${width}px;height:300px;overflow-y:auto`
  const rows = Array.from({ length: count }, () => {
    const row = document.createElement('div')
    row.setAttribute(FLOW_KIND_ATTRIBUTE, ASSISTANT_STEP_KIND)
    row.style.height = '120px'
    scroller.append(row)
    return row
  })
  return { scroller, rows }
}

function installed() {
  const stop = installRowSkip()
  cleanupWith(stop)
  return stop
}

const marked = (rows: HTMLElement[]) => rows.filter(row => row.hasAttribute(LAID_OUT)).length

/** The width has stopped moving: the marks come off at the settle window's end, and the rows are laid out and marked again after it. */
async function expectRelayWhenSettled(rows: HTMLElement[]) {
  await frames(2)
  expect(marked(rows)).toBe(3)
  vi.advanceTimersByTime(WIDTH_SETTLE_MS)
  expect(marked(rows)).toBe(0)
  await frames(3)
  expect(marked(rows)).toBe(3)
}

test('a row is marked only after a frame has laid it out', async () => {
  const { rows } = conversation(3)
  installed()
  expect(marked(rows)).toBe(0)
  await frames(1)
  expect(marked(rows)).toBe(0)
  await frames(2)
  expect(marked(rows)).toBe(3)
})

test('a row arriving later waits for a layout of its own', async () => {
  const { scroller, rows } = conversation(2)
  installed()
  await frames(3)
  expect(marked(rows)).toBe(2)
  const late = document.createElement('div')
  late.setAttribute(FLOW_KIND_ATTRIBUTE, ASSISTANT_STEP_KIND)
  scroller.append(late)
  await Promise.resolve()
  expect(late.hasAttribute(LAID_OUT)).toBe(false)
  await frames(3)
  expect(late.hasAttribute(LAID_OUT)).toBe(true)
})

test('a change of the column\'s width lays every row out again before it is marked', async () => {
  heldSettleWindow()
  const { scroller, rows } = conversation(3)
  installed()
  await frames(3)
  expect(marked(rows)).toBe(3)
  scroller.style.width = '480px'
  // The width stands still only after the settle window: the marks come off then.
  await expectRelayWhenSettled(rows)
})

test('a width that animates relays once, when it stands still', async () => {
  heldSettleWindow()
  const { scroller, rows } = conversation(3)
  installed()
  await frames(3)
  expect(marked(rows)).toBe(3)
  // A sidebar opening reports a new width on every frame of its animation.
  for (const width of [560, 520, 480, 440]) {
    scroller.style.width = `${width}px`
    await frames(1)
  }
  await expectRelayWhenSettled(rows)
})

async function remountRow() {
  const { rows: [row] } = conversation(1)
  row.setAttribute(CHAT_NODE_KEY_ATTRIBUTE, 'answer')
  const next = row.cloneNode() as HTMLElement
  installed()
  await frames(3)
  row.replaceWith(next)
  await Promise.resolve()
  expect(next.hasAttribute(LAID_OUT)).toBe(true)
  return next
}

test('a remounted row keeps its CSS height under body zoom', async () => {
  document.body.setAttribute(ZOOM, '1.25')
  document.body.style.zoom = '1.25'
  cleanupWith(() => {
    document.body.removeAttribute(ZOOM)
    document.body.style.removeProperty('zoom')
  })
  const row = await remountRow()
  expect(row.style.containIntrinsicSize).toBe(`auto ${row.style.height}`)
})

test.each([FONT, ZOOM])('changing %s invalidates mounted and cached heights without new rows', async attribute => {
  const row = await remountRow()
  expect(row.style.containIntrinsicSize).not.toBe('')
  cleanupWith(() => document.body.removeAttribute(attribute))
  document.body.setAttribute(attribute, '1.2')
  await Promise.resolve()
  expect(row.hasAttribute(LAID_OUT)).toBe(false)
  expect(row.style.containIntrinsicSize).toBe('')
  const next = row.cloneNode() as HTMLElement
  row.after(next)
  await Promise.resolve()
  expect(next.hasAttribute(LAID_OUT)).toBe(false)
  await frames(3)
  expect(marked([row, next])).toBe(2)
})

test('the teardown takes every mark off', async () => {
  const { rows } = conversation(3)
  const stop = installRowSkip()
  await frames(3)
  expect(marked(rows)).toBe(3)
  stop()
  expect(marked(rows)).toBe(0)
})

test('a hidden toggle inside a nested process-member flow row unmarks the outer flow row', async () => {
  const scroller = attach(document.body, CONVERSATION_SCROLL_SELECTOR)
  scroller.style.cssText = 'width:600px;height:300px;overflow-y:auto'
  const outer = document.createElement('div')
  outer.setAttribute(FLOW_KIND_ATTRIBUTE, TURN_PROCESS_ROW_KIND)
  const inner = document.createElement('div')
  inner.setAttribute(FLOW_KIND_ATTRIBUTE, ASSISTANT_STEP_KIND)
  inner.setAttribute(TURN_PROCESS_MEMBER_ATTRIBUTE, '')
  const body = document.createElement('div')
  body.setAttribute('hidden', '')
  body.style.height = '180px'
  inner.append(body)
  outer.append(inner)
  scroller.append(outer)

  installed()
  await frames(3)
  expect(outer.hasAttribute(LAID_OUT)).toBe(true)
  expect(inner.hasAttribute(LAID_OUT)).toBe(false)

  body.removeAttribute('hidden')
  await Promise.resolve()
  expect(outer.hasAttribute(LAID_OUT)).toBe(false)

  await frames(3)
  expect(outer.hasAttribute(LAID_OUT)).toBe(true)
})

test('reparenting a laid-out flow row into an outer flow row strips its skip mark and cached intrinsic size', async () => {
  const scroller = attach(document.body, CONVERSATION_SCROLL_SELECTOR)
  scroller.style.cssText = 'width:600px;height:300px;overflow-y:auto'
  const inner = document.createElement('div')
  inner.setAttribute(FLOW_KIND_ATTRIBUTE, ASSISTANT_STEP_KIND)
  inner.style.height = '120px'
  scroller.append(inner)

  installed()
  await frames(3)
  expect(inner.hasAttribute(LAID_OUT)).toBe(true)
  inner.style.setProperty('contain-intrinsic-size', 'auto 120px')

  const outer = document.createElement('div')
  outer.setAttribute(FLOW_KIND_ATTRIBUTE, TURN_PROCESS_ROW_KIND)
  outer.append(inner)
  scroller.append(outer)
  await frames(3)

  expect(inner.hasAttribute(LAID_OUT)).toBe(false)
  expect(inner.style.getPropertyValue('contain-intrinsic-size')).toBe('')
  expect(outer.hasAttribute(LAID_OUT)).toBe(true)
})

test('a hidden toggle on an SVG descendant unmarks and re-measures its outer flow row', async () => {
  const scroller = attach(document.body, CONVERSATION_SCROLL_SELECTOR)
  scroller.style.cssText = 'width:600px;height:300px;overflow-y:auto'
  const row = document.createElement('div')
  row.setAttribute(FLOW_KIND_ATTRIBUTE, ASSISTANT_STEP_KIND)
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  icon.setAttribute('hidden', '')
  icon.setAttribute('height', '48')
  row.append(icon)
  scroller.append(row)

  installed()
  await frames(3)
  expect(row.hasAttribute(LAID_OUT)).toBe(true)

  icon.removeAttribute('hidden')
  await Promise.resolve()
  expect(row.hasAttribute(LAID_OUT)).toBe(false)

  await frames(3)
  expect(row.hasAttribute(LAID_OUT)).toBe(true)
})
