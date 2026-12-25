/**
 * The mascot canvas surface crops frames in exact source pixels, suppresses
 * redundant redraws across repeated frames, pauses cleanly, releases backing
 * memory on clear, and repaints ink layers when theme attributes change.
 *
 * @capability mascot
 * @features mascot
 * @risk Mascot frames drift across fractional scales, mutate the DOM during playback, leak timers after clear, or keep stale ink colours after a theme toggle.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import { DARK_THEME_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { createMascotCanvas, watchMascotInk } from '@dsh-claude-style/client/mechanisms'
import type { CanvasSheetSpec } from '@dsh-claude-style/client/pure'

interface DrawCall {
  readonly source: unknown
  readonly sx: number
  readonly sy: number
  readonly sw: number
  readonly sh: number
}

function fakeImage(width: number, height: number) {
  const image = document.createElement('img')
  Object.defineProperty(image, 'naturalWidth', { value: width })
  Object.defineProperty(image, 'naturalHeight', { value: height })
  return image
}

function createFakeContext() {
  const draws: DrawCall[] = []
  const fills: { style: string, w: number, h: number, op: string }[] = []
  const ctx = {
    imageSmoothingEnabled: true,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    clearRect: vi.fn(),
    drawImage: vi.fn((source: unknown, sx: number, sy: number, sw?: number, sh?: number) => {
      draws.push({ source, sx, sy, sw: sw ?? 0, sh: sh ?? 0 })
    }),
    fillRect: vi.fn((_x: number, _y: number, w: number, h: number) => {
      fills.push({ style: ctx.fillStyle, w, h, op: ctx.globalCompositeOperation })
    }),
  }
  return { ctx, draws, fills }
}

function installCanvasSpy() {
  const contexts: ReturnType<typeof createFakeContext>[] = []
  // cost: D92 — substitute a recording 2D context so drawImage crop coordinates and ink fills are observed directly.
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
    const entry = createFakeContext()
    contexts.push(entry)
    return entry.ctx as unknown as CanvasRenderingContext2D
  })
  return { contexts, restore: () => spy.mockRestore() }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  document.body.removeAttribute(DARK_THEME_ATTRIBUTE)
})

describe('createMascotCanvas', () => {
  test('crops exact source cells with gutter and sourceScale and skips redundant wrap redraws', () => {
    vi.useFakeTimers()
    const spy = installCanvasSpy()
    const canvas = document.createElement('canvas')
    document.body.append(canvas)

    const body = fakeImage(208, 54)
    const sheet: CanvasSheetSpec = {
      frames: 24,
      box: [24, 20, 24, 16],
      still: 0,
      order: [0, 20, 0],
      durs: [1600, 160, 160],
    }
    const surface = createMascotCanvas(canvas, { frameMs: 80, gutter: 1, sourceScale: 1, pixelated: true })
    const animation = surface.paint(sheet, { body }, 'loop', { still: false, paused: false })

    expect(canvas.width).toBe(24)
    expect(canvas.height).toBe(16)
    const main = spy.contexts[0]
    expect(main.ctx.imageSmoothingEnabled).toBe(false)
    expect(main.draws).toEqual([{ source: body, sx: 1, sy: 1, sw: 24, sh: 16 }])

    // Advancing within the 1600ms idle hold causes zero extra draws.
    vi.advanceTimersByTime(1500)
    expect(main.draws).toHaveLength(1)

    // Blink frame 20 (col 4, row 2) draws at exact cell origin (4*26+1=105, 2*18+1=37).
    vi.advanceTimersByTime(100)
    expect(main.draws).toHaveLength(2)
    expect(main.draws[1]).toEqual({ source: body, sx: 105, sy: 37, sw: 24, sh: 16 })

    // Returning to frame 0 draws once; wrapping from step 2 (frame 0) to step 0 (frame 0) skips redraw.
    vi.advanceTimersByTime(160)
    expect(main.draws).toHaveLength(3)
    expect(main.draws[2]).toEqual({ source: body, sx: 1, sy: 1, sw: 24, sh: 16 })
    vi.advanceTimersByTime(200)
    expect(main.draws).toHaveLength(3)

    animation?.cancel()
    surface.clear()
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
  })

  test('scales crop coordinates by sourceScale for 5x vector sheets without smoothing disabled', () => {
    vi.useFakeTimers()
    const spy = installCanvasSpy()
    const canvas = document.createElement('canvas')
    const body = fakeImage(1520, 780)
    const sheet: CanvasSheetSpec = { frames: 48, box: [12, 26, 36, 24], still: 9 }
    const surface = createMascotCanvas(canvas, { frameMs: 50, gutter: 1, sourceScale: 5, pixelated: false })

    const animation = surface.paint(sheet, { body }, 'loop', { still: true, paused: false })
    expect(animation).toBeNull()
    expect(canvas.width).toBe(180)
    expect(canvas.height).toBe(120)
    const main = spy.contexts[0]
    expect(main.ctx.imageSmoothingEnabled).toBe(true)
    // Frame 9 => col 1, row 1; cell = 38x26; offset = (39*5=195, 27*5=135)
    expect(main.draws).toEqual([{ source: body, sx: 195, sy: 135, sw: 180, sh: 120 }])
    expect(vi.getTimerCount()).toBe(0)
    surface.clear()
  })

  test('composites tinted ink layer and repaints when theme marks change on body', async () => {
    vi.useFakeTimers()
    const spy = installCanvasSpy()
    const canvas = document.createElement('canvas')
    canvas.style.color = 'rgb(145, 136, 138)'
    document.body.append(canvas)

    const body = fakeImage(208, 54)
    const ink = fakeImage(208, 54)
    const sheet: CanvasSheetSpec = { frames: 1, box: [24, 20, 24, 16], still: 0 }
    const surface = createMascotCanvas(canvas, { frameMs: 80, gutter: 1, sourceScale: 1, pixelated: true })
    const stopInk = watchMascotInk(() => surface.refreshInk())

    surface.pin(sheet, { body, ink }, 0)
    const scratch = spy.contexts[1]
    expect(scratch.fills).toHaveLength(1)
    expect(scratch.fills[0]).toEqual({ style: 'rgb(145, 136, 138)', w: 24, h: 16, op: 'source-in' })

    // Unrelated body.style mutation (color unchanged) does not trigger a redundant ink redraw.
    document.body.style.setProperty('--unrelated-prop', '1')
    await Promise.resolve()
    expect(scratch.fills).toHaveLength(1)

    // Flipping dark theme updates the ink tint on the canvas immediately.
    canvas.style.color = 'rgb(200, 196, 192)'
    document.body.setAttribute(DARK_THEME_ATTRIBUTE, '')
    await Promise.resolve()
    expect(scratch.fills).toHaveLength(2)
    expect(scratch.fills[1].style).toBe('rgb(200, 196, 192)')

    stopInk()
    surface.clear()
  })

  test('defers immediate once completion via microtask, suppresses completion while paused, clamps currentTime, and supports clear -> paint reuse', async () => {
    vi.useFakeTimers()
    const spy = installCanvasSpy()
    const canvas = document.createElement('canvas')
    document.body.append(canvas)

    const body = fakeImage(104, 18)
    const zeroSheet: CanvasSheetSpec = { frames: 2, box: [0, 0, 24, 16], still: 1, durs: [0, 0] }
    const surface = createMascotCanvas(canvas, { frameMs: 80, gutter: 1, sourceScale: 1, pixelated: true })

    // Synchronous completion on a zero-duration once clip defers onFinished until after paint() returns.
    let handle: ReturnType<typeof surface.paint> = null
    let sawHandle = false
    const onDone = vi.fn(() => { sawHandle = handle !== null })
    handle = surface.paint(zeroSheet, { body }, 'once', { still: false, paused: false, onFinished: onDone })
    expect(onDone).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(sawHandle).toBe(true)

    // Starting paused at >= duration must not fire onFinished until play() is called; currentTime clamps to duration.
    const timedSheet: CanvasSheetSpec = { frames: 2, box: [0, 0, 24, 16], still: 0 }
    const pausedDone = vi.fn()
    const pausedAnim = surface.paint(timedSheet, { body }, 'once', { still: false, paused: true, startTimeMs: 500, onFinished: pausedDone })
    await Promise.resolve()
    expect(pausedDone).not.toHaveBeenCalled()
    expect(pausedAnim?.currentTime).toBe(160)
    pausedAnim?.play()
    expect(pausedDone).toHaveBeenCalledTimes(1)

    // clear() zeros the canvas and allows clean reuse by a subsequent paint().
    surface.clear()
    expect(canvas.width).toBe(0)
    const reused = surface.paint(timedSheet, { body }, 'loop', { still: false, paused: false })
    expect(canvas.width).toBe(24)
    expect(canvas.height).toBe(16)
    expect(spy.contexts[0].draws.length).toBeGreaterThan(2)
    reused?.cancel()
    surface.clear()
    expect(vi.getTimerCount()).toBe(0)
  })

  test('pause, play, currentTime seek, once completion, and zero DOM mutations hold throughout playback', async () => {
    vi.useFakeTimers()
    const spy = installCanvasSpy()
    const canvas = document.createElement('canvas')
    document.body.append(canvas)
    let mutations = 0
    const observer = new MutationObserver(records => { mutations += records.length })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true })

    const body = fakeImage(104, 18)
    const sheet: CanvasSheetSpec = { frames: 3, box: [0, 0, 24, 16], still: 0 }
    const surface = createMascotCanvas(canvas, { frameMs: 100, gutter: 1, sourceScale: 1, pixelated: true })
    const finished = vi.fn()
    const animation = surface.paint(sheet, { body }, 'once', { still: false, paused: false, onFinished: finished })
    // Drain initial canvas backing-dimension setup so we assert zero DOM mutations during playback ticks.
    observer.takeRecords()
    mutations = 0

    expect(animation).not.toBeNull()
    vi.advanceTimersByTime(100)
    expect(Math.round(animation!.currentTime ?? 0)).toBe(100)

    // Pausing stops timers and freezes currentTime until play() resumes.
    animation!.pause()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(500)
    expect(Math.round(animation!.currentTime ?? 0)).toBe(100)
    expect(finished).not.toHaveBeenCalled()

    animation!.play()
    vi.advanceTimersByTime(200)
    expect(finished).toHaveBeenCalledTimes(1)

    // Seeking backward on a paused/finished handle redraws the target frame.
    const drawsBeforeSeek = spy.contexts[0].draws.length
    animation!.currentTime = 0
    expect(spy.contexts[0].draws.length).toBeGreaterThan(drawsBeforeSeek)

    await Promise.resolve()
    expect(mutations).toBe(0)
    observer.disconnect()
    surface.clear()
    expect(vi.getTimerCount()).toBe(0)
  })
})
