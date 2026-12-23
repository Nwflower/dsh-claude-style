import { observeMatches } from '@dsh-claude-style/engine/bus'
import { buildElement } from '@dsh-claude-style/engine/dom'
import { CHAT_RUNNING_HOLDING_ATTRIBUTE, CHAT_RUNNING_SELECTOR, COMPOSER_CARD_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { createAttentionFeed } from '../../shared/attention-feed'
import { LIVELY_RUNNING_ATTR } from '../../constants'
import { burst } from './burst'
import { copy } from './copy'
import { animates, partying } from './level'
import { createTabStatus } from './tab-status'
import type { HostContext } from '@dsh-claude-style/engine/host'

/** A run this long earns a burst below Party. */
const LONG_RUN_MS = 20000

/** Reactions to a turn starting, ending and asking: tab dot, completion burst, screen reader line. */
export function installRunEffects(ctx: HostContext, say: (text: string) => void) {
  const status = createTabStatus()
  const live = buildElement('div', 'dsh-claude-lively-live')
  live.setAttribute('role', 'status')
  document.body.appendChild(live)
  let startedAt = 0
  const cards = observeMatches<HTMLElement>(COMPOSER_CARD_SELECTOR)

  const rows = observeMatches<HTMLElement>(`${CHAT_RUNNING_SELECTOR}:not([${CHAT_RUNNING_HOLDING_ATTRIBUTE}])`, () => sync())
  function sync() {
    const running = rows.all().length > 0
    if (running === document.body.hasAttribute(LIVELY_RUNNING_ATTR)) return
    document.body.toggleAttribute(LIVELY_RUNNING_ATTR, running)
    if (running) {
      startedAt = performance.now()
      status.set('working')
    } else if (status.state() === 'working') status.set('idle')
  }
  sync()

  const feed = createAttentionFeed(ctx, (event) => {
    live.textContent = copy(event === 'finished' ? 'done' : 'needsInput')
    if (event === 'permission') {
      status.set('input')
      return
    }
    if (document.hidden) status.set('done')
    const late = new Date().getHours() < 5
    if (startedAt > 0 && performance.now() - startedAt > LONG_RUN_MS) say(copy('thoughtLong'))
    else if (late) say(copy('thoughtLate'))
    const card = cards.all()[0]
    const long = startedAt > 0 && performance.now() - startedAt > LONG_RUN_MS
    if (card === undefined || !animates() || !(partying() || long)) return
    const box = card.getBoundingClientRect()
    burst(box.left + box.width / 2, box.top, partying() ? 36 : 14, box.width * 0.6)
  })
  const seen = () => {
    if (!document.hidden && status.state() !== 'working') status.set('idle')
  }
  document.addEventListener('visibilitychange', seen)
  window.addEventListener('focus', seen)

  return () => {
    feed.dispose()
    rows.release()
    cards.release()
    status.set('idle')
    live.remove()
    document.body.removeAttribute(LIVELY_RUNNING_ATTR)
    document.removeEventListener('visibilitychange', seen)
    window.removeEventListener('focus', seen)
  }
}
