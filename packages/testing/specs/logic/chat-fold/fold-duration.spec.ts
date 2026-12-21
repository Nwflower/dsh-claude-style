/**
 * A fold's duration follows the visible travel with a square-root curve: short
 * rolls move faster, while long ones keep the movement token's duration.
 *
 * @capability chat-fold
 * @features chat-fold
 * @risk A short disclosure still waits for the full movement duration, or a long one is rushed or exceeds the declared ceiling.
 */
import { expect, test } from 'vitest'
import { foldRollMs } from '@dsh-claude-style/client/pure'

test('short visible travel uses the reveal floor and long travel keeps the movement duration', () => {
  expect([0, 30, 80, 144].map(foldRollMs)).toEqual([120, 120, 120, 120])
  expect(foldRollMs(225)).toBe(150)
  expect(foldRollMs(300)).toBe(173)
  expect([400, 800, 4000].map(foldRollMs)).toEqual([200, 200, 200])
})

test('the duration never falls as visible travel grows', () => {
  let previous = foldRollMs(0)
  for (let travel = 1; travel <= 600; travel += 1) {
    const duration = foldRollMs(travel)
    expect(duration).toBeGreaterThanOrEqual(previous)
    previous = duration
  }
})
