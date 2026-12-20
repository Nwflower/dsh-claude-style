/**
 * Where the caption-strip surface switch stands beside native sidebar controls.
 * The cases cover an empty strip, horizontal and vertical separation, the exact
 * clearance boundary, fractional edges and a switch that has to back past more
 * than one native control.
 *
 * @capability surface
 * @features surface
 * @risk A native sidebar toggle overlaps the Chat / Code switch on macOS, or
 *   clearing one toggle moves the switch onto another one to its left.
 */
import { expect, test } from 'vitest'
import { clearSurfaceFromToggles } from '@dsh-claude-style/client/pure'

const INSIDE = { top: 8, bottom: 32 }

test('an empty strip leaves the switch at the sidebar column edge', () => {
  expect(clearSurfaceFromToggles(100, 80, 10, 24, [], 8)).toBe(100)
})

test('the switch backs left of an overlapping native toggle with the clearance kept', () => {
  expect(clearSurfaceFromToggles(100, 80, 10, 24, [{ left: 160, right: 188, ...INSIDE }], 8)).toBe(72)
})

test('a gap narrower than clearance collides while exact clearance and a toggle outside the band do not', () => {
  const toggle = { left: 188, right: 212, ...INSIDE }
  expect(clearSurfaceFromToggles(100, 80, 10, 24, [toggle], 8)).toBe(100)
  expect(clearSurfaceFromToggles(100, 80, 10, 24, [{ left: 70, right: 95, ...INSIDE }], 8)).toBe(-18)
  expect(clearSurfaceFromToggles(100, 80, 10, 24, [{ left: 130, right: 180, top: 34, bottom: 54 }], 8)).toBe(100)
  expect(clearSurfaceFromToggles(100, 80, 10, 24, [{ left: 130, right: 180, top: 0, bottom: 10 }], 8)).toBe(100)
})

test('the switch clears every overlapping toggle when moving past the right one reaches the left one', () => {
  const toggles = [
    { left: 200, right: 230, ...INSIDE },
    { left: 300, right: 330, ...INSIDE },
  ]
  expect(clearSurfaceFromToggles(250, 80, 10, 24, toggles, 8)).toBe(112)
})

test('a fractional native edge rounds the switch left so it stays clear', () => {
  expect(clearSurfaceFromToggles(100, 80, 10, 24, [{ left: 160.75, right: 188, ...INSIDE }], 8)).toBe(72)
})
