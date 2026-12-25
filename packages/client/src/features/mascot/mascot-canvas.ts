import { DARK_THEME_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { subscribeMutations } from '@dsh-claude-style/engine/bus'
import { BRAND_ATTR, CUSTOM_EDGES_ATTR, CUSTOM_PALETTE_ATTR, PALETTE_ATTR, PALETTE_CARD_ATTR } from '../../constants'
import type { MascotAnimation, PlayMode } from './mascot-stage'

/** Minimal sheet geometry needed to crop and pace frames onto a canvas. */
export interface CanvasSheetSpec {
  readonly frozen?: boolean
  readonly advance?: boolean
  readonly order?: readonly number[]
  readonly frames: number
  readonly box: readonly number[]
  readonly still: number
  readonly durs?: readonly number[]
  readonly columns?: number
}

/** One compacted playback run: draw `frame` and hold it for `ms` milliseconds. */
export interface FrameStep {
  readonly frame: number
  readonly ms: number
}

/** Deterministic playback timeline derived from a sheet table entry. */
export interface FrameTimeline {
  readonly steps: readonly FrameStep[]
  readonly duration: number
  readonly loop: boolean
}

/** Position within a frame timeline at a given elapsed millisecond mark. */
export interface FrameStepPosition {
  readonly index: number
  readonly frame: number
  readonly remainingMs: number
  readonly ended: boolean
}

/** Decoded source images for one animation sheet; `ink` is tinted with the canvas text colour. */
export interface DecodedSheetImages {
  readonly body: HTMLImageElement
  readonly ink?: HTMLImageElement
}

export interface MascotCanvasOptions {
  readonly frameMs: number
  readonly gutter?: number
  readonly sourceScale?: number
  readonly pixelated?: boolean
}

export interface MascotPaintOptions {
  readonly still: boolean
  readonly paused: boolean
  readonly startTimeMs?: number
  readonly onFinished?: () => void
}

export interface MascotCanvasSurface {
  paint(sheet: CanvasSheetSpec, images: DecodedSheetImages, mode: PlayMode, options: MascotPaintOptions): MascotAnimation | null
  pin(sheet: CanvasSheetSpec, images: DecodedSheetImages, frame: number): void
  refreshInk(): void
  clear(): void
}

const FALLBACK_INK = '#91888a'
const WALLPAPER_ATTRIBUTE = 'data-we-wallpaper'
const INK_THEME_ATTRIBUTES = [
  DARK_THEME_ATTRIBUTE,
  BRAND_ATTR,
  PALETTE_ATTR,
  PALETTE_CARD_ATTR,
  CUSTOM_PALETTE_ATTR,
  CUSTOM_EDGES_ATTR,
  WALLPAPER_ATTRIBUTE,
  'style',
]

/** Watch theme, palette, and wallpaper marks on `<body>` so ink-tinted canvases repaint on scheme switches. */
export function watchMascotInk(onChange: () => void) {
  if (typeof document === 'undefined' || document.body === null) return () => {}
  return subscribeMutations(document.body, { attributes: true, attributeFilter: INK_THEME_ATTRIBUTES }, onChange)
}

/**
 * Build a compacted frame timeline by collapsing adjacent identical frame indices.
 * Holding a repeated frame in a single step avoids redundant redraws while keeping
 * exact frame boundaries and total cycle duration.
 */
export function buildFrameTimeline(sheet: CanvasSheetSpec, frameMs: number, mode: PlayMode): FrameTimeline {
  const loop = mode === 'loop' && !sheet.advance
  const count = sheet.durs === undefined ? sheet.frames : sheet.durs.length
  const steps: FrameStep[] = []
  for (let i = 0; i < count; i++) {
    const ms = sheet.durs === undefined ? frameMs : sheet.durs[i]
    if (!Number.isFinite(ms) || ms <= 0) continue
    const frame = sheet.order?.[i] ?? i
    const previous = steps[steps.length - 1]
    if (previous !== undefined && previous.frame === frame) {
      steps[steps.length - 1] = { frame, ms: previous.ms + ms }
    } else {
      steps.push({ frame, ms })
    }
  }
  if (steps.length === 0) {
    return { steps: [{ frame: sheet.still, ms: 0 }], duration: 0, loop }
  }
  const duration = steps.reduce((sum, step) => sum + step.ms, 0)
  return { steps, duration, loop }
}

/**
 * Resolve which frame of a timeline is visible at `elapsedMs` and how many
 * milliseconds remain before the next frame transition.
 */
export function frameStepAt(timeline: FrameTimeline, elapsedMs: number): FrameStepPosition {
  const { steps, duration, loop } = timeline
  if (steps.length === 0) return { index: 0, frame: 0, remainingMs: Infinity, ended: !loop }
  const last = steps.length - 1
  if (!Number.isFinite(duration) || !(duration > 0)) {
    return { index: last, frame: steps[last].frame, remainingMs: Infinity, ended: !loop }
  }
  if (!loop && elapsedMs >= duration) {
    return { index: last, frame: steps[last].frame, remainingMs: 0, ended: true }
  }
  const clamped = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0
  const cursor = loop ? clamped % duration : clamped
  let passed = 0
  for (let i = 0; i < steps.length; i++) {
    const end = passed + steps[i].ms
    if (cursor < end) {
      return { index: i, frame: steps[i].frame, remainingMs: end - cursor, ended: false }
    }
    passed = end
  }
  return loop
    ? { index: 0, frame: steps[0].frame, remainingMs: steps[0].ms, ended: false }
    : { index: last, frame: steps[last].frame, remainingMs: 0, ended: true }
}

/** Decode an image URL (data URI or same-origin asset route) before drawing it onto a canvas. */
export function decodeImage(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  if (typeof image.decode === 'function') {
    image.src = url
    return image.decode().then(() => image)
  }
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`Failed to load mascot image: ${url}`))
    image.src = url
    if (image.complete) {
      if (image.naturalWidth > 0) resolve(image)
      else reject(new Error(`Failed to load mascot image: ${url}`))
    }
  })
}

/**
 * Pixel-exact sprite renderer backed by a `<canvas>`.
 *
 * Each frame is cropped from its sheet in whole source pixels before CSS page
 * zoom or device pixel ratio scales the canvas onto screen, so fractional
 * `devicePixelRatio × pageZoom` values cannot introduce subpixel phase drift
 * or neighbouring-frame edge bleeding across sheet cells (D81). Drawing onto a
 * canvas triggers neither DOM mutations nor style/layout recalculations.
 */
export function createMascotCanvas(canvas: HTMLCanvasElement, options: MascotCanvasOptions): MascotCanvasSurface {
  const frameMs = options.frameMs
  const gutter = options.gutter ?? 0
  const sourceScale = options.sourceScale ?? 1
  const pixelated = options.pixelated ?? false
  const ctx = canvas.getContext('2d')

  let scratchCanvas: HTMLCanvasElement | null = null
  let scratchCtx: CanvasRenderingContext2D | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let generation = 0
  let activeSheet: CanvasSheetSpec | null = null
  let activeImages: DecodedSheetImages | null = null
  let drawnFrame = -1
  let cachedInkColor = ''

  function clearTimer() {
    if (timer === null) return
    clearTimeout(timer)
    timer = null
  }

  function resolveInkColor() {
    if (cachedInkColor !== '') return cachedInkColor
    const computed = typeof getComputedStyle === 'function' ? getComputedStyle(canvas).color : ''
    cachedInkColor = computed !== '' ? computed : FALLBACK_INK
    return cachedInkColor
  }

  function ensureScratch(width: number, height: number) {
    if (scratchCanvas === null) {
      scratchCanvas = document.createElement('canvas')
      scratchCtx = scratchCanvas.getContext('2d')
    }
    if (scratchCanvas.width !== width) scratchCanvas.width = width
    if (scratchCanvas.height !== height) scratchCanvas.height = height
    return scratchCtx
  }

  function drawFrame(sheet: CanvasSheetSpec, images: DecodedSheetImages, frame: number, force: boolean) {
    if (!force && frame === drawnFrame && sheet === activeSheet && images === activeImages) return
    const width = Math.max(1, Math.round(sheet.box[2] * sourceScale))
    const height = Math.max(1, Math.round(sheet.box[3] * sourceScale))
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    activeSheet = sheet
    activeImages = images
    drawnFrame = frame
    if (ctx === null) return
    const { body, ink } = images
    if (body.naturalWidth === 0 || body.naturalHeight === 0) return

    const cellW = sheet.box[2] + gutter * 2
    const cellH = sheet.box[3] + gutter * 2
    const columns = sheet.columns ?? 8
    const sx = Math.round(((frame % columns) * cellW + gutter) * sourceScale)
    const sy = Math.round((Math.floor(frame / columns) * cellH + gutter) * sourceScale)

    ctx.imageSmoothingEnabled = !pixelated
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(body, sx, sy, width, height, 0, 0, width, height)

    if (ink !== undefined && ink.naturalWidth > 0 && ink.naturalHeight > 0) {
      const inkCtx = ensureScratch(width, height)
      if (inkCtx === null || scratchCanvas === null) return
      inkCtx.imageSmoothingEnabled = !pixelated
      inkCtx.globalCompositeOperation = 'source-over'
      inkCtx.clearRect(0, 0, width, height)
      inkCtx.drawImage(ink, sx, sy, width, height, 0, 0, width, height)
      inkCtx.globalCompositeOperation = 'source-in'
      inkCtx.fillStyle = resolveInkColor()
      inkCtx.fillRect(0, 0, width, height)
      ctx.drawImage(scratchCanvas, 0, 0)
    }
  }

  function paint(sheet: CanvasSheetSpec, images: DecodedSheetImages, mode: PlayMode, paintOptions: MascotPaintOptions): MascotAnimation | null {
    clearTimer()
    const gen = ++generation
    cachedInkColor = ''
    if (sheet.frozen || paintOptions.still) {
      drawFrame(sheet, images, sheet.still, true)
      return null
    }
    const timeline = buildFrameTimeline(sheet, frameMs, mode)
    const rawOffset = paintOptions.startTimeMs
    const startOffset = rawOffset !== undefined && Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0
    const startedAt = performance.now()
    let origin = startedAt - startOffset
    let pausedAt: number | null = paintOptions.paused ? startedAt : null
    let finished = false
    let returned = false

    const tick = (forceDraw: boolean) => {
      if (gen !== generation) return
      clearTimer()
      const now = pausedAt ?? performance.now()
      const elapsed = Math.max(0, now - origin)
      const position = frameStepAt(timeline, elapsed)
      drawFrame(sheet, images, position.frame, forceDraw)
      if (pausedAt !== null) return
      if (position.ended) {
        if (!finished) {
          finished = true
          if (returned) {
            paintOptions.onFinished?.()
          } else {
            queueMicrotask(() => {
              if (gen === generation) paintOptions.onFinished?.()
            })
          }
        }
        return
      }
      if (timeline.loop && timeline.steps.length <= 1) return
      if (!Number.isFinite(position.remainingMs)) return
      timer = setTimeout(() => {
        timer = null
        tick(false)
      }, Math.max(1, Math.ceil(position.remainingMs)))
    }

    tick(true)
    returned = true

    return {
      get currentTime() {
        if (gen !== generation) return null
        const raw = Math.max(0, (pausedAt ?? performance.now()) - origin)
        return timeline.loop ? raw : Math.min(raw, timeline.duration)
      },
      set currentTime(value: number | null) {
        if (gen !== generation) return
        const target = value !== null && Number.isFinite(value) && value > 0 ? value : 0
        origin = (pausedAt ?? performance.now()) - target
        finished = false
        tick(false)
      },
      pause() {
        if (gen !== generation || pausedAt !== null) return
        clearTimer()
        pausedAt = performance.now()
      },
      play() {
        if (gen !== generation || pausedAt === null) return
        origin += performance.now() - pausedAt
        pausedAt = null
        tick(false)
      },
      cancel() {
        if (gen !== generation) return
        generation += 1
        clearTimer()
      },
    }
  }

  function pin(sheet: CanvasSheetSpec, images: DecodedSheetImages, frame: number) {
    clearTimer()
    generation += 1
    cachedInkColor = ''
    drawFrame(sheet, images, frame, true)
  }

  function refreshInk() {
    if (activeSheet === null || activeImages?.ink === undefined || drawnFrame < 0) {
      cachedInkColor = ''
      return
    }
    const previous = cachedInkColor
    cachedInkColor = ''
    if (resolveInkColor() === previous) return
    drawFrame(activeSheet, activeImages, drawnFrame, true)
  }

  function clear() {
    clearTimer()
    generation += 1
    activeSheet = null
    activeImages = null
    drawnFrame = -1
    cachedInkColor = ''
    canvas.width = 0
    canvas.height = 0
    if (scratchCanvas !== null) {
      scratchCanvas.width = 0
      scratchCanvas.height = 0
      scratchCanvas = null
      scratchCtx = null
    }
  }

  return { paint, pin, refreshInk, clear }
}
