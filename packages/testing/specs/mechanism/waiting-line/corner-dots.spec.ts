/**
 * CornerDotsPlayer runs the six formula-driven states as browser animations.
 * It requests a seam before a hand-over, pauses off screen, and keeps cached
 * keyframes running without any JavaScript frame callback.
 *
 * @capability waiting-line
 * @features chat-wait
 * @risk A state change cuts, animations keep running while hidden, or a private frame loop returns.
 */
import { describe, expect, test, vi } from 'vitest'
import { CornerDotsPlayer } from '@dsh-claude-style/client/mechanisms'
import type { CornerDotsPlayerOptions, TransitionPhase } from '@dsh-claude-style/client/mechanisms'
import type { DotState } from '@dsh-claude-style/client/pure'
import { surfaceSelector } from '../../fixtures/surface'
import { cleanupWith } from '../../fixtures/teardown'

const PERIODS = { default: 0.08, search: 0.06, write: 0.08, read: 0.08, code: 0.08, think: 0.1 }
const QUICK: CornerDotsPlayerOptions = { periods: PERIODS, outDuration: 0.012, inDuration: 0.012 }

function mount(options: CornerDotsPlayerOptions = {}) {
  const container = document.createElement('div')
  document.body.append(container)
  const states: DotState[] = []
  const phases: TransitionPhase[] = []
  const player = new CornerDotsPlayer(container, {
    ...QUICK,
    onStateChange: state => states.push(state),
    onPhaseChange: phase => phases.push(phase),
    ...options,
  })
  phases.length = 0
  cleanupWith(() => {
    player.destroy()
    container.remove()
  })
  return { player, states, phases }
}

function animations(player: CornerDotsPlayer) {
  return player.root.getAnimations({ subtree: true })
}

describe('CornerDotsPlayer compositor state machine', () => {
  test('a queued change waits for a seam, crosses the hub and enters the next loop', async () => {
    const { player, states, phases } = mount({ state: 'code' })
    player.setVisible(true)
    player.setState('think')
    expect(player.getState()).toBe('code')
    expect(player.getQueuedState()).toBe('think')
    expect(player.getTransitionPhase()).toBe('loop')

    await vi.waitFor(() => expect(player.getState()).toBe('think'), { timeout: 1000, interval: 5 })
    expect(player.getTransitionPhase()).toBe('in')
    expect(states).toEqual(['think'])
    await vi.waitFor(() => expect(player.getTransitionPhase()).toBe('loop'), { timeout: 1000, interval: 5 })
    expect(phases).toEqual(['out', 'in', 'loop'])
  })

  test('a newer request replaces the queued state during out and during in', async () => {
    const { player, states } = mount({ ...QUICK, outDuration: 0.08, inDuration: 0.08 })
    player.setVisible(true)
    player.setState('read')
    await vi.waitFor(() => expect(player.getTransitionPhase()).toBe('out'), { timeout: 1000, interval: 5 })
    expect(player.getState()).toBe('default')
    player.setState('write')
    expect(player.getQueuedState()).toBe('write')
    await vi.waitFor(() => expect(player.getState()).toBe('write'), { timeout: 1000, interval: 5 })
    expect(player.getTransitionPhase()).toBe('in')
    player.setState('search')
    expect(player.getState()).toBe('write')
    expect(player.getQueuedState()).toBe('search')
    await vi.waitFor(() => expect(player.getState()).toBe('search'), { timeout: 1500, interval: 5 })
    expect(states).toEqual(['write', 'search'])
  })

  test('three active Web Animations run while visible, pause hidden, and release on destroy', async () => {
    const { player } = mount({ state: 'default' })
    const dots = player.root.querySelectorAll(surfaceSelector('chat-wait.loader-dot'))
    expect(dots).toHaveLength(4)
    expect(animations(player)).toHaveLength(3)
    expect(animations(player).every(animation => animation.playState === 'paused')).toBe(true)
    const effect = animations(player)[0].effect
    if (!(effect instanceof KeyframeEffect)) throw new Error('corner-dots: the loop carries no keyframe effect')
    const frames = effect.getKeyframes()
    expect(frames.length).toBeGreaterThan(60)
    expect(frames[0].offset).toBe(0)
    expect(frames[frames.length - 1].offset).toBe(1)

    player.setVisible(true)
    expect(animations(player).every(animation => animation.playState === 'running')).toBe(true)
    const held = getComputedStyle(dots[0]).translate
    await vi.waitFor(() => expect(getComputedStyle(dots[0]).translate).not.toBe(held), { timeout: 500 })
    player.setVisible(false)
    expect(animations(player).every(animation => animation.playState === 'paused')).toBe(true)
    const frozen = getComputedStyle(dots[0]).translate
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(getComputedStyle(dots[0]).translate).toBe(frozen)
    player.root.remove()
    player.destroy()
    expect(animations(player)).toHaveLength(0)
  })

  test('the static choice holds the selected state pose without starting animations', async () => {
    const { player, states, phases } = mount({ state: 'read', animated: false })
    expect(animations(player)).toHaveLength(0)
    const held = Array.from(player.root.children, dot => (dot as HTMLElement).style.translate)
    player.setState('think')
    expect(player.getState()).toBe('think')
    expect(states).toEqual(['think'])
    expect(phases).toEqual([])
    expect(animations(player)).toHaveLength(0)
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(Array.from(player.root.children, dot => (dot as HTMLElement).style.translate)).not.toEqual(held)
  })

  test('an invalid initial state throws before mounting any dot', () => {
    const container = document.createElement('div')
    expect(() => new CornerDotsPlayer(container, { state: 'nope' as DotState })).toThrow(RangeError)
    expect(container.childElementCount).toBe(0)
  })
})
