/**
 * A waiting loader the page does not display pauses its Web Animations. Its
 * pose stands still until IntersectionObserver reports the row visible again.
 *
 * @capability waiting-line
 * @features chat-wait
 * @risk A running row under an undisplayed ancestor throws from every hand-over, and the console fills with errors while the turn streams.
 */
import { expect, test, vi } from 'vitest'
import { buildWaitLoader, createComposerHeightMirror, releaseWaitLoader, startWaitLoader, WAIT_COMPOSER_HEIGHT_VAR } from '@dsh-claude-style/client/mechanisms'
import { CONVERSATION_SCROLL_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { hostElement } from '../../fixtures/host-markup'
import { surfaceAttribute, surfaceSelector } from '../../fixtures/surface'
import { cleanupWith } from '../../fixtures/teardown'

test('a loader under an undisplayed ancestor holds still and resumes when rendered', async () => {
  const parent = document.createElement('div')
  parent.style.display = 'none'
  const loader = buildWaitLoader()
  parent.append(loader)
  document.body.append(parent)
  cleanupWith(() => {
    releaseWaitLoader(loader)
    parent.remove()
  })
  expect(() => startWaitLoader(loader)).not.toThrow()
  const dots = loader.querySelectorAll(surfaceSelector('chat-wait.loader-dot'))
  expect(dots).toHaveLength(4)
  expect(loader.getAttribute(surfaceAttribute('chat-wait.loader-phase'))).toBe('loop')
  expect(loader.getAnimations({ subtree: true }).every(animation => animation.playState === 'paused')).toBe(true)
  const held = Array.from(dots, dot => getComputedStyle(dot).translate)
  await new Promise(resolve => setTimeout(resolve, 40))
  expect(Array.from(dots, dot => getComputedStyle(dot).translate)).toEqual(held)

  parent.style.display = 'block'
  await vi.waitFor(() => expect(loader.getAnimations({ subtree: true }).every(animation => animation.playState === 'running')).toBe(true))
  await vi.waitFor(() => expect(getComputedStyle(dots[0]).translate).not.toBe(held[0]))
})

test('composer height mirror forwards scrollport inline height and ignores its own style write', async () => {
  const scroller = hostElement(CONVERSATION_SCROLL_SELECTOR) as HTMLElement
  scroller.style.setProperty('--dsh-composer-height', '210px')
  const transcriptRoot = document.createElement('div')
  transcriptRoot.style.setProperty('--dsh-composer-height', '152px')
  const row = document.createElement('div')
  transcriptRoot.append(row)
  scroller.append(transcriptRoot)
  document.body.append(scroller)
  let wakes = 0
  const mirror = createComposerHeightMirror(() => { wakes += 1 })
  cleanupWith(() => {
    mirror.dispose()
    scroller.remove()
  })

  mirror.syncWatches([row])
  const initial = mirror.read(row)
  expect(initial).toBe('210px')
  mirror.write(row, initial)
  expect(row.style.getPropertyValue(WAIT_COMPOSER_HEIGHT_VAR)).toBe('210px')
  expect(mirror.isOwnStyle(row)).toBe(true)

  row.style.opacity = '0.5'
  expect(mirror.isOwnStyle(row)).toBe(false)

  scroller.style.setProperty('--dsh-composer-height', '264px')
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(wakes).toBeGreaterThan(0)
  expect(mirror.read(row)).toBe('264px')

  mirror.release(row)
  expect(row.style.getPropertyValue(WAIT_COMPOSER_HEIGHT_VAR)).toBe('')
})
