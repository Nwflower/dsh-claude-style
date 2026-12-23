import { buildElement } from '@dsh-claude-style/engine/dom'
import { motionEase, motionMs } from '../../shared/motion'

/** Pixel bubbles rising from a point; each removes itself when its flight ends. */
export function burst(x: number, y: number, count: number, spread: number) {
  for (let i = 0; i < count; i++) {
    const dot = buildElement('span', 'dsh-claude-lively-bit')
    dot.setAttribute('aria-hidden', 'true')
    dot.style.left = `${x}px`
    dot.style.top = `${y}px`
    dot.style.setProperty('--dsh-claude-bit', String(i % 4))
    document.body.appendChild(dot)
    const dx = (Math.random() - 0.5) * spread
    const dy = -(spread * 0.25 + Math.random() * spread * 0.6)
    const flight = dot.animate([
      { transform: 'translate(0, 0) scale(0.4)', opacity: 1 },
      { transform: `translate(${dx * 0.7}px, ${dy}px) scale(1) rotate(90deg)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${dx}px, ${dy * 0.7}px) scale(0.6) rotate(160deg)`, opacity: 0 },
    ], { duration: motionMs('--dsh-claude-duration-burst') * (0.75 + Math.random() * 0.5), easing: motionEase('--dsh-claude-ease-out') })
    flight.onfinish = () => dot.remove()
    flight.oncancel = () => dot.remove()
  }
}
