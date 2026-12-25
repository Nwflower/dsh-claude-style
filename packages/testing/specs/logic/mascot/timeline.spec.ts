/**
 * Mascot frame timelines compact adjacent identical frames into single holds
 * and resolve any elapsed timestamp cleanly across loops and one-shot clips.
 *
 * @capability mascot
 * @features mascot
 * @risk Repeated static cells redraw at 12.5 Hz, loop boundaries lose phase, or one-shot clips never finish.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { buildFrameTimeline, frameStepAt } from '@dsh-claude-style/client/pure'
import type { CanvasSheetSpec } from '@dsh-claude-style/client/pure'

const CRAB_IDLE: CanvasSheetSpec = {
  frames: 24,
  box: [24, 20, 24, 16],
  still: 0,
  order: [0, 20, 0],
  durs: [1600, 160, 160],
}

test('adjacent identical frames collapse into a single hold with preserved cycle duration', () => {
  const sheet: CanvasSheetSpec = {
    frames: 6,
    box: [0, 0, 24, 16],
    still: 0,
    order: [0, 0, 0, 2, 2, 0],
    durs: [80, 80, 80, 80, 80, 80],
  }
  const timeline = buildFrameTimeline(sheet, 80, 'loop')
  expect(timeline).toEqual({
    steps: [
      { frame: 0, ms: 240 },
      { frame: 2, ms: 160 },
      { frame: 0, ms: 80 },
    ],
    duration: 480,
    loop: true,
  })
})

test('uniform sheets without custom durations expand into equal-length steps', () => {
  const sheet: CanvasSheetSpec = { frames: 4, box: [0, 0, 10, 10], still: 1 }
  const timeline = buildFrameTimeline(sheet, 50, 'once')
  expect(timeline.duration).toBe(200)
  expect(timeline.loop).toBe(false)
  expect(timeline.steps).toEqual([
    { frame: 0, ms: 50 },
    { frame: 1, ms: 50 },
    { frame: 2, ms: 50 },
    { frame: 3, ms: 50 },
  ])
})

test('advance sheets run as non-looping cycles even when asked to loop', () => {
  const sheet: CanvasSheetSpec = { frames: 2, box: [0, 0, 10, 10], still: 0, advance: true }
  const timeline = buildFrameTimeline(sheet, 100, 'loop')
  expect(timeline.loop).toBe(false)
  expect(frameStepAt(timeline, 200)).toEqual({ index: 1, frame: 1, remainingMs: 0, ended: true })
})

test('crab idle resolves exact open, blink, and wrap boundaries across cycles', () => {
  const timeline = buildFrameTimeline(CRAB_IDLE, 80, 'loop')
  expect(timeline.duration).toBe(1920)
  expect(frameStepAt(timeline, 0)).toEqual({ index: 0, frame: 0, remainingMs: 1600, ended: false })
  expect(frameStepAt(timeline, 1599)).toEqual({ index: 0, frame: 0, remainingMs: 1, ended: false })
  expect(frameStepAt(timeline, 1600)).toEqual({ index: 1, frame: 20, remainingMs: 160, ended: false })
  expect(frameStepAt(timeline, 1759)).toEqual({ index: 1, frame: 20, remainingMs: 1, ended: false })
  expect(frameStepAt(timeline, 1760)).toEqual({ index: 2, frame: 0, remainingMs: 160, ended: false })
  expect(frameStepAt(timeline, 1920)).toEqual({ index: 0, frame: 0, remainingMs: 1600, ended: false })
  expect(frameStepAt(timeline, 3520)).toEqual({ index: 1, frame: 20, remainingMs: 160, ended: false })
})

test('empty, zero, or non-finite durations fall back safely without infinite loops or NaN cursors', () => {
  const zero = buildFrameTimeline({ frames: 3, box: [0, 0, 8, 8], still: 2, durs: [0, -10, Infinity, Number.NaN] }, 80, 'once')
  expect(zero.steps).toEqual([{ frame: 2, ms: 0 }])
  expect(frameStepAt(zero, 0)).toEqual({ index: 0, frame: 2, remainingMs: Infinity, ended: true })

  const loop = buildFrameTimeline(CRAB_IDLE, 80, 'loop')
  expect(frameStepAt(loop, Infinity)).toEqual({ index: 0, frame: 0, remainingMs: 1600, ended: false })
  expect(frameStepAt(loop, Number.NaN)).toEqual({ index: 0, frame: 0, remainingMs: 1600, ended: false })

  const once = buildFrameTimeline({ frames: 2, box: [0, 0, 8, 8], still: 0 }, 100, 'once')
  expect(frameStepAt(once, Infinity)).toEqual({ index: 1, frame: 1, remainingMs: 0, ended: true })
})

test('floating-point frame durations keep timeline duration equal to collapsed step sum', () => {
  const sheet: CanvasSheetSpec = {
    frames: 5,
    box: [0, 0, 10, 10],
    still: 0,
    order: [0, 0, 1, 1, 2],
    durs: [1000 / 12, 1000 / 12, 1000 / 12, 1000 / 12, 1000 / 12],
  }
  const timeline = buildFrameTimeline(sheet, 1000 / 12, 'loop')
  const sum = timeline.steps.reduce((acc, step) => acc + step.ms, 0)
  expect(timeline.duration).toBe(sum)
})

test('every looping timestamp resolves to a declared step with positive remaining time', () => {
  const stepArb = fc.record({
    frame: fc.integer({ min: 0, max: 31 }),
    ms: fc.integer({ min: 10, max: 500 }),
  })
  fc.assert(fc.property(
    fc.array(stepArb, { minLength: 1, maxLength: 12 }),
    fc.integer({ min: 0, max: 50000 }),
    (raw, elapsed) => {
      const sheet: CanvasSheetSpec = {
        frames: 32,
        box: [0, 0, 16, 16],
        still: 0,
        order: raw.map(item => item.frame),
        durs: raw.map(item => item.ms),
      }
      const timeline = buildFrameTimeline(sheet, 80, 'loop')
      const pos = frameStepAt(timeline, elapsed)
      expect(pos.ended).toBe(false)
      expect(pos.remainingMs).toBeGreaterThan(0)
      expect(pos.remainingMs).toBeLessThanOrEqual(timeline.steps[pos.index].ms)
      expect(pos.frame).toBe(timeline.steps[pos.index].frame)
    },
  ))
})
