import { buildElement, closestFrom } from '@dsh-claude-style/engine/dom'
import { CHAT_FLOW_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { followHover } from './hover'

/** Where a hovered answer link leads, shown beside it. No request leaves the page. */
export function installLinkPill() {
  let pill: HTMLElement | null = null
  function hide() {
    pill?.remove()
    pill = null
  }
  function onOver(event: Event) {
    const link = closestFrom<HTMLAnchorElement>(event.target, `${CHAT_FLOW_SELECTOR} a[href^="http"]`)
    if (link === null) return hide()
    if (pill !== null) return
    const url = new URL(link.href)
    const host = url.hostname.replace(/^www\./, '')
    pill = buildElement('div', 'dsh-claude-lively-link')
    pill.appendChild(buildElement('strong', '', host))
    const path = `${url.pathname}${url.search}`
    if (path !== '/') pill.appendChild(buildElement('span', '', path.length > 48 ? `${path.slice(0, 47)}…` : path))
    const box = link.getBoundingClientRect()
    pill.style.left = `${box.left}px`
    pill.style.top = `${Math.max(8, box.top - 34)}px`
    document.body.appendChild(pill)
  }
  return followHover(onOver, hide)
}
