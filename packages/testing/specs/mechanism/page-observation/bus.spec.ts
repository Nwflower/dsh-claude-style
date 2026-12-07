/**
 * The observation bus every feature watches the page through (D40): one
 * observer per kind, each subscription handed exactly the records its own
 * options select, in subscription order, with the skin's quiet writes left out
 * where asked; size subscriptions hear the current size first and run after the
 * host's own observers where asked; match registries follow the page in
 * document order.
 *
 * @capability page-observation
 * @features engine
 * @risk A feature misses the host's change and the page stops following the conversation, or reacts to its own writes in a loop that never lets the page idle.
 */
import { afterEach, expect, test } from 'vitest'
import { batchAdditions, forEachAddedMatch, hasAddedMatch, observeMarker, observeMatches, observeSize, observeSizeGroup, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { QUIET_ATTR } from '../../fixtures/vocabulary'

/** The attribute these specs match on; the registry is told the selector. */
const PROBE = 'data-test-probe'
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})

function host() {
  const root = document.createElement('div')
  document.body.append(root)
  return root
}

function probed(tag: string) {
  const element = document.createElement(tag)
  element.setAttribute(PROBE, '')
  return element
}

test('each subscription receives exactly the records its own options select', async () => {
  const root = host()
  const child = document.createElement('span')
  root.append(child)
  const seen: Record<string, string[]> = { childList: [], ariaLabel: [], anyAttribute: [], text: [] }
  const describe = (record: MutationRecord) => record.type === 'attributes' ? `attr:${record.attributeName}` : record.type
  cleanups.push(subscribeMutations(root, { childList: true, subtree: true }, records => seen.childList.push(...records.map(describe))))
  cleanups.push(subscribeMutations(root, { attributeFilter: ['aria-label'], subtree: true }, records => seen.ariaLabel.push(...records.map(describe))))
  cleanups.push(subscribeMutations(child, { attributes: true }, records => seen.anyAttribute.push(...records.map(describe))))
  cleanups.push(subscribeMutations(root, { characterData: true, subtree: true }, records => seen.text.push(...records.map(describe))))
  child.setAttribute('aria-label', 'a')
  child.setAttribute('title', 'b')
  root.setAttribute('title', 'c')
  const text = document.createTextNode('x')
  child.append(text)
  text.data = 'y'
  await settle()
  expect(seen.childList).toEqual(['childList'])
  expect(seen.ariaLabel).toEqual(['attr:aria-label'])
  expect(seen.anyAttribute).toEqual(['attr:aria-label', 'attr:title'])
  expect(seen.text).toEqual(['characterData'])
})

test('a subscription without subtree hears its target alone', async () => {
  const root = host()
  const child = document.createElement('div')
  root.append(child)
  const seen: Node[] = []
  cleanups.push(subscribeMutations(root, { childList: true, subtree: true }, () => {}))
  cleanups.push(subscribeMutations(root, { childList: true }, records => seen.push(...records.map(record => record.target))))
  child.append(document.createElement('i'))
  root.append(document.createElement('b'))
  await settle()
  expect(seen).toEqual([root])
})

test('callbacks run in subscription order, and one removed earlier in the batch is not called', async () => {
  const root = host()
  const calls: string[] = []
  let removeSecond = () => {}
  cleanups.push(subscribeMutations(root, { childList: true }, () => { calls.push('first'); removeSecond() }))
  removeSecond = subscribeMutations(root, { childList: true }, () => calls.push('second'))
  cleanups.push(subscribeMutations(root, { childList: true }, () => calls.push('third')))
  root.append(document.createElement('div'))
  await settle()
  expect(calls).toEqual(['first', 'third'])
})

test('skipQuiet leaves the skin\'s quiet writes out', async () => {
  const root = host()
  const quiet = document.createElement('div')
  quiet.setAttribute(QUIET_ATTR, '')
  const seen: MutationRecord[] = []
  cleanups.push(subscribeMutations(root, { childList: true, subtree: true, skipQuiet: true }, records => seen.push(...records)))
  root.append(quiet)
  quiet.append(document.createElement('span'))
  await settle()
  expect(seen).toHaveLength(0)
  root.append(document.createElement('p'))
  await settle()
  expect(seen).toHaveLength(1)
})

test('records gathered before a subscription change still reach their subscribers', async () => {
  const root = host()
  const seen: MutationRecord[] = []
  cleanups.push(subscribeMutations(root, { childList: true }, records => seen.push(...records)))
  root.append(document.createElement('div'))
  // A second subscription re-attaches the observer before the first batch is delivered.
  cleanups.push(subscribeMutations(document.body, { attributeFilter: ['data-test-other'] }, () => {}))
  await settle()
  expect(seen).toHaveLength(1)
})

test('a page-wide subscription hears a change made inside a node removed in the same batch', async () => {
  const root = host()
  const inner = document.createElement('div')
  root.append(inner)
  await settle()
  const seen: string[] = []
  cleanups.push(subscribeMutations(document.body, { childList: true, subtree: true }, records => seen.push(...records.map(record => (record.target as Element).tagName))))
  inner.append(document.createElement('span'))
  root.remove()
  await settle()
  expect(seen).toContain('DIV')
  expect(seen).toContain('BODY')
})

test('a page-wide subscription hears nothing that changed outside its own subtree', async () => {
  const seen: string[] = []
  // The head watch the peer-plugin and sodium features keep: its records share
  // the one observer's callback with the body's, and head is outside body.
  cleanups.push(subscribeMutations(document.head, { childList: true, subtree: true }, () => {}))
  cleanups.push(subscribeMutations(document.body, { childList: true, subtree: true }, records => seen.push(...records.map(record => `${record.type} on ${(record.target as Element).nodeName}`))))
  const meta = document.createElement('meta')
  document.head.append(meta)
  await settle()
  document.head.removeChild(meta)
  await settle()
  expect(seen).toEqual([])
})

test('a subscription hears nothing that changed before it was made', async () => {
  const root = host()
  const seen: MutationRecord[] = []
  cleanups.push(subscribeMutations(document.body, { childList: true, subtree: true }, () => {}))
  root.append(document.createElement('div'))
  cleanups.push(subscribeMutations(root, { childList: true }, records => seen.push(...records)))
  await settle()
  expect(seen).toHaveLength(0)
})

test('a size subscription hears the current size first, a second one on the same element too', async () => {
  const root = host()
  root.style.width = '100px'
  root.style.height = '10px'
  const first: number[] = []
  const second: number[] = []
  cleanups.push(observeSize(root, entries => first.push(entries[0].contentRect.width)))
  await nextFrame()
  cleanups.push(observeSize(root, entries => second.push(entries[0].contentRect.width)))
  await nextFrame()
  root.style.width = '140px'
  await nextFrame()
  expect(first[0]).toBe(100)
  expect(second[0]).toBe(100)
  expect(first.at(-1)).toBe(140)
  expect(second.at(-1)).toBe(140)
})

test('an afterHost subscription runs after a resize observer made before it', async () => {
  const root = host()
  root.style.height = '10px'
  const calls: string[] = []
  // The skin's early observer exists from install; the host makes its own at a column's mount.
  cleanups.push(observeSize(root, () => calls.push('early')))
  const hostObserver = new ResizeObserver(() => calls.push('host'))
  hostObserver.observe(root)
  cleanups.push(() => hostObserver.disconnect())
  cleanups.push(observeSize(root, () => calls.push('after host'), { afterHost: true }))
  await nextFrame()
  calls.length = 0
  root.style.height = '30px'
  await nextFrame()
  expect(calls).toEqual(['early', 'host', 'after host'])
})

test('a subscription over several elements hears one batch per frame, holding only its own elements', async () => {
  const a = host()
  const b = host()
  const other = host()
  for (const element of [a, b, other]) element.style.height = '10px'
  const batches: Element[][] = []
  cleanups.push(observeSize([a, b], entries => batches.push(entries.map(entry => entry.target))))
  cleanups.push(observeSize(other, () => {}))
  await nextFrame()
  batches.length = 0
  for (const element of [a, b, other]) element.style.height = '20px'
  await nextFrame()
  expect(batches).toEqual([[a, b]])
})

test('a size group follows target additions and removals under one subscription', async () => {
  const a = host()
  const b = host()
  for (const element of [a, b]) element.style.height = '10px'
  const batches: Element[][] = []
  const group = observeSizeGroup(entries => batches.push(entries.map(entry => entry.target)))
  cleanups.push(() => group.stop())
  group.add([a, b])
  await nextFrame()
  expect(batches).toEqual([[a, b]])
  group.delete(a)
  expect(group.has(a)).toBe(false)
  expect(group.has(b)).toBe(true)
  a.style.height = '30px'
  b.style.height = '30px'
  await nextFrame()
  expect(batches.at(-1)).toEqual([b])
})

test('unsubscribing the last size subscription stops the reports', async () => {
  const root = host()
  root.style.height = '10px'
  const seen: number[] = []
  const stop = observeSize(root, entries => seen.push(entries[0].contentRect.height))
  await nextFrame()
  stop()
  root.style.height = '50px'
  await nextFrame()
  expect(seen).toEqual([10])
})

test('a match registry hands out the current matches in document order and follows the page', async () => {
  const root = host()
  const first = probed('i')
  const second = probed('b')
  root.append(second, first)
  const matches = observeMatches<HTMLElement>(`[${PROBE}]`)
  cleanups.push(() => matches.release())
  expect(matches.all()).toEqual([second, first])
  const third = probed('u')
  first.append(third)
  await settle()
  expect(matches.all()).toEqual([second, first, third])
  first.remove()
  expect(matches.all()).toEqual([second])
})

test('a match carried into the page with its own subtree in one batch is registered', async () => {
  const root = host()
  const matches = observeMatches<HTMLElement>(`[${PROBE}]`)
  cleanups.push(() => matches.release())
  const carrier = document.createElement('section')
  const inner = probed('i')
  const sibling = probed('b')
  // One batch, as a mount is: the carrier joins the page, then its own children land in it.
  root.append(carrier)
  carrier.append(inner, sibling)
  await settle()
  expect(matches.all()).toEqual([inner, sibling])
  // The carrier arrived after the node it holds; the node keeps its place.
  const later = document.createElement('div')
  const inside = probed('u')
  root.append(inside)
  later.append(inside)
  root.append(later)
  await settle()
  expect(matches.all()).toEqual([inner, sibling, inside])
})

test('registries of different selectors each keep their own matches from one large mount', async () => {
  const second = 'data-test-probe-second'
  const firstMatches = observeMatches<HTMLElement>(`[${PROBE}]`)
  const secondMatches = observeMatches<HTMLElement>(`[${second}]`)
  cleanups.push(() => firstMatches.release(), () => secondMatches.release())
  // A batch over the weight a session switch mounts: these registries share one
  // selection of it, and each must still hear only what its own selector matches.
  const carrier = document.createElement('section')
  const expectedFirst: Element[] = []
  const expectedSecond: Element[] = []
  for (let index = 0; index < 60; index += 1) {
    const row = document.createElement('div')
    const first = document.createElement('span')
    first.setAttribute(PROBE, '')
    const other = document.createElement('span')
    other.setAttribute(second, '')
    row.append(first, other)
    carrier.append(row)
    expectedFirst.push(first)
    expectedSecond.push(other)
  }
  document.body.append(carrier)
  await new Promise((resolve) => setTimeout(resolve, 0))
  await settle()
  expect(firstMatches.all()).toEqual(expectedFirst)
  expect(secondMatches.all()).toEqual(expectedSecond)
})

test('a match registry keeps the same array until a match changes', async () => {
  const root = host()
  const only = probed('i')
  root.append(only)
  const matches = observeMatches<HTMLElement>(`[${PROBE}]`)
  cleanups.push(() => matches.release())
  expect(matches.all()).toBe(matches.all())
  const added = probed('b')
  root.append(added)
  await settle()
  expect(matches.all()).toEqual([only, added])
})

test('two readers of one selector share a registry, and the last release takes it down', async () => {
  const root = host()
  const first = observeMatches<HTMLElement>(`[${PROBE}]`)
  const second = observeMatches<HTMLElement>(`[${PROBE}]`)
  const added = probed('i')
  root.append(added)
  await settle()
  expect(first.all()).toEqual([added])
  expect(second.all()).toEqual([added])
  first.release()
  const later = probed('b')
  root.append(later)
  await settle()
  expect(second.all()).toEqual([added, later])
  second.release()
  // A reader taken after the last release resolves the document again.
  const third = observeMatches<HTMLElement>(`[${PROBE}]`)
  cleanups.push(() => third.release())
  expect(third.all()).toEqual([added, later])
})

test('a match added inside a quiet container is registered too', async () => {
  const root = host()
  const quiet = document.createElement('div')
  quiet.setAttribute(QUIET_ATTR, '')
  root.append(quiet)
  const matches = observeMatches<HTMLElement>(`[${PROBE}]`)
  cleanups.push(() => matches.release())
  const added = probed('i')
  quiet.append(added)
  await settle()
  expect(matches.all()).toEqual([added])
})

test('a batch a session switch mounts is dispatched after the task that made it', async () => {
  const root = host()
  const batches: number[] = []
  cleanups.push(subscribeMutations(root, { childList: true, subtree: true }, records => batches.push(records.length)))
  const mounted = document.createElement('section')
  for (let index = 0; index < 300; index += 1) mounted.append(document.createElement('div'))
  root.append(mounted)
  // The observer's callback is a microtask of the task that mounted the flow;
  // this batch is over the weight the bus scans in place.
  await Promise.resolve()
  expect(batches).toHaveLength(0)
  await settle()
  expect(batches).toHaveLength(1)
})

test('a small batch keeps the task it was made in', async () => {
  const root = host()
  const batches: MutationRecord[][] = []
  cleanups.push(subscribeMutations(root, { childList: true, subtree: true }, records => batches.push(records)))
  root.append(document.createElement('div'))
  // Dispatched inside the observer's own callback, before the browser paints:
  // the fold's pressed height and the send flight read this.
  await Promise.resolve()
  expect(batches).toHaveLength(1)
})

test('a deferred batch yields once selecting from it has spent the slice, even when nothing was selected', async () => {
  const root = host()
  let otherTaskRan = false
  let reportLast: (ran: boolean) => void = () => {}
  const lastHeard = new Promise<boolean>(resolve => { reportLast = resolve })
  // The first turn is cheap and queues a task ahead of any slice the bus
  // schedules after it.
  cleanups.push(subscribeMutations(root, { childList: true }, () => { setTimeout(() => { otherTaskRan = true }, 0) }))
  // Each of these asks every record whether it happened inside its own
  // subtree and selects none of them; together they outlast one slice.
  for (let index = 0; index < 400; index += 1) {
    cleanups.push(subscribeMutations(host(), { childList: true, subtree: true }, () => {}))
  }
  cleanups.push(subscribeMutations(root, { childList: true }, () => reportLast(otherTaskRan)))
  for (let index = 0; index < 1000; index += 1) {
    const node = document.createElement('div')
    root.append(node)
    node.remove()
  }
  // The last subscriber still hears the batch, after another task had its turn.
  expect(await lastHeard).toBe(true)
})

test('a registry listener hears the change in the batch that made it, before the next frame', async () => {
  const root = host()
  let heard = 0
  const matches = observeMatches<HTMLElement>(`[${PROBE}]`, () => { heard += 1 })
  cleanups.push(() => matches.release())
  root.append(probed('i'))
  // The observer's own callback is a microtask of the task that changed the page.
  await Promise.resolve()
  expect(heard).toBe(1)
})

test('a registry listener hears every change of the set and nothing after its release', async () => {
  const root = host()
  const heard: number[] = []
  const matches = observeMatches<HTMLElement>(`[${PROBE}]`, () => heard.push(matches.all().length))
  root.append(probed('i'))
  await settle()
  root.append(probed('b'))
  await settle()
  expect(heard).toEqual([1, 2])
  matches.release()
  root.append(probed('u'))
  await settle()
  expect(heard).toEqual([1, 2])
})

test('a registry listener hears the batch that removes a match, with nothing arriving', async () => {
  const root = host()
  const held = probed('i')
  root.append(held)
  const heard: Element[][] = []
  const matches = observeMatches<HTMLElement>(`[${PROBE}]`, () => heard.push(matches.all()))
  cleanups.push(() => matches.release())
  held.remove()
  // A reader of the set is told of the departure in that batch: a feature that
  // keeps per-element subscriptions ends them here (message-fold).
  await settle()
  expect(heard).toHaveLength(1)
  expect(heard[0]).toEqual([])
})

test('a registry listener does not hear a batch that removes only nodes outside the set', async () => {
  const root = host()
  const held = probed('i')
  const bystander = document.createElement('span')
  root.append(held, bystander)
  await settle()
  let heard = 0
  const matches = observeMatches<HTMLElement>(`[${PROBE}]`, () => { heard += 1 })
  cleanups.push(() => matches.release())
  bystander.remove()
  await settle()
  expect(heard).toBe(0)
  expect(matches.all()).toEqual([held])
})

test('a marker registry follows an attribute that arrives on a node already standing', async () => {
  const root = host()
  const row = document.createElement('div')
  root.append(row)
  const markers = observeMarker(`[${PROBE}]`)
  cleanups.push(() => markers.release())
  expect(markers.all()).toEqual([])
  row.setAttribute(PROBE, '')
  await settle()
  expect(markers.all()).toEqual([row])
  row.removeAttribute(PROBE)
  await settle()
  expect(markers.all()).toEqual([])
  row.setAttribute(PROBE, '')
  await settle()
  expect(markers.all()).toEqual([row])
})

test('a marker registry takes up what a batch mounts and drops what leaves with it', async () => {
  const root = host()
  const markers = observeMarker(`[${PROBE}]`)
  cleanups.push(() => markers.release())
  const box = document.createElement('section')
  const inside = probed('i')
  box.append(inside)
  root.append(box)
  await settle()
  expect(markers.all()).toEqual([inside])
  box.remove()
  await settle()
  expect(markers.all()).toEqual([])
})

test('a class marker follows the class list', async () => {
  const root = host()
  const card = document.createElement('div')
  root.append(card)
  const markers = observeMarker('.test-marker')
  cleanups.push(() => markers.release())
  card.classList.add('test-marker')
  await settle()
  expect(markers.all()).toEqual([card])
  card.classList.remove('test-marker')
  await settle()
  expect(markers.all()).toEqual([])
})

test('a released marker registry stops answering', async () => {
  const root = host()
  const markers = observeMarker(`[${PROBE}]`)
  root.append(probed('u'))
  await settle()
  expect(markers.all()).toHaveLength(1)
  markers.release()
  root.append(probed('v'))
  await settle()
  expect(markers.all()).toEqual([])
})

test('one batch answers every subscriber with the same additions', async () => {
  const root = host()
  const seen: unknown[] = []
  cleanups.push(subscribeMutations(root, { childList: true }, (records) => seen.push(batchAdditions(records))))
  cleanups.push(subscribeMutations(root, { childList: true, subtree: true }, (records) => seen.push(batchAdditions(records))))
  const node = document.createElement('section')
  const inside = document.createElement('i')
  node.append(inside)
  root.append(node)
  await settle()
  expect(seen).toHaveLength(2)
  expect(seen[0]).toBe(seen[1])
  expect((seen[0] as { added: Element[] }).added).toEqual([node])
})

test('marker registries share refcounting, isolate pending batches when joining, and track bulk replaceChildren mounts', async () => {
  const root = host()
  const otherAttr = 'data-test-probe-alt'
  const firstCalls: number[] = []
  const secondCalls: number[] = []
  const first = observeMarker<HTMLElement>(`[${PROBE}]`, () => firstCalls.push(first.all().length))
  const shared = observeMarker<HTMLElement>(`[${PROBE}]`, () => secondCalls.push(shared.all().length))
  cleanups.push(() => first.release(), () => shared.release())

  const standing = document.createElement('div')
  root.append(standing)
  await settle()

  standing.setAttribute(PROBE, '')
  standing.setAttribute(otherAttr, '')
  let joinedCalls = 0
  const joined = observeMarker<HTMLElement>(`[${otherAttr}]`, () => { joinedCalls += 1 })
  cleanups.push(() => joined.release())
  expect(joined.all()).toEqual([standing])
  await settle()
  expect(first.all()).toEqual([standing])
  expect(shared.all()).toEqual([standing])
  expect(firstCalls).toEqual([1])
  expect(secondCalls).toEqual([1])
  expect(joinedCalls).toBe(0)

  first.release()
  expect(first.all()).toEqual([])

  const rows: Element[] = []
  const expectedProbe: Element[] = []
  const expectedAlt: Element[] = []
  for (let i = 0; i < 8; i += 1) {
    const row = document.createElement('div')
    if (i % 2 === 0) {
      row.setAttribute(PROBE, '')
      expectedProbe.push(row)
    } else {
      const inner = document.createElement('span')
      inner.setAttribute(otherAttr, '')
      row.append(inner)
      expectedAlt.push(inner)
    }
    rows.push(row)
  }
  root.replaceChildren(...rows)
  await settle()
  expect(shared.all()).toEqual(expectedProbe)
  expect(joined.all()).toEqual(expectedAlt)
  expect(joinedCalls).toBe(1)

  rows[0].setAttribute(otherAttr, '')
  await settle()
  expect(joined.all()).toContain(rows[0])
  expect(joinedCalls).toBe(2)

  expect(() => observeMarker('div > span')).toThrow()
})

test('forEachAddedMatch and hasAddedMatch agree across replaceChildren, partial appends, and :scope selectors', async () => {
  const root = host()
  const collected: Element[][] = []
  const scopedCollected: Element[][] = []
  const foundFlags: boolean[] = []
  cleanups.push(subscribeMutations(root, { childList: true, subtree: true }, records => {
    const summary = batchAdditions(records)
    const hits: Element[] = []
    forEachAddedMatch(summary, `[${PROBE}]`, el => hits.push(el))
    collected.push(hits)
    const scopedHits: Element[] = []
    forEachAddedMatch(summary, `:scope > [${PROBE}]`, el => scopedHits.push(el))
    scopedCollected.push(scopedHits)
    foundFlags.push(hasAddedMatch(summary, `[${PROBE}]`))
  }))

  const batchA: Element[] = []
  const expectedA: Element[] = []
  const expectedScopedA: Element[] = []
  for (let i = 0; i < 6; i += 1) {
    const row = document.createElement('div')
    if (i === 1 || i === 4) {
      row.setAttribute(PROBE, '')
      expectedA.push(row)
    } else if (i === 2) {
      const child = probed('span')
      row.append(child)
      expectedA.push(child)
      expectedScopedA.push(child)
    }
    batchA.push(row)
  }
  root.replaceChildren(...batchA)
  await settle()
  expect(collected[0]).toEqual(expectedA)
  expect(scopedCollected[0]).toEqual(expectedScopedA)
  expect(foundFlags[0]).toBe(true)

  const extra = document.createElement('div')
  const nested = probed('b')
  extra.append(nested)
  const plain = document.createElement('div')
  root.append(extra, plain)
  await settle()
  expect(collected[1]).toEqual([nested])
  expect(scopedCollected[1]).toEqual([nested])
  expect(foundFlags[1]).toBe(true)

  root.replaceChildren(...Array.from({ length: 6 }, () => document.createElement('div')))
  await settle()
  expect(collected[2]).toEqual([])
  expect(foundFlags[2]).toBe(false)
})

test('cross-watcher drains from observeMarker and subscribeMutations do not prune a newly subscribed match registry', async () => {
  const root = host()
  const activeMatches = observeMatches<HTMLElement>('[data-test-existing-match]')
  const activeMarker = observeMarker<HTMLElement>('[data-test-existing-marker]')
  cleanups.push(() => activeMatches.release(), () => activeMarker.release())

  const viaMarker = document.createElement('div')
  viaMarker.setAttribute('data-test-drain-marker', '')
  const viaSub = document.createElement('div')
  viaSub.setAttribute('data-test-drain-sub', '')
  root.append(viaMarker, viaSub)
  await settle()

  viaMarker.remove()
  const joinedMarker = observeMarker<HTMLElement>('[data-test-joined-marker]')
  cleanups.push(() => joinedMarker.release())
  root.append(viaMarker)
  const matchesAfterMarker = observeMatches<HTMLElement>('[data-test-drain-marker]')
  cleanups.push(() => matchesAfterMarker.release())

  viaSub.remove()
  cleanups.push(subscribeMutations(document.body, { attributeFilter: ['data-test-drain-trigger'] }, () => {}))
  root.append(viaSub)
  const matchesAfterSub = observeMatches<HTMLElement>('[data-test-drain-sub]')
  cleanups.push(() => matchesAfterSub.release())

  await settle()
  expect(matchesAfterMarker.all()).toEqual([viaMarker])
  expect(matchesAfterSub.all()).toEqual([viaSub])
})

test('a deferred large batch does not prune a match registry subscribed inside a beforePaint callback', async () => {
  const root = host()
  const activeMatches = observeMatches<HTMLElement>('[data-test-existing-match]')
  cleanups.push(() => activeMatches.release())
  const target = document.createElement('div')
  target.setAttribute('data-test-deferred-keep', '')
  root.append(target)
  await settle()

  let joined: ReturnType<typeof observeMatches<HTMLElement>> | null = null
  cleanups.push(subscribeMutations(document.body, { childList: true, subtree: true, beforePaint: true }, () => {
    if (joined !== null) return
    root.append(target)
    joined = observeMatches<HTMLElement>('[data-test-deferred-keep]')
    cleanups.push(() => joined!.release())
  }))

  target.remove()
  const carrier = document.createElement('section')
  for (let i = 0; i < 150; i += 1) carrier.append(document.createElement('div'))
  root.append(carrier)

  await settle()
  await settle()
  expect(joined).not.toBeNull()
  expect(joined!.all()).toEqual([target])
})
