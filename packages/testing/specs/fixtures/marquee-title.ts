import marqueeSheet from '@deepseek-ai/dsh-client-ui-primitives/src/client/Marquee.module.css?raw'
import { SIDEBAR_PARTS } from '@dsh-claude-style/engine/parts-table'
import { surfaceAttribute } from './surface'

/** DSH MarqueeText's clipping span and travelling text, with the pinned host stylesheet. */
export function installMarqueeTitle(title: HTMLElement) {
  const sheet = document.createElement('style')
  sheet.textContent = marqueeSheet
  document.head.append(sheet)
  const travel = document.createElement('span')
  travel.className = 'travel'
  travel.setAttribute(surfaceAttribute('skin.part'), SIDEBAR_PARTS.travel)
  travel.append(...title.childNodes)
  title.append(travel)
  title.classList.add('text')
  return { travel, dispose: () => sheet.remove() }
}
