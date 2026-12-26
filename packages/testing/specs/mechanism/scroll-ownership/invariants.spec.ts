/**
 * Scroll-ownership regression invariants: horizontal wheel isolation and same-source write arbitration (D40, D116).
 *
 * @capability scroll-ownership
 * @features engine
 * @risk Horizontal trackpad scrolling across wide code blocks releases a reader hold, or a direct write fails to cancel a running spring of the same source.
 */
import { expect, test } from 'vitest'
import { adoptSkin } from '@dsh-claude-style/engine/skin'
import { isScrollEasing } from '@dsh-claude-style/engine/scroll-ease'
import { easeScrollFor, holdReader, readerHolds, readerScrollPosition, readerScrollRevision, writeScroll } from '@dsh-claude-style/engine/scroll-owner'
import { PROCESS_BODY_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { READER_HOLD_ATTR, TEST_SKIN } from '../../fixtures/vocabulary'
import { frames } from '../../fixtures/frames'
import { scrollOwnerSuite } from '../../fixtures/scroll-owner'

adoptSkin(TEST_SKIN)
const { scrollBox, join } = scrollOwnerSuite()

test('pure horizontal wheel movement near the bottom keeps an active reader hold intact', () => {
  const box = scrollBox()
  join()
  const floor = box.scrollHeight - box.clientHeight
  box.scrollTop = floor - 10
  holdReader(box)
  expect(readerHolds(box)).toBe(true)
  box.dispatchEvent(new WheelEvent('wheel', { deltaX: 120, deltaY: 0, bubbles: true }))
  box.dispatchEvent(new Event('scroll'))
  expect(readerHolds(box)).toBe(true)
})

test('writeScroll cancels an active spring owned by the same source', () => {
  const box = scrollBox()
  join()
  easeScrollFor(box, 'jump', () => 900, () => true)
  expect(isScrollEasing(box)).toBe(true)
  expect(writeScroll(box, 300, 'jump')).toBe(true)
  expect(isScrollEasing(box)).toBe(false)
  expect(box.scrollTop).toBe(300)
})

test('a reader hold stops process catch-up on its next frame without interrupting a jump elsewhere', async () => {
  join()
  const body = scrollBox(PROCESS_BODY_SELECTOR)
  const box = scrollBox()
  expect(easeScrollFor(body, 'process', () => 900, () => true)).toBe(true)
  holdReader(body)
  holdReader(box)
  expect(easeScrollFor(box, 'jump', () => 900, () => true)).toBe(true)
  await frames(1)
  expect(isScrollEasing(body)).toBe(false)
  expect(body.scrollTop).toBe(0)
  expect(box.scrollTop).toBeGreaterThan(0)
})

test('taking another hold discards the detached container’s position, revision and mark', () => {
  join()
  const old = scrollBox()
  holdReader(old)
  expect(readerScrollRevision(old)).toBeGreaterThan(0)
  old.remove()
  const current = scrollBox()
  holdReader(current)
  expect(readerScrollPosition(old)).toBeNull()
  expect(readerScrollRevision(old)).toBe(0)
  expect(old.hasAttribute(READER_HOLD_ATTR)).toBe(false)
  expect(current.hasAttribute(READER_HOLD_ATTR)).toBe(true)
})
