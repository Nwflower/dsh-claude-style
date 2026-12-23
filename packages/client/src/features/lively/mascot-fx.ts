import { observeMatches } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { LIVELY_LOOK_VAR, MASCOT_HIT_SELECTORS } from '../../constants'
import { animates } from './level'

/** The mascot leans toward the pointer and hops when clicked. */
export function installMascotReactions() {
  const mascots = observeMatches<HTMLElement>(MASCOT_HIT_SELECTORS)
  let x = 0
  let queued = false
  const lean = {
    write() {
      queued = false
      for (const mascot of mascots.all()) {
        const box = mascot.getBoundingClientRect()
        const reach = Math.max(-1, Math.min(1, (x - box.left - box.width / 2) / 400))
        mascot.style.setProperty(LIVELY_LOOK_VAR, animates() ? `${(reach * 9).toFixed(1)}deg` : '0deg')
      }
    },
  }
  function onMove(event: PointerEvent) {
    x = event.clientX
    if (queued) return
    queued = true
    requestFrame(lean)
  }
  document.addEventListener('pointermove', onMove, { passive: true })
  return () => {
    document.removeEventListener('pointermove', onMove)
    for (const mascot of mascots.all()) mascot.style.removeProperty(LIVELY_LOOK_VAR)
    mascots.release()
  }
}
