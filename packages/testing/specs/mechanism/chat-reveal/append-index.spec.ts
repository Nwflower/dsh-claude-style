/**
 * A streaming answer is indexed once and updated from the nodes a batch
 * touches: a tail append reuses the index the same answer already had, a
 * structural rewrite rebuilds it, and the characters fading at once stay
 * bounded however many batches overlap. The reader sees the appended
 * characters at their own offsets, and none at all once the bound is reached.
 *
 * @capability chat-reveal
 * @features chat-reveal
 * @risk A long answer re-reads every text node on every token, or a batch appends off the end of the index so new characters never fade or fade at the wrong offsets.
 */
import { expect, test } from 'vitest'
import {
  appendRevealSnapshot,
  CHAT_REVEAL_ACTIVE_LIMIT,
  createRevealState,
  revealEntryAt,
  revealTextSlice,
} from '@dsh-claude-style/client/pure'
import type { RevealRun, RevealSnapshot } from '@dsh-claude-style/client/pure'
import { pageCleanups } from '../../fixtures/page'
import { changesOf, recordsOf, scannerFor, streamingContainer } from '../../fixtures/reveal'

pageCleanups()

const freshState = () => createRevealState()

test('a tail append keeps the index and fades only the characters it added', () => {
  const state = freshState()
  const { scan } = scannerFor(state)
  const container = streamingContainer('Hello')
  scan(null)
  const before = state.textSnapshots.get(container)!
  expect(before.length).toBe(5)
  const records = recordsOf(() => { container.firstChild!.textContent = 'Hello world' })
  scan(new Set([container]), changesOf(container, records))
  const after = state.textSnapshots.get(container)!
  expect(after.entries).toBe(before.entries)
  expect(after.length).toBe(11)
  const added = state.liveRuns
    .filter((run: RevealRun) => run.container === container && run.start >= 5)
    .map((run: RevealRun) => run.start)
  expect(added).toEqual([6, 7, 8, 9, 10])
})

test('a structural rewrite rebuilds the index and fades from the replaced node', () => {
  const state = freshState()
  const { scan } = scannerFor(state)
  const container = streamingContainer('Hello')
  scan(null)
  const before = state.textSnapshots.get(container)!
  const replacement = document.createTextNode('Hello there')
  const records = recordsOf(() => { container.replaceChildren(replacement) })
  scan(new Set([container]), changesOf(container, records))
  const after = state.textSnapshots.get(container)!
  expect(after).not.toBe(before)
  expect(after.entries[0]!.node).toBe(replacement)
  expect(after.length).toBe(11)
})

test('appendRevealSnapshot refuses anything but a prefix-preserving tail change', () => {
  const node = document.createTextNode('abc')
  const snapshot: RevealSnapshot = { length: 3, entries: [{ node, start: 0, data: 'abc' }] }
  const records = recordsOf(() => { node.data = 'abd' })
  expect(appendRevealSnapshot(snapshot, records)).toBeNull()
  expect(snapshot.entries[0]!.data).toBe('abc')
})

test('the characters fading at once stay bounded in total', () => {
  const state = freshState()
  const { scan } = scannerFor(state)
  const container = streamingContainer('Hello')
  scan(null)
  state.liveRuns.length = 0
  for (let index = 0; index < CHAT_REVEAL_ACTIVE_LIMIT; index += 1) {
    state.liveRuns.push({ container, start: 0, length: 1, bornAt: 0, colorElement: null })
  }
  const records = recordsOf(() => { container.firstChild!.textContent = 'Hello world' })
  scan(new Set([container]), changesOf(container, records))
  expect(state.liveRuns.length).toBe(CHAT_REVEAL_ACTIVE_LIMIT)
  expect(state.textSnapshots.get(container)!.length).toBe(11)
})

test('one index answers an offset and a slice by binary search', () => {
  const first = document.createTextNode('ab')
  const second = document.createTextNode('cd')
  const host = document.createElement('div')
  host.append(first, second)
  const entries = [
    { node: first, start: 0, data: 'ab' },
    { node: second, start: 2, data: 'cd' },
  ]
  expect(revealEntryAt(entries, 0)).toBe(0)
  expect(revealEntryAt(entries, 1)).toBe(0)
  expect(revealEntryAt(entries, 2)).toBe(1)
  expect(revealEntryAt(entries, 4)).toBe(2)
  expect(revealTextSlice(entries, 1, 3)).toBe('bc')
  expect(revealTextSlice(entries, 0, 4)).toBe('abcd')
})

test('tail element and inline code childList appends reuse the index at exact offsets', () => {
  const state = freshState()
  const { scan } = scannerFor(state)
  const container = streamingContainer('')
  const first = document.createElement('p')
  first.textContent = 'Hello'
  container.append(first)
  scan(null)
  const before = state.textSnapshots.get(container)!
  expect(before.length).toBe(5)
  state.liveRuns.length = 0

  const records = recordsOf(() => {
    const code = document.createElement('code')
    code.textContent = 'fn'
    first.append(document.createTextNode(' '), code)
  })
  scan(new Set([container]), changesOf(container, records))
  const afterInline = state.textSnapshots.get(container)!
  expect(afterInline.entries).toBe(before.entries)
  expect(afterInline.length).toBe(8)
  expect(state.liveRuns.map((run: RevealRun) => run.start)).toEqual([6, 7])

  state.liveRuns.length = 0
  const blockRecords = recordsOf(() => {
    const second = document.createElement('p')
    second.textContent = 'Next'
    container.append(second)
  })
  scan(new Set([container]), changesOf(container, blockRecords))
  const afterBlock = state.textSnapshots.get(container)!
  expect(afterBlock.entries).toBe(before.entries)
  expect(afterBlock.length).toBe(12)
  expect(state.liveRuns.map((run: RevealRun) => run.start)).toEqual([8, 9, 10, 11])
})

test('a mixed characterData tail append and tail childList append in one batch reuses the index', () => {
  const state = freshState()
  const { scan } = scannerFor(state)
  const container = streamingContainer('')
  const first = document.createElement('p')
  first.textContent = 'Hi'
  container.append(first)
  scan(null)
  const before = state.textSnapshots.get(container)!
  state.liveRuns.length = 0

  const records = recordsOf(() => {
    (first.firstChild as Text).data = 'Hi!'
    const second = document.createElement('p')
    second.textContent = 'Go'
    container.append(second)
  })
  scan(new Set([container]), changesOf(container, records))
  const after = state.textSnapshots.get(container)!
  expect(after.entries).toBe(before.entries)
  expect(after.length).toBe(5)
  expect(state.liveRuns.map((run: RevealRun) => run.start)).toEqual([2, 3, 4])
})

test('non-tail insertions and removals return null without corrupting previous entries', () => {
  const container = streamingContainer('')
  const first = document.createElement('p')
  first.textContent = 'ab'
  const second = document.createElement('p')
  second.textContent = 'cd'
  container.append(first, second)
  const snapshot: RevealSnapshot = {
    length: 4,
    entries: [
      { node: first.firstChild as Text, start: 0, data: 'ab' },
      { node: second.firstChild as Text, start: 2, data: 'cd' },
    ],
  }

  const insertRecords = recordsOf(() => {
    const inserted = document.createElement('p')
    inserted.textContent = 'xy'
    container.insertBefore(inserted, second)
  })
  expect(appendRevealSnapshot(snapshot, insertRecords, container)).toBeNull()
  expect(snapshot.entries.length).toBe(2)
  expect(snapshot.entries[1]!.data).toBe('cd')

  const removeRecords = recordsOf(() => {
    const tail = document.createElement('p')
    tail.textContent = 'ef'
    container.append(tail)
    first.remove()
  })
  expect(appendRevealSnapshot(snapshot, removeRecords, container)).toBeNull()
  expect(snapshot.entries.length).toBe(2)
  expect(snapshot.entries[1]!.data).toBe('cd')
})
