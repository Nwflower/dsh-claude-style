/**
 * A host seat the skin reads on every pass is found once and kept (D9): the page
 * is queried again only when the kept element leaves, an earlier match arrives,
 * or a missing seat mounts. The whole-document query count is the contract here.
 *
 * @capability host-lookup
 * @features engine
 * @risk A long conversation slows to a crawl because every frame walks the whole page for a seat the skin already holds, or a seat the host mounts late is never found.
 */
import { afterEach, expect, test } from 'vitest'
import { subscribeMutations } from '@dsh-claude-style/engine/bus'
import { cacheFirstMatch, closeHostSeats, findFootArea, findHeroRoot, findHostModal } from '@dsh-claude-style/engine/host'
import { installParts } from '@dsh-claude-style/engine/parts'
import { FOOT_AREA_SELECTOR, PHASE_ATTRIBUTE, SIDEBAR_SLOT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { hostElement } from '../../fixtures/host-markup'
import { partRegion } from '../../fixtures/part-region'
import { QUIET_ATTR, TEST_PARTS } from '../../fixtures/vocabulary'

/** A batch of mutations is delivered on the microtask queue. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const cleanups: (() => void)[] = []

afterEach(() => {
  for (const stop of cleanups.splice(0)) stop()
  closeHostSeats()
  document.body.replaceChildren()
})

/** Count the whole-document queries made until the returned function is called. */
function countQueries() {
  const seen: string[] = []
  const original = Document.prototype.querySelector
  // cost: D9 — the whole-document query count is what this accessor promises.
  Document.prototype.querySelector = function patched(selector: string) {
    seen.push(selector)
    return original.call(this, selector)
  }
  return () => {
    // cost: D9 — the browser's own method back once the count is read.
    Document.prototype.querySelector = original
    return seen
  }
}

function seat(attribute: string) {
  const element = document.createElement('div')
  element.setAttribute(attribute, '')
  return element
}

test('a seat the page does not carry is queried once, not once per read', async () => {
  const stop = countQueries()
  const find = cacheFirstMatch<HTMLElement>('[data-test-absent]')
  expect(find()).toBe(null)
  expect(find()).toBe(null)
  expect(find()).toBe(null)
  await settle()
  expect(find()).toBe(null)
  expect(stop().length).toBe(1)
})

test('a seat the page carries is queried once and then kept', () => {
  const card = seat('data-test-card')
  document.body.append(card)
  const stop = countQueries()
  const find = cacheFirstMatch<HTMLElement>('[data-test-card]')
  expect(find()).toBe(card)
  expect(find()).toBe(card)
  expect(stop().length).toBe(1)
})

test('a kept seat is reused across unrelated mutation batches', async () => {
  const card = seat('data-test-stable')
  document.body.append(card)
  const stop = countQueries()
  const find = cacheFirstMatch<HTMLElement>('[data-test-stable]')
  expect(find()).toBe(card)
  document.body.append(document.createElement('span'))
  await settle()
  expect(find()).toBe(card)
  document.body.append(document.createElement('span'))
  await settle()
  expect(find()).toBe(card)
  expect(stop()).toEqual(['[data-test-stable]'])
})

test('a kept match is re-queried once an earlier match arrives', () => {
  const later = seat('data-test-early')
  document.body.append(later)
  const stop = countQueries()
  const find = cacheFirstMatch<HTMLElement>('[data-test-early]')
  expect(find()).toBe(later)
  const earlier = seat('data-test-early')
  document.body.insertBefore(earlier, later)
  expect(find()).toBe(earlier)
  expect(stop().length).toBe(2)
})

test('a kept match is re-queried once the host replaces it', () => {
  const first = seat('data-test-replaced')
  document.body.append(first)
  const stop = countQueries()
  const find = cacheFirstMatch<HTMLElement>('[data-test-replaced]')
  expect(find()).toBe(first)
  const second = seat('data-test-replaced')
  first.replaceWith(second)
  expect(find()).toBe(second)
  expect(stop().length).toBe(2)
})

test('a seat that mounts later is found after the batch that added it', async () => {
  const find = cacheFirstMatch<HTMLElement>('[data-test-late]')
  expect(find()).toBe(null)
  const late = seat('data-test-late')
  document.body.append(late)
  await settle()
  expect(find()).toBe(late)
})

test('unrelated additions inside an earlier sibling skip earlier-sibling query scans on kept seats', async () => {
  const earlierSibling = document.createElement('section')
  const keptSeat = seat('data-test-after-sibling')
  document.body.append(earlierSibling, keptSeat)
  const find = cacheFirstMatch<HTMLElement>('[data-test-after-sibling]')
  expect(find()).toBe(keptSeat)

  const siblingQueries: string[] = []
  const origElQuery = Element.prototype.querySelector
  // cost: D40 — skipping earlier-sibling subtree scans during unrelated batches is the seat cache contract.
  Element.prototype.querySelector = function patched(selector: string) {
    if (this === earlierSibling) siblingQueries.push(selector)
    return origElQuery.call(this, selector)
  }
  const stopDoc = countQueries()
  try {
    const chunk = document.createElement('div')
    chunk.append(document.createElement('span'))
    earlierSibling.append(chunk)
    await settle()
    expect(find()).toBe(keptSeat)
    expect(siblingQueries).toEqual([])
    expect(stopDoc()).toEqual([])

    const matchingEarlier = seat('data-test-after-sibling')
    earlierSibling.append(matchingEarlier)
    await settle()
    expect(find()).toBe(matchingEarlier)
  } finally {
    // cost: D40 — restore browser method once the scan count is read.
    Element.prototype.querySelector = origElQuery
  }
})

test('attribute arrival on a standing node invalidates both absent and kept seats', async () => {
  const modal = document.createElement('div')
  document.body.append(modal)
  expect(findHostModal()).toBe(null)
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')
  await settle()
  expect(findHostModal()).toBe(modal)

  const first = document.createElement('button')
  const second = document.createElement('button')
  document.body.append(first, second)
  const findExpanded = cacheFirstMatch<HTMLButtonElement>('[aria-expanded="true"]')
  expect(findExpanded()).toBe(null)
  second.setAttribute('aria-expanded', 'true')
  await settle()
  expect(findExpanded()).toBe(second)
  first.setAttribute('aria-expanded', 'true')
  await settle()
  expect(findExpanded()).toBe(first)
})

test('installParts registered after the seat watch opens invalidates findFootArea', async () => {
  expect(cacheFirstMatch<HTMLElement>('[data-test-seed]')()).toBe(null)
  const sidebar = hostElement(SIDEBAR_SLOT_SELECTOR)
  const region = partRegion(SIDEBAR_SLOT_SELECTOR, TEST_PARTS)
  const foot = region.box('footArea')
  sidebar.append(foot)
  document.body.append(sidebar)
  expect(findFootArea()).toBe(null)
  const partAttr = FOOT_AREA_SELECTOR.slice(1, FOOT_AREA_SELECTOR.indexOf('~='))
  cleanups.push(installParts({ ...TEST_PARTS, part: partAttr }))
  await settle()
  expect(findFootArea()).toBe(foot)
})

test('a seat mounted inside a quiet container is found', async () => {
  const quiet = document.createElement('div')
  quiet.setAttribute(QUIET_ATTR, '')
  document.body.append(quiet)
  const find = cacheFirstMatch<HTMLElement>('[data-test-in-quiet]')
  expect(find()).toBe(null)
  const target = seat('data-test-in-quiet')
  quiet.append(target)
  await settle()
  expect(find()).toBe(target)
})

test('a batch-scoped seat keeps its answer until delivery and resets across generations', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  expect(findHeroRoot()).toBeNull()
  root.setAttribute(PHASE_ATTRIBUTE, 'hero')
  expect(findHeroRoot()).toBeNull()
  await Promise.resolve()
  expect(findHeroRoot()).toBe(root)
  root.remove()
  closeHostSeats()
  expect(findHeroRoot()).toBeNull()
})

test('a synchronous seat read sees queued changes without advancing other subscribers', async () => {
  const target = document.createElement('div')
  document.body.append(target)
  const find = cacheFirstMatch('[data-test-queued]')
  expect(find()).toBeNull()
  const calls: string[] = []
  cleanups.push(subscribeMutations(target, { attributes: true }, () => calls.push('early')))
  target.setAttribute('data-test-queued', '')
  cleanups.push(subscribeMutations(target, { attributes: true }, () => calls.push('late')))
  expect(find()).toBe(target)
  expect(calls).toEqual([])
  await Promise.resolve()
  expect(calls).toEqual(['early'])
  expect(find()).toBe(target)
})

test('a synchronous descendant insertion inside a standing earlier sibling wins before microtask delivery', () => {
  const earlierSibling = document.createElement('section')
  const later = seat('data-test-sync-earlier')
  document.body.append(earlierSibling, later)
  const find = cacheFirstMatch<HTMLElement>('[data-test-sync-earlier]')
  expect(find()).toBe(later)
  const inserted = seat('data-test-sync-earlier')
  earlierSibling.append(inserted)
  expect(find()).toBe(inserted)
})
