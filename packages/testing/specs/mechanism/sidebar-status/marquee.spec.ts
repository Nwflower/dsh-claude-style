/**
 * @capability sidebar-status
 * @features sidebar-status
 * @risk A scrolling session title falls back to a breathing dot, or shimmer overrides the host's animations when a long title is revealed.
 */
import { expect, onTestFinished, test } from 'vitest'
import { DARK_THEME_ATTRIBUTE, SESSION_TITLE_MARQUEE_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { installMarqueeTitle } from '../../fixtures/marquee-title'
import { surfaceAttribute } from '../../fixtures/surface'
import { bodyAttribute, mount, painted, PART } from './fixture'

test.each(['ltr', 'rtl'] as const)('%s native scrolling title shimmers at rest and keeps its host animations on hover', direction => {
  bodyAttribute(DARK_THEME_ATTRIBUTE, direction === 'rtl' ? '' : null)
  bodyAttribute(surfaceAttribute('skin.motion'), 'full')
  const view = mount('ongoing', direction)
  const { travel, dispose } = installMarqueeTitle(view.title)
  onTestFinished(dispose)
  travel.textContent = 'A running session with a long title. '.repeat(8)
  const range = view.title.scrollWidth - view.title.clientWidth
  expect(range).toBeGreaterThan(0)
  view.title.style.setProperty('--dsh-marquee-duration', '2s')
  view.title.style.setProperty('--dsh-marquee-range', `${range}px`)
  view.title.setAttribute(SESSION_TITLE_MARQUEE_ATTRIBUTE, '')
  const animations = () => [view.title, travel].map(node => getComputedStyle(node).animationName)
  const nativeAnimations = animations()
  expect(nativeAnimations).not.toContain('none')
  bodyAttribute(surfaceAttribute('skin.ongoing-indicator'), 'shimmer')
  view.title.removeAttribute(SESSION_TITLE_MARQUEE_ATTRIBUTE)
  view.sync()
  expect(getComputedStyle(view.title).backgroundClip).toBe('text')
  expect(view.title.getAnimations().length).toBeGreaterThan(0)
  expect(painted(view.dot as Element)).toBe(false)
  view.title.setAttribute(SESSION_TITLE_MARQUEE_ATTRIBUTE, '')
  expect(animations()).toEqual(nativeAnimations)
  view.title.removeAttribute(SESSION_TITLE_MARQUEE_ATTRIBUTE)
  expect(getComputedStyle(view.title).backgroundClip).toBe('text')
  travel.removeAttribute(PART)
  view.sync()
  expect(painted(view.dot as Element)).toBe(true)
})
