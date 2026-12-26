/**
 * Regression invariants for observation bus batch ordering, detached targets, case-insensitive
 * attribute filters, marker attribute extraction and sheet-rewrite serialization equivalence (D40, D114).
 *
 * @capability page-observation
 * @features engine
 * @risk Large/small batches invert delivery order, detached additions leak into unrelated registries, mixed-case attribute filters silently drop HTML mutations, or compound marker selectors fail to track class changes.
 */
import { afterEach, expect, test } from 'vitest'
import { observeMarker, observeMatches, subscribeDynamicMutations, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { applyRewrite, planRewrite, restoreRewrite } from '@dsh-claude-style/engine/sheet-rewrite'

const settle = () => new Promise(resolve => setTimeout(resolve, 20))
const cleanups: (() => void)[] = []

afterEach(() => {
  for (const stop of cleanups.splice(0).reverse()) stop()
  document.body.replaceChildren()
})

test('observeMatches.all() returns empty once released and keeps document order across arbitrary positions', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const watched = observeMatches('[data-test-ord]', () => {})
  cleanups.push(watched.release)
  const nodes = Array.from({ length: 6 }, (_, index) => {
    const el = document.createElement('span')
    el.setAttribute('data-test-ord', String(index))
    return el
  })
  root.append(nodes[1], nodes[3], nodes[5])
  root.prepend(nodes[0])
  root.insertBefore(nodes[2], nodes[3])
  root.insertBefore(nodes[4], nodes[5])
  await settle()
  expect(watched.all().map(el => el.getAttribute('data-test-ord'))).toEqual(['0', '1', '2', '3', '4', '5'])
  watched.release()
  expect(watched.all()).toEqual([])
})

test('observeMarker tracks compound class selectors and ignores bracket characters inside quoted attribute values', async () => {
  const root = document.createElement('div')
  const tagClass = document.createElement('div')
  const attrClass = document.createElement('span')
  attrClass.setAttribute('data-test-flag', '1')
  const quoted = document.createElement('span')
  root.append(tagClass, attrClass, quoted)
  document.body.append(root)

  const mTag = observeMarker('div.test-hot', () => {})
  const mAttr = observeMarker('[data-test-flag].test-hot', () => {})
  const mIs = observeMarker(':is(.test-hot)', () => {})
  const mQuoted = observeMarker('[data-test-q="a[b]"]', () => {})
  cleanups.push(mTag.release, mAttr.release, mIs.release, mQuoted.release)

  tagClass.classList.add('test-hot')
  attrClass.classList.add('test-hot')
  quoted.setAttribute('data-test-q', 'a[b]')
  await settle()

  expect(mTag.all()).toEqual([tagClass])
  expect(mAttr.all()).toEqual([attrClass])
  expect(mIs.all()).toEqual([tagClass, attrClass])
  expect(mQuoted.all()).toEqual([quoted])
})

test('subscribeMutations matches attributeFilter case-insensitively on HTML attributes', async () => {
  const el = document.createElement('div')
  document.body.append(el)
  const seen: (string | null)[] = []
  cleanups.push(subscribeMutations(el, { attributes: true, attributeFilter: ['data-test-MixedCase'] }, records => {
    for (const record of records) seen.push(record.attributeName)
  }))
  el.setAttribute('data-test-mixedcase', 'yes')
  await settle()
  expect(seen).toEqual(['data-test-mixedcase'])
})

test('changing a target filter preserves the native batch across widening and narrowing', async () => {
  const element = document.createElement('div')
  const batches: (string | null)[][] = []
  const watch = subscribeDynamicMutations(element, { attributeFilter: ['title'] }, records => {
    batches.push(records.map(record => record.attributeName))
  })
  cleanups.push(watch.stop)
  element.title = 'first'
  watch.updateFilter(['title', 'lang'])
  element.lang = 'en'
  await Promise.resolve()
  element.title = 'second'
  watch.updateFilter(['title'])
  element.lang = 'fr'
  element.title = 'third'
  await Promise.resolve()
  expect(batches).toEqual([['title', 'lang'], ['title', 'title']])
})

test('a late reader skips old records and removing another target preserves delivery order', async () => {
  const root = document.createElement('div')
  const other = document.createElement('div')
  const first: Node[] = []
  const late: Node[] = []
  const listen = (seen: Node[]) => subscribeMutations(root, { childList: true }, records => {
    for (const record of records) seen.push(...record.addedNodes)
  })
  cleanups.push(listen(first))
  const stopOther = subscribeMutations(other, { childList: true }, () => {})
  const nodes = ['a', 'b', 'c'].map(tag => document.createElement(tag))
  root.append(nodes[0])
  cleanups.push(listen(late))
  root.append(nodes[1])
  stopOther()
  root.append(nodes[2])
  await Promise.resolve()
  expect(first).toEqual(nodes)
  expect(late).toEqual(nodes.slice(1))
})

test('detached additions in one batch inherit only their own MutationRecord target', async () => {
  const plain = document.createElement('div')
  const card = document.createElement('div')
  card.setAttribute('data-test-card', '1')
  document.body.append(plain, card)

  const watched = observeMatches('[data-test-card]', () => {})
  cleanups.push(watched.release)

  const spanA = document.createElement('span')
  const spanB = document.createElement('span')
  plain.append(spanA)
  spanA.remove()
  card.append(spanB)
  spanB.remove()
  await settle()

  expect(watched.all()).not.toContain(spanA)
})

test('non-beforePaint subscribers receive a small batch after a queued large batch in arrival order', async () => {
  const root = document.createElement('div')
  document.body.append(root)
  const order: string[] = []
  cleanups.push(subscribeMutations(root, { childList: true, subtree: true }, records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof Element && node.hasAttribute('data-test-seq')) {
          order.push(node.getAttribute('data-test-seq')!)
        }
      }
    }
  }))
  const first = document.createElement('div')
  first.setAttribute('data-test-seq', 'large')
  for (let i = 0; i < 140; i += 1) root.append(document.createElement('i'))
  root.append(first)
  await Promise.resolve()
  const second = document.createElement('div')
  second.setAttribute('data-test-seq', 'small')
  root.append(second)
  await settle()
  expect(order).toEqual(['large', 'small'])
})

test('applyRewrite accepts a valid rewritten selector whose CSSOM serialization equals the original', () => {
  const style = document.createElement('style')
  style.textContent = 'div > span { color: red; }'
  document.head.append(style)
  cleanups.push(() => style.remove())
  const sheet = style.sheet!
  const planned = planRewrite(sheet, { rewrite: () => ({ selector: 'div>span', captured: {} }) })
  const rewritten = applyRewrite(planned)
  expect(rewritten).toHaveLength(1)
  restoreRewrite(rewritten)
  expect((sheet.cssRules[0] as CSSStyleRule).selectorText).toBe('div > span')
})
