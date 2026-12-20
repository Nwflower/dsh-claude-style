import { MOTION } from 'virtual:dsh-claude-style/generated'

/** Generated tokens keep script and CSS values identical; unknown names fail immediately (D9, D12).
 * Non-animation timers belong beside their features.
 */

export function motionValue(token: string): string {
  const value = MOTION[token]
  if (value === undefined) throw new Error(`shared/motion: the token table carries no ${token}`)
  return value
}

/** A motion token as a number of milliseconds, for `duration` and `setTimeout`. */
export function motionMs(token: string): number {
  const value = motionValue(token).trim()
  const match = /^([\d.]+)(ms|s)$/.exec(value)
  if (match === null) throw new Error(`shared/motion: ${token} is "${value}", not a duration`)
  return match[2] === 's' ? Number(match[1]) * 1000 : Number(match[1])
}

/** A motion token as an easing curve, for `easing`. */
export function motionEase(token: string): string {
  const value = motionValue(token)
  if (!value.startsWith('cubic-bezier(') && !['ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear'].includes(value)) {
    throw new Error(`shared/motion: ${token} is "${value}", not an easing curve`)
  }
  return value
}

/** Precomputed inverse x(t) sample count per curve: seeds Newton refinement for fast O(1) evaluation. */
const CURVE_LUT_STEPS = 128

interface ParsedCurve {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  readonly tLut: Float64Array
}

/** The curves already parsed, by easing string: each curve and its LUT are built at most once. */
const CURVES = new Map<string, ParsedCurve>()

/**
 * The keyword curves' control points, as CSS Easing Functions writes them: a
 * token or keyframe easing may name a keyword, and a caller evaluating it needs
 * the same points a cubic-bezier string carries.
 */
const KEYWORD_CURVES: Record<string, readonly [number, number, number, number]> = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
}

/** One coordinate of a cubic bezier whose ends are 0 and 1. */
function bezierAt(t: number, first: number, second: number) {
  const rest = 1 - t
  return 3 * rest * rest * t * first + 3 * rest * t * t * second + t * t * t
}

/** Derivative dx/dt of a cubic bezier whose ends are 0 and 1. */
function bezierSlope(t: number, first: number, second: number) {
  const rest = 1 - t
  return 3 * rest * rest * first + 6 * rest * t * (second - first) + 3 * t * t * (1 - second)
}

function buildCurve(x1: number, y1: number, x2: number, y2: number): ParsedCurve {
  const tLut = new Float64Array(CURVE_LUT_STEPS + 1)
  tLut[CURVE_LUT_STEPS] = 1
  for (let i = 1; i < CURVE_LUT_STEPS; i += 1) {
    const target = i / CURVE_LUT_STEPS
    let low = tLut[i - 1]!
    let high = 1
    for (let step = 0; step < 24; step += 1) {
      const middle = (low + high) / 2
      if (bezierAt(middle, x1, x2) < target) low = middle
      else high = middle
    }
    tLut[i] = (low + high) / 2
  }
  return { x1, y1, x2, y2, tLut }
}

/** A CSS easing string's four control points and inverse-x LUT. */
function parseCurve(easing: string, label: string): ParsedCurve {
  const value = easing.trim()
  const held = CURVES.get(value)
  if (held !== undefined) return held
  const keyword = KEYWORD_CURVES[value]
  if (keyword !== undefined) {
    const built = buildCurve(keyword[0], keyword[1], keyword[2], keyword[3])
    CURVES.set(value, built)
    return built
  }
  const match = /^cubic-bezier\(([^)]+)\)$/.exec(value)
  const parts = match === null ? [] : match[1].split(',').map(part => Number(part.trim()))
  const [x1, y1, x2, y2] = parts
  if (parts.length !== 4 || x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined
    || ![x1, y1, x2, y2].every(Number.isFinite)) {
    throw new Error(`shared/motion: ${label} is "${value}", which has no control points to evaluate`)
  }
  const built = buildCurve(x1, y1, x2, y2)
  CURVES.set(value, built)
  return built
}

/** Evaluate a CSS easing string (`linear`, keyword or `cubic-bezier(...)`) at `progress`. */
export function easeValueAt(easing: string, progress: number): number {
  if (progress <= 0) return 0
  if (progress >= 1) return 1
  const value = easing.trim()
  if (value === 'linear') return progress
  const { x1, y1, x2, y2, tLut } = parseCurve(value, 'easing')
  const scaled = progress * CURVE_LUT_STEPS
  const idx = scaled | 0
  let low = tLut[idx]!
  let high = tLut[idx + 1]!
  let t = low + (high - low) * (scaled - idx)
  // Two Newton-Raphson iterations from the LUT seed land within 1e-10;
  // fall back to narrow-bracket bisection near flat slopes.
  let err = bezierAt(t, x1, x2) - progress
  for (let iter = 0; iter < 2 && Math.abs(err) > 1e-8; iter += 1) {
    const slope = bezierSlope(t, x1, x2)
    if (slope <= 1e-6) break
    const next = t - err / slope
    if (next <= low || next >= high) break
    t = next
    err = bezierAt(t, x1, x2) - progress
  }
  if (Math.abs(err) > 1e-8) {
    for (let step = 0; step < 16; step += 1) {
      const middle = (low + high) / 2
      if (bezierAt(middle, x1, x2) < progress) low = middle
      else high = middle
    }
    t = (low + high) / 2
  }
  return bezierAt(t, y1, y2)
}

/** Solve `x(t) = progress` and return `y(t)`; bisection requires the token curves' monotonic x axis. */
export function motionEaseAt(token: string, progress: number): number {
  const value = motionEase(token)
  // Validate under the token name so a bad token points to itself.
  parseCurve(value, token)
  return easeValueAt(value, progress)
}

/** Force layout before restoring transitions so the start state paints without animating. */
export function withoutTransition(elements: readonly HTMLElement[], write: () => void) {
  for (const element of elements) element.style.transition = 'none'
  write()
  for (const element of elements) void element.offsetWidth
  for (const element of elements) element.style.transition = ''
}
