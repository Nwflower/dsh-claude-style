import { DARK_THEME_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { subscribeMutations } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { notifyAll } from '@dsh-claude-style/engine/notify'
import { INTERFACE_FONT_SIZE_ATTR, PAGE_ZOOM_ATTR, STYLE_STAMP_ATTR } from '../constants'
import { interfaceFontSizeOf } from '../shared/interface-font-size'
import { pageZoomFactor } from '../shared/page-zoom'
import { motionReduced, readPrefs, subscribePrefs } from './prefs'

type Appearance = Readonly<{ active: boolean, dark: boolean, reducedMotion: boolean, pageZoom: number, interfaceFontScale: number }>
type Listener = (appearance: Appearance) => void

// D40, D74: share the existing signals while subscribed. Read the page's
// projected scale, never the geometry or a computed style of the composer.
function listen() {
  const listeners: Listener[] = []
  let snapshot: Appearance
  let typographyAndPalette: string
  function read() {
    const body = document.body
    const active = body.hasAttribute(STYLE_STAMP_ATTR)
    const dark = body.hasAttribute(DARK_THEME_ATTRIBUTE)
    const reducedMotion = motionReduced()
    const pageZoom = active ? pageZoomFactor() : 1
    const interfaceFontScale = active ? interfaceFontSizeOf(body.getAttribute(INTERFACE_FONT_SIZE_ATTR) ?? '') : 1
    const prefs = readPrefs()
    const next = active ? JSON.stringify([prefs.typeface, prefs.fontProse, prefs.fontUi, prefs.brand, prefs.palette, prefs.paletteColors]) : ''
    if (snapshot?.active === active && snapshot.dark === dark && snapshot.reducedMotion === reducedMotion
      && snapshot.pageZoom === pageZoom && snapshot.interfaceFontScale === interfaceFontScale && typographyAndPalette === next) return
    typographyAndPalette = next
    snapshot = Object.freeze({ active, dark, reducedMotion, pageZoom, interfaceFontScale })
    notifyAll(listeners, snapshot)
  }
  read()
  // The stamp precedes the sheet and the composer's first scheduled write.
  // Announce takeover after that write, including a page without a composer
  // (D40, D74). No frame stays queued after the final listener leaves.
  let cancelTakeover: (() => void) | undefined
  function marksChanged() {
    if (snapshot.active || !document.body.hasAttribute(STYLE_STAMP_ATTR)) {
      cancelTakeover?.()
      cancelTakeover = undefined
      read()
      return
    }
    cancelTakeover ??= requestFrame({
      write() {
        cancelTakeover = undefined
        read()
      },
    })
  }
  const offPrefs = subscribePrefs(() => {
    if (snapshot.active) read()
  })
  const offMarks = subscribeMutations(document.body, {
    attributeFilter: [STYLE_STAMP_ATTR, DARK_THEME_ATTRIBUTE, PAGE_ZOOM_ATTR, INTERFACE_FONT_SIZE_ATTR],
  }, marksChanged)
  return {
    listeners,
    current: () => snapshot,
    stop() { offPrefs(); offMarks(); cancelTakeover?.() },
  }
}

let feed: ReturnType<typeof listen> | undefined

export function subscribeAppearance(topic: 'appearance', listener: Listener) {
  if (topic !== 'appearance' || typeof listener !== 'function') throw new TypeError('Expected an appearance listener')
  const source = feed ??= listen()
  const receive: Listener = value => listener(value)
  source.listeners.push(receive)
  notifyAll([receive], source.current())
  return () => {
    const index = source.listeners.indexOf(receive)
    if (index === -1) return
    source.listeners.splice(index, 1)
    if (source.listeners.length === 0) {
      source.stop()
      feed = undefined
    }
  }
}
