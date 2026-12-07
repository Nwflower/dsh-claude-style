/**
 * Match-plan subject indexing and deferred-slice cancellation (D40):
 * compound/list/combinator registries stay equivalent to `querySelectorAll`
 * without calling `matches()` on unrelated chat rows, and teardown cancels
 * pending deferred slices cleanly.
 *
 * @capability page-observation
 * @features engine
 * @risk Unindexed fallback selectors run thousands of `matches()` calls on chat rows during session switches, or cancelled deferred slices fire after teardown.
 */
import { expect, test, vi } from 'vitest'
import { addedGroupsOf, batchAdditions, forEachAddedMatch, hasAddedMatch, observeMatches, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { compileMatchPlan, compileSelectorPredicate, dispatchMatchedElement } from '@dsh-claude-style/engine/match-plan'
import type { MatchTarget } from '@dsh-claude-style/engine/match-plan'
import { cleanupWith } from '../../fixtures/teardown'

const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0))

function container() {
  const el = document.createElement('div')
  document.body.append(el)
  return el
}

test('indexed compound match registries stay equivalent to querySelectorAll and skip unrelated chat rows', async () => {
  const root = container()
  const selectors = [
    '[data-test-flow-kind]',
    '[data-test-sidebar] [data-test-part~="session-row"]',
    '[data-test-part~="brand-identity"] > [data-test-part~="brand-name"]',
    ':is([data-test-part~="brand-mark"], [data-test-part~="rail-mark"])',
    'button[data-test-part~="panel-row"]:not([aria-haspopup="menu"])',
    'button[aria-haspopup="dialog"]',
    '[data-test-flow] [data-test-flow-kind="user"], [data-test-flow] [data-test-flow-kind="steering"], [data-test-echo]',
    '.test-indexed-col',
    '[data-test-ci="Foo" i]',
  ]
  const watched = selectors.map(selector => {
    const list = observeMatches<HTMLElement>(selector)
    cleanupWith(() => list.release())
    return { selector, list }
  })

  const flow = document.createElement('div')
  flow.setAttribute('data-test-flow', '')
  root.append(flow)
  await nextTask()
  const chatBatch = Array.from({ length: 60 }, () => {
    const row = document.createElement('div')
    row.setAttribute('data-test-flow-kind', 'assistant-step')
    return row
  })
  // cost: D40 — indexed subject guards must avoid Element.prototype.matches() on unrelated chat rows.
  const matchesSpy = vi.spyOn(Element.prototype, 'matches')
  try {
    flow.replaceChildren(...chatBatch)
    await nextTask()
    await nextTask()
    expect(matchesSpy).not.toHaveBeenCalled()
  } finally {
    matchesSpy.mockRestore()
  }

  const sidebar = document.createElement('div')
  sidebar.setAttribute('data-test-sidebar', '')
  const sessionRow = document.createElement('div')
  sessionRow.setAttribute('data-test-part', 'session-row')
  const brandId = document.createElement('div')
  brandId.setAttribute('data-test-part', 'brand-identity')
  const brandName = document.createElement('span')
  brandName.setAttribute('data-test-part', 'brand-name')
  brandId.append(brandName)
  const railMark = document.createElement('span')
  railMark.setAttribute('data-test-part', 'rail-mark')
  const panelBtn = document.createElement('button')
  panelBtn.setAttribute('data-test-part', 'panel-row')
  const menuPanelBtn = document.createElement('button')
  menuPanelBtn.setAttribute('data-test-part', 'panel-row')
  menuPanelBtn.setAttribute('aria-haspopup', 'menu')
  const dialogBtn = document.createElement('button')
  dialogBtn.setAttribute('aria-haspopup', 'dialog')
  const userRow = document.createElement('div')
  userRow.setAttribute('data-test-flow-kind', 'user')
  const echoRow = document.createElement('div')
  echoRow.setAttribute('data-test-echo', '')
  const col = document.createElement('div')
  col.className = 'test-indexed-col'
  const ci = document.createElement('div')
  ci.setAttribute('data-test-ci', 'fOO')
  sidebar.append(sessionRow, brandId, railMark, panelBtn, menuPanelBtn, dialogBtn, col, ci)
  flow.append(userRow, echoRow)
  root.append(sidebar)
  await nextTask()

  for (const { selector, list } of watched) {
    expect(list.all(), selector).toEqual([...document.querySelectorAll(selector)])
  }
})

test('teardown during deferred slicing cancels pending slices and allows fresh subscriptions', async () => {
  const root = container()
  const stops: (() => void)[] = []
  let lateFired = false
  stops.push(subscribeMutations(root, { childList: true }, () => {
    for (const stop of stops.splice(0)) stop()
  }))
  for (let i = 0; i < 40; i += 1) {
    stops.push(subscribeMutations(container(), { childList: true, subtree: true }, () => {}))
  }
  stops.push(subscribeMutations(root, { childList: true }, () => { lateFired = true }))
  const batch = document.createElement('article')
  batch.append(...Array.from({ length: 150 }, () => document.createElement('div')))
  root.append(batch)
  await nextTask()
  await nextTask()
  expect(lateFired).toBe(false)

  let freshCount = 0
  cleanupWith(subscribeMutations(root, { childList: true }, () => { freshCount += 1 }))
  root.append(document.createElement('span'))
  await nextTask()
  expect(freshCount).toBe(1)
})

test('match-plan matches SVG mixed-case tags and attributes identically to CSS selectors', () => {
  const root = container()
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 10 10')
  const plainSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const gradient = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient')
  svg.append(gradient)
  root.append(svg, plainSvg)

  const tagTarget: MatchTarget = { selector: 'lineargradient', items: new Set() }
  const attrTarget: MatchTarget = { selector: '[viewbox]', items: new Set() }
  const plan = compileMatchPlan([tagTarget, attrTarget])
  const changed = new Set<MatchTarget>()
  dispatchMatchedElement(plan, svg, changed)
  dispatchMatchedElement(plan, plainSvg, changed)
  dispatchMatchedElement(plan, gradient, changed)

  expect([...tagTarget.items]).toEqual([...root.querySelectorAll('lineargradient')])
  expect([...attrTarget.items]).toEqual([...root.querySelectorAll('[viewbox]')])

  const hasViewBox = compileSelectorPredicate('[viewbox]')
  expect(hasViewBox(svg)).toBe(true)
  expect(hasViewBox(plainSvg)).toBe(false)
})

test('match-plan evaluates class guards against the element ownerDocument quirks mode', () => {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  cleanupWith(() => iframe.remove())
  const doc = iframe.contentDocument!
  doc.open()
  doc.write('<div class="foo">x</div>')
  doc.close()
  const el = doc.querySelector('div')!
  expect(doc.compatMode).toBe('BackCompat')
  expect(el.matches('.Foo')).toBe(true)

  const fooTarget: MatchTarget = { selector: '.Foo', items: new Set() }
  const barTarget: MatchTarget = { selector: '.Bar', items: new Set() }
  const plan = compileMatchPlan([fooTarget, barTarget])
  const changed = new Set<MatchTarget>()
  dispatchMatchedElement(plan, el, changed)

  expect(fooTarget.items.has(el)).toBe(true)
  expect(barTarget.items.size).toBe(0)
})

test('mutating a whole-parent container between calls on the same BatchAdditions falls back to original nodes', async () => {
  const root = container()
  const list = document.createElement('div')
  root.append(list)
  await nextTask()

  let sawWholeBefore = false
  let sawWholeAfter = true
  let matchedOriginal = 0
  let matchedAfterMutation = 0
  let falselyHasExtra = true
  let falselyVisitedExtra = -1

  let ran = false
  cleanupWith(subscribeMutations(root, { childList: true, subtree: true }, records => {
    if (ran) return
    ran = true
    const summary = batchAdditions(records)
    sawWholeBefore = addedGroupsOf(summary).wholeParents.includes(list)
    forEachAddedMatch(summary, '[data-test-item="a"]', () => { matchedOriginal += 1 })

    const extra = document.createElement('div')
    extra.setAttribute('data-test-item', 'b')
    list.append(extra)

    sawWholeAfter = addedGroupsOf(summary).wholeParents.includes(list)
    falselyHasExtra = hasAddedMatch(summary, '[data-test-item="b"]')
    falselyVisitedExtra = 0
    forEachAddedMatch(summary, '[data-test-item="b"]', () => { falselyVisitedExtra += 1 })
    forEachAddedMatch(summary, '[data-test-item="a"]', () => { matchedAfterMutation += 1 })
  }))

  const items = Array.from({ length: 6 }, () => {
    const item = document.createElement('div')
    item.setAttribute('data-test-item', 'a')
    return item
  })
  list.append(...items)
  await nextTask()

  expect(sawWholeBefore).toBe(true)
  expect(matchedOriginal).toBe(6)
  expect(sawWholeAfter).toBe(false)
  expect(falselyHasExtra).toBe(false)
  expect(falselyVisitedExtra).toBe(0)
  expect(matchedAfterMutation).toBe(6)
})
