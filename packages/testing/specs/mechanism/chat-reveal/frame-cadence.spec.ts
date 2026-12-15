/**
 * @capability chat-reveal
 * @features chat-reveal
 * @risk Synchronous token arrivals hide slow animation frames and starve input while an answer streams.
 */
import { expect, test } from 'vitest'
import { createRevealRenderer, createRevealScanner } from '@dsh-claude-style/client/mechanisms'
import { CHAT_REVEAL_SLOW_FRAME_MS, CHAT_REVEAL_SLOW_FRAME_RUN, createRevealState } from '@dsh-claude-style/client/pure'
import { streamingContainer } from '../../fixtures/reveal'

test('synchronous appends keep the next frame and do not disguise consecutive slow frames', () => {
  const state = createRevealState()
  const { paint, clearHighlights } = createRevealRenderer(state, CSS.highlights, Highlight)
  const scan = createRevealScanner(state, { paint })
  const stream = streamingContainer('a')
  try {
    scan(null)
    let now = performance.now()
    const slow = CHAT_REVEAL_SLOW_FRAME_MS + 1
    for (let i = 0; i <= CHAT_REVEAL_SLOW_FRAME_RUN; i += 1) {
      const pending = state.cancelPaintFrame
      expect(pending).not.toBeNull()
      stream.append('b')
      scan(new Set([stream]))
      expect(state.cancelPaintFrame).toBe(pending)
      expect(state.yieldUntil).toBe(0)
      // Drive the real renderer on explicit frame timestamps without blocking the browser.
      pending!()
      now += slow
      paint(now, true)
    }
    expect(state.yieldUntil).toBeGreaterThan(0)
    expect(state.liveRuns).toHaveLength(0)
    expect(state.cancelPaintFrame).toBeNull()
    stream.append('c')
    scan(new Set([stream]))
    expect(state.textSnapshots.get(stream)?.length).toBe(stream.textContent.length)
    expect(state.liveRuns).toHaveLength(0)
  } finally {
    state.cancelPaintFrame?.()
    clearHighlights()
    stream.remove()
  }
})
