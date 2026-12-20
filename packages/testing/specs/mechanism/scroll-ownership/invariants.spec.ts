/**
 * Scroll-ownership regression invariants: horizontal wheel isolation and same-rank write arbitration (D40, D116).
 *
 * @capability scroll-ownership
 * @features engine
 * @risk Horizontal trackpad scrolling across wide code blocks releases a reader hold, or a direct write fails to cancel a running spring of the same rank.
 */
import { expect, test } from 'vitest'
import { adoptSkin } from '@dsh-claude-style/engine/skin'
import { isScrollEasing } from '@dsh-claude-style/engine/scroll-ease'
import { easeScrollFor, holdReader, readerHolds, writeScroll } from '@dsh-claude-style/engine/scroll-owner'
import { TEST_SKIN } from '../../fixtures/vocabulary'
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

test('writeScroll cancels an active spring owned by the same source rank', () => {
  const box = scrollBox()
  join()
  easeScrollFor(box, 'jump', () => 900, () => true)
  expect(isScrollEasing(box)).toBe(true)
  expect(writeScroll(box, 300, 'jump')).toBe(true)
  expect(isScrollEasing(box)).toBe(false)
  expect(box.scrollTop).toBe(300)
})
