import { buildElement } from '@dsh-claude-style/engine/dom'

export type TabState = 'idle' | 'working' | 'done' | 'input'

const COLOURS = { working: '#d97757', done: '#3d9a5f', input: '#e0a526' } as const

/** A status dot in the tab icon, drawn on an icon of its own so the host's stays untouched. */
export function createTabStatus() {
  let link: HTMLLinkElement | null = null
  let state: TabState = 'idle'
  function draw(colour: string) {
    const canvas = buildElement('canvas')
    canvas.width = canvas.height = 32
    const paint = canvas.getContext('2d')
    if (paint === null) return
    paint.fillStyle = colour
    paint.beginPath()
    paint.arc(16, 16, 13, 0, Math.PI * 2)
    paint.fill()
    if (link === null) {
      link = buildElement('link')
      link.rel = 'icon'
      document.head.appendChild(link)
    }
    link.href = canvas.toDataURL('image/png')
  }
  return {
    set(next: TabState) {
      if (next === state) return
      state = next
      if (next === 'idle') {
        link?.remove()
        link = null
        return
      }
      draw(COLOURS[next])
    },
    state: () => state,
  }
}
