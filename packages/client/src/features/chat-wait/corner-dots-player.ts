import {
  HUB,
  STATE_CONFIGS,
  evaluateState,
  nextSeamAfter,
  normalizeState,
  stateLoops,
} from './corner-dots'
import type { DotSample, DotState, DotStateInput } from './corner-dots'
import { motionEase } from '../../shared/motion'

/**
 * The compositor player for the corner-dots equations. Loop keyframes are built
 * once per state and cached; the browser's Web Animations engine runs them until
 * a hand-over needs a sampled start pose. No frame callback recomputes shapes.
 */

export interface CornerDotsPlayerOptions {
  state?: DotStateInput
  periods?: Partial<Record<DotState, number>>
  outDuration?: number
  inDuration?: number
  animated?: boolean
  onStateChange?: (state: DotState) => void
  onPhaseChange?: (phase: TransitionPhase) => void
}

export type TransitionPhase = 'in' | 'loop' | 'out'

const VIEWBOX_SIZE = 48
const LOADER_SIZE = 18
const UNIT = LOADER_SIZE / VIEWBOX_SIZE
const DOT_RADIUS_PX = UNIT
const DOT_SIZE_PX = DOT_RADIUS_PX * 2

type DotKeyframe = {
  offset?: number
  translate: string
  scale: string
  opacity: number
}

const loopCache = new Map<DotState, DotKeyframe[][]>()

function decimal(value: number): string {
  return value.toFixed(3).replace(/\.?0+$/, '') || '0'
}

function pose(frame: DotSample, offset?: number): DotKeyframe {
  const result = {
    translate: `${decimal((frame.cx - 1) * UNIT)}px ${decimal((frame.cy - 1) * UNIT)}px`,
    scale: `${decimal(frame.rx)} ${decimal(frame.ry)}`,
    opacity: frame.opacity,
    ...(offset === undefined ? {} : { offset }),
  }
  return result
}

function loopKeyframes(state: DotState): DotKeyframe[][] {
  const cached = loopCache.get(state)
  if (cached !== undefined) return cached
  const loops = stateLoops(state)
  const seconds = STATE_CONFIGS[state].period * loops
  const samples = Math.max(24, Math.round(seconds * 60))
  const frames: DotKeyframe[][] = Array.from({ length: STATE_CONFIGS[state].dots }, () => [])
  for (let sample = 0; sample <= samples; sample += 1) {
    const offset = sample / samples
    const poses = evaluateState(state, offset * loops)
    for (let index = 0; index < frames.length; index += 1) {
      const current = poses[index]
      if (current === undefined) throw new Error(`corner-dots: ${state} produced no pose for dot ${index}`)
      frames[index].push(pose(current, offset))
    }
  }
  loopCache.set(state, frames)
  return frames
}

export class CornerDotsPlayer {
  public readonly root: HTMLSpanElement
  private readonly dots: HTMLSpanElement[] = []
  private readonly periods: Record<DotState, number>
  private readonly outDuration: number
  private readonly inDuration: number
  private readonly animated: boolean
  private readonly onStateChange?: (state: DotState) => void
  private readonly onPhaseChange?: (phase: TransitionPhase) => void
  private current: DotState
  private queued: DotState | null = null
  private phase: TransitionPhase = 'loop'
  private animations: Animation[] = []
  private seamTimer: number | null = null
  private visible = false
  private destroyed = false
  private generation = 0

  constructor(container: Element, options: CornerDotsPlayerOptions = {}) {
    this.current = normalizeState(options.state ?? 'default')
    this.periods = Object.fromEntries(Object.entries(STATE_CONFIGS).map(([state, config]) => {
      const period = options.periods?.[state as DotState] ?? config.period
      if (!Number.isFinite(period) || period <= 0) throw new RangeError(`Invalid CornerDots period for ${state}: ${period}`)
      return [state, period]
    })) as Record<DotState, number>
    this.outDuration = Math.max(0, options.outDuration ?? 0.18)
    this.inDuration = Math.max(0, options.inDuration ?? 0.22)
    this.animated = options.animated ?? true
    this.onStateChange = options.onStateChange
    this.onPhaseChange = options.onPhaseChange

    this.root = document.createElement('span')
    this.root.className = 'dsh-claude-chat-wait-dots'
    this.root.setAttribute('aria-hidden', 'true')
    for (let index = 0; index < 4; index += 1) {
      const dot = document.createElement('span')
      dot.className = 'dsh-claude-chat-wait-dot'
      dot.style.width = `${DOT_SIZE_PX}px`
      dot.style.height = `${DOT_SIZE_PX}px`
      this.root.append(dot)
      this.dots.push(dot)
    }
    container.append(this.root)
    this.drawStatic(this.current, 0)
    if (this.animated) this.startLoop()
  }

  public getState(): DotState {
    return this.current
  }

  public getQueuedState(): DotState | null {
    return this.queued
  }

  public getTransitionPhase(): TransitionPhase {
    return this.phase
  }

  public setState(next: DotStateInput): void {
    const state = normalizeState(next)
    if (!this.animated) {
      const changed = state !== this.current
      this.current = state
      this.queued = null
      this.drawStatic(state, 0)
      if (changed) this.onStateChange?.(state)
      return
    }
    this.queued = state === this.current ? null : state
    if (this.phase === 'loop') {
      if (this.queued === null) this.clearSeamTimer()
      else this.scheduleSeam()
    }
  }

  public setVisible(visible: boolean): void {
    if (this.destroyed || !this.animated || this.visible === visible) return
    this.visible = visible
    if (visible) {
      for (const animation of this.animations) animation.play()
      if (this.phase === 'loop' && this.queued !== null) this.scheduleSeam()
    } else {
      this.clearSeamTimer()
      for (const animation of this.animations) this.pauseAnimation(animation)
    }
  }

  public destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.generation += 1
    this.clearSeamTimer()
    this.cancelAnimations()
    this.root.remove()
  }

  private drawStatic(state: DotState, phase: number): void {
    const poses = evaluateState(state, phase)
    for (let index = 0; index < this.dots.length; index += 1) {
      const dot = this.dots[index]
      const current = poses[index]
      if (current === undefined) {
        dot.style.opacity = '0'
        dot.style.translate = `${decimal((HUB.cx - 1) * UNIT)}px ${decimal((HUB.cy - 1) * UNIT)}px`
        dot.style.scale = '1 1'
      } else {
        const frame = pose(current)
        dot.style.opacity = String(frame.opacity)
        dot.style.translate = frame.translate
        dot.style.scale = frame.scale
      }
    }
  }

  private startLoop(): void {
    this.generation += 1
    this.cancelAnimations()
    const state = this.current
    const frames = loopKeyframes(state)
    const duration = this.periods[state] * stateLoops(state) * 1000
    this.animations = this.dots.slice(0, STATE_CONFIGS[state].dots).map((dot, index) => dot.animate(frames[index], {
      duration,
      iterations: Infinity,
      easing: 'linear',
      fill: 'both',
    }))
    this.phase = 'loop'
    this.onPhaseChange?.('loop')
    if (!this.visible) for (const animation of this.animations) this.pauseAnimation(animation)
    if (this.queued === this.current) this.queued = null
    if (this.queued !== null) this.scheduleSeam()
  }

  private clearSeamTimer(): void {
    if (this.seamTimer === null) return
    window.clearTimeout(this.seamTimer)
    this.seamTimer = null
  }

  private scheduleSeam(): void {
    this.clearSeamTimer()
    if (!this.visible || this.destroyed || this.phase !== 'loop' || this.queued === null) return
    const animation = this.animations[0]
    const time = animation?.currentTime
    if (time === null || time === undefined) throw new Error('chat-wait: the loop carries no time to schedule its seam')
    const state = this.current
    const periodMs = this.periods[state] * 1000
    const position = Number(time) / periodMs
    const target = nextSeamAfter(position, STATE_CONFIGS[state].seams)
    const delay = Math.max(0, (target - position) * periodMs)
    this.seamTimer = window.setTimeout(() => {
      this.seamTimer = null
      this.beginOut()
    }, delay)
  }

  private cancelAnimations(): void {
    for (const animation of this.animations) animation.cancel()
    this.animations = []
  }

  private pauseAnimation(animation: Animation): void {
    const time = animation.currentTime
    animation.pause()
    if (time !== null) animation.currentTime = time
  }

  private beginOut(): void {
    if (this.destroyed || this.phase !== 'loop' || this.queued === null) return
    const state = this.current
    const time = this.animations[0]?.currentTime
    if (time === null || time === undefined) throw new Error('chat-wait: the loop carries no time to leave from')
    const seamPhase = Number(time) / (this.periods[state] * 1000)
    const poses = evaluateState(state, seamPhase)
    this.generation += 1
    const generation = this.generation
    this.cancelAnimations()
    this.phase = 'out'
    this.onPhaseChange?.('out')
    this.animations = []
    for (let index = 0; index < STATE_CONFIGS[state].dots; index += 1) {
      const dot = this.dots[index]
      const from = pose(poses[index])
      const to = pose(HUB)
      const animation = dot.animate([{ ...from, offset: 0 }, { ...to, offset: 1 }], {
        duration: this.outDuration * 1000,
        easing: motionEase('--dsh-claude-ease-dot-hub-out'),
        fill: 'both',
      })
      this.animations.push(animation)
    }
    this.hideUnused(STATE_CONFIGS[state].dots)
    if (!this.visible) for (const animation of this.animations) this.pauseAnimation(animation)
    void Promise.all(this.animations.map(animation => animation.finished)).then(
      () => this.enterIn(generation),
      () => { /* A cancelled transition rejects here; its generation is already stale. */ },
    )
  }

  private enterIn(generation: number): void {
    if (this.destroyed || generation !== this.generation) return
    const next = this.queued ?? this.current
    const changed = next !== this.current
    this.current = next
    this.queued = null
    this.cancelAnimations()
    this.phase = 'in'
    if (changed) this.onStateChange?.(next)
    this.onPhaseChange?.('in')
    const poses = evaluateState(this.current, 0)
    for (let index = 0; index < STATE_CONFIGS[this.current].dots; index += 1) {
      const animation = this.dots[index].animate([{ ...pose(HUB), offset: 0 }, { ...pose(poses[index]), offset: 1 }], {
        duration: this.inDuration * 1000,
        easing: motionEase('--dsh-claude-ease-dot-hub-in'),
        fill: 'both',
      })
      this.animations.push(animation)
    }
    this.hideUnused(STATE_CONFIGS[this.current].dots)
    if (!this.visible) for (const animation of this.animations) this.pauseAnimation(animation)
    void Promise.all(this.animations.map(animation => animation.finished)).then(
      () => this.enterLoop(generation),
      () => { /* A cancelled transition rejects here; its generation is already stale. */ },
    )
  }

  private enterLoop(generation: number): void {
    if (this.destroyed || generation !== this.generation) return
    this.startLoop()
  }

  private hideUnused(count: number): void {
    for (let index = count; index < this.dots.length; index += 1) {
      const dot = this.dots[index]
      dot.style.opacity = '0'
      dot.style.translate = `${decimal((HUB.cx - 1) * UNIT)}px ${decimal((HUB.cy - 1) * UNIT)}px`
      dot.style.scale = '1 1'
    }
  }
}
