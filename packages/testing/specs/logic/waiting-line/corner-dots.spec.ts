/**
 * The corner-dots models stay finite and continuous around every loop, and the
 * shared hub pose is exact at both sides of a semantic state hand-over.
 *
 * @capability waiting-line
 * @features chat-wait
 * @risk A trajectory jumps at a loop seam or the dots miss the hub, making state changes visibly cut.
 */
import { describe, expect, test } from 'vitest'
import { HUB, STATE_CONFIGS, evaluateHubTransition, evaluateState, nextSeamAfter, normalizeState, stateLoops } from '@dsh-claude-style/client/pure'
import type { DotState } from '@dsh-claude-style/client/pure'

const STATES: DotState[] = ['default', 'search', 'write', 'read', 'code', 'think']

describe('corner-dots trajectories', () => {
  test('every state is finite, positive and continuous across six loop wraps', () => {
    const epsilon = 1e-7
    for (const state of STATES) {
      for (let sample = 0; sample <= 1000; sample += 1) {
        for (const dot of evaluateState(state, sample / 1000)) {
          expect(Object.values(dot).every(Number.isFinite), `${state}: finite pose`).toBe(true)
          expect(dot.rx, `${state}: positive horizontal radius`).toBeGreaterThan(0)
          expect(dot.ry, `${state}: positive vertical radius`).toBeGreaterThan(0)
        }
      }
      for (let loop = 1; loop <= 6; loop += 1) {
        const before = evaluateState(state, loop - epsilon)
        const after = evaluateState(state, loop)
        expect(after).toHaveLength(STATE_CONFIGS[state].dots)
        before.forEach((dot, index) => {
          for (const key of ['cx', 'cy', 'rx', 'ry'] as const) {
            expect(Math.abs(dot[key] - after[index][key]), `${state}: dot ${index} ${key} at wrap ${loop}`).toBeLessThan(1e-3)
          }
        })
      }
    }
  })

  test('hub transition boundaries are exact for every declared seam', () => {
    for (const state of STATES) {
      const { dots, seams } = STATE_CONFIGS[state]
      const hub = Array.from({ length: dots }, () => ({ ...HUB }))
      for (const seam of seams) {
        expect(evaluateHubTransition(state, 'out', 0, seam)).toEqual(evaluateState(state, seam))
        expect(evaluateHubTransition(state, 'out', 1, seam)).toEqual(hub)
      }
      expect(evaluateHubTransition(state, 'in', 0)).toEqual(hub)
      expect(evaluateHubTransition(state, 'in', 1)).toEqual(evaluateState(state, 0))
    }
  })

  test('an injected token curve owns transition progress without moving its endpoints', () => {
    const linear = evaluateHubTransition('write', 'out', 0.5, 0, () => 0)
    expect(linear).toEqual(evaluateState('write', 0))
    const arrived = evaluateHubTransition('think', 'in', 0.25, 0, () => 1)
    expect(arrived).toEqual(evaluateState('think', 0))
  })

  test('idle aliases default and unknown state names fail fast', () => {
    expect(normalizeState('idle')).toBe('default')
    expect(evaluateState('idle', 0.3)).toEqual(evaluateState('default', 0.3))
    for (const state of ['nope', 'toString', '']) {
      expect(() => normalizeState(state as DotState)).toThrow(RangeError)
    }
  })

  test('search needs three loops for dot identity and seams strictly advance', () => {
    expect(stateLoops('search')).toBe(3)
    for (const state of STATES) if (state !== 'search') expect(stateLoops(state)).toBe(1)
    expect(nextSeamAfter(0, [0, 0.5])).toBe(0.5)
    expect(nextSeamAfter(0.5, [0, 0.5])).toBe(1)
    expect(nextSeamAfter(2.9, STATE_CONFIGS.search.seams)).toBe(3)
  })
})
