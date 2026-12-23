import { observeMatches } from '@dsh-claude-style/engine/bus'
import { buildElement } from '@dsh-claude-style/engine/dom'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { CHAT_USER_ROW_SELECTOR } from '@dsh-claude-style/engine/chat-dom'
import { MESSAGE_BUBBLE_SELECTOR } from '@dsh-claude-style/contracts/dom'

/** Once a prompt scrolls away, a bar names it, shows how far down the chat is, and leads back. */
export function installTurnBar() {
  const prompts = observeMatches<HTMLElement>(`${CHAT_USER_ROW_SELECTOR} ${MESSAGE_BUBBLE_SELECTOR}`)
  const bar = buildElement('button', 'dsh-claude-lively-turnbar')
  bar.type = 'button'
  const label = buildElement('span')
  const progress = buildElement('i')
  bar.append(label, progress)
  let scroller: HTMLElement | null = null
  let passed: HTMLElement | null = null
  let queued = false

  const paint = {
    write() {
      queued = false
      if (scroller === null || !scroller.isConnected) return bar.remove()
      const view = scroller.getBoundingClientRect()
      passed = null
      for (const prompt of prompts.all()) {
        if (prompt.getBoundingClientRect().bottom < view.top) passed = prompt
      }
      if (passed === null) return bar.remove()
      label.textContent = passed.innerText.split('\n')[0]
      bar.style.left = `${view.left + view.width / 2}px`
      bar.style.top = `${view.top + 6}px`
      const travel = scroller.scrollHeight - scroller.clientHeight
      progress.style.scale = `${travel > 0 ? scroller.scrollTop / travel : 1} 1`
      if (!bar.isConnected) document.body.appendChild(bar)
    },
  }
  function onScroll(event: Event) {
    const target = event.target
    const first = prompts.all()[0]
    if (!(target instanceof HTMLElement) || first === undefined || !target.contains(first)) return
    scroller = target
    if (queued) return
    queued = true
    requestFrame(paint)
  }
  bar.addEventListener('click', () => passed?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  document.addEventListener('scroll', onScroll, true)
  // A conversation that left the page takes its bar along.
  const stale = observeMatches(MESSAGE_BUBBLE_SELECTOR, () => {
    if (scroller !== null && !prompts.all().some((prompt) => scroller?.contains(prompt))) bar.remove()
  })
  return () => {
    bar.remove()
    prompts.release()
    stale.release()
    document.removeEventListener('scroll', onScroll, true)
  }
}
