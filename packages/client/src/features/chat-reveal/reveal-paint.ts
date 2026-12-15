import { requestFrame } from '@dsh-claude-style/engine/frame'
import { revealEntryAt } from './reveal-text'
import {
  CHAT_REVEAL_FRAME_GAP_MS,
  CHAT_REVEAL_HIDDEN_GAP_MS,
  CHAT_REVEAL_MS,
  CHAT_REVEAL_NOMINAL_FRAME_MS,
  CHAT_REVEAL_SLOW_FRAME_MS,
  CHAT_REVEAL_SLOW_FRAME_RUN,
  CHAT_REVEAL_STEPS,
  CHAT_REVEAL_YIELD_MS,
} from './reveal-params'
import type { RevealState } from './reveal-params'

/** What the paint loop needs from the rest of the engine: the step table and the colour publisher. */
interface RevealPaintHooks {
  clearHighlights: () => void
  showStep: (step: number, ranges: StaticRange[]) => void
  publishRunColors: (elements: Iterable<HTMLElement>) => void
}

/**
 * The frame loop, with the engine's timestamps in `state`.
 *
 * @param state - the engine's state; this module owns the frame timestamps in it.
 * @param hooks - the step table and the colour publisher.
 * @returns paint.
 */
export function createRevealPainter(state: RevealState, hooks: RevealPaintHooks) {
  const { clearHighlights, publishRunColors, showStep } = hooks

  /**
   * The main thread is full: the segments in hand are settled, and new
   * characters arrive at full strength for a while.
   *
   * The fade would not paint smoothly anyway — every step would sit for tens
   * of milliseconds — and its per-frame work is stacked on top of whatever is
   * already slow. Giving way is better: the text still arrives, it just skips
   * the fade.
   */
  const revealYield = () => {
    state.yieldUntil = performance.now() + CHAT_REVEAL_YIELD_MS
    state.slowFrames = 0
    state.lastFrameAt = 0
    state.lastPaintAt = 0
    state.liveRuns.length = 0
    clearHighlights()
  }

  const scheduleFrame = () => {
    state.cancelPaintFrame = requestFrame({
      write(now) {
        paint(now, true)
      },
    })
  }

  /**
   * Repaint every live segment at its age's step, then queue the next frame.
   * @param now - this frame's timestamp.
   * @param fromFrame - called by a paint frame rather than by the synchronous
   *     repaint a scan does: only these gaps say whether the main thread is busy.
   */
  const paint = (now: number, fromFrame: boolean) => {
    if (fromFrame) state.cancelPaintFrame = null
    if (state.liveRuns.length === 0) {
      clearHighlights()
      return
    }
    // No frame was drawn in a long gap — a hidden page stops rAF, and a busy
    // main thread skips frames while performance.now() keeps running. The
    // undrawn stretch is subtracted from every segment's age so they continue
    // their own fade after the page comes back, rather than all expiring in
    // one frame.
    const previousPaintAt = state.lastPaintAt
    state.lastPaintAt = now
    const gap = previousPaintAt === 0 ? 0 : now - previousPaintAt
    // Only browser frames measure responsiveness. A synchronous scan just
    // before every frame would otherwise hide a continuous run of slow frames.
    if (fromFrame) {
      const interval = state.lastFrameAt === 0 ? 0 : now - state.lastFrameAt
      state.lastFrameAt = now
      state.slowFrames = interval > CHAT_REVEAL_SLOW_FRAME_MS && interval < CHAT_REVEAL_HIDDEN_GAP_MS ? state.slowFrames + 1 : 0
    } else if (state.cancelPaintFrame === null) {
      state.lastFrameAt = 0
      state.slowFrames = 0
    }
    if (state.slowFrames >= CHAT_REVEAL_SLOW_FRAME_RUN) {
      revealYield()
      return
    }
    if (gap > CHAT_REVEAL_FRAME_GAP_MS) {
      const unspent = gap - CHAT_REVEAL_NOMINAL_FRAME_MS
      for (const run of state.liveRuns) {
        // Segments born in the blank count as born now, or they would wait
        // that same blank out before starting to fade. One the arrival clock
        // queued ahead of now keeps its place: pulling it back to now would
        // flatten the order the clock set and let a later character outrun an
        // earlier one, so it only rises to now at the soonest.
        const startedAt = run.bornAt
        run.bornAt = startedAt <= previousPaintAt ? startedAt + unspent : Math.max(startedAt, now)
      }
    }
    /** The segment each step has already drawn this frame; a following segment that touches it is merged in. */
    const drawn: ({ startNode: Text, start: number, endNode: Text, end: number } | null)[] = new Array(CHAT_REVEAL_STEPS).fill(null)
    const buckets: { startNode: Text, start: number, endNode: Text, end: number }[][] = []
    for (let step = 0; step < CHAT_REVEAL_STEPS; step += 1) buckets.push([])
    /** Live segments are compacted in place: splice would move every later element, and a batch of thousands is quadratic. */
    let kept = 0
    // Frame-local: newly drawn runs and remapped ranges share one colour pass.
    const colors = new Set<HTMLElement>()
    let lastContainer: Element | null = null
    let lastEntryIndex = 0
    for (let index = 0; index < state.liveRuns.length; index += 1) {
      const run = state.liveRuns[index]
      if (run === undefined) continue
      const age = now - run.bornAt
      // Done: it is as solid as the text around it and needs no highlight.
      if (age >= CHAT_REVEAL_MS) continue
      state.liveRuns[kept] = run
      kept += 1
      const snapshot = state.textSnapshots.get(run.container)
      if (snapshot === undefined) continue

      const entries = snapshot.entries
      const end = run.start + run.length
      let firstIndex: number
      if (run.container === lastContainer && lastEntryIndex < entries.length) {
        const cursor = entries[lastEntryIndex]
        if (cursor !== undefined && run.start >= cursor.start) {
          let at = lastEntryIndex
          while (at + 1 < entries.length && entries[at + 1].start <= run.start) at += 1
          firstIndex = at
        } else {
          firstIndex = revealEntryAt(entries, run.start)
        }
      } else {
        firstIndex = revealEntryAt(entries, run.start)
      }
      lastContainer = run.container
      lastEntryIndex = firstIndex
      const firstEntry = entries[firstIndex]
      if (firstEntry === undefined) continue
      if (firstEntry.start >= end) continue
      const start = Math.max(0, run.start - firstEntry.start)
      let lastNode = firstEntry.node
      let lastEnd = Math.min(firstEntry.node.data.length, end - firstEntry.start)
      for (let next = firstIndex + 1; next < entries.length; next += 1) {
        const entry = entries[next]
        if (entry === undefined) break
        if (entry.start >= end) break
        lastNode = entry.node
        lastEnd = Math.min(entry.node.data.length, end - entry.start)
      }
      const element = firstEntry.node.parentElement
      if (element !== run.colorElement) {
        if (element !== null) colors.add(element)
        run.colorElement = element
      }

      const step = age <= 0 ? 0 : Math.floor((age / CHAT_REVEAL_MS) * CHAT_REVEAL_STEPS)
      const bucket = buckets[step]
      if (bucket === undefined) continue
      const previous = drawn[step] ?? null
      if (previous !== null && lastNode === firstEntry.node && previous.endNode === firstEntry.node && previous.end === start) {
        previous.end = lastEnd
        continue
      }
      const segment = { startNode: firstEntry.node, start, endNode: lastNode, end: lastEnd }
      drawn[step] = segment
      bucket.push(segment)
    }
    state.liveRuns.length = kept
    if (colors.size > 0) publishRunColors(colors)
    for (let step = 0; step < CHAT_REVEAL_STEPS; step += 1) {
      const list = buckets[step] ?? []
      const ranges = list.map(segment => new StaticRange({
        startContainer: segment.startNode,
        startOffset: segment.start,
        endContainer: segment.endNode,
        endOffset: segment.end,
      }))
      showStep(step, ranges)
    }
    if (state.liveRuns.length === 0) clearHighlights()
    else if (state.cancelPaintFrame === null) scheduleFrame()
  }

  return paint
}
