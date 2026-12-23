import { observeMatches } from '@dsh-claude-style/engine/bus'
import { CHAT_FLOW_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { buildElement } from '@dsh-claude-style/engine/dom'
import { LIVELY_SEASON_ATTR } from '../../constants'
import { animates } from './level'
import { subscribePrefs } from '../../core/prefs'

const PIECES = 18

/** Drifting specks behind the new-conversation page; snow in December. */
export function installAmbient() {
  const layer = buildElement('div', 'dsh-claude-lively-ambient')
  layer.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < PIECES; i++) {
    const piece = buildElement('span')
    // Spread by the golden ratio, so no two specks share a column or a beat.
    const spot = (i * 0.618) % 1
    piece.style.left = `${spot * 100}%`
    piece.style.setProperty('--dsh-claude-bit', String(spot))
    piece.style.setProperty('--dsh-claude-bit-size', `${3 + (i % 4) * 2}px`)
    layer.appendChild(piece)
  }
  if (new Date().getMonth() === 11) layer.setAttribute(LIVELY_SEASON_ATTR, 'snow')
  // Specks belong to the empty page; a conversation is for reading.
  const flows = observeMatches(CHAT_FLOW_SELECTOR, () => sync())
  function sync() {
    if (!animates() || flows.all().length > 0) layer.remove()
    else if (!layer.isConnected) document.body.appendChild(layer)
  }
  sync()
  const unsubscribe = subscribePrefs(sync)
  return () => {
    unsubscribe()
    flows.release()
    layer.remove()
  }
}
