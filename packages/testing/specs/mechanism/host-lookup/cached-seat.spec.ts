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
import { COMPOSER_CARD_SELECTOR, COMPOSER_SELECTOR, CONVERSATION_SCROLL_SELECTOR, FOOT_AREA_SELECTOR, MODAL_DIALOG_SELECTOR, MODEL_SLOT_SELECTOR, PHASE_ATTRIBUTE, SIDEBAR_CHAT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { cacheFirstMatch, closeHostSeats, findComposerCard, findFootArea, findHeroRoot, findHostModal, findPageComposerSeat, findPrimaryModelSlot } from '@dsh-claude-style/engine/host'
import { hostAttribute, hostElement } from '../../fixtures/host-markup'

/** A batch of mutations is delivered on the microtask queue. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

afterEach(() => {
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

function countAllQueries(earlierSibling: Element) {
  const documentSingle: string[] = []
  const documentAll: string[] = []
  const siblingSingle: string[] = []
  const origDocSingle = Document.prototype.querySelector
  const origDocAll = Document.prototype.querySelectorAll
  const origElSingle = Element.prototype.querySelector
  // cost: D9 — whole-document and earlier-sibling query counts are what built-in seat tracking promises.
  Document.prototype.querySelector = function patched(selector: string) {
    documentSingle.push(selector)
    return origDocSingle.call(this, selector)
  }
  // cost: D9 — whole-document querySelectorAll counts are what hero and model-slot caches promise.
  Document.prototype.querySelectorAll = function patched(selector: string) {
    documentAll.push(selector)
    return origDocAll.call(this, selector)
  }
  // cost: D9 — skipping earlier-sibling subtree scans during unrelated batches is the D40 seat contract.
  Element.prototype.querySelector = function patched(selector: string) {
    if (this === earlierSibling) siblingSingle.push(selector)
    return origElSingle.call(this, selector)
  }
  return () => {
    // cost: D9 — restore browser methods once counts are read.
    Document.prototype.querySelector = origDocSingle
    // cost: D9 — restore browser methods once counts are read.
    Document.prototype.querySelectorAll = origDocAll
    // cost: D9 — restore browser methods once counts are read.
    Element.prototype.querySelector = origElSingle
    return { documentSingle, documentAll, siblingSingle }
  }
}

test('built-in seats skip whole-document rescans and earlier-sibling scans across unrelated mutations', async () => {
  const frame = document.createElement('div')
  const scroller = hostElement(CONVERSATION_SCROLL_SELECTOR)
  scroller.append(document.createElement('p'))
  const composerSeat = hostElement(COMPOSER_SELECTOR)
  const card = hostElement(COMPOSER_CARD_SELECTOR)
  const modelSlot = hostElement(MODEL_SLOT_SELECTOR)
  card.append(modelSlot)
  composerSeat.append(card)
  frame.append(scroller, composerSeat)
  document.body.append(frame)
  await settle()

  const assertExpected = () => {
    expect(findComposerCard()).toBe(card)
    expect(findPageComposerSeat()).toBe(composerSeat)
    expect(findHostModal()).toBe(null)
    expect(findHeroRoot()).toBe(null)
    expect(findPrimaryModelSlot()).toBe(modelSlot)
  }
  assertExpected()

  const stop = countAllQueries(scroller)
  let counts: ReturnType<typeof stop>
  try {
    for (let i = 0; i < 3; i += 1) {
      const chunk = document.createElement('div')
      chunk.append(document.createElement('span'))
      scroller.append(chunk)
      document.body.append(document.createElement('div'))
      await settle()
      assertExpected()
    }
  } finally {
    counts = stop()
  }
  expect(counts.documentSingle).toEqual([])
  expect(counts.documentAll).toEqual([])
  expect(counts.siblingSingle).toEqual([])
})

test('built-in seats detect matching arrivals, attribute flips, removals, and synchronous earlier-sibling insertions', async () => {
  expect(findHostModal()).toBe(null)
  expect(findHeroRoot()).toBe(null)
  expect(findPrimaryModelSlot()).toBe(null)
  expect(findFootArea()).toBe(null)

  const modal = hostElement(MODAL_DIALOG_SELECTOR)
  document.body.append(modal)
  await settle()
  expect(findHostModal()).toBe(modal)
  modal.remove()
  expect(findHostModal()).toBe(null)

  const footTarget = document.createElement('div')
  document.body.append(footTarget)
  await settle()
  const footTemplate = hostElement(FOOT_AREA_SELECTOR)
  const partAttr = footTemplate.attributes[0]
  footTarget.setAttribute(partAttr.name, 'row')
  await settle()
  expect(findFootArea()).toBe(null)
  footTarget.setAttribute(partAttr.name, partAttr.value)
  await settle()
  expect(findFootArea()).toBe(footTarget)
  footTarget.removeAttribute(partAttr.name)
  expect(findFootArea()).toBe(null)

  const phaseBox = document.createElement('div')
  phaseBox.setAttribute(PHASE_ATTRIBUTE, 'active')
  document.body.append(phaseBox)
  await settle()
  expect(findHeroRoot()).toBe(null)
  phaseBox.setAttribute(PHASE_ATTRIBUTE, 'hero')
  await settle()
  expect(findHeroRoot()).toBe(phaseBox)
  phaseBox.setAttribute(PHASE_ATTRIBUTE, 'active')
  expect(findHeroRoot()).toBe(null)

  const docked = hostElement(SIDEBAR_CHAT_SELECTOR)
  const dockedCard = hostElement(COMPOSER_CARD_SELECTOR)
  const dockedSlot = hostElement(MODEL_SLOT_SELECTOR)
  dockedCard.append(dockedSlot)
  docked.append(dockedCard)
  const mainCard = hostElement(COMPOSER_CARD_SELECTOR)
  const mainSlot = hostElement(MODEL_SLOT_SELECTOR)
  mainCard.append(mainSlot)
  document.body.append(docked, mainCard)
  await settle()
  expect(findPrimaryModelSlot()).toBe(mainSlot)

  const sidebarChatAttr = hostAttribute(SIDEBAR_CHAT_SELECTOR)
  docked.removeAttribute(sidebarChatAttr)
  await settle()
  expect(findPrimaryModelSlot()).toBe(dockedSlot)
  docked.setAttribute(sidebarChatAttr, '')
  expect(findPrimaryModelSlot()).toBe(mainSlot)

  expect(findComposerCard()).toBe(dockedCard)
  const earlierCard = hostElement(COMPOSER_CARD_SELECTOR)
  document.body.insertBefore(earlierCard, docked)
  expect(findComposerCard()).toBe(earlierCard)
})
