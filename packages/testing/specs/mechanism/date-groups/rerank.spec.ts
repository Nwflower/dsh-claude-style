/**
 * The date view moves reused session seats to their new order on the compositor.
 *
 * @capability date-groups
 * @features date-groups
 * @risk Sorting jumps instead of gliding, repeated clicks stack animations, or reduced motion is ignored.
 */
import { afterEach, expect, test } from 'vitest'
import { createSessionRerank, moveElementsIntoOrder } from '@dsh-claude-style/client/mechanisms'
import { SESSION_ROW_KEY_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { surfaceAttribute, surfaceSelector } from '../../fixtures/surface'
import { MOTION_EASE_SETTLE, motionToken } from '../../fixtures/theme-tokens'
import { frames } from '../../fixtures/frames'

const MOTION = surfaceAttribute('skin.motion')
const GHOST = surfaceSelector('date-groups.rerank-ghost')
const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  document.body.removeAttribute(MOTION)
})

function mounted() {
  const list = document.createElement('div')
  const boxes = ['a', 'b', 'c'].map(id => {
    const box = document.createElement('div')
    box.id = id
    box.style.height = '24px'
    const row = document.createElement('div')
    row.setAttribute(SESSION_ROW_KEY_ATTRIBUTE, `session:${id}`)
    box.append(row)
    list.append(box)
    return box
  })
  document.body.append(list)
  return { boxes, rows: boxes.map(box => box.firstElementChild as HTMLElement) }
}

function translationY(element: HTMLElement) {
  return new DOMMatrixReadOnly(getComputedStyle(element).transform).m42
}

function start(mode: 'full' | 'reduced') {
  document.body.setAttribute(MOTION, mode)
  const { boxes, rows } = mounted()
  const rerank = createSessionRerank()
  cleanups.push(rerank.cancel)
  return { boxes, rows, rerank }
}

function playOrder(rerank: ReturnType<typeof createSessionRerank>, rows: readonly HTMLElement[], boxes: HTMLElement[]) {
  rerank.measure(rows)
  moveElementsIntoOrder(boxes)
  rerank.play(rows)
}

test('only displaced seats animate, with a monotone glide to their final positions', () => {
  const { boxes, rows, rerank } = start('full')
  const [a, b, c] = boxes

  playOrder(rerank, rows, [a, c, b])

  expect(a.getAnimations()).toHaveLength(0)
  expect(b.getAnimations()).toHaveLength(1)
  expect(c.getAnimations()).toHaveLength(1)
  const animation = c.getAnimations()[0]!
  expect((animation.effect as KeyframeEffect).getTiming().easing).toBe(motionToken(MOTION_EASE_SETTLE))
  animation.pause()
  const duration = Number((animation.effect as KeyframeEffect).getTiming().duration)
  const samples = [0, 0.25, 0.5, 0.75, 1].map(progress => {
    animation.currentTime = duration * progress
    return translationY(c)
  })
  expect(samples[0]).toBe(24)
  expect(samples.at(-1)).toBe(0)
  expect(new Set(samples).size).toBeGreaterThan(2)
  expect(samples.every((value, index) => index === 0 || value <= samples[index - 1]!)).toBe(true)
})

test('a new transition cancels the previous one before measuring again', () => {
  const { boxes, rows, rerank } = start('full')
  const [a, b, c] = boxes

  playOrder(rerank, rows, [a, c, b])
  const previous = c.getAnimations()[0]!
  previous.currentTime = 50

  playOrder(rerank, rows, [a, b, c])

  expect(previous.playState).toBe('idle')
  expect(c.getAnimations()).toHaveLength(1)
  expect(c.getAnimations()[0]).not.toBe(previous)
})

test('reduced motion presents the final order without animations', () => {
  const { boxes, rows, rerank } = start('reduced')
  const [a, b, c] = boxes

  playOrder(rerank, rows, [c, a, b])

  expect(boxes.flatMap(box => box.getAnimations())).toHaveLength(0)
  expect(translationY(c)).toBe(0)
})

test('a host redraw keeps the old positions by session identity', () => {
  const { boxes, rows, rerank } = start('full')
  const [a] = boxes
  rerank.measure(rows)

  const list = a.parentElement!
  const replacement = mounted()
  const nextBoxes = replacement.boxes
  list.replaceChildren(...nextBoxes)
  moveElementsIntoOrder([nextBoxes[2]!, nextBoxes[0]!, nextBoxes[1]!])
  rerank.play(replacement.rows)

  expect(nextBoxes[2]!.getAnimations()).toHaveLength(1)
  expect(nextBoxes[0]!.getAnimations()).toHaveLength(1)
  expect(nextBoxes[1]!.getAnimations()).toHaveLength(1)
})

test('switching to reduced motion stops an animation already in flight', () => {
  const { boxes, rows, rerank } = start('full')
  const [a, b, c] = boxes
  playOrder(rerank, rows, [c, a, b])
  expect(c.getAnimations()).toHaveLength(1)

  document.body.setAttribute(MOTION, 'reduced')
  rerank.syncMotion()

  expect(boxes.flatMap(box => box.getAnimations())).toHaveLength(0)
  expect(translationY(c)).toBe(0)
})

test('unmatched seats crossfade without joining the live session registry', async () => {
  const { boxes, rows, rerank } = start('full')
  const [a, b, c] = boxes
  rerank.measure(rows)

  const d = document.createElement('div')
  d.style.height = '24px'
  const enteringRow = document.createElement('div')
  enteringRow.setAttribute(SESSION_ROW_KEY_ATTRIBUTE, 'session:d')
  d.append(enteringRow)
  a.parentElement!.replaceChildren(b, c, d)
  const animations = rerank.play([rows[1]!, rows[2]!, enteringRow])

  const enteringFrames = (d.getAnimations()[0]!.effect as KeyframeEffect).getKeyframes()
  expect(enteringFrames.map(frame => Number(frame.opacity))).toEqual([0, 1])
  const ghost = document.querySelector<HTMLElement>(GHOST)!
  expect(ghost).not.toBeNull()
  expect(ghost.inert).toBe(true)
  expect(ghost.getAttribute('aria-hidden')).toBe('true')
  expect(ghost.querySelector(`[${SESSION_ROW_KEY_ATTRIBUTE}]`)).toBeNull()
  const leaving = ghost.getAnimations()[0]!
  expect((leaving.effect as KeyframeEffect).getKeyframes().map(frame => Number(frame.opacity))).toEqual([1, 0])
  expect(animations).toHaveLength(4)
  await leaving.finished
  await frames(1)
  expect(ghost.isConnected).toBe(false)
})

test('unkeyed group headings use the same crossfade lifecycle', async () => {
  const { rows, rerank } = start('full')
  const oldHeading = document.createElement('div')
  oldHeading.textContent = 'Workspace'
  oldHeading.style.height = '20px'
  document.body.append(oldHeading)
  rerank.measure(rows, [oldHeading])
  oldHeading.remove()
  const newHeading = document.createElement('div')
  newHeading.textContent = 'Today'
  newHeading.style.height = '20px'
  document.body.append(newHeading)

  const animations = rerank.play(rows, [newHeading])

  expect((newHeading.getAnimations()[0]!.effect as KeyframeEffect).getKeyframes().map(frame => Number(frame.opacity))).toEqual([0, 1])
  const ghost = document.querySelector<HTMLElement>(GHOST)!
  expect(ghost.textContent).toBe('Workspace')
  expect(animations).toHaveLength(2)
  await Promise.all(animations.map(animation => animation.finished))
  await frames(1)
  expect(ghost.isConnected).toBe(false)
})
