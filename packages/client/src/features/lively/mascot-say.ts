import { observeMatches } from '@dsh-claude-style/engine/bus'
import { buildElement } from '@dsh-claude-style/engine/dom'
import { MASCOT_HIT_SELECTORS } from '../../constants'
import { motionEase, motionMs } from '../../shared/motion'
import { animates } from './level'

/** Small reactions the mascot shows: a hop, and a short thought in pixel type. */
export function createMascotVoice() {
  const mascots = observeMatches<HTMLElement>(MASCOT_HIT_SELECTORS)
  let bubble: HTMLElement | null = null
  function hop() {
    if (!animates()) return
    for (const mascot of mascots.all()) {
      mascot.animate([{ translate: '0 0' }, { translate: '0 -12px' }, { translate: '0 0' }], { duration: motionMs('--dsh-claude-duration-enter'), easing: motionEase('--dsh-claude-ease-recoil') })
    }
  }
  return {
    hop,
    say(text: string) {
      const mascot = mascots.all()[0]
      if (mascot === undefined || !animates()) return
      bubble?.remove()
      const next = buildElement('div', 'dsh-claude-lively-thought', text)
      next.setAttribute('aria-hidden', 'true')
      const box = mascot.getBoundingClientRect()
      next.style.left = `${box.left + box.width / 2}px`
      next.style.top = `${box.top - 26}px`
      next.addEventListener('animationend', () => next.remove())
      next.addEventListener('click', () => next.remove())
      document.body.appendChild(next)
      bubble = next
      hop()
    },
    dispose() {
      bubble?.remove()
      mascots.release()
    },
  }
}
