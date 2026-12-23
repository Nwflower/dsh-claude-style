import { observeMatches, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { closestFrom } from '@dsh-claude-style/engine/dom'
import { CHAT_CALL_TOOL_SELECTOR, SESSION_ROW_SELECTOR, TOOL_STATE_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { motionEase, motionMs } from '../../shared/motion'
import { animates } from './level'

/** Call `enter` for elements that arrive after install; what already stood stays still. */
function onArrival(selector: string, enter: (element: HTMLElement, index: number) => void) {
  const seen = new WeakSet<Element>()
  let primed = false
  const list = observeMatches<HTMLElement>(selector, () => visit())
  function visit() {
    let index = 0
    for (const element of list.all()) {
      if (seen.has(element)) continue
      seen.add(element)
      if (primed && animates()) enter(element, index++)
    }
  }
  visit()
  primed = true
  return () => list.release()
}

function slideIn(element: HTMLElement, index: number, axis: 'X' | 'Y', distance: number) {
  element.animate([
    { opacity: 0, transform: `translate${axis}(${distance}px)` },
    { opacity: 1, transform: `translate${axis}(0)` },
  ], {
    duration: motionMs('--dsh-claude-duration-enter'),
    delay: Math.min(index, 12) * motionMs('--dsh-claude-duration-hint-exit'),
    easing: motionEase('--dsh-claude-ease-spring'),
    fill: 'backwards',
  })
}

/** Sidebar rows slide in, tool rows drop in, and a tool settling pops or shakes. */
export function installArrivals() {
  const stops = [
    onArrival(SESSION_ROW_SELECTOR, (row, index) => slideIn(row, index, 'X', -14)),
    onArrival(CHAT_CALL_TOOL_SELECTOR, (row, index) => slideIn(row, index, 'Y', 10)),
    subscribeMutations(document.body, { attributes: true, subtree: true, attributeFilter: [TOOL_STATE_ATTRIBUTE] }, (records) => {
      if (!animates()) return
      for (const record of records) {
        const tool = closestFrom(record.target, CHAT_CALL_TOOL_SELECTOR)
        if (tool === null || tool !== record.target) continue
        const state = tool.getAttribute(TOOL_STATE_ATTRIBUTE)
        const frames = state === 'error'
          ? [0, -7, 6, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` }))
          : state === 'ok' ? [{ transform: 'scale(1)' }, { transform: 'scale(1.025)' }, { transform: 'scale(1)' }] : null
        if (frames !== null) tool.animate(frames, { duration: motionMs('--dsh-claude-duration-enter'), easing: motionEase('--dsh-claude-ease-standard') })
      }
    }),
  ]
  return () => { for (const stop of stops) stop() }
}
