/**
 * @capability sidebar-status
 * @features sidebar-status, engine
 * @risk Per-row observation makes every mutation batch and observer re-attachment grow with the session count, while a shared watch can miss row changes or a replaced sidebar.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { installSidebarStatus } from '@dsh-claude-style/client/mechanisms'
import { CONVERSATION_SCROLL_SELECTOR, SESSION_PHASE_ATTRIBUTE, SESSION_TITLE_CLIPPED_ATTRIBUTE, SESSION_TITLE_MARQUEE_ATTRIBUTE, SESSION_TITLE_SCROLLED_ATTRIBUTE, SIDEBAR_SLOT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import type { SchedulerUi } from '@dsh-claude-style/engine/scheduler'
import { startScheduler } from '../../fixtures/scheduler'
import { QUIET_ATTR } from '../../fixtures/vocabulary'
import { hostElement } from '../../fixtures/host-markup'
import { surfaceAttribute } from '../../fixtures/surface'
import { frames } from '../../fixtures/frames'
import { CHANNEL_ATTRIBUTE, CHANNEL_TEXT_ATTRIBUTE, installChannelTitleSheet } from '../../fixtures/channel-title'

const PART = surfaceAttribute('skin.part')
const STATUS = surfaceAttribute('sidebar-status.row')
const RUNNING_TITLE = surfaceAttribute('sidebar-status.running-title')
const cleanups: (() => void)[] = []
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

interface SessionRow {
  row: HTMLElement
  dot: HTMLElement
  title: HTMLElement
}

/** A sidebar root and its native session rows, using the host contract's naming. */
function sidebar(states: string[]) {
  const slot = hostElement(SIDEBAR_SLOT_SELECTOR)
  const root = document.createElement('div')
  root.setAttribute(PART, 'sidebar-root')
  slot.append(root)
  document.body.append(slot)
  const rows: SessionRow[] = states.map(state => {
    const row = document.createElement('div')
    row.setAttribute(PART, 'session-row')
    const seat = document.createElement('div')
    seat.setAttribute(PART, 'row-slot')
    const dot = document.createElement('span')
    dot.setAttribute(SESSION_PHASE_ATTRIBUTE, state)
    seat.append(dot)
    const title = document.createElement('span')
    title.setAttribute(PART, 'row-title')
    title.textContent = 'Native running session'
    row.append(seat, title)
    root.append(row)
    return { row, dot, title }
  })
  return { slot, root, rows }
}

interface TestUi {
  schedule(): void
  sidebarStatus?: { measure(): void; sync(): void }
}

function installed() {
  let calls = 0
  const ui: TestUi = { schedule() { calls += 1 } }
  const stop = installSidebarStatus(undefined as never, ui as never)
  cleanups.push(stop)
  const measure = () => ui.sidebarStatus?.measure()
  const write = () => ui.sidebarStatus?.sync()
  const sync = () => { measure(); write() }
  sync()
  return { sync, measure, write, calls: () => calls }
}

test('unrelated plugin and transcript writes never measure a running title, even with a visible overlay', async () => {
  const { row, title, dot } = sidebar(['ongoing']).rows[0]
  const column = hostElement(CONVERSATION_SCROLL_SELECTOR)
  const overlay = document.createElement('aside')
  const hidden = document.createElement('section')
  hidden.hidden = true
  document.body.append(column, overlay, hidden)
  let pagePasses = 0
  let allPasses = 0
  let widenDuringRead = false
  const ui: SchedulerUi<'sidebarStatus' | 'overlay' | 'content'> = {
    retire(name) { throw new Error(`retired ${name}`) },
    overlay: { skipOnContentOnly: true, sync() { pagePasses += 1 } },
    content: {
      measure() { if (widenDuringRead) ui.schedule?.() },
      sync() { allPasses += 1 },
    },
  }
  cleanups.push(installSidebarStatus(undefined as never, ui))
  cleanups.push(startScheduler(ui, ['sidebarStatus', 'overlay', 'content']))
  // Let the running title report its initial size and the resulting pass finish.
  await frames(3)
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(true)
  // cost: D40 — an unrelated batch must not force style or layout on the sidebar.
  const bounds = vi.spyOn(title, 'getBoundingClientRect')
  // cost: D40 — the pseudo-element checks can force style before the box read.
  const styles = vi.spyOn(window, 'getComputedStyle')
  const quiet = document.createElement('span')
  quiet.setAttribute(QUIET_ATTR, '')
  const baseline = allPasses
  overlay.append(quiet)
  await frames(1)
  quiet.textContent = 'updated badge'
  await frames(1)
  quiet.remove()
  await frames(2)
  expect(allPasses).toBe(baseline)

  const initialPage = pagePasses
  column.append('streaming')
  await frames(2)
  expect(allPasses).toBeGreaterThan(baseline)
  expect(pagePasses).toBe(initialPage)

  for (let update = 0; update < 40; update += 1) {
    column.append(' token')
    overlay.textContent = String(update)
    hidden.replaceChildren(document.createElement('div'))
    await frames(1)
  }
  await frames(1)
  expect(pagePasses).toBeGreaterThan(initialPage)
  expect(bounds).not.toHaveBeenCalled()
  expect(styles.mock.calls.some(([node]) => node === title)).toBe(false)

  // An explicit request during a narrower read must still measure the title.
  widenDuringRead = true
  overlay.setAttribute('aria-label', 'changed')
  await frames(2)
  widenDuringRead = false
  expect(bounds).toHaveBeenCalledOnce()
  expect(styles.mock.calls.some(([node]) => node === title)).toBe(true)

  // The sidebar's own signal wins even in a batch with ordinary plugin writes.
  overlay.append(' updated')
  dot.setAttribute(SESSION_PHASE_ATTRIBUTE, 'idle')
  await frames(2)
  expect(row.getAttribute(STATUS)).toBe('idle')
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(false)
})

test('local visibility, external sizing and preference changes still refresh the sidebar', async () => {
  const { rows, slot, root } = sidebar(['ongoing'])
  const { title, row } = rows[0]
  title.style.display = 'inline-block'
  const prefs = new EventTarget()
  const ui: SchedulerUi<'sidebarStatus'> = { retire(name) { throw new Error(`retired ${name}`) } }
  cleanups.push(installSidebarStatus(undefined as never, ui))
  cleanups.push(startScheduler(ui, ['sidebarStatus'], [changed => {
    prefs.addEventListener('change', changed)
    return () => prefs.removeEventListener('change', changed)
  }]))
  const running = () => row.hasAttribute(RUNNING_TITLE)
  await expect.poll(running).toBe(true)
  root.style.visibility = 'hidden'
  await expect.poll(running).toBe(false)
  root.style.removeProperty('visibility')
  await expect.poll(running).toBe(true)

  // The slot is outside the root watch. Its collapse and font changes reach
  // the feature through the running title's own size subscription (D40).
  slot.hidden = true
  await expect.poll(running).toBe(false)
  slot.hidden = false
  await expect.poll(running).toBe(true)
  slot.style.fontSize = '0'
  await expect.poll(running).toBe(false)
  slot.style.removeProperty('font-size')
  await expect.poll(running).toBe(true)

  // A preference wake must also re-read style changes without a size signal.
  slot.style.visibility = 'hidden'
  prefs.dispatchEvent(new Event('change'))
  await expect.poll(running).toBe(false)
  slot.style.removeProperty('visibility')
  row.setAttribute('aria-selected', 'true')
  await expect.poll(running).toBe(true)
})

test('one root watch covers every row without observing each session row', async () => {
  const current = sidebar(Array.from({ length: 12 }, () => 'ongoing'))
  // cost: D40 — observed row targets measure the subscription growth this watch must avoid.
  const observe = vi.spyOn(MutationObserver.prototype, 'observe')
  const feature = installed()

  const rowTargets = observe.mock.calls.filter(([target]) => target instanceof Element && target.getAttribute(PART) === 'session-row')
  expect(rowTargets).toEqual([])
  expect(observe.mock.calls.some(([target]) => target === current.root)).toBe(true)

  const beforeAttribute = feature.calls()
  current.rows[11].dot.setAttribute(SESSION_PHASE_ATTRIBUTE, 'idle')
  await settle()
  expect(feature.calls()).toBeGreaterThan(beforeAttribute)
  feature.sync()
  expect(current.rows[11].row.getAttribute(STATUS)).toBe('idle')
  expect(current.rows[0].row.getAttribute(STATUS)).toBe('active')

  const beforeRemoval = feature.calls()
  current.rows[1].dot.remove()
  await settle()
  expect(feature.calls()).toBeGreaterThan(beforeRemoval)
  feature.sync()
  expect(current.rows[1].row.getAttribute(STATUS)).toBe('idle')
})

test('the shared watch follows a host replacement of the sidebar root', async () => {
  const current = sidebar(['ongoing'])
  const feature = installed()
  const next = sidebar(['ongoing'])
  current.slot.replaceWith(next.slot)
  await settle()
  feature.sync()
  expect(next.rows[0].row.getAttribute(STATUS)).toBe('active')
  expect(next.rows[0].row.hasAttribute(RUNNING_TITLE)).toBe(true)
  expect(current.rows[0].row.hasAttribute(STATUS)).toBe(false)
  expect(current.rows[0].row.hasAttribute(RUNNING_TITLE)).toBe(false)

  // The new title reports its initial size after rendering; finish that delivery
  // before counting whether mutations of the detached root schedule anything.
  await frames(2)
  const beforeOldRoot = feature.calls()
  current.rows[0].title.textContent = ''
  current.rows[0].dot.setAttribute(SESSION_PHASE_ATTRIBUTE, 'idle')
  await frames(2)
  expect(feature.calls()).toBe(beforeOldRoot)

  const before = feature.calls()
  next.rows[0].dot.setAttribute(SESSION_PHASE_ATTRIBUTE, 'idle')
  await settle()
  expect(feature.calls()).toBeGreaterThan(before)
  feature.sync()
  expect(next.rows[0].row.getAttribute(STATUS)).toBe('idle')
})

/** Whether a change to the page asked the feature for a pass once its records arrived. */
async function scheduledBy(feature: ReturnType<typeof installed>, change: () => void) {
  const before = feature.calls()
  change()
  await settle()
  return feature.calls() > before
}

function takeOver(title: HTMLElement) {
  title.setAttribute(CHANNEL_ATTRIBUTE, 'feishu')
  title.setAttribute(CHANNEL_TEXT_ATTRIBUTE, '配置书')
}

function release(title: HTMLElement) {
  title.removeAttribute(CHANNEL_ATTRIBUTE)
  title.removeAttribute(CHANNEL_TEXT_ATTRIBUTE)
}

/** One frame of the host's title marquee: both fade marks rewritten, changed or not. */
function marqueeFrame(title: HTMLElement) {
  title.setAttribute(SESSION_TITLE_SCROLLED_ATTRIBUTE, '')
  title.setAttribute(SESSION_TITLE_CLIPPED_ATTRIBUTE, '')
}

test('title-only plugin attributes invalidate generated titles without scheduling unrelated row attributes', async () => {
  const current = sidebar(['ongoing'])
  cleanups.push(installChannelTitleSheet())
  const feature = installed()
  const { row, title } = current.rows[0]
  await frames(2)
  expect(await scheduledBy(feature, () => takeOver(title))).toBe(true)
  feature.sync()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(false)

  expect(await scheduledBy(feature, () => title.setAttribute(CHANNEL_TEXT_ATTRIBUTE, '新标题'))).toBe(true)
  feature.sync()
  expect(getComputedStyle(title, '::after').content).toContain('新标题')
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(false)

  expect(await scheduledBy(feature, () => release(title))).toBe(true)
  feature.sync()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(true)

  await frames(2)
  expect(await scheduledBy(feature, () => { row.id = 'external-session-row' })).toBe(false)
})

test('the host title marquee schedules no pass on a running or an idle title', async () => {
  const current = sidebar(['ongoing', 'idle'])
  const feature = installed()
  await frames(2)
  const before = feature.calls()
  for (let frame = 0; frame < 6; frame += 1) {
    for (const { title } of current.rows) marqueeFrame(title)
    await frames(1)
  }
  for (const { title } of current.rows) {
    title.removeAttribute(SESSION_TITLE_SCROLLED_ATTRIBUTE)
    title.removeAttribute(SESSION_TITLE_CLIPPED_ATTRIBUTE)
    title.setAttribute(SESSION_TITLE_MARQUEE_ATTRIBUTE, '')
    title.removeAttribute(SESSION_TITLE_MARQUEE_ATTRIBUTE)
  }
  await settle()
  expect(feature.calls()).toBe(before)
})

test('plugin attributes on a MarqueeText travel span invalidate title eligibility', async () => {
  const current = sidebar(['ongoing'])
  const { row, title } = current.rows[0]
  const travel = document.createElement('span')
  travel.setAttribute(PART, 'row-title-travel')
  travel.textContent = 'Marquee running session'
  title.replaceChildren(travel)
  cleanups.push(installChannelTitleSheet())
  const feature = installed()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(true)
  await frames(2)

  expect(await scheduledBy(feature, () => takeOver(travel))).toBe(true)
  feature.sync()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(false)

  expect(await scheduledBy(feature, () => release(travel))).toBe(true)
  feature.sync()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(true)
})

test('title attributes schedule a pass only while the title runs, through a takeover and its release', async () => {
  const current = sidebar(['idle'])
  cleanups.push(installChannelTitleSheet())
  const feature = installed()
  const { row, dot, title } = current.rows[0]
  await frames(2)

  expect(await scheduledBy(feature, () => takeOver(title))).toBe(false)
  release(title)
  await settle()

  expect(await scheduledBy(feature, () => dot.setAttribute(SESSION_PHASE_ATTRIBUTE, 'ongoing'))).toBe(true)
  feature.sync()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(true)

  // A taken-over title is still the one the row holds: its attributes keep
  // scheduling, and the marquee's marks pass it by.
  expect(await scheduledBy(feature, () => takeOver(title))).toBe(true)
  feature.sync()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(false)
  await frames(2)
  const beforeMarquee = feature.calls()
  for (let frame = 0; frame < 3; frame += 1) {
    marqueeFrame(title)
    await frames(1)
  }
  expect(feature.calls()).toBe(beforeMarquee)
  expect(await scheduledBy(feature, () => release(title))).toBe(true)
  feature.sync()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(true)

  dot.setAttribute(SESSION_PHASE_ATTRIBUTE, 'idle')
  await settle()
  feature.sync()
  await frames(2)
  expect(await scheduledBy(feature, () => takeOver(title))).toBe(false)
})

test('teardown stops the shared watch', async () => {
  const current = sidebar(['ongoing'])
  const feature = installed()
  const stop = cleanups.pop()
  stop?.()
  expect(current.rows[0].row.hasAttribute(STATUS)).toBe(false)
  expect(current.rows[0].row.hasAttribute(RUNNING_TITLE)).toBe(false)

  const before = feature.calls()
  current.rows[0].dot.setAttribute(SESSION_PHASE_ATTRIBUTE, 'idle')
  current.rows[0].dot.remove()
  current.rows[0].title.style.opacity = '0'
  await settle()
  expect(feature.calls()).toBe(before)
})

test('the shared watch invalidates title reads while the write phase never measures geometry', async () => {
  const current = sidebar(['ongoing'])
  // cost: D40 — the root subscription must cover title invalidation without per-row observers.
  const observe = vi.spyOn(MutationObserver.prototype, 'observe')
  const feature = installed()
  const { row, title } = current.rows[0]
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(true)
  const options = observe.mock.calls.find(([target]) => target === current.root)?.[1]
  expect(options?.characterData).toBe(true)
  expect(options?.attributes).toBe(true)
  expect(options?.attributeFilter).toBeUndefined()

  // cost: D40 — geometry belongs to the measure phase, never the DOM-writing phase.
  const bounds = vi.spyOn(title, 'getBoundingClientRect')
  feature.measure()
  expect(bounds).toHaveBeenCalled()
  const reads = bounds.mock.calls.length
  feature.write()
  expect(bounds.mock.calls).toHaveLength(reads)

  const text = title.firstChild as Text
  const beforeText = feature.calls()
  text.data = ''
  await settle()
  expect(feature.calls()).toBeGreaterThan(beforeText)
  feature.measure()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(true)
  feature.write()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(false)

  text.data = 'Native running session'
  await settle()
  feature.sync()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(true)

  const beforeStyle = feature.calls()
  title.style.opacity = '0'
  await settle()
  expect(feature.calls()).toBeGreaterThan(beforeStyle)
  feature.sync()
  expect(row.hasAttribute(RUNNING_TITLE)).toBe(false)
})
