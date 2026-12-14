/**
 * Dense streamed growth drops the whole-column glide until delivery slows.
 * @capability chat-follow
 * @features chat-follow
 * @risk High-TPS reasoning streams restart a full-column animation every frame; keeping that work or failing to recover after slower output regresses the animation or its performance.
 */
import { expect, test } from 'vitest'
import { initialStreamArrival, nextStreamArrival } from '@dsh-claude-style/client/pure'

const denseAt = (gapMs: number) => nextStreamArrival(nextStreamArrival(initialStreamArrival, gapMs), gapMs)

test('slow arrivals leave the stream calm', () => {
  expect(nextStreamArrival(initialStreamArrival, 41)).toEqual({ every: 41, fastGrowths: 0, slowGrowths: 0, dense: false })
  expect(nextStreamArrival(initialStreamArrival, 60)).toEqual({ every: 60, fastGrowths: 0, slowGrowths: 0, dense: false })
})

test('one tight gap remains a burst until a second dense gap confirms the stream', () => {
  const first = nextStreamArrival(initialStreamArrival, 25)
  expect(first).toEqual({ every: 25, fastGrowths: 1, slowGrowths: 0, dense: false })
  expect(nextStreamArrival(first, 16)).toEqual({ every: 16, fastGrowths: 0, slowGrowths: 0, dense: true })
  expect(denseAt(40).dense).toBe(true)
})

test('one slow frame does not restart dense animations', () => {
  const dense = denseAt(25)
  expect(nextStreamArrival(dense, 40)).toEqual({ every: 31, fastGrowths: 0, slowGrowths: 0, dense: true })
})

test('one long stalled frame stays dense until a fast frame returns', () => {
  const dense = denseAt(25)
  const stalled = nextStreamArrival(dense, 80)
  expect(stalled).toEqual({ every: 47, fastGrowths: 0, slowGrowths: 1, dense: true })
  expect(nextStreamArrival(stalled, 16)).toEqual({ every: 16, fastGrowths: 0, slowGrowths: 0, dense: true })
})

test('sustained slower output recovers the glide', () => {
  const dense = denseAt(12)
  const slower = nextStreamArrival(dense, 60)
  expect(slower).toEqual({ every: 31.2, fastGrowths: 0, slowGrowths: 1, dense: true })
  const recovered = nextStreamArrival(slower, 60)
  expect(recovered).toEqual({ every: 42.72, fastGrowths: 0, slowGrowths: 0, dense: false })
})

test('a pause clears dense delivery and a later tight pair stays animated', () => {
  const dense = denseAt(12)
  const resumed = nextStreamArrival(dense, 100)
  expect(resumed).toEqual({ every: 47.2, fastGrowths: 0, slowGrowths: 0, dense: false })
  const burst = nextStreamArrival(resumed, 16)
  expect(burst.fastGrowths).toBe(1)
  expect(burst.dense).toBe(false)
})
